importScripts(
  "../shared/defaultSettings.js",
  "./profilePreferences.js",
  "./aiClient.js"
);

const UWE = self.UpworkEnhancer;
const FEED_FILTERS_STORAGE_KEY = "uwe_feed_filters_v1";
const QUESTION_TEMPLATE_LIMIT = 120;
const QUESTION_TEMPLATE_QUESTION_LIMIT = 600;
const QUESTION_TEMPLATE_ANSWER_LIMIT = 5000;

if (chrome.storage && chrome.storage.local && chrome.storage.local.setAccessLevel) {
  Promise.resolve(
    chrome.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" })
  )
    .catch(() => null);
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  handleMessage(message, sender)
    .then((response) => sendResponse(response))
    .catch((error) => {
      sendResponse({
        ok: false,
        error: error && error.message ? error.message : String(error)
      });
    });
  return true;
});

async function handleMessage(message, sender) {
  authorizeMessage(message, sender);
  switch (message && message.type) {
    case "GET_PUBLIC_SETTINGS": {
      const settings = await loadSettings();
      return { ok: true, settings: UWE.publicSettings(settings) };
    }
    case "SAVE_SETTINGS": {
      const publicSettings = await saveSettings(message.settings);
      return { ok: true, settings: publicSettings };
    }
    case "PATCH_SETTINGS": {
      const current = await loadSettings();
      const patch = message.patch && typeof message.patch === "object" ? message.patch : {};
      const next = mergeSettingsPatch(current, patch);
      const publicSettings = await saveSettings(next);
      return { ok: true, settings: publicSettings };
    }
    case "IMPORT_PROFILE_FROM_ACTIVE_TAB": {
      return await importProfileFromActiveTab();
    }
    case "GET_DECISION": {
      const decisions = await loadDecisions();
      const key = decisionKey(message.jobId, message.url);
      return { ok: true, decision: decisions[key] || null };
    }
    case "SAVE_DECISION": {
      const decisions = await loadDecisions();
      const decision = sanitizeDecision(message.decision);
      decisions[decisionKey(decision.jobId, decision.url)] = decision;
      await chrome.storage.local.set({ [UWE.DECISIONS_STORAGE_KEY]: decisions });
      return { ok: true, decision };
    }
    case "GET_QUESTION_TEMPLATES": {
      const templates = await loadQuestionTemplates();
      return { ok: true, templates };
    }
    case "SAVE_QUESTION_TEMPLATE": {
      return await saveQuestionTemplate(message.template);
    }
    case "DELETE_QUESTION_TEMPLATE": {
      return await deleteQuestionTemplate(message.templateId);
    }
    case "AI_ANALYZE": {
      const settings = await loadSettings();
      return await UWE.analyzeWithAi(settings, message.job, message.score);
    }
    case "AI_ANALYZE_STREAM": {
      const settings = await loadSettings();
      return await UWE.analyzeWithAiStream(settings, message, sender);
    }
    case "AI_GENERATE_QUESTION_ANSWER": {
      // Uses UWE.buildQuestionAnswerPrompt for proposalQuestions.
      const settings = await loadSettings();
      return await UWE.generateQuestionAnswer(settings, message);
    }
    case "TEST_AI_CONFIG": {
      const settings = await loadSettings();
      return await UWE.testAiConfig(settings, message);
    }
    case "GET_FEED_FILTERS": {
      return { ok: true, filters: await loadFeedFilters() };
    }
    case "SAVE_FEED_FILTERS": {
      const filters = sanitizeFeedFilters(message.filters);
      await chrome.storage.local.set({ [FEED_FILTERS_STORAGE_KEY]: filters });
      return { ok: true, filters };
    }
    case "FETCH_AI_MODELS": {
      const settings = await loadSettings();
      return await UWE.fetchAiModels(settings, message);
    }
    default:
      return { ok: false, error: "Unknown message type" };
  }
}

