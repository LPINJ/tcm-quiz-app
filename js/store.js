// LocalStorage persistence, 4-type JSON validation/import, and optional demo dataset

const KEYS = {
  questions: 'tcm_quiz_questions_v1',
  progress: 'tcm_quiz_progress_v1',
  settings: 'tcm_quiz_settings_v1',
  meta: 'tcm_quiz_meta_v1'
};

export const DEFAULT_SETTINGS = {
  masteryTarget: 2,
  gasUrl: '',
  syncToken: '',
  includeGeminiPrompt: true
};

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
    updatedAt: 0
  };
}

export function normalizeQuestionRecord(raw, now = Date.now()) {
  const type = String(raw.type || '').trim().toLowerCase();
  const base = {
    id: String(raw.id || '').trim(),
    subject: String(raw.subject || '').trim(),
    type,
    question: String(raw.question || '').trim(),
    options: Array.isArray(raw.options) ? raw.options.map((o) => String(o)) : [],
    answer: raw.answer !== undefined && raw.answer !== null ? String(raw.answer).trim() : '',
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
    if (!String(item.answer || '').trim()) {
      return `選擇題 ${id} 缺少 answer`;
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

export class QuizStore {
  constructor() {
    this.questions = safeRead(KEYS.questions, {});
    this.progress = safeRead(KEYS.progress, {});
    this.settings = { ...DEFAULT_SETTINGS, ...safeRead(KEYS.settings, {}) };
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
    return Object.values(this.questions).filter((q) => q && !q.deleted);
  }

  hasDemoQuestions() {
    return this.getActiveQuestions().some((q) => q.isDemo);
  }

  getQuestion(id) {
    const q = this.questions[id];
    return q && !q.deleted ? q : null;
  }

  getProgress(id) {
    return this.progress[id] ? { ...this.progress[id] } : createEmptyProgress(id);
  }

  saveProgress(progressRecord) {
    const now = Date.now();
    this.progress[progressRecord.id] = {
      ...createEmptyProgress(progressRecord.id),
      ...progressRecord,
      updatedAt: progressRecord.updatedAt || now
    };
    safeWrite(KEYS.progress, this.progress);
    this._bumpPending(1);
  }

  updateSettings(patch) {
    this.settings = { ...this.settings, ...patch };
    safeWrite(KEYS.settings, this.settings);
  }

  loadDemoQuestions() {
    const now = Date.now();
    let count = 0;
    for (const demo of DEMO_QUESTIONS) {
      const normalized = normalizeQuestionRecord({ ...demo, isDemo: true, deleted: false, updatedAt: now }, now);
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

  deleteQuestion(id) {
    const q = this.questions[id];
    if (!q || q.deleted) return false;
    this.questions[id] = { ...q, deleted: true, updatedAt: Date.now() };
    safeWrite(KEYS.questions, this.questions);
    this._bumpPending(1);
    return true;
  }

  importQuestionsFromJson(rawText) {
    let parsed;
    try {
      parsed = JSON.parse(rawText);
    } catch (err) {
      return { ok: false, error: `JSON 格式解析失敗：${err.message}`, added: 0, updated: 0, skipped: 0, errors: [] };
    }

    const list = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.questions) ? parsed.questions : null);
    if (!list) {
      return { ok: false, error: 'JSON 最外層須為題目陣列 [ ... ]', added: 0, updated: 0, skipped: 0, errors: [] };
    }

    const now = Date.now();
    let added = 0;
    let updated = 0;
    let skipped = 0;
    const errors = [];

    list.forEach((rawItem, idx) => {
      const errMsg = validateQuestionItem(rawItem, idx);
      if (errMsg) {
        skipped += 1;
        errors.push(errMsg);
        return;
      }

      const norm = normalizeQuestionRecord({ ...rawItem, isDemo: false, deleted: false, updatedAt: now }, now);
      const existing = this.questions[norm.id];
      if (existing && !existing.deleted) {
        updated += 1;
      } else {
        added += 1;
      }
      // Always update question content while preserving existing progress!
      this.questions[norm.id] = norm;
    });

    if (added + updated > 0) {
      safeWrite(KEYS.questions, this.questions);
      this._bumpPending(added + updated);
    }

    return {
      ok: true,
      added,
      updated,
      skipped,
      errors
    };
  }

  resetMastered({ subjectGroup = 'all', subjectFull = 'all' } = {}) {
    const now = Date.now();
    let count = 0;
    for (const q of this.getActiveQuestions()) {
      const p = this.progress[q.id];
      if (!p || p.status !== 'mastered') continue;
      if (subjectFull !== 'all' && q.subject !== subjectFull) continue;
      if (subjectGroup !== 'all') {
        const grp = q.subject.split(/[-－]/)[0].trim();
        if (grp !== subjectGroup) continue;
      }
      this.progress[q.id] = {
        ...p,
        streak: 0,
        status: 'learning',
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

  exportActiveQuestionsJson() {
    const clean = this.getActiveQuestions().map((q) => {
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
      return out;
    });
    return JSON.stringify(clean, null, 2);
  }

  applyMergedSyncResult(mergedQuestionsMap, mergedProgressMap) {
    this.questions = mergedQuestionsMap;
    this.progress = mergedProgressMap;
    this.meta.lastSyncAt = Date.now();
    this.meta.pendingChanges = 0;
    this._persistAll();
  }
}
