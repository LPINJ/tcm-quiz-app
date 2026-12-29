// Quiz filtering, spaced-repetition scheduling, same-session retry queue, and 4-type evaluation helpers

import { DEFAULT_SETTINGS, createEmptyProgress, normalizeMcqAnswer, parseSrsIntervals } from './store.js';

export const DAY_MS = 24 * 60 * 60 * 1000;
export const TEN_MIN_MS = 10 * 60 * 1000;

export const TYPE_LABELS = {
  mcq: '選擇',
  qa: '問答',
  fill: '填充',
  match: '配對'
};

export const CIRCLED_NUMS = ['①', '②', '③', '④', '⑤', '⑥', '⑦', '⑧', '⑨', '⑩'];

export function parseSubject(subject = '') {
  const full = String(subject).trim();
  const idx = full.search(/[-－]/);
  if (idx === -1) {
    return { group: full || '未分類', unit: '', full: full || '未分類' };
  }
  const group = full.slice(0, idx).trim() || '未分類';
  const unit = full.slice(idx + 1).trim();
  return { group, unit, full };
}

/**
 * Mistake book criteria:
 * Only questions answered wrong (currently at streak 0 with isWrong) OR marked unfamiliar.
 * Brand-new unattempted questions (attempts === 0) are excluded.
 */
export function isMistakeQuestion(progress) {
  if (!progress || progress.deleted) return false;
  return Boolean((progress.isWrong && progress.streak === 0) || progress.unfamiliar);
}

/**
 * Brand-new question that has never been attempted.
 */
export function isNewQuestion(progress) {
  return !progress || progress.deleted || !(progress.attempts > 0);
}

/**
 * Whether a question is due for review now (`!nextReviewAt || nextReviewAt <= now`).
 * Backward-compatibility rule: legacy records with `status === 'mastered'` and no `nextReviewAt`
 * remain treated as mastered (not due) until reset or practiced in free mode.
 */
export function isDueQuestion(progress, nowMs = Date.now()) {
  if (!progress || progress.deleted || !(progress.attempts > 0)) return true;
  if (!progress.nextReviewAt) {
    return progress.status !== 'mastered';
  }
  const ts = Date.parse(progress.nextReviewAt);
  if (Number.isNaN(ts)) return true;
  return ts <= nowMs;
}

/**
 * Attempted question that is currently due for review.
 */
export function isDueReviewQuestion(progress, nowMs = Date.now()) {
  return Boolean(progress && !progress.deleted && progress.attempts > 0 && isDueQuestion(progress, nowMs));
}

/**
 * Mastered question that is currently NOT due (solidly retained).
 */
export function isRetainedMastered(progress, nowMs = Date.now()) {
  return Boolean(progress && !progress.deleted && progress.status === 'mastered' && !isDueQuestion(progress, nowMs));
}

export function formatIntervalLabel(days) {
  const n = Number(days);
  if (!Number.isFinite(n) || n <= 0) return '10 分鐘後';
  if (n < 1) return `${Math.max(1, Math.round(n * 24))} 小時後`;
  return `${n} 天後`;
}

export function formatNextReviewRelative(nextReviewAt, nowMs = Date.now()) {
  if (!nextReviewAt) return '未排程';
  const ts = Date.parse(nextReviewAt);
  if (Number.isNaN(ts)) return '未排程';
  const diffMs = ts - nowMs;
  if (diffMs <= 0) return '已到期';
  const mins = Math.ceil(diffMs / 60000);
  if (mins < 60) return `${mins} 分鐘後`;
  const hours = Math.ceil(diffMs / 3600000);
  if (hours < 24) return `${hours} 小時後`;
  const days = Math.ceil(diffMs / DAY_MS);
  return `${days} 天後`;
}

export function getSubjectHierarchy(activeQuestions, progressMap = null, nowMs = Date.now()) {
  const groups = new Map();
  const makeBucket = () => ({ count: 0, dueReview: 0, newCount: 0, mastered: 0, skippedToday: 0 });
  const accumulate = (bucket, q) => {
    bucket.count += 1;
    if (!progressMap) return;
    const rawP = progressMap[q.id];
    const p = rawP && !rawP.deleted ? rawP : null;
    if (isNewQuestion(p)) {
      bucket.newCount += 1;
    } else if (isDueQuestion(p, nowMs)) {
      bucket.dueReview += 1;
    } else if (p.status === 'mastered') {
      bucket.mastered += 1;
    } else {
      bucket.skippedToday += 1;
    }
  };

  for (const q of activeQuestions) {
    const { group, unit, full } = parseSubject(q.subject);
    if (!groups.has(group)) {
      groups.set(group, { group, ...makeBucket(), allSubjects: new Set(), units: new Map() });
    }
    const gEntry = groups.get(group);
    accumulate(gEntry, q);
    gEntry.allSubjects.add(full);
    if (unit) {
      if (!gEntry.units.has(full)) {
        gEntry.units.set(full, { full, unit, ...makeBucket() });
      }
      accumulate(gEntry.units.get(full), q);
    }
  }

  return Array.from(groups.values())
    .map((g) => ({
      group: g.group,
      count: g.count,
      dueReview: g.dueReview,
      newCount: g.newCount,
      mastered: g.mastered,
      skippedToday: g.skippedToday,
      allSubjects: Array.from(g.allSubjects).sort((a, b) => a.localeCompare(b, 'zh-Hant')),
      units: Array.from(g.units.values()).sort((a, b) => a.unit.localeCompare(b.unit, 'zh-Hant'))
    }))
    .sort((a, b) => a.group.localeCompare(b.group, 'zh-Hant'));
}

