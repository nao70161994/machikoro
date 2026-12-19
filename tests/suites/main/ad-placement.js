const { assertOrder } = require('../../helpers/assert-order');
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { runTest } = require('../../helpers/test-utils');
const { readSunsetStyles } = require('../../helpers/main-fixtures');

runTest('AdSense 審査コードはhead内に1回だけ読み込まれる', () => {
    const html = fs.readFileSync(path.join(__dirname, '../../..', 'index.html'), 'utf8');
    const head = html.slice(html.indexOf('<head>'), html.indexOf('</head>'));
    const scriptTags = [...html.matchAll(/<script\b[^>]*><\/script>/gi)].map((match) => match[0]);
    const getAttrValue = (tagSource, attrName) => {
        const quoted = tagSource.match(new RegExp("\\s" + attrName + "\\s*=\\s*([\"'])(.*?)\\1", "i"));
        if (quoted) return quoted[2];
        const unquoted = tagSource.match(new RegExp('\\s' + attrName + '\\s*=\\s*([^\\s>]+)', 'i'));
        return unquoted ? unquoted[1] : '';
    };
    const expectedSrc = 'https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-8683516545883768';
    const matches = scriptTags.filter((tag) => getAttrValue(tag, 'src') === expectedSrc);

    assert.strictEqual(matches.length, 1);
    assert.ok(head.includes(matches[0]));
    assertOrder(head, 'rel="apple-touch-icon"', matches[0]);
    assertOrder(html, matches[0], '</head>');
    assert.strictEqual(getAttrValue(matches[0], 'async'), '');
    assert.strictEqual(getAttrValue(matches[0], 'crossorigin'), 'anonymous');
    const externalScriptSrcs = scriptTags
        .map((tag) => getAttrValue(tag, 'src'))
        .filter((src) => /^https?:\/\//.test(src));
    assert.deepStrictEqual(externalScriptSrcs, [expectedSrc]);
});

runTest('広告 placeholder は許可された画面だけに配置される', () => {
    const html = fs.readFileSync(path.join(__dirname, '../../..', 'index.html'), 'utf8');
    const css = readSunsetStyles();
    const sw = fs.readFileSync(path.join(__dirname, '../../..', 'sw.js'), 'utf8');
    const adSlotsSource = fs.readFileSync(path.join(__dirname, '../../..', 'js/adSlots.js'), 'utf8');
    const docs = fs.readFileSync(path.join(__dirname, '../../..', 'docs/ADS_PLAN.md'), 'utf8');
    const releaseChecklist = fs.readFileSync(path.join(__dirname, '../../..', 'docs/RELEASE_CHECKLIST.md'), 'utf8');
    const adsenseSetup = fs.readFileSync(path.join(__dirname, '../../..', 'docs/ADSENSE_SETUP.md'), 'utf8');
    const operations = fs.readFileSync(path.join(__dirname, '../../..', 'docs/OPERATIONS.md'), 'utf8');
    const readme = fs.readFileSync(path.join(__dirname, '../../..', 'README.md'), 'utf8');
    const handoff = fs.readFileSync(path.join(__dirname, '../../..', 'docs/AI_HANDOFF.md'), 'utf8');
    const privacy = fs.readFileSync(path.join(__dirname, '../../..', 'privacy.html'), 'utf8');
    const rules = fs.readFileSync(path.join(__dirname, '../../..', 'rules.html'), 'utf8');
    const howToPlay = fs.readFileSync(path.join(__dirname, '../../..', 'how-to-play.html'), 'utf8');
    const cardsPage = fs.readFileSync(path.join(__dirname, '../../..', 'cards.html'), 'utf8');
    const aiCpu = fs.readFileSync(path.join(__dirname, '../../..', 'ai-cpu.html'), 'utf8');
    const staticPages = [rules, privacy, howToPlay, cardsPage, aiCpu];
    const { AD_SLOT_CONFIGS, renderAdSlot } = require('../../../js/adSlots.js');

    assert.deepStrictEqual(Object.keys(AD_SLOT_CONFIGS).sort(), ['result-bottom', 'rules-bottom', 'title-bottom']);
    assert.ok(html.includes('id="adSlotTitleBottom" class="ad-slot-host" data-ad-slot-host="title-bottom"'));
    assert.ok(html.includes('id="adSlotRulesBottom" class="ad-slot-host" data-ad-slot-host="rules-bottom"'));
    assert.deepStrictEqual([...html.matchAll(/data-ad-slot-host="([^"]+)"/g)].map((match) => match[1]), ['title-bottom', 'rules-bottom']);
    assert.ok(html.includes('href="privacy.html"'));
    assert.ok(html.includes('href="rules.html"'));
    assert.ok(html.includes('href="how-to-play.html"'));
    assert.ok(html.includes('href="cards.html"'));
    assert.ok(html.includes('href="ai-cpu.html"'));
    const titleAdIndex = html.indexOf('id="adSlotTitleBottom"');
    const legalLinksIndex = html.indexOf('class="legal-links" aria-label="サイト情報"');
    const gameScreenIndex = html.indexOf('<div id="gameScreen"');
    assert.ok(titleAdIndex > 0);
    assert.ok(titleAdIndex > html.indexOf('class="title-about"'));
    assert.ok(legalLinksIndex > titleAdIndex);
    assert.ok(legalLinksIndex < gameScreenIndex);
    const countMatches = (source, pattern) => (source.match(pattern) || []).length;
    assert.strictEqual(countMatches(html, /<nav class="legal-links" aria-label="サイト情報">/g), 1);
    const getHtmlTags = (pageSource, tagName) => [...pageSource.matchAll(new RegExp('<' + tagName + '\\b[^>]*>', 'gi'))].map((match) => match[0]);
    const getAttrValue = (tagSource, attrName) => {
        const quoted = tagSource.match(new RegExp("\\s" + attrName + "\\s*=\\s*([\"'])(.*?)\\1", "i"));
        if (quoted) return quoted[2];
        const unquoted = tagSource.match(new RegExp("\\s" + attrName + "\\s*=\\s*([^\\s>]+)", "i"));
        return unquoted ? unquoted[1] : '';
    };
    const tagHasRelToken = (tagSource, forbiddenTokens) => {
        const rel = getAttrValue(tagSource, 'rel').toLowerCase();
        return rel.split(/\s+/).some((token) => forbiddenTokens.includes(token));
    };
    const tagHasNameOrProperty = (tagSource, forbiddenValues) => {
        const values = [getAttrValue(tagSource, 'name'), getAttrValue(tagSource, 'property')]
            .map((value) => value.toLowerCase());
        return values.some((value) => forbiddenValues.includes(value));
    };
    for (const publicPageSource of [html, ...staticPages]) {
        assert.ok(!/<meta[^>]+http-equiv\s*=\s*["']?refresh/i.test(publicPageSource));
        assert.ok(!/<base\b/i.test(publicPageSource));
        assert.ok(!getHtmlTags(publicPageSource, 'link').some((tag) => tagHasRelToken(tag, ['canonical'])));
        assert.ok(!getHtmlTags(publicPageSource, 'meta').some((tag) => tagHasNameOrProperty(tag, ['og:url', 'twitter:url'])));
        assert.ok(!getHtmlTags(publicPageSource, 'link').some((tag) => tagHasRelToken(tag, ['preconnect', 'dns-prefetch', 'preload', 'modulepreload'])));
        assert.ok(!getHtmlTags(publicPageSource, 'link').some((tag) => tagHasRelToken(tag, ['stylesheet']) && /^https?:\/\//i.test(getAttrValue(tag, 'href'))));
    }
    const legalLinksEndIndex = html.indexOf('</nav>', legalLinksIndex);
    const legalLinksHtml = html.slice(legalLinksIndex, legalLinksEndIndex);
    assert.deepStrictEqual([...legalLinksHtml.matchAll(/href="([^"]+)"/g)].map((match) => match[1]), ['rules.html', 'privacy.html']);
    assert.deepStrictEqual([...legalLinksHtml.matchAll(/<a href="[^"]+">([^<]+)<\/a>/g)].map((match) => match[1]), ['ルール', 'プライバシーポリシー']);
    assert.ok(!legalLinksHtml.includes('target="_blank"'));
    assert.ok(!legalLinksHtml.includes('download'));
    const unsafeHrefPattern = /^(?:https?:)?\/\/|^javascript:|^data:/i;
    for (const href of [...html.matchAll(/href="([^"]+)"/g)].map((match) => match[1])) {
        assert.ok(!unsafeHrefPattern.test(href));
    }
    for (const staticPage of staticPages) {
        assert.strictEqual(countMatches(staticPage, /<main class="static-page-content">/g), 1);
        assert.strictEqual(countMatches(staticPage, /<h1>/g), 1);
        assert.strictEqual(countMatches(staticPage, /<nav class="static-page-links" aria-label="関連ページ">/g), 1);
        assert.ok(staticPage.trim().endsWith('</html>'));
    }
    assert.ok(rules.includes('<body class="static-page">'));
    assert.ok(rules.includes('class="static-page-links" aria-label="関連ページ"'));
    assert.ok(rules.includes('<a href="/">ゲームへ戻る</a>'));
    assert.ok(rules.includes('<main class="static-page-content">'));
    assert.ok(rules.includes('<p class="static-page-eyebrow">ダイスシティ</p>'));
    assert.ok(rules.includes('<h1>ルール</h1>'));
    const getH2Texts = (pageSource) => [...pageSource.matchAll(/<h2>([^<]+)<\/h2>/g)].map((match) => match[1]);
    assert.deepStrictEqual(getH2Texts(rules), [
        '勝利条件',
        'はじめて遊ぶ方へ',
        '施設とランドマークの建設',
        '保存と再開',
        'ターンの流れ',
        'カードの色',
        '発動順序',
        'ランドマーク'
    ]);
    assert.ok(rules.includes('<h2>勝利条件</h2>'));
    assert.ok(rules.includes('<h2>はじめて遊ぶ方へ</h2>'));
    assert.ok(rules.includes('アカウント登録なしでブラウザから遊び始められます。'));
    assert.ok(rules.includes('<h2>施設とランドマークの建設</h2>'));
    assert.ok(rules.includes('施設カードは、サイコロの出目に応じて'));
    assert.ok(rules.includes('未建設のランドマーク'));
    assert.ok(rules.includes('建設せずにターンを終了できます'));
    assert.ok(rules.includes('<h2>保存と再開</h2>'));
    assert.ok(rules.includes('<h2>ターンの流れ</h2>'));
    assert.ok(rules.includes('<h2>カードの色</h2>'));
    assert.ok(rules.includes('<h2>発動順序</h2>'));
    assert.ok(rules.includes('<h2>ランドマーク</h2>'));
    const getMetaContentFromPage = (pageSource, pattern) => {
        const match = pageSource.match(pattern);
        assert.ok(match);
        return match[1];
    };
    const rulesMetaDescriptions = [
        getMetaContentFromPage(rules, /<meta name="description" content="([^"]+)">/),
        getMetaContentFromPage(rules, /<meta property="og:description" content="([^"]+)">/),
        getMetaContentFromPage(rules, /<meta name="twitter:description" content="([^"]+)">/)
    ];
    for (const metaDescription of rulesMetaDescriptions) {
        for (const keyword of ['勝利条件', 'カード選択', '施設とランドマーク建設', '保存と再開']) {
            assert.ok(metaDescription.includes(keyword));
            assert.ok(rules.includes(keyword));
        }
    }
    assert.ok(rules.includes('<a href="privacy.html">プライバシーポリシー</a>'));
    assert.ok(privacy.includes('<body class="static-page">'));
    assert.ok(privacy.includes('<main class="static-page-content">'));
    assert.ok(privacy.includes('<p class="static-page-eyebrow">ダイスシティ</p>'));
    assert.ok(privacy.includes('<h1>プライバシーポリシー</h1>'));
    assert.deepStrictEqual(getH2Texts(privacy), [
        '取得する情報',
        'エラー通知',
        '広告について',
        '保存データの削除',
        'お問い合わせ'
    ]);
    assert.ok(privacy.includes('<h2>取得する情報</h2>'));
    assert.ok(privacy.includes('<h2>エラー通知</h2>'));
    assert.ok(privacy.includes('<h2>広告について</h2>'));
    assert.ok(privacy.includes('<h2>保存データの削除</h2>'));
    assert.ok(privacy.includes('<h2>お問い合わせ</h2>'));
    const privacyMetaDescriptions = [
        getMetaContentFromPage(privacy, /<meta name="description" content="([^"]+)">/),
        getMetaContentFromPage(privacy, /<meta property="og:description" content="([^"]+)">/),
        getMetaContentFromPage(privacy, /<meta name="twitter:description" content="([^"]+)">/)
    ];
    for (const metaDescription of privacyMetaDescriptions) {
        for (const keyword of ['エラー通知', 'AdSense審査', '広告']) {
            assert.ok(metaDescription.includes(keyword));
            assert.ok(privacy.includes(keyword));
        }
    }
    assert.ok(privacy.includes('class="static-page-links" aria-label="関連ページ"'));
    for (const staticPage of staticPages) {
        assert.strictEqual((staticPage.match(/class="static-page-updated"/g) || []).length, 1);
        assert.ok(/<p class="static-page-updated">最終更新日: 20\d{2}-\d{2}-\d{2}<\/p>/.test(staticPage));
    }
    assert.ok(privacy.includes('<a href="/">ゲームへ戻る</a>'));
    assert.ok(privacy.includes('<a href="rules.html">ルール</a>'));
    assert.ok(!privacy.includes('data-ad-slot-host'));
    assert.ok(!rules.includes('data-ad-slot-host'));
    assert.ok(!privacy.includes('<script'));
    assert.ok(!rules.includes('<script'));
    assert.ok(!privacy.includes(' style='));
    assert.ok(!rules.includes(' style='));
    for (const staticPage of staticPages) {
        const normalizedStaticPage = staticPage.toLowerCase();
        assert.ok(!/\sid\s*=/.test(normalizedStaticPage));
        assert.ok(!normalizedStaticPage.includes('data-'));
        assert.ok(!normalizedStaticPage.includes('data-ui-action'));
        assert.ok(!/\son[a-z]+\s*=/.test(normalizedStaticPage));
        assert.ok(!/\ssrc\s*=/.test(normalizedStaticPage));
        assert.ok(!/\sstyle\s*=/.test(normalizedStaticPage));
        assert.ok(!/http-equiv\s*=\s*["']refresh["']/.test(normalizedStaticPage));
        for (const forbiddenTag of ['script', 'button', 'input', 'select', 'textarea', 'form', 'dialog', 'details', 'summary', 'iframe', 'embed', 'object', 'canvas', 'img', 'picture', 'source', 'video', 'audio', 'svg']) {
            assert.ok(!new RegExp('<\\s*' + forbiddenTag + '\\b').test(normalizedStaticPage));
        }
        assert.ok(!/role\s*=\s*["']button["']/.test(normalizedStaticPage));
        assert.ok(!normalizedStaticPage.includes('aria-live'));
        assert.ok(!normalizedStaticPage.includes('aria-busy'));
        assert.ok(!normalizedStaticPage.includes('aria-disabled'));
        assert.ok(!normalizedStaticPage.includes('aria-modal'));
        assert.ok(!normalizedStaticPage.includes('inert'));
        assert.ok(!normalizedStaticPage.includes('hidden'));
        assert.ok(!/target\s*=\s*["']_blank["']/.test(normalizedStaticPage));
        assert.ok(!normalizedStaticPage.includes('download'));
    }
    const getHrefs = (pageSource) => [...pageSource.matchAll(/href\s*=\s*(["'])(.*?)\1/gi)]
        .map((match) => match[2])
        .sort();
    assert.deepStrictEqual(getHrefs(rules), ['/', 'ai-cpu.html', 'cards.html', 'how-to-play.html', 'privacy.html', 'style.css']);
    assert.deepStrictEqual(getHrefs(privacy), ['/', 'ai-cpu.html', 'cards.html', 'how-to-play.html', 'rules.html', 'style.css']);
    assert.deepStrictEqual(getHrefs(howToPlay), ['/', 'ai-cpu.html', 'cards.html', 'privacy.html', 'rules.html', 'style.css']);
    assert.deepStrictEqual(getHrefs(cardsPage), ['/', 'ai-cpu.html', 'how-to-play.html', 'privacy.html', 'rules.html', 'style.css']);
    assert.deepStrictEqual(getHrefs(aiCpu), ['/', 'cards.html', 'how-to-play.html', 'privacy.html', 'rules.html', 'style.css']);
    assert.ok(!privacy.includes('adsbygoogle.js'));
    assert.ok(!rules.includes('adsbygoogle.js'));
    const getLinkTags = (pageSource) => [...pageSource.matchAll(/<link[^>]+>/g)].map((match) => match[0]).sort();
    for (const staticPageSource of staticPages) {
        assert.deepStrictEqual(getLinkTags(staticPageSource), ['<link rel="stylesheet" href="style.css">']);
    }
    for (const staticPageSource of staticPages) {
        assert.ok(!staticPageSource.includes('pagead2.googlesyndication.com'));
        assert.ok(!staticPageSource.includes('ca-pub-8683516545883768'));
    }
    for (const publicPageSource of [html, ...staticPages]) {
        assert.ok(!/<ins[^>]+class\s*=\s*(["'])[^"']*adsbygoogle/i.test(publicPageSource));
        assert.ok(!/data-ad-client\s*=/i.test(publicPageSource));
        assert.ok(!/data-ad-slot\s*=/i.test(publicPageSource));
    }
    const liveAdUnitSources = [adSlotsSource, renderAdSlot('title-bottom'), renderAdSlot('rules-bottom'), renderAdSlot('result-bottom')];
    for (const liveAdUnitSource of liveAdUnitSources) {
        assert.ok(!/<ins[^>]+class\s*=\s*(["'])[^"']*adsbygoogle/i.test(liveAdUnitSource));
        assert.ok(!/data-ad-client\s*=/i.test(liveAdUnitSource));
        assert.ok(!/data-ad-slot\s*=/i.test(liveAdUnitSource));
        assert.ok(!/ca-pub-/i.test(liveAdUnitSource));
        assert.ok(!/pagead2\.googlesyndication\.com/i.test(liveAdUnitSource));
    }
    assert.ok(html.includes('<script src="js/adSlots.js"></script>'));
    assert.ok(sw.includes("'/js/adSlots.js'"));
    assert.ok(sw.includes("'/privacy.html'"));
    assert.ok(sw.includes("'/rules.html'"));
    assert.ok(sw.includes("'/how-to-play.html'"));
    assert.ok(sw.includes("'/cards.html'"));
    assert.ok(sw.includes("'/ai-cpu.html'"));
    assert.ok(css.includes('.ad-slot'));
    assert.ok(css.includes('pointer-events: none;'));
    assert.ok(css.includes('.legal-links'));
    assert.ok(css.includes('.static-page section + section'));
    assert.ok(css.includes('width: min(100%, 720px);'));
    assert.ok(css.includes('@media (max-width: 480px)'));
    assert.ok(css.includes('padding: 16px 12px;'));
    assert.ok(css.includes('font-size: 26px;'));
    assert.ok(css.includes('.static-page-links a:focus-visible'));
    assert.ok(css.includes('padding: 4px 0;'));
    assert.ok(privacy.includes('広告審査中および広告表示時'));
    assert.ok(privacy.includes('Google AdSense'));
    assert.ok(privacy.includes('審査用スクリプト'));
    assert.ok(privacy.includes('仮の表示枠（placeholder）'));
    assert.ok(privacy.includes('実際の広告ユニット'));
    assert.ok(privacy.includes('アカウント登録'));
    assert.ok(privacy.includes('メールアドレス'));
    assert.ok(privacy.includes('Cookie'));
    assert.ok(privacy.includes('ブラウザ設定'));
    assert.ok(privacy.includes('最終更新日: 2026-05-27'));
    assert.ok(rules.includes('最終更新日: 2026-05-27'));
    assert.ok(privacy.includes('エラー'));
    assert.ok(privacy.includes('再接続トークン'));
    assert.ok(privacy.includes('保存データ全体'));
    assert.ok(privacy.includes('完全なスナップショット'));
    assert.ok(privacy.includes('ゲーム開始や終了を知らせる簡単な通知'));
    assert.ok(privacy.includes('プレイヤー名、ルームコード、再接続トークン'));
    assert.ok(privacy.includes('カード一覧'));
    assert.ok(privacy.includes('保存データ全体、ゲームの完全なスナップショットは含めません'));
    assert.ok(privacy.includes('ブラウザのサイトデータ削除'));
    assert.ok(privacy.includes('アプリ内の保存データ削除操作'));
    assert.ok(privacy.includes('公開リポジトリの issue'));
    assert.ok(privacy.includes('再接続トークン、通知本文、保存データなどの秘密情報'));
    assert.ok(rules.includes('勝利'));
    assert.ok(rules.includes('ランドマークをすべて建設'));
    assert.ok(rules.includes('はじめて遊ぶ方へ'));
    for (const label of ['ホーム', 'ひとり', 'CPUとすぐ遊ぶ', '同じ端末', '対戦設定', 'ゲーム開始', 'オンライン',
        '招待する', '招待リンクを作る', '招待で参加', '参加する']) {
        assert.ok(html.includes('>' + label + '<'), '対戦画面のラベル: ' + label);
        assert.ok(rules.includes('「' + label + '」'), 'ルール案内のラベル: ' + label);
    }
    assert.ok(rules.includes('確認画面'));
    assert.ok(rules.includes('オンライン対戦'));
    assert.ok(rules.includes('6文字のルームID'));
    assert.ok(/id="roomIdInput"[^>]*maxlength="6"/.test(html));
    assert.ok(!rules.includes('「ルームを作る」'));
    assert.ok(!rules.includes('「ルームに参加」'));
    assert.ok(rules.includes('カード選択'));
    assert.ok(rules.includes('今回使う施設カード'));
    assert.ok(rules.includes('サイコロを振り'));
    assert.ok(rules.includes('コインを集め'));
    assert.ok(rules.includes('サイコロの出目と同じ数字を持つ施設'));
    assert.ok(rules.includes('出やすい数字の施設'));
    assert.ok(rules.includes('建設フェーズ'));
    assert.ok(rules.includes('施設とランドマークの建設'));
    assert.ok(rules.includes('街の収入源'));
    assert.ok(rules.includes('コインを残したい場合'));
    assert.ok(rules.includes('保存と再開'));
    assert.ok(rules.includes('タイトル画面から続きが再開'));
    assert.ok(rules.includes('同じ端末から再接続'));
    assert.ok(html.includes('このゲームについて'));
    assert.ok(html.includes('サイコロで街を育てる対戦ゲーム'));
    assert.ok(html.includes('PWAとして起動'));
    assert.ok(howToPlay.includes('<h1>遊び方</h1>'));
    assert.ok(howToPlay.includes('<h2>ダイスシティとは</h2>'));
    assert.ok(howToPlay.includes('<h2>ゲームの目的と勝利条件</h2>'));
    assert.ok(howToPlay.includes('<h2>ターンの流れ</h2>'));
    assert.ok(howToPlay.includes('<h2>サイコロとカードの仕組み</h2>'));
    assert.ok(howToPlay.includes('<h2>PWAとして遊ぶ</h2>'));
    assert.ok(cardsPage.includes('<h1>カードとランドマーク</h1>'));
    assert.ok(cardsPage.includes('<h2>カードの色と発動条件</h2>'));
    assert.ok(cardsPage.includes('<h2>カードカテゴリ</h2>'));
    assert.ok(cardsPage.includes('<h2>ランドマークの役割</h2>'));
    assert.ok(aiCpu.includes('<h1>CPUとAI</h1>'));
    assert.ok(aiCpu.includes('<h2>CPU難易度</h2>'));
    assert.ok(aiCpu.includes('<h2>AI深層学習CPU</h2>'));
    assert.ok(aiCpu.includes('<h2>オンライン対戦でのCPU</h2>'));

    for (const location of Object.keys(AD_SLOT_CONFIGS)) {
        assert.strictEqual(renderAdSlot(location), '');
    }
    assert.strictEqual(renderAdSlot('constructor', { preview: true }), '');
    const titleSlot = renderAdSlot('title-bottom', { preview: true });
    const rulesSlot = renderAdSlot('rules-bottom', { preview: true });
    const resultSlot = renderAdSlot('result-bottom', { preview: true });
    assert.ok(titleSlot.includes('data-ad-location="title-bottom"'));
    assert.ok(rulesSlot.includes('data-ad-location="rules-bottom"'));
    assert.ok(resultSlot.includes('data-ad-location="result-bottom"'));
    for (const slot of [titleSlot, rulesSlot, resultSlot]) {
        assert.ok(slot.includes('広告枠'));
        assert.ok(!slot.includes('今すぐ'));
        assert.ok(!slot.includes('報酬'));
    }
    assert.strictEqual(renderAdSlot('game-action'), '');
    assert.ok(docs.includes('AdSense / AdMob'));
    assert.ok(docs.includes('ダイスシティに本物の広告 SDK を入れる前段階'));
    assert.ok(!docs.includes('街コロに本物の広告 SDK'));
    assert.ok(docs.includes('AdSense 審査中は placeholder-only を維持'));
    assert.ok(docs.includes('審査後に将来 AdSense / AdMob / TWA 経由の広告に差し替えやすい場所と helper を固定'));
    assert.ok(docs.includes('## AdSense 審査中の禁止事項'));
    assert.ok(docs.includes('## 審査後に SDK を入れるときの注意'));
    assert.ok(docs.includes('AdSense 審査中の placeholder-only 状態では、SDK 未導入でも console error なしで起動する'));
    assert.ok(docs.includes('AdSense 審査中の docs/static 変更では `git diff --check`, `node tests/main.test.js`, `npm run test:static` が通る'));
    assert.ok(docs.includes('docs/static 変更でも URL/PWA/広告位置/ルール/広範な UI 挙動を変えない'));
    assert.ok(docs.includes('ad unit ids'));
    assert.ok(docs.includes('広告位置、PWA更新、公開URL、ゲームルールに影響する変更は docs/static 名目でも行わない'));
    assert.ok(!docs.includes('ad unit id)'));
    assert.ok(docs.includes('審査後に広告 SDK や広告実装を変更する場合は、追加で `npm run test:smoke`, `npm test` も通す'));
    assert.ok(docs.includes('AdSense 審査中は新しい広告 slot'));
    assert.ok(docs.includes('SDK adapter、広告位置変更、広告拡張を追加しない'));
    assert.ok(docs.includes('広告計画は `AdSense Review Change Policy` の例外ではない'));
    assert.ok(docs.includes('実広告ユニット'));
    assert.ok(docs.includes('data-ad-client'));
    assert.ok(docs.includes('data-ad-slot'));
    assert.ok(docs.includes('AdSense Review Change Policy'));
    assert.ok(docs.includes('`title-bottom`'));
    assert.ok(docs.includes('`rules-bottom`'));
    assert.ok(docs.includes('`result-bottom`'));
    assert.ok(docs.includes('公開用の `rules.html` には広告 placeholder を配置しない'));
    assert.ok(docs.includes('privacy.html` は広告の説明だけを置く静的ページ'));
    assert.ok(docs.includes('広告 placeholder や AdSense loader は配置しない'));
    assert.ok(docs.includes('ゲーム中の主要操作'));
    assert.ok(docs.includes('誤タップ誘導に見える文言'));
    assert.ok(docs.includes('報酬示唆'));
    assert.ok(releaseChecklist.includes('enabling ads after review'));
    assert.ok(releaseChecklist.includes('AdSense Review Change Policy'));
    assert.ok(releaseChecklist.includes('UI大改修'));
    assert.ok(releaseChecklist.includes('広告位置変更'));
    assert.ok(releaseChecklist.includes('PWA挙動変更'));
    assert.ok(releaseChecklist.includes('URL変更'));
    assert.ok(releaseChecklist.includes('ルール変更'));
    assert.ok(releaseChecklist.includes('大規模リファクタ'));
    assert.ok(releaseChecklist.includes('live ad units, SDK adapters, or ad expansion'));
    assert.ok(releaseChecklist.includes('docs/ADSENSE_SETUP.md'));
    assert.ok(releaseChecklist.includes('AdSense public URL setup / review recheck'));
    assert.ok(releaseChecklist.includes('Before public traffic, AdSense review submission/recheck, ads after review, or broader PWA install testing'));
    assert.ok(releaseChecklist.includes('ntfy topic for browser error and lifecycle notifications'));
    assert.ok(releaseChecklist.includes('Actions UI monitoring as the fallback'));
    assert.ok(releaseChecklist.includes('If delivery has not been proven by a controlled or real failure'));
    assert.ok(releaseChecklist.includes('client error and lifecycle reports only write server-side warnings'));
    assert.ok(releaseChecklist.includes('privacy.html'));
    assert.ok(releaseChecklist.includes('account-free play'));
    assert.ok(releaseChecklist.includes('lifecycle notification privacy'));
    assert.ok(releaseChecklist.includes('error notification exclusions'));
    assert.ok(releaseChecklist.includes('AdSense review script'));
    assert.ok(releaseChecklist.includes('future ad provider data use'));
    assert.ok(releaseChecklist.includes('Cookie handling'));
    assert.ok(releaseChecklist.includes('contact guidance'));
    assert.ok(releaseChecklist.includes('public-secret redaction guidance'));
    assert.ok(releaseChecklist.includes('last updated date'));
    assert.ok(releaseChecklist.includes('remain static explanation pages'));
    assert.ok(releaseChecklist.includes('no page script, form, button, `dialog` / `details` / `summary`, extra `src` asset load, embedded media element, inline event handler, app `id`/`data-*` attribute, `data-ui-action`, automatic redirect / meta refresh, ad placeholder, or AdSense loader'));
    assert.ok(releaseChecklist.includes('Run the URL metadata / external stylesheet / public-page link hint checks, public OGP/PWA icon reachability checks, local OGP/PWA icon dimension check, and static explanation page negative checks in `docs/ADSENSE_SETUP.md`'));
    assert.ok(releaseChecklist.includes('before submitting and when rechecking public pages during review'));
    assert.ok(releaseChecklist.includes('Static explanation page negative checks passed'));
    assert.ok(releaseChecklist.includes('Public page URL metadata, external stylesheet, and public-page link hint checks passed'));
    assert.ok(releaseChecklist.includes('Local OGP/PWA icon dimension checks passed'));
    assert.ok(releaseChecklist.includes('review-period static-page CSS expectations are locked by the public-page assertions in `node tests/main.test.js`'));
    assert.ok(releaseChecklist.includes('intentional review-period copy or shared CSS change'));
    assert.ok(releaseChecklist.includes('CI green does not cover the full local automated gate above'));
    assert.ok(releaseChecklist.includes('Unknown notification fixes, CI failure fixes, and minor shared CSS are emergency exceptions only when needed to preserve review stability'));
    assert.ok(releaseChecklist.includes('rules.html'));
    assert.ok(releaseChecklist.includes('explains the win condition'));
    assert.ok(releaseChecklist.includes('card selection works'));
    assert.ok(releaseChecklist.includes('facility/landmark construction works'));
    assert.ok(releaseChecklist.includes('save/resume works'));
    assert.ok(releaseChecklist.includes('both `og:image` and `twitter:image` pointing to `/icons/icon-512.png`'));
    assert.ok(releaseChecklist.includes('same-origin relative paths'));
    assert.ok(releaseChecklist.includes('image alt metadata'));
    assert.ok(releaseChecklist.includes('the local OGP/PWA icon dimension check in `docs/ADSENSE_SETUP.md` passes'));
    assert.ok(releaseChecklist.includes('OGP and PWA icon metadata sizes stay aligned with the 512x512 and 192x192 PNG assets'));
    assert.ok(releaseChecklist.includes('manifest `id`, `start_url`, language, display mode, theme colors, and unrestricted (`any`) orientation stay stable'));
    assert.ok(releaseChecklist.includes('title-page PWA head metadata keeps one manifest link to `/manifest.webmanifest` and stays aligned with the manifest name, theme color, mobile web app flags, status bar style, and Apple touch icon'));
    assert.ok(releaseChecklist.includes('`og:site_name`, `og:type`, and `twitter:card` stay stable'));
    assert.ok(releaseChecklist.includes('exactly one charset, one viewport, one HTML title, one `robots` meta with `index,follow`, and one shared `style.css` stylesheet'));
    assert.ok(releaseChecklist.includes('review-period external CSS hosts'));
    assert.ok(releaseChecklist.includes('HTML title, OGP title, and Twitter title stay consistent and concise'));
    assert.ok(releaseChecklist.includes('public-page description / OGP / Twitter descriptions stay concise'));
    assert.ok(releaseChecklist.includes('public HTML metadata does not hardcode staging origins, localhost, or review-period external CSS hosts'));
    assert.ok(releaseChecklist.includes('do not add `canonical`, `og:url`, or `twitter:url` metadata'));
    assert.ok(releaseChecklist.includes('public-page tests currently lock those URL metadata tags out'));
    assert.ok(releaseChecklist.includes('do not add public-page link hints such as `preconnect`, `dns-prefetch`, `preload`, or `modulepreload`'));
    assert.ok(releaseChecklist.includes('public-page tests currently lock those external connection hints out'));
    assert.ok(releaseChecklist.includes('title page and rule-page metadata mention 登録不要 / no-registration play'));
    assert.ok(releaseChecklist.includes('privacy-page metadata mentions error reporting / lifecycle notifications / AdSense review / ad topics'));
    assert.ok(releaseChecklist.includes('pointer-events: none'));
    assert.ok(releaseChecklist.includes('no in-game ad slot'));
    assert.ok(releaseChecklist.includes('gameplay-near SDK placement'));
    assert.ok(releaseChecklist.includes('Live ad units (`<ins class="adsbygoogle">`, `data-ad-client`, `data-ad-slot`, ad unit ids) remain absent during review'));
    assert.ok(releaseChecklist.includes('Review cleanup must not add ad slots or move the review loader'));
    assert.ok(releaseChecklist.includes('After review, before adding ad slots or expanding beyond the review loader'));
    assert.ok(releaseChecklist.includes('do not add live ad units'));
    assert.ok(releaseChecklist.includes('<ins class="adsbygoogle">'));
    assert.ok(releaseChecklist.includes('data-ad-client'));
    assert.ok(releaseChecklist.includes('data-ad-slot'));
    assert.ok(readme.includes('docs/OPERATIONS.md'));
    assert.ok(readme.includes('unknown 通知の最優先対応'));
    assert.ok(readme.includes('AdSense Review Change Policy'));
    assert.ok(readme.includes('審査中は docs/static 中心に限定'));
    assert.ok(readme.includes('docs/static 変更でも URL/PWA/広告位置/ルール/広範な UI 挙動を変えません'));
    assert.ok(readme.includes('UI大改修、PWA挙動変更、URL変更、ルール変更、大規模リファクタ、実広告ユニット、SDK adapter、広告位置変更、広告拡張は行いません'));
    assert.ok(readme.includes('実広告ユニット'));
    assert.ok(readme.includes('SDK adapter'));
    assert.ok(readme.includes('docs/static 変更でも最低限 `git diff --check`, `node tests/main.test.js`, `npm run test:static`'));
    assert.ok(readme.includes('docs/RELEASE_CHECKLIST.md'));
    assert.ok(readme.includes('AdSense 審査中は `index.html` head の審査コードを1つだけ維持'));
    assert.ok(readme.includes('実広告ユニットや追加 loader は入れません'));
    assert.ok(readme.includes('AdSense 審査提出前 / 審査中の公開 URL 確認'));
    assert.ok(readme.includes('docs/ADSENSE_SETUP.md'));
    assert.ok(readme.includes('docs/ADS_PLAN.md'));
    assert.ok(readme.includes('静的ページ負の確認'));
    assert.ok(readme.includes('URLメタ / external stylesheet / public-page link hint 確認'));
    assert.ok(readme.includes('OGP/PWA icon 到達確認、ローカル寸法確認'));
    assert.ok(readme.includes('審査提出前と審査中の公開ページ再確認'));
    assert.ok(readme.includes('Static explanation page negative checks passed'));
    assert.ok(readme.includes('Public page URL metadata, external stylesheet, and public-page link hint checks passed'));
    assert.ok(readme.includes('Local OGP/PWA icon dimension checks passed'));
    assert.ok(readme.includes('`canonical` / `og:url` / `twitter:url`'));
    assert.ok(readme.includes('`preconnect` / `dns-prefetch` / `preload` / `modulepreload`'));
    assert.ok(readme.includes('外部接続方針変更'));
    assert.ok(readme.includes('AdSense 審査中の公開ページはトップページ'));
    assert.ok(readme.includes('トップページと `rules.html` の説明メタは登録不要のプレイ'));
    assert.ok(readme.includes('privacy.html` の説明メタはエラー通知・開始終了通知、AdSense審査、広告の説明を伝え、本文は開始終了通知のプライバシーと秘密情報の公開禁止も説明します'));
    assert.ok(readme.includes('rules.html` は勝利条件、施設とランドマークの建設、遊び方を公開 URL で確認できる'));
    assert.ok(readme.includes('施設とランドマークの建設'));
    assert.ok(readme.includes('公開ページは `robots` メタを `index,follow` に保ちます'));
    assert.ok(readme.includes('自動遷移や meta refresh を追加しません'));
    assert.ok(readme.includes('静的ページ CSS は共有 `style.css` に限定'));
    assert.ok(readme.includes('外部 CSS host を追加しません'));
    assert.ok(readme.includes('shared `style.css` を触る場合は狭いモバイル幅で本文と関連ページリンクのはみ出しも確認します'));
    assert.ok(readme.includes('manifest.json` / `manifest.webmanifest'));
    assert.ok(adsenseSetup.includes('when rechecking public pages during review'));
    assert.ok(adsenseSetup.includes('Public URL Checks After Render Deploy / During Review'));
    assert.ok(adsenseSetup.includes('html=$(curl -fsS "$PUBLIC_ORIGIN/$page")'));
    assert.ok(adsenseSetup.includes('Unexpected status or redirect for $path'));
    assert.ok(adsenseSetup.includes('<meta[^>]+http-equiv'));
    assert.ok(adsenseSetup.includes('stylesheet([[:space:]]|'));
    assert.ok(adsenseSetup.includes('href[[:space:]]*=[[:space:]]*["'));
    assert.ok(adsenseSetup.includes('Unexpected external stylesheet found in /$page'));
    assert.ok(adsenseSetup.includes('https?://'));
    assert.ok(adsenseSetup.includes('<base\\b'));
    assert.ok(adsenseSetup.includes('[[:space:]]on[a-z]+[[:space:]]*[=]'));
    assert.ok(adsenseSetup.includes('Do not submit to AdSense or treat a review-period public-page recheck as passing'));
    assert.ok(adsenseSetup.includes('indexable metadata'));
    assert.ok(adsenseSetup.includes('one charset, one viewport, and one HTML title'));
    assert.ok(adsenseSetup.includes('one shared `style.css` stylesheet'));
    assert.ok(adsenseSetup.includes('privacy policy is public, indexable'));
    assert.ok(adsenseSetup.includes('rules page is public, indexable'));
    assert.ok(adsenseSetup.includes('links back to the game and rules page'));
    assert.ok(adsenseSetup.includes('links back to the game and privacy policy'));
    assert.ok(adsenseSetup.includes('account registration or email address'));
    assert.ok(adsenseSetup.includes('contact guidance'));
    assert.ok(adsenseSetup.includes('public-secret redaction guidance'));
    assert.ok(adsenseSetup.includes('last updated date'));
    assert.ok(adsenseSetup.includes('lifecycle notification privacy'));
    assert.ok(adsenseSetup.includes('lifecycle notification exclusions for player names / room codes / reconnect tokens / card inventories / full snapshots'));
    assert.ok(adsenseSetup.includes('error notification exclusions'));
    assert.ok(adsenseSetup.includes('privacy.html` description / OGP / Twitter metadata mention account-free play, error reporting, start/finish lifecycle notifications, AdSense review, and ads'));
    assert.ok(adsenseSetup.includes('stale privacy-page content'));
    assert.ok(adsenseSetup.includes('<PUBLIC_ORIGIN>/privacy.html'));
    assert.ok(adsenseSetup.includes('<PUBLIC_ORIGIN>/rules.html'));
    assert.ok(adsenseSetup.includes('their description / OGP / Twitter metadata matches the current privacy and rule-page wording'));
    assert.ok(adsenseSetup.includes('If shared `style.css` changed during review, confirm both pages remain readable at narrow mobile width'));
    assert.ok(adsenseSetup.includes('does not hardcode staging origins or localhost into preview tags'));
    assert.ok(adsenseSetup.includes('for path in / /privacy.html /rules.html /manifest.json /manifest.webmanifest /icons/icon-192.png /icons/icon-512.png /sw.js; do'));
    assert.ok(adsenseSetup.includes('status=$(curl -fsSI -o /dev/null -w "%{http_code}" "$PUBLIC_ORIGIN$path")'));
    assert.ok(adsenseSetup.includes('if [ "$status" != "200" ]; then'));
    assert.ok(adsenseSetup.includes('<PUBLIC_ORIGIN>/manifest.webmanifest'));
    assert.ok(adsenseSetup.includes('<PUBLIC_ORIGIN>/icons/icon-192.png` and `<PUBLIC_ORIGIN>/icons/icon-512.png'));
    assert.ok(adsenseSetup.includes('OGP/PWA icon PNGs are reachable from the public origin; local dimension checks below verify they match the advertised sizes'));
    assert.ok(adsenseSetup.includes('Local icon dimension check before deploy'));
    assert.ok(adsenseSetup.includes('Local OGP/PWA icon dimension checks passed'));
    assert.ok(adsenseSetup.includes("struct.unpack('>II', data[16:24])"));
    assert.ok(adsenseSetup.includes('card selection'));
    assert.ok(adsenseSetup.includes('description / OGP / Twitter metadata'));
    assert.ok(adsenseSetup.includes('Keep each public-page description / OGP / Twitter description concise'));
    assert.ok(adsenseSetup.includes('Keep public-page titles consistent across HTML title, OGP, and Twitter metadata'));
    assert.ok(adsenseSetup.includes('referenced PNG assets remain 512x512 and 192x192'));
    assert.ok(adsenseSetup.includes('Keep `og:site_name`, `og:type`, and `twitter:card` stable'));
    assert.ok(adsenseSetup.includes('登録不要 / no-registration play'));
    assert.ok(adsenseSetup.includes('The title page is reachable from the public origin'));
    assert.ok(adsenseSetup.includes('account-free play, the win condition, card selection, facility and landmark construction, and save/resume'));
    assert.ok(adsenseSetup.includes('shared previews do not show stale rule-page content'));
    assert.ok(adsenseSetup.includes('remain static explanation pages without page scripts, forms, buttons, `dialog` / `details` / `summary`, extra `src` asset loads, embedded media elements, inline event handlers, app `id`/`data-*` attributes, `data-ui-action`, automatic redirects / meta refresh, ad placeholders, or an AdSense loader'));
    assert.ok(adsenseSetup.includes('<dialog|<details|<summary'));
    assert.ok(adsenseSetup.includes('`og:image` and `twitter:image` both point to `/icons/icon-512.png`'));
    assert.ok(adsenseSetup.includes('Preview image metadata should stay same-origin relative'));
    assert.ok(adsenseSetup.includes('image alt text is present'));
    assert.ok(adsenseSetup.includes('as advertised by metadata and manifests'));
    assert.ok(adsenseSetup.includes('facility and landmark construction'));
    assert.ok(adsenseSetup.includes('save/resume behavior'));
    assert.ok(adsenseSetup.includes('landmarks, and the last updated date'));
    assert.ok(adsenseSetup.includes('property="og:image" content="/icons/icon-512.png"'));
    assert.ok(adsenseSetup.includes('property="og:image:width" content="512"'));
    assert.ok(adsenseSetup.includes('property="og:image:height" content="512"'));
    assert.ok(adsenseSetup.includes('name="twitter:image" content="/icons/icon-512.png"'));
    assert.ok(adsenseSetup.includes('property="og:image:alt"'));
    assert.ok(adsenseSetup.includes('name="twitter:image:alt"'));
    assert.ok(adsenseSetup.includes('curl -fsS "$PUBLIC_ORIGIN/manifest.json" | grep -E "ダイスシティ|start_url|standalone|theme_color|orientation|192x192|512x512|icon-192|icon-512"'));
    assert.ok(adsenseSetup.includes('curl -fsS "$PUBLIC_ORIGIN/manifest.webmanifest" | grep -E "ダイスシティ|start_url|standalone|theme_color|orientation|192x192|512x512|icon-192|icon-512"'));
    assert.ok(adsenseSetup.includes('curl -fsS "$PUBLIC_ORIGIN/api/version" | grep -E "hash"'));
    assert.ok(adsenseSetup.includes('curl -fsS "$PUBLIC_ORIGIN/" | grep -E "index,follow|style.css|登録不要|privacy.html|rules.html|og:description|twitter:description|og:image|twitter:image|og:image:alt|twitter:image:alt"'));
    assert.ok(adsenseSetup.includes('curl -fsS "$PUBLIC_ORIGIN/rules.html" | grep -E "index,follow|style.css|privacy.html|アカウント登録なし|勝利条件|カード選択|サイコロの出目|施設とランドマークの建設|保存と再開|最終更新日: 2026-05-27|og:description|twitter:description|og:image|twitter:image|og:image:alt|twitter:image:alt"'));
    assert.ok(adsenseSetup.includes('curl -fsS "$PUBLIC_ORIGIN/privacy.html" | grep -E "index,follow|style.css|rules.html|アカウント登録'));
    assert.ok(adsenseSetup.includes('開始終了通知|ゲーム開始や終了|プレイヤー名|ルームコード|再接続トークン|カード一覧|保存データ全体|完全なスナップショット'));
    assert.ok(adsenseSetup.includes('実際の広告ユニット|お問い合わせ|秘密情報|最終更新日: 2026-05-27|og:description'));
    assert.ok(adsenseSetup.includes('Negative checks for review-mode URL metadata, external stylesheets, and public-page link hints on all public pages'));
    assert.ok(adsenseSetup.includes('canonical([[:space:]]|'));
    assert.ok(adsenseSetup.includes('(property|name)[[:space:]]*='));
    assert.ok(adsenseSetup.includes('og:url|twitter:url'));
    assert.ok(adsenseSetup.includes('preconnect|dns-prefetch|preload|modulepreload'));
    assert.ok(adsenseSetup.includes('Public page URL metadata, external stylesheet, and public-page link hint checks passed'));
    assert.ok(adsenseSetup.includes('Negative checks for the static explanation pages'));
    assert.ok(adsenseSetup.includes('for page in rules.html privacy.html; do'));
    assert.ok(adsenseSetup.includes('data-ad-client[[:space:]]*='));
    assert.ok(adsenseSetup.includes('data-ad-slot[[:space:]]*='));
    assert.ok(adsenseSetup.includes('[[:space:]]id[[:space:]]*='));
    assert.ok(adsenseSetup.includes('role[[:space:]]*=[[:space:]]*"button"'));
    assert.ok(adsenseSetup.includes('Unexpected active or embedded content found in $page'));
    assert.ok(adsenseSetup.includes('Static explanation page negative checks passed'));
    assert.ok(adsenseSetup.includes('/api/client-error-test'));
    assert.ok(adsenseSetup.includes('NTFY_TOPIC` is not public or guessable'));
    assert.ok(adsenseSetup.includes('Use `docs/OPERATIONS.md` as the source of truth for the full production environment list'));
    assert.ok(adsenseSetup.includes('NODE_ENV=production'));
    assert.ok(adsenseSetup.includes('BUILD_HASH'));
    assert.ok(adsenseSetup.includes('CLIENT_ERROR_ALLOW_NO_ORIGIN'));
    assert.ok(adsenseSetup.includes('ad surfaces remain placeholder-only'));
    assert.ok(adsenseSetup.includes('live ad units (`<ins class="adsbygoogle">`, `data-ad-client`, `data-ad-slot`, ad unit ids) remain absent until real ad units are intentionally configured after review'));
    assert.ok(adsenseSetup.includes('Do not add live ad units'));
    assert.ok(adsenseSetup.includes('<ins class="adsbygoogle">'));
    assert.ok(adsenseSetup.includes('data-ad-client'));
    assert.ok(adsenseSetup.includes('data-ad-slot'));
    assert.ok(adsenseSetup.includes('Allowed placeholder locations are `title-bottom`, `rules-bottom`, and `result-bottom` only'));
    assert.ok(adsenseSetup.includes('does not look like a reward, button, or call to action'));
    assert.ok(adsenseSetup.includes('pagead2.googlesyndication.com'));
    assert.ok(adsenseSetup.includes('index.html'));
    assert.ok(adsenseSetup.includes('Submission fixes during review must stay within `docs/OPERATIONS.md` の `AdSense Review Change Policy`'));
    assert.ok(adsenseSetup.includes('Before clicking submit in AdSense or after review-period public-page changes'));
    assert.ok(adsenseSetup.includes('/icons/icon-192.png` and `/icons/icon-512.png` are reachable from the public origin; the local dimension check confirms'));
    assert.ok(adsenseSetup.includes('Local OGP/PWA icon dimension checks pass for `icons/icon-192.png` and `icons/icon-512.png` before deploy'));
    assert.ok(adsenseSetup.includes('manifest / OGP advertised sizes'));
    assert.ok(adsenseSetup.includes('stale-client handling has been checked by comparing `/api/version` with `window.MACHIKORO_CLIENT_VERSION`'));
    assert.ok(adsenseSetup.includes('applicable Public Preflight Summary items are green'));
    assert.ok(adsenseSetup.includes('run the missing local checks before submission'));
    assert.ok(adsenseSetup.includes('do not use submission cleanup as a reason to change UI flow, ad placement, PWA behavior, URLs, game rules, or broad architecture'));
    assert.ok(adsenseSetup.includes('After review, if real ad units or an SDK adapter are intentionally added'));
    assert.ok(adsenseSetup.includes('after any post-review ad SDK/unit change or intentional public-page metadata/copy change'));
    assert.ok(operations.includes('AdSense Review Change Policy'));
    assert.ok(handoff.includes('AdSense Review Change Policy'));
    assert.ok(handoff.includes('審査中は docs/static 中心に限定'));
    assert.ok(handoff.includes('docs/static 変更でも URL/PWA/広告位置/ルール/広範な UI 挙動を変えない'));
    assert.ok(handoff.includes('unknown通知修正、CI失敗修正、軽微CSSの緊急例外も `docs/OPERATIONS.md` の条件内で扱う'));
    assert.ok(handoff.includes('UI大改修、PWA挙動変更、URL変更、ルール変更、大規模リファクタ、実広告ユニット、SDK adapter、広告位置変更、広告拡張を追加しない'));
    assert.ok(handoff.includes('`index.html` head の AdSense 審査 loader は1つだけ維持'));
    assert.ok(handoff.includes('追加 loader や live ad unit を入れない'));
    assert.ok(handoff.includes('`canonical` / `og:url` / `twitter:url`'));
    assert.ok(handoff.includes('`preconnect` / `dns-prefetch` / `preload` / `modulepreload`'));
    assert.ok(handoff.includes('公開ページの CSS は共有 `style.css` に限定'));
    assert.ok(handoff.includes('外部 CSS host を追加しない'));
    assert.ok(handoff.includes('URL 方針、外部接続方針、または CSS 配信方針の変更'));
    assert.ok(operations.includes('keep changes small and stability-focused'));
    assert.ok(operations.includes('Keep commits small'));
    assert.ok(operations.includes('enable ads after review, or enable PWA production traffic'));
    assert.ok(operations.includes('Before public traffic, AdSense review submission/recheck, ads after review, or wider PWA install testing'));
    assert.ok(operations.includes('For AdSense review submission/recheck, run the public URL, OGP/PWA icon reachability, local OGP/PWA icon dimension, URL metadata / external stylesheet / public-page link hint, and static explanation page negative checks in `docs/ADSENSE_SETUP.md`'));
    assert.ok(operations.includes('Public page URL metadata, external stylesheet, and public-page link hint checks passed'));
    assert.ok(operations.includes('Local OGP/PWA icon dimension checks passed'));
    assert.ok(operations.includes('Static explanation page negative checks passed'));
    assert.ok(operations.includes('docs cleanup'));
    assert.ok(operations.includes('OGP/image metadata wording'));
    assert.ok(operations.includes('how-to text'));
    assert.ok(operations.includes('Unknown notification fixes, CI failure fixes, and minor shared `style.css` changes are emergency exceptions'));
    assert.ok(operations.includes('static-page test hardening'));
    assert.ok(operations.includes('Unknown client-error notifications and CI failures are allowed during review'));
    assert.ok(operations.includes('For AdSense review or any code-free triage window'));
    assert.ok(operations.includes('decide whether submission/recheck should pause'));
    assert.ok(operations.includes('if relying on CI, confirm which commands CI covers'));
    assert.ok(operations.includes('do not hide the notification by only reclassifying or suppressing it'));
    assert.ok(operations.includes('typo fixes'));
    assert.ok(operations.includes('minor shared `style.css` changes'));
    assert.ok(operations.includes('Review-period static page CSS must stay on the shared `style.css`'));
    assert.ok(operations.includes('do not add external CSS hosts'));
    assert.ok(operations.includes('without automatic redirects or meta refresh'));
    assert.ok(operations.includes('Do not change during review: large UI redesigns, PWA behavior changes, URL changes, rule changes, and broad refactors'));
    assert.ok(operations.includes('Unknown notification fixes, CI failure fixes, and minor shared `style.css` changes are the only emergency exceptions'));
    assert.ok(operations.includes('large UI redesigns'));
    assert.ok(operations.includes('ad placement changes'));
    assert.ok(operations.includes('Live ad units'));
    assert.ok(operations.includes('SDK adapters'));
    assert.ok(operations.includes('Live ad units, SDK adapters, ad placement changes, and ad expansion are post-review only'));
    assert.ok(operations.includes('Do not treat incident response or CI cleanup as permission to add them during review'));
    assert.ok(operations.includes('PWA behavior changes'));
    assert.ok(operations.includes('URL changes'));
    assert.ok(operations.includes('rule changes'));
    assert.ok(operations.includes('broad refactors'));
    assert.ok(operations.includes('Public-page invariant additions during review should be tests/docs only'));
    assert.ok(operations.includes('do not change behavior, URLs, PWA update flow, ad placement, or game rules for invariant cleanup alone'));
    assert.ok(operations.includes('Treat `canonical`, `og:url`, and `twitter:url` metadata as URL policy changes during review'));
    assert.ok(operations.includes('Treat public-page link hints such as `preconnect`, `dns-prefetch`, `preload`, and `modulepreload` as external connection policy changes during review'));
    assert.ok(operations.includes('git diff --check'));
    assert.ok(operations.includes('node tests/main.test.js'));
    assert.ok(operations.includes('npm run test:static'));
    assert.ok(operations.includes('title page and rule-page metadata mention 登録不要 / no-registration play'));
    assert.ok(operations.includes('privacy-page metadata mentions error reporting / lifecycle notifications / AdSense review / ad topics'));
    assert.ok(operations.includes('If shared `style.css` changes during review, check `privacy.html` and `rules.html` at narrow mobile width'));
    assert.ok(operations.includes('lifecycle notification privacy'));
    assert.ok(operations.includes('rules.html` explains the win condition'));
    assert.ok(operations.includes('OGP/Twitter rule-page metadata current'));
    assert.ok(operations.includes('lifecycle notification privacy, contact guidance, public-secret redaction guidance, and the last updated date'));
    assert.ok(operations.includes('match the allowed-placement policy in `docs/ADS_PLAN.md`'));
});
