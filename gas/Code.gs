/**
 * 墨韻刷題 (tcm-quiz-app) — Google Apps Script 雙向同步後端 (v3)
 *
 * 支援功能：
 * - 自動建立並向下相容升級 Questions / Progress 工作表欄位
 * - 每題 updatedAt Last-Write-Wins (LWW) 雙向合併
 * - 間隔重複欄位：nextReviewAt (ISO timestamp)、intervalDays
 * - 批次封存／刪除狀態 (archived / deleted) 與待修標記 (flagged / flagReason / flaggedAt)
 * - 使用 LockService 避免多裝置同時寫入衝突
 */

var SYNC_TOKEN = ''; // 選填：若要加同步密碼，請填入與 App 設定頁相同的字串

var QUESTIONS_SHEET = 'Questions';
var PROGRESS_SHEET = 'Progress';

var QUESTION_HEADERS = [
  'id',
  'subject',
  'type',
  'question',
  'options',
  'answer',
  'blanks',
  'pairs',
  'explanation',
  'mnemonic',
  'isDemo',
  'deleted',
  'archived',
  'flagged',
  'flagReason',
  'flaggedAt',
  'updatedAt'
];

var PROGRESS_HEADERS = [
  'id',
  'streak',
  'status',
  'unfamiliar',
  'isWrong',
  'wrongCount',
  'attempts',
  'lastReviewedAt',
  'nextReviewAt',
  'intervalDays',
  'updatedAt'
];

function jsonResponse(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function doGet() {
  return jsonResponse({ ok: true, service: 'tcm-quiz-app', version: 3, serverTime: Date.now() });
}

function doPost(e) {
  try {
    var raw = e && e.postData && e.postData.contents ? e.postData.contents : '{}';
    var payload = JSON.parse(raw);

    if (SYNC_TOKEN && String(payload.token || '').trim() !== SYNC_TOKEN) {
      return jsonResponse({ ok: false, error: '同步密碼（Sync Token）不正確' });
    }

    if (payload.action === 'ping') {
      return jsonResponse({ ok: true, pong: true, version: 3, serverTime: Date.now() });
    }

    if (payload.action !== 'sync') {
      return jsonResponse({ ok: false, error: '不支援的 action：' + String(payload.action || '') });
    }

    var lock = LockService.getScriptLock();
    lock.waitLock(25000);
    try {
      var ss = SpreadsheetApp.getActiveSpreadsheet();
      var qSheet = ensureSheetWithHeaders(ss, QUESTIONS_SHEET, QUESTION_HEADERS);
      var pSheet = ensureSheetWithHeaders(ss, PROGRESS_SHEET, PROGRESS_HEADERS);

      var remoteQuestions = readQuestionsSheet(qSheet);
      var remoteProgress = readProgressSheet(pSheet);

      var mergedQuestions = mergeRecordsByUpdatedAt(remoteQuestions, payload.questions || [], normalizeQuestionRow);
      var mergedProgress = mergeRecordsByUpdatedAt(remoteProgress, payload.progress || [], normalizeProgressRow);

      writeQuestionsSheet(qSheet, mergedQuestions);
      writeProgressSheet(pSheet, mergedProgress);

      return jsonResponse({
        ok: true,
        version: 3,
        questions: mergedQuestions,
        progress: mergedProgress,
        serverTime: Date.now()
      });
    } finally {
      lock.releaseLock();
    }
  } catch (err) {
    return jsonResponse({ ok: false, error: String(err && err.message ? err.message : err) });
  }
}

function ensureSheetWithHeaders(ss, name, expectedHeaders) {
  var sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
    sheet.getRange(1, 1, 1, expectedHeaders.length).setValues([expectedHeaders]);
    sheet.setFrozenRows(1);
    return sheet;
  }
  var lastCol = Math.max(sheet.getLastColumn(), 1);
  var currentHeaders = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(function (h) {
    return String(h || '').trim();
  });

  if (sheet.getLastRow() === 0 || !currentHeaders[0]) {
    sheet.getRange(1, 1, 1, expectedHeaders.length).setValues([expectedHeaders]);
    sheet.setFrozenRows(1);
    return sheet;
  }

  // Auto-append any missing new columns to preserve backward compatibility with existing sheets
  var missing = [];
  for (var i = 0; i < expectedHeaders.length; i++) {
    if (currentHeaders.indexOf(expectedHeaders[i]) === -1) {
      missing.push(expectedHeaders[i]);
    }
  }
  if (missing.length > 0) {
    sheet.getRange(1, currentHeaders.length + 1, 1, missing.length).setValues([missing]);
  }
  return sheet;
}

function safeJsonParse(val, fallback) {
  if (Array.isArray(val) || (val && typeof val === 'object')) return val;
  if (!val) return fallback;
  try {
    return JSON.parse(String(val));
  } catch (e) {
    return fallback;
  }
}

function toBool(v) {
  return v === true || v === 'true' || v === 'TRUE' || v === 1 || v === '1';
}

