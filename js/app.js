// Main application controller, router, event wiring, keyboard shortcuts, and PWA registration

import { QuizStore } from './store.js';
import {
  applyFeedback,
  buildQuizQueue,
  checkMcqAnswer,
  computeOverallStats,
  filterQuestions,
  getSubjectHierarchy,
  isMistakeQuestion,
  requeueInSession,
  shuffleMatchRightOrder
} from './engine.js';
import { syncWithGas, testGasConnection } from './sync.js';
import {
  SAMPLE_IMPORT_TEMPLATE,
  buildMistakesMarkdown,
  copyTextToClipboard
} from './export.js';
import {
  renderBankView,
  renderHomeView,
  renderMistakesView,
  renderQuizView,
  renderSettingsView
} from './views.js';

const store = new QuizStore();

const state = {
  tab: 'home', // 'home' | 'quiz' | 'mistakes' | 'bank' | 'settings'
  homeFilters: {
    scope: 'unmastered',
    selectedSubjects: [],
    showAllUnits: false,
    selectedTypes: [],
    limit: 20
  },
  session: null,
  mistakeState: {
    selectedSubjects: [],
    expandedIds: new Set()
  },
  bankState: {
    subtab: 'import',
    pasteText: '',
    lastImportResult: null,
    search: '',
    subject: 'all',
    type: 'all',
    expandedIds: new Set()
  },
  sync: {
    syncing: false,
    lastMessage: ''
  }
};

// Expose read-only test hooks cleanly on window for verification & debugging
window.__TCM_APP__ = { store, state };

const mainEl = document.getElementById('main-content');
const syncStatusEl = document.getElementById('sync-status-text');
const syncBtn = document.getElementById('sync-now-btn');
const syncBtnLabel = document.getElementById('sync-btn-label');
const pendingBadge = document.getElementById('pending-badge');
const navMistakesBadge = document.getElementById('nav-mistakes-badge');
const toastContainer = document.getElementById('toast-container');

function showToast(message, variant = 'default') {
  const el = document.createElement('div');
  el.className = `toast ${variant === 'ok' ? 'ok' : variant === 'err' ? 'err' : ''}`;
  el.textContent = message;
  toastContainer.appendChild(el);
  setTimeout(() => {
    el.remove();
  }, 2800);
}

function createInitialCardState(question) {
  const prevProgress = store.getProgress(question.id);
  return {
    revealed: false,
    preProgress: prevProgress,
    // MCQ
    selectedIndex: null,
    mcqIsCorrect: false,
    mcqCorrectIndex: -1,
    // Fill
    fillValues: question.type === 'fill' ? (question.blanks || []).map(() => '') : [],
    // Match
    matchRightOrder: question.type === 'match' ? shuffleMatchRightOrder((question.pairs || []).length) : [],
    matchPairs: {},
    matchSelected: null,
    matchSkipped: false
  };
}

function startQuizFromFiltered(filteredQuestions, limit = 0) {
  const queue = buildQuizQueue(filteredQuestions, store.progress, limit);
  if (queue.length === 0) {
    showToast('此篩選條件目前沒有題目可刷', 'err');
    return;
  }
  const firstQ = store.getQuestion(queue[0].id);
  state.session = {
    queue,
    index: 0,
    finished: false,
    cardState: createInitialCardState(firstQ),
    summary: { solid: 0, fuzzy: 0, wrong: 0, newlyMastered: 0 },
    lastFilterSnapshot: { ...state.homeFilters }
  };
  state.tab = 'quiz';
  render();
  window.scrollTo({ top: 0, behavior: 'instant' });
}

function advanceQuizCard() {
  const session = state.session;
  if (!session) return;
  if (session.index + 1 >= session.queue.length) {
    session.finished = true;
    render();
    window.scrollTo({ top: 0, behavior: 'instant' });
    // Auto background sync at end of round
    runSync({ silent: true });
    return;
  }
  session.index += 1;
  const nextItem = session.queue[session.index];
  const nextQ = store.getQuestion(nextItem.id);
  session.cardState = createInitialCardState(nextQ);
  render();
  window.scrollTo({ top: 0, behavior: 'instant' });
}

