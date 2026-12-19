'use strict';
/* global UiPlayerDisplay */

const UiTutorial = (() => {
    function getHints(current, options) {
        const affordableCards = options.cards.filter(card =>
            options.enabledCards.has(card.name) &&
            options.getShopStockCount(options.shopStock, card) > 0 &&
            current.coins >= card.cost &&
            !(card.color === "purple" && current.countCardIncludingDormant(card.name) > 0)
        ).sort((a, b) => a.cost - b.cost);
        const affordableLandmarks = Object.entries(current.landmarks)
            .filter(([name, built]) =>
                options.enabledLandmarks.has(name) &&
                !built &&
                name !== options.landmarkNames.YAKUSHO &&
                current.coins >= options.landmarkCost(name)
            )
            .sort((a, b) => options.landmarkCost(a[0]) - options.landmarkCost(b[0]));
        return { affordableCards, affordableLandmarks };
    }

    function simpleIncome(card, options) {
        return options.normalEffect && card.effect === options.normalEffect &&
            (card.color === 'blue' || card.color === 'green') && card.diceNums?.length > 0;
    }

    function trigger(card) {
        return `${card.color === 'blue' ? '誰が振っても' : '自分が振ったときだけ'}、${card.diceNums.join('・')}`;
    }

    function openingGuide(current, options) {
        const game = options.game;
        const cards = current.cards || [];
        const general = 'サイコロを振って収入処理を開始します。赤・青・緑・紫の順に効果が解決されます。';
        if (!(game.turnCount < game.players?.length)) return { body: general };

        const targets = [...options.enabledLandmarks].filter(name => name !== options.landmarkNames.YAKUSHO);
        const goal = targets.length === 1 ? `ランドマーク「${targets[0]}」で勝利`
            : targets.length ? `ランドマーク${targets.length}つで勝利` : 'ランドマークをすべて建てると勝利';
        const initial = cards.length === 2 &&
            cards.every(card => simpleIncome(card, options) && !current.isDormant(card));
        const income = initial
            ? cards.map(card => `${card.diceNums.join('・')}で${card.name}`).join('、') + 'から収入'
            : 'サイコロを振って収入を確認';
        const examples = initial ? cards.map(card =>
            `${card.name}は${trigger(card)}で${options.cardIncome(card, current)}コイン。`).join('') : general;
        return {
            opening: { goal, income },
            body: `${goal}。サイコロを振りましょう。${examples}`,
        };
    }

    function constructionGuide(current, options, affordableCards, hints) {
        const examples = affordableCards.filter(card =>
            simpleIncome(card, options) && card.diceNums.some(n => n <= 6));
        const first = examples[0];
        const alternative = examples.find(card => card.color === 'blue' &&
            !current.countCardIncludingDormant(card.name) && card !== first);
        if (!affordableCards.length) return `${hints[0]}を建てると勝利に近づきます。建設せずにコインを残すこともできます。`;
        if (!first) return `${hints.join('、')} が候補です。施設の出目と効果を見比べましょう。`;
        const choices = [first, alternative].filter(Boolean).map(card => {
            const extra = current.countCardIncludingDormant(card.name) ? 'を追加' : 'を建設';
            return `${card.name}${extra}（${card.cost}コイン）すると、${trigger(card)}で収入が${options.cardIncome(card, current)}コイン増えます。`;
        });
        return `建設は1手番に1回まで。${choices.join('')}${hints[1] ? hints[1] + 'も選べます。' : ''}`;
    }

    function afterBuildGuide(current, options) {
        const last = options.game.log?.at(-1);
        const card = last && last.type === options.buildLogType && current.cards?.find(item =>
            last.message === `🏗️ ${item.name}を建設！` && simpleIncome(item, options));
        if (!card) return 'このターンの建設は終わっています。問題なければターン終了してください。';
        const watch = card.color === 'blue' ? '相手の手番も出目に注目！' : '次の自分の手番に注目！';
        return `ターンを終了しましょう。${card.name}は${trigger(card)}で営業中の1枚につき${options.cardIncome(card, current)}コイン。${watch}`;
    }

    function getMessage(options) {
        const game = options.game;
        if (!game) return { title: "", body: "", tags: [] };
        const current = game.currentPlayer();
        const display = typeof UiPlayerDisplay !== 'undefined' ? UiPlayerDisplay : require('./uiPlayerDisplay');
        const currentName = display.seatDisplayName(game.players, game.currentPlayerIndex) || current.name;
        const isMyTurn = !options.isOnlineGame || game.currentPlayerIndex === options.myPlayerIndex;
        const isCPUTurn = !!options.currentCpuPlayerAt(game.currentPlayerIndex);
        const levelText = options.tutorialLevel === 'advanced' ? '上級者向け' : '初心者向け';
        const phases = options.phases;
        const watch = '相手が振ったときも、自分の青と赤の施設に注目。出目と収支を見比べましょう。';
        if (!isMyTurn) {
            return {
                title: `${levelText}ガイド`,
                body: options.tutorialLevel === 'advanced'
                    ? `${currentName}の操作待ちです。相手の次ターン購入圏と、現在のログから発動帯の偏りを確認してください。`
                    : `${currentName}の操作待ちです。${watch}`,
                tags: [currentName, '待機中']
            };
        }
        if (isCPUTurn) {
            const action = options.tutorialLevel === 'advanced'
                ? '処理が終わるまで待ちます。ログで収入差を確認してください。' : watch;
            return { title: `${levelText}ガイド`, body: `${currentName}はCPUです。${action}`, tags: ['CPUターン'] };
        }
        if (game.phase === phases.ROLL) {
            const guidance = options.tutorialLevel === 'advanced'
                ? { body: 'サイコロ前です。自分の発動帯と相手の赤カード帯を見て、今回は安全重視か上振れ狙いかを決めます。' }
                : openingGuide(current, options);
            return { title: `${levelText}ガイド`, ...guidance, tags: ['サイコロ前', `所持 ${current.coins}コイン`] };
        }
        if (game.phase === phases.SELECT_DICE) return { title: `${levelText}ガイド`, body: options.tutorialLevel === 'advanced' ? "駅の選択です。1個は1〜6が等確率、2個は合計2〜12で7が最多です。自分の施設と相手の赤い施設の出目を比べましょう。" : "駅の効果です。1個なら1〜6、2個なら合計2〜12です。相手の赤い施設が発動する出目にも注意しましょう。", tags: ['駅', '1個/2個選択'] };
        if (game.phase === phases.REROLL_CONFIRM) return { title: `${levelText}ガイド`, body: options.tutorialLevel === 'advanced' ? `電波塔です。現在 ${game.lastDiceResult}。自分の緑紫発動と相手の赤発動の損得差で判断します。` : `電波塔の効果です。現在の出目 ${game.lastDiceResult} を使うか、振り直すか決めてください。`, tags: ['電波塔', `現在 ${game.lastDiceResult}`] };
        if (game.phase === phases.HARBOR_CHOICE) return { title: `${levelText}ガイド`, body: options.tutorialLevel === 'advanced' ? `港の選択です。合計 ${game.lastDiceResult} を ${game.lastDiceResult + 2} に寄せることで、発動する青緑赤の帯がどう変わるか確認します。` : `港の効果です。合計 ${game.lastDiceResult} に +2 して有利な発動帯へ寄せられるか確認してください。`, tags: ['港', `候補 ${game.lastDiceResult}/${game.lastDiceResult + 2}`] };
        const next = typeof game.pendingActions === 'function' ? game.pendingActions()[0] : null;
        const isPending = field => next ? next.field === field : game[field] > 0;
        if (isPending('pendingTV')) return { title: `${levelText}ガイド`, body: options.tutorialLevel === 'advanced' ? "テレビ局です。最多所持コインだけでなく、次ターンに大型建設へ届く相手を崩すと効果的です。" : "テレビ局です。所持コインが多い相手を選ぶと効率が高いです。", tags: ['テレビ局'] };
        if (isPending('pendingBusiness')) return { title: `${levelText}ガイド`, body: options.tutorialLevel === 'advanced' ? "ビジネスセンターです。休業中カードを押し付けるか、高コスト施設を奪うかで盤面差を作れます。" : "ビジネスセンターです。同名カードでも個別に選べます。休業中カードを渡すかも含めて選んでください。", tags: ['ビジネスセンター', '個別選択'] };
        if (isPending('pendingCleaning')) return { title: `${levelText}ガイド`, body: options.tutorialLevel === 'advanced' ? "清掃業です。枚数が多い施設名を止めると収入差を広げやすいです。次の出目帯も意識してください。" : "清掃業です。選んだ名前の施設は全員分まとめて休業になります。枚数が多い施設を狙うと得です。", tags: ['清掃業'] };
        if (isPending('pendingMover')) return { title: `${levelText}ガイド`, body: options.tutorialLevel === 'advanced' ? "引越し屋です。低効率施設や休業中施設を渡して+4しつつ、相手の次ターン期待値を調整できます。" : "引越し屋です。休業中カードも渡せます。渡した先でも休業状態はそのまま残ります。", tags: ['引越し屋', '+4コイン'] };
        if (isPending('pendingRenovation')) {
            const reward = game.renovationReward?.() ?? 8;
            return {
                title: `${levelText}ガイド`,
                body: options.tutorialLevel === 'advanced'
                    ? '改装屋です。建て直し優先度の低いランドマークを戻して、今ターンの購入効率を優先します。'
                    : `改装屋です。ランドマークを1軒戻すと${reward}コイン受け取ります。建て直しやすいものを選びましょう。`,
                tags: ['改装屋', `+${reward}コイン`],
            };
        }
        if (isPending('pendingIT')) {
            const body = current.coins < 1 ? 'ITベンチャーの積立には1コイン必要です。積み立てずに進みましょう。'
                : options.tutorialLevel === 'advanced' ? 'ITベンチャーです。奪取予定人数と次巡の安全性を見て、積立を厚くするか判断します。'
                    : 'ITベンチャーです。1コイン積み立てると、次回以降の奪取額が増えます。';
            return { title: `${levelText}ガイド`, body, tags: ['ITベンチャー'] };
        }
        if (game.phase === phases.BUILD) {
            if (game.builtThisTurn) return { title: `${levelText}ガイド`, body: options.tutorialLevel === 'advanced' ? "建設済みです。ログ要約を見て、このターンの収支が狙い通りだったか確認してから終了します。" : afterBuildGuide(current, options), tags: ['建設済み'] };
            const { affordableCards, affordableLandmarks } = getHints(current, options);
            if (!affordableCards.length && !affordableLandmarks.length) {
                return { title: `${levelText}ガイド`, body: options.tutorialLevel === 'advanced' ? "建設不可です。次に欲しい帯の施設を決め、相手の赤カードを踏みにくい出目戦略を意識します。" : "今の所持コインでは建設できません。建設せずにターン終了して次の収入を狙います。", tags: ['建設不可'] };
            }
            const hints = [];
            if (affordableCards[0]) hints.push(`施設 ${affordableCards[0].name}（${affordableCards[0].cost}コイン）`);
            if (affordableLandmarks[0]) hints.push(`ランドマーク ${affordableLandmarks[0][0]}（${options.landmarkCost(affordableLandmarks[0][0])}コイン）`);
            return {
                title: `${levelText}ガイド`,
                body: options.tutorialLevel === 'advanced'
                    ? `建設フェーズです。最安候補は ${hints.join(" / ")} です。直近ログで伸びた帯をさらに太らせるか、弱い帯を補うかで選びます。`
                    : constructionGuide(current, options, affordableCards, hints),
                tags: [`所持 ${current.coins}コイン`, `候補 ${affordableCards.length + affordableLandmarks.length}件`]
            };
        }
        return { title: `${levelText}ガイド`, body: "盤面を確認して次の行動を選んでください。", tags: [] };
    }

    function buildControlView(enabled, level) {
        const active = !!enabled;
        const advanced = level === 'advanced';
        return Object.freeze({
            enabled: active,
            selectedLevel: level,
            toggleText: active ? 'ガイド ON' : 'ガイド OFF',
            toggleAriaPressed: active ? 'true' : 'false',
            levelText: advanced ? '上級者' : '初心者',
            levelAriaLabel: `チュートリアルの詳しさ、現在 ${advanced ? '上級者向け' : '初心者向け'}`,
            active,
        });
    }

    function shouldCompact(options) {
        if (options.design === 'cardboard') return true;
        return options.design === 'plaza' && (options.portrait === true || options.landscapeShort === true);
    }

    function buildHtml(message, escapeHtml, options = {}) {
        const normalizedMessage = message || {};
        const tags = Array.isArray(normalizedMessage.tags) ? normalizedMessage.tags : [];
        const content = `
        <div class="tutorial-title">${escapeHtml(normalizedMessage.title || "GUIDE")}</div>
        <div class="tutorial-body">${escapeHtml(normalizedMessage.body || "")}</div>
        ${tags.length ? `<div class="tutorial-meta">${tags.map(tag => `<span class="tutorial-tag">${escapeHtml(tag)}</span>`).join("")}</div>` : ""}
    `;
        if (!options.compact) return content;
        const title = escapeHtml(normalizedMessage.title || 'GUIDE');
        const body = escapeHtml(normalizedMessage.body || '');
        const summary = normalizedMessage.opening ? `${body}（${title}）` : `${title}：${body}`;
        return `<details class="plaza-guide-disclosure"${options.expanded ? ' open' : ''}><summary>${summary}</summary>${content}</details>`;
    }

    return Object.freeze({ getHints, getMessage, buildControlView, buildHtml, shouldCompact });
})();

if (typeof module !== 'undefined' && module.exports) module.exports = UiTutorial;
if (typeof window !== 'undefined') window.UiTutorial = UiTutorial;
if (typeof globalThis !== 'undefined') globalThis.UiTutorial = UiTutorial;
