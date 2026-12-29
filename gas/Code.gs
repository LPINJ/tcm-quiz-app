/**
 * 墨韻刷題 (tcm-quiz-app) — Google Apps Script 雙向同步與圖床上傳後端 (v5)
 *
 * 支援功能：
 * - 自動建立並向下相容升級 Questions / Progress 工作表欄位（含 Progress.deleted 同步墓碑）
 * - 每題 updatedAt Last-Write-Wins (LWW) 雙向合併＋結構完整性防毒自癒保護（避免空陣列覆寫完整選項／配對）
 * - 多層 JSON 陣列反序列化與舊欄名相容（防止 options / blanks / pairs 雙重編碼或歸零）
 * - 間隔重複欄位：nextReviewAt (ISO timestamp)、intervalDays
 * - 批次封存／輕量墓碑永久刪除 (Questions + Progress deleted) 與待修標記 (flagged / flagReason / flaggedAt)
 * - action = 'purgeTombstones'：待所有裝置同步後可實體清除已刪墓碑列瘦身工作表（絕不動 Drive 圖庫原檔）
 * - 題幹圖片 (images) 與解析圖片 (explanationImages) 輕量 URL JSON 欄位（絕不寫入 Base64）
 * - action = 'uploadImage'：透過 DriveApp 上傳圖片至個人 Google Drive 資料夾並回傳直連網址
 *   （首次部署含圖床版本會跳出一次 Google Drive 權限授權，同意後即可於 App 內直接上傳圖片）
 * - 使用 LockService 避免多裝置同時寫入衝突
 */

var SYNC_TOKEN = ''; // 選填：若要加同步密碼，請填入與 App 設定頁相同的字串
var IMAGE_FOLDER_ID = ''; // 選填：指定既有 Google Drive 資料夾 ID；留空則自動建立「墨韻刷題圖片庫」
var DEFAULT_IMAGE_FOLDER_NAME = '墨韻刷題圖片庫';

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
  'updatedAt',
  'images',
  'explanationImages'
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
  'updatedAt',
  'deleted'
];

