// Pure HTML view renderers for Home, Quiz (4 types), Mistakes, Bank/Import, and Settings

import {
  CIRCLED_NUMS,
  TYPE_LABELS,
  computeOverallStats,
  extractOptionKey,
  filterQuestions,
  formatIntervalLabel,
  formatNextReviewRelative,
  getQuestionTypeLabel,
  getSubjectHierarchy,
  isFillBlankMatch,
  isMistakeQuestion,
  isMultiSelectMcq,
  parseMcqAnswerKeys,
  parseSubject,
  previewNextSolidIntervalDays,
  splitFillStem,
  stripOptionPrefix
} from './engine.js';
import { resolveImageDisplayUrls } from './image.js';
import { isQuestionStructurallyComplete } from './store.js';

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderStreakDots(streak, target) {
  const filled = Math.min(streak || 0, target);
  return '●'.repeat(filled) + '○'.repeat(Math.max(0, target - filled));
}

function truncateText(text, maxLen = 70) {
  const str = String(text || '').trim();
  return str.length > maxLen ? `${str.slice(0, maxLen)}…` : str;
}

function countQuestionImages(q) {
  return (q?.images?.length || 0) + (q?.explanationImages?.length || 0);
}

function renderImageGallery(
  images,
  { title = '題目圖片', compact = false, removable = false, questionId = '', target = 'stem' } = {}
) {
  if (!Array.isArray(images) || images.length === 0) return '';
  const multiCls = images.length > 1 ? ' is-multi' : '';
  const compactCls = compact ? ' is-compact' : '';

  const figuresHtml = images
    .map((entry, idx) => {
      const rawUrl = typeof entry === 'string' ? entry : entry?.url || '';
      const caption = typeof entry === 'object' && entry?.caption ? entry.caption : '';
      const { primaryUrl, fallbackUrl, isDrive } = resolveImageDisplayUrls(rawUrl);
      if (!primaryUrl) return '';
      const altText = caption || `${title} ${idx + 1}`;
      const removeBtn = removable
        ? `<button class="q-image-remove-btn" data-action="remove-question-image" data-id="${escapeHtml(questionId)}" data-target="${escapeHtml(target)}" data-index="${idx}" type="button" title="移除此圖片" aria-label="移除此圖片">✕</button>`
        : '';

      return `
        <figure class="q-image-figure">
          ${removeBtn}
          <button
            type="button"
            class="q-image-trigger"
            data-action="open-lightbox"
            data-src="${escapeHtml(primaryUrl)}"
            data-fallback="${escapeHtml(fallbackUrl)}"
            data-caption="${escapeHtml(caption)}"
            data-title="${escapeHtml(title)}"
            aria-label="點擊放大檢視${escapeHtml(altText)}"
          >
            <img
              class="q-image-el"
              src="${escapeHtml(primaryUrl)}"
              data-primary-src="${escapeHtml(primaryUrl)}"
              data-fallback-src="${escapeHtml(fallbackUrl)}"
              data-is-drive="${isDrive ? '1' : '0'}"
              alt="${escapeHtml(altText)}"
              loading="lazy"
              decoding="async"
              referrerpolicy="no-referrer"
            />
            <span class="q-image-zoom-hint" aria-hidden="true">🔍 放大</span>
          </button>
          <div class="q-image-error hidden">
            <div class="q-image-error-title">⚠ 圖片載入失敗</div>
            <div class="q-image-error-desc">${
              isDrive
                ? '請確認網路已連線，且該 Google Drive 檔案已設為「知道連結的任何人可檢視」。'
                : '請確認圖片網址有效或網路連線正常。'
            }</div>
            <button class="btn btn-secondary btn-sm" data-action="retry-image" type="button">↻ 重試載入</button>
          </div>
          ${caption ? `<figcaption class="q-image-caption">${escapeHtml(caption)}</figcaption>` : ''}
        </figure>
      `;
    })
    .filter(Boolean)
    .join('');

  if (!figuresHtml) return '';
  return `<div class="q-image-gallery${multiCls}${compactCls}">${figuresHtml}</div>`;
}

function renderAnswerDetailBlock(q) {
  if (q.type === 'mcq') {
    const optsHtml = (q.options || [])
      .map((o) => `<li>${escapeHtml(o)}</li>`)
      .join('');
    return `
      <div><strong>選項：</strong><ul style="margin:4px 0 0 18px;padding:0;">${optsHtml}</ul></div>
      <div><strong>正確答案：</strong>${escapeHtml(q.answer)}</div>
    `;
  }
  if (q.type === 'fill') {
    const ansHtml = (q.blanks || [])
      .map((b, i) => `(${i + 1}) ${escapeHtml(b)}`)
      .join('　');
    return `<div><strong>標準答案：</strong>${ansHtml}</div>`;
  }
  if (q.type === 'match') {
    const listHtml = (q.pairs || [])
      .map((p) => `<li>${escapeHtml(p.left)} → ${escapeHtml(p.right)}</li>`)
      .join('');
    return `<div><strong>正確配對：</strong><ul class="match-answer-list">${listHtml}</ul></div>`;
  }
  return `<div><strong>參考答案：</strong><div style="white-space:pre-wrap;margin-top:4px;">${escapeHtml(q.answer)}</div></div>`;
}

/* ============================================================
   1. HOME VIEW
   ============================================================ */
export function renderHomeView(store, homeFilters) {
  const active = store.getActiveQuestions();

  if (active.length === 0) {
    const archivedCount = store.getArchivedQuestions().length;
    return `
      <div class="card empty-hero">
        <div class="empty-hero-icon" aria-hidden="true">墨</div>
        <h2>歡迎使用墨韻刷題</h2>
        <p>${archivedCount > 0 ? `目前啟用題庫為空白（另有 ${archivedCount} 題已封存，可於題庫管理恢復）。` : '目前題庫為空白。你可以直接貼上或上傳 JSON 題庫開始刷題，或在設定頁連結 Google Sheets 同步既有進度。'}</p>
        <div class="stack-sm" style="max-width:340px;margin:0 auto;">
          <button class="btn btn-primary btn-block" data-action="go-tab" data-tab="bank" type="button">匯入我的 JSON 題庫</button>
          <button class="btn btn-secondary btn-block" data-action="go-tab" data-tab="settings" type="button">設定 Google Sheets 同步</button>
          <button class="btn btn-ghost btn-block" data-action="load-demo" type="button">想先試刷？載入 4 題示範題（四題型各 1 題）</button>
        </div>
      </div>
    `;
  }

  const nowMs = Date.now();
  const stats = computeOverallStats(active, store.progress, nowMs);
  const hierarchy = getSubjectHierarchy(active, store.progress, nowMs);
  const selectedSubjectSet = new Set(homeFilters.selectedSubjects || []);
  const selectedTypeSet = new Set(homeFilters.selectedTypes || []);
  const freePractice = Boolean(homeFilters.freePractice);

  const countByScope = {
    due: filterQuestions(active, store.progress, { scope: 'due', freePractice }, nowMs).length,
    unmastered: filterQuestions(active, store.progress, { scope: 'unmastered', freePractice }, nowMs).length,
    mistakes: filterQuestions(active, store.progress, { scope: 'mistakes', freePractice }, nowMs).length
  };

  const baseForTypes = filterQuestions(
    active,
    store.progress,
    {
      scope: homeFilters.scope,
      freePractice,
      selectedSubjects: homeFilters.selectedSubjects,
      selectedTypes: []
    },
    nowMs
  );

  const typeCounts = {
    all: baseForTypes.length,
    mcq: baseForTypes.filter((q) => q.type === 'mcq').length,
    qa: baseForTypes.filter((q) => q.type === 'qa').length,
    fill: baseForTypes.filter((q) => q.type === 'fill').length,
    match: baseForTypes.filter((q) => q.type === 'match').length
  };

  const matched = filterQuestions(active, store.progress, homeFilters, nowMs);
  const sessionSize = homeFilters.limit > 0 ? Math.min(homeFilters.limit, matched.length) : matched.length;

  const demoBanner = store.hasDemoQuestions()
    ? `
      <div class="demo-banner">
        <span>目前包含範例示範題，正式使用前可一鍵清空</span>
        <button class="btn btn-secondary btn-sm" data-action="clear-demo" type="button">清空示範題</button>
      </div>
    `
    : '';

  const groupsWithUnits = hierarchy.filter((g) => g.units.length > 0);
  const manageMode = Boolean(homeFilters.manageMode);
  const archivedCountTotal = store.getArchivedQuestions().length;
  const visibleUnitGroups =
    manageMode || homeFilters.showAllUnits
      ? groupsWithUnits
      : groupsWithUnits.filter((g) => g.allSubjects.some((s) => selectedSubjectSet.has(s)));

  const unitRowHtml =
    visibleUnitGroups.length > 0
      ? `
        <div class="filter-group">
          <div class="filter-label-row">
            <span class="filter-label">${
              manageMode
                ? '單元整理（點擊各單元右側「封存」即可移出刷題池）'
                : '單元／範圍（可複選，點一下可取消或加選）'
            }</span>
            ${
              !manageMode && groupsWithUnits.length > visibleUnitGroups.length
                ? `<button class="filter-inline-action" data-action="toggle-show-all-units" type="button">展開全部單元</button>`
                : !manageMode && homeFilters.showAllUnits
                  ? `<button class="filter-inline-action" data-action="toggle-show-all-units" type="button">只顯示已選科目單元</button>`
                  : ''
            }
          </div>
          <div class="unit-panel">
            ${visibleUnitGroups
              .map(
                (g) => `
                  <div>
                    <div class="unit-group-title">${escapeHtml(g.group)}</div>
                    <div class="pill-list">
                      ${g.units
                        .map((u) => {
                          const isSelected = selectedSubjectSet.has(u.full);
                          if (manageMode) {
                            return `
                              <div class="manage-unit-chip">
                                <span class="manage-unit-name">${escapeHtml(u.unit)}</span>
                                <span class="pill-count">${u.count} 題</span>
                                <button class="manage-chip-btn" data-action="home-archive-unit" data-subject="${escapeHtml(u.full)}" type="button" title="封存「${escapeHtml(u.full)}」全部 ${u.count} 題">封存</button>
                              </div>
                            `;
                          }
                          return `
                            <button class="pill ${isSelected ? 'active' : ''}" data-action="toggle-subject-unit" data-val="${escapeHtml(u.full)}" type="button" aria-pressed="${isSelected}">
                              ${isSelected ? '✓ ' : ''}${escapeHtml(u.unit)} <span class="pill-count">到期${u.dueReview}/新${u.newCount}/掌${u.mastered}</span>
                            </button>
                          `;
                        })
                        .join('')}
                    </div>
                  </div>
                `
              )
              .join('')}
          </div>
        </div>
      `
      : groupsWithUnits.length > 0
        ? `
          <div class="filter-label-row">
            <span class="helper-text" style="font-size:12px;">點選上方科目即可展開其細分單元，或直接展開全部單元複選：</span>
            <button class="filter-inline-action" data-action="toggle-show-all-units" type="button">展開全部單元</button>
          </div>
        `
        : '';

  const startBtnLabel =
    matched.length > 0
      ? `開始刷題（本輪 ${sessionSize} 題${freePractice ? '・自由刷' : `／今日可抽 ${matched.length} 題`}）`
      : !freePractice && stats.total > 0 && homeFilters.scope !== 'mistakes'
        ? '今日到期題與新題已完成（可開啟自由刷）'
        : '此篩選條件目前沒有題目';

  return `
    <div class="stack-md">
      ${demoBanner}

      <!-- SRS Stats Overview -->
      <section class="card" aria-label="學習進度與間隔重複統計">
        <div class="stats-grid">
          <div class="stat-box">
            <div class="stat-num warn">${stats.dueReview}</div>
            <div class="stat-label">今日到期</div>
          </div>
          <div class="stat-box">
            <div class="stat-num">${stats.newCount}</div>
            <div class="stat-label">新題</div>
          </div>
          <div class="stat-box">
            <div class="stat-num ok">${stats.mastered}</div>
            <div class="stat-label">已掌握</div>
          </div>
        </div>
        <div class="progress-bar-track" role="progressbar" aria-valuenow="${stats.pct}" aria-valuemin="0" aria-valuemax="100">
          <div class="progress-bar-fill" style="width:${stats.pct}%;"></div>
        </div>
        <div class="progress-meta">
          <span>總題數 ${stats.total} 題・今日待刷 ${stats.dueTotal} 題（連對 ${store.settings.masteryTarget} 次掌握）</span>
          <span>未到期略過 ${stats.skippedToday} 題・錯題 ${stats.mistakes} 題</span>
        </div>
      </section>

      <!-- Filter & Start Quiz Card -->
      <section class="card stack-md" aria-label="刷題篩選設定">
        <div class="filter-group">
          <span class="filter-label">刷題範圍</span>
          <div class="pill-list">
            <button class="pill ${homeFilters.scope === 'due' ? 'active' : ''}" data-action="home-filter" data-key="scope" data-val="due" type="button">
              ${freePractice ? '全科題庫' : '到期題＋新題（預設）'} <span class="pill-count">${countByScope.due}</span>
            </button>
            <button class="pill ${homeFilters.scope === 'unmastered' ? 'active' : ''}" data-action="home-filter" data-key="scope" data-val="unmastered" type="button">
              未掌握 <span class="pill-count">${countByScope.unmastered}</span>
            </button>
            <button class="pill ${homeFilters.scope === 'mistakes' ? 'active' : ''}" data-action="home-filter" data-key="scope" data-val="mistakes" type="button">
              錯題本 <span class="pill-count">${countByScope.mistakes}</span>
            </button>
          </div>
        </div>

        <!-- Force Free Practice Toggle -->
        <label class="toggle-card ${freePractice ? 'is-on' : ''}">
          <div class="toggle-card-copy">
            <strong>強制全科自由刷（含未到期）</strong>
            <span>${
              freePractice
                ? '考前總衝刺已開啟：包含今日已答對與未到期題目，不受遺忘曲線間隔限制。'
                : '預設僅抽到期題與新題，自動略過今天已按「穩穩答對」且未到期的題目。'
            }</span>
          </div>
          <span class="switch-control">
            <input type="checkbox" id="free-practice-toggle" ${freePractice ? 'checked' : ''} />
            <span class="switch-slider" aria-hidden="true"></span>
          </span>
        </label>

        <div class="filter-group">
          <div class="filter-label-row">
            <span class="filter-label">科目（可複選${selectedSubjectSet.size > 0 ? `・已選 ${selectedSubjectSet.size} 個範圍` : ''}）</span>
            <div class="filter-inline-group">
              ${
                selectedSubjectSet.size > 0 && !manageMode
                  ? `<button class="filter-inline-action" data-action="clear-subject-filter" type="button">重設為全部</button>`
                  : ''
              }
              <button class="btn-manage-toggle ${manageMode ? 'is-active' : ''}" data-action="toggle-home-manage" type="button" aria-pressed="${manageMode}">
                ${manageMode ? '✓ 完成整理' : '⚙ 整理科目'}
              </button>
            </div>
          </div>
          ${
            manageMode
              ? `
                <div class="home-manage-banner">
                  <span>整理模式：可一鍵<strong>封存整科</strong>或<strong>封存單元</strong>（保留作答進度、隨時可復原）。如需永久刪除請前往已封存分頁。</span>
                  <button class="btn btn-secondary btn-sm" data-action="go-bank-archived" type="button">前往已封存（${archivedCountTotal}）→</button>
                </div>
              `
              : `
                <div class="pill-list" style="margin-bottom:4px;">
                  <button class="pill ${selectedSubjectSet.size === 0 ? 'active' : ''}" data-action="clear-subject-filter" type="button" aria-pressed="${selectedSubjectSet.size === 0}">
                    全部科目 <span class="pill-count">${stats.total}</span>
                  </button>
                </div>
              `
          }
          <div class="subject-card-grid">
            ${hierarchy
              .map((g) => {
                const pickedCount = g.allSubjects.filter((s) => selectedSubjectSet.has(s)).length;
                const isFull = pickedCount > 0 && pickedCount === g.allSubjects.length;
                const isPartial = pickedCount > 0 && pickedCount < g.allSubjects.length;
                const cls = isFull ? 'active' : isPartial ? 'is-partial' : '';
                const unitTag = isPartial ? `（已選 ${pickedCount}/${g.allSubjects.length} 單元）` : '';
                if (manageMode) {
                  return `
                    <div class="subject-card is-manage-card">
                      <div class="subject-card-top">
                        <span class="subject-card-name">${escapeHtml(g.group)}</span>
                        <button class="btn-archive-inline" data-action="home-archive-group" data-group="${escapeHtml(g.group)}" type="button">
                          封存整科（${g.count} 題）
                        </button>
                      </div>
                      <div class="subject-card-srs">
                        <span>共 ${g.allSubjects.length} 個範圍</span>
                        <span aria-hidden="true">·</span>
                        <span>到期 <strong>${g.dueReview}</strong> / 新 <strong>${g.newCount}</strong> / 掌 <strong>${g.mastered}</strong></span>
                      </div>
                    </div>
                  `;
                }
                return `
                  <button class="subject-card ${cls}" data-action="toggle-subject-group" data-val="${escapeHtml(g.group)}" type="button" aria-pressed="${isFull || isPartial}">
                    <div class="subject-card-top">
                      <span class="subject-card-name">${isFull ? '✓ ' : ''}${escapeHtml(g.group)}${unitTag}</span>
                      <span class="subject-card-total">${g.count} 題</span>
                    </div>
                    <div class="subject-card-srs">
                      <span>今日到期 <strong>${g.dueReview}</strong></span>
                      <span aria-hidden="true">/</span>
                      <span>新題 <strong>${g.newCount}</strong></span>
                      <span aria-hidden="true">/</span>
                      <span>已掌握 <strong>${g.mastered}</strong></span>
                    </div>
                  </button>
                `;
              })
              .join('')}
          </div>
        </div>

        ${unitRowHtml}

        <div class="filter-group">
          <span class="filter-label">題型（可複選）</span>
          <div class="pill-list">
            <button class="pill ${selectedTypeSet.size === 0 ? 'active' : ''}" data-action="toggle-type-filter" data-val="all" type="button" aria-pressed="${selectedTypeSet.size === 0}">
              全部 <span class="pill-count">${typeCounts.all}</span>
            </button>
            ${['mcq', 'qa', 'fill', 'match']
              .map((t) => {
                const isSel = selectedTypeSet.has(t);
                return `
                  <button class="pill ${isSel ? 'active' : ''}" data-action="toggle-type-filter" data-val="${t}" type="button" aria-pressed="${isSel}">
                    ${isSel ? '✓ ' : ''}${TYPE_LABELS[t]} <span class="pill-count">${typeCounts[t]}</span>
                  </button>
                `;
              })
              .join('')}
          </div>
        </div>

        <div class="filter-group">
          <span class="filter-label">本輪題數</span>
          <div class="pill-list">
            ${[10, 20, 0]
              .map((n) => {
                const label = n === 0 ? '全部符合題目' : `${n} 題`;
                return `
                  <button class="pill ${homeFilters.limit === n ? 'active' : ''}" data-action="home-filter" data-key="limit" data-val="${n}" type="button">
                    ${label}
                  </button>
                `;
              })
              .join('')}
          </div>
        </div>

        <div style="padding-top:4px;">
          <button id="start-quiz-btn" class="btn btn-primary btn-block" data-action="start-quiz" type="button" ${matched.length === 0 ? 'disabled' : ''}>
            ${startBtnLabel}
          </button>
        </div>
      </section>
    </div>
  `;
}

