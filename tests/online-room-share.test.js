'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const OnlineRoomShare = require('../js/onlineRoomShare');
const { runTest } = require('./helpers/test-utils');

runTest('online room shareはroom IDと参加者をescapeして共有手順を常設する', () => {
    assert.strictEqual(
        OnlineRoomShare.buildWaitingStatus(' abc123 '),
        'ルーム ABC123 を作成しました。参加者を待っています。'
    );
    assert.strictEqual(
        OnlineRoomShare.buildWaitingStatus('abc123', ['Alice', '待機中...', 'CPU（普通）']),
        'ルーム ABC123。3枠中2人が参加しています。'
    );
    const createdHtml = OnlineRoomShare.buildWaitingHtml('ABC123');
    assert.ok(createdHtml.includes('ルームを作成しました！'));
    assert.ok(createdHtml.includes('プレイヤーを待っています...'));
    const html = OnlineRoomShare.buildWaitingHtml(' ab<12 ', ['Alice', '<Bob>', '待機中...']);
    assert.ok(html.includes('data-ui-action="copyOnlineRoomId"'));
    assert.ok(html.includes('data-ui-action="toggleOnlineRoomQr"'));
    assert.ok(html.includes('data-room-qr-container'));
    assert.ok(html.includes('data-room-id="AB&lt;12"'));
    assert.ok(html.includes('招待リンクをコピー'));
    assert.ok(html.includes('data-copy-invite="true"'));
    assert.ok(html.includes('data-room-id="AB&lt;12" data-waiting-focus="invite-link" readonly hidden'));
    assert.ok(html.includes('参加席 <span>3席</span>'));
    assert.ok(html.includes('&lt;Bob&gt;</span>'));
    assert.ok(html.includes('data-seat-state="empty"'));
    assert.ok(html.includes('参加枠が揃い、全員が準備完了になると自動開始します'));
    assert.ok(html.includes('data-ui-action="leaveOnlineLobby"'));
    assert.ok(html.includes('待機室から退出'));
    assert.ok(!html.includes('<Bob>'));
    const readyHtml = OnlineRoomShare.buildWaitingHtml('ABC123', ['Alice', 'Bob']);
    assert.ok(readyHtml.includes('参加席 <span>2席</span>'));
    assert.ok(readyHtml.includes('自動開始します'));
    const optionHtml = OnlineRoomShare.buildWaitingHtml('ABC123', ['Alice', 'Bob'], {
        marketRule: 'ten-type',
    });
    assert.ok(optionHtml.includes('公式10種類市場'));
    assert.ok(optionHtml.includes('常に異なる10種類になるまで山札から補充します'));
    assert.ok(createdHtml.includes('通常市場'));
});

runTest('online room shareはID選択とQR表示のDOM操作を依存注入でまとめる', () => {
    const selectionCalls = [];
    const target = { focus(options) { selectionCalls.push(['focus', options]); } };
    const selection = {
        removeAllRanges() { selectionCalls.push(['clear']); },
        addRange(range) { selectionCalls.push(['add', range]); },
    };
    const range = { selectNodeContents(node) { selectionCalls.push(['select', node]); } };
    assert.strictEqual(OnlineRoomShare.selectRoomIdText({
        document: {
            querySelector: selector => selector === '.room-id-display[data-room-id-value]' ? target : null,
            createRange: () => range,
        },
        window: { getSelection: () => selection },
    }), true);
    assert.deepStrictEqual(selectionCalls, [
        ['select', target], ['clear'], ['add', range], ['focus', { preventScroll: true }],
    ]);

    let visible = false;
    let qrBuilds = 0;
    const attributes = {};
    const container = {
        innerHTML: '',
        classList: {
            contains: name => name === 'is-visible' && visible,
            toggle(name, value) { if (name === 'is-visible') visible = value; },
        },
    };
    const button = {
        parentElement: { querySelector: selector => selector === '[data-room-qr-container]' ? container : null },
        setAttribute(name, value) { attributes[name] = value; },
    };
    const effects = {
        document: { querySelector: selector => selector === '.room-qr-toggle[data-room-id="ABC123"]' ? button : null },
        window: { location: { origin: 'https://example.test' } },
        buildJoinUrl(roomId, location) {
            assert.strictEqual(roomId, 'ABC123');
            assert.strictEqual(location.origin, 'https://example.test');
            return 'https://example.test/?room=ABC123';
        },
        buildSvg(value) { qrBuilds++; return `<svg>${value}</svg>`; },
    };
    assert.strictEqual(OnlineRoomShare.toggleRoomQr(' abc123 ', effects), true);
    assert.strictEqual(visible, true);
    assert.strictEqual(attributes['aria-expanded'], 'true');
    assert.strictEqual(button.textContent, 'QRを隠す');
    assert.strictEqual(qrBuilds, 1);
    assert.ok(container.innerHTML.includes('room=ABC123'));
    assert.strictEqual(OnlineRoomShare.toggleRoomQr('ABC123', effects), true);
    assert.strictEqual(visible, false);
    assert.strictEqual(attributes['aria-expanded'], 'false');
    assert.strictEqual(button.textContent, 'QRを表示');
    assert.strictEqual(qrBuilds, 1);
});

