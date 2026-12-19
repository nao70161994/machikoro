/**
 * Service Worker - オフラインキャッシュ
 * バージョンを上げるとキャッシュが更新される
 */
const CACHE_NAME = 'machikoro-v438';

const STATIC_ASSETS = [
  '/',
  '/index.html',
  '/privacy.html',
  '/rules.html',
  '/how-to-play.html',
  '/cards.html',
  '/ai-cpu.html',
  '/style.css',
  '/icons/sunset-city.svg',
  '/icons/dice-city-mark.svg',
  '/icons/dice-city-wordmark.svg',
  '/icons/facility-art.svg',
  // BEGIN GENERATED FACILITY ART IMAGES
  '/icons/facility-art-images/airport.svg',
  '/icons/facility-art-images/bakery.svg',
  '/icons/facility-art-images/beverage.svg',
  '/icons/facility-art-images/bistro.svg',
  '/icons/facility-art-images/burger.svg',
  '/icons/facility-art-images/business-center.svg',
  '/icons/facility-art-images/cafe.svg',
  '/icons/facility-art-images/cheese.svg',
  '/icons/facility-art-images/civic.svg',
  '/icons/facility-art-images/cleaning.svg',
  '/icons/facility-art-images/convenience.svg',
  '/icons/facility-art-images/corn.svg',
  '/icons/facility-art-images/factory.svg',
  '/icons/facility-art-images/family.svg',
  '/icons/facility-art-images/field.svg',
  '/icons/facility-art-images/fishery.svg',
  '/icons/facility-art-images/florist.svg',
  '/icons/facility-art-images/flower.svg',
  '/icons/facility-art-images/forest.svg',
  '/icons/facility-art-images/furniture.svg',
  '/icons/facility-art-images/general-store.svg',
  '/icons/facility-art-images/harbor.svg',
  '/icons/facility-art-images/landmark.svg',
  '/icons/facility-art-images/lender.svg',
  '/icons/facility-art-images/mall.svg',
  '/icons/facility-art-images/market-stall.svg',
  '/icons/facility-art-images/members-bar.svg',
  '/icons/facility-art-images/mine.svg',
  '/icons/facility-art-images/mover.svg',
  '/icons/facility-art-images/orchard.svg',
  '/icons/facility-art-images/park-ground.svg',
  '/icons/facility-art-images/park.svg',
  '/icons/facility-art-images/pizzeria.svg',
  '/icons/facility-art-images/port.svg',
  '/icons/facility-art-images/produce.svg',
  '/icons/facility-art-images/publisher.svg',
  '/icons/facility-art-images/radio.svg',
  '/icons/facility-art-images/ranch.svg',
  '/icons/facility-art-images/remodel.svg',
  '/icons/facility-art-images/shop.svg',
  '/icons/facility-art-images/stadium.svg',
  '/icons/facility-art-images/startup.svg',
  '/icons/facility-art-images/station.svg',
  '/icons/facility-art-images/sushi.svg',
  '/icons/facility-art-images/tax-office.svg',
  '/icons/facility-art-images/tuna-boat.svg',
  '/icons/facility-art-images/tv-station.svg',
  '/icons/facility-art-images/vineyard.svg',
  '/icons/facility-art-images/warehouse.svg',
  '/icons/facility-art-images/winery.svg',
  // END GENERATED FACILITY ART IMAGES
  '/icons/interface-ui.svg',
  '/manifest.json',
  '/manifest.webmanifest',
  // BEGIN GENERATED CLIENT SCRIPTS
  '/js/designTheme.js',
  '/js/socketIoDelivery.js',
  '/js/Card.js',
  '/js/marketSupply.js',
  '/js/Player.js',
  '/js/gameSelectionState.js',
  '/js/gameSetupState.js',
  '/js/gameRuntimeState.js',
  '/js/onlineRuntimeState.js',
  '/js/onlineSetupState.js',
  '/js/actionContract.js',
  '/js/gameSchemaNegotiation.js',
  '/js/gameSnapshot.js',
  '/js/gameEngineRuntimeAdapter.js',
  '/js/localSaveRepository.js',
  '/js/localSaveRuntime.js',
  '/js/gameSchemaCodec.js',
  '/js/gameSchemaWire.js',
  '/js/recreateRoomPayload.js',
  '/js/gameSchemaRecreateWire.js',
  '/js/gameEngine.js',
  '/js/gameEngineDeterminism.js',
  '/js/gameEngineAuthority.js',
  '/js/gameEngineClientShadow.js',
  '/js/localGameEngineRuntime.js',
  '/js/pendingActionQueue.js',
  '/js/gameTurnPolicy.js',
  '/js/gameDicePolicy.js',
  '/js/gameCardActivationPolicy.js',
  '/js/gameBuildPolicy.js',
  '/js/gameCoinTransaction.js',
  '/js/gamePendingTransition.js',
  '/js/gamePendingResolutionPolicy.js',
  '/js/GameManager.js',
  '/js/cpuTuning.js',
  '/js/cpuProfile.js',
  '/js/cpuSelection.js',
  '/js/cpuDiagnostics.js',
  '/js/cpuEvaluationCache.js',
  '/js/cpuEvaluation.js',
  '/js/cpuLegalMoves.js',
  '/js/cpuBusinessMoves.js',
  '/js/cpuBusinessDecisionRuntime.js',
  '/js/cpuActionProposal.js',
  '/js/cpuBuildExecution.js',
  '/js/cpuBuildProposalCollector.js',
  '/js/cpuBuildStrategy.js',
  '/js/cpuBuildScoring.js',
  '/js/cpuChoiceScoring.js',
  '/js/cpuCardEvaluationRuntime.js',
  '/js/cpuStateEvaluationRuntime.js',
  '/js/cpuBuildPolicyRuntime.js',
  '/js/cpuSimulation.js',
  '/js/cpuLookaheadRuntime.js',
  '/js/cpuPendingResolution.js',
  '/js/cpuPendingDecision.js',
  '/js/cpuRollDecision.js',
  '/js/CPU.js',
  '/js/cpuTournament.js',
  '/js/RLCPU.js',
  '/js/rlModelCatalog.js',
  '/js/RLModelPortfolio.js',
  '/js/adSlots.js',
  '/js/confetti.js',
  '/js/audio.js',
  '/js/clientStorage.js',
  '/js/onlineStorage.js',
  '/js/onlineRestoreMetadata.js',
  '/js/onlinePayload.js',
  '/js/onlineRestoreQueueState.js',
  '/js/onlineRestoreLifecycleState.js',
  '/js/onlineRestoreQueue.js',
  '/js/onlineReconnectCleanup.js',
  '/js/onlineReconnectRequest.js',
  '/js/onlineRestoreAbort.js',
  '/js/onlineActionTimeout.js',
  '/js/onlineDecodeFailure.js',
  '/js/onlineActionApplyFailure.js',
  '/js/onlineActionGap.js',
  '/js/onlineActionNoGame.js',
  '/js/onlineActionCommit.js',
  '/js/onlineSocketConnect.js',
  '/js/onlineSocketRegistry.js',
  '/js/onlineConnectionLifecycleRuntime.js',
  '/js/onlineSessionNotices.js',
  '/js/onlineInboundActionRuntime.js',
  '/js/onlineGameEngineRuntime.js',
  '/js/onlineLobbyRequestRuntime.js',
  '/js/onlineGameInitializer.js',
  '/js/onlineRoomShare.js',
  '/js/onlineReadiness.js',
  '/js/onlineLobbyStartRuntime.js',
  '/js/onlineLobbySelectionRuntime.js',
  '/js/onlineSocketDisconnect.js',
  '/js/onlineHostChanged.js',
  '/js/onlineEffectAuthority.js',
  '/js/onlineRejoinPersistence.js',
  '/js/onlineRejoinPreparationRuntime.js',
  '/js/onlinePendingOutboundState.js',
  '/js/onlinePendingResend.js',
  '/js/onlineRestoreReplay.js',
  '/js/onlineRestoreActivation.js',
  '/js/onlineRestoreRequestRuntime.js',
  '/js/onlineAppErrorRuntime.js',
  '/js/onlineRejoinActivationRuntime.js',
  '/js/onlineRejoinRuntime.js',
  '/js/onlinePlayerSettings.js',
  '/js/onlineLobbyRequestState.js',
  '/js/onlineHostlessRestoreState.js',
  '/js/onlineRestoreRank.js',
  '/js/onlineActionSequence.js',
  '/js/onlineActionLog.js',
  '/js/onlineSessionLifecycle.js',
  '/js/onlineReconnectState.js',
  '/js/onlineRuntimeFlags.js',
  '/js/onlineDiagnosticState.js',
  '/js/onlineRetryPolicy.js',
  '/js/onlineReconnectRuntime.js',
  '/js/onlineSchemaTransport.js',
  '/js/onlineClientEffects.js',
  '/js/uiPlayerCount.js',
  '/js/onlineDomEffects.js',
  '/js/onlineSocketEffects.js',
  '/js/onlineComposition.js',
  '/js/uiScreenFocus.js',
  '/js/roomQrCode.js',
  '/js/online.js',
  '/js/uiNotice.js',
  '/js/uiLogDisplay.js',
  '/js/dicePresentation.js',
  '/js/uiTurnEvents.js',
  '/js/uiTurnReceipt.js',
  '/js/uiPlazaEvents.js',
  '/js/uiPlazaFeedback.js',
  '/js/uiIncomePreview.js',
  '/js/uiIncomePreviewPanel.js',
  '/js/uiLogHighlightEffects.js',
  '/js/uiCardOrder.js',
  '/js/uiMarketTarget.js',
  '/js/uiPlayerDisplay.js',
  '/js/uiPlayerInsights.js',
  '/js/plazaTownLayout.js',
  '/js/sharedMarketMount.js',
  '/js/plazaField.js',
  '/js/uiInputPolicy.js',
  '/js/uiInputRuntime.js',
  '/js/uiBuildMenu.js',
  '/js/uiBuildMenuRuntime.js',
  '/js/uiCompactMarket.js',
  '/js/uiCardBoard.js',
  '/js/cardBoardTransfers.js',
  '/js/cardBoardActivationTags.js',
  '/js/cardBoardFeedback.js',
  '/js/cardTableLayout.js',
  '/js/cardTableCamera.js',
  '/js/uiDiceDisplay.js',
  '/js/cardBoardOwnerLabels.js',
  '/js/cardBoardField.js',
  '/js/uiPendingMenu.js',
  '/js/uiPendingEffects.js',
  '/js/uiCardDetail.js',
  '/js/uiCardSelect.js',
  '/js/uiCardSelectEffects.js',
  '/js/uiTutorialSettings.js',
  '/js/uiTutorial.js',
  '/js/uiDiceChoice.js',
  '/js/uiTurnAnnouncer.js',
  '/js/uiModalPolicy.js',
  '/js/uiModalOpen.js',
  '/js/uiModalClose.js',
  '/js/uiModalDomEffects.js',
  '/js/uiModalRuntime.js',
  '/js/uiWinner.js',
  '/js/uiWinnerEffects.js',
  '/js/uiGameStatusView.js',
  '/js/uiGameStatusEffects.js',
  '/js/uiTabView.js',
  '/js/uiTabEffects.js',
  '/js/uiCpuTournament.js',
  '/js/uiRuntimeSnapshot.js',
  '/js/uiRenderRuntime.js',
  '/js/uiTurnPrivacy.js',
  '/js/ui.js',
  '/js/snapshotInventoryValidation.js',
  '/js/savedGameValidation.js',
  '/js/storageSettings.js',
  '/js/localResumePolicy.js',
  '/js/localResumePreloadState.js',
  '/js/localResumeView.js',
  '/js/localResumeEffects.js',
  '/js/localResumePreloadRuntime.js',
  '/js/storedOnlineReconnect.js',
  '/js/uiRangeControl.js',
  '/js/undoPreview.js',
  '/js/storage.js',
  '/js/uiStatsView.js',
  '/js/stats.js',
  '/js/appShellStorage.js',
  '/js/clientCheckpoint.js',
  '/js/clientReporting.js',
  '/js/clientReportingTransport.js',
  '/js/retryTimer.js',
  '/js/appShellClientReportingRuntime.js',
  '/js/lifecycleNotify.js',
  '/js/lifecycleRuntime.js',
  '/js/lifecycleTransport.js',
  '/js/clientEventRuntime.js',
  '/js/uiWatchdog.js',
  '/js/uiDomSnapshot.js',
  '/js/uiRecoveryEffects.js',
  '/js/uiWatchdogAsyncRecovery.js',
  '/js/uiWatchdogRecoveryRuntime.js',
  '/js/appShellUiLockRuntime.js',
  '/js/appShellComposition.js',
  '/js/appShellRuntimeEffects.js',
  '/js/appShellObservationRuntime.js',
  '/js/uiWatchdogMonitor.js',
  '/js/uiWatchdogReporting.js',
  '/js/uiWatchdogRuntime.js',
  '/js/clientRuntimeSnapshot.js',
  '/js/crashScreen.js',
  '/js/crashScreenEffects.js',
  '/js/appShellCrashRuntime.js',
  '/js/pwaShell.js',
  '/js/appShellStartupRuntime.js',
  '/js/appDiagnostics.js',
  '/js/gameSetupPresets.js',
  '/js/appBackup.js',
  '/js/actionUiRegistry.js',
  '/js/appShell.js',
  '/js/localPlayerSettings.js',
  '/js/localGameStart.js',
  '/js/localGameStartRuntime.js',
  '/js/localGameInitializer.js',
  '/js/localGameRestartRuntime.js',
  '/js/autoSkipPolicy.js',
  '/js/mainAutoSkipRuntime.js',
  '/js/pageActivationPolicy.js',
  '/js/delayedHumanActionPolicy.js',
  '/js/pageActivationRuntime.js',
  '/js/cpuSchedulerState.js',
  '/js/cpuTurnSchedulerRuntime.js',
  '/js/cpuTurnStrategy.js',
  '/js/cpuPhaseHandlers.js',
  '/js/localActionPolicy.js',
  '/js/mainHumanActionRuntime.js',
  '/js/uiEventDelegation.js',
  '/js/mainUiEventRuntime.js',
  '/js/citySkyline.js',
  '/js/main.js',
  // END GENERATED CLIENT SCRIPTS
  '/icons/icon-192.png',
  '/icons/icon-512.png',
];

