'use strict';
/* global UiPlayerDisplay */

const UiIncomePreviewPanel = (() => {
    function escape(value) {
        return String(value ?? '').replace(/[&<>"']/g, character =>
            ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character]));
    }
    function amount(value) {
        if (!Number.isFinite(value)) return '—';
        const rounded = Math.round(value * 100) / 100;
        return `${rounded > 0 ? '+' : ''}${rounded}`;
    }
    function buildResultHtml(result) {
        if (!result?.available) return '<p class="income-preview-unavailable">この状態では正確に試算できません。対戦を進めてから再度お試しください。</p>';
        const rows = result.rows.map(row => {
            const range = row.target.min !== row.target.max
                ? `<small>範囲 ${escape(amount(row.target.min))}〜${escape(amount(row.target.max))}</small>` : '';
            const pending = row.pending.map(note => escape(note.label)).join('、');
            return `<tr><th scope="row">${row.dice}${row.harborApplied ? ` → ${row.effectiveDice}（港）` : ''}</th><td>${escape(amount(row.target.mean))}${range}</td><td>${pending || '選択なし'}</td></tr>`;
        }).join('');
        return `<p class="income-preview-expected">出目の確率を含む平均：${escape(amount(result.target.mean))}コイン</p><div class="income-preview-table-scroll"><table><caption>各出目が出た場合の純収支（別ダイスは確率平均）</caption><thead><tr><th scope="col">出目</th><th scope="col">この出目の平均</th><th scope="col">未解決の選択効果</th></tr></thead><tbody>${rows}</tbody></table></div><ul class="income-preview-notes">${result.notes.map(note => `<li>${escape(note)}</li>`).join('')}</ul>`;
    }
    function fingerprint(game) {
        return JSON.stringify([game.currentPlayerIndex, game.turnCount, game.phase,
            [...(game.enabledLandmarks || [])], game.players.map(player => {
                const dormant = new Set(player.dormantCards || []);
                return [player.name, player.coins, player.itVentureCoins, player.hasYakusho,
                    player.landmarks, player.cards.map(card => [card.name, dormant.has(card)])];
            })]);
    }
    function create(dependencies) {
        const d = dependencies || {};
        const display = typeof UiPlayerDisplay !== 'undefined' ? UiPlayerDisplay : require('./uiPlayerDisplay');
        const seatName = (game, index) => escape(display.seatDisplayName(game.players, index));
        if (!d.document || typeof d.document.getElementById !== 'function' ||
                typeof d.getGame !== 'function' || typeof d.getSelectedPlayerIndex !== 'function' ||
                !d.preview || typeof d.preview.evaluate !== 'function' ||
                typeof d.stationName !== 'string' || typeof d.harborName !== 'string') {
            throw new TypeError('Income preview panel adapters are required');
        }
        let root = null, signature = null, selected = null, initialized = false;
        let gameRef = null, sessionRef = null;
        const query = selector => root?.querySelector(selector);
        const clear = () => {
            const output = query('[data-income-result]');
            if (output) output.innerHTML = '';
        };
        const readIndex = (selector, game) => {
            const index = Number(query(selector)?.value);
            return Number.isInteger(index) && index >= 0 && index < game.players.length ? index : 0;
        };
        function updateDiceOptions(game, preferredDice) {
            const roller = readIndex('[data-income-roller]', game);
            const dice = query('[data-income-dice]');
            const harbor = query('[data-income-harbor]');
            if (!dice || !harbor) return;
            const two = !!game.players[roller].landmarks[d.stationName];
            const previous = preferredDice || dice.value;
            dice.innerHTML = `<option value="1">1個振り</option>${two ? '<option value="2">2個振り（駅）</option>' : ''}`;
            dice.value = two && previous === '2' ? '2' : '1';
            harbor.disabled = dice.value !== '2' || !game.players[roller].landmarks[d.harborName];
            if (harbor.disabled) harbor.checked = false;
        }
        function refresh(game = d.getGame()) {
            if (!root || !game?.players?.length) {
                if (root) { root.innerHTML = ''; signature = null; selected = null; gameRef = null; sessionRef = null; }
                return false;
            }
            const focus = d.document.activeElement;
            const focusedField = focus && root.contains?.(focus) ? focus.dataset?.incomeField : null;
            const previousDice = query('[data-income-dice]')?.value;
            const previousHarbor = query('[data-income-harbor]')?.checked === true;
            const target = readIndex('[data-income-target]', game);
            const roller = query('[data-income-roller]') ? readIndex('[data-income-roller]', game) : game.currentPlayerIndex;
            const requested = d.getSelectedPlayerIndex();
            const nextSelected = Number.isInteger(requested) && game.players[requested] ? requested : game.currentPlayerIndex;
            const nextSignature = fingerprint(game);
            const nextSession = typeof d.getSession === 'function' ? d.getSession() : game;
            if (signature === nextSignature && selected === nextSelected && gameRef === game && sessionRef === nextSession) return false;
            const isNewGame = sessionRef !== nextSession;
            const nextTarget = isNewGame || selected !== nextSelected ? nextSelected : target;
            const nextRoller = isNewGame ? game.currentPlayerIndex : roller;
            const names = game.players.map((player, index) => `<option value="${index}">席${index + 1} ${escape(player.name)}</option>`).join('');
            root.innerHTML = `<h3>試算する条件</h3><p class="income-preview-help">現在の所持金・施設での試算です。選択効果は未解決として表示します。</p><div class="income-preview-controls"><label>収支を見る人<select data-income-target data-income-field="target" aria-label="収支を見る人">${names}</select></label><label>振る人<select data-income-roller data-income-field="roller" aria-label="ダイスを振る人">${names}</select></label><label>ダイス<select data-income-dice data-income-field="dice" aria-label="ダイスの数"></select></label><label><input type="checkbox" data-income-harbor data-income-field="harbor">港：合計10以上で毎回+2する別候補</label><button type="button" data-income-calculate data-income-field="calculate">選んだ条件で試算する</button></div><div data-income-result></div>`;
            query('[data-income-target]').value = String(nextTarget);
            query('[data-income-roller]').value = String(nextRoller);
            updateDiceOptions(game, !isNewGame ? previousDice : null);
            if (!isNewGame && !query('[data-income-harbor]').disabled) {
                query('[data-income-harbor]').checked = previousHarbor;
            }
            sessionRef = nextSession;
            signature = nextSignature; selected = nextSelected; gameRef = game;
            if (focusedField) query(`[data-income-field="${focusedField}"]`)?.focus({ preventScroll: true });
            return true;
        }
        const phone = d.document.defaultView?.matchMedia?.('(max-width: 600px) and (orientation: portrait)');
        function positionForecast() {
            const preview = d.document.getElementById('turnIncomeForecast');
            const players = d.document.getElementById('players');
            if (!preview || !players?.parentElement) return;
            const afterControls = phone?.matches && d.document.documentElement.dataset.design === 'sunset';
            const parent = afterControls ? d.document.querySelector('.game-action-panel') : players.parentElement;
            if (!parent || preview.parentElement === parent) return;
            parent.insertBefore(preview, afterControls ? null : players);
        }

        function init() {
            if (initialized) return true;
            root = d.document.getElementById('plazaPlayerInsightsIncome');
            if (!root) return false;
            phone?.addEventListener?.('change', positionForecast);
            root.addEventListener('change', () => {
                const game = d.getGame();
                if (!game?.players?.length) return;
                updateDiceOptions(game);
                clear();
            });
            root.addEventListener('click', event => {
                if (!event.target?.closest?.('[data-income-calculate]')) return;
                const game = d.getGame();
                // Revalidate stale controls before calculating; a state update
                // must never leave a previous receipt displayed as current.
                refresh(game);
                if (!game?.players?.length) return;
                const playerIndex = readIndex('[data-income-target]', game);
                const rollerIndex = readIndex('[data-income-roller]', game);
                const result = d.preview.evaluate(game, {
                    playerIndex, rollerIndex,
                    diceCount: Number(query('[data-income-dice]').value),
                    harborBonus: query('[data-income-harbor]').checked === true,
                });
                const condition = `<p class="income-preview-context">${seatName(game, playerIndex)}の収支 / ${seatName(game, rollerIndex)}が${escape(query('[data-income-dice]').value)}個振り${query('[data-income-harbor]').checked ? '（港で10以上は+2）' : ''}</p>`;
                query('[data-income-result]').innerHTML = condition + buildResultHtml(result);
            });
            initialized = true;
            refresh();
            return true;
        }
        let rollKey = null;
        let rollHtml = '';
        function rollForecast(game) {
            const key = fingerprint(game);
            if (key === rollKey) return rollHtml;
            const playerIndex = game.currentPlayerIndex;
            const player = game.players[playerIndex];
            const diceCounts = player.landmarks[d.stationName] ? [1, 2] : [1];
            const groups = diceCounts.map(diceCount => {
                const result = d.preview.evaluate(game, { playerIndex, rollerIndex: playerIndex, diceCount });
                if (!result.available) return '';
                const chips = result.rows.map(row =>
                    `<span><b>出目${row.dice}</b> ${amount(row.target.mean)}${row.pending.length ? '※' : ''}</span>`
                ).join('');
                return `<div class="roll-forecast-group"><strong>${diceCount}個</strong>${chips}</div>`;
            }).join('');
            rollKey = key;
            rollHtml = groups ? `<section class="roll-forecast"><strong>${seatName(game, playerIndex)}の収支試算</strong>${groups}<small>即時収支の平均 · 港の加算なし · ※選択効果を除く</small></section>` : '';
            return rollHtml;
        }
        function buildForecast(game, name, landmark) {
            const result = d.preview.compareBuild(game, name, landmark, d.stationName);
            const owned = Number.isInteger(result.owned) ? `所有 ${result.owned}枚` : '';
            if (!result.available) return owned ? `<p>${owned}（手番の人）</p>` : '';
            const playerIndex = game.currentPlayerIndex;
            const rows = result.scenarios.map(row => {
                const roller = row.rollerIndex === playerIndex ? '本人' : seatName(game, row.rollerIndex);
                return `<li>${roller}が${row.diceCount}個振るとき　${row.previous === null ? '解禁' : amount(row.previous)} → ${amount(row.next)}</li>`;
            }).join('');
            const combos = result.combos.map(item => item.condition
                ? `<li>${escape(item.name)}　${escape(item.condition)}</li>`
                : `<li>${escape(item.name)}の発動額（1枚） ${item.previous} → ${item.next}</li>`
            ).join('');
            return `<section class="build-forecast"><strong>${seatName(game, playerIndex)}の建設後　残金 ${result.coins}コイン</strong>${owned ? `<div>${owned} → ${result.owned + 1}枚（休業含む）</div>` : ''}${combos ? `<h4>施設の組み合わせ・条件補正</h4><ul>${combos}</ul>` : ''}<h4>建設前 → 建設後の平均収支（試算）</h4><ul>${rows}</ul><small>現在の盤面で各1回振った場合の即時収支。港の加算・選択効果・振り直し・追加手番は含みません。</small></section>`;
        }
        return Object.freeze({ init, refresh, rollForecast, buildForecast, positionForecast });
    }
    return Object.freeze({ create, buildResultHtml });
})();
if (typeof module !== 'undefined' && module.exports) module.exports = UiIncomePreviewPanel;
if (typeof window !== 'undefined') window.UiIncomePreviewPanel = UiIncomePreviewPanel;
if (typeof globalThis !== 'undefined') globalThis.UiIncomePreviewPanel = UiIncomePreviewPanel;
