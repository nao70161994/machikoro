'use strict';

function requireFunction(value, name) {
    if (typeof value !== 'function') throw new TypeError(name + ' must be a function');
    return value;
}

function statsModeLabel(mode) {
    if (mode === 'local') return 'ローカル';
    if (mode === 'online') return 'オンライン';
    if (mode === 'standard') return '通常市場';
    if (mode === 'ten-type') return '公式10種類市場';
    return '全体';
}

function statsFilters(viewKey) {
    if (viewKey === 'standard' || viewKey === 'ten-type') {
        return Object.freeze({ mode: 'all', marketRule: viewKey });
    }
    const [rawMode, rawMarketRule] = String(viewKey || 'all').split('|');
    return Object.freeze({
        mode: ['all', 'local', 'online'].includes(rawMode) ? rawMode : 'all',
        marketRule: ['standard', 'ten-type'].includes(rawMarketRule) ? rawMarketRule : 'all',
    });
}

function combinedStatsLabel(filters) {
    const labels = [];
    if (filters.mode !== 'all') labels.push(statsModeLabel(filters.mode));
    if (filters.marketRule !== 'all') labels.push(statsModeLabel(filters.marketRule));
    return labels.length ? labels.join(' × ') : '全体';
}

function emptyStatsBucket() {
    return { totalGames: 0, wins: 0, totalTurns: 0, totalFinalCoins: 0,
        totalFinalFacilities: 0, totalFinalLandmarks: 0, cardStats: {}, landmarkStats: {} };
}

function statsFilterSelection(stats, filter) {
    if (!filter) return null;
    // Older callers supplied only the label. New buttons always supply kind.
    if (typeof filter !== 'string') return filter;
    const kind = filter.startsWith('人数:') ? 'count'
        : Object.hasOwn(stats.players, filter) ? 'player' : 'cpu';
    return { kind, value: filter };
}

function statsBucket(stats, viewMode, playerFilter) {
    const selected = statsFilterSelection(stats, playerFilter);
    if (selected) {
        const { kind, value } = selected;
        if (kind === 'count') return stats.playerCounts?.[value.slice(3)] || emptyStatsBucket();
        const group = kind === 'player' ? stats.players : stats.cpuTypes;
        return Object.hasOwn(group, value) ? group[value] : emptyStatsBucket();
    }
    const filters = statsFilters(viewMode);
    if (filters.marketRule !== 'all') {
        if (filters.mode !== 'all') {
            return stats.combinations && stats.combinations[filters.mode] &&
                stats.combinations[filters.mode][filters.marketRule] || emptyStatsBucket();
        }
        return stats.marketRules && stats.marketRules[filters.marketRule] || emptyStatsBucket();
    }
    return stats[filters.mode] || emptyStatsBucket();
}

function statsFilterDisplay(kind, value) {
    const group = { player: 'プレイヤー別', cpu: 'CPU別', count: '人数別' };
    const title = kind === 'count' ? `${value.slice(3)}人戦` : value;
    return { title, label: `${group[kind]}・${title}` };
}