function commitFeedbackAndAdvance(outcome) {
  const session = state.session;
  if (!session || session.finished) return;
  const item = session.queue[session.index];
  const prev = session.cardState.preProgress || store.getProgress(item.id);
  const wasMastered = prev.status === 'mastered';

  const updated = applyFeedback(prev, outcome, {
    isRetry: item.isRetry,
    masteryTarget: store.settings.masteryTarget || 2
  });
  store.saveProgress(updated);

  if (outcome === 'solid') {
    session.summary.solid += 1;
    if (!wasMastered && updated.status === 'mastered') {
      session.summary.newlyMastered += 1;
      showToast('恭喜！此題已連對達標畢業', 'ok');
    }
  } else if (outcome === 'fuzzy') {
    session.summary.fuzzy += 1;
    session.queue = requeueInSession(session.queue, session.index, item.id);
  } else {
    session.summary.wrong += 1;
    session.queue = requeueInSession(session.queue, session.index, item.id);
  }

  advanceQuizCard();
}

function updateTopBarAndNav() {
  // Focus mode hides bottom nav during active quiz
  const inFocus = state.tab === 'quiz' && state.session && !state.session.finished;
  document.body.classList.toggle('quiz-focus-mode', Boolean(inFocus));

  // Bottom nav active indicator
  document.querySelectorAll('.nav-item').forEach((btn) => {
    const t = btn.dataset.tab;
    const isActive = state.tab === t || (state.tab === 'quiz' && t === 'home');
    btn.classList.toggle('active', isActive);
  });

  // Mistake badge
  const stats = computeOverallStats(store.getActiveQuestions(), store.progress);
  if (stats.mistakes > 0) {
    navMistakesBadge.textContent = stats.mistakes > 99 ? '99+' : String(stats.mistakes);
    navMistakesBadge.classList.remove('hidden');
  } else {
    navMistakesBadge.classList.add('hidden');
  }

  // Sync status bar
  const hasUrl = Boolean(store.settings.gasUrl && store.settings.gasUrl.trim());
  const pending = store.meta.pendingChanges || 0;
  syncBtn.classList.toggle('is-syncing', state.sync.syncing);
  syncBtn.disabled = state.sync.syncing;

  if (!hasUrl) {
    syncStatusEl.textContent = navigator.onLine ? '本機模式' : '離線（本機）';
    syncBtnLabel.textContent = '設定同步';
    pendingBadge.classList.add('hidden');
  } else if (state.sync.syncing) {
    syncStatusEl.textContent = '同步中…';
    syncBtnLabel.textContent = '同步中';
  } else if (!navigator.onLine) {
    syncStatusEl.textContent = '離線待同步';
    syncBtnLabel.textContent = '離線';
    pendingBadge.textContent = String(pending);
    pendingBadge.classList.toggle('hidden', pending === 0);
  } else {
    if (store.meta.lastSyncAt) {
      const timeStr = new Date(store.meta.lastSyncAt).toLocaleTimeString('zh-TW', {
        hour: '2-digit',
        minute: '2-digit',
        hour12: false
      });
      syncStatusEl.textContent = pending > 0 ? `待同步` : `已同步 ${timeStr}`;
    } else {
      syncStatusEl.textContent = '尚未同步';
    }
    syncBtnLabel.textContent = '同步';
    pendingBadge.textContent = String(pending);
    pendingBadge.classList.toggle('hidden', pending === 0);
  }
}

function render() {
  updateTopBarAndNav();

  if (state.tab === 'home') {
    mainEl.innerHTML = renderHomeView(store, state.homeFilters);
  } else if (state.tab === 'quiz' && state.session) {
    mainEl.innerHTML = renderQuizView(store, state.session);
  } else if (state.tab === 'mistakes') {
    mainEl.innerHTML = renderMistakesView(store, state.mistakeState);
  } else if (state.tab === 'bank') {
    mainEl.innerHTML = renderBankView(store, state.bankState);
  } else if (state.tab === 'settings') {
    mainEl.innerHTML = renderSettingsView(store, state.sync);
  }
}

