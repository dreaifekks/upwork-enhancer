(function attachOptions(root) {
  const UWE = root.UpworkEnhancer;
  if (typeof document === "undefined") {
    return;
  }
  const form = document.getElementById("settingsForm");
  const status = document.getElementById("status");
  const resetDefaults = document.getElementById("resetDefaults");
  const language = document.getElementById("language");
  const theme = document.getElementById("theme");
  const importProfile = document.getElementById("importProfile");
  const openProfile = document.getElementById("openProfile");
  const profileMeta = document.getElementById("profileMeta");
  const testAi = document.getElementById("testAi");
  const aiStatus = document.getElementById("aiStatus");
  const fetchModels = document.getElementById("fetchModels");
  const apiModelSelect = document.getElementById("apiModelSelect");
  const MODEL_CACHE_KEY = "uwe_ai_models_v1";

  const tagEditors = UWE.createTagEditors({
    resolveHidden: (name) => form.elements[name]
  });

  let settings = UWE.normalizeSettings(UWE.DEFAULT_SETTINGS);

  init().catch((error) => {
    setStatus(error && error.message ? error.message : String(error));
  });

  async function init() {
    tagEditors.init();
    settings = await loadSettings();
    populateForm(settings);
    applyLanguage(settings.language);
    await restoreCachedModels();

    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (!validateThresholdOrder()) return;
      const next = readForm();
      const permissionGranted = next.api.enabled
        ? await requestApiPermission(next.api.baseUrl)
        : true;
      if (!permissionGranted) {
        next.api.enabled = false;
        form.elements.apiEnabled.checked = false;
        setStatus(UWE.t(next.language, "options.permissionDenied"));
      }
      await saveSettings(next);
      settings = next;
      applyLanguage(settings.language);
      setStatus(
        permissionGranted
          ? UWE.t(settings.language, "options.saved")
          : UWE.t(settings.language, "options.permissionDenied")
      );
    });

    resetDefaults.addEventListener("click", () => {
      settings = UWE.normalizeSettings(UWE.DEFAULT_SETTINGS);
      populateForm(settings);
      applyLanguage(settings.language);
      setStatus("");
    });

    importProfile.addEventListener("click", async () => {
      setStatus(UWE.t(language.value, "options.importCurrentProfile"));
      const response = await sendMessage({ type: "IMPORT_PROFILE_FROM_ACTIVE_TAB" });
      if (response && response.ok) {
        settings = await loadSettings();
        populateForm(settings);
        applyLanguage(settings.language);
        setStatus(UWE.t(settings.language, "options.importedProfile"));
      } else {
        setStatus(
          `${UWE.t(language.value, "options.importProfileFailed")}: ${
            (response && response.error) || ""
          }`
        );
      }
    });

    openProfile.addEventListener("click", async () => {
      const profileUrl = validatedProfileUrl(form.elements.profileUrl.value);
      if (!profileUrl) {
        setStatus(UWE.t(language.value, "options.profileUrlRequired"));
        return;
      }
      await openUrl(profileUrl);
      setStatus(UWE.t(language.value, "options.openedProfile"));
    });

    testAi.addEventListener("click", async () => {
      const lang = language.value;
      const api = draftApi();
      const permissionGranted = await requestApiPermission(api.baseUrl);
      if (!permissionGranted) {
        setAiStatus(UWE.t(lang, "options.permissionDenied"), true);
        return;
      }
      setAiStatus(UWE.t(lang, "options.aiTesting"));
      testAi.disabled = true;
      try {
        const response = await sendMessage({ type: "TEST_AI_CONFIG", api });
        const passed = Boolean(response && response.ok);
        setAiStatus(
          passed
            ? `${UWE.t(lang, "options.aiTestPassed")}: ${response.text}`
            : `${UWE.t(lang, "options.aiTestFailed")}: ${
                (response && response.error) || ""
              }`,
          !passed
        );
      } catch (error) {
        setAiStatus(`${UWE.t(lang, "options.aiTestFailed")}: ${errorText(error)}`, true);
      } finally {
        testAi.disabled = false;
      }
    });

    fetchModels.addEventListener("click", async () => {
      const lang = language.value;
      const api = draftApi();
      const permissionGranted = await requestApiPermission(api.baseUrl);
      if (!permissionGranted) {
        setAiStatus(UWE.t(lang, "options.permissionDenied"), true);
        return;
      }
      setAiStatus(UWE.t(lang, "options.fetchingModels"));
      fetchModels.disabled = true;
      try {
        const response = await sendMessage({ type: "FETCH_AI_MODELS", api });
        if (response && response.ok && Array.isArray(response.models)) {
          renderModelOptions(response.models);
          await cacheModels(api.baseUrl, response.models);
          setAiStatus(
            UWE.t(lang, "options.modelsLoaded", { count: response.models.length })
          );
          apiModelSelect.focus();
        } else {
          setAiStatus(
            `${UWE.t(lang, "options.modelsFailed")}: ${(response && response.error) || ""}`,
            true
          );
        }
      } catch (error) {
        setAiStatus(`${UWE.t(lang, "options.modelsFailed")}: ${errorText(error)}`, true);
      } finally {
        fetchModels.disabled = false;
      }
    });

    apiModelSelect.addEventListener("change", () => {
      if (apiModelSelect.value) {
        form.elements.apiModel.value = apiModelSelect.value;
      } else {
        form.elements.apiModel.focus();
        form.elements.apiModel.select();
      }
    });

    form.elements.apiModel.addEventListener("input", syncModelSelect);

    language.addEventListener("change", () => {
      applyLanguage(language.value);
    });

    theme.addEventListener("change", () => {
      applyTheme(theme.value);
    });

    ["thresholdApply", "thresholdWatch", "thresholdPass"].forEach((name) => {
      form.elements[name].addEventListener("input", validateThresholdOrder);
    });
  }

  async function sendMessage(message) {
    if (
      typeof chrome === "undefined" ||
      !chrome.runtime ||
      !chrome.runtime.sendMessage
    ) {
      return { ok: false, error: "runtime unavailable" };
    }
    return await chrome.runtime.sendMessage(message);
  }

  async function loadSettings() {
    if (
      typeof chrome === "undefined" ||
      !chrome.storage ||
      !chrome.storage.local
    ) {
      return UWE.normalizeSettings(UWE.DEFAULT_SETTINGS);
    }
    const stored = await chrome.storage.local.get(UWE.SETTINGS_STORAGE_KEY);
    return UWE.normalizeSettings(stored[UWE.SETTINGS_STORAGE_KEY]);
  }

  async function saveSettings(next) {
    if (
      typeof chrome !== "undefined" &&
      chrome.runtime &&
      chrome.runtime.sendMessage
    ) {
      const response = await chrome.runtime.sendMessage({
        type: "SAVE_SETTINGS",
        settings: next
      });
      if (response && response.ok) return;
    }
    if (
      typeof chrome === "undefined" ||
      !chrome.storage ||
      !chrome.storage.local
    ) {
      return;
    }
    await chrome.storage.local.set({ [UWE.SETTINGS_STORAGE_KEY]: next });
  }

  function populateForm(next) {
    form.elements.language.value = next.language;
    form.elements.theme.value = next.theme || "auto";
    form.elements.showBoostBids.checked = next.showBoostBids !== false;
    form.elements.experimentalAutoCollapse.checked = Boolean(
      next.experimentalAutoCollapse
    );
    form.elements.autoCollapseThreshold.value = next.autoCollapseThreshold;
    form.elements.profileSummary.value = next.profileSummary || "";
    form.elements.profileUrl.value = next.profileUrl || "";
    tagEditors.setValue("preferredSkills", next.preferredSkills);
    tagEditors.setValue("avoidedSkills", next.avoidedSkills);
    tagEditors.setValue("preferredProjectTypes", next.preferredProjectTypes);
    tagEditors.setValue("blacklistedPhrases", next.blacklistedPhrases);
    tagEditors.setValue("offPlatformPhrases", next.offPlatformPhrases);
    form.elements.minimumHourlyRate.value = next.minimumHourlyRate;
    form.elements.minimumFixedBudget.value = next.minimumFixedBudget;
    form.elements.weightMatch.value = roundWeight(next.weights.match);
    form.elements.weightClient.value = roundWeight(next.weights.clientQuality);
    form.elements.weightCompetition.value = roundWeight(next.weights.competition);
    form.elements.weightRisk.value = roundWeight(next.weights.risk);
    form.elements.thresholdApply.value = next.thresholds.apply;
    form.elements.thresholdWatch.value = next.thresholds.watch;
    form.elements.thresholdPass.value = next.thresholds.pass;
    form.elements.apiEnabled.checked = next.api.enabled;
    form.elements.apiBaseUrl.value = next.api.baseUrl;
    form.elements.apiModel.value = next.api.model;
    form.elements.apiKey.value = next.api.apiKey;
    profileMeta.textContent = profileMetaText(next);
  }

  function readForm() {
    tagEditors.sync();
    const current = new FormData(form);
    return UWE.normalizeSettings({
      language: current.get("language"),
      theme: current.get("theme"),
      showBoostBids: Boolean(current.get("showBoostBids")),
      experimentalAutoCollapse: Boolean(current.get("experimentalAutoCollapse")),
      autoCollapseThreshold: current.get("autoCollapseThreshold"),
      profileSummary: current.get("profileSummary"),
      profileUrl: current.get("profileUrl"),
      profileUpdatedAt: settings.profileUpdatedAt,
      profileSnapshot: settings.profileSnapshot,
      preferredSkills: current.get("preferredSkills"),
      avoidedSkills: current.get("avoidedSkills"),
      preferredProjectTypes: current.get("preferredProjectTypes"),
      minimumHourlyRate: current.get("minimumHourlyRate"),
      minimumFixedBudget: current.get("minimumFixedBudget"),
      blacklistedPhrases: current.get("blacklistedPhrases"),
      offPlatformPhrases: current.get("offPlatformPhrases"),
      weights: {
        match: current.get("weightMatch"),
        clientQuality: current.get("weightClient"),
        competition: current.get("weightCompetition"),
        risk: current.get("weightRisk")
      },
      thresholds: {
        apply: current.get("thresholdApply"),
        watch: current.get("thresholdWatch"),
        pass: current.get("thresholdPass")
      },
      api: {
        enabled: Boolean(current.get("apiEnabled")),
        baseUrl: current.get("apiBaseUrl"),
        model: current.get("apiModel"),
        apiKey: current.get("apiKey")
      }
    });
  }

  function validateThresholdOrder() {
    const apply = form.elements.thresholdApply;
    const watch = form.elements.thresholdWatch;
    const pass = form.elements.thresholdPass;
    [apply, watch, pass].forEach((field) => field.setCustomValidity(""));
    const values = [apply, watch, pass].map((field) => field.value.trim());
    const valid =
      values.every((value) => value !== "" && Number.isFinite(Number(value))) &&
      Number(apply.value) >= Number(watch.value) &&
      Number(watch.value) >= Number(pass.value);
    if (valid) {
      if (status.textContent === UWE.t(language.value, "options.thresholdOrderError")) {
        setStatus("");
      }
      return true;
    }
    const message = UWE.t(language.value, "options.thresholdOrderError");
    [apply, watch, pass].forEach((field) => field.setCustomValidity(message));
    setStatus(message);
    apply.reportValidity();
    return false;
  }

  // Call this directly from a click handler: Chrome only shows the
  // permission prompt while the user gesture is still active.
  async function requestApiPermission(baseUrl) {
    if (!baseUrl || typeof chrome === "undefined" || !chrome.permissions) {
      return true;
    }
    let originPattern = "";
    try {
      const url = new URL(baseUrl);
      originPattern = `${url.origin}/*`;
    } catch (_) {
      return true;
    }
    return await chrome.permissions.request({ origins: [originPattern] });
  }

  function draftApi() {
    return {
      baseUrl: String(form.elements.apiBaseUrl.value || "").trim(),
      model: String(form.elements.apiModel.value || "").trim(),
      apiKey: String(form.elements.apiKey.value || "")
    };
  }

  function renderModelOptions(models) {
    const current = String(form.elements.apiModel.value || "").trim();
    const custom = apiModelSelect.querySelector('option[value=""]');
    apiModelSelect.textContent = "";
    if (custom) apiModelSelect.append(custom);
    models.forEach((model) => {
      const option = document.createElement("option");
      option.value = model;
      option.textContent = model;
      apiModelSelect.append(option);
    });
    apiModelSelect.hidden = models.length === 0;
    if (!current && models.length) {
      form.elements.apiModel.value = models[0];
    }
    syncModelSelect();
  }

  function syncModelSelect() {
    const value = String(form.elements.apiModel.value || "").trim();
    const match = Array.from(apiModelSelect.options).find(
      (option) => option.value && option.value === value
    );
    apiModelSelect.value = match ? match.value : "";
  }

  async function restoreCachedModels() {
    if (typeof chrome === "undefined" || !chrome.storage || !chrome.storage.local) {
      return;
    }
    const stored = await chrome.storage.local.get(MODEL_CACHE_KEY);
    const cache = stored && stored[MODEL_CACHE_KEY];
    if (
      cache &&
      Array.isArray(cache.models) &&
      cache.baseUrl === String(form.elements.apiBaseUrl.value || "").trim()
    ) {
      renderModelOptions(cache.models.map(String));
    }
  }

  async function cacheModels(baseUrl, models) {
    if (typeof chrome === "undefined" || !chrome.storage || !chrome.storage.local) {
      return;
    }
    await chrome.storage.local.set({
      [MODEL_CACHE_KEY]: { baseUrl, models, fetchedAt: new Date().toISOString() }
    });
  }

  function errorText(error) {
    return error && error.message ? error.message : String(error || "");
  }

  function validatedProfileUrl(value) {
    return UWE.normalizeProfileUrl
      ? UWE.normalizeProfileUrl(value)
      : String(value || "").trim();
  }

  async function openUrl(url) {
    if (
      typeof chrome !== "undefined" &&
      chrome.tabs &&
      chrome.tabs.create
    ) {
      await chrome.tabs.create({ url });
      return;
    }
    window.open(url, "_blank", "noopener");
  }

  function applyLanguage(nextLanguage) {
    const lang = nextLanguage === "zh" ? "zh" : "en";
    document.documentElement.lang = lang === "zh" ? "zh-CN" : "en";
    document.querySelectorAll("[data-i18n]").forEach((element) => {
      element.textContent = UWE.t(lang, element.getAttribute("data-i18n"));
    });
    applyTheme(form.elements.theme.value);
  }

  function applyTheme(nextTheme) {
    const resolved = ["auto", "light", "dark"].includes(nextTheme)
      ? nextTheme
      : "auto";
    if (resolved === "auto") {
      document.documentElement.removeAttribute("data-theme");
      return;
    }
    document.documentElement.setAttribute("data-theme", resolved);
  }

  function setAiStatus(message, isError = false) {
    if (!aiStatus) {
      setStatus(message);
      return;
    }
    aiStatus.textContent = message || "";
    aiStatus.classList.toggle("is-error", Boolean(isError));
  }

  function setStatus(message) {
    status.textContent = message || "";
  }

  function profileMetaText(next) {
    const pieces = [];
    if (next.profileUrl) {
      pieces.push(next.profileUrl);
    }
    if (next.profileUpdatedAt) {
      pieces.push(
        `${UWE.t(next.language, "options.profileUpdated")}: ${new Date(
          next.profileUpdatedAt
        ).toLocaleString()}`
      );
    }
    return pieces.join(" | ");
  }

  function roundWeight(value) {
    return Math.round(Number(value || 0) * 100) / 100;
  }
})(typeof globalThis !== "undefined" ? globalThis : window);