/* ============================================================
   2. QUIZ VIEW (MCQ / QA / FILL / MATCH + SUMMARY)
   ============================================================ */
function renderThreeFeedbackButtons(isRetry, store, prevProgress, suggestedOutcome = null) {
  const nextDays = previewNextSolidIntervalDays(prevProgress, {
    isRetry,
    srsIntervals: store.settings.srsIntervals
  });
  const solidSub = isRetry
    ? '本輪確認（不重複拉長）'
    : `連對 +1・${formatIntervalLabel(nextDays)}複習`;
  const fuzzySub =
    store.settings.fuzzyDelayMode === '1d'
      ? '維持連對・本輪重出／隔天複習'
      : '維持連對・本輪重出／10分鐘後';

  return `
    <div class="feedback-grid-3">
      <button class="fb-btn fb-solid ${suggestedOutcome === 'solid' ? 'is-suggested' : ''}" data-action="quiz-feedback" data-outcome="solid" type="button">
        <strong>穩穩答對</strong>
        <span>${solidSub}</span>
      </button>
      <button class="fb-btn fb-fuzzy ${suggestedOutcome === 'fuzzy' ? 'is-suggested' : ''}" data-action="quiz-feedback" data-outcome="fuzzy" type="button">
        <strong>答對但不熟</strong>
        <span>${fuzzySub}</span>
      </button>
      <button class="fb-btn fb-wrong ${suggestedOutcome === 'wrong' ? 'is-suggested' : ''}" data-action="quiz-feedback" data-outcome="wrong" type="button">
        <strong>答錯 / 忘了</strong>
        <span>歸零・立即重出</span>
      </button>
    </div>
  `;
}

function renderExplanationAndMnemonic(q) {
  const expTextHtml = q.explanation
    ? `<p class="explanation-text">${escapeHtml(q.explanation)}</p>`
    : '';
  const expImgsHtml = renderImageGallery(q.explanationImages, { title: '解析圖片' });
  const expBlock =
    expTextHtml || expImgsHtml
      ? `<div class="stack-xs"><div class="answer-box-label">解析${expImgsHtml ? '與標註圖' : ''}</div>${expTextHtml}${expImgsHtml}</div>`
      : '';
  const mnHtml = q.mnemonic
    ? `<div class="mnemonic-box"><strong>記憶口訣：</strong>${escapeHtml(q.mnemonic)}</div>`
    : '';
  return `${expBlock}${mnHtml}`;
}

function renderMalformedQuestionBody(q, cardState, { missingLabel, missingField, flagReason }) {
  const stemImgsHtml = renderImageGallery(q.images, { title: '題幹圖片' });
  const revealed = Boolean(cardState?.revealed);
  const answerSummary = q.answer
    ? `<div class="answer-box"><div class="answer-box-label">記錄中的答案</div>${escapeHtml(q.answer)}</div>`
    : '';
  return `
    <p class="quiz-question">${escapeHtml(q.question)}</p>
    ${stemImgsHtml}
    <div class="malformed-card stack-sm" role="alert">
      <div class="malformed-title">⚠️ 題目資料異常：缺少${escapeHtml(missingLabel)}</div>
      <p class="malformed-desc">
        此題（<code>${escapeHtml(q.id)}</code>）的 <code>${escapeHtml(missingField)}</code> 欄位目前為空，無法正常作答。請從「題庫管理」重新匯入完整 JSON 題庫，或於新版同步後由完整裝置自動修復（同 ID 匯入會保留原本作答進度）。
      </p>
      <div class="btn-row">
        ${
          !revealed
            ? `<button class="btn btn-secondary btn-sm" data-action="malformed-reveal" type="button">查看答案與解析</button>`
            : ''
        }
        <button class="btn btn-primary btn-sm" data-action="malformed-flag-skip" data-id="${escapeHtml(q.id)}" data-reason="${escapeHtml(flagReason)}" type="button">
          ⚑ 標記待修並跳下一題
        </button>
        <button class="btn btn-ghost btn-sm" data-action="malformed-skip" type="button">略過此題</button>
      </div>
    </div>
    ${
      revealed
        ? `
          <div class="reveal-panel">
            ${answerSummary}
            ${renderExplanationAndMnemonic(q)}
            <div style="margin-top:8px;">
              <button class="btn btn-primary btn-block" data-action="malformed-skip" type="button">下一題 →</button>
            </div>
          </div>
        `
        : ''
    }
  `;
}