export function filterQuestions(activeQuestions, progressMap, filters, nowMs = Date.now()) {
  const {
    scope = 'due',
    freePractice = false,
    selectedSubjects = [],
    selectedTypes = []
  } = filters || {};

  const subjectSet = selectedSubjects.length > 0 ? new Set(selectedSubjects) : null;
  const typeSet = selectedTypes.length > 0 ? new Set(selectedTypes) : null;

  return activeQuestions.filter((q) => {
    const rawP = progressMap[q.id];
    const p = rawP && !rawP.deleted ? rawP : createEmptyProgress(q.id);

    if (subjectSet && !subjectSet.has(q.subject)) return false;
    if (typeSet && !typeSet.has(q.type)) return false;

    if (scope === 'mistakes') {
      return isMistakeQuestion(p);
    }

    if (freePractice) {
      // Force free practice: include not-yet-due and mastered items for cramming
      if (scope === 'unmastered') {
        return p.status !== 'mastered';
      }
      return true;
    }

    // Default SRS mode: only draw due questions & new questions (!nextReviewAt || nextReviewAt <= now)
    if (scope === 'unmastered') {
      return p.status !== 'mastered' && isDueQuestion(p, nowMs);
    }
    if (scope === 'all') {
      return true;
    }
    // scope === 'due' (default)
    return isDueQuestion(p, nowMs);
  });
}