const CONTENT_MESSAGE_TYPES = new Set([
  "GET_PUBLIC_SETTINGS",
  "GET_DECISION",
  "SAVE_DECISION",
  "GET_QUESTION_TEMPLATES",
  "SAVE_QUESTION_TEMPLATE",
  "DELETE_QUESTION_TEMPLATE",
  "AI_ANALYZE",
  "AI_ANALYZE_STREAM",
  "AI_GENERATE_QUESTION_ANSWER",
  "GET_FEED_FILTERS",
  "SAVE_FEED_FILTERS"
]);

function authorizeMessage(message, sender) {
  if (
    sender &&
    sender.id &&
    chrome.runtime.id &&
    sender.id !== chrome.runtime.id
  ) {
    throw new Error("Unauthorized extension sender.");
  }
  if (!sender || !sender.tab) return;
  // The options page opens in a normal tab, so it arrives with sender.tab
  // set. Pages served from this extension are trusted extension contexts.
  if (isExtensionPageUrl(sender.url)) return;
  const senderUrl = String(sender.url || sender.tab.url || "");
  let hostname = "";
  try {
    hostname = new URL(senderUrl).hostname;
  } catch (_) {
    throw new Error("Unauthorized page sender.");
  }
  if (!(hostname === "upwork.com" || hostname.endsWith(".upwork.com"))) {
    throw new Error("Unauthorized page sender.");
  }
  if (!CONTENT_MESSAGE_TYPES.has(message && message.type)) {
    throw new Error("Message type is not available to page content.");
  }
}

function isExtensionPageUrl(url) {
  if (!chrome.runtime || typeof chrome.runtime.getURL !== "function") return false;
  const base = String(chrome.runtime.getURL("") || "");
  // getURL("") ends with "/", so a lookalike id cannot match as a prefix.
  return /^[a-z-]+:\/\/[^/]+\/$/i.test(base) && String(url || "").startsWith(base);
}

async function saveSettings(input) {
  const settings = UWE.normalizeSettings(input);
  await chrome.storage.local.set({ [UWE.SETTINGS_STORAGE_KEY]: settings });
  const publicSettings = UWE.publicSettings(settings);
  await notifyUpworkTabs(publicSettings);
  return publicSettings;
}

function mergeSettingsPatch(current, patch) {
  return UWE.normalizeSettings({
    ...current,
    ...patch,
    api: patch.api ? { ...current.api, ...patch.api } : current.api,
    weights: patch.weights ? { ...current.weights, ...patch.weights } : current.weights,
    thresholds: patch.thresholds
      ? { ...current.thresholds, ...patch.thresholds }
      : current.thresholds,
    profileSnapshot: patch.profileSnapshot || current.profileSnapshot
  });
}

async function notifyUpworkTabs(settings) {
  if (!chrome.tabs || !chrome.tabs.query || !chrome.tabs.sendMessage) return;
  try {
    const tabs = await chrome.tabs.query({
      url: ["https://www.upwork.com/*", "https://*.upwork.com/*"]
    });
    await Promise.all(
      tabs.map((tab) =>
        chrome.tabs
          .sendMessage(tab.id, { type: "SETTINGS_UPDATED", settings })
          .catch(() => null)
      )
    );
  } catch (_) {
    // Existing Upwork tabs can still refresh manually if tab messaging is unavailable.
  }
}

async function loadSettings() {
  const stored = await chrome.storage.local.get(UWE.SETTINGS_STORAGE_KEY);
  return UWE.normalizeSettings(stored[UWE.SETTINGS_STORAGE_KEY]);
}

