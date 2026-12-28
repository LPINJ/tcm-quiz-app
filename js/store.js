// LocalStorage persistence, 4-type JSON validation/import, and optional demo dataset

const KEYS = {
  questions: 'tcm_quiz_questions_v1',
  progress: 'tcm_quiz_progress_v1',
  settings: 'tcm_quiz_settings_v1',
  meta: 'tcm_quiz_meta_v1'
};

export const DEFAULT_SETTINGS = {
  masteryTarget: 2,
  srsIntervals: [1, 3, 7, 14, 30],
  fuzzyDelayMode: '10m', // '10m' | '1d'
  showMultiSelectCount: false,
  gasUrl: '',
  syncToken: '',
  includeGeminiPrompt: true
};

/**
 * Normalize single-select or multi-select MCQ answers.
 * - Array format e.g. ["D", "a", "C"] -> "ACD"
 * - String format e.g. "DCA", "A, C, D", "a d" -> "ACD"
 * - Preserves non-letter custom answer text if it does not match option keys.
 */
export function normalizeMcqAnswer(rawAnswer) {
  if (rawAnswer === undefined || rawAnswer === null) return '';

  if (Array.isArray(rawAnswer)) {
    const keys = [];
    for (const entry of rawAnswer) {
      const s = String(entry ?? '').trim();
      if (!s) continue;
      const m = s.match(/^[\(（]?([A-Fa-f])[\)）\.\s、:：]?/);
      if (m) {
        keys.push(m[1].toUpperCase());
      } else {
        const cleaned = s.replace(/[\s,，、;；\/+&()（）]+/g, '').toUpperCase();
        if (/^[A-F]{1,6}$/.test(cleaned)) {
          keys.push(...cleaned.split(''));
        }
      }
    }
    if (keys.length === 0) return '';
    return Array.from(new Set(keys)).sort().join('');
  }

  const str = String(rawAnswer).trim();
  if (!str) return '';
  const stripped = str.replace(/[\s,，、;；\/+&()（）]+/g, '').toUpperCase();
  if (/^[A-F]{1,6}$/.test(stripped)) {
    return Array.from(new Set(stripped.split(''))).sort().join('');
  }
  return str;
}

export function parseSrsIntervals(input) {
  const arr = Array.isArray(input)
    ? input
    : String(input || '')
        .split(/[\s,，、/→>-]+/)
        .filter(Boolean);
  const nums = arr
    .map((v) => Number(v))
    .filter((n) => Number.isFinite(n) && n > 0)
    .map((n) => Math.min(365, Math.round(n * 10) / 10));
  return nums.length > 0 ? nums : [...DEFAULT_SETTINGS.srsIntervals];
}

export function normalizeNextReviewAt(val) {
  if (val === undefined || val === null || val === '') return '';
  if (typeof val === 'number') {
    if (!Number.isFinite(val) || val <= 0) return '';
    return new Date(val).toISOString();
  }
  const str = String(val).trim();
  if (!str) return '';
  if (/^\d+$/.test(str)) {
    const n = Number(str);
    return n > 0 ? new Date(n).toISOString() : '';
  }
  const ts = Date.parse(str);
  return Number.isNaN(ts) ? '' : new Date(ts).toISOString();
}