function normalizeQuestionRow(raw) {
  if (!raw || !raw.id) return null;
  var id = String(raw.id).trim();
  if (!id) return null;
  var qType = String(raw.type || '').trim().toLowerCase();
  var rawAns = raw.answer;
  if (qType === 'mcq' && Array.isArray(rawAns)) {
    rawAns = rawAns
      .map(function (x) {
        return String(x || '').trim().toUpperCase();
      })
      .filter(Boolean)
      .sort()
      .join('');
  }
  return {
    id: id,
    subject: String(raw.subject || '').trim(),
    type: qType,
    question: String(raw.question || '').trim(),
    options: safeJsonParse(raw.options, []),
    answer: rawAns !== undefined && rawAns !== null ? String(rawAns).trim() : '',
    blanks: safeJsonParse(raw.blanks, []),
    pairs: safeJsonParse(raw.pairs, []),
    explanation: raw.explanation !== undefined && raw.explanation !== null ? String(raw.explanation).trim() : '',
    mnemonic: raw.mnemonic !== undefined && raw.mnemonic !== null ? String(raw.mnemonic).trim() : '',
    isDemo: toBool(raw.isDemo),
    deleted: toBool(raw.deleted),
    archived: toBool(raw.archived),
    flagged: toBool(raw.flagged),
    flagReason: raw.flagReason !== undefined && raw.flagReason !== null ? String(raw.flagReason).trim() : '',
    flaggedAt: Number(raw.flaggedAt) || 0,
    updatedAt: Number(raw.updatedAt) || 0
  };
}

function normalizeProgressRow(raw) {
  if (!raw || !raw.id) return null;
  var id = String(raw.id).trim();
  if (!id) return null;
  var rawInterval = Number(raw.intervalDays);
  var nextRev = raw.nextReviewAt;
  if (nextRev instanceof Date) {
    nextRev = nextRev.toISOString();
  } else if (nextRev === undefined || nextRev === null) {
    nextRev = '';
  } else {
    nextRev = String(nextRev).trim();
  }
  return {
    id: id,
    streak: Number(raw.streak) || 0,
    status: String(raw.status) === 'mastered' ? 'mastered' : 'learning',
    unfamiliar: toBool(raw.unfamiliar),
    isWrong: toBool(raw.isWrong),
    wrongCount: Number(raw.wrongCount) || 0,
    attempts: Number(raw.attempts) || 0,
    lastReviewedAt: Number(raw.lastReviewedAt) || 0,
    nextReviewAt: nextRev,
    intervalDays: isFinite(rawInterval) && rawInterval >= 0 ? rawInterval : 0,
    updatedAt: Number(raw.updatedAt) || 0
  };
}

function readSheetAsObjects(sheet, normalizer) {
  var lastRow = sheet.getLastRow();
  var lastCol = sheet.getLastColumn();
  if (lastRow < 2 || lastCol < 1) return [];
  var values = sheet.getRange(1, 1, lastRow, lastCol).getValues();
  var headers = values[0].map(function (h) {
    return String(h || '').trim();
  });
  var out = [];
  for (var r = 1; r < values.length; r++) {
    var rowObj = {};
    for (var c = 0; c < headers.length; c++) {
      if (headers[c]) rowObj[headers[c]] = values[r][c];
    }
    var norm = normalizer(rowObj);
    if (norm) out.push(norm);
  }
  return out;
}

function readQuestionsSheet(sheet) {
  return readSheetAsObjects(sheet, normalizeQuestionRow);
}

function readProgressSheet(sheet) {
  return readSheetAsObjects(sheet, normalizeProgressRow);
}

function mergeRecordsByUpdatedAt(existingList, incomingList, normalizer) {
  var map = {};
  for (var i = 0; i < existingList.length; i++) {
    var ex = normalizer(existingList[i]);
    if (ex) map[ex.id] = ex;
  }
  for (var j = 0; j < incomingList.length; j++) {
    var inc = normalizer(incomingList[j]);
    if (!inc) continue;
    var prev = map[inc.id];
    if (!prev || (inc.updatedAt || 0) >= (prev.updatedAt || 0)) {
      map[inc.id] = inc;
    }
  }
  var keys = Object.keys(map).sort();
  return keys.map(function (k) {
    return map[k];
  });
}

function writeObjectsToSheet(sheet, headers, list, rowMapper) {
  var rows = [headers];
  for (var i = 0; i < list.length; i++) {
    rows.push(rowMapper(list[i]));
  }
  sheet.clearContents();
  sheet.getRange(1, 1, rows.length, headers.length).setValues(rows);
}

function writeQuestionsSheet(sheet, list) {
  writeObjectsToSheet(sheet, QUESTION_HEADERS, list, function (q) {
    return [
      q.id,
      q.subject,
      q.type,
      q.question,
      JSON.stringify(q.options || []),
      q.answer || '',
      JSON.stringify(q.blanks || []),
      JSON.stringify(q.pairs || []),
      q.explanation || '',
      q.mnemonic || '',
      Boolean(q.isDemo),
      Boolean(q.deleted),
      Boolean(q.archived),
      Boolean(q.flagged),
      q.flagReason || '',
      Number(q.flaggedAt) || 0,
      Number(q.updatedAt) || 0
    ];
  });
}

function writeProgressSheet(sheet, list) {
  writeObjectsToSheet(sheet, PROGRESS_HEADERS, list, function (p) {
    return [
      p.id,
      Number(p.streak) || 0,
      p.status || 'learning',
      Boolean(p.unfamiliar),
      Boolean(p.isWrong),
      Number(p.wrongCount) || 0,
      Number(p.attempts) || 0,
      Number(p.lastReviewedAt) || 0,
      p.nextReviewAt || '',
      Number(p.intervalDays) || 0,
      Number(p.updatedAt) || 0
    ];
  });
}
