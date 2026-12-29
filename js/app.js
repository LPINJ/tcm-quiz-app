// Main application controller, router, event wiring, keyboard shortcuts, and PWA registration

import { QuizStore, parseSrsIntervals } from './store.js';
import {
  applyFeedback,
  buildQuizQueue,
  checkMcqAnswer,
  checkMultiMcqAnswer,
  computeOverallStats,
  filterQuestions,
  getSubjectHierarchy,
  isMistakeQuestion,
  isMultiSelectMcq,
  parseSubject,
  requeueInSession,
  shuffleMatchRightOrder
} from './engine.js';
import { purgeTombstonesWithGas, syncWithGas, testGasConnection, uploadImageToGas } from './sync.js';
import { compressImageFileForUpload } from './image.js';
import {
  SAMPLE_IMPORT_TEMPLATE,
  buildFlaggedTextList,
  buildImportErrorReport,
  buildMistakesMarkdown,
  copyTextToClipboard
} from './export.js';
import {
  escapeHtml,
  getBankFilteredQuestions,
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
    scope: 'due', // 'due' | 'unmastered' | 'mistakes'
    freePractice: false,
    selectedSubjects: [],
    showAllUnits: false,
    manageMode: false,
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
    syncSubject: false,
    syncScopeMode: 'exact', // 'exact' | 'prefix'
    skipWarned: false,
    previewFileName: '',
    importPreview: null,
    lastImportResult: null,
    driveUploadOpen: false,
    uploadingImages: false,
    uploadStatusText: '',
    uploadedImages: [],
    attachingQuestionId: '',
    attachingTarget: 'stem',
    statusFilter: 'active', // 'active' | 'flagged' | 'archived'
    malformedOnly: false,
    selectMode: false,
    selectedIds: new Set(),
    search: '',
    subject: 'all',
    type: 'all',
    expandedIds: new Set()
  },
  sync: {
    syncing: false,
    lastMessage: '',
    answersSinceSync: 0,
    lastBgAttemptAt: 0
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
const lightboxEl = document.getElementById('image-lightbox');
const lightboxImg = document.getElementById('lightbox-img');
const lightboxTitle = document.getElementById('lightbox-title');
const lightboxCaption = document.getElementById('lightbox-caption');
const lightboxCloseBtn = document.getElementById('lightbox-close-btn');

const confirmModalEl = document.getElementById('confirm-modal');
const confirmDialogCard = document.getElementById('confirm-dialog-card');
const confirmBadgeEl = document.getElementById('confirm-modal-badge');
const confirmTitleEl = document.getElementById('confirm-modal-title');
const confirmSummaryEl = document.getElementById('confirm-modal-summary');
const confirmDescEl = document.getElementById('confirm-modal-desc');
const confirmNoteEl = document.getElementById('confirm-modal-note');
const confirmCheckWrapEl = document.getElementById('confirm-modal-check-wrap');
const confirmCheckboxEl = document.getElementById('confirm-modal-checkbox');
const confirmCheckLabelEl = document.getElementById('confirm-modal-check-label');
const confirmCancelBtn = document.getElementById('confirm-modal-cancel');
const confirmOkBtn = document.getElementById('confirm-modal-ok');
const confirmCloseBtn = document.getElementById('confirm-modal-close');

let activeConfirmResolver = null;

function closeConfirmDialog(confirmed = false) {
  if (!confirmModalEl || confirmModalEl.classList.contains('hidden')) return;
  confirmModalEl.classList.add('hidden');
  if (!lightboxEl || lightboxEl.classList.contains('hidden')) {
    document.body.style.overflow = '';
  }
  const resolver = activeConfirmResolver;
  activeConfirmResolver = null;
  if (resolver) resolver(Boolean(confirmed));
}

function openConfirmDialog({
  badge = '確認操作',
  title = '確認執行',
  summaryHtml = '',
  description = '',
  note = '',
  danger = false,
  requireCheckbox = false,
  checkboxLabel = '',
  confirmLabel = '確認執行',
  cancelLabel = '取消'
} = {}) {
  if (!confirmModalEl) return Promise.resolve(false);
  if (activeConfirmResolver) {
    closeConfirmDialog(false);
  }

  confirmDialogCard?.classList.toggle('is-danger', Boolean(danger));
  if (confirmBadgeEl) confirmBadgeEl.textContent = badge;
  if (confirmTitleEl) confirmTitleEl.textContent = title;
  if (confirmSummaryEl) {
    confirmSummaryEl.innerHTML = summaryHtml;
    confirmSummaryEl.classList.toggle('hidden', !summaryHtml);
  }
  if (confirmDescEl) confirmDescEl.textContent = description;
  if (confirmNoteEl) {
    confirmNoteEl.textContent = note;
    confirmNoteEl.classList.toggle('hidden', !note);
  }

  if (confirmCheckWrapEl && confirmCheckboxEl && confirmCheckLabelEl) {
    confirmCheckboxEl.checked = false;
    confirmCheckLabelEl.textContent = checkboxLabel || '';
    confirmCheckWrapEl.classList.toggle('hidden', !requireCheckbox);
  }

  if (confirmCancelBtn) confirmCancelBtn.textContent = cancelLabel;
  if (confirmOkBtn) {
    confirmOkBtn.textContent = confirmLabel;
    confirmOkBtn.className = danger ? 'btn btn-danger' : 'btn btn-primary';
    confirmOkBtn.disabled = Boolean(requireCheckbox);
  }

  confirmModalEl.classList.remove('hidden');
  document.body.style.overflow = 'hidden';

  return new Promise((resolve) => {
    activeConfirmResolver = resolve;
  });
}

if (confirmCheckboxEl && confirmOkBtn) {
  confirmCheckboxEl.addEventListener('change', () => {
    if (!confirmCheckWrapEl?.classList.contains('hidden')) {
      confirmOkBtn.disabled = !confirmCheckboxEl.checked;
    }
  });
}
if (confirmCancelBtn) confirmCancelBtn.addEventListener('click', () => closeConfirmDialog(false));
if (confirmCloseBtn) confirmCloseBtn.addEventListener('click', () => closeConfirmDialog(false));
if (confirmOkBtn) {
  confirmOkBtn.addEventListener('click', () => {
    if (!confirmOkBtn.disabled) closeConfirmDialog(true);
  });
}
if (confirmModalEl) {
  confirmModalEl.addEventListener('click', (e) => {
    if (e.target === confirmModalEl) closeConfirmDialog(false);
  });
}

function buildAffectedSummaryHtml(questionsList = [], scopeLabel = '', actionVerb = '處理') {
  const list = questionsList || [];
  const total = list.length;
  const bySubject = new Map();
  let imgBoundCount = 0;
  for (const q of list) {
    const subj = q.subject || '未分類';
    bySubject.set(subj, (bySubject.get(subj) || 0) + 1);
    if ((q.images?.length || 0) + (q.explanationImages?.length || 0) > 0) {
      imgBoundCount += 1;
    }
  }
  const entries = Array.from(bySubject.entries()).sort((a, b) => b[1] - a[1]);
  const headline = scopeLabel
    ? `即將${actionVerb}「${escapeHtml(scopeLabel)}」共 <strong>${total}</strong> 題`
    : entries.length === 1
      ? `即將${actionVerb}「${escapeHtml(entries[0][0])}」共 <strong>${total}</strong> 題`
      : `即將${actionVerb}跨 ${entries.length} 個科目／單元，共 <strong>${total}</strong> 題`;

  const breakdownHtml =
    entries.length > 1
      ? `
        <ul class="confirm-breakdown">
          ${entries
            .slice(0, 6)
            .map(([subj, cnt]) => `<li><span>${escapeHtml(subj)}</span><strong>${cnt} 題</strong></li>`)
            .join('')}
          ${entries.length > 6 ? `<li class="more">…以及其餘 ${entries.length - 6} 個科目／單元</li>` : ''}
        </ul>
      `
      : '';

  const imgNoteHtml =
    imgBoundCount > 0
      ? `<div class="confirm-img-chip">🖼 含 ${imgBoundCount} 題綁定圖片（絕不刪除 Google Drive 原檔）</div>`
      : '';

  return `<div class="confirm-summary-head">${headline}</div>${breakdownHtml}${imgNoteHtml}`;
}

function pruneEmptyHomeSelectedSubjects() {
  const activeSubjects = new Set(store.getActiveQuestions().map((q) => q.subject));
  state.homeFilters.selectedSubjects = (state.homeFilters.selectedSubjects || []).filter((s) =>
    activeSubjects.has(s)
  );
}

async function executeBatchArchiveWithConfirm({ questions, scopeLabel = '', onDone = null }) {
  const list = (questions || []).filter((q) => q && !q.deleted && !q.archived);
  if (list.length === 0) {
    showToast('目前沒有可封存的題目', 'err');
    return false;
  }

  const ok = await openConfirmDialog({
    badge: '可復原封存',
    title: '確認封存題目',
    summaryHtml: buildAffectedSummaryHtml(list, scopeLabel, '封存'),
    description: '封存後這些題目將立即移出刷題池與首頁統計，原本的連對進度、錯題紀錄與遺忘曲線排程會完整保留，隨時可在「題庫管理 → 已封存」一鍵恢復。',
    danger: false,
    requireCheckbox: false,
    confirmLabel: `確認封存（${list.length} 題）`
  });
  if (!ok) return false;

  const res = store.archiveQuestionsByIds(list.map((q) => q.id));
  if (res.count === 0) return false;

  pruneEmptyHomeSelectedSubjects();
  if (onDone) onDone(res);
  render();
  runSync({ silent: true });

  const archivedIds = res.ids;
  showToast(`已封存 ${res.count} 題並排入雲端同步`, 'ok', {
    duration: 5500,
    actionLabel: '復原',
    onAction: () => {
      const restored = store.restoreQuestionsByIds(archivedIds);
      if (restored.count > 0) {
        showToast(`已復原剛剛封存的 ${restored.count} 題`, 'ok');
        render();
        runSync({ silent: true });
      }
    }
  });
  return true;
}

async function executeBatchRestore({ questions, scopeLabel = '', onDone = null }) {
  const list = (questions || []).filter((q) => q && !q.deleted && q.archived);
  if (list.length === 0) {
    showToast('目前沒有可恢復的已封存題目', 'err');
    return false;
  }

  const ok = await openConfirmDialog({
    badge: '恢復啟用',
    title: '確認恢復已封存題目',
    summaryHtml: buildAffectedSummaryHtml(list, scopeLabel, '恢復啟用'),
    description: '恢復後這些題目會重新回到刷題池，並延續原本保留的連對進度與複習排程。',
    danger: false,
    requireCheckbox: false,
    confirmLabel: `確認恢復（${list.length} 題）`
  });
  if (!ok) return false;

  const res = store.restoreQuestionsByIds(list.map((q) => q.id));
  if (res.count === 0) return false;
  if (onDone) onDone(res);
  showToast(`已恢復啟用 ${res.count} 題`, 'ok');
  render();
  runSync({ silent: true });
  return true;
}

async function executeBatchDeleteWithConfirm({ questions, scopeLabel = '', onDone = null }) {
  const list = (questions || []).filter((q) => q && !q.deleted);
  if (list.length === 0) {
    showToast('目前沒有可永久刪除的題目', 'err');
    return false;
  }

  const ok = await openConfirmDialog({
    badge: '不可逆操作',
    title: '確認永久刪除題目',
    summaryHtml: buildAffectedSummaryHtml(list, scopeLabel, '永久刪除'),
    description: '永久刪除後無法復原，這些題目與對應的作答進度將以輕量墓碑同步至 Google Sheets，確保筆電與平板再次同步時不會復活。',
    note: '🛡 圖片安全保護：刪除題目只會解除圖片網址綁定，絕對不會刪除你的 Google Drive 圖庫原檔。',
    danger: true,
    requireCheckbox: true,
    checkboxLabel: `我了解這將永久移除上述 ${list.length} 題與其作答紀錄且無法復原`,
    confirmLabel: `確認永久刪除（${list.length} 題）`
  });
  if (!ok) return false;

  const res = store.deleteQuestionsByIds(list.map((q) => q.id));
  if (res.count === 0) return false;

  pruneEmptyHomeSelectedSubjects();
  if (onDone) onDone(res);
  showToast(`已永久刪除 ${res.count} 題（已同步標記跨裝置不復活）`, 'ok');
  render();
  runSync({ silent: true });
  return true;
}

function openLightbox({ src, fallback = '', title = '圖片檢視', caption = '' }) {
  if (!lightboxEl || !lightboxImg || !src) return;
  lightboxImg.dataset.fallbackSrc = fallback || '';
  lightboxImg.dataset.usedFallback = '';
  lightboxImg.src = src;
  lightboxImg.alt = caption || title || '圖片檢視';
  if (lightboxTitle) lightboxTitle.textContent = title || '圖片檢視';
  if (lightboxCaption) {
    if (caption) {
      lightboxCaption.textContent = caption;
      lightboxCaption.classList.remove('hidden');
    } else {
      lightboxCaption.textContent = '';
      lightboxCaption.classList.add('hidden');
    }
  }
  lightboxEl.classList.remove('hidden');
  document.body.style.overflow = 'hidden';
}

function closeLightbox() {
  if (!lightboxEl || lightboxEl.classList.contains('hidden')) return;
  lightboxEl.classList.add('hidden');
  if (lightboxImg) lightboxImg.removeAttribute('src');
  if (!confirmModalEl || confirmModalEl.classList.contains('hidden')) {
    document.body.style.overflow = '';
  }
}

if (lightboxCloseBtn) {
  lightboxCloseBtn.addEventListener('click', closeLightbox);
}
if (lightboxEl) {
  lightboxEl.addEventListener('click', (e) => {
    if (e.target === lightboxEl) closeLightbox();
  });
}
if (lightboxImg) {
  lightboxImg.addEventListener('error', () => {
    if (lightboxImg.dataset.fallbackSrc && !lightboxImg.dataset.usedFallback) {
      lightboxImg.dataset.usedFallback = '1';
      lightboxImg.src = lightboxImg.dataset.fallbackSrc;
    }
  });
}

function showToast(message, variant = 'default', { actionLabel = '', onAction = null, duration = 2800 } = {}) {
  const el = document.createElement('div');
  el.className = `toast ${variant === 'ok' ? 'ok' : variant === 'err' ? 'err' : ''}${actionLabel ? ' has-action' : ''}`;

  const msgSpan = document.createElement('span');
  msgSpan.textContent = message;
  el.appendChild(msgSpan);

  let timer = null;
  if (actionLabel && typeof onAction === 'function') {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'toast-action-btn';
    btn.textContent = actionLabel;
    btn.addEventListener('click', () => {
      if (timer) clearTimeout(timer);
      el.remove();
      onAction();
    });
    el.appendChild(btn);
  }

  toastContainer.appendChild(el);
  const ttl = actionLabel ? Math.max(duration, 5500) : duration;
  timer = setTimeout(() => {
    el.remove();
  }, ttl);
}

function getFeedbackOptions(isRetry) {
  return {
    isRetry,
    masteryTarget: store.settings.masteryTarget || 2,
    srsIntervals: store.settings.srsIntervals,
    fuzzyDelayMode: store.settings.fuzzyDelayMode || '10m'
  };
}

function recordAnswerAndMaybeSync() {
  state.sync.answersSinceSync += 1;
  if (state.sync.answersSinceSync >= 5) {
    state.sync.answersSinceSync = 0;
    runSync({ silent: true });
  }
}

function createInitialCardState(question) {
  const prevProgress = store.getProgress(question.id);
  return {
    revealed: false,
    preProgress: prevProgress,
    // MCQ (single & multi-select)
    selectedIndex: null,
    selectedIndices: [],
    mcqIsCorrect: false,
    mcqCorrectIndex: -1,
    mcqMultiResult: null,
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
    menuOpen: false,
    flagDialogOpen: false,
    flagReasonDraft: '',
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
  session.menuOpen = false;
  session.flagDialogOpen = false;

  if (session.index + 1 >= session.queue.length) {
    session.finished = true;
    render();
    window.scrollTo({ top: 0, behavior: 'instant' });
    // Auto background sync at end of round
    state.sync.answersSinceSync = 0;
    runSync({ silent: true });
    return;
  }
  session.index += 1;
  const nextItem = session.queue[session.index];
  const nextQ = store.getQuestion(nextItem.id);
  if (!nextQ) {
    // Skip any question that became archived/deleted mid-session
    session.queue.splice(session.index, 1);
    session.index -= 1;
    advanceQuizCard();
    return;
  }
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

  const updated = applyFeedback(prev, outcome, getFeedbackOptions(item.isRetry));
  store.saveProgress(updated);

  if (outcome === 'solid') {
    session.summary.solid += 1;
    if (!wasMastered && updated.status === 'mastered') {
      session.summary.newlyMastered += 1;
      showToast(`恭喜！此題已連對掌握（${updated.intervalDays} 天後複習）`, 'ok');
    }
  } else if (outcome === 'fuzzy') {
    session.summary.fuzzy += 1;
    session.queue = requeueInSession(session.queue, session.index, item.id);
  } else {
    session.summary.wrong += 1;
    session.queue = requeueInSession(session.queue, session.index, item.id);
  }

  recordAnswerAndMaybeSync();
  advanceQuizCard();
}

function archiveQuestionInQuiz(id) {
  const session = state.session;
  if (!session || session.finished) return;
  if (!store.archiveQuestion(id)) return;

  const prevQueueSnapshot = [...session.queue];
  const prevIndexSnapshot = session.index;
  const prevCardStateSnapshot = session.cardState;

  session.menuOpen = false;
  session.flagDialogOpen = false;

  // Remove current & any future queued occurrences of this ID
  const nextQueue = [];
  let removedBeforeOrAt = 0;
  session.queue.forEach((entry, idx) => {
    if (entry.id === id) {
      if (idx < session.index) removedBeforeOrAt += 1;
    } else {
      nextQueue.push(entry);
    }
  });

  session.queue = nextQueue;
  session.index = Math.max(0, session.index - removedBeforeOrAt);

  if (session.queue.length === 0 || session.index >= session.queue.length) {
    session.finished = true;
  } else {
    const nextQ = store.getQuestion(session.queue[session.index].id);
    if (nextQ) {
      session.cardState = createInitialCardState(nextQ);
    } else {
      session.finished = true;
    }
  }

  render();
  runSync({ silent: true });
  showToast('已停用並封存此題，不再抽出', 'ok', {
    actionLabel: '復原',
    onAction: () => {
      if (store.restoreQuestion(id)) {
        if (state.tab === 'quiz' && state.session === session) {
          session.queue = prevQueueSnapshot;
          session.index = prevIndexSnapshot;
          session.finished = false;
          session.cardState = prevCardStateSnapshot;
        }
        showToast('已復原此題', 'ok');
        render();
        runSync({ silent: true });
      }
    }
  });
}

function recomputeImportPreview() {
  const ta = document.getElementById('json-paste-area');
  const raw = (ta ? ta.value : state.bankState.pasteText).trim();
  state.bankState.pasteText = ta ? ta.value : state.bankState.pasteText;
  if (!raw) {
    state.bankState.importPreview = null;
    return null;
  }
  const analysis = store.analyzeImportJson(raw, {
    syncSubject: state.bankState.syncSubject,
    syncScopeMode: state.bankState.syncScopeMode,
    skipWarned: state.bankState.skipWarned
  });
  state.bankState.importPreview = analysis;
  return analysis;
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
      syncStatusEl.textContent = pending > 0 ? '待同步' : `已同步 ${timeStr}`;
    } else {
      syncStatusEl.textContent = pending > 0 ? '待同步' : '尚未同步';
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

async function runSync({ silent = false, keepalive = false } = {}) {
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
  state.sync.lastBgAttemptAt = Date.now();
  updateTopBarAndNav();

  try {
    const res = await syncWithGas(store, { keepalive });
    if (res.ok) {
      state.sync.answersSinceSync = 0;
      state.sync.lastMessage = `成功同步（啟用 ${res.questionCount} 題${res.archivedCount ? `・封存 ${res.archivedCount} 題` : ''}）`;
      if (!silent) showToast(`同步完成（共 ${res.questionCount} 題）`, 'ok');
    }
  } catch (err) {
    state.sync.lastMessage = `同步失敗：${err.message}`;
    if (!silent) showToast(`同步失敗：${err.message}`, 'err');
  } finally {
    state.sync.syncing = false;
    // Never interrupt an active quiz card's DOM/input focus when a silent background sync completes
    if (silent && state.tab === 'quiz' && state.session && !state.session.finished) {
      updateTopBarAndNav();
    } else {
      render();
    }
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
  const leavingActiveQuiz = state.tab === 'quiz' && state.session && !state.session.finished;
  if (leavingActiveQuiz) {
    if (!confirm('確定要離開本輪刷題嗎？已作答題目的進度皆已存檔。')) return;
  }
  state.tab = 'home';
  if (leavingActiveQuiz) {
    state.session = null;
  }
  render();
  if (leavingActiveQuiz && (store.meta.pendingChanges || 0) > 0) {
    state.sync.answersSinceSync = 0;
    runSync({ silent: true });
  }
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

// Close quiz overflow menu when clicking outside
document.addEventListener('click', (e) => {
  if (state.tab === 'quiz' && state.session?.menuOpen && !e.target.closest('.card-menu-wrap')) {
    state.session.menuOpen = false;
    render();
  }
});

// Automatic Google Drive fallback + clear error UI when an embedded image fails to load
mainEl.addEventListener(
  'error',
  (e) => {
    const img = e.target;
    if (!img || img.tagName !== 'IMG') return;
    const fallback = img.dataset.fallbackSrc || '';
    if (fallback && !img.dataset.usedFallback) {
      img.dataset.usedFallback = '1';
      img.src = fallback;
      return;
    }
    const fig = img.closest('.q-image-figure');
    if (fig) {
      fig.querySelector('.q-image-trigger')?.classList.add('hidden');
      fig.querySelector('.q-image-error')?.classList.remove('hidden');
    }
  },
  true
);

mainEl.addEventListener('click', async (e) => {
  // Ignore clicks on modal backdrop if they originated inside modal card
  if (e.target.closest('[data-stop-propagation="true"]') && !e.target.closest('[data-action]')) {
    return;
  }

  const target = e.target.closest('[data-action]');
  if (!target) return;
  const action = target.dataset.action;

  // Image Lightbox & Retry
  if (action === 'open-lightbox') {
    openLightbox({
      src: target.dataset.src || '',
      fallback: target.dataset.fallback || '',
      title: target.dataset.title || '圖片檢視',
      caption: target.dataset.caption || ''
    });
    return;
  }

  if (action === 'retry-image') {
    const fig = target.closest('.q-image-figure');
    const img = fig?.querySelector('.q-image-el');
    if (fig && img) {
      const primary = img.dataset.primarySrc || img.src;
      img.dataset.usedFallback = '';
      fig.querySelector('.q-image-error')?.classList.add('hidden');
      fig.querySelector('.q-image-trigger')?.classList.remove('hidden');
      if (/^https?:\/\//i.test(primary)) {
        const sep = primary.includes('?') ? '&' : '?';
        img.src = `${primary}${sep}_r=${Date.now()}`;
      } else {
        img.src = primary;
      }
    }
    return;
  }

  if (action === 'copy-uploaded-url') {
    const idx = Number(target.dataset.index);
    const item = state.bankState.uploadedImages[idx];
    if (!item?.url) return;
    const ok = await copyTextToClipboard(item.url);
    showToast(ok ? '已複製圖片直連網址' : '複製失敗', ok ? 'ok' : 'err');
    return;
  }

  if (action === 'copy-uploaded-json') {
    const idx = Number(target.dataset.index);
    const item = state.bankState.uploadedImages[idx];
    if (!item?.url) return;
    const snippet = `"image": ${JSON.stringify(item.url)}`;
    const ok = await copyTextToClipboard(snippet);
    showToast(ok ? '已複製 JSON 圖片欄位片段' : '複製失敗', ok ? 'ok' : 'err');
    return;
  }

  if (action === 'trigger-attach-image') {
    const id = target.dataset.id;
    const imgTarget = target.dataset.target === 'explanation' ? 'explanation' : 'stem';
    if (!id) return;

    if (store.settings.gasUrl && store.settings.gasUrl.trim()) {
      state.bankState.attachingQuestionId = id;
      state.bankState.attachingTarget = imgTarget;
      const fileInput = document.getElementById('bank-attach-image-input');
      if (fileInput) {
        fileInput.value = '';
        fileInput.click();
      }
      return;
    }

    // Local fallback when GAS URL is not configured: allow pasting a URL directly
    const label = imgTarget === 'explanation' ? '解析圖片' : '題幹圖片';
    const rawUrl = prompt(`尚未設定 Google Drive 上傳網址，請直接貼上${label}網址（支援 Google Drive 分享連結或相對路徑）：`, '');
    if (!rawUrl || !rawUrl.trim()) return;
    const caption = prompt('圖片說明（選填，留空可省略）：', '') || '';
    const res = store.addQuestionImage(id, imgTarget, { url: rawUrl.trim(), caption: caption.trim() });
    if (res.ok) {
      showToast(`已綁定${label}`, 'ok');
      render();
    } else {
      showToast(res.error || '圖片網址不合法', 'err');
    }
    return;
  }

  if (action === 'remove-question-image') {
    const id = target.dataset.id;
    const imgTarget = target.dataset.target === 'explanation' ? 'explanation' : 'stem';
    const idx = Number(target.dataset.index);
    if (!confirm('確定要從此題移除這張圖片嗎？（不會刪除雲端硬碟原檔）')) return;
    if (store.removeQuestionImage(id, imgTarget, idx)) {
      showToast('已移除圖片', 'ok');
      render();
      runSync({ silent: true });
    }
    return;
  }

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

  if (action === 'toggle-home-manage') {
    state.homeFilters.manageMode = !state.homeFilters.manageMode;
    render();
    return;
  }

  if (action === 'go-bank-archived') {
    state.homeFilters.manageMode = false;
    state.tab = 'bank';
    state.bankState.subtab = 'manage';
    state.bankState.statusFilter = 'archived';
    state.bankState.subject = 'all';
    state.bankState.selectMode = false;
    state.bankState.selectedIds.clear();
    render();
    return;
  }

  if (action === 'home-archive-group') {
    const groupName = target.dataset.group || '';
    if (!groupName) return;
    const matched = store
      .getActiveQuestions()
      .filter((q) => parseSubject(q.subject).group === groupName);
    await executeBatchArchiveWithConfirm({
      questions: matched,
      scopeLabel: `${groupName}（整科）`
    });
    return;
  }

  if (action === 'home-archive-unit') {
    const subjectFull = target.dataset.subject || '';
    if (!subjectFull) return;
    const matched = store.getActiveQuestions().filter((q) => q.subject === subjectFull);
    await executeBatchArchiveWithConfirm({
      questions: matched,
      scopeLabel: subjectFull
    });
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
    state.homeFilters.manageMode = false;
    const matched = filterQuestions(store.getActiveQuestions(), store.progress, state.homeFilters);
    startQuizFromFiltered(matched, state.homeFilters.limit);
    return;
  }

  if (action === 'restart-quiz') {
    const matched = filterQuestions(store.getActiveQuestions(), store.progress, state.homeFilters);
    startQuizFromFiltered(matched, state.homeFilters.limit);
    return;
  }

  if (action === 'malformed-reveal') {
    if (state.session && !state.session.finished) {
      state.session.cardState.revealed = true;
      render();
    }
    return;
  }

  if (action === 'malformed-skip') {
    if (state.session && !state.session.finished) {
      advanceQuizCard();
    }
    return;
  }

  if (action === 'malformed-flag-skip') {
    const id = target.dataset.id;
    const reason = target.dataset.reason || '題目資料異常（缺選項／配對）';
    if (id) {
      store.setQuestionFlag(id, true, reason);
      showToast('已標記待修並跳過此題', 'ok');
      runSync({ silent: true });
    }
    if (state.session && !state.session.finished) {
      advanceQuizCard();
    }
    return;
  }

  if (action === 'exit-quiz') {
    state.tab = 'home';
    state.session = null;
    render();
    // Auto background sync when clicking 結束 to return home
    if ((store.meta.pendingChanges || 0) > 0) {
      state.sync.answersSinceSync = 0;
      runSync({ silent: true });
    }
    return;
  }

  // Quiz Card Quick Actions (⋯ Menu / Flag / Archive)
  if (action === 'toggle-quiz-menu') {
    if (!state.session) return;
    state.session.menuOpen = !state.session.menuOpen;
    render();
    return;
  }

  if (action === 'open-flag-dialog') {
    if (!state.session || state.session.finished) return;
    const item = state.session.queue[state.session.index];
    const q = store.getQuestion(item.id);
    if (!q) return;
    state.session.menuOpen = false;
    state.session.flagDialogOpen = true;
    state.session.flagReasonDraft = q.flagReason || '';
    render();
    document.getElementById('flag-reason-input')?.focus();
    return;
  }

  if (action === 'close-flag-dialog') {
    if (!state.session) return;
    // If clicking backdrop, ensure click was directly on backdrop or close button
    if (target.classList.contains('modal-backdrop') && e.target !== target) return;
    state.session.flagDialogOpen = false;
    render();
    return;
  }

  if (action === 'pick-flag-reason') {
    if (!state.session) return;
    const chip = target.dataset.val || '';
    const input = document.getElementById('flag-reason-input');
    const cur = (input ? input.value : state.session.flagReasonDraft || '').trim();
    const parts = cur ? cur.split(/[、,，\s]+/).filter(Boolean) : [];
    if (!parts.includes(chip)) parts.push(chip);
    const nextVal = parts.join('、');
    state.session.flagReasonDraft = nextVal;
    if (input) {
      input.value = nextVal;
      input.focus();
    }
    return;
  }

  if (action === 'save-flag-question') {
    const id = target.dataset.id;
    const input = document.getElementById('flag-reason-input');
    const reason = (input ? input.value : state.session?.flagReasonDraft || '').trim();
    if (store.setQuestionFlag(id, true, reason)) {
      if (state.session) {
        state.session.flagDialogOpen = false;
        state.session.flagReasonDraft = '';
      }
      showToast('已標記待修，可於題庫管理集中匯出修正', 'ok');
      render();
      runSync({ silent: true });
    }
    return;
  }

  if (action === 'unflag-current-question') {
    const id = target.dataset.id;
    if (store.setQuestionFlag(id, false, '')) {
      if (state.session) {
        state.session.flagDialogOpen = false;
        state.session.flagReasonDraft = '';
      }
      showToast('已取消待修標記', 'ok');
      render();
      runSync({ silent: true });
    }
    return;
  }

  if (action === 'archive-current-question') {
    const id = target.dataset.id;
    archiveQuestionInQuiz(id);
    return;
  }

  // MCQ interactions (single-select & multi-select)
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

    // On wrong MCQ choice: immediately persist wrong outcome (streak -> 0, reset interval) so even closing the tab saves it.
    // User can still override via the '答對但不熟' button right below!
    if (!isCorrect) {
      const wrongProg = applyFeedback(session.cardState.preProgress, 'wrong', getFeedbackOptions(item.isRetry));
      store.saveProgress(wrongProg);
    }
    render();
    return;
  }

  if (action === 'mcq-multi-toggle') {
    const session = state.session;
    if (!session || session.cardState.revealed) return;
    const idx = Number(target.dataset.index);
    const set = new Set(session.cardState.selectedIndices || []);
    if (set.has(idx)) set.delete(idx);
    else set.add(idx);
    session.cardState.selectedIndices = Array.from(set).sort((a, b) => a - b);
    render();
    return;
  }

  if (action === 'mcq-multi-clear') {
    const session = state.session;
    if (!session || session.cardState.revealed) return;
    session.cardState.selectedIndices = [];
    render();
    return;
  }

  if (action === 'mcq-multi-submit') {
    const session = state.session;
    if (!session || session.cardState.revealed) return;
    const selected = session.cardState.selectedIndices || [];
    if (selected.length === 0) return;

    const item = session.queue[session.index];
    const q = store.getQuestion(item.id);
    const result = checkMultiMcqAnswer(q, selected);

    session.cardState.revealed = true;
    session.cardState.mcqIsCorrect = result.isCorrect;
    session.cardState.mcqMultiResult = result;

    // On partial/missed or wrong answer: persist wrong safely (user can choose 答對但不熟 below to keep streak while still rescheduling/entering mistakes)
    if (!result.isCorrect) {
      const wrongProg = applyFeedback(session.cardState.preProgress, 'wrong', getFeedbackOptions(item.isRetry));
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
    recordAnswerAndMaybeSync();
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
    if (state.bankState.subtab !== 'manage') {
      state.bankState.selectMode = false;
      state.bankState.selectedIds.clear();
    }
    render();
    return;
  }

  if (action === 'bank-status-filter') {
    state.bankState.statusFilter = target.dataset.val || 'active';
    state.bankState.subject = 'all';
    state.bankState.malformedOnly = false;
    state.bankState.selectedIds.clear();
    render();
    return;
  }

  if (action === 'toggle-bank-malformed') {
    state.bankState.malformedOnly = !state.bankState.malformedOnly;
    state.bankState.selectedIds.clear();
    render();
    return;
  }

  if (action === 'toggle-bank-select-mode') {
    state.bankState.selectMode = !state.bankState.selectMode;
    if (!state.bankState.selectMode) {
      state.bankState.selectedIds.clear();
    }
    render();
    return;
  }

  if (action === 'toggle-bank-select-item') {
    const id = target.dataset.id;
    if (!id) return;
    if (state.bankState.selectedIds.has(id)) state.bankState.selectedIds.delete(id);
    else state.bankState.selectedIds.add(id);
    render();
    return;
  }

  if (action === 'bank-select-all-filtered') {
    const { filtered } = getBankFilteredQuestions(store, state.bankState);
    filtered.forEach((q) => state.bankState.selectedIds.add(q.id));
    showToast(`已全選目前篩選共 ${filtered.length} 題`, 'ok');
    render();
    return;
  }

  if (action === 'bank-clear-selection') {
    state.bankState.selectedIds.clear();
    render();
    return;
  }

  if (action === 'bank-archive-scope') {
    const { filtered, activeScopeLabel } = getBankFilteredQuestions(store, state.bankState);
    await executeBatchArchiveWithConfirm({
      questions: filtered,
      scopeLabel: activeScopeLabel,
      onDone: () => {
        state.bankState.selectedIds.clear();
      }
    });
    return;
  }

  if (action === 'bank-restore-scope') {
    const { filtered, activeScopeLabel } = getBankFilteredQuestions(store, state.bankState);
    await executeBatchRestore({
      questions: filtered,
      scopeLabel: activeScopeLabel,
      onDone: () => {
        state.bankState.selectedIds.clear();
      }
    });
    return;
  }

  if (action === 'bank-delete-scope') {
    const { filtered, activeScopeLabel } = getBankFilteredQuestions(store, state.bankState);
    await executeBatchDeleteWithConfirm({
      questions: filtered,
      scopeLabel: activeScopeLabel,
      onDone: () => {
        state.bankState.selectedIds.clear();
      }
    });
    return;
  }

  if (action === 'bank-batch-archive') {
    const { basePool } = getBankFilteredQuestions(store, state.bankState);
    const chosen = basePool.filter((q) => state.bankState.selectedIds.has(q.id));
    await executeBatchArchiveWithConfirm({
      questions: chosen,
      onDone: () => {
        state.bankState.selectedIds.clear();
        state.bankState.selectMode = false;
      }
    });
    return;
  }

  if (action === 'bank-batch-restore') {
    const { basePool } = getBankFilteredQuestions(store, state.bankState);
    const chosen = basePool.filter((q) => state.bankState.selectedIds.has(q.id));
    await executeBatchRestore({
      questions: chosen,
      onDone: () => {
        state.bankState.selectedIds.clear();
        state.bankState.selectMode = false;
      }
    });
    return;
  }

  if (action === 'bank-batch-delete') {
    const { basePool } = getBankFilteredQuestions(store, state.bankState);
    const chosen = basePool.filter((q) => state.bankState.selectedIds.has(q.id));
    await executeBatchDeleteWithConfirm({
      questions: chosen,
      onDone: () => {
        state.bankState.selectedIds.clear();
        state.bankState.selectMode = false;
      }
    });
    return;
  }

  if (action === 'set-import-sync-scope') {
    state.bankState.syncScopeMode = target.dataset.val === 'prefix' ? 'prefix' : 'exact';
    if (state.bankState.importPreview) recomputeImportPreview();
    render();
    return;
  }

  if (action === 'preview-import-json') {
    const ta = document.getElementById('json-paste-area');
    const raw = (ta ? ta.value : state.bankState.pasteText).trim();
    if (!raw) {
      showToast('請先貼上 JSON 內容或上傳 .json 檔案', 'err');
      return;
    }
    state.bankState.previewFileName = '';
    const analysis = recomputeImportPreview();
    if (analysis && !analysis.ok) {
      showToast(analysis.error, 'err');
    }
    render();
    return;
  }

  if (action === 'confirm-import-json') {
    const preview = state.bankState.importPreview;
    if (!preview || !preview.ok) return;
    const res = store.commitImportAnalysis(preview);
    state.bankState.lastImportResult = res;
    state.bankState.importPreview = null;
    state.bankState.previewFileName = '';
    if (res.ok && res.added + res.updated + res.archived > 0) {
      state.bankState.pasteText = '';
      const archPart = res.archived > 0 ? `、封存 ${res.archived} 題` : '';
      showToast(`匯入完成：新增 ${res.added} 題、更新 ${res.updated} 題${archPart}`, 'ok');
      render();
      runSync({ silent: true });
    } else if (!res.ok) {
      showToast(res.error, 'err');
      render();
    } else {
      showToast('沒有任何變更需要寫入', 'err');
      render();
    }
    return;
  }

  if (action === 'cancel-import-preview') {
    state.bankState.importPreview = null;
    state.bankState.previewFileName = '';
    render();
    return;
  }

  if (action === 'copy-import-error-report') {
    const src = target.dataset.source === 'preview' ? state.bankState.importPreview : state.bankState.lastImportResult;
    const reportText = buildImportErrorReport(src);
    if (!reportText) {
      showToast('目前沒有可複製的錯誤報告', 'err');
      return;
    }
    const ok = await copyTextToClipboard(reportText);
    showToast(ok ? '已複製匯入錯誤與警告報告' : '複製失敗', ok ? 'ok' : 'err');
    return;
  }

  if (action === 'copy-json-template') {
    const ok = await copyTextToClipboard(SAMPLE_IMPORT_TEMPLATE);
    showToast(ok ? '已複製四題型標準 JSON 範本' : '複製失敗', ok ? 'ok' : 'err');
    return;
  }

  if (action === 'clear-import-text') {
    state.bankState.pasteText = '';
    state.bankState.importPreview = null;
    state.bankState.previewFileName = '';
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

  if (action === 'toggle-bank-flag') {
    const id = target.dataset.id;
    const q = store.getQuestionAny(id);
    if (!q) return;
    if (q.flagged) {
      store.setQuestionFlag(id, false, '');
      showToast('已取消待修標記', 'ok');
    } else {
      const reason = prompt('請輸入簡短待修原因（選填，例如：題幹截斷／缺選項／答案疑義）：', '');
      if (reason === null) return;
      store.setQuestionFlag(id, true, reason);
      showToast('已加入待修清單', 'ok');
    }
    render();
    runSync({ silent: true });
    return;
  }

  if (action === 'archive-question') {
    const id = target.dataset.id;
    if (store.archiveQuestion(id)) {
      render();
      runSync({ silent: true });
      showToast('已封存並移出出題池', 'ok', {
        actionLabel: '復原',
        onAction: () => {
          if (store.restoreQuestion(id)) {
            showToast('已恢復啟用此題', 'ok');
            render();
            runSync({ silent: true });
          }
        }
      });
    }
    return;
  }

  if (action === 'restore-question') {
    const id = target.dataset.id;
    if (store.restoreQuestion(id)) {
      showToast('已恢復啟用此題', 'ok');
      render();
      runSync({ silent: true });
    }
    return;
  }

  if (action === 'delete-question') {
    const id = target.dataset.id;
    const q = store.getQuestionAny(id);
    if (!q) return;
    await executeBatchDeleteWithConfirm({
      questions: [q],
      scopeLabel: `${q.subject}（${q.id}）`,
      onDone: () => {
        state.bankState.expandedIds.delete(id);
        state.bankState.selectedIds.delete(id);
      }
    });
    return;
  }

  if (action === 'export-flagged-json') {
    const flagged = store.getFlaggedQuestions();
    if (flagged.length === 0) {
      showToast('目前沒有待修題目可匯出', 'err');
      return;
    }
    const json = store.exportFlaggedQuestionsJson();
    const dateStr = new Date().toISOString().slice(0, 10);
    downloadJsonFile(`tcm-quiz-flagged-${dateStr}.json`, json);
    showToast(`已下載 ${flagged.length} 題待修 JSON`, 'ok');
    return;
  }

  if (action === 'copy-flagged-text') {
    const flagged = store.getFlaggedQuestions();
    if (flagged.length === 0) {
      showToast('目前沒有待修題目可複製', 'err');
      return;
    }
    const text = buildFlaggedTextList(flagged);
    const ok = await copyTextToClipboard(text);
    showToast(ok ? `已複製 ${flagged.length} 題待修文字清單` : '複製失敗', ok ? 'ok' : 'err');
    return;
  }

  if (action === 'reset-mastered-filtered') {
    const subj = state.bankState.subject || 'all';
    const opts = subj.startsWith('group:')
      ? { subjectGroup: subj.slice(6) }
      : { subjectFull: subj };
    const n = store.resetMastered(opts);
    showToast(n > 0 ? `已將 ${n} 題已掌握題目重新加入待刷清單` : '目前沒有已掌握題目', 'ok');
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
    showToast(`已調整為連對 ${val} 次掌握`, 'ok');
    render();
    return;
  }

  if (action === 'set-srs-preset') {
    const parsed = parseSrsIntervals(target.dataset.val);
    store.updateSettings({ srsIntervals: parsed });
    showToast(`已套用間隔排程：${parsed.join(' → ')} 天`, 'ok');
    render();
    return;
  }

  if (action === 'save-srs-intervals') {
    const input = document.getElementById('srs-intervals-input');
    const parsed = parseSrsIntervals(input?.value || '');
    store.updateSettings({ srsIntervals: parsed });
    showToast(`已儲存間隔排程：${parsed.join(' → ')} 天`, 'ok');
    render();
    return;
  }

  if (action === 'set-fuzzy-delay') {
    const mode = target.dataset.val === '1d' ? '1d' : '10m';
    store.updateSettings({ fuzzyDelayMode: mode });
    showToast(
      mode === '1d' ? '已設為「不熟：隔天複習＋本輪重出」' : '已設為「不熟：10 分鐘後＋本輪重出」',
      'ok'
    );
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
    if (!confirm('確定要將全部已掌握題目重新加入刷題（連對與排程歸零）嗎？')) return;
    const n = store.resetMastered();
    showToast(n > 0 ? `已重設 ${n} 題已掌握題目` : '目前沒有已掌握題目', 'ok');
    render();
    return;
  }

  if (action === 'purge-tombstones') {
    const counts = store.getTombstoneCounts();
    const hasGas = Boolean(store.settings.gasUrl && store.settings.gasUrl.trim());
    const ok = await openConfirmDialog({
      badge: '工作表瘦身',
      title: '清除已刪墓碑列',
      summaryHtml: `<div class="confirm-summary-head">本機目前有 <strong>${counts.questions}</strong> 筆已刪題目墓碑、<strong>${counts.progress}</strong> 筆已刪進度墓碑${hasGas ? '（將一併清除 Google Sheets 雲端墓碑列）' : '（目前為本機模式，僅清理本機墓碑）'}</div>`,
      description: '清除後將實體移除工作表與本機中標記 deleted = true 的紀錄。若還有離線筆電或平板尚未同步，請務必先完成各裝置同步再執行，以免舊裝置把已刪題目推回雲端。',
      note: '🛡 此操作只會移除試算表已刪墓碑列，絕對不會刪除任何 Google Drive 圖片原檔。',
      danger: true,
      requireCheckbox: true,
      checkboxLabel: '我已確認所有常用裝置皆已同步完成，可以安全清除已刪墓碑列',
      confirmLabel: '確認清除墓碑列'
    });
    if (!ok) return;

    try {
      showToast('正在清除已刪墓碑列…');
      const res = await purgeTombstonesWithGas(store);
      if (res.localOnly) {
        showToast(`已清除本機墓碑：題目 ${res.purgedQuestions} 筆、進度 ${res.purgedProgress} 筆`, 'ok');
      } else {
        showToast(
          `雲端瘦身完成！已清除試算表題目 ${res.purgedQuestions} 列、進度 ${res.purgedProgress} 列`,
          'ok'
        );
      }
      render();
    } catch (err) {
      showToast(err.message || '清除墓碑列失敗', 'err');
    }
    return;
  }

  if (action === 'reset-all-progress') {
    if (!confirm('警告：這會清空所有題目的連對次數、遺忘曲線排程與錯題紀錄（題目本身會保留）。確定繼續嗎？')) return;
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

  if (e.target.id === 'flag-reason-input') {
    if (state.session) {
      state.session.flagReasonDraft = e.target.value;
    }
    return;
  }

  if (e.target.id === 'json-paste-area') {
    state.bankState.pasteText = e.target.value;
    if (state.bankState.importPreview) {
      state.bankState.importPreview = null;
    }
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
  if (e.target.id === 'free-practice-toggle') {
    state.homeFilters.freePractice = e.target.checked;
    render();
    return;
  }

  if (e.target.id === 'show-multi-count-toggle') {
    store.updateSettings({ showMultiSelectCount: e.target.checked });
    showToast(
      e.target.checked ? '已開啟複選題「應選 X 項」提示' : '已關閉應選數量提示（保留盲測感）',
      'ok'
    );
    render();
    return;
  }

  if (e.target.id === 'gemini-prompt-toggle') {
    store.updateSettings({ includeGeminiPrompt: e.target.checked });
    return;
  }

  if (e.target.id === 'import-sync-subject-toggle') {
    state.bankState.syncSubject = e.target.checked;
    if (state.bankState.importPreview) recomputeImportPreview();
    render();
    return;
  }

  if (e.target.id === 'import-skip-warned-toggle') {
    state.bankState.skipWarned = e.target.checked;
    if (state.bankState.importPreview) recomputeImportPreview();
    render();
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
    return;
  }

  if (e.target.id === 'drive-image-upload-input') {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length > 0) {
      handleBatchDriveImageUpload(files);
    }
    return;
  }

  if (e.target.id === 'bank-attach-image-input') {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) {
      handleSingleQuestionImageUpload(file);
    } else {
      state.bankState.attachingQuestionId = '';
    }
  }
});

// Drag & Drop JSON file + Drive image support
mainEl.addEventListener('dragover', (e) => {
  const dz = e.target.closest('#json-dropzone, #drive-image-dropzone');
  if (dz) {
    e.preventDefault();
    dz.classList.add('dragover');
  }
});
mainEl.addEventListener('dragleave', (e) => {
  const dz = e.target.closest('#json-dropzone, #drive-image-dropzone');
  if (dz) dz.classList.remove('dragover');
});
mainEl.addEventListener('drop', (e) => {
  const jsonDz = e.target.closest('#json-dropzone');
  if (jsonDz) {
    e.preventDefault();
    jsonDz.classList.remove('dragover');
    const file = e.dataTransfer?.files?.[0];
    if (file) handleUploadedJsonFile(file);
    return;
  }
  const imgDz = e.target.closest('#drive-image-dropzone');
  if (imgDz) {
    e.preventDefault();
    imgDz.classList.remove('dragover');
    const files = Array.from(e.dataTransfer?.files || []).filter((f) => String(f.type || '').startsWith('image/'));
    if (files.length > 0) handleBatchDriveImageUpload(files);
  }
});

async function handleBatchDriveImageUpload(files) {
  if (state.bankState.uploadingImages) return;
  state.bankState.driveUploadOpen = true;
  state.bankState.uploadingImages = true;
  let successCount = 0;

  try {
    for (let i = 0; i < files.length; i += 1) {
      const file = files[i];
      state.bankState.uploadStatusText = `正在壓縮並上傳（${i + 1} / ${files.length}）：${file.name}`;
      render();
      const compressed = await compressImageFileForUpload(file);
      const res = await uploadImageToGas(store, compressed);
      state.bankState.uploadedImages.unshift({
        url: res.url,
        fallbackUrl: res.fallbackUrl || '',
        name: file.name || res.name || '圖片',
        sizeKB: Math.max(1, Math.round(compressed.sizeBytes / 1024))
      });
      successCount += 1;
    }
    if (successCount > 0) {
      showToast(`已成功上傳 ${successCount} 張圖片至 Google Drive`, 'ok');
    }
  } catch (err) {
    showToast(`上傳失敗：${err.message}`, 'err');
  } finally {
    state.bankState.uploadingImages = false;
    state.bankState.uploadStatusText = '';
    render();
  }
}

async function handleSingleQuestionImageUpload(file) {
  const id = state.bankState.attachingQuestionId;
  const target = state.bankState.attachingTarget === 'explanation' ? 'explanation' : 'stem';
  if (!id) return;

  const label = target === 'explanation' ? '解析圖片' : '題幹圖片';
  render();
  showToast(`正在壓縮並上傳${label}至 Google Drive…`);

  try {
    const compressed = await compressImageFileForUpload(file);
    const res = await uploadImageToGas(store, compressed);
    const caption = prompt('圖片說明（選填，直接按確定可留空）：', '') || '';
    const saveRes = store.addQuestionImage(id, target, { url: res.url, caption: caption.trim() });
    if (saveRes.ok) {
      showToast(`已上傳並綁定${label}！`, 'ok');
      runSync({ silent: true });
    } else {
      showToast(saveRes.error || '綁定失敗', 'err');
    }
  } catch (err) {
    showToast(`上傳失敗：${err.message}`, 'err');
  } finally {
    state.bankState.attachingQuestionId = '';
    render();
  }
}

function handleUploadedJsonFile(file) {
  const reader = new FileReader();
  reader.onload = () => {
    const text = String(reader.result || '');
    state.bankState.pasteText = text;
    state.bankState.previewFileName = file.name;
    const analysis = store.analyzeImportJson(text, {
      syncSubject: state.bankState.syncSubject,
      syncScopeMode: state.bankState.syncScopeMode,
      skipWarned: state.bankState.skipWarned
    });
    state.bankState.importPreview = analysis;
    if (!analysis.ok) {
      showToast(analysis.error, 'err');
    } else {
      showToast(`已載入 ${file.name}，請檢視差異預覽後確認匯入`, 'ok');
    }
    render();
  };
  reader.readAsText(file, 'utf-8');
}

// Keyboard Shortcuts for Desktop / Tablet External Keyboard
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && confirmModalEl && !confirmModalEl.classList.contains('hidden')) {
    e.preventDefault();
    closeConfirmDialog(false);
    return;
  }

  if (e.key === 'Escape' && lightboxEl && !lightboxEl.classList.contains('hidden')) {
    e.preventDefault();
    closeLightbox();
    return;
  }

  if (state.tab !== 'quiz' || !state.session || state.session.finished) return;

  if (e.key === 'Escape') {
    if (state.session.flagDialogOpen || state.session.menuOpen) {
      state.session.flagDialogOpen = false;
      state.session.menuOpen = false;
      render();
      return;
    }
  }

  if (state.session.flagDialogOpen) return;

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
    const isMulti = isMultiSelectMcq(q);
    if (isMulti && e.key === 'Enter') {
      const submitBtn = mainEl.querySelector('[data-action="mcq-multi-submit"]');
      if (submitBtn && !submitBtn.disabled) {
        e.preventDefault();
        submitBtn.click();
      }
      return;
    }
    const keyMap = { a: 0, b: 1, c: 2, d: 3, e: 4, f: 5, '1': 0, '2': 1, '3': 2, '4': 3, '5': 4, '6': 5 };
    const k = e.key.toLowerCase();
    if (k in keyMap && keyMap[k] < (q.options || []).length) {
      e.preventDefault();
      const selector = isMulti
        ? `[data-action="mcq-multi-toggle"][data-index="${keyMap[k]}"]`
        : `[data-action="mcq-select"][data-index="${keyMap[k]}"]`;
      mainEl.querySelector(selector)?.click();
    }
  } else if (q.type === 'qa' && !state.session.cardState.revealed && e.code === 'Space') {
    e.preventDefault();
    state.session.cardState.revealed = true;
    render();
  }
});

// Background auto-sync on visibilitychange (tab hidden / app backgrounded)
document.addEventListener('visibilitychange', () => {
  if (!store.settings.gasUrl || !navigator.onLine) return;
  const pending = store.meta.pendingChanges || 0;
  if (document.visibilityState === 'hidden' && pending > 0) {
    state.sync.answersSinceSync = 0;
    runSync({ silent: true, keepalive: true });
  } else if (
    document.visibilityState === 'visible' &&
    pending > 0 &&
    Date.now() - state.sync.lastBgAttemptAt > 10000
  ) {
    runSync({ silent: true });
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