export const DEMO_QUESTIONS = [
  {
    id: 'demo_mcq_001',
    subject: '方劑學-解表劑',
    type: 'mcq',
    question: '桂枝湯中「解肌發表、助衛陽」的君藥為下列何者？',
    options: ['A. 桂枝', 'B. 麻黃', 'C. 白芍', 'D. 生薑'],
    answer: 'A',
    explanation: '桂枝辛甘溫，溫通衛陽、解肌發表，為本方君藥；配白芍酸苦微寒斂陰和營，一散一收，共奏解肌發表、調和營衛之功。',
    mnemonic: '桂枝解肌芍斂陰，薑棗甘草調營衛。',
    isDemo: true
  },
  {
    id: 'demo_qa_001',
    subject: '中醫基礎理論-藏象',
    type: 'qa',
    question: '簡述「脾主運化」包含哪兩個層面？若失調分別容易出現什麼常見症狀？',
    answer: '1. 運化水穀精微：將飲食化為水穀精微並輸布全身；失調可見腹脹、便溏、納呆、倦怠消瘦。\n2. 運化水液：吸收轉輸體內水濕；失調則水濕內停，見痰飲、水腫、泄瀉。',
    explanation: '脾為後天之本、氣血生化之源，運化水穀與運化水液相輔相成，臨床治濕常兼健脾。',
    mnemonic: '脾運水穀生氣血，脾運水濕防痰腫。',
    isDemo: true
  },
  {
    id: 'demo_fill_001',
    subject: '中醫婦科-婦科雜病',
    type: 'fill',
    question: '腎陰虛所致經斷前後諸證，病機常屬 ___ ，治法宜 ___ ，若潮熱盜汗明顯主方常選用 ___ 。',
    blanks: ['陰虛陽亢', '養陰清熱', '知柏地黃丸'],
    explanation: '腎水虧虛不能涵木制火，致虛火內擾；知柏地黃丸在六味地黃丸滋補腎陰基礎上加知母、黃柏清瀉相火。',
    mnemonic: '六味加知柏，專清相火虛熱。',
    isDemo: true
  },
  {
    id: 'demo_match_001',
    subject: '方劑學-清熱劑',
    type: 'match',
    question: '請將溫病衛氣營血各階段常見證型與代表主方配對：',
    pairs: [
      { left: '氣分熱盛（四大症）', right: '白虎湯' },
      { left: '熱入營分（身熱夜甚）', right: '清營湯' },
      { left: '熱入血分（吐衄發斑）', right: '犀角地黃湯' }
    ],
    explanation: '衛氣營血辨證中，氣分大熱用白虎湯辛寒清氣；入營透熱轉氣用清營湯；入血涼血散血用犀角地黃湯（現常用水牛角代犀角）。',
    mnemonic: '氣白虎、營清營、血犀角地黃。',
    isDemo: true
  }
];

