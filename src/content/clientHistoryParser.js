(function attachClientHistoryParser(root) {
  const namespace = root.UpworkEnhancer || {};
  const HISTORY_ENTRY_LIMIT = 20;
  const OTHER_OPEN_JOBS_LIMIT = 20;
  const CLIENT_TAIL_PATTERN =
    /\b(?:client['’]?s\s+recent\s+history|other\s+open\s+jobs\s+by\s+this\s+client)\b/i;
  const MAJOR_SECTION_HEADING_RE =
    /^(?:about\s+the\s+client|activity\s+on\s+this\s+job|client['’]?s\s+recent\s+history|other\s+open\s+jobs(?:\s+by\s+this\s+client)?|skills\s+and\s+expertise|summary|job\s+description|upgrade\s+your\s+membership|bid\s+range|job\s+link|similar\s+jobs|boost\s+your\s+proposal)\b/i;
  const BLOCK_TAGS = new Set([
    "ADDRESS", "ARTICLE", "ASIDE", "BLOCKQUOTE", "DD", "DIV", "DL", "DT",
    "FIELDSET", "FIGCAPTION", "FIGURE", "FOOTER", "FORM", "H1", "H2", "H3",
    "H4", "H5", "H6", "HEADER", "HR", "LI", "MAIN", "NAV", "OL", "P", "PRE",
    "SECTION", "TABLE", "TBODY", "TD", "TFOOT", "TH", "THEAD", "TR", "UL"
  ]);
  const ENTRY_METRIC_RE =
    /(?:billed\s*:|fixed[-\s]?price|\d+(?:\.\d+)?\s*(?:hrs?|hours?)\s*@|stars?\b|out\s+of\s+5|of\s+5|rating(?:\s+is|\s*:)\s*\d|in\s+progress)/i;
  const CONTRACT_SETTLEMENT_RE =
    /(?:billed\s*:|fixed[-\s]?price|\d+(?:\.\d+)?\s*(?:hrs?|hours?)\s*@|\bin\s+progress\b)/i;
  const SEMANTIC_ENTRY_SELECTOR =
    ".history-item, article, li, [data-test*='history-item'], [data-test*='feedback-item'], .air3-card-section, .up-card-section";
  const SEMANTIC_ITEM_SELECTOR =
    ".history-item, article, li, [data-test*='history-item'], [data-test*='feedback-item']";

  function cleanText(value) {
    return String(value || "")
      .replace(/\s+/g, " ")
      .trim();
  }

  function isExtensionNode(node) {
    if (!node) return false;
    if (node.classList) {
      if (
        node.classList.contains("uwe-card-panel") ||
        node.classList.contains("uwe-sidebar") ||
        node.classList.contains("uwe-badge")
      ) {
        return true;
      }
    }
    return Boolean(node.hasAttribute && node.hasAttribute("data-uwe-job-id"));
  }

  function normalizeMultiline(raw) {
    return String(raw || "")
      .replace(/\r\n?/g, "\n")
      .split("\n")
      .map((line) => cleanText(line))
      .filter(Boolean)
      .join("\n");
  }

  function extractNodeText(node, preserveNewlines) {
    if (!node) return "";
    if (!node.childNodes || !node.childNodes.length) {
      if (!node.querySelectorAll) {
        return preserveNewlines ? normalizeMultiline(node.textContent) : cleanText(node.textContent);
      }
      const clone = node.cloneNode(true);
      clone
        .querySelectorAll(
          ".uwe-card-panel, .uwe-sidebar, .uwe-badge, [data-uwe-job-id]"
        )
        .forEach((element) => element.remove());
      return preserveNewlines ? normalizeMultiline(clone.textContent) : cleanText(clone.textContent);
    }

    const sep = preserveNewlines ? "\n" : " ";
    const parts = [];
    const walk = (cur) => {
      if (!cur) return;
      if (cur.nodeType === 3) {
        if (cur.nodeValue) parts.push(cur.nodeValue);
        return;
      }
      if (cur.nodeType !== 1) return;
      if (isExtensionNode(cur)) return;
      const tag = String(cur.tagName || "").toUpperCase();
      if (tag === "SCRIPT" || tag === "STYLE") return;
      if (tag === "BR") {
        parts.push(sep);
        return;
      }
      const isBlock = BLOCK_TAGS.has(tag);
      if (isBlock) parts.push(sep);
      const children = cur.childNodes || [];
      for (let i = 0; i < children.length; i += 1) {
        walk(children[i]);
      }
      if (isBlock) parts.push(sep);
    };
    walk(node);
    const joined = parts.join("");
    return preserveNewlines ? normalizeMultiline(joined) : cleanText(joined);
  }

  function textOf(node) {
    return extractNodeText(node, false);
  }

  function absoluteUrl(value) {
    if (!value) return "";
    try {
      const base =
        root.location && root.location.href
          ? root.location.href
          : "https://www.upwork.com/";
      return new URL(value, base).toString();
    } catch (_) {
      return "";
    }
  }

  function jobPathnameOf(value) {
    const raw = String(value || "").trim();
    if (!raw) return "";
    try {
      const base =
        root.location && root.location.href
          ? root.location.href
          : "https://www.upwork.com/";
      return new URL(raw, base).pathname || "";
    } catch (_) {
      return raw.split(/[?#]/)[0] || "";
    }
  }

  function isJobPathnameUrl(value) {
    const pathname = jobPathnameOf(value);
    return (
      /^\/jobs\/[^/?#]+/i.test(pathname) ||
      /\/details\/~[A-Za-z0-9_]+/i.test(pathname)
    );
  }

  function extractJobIdFromUrl(url) {
    const source = String(url || "").trim();
    if (!source) return "";
    if (/^~[A-Za-z0-9_]+$/.test(source)) return source;
    if (!isJobPathnameUrl(source)) return "";
    const pathname = jobPathnameOf(source);
    const tildeMatch = pathname.match(/~[A-Za-z0-9_]+/);
    if (tildeMatch) return tildeMatch[0];
    const pathMatch = pathname.match(/^\/jobs\/([^/?#]+)/i);
    return pathMatch ? decodeURIComponent(pathMatch[1]) : "";
  }

  function parseMoney(raw) {
    if (raw === null || raw === undefined || raw === "") return null;
    const cleaned = String(raw).replace(/[$,\s]/g, "");
    const match = cleaned.match(/^(\d+(?:\.\d+)?)([kKmM])?$/);
    if (!match) return null;
    const amount = Number(match[1]);
    if (!Number.isFinite(amount)) return null;
    const suffix = (match[2] || "").toLowerCase();
    if (suffix === "k") return amount * 1000;
    if (suffix === "m") return amount * 1000000;
    return amount;
  }

  function round2(value) {
    return Math.round(value * 100) / 100;
  }

  function ownJobText(fullText) {
    const text = String(fullText || "");
    const idx = text.search(CLIENT_TAIL_PATTERN);
    return idx > 0 ? text.slice(0, idx) : text;
  }

  function parseRelativeTimeHours(label) {
    const source = cleanText(label).toLowerCase();
    if (!source) return null;
    if (
      /^(?:just\s+now|moments?\s+ago|a\s+moment\s+ago|less\s+than\s+a\s+minute\s+ago|(?:a|an|one|\d+)\s*seconds?\s+ago)$/.test(
        source
      )
    ) {
      return 0.05;
    }
    if (/^yesterday$/.test(source)) {
      return 24;
    }
    const match = source.match(
      /(?:about\s+|over\s+|~\s*)?(a|an|one|\d+)\s*(minute|minutes|min|mins|hour|hours|hr|hrs|day|days|week|weeks|wk|wks|month|months|mo|mos)\s+ago/
    );
    if (!match) return null;
    const rawCount = match[1];
    const amount =
      rawCount === "a" || rawCount === "an" || rawCount === "one"
        ? 1
        : Number(rawCount);
    if (!Number.isFinite(amount)) return null;
    const unit = match[2];
    if (unit.startsWith("min")) return round2(amount / 60);
    if (unit.startsWith("h")) return round2(amount);
    if (unit.startsWith("d")) return round2(amount * 24);
    if (unit.startsWith("w")) return round2(amount * 24 * 7);
    if (unit.startsWith("mo")) return round2(amount * 24 * 30);
    return null;
  }

  function isAfterNode(anchor, target) {
    if (!anchor || !target || anchor === target) return false;
    if (anchor.contains && anchor.contains(target)) return false;
    if (typeof anchor.compareDocumentPosition === "function") {
      return Boolean(anchor.compareDocumentPosition(target) & 4);
    }
    return true;
  }

  function collectSectionSlice(rootNode, headingPattern) {
    if (!rootNode || !rootNode.querySelectorAll) return null;
    const headings = Array.from(
      rootNode.querySelectorAll("h1, h2, h3, h4, h5, [role='heading']")
    ).filter(
      (el) =>
        !(el.closest && el.closest(".uwe-sidebar, .uwe-card-panel, .uwe-badge"))
    );
    const headingIdx = headings.findIndex((el) => headingPattern.test(textOf(el)));
    if (headingIdx < 0) return null;
    const heading = headings[headingIdx];
    const nextHeading =
      headings
        .slice(headingIdx + 1)
        .find(
          (el) =>
            !(heading.contains && heading.contains(el)) &&
            MAJOR_SECTION_HEADING_RE.test(textOf(el))
        ) || null;

    let container = heading.parentElement || rootNode;
    let current = heading.parentElement;
    while (current && current !== rootNode && current !== rootNode.ownerDocument?.body) {
      if (nextHeading && current.contains && current.contains(nextHeading)) {
        container = current;
        break;
      }
      const len = textOf(current).length;
      if (
        (current.matches &&
          current.matches("section, aside, article, .air3-card-section, .up-card-section, .client-history")) ||
        len >= textOf(heading).length + 20
      ) {
        container = current;
        break;
      }
      current = current.parentElement;
      if (current) container = current;
    }

    const sharedContainer = Boolean(
      container &&
        container.contains &&
        headings.some(
          (el) =>
            el !== heading &&
            !(heading.contains && heading.contains(el)) &&
            MAJOR_SECTION_HEADING_RE.test(textOf(el)) &&
            container.contains(el)
        )
    );
    return { container, heading, nextHeading, sharedContainer };
  }

  function isWithinSlice(el, slice) {
    if (!el || !slice) return false;
    if (el === slice.heading || el === slice.nextHeading) return false;
    if (el.closest && el.closest(".uwe-sidebar, .uwe-card-panel, .uwe-badge")) {
      return false;
    }
    if (!slice.sharedContainer) {
      if (
        slice.nextHeading &&
        ((el.contains && el.contains(slice.nextHeading)) ||
          (slice.nextHeading.contains && slice.nextHeading.contains(el)))
      ) {
        return false;
      }
      return true;
    }
    if (!isAfterNode(slice.heading, el)) return false;
    if (slice.nextHeading) {
      if (el.contains && el.contains(slice.nextHeading)) return false;
      if (slice.nextHeading.contains && slice.nextHeading.contains(el)) return false;
      if (!isAfterNode(el, slice.nextHeading)) return false;
    }
    return true;
  }

  function sliceText(slice, preserveNewlines) {
    if (!slice || !slice.container) return "";
    if (!slice.sharedContainer) {
      return extractNodeText(slice.container, preserveNewlines);
    }
    if (!slice.container.childNodes || !slice.container.childNodes.length) {
      return extractNodeText(slice.container, preserveNewlines);
    }
    const sep = preserveNewlines ? "\n" : " ";
    const parts = [];
    let started = false;
    let stopped = false;
    const walk = (cur) => {
      if (!cur || stopped) return;
      if (cur === slice.nextHeading) {
        stopped = true;
        return;
      }
      if (cur === slice.heading) {
        started = true;
        return;
      }
      if (cur.nodeType === 3) {
        if (started && cur.nodeValue) parts.push(cur.nodeValue);
        return;
      }
      if (cur.nodeType !== 1 || isExtensionNode(cur)) return;
      const tag = String(cur.tagName || "").toUpperCase();
      if (tag === "SCRIPT" || tag === "STYLE") return;
      if (tag === "BR") {
        if (started) parts.push(sep);
        return;
      }
      const isBlock = BLOCK_TAGS.has(tag);
      if (started && isBlock) parts.push(sep);
      const children = cur.childNodes || [];
      for (let i = 0; i < children.length && !stopped; i += 1) {
        walk(children[i]);
      }
      if (started && isBlock) parts.push(sep);
    };
    walk(slice.container);
    const joined = parts.join("");
    return preserveNewlines ? normalizeMultiline(joined) : cleanText(joined);
  }

  function parseClientAboutSignals(rootNode, fullText, otherOpenJobs) {
    const aboutSlice = collectSectionSlice(rootNode, /\babout\s+the\s+client\b/i);
    const sectionText = aboutSlice ? sliceText(aboutSlice, false) : "";
    const combinedText = cleanText(fullText || (rootNode ? textOf(rootNode) : ""));
    const sources = sectionText ? [sectionText, combinedText] : [combinedText];

    let clientAverageHourlyRate = null;
    for (const src of sources) {
      const match =
        src.match(
          /\$\s*(\d+(?:,\d{3})*(?:\.\d+)?)\s*\/?\s*(?:hr|hour)\s+avg\.?\s+hourly\s+rate\s+paid\b/i
        ) ||
        src.match(
          /\bavg\.?\s+hourly\s+rate\s+paid\s*:?\s*\$\s*(\d+(?:,\d{3})*(?:\.\d+)?)(?:\s*\/?\s*(?:hr|hour))?/i
        ) ||
        src.match(
          /\$\s*(\d+(?:,\d{3})*(?:\.\d+)?)\s*(?:\/\s*(?:hr|hour))?\s+average\s+hourly\s+rate\s+paid\b/i
        );
      if (match) {
        const parsed = parseMoney(match[1]);
        if (parsed !== null && parsed > 0) {
          clientAverageHourlyRate = round2(parsed);
          break;
        }
      }
    }

    let clientOpenJobs = null;
    for (const src of sources) {
      const cleanedSrc = src.replace(
        /\bother\s+open\s+jobs\s+by\s+this\s+client(?:\s*\(\s*\d+\s*\))?/gi,
        " "
      );
      const match =
        cleanedSrc.match(/\b(\d+)\s+open\s+jobs?\b/i) ||
        cleanedSrc.match(/\bopen\s+jobs?\s*:\s*(\d+)\b/i);
      if (match) {
        const count = Number(match[1]);
        if (Number.isFinite(count) && count >= 0) {
          clientOpenJobs = count;
          break;
        }
      }
    }

    if (clientOpenJobs === null) {
      if (Array.isArray(otherOpenJobs) && otherOpenJobs.length > 0) {
        clientOpenJobs = otherOpenJobs.length + 1;
      } else {
        const otherHeaderMatch = combinedText.match(
          /\bother\s+open\s+jobs\s+by\s+this\s+client\s*\(\s*(\d+)\s*\)/i
        );
        if (otherHeaderMatch) {
          const otherCount = Number(otherHeaderMatch[1]);
          if (Number.isFinite(otherCount) && otherCount > 0) {
            clientOpenJobs = otherCount + 1;
          }
        }
      }
    }

    return {
      clientAverageHourlyRate,
      clientOpenJobs
    };
  }

  function extractActivitySegment(ownText) {
    const idx = ownText.search(/\bactivity\s+on\s+this\s+job\b/i);
    if (idx < 0) return "";
    const after = ownText.slice(idx);
    const endIdx = after
      .slice(20)
      .search(
        /\b(?:about\s+the\s+client|upgrade\s+your\s+membership|skills\s+and\s+expertise|bid\s+range|job\s+link)\b/i
      );
    return endIdx >= 0 ? after.slice(0, endIdx + 20) : after;
  }

  function parseFlexibleStat(primaryText, fallbackText, labelPattern, allowSpaceAfter) {
    const colonRe = new RegExp(`(?:${labelPattern})\\s*:\\s*(\\d+)\\b`, "i");
    const prefixNumRe = new RegExp(`\\b(\\d+)\\s+(?:${labelPattern})\\b`, "i");
    const spaceRe = allowSpaceAfter
      ? new RegExp(`(?:${labelPattern})\\s+(\\d+)\\b`, "i")
      : null;

    const candidates = [primaryText, fallbackText].filter(Boolean);
    for (const src of candidates) {
      const m1 = src.match(colonRe);
      if (m1) return Number(m1[1]);
      const m2 = src.match(prefixNumRe);
      if (m2) return Number(m2[1]);
      if (spaceRe) {
        const m3 = src.match(spaceRe);
        if (m3) return Number(m3[1]);
      }
    }
    return null;
  }

  function parseJobActivitySignals(rootNode, fullText) {
    const domText =
      rootNode && rootNode.childNodes && rootNode.childNodes.length
        ? extractNodeText(rootNode, false)
        : "";
    const raw = cleanText(domText || fullText || (rootNode ? textOf(rootNode) : ""));
    const scoped = ownJobText(raw);
    const activitySlice = collectSectionSlice(
      rootNode,
      /\bactivity\s+on\s+this\s+job\b/i
    );
    const rawActivityText = activitySlice ? sliceText(activitySlice, false) : "";
    const activityText = ownJobText(rawActivityText) || extractActivitySegment(scoped);

    const viewedSource = activityText || scoped;
    const viewedMatch =
      viewedSource.match(
        /\blast\s+viewed\s+by\s+client\s*:?\s*(just\s+now|moments?\s+ago|a\s+moment\s+ago|yesterday|less\s+than\s+a\s+minute\s+ago|(?:about\s+|over\s+|~\s*)?(?:a|an|one|\d+)\s*(?:seconds?|minutes?|mins?|hours?|hrs?|days?|weeks?|wks?|months?|mos?)\s+ago)\b/i
      ) ||
      scoped.match(
        /\blast\s+viewed\s+by\s+client\s*:?\s*(just\s+now|moments?\s+ago|a\s+moment\s+ago|yesterday|less\s+than\s+a\s+minute\s+ago|(?:about\s+|over\s+|~\s*)?(?:a|an|one|\d+)\s*(?:seconds?|minutes?|mins?|hours?|hrs?|days?|weeks?|wks?|months?|mos?)\s+ago)\b/i
      );

    const lastViewedByClient = viewedMatch ? cleanText(viewedMatch[1]) : "";
    const lastViewedHours = lastViewedByClient
      ? parseRelativeTimeHours(lastViewedByClient)
      : null;

    const interviewMatch =
      (activityText &&
        activityText.match(/\b(?:interviewing|interviews?)\s*:?\s*(\d+)\b/i)) ||
      scoped.match(/\b(?:interviewing|interviews?)\s*:?\s*(\d+)\b/i);
    const interviewCount = interviewMatch ? Number(interviewMatch[1]) : null;

    const unansweredMatch =
      (activityText &&
        activityText.match(/\bunanswered\s+invites?\s*:?\s*(\d+)\b/i)) ||
      scoped.match(/\bunanswered\s+invites?\s*:?\s*(\d+)\b/i);
    const unansweredInviteCount = unansweredMatch
      ? Number(unansweredMatch[1])
      : null;

    const strippedForInvites = (src) =>
      String(src || "").replace(/\bunanswered\s+invites?\s*:?\s*\d+\b/gi, " ");
    const inviteMatch =
      (activityText &&
        strippedForInvites(activityText).match(
          /\binvites?(?:\s+sent)?\s*:?\s*(\d+)\b/i
        )) ||
      strippedForInvites(scoped).match(
        /\binvites?\s+sent\s*:?\s*(\d+)\b/i
      ) ||
      strippedForInvites(scoped).match(/\binvites?\s*:\s*(\d+)\b/i);
    const inviteCount = inviteMatch ? Number(inviteMatch[1]) : null;

    const hiredMatch =
      (activityText && activityText.match(/\bhired\s*:?\s*(\d+)\b(?!\s*%)/i)) ||
      scoped.match(/\bhired\s*:\s*(\d+)\b/i);
    const hiredCount = hiredMatch ? Number(hiredMatch[1]) : null;

    const shortlistedCount = parseFlexibleStat(
      activityText,
      scoped,
      "\\bshortlisted(?:\\s+proposals?)?",
      Boolean(activityText)
    );
    const archivedCount = parseFlexibleStat(
      activityText,
      scoped,
      "\\barchived(?:\\s+proposals?)?",
      Boolean(activityText)
    );
    const proposalsUnopened = parseFlexibleStat(
      activityText,
      scoped,
      "\\bunopened(?:\\s+proposals?)?|\\bproposals?\\s+unopened",
      Boolean(activityText)
    );

    const stripUnopenedAndViewed = (src) =>
      String(src || "")
        .replace(
          /\blast\s+viewed\s+by\s+client\s*:?\s*(?:just\s+now|moments?\s+ago|a\s+moment\s+ago|yesterday|less\s+than\s+a\s+minute\s+ago|(?:about\s+|over\s+|~\s*)?(?:a|an|one|\d+)\s*(?:seconds?|minutes?|mins?|hours?|hrs?|days?|weeks?|wks?|months?|mos?)\s+ago)?/gi,
          " "
        )
        .replace(/\b\d+\s+unopened\b/gi, " ")
        .replace(/\bunopened\s*:?\s*\d+\b/gi, " ");
    const proposalsOpened = parseFlexibleStat(
      stripUnopenedAndViewed(activityText),
      stripUnopenedAndViewed(scoped),
      "\\bopened(?:\\s+proposals?)?|\\bproposals?\\s+(?:opened|viewed)|\\bviewed\\s+proposals?",
      Boolean(activityText)
    );

    return {
      lastViewedByClient,
      lastViewedHours,
      interviewCount,
      inviteCount,
      unansweredInviteCount,
      hiredCount,
      shortlistedCount,
      archivedCount,
      proposalsOpened,
      proposalsUnopened
    };
  }

  function extractRatingsFromText(text) {
    const ratings = [];
    const source = String(text || "");
    const patterns = [
      /(?:rating(?:\s+is)?\s*:?\s*)?(\d(?:\.\d+)?)\s*(?:out\s+of\s+5|of\s+5|\/\s*5|stars?)\b/gi,
      /\brating(?:\s+is|\s*:)\s*(\d(?:\.\d+)?)\b/gi
    ];
    patterns.forEach((pattern) => {
      for (const match of source.matchAll(pattern)) {
        const value = Number(match[1]);
        if (Number.isFinite(value) && value >= 1 && value <= 5) {
          ratings.push(round2(value));
        }
      }
    });
    return ratings;
  }

  function extractDomRatings(node) {
    if (!node || !node.querySelectorAll) return [];
    const ratings = [];
    const elements = [node, ...Array.from(node.querySelectorAll("[aria-label], [title]"))];
    elements.forEach((el) => {
      if (el.closest && el.closest(".uwe-sidebar, .uwe-card-panel, .uwe-badge")) return;
      const aria = el.getAttribute ? el.getAttribute("aria-label") : "";
      const title = el.getAttribute ? el.getAttribute("title") : "";
      ratings.push(...extractRatingsFromText(aria));
      ratings.push(...extractRatingsFromText(title));
    });
    return ratings;
  }

  function normalizeFreelancerKey(value) {
    return cleanText(value)
      .toLowerCase()
      .replace(/[^a-z0-9~]+/g, " ")
      .trim();
  }

  function extractEntryTitleFromText(rawText) {
    const text = cleanText(rawText);
    if (!text) return "";
    const cutoff = text.search(
      /\b(?:(?:to|from)\s+freelancer\s*:|(?:client|freelancer)\s+feedback\s*:|no\s+feedback\b|billed\s*:|fixed[-\s]?price\b|\d+(?:\.\d+)?\s*(?:hrs?|hours?)\s*@|job\s+in\s+progress\b|in\s+progress\b|rating(?:\s+is)?\s*:?\s*\d\b|\d(?:\.\d+)?\s*(?:stars?|out\s+of\s+5|of\s+5)\b|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\s+\d{4}\b)/i
    );
    const candidate = cleanText(
      cutoff === 0 ? "" : cutoff > 0 ? text.slice(0, cutoff) : text.slice(0, 140)
    );
    return candidate.replace(/[-|:•·]+$/, "").trim();
  }

  function stripEntryMetadataForFeedback(rawText, title, freelancerName) {
    let text = String(rawText || "");
    if (title && title.length >= 4) {
      const escapedTitle = title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      text = text.replace(new RegExp(escapedTitle, "ig"), " ");
    }
    if (freelancerName && freelancerName.length >= 3) {
      const escapedName = freelancerName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      text = text.replace(new RegExp(escapedName, "ig"), " ");
    }
    text = text
      .replace(
        /\bbilled\s*:?\s*(?:[A-Z][A-Za-z'’.-]+(?:\s+[A-Z][A-Za-z'’.-]*\.?)?\s+)?\$\s*\d+(?:,\d{3})*(?:\.\d+)?\.?/gi,
        " "
      )
      .replace(/\bfixed[-\s]?price\s*:?\s*\$\s*\d+(?:,\d{3})*(?:\.\d+)?\.?/gi, " ")
      .replace(/\$\s*\d+(?:,\d{3})*(?:\.\d+)?\s*fixed[-\s]?price\b\.?/gi, " ")
      .replace(
        /\b\d+(?:,\d{3})*(?:\.\d+)?\s*(?:hrs?|hours?)\s*(?:@\s*\$\s*\d+(?:,\d{3})*(?:\.\d+)?(?:\s*\/\s*(?:hr|hour))?)?\.?/gi,
        " "
      )
      .replace(/@\s*\$\s*\d+(?:,\d{3})*(?:\.\d+)?(?:\s*\/\s*(?:hr|hour))?\.?/gi, " ")
      .replace(/\bpayment(?:\s+method)?\s+(?:verified|unverified|not\s+verified)\b\.?/gi, " ")
      .replace(
        /(?:\brating(?:\s+is)?\s*:?\s*)?\d(?:\.\d+)?\s*(?:out\s+of\s+5|of\s+5|\/\s*5|stars?)\b\.?/gi,
        " "
      )
      .replace(/\b(?:job\s+in\s+progress|in\s+progress|no\s+feedback\s+given|private\s+feedback)\b\.?/gi, " ")
      .replace(
        /\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+\d{4}\s*(?:-|–|to)\s*(?:present|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+\d{4})\b/gi,
        " "
      )
      .replace(/\b(?:to\s+freelancer|from\s+freelancer|freelancer\s+feedback|client\s+feedback|freelancer)\s*:/gi, " ")
      .replace(/\b(?:hourly|fixed[-\s]?price)\b/gi, " ")
      .replace(/^[\s.,;:|•-]+|[\s.,;:|•-]+$/g, "");
    return cleanText(text);
  }

  function parseHistoryEntryText(rawText, hints) {
    const opts = hints || {};
    const text = cleanText(rawText);
    if (!text) return null;

    const title = cleanText(opts.title) || extractEntryTitleFromText(text);
    const inProgress = /\b(?:job\s+in\s+progress|in\s+progress)\b/i.test(text);

    const hoursMatch = text.match(/(\d+(?:,\d{3})*(?:\.\d+)?)\s*(?:hrs?|hours?)\b/i);
    const hours = hoursMatch ? parseMoney(hoursMatch[1]) : null;

    const hourlyRateMatch =
      text.match(/@\s*\$\s*(\d+(?:,\d{3})*(?:\.\d+)?)(?:\s*\/\s*(?:hr|hour))?/i) ||
      text.match(/\$\s*(\d+(?:,\d{3})*(?:\.\d+)?)\s*\/\s*(?:hr|hour)\b/i);
    const hourlyRate = hourlyRateMatch ? parseMoney(hourlyRateMatch[1]) : null;

    const billedMatch = text.match(
      /\bbilled\s*:?\s*(?:([A-Z][A-Za-z'’.-]+(?:\s+[A-Z]\.)?)\s+)?\$\s*(\d+(?:,\d{3})*(?:\.\d+)?)\b/i
    );
    const fixedMatch =
      text.match(/\bfixed[-\s]?price\s*:?\s*\$\s*(\d+(?:,\d{3})*(?:\.\d+)?)\b/i) ||
      text.match(/\$\s*(\d+(?:,\d{3})*(?:\.\d+)?)\s*fixed[-\s]?price\b/i);

    let billedAmount = null;
    if (billedMatch) {
      billedAmount = parseMoney(billedMatch[2]);
    } else if (fixedMatch) {
      billedAmount = parseMoney(fixedMatch[1]);
    } else if (hours !== null && hourlyRate !== null) {
      billedAmount = round2(hours * hourlyRate);
    }

    const budgetType =
      hourlyRate !== null || /\bhourly\b/i.test(text)
        ? "hourly"
        : fixedMatch || /\bfixed[-\s]?price\b/i.test(text)
          ? "fixed"
          : "";

    let freelancerName = cleanText(opts.freelancerName || "");
    if (!freelancerName && billedMatch && billedMatch[1]) {
      freelancerName = cleanText(billedMatch[1]);
    }
    if (!freelancerName) {
      const nameMatch =
        text.match(/\bto\s+freelancer\s*:?\s*([A-Z][A-Za-z'’.-]+\s+[A-Z]\.)/) ||
        text.match(/\bfreelancer\s*:\s*([A-Z][A-Za-z'’.-]+\s+[A-Z]\.)/) ||
        text.match(/\bbilled\s*:?\s*\$\s*\d+(?:,\d{3})*(?:\.\d+)?\.?\s+([A-Z][A-Za-z'’.-]+\s+[A-Z]\.)/);
      if (nameMatch) freelancerName = cleanText(nameMatch[1]);
    }

    const freelancerKey =
      normalizeFreelancerKey(opts.freelancerKey || "") ||
      normalizeFreelancerKey(freelancerName);

    const allRatings = Array.from(
      new Set([
        ...(Array.isArray(opts.extraRatings) ? opts.extraRatings : []),
        ...extractRatingsFromText(text)
      ])
    ).filter((r) => Number.isFinite(r) && r >= 1 && r <= 5);
    const minRating = allRatings.length ? Math.min(...allRatings) : null;

    const feedbackText = stripEntryMetadataForFeedback(text, title, freelancerName);

    if (
      !title &&
      hours === null &&
      hourlyRate === null &&
      billedAmount === null &&
      !allRatings.length
    ) {
      return null;
    }

    return {
      title: title || "Untitled job",
      hours,
      hourlyRate,
      billedAmount,
      budgetType,
      freelancerKey,
      freelancerName,
      ratings: allRatings,
      minRating,
      feedbackText,
      inProgress
    };
  }

  function extractFreelancerFromNode(node) {
    if (!node || !node.querySelector) return { freelancerKey: "", freelancerName: "" };
    const link = node.querySelector('a[href*="/freelancers/"]');
    if (!link) return { freelancerKey: "", freelancerName: "" };
    const href = String(link.getAttribute("href") || "");
    const idMatch = href.match(/\/freelancers\/(~[A-Za-z0-9_]+)/i);
    const freelancerName = cleanText(textOf(link));
    const freelancerKey = idMatch
      ? idMatch[1].toLowerCase()
      : normalizeFreelancerKey(freelancerName);
    return { freelancerKey, freelancerName };
  }

  function isJobAnchor(link) {
    if (!link || !link.getAttribute) return false;
    if (link.closest && link.closest(".uwe-sidebar, .uwe-card-panel, .uwe-badge")) {
      return false;
    }
    if (isUtilityJobAnchor(link)) return false;
    return isJobPathnameUrl(link.getAttribute("href"));
  }

  function jobAnchorsIn(node) {
    if (!node || !node.querySelectorAll) return [];
    return Array.from(node.querySelectorAll("a[href]")).filter(isJobAnchor);
  }

  function extractDomEntryTitle(node) {
    if (!node || !node.querySelector) return "";
    for (const selector of ['[data-cy="job-title"]', '[data-test*="job-title"]']) {
      const el = node.querySelector(selector);
      if (!el || (el.closest && el.closest(".uwe-sidebar, .uwe-card-panel, .uwe-badge"))) {
        continue;
      }
      const href = el.getAttribute ? String(el.getAttribute("href") || "") : "";
      if (href && !isJobPathnameUrl(href)) continue;
      const val = cleanText(textOf(el));
      if (val && !/^open job\b/i.test(val) && !/^(?:to|from)\s+freelancer\b/i.test(val)) {
        return val;
      }
    }
    const jobLink = jobAnchorsIn(node)[0];
    if (jobLink) {
      const val = cleanText(textOf(jobLink));
      if (val && !/^(?:to|from)\s+freelancer\b/i.test(val)) return val;
    }
    for (const selector of ["h3", "h4", "h5", "strong"]) {
      const el = node.querySelector(selector);
      if (!el || (el.closest && el.closest(".uwe-sidebar, .uwe-card-panel, .uwe-badge"))) {
        continue;
      }
      const val = cleanText(textOf(el));
      if (val && !/^open job\b/i.test(val) && !/^(?:to|from)\s+freelancer\b/i.test(val)) {
        return val;
      }
    }
    return "";
  }

  function isInsideOtherOpenJobs(node, stopRoot) {
    let cur = node;
    while (cur && cur !== stopRoot) {
      if (
        cur.querySelector &&
        /\bother\s+open\s+jobs\s+by\s+this\s+client\b/i.test(
          textOf(cur.querySelector("h1, h2, h3, h4, [role='heading']"))
        )
      ) {
        return true;
      }
      cur = cur.parentElement;
    }
    return false;
  }

  function isUtilityJobAnchor(link) {
    const label = cleanText(
      [
        textOf(link),
        link && link.getAttribute ? link.getAttribute("aria-label") : "",
        link && link.getAttribute ? link.getAttribute("title") : ""
      ].join(" ")
    );
    return /^open job(?: in (?:a )?new window)?$/i.test(label);
  }

  function countDistinctJobLinks(node) {
    const keys = new Set();
    jobAnchorsIn(node).forEach((link) => {
      const href = String(link.getAttribute("href") || "");
      const key = extractJobIdFromUrl(href) || jobPathnameOf(href);
      if (key) keys.add(key);
    });
    return keys.size;
  }

  function containsMajorHeading(node) {
    if (!node || !node.querySelectorAll) return false;
    return Array.from(
      node.querySelectorAll("h1, h2, h3, h4, h5, [role='heading']")
    ).some((el) => MAJOR_SECTION_HEADING_RE.test(textOf(el)));
  }

  function looksLikeDistinctTitledNode(node) {
    const text = textOf(node);
    if (text.length < 15 || !ENTRY_METRIC_RE.test(text)) return false;
    return Boolean(extractDomEntryTitle(node)) || extractEntryTitleFromText(text).length >= 3;
  }

  function isMultiEntrySemanticWrapper(el) {
    if (countDistinctJobLinks(el) > 1) return true;
    if (!el || !el.querySelectorAll) return false;
    const subItems = Array.from(el.querySelectorAll(SEMANTIC_ITEM_SELECTOR)).filter(
      (child) => child !== el && looksLikeDistinctTitledNode(child)
    );
    const topSubItems = subItems.filter(
      (child) => !subItems.some((parent) => parent !== child && parent.contains && parent.contains(child))
    );
    return topSubItems.length >= 2;
  }

  function resolveOrphanLinkedEntryBlock(link, slice, semanticBlocks) {
    let best = link;
    let cur = link.parentElement;
    while (cur && cur !== slice.container && isWithinSlice(cur, slice)) {
      if (containsMajorHeading(cur)) break;
      if (countDistinctJobLinks(cur) > 1) break;
      if (semanticBlocks.some((sem) => cur.contains && cur.contains(sem))) break;
      if (
        best !== link &&
        ENTRY_METRIC_RE.test(textOf(best)) &&
        cur.children &&
        Array.from(cur.children).some(
          (child) =>
            child !== best &&
            !(child.contains && child.contains(best)) &&
            looksLikeDistinctTitledNode(child)
        )
      ) {
        break;
      }
      best = cur;
      cur = cur.parentElement;
    }
    return best;
  }

  function sortInDocumentOrder(nodes) {
    return nodes.slice().sort((a, b) => {
      if (a === b) return 0;
      if (typeof a.compareDocumentPosition === "function") {
        const pos = a.compareDocumentPosition(b);
        if (pos & 4) return -1;
        if (pos & 2) return 1;
      }
      return 0;
    });
  }

  function parseClientHistoryFromDom(rootNode) {
    const slice = collectSectionSlice(
      rootNode,
      /client['’]?s\s+recent\s+history/i
    );
    if (!slice || !slice.container || !slice.container.querySelectorAll) return [];

    const semanticCandidates = Array.from(
      slice.container.querySelectorAll(SEMANTIC_ENTRY_SELECTOR)
    ).filter((el) => {
      if (el === slice.container) return false;
      if (!isWithinSlice(el, slice)) return false;
      if (containsMajorHeading(el)) return false;
      if (isInsideOtherOpenJobs(el, slice.container)) return false;
      if (textOf(el).length < 15) return false;
      return !isMultiEntrySemanticWrapper(el);
    });

    const semanticBlocks = semanticCandidates.filter(
      (el) =>
        !semanticCandidates.some(
          (parent) => parent !== el && parent.contains && parent.contains(el)
        )
    );

    const orphanLinkedBlocks = [];
    jobAnchorsIn(slice.container).forEach((link) => {
      if (!isWithinSlice(link, slice)) return;
      if (isInsideOtherOpenJobs(link, slice.container)) return;
      if (semanticBlocks.some((sem) => sem.contains && sem.contains(link))) return;
      const block = resolveOrphanLinkedEntryBlock(link, slice, semanticBlocks);
      if (block && textOf(block).length >= 15) {
        orphanLinkedBlocks.push(block);
      }
    });

    const entryBlocks = sortInDocumentOrder(
      Array.from(new Set([...semanticBlocks, ...orphanLinkedBlocks]))
    );

    const entries = [];
    for (const block of entryBlocks) {
      if (entries.length >= HISTORY_ENTRY_LIMIT) break;
      const entryText = textOf(block);
      if (/^other\s+open\s+jobs\s+by\s+this\s+client\b/i.test(entryText)) break;
      const freelancer = extractFreelancerFromNode(block);
      const entry = parseHistoryEntryText(entryText, {
        title: extractDomEntryTitle(block),
        freelancerKey: freelancer.freelancerKey,
        freelancerName: freelancer.freelancerName,
        extraRatings: extractDomRatings(block)
      });
      if (entry) entries.push(entry);
    }
    return entries;
  }

  function sliceClientHistoryText(fullText) {
    const source = String(fullText || "");
    const startMatch = source.match(
      /client['’]?s\s+recent\s+history(?:\s*\(\s*\d+\s*\))?\s*:?/i
    );
    if (!startMatch || startMatch.index === undefined) return "";
    const after = source.slice(startMatch.index + startMatch[0].length);
    const endIdx = after.search(
      /\b(?:other\s+open\s+jobs\s+by\s+this\s+client|about\s+the\s+client|footer\s+navigation)\b/i
    );
    return (endIdx >= 0 ? after.slice(0, endIdx) : after).trim();
  }

  function startsWithMetadataMarker(line) {
    return /^(?:to\s+freelancer|from\s+freelancer|billed\s*:|fixed[-\s]?price\b|\d+(?:\.\d+)?\s*(?:hrs?|hours?)\b|rating(?:\s+is|\s*:)?|\d(?:\.\d+)?\s*(?:stars?|out\s+of\s+5|of\s+5)|feedback|no\s+feedback|job\s+in\s+progress|in\s+progress|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+\d{4}\b)/i.test(
      line
    );
  }

  function upcomingBlockHasSettlement(lines, startIndex) {
    let seenToFreelancer = false;
    for (let j = startIndex; j < lines.length; j += 1) {
      const candidate = lines[j];
      if (CONTRACT_SETTLEMENT_RE.test(candidate)) return true;
      if (/^to\s+freelancer\b/i.test(candidate)) seenToFreelancer = true;
      if (!startsWithMetadataMarker(candidate)) {
        const following = lines[j + 1] || "";
        if (CONTRACT_SETTLEMENT_RE.test(following)) return true;
        if (!seenToFreelancer && /^to\s+freelancer\b/i.test(following)) continue;
        break;
      }
    }
    return false;
  }

  function parseClientHistoryFromText(fullText) {
    const segment = sliceClientHistoryText(fullText);
    if (!segment) return [];

    const normalized = segment.replace(/\r\n?/g, "\n");
    const paragraphs = normalized
      .split(/\n\s*\n+/)
      .map((block) => cleanText(block))
      .filter(Boolean);
    if (
      paragraphs.length >= 2 &&
      paragraphs.every((p) => CONTRACT_SETTLEMENT_RE.test(p))
    ) {
      return paragraphs
        .slice(0, HISTORY_ENTRY_LIMIT)
        .map((chunk) => parseHistoryEntryText(chunk))
        .filter(Boolean);
    }

    const lines = normalized
      .split(/\n+/)
      .map((line) => line.trim())
      .filter(Boolean);

    let chunks = [];
    if (lines.length >= 2) {
      const anySettlement = lines.some((l) => CONTRACT_SETTLEMENT_RE.test(l));
      let current = [];
      const flush = () => {
        if (current.length) {
          chunks.push(current.join(" "));
          current = [];
        }
      };
      for (let i = 0; i < lines.length; i += 1) {
        const line = lines[i];
        const nextLine = lines[i + 1] || "";
        const currentText = current.join(" ");
        const currentHasMetrics = current.length > 0 && ENTRY_METRIC_RE.test(currentText);
        const currentHasSettlement =
          current.length > 0 &&
          (anySettlement ? CONTRACT_SETTLEMENT_RE.test(currentText) : currentHasMetrics);
        const lineIsMeta = startsWithMetadataMarker(line);

        if (currentHasMetrics && !lineIsMeta) {
          const lineIsCompleteEntry =
            (anySettlement ? CONTRACT_SETTLEMENT_RE.test(line) : ENTRY_METRIC_RE.test(line)) &&
            extractEntryTitleFromText(line).length >= 3;
          const nextStartsNewContract =
            currentHasSettlement &&
            Boolean(nextLine) &&
            startsWithMetadataMarker(nextLine) &&
            (upcomingBlockHasSettlement(lines, i + 1) ||
              (/\bto\s+freelancer\b/i.test(currentText) &&
                /^to\s+freelancer\b/i.test(nextLine)));
          if (lineIsCompleteEntry || nextStartsNewContract) {
            flush();
          }
        }
        current.push(line);
      }
      flush();
    } else {
      // Single-line text: split after each entry's terminal billing/rating marker.
      chunks = segment
        .split(
          /(?<=(?:stars?\.?|out\s+of\s+5\.?|in\s+progress\.?|\/\s*hr\.?|fixed[-\s]?price\s+\$\s*\d+(?:,\d{3})*(?:\.\d+)?\.?|billed\s*:?\s*\$\s*\d+(?:,\d{3})*(?:\.\d+)?\.?))\s+(?=[A-Z0-9][^\n]{3,}?(?:to\s+freelancer|billed|fixed[-\s]?price|\d+\s*(?:hrs?|hours?)\s*@|in\s+progress))/i
        )
        .map((chunk) => chunk.trim())
        .filter(Boolean);
    }

    return chunks
      .slice(0, HISTORY_ENTRY_LIMIT)
      .map((chunk) => parseHistoryEntryText(chunk))
      .filter(Boolean);
  }

  function parseClientHistoryEntries(rootNode, fullText) {
    const domEntries = parseClientHistoryFromDom(rootNode);
    if (domEntries.length) return domEntries;
    const domText =
      rootNode && rootNode.childNodes && rootNode.childNodes.length
        ? extractNodeText(rootNode, true)
        : "";
    return parseClientHistoryFromText(
      domText || fullText || (rootNode ? textOf(rootNode) : "")
    );
  }

  function parseOtherOpenJobs(rootNode, fullText, currentJobId) {
    const normalizedCurrent = String(currentJobId || "").trim();
    const items = [];
    const seen = new Set();

    const addItem = (title, url, jobId) => {
      const cleanTitle = cleanText(title);
      const id = String(jobId || extractJobIdFromUrl(url) || "").trim();
      if (normalizedCurrent && id && id === normalizedCurrent) return;
      if (!cleanTitle || cleanTitle.length < 4) return;
      if (/^(?:hourly|fixed[-\s]?price|open\s+job|view\s+more)$/i.test(cleanTitle)) {
        return;
      }
      const key = id || cleanTitle.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      items.push({ title: cleanTitle, url: url || "", jobId: id });
    };

    const slice = collectSectionSlice(
      rootNode,
      /\bother\s+open\s+jobs\s+by\s+this\s+client\b/i
    );
    let sawDomJobLinks = false;
    if (slice && slice.container && slice.container.querySelectorAll) {
      jobAnchorsIn(slice.container).forEach((link) => {
        if (!isWithinSlice(link, slice)) return;
        sawDomJobLinks = true;
        const url = absoluteUrl(link.getAttribute("href"));
        addItem(textOf(link), url, extractJobIdFromUrl(url));
      });
    }

    if (!items.length && !sawDomJobLinks) {
      const domText =
        rootNode && rootNode.childNodes && rootNode.childNodes.length
          ? extractNodeText(rootNode, true)
          : "";
      const source = String(domText || fullText || (rootNode ? textOf(rootNode) : ""));
      const match = source.match(
        /\bother\s+open\s+jobs\s+by\s+this\s+client(?:\s*\(\s*\d+\s*\))?\s*:?/i
      );
      if (match && match.index !== undefined) {
        const after = source.slice(match.index + match[0].length);
        const endIdx = after.search(
          /\b(?:about\s+the\s+client|client['’]?s\s+recent\s+history|footer\s+navigation|similar\s+jobs)\b/i
        );
        const segment = (endIdx >= 0 ? after.slice(0, endIdx) : after).trim();
        const lines = segment
          .replace(/\r\n?/g, "\n")
          .split(/\n+/)
          .map((line) =>
            cleanText(line.replace(/\b(?:hourly|fixed[-\s]?price)\b.*$/i, ""))
          )
          .filter(Boolean);
        lines.slice(0, OTHER_OPEN_JOBS_LIMIT).forEach((title) => addItem(title, "", ""));
      }
    }

    return items.slice(0, OTHER_OPEN_JOBS_LIMIT);
  }

  function parseClientDetailSignals(rootNode, fullText, currentJobId) {
    const domText =
      rootNode && rootNode.childNodes && rootNode.childNodes.length
        ? extractNodeText(rootNode, true)
        : "";
    const rawText = domText || fullText || (rootNode ? textOf(rootNode) : "");
    const otherOpenJobs = parseOtherOpenJobs(rootNode, rawText, currentJobId);
    const about = parseClientAboutSignals(rootNode, rawText, otherOpenJobs);
    const activity = parseJobActivitySignals(rootNode, rawText);
    const clientHistory = parseClientHistoryEntries(rootNode, rawText);
    return {
      ...about,
      ...activity,
      clientHistory,
      otherOpenJobs
    };
  }

  const api = {
    parseRelativeTimeHours,
    parseClientAboutSignals,
    parseJobActivitySignals,
    parseClientHistoryEntries,
    parseOtherOpenJobs,
    parseClientDetailSignals
  };

  root.UpworkEnhancer = { ...namespace, ...api };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : window);
