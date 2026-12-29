// Bidirectional Google Apps Script Web App sync + per-record updatedAt LWW merge with structural integrity guard

import { isQuestionStructurallyComplete, normalizeProgressRecord, normalizeQuestionRecord } from './store.js';

/**
 * Merge two normalized question records using updatedAt LWW while guarding against
 * empty-array poisoning (e.g. an mcq with `options: []` or match with `pairs: []`
 * overwriting an intact record). Tombstones (`deleted: true`) always follow LWW.
 */
export function mergeQuestionRecord(existing, incoming) {
  if (!existing) return incoming;
  if (!incoming) return existing;

  const incTs = Number(incoming.updatedAt) || 0;
  const exTs = Number(existing.updatedAt) || 0;
  const preferIncoming = incTs >= exTs;
  const winner = preferIncoming ? incoming : existing;
  const loser = preferIncoming ? existing : incoming;

  // Permanent deletion tombstones always obey LWW updatedAt
  if (winner.deleted || loser.deleted) {
    return winner;
  }

  // Self-healing anti-poisoning guard: never let a malformed non-deleted record wipe
  // intact options / blanks / pairs from the other copy.
  if (!isQuestionStructurallyComplete(winner) && isQuestionStructurallyComplete(loser)) {
    return {
      ...winner,
      question: winner.question || loser.question,
      options: loser.options?.length ? loser.options : winner.options,
      blanks: loser.blanks?.length ? loser.blanks : winner.blanks,
      pairs: loser.pairs?.length ? loser.pairs : winner.pairs,
      answer: winner.answer || loser.answer
    };
  }

  return winner;
}

/**
 * Merge local and remote datasets at the individual record level using updatedAt (LWW).
 * Ties prefer remote so devices converge deterministically, while protecting intact
 * options/blanks/pairs against empty-array corruption.
 */
export function mergeDatasets(localQuestionsMap, localProgressMap, remoteQuestionsArr = [], remoteProgressArr = []) {
  const mergedQuestions = {};
  for (const [id, q] of Object.entries(localQuestionsMap || {})) {
    if (q && q.id) mergedQuestions[id] = normalizeQuestionRecord(q, q.updatedAt);
  }
  for (const rawQ of remoteQuestionsArr || []) {
    if (!rawQ || !rawQ.id) continue;
    const rq = normalizeQuestionRecord(rawQ, rawQ.updatedAt);
    mergedQuestions[rq.id] = mergeQuestionRecord(mergedQuestions[rq.id], rq);
  }

  const mergedProgress = {};
  for (const [id, p] of Object.entries(localProgressMap || {})) {
    const np = normalizeProgressRecord(p);
    if (np) mergedProgress[id] = np;
  }
  for (const rawP of remoteProgressArr || []) {
    const rp = normalizeProgressRecord(rawP);
    if (!rp) continue;
    const lp = mergedProgress[rp.id];
    if (!lp || (rp.updatedAt || 0) >= (lp.updatedAt || 0)) {
      mergedProgress[rp.id] = rp;
    }
  }

  return { mergedQuestions, mergedProgress };
}

async function postToGas(gasUrl, payload, { keepalive = false } = {}) {
  const url = String(gasUrl || '').trim();
  if (!url) {
    throw new Error('尚未設定 Google Apps Script Web App URL');
  }
  if (!/^https:\/\/script\.google\.com\/macros\/s\/.+/.test(url)) {
    throw new Error('URL 格式不正確，應以 https://script.google.com/macros/s/ 開頭');
  }

  const body = JSON.stringify(payload);
  // Browsers enforce a ~64 KB limit for fetch keepalive bodies
  const byteSize = typeof TextEncoder !== 'undefined' ? new TextEncoder().encode(body).length : body.length;
  const fetchInit = {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    redirect: 'follow',
    body
  };
  if (keepalive && byteSize <= 60000) {
    fetchInit.keepalive = true;
  }

  // Use text/plain to bypass browser CORS preflight (OPTIONS) which GAS Web Apps do not serve
  const res = await fetch(url, fetchInit);

  if (!res.ok) {
    throw new Error(`同步請求失敗（HTTP ${res.status}）`);
  }

  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('GAS 回傳非 JSON 格式，請確認已部署為「任何人皆可存取」的網頁應用程式');
  }

  if (!data || !data.ok) {
    throw new Error(data?.error || 'GAS 同步回傳未知錯誤');
  }
  return data;
}

export async function testGasConnection(gasUrl, syncToken = '') {
  return postToGas(gasUrl, {
    action: 'ping',
    token: String(syncToken || '').trim()
  });
}

export async function syncWithGas(store, { keepalive = false } = {}) {
  const { gasUrl, syncToken } = store.settings;
  if (!gasUrl || !gasUrl.trim()) {
    return { skipped: true, reason: 'no_url' };
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { skipped: true, reason: 'offline' };
  }

  const pendingSnapshot = store.meta.pendingChanges || 0;
  const allQuestions = Object.values(store.questions);
  const allProgress = Object.values(store.progress).map((p) => normalizeProgressRecord(p)).filter(Boolean);

  const payload = {
    action: 'sync',
    token: String(syncToken || '').trim(),
    questions: allQuestions,
    progress: allProgress,
    archivedIds: allQuestions.filter((q) => q && q.archived && !q.deleted).map((q) => q.id),
    deletedIds: allQuestions.filter((q) => q && q.deleted).map((q) => q.id)
  };

  const remote = await postToGas(gasUrl, payload, { keepalive });
  // Merge against the LATEST store state (in case answers were saved while fetch was in flight)
  const { mergedQuestions, mergedProgress } = mergeDatasets(
    store.questions,
    store.progress,
    remote.questions || [],
    remote.progress || []
  );

  store.applyMergedSyncResult(mergedQuestions, mergedProgress, pendingSnapshot);
  return {
    ok: true,
    questionCount: Object.values(mergedQuestions).filter((q) => q && !q.deleted && !q.archived).length,
    archivedCount: Object.values(mergedQuestions).filter((q) => q && !q.deleted && q.archived).length,
    progressCount: Object.values(mergedProgress).filter((p) => p && !p.deleted).length,
    serverTime: remote.serverTime || Date.now()
  };
}

export async function purgeTombstonesWithGas(store) {
  const { gasUrl, syncToken } = store.settings;
  if (!gasUrl || !gasUrl.trim()) {
    const local = store.purgeDeletedTombstonesLocal();
    return { ok: true, localOnly: true, ...local };
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error('目前為離線狀態，無法清理雲端試算表墓碑列');
  }

  const remote = await postToGas(gasUrl, {
    action: 'purgeTombstones',
    token: String(syncToken || '').trim()
  });
  const local = store.purgeDeletedTombstonesLocal();
  return {
    ok: true,
    localOnly: false,
    purgedQuestions: Number(remote.purgedQuestions) || 0,
    purgedProgress: Number(remote.purgedProgress) || 0,
    localPurgedQuestions: local.purgedQuestions,
    localPurgedProgress: local.purgedProgress,
    serverTime: remote.serverTime || Date.now()
  };
}

export async function uploadImageToGas(store, { base64Data, mimeType, fileName }) {
  const { gasUrl, syncToken } = store.settings;
  if (!gasUrl || !gasUrl.trim()) {
    throw new Error('請先在「設定」頁填妥 Google Apps Script 同步網址，才能直接上傳圖片到 Google Drive');
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error('目前為離線狀態，無法上傳圖片至 Google Drive');
  }

  return postToGas(gasUrl, {
    action: 'uploadImage',
    token: String(syncToken || '').trim(),
    base64Data,
    mimeType,
    fileName
  });
}