function safeRead(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function safeWrite(key, value) {
  localStorage.setItem(key, JSON.stringify(value));
}

function getSubjectGroup(subject = '') {
  const full = String(subject || '').trim();
  const idx = full.search(/[-－]/);
  return idx === -1 ? full || '未分類' : full.slice(0, idx).trim() || '未分類';
}

export function createEmptyProgress(id) {
  return {
    id,
    streak: 0,
    status: 'learning',
    unfamiliar: false,
    isWrong: false,
    wrongCount: 0,
    attempts: 0,
    lastReviewedAt: 0,
    nextReviewAt: '',
    intervalDays: 0,
    updatedAt: 0
  };
}

export function normalizeProgressRecord(raw) {
  if (!raw || !raw.id) return null;
  const id = String(raw.id).trim();
  if (!id) return null;
  const rawInterval = Number(raw.intervalDays);
  return {
    ...createEmptyProgress(id),
    streak: Number(raw.streak) || 0,
    status: raw.status === 'mastered' ? 'mastered' : 'learning',
    unfamiliar: Boolean(raw.unfamiliar),
    isWrong: Boolean(raw.isWrong),
    wrongCount: Number(raw.wrongCount) || 0,
    attempts: Number(raw.attempts) || 0,
    lastReviewedAt: Number(raw.lastReviewedAt) || 0,
    nextReviewAt: normalizeNextReviewAt(raw.nextReviewAt),
    intervalDays: Number.isFinite(rawInterval) && rawInterval >= 0 ? rawInterval : 0,
    updatedAt: Number(raw.updatedAt) || 0
  };
}

export function normalizeQuestionRecord(raw, now = Date.now()) {
  const type = String(raw.type || '').trim().toLowerCase();
  const normalizedAnswer =
    type === 'mcq'
      ? normalizeMcqAnswer(raw.answer)
      : raw.answer !== undefined && raw.answer !== null
        ? String(raw.answer).trim()
        : '';
  const base = {
    id: String(raw.id || '').trim(),
    subject: String(raw.subject || '').trim(),
    type,
    question: String(raw.question || '').trim(),
    options: Array.isArray(raw.options) ? raw.options.map((o) => String(o)) : [],
    answer: normalizedAnswer,
    blanks: Array.isArray(raw.blanks) ? raw.blanks.map((b) => String(b).trim()) : [],
    pairs: Array.isArray(raw.pairs)
      ? raw.pairs.map((p) => ({
          left: String(p?.left || '').trim(),
          right: String(p?.right || '').trim()
        }))
      : [],
    explanation: raw.explanation !== undefined && raw.explanation !== null ? String(raw.explanation).trim() : '',
    mnemonic: raw.mnemonic !== undefined && raw.mnemonic !== null ? String(raw.mnemonic).trim() : '',
    isDemo: Boolean(raw.isDemo),
    deleted: Boolean(raw.deleted),
    archived: Boolean(raw.archived),
    flagged: Boolean(raw.flagged),
    flagReason: raw.flagReason !== undefined && raw.flagReason !== null ? String(raw.flagReason).trim() : '',
    flaggedAt: Number(raw.flaggedAt) || 0,
    updatedAt: Number(raw.updatedAt) || now
  };
  return base;
}

export function validateQuestionItem(item, index) {
  if (!item || typeof item !== 'object') {
    return `第 ${index + 1} 筆不是有效的 JSON 物件`;
  }
  const id = String(item.id || '').trim();
  const subject = String(item.subject || '').trim();
  const type = String(item.type || '').trim().toLowerCase();
  const question = String(item.question || '').trim();

  if (!id) return `第 ${index + 1} 筆缺少 id`;
  if (!subject) return `題目 ${id} 缺少 subject`;
  if (!question) return `題目 ${id} 缺少 question`;
  if (!['mcq', 'qa', 'fill', 'match'].includes(type)) {
    return `題目 ${id} 的 type "${item.type}" 無效（須為 mcq / qa / fill / match）`;
  }

  if (type === 'mcq') {
    if (!Array.isArray(item.options) || item.options.length < 2) {
      return `選擇題 ${id} 的 options 須至少包含 2 個選項`;
    }
    const normAns = normalizeMcqAnswer(item.answer);
    if (!normAns) {
      return `選擇題 ${id} 缺少 answer`;
    }
    // Single-select or multi-select option key strings (^[A-F]{1,6}$) pass cleanly after dedup + sort.
    // If array format was provided, ensure it produced valid A-F option keys.
    if (Array.isArray(item.answer) && !/^[A-F]{1,6}$/.test(normAns)) {
      return `選擇題 ${id} 的陣列 answer 須為 A–F 選項字母`;
    }
  } else if (type === 'qa') {
    if (!String(item.answer || '').trim()) {
      return `問答題 ${id} 缺少 answer`;
    }
  } else if (type === 'fill') {
    if (!Array.isArray(item.blanks) || item.blanks.length < 1 || item.blanks.some((b) => !String(b || '').trim())) {
      return `填充題 ${id} 的 blanks 須為至少 1 個非空字串陣列`;
    }
  } else if (type === 'match') {
    if (
      !Array.isArray(item.pairs) ||
      item.pairs.length < 2 ||
      item.pairs.some((p) => !p || !String(p.left || '').trim() || !String(p.right || '').trim())
    ) {
      return `配對題 ${id} 的 pairs 須至少包含 2 組有效的 { left, right }`;
    }
  }
  return null;
}

/**
 * Yellow-light quality warnings for valid questions before import.
 * Users may choose to skip warned items or continue importing them.
 */
export function checkQuestionWarnings(item) {
  const warnings = [];
  if (!item || typeof item !== 'object') return warnings;

  const id = String(item.id || '').trim();
  const type = String(item.type || '').trim().toLowerCase();
  const question = String(item.question || '').trim();
  const answer = item.answer !== undefined && item.answer !== null ? String(item.answer).trim() : '';
  const blanks = Array.isArray(item.blanks) ? item.blanks.map((b) => String(b || '').trim()) : [];
  const hasOptions = Array.isArray(item.options) && item.options.length > 0;

  // 0. mcq answer key references a letter not found in options
  if (type === 'mcq' && hasOptions) {
    const normAns = normalizeMcqAnswer(item.answer);
    if (/^[A-F]{1,6}$/.test(normAns)) {
      const optKeys = new Set(
        item.options.map((opt, idx) => {
          const m = String(opt || '').trim().match(/^([A-Za-z])[\.\s、\)）:：]/);
          return m ? m[1].toUpperCase() : String.fromCharCode(65 + idx);
        })
      );
      const unknownKeys = normAns.split('').filter((k) => !optKeys.has(k));
      if (unknownKeys.length > 0) {
        warnings.push({
          code: 'mcq_answer_out_of_range',
          message: `選擇題 ${id}：答案 ${normAns} 包含不存在於 options 的選項代號（${unknownKeys.join('、')}）`
        });
      }
    }
  }

  // 1. fill stem ___ count !== blanks.length
  if (type === 'fill') {
    const stemBlankCount = (question.match(/_{3,}/g) || []).length;
    if (stemBlankCount !== blanks.length) {
      warnings.push({
        code: 'fill_blank_mismatch',
        message: `填充題 ${id}：題幹 ___ 空格數（${stemBlankCount}）與 blanks 陣列長度（${blanks.length}）不符`
      });
    }
  }

  // 2. qa stem contains ___ or ends with ... / …
  if (type === 'qa') {
    const hasUnderscoreBlank = /_{3,}/.test(question);
    const endsWithEllipsis = /(\.{3}|…)\s*$/.test(question);
    if (hasUnderscoreBlank || endsWithEllipsis) {
      const detail =
        hasUnderscoreBlank && endsWithEllipsis
          ? '包含 ___ 且結尾為 ...'
          : hasUnderscoreBlank
            ? '包含 ___'
            : '結尾為 ...';
      warnings.push({
        code: 'qa_truncated_or_blank',
        message: `問答題 ${id}：題幹${detail}（疑似截斷殘題或題型誤標）`
      });
    }
  }

  // 3. qa/fill answer starts with (A)-(D) OR stem asks 何者正確/何者錯誤/何者為非 without options array
  if ((type === 'qa' || type === 'fill') && !hasOptions) {
    const optionPrefixRe = /^\s*[\(（][A-Da-d][\)）]/;
    const ansStartsOption =
      optionPrefixRe.test(answer) || (type === 'fill' && blanks.some((b) => optionPrefixRe.test(b)));
    const stemLooksMcq = /(何者正確|何者錯誤|何者為非)/.test(question);

    if (ansStartsOption || stemLooksMcq) {
      const reason =
        ansStartsOption && stemLooksMcq
          ? '答案開頭為 (A)–(D) 且題幹含「何者正確／錯誤／為非」'
          : ansStartsOption
            ? '答案開頭為 (A)–(D)'
            : '題幹含「何者正確／錯誤／為非」';
      const typeZh = type === 'qa' ? '問答題' : '填充題';
      warnings.push({
        code: 'missing_options_mcq_like',
        message: `${typeZh} ${id}：${reason}，但缺少 options 陣列（疑似選擇題誤標）`
      });
    }
  }

  return warnings;
}

