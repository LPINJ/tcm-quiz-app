// Pure HTML view renderers for Home, Quiz (4 types), Mistakes, Bank/Import, and Settings

import {
  CIRCLED_NUMS,
  TYPE_LABELS,
  computeOverallStats,
  extractOptionKey,
  filterQuestions,
  getSubjectHierarchy,
  isFillBlankMatch,
  isMistakeQuestion,
  splitFillStem,
  stripOptionPrefix
} from './engine.js';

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
    return `
      <div class="card empty-hero">
        <div class="empty-hero-icon" aria-hidden="true">墨</div>
        <h2>歡迎使用墨韻刷題</h2>
        <p>目前題庫為空白。你可以直接貼上或上傳 JSON 題庫開始刷題，或在設定頁連結 Google Sheets 同步既有進度。</p>
        <div class="stack-sm" style="max-width:340px;margin:0 auto;">
          <button class="btn btn-primary btn-block" data-action="go-tab" data-tab="bank" type="button">匯入我的 JSON 題庫</button>
          <button class="btn btn-secondary btn-block" data-action="go-tab" data-tab="settings" type="button">設定 Google Sheets 同步</button>
          <button class="btn btn-ghost btn-block" data-action="load-demo" type="button">想先試刷？載入 4 題示範題（四題型各 1 題）</button>
        </div>
      </div>
    `;
  }

  const stats = computeOverallStats(active, store.progress);
  const hierarchy = getSubjectHierarchy(active);
  const selectedSubjectSet = new Set(homeFilters.selectedSubjects || []);
  const selectedTypeSet = new Set(homeFilters.selectedTypes || []);

  const countByScope = {
    unmastered: filterQuestions(active, store.progress, { scope: 'unmastered' }).length,
    mistakes: filterQuestions(active, store.progress, { scope: 'mistakes' }).length,
    all: active.length
  };

  const baseForTypes = filterQuestions(active, store.progress, {
    scope: homeFilters.scope,
    selectedSubjects: homeFilters.selectedSubjects,
    selectedTypes: []
  });

  const typeCounts = {
    all: baseForTypes.length,
    mcq: baseForTypes.filter((q) => q.type === 'mcq').length,
    qa: baseForTypes.filter((q) => q.type === 'qa').length,
    fill: baseForTypes.filter((q) => q.type === 'fill').length,
    match: baseForTypes.filter((q) => q.type === 'match').length
  };

  const matched = filterQuestions(active, store.progress, homeFilters);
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
  const visibleUnitGroups = homeFilters.showAllUnits
    ? groupsWithUnits
    : groupsWithUnits.filter((g) => g.allSubjects.some((s) => selectedSubjectSet.has(s)));

  const unitRowHtml =
    visibleUnitGroups.length > 0
      ? `
        <div class="filter-group">
          <div class="filter-label-row">
            <span class="filter-label">單元／範圍（可複選，點一下可取消或加選）</span>
            ${
              groupsWithUnits.length > visibleUnitGroups.length
                ? `<button class="filter-inline-action" data-action="toggle-show-all-units" type="button">展開全部單元</button>`
                : homeFilters.showAllUnits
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
                          return `
                            <button class="pill ${isSelected ? 'active' : ''}" data-action="toggle-subject-unit" data-val="${escapeHtml(u.full)}" type="button" aria-pressed="${isSelected}">
                              ${isSelected ? '✓ ' : ''}${escapeHtml(u.unit)} <span class="pill-count">${u.count}</span>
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

  return `
    <div class="stack-md">
      ${demoBanner}

      <!-- Stats Overview -->
      <section class="card" aria-label="學習進度統計">
        <div class="stats-grid">
          <div class="stat-box">
            <div class="stat-num">${stats.total}</div>
            <div class="stat-label">總題數</div>
          </div>
          <div class="stat-box">
            <div class="stat-num ok">${stats.mastered}</div>
            <div class="stat-label">已畢業</div>
          </div>
          <div class="stat-box">
            <div class="stat-num err">${stats.mistakes}</div>
            <div class="stat-label">待加強錯題</div>
          </div>
        </div>
        <div class="progress-bar-track" role="progressbar" aria-valuenow="${stats.pct}" aria-valuemin="0" aria-valuemax="100">
          <div class="progress-bar-fill" style="width:${stats.pct}%;"></div>
        </div>
        <div class="progress-meta">
          <span>畢業進度 ${stats.pct}%（連對 ${store.settings.masteryTarget} 次畢業）</span>
          <span>未畢業 ${stats.unmastered} 題</span>
        </div>
      </section>

      <!-- Filter & Start Quiz Card -->
      <section class="card stack-md" aria-label="刷題篩選設定">
        <div class="filter-group">
          <span class="filter-label">刷題範圍</span>
          <div class="pill-list">
            <button class="pill ${homeFilters.scope === 'unmastered' ? 'active' : ''}" data-action="home-filter" data-key="scope" data-val="unmastered" type="button">
              未畢業 <span class="pill-count">${countByScope.unmastered}</span>
            </button>
            <button class="pill ${homeFilters.scope === 'mistakes' ? 'active' : ''}" data-action="home-filter" data-key="scope" data-val="mistakes" type="button">
              錯題本 <span class="pill-count">${countByScope.mistakes}</span>
            </button>
            <button class="pill ${homeFilters.scope === 'all' ? 'active' : ''}" data-action="home-filter" data-key="scope" data-val="all" type="button">
              全部（含已畢業） <span class="pill-count">${countByScope.all}</span>
            </button>
          </div>
        </div>

        <div class="filter-group">
          <div class="filter-label-row">
            <span class="filter-label">科目（可複選${selectedSubjectSet.size > 0 ? `・已選 ${selectedSubjectSet.size} 個範圍` : ''}）</span>
            ${
              selectedSubjectSet.size > 0
                ? `<button class="filter-inline-action" data-action="clear-subject-filter" type="button">重設為全部</button>`
                : ''
            }
          </div>
          <div class="pill-list">
            <button class="pill ${selectedSubjectSet.size === 0 ? 'active' : ''}" data-action="clear-subject-filter" type="button" aria-pressed="${selectedSubjectSet.size === 0}">
              全部科目
            </button>
            ${hierarchy
              .map((g) => {
                const pickedCount = g.allSubjects.filter((s) => selectedSubjectSet.has(s)).length;
                const isFull = pickedCount > 0 && pickedCount === g.allSubjects.length;
                const isPartial = pickedCount > 0 && pickedCount < g.allSubjects.length;
                const cls = isFull ? 'active' : isPartial ? 'is-partial' : '';
                const countLabel = isPartial ? `${pickedCount}/${g.allSubjects.length}單元` : String(g.count);
                return `
                  <button class="pill ${cls}" data-action="toggle-subject-group" data-val="${escapeHtml(g.group)}" type="button" aria-pressed="${isFull || isPartial}">
                    ${isFull ? '✓ ' : ''}${escapeHtml(g.group)} <span class="pill-count">${countLabel}</span>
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
            ${matched.length > 0 ? `開始刷題（本輪 ${sessionSize} 題）` : '此篩選條件目前沒有題目'}
          </button>
        </div>
      </section>
    </div>
  `;
}

/* ============================================================
   2. QUIZ VIEW (MCQ / QA / FILL / MATCH + SUMMARY)
   ============================================================ */
function renderThreeFeedbackButtons(isRetry, suggestedOutcome = null) {
  const solidSub = isRetry ? '本輪確認（不重複計畢業）' : '連對 +1';
  return `
    <div class="feedback-grid-3">
      <button class="fb-btn fb-solid ${suggestedOutcome === 'solid' ? 'is-suggested' : ''}" data-action="quiz-feedback" data-outcome="solid" type="button">
        <strong>穩穩答對</strong>
        <span>${solidSub}</span>
      </button>
      <button class="fb-btn fb-fuzzy ${suggestedOutcome === 'fuzzy' ? 'is-suggested' : ''}" data-action="quiz-feedback" data-outcome="fuzzy" type="button">
        <strong>答對但不熟</strong>
        <span>維持連對・重出</span>
      </button>
      <button class="fb-btn fb-wrong ${suggestedOutcome === 'wrong' ? 'is-suggested' : ''}" data-action="quiz-feedback" data-outcome="wrong" type="button">
        <strong>答錯 / 忘了</strong>
        <span>歸零・入錯題本</span>
      </button>
    </div>
  `;
}

function renderExplanationAndMnemonic(q) {
  const expHtml = q.explanation
    ? `<div><div class="answer-box-label">解析</div><p class="explanation-text">${escapeHtml(q.explanation)}</p></div>`
    : '';
  const mnHtml = q.mnemonic
    ? `<div class="mnemonic-box"><strong>記憶口訣：</strong>${escapeHtml(q.mnemonic)}</div>`
    : '';
  return `${expHtml}${mnHtml}`;
}

function renderMcqBody(q, cardState, isRetry) {
  const { revealed, selectedIndex, mcqIsCorrect, mcqCorrectIndex } = cardState;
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
          <span>${escapeHtml(label)}</span>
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
          ${renderThreeFeedbackButtons(isRetry)}
        </div>
      `;
    } else {
      revealHtml = `
        <div class="reveal-panel">
          <div class="result-banner err">
            <span>✗ 答錯了！正確答案：${escapeHtml(q.answer)}</span>
            <span style="font-weight:500;font-size:13px;">已預設記為答錯（歸零）</span>
          </div>
          ${renderExplanationAndMnemonic(q)}
          <div class="feedback-grid-2">
            <button class="fb-btn fb-next-wrong" data-action="mcq-wrong-next" type="button">
              <strong>下一題</strong>
              <span>已記為答錯・本輪重出</span>
            </button>
            <button class="fb-btn fb-fuzzy" data-action="mcq-wrong-to-fuzzy" type="button">
              <strong>答對但不熟</strong>
              <span>保留原連對・優先重出</span>
            </button>
          </div>
        </div>
      `;
    }
  }

  return `
    <p class="quiz-question">${escapeHtml(q.question)}</p>
    <div class="mcq-options">${optsHtml}</div>
    ${revealHtml}
    ${!revealed ? '<div class="kbd-hint">鍵盤捷徑：按 A–D 或 1–4 直接作答</div>' : ''}
  `;
}

