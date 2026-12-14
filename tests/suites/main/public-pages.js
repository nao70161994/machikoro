const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { runTest } = require('../../helpers/test-utils');
const { readSunsetStyles } = require('../../helpers/main-fixtures');

runTest('公開タイトル変更後のロゴ/PWA/公開ページはダイスシティで一貫し折り返し対策を持つ', () => {
    const html = fs.readFileSync(path.join(__dirname, '../../..', 'index.html'), 'utf8');
    const css = readSunsetStyles();
    const privacy = fs.readFileSync(path.join(__dirname, '../../..', 'privacy.html'), 'utf8');
    const rules = fs.readFileSync(path.join(__dirname, '../../..', 'rules.html'), 'utf8');
    const howToPlay = fs.readFileSync(path.join(__dirname, '../../..', 'how-to-play.html'), 'utf8');
    const cardsPage = fs.readFileSync(path.join(__dirname, '../../..', 'cards.html'), 'utf8');
    const aiCpu = fs.readFileSync(path.join(__dirname, '../../..', 'ai-cpu.html'), 'utf8');
    const readme = fs.readFileSync(path.join(__dirname, '../../..', 'README.md'), 'utf8');
    const riskPlan = fs.readFileSync(path.join(__dirname, '../../..', 'docs/RISK_REDUCTION_PLAN.md'), 'utf8');
    const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, '../../..', 'manifest.json'), 'utf8'));
    const webmanifest = JSON.parse(fs.readFileSync(path.join(__dirname, '../../..', 'manifest.webmanifest'), 'utf8'));
    const server = fs.readFileSync(path.join(__dirname, '../../..', 'server.js'), 'utf8');
    const reportDelivery = fs.readFileSync(path.join(__dirname, '../../..', 'server/reportDelivery.js'), 'utf8');
    const serverReporting = [server, reportDelivery].join('\n');
    const ntfyDocs = fs.readFileSync(path.join(__dirname, '../../..', 'docs/NTFY_ERROR_REPORTING.md'), 'utf8');
    const publicSurfaces = [html, privacy, rules, howToPlay, cardsPage, aiCpu, readme, riskPlan, ntfyDocs].join('\n');
    assert.ok(ntfyDocs.includes('browser client-error and lifecycle notifications'));
    assert.ok(ntfyDocs.includes('NODE_ENV=production'));
    assert.ok(ntfyDocs.includes('BUILD_HASH'));
    assert.ok(ntfyDocs.includes('docs/OPERATIONS.md` as the source of truth'));
    assert.ok(ntfyDocs.includes('GitHub Actions UI monitoring as the fallback'));
    assert.ok(ntfyDocs.includes('unknown/CI notification fixes must stay within `docs/OPERATIONS.md` の `AdSense Review Change Policy`'));
    assert.ok(!ntfyDocs.includes('topic name to publish client errors to'));

    const manifestKeys = ['background_color', 'description', 'display', 'icons', 'id', 'lang', 'name', 'orientation', 'short_name', 'start_url', 'theme_color'];
    assert.deepStrictEqual(Object.keys(manifest).sort(), manifestKeys);
    assert.deepStrictEqual(Object.keys(webmanifest).sort(), manifestKeys);
    assert.deepStrictEqual(webmanifest, manifest);

    assert.ok(html.includes('<title>ダイスシティ</title>'));
    assert.ok(html.includes('<h1 id="titleHeading">ダイスシティ</h1>'));
    const titleScreen = html.slice(html.indexOf('<div id="titleScreen"'), html.indexOf('<div id="gameScreen"'));
    const pwaBanners = html.slice(html.indexOf('<div id="pwaUpdateBanner"'), html.indexOf('<script src="js/Card.js"></script>'));
    assert.ok(!/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(titleScreen));
    assert.ok(!/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(pwaBanners));
    assert.ok(!titleScreen.includes('?? ルール'));
    assert.ok(!titleScreen.includes('?? ローカル'));
    assert.ok(!pwaBanners.includes('??'));
    assert.ok(html.includes('data-ui-action="showRules">ルール</button>'));
    assert.ok(html.includes('id="tabLocal" role="tab" aria-selected="true" aria-controls="tabContentLocal" tabindex="0">この端末</button>'));
    assert.ok(html.includes('<span class="pwa-banner-icon">更新</span>'));
    assert.ok(html.includes('<span class="pwa-banner-icon">追加</span>'));
    assert.ok(html.includes('content="ダイスシティ'));
    assert.ok(privacy.includes('<title>プライバシーポリシー - ダイスシティ</title>'));
    assert.ok(rules.includes('<title>ルール - ダイスシティ</title>'));
    assert.ok(howToPlay.includes('<title>遊び方 - ダイスシティ</title>'));
    assert.ok(cardsPage.includes('<title>カードとランドマーク - ダイスシティ</title>'));
    assert.ok(aiCpu.includes('<title>CPUとAI - ダイスシティ</title>'));
    assert.strictEqual(manifest.name, 'ダイスシティ');
    assert.strictEqual(manifest.short_name, 'ダイスシティ');
    assert.strictEqual(manifest.description, 'ダイスシティ - オンライン・オフライン対応のブラウザボードゲーム');
    assert.strictEqual(manifest.lang, 'ja');
    assert.strictEqual(manifest.id, '/');
    assert.strictEqual(manifest.start_url, '/');
    assert.strictEqual(manifest.display, 'standalone');
    assert.strictEqual(manifest.background_color, '#0f0e17');
    assert.strictEqual(manifest.theme_color, '#0f0e17');
    assert.strictEqual(manifest.orientation, 'any');
    assert.deepStrictEqual(manifest.icons.map((icon) => icon.src).sort(), ['/icons/dice-city-mark.svg', '/icons/icon-192.png', '/icons/icon-512.png']);
    assert.deepStrictEqual(manifest.icons.find((icon) => icon.type === 'image/svg+xml'), {
        src: '/icons/dice-city-mark.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any',
    });
    assert.ok(manifest.icons.filter((icon) => icon.type === 'image/png').every((icon) => icon.purpose === 'any maskable'));
    assert.strictEqual(webmanifest.name, 'ダイスシティ');
    assert.strictEqual(webmanifest.short_name, 'ダイスシティ');
    assert.strictEqual(webmanifest.description, 'ダイスシティ - オンライン・オフライン対応のブラウザボードゲーム');
    assert.strictEqual(webmanifest.lang, 'ja');
    assert.strictEqual(webmanifest.id, '/');
    assert.strictEqual(webmanifest.start_url, '/');
    assert.strictEqual(webmanifest.display, 'standalone');
    assert.strictEqual(webmanifest.background_color, '#0f0e17');
    assert.strictEqual(webmanifest.theme_color, '#0f0e17');
    assert.strictEqual(webmanifest.orientation, 'any');
    assert.deepStrictEqual(webmanifest.icons.map((icon) => icon.src).sort(), ['/icons/dice-city-mark.svg', '/icons/icon-192.png', '/icons/icon-512.png']);
    assert.deepStrictEqual(webmanifest.icons.find((icon) => icon.type === 'image/svg+xml'), {
        src: '/icons/dice-city-mark.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any',
    });
    assert.ok(webmanifest.icons.filter((icon) => icon.type === 'image/png').every((icon) => icon.purpose === 'any maskable'));
    const head = html.slice(html.indexOf('<head>'), html.indexOf('</head>'));
    assert.strictEqual((head.match(/<link rel="manifest"/g) || []).length, 1);
    assert.ok(head.includes('<link rel="manifest" href="/manifest.webmanifest">'));
    assert.strictEqual((head.match(/<meta name="theme-color"/g) || []).length, 1);
    assert.ok(head.includes('<meta name="theme-color" content="#0f0e17">'));
    assert.strictEqual((head.match(/<meta name="mobile-web-app-capable"/g) || []).length, 1);
    assert.ok(head.includes('<meta name="mobile-web-app-capable" content="yes">'));
    assert.strictEqual((head.match(/<meta name="apple-mobile-web-app-capable"/g) || []).length, 1);
    assert.ok(head.includes('<meta name="apple-mobile-web-app-capable" content="yes">'));
    assert.strictEqual((head.match(/<meta name="apple-mobile-web-app-status-bar-style"/g) || []).length, 1);
    assert.ok(head.includes('<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">'));
    assert.strictEqual((head.match(/<meta name="apple-mobile-web-app-title"/g) || []).length, 1);
    assert.ok(head.includes('<meta name="apple-mobile-web-app-title" content="ダイスシティ">'));
    assert.strictEqual((head.match(/<link rel="apple-touch-icon"/g) || []).length, 1);
    assert.ok(html.includes('<link rel="apple-touch-icon" href="/icons/icon-192.png">'));
    assert.ok(css.includes('.title-header h1'));
    assert.ok(css.includes('font-size: clamp(24px, 9vw, 52px);'));
    assert.ok(css.includes('white-space: nowrap;'));
    assert.ok(css.includes('letter-spacing: clamp(1px, 0.8vw, 6px);'));
    assert.ok(css.includes('.title-logo-sub'));
    assert.ok(css.includes('font-size: clamp(9px, 2.8vw, 11px);'));
    assert.ok(!publicSurfaces.includes('街コロ'));
    assert.ok(!publicSurfaces.includes('[Machikoro]'));
    assert.ok(!publicSurfaces.includes('Machikoro ntfy'));
    assert.ok(!serverReporting.includes('[Machikoro]'));
    assert.ok(serverReporting.includes('[ダイスシティ] Client Error'));
    assert.ok(riskPlan.includes('2026-05-26 Title Logo Layout Update'));
    assert.ok(riskPlan.includes('2026-05-26 Public Name Final Audit'));
});

