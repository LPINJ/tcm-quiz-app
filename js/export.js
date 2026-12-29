// Mistake Book Markdown export for Gemini concept reinforcement + 4-type JSON import template

import { getQuestionTypeLabel, splitFillStem } from './engine.js';

export const DEFAULT_GEMINI_PROMPT = [
  '請擔任我的中醫／考試觀念教練。以下是我刷題時答錯或標記不熟的題目，請針對每一題：',
  '1. 指出最容易混淆的考點與鑑別比較（適合用表格時請用表格呈現）',
  '2. 補充底層核心機理，幫助我真正理解而非死背',
  '3. 幫我優化或設計更精煉好記的記憶口訣',
  '4. 最後針對這些弱點概念，出 2 題延伸陷阱題考我（先不要直接公佈答案，或放在摺疊區）'
].join('\n');

export const SAMPLE_IMPORT_TEMPLATE = JSON.stringify(
  [
    {
      id: 'tcm_mcq_001',
      subject: '方劑學-解表劑',
      type: 'mcq',
      question: '桂枝湯中「解肌發表、助衛陽」的君藥為下列何者？',
      options: ['A. 桂枝', 'B. 麻黃', 'C. 白芍', 'D. 生薑'],
      answer: 'A',
      explanation: '桂枝辛甘溫，助衛陽、通經絡，為本方君藥；配白芍斂陰和營，共奏調和營衛之功。',
      mnemonic: '桂枝解肌芍斂陰，薑棗甘草調營衛。'
    },
    {
      id: 'tcm_qa_001',
      subject: '中醫基礎理論-藏象',
      type: 'qa',
      question: '簡述「脾主運化」包含哪兩個層面？',
      answer: '1. 運化水穀精微；2. 運化水液。',
      explanation: '脾為後天之本，運化水穀生氣血，運化水液防痰濕水腫。',
      mnemonic: '脾運水穀生氣血，脾運水濕防痰腫。'
    },
    {
      id: 'tcm_fill_001',
      subject: '中醫婦科-婦科雜病',
      type: 'fill',
      question: '某證病機屬 ___ ，治法宜 ___ ，主方選用 ___ 。',
      blanks: ['陰虛陽亢', '養陰清熱', '知柏地黃丸'],
      explanation: '腎陰虧虛致相火偏亢，以知柏地黃丸滋陰清熱。',
      mnemonic: '六味加知柏，專清虛熱。'
    },
    {
      id: 'tcm_match_001',
      subject: '方劑學-清熱劑',
      type: 'match',
      question: '請將下列證型與對應主方配對：',
      pairs: [
        { left: '氣分熱盛', right: '白虎湯' },
        { left: '熱入營分', right: '清營湯' },
        { left: '熱入血分', right: '犀角地黃湯' }
      ],
      explanation: '依衛氣營血辨證分別清氣、清營、涼血。',
      mnemonic: '氣白虎、營清營、血犀角地黃。'
    }
  ],
  null,
  2
);

function getStatusBadge(progress) {
  const tags = [];
  if (progress?.isWrong && progress.streak === 0) tags.push('答錯歸零');
  if (progress?.unfamiliar) tags.push('答對但不熟');
  return tags.length ? tags.join('・') : '待加強';
}

export function formatQuestionAsMarkdown(q, p, index) {
  const lines = [];
  const typeLabel = getQuestionTypeLabel(q);
  const statusLabel = getStatusBadge(p);

  lines.push(`### ${index + 1}. [${q.subject}]（${typeLabel}題｜${statusLabel}）`);

  if (q.type === 'fill') {
    const parts = splitFillStem(q.question);
    let numberedStem = '';
    parts.forEach((part, idx) => {
      numberedStem += part;
      if (idx < parts.length - 1) {
        numberedStem += ` ___（${idx + 1}） `;
      }
    });
    lines.push(`- **題目**：${numberedStem.replace(/\s+/g, ' ').trim()}`);
    const ansList = (q.blanks || []).map((b, i) => `(${i + 1}) ${b}`).join('；');
    lines.push(`- **標準答案**：${ansList}`);
  } else if (q.type === 'match') {
    lines.push(`- **題目**：${q.question}`);
    lines.push(`- **正確配對**：`);
    (q.pairs || []).forEach((pair) => {
      lines.push(`  - ${pair.left} → ${pair.right}`);
    });
  } else if (q.type === 'mcq') {
    lines.push(`- **題目**：${q.question}`);
    if (q.options?.length) {
      lines.push(`- **選項**：`);
      q.options.forEach((opt) => lines.push(`  - ${opt}`));
    }
    lines.push(`- **正確答案**：${q.answer}`);
  } else {
    // qa
    lines.push(`- **題目**：${q.question}`);
    lines.push(`- **參考答案**：${q.answer}`);
  }

  if (Array.isArray(q.images) && q.images.length > 0) {
    const imgSummary = q.images
      .map((img) => (img.caption ? `${img.url}（${img.caption}）` : img.url))
      .join('；');
    lines.push(`- **題幹圖片**：${imgSummary}`);
  }
  if (q.explanation) {
    lines.push(`- **原解析**：${q.explanation}`);
  }
  if (Array.isArray(q.explanationImages) && q.explanationImages.length > 0) {
    const expImgSummary = q.explanationImages
      .map((img) => (img.caption ? `${img.url}（${img.caption}）` : img.url))
      .join('；');
    lines.push(`- **解析圖片**：${expImgSummary}`);
  }
  if (q.mnemonic) {
    lines.push(`- **原口訣**：${q.mnemonic}`);
  }

  return lines.join('\n');
}