function buildFilterTabsHtml(stats, viewMode, playerFilter, escapeHtml, hasResult = false) {
    const escape = requireFunction(escapeHtml, 'escapeHtml');
    const playerNames = Object.keys(stats.players).sort((a, b) => a.localeCompare(b, 'ja'));
    const cpuLabels = Object.keys(stats.cpuTypes).sort((a, b) => a.localeCompare(b, 'ja'));
    const playerCounts = Object.keys(stats.playerCounts || {}).sort((a, b) => Number(a) - Number(b));
    const filters = statsFilters(viewMode);
    const selected = statsFilterSelection(stats, playerFilter);
    function filterButton(kind, value) {
        const { title, label } = statsFilterDisplay(kind, value);
        const pressed = selected?.kind === kind && selected.value === value;
        const classes = ['stats-player-btn', kind === 'cpu' ? 'cpu' : '', pressed ? 'active' : ''].filter(Boolean);
        const description = pressed && hasResult ? ' aria-describedby="statsWinRateLabel statsWinRate"' : '';
        return `<button class="${classes.join(' ')}" data-action="setStatsPlayerFilter" data-filter-kind="${kind}" aria-label="${escape(label)}" data-player-name="${escape(value)}" aria-pressed="${pressed}"${description}>${escape(title)}</button>`;
    }
    const modePressed = mode => !playerFilter && filters.mode === mode;
    const marketPressed = rule => !playerFilter && filters.marketRule === rule;
    return `
        <div class="stats-filter-tabs">
            <button class="stats-filter-btn ${modePressed('all') ? 'active' : ''}" data-action="setStatsViewMode" data-stats-mode="all" aria-pressed="${modePressed('all')}">全体</button>
            <button class="stats-filter-btn ${modePressed('local') ? 'active' : ''}" data-action="setStatsViewMode" data-stats-mode="local" aria-pressed="${modePressed('local')}">ローカル</button>
            <button class="stats-filter-btn ${modePressed('online') ? 'active' : ''}" data-action="setStatsViewMode" data-stats-mode="online" aria-pressed="${modePressed('online')}">オンライン</button>
        </div>
        <div class="stats-filter-group-label">市場ルール別</div><div class="stats-filter-tabs stats-market-filters">
            <button class="stats-filter-btn ${marketPressed('all') ? 'active' : ''}" data-action="setStatsMarketRule" data-market-rule="all" aria-pressed="${marketPressed('all')}">すべて</button>
            <button class="stats-filter-btn ${marketPressed('standard') ? 'active' : ''}" data-action="setStatsMarketRule" data-market-rule="standard" aria-pressed="${marketPressed('standard')}">通常市場</button>
            <button class="stats-filter-btn ${marketPressed('ten-type') ? 'active' : ''}" data-action="setStatsMarketRule" data-market-rule="ten-type" aria-label="公式10種類市場" aria-pressed="${marketPressed('ten-type')}">公式10種</button>
        </div>
        ${playerNames.length ? `<div class="stats-filter-group-label">プレイヤー別</div><div class="stats-player-filters">
            ${playerNames.map(name => filterButton('player', name)).join('')}
        </div>` : ''}
        ${cpuLabels.length ? `<div class="stats-filter-group-label">CPU別</div><div class="stats-player-filters">
            ${cpuLabels.map(name => filterButton('cpu', name)).join('')}
        </div>` : ''}
        ${playerCounts.length ? `<div class="stats-filter-group-label">人数別</div><div class="stats-player-filters">
            ${playerCounts.map(count => filterButton('count', `人数:${count}`)).join('')}
        </div>` : ''}
        ${playerFilter ? `<div class="stats-player-filters"><button class="stats-player-btn clear" data-action="setStatsPlayerFilter" data-player-name="">解除</button></div>` : ''}
    `;
}

function buildCardRowsHtml(bucket, escapeHtml) {
    const escape = requireFunction(escapeHtml, 'escapeHtml');
    const cardEntries = Object.entries(bucket.cardStats)
        .map(([name, result]) => {
            const total = result.winWith + result.loseWith;
            return { name, total, rate: total > 0 ? result.winWith / total : 0 };
        })
        .filter(entry => entry.total >= 3)
        .sort((a, b) => b.rate - a.rate);

    const rows = cardEntries.slice(0, 15).map((entry, index) => {
        const pct = Math.round(entry.rate * 100);
        const accessibleLabel = escape(`第${index + 1}位、${entry.name}、勝者の保有分${pct}%、${entry.total}枚`);
        return `<div class="stats-card-row" role="listitem" aria-label="${accessibleLabel}">
            <span class="stats-rank">${index + 1}</span>
            <span class="stats-card-name">${escape(entry.name)}</span>
            <div class="stats-bar-wrap" aria-hidden="true"><div class="stats-bar" style="width:${pct}%"></div></div>
            <span class="stats-pct">${pct}%</span>
            <span class="stats-count">${entry.total}枚</span>
        </div>`;
    }).join('');
    return rows
        ? `<div class="stats-cards" role="list" aria-label="勝者の保有枚数比">${rows}</div>`
        : '<div class="stats-empty">合計3枚以上のデータがまだありません</div>';
}

function buildLandmarkRowsHtml(bucket, escapeHtml) {
    const escape = requireFunction(escapeHtml, 'escapeHtml');
    const rows = Object.entries(bucket.landmarkStats)
        .map(([name, result], index) => {
            const total = result.winWith + result.loseWith;
            const pct = total > 0 ? Math.round(result.winWith / total * 100) : 0;
            const accessibleLabel = escape(`第${index + 1}項目、${name}、勝率${pct}%、${total}席`);
            return `<div class="stats-card-row" role="listitem" aria-label="${accessibleLabel}">
                <span class="stats-card-name">${escape(name)}</span>
                <div class="stats-bar-wrap" aria-hidden="true"><div class="stats-bar stats-bar-lm" style="width:${pct}%"></div></div>
                <span class="stats-pct">${pct}%</span>
                <span class="stats-count">${total}席</span>
            </div>`;
        }).join('');
    return rows ? `<div class="stats-cards" role="list" aria-label="ランドマーク建設時勝率">${rows}</div>` : '';
}

function hasRecordedStats(value) {
    if (!value || typeof value !== 'object') return false;
    if (Number(value.totalGames) > 0) return true;
    return Object.values(value).some(hasRecordedStats);
}