function renderMcqBody(q, cardState, isRetry, store) {
  if (!Array.isArray(q.options) || q.options.length < 2) {
    return renderMalformedQuestionBody(q, cardState, {
      missingLabel: '選項列表（options）',
      missingField: 'options',
      flagReason: '缺選項（options 為空）'
    });
  }
  const isMulti = isMultiSelectMcq(q);
  const stemImgsHtml = renderImageGallery(q.images, { title: '題幹圖片' });

  if (isMulti) {
    const { revealed, selectedIndices = [], mcqMultiResult, preProgress } = cardState;
    const selectedSet = new Set(selectedIndices);
    const targetKeys = parseMcqAnswerKeys(q.answer);
    const showCount = Boolean(store.settings.showMultiSelectCount);
    const optionStates = mcqMultiResult?.optionStates || [];

    const toolbarHtml = !revealed
      ? `
        <div class="mcq-multi-toolbar">
          <span>可複選${showCount ? ` · 應選 <strong>${targetKeys.length}</strong> 項` : ''}（已選 <strong>${selectedSet.size}</strong> 項）</span>
          <button class="btn btn-ghost btn-sm" data-action="mcq-multi-clear" type="button" ${selectedSet.size === 0 ? 'disabled' : ''}>清除重選</button>
        </div>
      `
      : '';

    const optsHtml = (q.options || [])
      .map((opt, idx) => {
        const key = extractOptionKey(opt, idx);
        const label = stripOptionPrefix(opt);
        const isChecked = selectedSet.has(idx);
        let cls = 'mcq-opt mcq-opt-multi';
        let checkMark = isChecked ? '✓' : '';
        let stateTag = '';

        if (!revealed) {
          if (isChecked) cls += ' is-checked';
        } else {
          const st = optionStates[idx] || 'neutral';
          if (st === 'correct') {
            cls += ' is-correct';
            checkMark = '✓';
            stateTag = '<span class="mcq-state-tag ok">選對</span>';
          } else if (st === 'missed') {
            cls += ' is-missed';
            checkMark = '!';
            stateTag = '<span class="mcq-state-tag warn">漏選</span>';
          } else if (st === 'wrong') {
            cls += ' is-wrong';
            checkMark = '✕';
            stateTag = '<span class="mcq-state-tag err">誤選</span>';
          } else {
            cls += ' is-dim';
            checkMark = '';
          }
        }

        return `
          <button class="${cls}" data-action="mcq-multi-toggle" data-index="${idx}" type="button" aria-pressed="${isChecked}" ${revealed ? 'disabled' : ''}>
            <span class="mcq-checkbox ${isChecked ? 'is-checked' : ''}" aria-hidden="true">${checkMark}</span>
            <span class="mcq-key">${escapeHtml(key)}</span>
            <span class="mcq-opt-text">${escapeHtml(label)}</span>
            ${stateTag}
          </button>
        `;
      })
      .join('');

    let footerHtml = '';
    if (!revealed) {
      footerHtml = `
        <div style="margin-top:14px;">
          <button class="btn btn-primary btn-block" data-action="mcq-multi-submit" type="button" ${selectedSet.size === 0 ? 'disabled' : ''}>
            ${selectedSet.size > 0 ? `確認送出（已選 ${selectedSet.size} 項）` : '請先勾選選項後確認送出'}
          </button>
        </div>
        <div class="kbd-hint">鍵盤捷徑：按 A–F 或 1–6 勾選／取消，Enter 確認送出</div>
      `;
    } else if (mcqMultiResult) {
      const { isCorrect, isPartial, chosenAnswer, targetAnswer, correctCount, missedCount, wrongCount } = mcqMultiResult;
      if (isCorrect) {
        footerHtml = `
          <div class="reveal-panel">
            <div class="result-banner ok">
              <span>✓ 全部選對！正確答案：${escapeHtml(targetAnswer)}</span>
              <span style="font-weight:500;font-size:13px;">請評估熟悉度</span>
            </div>
            ${renderExplanationAndMnemonic(q)}
            ${renderThreeFeedbackButtons(isRetry, store, preProgress)}
          </div>
        `;
      } else {
        const fuzzySub =
          store.settings.fuzzyDelayMode === '1d'
            ? '維持連對・入錯題本・隔天複習'
            : '維持連對・入錯題本・10分鐘後重出';
        const breakdown = [
          correctCount > 0 ? `選對 ${correctCount} 項` : '',
          missedCount > 0 ? `漏選 ${missedCount} 項` : '',
          wrongCount > 0 ? `誤選 ${wrongCount} 項` : ''
        ]
          .filter(Boolean)
          .join('・');
        const bannerCls = isPartial ? 'warn' : 'err';
        const bannerMain = isPartial
          ? `△ 部分答對（${breakdown}）｜正解：${escapeHtml(targetAnswer)}`
          : `✗ 答錯了！正確答案：${escapeHtml(targetAnswer)}（你的作答：${escapeHtml(chosenAnswer || '無')}）`;
        const suggestFuzzy = isPartial && wrongCount === 0;

        footerHtml = `
          <div class="reveal-panel">
            <div class="result-banner ${bannerCls}">
              <span>${bannerMain}</span>
              <span style="font-weight:500;font-size:13px;">已引導進入錯題本與遺忘曲線重排</span>
            </div>
            ${renderExplanationAndMnemonic(q)}
            <div class="feedback-grid-2">
              <button class="fb-btn fb-fuzzy ${suggestFuzzy ? 'is-suggested' : ''}" data-action="mcq-wrong-to-fuzzy" type="button">
                <strong>答對但不熟${suggestFuzzy ? '（建議）' : ''}</strong>
                <span>${fuzzySub}</span>
              </button>
              <button class="fb-btn ${suggestFuzzy ? 'fb-wrong' : 'fb-next-wrong is-suggested'}" data-action="mcq-wrong-next" type="button">
                <strong>答錯 / 忘了</strong>
                <span>連對歸零・入錯題本・本輪重出</span>
              </button>
            </div>
          </div>
        `;
      }
    }

    return `
      <p class="quiz-question">${escapeHtml(q.question)}</p>
      ${stemImgsHtml}
      ${toolbarHtml}
      <div class="mcq-options">${optsHtml}</div>
      ${footerHtml}
    `;
  }

  // Single-select MCQ
  const { revealed, selectedIndex, mcqIsCorrect, mcqCorrectIndex, preProgress } = cardState;
  const optsHtml = (q.options || [])
    .map((opt, idx) => {
      const key = extractOptionKey(opt, idx);
      const label = stripOptionPrefix(opt);
      let cls = 'mcq-opt';
      if (revealed) {
        if (idx === mcqCorrectIndex) cls += ' is-correct';
        else if (idx === selectedIndex && !mcqIsCorrect) cls += ' is-wrong';
        else cls += ' is-dim';
      }
      return `
        <button class="${cls}" data-action="mcq-select" data-index="${idx}" type="button" ${revealed ? 'disabled' : ''}>
          <span class="mcq-key">${escapeHtml(key)}</span>
          <span class="mcq-opt-text">${escapeHtml(label)}</span>
        </button>
      `;
    })
    .join('');

  let revealHtml = '';
  if (revealed) {
    if (mcqIsCorrect) {
      revealHtml = `
        <div class="reveal-panel">
          <div class="result-banner ok">
            <span>✓ 答對了！正確答案：${escapeHtml(q.answer)}</span>
            <span style="font-weight:500;font-size:13px;">請評估熟悉度</span>
          </div>
          ${renderExplanationAndMnemonic(q)}
          ${renderThreeFeedbackButtons(isRetry, store, preProgress)}
        </div>
      `;
    } else {
      const fuzzySub =
        store.settings.fuzzyDelayMode === '1d'
          ? '保留原連對・隔天複習'
          : '保留原連對・10分鐘後重出';
      revealHtml = `
        <div class="reveal-panel">
          <div class="result-banner err">
            <span>✗ 答錯了！正確答案：${escapeHtml(q.answer)}</span>
            <span style="font-weight:500;font-size:13px;">已預設記為答錯（歸零・重設間隔）</span>
          </div>
          ${renderExplanationAndMnemonic(q)}
          <div class="feedback-grid-2">
            <button class="fb-btn fb-next-wrong" data-action="mcq-wrong-next" type="button">
              <strong>下一題</strong>
              <span>已記為答錯・本輪重出</span>
            </button>
            <button class="fb-btn fb-fuzzy" data-action="mcq-wrong-to-fuzzy" type="button">
              <strong>答對但不熟</strong>
              <span>${fuzzySub}</span>
            </button>
          </div>
        </div>
      `;
    }
  }

  return `
    <p class="quiz-question">${escapeHtml(q.question)}</p>
    ${stemImgsHtml}
    <div class="mcq-options">${optsHtml}</div>
    ${revealHtml}
    ${!revealed ? '<div class="kbd-hint">鍵盤捷徑：按 A–D 或 1–4 直接作答</div>' : ''}
  `;
}

function renderQaBody(q, cardState, isRetry, store) {
  const { revealed, preProgress } = cardState;
  const stemImgsHtml = renderImageGallery(q.images, { title: '題幹圖片' });
  if (!revealed) {
    return `
      <p class="quiz-question">${escapeHtml(q.question)}</p>
      ${stemImgsHtml}
      <button class="btn btn-primary btn-block" data-action="qa-reveal" type="button">顯示答案</button>
      <div class="kbd-hint">鍵盤捷徑：按空白鍵顯示答案</div>
    `;
  }
  return `
    <p class="quiz-question">${escapeHtml(q.question)}</p>
    ${stemImgsHtml}
    <div class="reveal-panel" style="margin-top:0;padding-top:0;border-top:none;">
      <div class="answer-box">
        <div class="answer-box-label">參考答案</div>
        ${escapeHtml(q.answer)}
      </div>
      ${renderExplanationAndMnemonic(q)}
      ${renderThreeFeedbackButtons(isRetry, store, preProgress)}
    </div>
  `;
}

function renderFillBody(q, cardState, isRetry, store) {
  const blanks = q.blanks || [];
  if (blanks.length < 1) {
    return renderMalformedQuestionBody(q, cardState, {
      missingLabel: '填空標準答案（blanks）',
      missingField: 'blanks',
      flagReason: '缺填空答案（blanks 為空）'
    });
  }
  const values = cardState.fillValues || blanks.map(() => '');
  const revealed = cardState.revealed;
  const parts = splitFillStem(q.question);
  const stemImgsHtml = renderImageGallery(q.images, { title: '題幹圖片' });

  let stemHtml = '';
  parts.forEach((part, idx) => {
    stemHtml += `<span>${escapeHtml(part)}</span>`;
    if (idx < parts.length - 1) {
      const expected = blanks[idx] ?? '';
      const typed = (values[idx] || '').trim();
      if (!revealed) {
        const display = typed ? `${idx + 1}. ${typed}` : `［ ${idx + 1} ］`;
        stemHtml += `<span class="fill-stem-blank ${typed ? 'has-text' : ''}" data-stem-blank="${idx}">${escapeHtml(display)}</span>`;
      } else {
        const ok = isFillBlankMatch(typed, expected);
        stemHtml += `<span class="fill-stem-blank ${ok ? 'is-ok' : 'is-hint'}">${idx + 1}. ${escapeHtml(expected)}</span>`;
      }
    }
  });

  const inputsHtml = blanks
    .map((expected, idx) => {
      const val = values[idx] || '';
      let cls = 'fill-input';
      let badge = '';
      if (revealed) {
        if (val.trim()) {
          const ok = isFillBlankMatch(val, expected);
          cls += ok ? ' is-ok' : ' is-hint';
          badge = ok
            ? '<span style="color:var(--ok-text);font-weight:600;">✓ 完全相符</span>'
            : '<span style="color:var(--warn-text);font-weight:600;">請依語義比對</span>';
        } else {
          badge = '<span style="color:var(--muted);">未填寫（默背）</span>';
        }
      }
      return `
        <div class="fill-row">
          <div class="fill-row-header">
            <label for="fill-input-${idx}">空格 ${idx + 1}</label>
            ${badge}
          </div>
          <input
            id="fill-input-${idx}"
            class="${cls}"
            type="text"
            autocomplete="off"
            data-fill-index="${idx}"
            value="${escapeHtml(val)}"
            placeholder="輸入第 ${idx + 1} 格答案…"
            ${revealed ? 'disabled' : ''}
          />
        </div>
      `;
    })
    .join('');

  if (!revealed) {
    return `
      <div class="quiz-question">${stemHtml}</div>
      ${stemImgsHtml}
      <div class="fill-inputs">${inputsHtml}</div>
      <div class="btn-row">
        <button class="btn btn-primary" data-action="fill-check" type="button">檢查答案</button>
        <button class="btn btn-secondary" data-action="fill-reveal" type="button">免打字・直接看答案</button>
      </div>
    `;
  }

  const allTypedMatch = blanks.length > 0 && blanks.every((b, idx) => isFillBlankMatch(values[idx], b));
  const anyTyped = values.some((v) => String(v || '').trim().length > 0);
  const bannerClass = allTypedMatch ? 'ok' : 'warn';
  const bannerText = allTypedMatch
    ? '✓ 全部空格皆完全相符！'
    : anyTyped
      ? '已展開標準答案，請依「語義相符」原則自行判定'
      : '默背模式：已展開標準答案，請依記憶熟練度自判';

  const stdSummary = blanks.map((b, i) => `(${i + 1}) ${escapeHtml(b)}`).join('　');

  return `
    <div class="quiz-question">${stemHtml}</div>
    ${stemImgsHtml}
    <div class="fill-inputs">${inputsHtml}</div>
    <div class="reveal-panel">
      <div class="result-banner ${bannerClass}">
        <span>${bannerText}</span>
      </div>
      <div class="answer-box">
        <div class="answer-box-label">標準答案</div>
        ${stdSummary}
      </div>
      ${renderExplanationAndMnemonic(q)}
      ${renderThreeFeedbackButtons(isRetry, store, cardState.preProgress)}
    </div>
  `;
}

