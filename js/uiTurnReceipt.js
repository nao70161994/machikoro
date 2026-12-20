'use strict';
/* global UiPlayerDisplay */

// Shared receipt renderer. Existing plaza classes remain the visual compatibility contract.
const UiTurnReceipt = (() => {
    // A roll can be logged before the player chooses the number used for income.
    function pendingIncomeLabel(phase, phases) {
        if (!phase) return '';
        if (phase === phases.REROLL_CONFIRM) return '収支未確定（振り直し確認中）';
        if (phase === phases.HARBOR_CHOICE) return '収支未確定（港の選択中）';
        return '';
    }

    // The visible balance belongs to the viewer, including on another player's roll.
    // Keep an unresolved or incomplete receipt distinct from a valid zero.
    function marketResult(receipt, index, pending) {
        const dice = receipt.dice;
        if (!dice) return { roll: '', income: '' };
        const value = dice.harbor ? `${dice.base}→${dice.effective}` : dice.effective ?? dice.base;
        const roll = `出目 ${value}`;
        if (pending) return { roll, income: '収支未確定' };
        if (!Number.isInteger(index)) return { roll, income: '' };
        if (receipt.incomplete || !receipt.turnContextKnown) return { roll, income: '収支は内訳へ' };
        const balance = receipt.balances.find(entry => entry.index === index);
        const net = balance ? balance.income - balance.payment : 0;
        return { roll, income: `収支 ${net > 0 ? '+' : ''}${net}` };
    }

    // The modal hides the board receipt. Describe only settled transfers for this seat.
    function marketIncomeReason(receipt, index, pending) {
        if (!receipt.dice || pending || !Number.isInteger(index) || !receipt.turnContextKnown ||
                receipt.incomplete || receipt.omittedActivations) return '';
        const amounts = new Map();
        for (const { from, to, amount, subject } of receipt.activations || []) {
            if (!subject || !(amount > 0) || (from !== index && to !== index)) continue;
            const label = subject + (to === index ? 'で収入' : 'で支払い');
            amounts.set(label, (amounts.get(label) || 0) + amount);
        }
        const parts = Array.from(amounts, ([label, amount]) => `${label}${amount}コイン`);
        return parts.length > 3 ? `${parts.slice(0, 3).join('、')}、ほか${parts.length - 3}件` : parts.join('、');
    }

    // Derive a static caption from settled transfers, without replaying any effects.
    function momentLabel(receipt, game, buildPhase, landmarkCost) {
        const index = game.currentPlayerIndex;
        if (!receipt.dice || receipt.actorIndex !== index || !receipt.turnContextKnown ||
                receipt.incomplete || receipt.omittedActivations || game.phase !== buildPhase ||
                game.builtThisTurn || !receipt.activations.length ||
                receipt.activations.some(event => !event.activation)) return '';
        const balance = receipt.balances.find(entry => entry.index === index);
        if (!balance || balance.facilityNet <= 0) return '';
        const player = game.players[index];
        const before = player.coins - balance.facilityNet;
        if (receipt.balances.some(entry => entry.otherLogNet !== 0 ||
                game.players[entry.index].coins < entry.facilityNet)) return '';
        const missing = [...game.enabledLandmarks].filter(name => !player.landmarks[name]);
        if (missing.length === 1) {
            const cost = landmarkCost(missing[0]);
            if (before < cost && player.coins >= cost) return '最後の1棟へ';
        }
        const leads = game.players.every((other, seat) => seat === index || player.coins > other.coins);
        if (leads && receipt.balances.some(other => {
            if (other.index === index) return false;
            const coins = game.players[other.index].coins;
            if (coins - other.facilityNet <= before) return false;
            const taken = receipt.activations.reduce((total, event) =>
                event.from === other.index && event.to === index ? total + event.amount : total, 0);
            return taken > 0 && coins + taken >= player.coins - taken;
        })) return '所持金逆転';
        return balance.facilityNet >= 5 ? '大収入' : '';
    }

    function buildReceiptHtml(receipt, escapeHtml, options = {}) {
        if (!receipt || typeof escapeHtml !== 'function') return '';
        // Before the first result there is no receipt to read. An empty totals
        // label would otherwise reserve the event panel's height on phones.
        if (!receipt.dice && !receipt.important.length && !receipt.activations.length &&
                !receipt.balances.length && !receipt.unparsed.length && !receipt.incomplete) return '';
        const escape = value => escapeHtml(String(value));
        const names = (receipt.participantNames || []).slice();
        for (const balance of receipt.balances) {
            if (!names[balance.index]) names[balance.index] = balance.name;
        }
        const display = typeof UiPlayerDisplay !== 'undefined' ? UiPlayerDisplay : require('./uiPlayerDisplay');
        const participants = names.map(name => ({ name }));
        const labels = names.map((_, index) => display.seatDisplayName(participants, index));
        const name = index => index === 'pool' ? '分配プール' : index === null ? '銀行'
            : labels[index] || (Number.isInteger(index) ? `席${index + 1}` : '');
        const shortName = index => Number.isInteger(index) ? `席${index + 1}` : name(index);
        const importantMessage = event => event.tvTransfer
            ? `📺 ${name(event.tvTransfer.from)}から${event.tvTransfer.amount}コイン奪いました` : event.message;
        const important = receipt.important.map(event => `<li class="plaza-important-event plaza-important-${event.kind}">${escape(importantMessage(event))}</li>`).join('');
        const dice = receipt.dice ? `<p class="plaza-receipt-dice">出目 ${escape(receipt.dice.values.join('+') || receipt.dice.base)}${receipt.dice.values.length > 1 ? `=${escape(receipt.dice.base)}` : ''}${receipt.dice.harbor ? ` → ${escape(receipt.dice.effective)}（港）` : ''}${receipt.dice.rerolled ? '（振り直し）' : ''}</p>` : '';
        const balances = receipt.balances.map(balance => `<li data-receipt-player-index="${balance.index}">${escape(name(balance.index))}：受け取り${escape(balance.income)} / 支払い${escape(balance.payment)}（施設効果 ${balance.facilityNet >= 0 ? '+' : ''}${escape(balance.facilityNet)}）</li>`).join('');
        const activations = receipt.activations.map(event => {
            const route = `${name(event.from)} → ${name(event.to)}`;
            const sign = event.to === null ? '-' : event.from === null ? '+' : '';
            const owner = Number.isInteger(event.owner) ? `${name(event.owner)}の` : '';
            const order = Number.isInteger(event.order) ? `発動${event.order}：` : '';
            return `<li class="plaza-receipt-activation">${escape(order + route)}：${escape(owner + event.subject)} ${sign}${escape(event.amount)}コイン${event.count > 1 ? `（${escape(event.count)}回）` : ''}</li>`;
        }).join('');
        const incomplete = receipt.incomplete
            ? `<p class="plaza-receipt-incomplete">未集計の記録${escape(receipt.unparsedCount)}件。以下の収支は確認できた分のみです。</p>` : '';
        const omitted = receipt.omittedActivations ? `<li>ほか${escape(receipt.omittedActivations)}件（履歴で確認）</li>` : '';
        const fallback = receipt.unparsed.map(message => `<li class="plaza-receipt-fallback">${escape(message)}</li>`).join('');
        const highlight = options.moment && receipt.important.length
            ? `<strong class="cardboard-receipt-moment">${escape(name(receipt.actorIndex))}・${escape(options.moment)}</strong> ` : '';
        const headline = options.pendingIncome
            ? `<p class="plaza-important-event">${escape(options.pendingIncome)}</p>`
            : typeof options.headlineHtml === 'string' && options.headlineHtml
                ? options.headlineHtml
                : receipt.important[0]
                    ? `<p class="plaza-important-event plaza-important-${receipt.important[0].kind}">${highlight}${escape(importantMessage(receipt.important[0]))}</p>` : '';
        const incomeBalance = options.emphasizeIncome === true && !headline && !receipt.incomplete &&
                receipt.turnContextKnown !== false
            ? receipt.balances.find(balance => balance.index === receipt.actorIndex &&
                Number.isSafeInteger(balance.facilityNet) && (balance.facilityNet >= 5 || (options.moment && balance.facilityNet > 0))) : null;
        const incomeSpotlight = incomeBalance
            ? `<div class="cardboard-income-spotlight" role="group" aria-label="${escape(`${name(incomeBalance.index)}、施設の収支プラス${incomeBalance.facilityNet}コイン`)}"><svg class="cardboard-income-coin" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="icons/interface-ui.svg#coin"></use></svg><span class="cardboard-income-caption"><strong>${escape(name(incomeBalance.index))}</strong><span>${escape(options.moment || '施設の収支')}</span></span><strong class="cardboard-income-amount">+${escape(incomeBalance.facilityNet)}<span>コイン</span></strong></div>` : '';
        const shortBalances = receipt.balances.map(balance => {
            const net = balance.income - balance.payment;
            const outcome = net > 0 ? 'gain' : net < 0 ? 'loss' : 'even';
            const seat = Number.isInteger(balance.index) && balance.index >= 0 && balance.index < 10 &&
                balance.name !== `席${balance.index + 1}`
                ? `席${balance.index + 1}・` : '';
            const spokenNet = net > 0 ? `プラス${net}` : net < 0 ? `マイナス${Math.abs(net)}` : '差引なし';
            return `<span class="plaza-receipt-player-net" data-outcome="${outcome}" data-seat-label="${seat}" aria-label="${escape(`${seat}${balance.name}、今回の収支 ${spokenNet}コイン`)}">${escape(balance.name)} ${net >= 0 ? '+' : ''}${escape(net)}</span>`;
        }).join('');
        const totalsHtml = shortBalances || receipt.incomplete ? `<p class="plaza-receipt-totals"><span class="plaza-receipt-totals-label">今回の収支${receipt.incomplete ? '（確認分）' : ''}</span>${shortBalances}${receipt.incomplete ? '<span>一部の効果は内訳を開いて確認</span>' : ''}</p>` : '';
        // Give the compact, always-visible line a sample of the whole chain.
        // Filtering to the active player hid opponent-owned red/blue facilities.
        const { selfIndex } = options;
        const validSeat = index => Number.isInteger(index) && index >= 0 && index < participants.length;
        const watching = receipt.turnContextKnown !== false && validSeat(receipt.actorIndex) &&
            validSeat(selfIndex) && selfIndex !== receipt.actorIndex;
        const affectsSelf = event => watching && event.amount > 0 &&
            (event.from === selfIndex || event.to === selfIndex);
        const activationSummaries = new Map();
        for (const event of receipt.activations) {
            if (!event.facility) continue;
            const repeats = Number.isSafeInteger(event.count) && event.count > 0 ? event.count : 1;
            if (event.activation) {
                const previous = activationSummaries.get(event.activation);
                if (previous) {
                    // A shared activation can collect from several seats.
                    if (affectsSelf(event) && !affectsSelf(previous.event)) previous.event = event;
                    previous.repeats = Math.max(previous.repeats, repeats);
                } else {
                    activationSummaries.set(event.activation, { event, repeats, typed: true });
                }
            } else {
                // Legacy log entries do not identify a facility owner or a
                // shared activation across multiple payment routes.
                activationSummaries.set(Symbol(), { event, repeats, typed: false });
            }
        }
        const visibleActivations = [...activationSummaries.values()];
        const facilityActivationCount = visibleActivations.reduce((total, summary) => summary.typed &&
            Number.isSafeInteger(total + summary.repeats) ? total + summary.repeats : total, 0);
        // One typed record per owned copy must not consume every compact slot.
        // Keep the detailed activation order and the identity-deduplicated total
        // above; combine only the compact sample's identical owner/route groups.
        const compactSummaries = [];
        const compactGroups = new Map();
        for (const summary of visibleActivations) {
            const event = summary.event;
            const compact = { ...event, count: summary.repeats, typedActivation: summary.typed };
            if (summary.typed && Number.isInteger(event.owner) && event.owner >= 0 &&
                    Number.isSafeInteger(event.amount) && event.amount >= 0) {
                const key = JSON.stringify([event.owner, event.subject, event.from, event.to]);
                const previous = compactGroups.get(key);
                if (previous && Number.isSafeInteger(previous.amount + event.amount) &&
                        Number.isSafeInteger(previous.count + summary.repeats)) {
                    previous.amount += event.amount;
                    previous.count += summary.repeats;
                    continue;
                }
                // On overflow keep separate truthful entries rather than losing
                // money or displaying an imprecise number in the compact view.
                compactGroups.set(key, compact);
            }
            compactSummaries.push(compact);
        }
        const featured = compactSummaries.slice(0, 3);
        if (watching && compactSummaries.length > featured.length && !featured.some(affectsSelf)) {
            const personal = compactSummaries.find(affectsSelf);
            if (personal) featured[featured.length - 1] = personal;
        }
        const featuredHtml = receipt.turnContextKnown !== false && (featured.length || facilityActivationCount) ? `<p class="plaza-receipt-featured">${facilityActivationCount
            ? `<span class="plaza-receipt-activation-count">施設発動${escape(facilityActivationCount)}回</span>` : ''}${featured.map(event => {
            const route = `${shortName(event.from)} → ${shortName(event.to)}`;
            const owner = Number.isInteger(event.owner) ? `${shortName(event.owner)}・` : '';
            const sign = event.amount === 0 ? '' : event.from === null ? '+' : event.to === null ? '−' : '→';
            const repeat = event.count > 1 ? `（${escape(event.count)}${event.typedActivation ? '回' : '件'}）` : '';
            const flow = event.amount === 0 ? 'neutral'
                : event.from === null ? 'incoming' : event.to === null ? 'outgoing' : 'neutral';
            const routeDescription = flow === 'outgoing' ? `${name(event.from)}から銀行へ支払い`
                : flow === 'incoming' ? `銀行から${name(event.to)}へ受け取り`
                    : event.amount ? `${name(event.from)}から${name(event.to)}へ移動` : '移動なし';
            const description = `${Number.isInteger(event.owner) ? `${name(event.owner)}の` : ''}${event.subject}。${routeDescription}`;
            const largeReceipt = event.to !== null && event.amount >= 5 ? ' data-large="true"' : '';
            const order = Number.isInteger(event.order) ? event.order : null;
            const orderLabel = order === null ? '' : `発動${order}番目。`;
            return `<span class="plaza-receipt-transfer" data-flow="${flow}"${order === null ? '' : ` data-activation-order="${order}"`}${largeReceipt} aria-label="${escape(`${orderLabel}${description}、${event.amount}コイン`)}" title="${escape(description)}">${order === null ? '' : `<span class="plaza-receipt-order" aria-hidden="true">${order}</span>`}<strong>${escape(owner + event.subject)}</strong> ${escape(route)} <b>${sign}${escape(event.amount)}コイン</b>${repeat}</span>`;
        }).join(' / ')}</p>` : '';
        const hasDetails = receipt.important.length || receipt.activations.length || receipt.unparsed.length;
        const detailsLabel = receipt.activations.length ? '発動・支払いの内訳'
            : receipt.unparsed.length || receipt.incomplete ? '今回の記録' : '今回の出来事';
        return `<section class="plaza-event-receipt" aria-label="今回の出目と確認できた収支">${headline}${dice}${incomeSpotlight}${featuredHtml}${totalsHtml}${hasDetails ? `<details class="plaza-receipt-details"><summary>${detailsLabel}${receipt.incomplete ? '（一部未集計）' : ''}</summary>${incomplete}<ul class="plaza-important-events">${important}</ul><ul class="plaza-receipt-balances">${balances}</ul><ul class="plaza-receipt-activations">${activations}${omitted}${fallback}</ul></details>` : ''}</section>`;
    }
    return Object.freeze({ buildHtml: buildReceiptHtml, pendingIncomeLabel, momentLabel, marketResult, marketIncomeReason });
})();
if (typeof module !== 'undefined' && module.exports) module.exports = UiTurnReceipt;
if (typeof window !== 'undefined') window.UiTurnReceipt = UiTurnReceipt;