async function importProfileFromActiveTab() {
  if (!chrome.tabs || !chrome.tabs.query || !chrome.tabs.sendMessage) {
    return { ok: false, error: "Tab access is unavailable." };
  }

  const tabs = await profileImportCandidateTabs();
  if (!tabs.length) {
    return {
      ok: false,
      error: "Open your Upwork freelancer profile page before importing."
    };
  }

  let response;
  let lastError = "";
  for (const tab of tabs) {
    try {
      response = await chrome.tabs.sendMessage(tab.id, {
        type: "REQUEST_PROFILE_SNAPSHOT"
      });
    } catch (error) {
      lastError =
        "Open your Upwork freelancer profile page and reload it before importing.";
      continue;
    }

    if (response && response.ok && response.profile) {
      break;
    }
    lastError =
      (response && response.error) ||
      "Open your Upwork freelancer profile page before importing.";
    response = null;
  }

  if (!response || !response.ok || !response.profile) {
    return {
      ok: false,
      error: lastError || "Open your Upwork freelancer profile page before importing."
    };
  }

  const current = await loadSettings();
  const profile = UWE.normalizeProfileSnapshot(response.profile);
  const summary =
    response.profile.summary || UWE.profileSummaryFromSnapshot(profile);
  const derivedPreferredSkills = UWE.derivePreferredSkills(profile);
  const derivedProjectTypes = UWE.derivePreferredProjectTypes(profile);
  const next = UWE.normalizeSettings({
    ...current,
    profileSummary: summary,
    profileUrl: profile.profileUrl,
    profileUpdatedAt: profile.updatedAt,
    profileSnapshot: profile,
    preferredSkills: UWE.uniqueList([
      ...(current.preferredSkills || []),
      ...derivedPreferredSkills
    ]),
    preferredProjectTypes: UWE.uniqueList([
      ...(current.preferredProjectTypes || []),
      ...derivedProjectTypes
    ])
  });
  const publicSettings = await saveSettings(next);
  return {
    ok: true,
    profile,
    settings: publicSettings
  };
}

async function profileImportCandidateTabs() {
  const seen = new Set();
  const candidates = [];
  const addTabs = (tabs) => {
    (tabs || []).forEach((tab) => {
      if (!tab || !tab.id || seen.has(tab.id)) return;
      seen.add(tab.id);
      candidates.push(tab);
    });
  };

  try {
    addTabs(
      await chrome.tabs.query({
        currentWindow: true,
        url: [
          "https://www.upwork.com/freelancers/~*",
          "https://*.upwork.com/freelancers/~*",
          "https://www.upwork.com/freelancers/settings/profile*",
          "https://*.upwork.com/freelancers/settings/profile*"
        ]
      })
    );
  } catch (_) {
    // URL-filtered tab queries can fail in restricted contexts; active tab is the fallback.
  }

  try {
    addTabs(await chrome.tabs.query({ active: true, currentWindow: true }));
  } catch (_) {
    // No active tab fallback available.
  }

  return candidates;
}

async function loadFeedFilters() {
  const stored = await chrome.storage.local.get(FEED_FILTERS_STORAGE_KEY);
  return sanitizeFeedFilters(stored[FEED_FILTERS_STORAGE_KEY]);
}

function sanitizeFeedFilters(input) {
  const source = input && typeof input === "object" ? input : {};
  const checked = Array.isArray(source.checked)
    ? Array.from(
        new Set(
          source.checked
            .map((item) => String(item || "").trim().slice(0, 160))
            .filter(Boolean)
        )
      ).slice(0, 80)
    : [];
  const inputs = {};
  if (source.inputs && typeof source.inputs === "object") {
    Object.keys(source.inputs)
      .slice(0, 20)
      .forEach((key) => {
        const id = String(key).replace(/[^\w-]/g, "").slice(0, 80);
        const value = String(source.inputs[key] == null ? "" : source.inputs[key])
          .trim()
          .slice(0, 40);
        if (id && value) inputs[id] = value;
      });
  }
  return { checked, inputs };
}

async function loadDecisions() {
  const stored = await chrome.storage.local.get(UWE.DECISIONS_STORAGE_KEY);
  const decisions = stored[UWE.DECISIONS_STORAGE_KEY];
  return decisions && typeof decisions === "object" ? decisions : {};
}

function decisionKey(jobId, url) {
  return String(jobId || url || "unknown");
}