const RL_MODEL_PATH_PATTERN = /^\/models\/rl_model\/portfolio\/[^/]+\.browser\.json$/;
const OPTIONAL_PRECACHE_ASSETS = new Set([
  '/privacy.html',
  '/rules.html',
  '/how-to-play.html',
  '/cards.html',
  '/ai-cpu.html',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
]);

function isOptionalPrecacheAsset(asset) {
  return OPTIONAL_PRECACHE_ASSETS.has(asset);
}

function precacheStaticAssets(cache) {
  const results = STATIC_ASSETS.map((asset) => {
    // Bypass the HTTP cache when installing each generation.
    const request = new Request(new URL(asset, self.location), { cache: 'reload' });
    return cache.add(request).then(() => ({ asset, ok: true })).catch((error) => ({ asset, ok: false, error }));
  });
  return Promise.all(results).then((entries) => {
    const failedCritical = entries.filter((entry) => !entry.ok && !isOptionalPrecacheAsset(entry.asset));
    const failedOptional = entries.filter((entry) => !entry.ok && isOptionalPrecacheAsset(entry.asset));
    if (failedOptional.length && typeof console !== 'undefined' && typeof console.warn === 'function') {
      console.warn('[machikoro-sw] optional precache failed', failedOptional.map((entry) => entry.asset));
    }
    if (failedCritical.length) {
      throw new Error('Critical precache failed: ' + failedCritical.map((entry) => entry.asset).join(', '));
    }
  });
}