function renderQaBody(q, cardState, isRetry) {
  const { revealed } = cardState;
  if (!revealed) {
    return `
      <p class="quiz-question">${escapeHtml(q.question)}</p>
      <button class="btn btn-primary btn-block" data-action="qa-reveal" type="button">顯示答案</button>
      <div class="kbd-hint">鍵盤捷徑：按空白鍵顯示答案</div>
    `;
  }
  return `
    <p class="quiz-question">${escapeHtml(q.question)}</p>
    <div class="reveal-panel" style="margin-top:0;padding-top:0;border-top:none;">
      <div class="answer-box">
        <div class="answer-box-label">參考答案</div>
        ${escapeHtml(q.answer)}
      </div>
      ${renderExplanationAndMnemonic(q)}
      ${renderThreeFeedbackButtons(isRetry)}
    </div>
  `;
}

function renderFillBody(q, cardState, isRetry) {
  const blanks = q.blanks || [];
  const values = cardState.fillValues || blanks.map(() => '');
  const revealed = cardState.revealed;
  const parts = splitFillStem(q.question);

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
      ${renderThreeFeedbackButtons(isRetry)}
    </div>
  `;
}

function renderMatchBody(q, cardState, isRetry) {
  const pairs = q.pairs || [];
  const rightOrder = cardState.matchRightOrder || pairs.map((_, i) => i);
  const userMatches = cardState.matchPairs || {}; // leftIdx -> rightIdx
  const selected = cardState.matchSelected; // { side: 'L'|'R', idx: number } | null
  const revealed = cardState.revealed;
  const skippedReveal = cardState.matchSkipped;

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
      ${renderThreeFeedbackButtons(isRetry, suggestedOutcome)}
    </div>
  `;
}