export class QuizStore {
  constructor() {
    this.questions = safeRead(KEYS.questions, {});
    this.progress = safeRead(KEYS.progress, {});
    const savedSettings = safeRead(KEYS.settings, {});
    this.settings = {
      ...DEFAULT_SETTINGS,
      ...savedSettings,
      srsIntervals: parseSrsIntervals(savedSettings.srsIntervals ?? DEFAULT_SETTINGS.srsIntervals),
      fuzzyDelayMode: savedSettings.fuzzyDelayMode === '1d' ? '1d' : '10m'
    };
    this.meta = { lastSyncAt: 0, pendingChanges: 0, ...safeRead(KEYS.meta, {}) };
  }

  _persistAll() {
    safeWrite(KEYS.questions, this.questions);
    safeWrite(KEYS.progress, this.progress);
    safeWrite(KEYS.settings, this.settings);
    safeWrite(KEYS.meta, this.meta);
  }

  _bumpPending(count = 1) {
    this.meta.pendingChanges = (this.meta.pendingChanges || 0) + count;
    safeWrite(KEYS.meta, this.meta);
  }

  getActiveQuestions() {
    return Object.values(this.questions).filter((q) => q && !q.deleted && !q.archived);
  }

  getArchivedQuestions() {
    return Object.values(this.questions).filter((q) => q && !q.deleted && q.archived);
  }

  getFlaggedQuestions() {
    return this.getActiveQuestions().filter((q) => Boolean(q.flagged));
  }

  hasDemoQuestions() {
    return this.getActiveQuestions().some((q) => q.isDemo);
  }

  getQuestion(id) {
    const q = this.questions[id];
    return q && !q.deleted && !q.archived ? q : null;
  }

  getQuestionAny(id) {
    const q = this.questions[id];
    return q && !q.deleted ? q : null;
  }

  getProgress(id) {
    const raw = this.progress[id];
    if (!raw) return createEmptyProgress(id);
    return normalizeProgressRecord({ ...raw, id }) || createEmptyProgress(id);
  }

