// Quiz filtering, priority scheduling, same-session retry queue, and 4-type evaluation helpers

import { createEmptyProgress } from './store.js';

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

export function getSubjectHierarchy(activeQuestions) {
  const groups = new Map();
  for (const q of activeQuestions) {
    const { group, unit, full } = parseSubject(q.subject);
    if (!groups.has(group)) {
      groups.set(group, { group, count: 0, allSubjects: new Set(), units: new Map() });
    }
    const gEntry = groups.get(group);
    gEntry.count += 1;
    gEntry.allSubjects.add(full);
    if (unit) {
      gEntry.units.set(full, {
        full,
        unit,
        count: (gEntry.units.get(full)?.count || 0) + 1
      });
    }
  }
  return Array.from(groups.values()).map((g) => ({
    group: g.group,
    count: g.count,
    allSubjects: Array.from(g.allSubjects).sort(),
    units: Array.from(g.units.values()).sort((a, b) => a.unit.localeCompare(b.unit, 'zh-Hant'))
  }));
}

/**
 * Mistake book criteria:
 * Only questions answered wrong (currently at streak 0 with isWrong) OR marked unfamiliar.
 * Brand-new unattempted questions (attempts === 0) are excluded.
 */
export function isMistakeQuestion(progress) {
  if (!progress) return false;
  return Boolean((progress.isWrong && progress.streak === 0) || progress.unfamiliar);
}

export function filterQuestions(activeQuestions, progressMap, filters) {
  const {
    scope = 'unmastered',
    selectedSubjects = [],
    selectedTypes = []
  } = filters || {};

  const subjectSet = selectedSubjects.length > 0 ? new Set(selectedSubjects) : null;
  const typeSet = selectedTypes.length > 0 ? new Set(selectedTypes) : null;

  return activeQuestions.filter((q) => {
    const p = progressMap[q.id] || createEmptyProgress(q.id);

    if (scope === 'unmastered' && p.status === 'mastered') return false;
    if (scope === 'mistakes' && !isMistakeQuestion(p)) return false;

    if (subjectSet && !subjectSet.has(q.subject)) return false;
    if (typeSet && !typeSet.has(q.type)) return false;

    return true;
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
 * 3. Never attempted
 * 4. Learning with streak >= 1
 * 5. Mastered (only if included by scope='all')
 */
export function buildQuizQueue(filteredQuestions, progressMap, limit = 0) {
  const tiers = [[], [], [], [], []];

  for (const q of filteredQuestions) {
    const p = progressMap[q.id] || createEmptyProgress(q.id);
    if (p.isWrong && p.streak === 0) {
      tiers[0].push(q);
    } else if (p.unfamiliar) {
      tiers[1].push(q);
    } else if (!p.attempts) {
      tiers[2].push(q);
    } else if (p.status !== 'mastered') {
      tiers[3].push(q);
    } else {
      tiers[4].push(q);
    }
  }

  const ordered = tiers.flatMap((tier) => fisherYatesShuffle(tier));
  const sliced = limit > 0 ? ordered.slice(0, limit) : ordered;
  return sliced.map((q) => ({ id: q.id, isRetry: false }));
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
  nextQueue.splice(insertAt, 0, { id: questionId, isRetry: true });
  return nextQueue;
}

/**
 * Compute updated Progress after user selects feedback.
 * Same-session retry answering 'solid' validates immediate recall without
 * double-counting toward mastery streak.
 */
export function applyFeedback(prevProgress, outcome, { isRetry = false, masteryTarget = 2 } = {}) {
  const base = prevProgress ? { ...prevProgress } : createEmptyProgress('');
  const now = Date.now();
  const next = {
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
    }
    // If isRetry: preserve streak & mistake/unfamiliar flag until passed fresh in a later session
    return next;
  }

  if (outcome === 'fuzzy') {
    next.streak = base.streak || 0;
    next.status = 'learning';
    next.unfamiliar = true;
    next.isWrong = false;
    return next;
  }

  // outcome === 'wrong'
  next.streak = 0;
  next.status = 'learning';
  next.isWrong = true;
  next.wrongCount = (base.wrongCount || 0) + 1;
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

export function checkMcqAnswer(question, selectedIndex) {
  const target = String(question.answer || '').trim().toUpperCase();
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

export function computeOverallStats(activeQuestions, progressMap) {
  let mastered = 0;
  let mistakes = 0;
  for (const q of activeQuestions) {
    const p = progressMap[q.id];
    if (p?.status === 'mastered') mastered += 1;
    if (isMistakeQuestion(p)) mistakes += 1;
  }
  const total = activeQuestions.length;
  const pct = total > 0 ? Math.round((mastered / total) * 100) : 0;
  return { total, mastered, unmastered: total - mastered, mistakes, pct };
}