export function fisherYatesShuffle(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

/**
 * Build priority-ordered session queue:
 * 1. Wrong (streak 0 & isWrong)
 * 2. Unfamiliar
 * 3. Due review questions (attempted & nextReviewAt <= now, earliest due first)
 * 4. Brand-new questions (attempts === 0)
 * 5. Not-yet-due learning questions (when freePractice is enabled)
 * 6. Mastered not-yet-due questions (when freePractice / scope='all' is enabled)
 */
export function buildQuizQueue(filteredQuestions, progressMap, limit = 0, nowMs = Date.now()) {
  const tiers = [[], [], [], [], [], []];

  for (const q of filteredQuestions) {
    const rawP = progressMap[q.id];
    const p = rawP && !rawP.deleted ? rawP : createEmptyProgress(q.id);
    if (p.isWrong && p.streak === 0) {
      tiers[0].push({ q, source: 'due' });
    } else if (p.unfamiliar) {
      tiers[1].push({ q, source: 'due' });
    } else if (!p.attempts) {
      tiers[3].push({ q, source: 'new' });
    } else if (isDueQuestion(p, nowMs)) {
      tiers[2].push({ q, source: 'due', dueTs: Date.parse(p.nextReviewAt) || 0 });
    } else if (p.status !== 'mastered') {
      tiers[4].push({ q, source: 'free' });
    } else {
      tiers[5].push({ q, source: 'free' });
    }
  }

  // Sort due review tier slightly by earliest overdue first while shuffling ties
  const dueTier = fisherYatesShuffle(tiers[2]).sort((a, b) => (a.dueTs || 0) - (b.dueTs || 0));

  const ordered = [
    ...fisherYatesShuffle(tiers[0]),
    ...fisherYatesShuffle(tiers[1]),
    ...dueTier,
    ...fisherYatesShuffle(tiers[3]),
    ...fisherYatesShuffle(tiers[4]),
    ...fisherYatesShuffle(tiers[5])
  ];

  const sliced = limit > 0 ? ordered.slice(0, limit) : ordered;
  return sliced.map((entry) => ({
    id: entry.q.id,
    isRetry: false,
    source: entry.source
  }));
}

/**
 * Insert a wrong/unfamiliar question 3-5 cards later in the current session
 * without creating duplicate pending retries.
 */
export function requeueInSession(queue, currentIndex, questionId) {
  const upcoming = queue.slice(currentIndex + 1);
  if (upcoming.some((item) => item.id === questionId)) {
    return queue;
  }
  const remaining = upcoming.length;
  const offset = Math.min(remaining, 3 + Math.floor(Math.random() * 3));
  const insertAt = currentIndex + 1 + offset;
  const nextQueue = [...queue];
  nextQueue.splice(insertAt, 0, { id: questionId, isRetry: true, source: 'retry' });
  return nextQueue;
}

export function previewNextSolidIntervalDays(prevProgress, { isRetry = false, srsIntervals = DEFAULT_SETTINGS.srsIntervals } = {}) {
  const intervals = parseSrsIntervals(srsIntervals);
  if (isRetry) {
    return Number(prevProgress?.intervalDays) || 0;
  }
  const nextStreak = (prevProgress?.streak || 0) + 1;
  const idx = Math.min(Math.max(0, nextStreak - 1), intervals.length - 1);
  return intervals[idx];
}

/**
 * Compute updated Progress after user selects feedback.
 * Combines existing streak/mastery/mistake fields with spaced repetition (nextReviewAt & intervalDays):
 * - solid: streak + 1, interval expands along srsIntervals (default 1 -> 3 -> 7 -> 14 -> 30 days)
 * - fuzzy: keep streak, do NOT expand interval (10 min later or next day, plus same-session retry)
 * - wrong: streak -> 0, reset interval to immediate (now), add to mistake book & same-session retry
 */
export function applyFeedback(
  prevProgress,
  outcome,
  {
    isRetry = false,
    masteryTarget = 2,
    srsIntervals = DEFAULT_SETTINGS.srsIntervals,
    fuzzyDelayMode = '10m',
    now = Date.now()
  } = {}
) {
  const base = prevProgress ? { ...prevProgress } : createEmptyProgress('');
  const intervals = parseSrsIntervals(srsIntervals);
  const next = {
    ...createEmptyProgress(base.id || ''),
    ...base,
    attempts: (base.attempts || 0) + 1,
    lastReviewedAt: now,
    updatedAt: now
  };

  if (outcome === 'solid') {
    if (!isRetry) {
      next.streak = (base.streak || 0) + 1;
      next.isWrong = false;
      next.unfamiliar = false;
      next.status = next.streak >= masteryTarget ? 'mastered' : 'learning';
      const stepIdx = Math.min(next.streak - 1, intervals.length - 1);
      const days = intervals[stepIdx];
      next.intervalDays = days;
      next.nextReviewAt = new Date(now + days * DAY_MS).toISOString();
    }
    // If isRetry: preserve streak, mistake/unfamiliar flag, and short review schedule until passed fresh
    return next;
  }

  if (outcome === 'fuzzy') {
    next.streak = base.streak || 0;
    next.status = 'learning';
    next.unfamiliar = true;
    next.isWrong = false;
    if (fuzzyDelayMode === '1d') {
      next.intervalDays = 1;
      next.nextReviewAt = new Date(now + DAY_MS).toISOString();
    } else {
      next.intervalDays = 0;
      next.nextReviewAt = new Date(now + TEN_MIN_MS).toISOString();
    }
    return next;
  }

  // outcome === 'wrong'
  next.streak = 0;
  next.status = 'learning';
  next.isWrong = true;
  next.wrongCount = (base.wrongCount || 0) + 1;
  next.intervalDays = 0;
  next.nextReviewAt = new Date(now).toISOString();
  return next;
}

export function extractOptionKey(optionText, index) {
  const text = String(optionText || '').trim();
  const m = text.match(/^([A-Za-z])[\.\s、\)）:：]/);
  if (m) return m[1].toUpperCase();
  return String.fromCharCode(65 + index);
}

export function stripOptionPrefix(optionText) {
  return String(optionText || '').trim().replace(/^[A-Za-z][\.\s、\)）:：]\s*/, '');
}

export function parseMcqAnswerKeys(answer) {
  const norm = normalizeMcqAnswer(answer);
  if (/^[A-F]{1,6}$/.test(norm)) {
    return norm.split('');
  }
  return [];
}

export function isMultiSelectMcq(question) {
  if (!question || question.type !== 'mcq') return false;
  return parseMcqAnswerKeys(question.answer).length >= 2;
}

export function getQuestionTypeLabel(question, { showMultiCount = false } = {}) {
  if (isMultiSelectMcq(question)) {
    const count = parseMcqAnswerKeys(question.answer).length;
    return showMultiCount ? `複選 · 應選 ${count} 項` : '複選';
  }
  return TYPE_LABELS[question?.type] || question?.type || '';
}