export function renderQuizView(store, session) {
  if (session.finished) {
    const s = session.summary;
    return `
      <div class="card stack-md" style="text-align:center;padding:28px 20px;">
        <div class="empty-hero-icon" style="margin-bottom:4px;" aria-hidden="true">✓</div>
        <h2 style="margin:0;">本輪刷題完成！</h2>
        <p class="helper-text">作答進度已儲存至本機${store.settings.gasUrl ? '，並自動背景同步至 Google Sheets' : ''}。</p>
        <div class="stats-grid" style="grid-template-columns:repeat(4,1fr);">
          <div class="stat-box">
            <div class="stat-num ok">${s.solid}</div>
            <div class="stat-label">穩穩答對</div>
          </div>
          <div class="stat-box">
            <div class="stat-num" style="color:var(--warn-text);">${s.fuzzy}</div>
            <div class="stat-label">不熟</div>
          </div>
          <div class="stat-box">
            <div class="stat-num err">${s.wrong}</div>
            <div class="stat-label">答錯</div>
          </div>
          <div class="stat-box">
            <div class="stat-num ok">${s.newlyMastered}</div>
            <div class="stat-label">新畢業</div>
          </div>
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

  let bodyHtml = '';
  if (q.type === 'mcq') bodyHtml = renderMcqBody(q, session.cardState, item.isRetry);
  else if (q.type === 'qa') bodyHtml = renderQaBody(q, session.cardState, item.isRetry);
  else if (q.type === 'fill') bodyHtml = renderFillBody(q, session.cardState, item.isRetry);
  else if (q.type === 'match') bodyHtml = renderMatchBody(q, session.cardState, item.isRetry);

  return `
    <div>
      <div class="quiz-header">
        <div class="quiz-header-left">
          <button class="btn btn-ghost btn-sm" data-action="exit-quiz" type="button">← 結束</button>
          <span class="tag">${escapeHtml(q.subject)}</span>
          <span class="tag">${escapeHtml(TYPE_LABELS[q.type] || q.type)}</span>
          ${item.isRetry ? '<span class="tag tag-warn">本輪複習</span>' : ''}
        </div>
        <div class="quiz-header-right">
          <span class="streak-dots" title="連對進度 ${progress.streak}/${target}">連對 ${renderStreakDots(progress.streak, target)}</span>
          <span>${String(session.index + 1).padStart(2, '0')} / ${String(session.queue.length).padStart(2, '0')}</span>
        </div>
      </div>

      <div class="quiz-progress-thin">
        <div class="quiz-progress-thin-fill" style="width:${pct}%;"></div>
      </div>

      <article class="card quiz-card">
        ${bodyHtml}
      </article>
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
      return `
        <div class="item-card">
          <button class="item-card-summary" data-action="toggle-mistake-item" data-id="${escapeHtml(q.id)}" type="button" aria-expanded="${expanded}">
            <div class="item-card-meta">
              <div class="item-card-tags">
                <span class="tag">${escapeHtml(q.subject)}</span>
                <span class="tag">${escapeHtml(TYPE_LABELS[q.type] || q.type)}</span>
                ${statusTag}
              </div>
              <span style="font-size:12px;color:var(--muted);">${expanded ? '收合 ▲' : '展開 ▼'}</span>
            </div>
            <div class="item-card-q">${escapeHtml(q.question)}</div>
          </button>
          ${
            expanded
              ? `
                <div class="item-card-detail">
                  ${renderAnswerDetailBlock(q)}
                  ${q.explanation ? `<div><strong>解析：</strong>${escapeHtml(q.explanation)}</div>` : ''}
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
export function renderBankView(store, bankState) {
  const active = store.getActiveQuestions();
  const isImport = bankState.subtab === 'import';

  let contentHtml = '';
  if (isImport) {
    const resultHtml = bankState.lastImportResult
      ? (() => {
          const r = bankState.lastImportResult;
          if (!r.ok) {
            return `<div class="result-banner err">${escapeHtml(r.error)}</div>`;
          }
          const errList = r.errors.length
            ? `<ul style="margin:6px 0 0 18px;font-size:13px;">${r.errors.slice(0, 8).map((e) => `<li>${escapeHtml(e)}</li>`).join('')}</ul>`
            : '';
          return `
            <div class="result-banner ${r.skipped > 0 ? 'warn' : 'ok'}" style="display:block;">
              <div>匯入完成：新增 ${r.added} 題、更新 ${r.updated} 題（保留既有進度）${r.skipped > 0 ? `、略過 ${r.skipped} 題` : ''}</div>
              ${errList}
            </div>
          `;
        })()
      : '';

    contentHtml = `
      <section class="card stack-md">
        <div>
          <h2 class="section-title">批次匯入題庫（JSON）</h2>
          <p class="helper-text">支援 <code>mcq</code>（選擇）、<code>qa</code>（問答）、<code>fill</code>（填充）、<code>match</code>（配對）四種題型。相同 <code>id</code> 會自動更新題目內容並完整保留你的連對進度。</p>
        </div>

        <label class="dropzone" id="json-dropzone">
          <input type="file" id="json-file-input" accept=".json,application/json" class="hidden" />
          <div style="font-weight:600;margin-bottom:4px;">點擊選擇或拖曳 .json 題庫檔案</div>
          <div class="helper-text">支援 UTF-8 編碼之 JSON 陣列檔案</div>
        </label>

        <div class="field">
          <label for="json-paste-area">或直接貼上 JSON 文字</label>
          <textarea id="json-paste-area" class="textarea" placeholder='[{"id": "tcm_001", "subject": "方劑學-解表劑", "type": "mcq", ...}]'>${escapeHtml(bankState.pasteText)}</textarea>
        </div>

        <div class="btn-row">
          <button class="btn btn-primary" data-action="import-json" type="button">匯入題庫</button>
          <button class="btn btn-secondary" data-action="copy-json-template" type="button">複製四題型標準 JSON 範本</button>
          <button class="btn btn-ghost" data-action="clear-import-text" type="button">清空輸入框</button>
        </div>

        ${resultHtml}
      </section>
    `;
  } else {
    const query = (bankState.search || '').trim().toLowerCase();
    const subjects = Array.from(new Set(active.map((q) => q.subject))).sort();
    const filtered = active.filter((q) => {
      if (bankState.subject !== 'all' && q.subject !== bankState.subject) return false;
      if (bankState.type !== 'all' && q.type !== bankState.type) return false;
      if (query) {
        const hay = `${q.id} ${q.subject} ${q.question} ${q.answer} ${(q.blanks || []).join(' ')} ${(q.pairs || []).map((p) => p.left + p.right).join(' ')}`.toLowerCase();
        if (!hay.includes(query)) return false;
      }
      return true;
    });

    const masteredInFilter = filtered.filter((q) => store.getProgress(q.id).status === 'mastered').length;

    const listHtml =
      filtered.length === 0
        ? `<div class="card"><p class="helper-text" style="text-align:center;">沒有符合條件的題目。</p></div>`
        : filtered
            .slice(0, 120)
            .map((q) => {
              const p = store.getProgress(q.id);
              const expanded = bankState.expandedIds.has(q.id);
              const statusBadge =
                p.status === 'mastered'
                  ? '<span class="tag tag-ok">已畢業</span>'
                  : p.isWrong && p.streak === 0
                    ? '<span class="tag tag-err">錯題</span>'
                    : p.unfamiliar
                      ? '<span class="tag tag-warn">不熟</span>'
                      : `<span class="tag">連對 ${p.streak}/${store.settings.masteryTarget}</span>`;

              return `
                <div class="item-card">
                  <button class="item-card-summary" data-action="toggle-bank-item" data-id="${escapeHtml(q.id)}" type="button" aria-expanded="${expanded}">
                    <div class="item-card-meta">
                      <div class="item-card-tags">
                        <span class="tag">${escapeHtml(q.subject)}</span>
                        <span class="tag">${escapeHtml(TYPE_LABELS[q.type] || q.type)}</span>
                        ${statusBadge}
                      </div>
                      <span style="font-size:12px;color:var(--muted);font-family:var(--font-mono);">${escapeHtml(q.id)}</span>
                    </div>
                    <div class="item-card-q">${escapeHtml(q.question)}</div>
                  </button>
                  ${
                    expanded
                      ? `
                        <div class="item-card-detail">
                          ${renderAnswerDetailBlock(q)}
                          ${q.explanation ? `<div><strong>解析：</strong>${escapeHtml(q.explanation)}</div>` : ''}
                          ${q.mnemonic ? `<div class="mnemonic-box"><strong>口訣：</strong>${escapeHtml(q.mnemonic)}</div>` : ''}
                          <div style="display:flex;justify-content:flex-end;gap:8px;padding-top:4px;">
                            <button class="btn btn-danger-outline btn-sm" data-action="delete-question" data-id="${escapeHtml(q.id)}" type="button">刪除此題</button>
                          </div>
                        </div>
                      `
                      : ''
                  }
                </div>
              `;
            })
            .join('');

    contentHtml = `
      <div class="stack-md">
        <section class="card stack-sm">
          <div class="field">
            <label for="bank-search">搜尋題庫</label>
            <input id="bank-search" class="input" type="search" value="${escapeHtml(bankState.search)}" placeholder="輸入題目關鍵字、科目或 ID…" />
          </div>

          <div class="btn-row">
            <select id="bank-subject-select" class="select" aria-label="篩選科目">
              <option value="all">全部科目（${active.length} 題）</option>
              ${subjects
                .map((s) => `<option value="${escapeHtml(s)}" ${bankState.subject === s ? 'selected' : ''}>${escapeHtml(s)}</option>`)
                .join('')}
            </select>
            <select id="bank-type-select" class="select" aria-label="篩選題型">
              <option value="all" ${bankState.type === 'all' ? 'selected' : ''}>全部題型</option>
              ${['mcq', 'qa', 'fill', 'match']
                .map((t) => `<option value="${t}" ${bankState.type === t ? 'selected' : ''}>${TYPE_LABELS[t]}題</option>`)
                .join('')}
            </select>
          </div>

          <div class="btn-row">
            <button class="btn btn-secondary btn-sm" data-action="reset-mastered-filtered" type="button" ${masteredInFilter === 0 ? 'disabled' : ''}>
              重設已畢業（${masteredInFilter} 題）以便考前重刷
            </button>
            <button class="btn btn-secondary btn-sm" data-action="export-backup-json" type="button" ${active.length === 0 ? 'disabled' : ''}>
              下載題庫 JSON 備份
            </button>
          </div>
        </section>

        <section class="stack-sm">
          ${filtered.length > 120 ? `<p class="helper-text">共 ${filtered.length} 題，目前顯示前 120 題，請使用上方搜尋縮小範圍。</p>` : ''}
          ${listHtml}
        </section>
      </div>
    `;
  }

  return `
    <div class="stack-md">
      <div class="subtabs" role="tablist">
        <button class="subtab ${isImport ? 'active' : ''}" data-action="bank-subtab" data-val="import" type="button" role="tab" aria-selected="${isImport}">批次匯入 JSON</button>
        <button class="subtab ${!isImport ? 'active' : ''}" data-action="bank-subtab" data-val="manage" type="button" role="tab" aria-selected="${!isImport}">題庫管理（${active.length}）</button>
      </div>
      ${contentHtml}
    </div>
  `;
}

/* ============================================================
   5. SETTINGS VIEW
   ============================================================ */
export function renderSettingsView(store, syncInfo) {
  const s = store.settings;
  const lastSyncStr = store.meta.lastSyncAt
    ? new Date(store.meta.lastSyncAt).toLocaleString('zh-TW', { hour12: false })
    : '尚未同步';

  return `
    <div class="stack-md">
      <!-- Mastery Target -->
      <section class="card stack-sm">
        <h2 class="section-title" style="margin:0;">連對畢業門檻</h2>
        <p class="helper-text">同一題在獨立刷題輪次中連續「穩穩答對」達指定次數後，將自動標記為已畢業並移出常規刷題。</p>
        <div class="segmented" role="group" aria-label="畢業連對次數">
          <button class="${s.masteryTarget === 2 ? 'active' : ''}" data-action="set-mastery" data-val="2" type="button">連對 2 次畢業</button>
          <button class="${s.masteryTarget === 3 ? 'active' : ''}" data-action="set-mastery" data-val="3" type="button">連對 3 次畢業</button>
        </div>
      </section>

      <!-- Google Apps Script Sync -->
      <section class="card stack-sm">
        <h2 class="section-title" style="margin:0;">Google Sheets 跨裝置雙向同步</h2>
        <p class="helper-text">將你部署好的 Google Apps Script Web App 網址貼在下方。開啟 App、完成一輪刷題或匯入新題庫時，若有連線會自動背景合併最新進度（單題 <code>updatedAt</code> 自動比對不互蓋）。</p>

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
          <button class="btn btn-secondary" data-action="reset-all-mastered" type="button">重設全部已畢業題目</button>
        </div>
        <div style="padding-top:4px;">
          <button class="btn btn-danger-outline btn-block" data-action="reset-all-progress" type="button">清空全部作答紀錄與連對進度</button>
        </div>
      </section>
    </div>
  `;
}