// 「今すぐ更新」ボタンからのメッセージを受け取る
self.addEventListener('message', (event) => {
    if (event.data?.type === 'SKIP_WAITING') self.skipWaiting();
});

// インストール: アプリ起動に必要な軽量アセットだけをキャッシュ
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => precacheStaticAssets(cache))
  );
});

// アクティベート: 古いキャッシュを削除
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys
        .filter((k) => k.startsWith('machikoro-') && k !== CACHE_NAME)
        .map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

function cacheRuntimeResponse(event, response) {
  const clone = response.clone();
  const cacheWrite = caches.open(CACHE_NAME)
    .then((cache) => cache.put(event.request, clone))
    .catch((error) => {
      if (typeof console !== 'undefined' && typeof console.warn === 'function') console.warn('[machikoro-sw] runtime cache write failed', error);
    });
  if (event && typeof event.waitUntil === 'function') event.waitUntil(cacheWrite);
  return cacheWrite;
}

// A cached launch must not wait forever for a connected but stalled network.
// Abort only requests for which a usable fallback exists; uncached requests
// retain their normal network semantics. Late responses cannot overwrite it.
const CACHED_NETWORK_DEADLINE_MS = 3000;
const CACHED_NETWORK_RETRY_COOLDOWN_MS = 30000;
let cachedNetworkRetryAfter = 0;
async function networkFirst(event, cacheable) {
  const cached = await caches.match(event.request, { cacheName: CACHE_NAME });
  if (cached && Date.now() < cachedNetworkRetryAfter) return cached;
  const controller = cached && typeof AbortController === 'function' ? new AbortController() : null;
  let timer = null;
  let expired = false;
  const network = fetch(event.request, controller ? { signal: controller.signal } : undefined)
    .then(async (response) => {
      // fetch resolves at headers, before a script's body is usable. Keep the
      // same deadline through body reception when a cached fallback exists.
      if (cached && response.status === 200) await response.clone().arrayBuffer();
      if (expired) return cached;
      if (response.status === 200) {
        if (cacheable) cacheRuntimeResponse(event, response);
        return response;
      }
      return cached || response;
    }).catch(async () => {
      if (cached) return cached;
      if (event.request.headers.get('accept')?.includes('text/html')) {
        return (await caches.match('/', { cacheName: CACHE_NAME })) || new Response('Offline', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
      }
      return Response.error();
    });
  if (!cached) return network;
  const deadline = new Promise((resolve) => {
    timer = setTimeout(() => {
      expired = true;
      // Share the retry delay across cached network-first requests.
      cachedNetworkRetryAfter = Date.now() + CACHED_NETWORK_RETRY_COOLDOWN_MS;
      controller?.abort();
      resolve(cached);
    }, CACHED_NETWORK_DEADLINE_MS);
  });
  try {
    return await Promise.race([network, deadline]);
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

// Activate the installed shell as a unit. A network-first refresh per file
// could write the next release's HTML over the current one before its scripts
// have installed. Room invitation parameters do not change the shell.
async function installedShell(event) {
  const cached = await caches.match(event.request, { cacheName: CACHE_NAME, ignoreSearch: true });
  if (cached) return cached;
  // Storage may have been cleared. Do not insert a single unversioned asset
  // into the running generation while recovering online.
  return networkFirst(event, false);
}

// フェッチ戦略:
//   起動用のHTML / JS / CSS → 有効なSWのインストール時キャッシュを優先
//   任意ページ・API → ネットワーク優先（失敗時はキャッシュ）
//   画像・アイコン  → キャッシュ優先（失敗時はネットワーク）
//   RLモデルJSON   → 選択時に取得してruntime cache（install/updateでは先読みしない）
//   socket.io      → キャッシュしない
self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;

  const url = new URL(event.request.url);
  const isStaticAssetRequest = url.origin === self.location.origin && STATIC_ASSETS.includes(url.pathname);

  if (url.pathname.startsWith('/socket.io')) return;

  if (RL_MODEL_PATH_PATTERN.test(url.pathname)) {
    event.respondWith(networkFirst(event, true));
    return;
  }

  const isAsset = /\.(png|jpg|jpeg|gif|svg|ico|webp|woff2?)$/.test(url.pathname);

  if (isStaticAssetRequest && !isAsset && !isOptionalPrecacheAsset(url.pathname)) {
    event.respondWith(installedShell(event));
    return;
  }

  if (isAsset) {
    // キャッシュ優先（画像は変わらないので高速配信）
    event.respondWith(
      caches.match(event.request, { cacheName: CACHE_NAME }).then((cached) => {
        if (cached) return cached;
        return fetch(event.request).then((response) => {
          if (response.status === 200 && isStaticAssetRequest) {
            cacheRuntimeResponse(event, response);
          }
          return response;
        });
      })
    );
  } else {
    event.respondWith(networkFirst(event, isStaticAssetRequest));
  }
});