async function runSync({ silent = false } = {}) {
  if (state.sync.syncing) return;
  if (!store.settings.gasUrl || !store.settings.gasUrl.trim()) {
    if (!silent) {
      state.tab = 'settings';
      render();
      showToast('請先在設定頁貼上 Google Apps Script 網址');
    }
    return;
  }
  if (!navigator.onLine) {
    if (!silent) showToast('目前為離線狀態，待連網後會自動同步', 'err');
    return;
  }

  state.sync.syncing = true;
  updateTopBarAndNav();

  try {
    const res = await syncWithGas(store);
    if (res.ok) {
      state.sync.lastMessage = `成功同步（共 ${res.questionCount} 題）`;
      if (!silent) showToast(`同步完成（共 ${res.questionCount} 題）`, 'ok');
    }
  } catch (err) {
    state.sync.lastMessage = `同步失敗：${err.message}`;
    if (!silent) showToast(`同步失敗：${err.message}`, 'err');
  } finally {
    state.sync.syncing = false;
    render();
  }
}

function downloadJsonFile(filename, content) {
  const blob = new Blob([content], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/* ============================================================
   Global Event Delegation
   ============================================================ */
document.getElementById('brand-home').addEventListener('click', () => {
  if (state.tab === 'quiz' && state.session && !state.session.finished) {
    if (!confirm('確定要離開本輪刷題嗎？已作答題目的進度皆已存檔。')) return;
  }
  state.tab = 'home';
  render();
});

syncBtn.addEventListener('click', () => {
  runSync({ silent: false });
});

document.getElementById('bottom-nav').addEventListener('click', (e) => {
  const btn = e.target.closest('.nav-item');
  if (!btn) return;
  state.tab = btn.dataset.tab;
  render();
  window.scrollTo({ top: 0, behavior: 'instant' });
});

mainEl.addEventListener('click', async (e) => {
  const target = e.target.closest('[data-action]');
  if (!target) return;
  const action = target.dataset.action;

  // Navigation
  if (action === 'go-tab') {
    state.tab = target.dataset.tab;
    render();
    window.scrollTo({ top: 0, behavior: 'instant' });
    return;
  }

  // Demo questions
  if (action === 'load-demo') {
    const n = store.loadDemoQuestions();
    showToast(`已載入 ${n} 題示範題（涵蓋四種題型）`, 'ok');
    state.tab = 'home';
    render();
    return;
  }

  if (action === 'clear-demo') {
    const n = store.clearDemoQuestions();
    showToast(n > 0 ? `已清空 ${n} 題示範題` : '目前沒有示範題', 'ok');
    render();
    return;
  }

  // Home filters
  if (action === 'home-filter') {
    const key = target.dataset.key;
    const val = key === 'limit' ? Number(target.dataset.val) : target.dataset.val;
    state.homeFilters[key] = val;
    render();
    return;
  }

  if (action === 'clear-subject-filter') {
    state.homeFilters.selectedSubjects = [];
    render();
    return;
  }

  if (action === 'toggle-show-all-units') {
    state.homeFilters.showAllUnits = !state.homeFilters.showAllUnits;
    render();
    return;
  }

  if (action === 'toggle-subject-group') {
    const groupName = target.dataset.val;
    const hierarchy = getSubjectHierarchy(store.getActiveQuestions());
    const grp = hierarchy.find((g) => g.group === groupName);
    if (!grp) return;
    const set = new Set(state.homeFilters.selectedSubjects);
    const allSelected = grp.allSubjects.every((s) => set.has(s));
    if (allSelected) {
      grp.allSubjects.forEach((s) => set.delete(s));
    } else {
      grp.allSubjects.forEach((s) => set.add(s));
    }
    state.homeFilters.selectedSubjects = Array.from(set);
    render();
    return;
  }

  if (action === 'toggle-subject-unit') {
    const full = target.dataset.val;
    const set = new Set(state.homeFilters.selectedSubjects);
    if (set.has(full)) set.delete(full);
    else set.add(full);
    state.homeFilters.selectedSubjects = Array.from(set);
    render();
    return;
  }

  if (action === 'toggle-type-filter') {
    const val = target.dataset.val;
    if (val === 'all') {
      state.homeFilters.selectedTypes = [];
    } else {
      const set = new Set(state.homeFilters.selectedTypes);
      if (set.has(val)) set.delete(val);
      else set.add(val);
      state.homeFilters.selectedTypes = Array.from(set);
    }
    render();
    return;
  }

  if (action === 'start-quiz') {
    const matched = filterQuestions(store.getActiveQuestions(), store.progress, state.homeFilters);
    startQuizFromFiltered(matched, state.homeFilters.limit);
    return;
  }

  if (action === 'restart-quiz') {
    const matched = filterQuestions(store.getActiveQuestions(), store.progress, state.homeFilters);
    startQuizFromFiltered(matched, state.homeFilters.limit);
    return;
  }

  if (action === 'exit-quiz') {
    state.tab = 'home';
    state.session = null;
    render();
    return;
  }

  // MCQ interactions
  if (action === 'mcq-select') {
    const session = state.session;
    if (!session || session.cardState.revealed) return;
    const item = session.queue[session.index];
    const q = store.getQuestion(item.id);
    const idx = Number(target.dataset.index);
    const { isCorrect, correctIndex } = checkMcqAnswer(q, idx);

    session.cardState.revealed = true;
    session.cardState.selectedIndex = idx;
    session.cardState.mcqIsCorrect = isCorrect;
    session.cardState.mcqCorrectIndex = correctIndex;

    // On wrong MCQ choice: immediately persist wrong outcome (streak -> 0) so even closing the tab saves it.
    // User can still override via the '答對但不熟' button right below!
    if (!isCorrect) {
      const wrongProg = applyFeedback(session.cardState.preProgress, 'wrong', {
        isRetry: item.isRetry,
        masteryTarget: store.settings.masteryTarget || 2
      });
      store.saveProgress(wrongProg);
    }
    render();
    return;
  }

  if (action === 'mcq-wrong-next') {
    const session = state.session;
    if (!session) return;
    const item = session.queue[session.index];
    session.summary.wrong += 1;
    session.queue = requeueInSession(session.queue, session.index, item.id);
    advanceQuizCard();
    return;
  }

  if (action === 'mcq-wrong-to-fuzzy') {
    // Override the auto-saved wrong result using preProgress so streak is preserved
    commitFeedbackAndAdvance('fuzzy');
    return;
  }

  // QA interactions
  if (action === 'qa-reveal') {
    if (!state.session) return;
    state.session.cardState.revealed = true;
    render();
    return;
  }

  // Fill interactions
  if (action === 'fill-check') {
    if (!state.session) return;
    state.session.cardState.revealed = true;
    render();
    return;
  }

  if (action === 'fill-reveal') {
    if (!state.session) return;
    state.session.cardState.fillValues = state.session.cardState.fillValues.map(() => '');
    state.session.cardState.revealed = true;
    render();
    return;
  }

  // Match interactions (Bidirectional Tap-to-Match)
  if (action === 'match-tap') {
    const session = state.session;
    if (!session || session.cardState.revealed) return;
    const cs = session.cardState;
    const side = target.dataset.side;
    const idx = Number(target.dataset.index);

    // Clicking an already-paired item unpairs it
    if (side === 'L' && cs.matchPairs[idx] !== undefined) {
      delete cs.matchPairs[idx];
      cs.matchSelected = null;
      render();
      return;
    }
    if (side === 'R') {
      const existingLeft = Object.entries(cs.matchPairs).find(([, r]) => Number(r) === idx);
      if (existingLeft) {
        delete cs.matchPairs[Number(existingLeft[0])];
        cs.matchSelected = null;
        render();
        return;
      }
    }

    if (!cs.matchSelected) {
      cs.matchSelected = { side, idx };
    } else if (cs.matchSelected.side === side) {
      if (cs.matchSelected.idx === idx) cs.matchSelected = null;
      else cs.matchSelected = { side, idx };
    } else {
      const lIdx = side === 'L' ? idx : cs.matchSelected.idx;
      const rIdx = side === 'R' ? idx : cs.matchSelected.idx;
      cs.matchPairs[lIdx] = rIdx;
      cs.matchSelected = null;
    }
    render();
    return;
  }

  if (action === 'match-reset') {
    if (!state.session) return;
    state.session.cardState.matchPairs = {};
    state.session.cardState.matchSelected = null;
    render();
    return;
  }

  if (action === 'match-submit') {
    if (!state.session) return;
    state.session.cardState.matchSkipped = false;
    state.session.cardState.revealed = true;
    render();
    return;
  }

  if (action === 'match-reveal') {
    if (!state.session) return;
    state.session.cardState.matchSkipped = true;
    state.session.cardState.revealed = true;
    render();
    return;
  }

  // Universal 3-way feedback button
  if (action === 'quiz-feedback') {
    commitFeedbackAndAdvance(target.dataset.outcome);
    return;
  }

  // Mistakes tab actions
  if (action === 'mistake-subject') {
    const val = target.dataset.val;
    if (val === 'all') {
      state.mistakeState.selectedSubjects = [];
    } else {
      const set = new Set(state.mistakeState.selectedSubjects);
      if (set.has(val)) set.delete(val);
      else set.add(val);
      state.mistakeState.selectedSubjects = Array.from(set);
    }
    render();
    return;
  }

  if (action === 'toggle-mistake-item') {
    const id = target.dataset.id;
    if (state.mistakeState.expandedIds.has(id)) state.mistakeState.expandedIds.delete(id);
    else state.mistakeState.expandedIds.add(id);
    render();
    return;
  }

  if (action === 'copy-mistakes-md') {
    const active = store.getActiveQuestions();
    const selSet = new Set(state.mistakeState.selectedSubjects || []);
    const entries = active
      .map((q) => ({ question: q, progress: store.getProgress(q.id) }))
      .filter(({ question, progress }) => {
        if (!isMistakeQuestion(progress)) return false;
        if (selSet.size > 0 && !selSet.has(question.subject)) return false;
        return true;
      });

    if (entries.length === 0) {
      showToast('目前沒有可複製的錯題', 'err');
      return;
    }

    const md = buildMistakesMarkdown(entries, {
      includePrompt: store.settings.includeGeminiPrompt,
      subjectLabel: selSet.size === 0 ? '全部科目' : Array.from(selSet).join('、')
    });
    const ok = await copyTextToClipboard(md);
    if (ok) showToast(`已複製 ${entries.length} 題錯題 Markdown，可直接貼給 Gemini！`, 'ok');
    else showToast('剪貼簿複製失敗，請確認瀏覽器權限', 'err');
    return;
  }

  if (action === 'practice-mistakes') {
    const selSet = new Set(state.mistakeState.selectedSubjects || []);
    const filtered = store.getActiveQuestions().filter((q) => {
      if (!isMistakeQuestion(store.getProgress(q.id))) return false;
      if (selSet.size > 0 && !selSet.has(q.subject)) return false;
      return true;
    });
    startQuizFromFiltered(filtered, 0);
    return;
  }

  // Bank tab actions
  if (action === 'bank-subtab') {
    state.bankState.subtab = target.dataset.val;
    render();
    return;
  }

  if (action === 'import-json') {
    const ta = document.getElementById('json-paste-area');
    const raw = (ta ? ta.value : state.bankState.pasteText).trim();
    if (!raw) {
      showToast('請先貼上 JSON 內容或上傳 .json 檔案', 'err');
      return;
    }
    const res = store.importQuestionsFromJson(raw);
    state.bankState.lastImportResult = res;
    if (res.ok && res.added + res.updated > 0) {
      state.bankState.pasteText = '';
      showToast(`匯入成功：新增 ${res.added} 題、更新 ${res.updated} 題`, 'ok');
      render();
      runSync({ silent: true });
    } else if (!res.ok) {
      showToast(res.error, 'err');
      render();
    } else {
      showToast('沒有有效題目可匯入，請查看下方錯誤說明', 'err');
      render();
    }
    return;
  }

  if (action === 'copy-json-template') {
    const ok = await copyTextToClipboard(SAMPLE_IMPORT_TEMPLATE);
    showToast(ok ? '已複製四題型標準 JSON 範本' : '複製失敗', ok ? 'ok' : 'err');
    return;
  }

  if (action === 'clear-import-text') {
    state.bankState.pasteText = '';
    state.bankState.lastImportResult = null;
    render();
    return;
  }

  if (action === 'toggle-bank-item') {
    const id = target.dataset.id;
    if (state.bankState.expandedIds.has(id)) state.bankState.expandedIds.delete(id);
    else state.bankState.expandedIds.add(id);
    render();
    return;
  }

  if (action === 'delete-question') {
    const id = target.dataset.id;
    if (!confirm(`確定要刪除題目 ${id} 嗎？`)) return;
    store.deleteQuestion(id);
    showToast('已刪除題目', 'ok');
    render();
    return;
  }

  if (action === 'reset-mastered-filtered') {
    const n = store.resetMastered({ subjectFull: state.bankState.subject });
    showToast(n > 0 ? `已將 ${n} 題已畢業題目重新加入待刷清單` : '目前沒有已畢業題目', 'ok');
    render();
    return;
  }

  if (action === 'export-backup-json') {
    const json = store.exportActiveQuestionsJson();
    const dateStr = new Date().toISOString().slice(0, 10);
    downloadJsonFile(`tcm-quiz-backup-${dateStr}.json`, json);
    showToast('已下載題庫 JSON 備份', 'ok');
    return;
  }

  // Settings tab actions
  if (action === 'set-mastery') {
    const val = Number(target.dataset.val) === 3 ? 3 : 2;
    store.updateSettings({ masteryTarget: val });
    showToast(`已調整為連對 ${val} 次自動畢業`, 'ok');
    render();
    return;
  }

  if (action === 'save-sync-settings') {
    const urlInput = document.getElementById('gas-url-input');
    const tokenInput = document.getElementById('sync-token-input');
    store.updateSettings({
      gasUrl: (urlInput?.value || '').trim(),
      syncToken: (tokenInput?.value || '').trim()
    });
    showToast('已儲存 Google Sheets 同步設定', 'ok');
    render();
    return;
  }

  if (action === 'test-sync') {
    const urlInput = document.getElementById('gas-url-input');
    const tokenInput = document.getElementById('sync-token-input');
    const gasUrl = (urlInput?.value || '').trim();
    const syncToken = (tokenInput?.value || '').trim();
    store.updateSettings({ gasUrl, syncToken });
    try {
      showToast('連線測試中…');
      await testGasConnection(gasUrl, syncToken);
      state.sync.lastMessage = '連線測試成功！可開始雙向同步';
      showToast('連線測試成功！', 'ok');
    } catch (err) {
      state.sync.lastMessage = `連線失敗：${err.message}`;
      showToast(err.message, 'err');
    }
    render();
    return;
  }

  if (action === 'trigger-sync') {
    const urlInput = document.getElementById('gas-url-input');
    const tokenInput = document.getElementById('sync-token-input');
    if (urlInput) {
      store.updateSettings({
        gasUrl: urlInput.value.trim(),
        syncToken: (tokenInput?.value || '').trim()
      });
    }
    runSync({ silent: false });
    return;
  }

  if (action === 'reset-all-mastered') {
    if (!confirm('確定要將全部已畢業題目重新加入刷題（連對次數歸零）嗎？')) return;
    const n = store.resetMastered();
    showToast(n > 0 ? `已重設 ${n} 題已畢業題目` : '目前沒有已畢業題目', 'ok');
    render();
    return;
  }

  if (action === 'reset-all-progress') {
    if (!confirm('警告：這會清空所有題目的連對次數、畢業狀態與錯題紀錄（題目本身會保留）。確定繼續嗎？')) return;
    store.resetAllProgress();
    showToast('已清空所有作答進度', 'ok');
    render();
    return;
  }
});

// Input & Change Handlers
mainEl.addEventListener('input', (e) => {
  // Fill-in-the-blank live stem preview without re-rendering focused input
  if (e.target.matches('[data-fill-index]')) {
    const idx = Number(e.target.dataset.fillIndex);
    if (state.session) {
      state.session.cardState.fillValues[idx] = e.target.value;
      const stemBadge = mainEl.querySelector(`[data-stem-blank="${idx}"]`);
      if (stemBadge) {
        const val = e.target.value.trim();
        stemBadge.textContent = val ? `${idx + 1}. ${val}` : `［ ${idx + 1} ］`;
        stemBadge.classList.toggle('has-text', Boolean(val));
      }
    }
    return;
  }

  if (e.target.id === 'json-paste-area') {
    state.bankState.pasteText = e.target.value;
    return;
  }

  if (e.target.id === 'bank-search') {
    state.bankState.search = e.target.value;
    // Keep cursor smoothly by re-rendering only after updating value, then restoring focus
    const pos = e.target.selectionStart;
    render();
    const el = document.getElementById('bank-search');
    if (el) {
      el.focus();
      el.setSelectionRange(pos, pos);
    }
  }
});

mainEl.addEventListener('change', (e) => {
  if (e.target.id === 'gemini-prompt-toggle') {
    store.updateSettings({ includeGeminiPrompt: e.target.checked });
    return;
  }
  if (e.target.id === 'bank-subject-select') {
    state.bankState.subject = e.target.value;
    render();
    return;
  }
  if (e.target.id === 'bank-type-select') {
    state.bankState.type = e.target.value;
    render();
    return;
  }
  if (e.target.id === 'json-file-input') {
    const file = e.target.files?.[0];
    if (!file) return;
    handleUploadedJsonFile(file);
  }
});

// Drag & Drop JSON file support
mainEl.addEventListener('dragover', (e) => {
  const dz = e.target.closest('#json-dropzone');
  if (dz) {
    e.preventDefault();
    dz.classList.add('dragover');
  }
});
mainEl.addEventListener('dragleave', (e) => {
  const dz = e.target.closest('#json-dropzone');
  if (dz) dz.classList.remove('dragover');
});
mainEl.addEventListener('drop', (e) => {
  const dz = e.target.closest('#json-dropzone');
  if (!dz) return;
  e.preventDefault();
  dz.classList.remove('dragover');
  const file = e.dataTransfer?.files?.[0];
  if (file) handleUploadedJsonFile(file);
});

function handleUploadedJsonFile(file) {
  const reader = new FileReader();
  reader.onload = () => {
    const text = String(reader.result || '');
    const res = store.importQuestionsFromJson(text);
    state.bankState.lastImportResult = res;
    if (res.ok && res.added + res.updated > 0) {
      showToast(`從 ${file.name} 匯入：新增 ${res.added} 題、更新 ${res.updated} 題`, 'ok');
      render();
      runSync({ silent: true });
    } else {
      showToast(res.ok ? '檔案中沒有可匯入的有效題目' : res.error, 'err');
      render();
    }
  };
  reader.readAsText(file, 'utf-8');
}

// Keyboard Shortcuts for Desktop / Tablet External Keyboard
document.addEventListener('keydown', (e) => {
  if (state.tab !== 'quiz' || !state.session || state.session.finished) return;
  const item = state.session.queue[state.session.index];
  const q = store.getQuestion(item.id);
  if (!q) return;

  // Enter jumps between fill inputs and submits on last blank
  if (q.type === 'fill' && e.target.matches('[data-fill-index]') && e.key === 'Enter') {
    e.preventDefault();
    const idx = Number(e.target.dataset.fillIndex);
    const nextInput = mainEl.querySelector(`[data-fill-index="${idx + 1}"]`);
    if (nextInput) {
      nextInput.focus();
    } else {
      state.session.cardState.revealed = true;
      render();
    }
    return;
  }

  // Ignore shortcuts while typing in any input/textarea
  if (['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;

  if (q.type === 'mcq' && !state.session.cardState.revealed) {
    const keyMap = { a: 0, b: 1, c: 2, d: 3, '1': 0, '2': 1, '3': 2, '4': 3 };
    const k = e.key.toLowerCase();
    if (k in keyMap && keyMap[k] < (q.options || []).length) {
      e.preventDefault();
      mainEl.querySelector(`[data-action="mcq-select"][data-index="${keyMap[k]}"]`)?.click();
    }
  } else if (q.type === 'qa' && !state.session.cardState.revealed && e.code === 'Space') {
    e.preventDefault();
    state.session.cardState.revealed = true;
    render();
  }
});

// Online/offline listeners
window.addEventListener('online', () => {
  updateTopBarAndNav();
  if ((store.meta.pendingChanges || 0) > 0) {
    runSync({ silent: true });
  }
});
window.addEventListener('offline', () => updateTopBarAndNav());

// Register PWA Service Worker
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {
      // Service worker registration silently ignored in unsupported contexts
    });
  });
}

// Initial Render + Auto Sync on App Launch (when URL is set and online)
render();
if (store.settings.gasUrl && navigator.onLine) {
  runSync({ silent: true });
}
