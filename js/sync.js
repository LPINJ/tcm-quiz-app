// Bidirectional Google Apps Script Web App sync + per-record updatedAt Last-Write-Wins merge

import { createEmptyProgress, normalizeQuestionRecord } from './store.js';

function normalizeProgressRecord(raw) {
  if (!raw || !raw.id) return null;
  const id = String(raw.id).trim();
  if (!id) return null;
  return {
    ...createEmptyProgress(id),
    streak: Number(raw.streak) || 0,
    status: raw.status === 'mastered' ? 'mastered' : 'learning',
    unfamiliar: Boolean(raw.unfamiliar),
    isWrong: Boolean(raw.isWrong),
    wrongCount: Number(raw.wrongCount) || 0,
    attempts: Number(raw.attempts) || 0,
    lastReviewedAt: Number(raw.lastReviewedAt) || 0,
    updatedAt: Number(raw.updatedAt) || 0
  };
}

/**
 * Merge local and remote datasets at the individual record level using updatedAt (LWW).
 * Ties prefer remote so devices converge deterministically.
 */
export function mergeDatasets(localQuestionsMap, localProgressMap, remoteQuestionsArr = [], remoteProgressArr = []) {
  const mergedQuestions = {};
  for (const [id, q] of Object.entries(localQuestionsMap || {})) {
    if (q && q.id) mergedQuestions[id] = normalizeQuestionRecord(q, q.updatedAt);
  }
  for (const rawQ of remoteQuestionsArr || []) {
    if (!rawQ || !rawQ.id) continue;
    const rq = normalizeQuestionRecord(rawQ, rawQ.updatedAt);
    const lq = mergedQuestions[rq.id];
    if (!lq || (rq.updatedAt || 0) >= (lq.updatedAt || 0)) {
      mergedQuestions[rq.id] = rq;
    }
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

async function postToGas(gasUrl, payload) {
  const url = String(gasUrl || '').trim();
  if (!url) {
    throw new Error('尚未設定 Google Apps Script Web App URL');
  }
  if (!/^https:\/\/script\.google\.com\/macros\/s\/.+/.test(url)) {
    throw new Error('URL 格式不正確，應以 https://script.google.com/macros/s/ 開頭');
  }

  // Use text/plain to bypass browser CORS preflight (OPTIONS) which GAS Web Apps do not serve
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    redirect: 'follow',
    body: JSON.stringify(payload)
  });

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

export async function syncWithGas(store) {
  const { gasUrl, syncToken } = store.settings;
  if (!gasUrl || !gasUrl.trim()) {
    return { skipped: true, reason: 'no_url' };
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { skipped: true, reason: 'offline' };
  }

  const payload = {
    action: 'sync',
    token: String(syncToken || '').trim(),
    questions: Object.values(store.questions),
    progress: Object.values(store.progress)
  };

  const remote = await postToGas(gasUrl, payload);
  const { mergedQuestions, mergedProgress } = mergeDatasets(
    store.questions,
    store.progress,
    remote.questions || [],
    remote.progress || []
  );

  store.applyMergedSyncResult(mergedQuestions, mergedProgress);
  return {
    ok: true,
    questionCount: Object.values(mergedQuestions).filter((q) => !q.deleted).length,
    progressCount: Object.keys(mergedProgress).length,
    serverTime: remote.serverTime || Date.now()
  };
}