runTest('CPU補充は空席があり全員接続・準備済みのときだけ許し、人名は空席と区別する', () => {
    const host = { index: 0, name: '待機中...', ready: false, connected: true };
    const guest = { index: 2, name: '友達', ready: true, connected: true };
    const options = {
        isHost: true, hostPlayerIndex: 0, myPlayerIndex: 0,
        participants: [host], setupSummary: { playerSlots: ['人間', 'CPU（普通）', '人間'] },
    };
    const html = () => OnlineRoomShare.buildWaitingHtml('ABC123', [host.name, 'CPU（普通）', '待機中...'], options);
    assert.match(html(), /startOnlineLobbyNow" disabled aria-describedby="roomStartHelp"/);
    assert.match(html(), /data-seat-state="preparing" data-seat-index="0"/);
    host.ready = true;
    assert.strictEqual(OnlineRoomShare.startBlockReason(options), '');
    assert.match(html(), /startOnlineLobbyNow">空席/);
    options.participants.push(guest);
    assert.match(OnlineRoomShare.startBlockReason(options), /空席がありません/);
    guest.connected = false;
    assert.match(OnlineRoomShare.startBlockReason(options), /再接続/);
    guest.connected = true;
    guest.ready = false;
    assert.match(OnlineRoomShare.startBlockReason(options), /準備完了/);
});

runTest('online room shareはhostだけに自分以外の参加者管理を表示する', () => {
    const html = OnlineRoomShare.buildWaitingHtml('ABC123', ['Alice', 'Bob'], {
        isHost: true,
        hostPlayerIndex: 0,
        participants: [
            { index: 0, name: 'Alice', participantId: 'host', connected: true },
            { index: 1, name: '<Bob>', participantId: 'guest', connected: false },
        ],
    });
    assert.ok(html.includes('ホストの待機室管理'));
    assert.ok(html.includes('data-ui-action="changeOnlineLobbySlots"'));
    assert.ok(html.includes('data-ui-action="startOnlineLobbyNow"'));
    assert.ok(html.includes('data-ui-action="removeOnlineLobbyPlayer" data-player-index="1"'));
    assert.ok(html.includes('&lt;Bob&gt;（再接続待ち）'));
    assert.ok(html.includes('aria-label="&lt;Bob&gt;（再接続待ち）を待機室から外す"'));
    assert.ok(!html.includes('aria-label="<Bob>'));
    assert.ok(!html.includes('data-player-index="0"'));
    const connectedHtml = OnlineRoomShare.buildWaitingHtml('ABC123', ['Alice', 'Carol'], {
        isHost: true,
        hostPlayerIndex: 0,
        participants: [
            { index: 0, name: 'Alice', connected: true },
            { index: 2, name: 'Carol & Co.', participantId: 'guest', connected: true },
        ],
    });
    assert.ok(connectedHtml.includes('aria-label="Carol &amp; Co.を待機室から外す"'));
    assert.ok(!connectedHtml.includes('aria-label="Carol &amp; Co.（再接続待ち）'));
    assert.ok(!OnlineRoomShare.buildWaitingHtml('ABC123', ['Alice', 'Bob'], {
        isHost: true, hostPlayerIndex: 0,
        participants: [{ index: 1, name: 'Bob', connected: true }],
    }).includes('removeOnlineLobbyPlayer'));
    assert.ok(!OnlineRoomShare.buildWaitingHtml('ABC123', ['Alice', 'Bob'], {
        isHost: false,
        hostPlayerIndex: 0,
        participants: [{ index: 1, name: 'Bob', participantId: 'guest', connected: true }],
    }).includes('removeOnlineLobbyPlayer'));
});

runTest('online room shareは全参加者へ対戦設定と選択内容を安全に表示する', () => {
    const html = OnlineRoomShare.buildWaitingHtml('ABC123', ['Alice', 'CPU（強）', 'Bob'], {
        setupSummary: {
            playerSlots: ['人間', 'CPU（強）', '人間'],
            cpuSpeed: 800,
            enabledCards: ['麦畑', '<危険な施設>'],
            enabledLandmarks: ['駅', '港 & 空港'],
            marketRule: 'ten-type',
        },
    });
    assert.ok(html.includes('id="roomSetupSummaryTitle"'));
    assert.ok(html.includes('3人（人間2・CPU1）'));
    assert.ok(html.includes('1. 人間 / 2. CPU（強） / 3. 人間'));
    assert.ok(html.includes('<dt>CPU速度</dt><dd>0.8秒</dd>'));
    assert.ok(html.includes('<dt>市場</dt><dd>公式10種類市場</dd>'));
    assert.ok(html.includes('<dt>施設</dt><dd>2種類</dd>'));
    assert.ok(html.includes('&lt;危険な施設&gt;'));
    assert.ok(html.includes('港 &amp; 空港'));
    assert.ok(!html.includes('<危険な施設>'));
});

runTest('online room shareは予約席の再接続残り時間を表示する', () => {
    assert.strictEqual(OnlineRoomShare.remainingReservationSeconds(61001, 1000), 61);
    assert.strictEqual(OnlineRoomShare.remainingReservationSeconds(999, 1000), 0);
    const html = OnlineRoomShare.buildWaitingHtml('abc123', [], {
        now: 1000,
        participants: [{ index: 0, name: 'Alice', connected: false, ready: true, reservedUntil: 61000 }],
        myPlayerIndex: 0,
        hostPlayerIndex: 0,
    });
    assert.match(html, /Alice（再接続待ち・残り60秒）/);
    assert.match(html, /data-reserved-until="61000"/);
    assert.match(html, /data-player-name="Alice"/);
});

runTest('online room shareは本人の準備状態と参加者全員の状態を明示する', () => {
    const waiting = OnlineRoomShare.buildWaitingHtml('ABC123', ['Alice', 'Bob'], {
        myPlayerIndex: 1,
        hostPlayerIndex: 0,
        participants: [
            { index: 0, name: 'Alice', connected: true, ready: true },
            { index: 1, name: '<Bob>', connected: true, ready: false },
        ],
    });
    assert.ok(waiting.includes('aria-label="参加者の準備状態"'));
    assert.ok(waiting.includes('data-seat-state="ready"'));
    assert.ok(waiting.includes('<span>ホスト</span>'));
    assert.ok(waiting.includes('&lt;Bob&gt;</span>'));
    assert.ok(waiting.includes('<span>あなた</span>'));
    assert.ok(waiting.includes('data-seat-state="preparing"'));
    assert.ok(waiting.includes('data-ui-action="setOnlineLobbyReady" data-ready="true" aria-pressed="false"'));
    assert.ok(waiting.includes('準備完了にする'));
    assert.ok(waiting.includes('id="roomSelfStatus"><strong>&lt;Bob&gt;</strong> 2席目 · 準備中'));
    assert.ok(!waiting.includes('<Bob>'));

    const ready = OnlineRoomShare.buildWaitingHtml('ABC123', ['Alice', 'Bob'], {
        myPlayerIndex: 1,
        participants: [{ index: 1, name: 'Bob', connected: true, ready: true }],
    });
    assert.ok(ready.includes('data-ready="false" aria-pressed="true"'));
    assert.ok(ready.includes('準備を取り消す'));
});

runTest('online room shareはClipboard成功時に正規化IDを通知する', async () => {
    const calls = [];
    const result = await OnlineRoomShare.copyRoomId(' abc123 ', {
        writeText: value => { calls.push(['write', value]); return Promise.resolve(); },
        selectText: () => calls.push(['select']),
        notify: message => calls.push(['notify', message]),
    });
    assert.deepStrictEqual(result, { copied: true, roomId: 'ABC123' });
    assert.deepStrictEqual(calls, [
        ['write', 'ABC123'],
        ['notify', OnlineRoomShare.COPY_SUCCESS_MESSAGE],
    ]);
});

runTest('online room shareはClipboard拒否・非対応時にID選択と手動共有を案内する', async () => {
    for (const writeText of [undefined, () => Promise.reject(new Error('denied'))]) {
        const calls = [];
        const result = await OnlineRoomShare.copyRoomId('ABC123', {
            writeText,
            selectText: () => calls.push('select'),
            notify: message => calls.push(message),
        });
        assert.deepStrictEqual(result, { copied: false, roomId: 'ABC123' });
        assert.deepStrictEqual(calls, ['select', OnlineRoomShare.COPY_FALLBACK_MESSAGE]);
    }
});

runTest('online room shareは389px以下でIDとcopy操作を縦に並べる', () => {
    const css = fs.readFileSync(path.join(__dirname, '..', 'style.css'), 'utf8');
    const roomShareStart = css.indexOf('.room-share-panel');
    const narrowStart = css.indexOf('@media (max-width: 389px)', roomShareStart);
    const waitingPlayersStart = css.indexOf('.waiting-players', narrowStart);
    const narrowRule = css.slice(narrowStart, waitingPlayersStart);
    assert.ok(roomShareStart >= 0 && narrowStart > roomShareStart);
    assert.ok(narrowRule.includes('.room-share-row'));
    assert.ok(narrowRule.includes('flex-direction: column;'));
    assert.ok(narrowRule.includes('.room-id-copy-btn'));
    assert.ok(narrowRule.includes('min-height: 44px;'));
});

runTest('online waiting uses one seat roster and preserves interleaved CPU/reserved seat actions', () => {
    const html = OnlineRoomShare.buildWaitingHtml('ABC123', ['Alice', 'CPU（強）', 'Bob（再接続待ち）', '待機中...'], {
        isHost: true, hostPlayerIndex: 0, myPlayerIndex: 0, now: 1000,
        participants: [{ index: 0, name: 'Alice', ready: false },
            { index: 2, name: 'Bob', participantId: 'guest', connected: false, reservedUntil: 61000, ready: true }],
    });
    assert.strictEqual((html.match(/class="room-seat"/g) || []).length, 4);
    assert.ok(html.includes('title="Bob（再接続待ち・残り60秒）"'));
    assert.ok(html.includes('aria-label="Bob（再接続待ち）を待機室から外す"'));
    assert.ok(html.includes('data-seat-state="cpu"'));
    assert.ok(html.includes('data-seat-state="reconnecting"'));
    assert.ok(html.includes('data-seat-state="empty"'));
    assert.ok(html.includes('data-player-index="2"'));
    assert.ok(!html.includes('data-player-index="1"'));
    assert.ok(!html.includes('🏪'));
    assert.ok(html.includes('aria-hidden="true"'));
});

runTest('待機テーブルは2〜10席を両側へ正確に分け空席と通信操作を維持する', () => {
    for (let count = 2; count <= 10; count++) {
        const names = Array.from({ length: count }, (_, index) => index === 0 ? 'あなた' : '待機中...');
        const options = { isHost: true, myPlayerIndex: 0, hostPlayerIndex: 0,
            participants: [{ index: 0, name: 'あなた', ready: false, connected: true }] };
        const html = OnlineRoomShare.buildWaitingHtml('ABC123', names, options);
        assert.strictEqual((html.match(/class="room-seat"/g) || []).length, count);
        assert.ok(html.includes(`data-seat-count="${count}"`));
        assert.strictEqual(html.includes('room-table-layout-roster'), count > 4);
        assert.ok(html.includes(`着席 1/${count}席 · 空席 ${count - 1}`));
        assert.strictEqual((html.match(/data-seat-self="true"/g) || []).length, 1);
        assert.ok(html.includes('aria-describedby="roomSelfStatus roomReadyHelp roomNextStep"'));
        assert.ok(html.includes('id="roomSelfStatus"'));
        assert.ok(html.includes('id="roomNextStep"'));
        assert.ok(html.includes('id="roomReadyHelp">参加枠が揃い、全員が準備完了になると自動開始します。'));
        assert.ok(html.includes('data-waiting-focus="invite"'));
        assert.ok(html.includes('data-waiting-focus="id"'));
        const ready = html.indexOf('class="room-ready-btn"');
        const invite = html.indexOf('class="room-invite-copy-btn');
        const roster = html.indexOf('class="room-seat-list"');
        assert.ok(ready >= 0 && ready < invite && invite < roster);
        assert.ok(html.includes('data-ui-action="setOnlineLobbyReady" data-ready="true"'));
        assert.ok(html.includes('data-ui-action="startOnlineLobbyNow"'));
        assert.ok(html.includes('class="room-game-table-art"'));
        const slots = [...html.matchAll(/data-seat-index="(\d+)" data-seat-side="(near|far)"/g)];
        assert.strictEqual(slots.length, count);
        assert.deepStrictEqual(slots.map(match => Number(match[1])), Array.from({ length: count }, (_, index) => index));
        assert.strictEqual(slots.filter(match => match[2] === 'near').length, Math.ceil(count / 2));
        assert.strictEqual(slots.filter(match => match[2] === 'far').length, Math.floor(count / 2));
        assert.ok(html.includes(`style="--room-table-columns:${Math.ceil(count / 2)}"`));
        assert.ok(!html.includes('--room-seat-x') && !html.includes('--room-seat-y'));
        assert.strictEqual(OnlineRoomShare.buildWaitingHtml('ABC123', names, options), html);
    }
});

runTest('待機テーブルのCPU・準備中・再接続待ちとホスト/自分は色に頼らず表示する', () => {
    const html = OnlineRoomShare.buildWaitingHtml('ABC123', ['ホスト', 'CPU（普通）', '準備者', '切断者'], {
        myPlayerIndex: 0, hostPlayerIndex: 0, participants: [
            { index: 0, name: 'ホスト', connected: true, ready: true },
            { index: 2, name: '準備者', connected: true, ready: false },
            { index: 3, name: '切断者', connected: false, ready: true, reservedUntil: 5000 },
        ], now: 1000,
    });
    assert.ok(html.includes('着席 4/4席 · 空席 0 · CPU 1 · 準備中 1 · 再接続待ち 1'));
    assert.ok(html.includes('<span>ホスト</span><span>あなた</span>'));
    assert.ok(html.includes('data-reserved-until="5000"'));
    assert.ok(html.includes('再接続を待っています'));
    assert.ok(!html.includes('data-ui-action="removeOnlineLobbyPlayer"'));
});

runTest('期限切れと不正な予約時刻は再接続待ちを維持してカウントダウンを始めない', () => {
    for (const reservedUntil of [999, 1000, NaN, Infinity, undefined, '2000']) {
        const html = OnlineRoomShare.buildWaitingHtml('ABC123', ['Alice'], {
            now: 1000,
            participants: [{ index: 0, name: 'Alice', connected: false, reservedUntil }],
        });
        assert.ok(html.includes('title="Alice（再接続待ち）">Alice（再接続待ち）</span>'));
        assert.ok(!html.includes('data-reserved-until'));
    }
});