function renderMatchBody(q, cardState, isRetry, store) {
  const pairs = q.pairs || [];
  if (pairs.length < 2) {
    return renderMalformedQuestionBody(q, cardState, {
      missingLabel: '配對項目（pairs）',
      missingField: 'pairs',
      flagReason: '缺配對項目（pairs 為空）'
    });
  }
  const rightOrder = cardState.matchRightOrder || pairs.map((_, i) => i);
  const userMatches = cardState.matchPairs || {}; // leftIdx -> rightIdx
  const selected = cardState.matchSelected; // { side: 'L'|'R', idx: number } | null
  const revealed = cardState.revealed;
  const skippedReveal = cardState.matchSkipped;
  const stemImgsHtml = renderImageGallery(q.images, { title: '題幹圖片' });

  const matchedLeftKeys = Object.keys(userMatches).map(Number).sort((a, b) => a - b);
  const getSlot = (leftIdx) => matchedLeftKeys.indexOf(leftIdx);
  const findLeftForRight = (rightIdx) => {
    for (const [l, r] of Object.entries(userMatches)) {
      if (Number(r) === rightIdx) return Number(l);
    }
    return null;
  };

  const leftColHtml = pairs
    .map((p, lIdx) => {
      let cls = 'match-item';
      let badge = '';
      if (revealed) {
        if (!skippedReveal) {
          const ok = userMatches[lIdx] === lIdx;
          cls += ok ? ' is-ok' : ' is-wrong';
          badge = ok ? '✓' : '✗';
        } else {
          badge = CIRCLED_NUMS[lIdx] || String(lIdx + 1);
          cls += ` pair-${lIdx % 6}`;
        }
      } else if (userMatches[lIdx] !== undefined) {
        const slot = getSlot(lIdx);
        cls += ` pair-${slot % 6}`;
        badge = CIRCLED_NUMS[slot] || String(slot + 1);
      } else if (selected && selected.side === 'L' && selected.idx === lIdx) {
        cls += ' is-selected';
      }
      return `
        <button class="${cls}" data-action="match-tap" data-side="L" data-index="${lIdx}" type="button" ${revealed ? 'disabled' : ''}>
          <span>${escapeHtml(p.left)}</span>
          <span class="match-badge">${badge}</span>
        </button>
      `;
    })
    .join('');

  const rightColHtml = rightOrder
    .map((rIdx) => {
      const p = pairs[rIdx];
      const pairedLeft = findLeftForRight(rIdx);
      let cls = 'match-item';
      let badge = '';
      if (revealed) {
        if (!skippedReveal) {
          const ok = pairedLeft === rIdx;
          cls += ok ? ' is-ok' : ' is-wrong';
          badge = ok ? '✓' : '✗';
        } else {
          badge = CIRCLED_NUMS[rIdx] || String(rIdx + 1);
          cls += ` pair-${rIdx % 6}`;
        }
      } else if (pairedLeft !== null) {
        const slot = getSlot(pairedLeft);
        cls += ` pair-${slot % 6}`;
        badge = CIRCLED_NUMS[slot] || String(slot + 1);
      } else if (selected && selected.side === 'R' && selected.idx === rIdx) {
        cls += ' is-selected';
      }
      return `
        <button class="${cls}" data-action="match-tap" data-side="R" data-index="${rIdx}" type="button" ${revealed ? 'disabled' : ''}>
          <span>${escapeHtml(p.right)}</span>
          <span class="match-badge">${badge}</span>
        </button>
      `;
    })
    .join('');

  const pairedCount = matchedLeftKeys.length;
  const allPaired = pairedCount === pairs.length;

  const toolbarHtml = !revealed
    ? `
      <div class="match-toolbar">
        <span>點左再點右（或先右後左）配對：已配 ${pairedCount} / ${pairs.length} 組</span>
        <button class="btn btn-ghost btn-sm" data-action="match-reset" type="button" ${pairedCount === 0 ? 'disabled' : ''}>全部重配</button>
      </div>
    `
    : '';

  if (!revealed) {
    return `
      <p class="quiz-question">${escapeHtml(q.question)}</p>
      ${stemImgsHtml}
      ${toolbarHtml}
      <div class="match-grid">
        <div class="match-col">${leftColHtml}</div>
        <div class="match-col">${rightColHtml}</div>
      </div>
      <div class="btn-row">
        <button class="btn btn-primary" data-action="match-submit" type="button" ${allPaired ? '' : 'disabled'}>送出檢查</button>
        <button class="btn btn-secondary" data-action="match-reveal" type="button">免操作・直接看答案</button>
      </div>
    `;
  }

  const correctCount = pairs.filter((_, idx) => userMatches[idx] === idx).length;
  const allCorrect = !skippedReveal && correctCount === pairs.length;
  const bannerCls = skippedReveal ? 'warn' : allCorrect ? 'ok' : 'err';
  const bannerText = skippedReveal
    ? '默背模式：已顯示標準配對答案（相同編號為一組）'
    : allCorrect
      ? `✓ 全部 ${pairs.length} 組配對完全正確！`
      : `配對結果：${correctCount} / ${pairs.length} 組正確（紅框為配錯項目）`;

  const correctMappingHtml = pairs
    .map((p, idx) => `<li><strong>${CIRCLED_NUMS[idx] || idx + 1}</strong> ${escapeHtml(p.left)} → ${escapeHtml(p.right)}</li>`)
    .join('');

  const suggestedOutcome = !skippedReveal && !allCorrect ? 'wrong' : null;

  return `
    <p class="quiz-question">${escapeHtml(q.question)}</p>
    ${stemImgsHtml}
    <div class="match-grid">
      <div class="match-col">${leftColHtml}</div>
      <div class="match-col">${rightColHtml}</div>
    </div>
    <div class="reveal-panel">
      <div class="result-banner ${bannerCls}">
        <span>${bannerText}</span>
      </div>
      <div class="answer-box">
        <div class="answer-box-label">正確配對對照</div>
        <ul class="match-answer-list">${correctMappingHtml}</ul>
      </div>
      ${renderExplanationAndMnemonic(q)}
      ${renderThreeFeedbackButtons(isRetry, store, cardState.preProgress, suggestedOutcome)}
    </div>
  `;
}

function renderFlagDialog(q, session) {
  if (!session.flagDialogOpen) return '';
  const quickReasons = ['題幹截斷', '缺選項', '答案疑義', '解析有誤', '格式異常'];
  const currentVal = session.flagReasonDraft ?? q.flagReason ?? '';
  return `
    <div class="modal-backdrop" data-action="close-flag-dialog">
      <div class="modal-card stack-sm" data-stop-propagation="true" role="dialog" aria-modal="true" aria-label="標記待修題目">
        <div class="modal-header">
          <strong>標記待修（${escapeHtml(q.id)}）</strong>
          <button class="btn-icon" data-action="close-flag-dialog" type="button" aria-label="關閉">✕</button>
        </div>
        <p class="helper-text">標記後可於「題庫管理 → 待修清單」集中匯出 JSON 或複製文字修正。</p>
        <div class="pill-list">
          ${quickReasons
            .map(
              (r) =>
                `<button class="pill pill-sm" data-action="pick-flag-reason" data-val="${escapeHtml(r)}" type="button">${escapeHtml(r)}</button>`
            )
            .join('')}
        </div>
        <div class="field">
          <label for="flag-reason-input">簡短原因（選填）</label>
          <input id="flag-reason-input" class="input" type="text" value="${escapeHtml(currentVal)}" placeholder="例如：題幹截斷、缺選項、答案有疑義…" />
        </div>
        <div class="btn-row">
          <button class="btn btn-primary btn-sm" data-action="save-flag-question" data-id="${escapeHtml(q.id)}" type="button">儲存待修標記</button>
          ${
            q.flagged
              ? `<button class="btn btn-secondary btn-sm" data-action="unflag-current-question" data-id="${escapeHtml(q.id)}" type="button">取消待修標記</button>`
              : ''
          }
          <button class="btn btn-ghost btn-sm" data-action="close-flag-dialog" type="button">關閉</button>
        </div>
      </div>
    </div>
  `;
}

export function renderQuizView(store, session) {
  if (session.finished) {
    const s = session.summary;
    const remainingStats = computeOverallStats(store.getActiveQuestions(), store.progress);
    return `
      <div class="card stack-md" style="text-align:center;padding:28px 20px;">
        <div class="empty-hero-icon" style="margin-bottom:4px;" aria-hidden="true">✓</div>
        <h2 style="margin:0;">本輪刷題完成！</h2>
        <p class="helper-text">作答進度與遺忘曲線排程已儲存至本機${store.settings.gasUrl ? '，並自動背景同步至 Google Sheets' : ''}。</p>
        <div class="stats-grid" style="grid-template-columns:repeat(4,1fr);">
          <div class="stat-box">
            <div class="stat-num ok">${s.solid}</div>
            <div class="stat-label">穩穩答對</div>
          </div>
          <div class="stat-box">
            <div class="stat-num warn">${s.fuzzy}</div>
            <div class="stat-label">不熟</div>
          </div>
          <div class="stat-box">
            <div class="stat-num err">${s.wrong}</div>
            <div class="stat-label">答錯</div>
          </div>
          <div class="stat-box">
            <div class="stat-num ok">${s.newlyMastered}</div>
            <div class="stat-label">新掌握</div>
          </div>
        </div>
        <div class="card-soft" style="font-size:13px;color:var(--text-secondary);">
          今日剩餘到期 <strong>${remainingStats.dueReview}</strong> 題 ／ 新題 <strong>${remainingStats.newCount}</strong> 題 ／ 已掌握 <strong>${remainingStats.mastered}</strong> 題
        </div>
        <div class="btn-row" style="margin-top:6px;">
          <button class="btn btn-primary" data-action="go-tab" data-tab="home" type="button">返回首頁</button>
          <button class="btn btn-secondary" data-action="restart-quiz" type="button">再刷一輪</button>
          <button class="btn btn-secondary" data-action="go-tab" data-tab="mistakes" type="button">前往錯題本</button>
        </div>
      </div>
    `;
  }

  const item = session.queue[session.index];
  const q = store.getQuestion(item.id);
  if (!q) {
    return `<div class="card"><p>找不到此題目。</p><button class="btn btn-primary" data-action="go-tab" data-tab="home" type="button">返回首頁</button></div>`;
  }

  const progress = session.cardState.preProgress || store.getProgress(q.id);
  const target = store.settings.masteryTarget || 2;
  const pct = Math.round(((session.index + 1) / session.queue.length) * 100);
  const retryRemaining = session.queue.slice(session.index).filter((x) => x.isRetry).length;

  let sourceBadge = '';
  if (item.isRetry) {
    sourceBadge = '<span class="tag tag-warn">本輪複習</span>';
  } else if (item.source === 'new') {
    sourceBadge = '<span class="tag">新題</span>';
  } else if (item.source === 'due') {
    sourceBadge = '<span class="tag tag-ok">今日到期</span>';
  } else if (item.source === 'free') {
    sourceBadge = '<span class="tag">自由刷</span>';
  }

  let bodyHtml = '';
  if (q.type === 'mcq') bodyHtml = renderMcqBody(q, session.cardState, item.isRetry, store);
  else if (q.type === 'qa') bodyHtml = renderQaBody(q, session.cardState, item.isRetry, store);
  else if (q.type === 'fill') bodyHtml = renderFillBody(q, session.cardState, item.isRetry, store);
  else if (q.type === 'match') bodyHtml = renderMatchBody(q, session.cardState, item.isRetry, store);

  const menuHtml = session.menuOpen
    ? `
      <div class="card-menu-popover" role="menu">
        <button class="card-menu-item" data-action="open-flag-dialog" type="button" role="menuitem">
          <span>⚑</span>
          <span>${q.flagged ? '編輯待修標記' : '標記待修'}</span>
        </button>
        <button class="card-menu-item is-danger" data-action="archive-current-question" data-id="${escapeHtml(q.id)}" type="button" role="menuitem">
          <span>⊘</span>
          <span>停用／封存此題</span>
        </button>
      </div>
    `
    : '';

  return `
    <div>
      <div class="quiz-header">
        <div class="quiz-header-left">
          <button class="btn btn-ghost btn-sm" data-action="exit-quiz" type="button">← 結束</button>
          <span class="tag">${escapeHtml(q.subject)}</span>
          <span class="tag ${isMultiSelectMcq(q) ? 'tag-multi' : ''}">${escapeHtml(getQuestionTypeLabel(q, { showMultiCount: store.settings.showMultiSelectCount }))}</span>
          ${sourceBadge}
          ${q.flagged ? `<span class="tag tag-warn" title="${escapeHtml(q.flagReason || '已標記待修')}">⚑ 待修</span>` : ''}
        </div>
        <div class="quiz-header-right">
          <span class="streak-dots" title="連對進度 ${progress.streak}/${target}">連對 ${renderStreakDots(progress.streak, target)}</span>
          <span title="${retryRemaining > 0 ? `剩餘排程內含 ${retryRemaining} 題本輪複習` : '本輪進度'}">${String(session.index + 1).padStart(2, '0')} / ${String(session.queue.length).padStart(2, '0')}${retryRemaining > 0 ? ` (+${retryRemaining}複習)` : ''}</span>
          <div class="card-menu-wrap">
            <button class="btn-icon ${session.menuOpen ? 'active' : ''}" data-action="toggle-quiz-menu" type="button" aria-label="題目快捷操作" aria-expanded="${Boolean(session.menuOpen)}" title="標記待修／停用此題">⋯</button>
            ${menuHtml}
          </div>
        </div>
      </div>

      <div class="quiz-progress-thin">
        <div class="quiz-progress-thin-fill" style="width:${pct}%;"></div>
      </div>

      <article class="card quiz-card">
        ${bodyHtml}
      </article>

      ${renderFlagDialog(q, session)}
    </div>
  `;
}

