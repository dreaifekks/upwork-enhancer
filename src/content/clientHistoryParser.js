(function attachClientHistoryParser(root) {
  const namespace = root.UpworkEnhancer || {};
  const HISTORY_ENTRY_LIMIT = 20;
  const OTHER_OPEN_JOBS_LIMIT = 20;
  const CLIENT_TAIL_PATTERN =
    /\b(?:client['’]?s\s+recent\s+history|other\s+open\s+jobs\s+by\s+this\s+client)\b/i;

  function cleanText(value) {
    return String(value || "")
      .replace(/\s+/g, " ")
      .trim();
  }

  function textOf(node) {
    if (!node) return "";
    if (!node.querySelectorAll) return cleanText(node.textContent);
    const clone = node.cloneNode(true);
    clone
      .querySelectorAll(
        ".uwe-card-panel, .uwe-sidebar, .uwe-badge, [data-uwe-job-id]"
      )
      .forEach((element) => element.remove());
    return cleanText(clone.textContent);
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

  function extractJobIdFromUrl(url) {
    const source = String(url || "");
    const tildeMatch = source.match(/~[A-Za-z0-9_]+/);
    if (tildeMatch) return tildeMatch[0];
    try {
      const parsed = new URL(
        source,
        root.location && root.location.href
          ? root.location.href
          : "https://www.upwork.com/"
      );
      const pathMatch = parsed.pathname.match(/^\/jobs\/([^/?#]+)/);
      if (pathMatch) return decodeURIComponent(pathMatch[1]);
    } catch (_) {
      const pathMatch = source.match(/^\/jobs\/([^/?#]+)/);
      if (pathMatch) return decodeURIComponent(pathMatch[1]);
    }
    return "";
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

  function findSectionByHeading(rootNode, headingPattern) {
    if (!rootNode || !rootNode.querySelectorAll) return null;
    const headings = Array.from(
      rootNode.querySelectorAll("h1, h2, h3, h4, h5, [role='heading']")
    ).filter(
      (el) =>
        !(el.closest && el.closest(".uwe-sidebar, .uwe-card-panel, .uwe-badge"))
    );
    const heading = headings.find((el) => headingPattern.test(textOf(el)));
    if (!heading) return null;

    let current = heading.parentElement;
    while (current && current !== rootNode && current !== rootNode.ownerDocument?.body) {
      const len = textOf(current).length;
      if (
        (current.matches &&
          current.matches("section, aside, article, .air3-card-section, .up-card-section, .client-history")) ||
        len >= textOf(heading).length + 20
      ) {
        return current;
      }
      current = current.parentElement;
    }
    return heading.parentElement || null;
  }

  function parseClientAboutSignals(rootNode, fullText, otherOpenJobs) {
    const aboutSection = findSectionByHeading(rootNode, /\babout\s+the\s+client\b/i);
    const sectionText = aboutSection ? textOf(aboutSection) : "";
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
    const raw = cleanText(fullText || (rootNode ? textOf(rootNode) : ""));
    const scoped = ownJobText(raw);
    const activitySection = findSectionByHeading(
      rootNode,
      /\bactivity\s+on\s+this\s+job\b/i
    );
    const activityText =
      (activitySection ? textOf(activitySection) : "") ||
      extractActivitySegment(scoped);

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
      /\b(?:to\s+freelancer\s*:|from\s+freelancer\s*:|client\s+feedback\s*:|freelancer\s+feedback\s*:|no\s+feedback|billed\s*:|fixed[-\s]?price\b|\d+(?:\.\d+)?\s*(?:hrs?|hours?)\s*@|job\s+in\s+progress|in\s+progress|rating(?:\s+is)?\s*:?\s*\d|\d(?:\.\d+)?\s*(?:stars?|out\s+of\s+5|of\s+5)|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\s+\d{4})\b/i
    );
    const candidate = cleanText(cutoff > 0 ? text.slice(0, cutoff) : text.slice(0, 140));
    return candidate.replace(/[-|:•]+$/, "").trim();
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

  function extractDomEntryTitle(node) {
    if (!node || !node.querySelector) return "";
    const selectors = [
      '[data-cy="job-title"]',
      '[data-test*="job-title"]',
      'a[href*="/jobs/"]',
      "h3",
      "h4",
      "h5",
      "strong"
    ];
    for (const selector of selectors) {
      const el = node.querySelector(selector);
      if (!el) continue;
      if (el.closest && el.closest(".uwe-sidebar, .uwe-card-panel, .uwe-badge")) continue;
      const href = el.getAttribute ? String(el.getAttribute("href") || "") : "";
      if (/\/freelancers\//i.test(href)) continue;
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

  function parseClientHistoryFromDom(rootNode) {
    const section = findSectionByHeading(
      rootNode,
      /client['’]?s\s+recent\s+history/i
    );
    if (!section || !section.querySelectorAll) return [];

    const rawCandidates = Array.from(
      section.querySelectorAll(
        ".history-item, article, li, [data-test*='history-item'], [data-test*='feedback-item'], .air3-card-section, .up-card-section"
      )
    ).filter((el) => {
      if (el === section) return false;
      if (el.closest && el.closest(".uwe-sidebar, .uwe-card-panel, .uwe-badge")) {
        return false;
      }
      if (isInsideOtherOpenJobs(el, section)) return false;
      return textOf(el).length >= 15;
    });

    // Keep leaf entry blocks so parent wrappers don't duplicate child items.
    const leafBlocks = rawCandidates.filter(
      (el) => !rawCandidates.some((other) => other !== el && el.contains && el.contains(other))
    );

    const entries = [];
    for (const block of leafBlocks) {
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

  function parseClientHistoryFromText(fullText) {
    const segment = sliceClientHistoryText(fullText);
    if (!segment) return [];

    // Prefer blank-line / newline-delimited blocks when present.
    const lines = segment
      .replace(/\r\n?/g, "\n")
      .split(/\n+/)
      .map((line) => line.trim())
      .filter(Boolean);

    let chunks = [];
    if (lines.length >= 2) {
      let current = [];
      const flush = () => {
        if (current.length) {
          chunks.push(current.join(" "));
          current = [];
        }
      };
      const hasMetrics = (str) =>
        /(?:billed\s*:|fixed[-\s]?price|\d+(?:\.\d+)?\s*(?:hrs?|hours?)\s*@|stars?\b|out\s+of\s+5|in\s+progress)/i.test(
          str
        );
      lines.forEach((line) => {
        if (current.length && hasMetrics(current.join(" ")) && !/^(?:to\s+freelancer|from\s+freelancer|billed|fixed[-\s]?price|\d+(?:\.\d+)?\s*(?:hrs?|hours?)|rating|\d(?:\.\d+)?\s*stars?|feedback|no\s+feedback)/i.test(line)) {
          flush();
        }
        current.push(line);
      });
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
    return parseClientHistoryFromText(
      fullText || (rootNode ? textOf(rootNode) : "")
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

    const section = findSectionByHeading(
      rootNode,
      /\bother\s+open\s+jobs\s+by\s+this\s+client\b/i
    );
    if (section && section.querySelectorAll) {
      Array.from(section.querySelectorAll('a[href*="/jobs/"]')).forEach((link) => {
        if (link.closest && link.closest(".uwe-sidebar, .uwe-card-panel, .uwe-badge")) {
          return;
        }
        const url = absoluteUrl(link.getAttribute("href"));
        addItem(textOf(link), url, extractJobIdFromUrl(url));
      });
    }

    if (!items.length) {
      const source = String(fullText || (rootNode ? textOf(rootNode) : ""));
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
    const rawText = fullText || (rootNode ? textOf(rootNode) : "");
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
