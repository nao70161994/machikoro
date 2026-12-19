const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { runTest } = require('../../helpers/test-utils');

runTest('operations docs は保守用contract guardrailを列挙している', () => {
    const operations = fs.readFileSync(path.join(__dirname, '../../..', 'docs/OPERATIONS.md'), 'utf8');

    assert.ok(operations.includes('Maintenance Contract Guardrails'));
    assert.ok(operations.includes('SOCKET_PAYLOAD_LIMITS'));
    assert.ok(operations.includes('`undoBuild` restore action audit'));
    assert.ok(operations.includes('Every `rejoinRoom` emit path must include `clientVersion`'));
    assert.ok(operations.includes('custom confirm modal contract'));
    assert.ok(operations.includes('Card/landmark detail and build-button HTML must escape'));
    assert.ok(operations.includes('redact reconnect tokens, session ids, shared client-error tokens'));
    assert.ok(operations.includes('Saved stats numbers must normalize to finite non-negative integers'));
    assert.ok(operations.includes('Restore action logs must reject unknown action names'));
});

runTest('実機確認の未対応項目はユーザー作業でなく自動化バックログとして管理する', () => {
    const root = path.join(__dirname, '../../..');
    const read = relativePath => fs.readFileSync(path.join(root, relativePath), 'utf8');
    const readme = read('README.md');
    const testPlan = read('TESTPLAN.md');
    const operations = read('docs/OPERATIONS.md');
    const handoff = read('docs/AI_HANDOFF.md');
    const recovery = read('docs/ONLINE_RECOVERY.md');
    const historical = read('docs/CANONICAL_MIRROR_MANUAL_TEST.md');

    assert.ok(readme.includes('定型的な端末確認はユーザーへ依頼せず'));
    assert.ok(testPlan.includes('ユーザーへ実機確認を依頼する指示ではありません'));
    assert.ok(testPlan.includes('通常の作業でユーザーに端末操作を依頼しないでください'));
    assert.ok(operations.includes('Automation Backlog (Do Not Delegate Routine Device Checks)'));
    assert.ok(!operations.includes('## Manual Checks Still Required'));
    assert.ok(handoff.includes('ユーザーに定型的な手動チェックを依頼しないでください'));
    assert.ok(recovery.includes('routine device checksをユーザーへ依頼しないでください'));
    assert.ok(historical.includes('Historical scenario checklist'));
    assert.ok(historical.includes('do not ask the user to perform routine device checks'));
});

runTest('docs は pending HTML helper 化の現在地を記載している', () => {
    const handoff = fs.readFileSync(path.join(__dirname, '../../..', 'docs/AI_HANDOFF.md'), 'utf8');
    const audit = fs.readFileSync(path.join(__dirname, '../../..', 'docs/POST_IMPLEMENTATION_AUDIT.md'), 'utf8');
    const uiRefactor = fs.readFileSync(path.join(__dirname, '../../..', 'docs/UI_REFACTOR.md'), 'utf8');

    for (const doc of [handoff, audit]) {
        assert.ok(doc.includes('PENDING_MENU_RENDERERS'));
        assert.ok(doc.includes('pending 種別 HTML'));
        assert.ok(!doc.includes('pending 種別 HTML の分割は targeted HTML assertion 追加後に行う'));
        assert.ok(!doc.includes('pending 種別ごとの HTML helper 化は未完了'));
    }
    assert.ok(!uiRefactor.includes('renderPending の pending 種別ごとの helper 分離。'));
});