/* ============================================================
   3. MISTAKES VIEW
   ============================================================ */
export function renderMistakesView(store, mistakeState) {
  const active = store.getActiveQuestions();
  const allMistakes = active
    .map((q) => ({ question: q, progress: store.getProgress(q.id) }))
    .filter(({ progress }) => isMistakeQuestion(progress));

  const subjects = Array.from(new Set(allMistakes.map((m) => m.question.subject))).sort();
  const validSelected = (mistakeState.selectedSubjects || []).filter((s) => subjects.includes(s));
  const selectedSet = new Set(validSelected);
  const filtered =
    selectedSet.size === 0
      ? allMistakes
      : allMistakes.filter((m) => selectedSet.has(m.question.subject));

  if (allMistakes.length === 0) {
    return `
      <div class="card empty-hero">
        <div class="empty-hero-icon" aria-hidden="true">✓</div>
        <h2>目前沒有待加強錯題</h2>
        <p>答錯歸零或標記「答對但不熟」的題目會自動收錄在這裡，方便你一鍵複製給 Gemini 做深度觀念補強。</p>
        <button class="btn btn-primary" data-action="go-tab" data-tab="home" type="button">回到首頁刷題</button>
      </div>
    `;
  }

  const listHtml = filtered
    .map(({ question: q, progress: p }) => {
      const expanded = mistakeState.expandedIds.has(q.id);
      const statusTag = p.isWrong && p.streak === 0
        ? '<span class="tag tag-err">答錯歸零</span>'
        : '<span class="tag tag-warn">答對但不熟</span>';
      const imgCount = countQuestionImages(q);
      return `
        <div class="item-card">
          <button class="item-card-summary" data-action="toggle-mistake-item" data-id="${escapeHtml(q.id)}" type="button" aria-expanded="${expanded}">
            <div class="item-card-meta">
              <div class="item-card-tags">
                <span class="tag">${escapeHtml(q.subject)}</span>
                <span class="tag ${isMultiSelectMcq(q) ? 'tag-multi' : ''}">${escapeHtml(getQuestionTypeLabel(q))}</span>
                ${statusTag}
                ${imgCount > 0 ? `<span class="tag tag-img">🖼 ${imgCount} 圖</span>` : ''}
                ${q.flagged ? '<span class="tag tag-warn">⚑ 待修</span>' : ''}
              </div>
              <span style="font-size:12px;color:var(--muted);">${expanded ? '收合 ▲' : '展開 ▼'}</span>
            </div>
            <div class="item-card-q">${escapeHtml(q.question)}</div>
          </button>
          ${
            expanded
              ? `
                <div class="item-card-detail">
                  ${q.images?.length ? `<div class="stack-xs"><div class="detail-sublabel">題幹圖片</div>${renderImageGallery(q.images, { title: '題幹圖片', compact: true })}</div>` : ''}
                  ${renderAnswerDetailBlock(q)}
                  ${q.explanation ? `<div><strong>解析：</strong>${escapeHtml(q.explanation)}</div>` : ''}
                  ${q.explanationImages?.length ? `<div class="stack-xs"><div class="detail-sublabel">解析圖片</div>${renderImageGallery(q.explanationImages, { title: '解析圖片', compact: true })}</div>` : ''}
                  ${q.mnemonic ? `<div class="mnemonic-box"><strong>口訣：</strong>${escapeHtml(q.mnemonic)}</div>` : ''}
                </div>
              `
              : ''
          }
        </div>
      `;
    })
    .join('');

  return `
    <div class="stack-md">
      <section class="card stack-sm">
        <h2 class="section-title" style="margin:0;">錯題本與 Gemini 觀念回流</h2>
        <div class="filter-group">
          <span class="filter-label">依科目／單元篩選（可複選）</span>
          <div class="pill-list">
            <button class="pill ${selectedSet.size === 0 ? 'active' : ''}" data-action="mistake-subject" data-val="all" type="button" aria-pressed="${selectedSet.size === 0}">
              全部錯題 <span class="pill-count">${allMistakes.length}</span>
            </button>
            ${subjects
              .map((subj) => {
                const cnt = allMistakes.filter((m) => m.question.subject === subj).length;
                const isSel = selectedSet.has(subj);
                return `
                  <button class="pill ${isSel ? 'active' : ''}" data-action="mistake-subject" data-val="${escapeHtml(subj)}" type="button" aria-pressed="${isSel}">
                    ${isSel ? '✓ ' : ''}${escapeHtml(subj)} <span class="pill-count">${cnt}</span>
                  </button>
                `;
              })
              .join('')}
          </div>
        </div>

        <label class="checkbox-row">
          <input type="checkbox" id="gemini-prompt-toggle" ${store.settings.includeGeminiPrompt ? 'checked' : ''} />
          <span>複製時附帶「Gemini 觀念補強提示詞」前綴</span>
        </label>

        <div class="btn-row">
          <button class="btn btn-primary" data-action="copy-mistakes-md" type="button">
            一鍵複製錯題（Markdown，共 ${filtered.length} 題）
          </button>
          <button class="btn btn-secondary" data-action="practice-mistakes" type="button">
            立即重刷這 ${filtered.length} 題
          </button>
        </div>
      </section>

      <section class="stack-sm" aria-label="錯題清單">
        ${listHtml}
      </section>
    </div>
  `;
}

/* ============================================================
   4. BANK & IMPORT VIEW
   ============================================================ */
function renderImportSummaryMetrics(r) {
  return `
    <div class="import-summary-grid">
      <div class="stat-box">
        <div class="stat-num ok">${r.added || 0}</div>
        <div class="stat-label">新增</div>
      </div>
      <div class="stat-box">
        <div class="stat-num">${r.updated || 0}</div>
        <div class="stat-label">更新</div>
      </div>
      <div class="stat-box">
        <div class="stat-num ${(r.archived || 0) > 0 ? 'err' : ''}">${r.archived || 0}</div>
        <div class="stat-label">移除／封存</div>
      </div>
      <div class="stat-box">
        <div class="stat-num ${(r.skipped || 0) > 0 ? 'warn' : ''}">${r.skipped || 0}</div>
        <div class="stat-label">略過</div>
      </div>
    </div>
  `;
}

function renderImportSkippedDetails(r, isPreview = false) {
  const errors = r.errors || [];
  const warnings = r.warnings || [];
  const hasReportItems = errors.length > 0 || warnings.length > 0;
  if (!hasReportItems) return '';

  const errorListHtml =
    errors.length > 0
      ? `
        <details class="import-details" ${isPreview ? 'open' : ''}>
          <summary>略過明細（格式錯誤 ${errors.length} 題）</summary>
          <ul class="import-detail-list">
            ${errors
              .map((err) => {
                const msg = typeof err === 'string' ? err : err.message;
                const snippet = typeof err === 'object' && err.question ? ` — ${truncateText(err.question, 42)}` : '';
                return `<li>${escapeHtml(msg)}${escapeHtml(snippet)}</li>`;
              })
              .join('')}
          </ul>
        </details>
      `
      : '';

  const warningListHtml =
    warnings.length > 0
      ? `
        <div class="warning-box stack-xs">
          <div class="warning-box-header">
            <strong>⚠ 品質防呆黃燈警告（${warnings.length} 題）</strong>
            ${
              isPreview
                ? `
                  <label class="checkbox-row" style="font-size:13px;">
                    <input type="checkbox" id="import-skip-warned-toggle" ${r.skipWarned ? 'checked' : ''} />
                    <span>略過這 ${warnings.length} 題（不勾則繼續匯入）</span>
                  </label>
                `
                : `<span class="tag tag-warn">${r.skipWarned ? '已略過警告題目' : '已繼續匯入'}</span>`
            }
          </div>
          <details class="import-details" ${isPreview ? 'open' : ''}>
            <summary>檢視黃燈警告明細（${warnings.length} 題）</summary>
            <ul class="import-detail-list">
              ${warnings
                .map(
                  (w) =>
                    `<li><strong>${escapeHtml(w.id)}</strong>（${escapeHtml(w.subject)}）：${escapeHtml(
                      (w.reasons || []).join('；')
                    )}<div class="import-stem-preview">${escapeHtml(truncateText(w.question, 60))}</div></li>`
                )
                .join('')}
            </ul>
          </details>
        </div>
      `
      : '';

  return `
    ${warningListHtml}
    ${errorListHtml}
    <div style="display:flex;justify-content:flex-end;">
      <button class="btn btn-secondary btn-sm" data-action="copy-import-error-report" data-source="${isPreview ? 'preview' : 'result'}" type="button">
        一鍵複製錯誤報告
      </button>
    </div>
  `;
}

function renderImportPreviewCard(preview, bankState) {
  if (!preview) return '';
  if (!preview.ok) {
    return `<div class="result-banner err">${escapeHtml(preview.error)}</div>`;
  }

  const scopeLabels =
    preview.syncScopeMode === 'prefix'
      ? preview.prefixGroups.map((g) => `${g}-*`)
      : preview.exactSubjects;

  const archivePreviewHtml =
    preview.syncSubject
      ? `
        <div class="archive-preview-box stack-xs">
          <div style="font-size:13.5px;font-weight:600;color:${preview.archived > 0 ? 'var(--err-text)' : 'var(--text-secondary)'};">
            完整同步科目範圍：${escapeHtml(scopeLabels.join('、') || '無')}
            ${preview.archived > 0 ? `（將封存移除 ${preview.archived} 題舊 ID）` : '（無多餘舊 ID 需要移除）'}
          </div>
          ${
            preview.toArchive.length > 0
              ? `
                <details class="import-details" open>
                  <summary>預覽將被移除／封存的舊題（${preview.toArchive.length} 題）</summary>
                  <ul class="import-detail-list">
                    ${preview.toArchive
                      .slice(0, 60)
                      .map(
                        (q) =>
                          `<li><code>${escapeHtml(q.id)}</code> [${escapeHtml(q.subject)}] ${escapeHtml(
                            truncateText(q.question, 55)
                          )}</li>`
                      )
                      .join('')}
                    ${
                      preview.toArchive.length > 60
                        ? `<li>…其餘 ${preview.toArchive.length - 60} 題將一併封存</li>`
                        : ''
                    }
                  </ul>
                </details>
              `
              : ''
          }
        </div>
      `
      : '';

  const totalActionCount = preview.added + preview.updated + preview.archived;
  const imgStatsBadge =
    preview.withImagesCount > 0
      ? `<div class="import-img-stat">🖼 本次含圖 <strong>${preview.withImagesCount}</strong> 題（題幹圖 ${preview.stemImageCount} 張・解析圖 ${preview.explanationImageCount} 張，Drive 連結將自動轉為直連）</div>`
      : '';

  return `
    <div class="card-soft import-preview-card stack-sm" aria-label="匯入前差異預覽">
      <div class="import-preview-header">
        <strong>匯入前差異預覽${bankState.previewFileName ? `（${escapeHtml(bankState.previewFileName)}）` : ''}</strong>
        <span class="helper-text" style="font-size:12px;">同 ID 既有題目的答題進度與 nextReviewAt 將完整保留</span>
      </div>

      ${renderImportSummaryMetrics(preview)}
      ${imgStatsBadge}
      ${archivePreviewHtml}
      ${renderImportSkippedDetails(preview, true)}

      <div class="btn-row" style="padding-top:4px;">
        <button class="btn btn-primary" data-action="confirm-import-json" type="button" ${totalActionCount === 0 ? 'disabled' : ''}>
          確認匯入（寫入 ${preview.added + preview.updated} 題${preview.archived > 0 ? `・封存 ${preview.archived} 題` : ''}）
        </button>
        <button class="btn btn-ghost" data-action="cancel-import-preview" type="button">取消預覽</button>
      </div>
    </div>
  `;
}