  saveProgress(progressRecord) {
    const now = Date.now();
    const norm = normalizeProgressRecord({
      ...createEmptyProgress(progressRecord.id),
      ...progressRecord,
      updatedAt: progressRecord.updatedAt || now
    });
    if (!norm) return;
    this.progress[norm.id] = norm;
    safeWrite(KEYS.progress, this.progress);
    this._bumpPending(1);
  }

  updateSettings(patch) {
    const merged = { ...this.settings, ...patch };
    if (patch && 'srsIntervals' in patch) {
      merged.srsIntervals = parseSrsIntervals(patch.srsIntervals);
    }
    if (patch && 'fuzzyDelayMode' in patch) {
      merged.fuzzyDelayMode = patch.fuzzyDelayMode === '1d' ? '1d' : '10m';
    }
    this.settings = merged;
    safeWrite(KEYS.settings, this.settings);
  }

  loadDemoQuestions() {
    const now = Date.now();
    let count = 0;
    for (const demo of DEMO_QUESTIONS) {
      const normalized = normalizeQuestionRecord(
        { ...demo, isDemo: true, deleted: false, archived: false, updatedAt: now },
        now
      );
      this.questions[normalized.id] = normalized;
      count += 1;
    }
    safeWrite(KEYS.questions, this.questions);
    this._bumpPending(count);
    return count;
  }

  clearDemoQuestions() {
    const now = Date.now();
    let removed = 0;
    for (const q of Object.values(this.questions)) {
      if (q && q.isDemo && !q.deleted) {
        this.questions[q.id] = { ...q, deleted: true, updatedAt: now };
        removed += 1;
      }
    }
    if (removed > 0) {
      safeWrite(KEYS.questions, this.questions);
      this._bumpPending(removed);
    }
    return removed;
  }

  archiveQuestion(id) {
    const q = this.questions[id];
    if (!q || q.deleted || q.archived) return false;
    this.questions[id] = { ...q, archived: true, updatedAt: Date.now() };
    safeWrite(KEYS.questions, this.questions);
    this._bumpPending(1);
    return true;
  }

  restoreQuestion(id) {
    const q = this.questions[id];
    if (!q) return false;
    if (!q.archived && !q.deleted) return false;
    this.questions[id] = { ...q, archived: false, deleted: false, updatedAt: Date.now() };
    safeWrite(KEYS.questions, this.questions);
    this._bumpPending(1);
    return true;
  }

  setQuestionFlag(id, flagged, flagReason = '') {
    const q = this.questions[id];
    if (!q || q.deleted) return null;
    const now = Date.now();
    const isFlagged = Boolean(flagged);
    this.questions[id] = {
      ...q,
      flagged: isFlagged,
      flagReason: isFlagged ? String(flagReason || '').trim() : '',
      flaggedAt: isFlagged ? now : 0,
      updatedAt: now
    };
    safeWrite(KEYS.questions, this.questions);
    this._bumpPending(1);
    return this.questions[id];
  }

  deleteQuestion(id) {
    const q = this.questions[id];
    if (!q || q.deleted) return false;
    this.questions[id] = { ...q, deleted: true, updatedAt: Date.now() };
    safeWrite(KEYS.questions, this.questions);
    this._bumpPending(1);
    return true;
  }

  analyzeImportJson(rawText, { syncSubject = false, syncScopeMode = 'exact', skipWarned = false } = {}) {
    let parsed;
    try {
      parsed = JSON.parse(rawText);
    } catch (err) {
      return {
        ok: false,
        error: `JSON 格式解析失敗：${err.message}`,
        added: 0,
        updated: 0,
        archived: 0,
        skipped: 0,
        hardSkipped: 0,
        warnedCount: 0,
        errors: [],
        warnings: [],
        toAdd: [],
        toUpdate: [],
        toArchive: [],
        effectiveItems: [],
        exactSubjects: [],
        prefixGroups: []
      };
    }

    const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.questions) ? parsed.questions : null;
    if (!list) {
      return {
        ok: false,
        error: 'JSON 最外層須為題目陣列 [ ... ]',
        added: 0,
        updated: 0,
        archived: 0,
        skipped: 0,
        hardSkipped: 0,
        warnedCount: 0,
        errors: [],
        warnings: [],
        toAdd: [],
        toUpdate: [],
        toArchive: [],
        effectiveItems: [],
        exactSubjects: [],
        prefixGroups: []
      };
    }

    const now = Date.now();
    const errors = [];
    const warnings = [];
    const validById = new Map();

