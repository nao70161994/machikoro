'use strict';
/* global UiPlayerDisplay */

const UiPendingMenu = (() => {
    function createBusinessSelectionController() {
        let currentGame = null;
        let currentKey = '';
        let values = {};
        function selections(game) {
            const key = game ? [game.currentPlayerIndex, game.turnCount, game.phase, game.pendingBusiness, game.pendingMover].join(':') : '';
            if (game !== currentGame || key !== currentKey) {
                currentGame = game;
                currentKey = key;
                values = {};
            }
            return values;
        }
        function select(game, inputId, index) {
            const selected = selections(game);
            if (!game || !Number.isInteger(index)) return false;
            const mover = inputId === 'moverCardSelect';
            if (mover ? !(game.pendingMover > 0) : !(game.pendingBusiness > 0)) return false;
            const target = inputId === 'myCardSelect' || mover ? game.currentPlayerIndex
                : (/^theirCardSelect_\d+$/.test(inputId) ? Number(inputId.slice('theirCardSelect_'.length)) : -1);
            const player = game.players[target];
            if (!player || !businessCardOptionsForPlayer(player).some(option => option.index === index)) return false;
            selected[inputId] = index;
            return true;
        }
        return Object.freeze({ selections, select });
    }

    function selectedBusinessIndex(cards, inputId, selections) {
        const selected = selections[inputId];
        return cards.some(option => option.index === selected) ? selected : (cards[0]?.index ?? 0);
    }

    function isPendingDisplayCandidate(options) {
        return options.phase === options.pendingPhase || !!options.pendingIT || options.pendingRenovation > 0;
    }

    function shouldShowForCurrentPlayer(options) {
        return isPendingDisplayCandidate(options) && !!options.isHumanTurn;
    }

    function pendingModalInteractionView(hasContent) {
        const visible = !!hasContent;
        return Object.freeze({
            body: Object.freeze({
                className: 'pending-surface-visible',
                active: visible,
            }),
            modal: Object.freeze({
                display: visible ? 'flex' : 'none',
                visibility: visible ? 'visible' : '',
                opacity: visible ? '1' : '',
                pointerEvents: visible ? 'auto' : '',
                transform: '',
            }),
            content: Object.freeze({
                visibility: visible ? 'visible' : '',
                opacity: visible ? '1' : '',
                pointerEvents: visible ? 'auto' : '',
            }),
            inner: visible ? Object.freeze({
                visibility: 'visible',
                opacity: '1',
                pointerEvents: 'auto',
            }) : null,
        });
    }

    function businessCardSelectionView(groupButtonCount, inputValue) {
        const count = Number.isInteger(groupButtonCount) && groupButtonCount > 0 ? groupButtonCount : 0;
        return Object.freeze({
            groupButtons: Object.freeze(Array.from({ length: count }, () => Object.freeze({
                selected: false,
                ariaPressed: 'false',
            }))),
            selectedButton: Object.freeze({ selected: true, ariaPressed: 'true' }),
            inputValue: inputValue ?? '',
        });
    }

    function pendingInspectHintHtml() {
        return `<p class="pending-inspect-hint">盤面を見ながら選べます。カード名から詳細を確認できます。</p>`;
    }

    function pendingHeadingHtml(motif, emoji, label, useSunsetIcons) {
        if (!useSunsetIcons) return `<p>${emoji} ${label}</p>`;
        return `<p class="pending-heading"><svg class="pending-facility-mark" viewBox="0 0 160 80" aria-hidden="true" focusable="false"><use href="icons/facility-art.svg#${motif}"></use></svg><span>${label}</span></p>`;
    }

    function pendingCoinMarkHtml(useSunsetIcons) {
        return useSunsetIcons
            ? '<svg class="pending-coin-mark" viewBox="0 0 20 20" aria-hidden="true" focusable="false"><use href="icons/interface-ui.svg#coin"></use></svg>'
            : '🪙';
    }

    function pendingTargets(game) {
        const display = typeof UiPlayerDisplay !== 'undefined' ? UiPlayerDisplay : require('./uiPlayerDisplay');
        return game.players.map((player, index) => {
            const label = display.seatDisplayName(game.players, index);
            return { player, index, label };
        }).filter(target => target.index !== game.currentPlayerIndex);
    }

    function pendingPlayerChoiceHtml(label, index, action, actionLabel, detailHtml, escapeHtml, illustrated, fallbackSuffix = actionLabel) {
        const name = escapeHtml(label);
        if (!illustrated) return `<button data-action="${action}" data-target-index="${index}">${name}${escapeHtml(fallbackSuffix)}</button>`;
        return `<button class="pending-player-choice" data-action="${action}" data-target-index="${index}" aria-label="${name}、${escapeHtml(actionLabel)}"><span class="pending-player-avatar" aria-hidden="true">${index + 1}</span><span class="pending-player-copy"><span class="pending-player-name">${name}</span><span class="pending-player-detail">${detailHtml}</span></span></button>`;
    }

    function buildPendingTvHtml(game, escapeHtml, _landmarkNames, _businessSelections, useSunsetIcons) {
        const others = pendingTargets(game);
        const coinMark = pendingCoinMarkHtml(useSunsetIcons);
        return `<div class="pending-box">${pendingHeadingHtml('tv-station', '📺', 'テレビ局：コインを奪う相手を選んでください', useSunsetIcons)}${pendingInspectHintHtml()}${others.map(({ player, index, label }) => {
            const coins = Number.isSafeInteger(player.coins) && player.coins >= 0 ? player.coins : 0;
            return pendingPlayerChoiceHtml(label, index, 'resolveTV', `コインを奪う相手・所持${coins}コイン`, `${coinMark} 所持 ${coins}コイン`, escapeHtml, useSunsetIcons, `（${coinMark}${coins}）`);
        }).join("")}</div>`;
    }

    function buildBusinessCardChipHtml(player, card, index, inputId, isSelected, escapeHtml, useSunsetIcons = false, renderFacilityArt) {
        const dormantMark = player.isDormant(card)
            ? (useSunsetIcons
                ? '<span class="bc-chip-dormant"><svg class="bc-chip-dormant-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="icons/interface-ui.svg#sleep"></use></svg><span class="screen-reader-only">休業中</span></span>'
                : ' 💤')
            : '';
        const cardLabel = useSunsetIcons && typeof renderFacilityArt === 'function'
            ? `<span class="bc-chip-art" aria-hidden="true">${renderFacilityArt(card.name, false, card.category)}</span><span class="bc-chip-copy"><span class="bc-chip-name">${escapeHtml(card.name)}</span><span class="bc-chip-category">${escapeHtml(card.category || '')}</span></span>`
            : escapeHtml(card.name);
        return `<button class="bc-chip${isSelected ? ' selected' : ''}${useSunsetIcons ? ` bc-chip-${escapeHtml(card.color || 'blue')}` : ''}" aria-pressed="${isSelected ? 'true' : 'false'}" data-action="selectBusinessCard" data-idx="${index}" data-input-id="${inputId}">${cardLabel}${dormantMark}</button>`;
    }

    function businessCardOptionsForPlayer(player) {
        return player.getMinorCards().map(card => ({ card, index: player.cards.indexOf(card) }));
    }

    function buildBusinessCardChipGroupHtml(player, cards, inputId, escapeHtml, selectedIndex = cards[0]?.index, useSunsetIcons = false, renderFacilityArt) {
        return cards.map(({ card, index }) =>
            buildBusinessCardChipHtml(player, card, index, inputId, index === selectedIndex, escapeHtml, useSunsetIcons, renderFacilityArt)
        ).join("");
    }

    function buildBusinessTargetExchangeHtml(player, playerIndex, escapeHtml, selections = {}, useSunsetIcons = false, renderFacilityArt, label = player.name) {
        const inputId = `theirCardSelect_${playerIndex}`;
        const labelId = `businessTargetLabel_${playerIndex}`;
        const theirCards = businessCardOptionsForPlayer(player);
        if (!theirCards.length) return '';
        const theirDefaultIdx = selectedBusinessIndex(theirCards, inputId, selections);
        const theirChips = buildBusinessCardChipGroupHtml(player, theirCards, inputId, escapeHtml, theirDefaultIdx, useSunsetIcons, renderFacilityArt);
        return `<div class="bc-target-group"><p id="${labelId}" class="bc-label">${escapeHtml(label)}の施設：</p><div class="bc-chip-group" role="group" aria-labelledby="${labelId}">${theirChips}</div><input type="hidden" id="${inputId}" value="${theirDefaultIdx}"><button class="bc-exchange-btn" data-action="resolveBusiness" data-target-index="${playerIndex}">⇄ ${escapeHtml(label)}と交換</button></div>`;
    }

    function buildPendingBusinessHtml(game, escapeHtml, landmarkNames, selections = {}, useSunsetIcons = false, renderFacilityArt) {
        const current = game.currentPlayer();
        const myCards = businessCardOptionsForPlayer(current);
        const others = pendingTargets(game);
        const myDefaultIdx = selectedBusinessIndex(myCards, 'myCardSelect', selections);
        const myChips = buildBusinessCardChipGroupHtml(current, myCards, 'myCardSelect', escapeHtml, myDefaultIdx, useSunsetIcons, renderFacilityArt);
        const othersHtml = others.map(({ player, index, label }) => buildBusinessTargetExchangeHtml(player, index, escapeHtml, selections, useSunsetIcons, renderFacilityArt, label)).join("");
        if (!myCards.length || !othersHtml) {
            return `<div class="pending-box">${pendingHeadingHtml('business-center', '🏢', 'ビジネスセンター：交換できる施設がありません', useSunsetIcons)}<button data-action="skipBusiness">使用しない</button></div>`;
        }
        return `<div class="pending-box">${pendingHeadingHtml('business-center', '🏢', 'ビジネスセンター：施設を交換できます', useSunsetIcons)}<section class="bc-step" aria-labelledby="businessGiveHeading"><h3 id="businessGiveHeading" class="bc-step-title">1. 渡す自分の施設</h3><p class="bc-step-help">交換に出す施設を1つ選んでください。</p><div class="bc-chip-group" role="group" aria-labelledby="businessGiveHeading">${myChips}</div><input type="hidden" id="myCardSelect" value="${myDefaultIdx}"></section><section class="bc-step" aria-labelledby="businessReceiveHeading"><h3 id="businessReceiveHeading" class="bc-step-title">2. 受け取る相手の施設</h3><p class="bc-step-help">欲しい施設を選び、その相手の交換ボタンを押してください。</p>${othersHtml}</section><button data-action="skipBusiness">使用しない</button></div>`;
    }

    function cleaningActiveCardCounts(players) {
        const counts = new Map();
        for (const player of players) {
            for (const card of player.getMinorCards()) {
                if (player.isDormant(card)) continue;
                counts.set(card.name, (counts.get(card.name) || 0) + 1);
            }
        }
        return [...counts].map(([name, count]) => Object.freeze({ name, count }));
    }

    function facilityChoiceHtml(name, detail, landmark, escapeHtml, renderFacilityArt) {
        return `<span class="pending-choice-art" aria-hidden="true">${renderFacilityArt(name, landmark)}</span><span class="pending-choice-copy"><span class="pending-choice-name">${escapeHtml(name)}</span><span class="pending-choice-detail">${escapeHtml(detail)}</span></span>`;
    }

    function buildPendingCleaningHtml(game, escapeHtml, _landmarkNames, _businessSelections, useSunsetIcons, renderFacilityArt) {
        const cardCounts = cleaningActiveCardCounts(game.players);
        return `<div class="pending-box">${pendingHeadingHtml('cleaning', '🧹', '清掃業：休業にする施設を選んでください', useSunsetIcons)}${cardCounts.map(({ name, count }) => `<button${useSunsetIcons && typeof renderFacilityArt === 'function' ? ' class="pending-facility-choice"' : ''} data-action="resolveCleaning" data-card-name="${escapeHtml(name)}">${useSunsetIcons && typeof renderFacilityArt === 'function' ? facilityChoiceHtml(name, `稼働中 ${count}枚`, false, escapeHtml, renderFacilityArt) : `${escapeHtml(name)}（${count}枚）`}</button>`).join("")}</div>`;
    }

    function buildPendingMoverHtml(game, escapeHtml, _landmarkNames, selections = {}, useSunsetIcons, renderFacilityArt) {
        const current = game.currentPlayer();
        const myCards = current.getMinorCards().map(card => ({ card, index: current.cards.indexOf(card) }));
        const others = pendingTargets(game);
        const illustrated = useSunsetIcons && typeof renderFacilityArt === 'function';
        const selectedIndex = selectedBusinessIndex(myCards, 'moverCardSelect', selections);
        const choices = illustrated
            ? `<h3 id="moverGiveHeading" class="bc-step-title">1. 渡す施設</h3><div class="bc-chip-group" role="group" aria-labelledby="moverGiveHeading">${buildBusinessCardChipGroupHtml(current, myCards, 'moverCardSelect', escapeHtml, selectedIndex, true, renderFacilityArt)}</div>`
            : '<p><label for="moverCardSelect">渡す施設：</label></p>';
        const recipientHeading = illustrated ? '<h3 class="bc-step-title">2. 受け取る相手</h3>' : '';
        return `<div class="pending-box">${pendingHeadingHtml('mover', '🚚', '引越し屋：渡す施設と相手を選んでください', useSunsetIcons)}${choices}<select id="moverCardSelect"${illustrated ? ' hidden aria-hidden="true" tabindex="-1"' : ''}>${myCards.map(({ card, index }) => `<option value="${index}"${illustrated && index === selectedIndex ? ' selected' : ''}>${escapeHtml(card.name)}${current.isDormant(card) ? '（休業中）' : ''}</option>`).join("")}</select>${recipientHeading}${others.map(({ index, label }) => pendingPlayerChoiceHtml(label, index, 'resolveMover', '施設を渡す相手', '選択した施設をこの街へ渡します', escapeHtml, illustrated, 'に渡す')).join("")}</div>`;
    }

    function buildPendingRenovationHtml(game, escapeHtml, landmarkNames, _businessSelections, useSunsetIcons, renderFacilityArt) {
        const current = game.currentPlayer();
        const reward = game.renovationReward?.() ?? 8;
        const builtLandmarks = Object.entries(current.landmarks).filter(([name, built]) => built && name !== landmarkNames.YAKUSHO).map(([name]) => name);
        return `<div class="pending-box">${pendingHeadingHtml('remodel', '🔨', `改装屋：取り壊すランドマークを選んでください（+${reward}コイン）`, useSunsetIcons)}${builtLandmarks.length > 0 ? builtLandmarks.map(name => `<button${useSunsetIcons && typeof renderFacilityArt === 'function' ? ' class="pending-facility-choice"' : ''} data-action="resolveRenovation" data-landmark-name="${escapeHtml(name)}">${useSunsetIcons && typeof renderFacilityArt === 'function' ? facilityChoiceHtml(name, `取り壊して +${reward}コイン`, true, escapeHtml, renderFacilityArt) : escapeHtml(name)}</button>`).join("") : "<p>建設済みのランドマークがありません</p>"}</div>`;
    }

    function buildPendingItHtml(game, _escapeHtml, _landmarkNames, _businessSelections, useSunsetIcons) {
        const cur = game.currentPlayer();
        const canSave = cur.coins >= 1;
        const coinMark = pendingCoinMarkHtml(useSunsetIcons);
        const heading = canSave ? 'ITベンチャー：1コイン積立しますか？' : 'ITベンチャーの積立には1コイン必要です';
        const skip = canSave ? 'スキップ' : '積み立てずに進む';
        return `<div class="pending-box">${pendingHeadingHtml('startup', '💻', heading, useSunsetIcons)}<p>現在の積立：${cur.itVentureCoins}コイン　所持：${coinMark}${cur.coins}</p><button data-action="resolveIT" data-do-save="true" ${canSave ? "" : "disabled"}>積立する（→積立${cur.itVentureCoins + 1}コイン）</button><button data-action="resolveIT" data-do-save="false">${skip}</button></div>`;
    }

    const renderers = Object.freeze([
        Object.freeze({ field: 'pendingTV', action: 'resolveTV', isActive: game => game.pendingTV > 0, buildHtml: buildPendingTvHtml }),
        Object.freeze({ field: 'pendingBusiness', action: 'resolveBusiness', isActive: game => game.pendingBusiness > 0, buildHtml: buildPendingBusinessHtml }),
        Object.freeze({ field: 'pendingCleaning', action: 'resolveCleaning', isActive: game => game.pendingCleaning > 0, buildHtml: buildPendingCleaningHtml }),
        Object.freeze({ field: 'pendingMover', action: 'resolveMover', isActive: game => game.pendingMover > 0, buildHtml: buildPendingMoverHtml }),
        Object.freeze({ field: 'pendingRenovation', action: 'resolveRenovation', isActive: game => game.pendingRenovation > 0, buildHtml: buildPendingRenovationHtml }),
        Object.freeze({ field: 'pendingIT', action: 'resolveIT', isActive: game => !!game.pendingIT, buildHtml: buildPendingItHtml }),
    ]);

    function rendererSpecs() {
        return renderers.map(spec => ({ field: spec.field, action: spec.action }));
    }

    function buildMenuHtml(game, allowedActions, nextPending, dependencies) {
        const { escapeHtml, landmarkNames } = dependencies;
        return renderers
            .filter(spec => (!nextPending || nextPending.field === spec.field) && allowedActions.has(spec.action) && spec.isActive(game))
            .map(spec => spec.buildHtml(game, escapeHtml, landmarkNames, dependencies.businessSelections || {}, dependencies.useSunsetIcons === true, dependencies.renderFacilityArt))
            .join("");
    }

    return Object.freeze({ createBusinessSelectionController, isPendingDisplayCandidate, shouldShowForCurrentPlayer, pendingModalInteractionView, businessCardSelectionView, pendingInspectHintHtml, buildBusinessCardChipHtml, businessCardOptionsForPlayer, buildBusinessCardChipGroupHtml, buildBusinessTargetExchangeHtml, buildPendingTvHtml, buildPendingBusinessHtml, cleaningActiveCardCounts, buildPendingCleaningHtml, buildPendingMoverHtml, buildPendingRenovationHtml, buildPendingItHtml, rendererSpecs, buildMenuHtml });
})();

if (typeof module !== 'undefined' && module.exports) module.exports = UiPendingMenu;
if (typeof window !== 'undefined') window.UiPendingMenu = UiPendingMenu;
if (typeof globalThis !== 'undefined') globalThis.UiPendingMenu = UiPendingMenu;