function sanitizeDecision(input) {
  const source = input && typeof input === "object" ? input : {};
  return {
    jobId: String(source.jobId || source.url || ""),
    url: String(source.url || ""),
    title: String(source.title || ""),
    userDecision: ["apply", "watch", "maybe", "pass"].includes(source.userDecision)
      ? source.userDecision
      : "maybe",
    note: String(source.note || "").slice(0, 2000),
    tags: Array.isArray(source.tags) ? source.tags.map(String).slice(0, 20) : [],
    scoreSnapshot: source.scoreSnapshot || null,
    savedAt: source.savedAt || new Date().toISOString()
  };
}

async function loadQuestionTemplates() {
  const stored = await chrome.storage.local.get(UWE.QUESTION_TEMPLATES_STORAGE_KEY);
  const templates = stored[UWE.QUESTION_TEMPLATES_STORAGE_KEY];
  if (!Array.isArray(templates)) return [];
  return templates
    .map((template) => sanitizeQuestionTemplate(template))
    .filter((template) => template.question && template.answer)
    .sort(sortTemplatesByFreshness)
    .slice(0, QUESTION_TEMPLATE_LIMIT);
}

async function saveQuestionTemplate(input) {
  const current = await loadQuestionTemplates();
  const now = new Date().toISOString();
  const template = sanitizeQuestionTemplate(input, now);
  if (!template.question) {
    return { ok: false, error: "Question is required" };
  }
  if (!template.answer) {
    return { ok: false, error: "Answer template is required" };
  }

  const questionKey = normalizeTemplateQuestion(template.question);
  const next = current.filter((item) => {
    if (template.id && item.id === template.id) return false;
    return normalizeTemplateQuestion(item.question) !== questionKey;
  });
  const existing =
    current.find((item) => template.id && item.id === template.id) ||
    current.find((item) => normalizeTemplateQuestion(item.question) === questionKey);
  const saved = {
    ...template,
    id: template.id || (existing && existing.id) || createTemplateId(),
    createdAt: (existing && existing.createdAt) || template.createdAt || now,
    updatedAt: now,
    useCount: Number(existing && existing.useCount) || Number(template.useCount) || 0
  };
  next.unshift(saved);
  const templates = next.sort(sortTemplatesByFreshness).slice(0, QUESTION_TEMPLATE_LIMIT);
  await chrome.storage.local.set({
    [UWE.QUESTION_TEMPLATES_STORAGE_KEY]: templates
  });
  return { ok: true, template: saved, templates };
}

async function deleteQuestionTemplate(templateId) {
  const id = String(templateId || "");
  if (!id) return { ok: false, error: "Template id is required" };
  const current = await loadQuestionTemplates();
  const templates = current.filter((template) => template.id !== id);
  await chrome.storage.local.set({
    [UWE.QUESTION_TEMPLATES_STORAGE_KEY]: templates
  });
  return { ok: true, templates };
}

function sanitizeQuestionTemplate(input, fallbackTimestamp) {
  const source = input && typeof input === "object" ? input : {};
  const timestamp = fallbackTimestamp || new Date().toISOString();
  return {
    id: String(source.id || "").slice(0, 80),
    question: String(source.question || "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, QUESTION_TEMPLATE_QUESTION_LIMIT),
    answer: String(source.answer || "")
      .replace(/\r\n?/g, "\n")
      .trim()
      .slice(0, QUESTION_TEMPLATE_ANSWER_LIMIT),
    tags: Array.isArray(source.tags) ? source.tags.map(String).slice(0, 12) : [],
    createdAt: String(source.createdAt || timestamp),
    updatedAt: String(source.updatedAt || timestamp),
    useCount: Number.isFinite(Number(source.useCount)) ? Number(source.useCount) : 0
  };
}

function normalizeTemplateQuestion(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9+#.]+/g, " ")
    .replace(/\b(?:the|a|an|your|you|have|has|had|with|for|to|of|and|or|in|on|at|when|what|which|how|why|do|does|did|can|could|would|please|describe|tell|about)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function sortTemplatesByFreshness(a, b) {
  return String(b.updatedAt || "").localeCompare(String(a.updatedAt || ""));
}

function createTemplateId() {
  return `qt_${Date.now().toString(36)}_${Math.random()
    .toString(36)
    .slice(2, 9)}`;
}
