(function attachAiClient(root) {
  const namespace = root.UpworkEnhancer || {};

  const AI_MAX_TOKENS = 8192;
  const AI_FALLBACK_MAX_TOKENS = 4096;
  const AI_TEST_MAX_TOKENS = 1024;
  const AI_MAX_CONTINUATIONS = 2;
  const AI_FIRST_BYTE_TIMEOUT_MS = 120000;
  const AI_IDLE_TIMEOUT_MS = 60000;
  const AI_REQUEST_TIMEOUT_MS = 180000;
  const AI_TEST_TIMEOUT_MS = 60000;
  const AI_MODELS_TIMEOUT_MS = 20000;
  const AI_STREAM_FLUSH_MS = 40;
  const QUESTION_TEMPLATE_ANSWER_LIMIT = 5000;
  const AI_CONTINUE_PROMPT = [
    "Your previous reply was cut off by the output limit.",
    "Continue exactly where it stopped.",
    "Do not repeat earlier text and do not add a preface."
  ].join(" ");
  const AI_SYSTEM_PROMPT = [
    "You are a concise Upwork opportunity analyst.",
    "Focus on fit, risks, and proposal angle.",
    "Follow the requested output language split exactly.",
    "Keep client-facing proposal advice and opener text in polished English.",
    "Do not suggest off-platform behavior.",
    "Return Markdown."
  ].join(" ");
  const aiCompatibility = new Map();

  function isAiConfigured(settings) {
    const publicFn = root.UpworkEnhancer && root.UpworkEnhancer.publicSettings;
    if (typeof publicFn === "function") {
      return Boolean(publicFn(settings).api.configured);
    }
    return Boolean(
      settings &&
        settings.api &&
        settings.api.enabled &&
        settings.api.baseUrl &&
        settings.api.model &&
        settings.api.apiKey
    );
  }

  async function analyzeWithAi(settings, job, score) {
    if (!isAiConfigured(settings)) {
      return { ok: false, error: "AI is not configured" };
    }

    try {
      return await requestAiAnalysis(settings, buildPrompt(job, score, settings));
    } catch (firstError) {
      try {
        return await requestAiAnalysis(
          settings,
          buildPrompt(job, score, settings, { compact: true })
        );
      } catch (secondError) {
        return {
          ok: false,
          error: `AI request failed: ${messageFromError(secondError || firstError)}`
        };
      }
    }
  }

  async function analyzeWithAiStream(settings, message, sender) {
    const requestId = String((message && message.requestId) || "");
    if (!isAiConfigured(settings)) {
      const error = "AI is not configured";
      await sendAiStreamEvent(sender, requestId, { error, done: true });
      return { ok: false, error };
    }

    try {
      return await requestAiAnalysisStream(
        settings,
        buildPrompt(message.job, message.score, settings),
        sender,
        requestId
      );
    } catch (firstError) {
      if (firstError && firstError.aiStreamEmitted) {
        const error = `AI request failed after partial output: ${messageFromError(
          firstError
        )}`;
        await sendAiStreamEvent(sender, requestId, { error, done: true });
        return { ok: false, error };
      }
      try {
        return await requestAiAnalysisStream(
          settings,
          buildPrompt(message.job, message.score, settings, { compact: true }),
          sender,
          requestId
        );
      } catch (secondError) {
        const error = `AI request failed: ${messageFromError(secondError || firstError)}`;
        await sendAiStreamEvent(sender, requestId, { error, done: true });
        return { ok: false, error };
      }
    }
  }

  async function generateQuestionAnswer(settings, message) {
    if (!isAiConfigured(settings)) {
      return { ok: false, error: "AI is not configured" };
    }
    const question = String((message && message.question) || "").trim();
    if (!question) {
      return { ok: false, error: "Question is required" };
    }

    try {
      const response = await requestAiAnalysis(
        settings,
        buildQuestionAnswerPrompt({
          job: message && message.job,
          question,
          template: message && message.template,
          settings
        })
      );
      return {
        ok: response.ok,
        text: cleanGeneratedQuestionAnswer(response.text),
        error: response.error
      };
    } catch (error) {
      return {
        ok: false,
        error: `AI request failed: ${messageFromError(error)}`
      };
    }
  }

  function cleanGeneratedQuestionAnswer(value) {
    return String(value || "")
      .replace(/^```(?:\w+)?\s*/i, "")
      .replace(/\s*```$/i, "")
      .replace(/^\s*(?:answer|draft answer)\s*:\s*/i, "")
      .trim()
      .slice(0, QUESTION_TEMPLATE_ANSWER_LIMIT);
  }

  function aiSystemMessages(prompt) {
    return [
      { role: "system", content: AI_SYSTEM_PROMPT },
      { role: "user", content: prompt }
    ];
  }

  async function requestAiAnalysis(settings, prompt) {
    const result = await requestAiCompletion(settings, aiSystemMessages(prompt), {
      stream: false,
      timeoutMs: AI_REQUEST_TIMEOUT_MS
    });
    return { ok: true, text: result.text, truncated: result.truncated };
  }

  async function requestAiAnalysisStream(settings, prompt, sender, requestId) {
    const relay = createDeltaRelay((delta) => sendAiStreamEvent(sender, requestId, { delta }));
    let result;
    try {
      result = await requestAiCompletion(settings, aiSystemMessages(prompt), {
        stream: true,
        onDelta: (delta) => relay.push(delta)
      });
    } finally {
      await relay.flush();
    }
    await sendAiStreamEvent(sender, requestId, {
      text: result.text,
      truncated: result.truncated,
      done: true
    });
    return { ok: true, text: result.text, truncated: result.truncated };
  }

  // Tokens can arrive faster than the tab can take messages. Batch them into
  // one message per short interval so the stream never waits on the tab.
  function createDeltaRelay(send, intervalMs = AI_STREAM_FLUSH_MS) {
    let buffer = "";
    let timer = null;
    let chain = Promise.resolve();

    function flushNow() {
      clearTimeout(timer);
      timer = null;
      if (!buffer) return chain;
      const delta = buffer;
      buffer = "";
      chain = chain.then(() => send(delta)).catch(() => null);
      return chain;
    }

    return {
      push(delta) {
        buffer += delta;
        if (!timer) timer = setTimeout(flushNow, intervalMs);
      },
      flush: flushNow
    };
  }

  // Runs a chat completion and keeps asking the model to continue while it
  // stops because of the output token limit, so long answers are not cut off.
  async function requestAiCompletion(settings, messages, options = {}) {
    const maxContinuations =
      typeof options.maxContinuations === "number"
        ? options.maxContinuations
        : AI_MAX_CONTINUATIONS;
    let conversation = messages.slice();
    let text = "";
    let emitted = false;
    let finishReason = "";

    for (let round = 0; round <= maxContinuations; round += 1) {
      let roundText = "";
      try {
        const result = await requestAiCompletionOnce(settings, conversation, {
          ...options,
          onDelta: async (delta) => {
            roundText += delta;
            emitted = true;
            if (options.onDelta) await options.onDelta(delta);
          }
        });
        if (!roundText && result.text) {
          roundText = result.text;
          if (options.onDelta && options.stream) {
            emitted = true;
            await options.onDelta(result.text);
          }
        }
        finishReason = result.finishReason;
      } catch (error) {
        if (error && typeof error === "object") {
          error.aiStreamEmitted = emitted || Boolean(error.aiStreamEmitted);
          error.aiPartialText = text + roundText;
        }
        throw error;
      }

      text += roundText;
      if (finishReason !== "length" || !roundText.trim()) break;
      conversation = messages.concat([
        { role: "assistant", content: text },
        { role: "user", content: AI_CONTINUE_PROMPT }
      ]);
    }

    return { text: text.trim(), finishReason, truncated: finishReason === "length" };
  }

  async function requestAiCompletionOnce(settings, messages, options = {}) {
    const compat = aiCompatibilityFor(settings);
    let lastError = null;

    for (let attempt = 0; attempt < 4; attempt += 1) {
      const body = buildChatBody(settings, messages, options, compat);
      const controller = new AbortController();
      let timer = null;
      const arm = (ms) => {
        clearTimeout(timer);
        timer = setTimeout(() => controller.abort(), ms);
      };
      arm(options.timeoutMs || AI_FIRST_BYTE_TIMEOUT_MS);

      try {
        const response = await fetch(aiEndpoint(settings, "/chat/completions"), {
          method: "POST",
          signal: controller.signal,
          headers: {
            "content-type": "application/json",
            accept: body.stream ? "text/event-stream, application/json" : "application/json",
            authorization: `Bearer ${settings.api.apiKey}`
          },
          body: JSON.stringify(body)
        });

        if (!response.ok) {
          const errorText = await safeResponseText(response);
          if (adaptAiCompatibility(compat, response.status, errorText, body)) {
            lastError = new Error(`${response.status} ${errorText.slice(0, 240)}`);
            continue;
          }
          throw new Error(`${response.status} ${errorText.slice(0, 240)}`);
        }

        if (!body.stream || !isStreamingResponse(response)) {
          const payload = await response.json();
          throwIfPayloadError(payload);
          return {
            text: extractAiText(payload),
            finishReason: finishReasonFromPayload(payload)
          };
        }

        if (!options.timeoutMs) arm(AI_IDLE_TIMEOUT_MS);
        return await readAiStream(response, {
          onDelta: options.onDelta,
          onActivity: () => {
            if (!options.timeoutMs) arm(AI_IDLE_TIMEOUT_MS);
          }
        });
      } finally {
        clearTimeout(timer);
      }
    }

    throw lastError || new Error("AI request failed");
  }

  async function readAiStream(response, { onDelta, onActivity }) {
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let text = "";
    let finishReason = "";

    const consumeRecord = async (record) => {
      const meta = sseRecordMeta(record);
      if (meta.error) throw new Error(meta.error);
      if (meta.finishReason) finishReason = meta.finishReason;
      for (const delta of parseSseRecord(record)) {
        text += delta;
        if (onDelta) await onDelta(delta);
      }
    };

    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (onActivity) onActivity();
      buffer += decoder.decode(value, { stream: true });
      const records = buffer.split(/(?:\r?\n){2}/);
      buffer = records.pop() || "";
      for (const record of records) {
        await consumeRecord(record);
      }
    }

    buffer += decoder.decode();
    if (buffer.trim()) {
      await consumeRecord(buffer);
    }
    return { text, finishReason };
  }

  function buildChatBody(settings, messages, options, compat) {
    const body = {
      model: settings.api.model,
      messages,
      stream: typeof compat.stream === "boolean" ? compat.stream : Boolean(options.stream)
    };
    const temperature =
      typeof options.temperature === "number" ? options.temperature : 0.3;
    if (!compat.omitTemperature) body.temperature = temperature;
    const requestedTokens = options.maxTokens || AI_MAX_TOKENS;
    const maxTokens = compat.maxTokens
      ? Math.min(requestedTokens, compat.maxTokens)
      : requestedTokens;
    if (compat.tokenParam !== "none") {
      body[compat.tokenParam || "max_tokens"] = maxTokens;
    }
    return body;
  }

  // OpenAI-compatible providers disagree on a few request fields. When a
  // provider rejects one, remember the working variant for this base URL and
  // model so later requests skip the failed attempt.
  function adaptAiCompatibility(compat, status, errorText, body) {
    if (![400, 404, 415, 422].includes(Number(status))) return false;
    const text = String(errorText || "").toLowerCase();
    if (
      /max_completion_tokens/.test(text) &&
      compat.tokenParam !== "max_completion_tokens" &&
      compat.tokenParam !== "none"
    ) {
      compat.tokenParam = "max_completion_tokens";
      return true;
    }
    if (/max_tokens|max_completion_tokens|max_output_tokens|maximum .*tokens|tokens? .*(limit|exceed|too large|range|at most|less than)/.test(text)) {
      if (!compat.maxTokens || compat.maxTokens > AI_FALLBACK_MAX_TOKENS) {
        compat.maxTokens = AI_FALLBACK_MAX_TOKENS;
        return true;
      }
      if (compat.tokenParam !== "none") {
        compat.tokenParam = "none";
        return true;
      }
    }
    if (/temperature/.test(text) && !compat.omitTemperature) {
      compat.omitTemperature = true;
      return true;
    }
    if (
      /\bstream(ing)?\b/.test(text) &&
      /(must|only|not supported|unsupported|required|invalid|true|false|enable|disable)/.test(text) &&
      typeof compat.stream !== "boolean"
    ) {
      compat.stream = !body.stream;
      return true;
    }
    return false;
  }

  function aiCompatibilityFor(settings) {
    const key = `${aiBaseUrl(settings)}|${settings.api.model}`;
    if (!aiCompatibility.has(key)) aiCompatibility.set(key, {});
    return aiCompatibility.get(key);
  }

  function aiBaseUrl(settings) {
    return String((settings && settings.api && settings.api.baseUrl) || "")
      .trim()
      .replace(/\/+$/, "")
      .replace(/\/(chat\/completions|completions|models)$/i, "");
  }

  function aiEndpoint(settings, path) {
    return `${aiBaseUrl(settings)}${path}`;
  }

  function isStreamingResponse(response) {
    if (!response.body || !response.body.getReader) return false;
    const contentType =
      response.headers && typeof response.headers.get === "function"
        ? String(response.headers.get("content-type") || "")
        : "";
    return !/application\/json/i.test(contentType);
  }

  async function safeResponseText(response) {
    try {
      return String((await response.text()) || "");
    } catch (_) {
      return "";
    }
  }

  function throwIfPayloadError(payload) {
    const message = payloadErrorMessage(payload);
    if (message) throw new Error(message);
  }

  function payloadErrorMessage(payload) {
    if (!payload || typeof payload !== "object" || !payload.error) return "";
    const error = payload.error;
    if (typeof error === "string") return error;
    return String(error.message || error.code || JSON.stringify(error)).slice(0, 240);
  }

  function finishReasonFromPayload(payload) {
    const choice = payload && payload.choices && payload.choices[0];
    return String((choice && choice.finish_reason) || "");
  }

  function sseRecordMeta(record) {
    const meta = { finishReason: "", error: "" };
    String(record || "")
      .split(/\r?\n/)
      .map((line) => line.replace(/^data:\s*/i, "").trim())
      .filter((line) => line[0] === "{")
      .forEach((line) => {
        const payload = parseJson(line);
        if (!payload) return;
        const error = payloadErrorMessage(payload);
        if (error) meta.error = error;
        const finishReason = finishReasonFromPayload(payload);
        if (finishReason) meta.finishReason = finishReason;
      });
    if (!meta.finishReason) {
      const match = String(record || "").match(/"finish_reason"\s*:\s*"([a-z_]+)"/i);
      if (match) meta.finishReason = match[1];
    }
    return meta;
  }

  function extractAiText(payload) {
    const text =
      payload &&
      payload.choices &&
      payload.choices[0] &&
      payload.choices[0].message &&
      payload.choices[0].message.content;
    return String(text || "").trim();
  }

  function parseSseRecord(record) {
    const lines = String(record || "").split(/\r?\n/);
    const dataLines = [];
    const jsonLines = [];

    lines.forEach((line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      if (/^data:/i.test(line)) {
        dataLines.push(line.replace(/^data:\s*/i, ""));
        return;
      }
      if (trimmed[0] === "{") {
        jsonLines.push(trimmed);
      }
    });

    const deltas = deltasFromDataLines(dataLines);
    if (deltas.length) return deltas;

    jsonLines.forEach((line) => {
      const payload = parseJson(line);
      const delta = deltaFromPayload(payload);
      if (delta) deltas.push(delta);
    });
    return deltas;
  }

  function deltasFromDataLines(dataLines) {
    const deltas = [];
    if (!dataLines.length) return deltas;

    const joined = dataLines.join("\n").trim();
    if (!joined || joined === "[DONE]") return deltas;

    const joinedPayload = parseJson(joined);
    const joinedDelta = deltaFromPayload(joinedPayload);
    if (joinedDelta) {
      deltas.push(joinedDelta);
      return deltas;
    }

    dataLines.forEach((line) => {
      const data = String(line || "").trim();
      if (!data || data === "[DONE]") return;
      const payload = parseJson(data);
      const delta = deltaFromPayload(payload);
      if (delta) deltas.push(delta);
    });
    return deltas;
  }

  function parseJson(value) {
    try {
      return JSON.parse(value);
    } catch (_) {
      return null;
    }
  }

  function deltaFromPayload(payload) {
    const choice = payload && payload.choices && payload.choices[0];
    return (
      (choice &&
        choice.delta &&
        typeof choice.delta.content === "string" &&
        choice.delta.content) ||
      (choice &&
        choice.delta &&
        typeof choice.delta.text === "string" &&
        choice.delta.text) ||
      (choice &&
        choice.message &&
        typeof choice.message.content === "string" &&
        choice.message.content) ||
      (choice && typeof choice.text === "string" && choice.text) ||
      (payload && typeof payload.delta === "string" && payload.delta) ||
      (payload && typeof payload.output_text === "string" && payload.output_text) ||
      ""
    );
  }

  async function sendAiStreamEvent(sender, requestId, event) {
    if (
      !requestId ||
      !sender ||
      !sender.tab ||
      !sender.tab.id ||
      typeof chrome === "undefined" ||
      !chrome.tabs ||
      !chrome.tabs.sendMessage
    ) {
      return;
    }

    try {
      const options =
        typeof sender.frameId === "number" ? { frameId: sender.frameId } : undefined;
      await chrome.tabs.sendMessage(
        sender.tab.id,
        {
          type: "AI_ANALYZE_STREAM_EVENT",
          requestId,
          ...event
        },
        options
      );
    } catch (_) {
      // The content script may have navigated while the request was streaming.
    }
  }

  // Extension pages may pass the unsaved form values so the connection can be
  // checked before saving. An empty key falls back to the stored one.
  function aiSettingsForCheck(baseSettings, message) {
    const draft = message && message.api && typeof message.api === "object" ? message.api : null;
    if (!draft) return baseSettings;
    return {
      ...baseSettings,
      api: {
        ...baseSettings.api,
        baseUrl: String(draft.baseUrl || baseSettings.api.baseUrl || "").trim(),
        model: String(draft.model || baseSettings.api.model || "").trim(),
        apiKey: String(draft.apiKey || baseSettings.api.apiKey || "")
      }
    };
  }

  async function testAiConfig(baseSettings, message) {
    const settings = aiSettingsForCheck(baseSettings, message);
    if (!settings.api.baseUrl || !settings.api.model || !settings.api.apiKey) {
      return { ok: false, error: "AI is not configured: base URL, model, and API key are required" };
    }

    try {
      const result = await requestAiCompletion(
        settings,
        [
          { role: "system", content: "Reply with a short confirmation only." },
          {
            role: "user",
            content: "Upwork Enhancer connection test. Reply OK if you can read this."
          }
        ],
        {
          stream: true,
          maxTokens: AI_TEST_MAX_TOKENS,
          maxContinuations: 0,
          timeoutMs: AI_TEST_TIMEOUT_MS
        }
      );
      return {
        ok: true,
        text: String(result.text || "OK").trim().slice(0, 240)
      };
    } catch (error) {
      return { ok: false, error: `AI test failed: ${messageFromError(error)}` };
    }
  }

  async function fetchAiModels(baseSettings, message) {
    const settings = aiSettingsForCheck(baseSettings, message);
    if (!settings.api.baseUrl) {
      return { ok: false, error: "API base URL is required" };
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), AI_MODELS_TIMEOUT_MS);
    try {
      const headers = { accept: "application/json" };
      if (settings.api.apiKey) {
        headers.authorization = `Bearer ${settings.api.apiKey}`;
      }
      const response = await fetch(aiEndpoint(settings, "/models"), {
        method: "GET",
        signal: controller.signal,
        headers
      });
      if (!response.ok) {
        const text = await safeResponseText(response);
        return {
          ok: false,
          error: `Model list failed: ${response.status} ${text.slice(0, 200)}`
        };
      }
      const models = modelIdsFromPayload(await response.json());
      if (!models.length) {
        return { ok: false, error: "The endpoint returned no models" };
      }
      return { ok: true, models };
    } catch (error) {
      return { ok: false, error: `Model list failed: ${messageFromError(error)}` };
    } finally {
      clearTimeout(timeout);
    }
  }

  function modelIdsFromPayload(payload) {
    const list = Array.isArray(payload)
      ? payload
      : (payload && (payload.data || payload.models || payload.result)) || [];
    if (!Array.isArray(list)) return [];
    const ids = list
      .map((item) =>
        typeof item === "string"
          ? item
          : item && (item.id || item.name || item.model || "")
      )
      .map((id) => String(id || "").replace(/^models\//, "").trim())
      .filter(Boolean);
    return Array.from(new Set(ids)).sort((a, b) => a.localeCompare(b));
  }

  function messageFromError(error) {
    if (!error) return "Unknown error";
    if (error.name === "AbortError") return "request timed out";
    return error.message || String(error);
  }

  function stripTrailingClientBoilerplate(description) {
    const text = String(description || "");
    const cut = text.search(
      /\b(?:client['’]?s\s+recent\s+history|other\s+open\s+jobs\s+by\s+this\s+client)\b/i
    );
    return (cut > 0 ? text.slice(0, cut) : text).trim();
  }

  function sanitizeClientIntel(input) {
    if (!input || typeof input !== "object") return null;
    const out = {};
    if (typeof input.archetype === "string" && input.archetype && input.archetype !== "unknown") {
      out.archetype = input.archetype.slice(0, 32);
    }
    if (Array.isArray(input.roleCategories) && input.roleCategories.length) {
      out.roleCategories = input.roleCategories.map(String).slice(0, 4);
    }
    if (Number.isFinite(Number(input.historyCount)) && Number(input.historyCount) > 0) {
      out.historyCount = Number(input.historyCount);
    }
    if (typeof input.budgetAnchor === "string" && input.budgetAnchor && input.budgetAnchor !== "unknown") {
      out.budgetAnchor = input.budgetAnchor.slice(0, 32);
    }
    ["medianPaidHourly", "avgPaidHourly", "medianBilledAmount", "openJobs", "minHistoryRating", "repeatHireCount", "longTermCount"].forEach((key) => {
      if (input[key] !== null && input[key] !== undefined && Number.isFinite(Number(input[key]))) {
        const val = Number(input[key]);
        if (key === "repeatHireCount" || key === "longTermCount") {
          if (val > 0) out[key] = val;
        } else {
          out[key] = val;
        }
      }
    });
    if (typeof input.zombieSignal === "string" && input.zombieSignal && input.zombieSignal !== "neutral") {
      out.zombieSignal = input.zombieSignal.slice(0, 32);
    }
    if (Array.isArray(input.duplicateOpenJobs) && input.duplicateOpenJobs.length) {
      out.duplicateOpenJobs = input.duplicateOpenJobs.map((s) => String(s).slice(0, 120)).slice(0, 3);
    }
    if (typeof input.jssSignal === "string" && input.jssSignal && input.jssSignal !== "neutral") {
      out.jssSignal = input.jssSignal.slice(0, 32);
    }
    if (Array.isArray(input.redFlags) && input.redFlags.length) {
      out.redFlags = input.redFlags.map((s) => String(s).slice(0, 40)).slice(0, 4);
    }
    if (input.reviewWindow && typeof input.reviewWindow === "object") {
      const rw = {};
      [
        "lastViewedByClient",
        "lastViewedHours",
        "invitesSent",
        "unansweredInvites",
        "interviewing",
        "hiredCount",
        "shortlistedCount",
        "archivedCount",
        "isScreenedWave",
        "isLateLocked"
      ].forEach((key) => {
        const val = input.reviewWindow[key];
        if (val !== null && val !== undefined && val !== "" && val !== false) {
          rw[key] = typeof val === "string" ? val.slice(0, 40) : val;
        }
      });
      if (Object.keys(rw).length) out.reviewWindow = rw;
    }
    if (input.boostTactic && typeof input.boostTactic === "object" && input.boostTactic.tactic) {
      out.boostTactic = {
        tactic: String(input.boostTactic.tactic).slice(0, 32),
        ...(input.boostTactic.fourthSlotBid !== null &&
        input.boostTactic.fourthSlotBid !== undefined &&
        Number.isFinite(Number(input.boostTactic.fourthSlotBid))
          ? { fourthSlotBid: Number(input.boostTactic.fourthSlotBid) }
          : {}),
        ...(Array.isArray(input.boostTactic.topBids) && input.boostTactic.topBids.length
          ? { topBids: input.boostTactic.topBids.map(Number).filter(Number.isFinite).slice(0, 4) }
          : {})
      };
    }
    return Object.keys(out).length ? out : null;
  }

  function buildPrompt(job, score, settings, options = {}) {
    const descriptionLimit = options.compact ? 1800 : 3600;
    const useChineseAnalysis = settings && settings.language === "zh";
    const outputInstructions = useChineseAnalysis
      ? [
          "Return these short Markdown sections with this exact language split:",
          "1. 需求总结 - write in Simplified Chinese.",
          "2. 隐藏风险 - write in Simplified Chinese.",
          "3. Proposal angle - write in English as client-facing application strategy.",
          "4. First 2-3 sentence opener - write in English and make it ready to paste into an Upwork proposal.",
          "5. If Job data includes proposalQuestions, add Screening question answer drafts - write in English, answer each question directly, and reuse proposalQuestionAnswerTemplates when relevant. Use this exact item format for each answer: **Question:** <question> then **Draft answer:** <answer>."
        ]
      : [
          "Return these short Markdown sections:",
          "1. Requirement summary",
          "2. Hidden risks",
          "3. Proposal angle",
          "4. First 2-3 sentence opener",
          "5. If Job data includes proposalQuestions, add Screening question answer drafts with direct English answers; reuse proposalQuestionAnswerTemplates when relevant. Use this exact item format for each answer: **Question:** <question> then **Draft answer:** <answer>."
        ];
    const clientIntel = sanitizeClientIntel(
      (job && job.clientIntel) || (score && score.clientIntel)
    );
    const safeJob = {
      title: job && job.title,
      description: stripTrailingClientBoilerplate(job && job.description).slice(
        0,
        descriptionLimit
      ),
      skills: job && Array.isArray(job.skills) ? job.skills.slice(0, 24) : [],
      proposalQuestions:
        job && Array.isArray(job.proposalQuestions)
          ? job.proposalQuestions.map(String).filter(Boolean).slice(0, 12)
          : [],
      proposalQuestionAnswerTemplates:
        job && Array.isArray(job.proposalQuestionAnswerTemplates)
          ? job.proposalQuestionAnswerTemplates
              .map((item) => ({
                question: item && item.question,
                matchedQuestion: item && item.matchedQuestion,
                answerTemplate: item && item.answerTemplate,
                similarity: item && item.similarity
              }))
              .filter((item) => item.question && item.answerTemplate)
              .slice(0, 12)
          : [],
      budgetType: job && job.budgetType,
      hourlyMin: job && job.hourlyMin,
      hourlyMax: job && job.hourlyMax,
      fixedBudget: job && job.fixedBudget,
      experienceLevel: job && job.experienceLevel,
      proposalCount: job && job.proposalCount,
      proposalCountLabel: job && job.proposalCountLabel,
      proposalCountBucket: job && job.proposalCountBucket,
      proposalCountIsOpenEnded: job && job.proposalCountIsOpenEnded,
      clientPaymentVerified: job && job.clientPaymentVerified,
      clientRating: job && job.clientRating,
      clientSpend: job && job.clientSpend,
      clientHireRate: job && job.clientHireRate,
      clientAverageHourlyRate: job && job.clientAverageHourlyRate,
      clientOpenJobs: job && job.clientOpenJobs,
      clientReviewCount: job && job.clientReviewCount,
      countryOrTimezone: job && job.countryOrTimezone,
      postedAge: job && job.postedAge,
      postedAgeHours: job && job.postedAgeHours,
      lastViewedByClient: job && job.lastViewedByClient,
      lastViewedHours: job && job.lastViewedHours,
      interviewCount: job && job.interviewCount,
      inviteCount: job && job.inviteCount,
      unansweredInviteCount: job && job.unansweredInviteCount,
      hiredCount: job && job.hiredCount,
      shortlistedCount: job && job.shortlistedCount,
      archivedCount: job && job.archivedCount,
      boostedBids: sanitizeBoostedBids(job && job.boostedBids),
      ...(clientIntel ? { clientIntel } : {})
    };
    const safeScore = {
      overallScore: score && score.overallScore,
      recommendedAction: score && score.recommendedAction,
      matchScore: score && score.matchScore,
      clientQualityScore: score && score.clientQualityScore,
      competitionScore: score && score.competitionScore,
      riskScore: score && score.riskScore,
      riskLevel: score && score.riskLevel,
      positiveReasons: score && score.positiveReasons,
      negativeReasons: score && score.negativeReasons,
      riskNotes: score && score.riskNotes,
      missingSignals: score && score.missingSignals
    };

    const boostNote =
      safeJob.boostedBids && safeJob.boostedBids.status === "ok"
        ? [
            "",
            "Job data includes boostedBids: the Connects bid by the top boosted proposals, highest first.",
            "Use it when judging competition, and say whether boosting is worth it and roughly what bid would rank."
          ]
        : [];
    const intelNote = clientIntel
      ? [
          "",
          "Job data includes clientIntel: deterministic client archetype, historical paid rate anchor, review-window/Boost tactic, and JSS guard signals. Factor them into risks and proposal angle."
        ]
      : [];

    return [
      "Analyze this Upwork job for a freelancer.",
      "",
      `Freelancer profile: ${settings.profileSummary || "Not configured."}`,
      `Preferred skills: ${settings.preferredSkills.join(", ")}`,
      `Avoided skills/categories: ${settings.avoidedSkills.join(", ")}`,
      "",
      `Local scoring result: ${JSON.stringify(safeScore, null, 2)}`,
      "",
      `Job data: ${JSON.stringify(safeJob, null, 2)}`,
      ...boostNote,
      ...intelNote,
      "",
      ...outputInstructions
    ].join("\n");
  }

  function sanitizeBoostedBids(input) {
    if (!input || typeof input !== "object") return null;
    const status = ["ok", "error", "unavailable"].includes(input.status) ? input.status : "";
    if (!status) return null;
    if (status !== "ok") return { status };
    const bids = Array.isArray(input.topBoostedBids)
      ? input.topBoostedBids.map(Number).filter(Number.isFinite).slice(0, 4)
      : [];
    return {
      status,
      unit: "Connects",
      topBoostedBids: bids,
      boostedProposalsInTop: Number(input.boostedProposalsInTop) || bids.length
    };
  }

  function buildQuestionAnswerPrompt({ job, question, template, settings }) {
    const clientIntel = sanitizeClientIntel(job && job.clientIntel);
    const safeJob = {
      title: job && job.title,
      description: stripTrailingClientBoilerplate(job && job.description).slice(0, 2200),
      skills: job && Array.isArray(job.skills) ? job.skills.slice(0, 24) : [],
      budgetType: job && job.budgetType,
      hourlyMin: job && job.hourlyMin,
      hourlyMax: job && job.hourlyMax,
      fixedBudget: job && job.fixedBudget,
      experienceLevel: job && job.experienceLevel,
      ...(clientIntel ? { clientIntel } : {})
    };
    const safeTemplate =
      template && typeof template === "object"
        ? {
            matchedQuestion: template.matchedQuestion || template.question || "",
            answerTemplate: template.answerTemplate || template.answer || ""
          }
        : null;

    return [
      "Draft a concise Upwork screening-question answer for this freelancer.",
      "Write only the answer text in polished English. Do not include a heading, label, markdown table, greeting, or sign-off.",
      "Be specific to the job and honest about capabilities. Do not invent credentials, employers, metrics, or unavailable experience.",
      "If a reusable answer template is provided, adapt it to this job instead of copying it blindly.",
      "",
      `Freelancer profile: ${settings.profileSummary || "Not configured."}`,
      `Preferred skills: ${settings.preferredSkills.join(", ")}`,
      "",
      `Question: ${question}`,
      "",
      `Reusable answer template: ${JSON.stringify(safeTemplate, null, 2)}`,
      "",
      `Job data: ${JSON.stringify(safeJob, null, 2)}`
    ].join("\n");
  }

  const api = {
    isAiConfigured,
    analyzeWithAi,
    analyzeWithAiStream,
    generateQuestionAnswer,
    testAiConfig,
    fetchAiModels,
    modelIdsFromPayload,
    buildPrompt,
    sanitizeBoostedBids,
    sanitizeClientIntel,
    stripTrailingClientBoilerplate,
    buildQuestionAnswerPrompt,
    cleanGeneratedQuestionAnswer,
    parseSseRecord,
    deltasFromDataLines,
    sseRecordMeta,
    readAiStream,
    createDeltaRelay,
    adaptAiCompatibility,
    buildChatBody,
    aiBaseUrl,
    aiEndpoint
  };

  root.UpworkEnhancer = { ...namespace, ...api };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : window);