function renderDriveUploadPanel(store, bankState) {
  const hasGas = Boolean(store.settings.gasUrl && store.settings.gasUrl.trim());
  const uploaded = bankState.uploadedImages || [];
  const uploading = Boolean(bankState.uploadingImages);
  const uploadMsg = bankState.uploadStatusText || '';

  const uploadedListHtml =
    uploaded.length > 0
      ? `
        <div class="stack-xs" style="margin-top:8px;">
          ${uploaded
            .map(
              (item, idx) => `
                <div class="uploaded-img-row">
                  <button
                    type="button"
                    class="uploaded-img-thumb-btn"
                    data-action="open-lightbox"
                    data-src="${escapeHtml(item.url)}"
                    data-fallback="${escapeHtml(item.fallbackUrl || '')}"
                    data-title="${escapeHtml(item.name || '已上傳圖片')}"
                  >
                    <img src="${escapeHtml(item.url)}" data-fallback-src="${escapeHtml(item.fallbackUrl || '')}" alt="${escapeHtml(item.name || '已上傳圖片')}" loading="lazy" referrerpolicy="no-referrer" />
                  </button>
                  <div class="uploaded-img-info">
                    <div class="uploaded-img-name">${escapeHtml(item.name || `圖片 ${idx + 1}`)}${item.sizeKB ? `（${item.sizeKB} KB）` : ''}</div>
                    <div class="uploaded-img-url">${escapeHtml(item.url)}</div>
                  </div>
                  <div class="uploaded-img-actions">
                    <button class="btn btn-secondary btn-sm" data-action="copy-uploaded-url" data-index="${idx}" type="button">複製網址</button>
                    <button class="btn btn-ghost btn-sm" data-action="copy-uploaded-json" data-index="${idx}" type="button">複製 JSON</button>
                  </div>
                </div>
              `
            )
            .join('')}
        </div>
      `
      : '';

  return `
    <details class="card-soft drive-upload-panel" ${bankState.driveUploadOpen || uploaded.length > 0 || uploading ? 'open' : ''}>
      <summary class="drive-upload-summary">
        <span>📤 上傳圖片至個人 Google Drive 取得網址（免放 GitHub）</span>
        <span class="helper-text" style="font-size:12px;">支援平板相簿／筆電截圖</span>
      </summary>
      <div class="stack-sm" style="margin-top:10px;">
        <p class="helper-text" style="font-size:12.5px;">
          選擇圖片後會自動壓縮為高畫質 WebP/JPG，透過你的 <code>Code.gs (v5)</code> 存進個人 Google Drive「墨韻刷題圖片庫」資料夾並回傳直連網址。
        </p>
        ${
          !hasGas
            ? `
              <div class="result-banner warn">
                <span>尚未設定 Google Apps Script 同步網址，請先到設定頁填入網址並部署新版 Code.gs。</span>
                <button class="btn btn-secondary btn-sm" data-action="go-tab" data-tab="settings" type="button">前往設定</button>
              </div>
            `
            : `
              <label class="dropzone drive-dropzone ${uploading ? 'is-uploading' : ''}" id="drive-image-dropzone">
                <input type="file" id="drive-image-upload-input" accept="image/*" multiple class="hidden" ${uploading ? 'disabled' : ''} />
                <div style="font-weight:600;margin-bottom:4px;">${uploading ? escapeHtml(uploadMsg || '圖片壓縮上傳中…') : '點擊選擇圖片（可一次選多張）或拖曳至此'}</div>
                <div class="helper-text">自動縮放至 ≤1600px，不進 GitHub、不佔試算表儲存格空間</div>
              </label>
            `
        }
        ${uploadedListHtml}
      </div>
    </details>
  `;
}