runTest('公開ページはOGP/Twitter preview用メタ情報と画像を持つ', () => {
    const pages = [
        {
            file: 'index.html',
            title: 'ダイスシティ',
            type: 'website',
            description: 'ダイスシティは、登録不要でサイコロと街づくりを楽しめるブラウザボードゲームです。目的、カード、CPU、PWA対応も案内します。',
            previewDescription: 'ダイスシティは、登録不要でサイコロと街づくりを楽しめるブラウザボードゲームです。目的、カード、CPU、PWA対応も案内します。'
        },
        {
            file: 'rules.html',
            title: 'ルール - ダイスシティ',
            type: 'article',
            description: 'ダイスシティの基本ルール。アカウント登録なしのはじめ方、勝利条件、カード選択、施設とランドマーク建設、保存と再開を説明します。',
            previewDescription: 'アカウント登録なしのはじめ方、勝利条件、カード選択、施設とランドマーク建設、保存と再開など、ダイスシティの基本ルールを説明します。'
        },
        {
            file: 'how-to-play.html',
            title: '遊び方 - ダイスシティ',
            type: 'article',
            description: 'ダイスシティの遊び方。目的、勝利条件、ターンの流れ、サイコロとカード、PWAとしての遊び方を説明します。',
            previewDescription: '目的、勝利条件、ターンの流れ、サイコロとカード、PWAとしての遊び方が分かるダイスシティのガイドです。'
        },
        {
            file: 'cards.html',
            title: 'カードとランドマーク - ダイスシティ',
            type: 'article',
            description: 'ダイスシティのカードカテゴリ、色ごとの発動条件、ランドマーク効果、建設方針を説明します。',
            previewDescription: 'カードカテゴリ、色ごとの発動条件、ランドマーク効果、建設方針をまとめたダイスシティの施設ガイドです。'
        },
        {
            file: 'ai-cpu.html',
            title: 'CPUとAI - ダイスシティ',
            type: 'article',
            description: 'ダイスシティのCPU難易度、最強CPU、AI深層学習CPU、ローカル練習とオンラインCPU補充を説明します。',
            previewDescription: 'CPU難易度、最強CPU、AI深層学習CPU、ローカル練習とオンラインCPU補充を説明するダイスシティのAIガイドです。'
        },
        {
            file: 'privacy.html',
            title: 'プライバシーポリシー - ダイスシティ',
            type: 'article',
            description: 'ダイスシティのプライバシーポリシー。アカウント登録不要の遊び方、保存データ、オンライン対戦、エラー通知・開始終了通知、AdSense審査と広告について説明します。',
            previewDescription: 'アカウント登録不要の遊び方、保存データ、オンライン対戦、エラー通知・開始終了通知、AdSense審査と広告について説明します。'
        }
    ];

    for (const page of pages) {
        const html = fs.readFileSync(path.join(__dirname, '../../..', page.file), 'utf8');
        const head = html.slice(html.indexOf('<head>'), html.indexOf('</head>'));

        assert.ok(html.includes('<html lang="ja">'));
        assert.strictEqual((head.match(/<meta charset=/g) || []).length, 1);
        assert.strictEqual((head.match(/<title>/g) || []).length, 1);
        assert.strictEqual((head.match(/<meta name="viewport"/g) || []).length, 1);
        assert.ok(head.includes('<meta charset="UTF-8">'));
        assert.ok(head.includes(`<title>${page.title}</title>`));
        assert.strictEqual((head.match(/<link rel="stylesheet"/g) || []).length, 1);
        assert.ok(head.includes('<link rel="stylesheet" href="style.css">'));
        assert.ok(head.includes('<meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">'));
        assert.strictEqual((head.match(/<meta name="robots"/g) || []).length, 1);
        assert.ok(head.includes('<meta name="robots" content="index,follow">'));
        assert.ok(!head.includes('noindex'));
        assert.ok(!head.includes('machikoro-9jv2.onrender.com'));
        assert.ok(!head.includes('localhost'));
        const getMetaContent = (pattern) => {
            const match = head.match(pattern);
            assert.ok(match, 'missing meta in ' + page.file + ': ' + pattern);
            return match[1];
        };
        const countMeta = (pattern) => (head.match(pattern) || []).length;
        assert.strictEqual(countMeta(/<meta name="description"/g), 1);
        assert.strictEqual(countMeta(/<meta property="og:site_name"/g), 1);
        assert.strictEqual(countMeta(/<meta property="og:type"/g), 1);
        assert.strictEqual(countMeta(/<meta property="og:title"/g), 1);
        assert.strictEqual(countMeta(/<meta property="og:description"/g), 1);
        assert.strictEqual(countMeta(/<meta property="og:image"/g), 1);
        assert.strictEqual(countMeta(/<meta property="og:image:width"/g), 1);
        assert.strictEqual(countMeta(/<meta property="og:image:height"/g), 1);
        assert.strictEqual(countMeta(/<meta property="og:image:alt"/g), 1);
        assert.strictEqual(countMeta(/<meta name="twitter:card"/g), 1);
        assert.strictEqual(countMeta(/<meta name="twitter:title"/g), 1);
        assert.strictEqual(countMeta(/<meta name="twitter:description"/g), 1);
        assert.strictEqual(countMeta(/<meta name="twitter:image"/g), 1);
        assert.strictEqual(countMeta(/<meta name="twitter:image:alt"/g), 1);
        const ogSiteName = getMetaContent(/<meta property="og:site_name" content="([^"]+)">/);
        const ogType = getMetaContent(/<meta property="og:type" content="([^"]+)">/);
        const twitterCard = getMetaContent(/<meta name="twitter:card" content="([^"]+)">/);
        assert.strictEqual(ogSiteName, 'ダイスシティ');
        assert.strictEqual(ogType, page.type);
        assert.strictEqual(twitterCard, 'summary');
        const ogTitle = getMetaContent(/<meta property="og:title" content="([^"]+)">/);
        const twitterTitle = getMetaContent(/<meta name="twitter:title" content="([^"]+)">/);
        assert.strictEqual(ogTitle, page.title);
        assert.strictEqual(twitterTitle, page.title);
        assert.ok(page.title.length <= 60);
        const description = getMetaContent(/<meta name="description" content="([^"]+)">/);
        const ogDescription = getMetaContent(/<meta property="og:description" content="([^"]+)">/);
        const twitterDescription = getMetaContent(/<meta name="twitter:description" content="([^"]+)">/);
        const ogImage = getMetaContent(/<meta property="og:image" content="([^"]+)">/);
        const twitterImage = getMetaContent(/<meta name="twitter:image" content="([^"]+)">/);
        assert.strictEqual(ogImage, '/icons/icon-512.png');
        assert.strictEqual(twitterImage, '/icons/icon-512.png');
        assert.ok(!/^https?:\/\//.test(ogImage));
        assert.ok(!/^https?:\/\//.test(twitterImage));
        const previewDescriptions = [description, ogDescription, twitterDescription];
        assert.strictEqual(description, page.description);
        assert.strictEqual(ogDescription, page.previewDescription);
        assert.strictEqual(twitterDescription, page.previewDescription);
        assert.ok(description.length > 20);
        assert.ok(description.length <= 160);
        assert.ok(ogDescription.length <= 160);
        assert.ok(twitterDescription.length <= 160);
        assert.ok(head.includes('<meta property="og:site_name" content="ダイスシティ">'));
        assert.ok(head.includes(`<meta property="og:type" content="${page.type}">`));
        assert.ok(head.includes(`<meta property="og:title" content="${page.title}">`));
        assert.ok(head.includes('<meta property="og:description"'));
        assert.ok(head.includes('<meta property="og:image" content="/icons/icon-512.png">'));
        assert.ok(head.includes('<meta property="og:image:width" content="512">'));
        assert.ok(head.includes('<meta property="og:image:height" content="512">'));
        assert.ok(head.includes('<meta property="og:image:alt" content="ダイスシティのアプリアイコン">'));
        assert.ok(head.includes('<meta name="twitter:card" content="summary">'));
        assert.ok(head.includes(`<meta name="twitter:title" content="${page.title}">`));
        assert.ok(head.includes('<meta name="twitter:description"'));
        assert.ok(head.includes('<meta name="twitter:image" content="/icons/icon-512.png">'));
        assert.ok(head.includes('<meta name="twitter:image:alt" content="ダイスシティのアプリアイコン">'));
        if (page.file === 'index.html') {
            for (const previewDescription of previewDescriptions) {
                assert.ok(previewDescription.includes('登録不要'));
            }
        }
        if (page.file === 'rules.html') {
            for (const previewDescription of previewDescriptions) {
                assert.ok(previewDescription.includes('アカウント登録なし'));
                assert.ok(previewDescription.includes('勝利条件'));
                assert.ok(previewDescription.includes('カード選択'));
                assert.ok(previewDescription.includes('保存と再開'));
            }
        }
        if (page.file === 'privacy.html') {
            for (const previewDescription of previewDescriptions) {
                assert.ok(previewDescription.includes('アカウント登録不要'));
                assert.ok(previewDescription.includes('エラー通知'));
                assert.ok(previewDescription.includes('AdSense審査'));
                assert.ok(previewDescription.includes('広告'));
            }
        }
        if (page.file === 'how-to-play.html') {
            for (const previewDescription of previewDescriptions) {
                assert.ok(previewDescription.includes('目的'));
                assert.ok(previewDescription.includes('勝利条件'));
                assert.ok(previewDescription.includes('ターンの流れ'));
                assert.ok(previewDescription.includes('PWA'));
            }
        }
        if (page.file === 'cards.html') {
            for (const previewDescription of previewDescriptions) {
                assert.ok(previewDescription.includes('カードカテゴリ'));
                assert.ok(previewDescription.includes('ランドマーク'));
                assert.ok(previewDescription.includes('建設方針'));
            }
        }
        if (page.file === 'ai-cpu.html') {
            for (const previewDescription of previewDescriptions) {
                assert.ok(previewDescription.includes('CPU難易度'));
                assert.ok(previewDescription.includes('AI深層学習CPU'));
                assert.ok(previewDescription.includes('オンラインCPU補充'));
            }
        }
    }

    const readPngSize = (relativePath) => {
        const bytes = fs.readFileSync(path.join(__dirname, '../../..', relativePath));
        assert.strictEqual(bytes.slice(1, 4).toString('ascii'), 'PNG');
        return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
    };
    assert.deepStrictEqual(readPngSize('icons/icon-512.png'), { width: 512, height: 512 });
    assert.deepStrictEqual(readPngSize('icons/icon-192.png'), { width: 192, height: 192 });
});