    list.forEach((rawItem, idx) => {
      const errMsg = validateQuestionItem(rawItem, idx);
      if (errMsg) {
        errors.push({
          index: idx + 1,
          id: String(rawItem?.id || '').trim(),
          subject: String(rawItem?.subject || '').trim(),
          question: String(rawItem?.question || '').trim(),
          message: errMsg
        });
        return;
      }

      const itemWarnings = checkQuestionWarnings(rawItem);
      const norm = normalizeQuestionRecord(
        {
          ...rawItem,
          isDemo: false,
          deleted: false,
          archived: false,
          flagged: Boolean(rawItem.flagged),
          flagReason: rawItem.flagged ? String(rawItem.flagReason || '').trim() : '',
          flaggedAt: rawItem.flagged ? Number(rawItem.flaggedAt) || now : 0,
          updatedAt: now
        },
        now
      );

      if (validById.has(norm.id)) {
        itemWarnings.push({
          code: 'duplicate_id_in_file',
          message: `題目 ${norm.id} 在本次檔案中重複出現，將以後者覆蓋前者`
        });
      }

      const entry = {
        index: idx + 1,
        norm,
        warnings: itemWarnings
      };
      validById.set(norm.id, entry);
    });

    const allValidEntries = Array.from(validById.values());
    for (const entry of allValidEntries) {
      if (entry.warnings.length > 0) {
        warnings.push({
          index: entry.index,
          id: entry.norm.id,
          subject: entry.norm.subject,
          type: entry.norm.type,
          question: entry.norm.question,
          reasons: entry.warnings.map((w) => w.message),
          codes: entry.warnings.map((w) => w.code)
        });
      }
    }

    const effectiveItems = skipWarned
      ? allValidEntries.filter((entry) => entry.warnings.length === 0)
      : allValidEntries;

    const toAdd = [];
    const toUpdate = [];
    for (const entry of effectiveItems) {
      const existing = this.questions[entry.norm.id];
      if (existing && !existing.deleted && !existing.archived) {
        toUpdate.push(entry);
      } else {
        toAdd.push(entry);
      }
    }

    const exactSubjectSet = new Set(allValidEntries.map((e) => e.norm.subject));
    const prefixGroupSet = new Set(allValidEntries.map((e) => getSubjectGroup(e.norm.subject)));
    const incomingAllIdSet = new Set(allValidEntries.map((e) => e.norm.id));

    let toArchive = [];
    if (syncSubject && allValidEntries.length > 0) {
      toArchive = this.getActiveQuestions().filter((q) => {
        if (q.isDemo) return false;
        if (incomingAllIdSet.has(q.id)) return false;
        if (syncScopeMode === 'prefix') {
          return prefixGroupSet.has(getSubjectGroup(q.subject));
        }
        return exactSubjectSet.has(q.subject);
      });
    }

    const hardSkipped = errors.length;
    const warnedSkipped = skipWarned ? warnings.length : 0;