export function renderBankView(store, bankState) {
  const active = store.getActiveQuestions();
  const flaggedAll = store.getFlaggedQuestions();
  const archivedAll = store.getArchivedQuestions();
  const isImport = bankState.subtab === 'import';

  let contentHtml = '';
  if (isImport) {
    const previewHtml = renderImportPreviewCard(bankState.importPreview, bankState);

    const resultHtml =
      !bankState.importPreview && bankState.lastImportResult
        ? (() => {
            const r = bankState.lastImportResult;
            if (!r.ok) {
              return `<div class="result-banner err">${escapeHtml(r.error)}</div>`;
            }
            return `
              <div class="card-soft stack-sm">
                <div class="result-banner ${r.skipped > 0 ? 'warn' : 'ok'}">
                  <span>匯入完成！同 ID 題目已保留原有進度與排程${r.archived > 0 ? '，封存狀態已排入雲端同步' : ''}。</span>
                </div>
                ${renderImportSummaryMetrics(r)}
                ${
                  r.withImagesCount > 0
                    ? `<div class="import-img-stat">🖼 本次已寫入含圖題目 <strong>${r.withImagesCount}</strong> 題（題幹圖 ${r.stemImageCount}・解析圖 ${r.explanationImageCount}）</div>`
                    : ''
                }
                ${renderImportSkippedDetails(r, false)}
              </div>
            `;
          })()
        : '';

    contentHtml = `
      <section class="card stack-md">
        <div>
          <h2 class="section-title">批次匯入題庫（JSON）</h2>
          <p class="helper-text">支援 <code>mcq</code>（單／複選）、<code>qa</code>（問答）、<code>fill</code>（填充）、<code>match</code>（配對），以及選填題幹圖（<code>image</code> / <code>images</code> / <code>imageCaption</code>）與解析圖（<code>explanation_image</code> / <code>explanationImages</code>）。</p>
        </div>

        ${renderDriveUploadPanel(store, bankState)}

        <label class="dropzone" id="json-dropzone">
          <input type="file" id="json-file-input" accept=".json,application/json" class="hidden" />
          <div style="font-weight:600;margin-bottom:4px;">點擊選擇或拖曳 .json 題庫檔案</div>
          <div class="helper-text">上傳後會先進入差異預覽與圖片格式防呆檢查，確認無誤再寫入</div>
        </label>

        <div class="field">
          <label for="json-paste-area">或直接貼上 JSON 文字</label>
          <textarea id="json-paste-area" class="textarea" placeholder='[{"id": "tcm_001", "subject": "方劑學-解表劑", "type": "mcq", "image": "https://...", ...}]'>${escapeHtml(bankState.pasteText)}</textarea>
        </div>

        <div class="card-soft stack-xs">
          <label class="checkbox-row">
            <input type="checkbox" id="import-sync-subject-toggle" ${bankState.syncSubject ? 'checked' : ''} />
            <span><strong>完整同步此科目：刪除／封存未出現在本次檔案中的舊 ID</strong></span>
          </label>
          <p class="helper-text" style="font-size:12.5px;padding-left:26px;">
            預設不勾選以避免誤刪。勾選後會先列出將被封存的舊題數與題幹預覽，確認後才同步封存並寫入 Google Sheets。
          </p>
          ${
            bankState.syncSubject
              ? `
                <div class="sync-scope-row">
                  <span class="filter-label">比對範圍：</span>
                  <div class="pill-list">
                    <button class="pill pill-sm ${bankState.syncScopeMode === 'exact' ? 'active' : ''}" data-action="set-import-sync-scope" data-val="exact" type="button">
                      精確科目（subject 完全相符）
                    </button>
                    <button class="pill pill-sm ${bankState.syncScopeMode === 'prefix' ? 'active' : ''}" data-action="set-import-sync-scope" data-val="prefix" type="button">
                      同前綴大科（如 溫病學-*）
                    </button>
                  </div>
                </div>
              `
              : ''
          }
        </div>

        <div class="btn-row">
          <button class="btn btn-primary" data-action="preview-import-json" type="button">檢查並預覽匯入差異</button>
          <button class="btn btn-secondary" data-action="copy-json-template" type="button">複製四題型標準 JSON 範本</button>
          <button class="btn btn-ghost" data-action="clear-import-text" type="button">清空輸入框</button>
        </div>

        ${previewHtml}
        ${resultHtml}
      </section>
    `;
  } else {
    const {
      statusFilter,
      basePool,
      groups,
      subjects,
      activeSubject,
      activeScopeLabel,
      filtered,
      malformedAll
    } = getBankFilteredQuestions(store, bankState);

    const masteredInFilter = filtered.filter((q) => store.getProgress(q.id).status === 'mastered').length;
    const nowMs = Date.now();
    const hasGas = Boolean(store.settings.gasUrl && store.settings.gasUrl.trim());
    const attachingId = bankState.attachingQuestionId || '';
    const selectMode = Boolean(bankState.selectMode);
    const selectedIds = bankState.selectedIds instanceof Set ? bankState.selectedIds : new Set();
    const validSelectedIds = Array.from(selectedIds).filter((id) => basePool.some((q) => q.id === id));
    const selectedCount = validSelectedIds.length;
    const filteredIdsAllSelected =
      filtered.length > 0 && filtered.every((q) => selectedIds.has(q.id));

    const malformedBannerHtml =
      statusFilter === 'active' && malformedAll.length > 0
        ? `
          <div class="malformed-bank-banner">
            <div class="malformed-bank-copy">
              <strong>⚠️ 偵測到 ${malformedAll.length} 題資料異常（缺少選項／空格／配對）</strong>
              <span>請重新匯入完整 JSON 題庫（同 ID 匯入會保留原本作答紀錄與進度），或由正常裝置同步自動修復。</span>
            </div>
            <button class="btn btn-secondary btn-sm" data-action="toggle-bank-malformed" type="button">
              ${bankState.malformedOnly ? '顯示全部題目' : `只看異常題（${malformedAll.length}）`}
            </button>
          </div>
        `
        : '';

    const flaggedActionsHtml =
      statusFilter === 'flagged'
        ? `
          <div class="flagged-toolbar">
            <div class="helper-text" style="color:var(--warn-text);font-weight:600;">
              共 ${flaggedAll.length} 題待修題目。修正後重新匯入同 ID JSON 即可自動覆寫並清除待修標記。
            </div>
            <div class="btn-row">
              <button class="btn btn-primary btn-sm" data-action="export-flagged-json" type="button" ${flaggedAll.length === 0 ? 'disabled' : ''}>
                一鍵匯出待修 JSON（${flaggedAll.length} 題）
              </button>
              <button class="btn btn-secondary btn-sm" data-action="copy-flagged-text" type="button" ${flaggedAll.length === 0 ? 'disabled' : ''}>
                複製待修文字清單
              </button>
            </div>
          </div>
        `
        : '';

    const archivedGuideHtml =
      statusFilter === 'archived'
        ? `
          <div class="archived-guide-banner">
            <span><strong>兩階段垃圾桶：</strong>已封存題目皆保留作答紀錄與遺忘曲線排程，可隨時一鍵恢復；確認不再需要時，可透過「批次選取」或下方範圍按鈕永久刪除（絕不刪除 Google Drive 原圖）。</span>
          </div>
        `
        : '';

    const scopeActionButtonsHtml = (() => {
      if (filtered.length === 0) return '';
      if (statusFilter === 'archived') {
        return `
          <button class="btn btn-secondary btn-sm" data-action="bank-restore-scope" type="button">
            恢復${activeSubject === 'all' ? '目前篩選' : `「${escapeHtml(truncateText(activeScopeLabel, 14))}」`}（${filtered.length} 題）
          </button>
          <button class="btn btn-danger-outline btn-sm" data-action="bank-delete-scope" type="button">
            永久刪除${activeSubject === 'all' ? '目前篩選' : `「${escapeHtml(truncateText(activeScopeLabel, 14))}」`}（${filtered.length} 題）
          </button>
        `;
      }
      if (activeSubject !== 'all') {
        return `
          <button class="btn btn-secondary btn-sm btn-archive-scope" data-action="bank-archive-scope" type="button">
            封存「${escapeHtml(truncateText(activeScopeLabel, 14))}」（${filtered.length} 題）
          </button>
        `;
      }
      return '';
    })();

    const selectModeBarHtml = selectMode
      ? `
        <div class="bank-select-bar">
          <div class="bank-select-bar-info">
            已選 <strong>${selectedCount}</strong> 題（目前篩選共 ${filtered.length} 題）
          </div>
          <div class="bank-select-bar-actions">
            <button class="btn btn-secondary btn-sm" data-action="bank-select-all-filtered" type="button" ${filtered.length === 0 || filteredIdsAllSelected ? 'disabled' : ''}>
              全選目前篩選（${filtered.length} 題）
            </button>
            <button class="btn btn-ghost btn-sm" data-action="bank-clear-selection" type="button" ${selectedCount === 0 ? 'disabled' : ''}>
              清除選取
            </button>
          </div>
        </div>
      `
      : '';

    const listHtml =
      filtered.length === 0
        ? `<div class="card"><p class="helper-text" style="text-align:center;">${
            statusFilter === 'flagged'
              ? '目前沒有標記待修的題目。刷題時可點右上角「⋯ → 標記待修」快速收集問題題。'
              : statusFilter === 'archived'
                ? '目前沒有已封存／停用的題目。'
                : '沒有符合條件的題目。'
          }</p></div>`
        : filtered
            .slice(0, 120)
            .map((q) => {
              const p = store.getProgress(q.id);
              const expanded = !selectMode && bankState.expandedIds.has(q.id);
              const isSelected = selectMode && selectedIds.has(q.id);
              const imgCount = countQuestionImages(q);
              const isMalformed = !isQuestionStructurallyComplete(q);
              const statusBadge = q.archived
                ? '<span class="tag tag-err">已封存</span>'
                : p.status === 'mastered'
                  ? `<span class="tag tag-ok">已掌握${p.nextReviewAt ? `・${formatNextReviewRelative(p.nextReviewAt, nowMs)}` : ''}</span>`
                  : p.isWrong && p.streak === 0
                    ? '<span class="tag tag-err">錯題</span>'
                    : p.unfamiliar
                      ? '<span class="tag tag-warn">不熟</span>'
                      : p.attempts > 0
                        ? `<span class="tag">連對 ${p.streak}/${store.settings.masteryTarget}${p.nextReviewAt ? `・${formatNextReviewRelative(p.nextReviewAt, nowMs)}` : ''}</span>`
                        : '<span class="tag">新題</span>';

              const flagBadge = q.flagged
                ? `<span class="tag tag-warn">⚑ 待修${q.flagReason ? `：${escapeHtml(truncateText(q.flagReason, 18))}` : ''}</span>`
                : '';

              const malformedBadge = isMalformed
                ? '<span class="tag tag-err">⚠️ 缺選項/配對</span>'
                : '';

              const isAttachingThis = attachingId === q.id;

              if (selectMode) {
                return `
                  <div class="item-card is-selectable ${isSelected ? 'is-selected' : ''}">
                    <button class="item-card-summary item-card-select-row" data-action="toggle-bank-select-item" data-id="${escapeHtml(q.id)}" type="button" aria-pressed="${isSelected}">
                      <span class="bank-check-box ${isSelected ? 'is-checked' : ''}" aria-hidden="true">${isSelected ? '✓' : ''}</span>
                      <div class="item-card-select-body">
                        <div class="item-card-meta">
                          <div class="item-card-tags">
                            <span class="tag">${escapeHtml(q.subject)}</span>
                            <span class="tag ${isMultiSelectMcq(q) ? 'tag-multi' : ''}">${escapeHtml(getQuestionTypeLabel(q))}</span>
                            ${statusBadge}
                            ${malformedBadge}
                            ${imgCount > 0 ? `<span class="tag tag-img">🖼 ${imgCount} 圖</span>` : ''}
                            ${flagBadge}
                          </div>
                          <span style="font-size:12px;color:var(--muted);font-family:var(--font-mono);">${escapeHtml(q.id)}</span>
                        </div>
                        <div class="item-card-q">${escapeHtml(q.question)}</div>
                      </div>
                    </button>
                  </div>
                `;
              }

              return `
                <div class="item-card">
                  <button class="item-card-summary" data-action="toggle-bank-item" data-id="${escapeHtml(q.id)}" type="button" aria-expanded="${expanded}">
                    <div class="item-card-meta">
                      <div class="item-card-tags">
                        <span class="tag">${escapeHtml(q.subject)}</span>
                        <span class="tag ${isMultiSelectMcq(q) ? 'tag-multi' : ''}">${escapeHtml(getQuestionTypeLabel(q))}</span>
                        ${statusBadge}
                        ${malformedBadge}
                        ${imgCount > 0 ? `<span class="tag tag-img">🖼 ${imgCount} 圖</span>` : ''}
                        ${flagBadge}
                      </div>
                      <span style="font-size:12px;color:var(--muted);font-family:var(--font-mono);">${escapeHtml(q.id)}</span>
                    </div>
                    <div class="item-card-q">${escapeHtml(q.question)}</div>
                  </button>
                  ${
                    expanded
                      ? `
                        <div class="item-card-detail">
                          ${q.flagged ? `<div class="flag-reason-banner"><strong>⚑ 待修原因：</strong>${escapeHtml(q.flagReason || '（未填寫）')}</div>` : ''}
                          ${
                            q.images?.length
                              ? `<div class="stack-xs"><div class="detail-sublabel">題幹圖片（點縮圖放大，右上 ✕ 可移除）</div>${renderImageGallery(q.images, { title: '題幹圖片', compact: true, removable: !q.archived, questionId: q.id, target: 'stem' })}</div>`
                              : ''
                          }
                          ${renderAnswerDetailBlock(q)}
                          ${q.explanation ? `<div><strong>解析：</strong>${escapeHtml(q.explanation)}</div>` : ''}
                          ${
                            q.explanationImages?.length
                              ? `<div class="stack-xs"><div class="detail-sublabel">解析圖片（點縮圖放大，右上 ✕ 可移除）</div>${renderImageGallery(q.explanationImages, { title: '解析圖片', compact: true, removable: !q.archived, questionId: q.id, target: 'explanation' })}</div>`
                              : ''
                          }
                          ${q.mnemonic ? `<div class="mnemonic-box"><strong>口訣：</strong>${escapeHtml(q.mnemonic)}</div>` : ''}
                          ${
                            p.nextReviewAt
                              ? `<div class="helper-text" style="font-size:12px;">下次複習排程：${escapeHtml(new Date(p.nextReviewAt).toLocaleString('zh-TW', { hour12: false }))}（間隔 ${p.intervalDays || 0} 天）</div>`
                              : ''
                          }
                          ${
                            !q.archived
                              ? `
                                <div class="bank-attach-row">
                                  <button class="btn btn-secondary btn-sm" data-action="trigger-attach-image" data-id="${escapeHtml(q.id)}" data-target="stem" type="button" ${isAttachingThis ? 'disabled' : ''}>
                                    ${isAttachingThis ? '上傳中…' : '＋ 補傳題幹圖'}
                                  </button>
                                  <button class="btn btn-secondary btn-sm" data-action="trigger-attach-image" data-id="${escapeHtml(q.id)}" data-target="explanation" type="button" ${isAttachingThis ? 'disabled' : ''}>
                                    ${isAttachingThis ? '上傳中…' : '＋ 補傳解析圖'}
                                  </button>
                                  ${!hasGas ? '<span class="helper-text" style="font-size:12px;">（或貼上網址綁定；設定 GAS 後可直接上傳 Drive）</span>' : ''}
                                </div>
                              `
                              : ''
                          }
                          <div style="display:flex;justify-content:flex-end;flex-wrap:wrap;gap:8px;padding-top:4px;">
                            ${
                              q.archived
                                ? `
                                  <button class="btn btn-primary btn-sm" data-action="restore-question" data-id="${escapeHtml(q.id)}" type="button">恢復啟用</button>
                                  <button class="btn btn-danger-outline btn-sm" data-action="delete-question" data-id="${escapeHtml(q.id)}" type="button">永久刪除</button>
                                `
                                : `
                                  <button class="btn btn-secondary btn-sm" data-action="toggle-bank-flag" data-id="${escapeHtml(q.id)}" type="button">
                                    ${q.flagged ? '取消待修標記' : '標記待修'}
                                  </button>
                                  <button class="btn btn-secondary btn-sm" data-action="archive-question" data-id="${escapeHtml(q.id)}" type="button">封存停用</button>
                                `
                            }
                          </div>
                        </div>
                      `
                      : ''
                  }
                </div>
              `;
            })
            .join('');

    const floatingBarHtml =
      selectMode && selectedCount > 0
        ? `
          <div class="bank-floating-bar" role="region" aria-label="批次操作工具列">
            <div class="bank-floating-inner">
              <div class="bank-floating-count">
                已選 <strong>${selectedCount}</strong> 題
              </div>
              <div class="bank-floating-actions">
                <button class="btn btn-ghost btn-sm" data-action="bank-clear-selection" type="button">取消</button>
                ${
                  statusFilter === 'archived'
                    ? `
                      <button class="btn btn-secondary btn-sm" data-action="bank-batch-restore" type="button">批次恢復</button>
                      <button class="btn btn-danger btn-sm" data-action="bank-batch-delete" type="button">批次永久刪除</button>
                    `
                    : `
                      <button class="btn btn-primary btn-sm" data-action="bank-batch-archive" type="button">批次封存（${selectedCount} 題）</button>
                    `
                }
              </div>
            </div>
          </div>
        `
        : '';

    const groupOptionsHtml =
      groups.length > 0
        ? `
          <optgroup label="整個大科（跨單元）">
            ${groups
              .map((g) => {
                const val = `group:${g.group}`;
                return `<option value="${escapeHtml(val)}" ${activeSubject === val ? 'selected' : ''}>${escapeHtml(g.group)}（全部 ${g.count} 題）</option>`;
              })
              .join('')}
          </optgroup>
        `
        : '';

    const unitOptionsHtml =
      subjects.length > 0
        ? `
          <optgroup label="指定科目／單元">
            ${subjects
              .map(
                (s) =>
                  `<option value="${escapeHtml(s.subject)}" ${activeSubject === s.subject ? 'selected' : ''}>${escapeHtml(s.subject)}（${s.count} 題）</option>`
              )
              .join('')}
          </optgroup>
        `
        : '';

    contentHtml = `
      <div class="stack-md ${selectMode && selectedCount > 0 ? 'has-floating-bar' : ''}">
        <input type="file" id="bank-attach-image-input" accept="image/*" class="hidden" />
        <section class="card stack-sm">
          <div class="bank-status-row">
            <div class="pill-list">
              <button class="pill ${statusFilter === 'active' ? 'active' : ''}" data-action="bank-status-filter" data-val="active" type="button">
                啟用中 <span class="pill-count">${active.length}</span>
              </button>
              <button class="pill ${statusFilter === 'flagged' ? 'active' : ''}" data-action="bank-status-filter" data-val="flagged" type="button">
                ⚑ 待修清單 <span class="pill-count">${flaggedAll.length}</span>
              </button>
              <button class="pill ${statusFilter === 'archived' ? 'active' : ''}" data-action="bank-status-filter" data-val="archived" type="button">
                已封存 <span class="pill-count">${archivedAll.length}</span>
              </button>
            </div>
            <button class="btn-manage-toggle ${selectMode ? 'is-active' : ''}" data-action="toggle-bank-select-mode" type="button" aria-pressed="${selectMode}" ${basePool.length === 0 ? 'disabled' : ''}>
              ${selectMode ? '✕ 結束選取' : '☑ 批次選取'}
            </button>
          </div>

          ${malformedBannerHtml}
          ${flaggedActionsHtml}
          ${archivedGuideHtml}

          <div class="field">
            <label for="bank-search">搜尋題庫</label>
            <input id="bank-search" class="input" type="search" value="${escapeHtml(bankState.search)}" placeholder="輸入題目關鍵字、科目、待修原因或 ID…" />
          </div>

          <div class="btn-row">
            <select id="bank-subject-select" class="select" aria-label="篩選科目或單元">
              <option value="all">全部科目（${basePool.length} 題）</option>
              ${groupOptionsHtml}
              ${unitOptionsHtml}
            </select>
            <select id="bank-type-select" class="select" aria-label="篩選題型">
              <option value="all" ${bankState.type === 'all' ? 'selected' : ''}>全部題型</option>
              ${['mcq', 'qa', 'fill', 'match']
                .map((t) => `<option value="${t}" ${bankState.type === t ? 'selected' : ''}>${TYPE_LABELS[t]}題</option>`)
                .join('')}
            </select>
          </div>

          <div class="btn-row">
            ${scopeActionButtonsHtml}
            ${
              statusFilter === 'active'
                ? `
                  <button class="btn btn-secondary btn-sm" data-action="reset-mastered-filtered" type="button" ${masteredInFilter === 0 ? 'disabled' : ''}>
                    重設已掌握（${masteredInFilter} 題）以便重刷
                  </button>
                  <button class="btn btn-secondary btn-sm" data-action="export-backup-json" type="button" ${active.length === 0 ? 'disabled' : ''}>
                    下載題庫 JSON 備份
                  </button>
                `
                : ''
            }
          </div>

          ${selectModeBarHtml}
        </section>

        <section class="stack-sm">
          ${
            filtered.length > 120
              ? `<p class="helper-text">共 ${filtered.length} 題，畫面目前顯示前 120 題${selectMode ? '（點擊「全選目前篩選」仍會選取全部 ' + filtered.length + ' 題）' : '，請使用上方搜尋縮小範圍'}。</p>`
              : ''
          }
          ${listHtml}
        </section>

        ${floatingBarHtml}
      </div>
    `;
  }

  const manageBadge = flaggedAll.length > 0 ? `・${flaggedAll.length}待修` : '';

  return `
    <div class="stack-md">
      <div class="subtabs" role="tablist">
        <button class="subtab ${isImport ? 'active' : ''}" data-action="bank-subtab" data-val="import" type="button" role="tab" aria-selected="${isImport}">批次匯入 JSON</button>
        <button class="subtab ${!isImport ? 'active' : ''}" data-action="bank-subtab" data-val="manage" type="button" role="tab" aria-selected="${!isImport}">題庫管理（${active.length}${manageBadge}）</button>
      </div>
      ${contentHtml}
    </div>
  `;
}