export function buildMistakesMarkdown(entries, { includePrompt = true, subjectLabel = '全部科目' } = {}) {
  const sections = [];
  if (includePrompt) {
    sections.push(DEFAULT_GEMINI_PROMPT);
    sections.push('---');
  }
  sections.push(`## 錯題與不熟清單（${subjectLabel}，共 ${entries.length} 題）`);

  entries.forEach(({ question, progress }, idx) => {
    sections.push(formatQuestionAsMarkdown(question, progress, idx));
  });

  return sections.join('\n\n');
}

export function buildFlaggedTextList(flaggedQuestions) {
  const lines = [];
  lines.push(`## 待修題目清單（共 ${flaggedQuestions.length} 題）`);
  lines.push('請協助修正以下標記有問題的題目，並回傳修正後的標準 JSON 陣列（保留原 id 即可覆寫更新）：');
  lines.push('');

  flaggedQuestions.forEach((q, idx) => {
    const typeLabel = getQuestionTypeLabel(q);
    lines.push(`### ${idx + 1}. \`${q.id}\` [${q.subject}]（${typeLabel}題）`);
    lines.push(`- **待修原因**：${q.flagReason || '（未填寫原因）'}`);
    lines.push(`- **題幹**：${q.question}`);
    if (Array.isArray(q.images) && q.images.length > 0) {
      lines.push(`- **題幹圖片**：${q.images.map((img) => img.url).join('；')}`);
    }
    if (q.type === 'mcq') {
      lines.push(`- **選項**：${(q.options || []).join(' / ')}`);
      lines.push(`- **答案**：${q.answer}`);
    } else if (q.type === 'fill') {
      lines.push(`- **blanks**：${JSON.stringify(q.blanks || [])}`);
    } else if (q.type === 'match') {
      lines.push(`- **pairs**：${(q.pairs || []).map((p) => `${p.left}→${p.right}`).join('；')}`);
    } else {
      lines.push(`- **參考答案**：${q.answer}`);
    }
    if (q.explanation) lines.push(`- **解析**：${q.explanation}`);
    if (Array.isArray(q.explanationImages) && q.explanationImages.length > 0) {
      lines.push(`- **解析圖片**：${q.explanationImages.map((img) => img.url).join('；')}`);
    }
    if (q.mnemonic) lines.push(`- **口訣**：${q.mnemonic}`);
    lines.push('');
  });

  return lines.join('\n').trim();
}

export function buildImportErrorReport(report) {
  if (!report) return '';
  const lines = [];
  lines.push('=== 墨韻刷題 JSON 匯入檢查報告 ===');
  lines.push(
    `摘要：新增 ${report.added || 0} 題｜更新 ${report.updated || 0} 題｜將移除／封存 ${report.archived || 0} 題｜略過 ${report.skipped || 0} 題`
  );

  const errors = report.errors || [];
  if (errors.length > 0) {
    lines.push('');
    lines.push(`【格式錯誤・已略過（${errors.length} 題）】`);
    errors.forEach((err, i) => {
      if (typeof err === 'string') {
        lines.push(`${i + 1}. ${err}`);
      } else {
        const snippet = err.question ? `｜題幹：${err.question.slice(0, 48)}${err.question.length > 48 ? '…' : ''}` : '';
        lines.push(`${i + 1}. 第 ${err.index} 筆${err.id ? ` (${err.id})` : ''}：${err.message}${snippet}`);
      }
    });
  }

  const warnings = report.warnings || [];
  if (warnings.length > 0) {
    lines.push('');
    lines.push(`【品質黃燈警告（${warnings.length} 題，狀態：${report.skipWarned ? '已選擇略過' : '允許繼續匯入'}）】`);
    warnings.forEach((w, i) => {
      const snippet = w.question ? `｜題幹：${w.question.slice(0, 48)}${w.question.length > 48 ? '…' : ''}` : '';
      lines.push(`${i + 1}. 第 ${w.index} 筆 (${w.id} / ${w.subject})：${(w.reasons || []).join('；')}${snippet}`);
    });
  }

  return lines.join('\n');
}

export async function copyTextToClipboard(text) {
  if (navigator.clipboard && window.isSecureContext) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback below
    }
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  ta.style.pointerEvents = 'none';
  document.body.appendChild(ta);
  ta.focus();
  ta.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  document.body.removeChild(ta);
  return ok;
}