function buildStatsHtml(stats, viewMode, playerFilter, escapeHtml) {
    const escape = requireFunction(escapeHtml, 'escapeHtml');
    const hasAnyStats = hasRecordedStats(stats);
    if (!hasAnyStats) {
        return `<div class="stats-empty stats-empty-onboarding">
            <strong>まだ対戦記録がありません</strong>
            <p>ゲームを最後まで遊ぶと、勝率や最終盤面をここで比較できます。</p>
            <div class="stats-empty-actions">
                <button data-ui-action="switchTab" data-tab="local">ローカルで遊ぶ</button>
                <button data-ui-action="switchTab" data-tab="online">オンラインで遊ぶ</button>
            </div>
        </div>`;
    }
    const bucket = statsBucket(stats, viewMode, playerFilter);
    const filters = statsFilters(viewMode);
    const selected = statsFilterSelection(stats, playerFilter);
    const label = selected ? statsFilterDisplay(selected.kind, selected.value).label : combinedStatsLabel(filters);
    const filterTabsHtml = buildFilterTabsHtml(stats, viewMode, playerFilter, escape, bucket.totalGames > 0);
    if (bucket.totalGames === 0) {
        return `
            ${filterTabsHtml}
            <div class="stats-empty">まだ${escape(label)}の記録がありません。<br>${filters.mode === 'online' ? 'オンライン対戦を完了すると記録されます。' : 'ゲームをプレイすると記録されます。'}</div>
        `;
    }

    const winRate = Math.round(bucket.wins / bucket.totalGames * 100);
    const avgTurns = Math.round(bucket.totalTurns / bucket.totalGames) + 1;
    const avgCoins = Math.round((bucket.totalFinalCoins || 0) / bucket.totalGames * 10) / 10;
    const avgFacilities = Math.round((bucket.totalFinalFacilities || 0) / bucket.totalGames * 10) / 10;
    const avgLandmarks = Math.round((bucket.totalFinalLandmarks || 0) / bucket.totalGames * 10) / 10;
    const cardRows = buildCardRowsHtml(bucket, escape);
    const landmarkRows = buildLandmarkRowsHtml(bucket, escape);
    return `
        ${filterTabsHtml}
        <div class="stats-mode-label">${escape(label + 'の成績')}</div>

        <div class="stats-overview">
            <div class="stats-overview-item">
                <div class="stats-big">${bucket.totalGames}</div>
                <div class="stats-ov-label">延べ参加席数</div>
            </div>
            <div class="stats-overview-item">
                <div id="statsWinRate" class="stats-big">${winRate}%</div>
                <div id="statsWinRateLabel" class="stats-ov-label">勝率</div>
            </div>
            <div class="stats-overview-item">
                <div class="stats-big">${avgTurns}</div>
                <div class="stats-ov-label">平均ターン</div>
            </div>
        </div>

        <div class="stats-section-title"><span class="stats-heading-emoji" aria-hidden="true">📊</span><svg class="stats-heading-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="icons/interface-ui.svg#chart"></use></svg> 最終盤面の平均</div>
        <div class="stats-overview stats-final-overview">
            <div class="stats-overview-item"><div class="stats-big">${avgCoins}</div><div class="stats-ov-label">コイン</div></div>
            <div class="stats-overview-item"><div class="stats-big">${avgFacilities}</div><div class="stats-ov-label">施設枚数</div></div>
            <div class="stats-overview-item"><div class="stats-big">${avgLandmarks}</div><div class="stats-ov-label">ランドマーク</div></div>
        </div>

        <div class="stats-section-title"><span class="stats-heading-emoji" aria-hidden="true">🃏</span><svg class="stats-heading-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="icons/interface-ui.svg#cards"></use></svg> 勝者の保有枚数比 <span class="stats-hint">合計3枚以上・勝者の枚数÷全保有枚数</span></div>
        ${cardRows}

        ${landmarkRows ? `<div class="stats-section-title"><span class="stats-heading-emoji" aria-hidden="true">🏛️</span><svg class="stats-heading-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="icons/interface-ui.svg#build"></use></svg> ランドマーク建設時勝率</div>
        ${landmarkRows}` : ''}

        <button data-action="clearStats" class="delete-save-btn" style="margin-top:16px;width:100%"><span class="stats-reset-emoji" aria-hidden="true">🗑</span><svg class="stats-reset-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="icons/interface-ui.svg#trash"></use></svg> 統計をリセット</button>
    `;
}

const UiStatsView = Object.freeze({
    statsModeLabel,
    statsFilters,
    combinedStatsLabel,
    statsBucket,
    buildFilterTabsHtml,
    buildCardRowsHtml,
    buildLandmarkRowsHtml,
    buildStatsHtml,
});

if (typeof module !== 'undefined' && module.exports) module.exports = UiStatsView;
if (typeof window !== 'undefined') window.UiStatsView = UiStatsView;
if (typeof globalThis !== 'undefined') globalThis.UiStatsView = UiStatsView;
