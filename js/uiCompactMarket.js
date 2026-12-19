'use strict';
/* global UiBuildMenu */

// A second presentation of the shared purchase policy, never a second market.
const UiCompactMarket = (() => {
    const buildMenu = typeof UiBuildMenu !== 'undefined' ? UiBuildMenu : require('./uiBuildMenu');
    const colorNames = Object.freeze({ blue: '青', green: '緑', red: '赤', purple: '紫' });

    const triggerNames = Object.freeze({
        blue: '誰の手番でも', green: '自分の手番', red: '相手の手番', purple: '自分の手番',
    });

    // The shared policy decides whether the purchase is legal. Only show
    // affordability warnings when this player can actually choose a purchase.
    function purchaseLabel(cost, coins, canBuild, { browsing, built = false, owned = false }, escape) {
        const price = `建設${escape(cost)}コイン`;
        if (built) return { status: '建設済', html: '建設済', unavailable: false };
        const unavailable = !canBuild && !browsing;
        const shortage = unavailable && coins < cost;
        const reason = shortage ? `あと${escape(cost - coins)}コイン` : unavailable && owned ? '所有済み' : '';
        const status = canBuild ? `${escape(cost)}コインで建設可能`
            : shortage ? `${reason}、${price}`
                : reason ? `紫施設はすでに所有済みのため建設できません、${price}`
                    : `現在は建設できません、${price}`;
        const costLabel = canBuild ? `${escape(cost)}コインで建設` : price;
        const html = `<span class="compact-market-price-cost">${costLabel}</span>` +
            (reason ? `<span class="compact-market-price-reason">${reason}</span>` : '');
        return { status, html, unavailable };
    }

    function purchaseButton(action, identity, canBuild, label, price) {
        return `<button type="button" class="compact-market-buy${canBuild ? ' can-afford' : ''}" data-action="${action}" ${identity}${canBuild ? '' : ' disabled'} aria-label="${label}"><span class="compact-market-price"${price.unavailable ? ' data-build-status="unavailable"' : ''}>${price.html}</span></button>`;
    }

    function renderFacility(card, stock, canBuildThis, highlighted, options) {
        const { escapeHtml, getEffectText } = options;
        const escape = value => escapeHtml(String(value));
        const name = escape(card.name);
        const identity = `data-card-name="${name}"`;
        const matchesRoll = Number.isInteger(options.activeDiceValue) &&
            Array.isArray(card.diceNums) && card.diceNums.includes(options.activeDiceValue);
        const color = buildMenu.safeCardColorName(card.color);
        const colorName = colorNames[color] || '不明';
        const trigger = triggerNames[color] || '';
        const art = options.renderFacilityArt || buildMenu.renderFacilityArt;
        const effect = escape(getEffectText(card));
        const summary = escape(getEffectText(card, true));
        const price = purchaseLabel(card.cost, options.current?.coins, canBuildThis, {
            browsing: !options.canBuildCardAction,
            owned: card.color === 'purple' && options.current?.countCardIncludingDormant?.(card.name) > 0,
        }, escape);
        const dice = escape(card.diceNums.join('・'));
        const matchNotice = matchesRoll ? `。今回の出目${escape(options.activeDiceValue)}に一致。今建設しても、この出目では発動しません` : '';
        const label = `${colorName}、${escape(card.category)}。出目${dice}${matchNotice}。${price.status}。残り${escape(stock)}枚。${trigger}、${effect}`;
        const refill = highlighted ? ' · 補充' : '';
        return `<article class="compact-market-item compact-market-${color}${price.unavailable ? ' compact-market-unavailable' : ''}${highlighted ? ' compact-market-refilled' : ''}${matchesRoll ? ' compact-market-roll-match' : ''}">
            <button type="button" class="compact-market-detail" data-action="showCardDetail" ${identity} aria-haspopup="dialog" aria-label="${name}の詳細を開く。${label}">
                <span class="compact-market-dice">${dice}</span>
                <span class="compact-market-kind"><span class="card-family-mark" data-category="${escape(card.category)}" aria-hidden="true"></span>${colorName} · ${escape(card.category)}</span>
                <span class="compact-market-stock" data-short-stock="残${escape(stock)}${refill}">残り${escape(stock)}枚${refill}</span>
                <span class="compact-market-art" aria-hidden="true">${art(card.name, false, card.category)}</span>
                <strong class="compact-market-name">${name}</strong>
                <span class="compact-market-effect"><b>${trigger}</b> ${summary}</span>
            </button>
            ${purchaseButton('buildCard', identity, canBuildThis, `${name}。${label}`, price)}
        </article>`;
    }

    function renderLandmark(name, built, cost, canBuildThis, options) {
        const { escapeHtml, getLandmarkEffectText } = options;
        const escape = value => escapeHtml(String(value));
        const safeName = escape(name);
        const identity = `data-landmark-name="${safeName}"`;
        const effect = escape(getLandmarkEffectText(name));
        const renderArt = options.renderFacilityArt || buildMenu.renderFacilityArt;
        const price = purchaseLabel(cost, options.currentCoins, canBuildThis, {
            browsing: !options.canBuildLandmarkAction, built,
        }, escape);
        const label = `${price.status}。${effect}`;
        return `<article class="compact-market-item compact-market-landmark${built ? ' compact-market-built' : price.unavailable ? ' compact-market-unavailable' : ''}">
            <button type="button" class="compact-market-detail" data-action="showLandmarkDetail" ${identity} aria-haspopup="dialog" aria-label="${safeName}の詳細を開く。${label}">
                <span class="compact-market-art" aria-hidden="true">${renderArt(name, true)}</span>
                <strong class="compact-market-name">${safeName}</strong>
                <span class="compact-market-effect">${effect}</span>
            </button>
            ${purchaseButton('buildLandmark', identity, canBuildThis, `${safeName}、${label}`, price)}
        </article>`;
    }

    function buildFacilityListing(options) {
        const browseAll = options.cardFilter === 'affordable' && !options.canBuildCardAction;
        let count = 0;
        const html = buildMenu.buildVisibleCardButtonsHtml({
            ...options,
            cardFilter: browseAll ? '' : options.cardFilter,
            renderBuildCardButton: (card, stock, canBuildThis, highlighted) => {
                count++;
                return renderFacility(card, stock, canBuildThis, highlighted, options);
            },
        }) || buildMenu.buildCardEmptyStateHtml(options.cardFilter);
        return { html, count, browseAll };
    }

    function buildFacilitiesHtml(options) {
        return buildFacilityListing(options).html;
    }

    function buildLandmarksHtml(options) {
        return buildMenu.buildLandmarkButtonsHtml({
            ...options,
            renderLandmarkBuildButton: (name, built, cost, canBuildThis) =>
                renderLandmark(name, built, cost, canBuildThis, options),
        });
    }

    function buildHtml(options) {
        const filter = options.filterBtnsHtml ?? buildMenu.buildCardFilterBarHtml(options.cardFilter);
        const note = options.cardFilter === 'affordable' && !options.canBuildCardAction
            ? '<p class="compact-market-browse-note">今は全施設を表示 · 建設時は建てられる施設のみ表示</p>' : '';
        const listing = buildFacilityListing(options);
        // Count the shared policy's current stocked, enabled facility types,
        // never the full catalogue, waiting deck or landmark goals.
        let total = listing.count;
        if (options.cardFilter && !listing.browseAll) {
            total = 0;
            buildMenu.buildVisibleCardButtonsHtml({ ...options, cardFilter: '',
                renderBuildCardButton: () => { total++; return ''; } });
        }
        const filterLabel = { blue: '青', green: '緑', red: '赤', purple: '紫', affordable: '建設可' }[options.cardFilter] || '';
        const context = filterLabel && !listing.browseAll ? `${filterLabel} ${listing.count}/${total}種` : `全${total}種`;
        const contextDescription = `在庫のある施設${total}種のうち${listing.count}種を一覧に表示。売切れ・対象外の施設とランドマークは含みません`;
        return `<section class="compact-market" aria-label="中央市場"><header class="compact-market-header"><h2>中央市場</h2><button type="button" class="compact-market-expand" data-action="expandMarket" aria-controls="cardboardMarketDialog" aria-haspopup="dialog" aria-expanded="false" aria-label="中央市場を大きく表示">市場</button>${options.undoBtn || ''}</header>${options.marketStatusHtml || ''}<details class="compact-market-filter-disclosure"><summary title="${options.escapeHtml(contextDescription)}" aria-label="絞込：${options.escapeHtml(context)}。${options.escapeHtml(contextDescription)}">絞込：${options.escapeHtml(context)}</summary><nav class="compact-market-filters" aria-label="施設の絞り込み">${filter}</nav></details><div class="compact-market-browse-guidance"${note ? '' : ' hidden'}>${note}</div><div class="compact-market-facilities" role="region" aria-label="中央市場の施設一覧" tabindex="0">${listing.html}</div><details class="compact-market-goal-disclosure"><summary>ランドマーク</summary><section class="compact-market-goals" aria-label="自分のランドマーク建設"><h3>ランドマーク</h3><div class="compact-market-landmarks">${buildLandmarksHtml(options)}</div></section></details></section>`;
    }

    function canSeeMarketButton(button, shelf) {
        // Use rendered coordinates throughout, including a scaled table or pinch zoom.
        const rect = button.getBoundingClientRect();
        const bounds = shelf.getBoundingClientRect();
        const container = shelf.closest('#cardboardMarketDialog, #cardboardTableViewport');
        const panel = container?.getBoundingClientRect() || bounds;
        const header = container?.id === 'cardboardMarketDialog'
            ? container.querySelector('.cardboard-market-dialog-header') : null;
        const panelTop = Math.max(panel.top, header?.getBoundingClientRect().bottom ?? panel.top);
        const screen = globalThis.visualViewport;
        const left = screen?.offsetLeft || 0;
        const top = screen?.offsetTop || 0;
        const width = screen?.width ?? globalThis.innerWidth ?? Infinity;
        const height = screen?.height ?? globalThis.innerHeight ?? Infinity;
        const visibleWidth = Math.min(rect.right, bounds.right, panel.right, left + width) -
            Math.max(rect.left, bounds.left, panel.left, left);
        const visibleHeight = Math.min(rect.bottom, bounds.bottom, panel.bottom, top + height) -
            Math.max(rect.top, bounds.top, panelTop, top);
        // Reject a sliver, but allow a button larger than the available viewport.
        return visibleWidth > 0 && visibleHeight > 0 &&
            visibleWidth >= Math.min(rect.width, bounds.width, panel.width, width) / 2 &&
            visibleHeight >= Math.min(rect.height, bounds.height, panel.bottom - panelTop, height) / 2;
    }

    function navigateShelf(event, reducedMotion) {
        if (event.altKey || event.ctrlKey || event.metaKey) return;
        const source = event.target;
        const shelf = source.closest?.('.compact-market-facilities, .compact-market-landmarks');
        if (!shelf) return;
        const button = source.closest('button');
        const activate = event.key === 'Enter' || event.key === ' ';
        if (activate && button) {
            if (event.repeat) {
                event.preventDefault();
            } else if (!canSeeMarketButton(button, shelf)) {
                event.preventDefault();
                button.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
            }
            return;
        }
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
        if (!shelf.matches('.compact-market-facilities') || shelf.scrollWidth <= shelf.clientWidth + 1) return;
        event.preventDefault();
        const direction = event.key === 'ArrowRight' ? 1 : -1;
        if (button) {
            const selector = button.classList.contains('compact-market-detail')
                ? '.compact-market-detail' : '.compact-market-buy:not(:disabled)';
            const buttons = Array.from(shelf.querySelectorAll(selector));
            const target = buttons[buttons.indexOf(button) + direction] || button;
            target.focus({ preventScroll: true });
            target.closest('.compact-market-item').scrollIntoView({
                block: 'nearest', inline: 'nearest', behavior: 'instant',
            });
            return;
        }
        const firstItem = shelf.querySelector('.compact-market-item');
        const step = Math.max(160, Math.round(firstItem?.getBoundingClientRect?.().width || shelf.clientWidth * 0.8));
        shelf.scrollBy({ left: direction * step, behavior: reducedMotion ? 'auto' : 'smooth' });
    }

    return Object.freeze({ navigateShelf, buildHtml, buildFacilitiesHtml, buildLandmarksHtml });
})();
if (typeof module !== 'undefined' && module.exports) module.exports = UiCompactMarket;
if (typeof window !== 'undefined') window.UiCompactMarket = UiCompactMarket;