runTest('docs は Phase 1〜7 実装後の設計状態と矛盾しない', () => {
    const decisions = fs.readFileSync(path.join(__dirname, '../../..', 'docs/IMPLEMENTATION_DECISIONS.md'), 'utf8');
    const handoff = fs.readFileSync(path.join(__dirname, '../../..', 'docs/AI_HANDOFF.md'), 'utf8');
    const modalAdr = fs.readFileSync(path.join(__dirname, '../../..', 'docs/ADR_MODAL_STACK_POLICY.md'), 'utf8');
    const onlineSync = fs.readFileSync(path.join(__dirname, '../../..', 'docs/ONLINE_SYNC.md'), 'utf8');

    assert.ok(decisions.includes('Future nested blocking modal exceptions'));
    assert.ok(decisions.includes('Durable canonical state adapter'));
    assert.ok(decisions.includes('Scoped reads prefer'));
    assert.ok(!decisions.includes('Modal registry and deny-by-default implementation.'));
    assert.ok(!decisions.includes('Per-room restore index and visible multi-room resume UI.'));
    assert.ok(!decisions.includes('Old global keys are read only through scoped migration.'));
    assert.ok(handoff.includes('modal deny-by-default は実装済み'));
    assert.ok(handoff.includes('existing per-room restore index only as a locator'));
    assert.ok(!handoff.includes('modal stack / deny-nesting policy は design required'));
    assert.ok(modalAdr.includes('## Implementation Status'));
    assert.ok(modalAdr.includes('MODAL_STACK_EXCEPTION_REGISTRY'));
    assert.ok(!modalAdr.includes('This ADR intentionally does not change code'));
    assert.ok(onlineSync.includes('live dice と in-memory canonical mirror は導入済み'));
});

runTest('docs は hostless restore の暫定quorum契約を記載している', () => {
    const hostless = fs.readFileSync(path.join(__dirname, '../../..', 'docs/HOSTLESS_RESTORE_DESIGN.md'), 'utf8');
    const adr = fs.readFileSync(path.join(__dirname, '../../..', 'docs/ADR_RESTORE_TRUST_BOUNDARY.md'), 'utf8');
    const decisions = fs.readFileSync(path.join(__dirname, '../../..', 'docs/IMPLEMENTATION_DECISIONS.md'), 'utf8');

    assert.ok(hostless.includes('Status: Accepted for staged implementation'));
    assert.ok(hostless.includes('Every candidate received in the collection window must have the same canonical'));
    assert.ok(hostless.includes('emergency server switch back'));
    assert.ok(hostless.includes('onlineRestoreRoomIndex'));
    assert.ok(hostless.includes('restoreAudit'));
    assert.ok(hostless.includes('restored room replacement remains host-only'));
    assert.ok(adr.includes('Option A remains the active implementation'));
    assert.ok(decisions.includes('Provisional quorum fallback accepted on 2026-07-19'));
});

runTest('docs は multiple room resume の設計足場を記載している', () => {
    const design = fs.readFileSync(path.join(__dirname, '../../..', 'docs/MULTI_ROOM_RESUME_DESIGN.md'), 'utf8');
    const decisions = fs.readFileSync(path.join(__dirname, '../../..', 'docs/IMPLEMENTATION_DECISIONS.md'), 'utf8');
    const handoff = fs.readFileSync(path.join(__dirname, '../../..', 'docs/AI_HANDOFF.md'), 'utf8');

    assert.ok(design.includes('onlineRestoreRoomIndex'));
    assert.ok(design.includes('live-reconnect'));
    assert.ok(design.includes('restart-restore-candidate'));
    assert.ok(design.includes('non-host bundle'));
    assert.ok(decisions.includes('docs/MULTI_ROOM_RESUME_DESIGN.md'));
    assert.ok(handoff.includes('Multiple room resume design footing'));
});

runTest('docs は live v2simple の実装済み既定値を記載している', () => {
    const readme = fs.readFileSync(path.join(__dirname, '../../..', 'README.md'), 'utf8');
    const claude = fs.readFileSync(path.join(__dirname, '../../..', 'CLAUDE.md'), 'utf8');
    const diagnostics = fs.readFileSync(path.join(__dirname, '../../..', 'docs/expert-v2-diagnostics.md'), 'utf8');

    for (const doc of [readme, claude, diagnostics]) {
        assert.ok(doc.includes('dice=strongCrowdThreshold'));
        assert.ok(doc.includes('business=simple'));
        assert.ok(doc.includes('airportSkip=whenNoLandmark'));
    }
    assert.ok(!claude.includes('business=simple` を維持'));
});
