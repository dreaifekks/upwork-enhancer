(function attachClientSignals(root) {
  const namespace = root.UpworkEnhancer || {};

  const TITLE_STOPWORDS = new Set([
    "the", "a", "an", "for", "to", "of", "and", "or", "in", "on", "with", "by",
    "at", "from", "is", "are", "as", "be", "need", "needed", "looking", "seeking",
    "wanted", "hiring", "hire", "urgent", "asap", "experienced", "senior", "junior",
    "lead", "expert", "freelancer", "contractor", "developer", "engineer",
    "specialist", "manager", "assistant", "project", "job", "role", "position",
    "work", "help", "build", "create", "develop", "make", "our", "we", "us",
    "your", "my", "new", "small", "simple"
  ]);

  const ROLE_PATTERNS = {
    design:
      /\b(?:3d|render(?:ing)?|photorealistic|blender|figma|ui\/?ux|ux|ui\s+design|graphic\s+design|graphic\s+artist|logo|brand(?:ing)?|illustrator|photoshop|video\s+edit(?:or|ing)?|motion\s+graphics|animation|animator|web\s+design(?:er)?|canva|product\s+design(?:er)?|interior\s+design|cad|artist|designer)\b/i,
    growth:
      /\b(?:seo|sem|ppc|google\s+ads|meta\s+ads|facebook\s+ads|tiktok\s+ads|marketing|marketer|copywrit(?:er|ing)|content\s+writ(?:er|ing)|social\s+media|email\s+marketing|lead\s+gen(?:eration)?|sales|growth|outreach|pr\b|blog|newsletter|podcast|ad\s+campaign|cro\b|media\s+buyer)\b/i,
    ops:
      /\b(?:virtual\s+assistant|executive\s+assistant|data\s+entry|bookkeep(?:er|ing)|accountant|accounting|finance|legal|attorney|paralegal|hr\b|recruit(?:er|ing)|customer\s+support|customer\s+service|operations|project\s+manager|scrum|admin(?:istrative)?|translat(?:or|ion)|transcrib(?:er|ing)|research(?:er)?|supply\s+chain|logistics|voice\s+over)\b/i,
    dev:
      /\b(?:develop(?:er|ment)?|engineer(?:ing)?|programm(?:er|ing)|software|full[\s-]?stack|front[\s-]?end|back[\s-]?end|react|next\.?js|vue|angular|node\.?js|python|django|fastapi|flask|typescript|javascript|java\b|spring|golang|rust|php|laravel|wordpress|rails|ruby|c\+\+|c#|\.net|ios|android|flutter|react\s+native|swift|kotlin|api\b|backend|frontend|database|sql|postgres|mysql|mongo|devops|aws|gcp|azure|docker|kubernetes|terraform|scrap(?:er|ing)|automation|bot\b|chrome\s+extension|browser\s+extension|llm|rag|machine\s+learning|saas|microservice|webhook|bug\s+fix|debug|script|mobile\s+app|web\s+app|html|css|plugin)\b/i
  };

  const JSS_RED_FLAG_PATTERNS = [
    { label: "unresponsive", pattern: /\bunresponsive\b/i },
    { label: "didn't reply", pattern: /\b(?:didn['’]?t|did\s+not|never)\s+repl(?:y|ied)\b/i },
    { label: "no response", pattern: /\b(?:no\s+response|stopped\s+responding|ghosted)\b/i },
    { label: "scope creep", pattern: /\b(?:scope\s+creep|chang(?:ed|ing)\s+requirements)\b/i },
    { label: "micromanagement", pattern: /\bmicromanag(?:e|ed|ing|er)\b/i },
    {
      label: "cancelled",
      pattern: /(?<!\bnever\s)(?<!\bnot\s)(?<!\bno\s)(?<!\bwithout\s)\bcancell?ed\b/i
    },
    { label: "dispute", pattern: /\bdispute[ds]?\b/i },
    { label: "rude/abusive", pattern: /\b(?:rude|abusive)\b/i },
    { label: "refused to pay", pattern: /\b(?:refused\s+to\s+pay|free\s+work)\b/i },
    { label: "avoid this client", pattern: /\bavoid\s+this\s+client\b/i }
  ];

  function toNumber(value) {
    if (value === null || value === undefined || value === "") return null;
    if (typeof value === "number") return Number.isFinite(value) ? value : null;
    const text = String(value).replace(/[$,%\s,]/g, "");
    if (!text) return null;
    const multiplier = /k$/i.test(text) ? 1000 : /m$/i.test(text) ? 1000000 : 1;
    const parsed = Number(text.replace(/[km]$/i, ""));
    return Number.isFinite(parsed) ? parsed * multiplier : null;
  }

  function round2(value) {
    return Math.round(value * 100) / 100;
  }

  function median(values) {
    const nums = (values || [])
      .filter((n) => typeof n === "number" && Number.isFinite(n))
      .sort((a, b) => a - b);
    if (!nums.length) return null;
    const mid = Math.floor(nums.length / 2);
    return nums.length % 2 === 1
      ? round2(nums[mid])
      : round2((nums[mid - 1] + nums[mid]) / 2);
  }

  function formatMoney(value) {
    const num = Number(value);
    if (!Number.isFinite(num)) return "";
    return Number.isInteger(num) ? String(num) : num.toFixed(2).replace(/\.?0+$/, "");
  }

  function reason(key, params) {
    return { key, params: params || {} };
  }

  function classifyHistoryRole(title) {
    const text = String(title || "");
    if (!text) return "other";
    if (ROLE_PATTERNS.design.test(text)) return "design";
    if (ROLE_PATTERNS.growth.test(text)) return "growth";
    if (ROLE_PATTERNS.ops.test(text)) return "ops";
    if (ROLE_PATTERNS.dev.test(text)) return "dev";
    return "other";
  }

  function tokenizeDomainTitle(title) {
    return String(title || "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .split(/\s+/)
      .map((tok) => (tok.length > 3 && tok.endsWith("s") ? tok.slice(0, -1) : tok))
      .filter((tok) => tok.length >= 2 && !TITLE_STOPWORDS.has(tok));
  }

  function titleSimilarity(leftTitle, rightTitle) {
    const leftSet = new Set(tokenizeDomainTitle(leftTitle));
    const rightSet = new Set(tokenizeDomainTitle(rightTitle));
    if (leftSet.size < 2 || rightSet.size < 2) return { score: 0, shared: 0 };
    let shared = 0;
    leftSet.forEach((tok) => {
      if (rightSet.has(tok)) shared += 1;
    });
    const score = (2 * shared) / (leftSet.size + rightSet.size);
    return { score, shared };
  }

  function findDuplicateOpenJobs(currentTitle, otherOpenJobs) {
    if (!currentTitle || !Array.isArray(otherOpenJobs) || !otherOpenJobs.length) {
      return [];
    }
    return otherOpenJobs.filter((item) => {
      const otherTitle = typeof item === "string" ? item : item && item.title;
      if (!otherTitle) return false;
      const { score, shared } = titleSimilarity(currentTitle, otherTitle);
      return shared >= 2 && score >= 0.55;
    });
  }

  function detectJssRedFlags(feedbackText) {
    const text = String(feedbackText || "");
    if (!text) return [];
    const hits = [];
    JSS_RED_FLAG_PATTERNS.forEach(({ label, pattern }) => {
      if (pattern.test(text)) hits.push(label);
    });
    return hits;
  }

  function postedBudgetLabel(budget) {
    if (budget.hourlyMin !== null && budget.hourlyMax !== null) {
      return budget.hourlyMin !== budget.hourlyMax
        ? `$${formatMoney(budget.hourlyMin)}-$${formatMoney(budget.hourlyMax)}/hr`
        : `$${formatMoney(budget.hourlyMax)}/hr`;
    }
    if (budget.hourlyBest !== null) return `$${formatMoney(budget.hourlyBest)}/hr`;
    if (budget.fixedBudget !== null) return `$${formatMoney(budget.fixedBudget)}`;
    return "";
  }

  function computeReviewWindow(job) {
    const lastViewedByClient = String(job.lastViewedByClient || "");
    const lastViewedHours = toNumber(job.lastViewedHours);
    const invitesSent = toNumber(job.inviteCount);
    const unansweredInvites = toNumber(job.unansweredInviteCount);
    const interviewing = toNumber(job.interviewCount);
    const hiredCount = toNumber(job.hiredCount);
    const shortlistedCount = toNumber(job.shortlistedCount);
    const archivedCount = toNumber(job.archivedCount);
    const proposalsOpened = toNumber(job.proposalsOpened);
    const proposalsUnopened = toNumber(job.proposalsUnopened);
    const postedAgeHours = toNumber(job.postedAgeHours);

    const isScreenedWave = Boolean(
      ((shortlistedCount !== null && shortlistedCount >= 4) ||
        (archivedCount !== null && archivedCount >= 10)) &&
        lastViewedHours !== null &&
        lastViewedHours >= 18
    );

    const isLateLocked = Boolean(
      ((invitesSent || 0) >= 5 && (interviewing || 0) >= 3) ||
        (interviewing || 0) >= 5 ||
        (postedAgeHours !== null &&
          postedAgeHours >= 72 &&
          lastViewedHours !== null &&
          lastViewedHours >= 48) ||
        (lastViewedHours !== null && lastViewedHours >= 96) ||
        ((hiredCount || 0) >= 1 && !(interviewing > 0))
    );

    const forcePassOnLateLocked = Boolean(
      ((invitesSent || 0) >= 5 && (interviewing || 0) >= 3) ||
        (postedAgeHours !== null &&
          postedAgeHours >= 72 &&
          lastViewedHours !== null &&
          lastViewedHours >= 48) ||
        (lastViewedHours !== null && lastViewedHours >= 96)
    );

    return {
      lastViewedByClient,
      lastViewedHours,
      invitesSent,
      unansweredInvites,
      interviewing,
      hiredCount,
      shortlistedCount,
      archivedCount,
      proposalsOpened,
      proposalsUnopened,
      postedAgeHours,
      isScreenedWave,
      isLateLocked,
      forcePassOnLateLocked
    };
  }

  function evaluateClientSignals(jobInput, settingsInput) {
    const job = jobInput || {};
    const settings = settingsInput || namespace.DEFAULT_SETTINGS || {};
    const hourlyFloor = Math.max(0, Number(settings.minimumHourlyRate) || 0);
    const fixedFloor = Math.max(0, Number(settings.minimumFixedBudget) || 0);

    const history = Array.isArray(job.clientHistory) ? job.clientHistory : [];
    const historyCount = history.length;

    const hourlyMin = toNumber(job.hourlyMin);
    const hourlyMax = toNumber(job.hourlyMax);
    const fixedBudget = toNumber(job.fixedBudget);
    const budget = {
      hourlyMin,
      hourlyMax,
      hourlyBest: hourlyMax || hourlyMin,
      fixedBudget
    };

    const hourlySamples = history
      .map((entry) => toNumber(entry && entry.hourlyRate))
      .filter((n) => n !== null && n > 0);
    const billedSamples = history
      .map((entry) => toNumber(entry && entry.billedAmount))
      .filter((n) => n !== null && n > 0);
    const hoursSamples = history
      .map((entry) => toNumber(entry && entry.hours))
      .filter((n) => n !== null && n > 0);

    const medianPaidHourly = median(hourlySamples);
    const medianBilledAmount = median(billedSamples);
    const maxBilledAmount = billedSamples.length
      ? round2(Math.max(...billedSamples))
      : null;
    const medianHours = median(hoursSamples);
    const avgPaidHourly = toNumber(job.clientAverageHourlyRate);
    const anchorHourly =
      medianPaidHourly !== null ? medianPaidHourly : avgPaidHourly;

    const positiveReasons = [];
    const negativeReasons = [];
    const riskNotes = [];
    let matchDelta = 0;
    let clientQualityDelta = 0;
    let competitionDelta = 0;
    let riskPenaltyDelta = 0;
    let suppressMissingBudget = false;

    // 1. Client Archetype / Cross-Role Fingerprint
    const roleCounts = { dev: 0, design: 0, growth: 0, ops: 0 };
    history.forEach((entry) => {
      const role = classifyHistoryRole(entry && entry.title);
      if (role !== "other") roleCounts[role] += 1;
    });
    const roleCategories = Object.keys(roleCounts).filter(
      (role) => roleCounts[role] > 0
    );
    const nonDevCategories = roleCategories.filter((role) => role !== "dev");
    const nonDevCount = roleCounts.design + roleCounts.growth + roleCounts.ops;
    const devCount = roleCounts.dev;

    const isDevMiddleman =
      historyCount >= 4 &&
      devCount >= 4 &&
      (nonDevCount === 0 || devCount / historyCount >= 0.8) &&
      ((medianPaidHourly !== null &&
        medianPaidHourly < Math.max(25, hourlyFloor * 0.7)) ||
        (medianBilledAmount !== null &&
          medianBilledAmount < Math.max(250, fixedFloor * 0.75)) ||
        (medianHours !== null && medianHours <= 10));

    let archetype = historyCount > 0 ? "single_track" : "unknown";
    if (isDevMiddleman) {
      archetype = "dev_middleman";
      clientQualityDelta -= 12;
      riskPenaltyDelta += 12;
      riskNotes.push(reason("reason.clientDevMiddleman"));
    } else if (
      historyCount >= 2 &&
      roleCategories.length >= 2 &&
      nonDevCategories.length >= 1
    ) {
      archetype = "direct_owner";
      clientQualityDelta += 10;
      positiveReasons.push(
        reason("reason.clientDirectOwner", {
          roles: roleCategories.slice(0, 3)
        })
      );
    }

    // 2. Real Paid Rate Anchor & Santorini Wide-Range Bait Calibration
    const hasStatedBudget =
      budget.hourlyBest !== null || budget.fixedBudget !== null;
    const baitCeiling = hourlyFloor * 0.65;
    const lowAvgRate =
      avgPaidHourly !== null && hourlyFloor > 0 && avgPaidHourly < baitCeiling;
    const lowHistoryMedian =
      (medianPaidHourly !== null &&
        hourlySamples.length >= 2 &&
        hourlyFloor > 0 &&
        medianPaidHourly < baitCeiling) ||
      (hourlySamples.length === 0 &&
        billedSamples.length >= 3 &&
        fixedFloor > 0 &&
        medianBilledAmount !== null &&
        medianBilledAmount < fixedFloor * 0.45);
    const hasHighFixedSupport =
      fixedFloor > 0 &&
      ((medianBilledAmount !== null && medianBilledAmount >= fixedFloor) ||
        (maxBilledAmount !== null && maxBilledAmount >= fixedFloor * 2));

    let budgetAnchor =
      anchorHourly !== null || medianBilledAmount !== null
        ? "aligned"
        : "unknown";

    if (
      !hasStatedBudget &&
      ((anchorHourly !== null && anchorHourly > 0 && anchorHourly >= hourlyFloor) ||
        (medianBilledAmount !== null &&
          medianBilledAmount > 0 &&
          medianBilledAmount >= fixedFloor))
    ) {
      budgetAnchor = "hidden_gem";
      suppressMissingBudget = true;
      matchDelta += 8;
      clientQualityDelta += 6;
      const anchorText =
        anchorHourly !== null
          ? `$${formatMoney(anchorHourly)}/hr`
          : `$${formatMoney(medianBilledAmount)}`;
      positiveReasons.push(
        reason("reason.hiddenGemPaidAnchor", { anchor: anchorText })
      );
    } else if ((lowAvgRate || lowHistoryMedian) && !hasHighFixedSupport) {
      const paidLabel =
        lowHistoryMedian && medianPaidHourly !== null
          ? `$${formatMoney(medianPaidHourly)}/hr`
          : lowAvgRate && avgPaidHourly !== null
            ? `$${formatMoney(avgPaidHourly)}/hr`
            : `$${formatMoney(medianBilledAmount)}`;
      const advertisesAboveFloor =
        (budget.hourlyBest !== null && budget.hourlyBest >= hourlyFloor) ||
        (budget.fixedBudget !== null && budget.fixedBudget >= fixedFloor);

      if (advertisesAboveFloor) {
        budgetAnchor = "bait_budget";
        matchDelta -= 24;
        clientQualityDelta -= 20;
        riskPenaltyDelta += 22;
        riskNotes.push(
          reason("reason.baitBudget", {
            posted: postedBudgetLabel(budget),
            paid: paidLabel
          })
        );
      } else {
        budgetAnchor = "low_history";
        clientQualityDelta -= 14;
        matchDelta -= 10;
        negativeReasons.push(
          reason("reason.lowHistoricalRate", { paid: paidLabel })
        );
      }
    }

    // 3. Open-Job Zombie Rate & Duplicate Repost
    const otherOpenJobs = Array.isArray(job.otherOpenJobs)
      ? job.otherOpenJobs
      : [];
    const openJobs =
      toNumber(job.clientOpenJobs) !== null
        ? toNumber(job.clientOpenJobs)
        : otherOpenJobs.length > 0
          ? otherOpenJobs.length + 1
          : null;
    const hireRate = toNumber(job.clientHireRate);
    const duplicateMatches = findDuplicateOpenJobs(job.title, otherOpenJobs);
    const duplicateOpenJobs = duplicateMatches
      .map((item) => (typeof item === "string" ? item : item.title))
      .filter(Boolean)
      .slice(0, 3);

    let zombieSignal = "neutral";
    if (duplicateOpenJobs.length > 0) {
      zombieSignal = "duplicate_repost";
      clientQualityDelta -= 12;
      competitionDelta -= 12;
      riskPenaltyDelta += 16;
      riskNotes.push(
        reason("reason.duplicateOpenJob", {
          count: duplicateOpenJobs.length,
          title: duplicateOpenJobs[0]
        })
      );
    }

    if (openJobs !== null && openJobs >= 5) {
      if (zombieSignal === "neutral") zombieSignal = "zombie_flood";
      if ((hireRate !== null && hireRate < 45) || openJobs >= 10) {
        clientQualityDelta -= 15;
        competitionDelta -= 10;
        riskPenaltyDelta += 14;
        negativeReasons.push(reason("reason.zombieOpenJobs", { openJobs }));
      } else {
        clientQualityDelta -= 8;
        competitionDelta -= 6;
        negativeReasons.push(reason("reason.manyOpenJobs", { openJobs }));
      }
    } else if (
      openJobs !== null &&
      openJobs <= 2 &&
      hireRate !== null &&
      hireRate >= 65 &&
      duplicateOpenJobs.length === 0
    ) {
      zombieSignal = "focused_buyer";
      clientQualityDelta += 8;
      competitionDelta += 4;
      positiveReasons.push(reason("reason.focusedBuyer", { openJobs, hireRate }));
    }

    // 4. Review Window & Plus Screened Wave
    const reviewWindow = computeReviewWindow(job);
    if (reviewWindow.isLateLocked) {
      competitionDelta -= 22;
      negativeReasons.push(reason("reason.lateLockedPool"));
    } else if (reviewWindow.isScreenedWave) {
      competitionDelta -= 14;
      negativeReasons.push(
        reason("reason.screenedWave", {
          shortlisted: reviewWindow.shortlistedCount || 0,
          archived: reviewWindow.archivedCount || 0
        })
      );
    } else if (
      reviewWindow.lastViewedHours !== null &&
      reviewWindow.lastViewedHours <= 6 &&
      (reviewWindow.invitesSent || 0) <= 2 &&
      (reviewWindow.interviewing || 0) <= 2
    ) {
      competitionDelta += 8;
      positiveReasons.push(reason("reason.activeClientReview"));
    }

    // 5. JSS Safety & Repeat-Hire Bias
    const freelancerCounts = new Map();
    const redFlagSet = new Set();
    let longTermCount = 0;
    let lowRatingCount = 0;
    let minHistoryRating = null;

    history.forEach((entry) => {
      if (!entry || typeof entry !== "object") return;
      const hrs = toNumber(entry.hours);
      const billed = toNumber(entry.billedAmount);
      if (
        (hrs !== null && hrs >= 40) ||
        (billed !== null && billed >= Math.max(1000, fixedFloor * 3))
      ) {
        longTermCount += 1;
      }

      const key = String(entry.freelancerKey || "").trim().toLowerCase();
      if (key) {
        freelancerCounts.set(key, (freelancerCounts.get(key) || 0) + 1);
      }

      const entryMinRating = toNumber(entry.minRating);
      if (entryMinRating !== null && entryMinRating >= 1 && entryMinRating <= 5) {
        if (minHistoryRating === null || entryMinRating < minHistoryRating) {
          minHistoryRating = round2(entryMinRating);
        }
        if (entryMinRating < 4.5) lowRatingCount += 1;
      }

      detectJssRedFlags(entry.feedbackText).forEach((flag) => redFlagSet.add(flag));
    });

    let repeatHireCount = 0;
    freelancerCounts.forEach((count) => {
      if (count >= 2) repeatHireCount += 1;
    });
    const redFlags = Array.from(redFlagSet).slice(0, 4);

    let jssSignal = "neutral";
    if (
      redFlags.length >= 1 ||
      (minHistoryRating !== null && minHistoryRating < 4.0) ||
      lowRatingCount >= 2
    ) {
      jssSignal = "red_flag";
      clientQualityDelta -= 18;
      riskPenaltyDelta += 32;
      riskNotes.push(
        reason("reason.jssRedFlag", {
          detail: redFlags.length
            ? redFlags.slice(0, 2).join(", ")
            : `${minHistoryRating}★`
        })
      );
    } else if (lowRatingCount === 1) {
      jssSignal = "caution";
      clientQualityDelta -= 10;
      riskPenaltyDelta += 20;
      riskNotes.push(
        reason("reason.jssLowHistoryRating", { rating: minHistoryRating })
      );
    } else if (longTermCount >= 1 || repeatHireCount >= 1) {
      jssSignal = "safe_repeat";
      clientQualityDelta += 8;
      riskPenaltyDelta -= 5;
      positiveReasons.push(
        reason("reason.repeatHireLongTerm", {
          repeatHires: repeatHireCount,
          longTerm: longTermCount
        })
      );
    }

    const clientIntel = {
      archetype,
      roleCategories,
      historyCount,
      budgetAnchor,
      medianPaidHourly,
      avgPaidHourly,
      medianBilledAmount,
      maxBilledAmount,
      zombieSignal,
      openJobs,
      duplicateOpenJobs,
      reviewWindow: {
        lastViewedByClient: reviewWindow.lastViewedByClient,
        lastViewedHours: reviewWindow.lastViewedHours,
        invitesSent: reviewWindow.invitesSent,
        unansweredInvites: reviewWindow.unansweredInvites,
        interviewing: reviewWindow.interviewing,
        hiredCount: reviewWindow.hiredCount,
        shortlistedCount: reviewWindow.shortlistedCount,
        archivedCount: reviewWindow.archivedCount,
        proposalsOpened: reviewWindow.proposalsOpened,
        proposalsUnopened: reviewWindow.proposalsUnopened,
        isScreenedWave: reviewWindow.isScreenedWave,
        isLateLocked: reviewWindow.isLateLocked
      },
      jssSignal,
      longTermCount,
      repeatHireCount,
      lowRatingCount,
      minHistoryRating,
      redFlags
    };

    return {
      matchDelta,
      clientQualityDelta,
      competitionDelta,
      riskPenaltyDelta,
      suppressMissingBudget,
      isLateLocked: reviewWindow.isLateLocked,
      forcePassOnLateLocked: reviewWindow.forcePassOnLateLocked,
      positiveReasons,
      negativeReasons,
      riskNotes,
      clientIntel
    };
  }

  function extractTopBids(boostState) {
    if (!boostState || typeof boostState !== "object") {
      return { loaded: false, topBids: [] };
    }
    const status = boostState.status;
    if (status !== "done" && status !== "ok") {
      return { loaded: false, topBids: [] };
    }
    const rawList = Array.isArray(boostState.bids)
      ? boostState.bids.map((item) =>
          typeof item === "number" ? item : Number(item && item.amount)
        )
      : Array.isArray(boostState.topBoostedBids)
        ? boostState.topBoostedBids.map(Number)
        : [];
    const topBids = rawList
      .filter((n) => Number.isFinite(n) && n >= 0)
      .sort((a, b) => b - a)
      .slice(0, 4)
      .map((n) => Math.round(n));
    return { loaded: true, topBids };
  }

  function evaluateBoostTactic(jobInput, scoreResult, boostState, settingsInput) {
    const job = jobInput || {};
    const result = scoreResult || {};
    const settings = settingsInput || namespace.DEFAULT_SETTINGS || {};
    const watchThreshold =
      settings.thresholds && Number.isFinite(Number(settings.thresholds.watch))
        ? Number(settings.thresholds.watch)
        : 66;
    const rw = computeReviewWindow(job);
    const { loaded, topBids } = extractTopBids(boostState);
    const slotsFilled = loaded && topBids.length >= 4;
    const fourthSlotBid = loaded ? (slotsFilled ? topBids[3] : 0) : null;
    const minSlotBid = loaded ? (slotsFilled ? fourthSlotBid + 1 : 1) : null;
    const cutoffLimit = Number(result.overallScore) >= 82 ? 25 : 20;
    const cutoffReasonable = loaded ? minSlotBid <= cutoffLimit : null;

    let tactic = "organic_only";
    let reasonKey = "boostTactic.reason.organicOnly";
    let reasonParams = {};

    if (rw.isLateLocked) {
      tactic = "late_locked";
      reasonKey = "boostTactic.reason.lateLocked";
    } else if (rw.isScreenedWave) {
      tactic = "screened_wave";
      reasonKey = "boostTactic.reason.screenedWave";
      reasonParams = {
        shortlisted: rw.shortlistedCount || 0,
        archived: rw.archivedCount || 0
      };
    } else {
      const scoreEligible =
        result.recommendedAction !== "pass" &&
        result.riskLevel === "low" &&
        Number(result.clientQualityScore) >= 60 &&
        Number(result.overallScore) >= watchThreshold;
      const isListWithoutView = job.source === "list" && rw.lastViewedHours === null;
      const activeWindow =
        (rw.lastViewedHours !== null && rw.lastViewedHours <= 24) ||
        (isListWithoutView && (rw.postedAgeHours === null || rw.postedAgeHours < 168)) ||
        (!isListWithoutView &&
          rw.lastViewedHours === null &&
          rw.postedAgeHours !== null &&
          rw.postedAgeHours <= 6);
      const unlockedPool =
        (rw.invitesSent === null || rw.invitesSent <= 2) &&
        (rw.interviewing === null || rw.interviewing <= 2);
      const cutoffOk = loaded
        ? cutoffReasonable === true
        : isListWithoutView || (rw.lastViewedHours !== null && rw.lastViewedHours <= 24);

      if (scoreEligible && activeWindow && unlockedPool && cutoffOk) {
        tactic = "prime_boost";
        if (loaded) {
          if (slotsFilled) {
            reasonKey = "boostTactic.reason.primeBoostWithBid";
            reasonParams = { bid: fourthSlotBid };
          } else {
            reasonKey = "boostTactic.reason.primeBoostOpenSlot";
            reasonParams = { filled: topBids.length };
          }
        } else {
          reasonKey = "boostTactic.reason.primeBoost";
        }
      } else if (
        result.recommendedAction !== "pass" &&
        loaded &&
        cutoffReasonable === false
      ) {
        reasonKey = "boostTactic.reason.organicHighBid";
        reasonParams = { bid: fourthSlotBid };
      }
    }

    const minRoiBoost = loaded ? (tactic === "prime_boost" ? minSlotBid : 0) : null;
    const roiTier = !loaded
      ? "pending"
      : tactic === "prime_boost"
        ? slotsFilled
          ? "beat_fourth"
          : "open_top4"
        : reasonKey === "boostTactic.reason.organicHighBid"
          ? "steep_organic"
          : "organic";

    return {
      tactic,
      fourthSlotBid,
      minRoiBoost,
      roiTier,
      cutoffLimit,
      topBids,
      cutoffReasonable,
      lastViewedHours: rw.lastViewedHours,
      invitesSent: rw.invitesSent,
      unansweredInvites: rw.unansweredInvites,
      interviewing: rw.interviewing,
      shortlistedCount: rw.shortlistedCount,
      archivedCount: rw.archivedCount,
      reasonKey,
      reasonParams
    };
  }

  function resolveTranslator(settingsInput, translate) {
    if (typeof translate === "function") return translate;
    const lang = settingsInput && settingsInput.language;
    return (key, params) => (namespace.t ? namespace.t(lang, key, params) : key);
  }

  function describeBoostBadge(jobInput, scoreResult, boostState, settingsInput, translate) {
    const settings = settingsInput || namespace.DEFAULT_SETTINGS || {};
    const t = resolveTranslator(settings, translate);
    if (!boostState || boostState.status === "loading") {
      return {
        value: t("boost.roi.loading"),
        help: t("boost.loading"),
        tone: "",
        minRoiBoost: null,
        roiTier: "loading"
      };
    }
    if (boostState.status === "error") {
      return {
        value: t("boost.roi.error"),
        help: t("boost.error", { error: boostState.error || "" }),
        tone: "",
        minRoiBoost: null,
        roiTier: "error"
      };
    }
    if (boostState.status !== "done" && boostState.status !== "ok") {
      return {
        value: t("boost.roi.loading"),
        help: t("boost.loading"),
        tone: "",
        minRoiBoost: null,
        roiTier: "loading"
      };
    }
    const evalTactic = evaluateBoostTactic(jobInput, scoreResult, boostState, settings);
    const topBids = evalTactic.topBids;
    const minRoiBoost = evalTactic.minRoiBoost;
    const roiTier = evalTactic.roiTier;
    let value = t("boost.roi.organic");
    if (roiTier === "open_top4") {
      value = topBids.length
        ? t("boost.roi.openPartial", { bids: topBids.join("/") })
        : t("boost.roi.openEmpty");
    } else if (roiTier === "beat_fourth") {
      value = t("boost.roi.beatFourth", { minBid: minRoiBoost });
    } else if (roiTier === "steep_organic") {
      value = t("boost.roi.steepOrganic", { fourthBid: evalTactic.fourthSlotBid });
    }
    const bidsText = topBids.length
      ? t("boost.roi.bidsBreakdown", { bids: topBids.join(" / ") })
      : t("boost.none");
    const reasonText = evalTactic.reasonKey
      ? t(evalTactic.reasonKey, evalTactic.reasonParams)
      : "";
    return {
      value,
      help: [bidsText, reasonText].filter(Boolean).join(" · "),
      tone: minRoiBoost > 0 ? "prime" : "",
      minRoiBoost,
      roiTier
    };
  }

  function formatCompactUsd(value) {
    const num = toNumber(value);
    if (num === null || num <= 0) return "";
    if (num >= 1000000) {
      const m =
        num >= 10000000
          ? Math.round(num / 1000000)
          : Math.round((num / 1000000) * 10) / 10;
      return `$${m}M`;
    }
    if (num >= 1000) {
      const k =
        num >= 10000
          ? Math.round(num / 1000)
          : Math.round((num / 1000) * 10) / 10;
      if (k >= 1000) return "$1M";
      return `$${k}k`;
    }
    return `$${Math.round(num)}`;
  }

  function formatCompactProposals(job) {
    const rawLabel = String((job && job.proposalCountLabel) || "").trim();
    if (rawLabel) {
      const lessMatch = rawLabel.match(/(?:less|fewer)\s+than\s+(\d+)/i);
      if (lessMatch) return `<${lessMatch[1]}`;
      const rangeMatch = rawLabel.match(/(\d+)\s*(?:to|-|–)\s*(\d+)/i);
      if (rangeMatch) return `${rangeMatch[1]}-${rangeMatch[2]}`;
      const plusMatch = rawLabel.match(/(\d+)\s*(?:\+|or\s+more)/i);
      if (plusMatch) return `${plusMatch[1]}+`;
      return rawLabel;
    }
    const count = toNumber(job && job.proposalCount);
    return count !== null && count >= 0 ? String(Math.round(count)) : "";
  }

  function buildListHardNumbers(jobInput, scoreResult, settingsInput, translate) {
    const job = jobInput || {};
    if (job.context && job.context !== "job") return [];
    const result = scoreResult || {};
    const intel = (result && result.clientIntel) || {};
    const settings = settingsInput || namespace.DEFAULT_SETTINGS || {};
    const t = resolveTranslator(settings, translate);
    const desc = String(job.description || "");
    const chips = [];

    const clientParts = [];
    const spend = toNumber(job.clientSpend);
    if (spend !== null && spend > 0) {
      const baseSpend = formatCompactUsd(spend);
      const hasPlus =
        spend >= 1000 && /\$\s*[\d,.]+[kKmM]\+\s*(?:total\s+)?spent/i.test(desc);
      if (baseSpend) {
        clientParts.push(
          t("listNums.spent", { amount: hasPlus ? `${baseSpend}+` : baseSpend })
        );
      }
    }
    const hireRate = toNumber(job.clientHireRate);
    if (hireRate !== null && hireRate >= 0) {
      clientParts.push(t("listNums.hireRate", { rate: Math.round(hireRate) }));
    }
    const paidHourly = [
      toNumber(intel.medianPaidHourly),
      toNumber(intel.avgPaidHourly),
      toNumber(job.clientAverageHourlyRate)
    ].find((n) => n !== null && n > 0);
    const medianBilled = toNumber(intel.medianBilledAmount);
    if (paidHourly) {
      const rate = paidHourly >= 1 ? Math.round(paidHourly) : formatMoney(paidHourly);
      clientParts.push(t("listNums.paidHourly", { rate }));
    } else if (medianBilled !== null && medianBilled > 0) {
      const billedText = formatCompactUsd(medianBilled);
      if (billedText) clientParts.push(t("listNums.paidFixed", { amount: billedText }));
    } else if (spend !== null && spend > 0) {
      const hiresMatch = desc.match(/(?<!%\s*)\b(\d+)\s+hires?\b(?!\s*rate)/i);
      const hires = hiresMatch ? Number(hiresMatch[1]) : 0;
      if (hires >= 1 && spend / hires >= 50) {
        const avgText = formatCompactUsd(spend / hires);
        if (avgText) clientParts.push(t("listNums.avgOrder", { amount: avgText }));
      }
    }
    if (clientParts.length) {
      let clientTone = "";
      if (
        intel.budgetAnchor === "bait_budget" ||
        intel.budgetAnchor === "low_history" ||
        (hireRate !== null && hireRate < 35)
      ) {
        clientTone = "weak";
      } else if (intel.budgetAnchor === "hidden_gem") {
        clientTone = "good";
      }
      chips.push({
        kind: "client",
        text: clientParts.join(" · "),
        tone: clientTone,
        help: t("listNums.clientHelp")
      });
    }

    const marketParts = [];
    const rawHMin = toNumber(job.hourlyMin);
    const rawHMax = toNumber(job.hourlyMax);
    const hMin = rawHMin !== null && rawHMin > 0 ? rawHMin : null;
    const hMax = rawHMax !== null && rawHMax > 0 ? rawHMax : null;
    const fixedBudget = toNumber(job.fixedBudget);
    let budgetText = "";
    if (hMin !== null && hMax !== null) {
      budgetText =
        hMin !== hMax
          ? `$${formatMoney(hMin)}-$${formatMoney(hMax)}/h`
          : `$${formatMoney(hMax)}/h`;
    } else if (hMax !== null || hMin !== null) {
      budgetText = `$${formatMoney(hMax !== null ? hMax : hMin)}/h`;
    } else if (fixedBudget !== null && fixedBudget > 0) {
      budgetText = formatCompactUsd(fixedBudget);
    }
    if (budgetText) {
      if (intel.budgetAnchor === "bait_budget") {
        budgetText = t("listNums.baitBudget", { budget: budgetText });
      }
      marketParts.push(budgetText);
    }
    const proposals = formatCompactProposals(job);
    if (proposals) {
      marketParts.push(t("listNums.proposals", { count: proposals }));
    }
    if (marketParts.length) {
      const marketTone =
        intel.budgetAnchor === "bait_budget" ||
        job.proposalCountBucket === "extreme"
          ? "weak"
          : "";
      chips.push({
        kind: "market",
        text: marketParts.join(" · "),
        tone: marketTone,
        help: t("listNums.marketHelp")
      });
    }

    return chips;
  }

  function summarizeClientIntelForAi(clientIntel, boostTactic) {
    if (!clientIntel && !boostTactic) return null;
    const summary = {};
    if (clientIntel && typeof clientIntel === "object") {
      if (clientIntel.archetype && clientIntel.archetype !== "unknown") {
        summary.archetype = clientIntel.archetype;
      }
      if (Array.isArray(clientIntel.roleCategories) && clientIntel.roleCategories.length) {
        summary.roleCategories = clientIntel.roleCategories.slice(0, 4);
      }
      if (clientIntel.historyCount > 0) summary.historyCount = clientIntel.historyCount;
      if (clientIntel.budgetAnchor && clientIntel.budgetAnchor !== "unknown") {
        summary.budgetAnchor = clientIntel.budgetAnchor;
      }
      if (clientIntel.medianPaidHourly !== null && clientIntel.medianPaidHourly !== undefined) {
        summary.medianPaidHourly = clientIntel.medianPaidHourly;
      }
      if (clientIntel.avgPaidHourly !== null && clientIntel.avgPaidHourly !== undefined) {
        summary.avgPaidHourly = clientIntel.avgPaidHourly;
      }
      if (clientIntel.medianBilledAmount !== null && clientIntel.medianBilledAmount !== undefined) {
        summary.medianBilledAmount = clientIntel.medianBilledAmount;
      }
      if (clientIntel.zombieSignal && clientIntel.zombieSignal !== "neutral") {
        summary.zombieSignal = clientIntel.zombieSignal;
      }
      if (clientIntel.openJobs !== null && clientIntel.openJobs !== undefined) {
        summary.openJobs = clientIntel.openJobs;
      }
      if (Array.isArray(clientIntel.duplicateOpenJobs) && clientIntel.duplicateOpenJobs.length) {
        summary.duplicateOpenJobs = clientIntel.duplicateOpenJobs.slice(0, 3);
      }
      if (clientIntel.jssSignal && clientIntel.jssSignal !== "neutral") {
        summary.jssSignal = clientIntel.jssSignal;
      }
      if (clientIntel.minHistoryRating !== null && clientIntel.minHistoryRating !== undefined) {
        summary.minHistoryRating = clientIntel.minHistoryRating;
      }
      if (Array.isArray(clientIntel.redFlags) && clientIntel.redFlags.length) {
        summary.redFlags = clientIntel.redFlags.slice(0, 4);
      }
      if (clientIntel.repeatHireCount > 0) summary.repeatHireCount = clientIntel.repeatHireCount;
      if (clientIntel.longTermCount > 0) summary.longTermCount = clientIntel.longTermCount;
      if (clientIntel.reviewWindow && typeof clientIntel.reviewWindow === "object") {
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
          const val = clientIntel.reviewWindow[key];
          if (val !== null && val !== undefined && val !== "" && val !== false) {
            rw[key] = val;
          }
        });
        if (Object.keys(rw).length) summary.reviewWindow = rw;
      }
    }
    if (boostTactic && boostTactic.tactic) {
      summary.boostTactic = {
        tactic: boostTactic.tactic,
        ...(boostTactic.fourthSlotBid !== null && boostTactic.fourthSlotBid !== undefined
          ? { fourthSlotBid: boostTactic.fourthSlotBid }
          : {}),
        ...(Number.isFinite(boostTactic.minRoiBoost)
          ? { minRoiBoost: boostTactic.minRoiBoost }
          : {}),
        ...(Array.isArray(boostTactic.topBids) && boostTactic.topBids.length
          ? { topBids: boostTactic.topBids.slice(0, 4) }
          : {})
      };
    }
    return Object.keys(summary).length ? summary : null;
  }

  function buildClientIntelItems(clientIntel, boostTactic, translate) {
    if (!clientIntel && !boostTactic) return [];
    const t = typeof translate === "function" ? translate : (key) => key;
    const items = [];

    if (clientIntel) {
      const archMap = {
        direct_owner: ["intel.archetype.directOwner", "good"],
        dev_middleman: ["intel.archetype.devMiddleman", "weak"],
        single_track: ["intel.archetype.singleTrack", ""],
        unknown: ["intel.archetype.unknown", ""]
      };
      const [archKey, archTone] = archMap[clientIntel.archetype] || archMap.unknown;
      const archMeta =
        Array.isArray(clientIntel.roleCategories) && clientIntel.roleCategories.length
          ? clientIntel.roleCategories.join(" · ")
          : "";
      items.push({
        label: t("intel.archetypeLabel"),
        value: t(archKey),
        detail: archMeta,
        tone: archTone
      });

      const anchorParts = [];
      if (clientIntel.medianPaidHourly !== null && clientIntel.medianPaidHourly !== undefined) {
        anchorParts.push(
          t("intel.paidAnchor.medianHourly", { rate: formatMoney(clientIntel.medianPaidHourly) })
        );
      } else if (clientIntel.avgPaidHourly !== null && clientIntel.avgPaidHourly !== undefined) {
        anchorParts.push(
          t("intel.paidAnchor.avgHourly", { rate: formatMoney(clientIntel.avgPaidHourly) })
        );
      }
      if (
        !anchorParts.length &&
        clientIntel.medianBilledAmount !== null &&
        clientIntel.medianBilledAmount !== undefined
      ) {
        anchorParts.push(
          t("intel.paidAnchor.medianBilled", { amount: formatMoney(clientIntel.medianBilledAmount) })
        );
      }
      const anchorFlag =
        clientIntel.budgetAnchor === "hidden_gem"
          ? [t("intel.paidAnchor.hiddenGem"), "good"]
          : clientIntel.budgetAnchor === "bait_budget"
            ? [t("intel.paidAnchor.bait"), "weak"]
            : clientIntel.budgetAnchor === "low_history"
              ? [t("intel.paidAnchor.low"), "fair"]
              : ["", ""];
      items.push({
        label: t("intel.paidAnchorLabel"),
        value: anchorFlag[0] || anchorParts[0] || "—",
        detail: anchorFlag[0] ? anchorParts.join(" · ") : "",
        tone: anchorFlag[1]
      });
    }

    if (boostTactic && boostTactic.tactic) {
      const tacticMap = {
        prime_boost: ["intel.tactic.primeBoost", "good"],
        organic_only: ["intel.tactic.organicOnly", ""],
        screened_wave: ["intel.tactic.screenedWave", "fair"],
        late_locked: ["intel.tactic.lateLocked", "weak"]
      };
      const [tacKey, tacTone] = tacticMap[boostTactic.tactic] || tacticMap.organic_only;
      const rw = (clientIntel && clientIntel.reviewWindow) || {};
      const meta = [];
      const hasMinBid =
        Number.isFinite(boostTactic.minRoiBoost) && boostTactic.minRoiBoost > 0;
      if (hasMinBid) {
        meta.push(t("intel.tactic.minBid", { bid: boostTactic.minRoiBoost }));
      } else if (
        boostTactic.fourthSlotBid !== null &&
        boostTactic.fourthSlotBid !== undefined
      ) {
        meta.push(t("intel.tactic.fourthBid", { bid: boostTactic.fourthSlotBid }));
      }
      if (rw.lastViewedByClient) meta.push(t("intel.tactic.viewed", { time: rw.lastViewedByClient }));
      if (rw.invitesSent) meta.push(t("intel.tactic.invites", { count: rw.invitesSent }));
      if (rw.interviewing) meta.push(t("intel.tactic.interviews", { count: rw.interviewing }));
      if (rw.shortlistedCount) meta.push(t("intel.tactic.shortlisted", { count: rw.shortlistedCount }));
      const topBids = Array.isArray(boostTactic.topBids) ? boostTactic.topBids : [];
      const bidsHelp =
        boostTactic.fourthSlotBid !== null && boostTactic.fourthSlotBid !== undefined
          ? topBids.length
            ? t("boost.roi.bidsBreakdown", { bids: topBids.join(" / ") })
            : t("boost.none")
          : "";
      const reasonHelp = boostTactic.reasonKey
        ? t(boostTactic.reasonKey, boostTactic.reasonParams)
        : "";
      items.push({
        kind: "boost",
        label: t("intel.boostTacticLabel"),
        value: t(tacKey),
        detail: meta.join(" · "),
        tone: tacTone,
        help: [bidsHelp, reasonHelp].filter(Boolean).join(" · ")
      });
    }

    if (
      clientIntel &&
      (clientIntel.jssSignal !== "neutral" || clientIntel.zombieSignal !== "neutral")
    ) {
      const guardLabels = [];
      let guardTone = "";
      if (clientIntel.jssSignal === "red_flag") {
        guardLabels.push(t("intel.guard.jssRedFlag"));
        guardTone = "weak";
      } else if (clientIntel.jssSignal === "caution") {
        guardLabels.push(t("intel.guard.jssCaution", { rating: clientIntel.minHistoryRating }));
        guardTone = "fair";
      } else if (clientIntel.jssSignal === "safe_repeat") {
        guardLabels.push(t("intel.guard.jssSafe"));
        guardTone = "good";
      }
      if (clientIntel.zombieSignal === "duplicate_repost") {
        guardLabels.push(t("intel.guard.duplicateRepost"));
        guardTone = "weak";
      } else if (clientIntel.zombieSignal === "zombie_flood") {
        guardLabels.push(t("intel.guard.zombieOpenJobs"));
        if (guardTone !== "weak") guardTone = "fair";
      } else if (clientIntel.zombieSignal === "focused_buyer") {
        guardLabels.push(t("intel.guard.focusedBuyer"));
        if (!guardTone) guardTone = "good";
      }
      items.push({
        label: t("intel.guardLabel"),
        value: guardLabels[0] || "—",
        detail: guardLabels.slice(1).join(" · "),
        tone: guardTone
      });
    }

    return items;
  }

  const api = {
    evaluateClientSignals,
    evaluateBoostTactic,
    describeBoostBadge,
    formatCompactUsd,
    buildListHardNumbers,
    summarizeClientIntelForAi,
    buildClientIntelItems,
    classifyHistoryRole,
    titleSimilarity,
    detectJssRedFlags
  };

  root.UpworkEnhancer = { ...namespace, ...api };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : window);