    return {
      ok: true,
      totalInFile: list.length,
      added: toAdd.length,
      updated: toUpdate.length,
      archived: toArchive.length,
      skipped: hardSkipped + warnedSkipped,
      hardSkipped,
      warnedSkipped,
      warnedCount: warnings.length,
      skipWarned: Boolean(skipWarned),
      syncSubject: Boolean(syncSubject),
      syncScopeMode: syncScopeMode === 'prefix' ? 'prefix' : 'exact',
      exactSubjects: Array.from(exactSubjectSet).sort((a, b) => a.localeCompare(b, 'zh-Hant')),
      prefixGroups: Array.from(prefixGroupSet).sort((a, b) => a.localeCompare(b, 'zh-Hant')),
      toAdd,
      toUpdate,
      toArchive,
      errors,
      warnings,
      effectiveItems
    };
  }

  commitImportAnalysis(analysis) {
    if (!analysis || !analysis.ok) {
      return {
        ok: false,
        error: analysis?.error || '無效的匯入分析結果',
        added: 0,
        updated: 0,
        archived: 0,
        skipped: analysis?.skipped || 0,
        errors: analysis?.errors || [],
        warnings: analysis?.warnings || []
      };
    }

    const now = Date.now();
    let added = 0;
    let updated = 0;
    let archived = 0;

    for (const entry of analysis.effectiveItems || []) {
      const existing = this.questions[entry.norm.id];
      if (existing && !existing.deleted && !existing.archived) {
        updated += 1;
      } else {
        added += 1;
      }
      // Update question content & unarchive/clear resolved flags while preserving existing progress & nextReviewAt!
      this.questions[entry.norm.id] = {
        ...entry.norm,
        isDemo: false,
        deleted: false,
        archived: false,
        updatedAt: now
      };
    }

    for (const oldQ of analysis.toArchive || []) {
      const cur = this.questions[oldQ.id];
      if (cur && !cur.deleted && !cur.archived) {
        this.questions[oldQ.id] = {
          ...cur,
          archived: true,
          updatedAt: now
        };
        archived += 1;
      }
    }

    const mutated = added + updated + archived;
    if (mutated > 0) {
      safeWrite(KEYS.questions, this.questions);
      this._bumpPending(mutated);
    }

    return {
      ok: true,
      added,
      updated,
      archived,
      skipped: analysis.skipped,
      hardSkipped: analysis.hardSkipped,
      warnedCount: analysis.warnedCount,
      skipWarned: analysis.skipWarned,
      errors: analysis.errors || [],
      warnings: analysis.warnings || [],
      archivedPreview: (analysis.toArchive || []).map((q) => ({
        id: q.id,
        subject: q.subject,
        question: q.question
      }))
    };
  }

  importQuestionsFromJson(rawText, options = {}) {
    const analysis = this.analyzeImportJson(rawText, options);
    if (!analysis.ok) return analysis;
    return this.commitImportAnalysis(analysis);
  }

  resetMastered({ subjectGroup = 'all', subjectFull = 'all' } = {}) {
    const now = Date.now();
    let count = 0;
    for (const q of this.getActiveQuestions()) {
      const p = this.progress[q.id];
      if (!p || p.status !== 'mastered') continue;
      if (subjectFull !== 'all' && q.subject !== subjectFull) continue;
      if (subjectGroup !== 'all') {
        const grp = getSubjectGroup(q.subject);
        if (grp !== subjectGroup) continue;
      }
      this.progress[q.id] = {
        ...createEmptyProgress(q.id),
        ...p,
        streak: 0,
        status: 'learning',
        nextReviewAt: '',
        intervalDays: 0,
        updatedAt: now
      };
      count += 1;
    }
    if (count > 0) {
      safeWrite(KEYS.progress, this.progress);
      this._bumpPending(count);
    }
    return count;
  }

  resetAllProgress() {
    const now = Date.now();
    let count = 0;
    for (const id of Object.keys(this.progress)) {
      this.progress[id] = { ...createEmptyProgress(id), updatedAt: now };
      count += 1;
    }
    if (count > 0) {
      safeWrite(KEYS.progress, this.progress);
      this._bumpPending(count);
    }
    return count;
  }

  exportQuestionsJson(questionsList, { includeFlagMeta = false } = {}) {
    const clean = (questionsList || []).map((q) => {
      const out = {
        id: q.id,
        subject: q.subject,
        type: q.type,
        question: q.question
      };
      if (q.type === 'mcq') {
        out.options = q.options;
        out.answer = q.answer;
      } else if (q.type === 'qa') {
        out.answer = q.answer;
      } else if (q.type === 'fill') {
        out.blanks = q.blanks;
      } else if (q.type === 'match') {
        out.pairs = q.pairs;
      }
      out.explanation = q.explanation || '';
      out.mnemonic = q.mnemonic || '';
      if (includeFlagMeta && q.flagged) {
        out.flagged = true;
        if (q.flagReason) out.flagReason = q.flagReason;
      }
      return out;
    });
    return JSON.stringify(clean, null, 2);
  }

  exportActiveQuestionsJson() {
    return this.exportQuestionsJson(this.getActiveQuestions());
  }

  exportFlaggedQuestionsJson() {
    return this.exportQuestionsJson(this.getFlaggedQuestions(), { includeFlagMeta: true });
  }

  applyMergedSyncResult(mergedQuestionsMap, mergedProgressMap, syncedPendingSnapshot = null) {
    this.questions = mergedQuestionsMap;
    this.progress = mergedProgressMap;
    this.meta.lastSyncAt = Date.now();
    if (typeof syncedPendingSnapshot === 'number') {
      this.meta.pendingChanges = Math.max(0, (this.meta.pendingChanges || 0) - syncedPendingSnapshot);
    } else {
      this.meta.pendingChanges = 0;
    }
    this._persistAll();
  }
}
