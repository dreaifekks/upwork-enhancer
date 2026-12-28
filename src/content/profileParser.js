(function attachProfileParser(root) {
  function cleanText(value) {
    return String(value || "")
      .replace(/\s+/g, " ")
      .trim();
  }

  function textOf(node) {
    if (!node) return "";
    if (!node.querySelectorAll) {
      return cleanText(node.textContent);
    }
    const clone = node.cloneNode(true);
    clone
      .querySelectorAll(
        ".uwe-card-panel, .uwe-sidebar, .uwe-badge, [data-uwe-job-id]"
      )
      .forEach((element) => element.remove());
    return cleanText(clone.textContent);
  }

  function firstText(rootNode, selectors) {
    if (!rootNode || !rootNode.querySelector) return "";
    for (const selector of selectors) {
      const element = rootNode.querySelector(selector);
      const value = textOf(element);
      if (value) return value;
    }
    return "";
  }

  function documentUrl(doc) {
    if (root.location && root.location.href) return root.location.href;
    return doc && doc.location && doc.location.href ? doc.location.href : "";
  }

  function parseSkills(rootNode) {
    if (!rootNode || !rootNode.querySelectorAll) return [];
    const selectors = [
      '[data-test*="skill"]',
      '[data-cy*="skill"]',
      ".air3-token",
      ".up-skill-badge",
      ".skill",
      "a[href*='q=']"
    ];
    const values = [];
    for (const selector of selectors) {
      rootNode.querySelectorAll(selector).forEach((element) => {
        const value = textOf(element);
        if (value && value.length <= 48 && !/\$|proposal|posted/i.test(value)) {
          values.push(value);
        }
      });
    }
    return Array.from(new Set(values)).slice(0, 20);
  }

  function profileUrlFromDocument(doc) {
    const currentUrl = documentUrl(doc);
    if (/\/freelancers\/~[A-Za-z0-9]+/.test(currentUrl)) return currentUrl;

    const publicProfileLink =
      doc && doc.querySelector && doc.querySelector('a[href*="/freelancers/~"]');
    const href =
      publicProfileLink &&
      (publicProfileLink.getAttribute("href") || publicProfileLink.href);
    if (!href) return currentUrl;
    if (/^https?:\/\//i.test(href)) return href;
    if (href.startsWith("/")) return `https://www.upwork.com${href}`;

    try {
      return new URL(href, currentUrl || "https://www.upwork.com").toString();
    } catch (_) {
      return currentUrl;
    }
  }

  function titleProfileParts(doc) {
    const title = String((doc && doc.title) || "");
    const match = title.match(/^(.+?)\s+-\s+(.+?)\s+-\s+Upwork Freelancer/i);
    if (!match) return { name: "", title: "" };
    return {
      name: cleanText(match[1]),
      title: cleanText(match[2])
    };
  }

  function parseProfileOverview(rootNode, fullText, hourlyRate, title) {
    const candidates = rootNode && rootNode.querySelectorAll
      ? Array.from(
          rootNode.querySelectorAll(
            "[data-test*='overview'], [data-test*='description'], p"
          )
        )
          .map(textOf)
          .filter(
            (value) =>
              value.length >= 80 &&
              !/freelancer plus|profile visibility|boost your profile|project catalog/i.test(
                value
              )
          )
          .sort((a, b) => b.length - a.length)
      : [];

    if (candidates[0]) return candidates[0].slice(0, 1800);

    let source = "";
    if (hourlyRate && fullText.includes(hourlyRate)) {
      source = fullText.slice(fullText.indexOf(hourlyRate) + hourlyRate.length);
    } else if (title && fullText.includes(title)) {
      source = fullText.slice(fullText.indexOf(title) + title.length);
    }

    return cleanText(
      source.split(/Portfolio|Work history|Skills|Your project catalog|Testimonials/i)[0]
    ).slice(0, 1800);
  }

  function parseProfileLanguages(fullText) {
    const names = [
      "English",
      "Chinese",
      "Japanese",
      "Spanish",
      "French",
      "German",
      "Portuguese",
      "Russian",
      "Korean",
      "Arabic"
    ];
    const pattern = new RegExp(
      `\\b(${names.join("|")}):\\s*([\\s\\S]{1,70}?)(?=\\b(?:${names.join(
        "|"
      )}):|Verifications|Licenses|Education|Linked accounts|$)`,
      "gi"
    );
    return Array.from(fullText.matchAll(pattern))
      .map((match) => `${match[1]}: ${cleanText(match[2])}`)
      .filter((value) => value.length <= 80)
      .slice(0, 10);
  }

  function parseProfilePortfolio(rootNode) {
    if (!rootNode || !rootNode.querySelectorAll) return [];
    const containers = Array.from(
      rootNode.querySelectorAll(
        "[data-test*='portfolio'], [data-test*='project-catalog'], section"
      )
    ).filter((element) => {
      const text = textOf(element).slice(0, 180);
      return /portfolio|project catalog/i.test(text);
    });
    const items = [];
    const seen = new Set();

    containers.forEach((container) => {
      const candidates = Array.from(
        container.querySelectorAll(
          "[data-test*='portfolio-item'], [data-test*='project'], article, li"
        )
      ).filter((element) => element !== container);
      const itemNodes = candidates.length ? candidates : [container];

      itemNodes.forEach((item) => {
        const title = firstText(item, [
          "h3",
          "h4",
          "h5",
          "a[href]",
          "[data-test*='title']"
        ]);
        const description = textOf(item);
        const key = cleanText([title, description].join(" ")).slice(0, 180);
        if (!key || seen.has(key)) return;
        if (!/portfolio|project catalog/i.test(description) && !title) return;
        seen.add(key);
        items.push({
          title: title || cleanText(description).slice(0, 80),
          description: cleanText(description).slice(0, 1200),
          skills: parseSkills(item).slice(0, 12)
        });
      });
    });

    return items.slice(0, 12);
  }

  function parseProfileLocation(fullText) {
    const match = fullText.match(
      /([A-Z][A-Za-z\s.'-]+,\s*[A-Z][A-Za-z\s.'-]+)\s*[–-]\s*\d{1,2}:\d{2}/
    );
    return match ? cleanText(match[1].replace(/\s+,/g, ",")) : "";
  }

  function isLikelyProfilePage(doc) {
    const url = documentUrl(doc);
    if (/\/freelancers\/~[A-Za-z0-9]+/.test(url)) return true;
    if (doc && doc.querySelector && doc.querySelector('a[href*="/freelancers/~"]')) {
      return true;
    }
    const bodyText = textOf((doc && doc.body) || null).slice(0, 4000);
    return /Profile settings|See public view|Work history|Your project catalog/i.test(
      bodyText
    );
  }

  function parseFreelancerProfile(doc) {
    const rootNode =
      (doc.querySelector && doc.querySelector("[data-test*='profile']")) ||
      (doc.querySelector && doc.querySelector("main")) ||
      doc.body;
    const fullText = textOf(rootNode);
    const parts = titleProfileParts(doc);
    const hourlyRate = (fullText.match(/\$\s*\d+(?:\.\d+)?\s*\/hr/i) || [])[0] || "";
    const title =
      parts.title ||
      firstText(rootNode, [
        "[data-test*='title']",
        "h1",
        "h2",
        "[role='heading']"
      ]);
    const overview = parseProfileOverview(rootNode, fullText, hourlyRate, title);
    const snapshot = {
      name: parts.name || firstText(rootNode, ["h1"]) || "",
      title,
      overview,
      hourlyRate: cleanText(hourlyRate),
      skills: parseSkills(rootNode).slice(0, 30),
      portfolio: parseProfilePortfolio(rootNode),
      languages: parseProfileLanguages(fullText),
      location: parseProfileLocation(fullText),
      profileUrl: profileUrlFromDocument(doc),
      updatedAt: new Date().toISOString()
    };

    const currentNamespace = root.UpworkEnhancer || {};
    return {
      ...snapshot,
      summary: currentNamespace.profileSummaryFromSnapshot
        ? currentNamespace.profileSummaryFromSnapshot(snapshot)
        : [title, overview, snapshot.skills.join(", ")].filter(Boolean).join("\n")
    };
  }

  const api = {
    profileUrlFromDocument,
    isLikelyProfilePage,
    parseFreelancerProfile
  };

  root.UpworkEnhancer = { ...(root.UpworkEnhancer || {}), ...api };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : window);