function jsonResponse(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function doGet() {
  return jsonResponse({ ok: true, service: 'tcm-quiz-app', version: 5, serverTime: Date.now() });
}

function doPost(e) {
  try {
    var raw = e && e.postData && e.postData.contents ? e.postData.contents : '{}';
    var payload = JSON.parse(raw);

    if (SYNC_TOKEN && String(payload.token || '').trim() !== SYNC_TOKEN) {
      return jsonResponse({ ok: false, error: '同步密碼（Sync Token）不正確' });
    }

    if (payload.action === 'ping') {
      return jsonResponse({ ok: true, pong: true, version: 5, serverTime: Date.now() });
    }

    if (payload.action === 'uploadImage') {
      return handleUploadImage(payload);
    }

    if (payload.action === 'purgeTombstones') {
      return handlePurgeTombstones();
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

      var mergedQuestions = mergeQuestionsByUpdatedAt(remoteQuestions, payload.questions || []);
      var mergedProgress = mergeRecordsByUpdatedAt(remoteProgress, payload.progress || [], normalizeProgressRow);

      writeQuestionsSheet(qSheet, mergedQuestions);
      writeProgressSheet(pSheet, mergedProgress);

      return jsonResponse({
        ok: true,
        version: 5,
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

function handlePurgeTombstones() {
  var lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var qSheet = ensureSheetWithHeaders(ss, QUESTIONS_SHEET, QUESTION_HEADERS);
    var pSheet = ensureSheetWithHeaders(ss, PROGRESS_SHEET, PROGRESS_HEADERS);

    var allQuestions = readQuestionsSheet(qSheet);
    var allProgress = readProgressSheet(pSheet);

    var keptQuestions = [];
    var purgedQuestions = 0;
    for (var i = 0; i < allQuestions.length; i++) {
      if (allQuestions[i] && allQuestions[i].deleted) {
        purgedQuestions += 1;
      } else if (allQuestions[i]) {
        keptQuestions.push(allQuestions[i]);
      }
    }

    var keptProgress = [];
    var purgedProgress = 0;
    for (var j = 0; j < allProgress.length; j++) {
      if (allProgress[j] && allProgress[j].deleted) {
        purgedProgress += 1;
      } else if (allProgress[j]) {
        keptProgress.push(allProgress[j]);
      }
    }

    writeQuestionsSheet(qSheet, keptQuestions);
    writeProgressSheet(pSheet, keptProgress);

    return jsonResponse({
      ok: true,
      version: 5,
      purgedQuestions: purgedQuestions,
      purgedProgress: purgedProgress,
      remainingQuestions: keptQuestions.length,
      remainingProgress: keptProgress.length,
      serverTime: Date.now()
    });
  } finally {
    lock.releaseLock();
  }
}

function getOrCreateImageFolder() {
  if (IMAGE_FOLDER_ID) {
    return DriveApp.getFolderById(IMAGE_FOLDER_ID);
  }
  var iter = DriveApp.getFoldersByName(DEFAULT_IMAGE_FOLDER_NAME);
  if (iter.hasNext()) {
    return iter.next();
  }
  return DriveApp.createFolder(DEFAULT_IMAGE_FOLDER_NAME);
}

function handleUploadImage(payload) {
  var allowedMimes = {
    'image/webp': 'webp',
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/gif': 'gif'
  };
  var mimeType = String(payload.mimeType || 'image/webp').trim().toLowerCase();
  if (!allowedMimes[mimeType]) {
    return jsonResponse({ ok: false, error: '不支援的圖片格式：' + mimeType });
  }
  var b64 = String(payload.base64Data || '').trim();
  if (!b64) {
    return jsonResponse({ ok: false, error: '缺少圖片內容（base64Data）' });
  }
  // Reject payloads larger than ~5 MB decoded
  if (b64.length > 7000000) {
    return jsonResponse({ ok: false, error: '圖片檔案過大（上限 5 MB），請壓縮後再試' });
  }

  var bytes = Utilities.base64Decode(b64);
  var rawName = String(payload.fileName || ('quiz_' + Date.now() + '.' + allowedMimes[mimeType])).trim();
  var safeName = rawName.replace(/[\\/:*?"<>|]+/g, '_').slice(0, 80);
  var blob = Utilities.newBlob(bytes, mimeType, safeName);

  var folder = getOrCreateImageFolder();
  var file = folder.createFile(blob);
  file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);

  var fileId = file.getId();
  return jsonResponse({
    ok: true,
    fileId: fileId,
    name: file.getName(),
    url: 'https://lh3.googleusercontent.com/d/' + fileId + '=w1600',
    fallbackUrl: 'https://drive.google.com/thumbnail?id=' + fileId + '&sz=w1600',
    serverTime: Date.now()
  });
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

/**
 * Unwrap native arrays, JSON strings, or double/triple-encoded JSON strings into a true Array
 * so options / blanks / pairs never degrade into strings or get wiped to [].
 */
function safeJsonParseArray(val) {
  if (Array.isArray(val)) return val;
  if (val === undefined || val === null || val === '') return [];
  var cur = val;
  for (var depth = 0; depth < 3; depth++) {
    if (Array.isArray(cur)) return cur;
    if (typeof cur !== 'string') return [];
    var trimmed = cur.trim();
    if (!trimmed) return [];
    try {
      cur = JSON.parse(trimmed);
    } catch (e) {
      return [];
    }
  }
  return Array.isArray(cur) ? cur : [];
}

function normalizeImageListCell(val) {
  if (!val) return [];
  var parsed = Array.isArray(val) ? val : safeJsonParseArray(val);
  if (parsed.length === 0 && typeof val === 'string') {
    var trimmed = val.trim();
    if (trimmed && trimmed.charAt(0) !== '[' && trimmed.charAt(0) !== '{') {
      parsed = [trimmed];
    }
  }
  if (!Array.isArray(parsed)) return [];
  var out = [];
  for (var i = 0; i < parsed.length; i++) {
    var item = parsed[i];
    if (typeof item === 'string' && item.trim()) {
      out.push({ url: item.trim(), caption: '' });
    } else if (item && typeof item === 'object' && item.url && String(item.url).trim()) {
      out.push({
        url: String(item.url).trim(),
        caption: item.caption !== undefined && item.caption !== null ? String(item.caption).trim() : ''
      });
    }
  }
  return out;
}

function toBool(v) {
  return v === true || v === 'true' || v === 'TRUE' || v === 1 || v === '1';
}

function pickFirstDefined(obj, keys) {
  for (var i = 0; i < keys.length; i++) {
    var v = obj[keys[i]];
    if (v !== undefined && v !== null && v !== '') return v;
  }
  return undefined;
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
  var optsRaw = pickFirstDefined(raw, ['options', 'optionsJson', 'options_json']);
  var blanksRaw = pickFirstDefined(raw, ['blanks', 'blanksJson', 'blanks_json']);
  var pairsRaw = pickFirstDefined(raw, ['pairs', 'pairsJson', 'pairs_json']);
  var imgsRaw = pickFirstDefined(raw, ['images', 'imagesJson', 'images_json']);
  var expImgsRaw = pickFirstDefined(raw, ['explanationImages', 'explanationImagesJson', 'explanation_images']);

  var parsedOptions = safeJsonParseArray(optsRaw).map(function (o) {
    return String(o);
  }).filter(function (o) {
    return o.trim().length > 0;
  });
  var parsedBlanks = safeJsonParseArray(blanksRaw).map(function (b) {
    return String(b).trim();
  }).filter(function (b) {
    return b.length > 0;
  });
  var parsedPairs = safeJsonParseArray(pairsRaw).filter(function (p) {
    return p && typeof p === 'object';
  }).map(function (p) {
    return {
      left: String(p.left || '').trim(),
      right: String(p.right || '').trim()
    };
  }).filter(function (p) {
    return p.left || p.right;
  });

  return {
    id: id,
    subject: String(raw.subject || '').trim(),
    type: qType,
    question: String(raw.question || '').trim(),
    options: parsedOptions,
    answer: rawAns !== undefined && rawAns !== null ? String(rawAns).trim() : '',
    blanks: parsedBlanks,
    pairs: parsedPairs,
    explanation: raw.explanation !== undefined && raw.explanation !== null ? String(raw.explanation).trim() : '',
    mnemonic: raw.mnemonic !== undefined && raw.mnemonic !== null ? String(raw.mnemonic).trim() : '',
    images: normalizeImageListCell(imgsRaw),
    explanationImages: normalizeImageListCell(expImgsRaw),
    isDemo: toBool(raw.isDemo),
    deleted: toBool(raw.deleted),
    archived: toBool(raw.archived),
    flagged: toBool(raw.flagged),
    flagReason: raw.flagReason !== undefined && raw.flagReason !== null ? String(raw.flagReason).trim() : '',
    flaggedAt: Number(raw.flaggedAt) || 0,
    updatedAt: Number(raw.updatedAt) || 0
  };
}

function isQuestionStructurallyComplete(q) {
  if (!q) return false;
  if (q.deleted) return true;
  if (q.type === 'mcq') return Array.isArray(q.options) && q.options.length >= 2;
  if (q.type === 'fill') return Array.isArray(q.blanks) && q.blanks.length >= 1;
  if (q.type === 'match') return Array.isArray(q.pairs) && q.pairs.length >= 2;
  return true;
}

function mergeSingleQuestion(existing, incoming) {
  if (!existing) return incoming;
  if (!incoming) return existing;

  var incTs = Number(incoming.updatedAt) || 0;
  var exTs = Number(existing.updatedAt) || 0;
  var preferIncoming = incTs >= exTs;
  var winner = preferIncoming ? incoming : existing;
  var loser = preferIncoming ? existing : incoming;

  // Permanent deletion tombstones always obey LWW updatedAt
  if (winner.deleted || loser.deleted) {
    return winner;
  }

  // Self-healing anti-poisoning guard: prevent empty arrays from overwriting intact options/blanks/pairs
  if (!isQuestionStructurallyComplete(winner) && isQuestionStructurallyComplete(loser)) {
    return {
      id: winner.id,
      subject: winner.subject || loser.subject,
      type: winner.type || loser.type,
      question: winner.question || loser.question,
      options: loser.options && loser.options.length ? loser.options : winner.options,
      answer: winner.answer || loser.answer,
      blanks: loser.blanks && loser.blanks.length ? loser.blanks : winner.blanks,
      pairs: loser.pairs && loser.pairs.length ? loser.pairs : winner.pairs,
      explanation: winner.explanation || loser.explanation,
      mnemonic: winner.mnemonic || loser.mnemonic,
      images: winner.images && winner.images.length ? winner.images : loser.images,
      explanationImages:
        winner.explanationImages && winner.explanationImages.length
          ? winner.explanationImages
          : loser.explanationImages,
      isDemo: winner.isDemo,
      deleted: winner.deleted,
      archived: winner.archived,
      flagged: winner.flagged,
      flagReason: winner.flagReason,
      flaggedAt: winner.flaggedAt,
      updatedAt: winner.updatedAt
    };
  }

  return winner;
}

function mergeQuestionsByUpdatedAt(existingList, incomingList) {
  var map = {};
  for (var i = 0; i < existingList.length; i++) {
    var ex = normalizeQuestionRow(existingList[i]);
    if (ex) map[ex.id] = ex;
  }
  for (var j = 0; j < incomingList.length; j++) {
    var inc = normalizeQuestionRow(incomingList[j]);
    if (!inc) continue;
    map[inc.id] = mergeSingleQuestion(map[inc.id], inc);
  }
  var keys = Object.keys(map).sort();
  return keys.map(function (k) {
    return map[k];
  });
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
    updatedAt: Number(raw.updatedAt) || 0,
    deleted: toBool(raw.deleted)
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
      JSON.stringify(Array.isArray(q.options) ? q.options : safeJsonParseArray(q.options)),
      q.answer || '',
      JSON.stringify(Array.isArray(q.blanks) ? q.blanks : safeJsonParseArray(q.blanks)),
      JSON.stringify(Array.isArray(q.pairs) ? q.pairs : safeJsonParseArray(q.pairs)),
      q.explanation || '',
      q.mnemonic || '',
      Boolean(q.isDemo),
      Boolean(q.deleted),
      Boolean(q.archived),
      Boolean(q.flagged),
      q.flagReason || '',
      Number(q.flaggedAt) || 0,
      Number(q.updatedAt) || 0,
      JSON.stringify(Array.isArray(q.images) ? q.images : normalizeImageListCell(q.images)),
      JSON.stringify(Array.isArray(q.explanationImages) ? q.explanationImages : normalizeImageListCell(q.explanationImages))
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
      Number(p.updatedAt) || 0,
      Boolean(p.deleted)
    ];
  });
}