export function checkMcqAnswer(question, selectedIndex) {
  const target = normalizeMcqAnswer(question.answer).toUpperCase();
  const chosenOpt = question.options?.[selectedIndex] ?? '';
  const chosenKey = extractOptionKey(chosenOpt, selectedIndex);

  let correctIndex = -1;
  (question.options || []).forEach((opt, idx) => {
    const key = extractOptionKey(opt, idx);
    if (key === target || String(opt).trim().toUpperCase() === target) {
      correctIndex = idx;
    }
  });

  const isCorrect =
    chosenKey === target ||
    String(chosenOpt).trim().toUpperCase() === target ||
    (correctIndex !== -1 && selectedIndex === correctIndex);

  return { isCorrect, correctIndex, chosenKey };
}

/**
 * Grade a multi-select MCQ question:
 * - Exact match requires deduplicated, uppercased, sorted keys to equal normalized answer (e.g. "ACD" === "ACD").
 * - Produces per-option visual states: 'correct' (選對), 'missed' (漏選), 'wrong' (誤選), 'neutral'.
 */
export function checkMultiMcqAnswer(question, selectedIndices = []) {
  const options = question.options || [];
  const targetKeys = parseMcqAnswerKeys(question.answer);
  const targetAnswer = targetKeys.join('');
  const targetSet = new Set(targetKeys);

  const validIndices = Array.from(
    new Set((selectedIndices || []).map(Number).filter((i) => Number.isInteger(i) && i >= 0 && i < options.length))
  );
  const chosenKeys = Array.from(new Set(validIndices.map((idx) => extractOptionKey(options[idx], idx)))).sort();
  const chosenAnswer = chosenKeys.join('');
  const chosenSet = new Set(chosenKeys);

  let correctCount = 0;
  let missedCount = 0;
  let wrongCount = 0;

  const optionStates = options.map((opt, idx) => {
    const key = extractOptionKey(opt, idx);
    const inTarget = targetSet.has(key);
    const inChosen = chosenSet.has(key);
    if (inTarget && inChosen) {
      correctCount += 1;
      return 'correct';
    }
    if (inTarget && !inChosen) {
      missedCount += 1;
      return 'missed';
    }
    if (!inTarget && inChosen) {
      wrongCount += 1;
      return 'wrong';
    }
    return 'neutral';
  });

  const isCorrect = targetAnswer.length > 0 && chosenAnswer === targetAnswer;
  const isPartial = !isCorrect && correctCount > 0;

  return {
    isCorrect,
    isPartial,
    chosenAnswer,
    targetAnswer,
    optionStates,
    correctCount,
    missedCount,
    wrongCount
  };
}

export function normalizeFillText(text) {
  return String(text || '')
    .trim()
    .replace(/[\s\u3000]+/g, '')
    .toLowerCase();
}

export function isFillBlankMatch(userValue, expectedAnswer) {
  const normUser = normalizeFillText(userValue);
  const normExpected = normalizeFillText(expectedAnswer);
  return normUser.length > 0 && normUser === normExpected;
}

export function splitFillStem(questionText) {
  return String(questionText || '').split(/_{3,}/g);
}

export function shuffleMatchRightOrder(pairCount) {
  const indices = Array.from({ length: pairCount }, (_, i) => i);
  if (pairCount <= 1) return indices;
  let shuffled = fisherYatesShuffle(indices);
  // Avoid identical unshuffled order when possible
  if (shuffled.every((val, idx) => val === idx)) {
    shuffled = [...shuffled.slice(1), shuffled[0]];
  }
  return shuffled;
}

export function computeOverallStats(activeQuestions, progressMap, nowMs = Date.now()) {
  let mastered = 0;
  let masteredAll = 0;
  let dueReview = 0;
  let newCount = 0;
  let scheduledNotDue = 0;
  let mistakes = 0;

  for (const q of activeQuestions) {
    const rawP = progressMap[q.id];
    const p = rawP && !rawP.deleted ? rawP : null;
    if (p?.status === 'mastered') masteredAll += 1;
    if (isMistakeQuestion(p)) mistakes += 1;

    if (isNewQuestion(p)) {
      newCount += 1;
    } else if (isDueQuestion(p, nowMs)) {
      dueReview += 1;
    } else if (p.status === 'mastered') {
      mastered += 1;
    } else {
      scheduledNotDue += 1;
    }
  }

  const total = activeQuestions.length;
  const dueTotal = dueReview + newCount;
  const skippedToday = scheduledNotDue + mastered;
  const pct = total > 0 ? Math.round((mastered / total) * 100) : 0;

  return {
    total,
    dueReview,
    newCount,
    dueTotal,
    mastered,
    masteredAll,
    scheduledNotDue,
    skippedToday,
    unmastered: total - masteredAll,
    mistakes,
    pct
  };
}
