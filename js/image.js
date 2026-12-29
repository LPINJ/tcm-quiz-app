// Image URL parsing, Google Drive link conversion, strict import validation, and client-side upload compression

const DRIVE_ID_PATTERNS = [
  /^https?:\/\/drive\.google\.com\/file\/d\/([A-Za-z0-9_-]{10,})(?:[/?#]|$)/i,
  /^https?:\/\/drive\.google\.com\/(?:open|uc|thumbnail)\?(?:[^#]*&)?id=([A-Za-z0-9_-]{10,})(?:[&#]|$)/i,
  /^https?:\/\/lh3\.googleusercontent\.com\/d\/([A-Za-z0-9_-]{10,})(?:[=?/#]|$)/i
];

export function extractGoogleDriveFileId(rawUrl) {
  const str = String(rawUrl || '').trim();
  if (!str) return '';
  for (const re of DRIVE_ID_PATTERNS) {
    const m = str.match(re);
    if (m && m[1]) return m[1];
  }
  return '';
}

export function buildDriveDirectUrl(fileId, width = 1600) {
  return `https://lh3.googleusercontent.com/d/${fileId}=w${width}`;
}

export function buildDriveThumbnailUrl(fileId, width = 1600) {
  return `https://drive.google.com/thumbnail?id=${fileId}&sz=w${width}`;
}

/**
 * Resolve display URL + automatic fallback URL for rendering in <img>.
 * Compatible with Google Drive URLs, generic HTTPS URLs, and relative project paths.
 */
export function resolveImageDisplayUrls(rawUrl) {
  const clean = String(rawUrl || '').trim();
  if (!clean) {
    return { primaryUrl: '', fallbackUrl: '', isDrive: false, fileId: '' };
  }
  const fileId = extractGoogleDriveFileId(clean);
  if (fileId) {
    return {
      primaryUrl: buildDriveDirectUrl(fileId, 1600),
      fallbackUrl: buildDriveThumbnailUrl(fileId, 1600),
      isDrive: true,
      fileId
    };
  }
  return { primaryUrl: clean, fallbackUrl: '', isDrive: false, fileId: '' };
}

/**
 * Strictly validate a single image URL.
 * Hard-rejects Base64 data URLs, local absolute paths, file://, javascript:, blob:, and path traversal.
 * Returns null if valid, or a Chinese error reason string if invalid.
 */
export function validateImageUrl(rawUrl) {
  if (typeof rawUrl !== 'string') {
    return '圖片網址須為字串';
  }
  const str = rawUrl.trim();
  if (!str) {
    return '圖片網址不可為空白';
  }
  if (/[\r\n\t]/.test(str)) {
    return '圖片網址包含無效換行或空白字元';
  }
  if (/^data:/i.test(str)) {
    return '不可將 Base64 圖片（data:image/...）直接寫入題庫，請上傳至 Google Drive 後填入網址';
  }
  if (/^(file|blob|javascript|vbscript):/i.test(str)) {
    return `不支援的圖片協定（${str.slice(0, 16)}…），請使用 https:// 網址或專案相對路徑`;
  }
  if (/^[A-Za-z]:[\\/]/.test(str) || /^\\\\/.test(str)) {
    return '不可使用 Windows 本機絕對路徑（如 C:\\...），請上傳至 Google Drive 以確保跨裝置顯示';
  }
  if (/^\/(Users|home|var|tmp|mnt|Volumes|storage|sdcard|Android|private|etc|opt|usr)\b/i.test(str) || str.startsWith('/')) {
    return '不可使用本機絕對路徑（以 / 開頭），請使用 https:// 網址或 ./ 開頭的相對路徑';
  }
  if (str.includes('\\')) {
    return '圖片路徑不可包含反斜線（\\），請使用標準網址或 / 分隔的相對路徑';
  }
  if (/(^|\/)\.\.(\/|$)/.test(str)) {
    return '相對路徑不可包含 .. 跨目錄語法';
  }

  if (/^https?:\/\//i.test(str)) {
    try {
      const parsed = new URL(str);
      if (!parsed.hostname) return '圖片網址缺少網域名稱';
      return null;
    } catch {
      return '圖片網址格式不正確';
    }
  }

  // Reject any other unknown URI scheme (e.g. ftp:, content:, ph:)
  if (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(str)) {
    return '不支援的圖片網址協定，請使用 https:// 網址或相對路徑';
  }

  // Relative path (e.g. ./images/anatomy/01.webp or images/01.png)
  if (/\s/.test(str)) {
    return '相對圖片路徑不可包含空白字元';
  }
  if (!/^(?:\.\/)?[A-Za-z0-9_\u4e00-\u9fff.-]+(?:\/[A-Za-z0-9_\u4e00-\u9fff.-]+)*\.[A-Za-z0-9]{2,6}(?:[?#].*)?$/.test(str)) {
    return '圖片路徑格式不正確（須為 https:// 網址或含副檔名的相對路徑，如 ./images/01.webp）';
  }
  return null;
}

function validateOneEntry(entry, label, questionId) {
  if (typeof entry === 'string') {
    const err = validateImageUrl(entry);
    return err ? `題目 ${questionId} 的 ${label} 格式不合法：${err}` : null;
  }
  if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
    if (entry.url === undefined || entry.url === null) {
      return `題目 ${questionId} 的 ${label} 物件缺少 url 欄位`;
    }
    const err = validateImageUrl(entry.url);
    return err ? `題目 ${questionId} 的 ${label} 格式不合法：${err}` : null;
  }
  return `題目 ${questionId} 的 ${label} 須為圖片網址字串或 { url, caption } 物件`;
}

/**
 * Validate raw stem or explanation image fields on a JSON import item.
 * Accepts omitted/null/empty-array cleanly; hard-blocks malformed entries.
 */
export function validateImageFieldGroup(rawValues, fieldLabel, questionId) {
  for (const val of rawValues) {
    if (val === undefined || val === null || val === '') continue;
    if (Array.isArray(val)) {
      for (const entry of val) {
        const err = validateOneEntry(entry, fieldLabel, questionId);
        if (err) return err;
      }
    } else {
      const err = validateOneEntry(val, fieldLabel, questionId);
      if (err) return err;
    }
  }
  return null;
}

function normalizeUrlForStorage(rawUrl) {
  const clean = String(rawUrl || '').trim();
  if (!clean) return '';
  const fileId = extractGoogleDriveFileId(clean);
  return fileId ? buildDriveDirectUrl(fileId, 1600) : clean;
}

/**
 * Flexibly normalize single/array/object image fields + optional caption into
 * canonical `Array<{ url: string, caption: string }>`.
 */
export function normalizeImageEntries(rawValues = [], rawCaption = '') {
  const collected = [];
  const captionList = Array.isArray(rawCaption)
    ? rawCaption.map((c) => String(c ?? '').trim())
    : null;
  const singleCaption = !Array.isArray(rawCaption) && rawCaption !== undefined && rawCaption !== null
    ? String(rawCaption).trim()
    : '';

  const pushEntry = (entry) => {
    if (entry === undefined || entry === null || entry === '') return;
    if (typeof entry === 'string') {
      const url = normalizeUrlForStorage(entry);
      if (url) collected.push({ url, caption: '' });
      return;
    }
    if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
      const url = normalizeUrlForStorage(entry.url);
      const caption = entry.caption !== undefined && entry.caption !== null ? String(entry.caption).trim() : '';
      if (url) collected.push({ url, caption });
    }
  };

  for (const val of rawValues) {
    if (val === undefined || val === null || val === '') continue;
    if (Array.isArray(val)) {
      val.forEach(pushEntry);
    } else {
      pushEntry(val);
    }
  }

  // Apply shared caption(s) when individual item captions are empty
  if (captionList) {
    collected.forEach((item, idx) => {
      if (!item.caption && captionList[idx]) {
        item.caption = captionList[idx];
      }
    });
  } else if (singleCaption && collected.length > 0 && !collected[0].caption) {
    collected[0].caption = singleCaption;
  }

  // Deduplicate by normalized URL while keeping the first non-empty caption
  const seen = new Map();
  for (const item of collected) {
    if (!seen.has(item.url)) {
      seen.set(item.url, { url: item.url, caption: item.caption });
    } else if (!seen.get(item.url).caption && item.caption) {
      seen.get(item.url).caption = item.caption;
    }
  }
  return Array.from(seen.values());
}

/**
 * Compress and resize an uploaded image File on the client via <canvas>
 * before posting base64 payload to Google Apps Script (DriveApp).
 */
export async function compressImageFileForUpload(
  file,
  { maxWidth = 1600, maxHeight = 1600, quality = 0.82, maxBytes = 2500000 } = {}
) {
  if (!file || !String(file.type || '').startsWith('image/')) {
    throw new Error('請選擇有效的圖片檔案（PNG / JPG / WebP / GIF）');
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('圖片讀取失敗，請確認檔案未損毀'));
      el.src = objectUrl;
    });

    const srcW = img.naturalWidth || img.width;
    const srcH = img.naturalHeight || img.height;
    const scale = Math.min(1, maxWidth / srcW, maxHeight / srcH);
    const dstW = Math.max(1, Math.round(srcW * scale));
    const dstH = Math.max(1, Math.round(srcH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = dstW;
    canvas.height = dstH;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0, dstW, dstH);

    // Prefer WebP when supported by the browser canvas encoder, otherwise JPEG
    let mimeType = 'image/webp';
    let dataUrl = canvas.toDataURL(mimeType, quality);
    if (!dataUrl.startsWith('data:image/webp')) {
      mimeType = 'image/jpeg';
      dataUrl = canvas.toDataURL(mimeType, quality);
    }

    const extractBase64 = (dUrl) => dUrl.slice(dUrl.indexOf(',') + 1);
    let base64Data = extractBase64(dataUrl);
    let approxBytes = Math.ceil((base64Data.length * 3) / 4);

    // Step down quality if still above target byte ceiling
    for (const q of [0.68, 0.52]) {
      if (approxBytes <= maxBytes) break;
      dataUrl = canvas.toDataURL(mimeType, q);
      base64Data = extractBase64(dataUrl);
      approxBytes = Math.ceil((base64Data.length * 3) / 4);
    }

    if (approxBytes > 4500000) {
      throw new Error('圖片壓縮後仍超過 4.5 MB，請裁切或縮小圖片後再上傳');
    }

    const baseName = String(file.name || 'image')
      .replace(/\.[^.]+$/, '')
      .replace(/[^\w\u4e00-\u9fff-]+/g, '_')
      .slice(0, 48) || 'quiz_image';
    const ext = mimeType === 'image/webp' ? 'webp' : 'jpg';
    const fileName = `${baseName}_${Date.now()}.${ext}`;

    return {
      base64Data,
      mimeType,
      fileName,
      width: dstW,
      height: dstH,
      sizeBytes: approxBytes
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