export function getBankFilteredQuestions(store, bankState) {
  const active = store.getActiveQuestions();
  const flaggedAll = store.getFlaggedQuestions();
  const archivedAll = store.getArchivedQuestions();
  const malformedAll = store.getMalformedActiveQuestions();
  const statusFilter = bankState.statusFilter || 'active';
  const basePool =
    statusFilter === 'flagged' ? flaggedAll : statusFilter === 'archived' ? archivedAll : active;

  const groupMap = new Map();
  const subjectMap = new Map();
  for (const q of basePool) {
    const { group, full } = parseSubject(q.subject);
    groupMap.set(group, (groupMap.get(group) || 0) + 1);
    subjectMap.set(full, (subjectMap.get(full) || 0) + 1);
  }

  const groups = Array.from(groupMap.entries())
    .map(([group, count]) => ({ group, count }))
    .sort((a, b) => a.group.localeCompare(b.group, 'zh-Hant'));
  const subjects = Array.from(subjectMap.entries())
    .map(([subject, count]) => ({ subject, count }))
    .sort((a, b) => a.subject.localeCompare(b.subject, 'zh-Hant'));

  const validValues = new Set([
    'all',
    ...groups.map((g) => `group:${g.group}`),
    ...subjects.map((s) => s.subject)
  ]);
  const activeSubject = validValues.has(bankState.subject) ? bankState.subject : 'all';
  const activeScopeLabel =
    activeSubject === 'all'
      ? '全部科目'
      : activeSubject.startsWith('group:')
        ? `${activeSubject.slice(6)}（整科）`
        : activeSubject;

  const query = (bankState.search || '').trim().toLowerCase();
  const onlyMalformed = statusFilter === 'active' && Boolean(bankState.malformedOnly) && malformedAll.length > 0;

  const filtered = basePool.filter((q) => {
    if (onlyMalformed && isQuestionStructurallyComplete(q)) return false;
    if (activeSubject !== 'all') {
      if (activeSubject.startsWith('group:')) {
        if (parseSubject(q.subject).group !== activeSubject.slice(6)) return false;
      } else if (q.subject !== activeSubject) {
        return false;
      }
    }
    if (bankState.type !== 'all' && q.type !== bankState.type) return false;
    if (query) {
      const hay = `${q.id} ${q.subject} ${q.question} ${q.answer} ${q.flagReason || ''} ${(q.blanks || []).join(' ')} ${(q.pairs || []).map((p) => p.left + p.right).join(' ')}`.toLowerCase();
      if (!hay.includes(query)) return false;
    }
    return true;
  });

  return {
    statusFilter,
    basePool,
    groups,
    subjects,
    activeSubject,
    activeScopeLabel,
    filtered,
    malformedAll
  };
}

/* ============================================================
   5. SETTINGS VIEW
   ============================================================ */
export function renderSettingsView(store, syncInfo) {
  const s = store.settings;
  const lastSyncStr = store.meta.lastSyncAt
    ? new Date(store.meta.lastSyncAt).toLocaleString('zh-TW', { hour12: false })
    : '尚未同步';
  const intervalsText = (s.srsIntervals || [1, 3, 7, 14, 30]).join(', ');
  const tombstones = store.getTombstoneCounts();

  return `
    <div class="stack-md">
      <!-- Mastery Target -->
      <section class="card stack-sm">
        <h2 class="section-title" style="margin:0;">連對掌握門檻</h2>
        <p class="helper-text">同一題在獨立刷題輪次中連續「穩穩答對」達指定次數後，將標記為已掌握，並持續依遺忘曲線排程在到期日提醒複習。</p>
        <div class="segmented" role="group" aria-label="掌握連對次數">
          <button class="${s.masteryTarget === 2 ? 'active' : ''}" data-action="set-mastery" data-val="2" type="button">連對 2 次掌握</button>
          <button class="${s.masteryTarget === 3 ? 'active' : ''}" data-action="set-mastery" data-val="3" type="button">連對 3 次掌握</button>
        </div>

        <label class="checkbox-row" style="padding-top:6px;">
          <input type="checkbox" id="show-multi-count-toggle" ${s.showMultiSelectCount ? 'checked' : ''} />
          <span>複選題顯示「應選 X 項」提示（預設關閉以保留盲測感，僅提示「可複選」）</span>
        </label>
      </section>

      <!-- Spaced Repetition Schedule -->
      <section class="card stack-sm">
        <h2 class="section-title" style="margin:0;">間隔重複排程（遺忘曲線）</h2>
        <p class="helper-text">每次按「穩穩答對」會依序拉長複習間隔（天數）；按「答錯／忘了」則連對歸零並立即重設間隔。</p>

        <div class="filter-group">
          <span class="filter-label">快速套用間隔預設（天）</span>
          <div class="pill-list">
            <button class="pill pill-sm ${intervalsText === '1, 3, 7, 14, 30' ? 'active' : ''}" data-action="set-srs-preset" data-val="1,3,7,14,30" type="button">標準（1→3→7→14→30）</button>
            <button class="pill pill-sm ${intervalsText === '1, 2, 4, 7, 14' ? 'active' : ''}" data-action="set-srs-preset" data-val="1,2,4,7,14" type="button">考前緊湊（1→2→4→7→14）</button>
            <button class="pill pill-sm ${intervalsText === '1, 4, 10, 21, 45' ? 'active' : ''}" data-action="set-srs-preset" data-val="1,4,10,21,45" type="button">長期記憶（1→4→10→21→45）</button>
          </div>
        </div>

        <div class="field">
          <label for="srs-intervals-input">自訂間隔天數（逗號分隔）</label>
          <div class="btn-row" style="align-items:stretch;">
            <input id="srs-intervals-input" class="input" type="text" value="${escapeHtml(intervalsText)}" placeholder="例如：1, 3, 7, 14, 30" style="flex:2 1 180px;" />
            <button class="btn btn-secondary" data-action="save-srs-intervals" type="button" style="flex:0 0 auto;">套用天數</button>
          </div>
        </div>

        <div class="filter-group">
          <span class="filter-label">「答對但不熟」排程方式（維持連對、不拉長間隔）</span>
          <div class="segmented" style="max-width:380px;" role="group" aria-label="答對但不熟排程">
            <button class="${s.fuzzyDelayMode === '10m' ? 'active' : ''}" data-action="set-fuzzy-delay" data-val="10m" type="button">10 分鐘後＋本輪重出</button>
            <button class="${s.fuzzyDelayMode === '1d' ? 'active' : ''}" data-action="set-fuzzy-delay" data-val="1d" type="button">隔天複習＋本輪重出</button>
          </div>
        </div>
      </section>

      <!-- Google Apps Script Sync -->
      <section class="card stack-sm">
        <h2 class="section-title" style="margin:0;">Google Sheets 跨裝置雙向同步</h2>
        <p class="helper-text">將你部署好的 Google Apps Script Web App 網址貼在下方。開啟 App、<strong>每累積作答 5 題</strong>、結束返回首頁、切至背景或匯入／封存／刪除題目時，會自動背景合併最新進度（單題 <code>updatedAt</code> 自動比對不互蓋，並具備選項／配對防毒自癒保護）。</p>

        <div class="field">
          <label for="gas-url-input">Google Apps Script Web App URL</label>
          <input id="gas-url-input" class="input" type="url" value="${escapeHtml(s.gasUrl)}" placeholder="https://script.google.com/macros/s/.../exec" />
        </div>

        <div class="field">
          <label for="sync-token-input">同步密碼（Sync Token，選填）</label>
          <input id="sync-token-input" class="input" type="password" value="${escapeHtml(s.syncToken)}" placeholder="若 Code.gs 沒有設定密碼則留空即可" />
        </div>

        <div class="btn-row">
          <button class="btn btn-primary" data-action="save-sync-settings" type="button">儲存同步設定</button>
          <button class="btn btn-secondary" data-action="test-sync" type="button">測試連線</button>
          <button class="btn btn-secondary" data-action="trigger-sync" type="button">立即雙向同步</button>
        </div>

        <div class="card-soft stack-xs" style="font-size:13px;color:var(--muted);">
          <div>上次同步時間：<strong>${escapeHtml(lastSyncStr)}</strong></div>
          <div>尚未同步變更：<strong>${store.meta.pendingChanges || 0} 筆</strong></div>
          ${syncInfo.lastMessage ? `<div>同步訊息：${escapeHtml(syncInfo.lastMessage)}</div>` : ''}
          <div style="padding-top:4px;font-size:12px;">
            提示：專案內已提供新版 <code>gas/Code.gs (v5)</code>，更新部署後試算表會自動補齊 <code>images</code>、<code>explanationImages</code> 與 <code>Progress.deleted</code> 同步墓碑欄位，提供選項防毒自癒、圖床上傳與雲端墓碑實體瘦身功能（首次含圖床部署需授權 Drive 存取一次）。
          </div>
        </div>
      </section>

      <!-- Demo & Data Management -->
      <section class="card stack-sm">
        <h2 class="section-title" style="margin:0;">示範題與資料管理</h2>
        <p class="helper-text">初次測試時可載入 4 題示範題（涵蓋選擇、問答、填充、配對），試用完可隨時清空。</p>
        <div class="btn-row">
          <button class="btn btn-secondary" data-action="load-demo" type="button">載入 4 題示範題</button>
          <button class="btn btn-secondary" data-action="clear-demo" type="button" ${store.hasDemoQuestions() ? '' : 'disabled'}>清空示範題</button>
        </div>
        <div class="btn-row">
          <button class="btn btn-secondary" data-action="export-backup-json" type="button">下載題庫 JSON 備份</button>
          <button class="btn btn-secondary" data-action="reset-all-mastered" type="button">重設全部已掌握題目</button>
        </div>
        <div class="card-soft stack-xs" style="font-size:12.5px;color:var(--muted);">
          <div>
            <strong>雲端已刪墓碑列瘦身</strong>：目前本機紀錄 <strong>${tombstones.questions}</strong> 筆已刪題目墓碑、<strong>${tombstones.progress}</strong> 筆已刪進度墓碑。請於筆電與平板皆同步完成後再執行清理，避免離線裝置復活舊題（絕不動 Google Drive 圖片原檔）。
          </div>
          <div>
            <button class="btn btn-secondary btn-sm" data-action="purge-tombstones" type="button">
              清除雲端與本機已刪墓碑列${tombstones.total > 0 ? `（本機 ${tombstones.total} 筆）` : ''}
            </button>
          </div>
        </div>
        <div style="padding-top:4px;">
          <button class="btn btn-danger-outline btn-block" data-action="reset-all-progress" type="button">清空全部作答紀錄與連對進度</button>
        </div>
      </section>
    </div>
  `;
}
