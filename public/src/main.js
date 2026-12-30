/**
 * main.js — assembly.
 *
 * Every module above is independent; this file is the only place that knows
 * both the DOM and the store, and it is deliberately the only place that does.
 */

import * as store from './store.js';
import * as api from './api.js';
import * as engine from './engine.js';
import * as dial from './dial.js';
import * as lyrics from './lyrics.js';
import * as offline from './offline.js';
import { TrackList } from './list.js';
import { mountLanyard, paintVPlayerPassCard, AI_CREW_CHARACTERS, FINISHES } from './lanyard.js';
import { initGlassIcons } from './glass-icons.js';
import { initInkFluid } from './fluid-ink.js';

/**
 * Stand-in for an element that is not in the page.
 *
 * Every listener in this file is registered from one function, and `el.foo`
 * being null meant the next property access threw and took the other 87
 * registrations with it — the whole app failed to start over one missing div.
 * That happened, twice, both times while editing the settings panel and
 * removing a neighbouring block by accident.
 *
 * A no-op stand-in turns that into one broken control instead of a broken app.
 * It is deliberately loud, and it is not the real guard: `npm run check` runs
 * `scripts/check-dom-contract.mjs`, which fails if any id this file looks up is
 * missing from index.html. This is what happens if something slips past it
 * anyway.
 */
const reportedMissing = new Set();
function missingEl(id) {
  if (!reportedMissing.has(id)) {
    reportedMissing.add(id);
    console.error(
      `[vane] #${id} is not in the page. Its controls will do nothing. ` +
        `This should have been caught by \`npm run check\`.`
    );
  }
  // Reads give undefined, calls do nothing, writes are accepted and dropped.
  const noop = () => undefined;
  return new Proxy(
    { __missing: id, id, dataset: {}, style: {}, classList: { add: noop, remove: noop, toggle: noop, contains: () => false } },
    {
      get(target, key) {
        if (key in target) return target[key];
        if (key === 'hidden' || key === 'disabled') return true;
        return noop;
      },
      set() {
        return true;
      },
    }
  );
}

const $ = (id) => document.getElementById(id) || missingEl(id);

const el = {
  station: $('station'),
  stationRead: $('stationRead'),
  title: $('trackTitle'),
  artist: $('trackArtist'),
  fault: $('trackFault'),
  qualityChip: $('qualityChip'),
  qualityText: $('qualityText'),
  beaufort: $('beaufort'),
  sourceChip: $('sourceChip'),
  resolverRow: $('resolverRow'),
  resolverPick: $('resolverPick'),
  lxTestBtn: $('lxTestBtn'),
  lxTestResult: $('lxTestResult'),
  sourceHealthBar: $('sourceHealthBar'),
  sourceHealthSummary: $('sourceHealthSummary'),
  probeSourcesBtn: $('probeSourcesBtn'),
  sourceManageFold: $('sourceManageFold'),
  customSourceName: $('customSourceName'),
  customSourceBase: $('customSourceBase'),
  customSourceStyle: $('customSourceStyle'),
  customSourcePlatforms: $('customSourcePlatforms'),
  addCustomSourceBtn: $('addCustomSourceBtn'),
  sourceHealthList: $('sourceHealthList'),
  playBtn: $('playBtn'),
  playIcon: $('playIcon'),
  prevBtn: $('prevBtn'),
  nextBtn: $('nextBtn'),
  modeBtn: $('modeBtn'),
  modeIcon: $('modeIcon'),
  panel: $('panel'),
  panelScrim: $('panelScrim'),
  rail: $('rail'),
  lyricOverlay: $('lyricOverlay'),
  lyricInfo: $('lyricInfo'),
  lyricClose: $('lyricClose'),
  lyricPrevBtn: $('lyricPrevBtn'),
  lyricPlayBtn: $('lyricPlayBtn'),
  lyricNextBtn: $('lyricNextBtn'),
  lyricFavBtn: $('lyricFavBtn'),
  lyricShareBtn: $('lyricShareBtn'),
  lanyardGestureTip: $('lanyardGestureTip'),
  lanyardGestureTipClose: $('lanyardGestureTipClose'),
  chartPlatformPick: $('chartPlatformPick'),
  searchMoreBar: $('searchMoreBar'),
  searchLoadMoreBtn: $('searchLoadMoreBtn'),
  rowMenu: $('rowMenu'),
  cardHead: $('cardHead'),
  queueCount: $('queueCount'),
  contextLabel: $('contextLabel'),
  upNextBox: $('upNextBox'),
  upNextList: $('upNextList'),
  upNextCount: $('upNextCount'),
  toast: $('toast'),
  settingsScrim: $('settingsScrim'),
  settingsBtn: $('settingsBtn'),
  settingsClose: $('settingsClose'),
  qualityPop: $('qualityPop'),
  dlQualityPick: $('dlQualityPick'),
  dlQualityNote: $('dlQualityNote'),
  fileInput: $('fileInput'),
  playlistInput: $('playlistInput'),
  loadPlaylistBtn: $('loadPlaylistBtn'),
  shuffleBtn: $('shuffleBtn'),
  queueFavAllBtn: $('queueFavAllBtn'),
  searchInput: $('searchInput'),
  searchNote: $('searchNote'),
  lyricTicker: $('lyricTicker'),
  tickerNow: $('tickerNow'),
  tickerNext: $('tickerNext'),
  libraryDot: $('libraryDot'),
  libraryNewCount: $('libraryNewCount'),
  storageRow: $('storageRow'),
  offlineUsage: $('offlineUsage'),
  offlineList: $('offlineList'),
  quotaPick: $('quotaPick'),
  offlinePersistBtn: $('offlinePersistBtn'),
  offlineClearBtn: $('offlineClearBtn'),
  offlineCacheClearBtn: $('offlineCacheClearBtn'),
  autoOfflinePick: $('autoOfflinePick'),
  autoOfflineNote: $('autoOfflineNote'),
  autoOfflineQualityPick: $('autoOfflineQualityPick'),
  autoOfflineQualityNote: $('autoOfflineQualityNote'),
  autoCachePick: $('autoCachePick'),
  autoCacheNote: $('autoCacheNote'),
  libraryRow: $('libraryRow'),
  libraryUsage: $('libraryUsage'),
  libraryList: $('libraryList'),
  libraryRestoreBtn: $('libraryRestoreBtn'),
  libraryRepairBtn: $('libraryRepairBtn'),
  libraryShortBtn: $('libraryShortBtn'),
  librarySuspectBtn: $('librarySuspectBtn'),
  libraryShortDelBtn: $('libraryShortDelBtn'),
  libraryPurgeBtn: $('libraryPurgeBtn'),
  loginGate: $('loginGate'),
  gateThemePick: $('gateThemePick'),
  gateCode: $('gateCode'),
  gateName: $('gateName'),
  gatePasskey: $('gatePasskey'),
  gateJoinBtn: $('gateJoinBtn'),
  gateStatus: $('gateStatus'),
  gateSecret: $('gateSecret'),
  gateClaimBtn: $('gateClaimBtn'),
  memberRow: $('memberRow'),
  memberJoin: $('memberJoin'),
  memberInfo: $('memberInfo'),
  memberIdentity: $('memberIdentity'),
  memberRecoveryBox: $('memberRecoveryBox'),
  memberRecoveryCode: $('memberRecoveryCode'),
  copyRecoveryBtn: $('copyRecoveryBtn'),
  memberPinInput: $('memberPinInput'),
  saveMemberPinBtn: $('saveMemberPinBtn'),
  inviteCodeInput: $('inviteCodeInput'),
  memberNameInput: $('memberNameInput'),
  memberPasskeyInput: $('memberPasskeyInput'),
  joinBtn: $('joinBtn'),
  joinStatus: $('joinStatus'),
  ownerSecretInput: $('ownerSecretInput'),
  claimOwnerBtn: $('claimOwnerBtn'),
  claimStatus: $('claimStatus'),
  favSyncNowBtn: $('favSyncNowBtn'),
  favSyncState: $('favSyncState'),
  myRequests: $('myRequests'),
  myRequestList: $('myRequestList'),
  requestList: $('requestList'),
  pendingCount: $('pendingCount'),
  approveTools: $('approveTools'),
  approveAllBtn: $('approveAllBtn'),
  rejectAllBtn: $('rejectAllBtn'),
  approveProgress: $('approveProgress'),
  approveFill: $('approveFill'),
  approveLabel: $('approveLabel'),
  approveCancelBtn: $('approveCancelBtn'),
  libraryMaintFold: $('libraryMaintFold'),
  memberLogoutBtn: $('memberLogoutBtn'),
  ownerPanel: $('ownerPanel'),
  createInviteBtn: $('createInviteBtn'),
  inviteUsesSelect: $('inviteUsesSelect'),
  inviteList: $('inviteList'),
  inviteCount: $('inviteCount'),
  memberList: $('memberList'),
  memberCount: $('memberCount'),
  openBatchImportBtn: $('openBatchImportBtn'),
  batchImportScrim: $('batchImportScrim'),
  batchImportClose: $('batchImportClose'),
  batchModePick: $('batchModePick'),
  batchPastePane: $('batchPastePane'),
  batchSinglePane: $('batchSinglePane'),
  batchPasteBtn: $('batchPasteBtn'),
  batchSingleInput: $('batchSingleInput'),
  batchSingleAddBtn: $('batchSingleAddBtn'),
  batchPreview: $('batchPreview'),
  batchPreviewCount: $('batchPreviewCount'),
  batchPreviewList: $('batchPreviewList'),
  batchCountLabel: $('batchCountLabel'),
  batchProgress: $('batchProgress'),
  batchProgressFill: $('batchProgressFill'),
  batchProgressPct: $('batchProgressPct'),
  batchReport: $('batchReport'),
  batchImportBtn: $('batchImportBtn'),
  batchClearBtn: $('batchClearBtn'),
  batchInput: $('batchInput'),
  batchFileInput: $('batchFileInput'),
  batchStatus: $('batchStatus'),
  batchMultiSource: $('batchMultiSource'),
  libraryPruneBtn: $('libraryPruneBtn'),
  searchBtn: $('searchBtn'),
  sourcePick: $('sourcePick'),
  libPick: $('libPick'),
  favTools: $('favTools'),
  favCount: $('favCount'),
  favScroller: $('favScroller'),
  favEmpty: $('favEmpty'),
  favPlayAllBtn: $('favPlayAllBtn'),
  favQueueBtn: $('favQueueBtn'),
  favDownloadAllBtn: $('favDownloadAllBtn'),
  favIngestBtn: $('favIngestBtn'),
  ingestProgress: $('ingestProgress'),
  ingestFill: $('ingestFill'),
  ingestLabel: $('ingestLabel'),
  ingestCancelBtn: $('ingestCancelBtn'),
  favRetryBtn: $('favRetryBtn'),
  offlineTools: $('offlineTools'),
  offlineScroller: $('offlineScroller'),
  offlineEmpty: $('offlineEmpty'),
  offlineCount: $('offlineCount'),
  offlinePlayAllBtn: $('offlinePlayAllBtn'),
  importInput: $('importInput'),
  cloudTools: $('cloudTools'),
  cloudScroller: $('cloudScroller'),
  cloudEmpty: $('cloudEmpty'),
  cloudCount: $('cloudCount'),
  cloudPlayAllBtn: $('cloudPlayAllBtn'),
  cloudQueueBtn: $('cloudQueueBtn'),
  cloudRestoreFavBtn: $('cloudRestoreFavBtn'),
  queueClearBtn: $('queueClearBtn'),
  queueImportToggle: $('queueImportToggle'),
  queueImportBar: $('queueImportBar'),
  searchClearBtn: $('searchClearBtn'),
  searchHistory: $('searchHistory'),
  libFilterToggle: $('libFilterToggle'),
  libFilterBar: $('libFilterBar'),
  libFilterInput: $('libFilterInput'),
  libFilterClear: $('libFilterClear'),
  nowFavBtn: $('nowFavBtn'),
  sleepChip: $('sleepChip'),
  sleepText: $('sleepText'),
  lyricCardBtn: $('lyricCardBtn'),
  dialHeartBurst: $('dialHeartBurst'),
  upNextClearBtn: $('upNextClearBtn'),
  queueEmpty: $('queueEmpty'),
  queueScroller: $('queueScroller'),
  queueGoSearchBtn: $('queueGoSearchBtn'),
  queuePlayFavBtn: $('queuePlayFavBtn'),
  voyageLog: $('voyageLog'),
  ambiencePick: $('ambiencePick'),
  ambienceNote: $('ambienceNote'),
  driftPick: $('driftPick'),
  nowPassBtn: $('nowPassBtn'),
  memberPassRow: $('memberPassRow'),
  memberPassBtn: $('memberPassBtn'),
  postcardScrim: $('postcardScrim'),
  postcardTitle: $('postcardTitle'),
  postcardModePick: $('postcardModePick'),
  postcardMode3d: $('postcardMode3d'),
  postcardModeTicket: $('postcardModeTicket'),
  postcardMode2d: $('postcardMode2d'),
  postcardLanyardWrap: $('postcardLanyardWrap'),
  postcardTicketWrap: $('postcardTicketWrap'),
  ticketHeadMeta: $('ticketHeadMeta'),
  ticketHeadTime: $('ticketHeadTime'),
  ticketTearZone: $('ticketTearZone'),
  ticketTearCut: $('ticketTearCut'),
  ticketTearHandle: $('ticketTearHandle'),
  ticketTearHint: $('ticketTearHint'),
  ticketStubCard: $('ticketStubCard'),
  ticketCoverImg: $('ticketCoverImg'),
  ticketBadgePill: $('ticketBadgePill'),
  ticketSongTitle: $('ticketSongTitle'),
  ticketSongArtist: $('ticketSongArtist'),
  ticketLyricMain: $('ticketLyricMain'),
  ticketLyricSub: $('ticketLyricSub'),
  ticketSerialFoot: $('ticketSerialFoot'),
  postcardCharPick: $('postcardCharPick'),
  postcardLanyardStage: $('postcardLanyardStage'),
  postcardFinishBtn: $('postcardFinishBtn'),
  postcardFlipBtn: $('postcardFlipBtn'),
  postcardCanvas: $('postcardCanvas'),
  postcardSaveBtn: $('postcardSaveBtn'),
  postcardShareBtn: $('postcardShareBtn'),
  postcardClose: $('postcardClose'),
  queueLocateBtn: $('queueLocateBtn'),
  queueMoreBtn: $('queueMoreBtn'),
  queueMoreBar: $('queueMoreBar'),
  searchCountLabel: $('searchCountLabel'),
  chartTitleLabel: $('chartTitleLabel'),
  iosInstallHint: $('iosInstallHint'),
  iosInstallHintClose: $('iosInstallHintClose'),
  stageBox: $('stageBox'),
  stageLanyard: $('stageLanyard'),
  stageThemePick: $('stageThemePick'),
  stageFinishBtn: $('stageFinishBtn'),
  stageModeToggle: $('stageModeToggle'),
  stageLanyardHost: $('stageLanyardHost'),
  dialWrapBox: $('dialWrapBox'),
  dialToPassBtn: $('dialToPassBtn'),
  volBtn: $('volBtn'),
  volBtnIcon: $('volBtnIcon'),
  volPop: $('volPop'),
  volMuteBtn: $('volMuteBtn'),
  volPopIcon: $('volPopIcon'),
  volRange: $('volRange'),
  volVal: $('volVal'),
};

/* ------------------------------- installation ------------------------------- */

const IS_IOS_PLATFORM =
  /iPhone|iPad|iPod/i.test(navigator.userAgent || '') ||
  (/Macintosh/i.test(navigator.userAgent || '') && navigator.maxTouchPoints > 1);

function syncDocumentThemeMeta(isPassSkin, paperColor = '#f8f3f4') {
  if (typeof document === 'undefined') return;
  const scheme = isPassSkin ? 'light' : 'dark';
  const themeColor = isPassSkin ? paperColor : '#06090c';
  const statusStyle = 'black-translucent';
  const schemeMeta = document.querySelector('meta[name="color-scheme"]');
  if (schemeMeta) schemeMeta.setAttribute('content', scheme);
  const themeMeta = document.querySelector('meta[name="theme-color"]');
  if (themeMeta) themeMeta.setAttribute('content', themeColor);
  const statusMeta = document.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]');
  if (statusMeta) statusMeta.setAttribute('content', statusStyle);
}

/**
 * Chromium fires beforeinstallprompt and lets us defer it; iOS fires nothing and
 * has no API, so the button only appears where it can actually do something.
 * Offering an inert "install" button on iOS would be worse than offering none.
 */
let deferredInstall = null;

function syncPwaManifestLink() {
  const link = $('appManifest');
  if (!link || link.__missing) return;
  const tok = api.memberToken();
  link.setAttribute('href', tok ? `/api/manifest?token=${encodeURIComponent(tok)}` : '/manifest.webmanifest');
}

function setIosInstallUrlActive(enable) {
  try {
    if (enable) {
      const tok = api.memberToken();
      if (!tok) return;
      const u = new URL(location.href);
      u.searchParams.set('source', 'pwa');
      u.searchParams.set('mt', tok);
      history.replaceState(null, '', u.pathname + '?' + u.searchParams.toString());
    } else if (location.search.includes('mt=')) {
      const u = new URL(location.href);
      u.searchParams.delete('mt');
      u.searchParams.delete('install_pass');
      const qs = u.searchParams.toString();
      history.replaceState(null, '', u.pathname + (qs ? '?' + qs : '') + (u.hash || ''));
    }
  } catch {}
}

let maybeShowIosInstallHint = () => {};

function initInstall() {
  const row = $('installRow');
  const btn = $('installBtn');
  if (!row || !btn) return;

  syncPwaManifestLink();
  const hintTextEl = $('iosInstallHintText');
  const setHint = (msg) => {
    if (hintTextEl && !hintTextEl.__missing) hintTextEl.textContent = msg;
    el.iosInstallHint.classList.add('on');
  };

  const standalone =
    window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  if (standalone) { row.hidden = true; return; }

  const ua = navigator.userAgent || '';
  const isInAppBrowser = /MicroMessenger|MQQBrowser|QQ\//i.test(ua);
  const isIOS =
    /iPhone|iPad|iPod/.test(ua) ||
    (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  if (isIOS) {
    row.hidden = false;
  }

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstall = e;
    row.hidden = false;
  });

  window.addEventListener('appinstalled', () => {
    deferredInstall = null;
    row.hidden = true;
    setIosInstallUrlActive(false);
    toast('已安装到手机桌面');
  });

  if (isInAppBrowser) {
    setHint('点右上角「···」用系统浏览器打开，支持息屏连播和桌面安装');
  }

  maybeShowIosInstallHint = () => {
    if (!isIOS || standalone || isInAppBrowser) return;
    try {
      if (localStorage.getItem('vane.hint')) return;
    } catch {}
    setIosInstallUrlActive(true);
    setHint('点底部「分享」→「添加到主屏幕」，仅限本人设备免重登');
  };

  el.iosInstallHintClose.addEventListener('click', () => {
    el.iosInstallHint.classList.remove('on');
    setIosInstallUrlActive(false);
    if (!isInAppBrowser) {
      try { localStorage.setItem('vane.hint', '1'); } catch {}
    }
  });

  btn.addEventListener('click', async () => {
    syncPwaManifestLink();
    if (isInAppBrowser) {
      setHint('点右上角「···」用系统浏览器打开，支持息屏连播和桌面安装');
      return;
    }
    if (!deferredInstall) {
      setIosInstallUrlActive(true);
      setHint('点底部「分享」→「添加到主屏幕」，仅限本人设备免重登');
      return;
    }
    deferredInstall.prompt();
    const { outcome } = await deferredInstall.userChoice;
    deferredInstall = null;
    if (outcome !== 'dismissed') row.hidden = true;
    else toast('已取消');
  });
}

/* ------------------------------ background ink ------------------------------ */

// Ink exists only while the pointer moves; at idle fluid-ink.js clears the
// dye, stops its loop and the canvas is transparent over the grid wash.
let inkFluid = null;
let inkFluidWanted = false;

function currentBrandHex() {
  const v = getComputedStyle(document.documentElement).getPropertyValue('--crew-brand').trim();
  return v || '#b9343c';
}

function computeInkGlyphBox() {
  const vw = window.innerWidth || 1;
  const vh = window.innerHeight || 1;
  if (vw <= 900) {
    return { left: 0.04, top: 0.08, width: 0.92, height: 0.72 };
  }
  const panelRect = el.panel?.getBoundingClientRect?.();
  const safeRight = panelRect && panelRect.width > 120 && panelRect.left > 240
    ? panelRect.left - 18
    : vw * 0.56;
  const stageEl =
    (mainStageMode === 'lanyard' && el.stageLanyard?.getBoundingClientRect?.().width > 80
      ? el.stageLanyard
      : $('dialWrapBox')?.getBoundingClientRect?.().width > 80
        ? $('dialWrapBox')
        : $('stageBox')) || el.deck;
  const sr = stageEl?.getBoundingClientRect?.();
  if (sr && sr.width > 80 && sr.height > 80) {
    const cxPx = sr.left + sr.width * 0.5;
    const cyPx = sr.top + sr.height * 0.5;
    // Symmetrical half-width centred squarely on the card/dial without touching the right panel.
    const maxHalfW = Math.max(96, Math.min(cxPx - 16, safeRight - cxPx));
    const targetHalfW = Math.min(maxHalfW, Math.max(sr.width * 0.72, 235));
    const boxH = Math.min(vh * 0.62, Math.max(sr.height * 1.12, 340));
    const topPx = Math.max(24, Math.min(vh - boxH - 24, cyPx - boxH * 0.46));
    return {
      left: Math.max(0, (cxPx - targetHalfW) / vw),
      top: Math.max(0, topPx / vh),
      width: Math.min(1, (targetHalfW * 2) / vw),
      height: Math.min(1, boxH / vh),
    };
  }
  const widthFrac = Math.max(0.28, Math.min(0.62, safeRight / vw));
  return { left: 0.02, top: 0.08, width: widthFrac - 0.02, height: 0.68 };
}

let cursorAuraReady = false;
function syncInkFluid() {
  inkFluidWanted = store.get().inkFluid !== false;
  if (!inkFluidWanted) {
    inkFluid?.destroy();
    inkFluid = null;
    initCursorAura();
    return;
  }
  if (inkFluid) return;
  const start = () => {
    if (!inkFluidWanted || inkFluid) return;
    inkFluid = initInkFluid($('inkFluid'), {
      brand: currentBrandHex(),
      dark: document.documentElement.dataset.passSkin !== 'true',
      glyphText: 'VANE',
      glyphLines: window.innerWidth > 900 ? ['VA', 'NE'] : null,
      glyphBox: computeInkGlyphBox,
      // Mobile fallback centre
      glyphCx: () => 0.5,
      shouldPause: () =>
        el.lyricOverlay.classList.contains('is-open') ||
        el.settingsScrim.classList.contains('is-open') ||
        Boolean(el.batchImportScrim?.classList.contains('is-open')) ||
        (isNarrow() && el.panel.classList.contains('is-up')),
    });
    if (inkFluid && location.search.includes('inkdebug')) window.__inkFluid = inkFluid;
    // No fluid (old GPU / reduced motion): fall back to the cursor aura.
    if (!inkFluid) initCursorAura();
  };
  // Lazy: never compete with first-frame hydration or the 3D badge.
  if ('requestIdleCallback' in window) requestIdleCallback(start, { timeout: 1500 });
  else setTimeout(start, 600);
}

function bindInkFluidPick() {
  const pick = $('inkFluidPick');
  if (!pick) return;
  const paint = () => {
    const on = store.get().inkFluid !== false;
    pick.querySelectorAll('button').forEach((b) =>
      b.setAttribute('aria-pressed', String((b.dataset.ink === '1') === on)));
  };
  pick.addEventListener('click', (e) => {
    const btn = e.target.closest('button');
    if (!btn) return;
    store.set({ inkFluid: btn.dataset.ink === '1' });
    paint();
    syncInkFluid();
    toast(store.get().inkFluid ? '背景流墨已开 · 移动时起墨' : '背景流墨已关');
  });
  paint();
}

/* -------------------------------- cursor aura ------------------------------- */

/**
 * A light that trails the cursor. Two details matter: it is driven from a single
 * rAF rather than from the pointermove handler, so a fast mouse can't queue up
 * layout work; and it lerps toward the pointer instead of snapping, which is
 * what makes it read as a trailing light rather than a second cursor.
 */
function initCursorAura() {
  if (cursorAuraReady) return;
  const aura = $('cursorAura');
  if (!aura || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  cursorAuraReady = true;

  let tx = 0;
  let ty = 0;
  let x = 0;
  let y = 0;
  let live = false;
  let frame = 0;

  const tick = () => {
    frame = requestAnimationFrame(tick);
    // Critically damped enough to trail without feeling laggy.
    x += (tx - x) * 0.22;
    y += (ty - y) * 0.22;
    aura.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
  };

  window.addEventListener(
    'pointermove',
    (e) => {
      // Touch already has a finger on the glass; a glow under it is noise.
      if (e.pointerType === 'touch') return;
      tx = e.clientX;
      ty = e.clientY;
      if (!live) {
        live = true;
        x = tx;
        y = ty;
        aura.classList.add('is-on');
        frame = requestAnimationFrame(tick);
      }
      aura.classList.toggle('is-hot', Boolean(e.target.closest?.('#dial')));
    },
    { passive: true }
  );

  document.addEventListener('pointerleave', () => {
    aura.classList.remove('is-on');
    live = false;
    cancelAnimationFrame(frame);
  });

  window.addEventListener('blur', () => aura.classList.remove('is-on'));
}

/* ----------------------------------- toast ---------------------------------- */

let toastTimer = 0;
function toast(message, tone = 'info') {
  el.toast.textContent = message;
  el.toast.dataset.tone = tone;
  el.toast.classList.add('is-open');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.toast.classList.remove('is-open'), 3200);
}

/* ------------------------------- panel routing ------------------------------ */

// Lyrics are the dial's other face now, not a panel view.
const VIEWS = ['queue', 'search', 'library', 'charts'];
const isNarrow = () => window.matchMedia('(max-width: 900px)').matches;

function syncRailCurrent() {
  const lyricsOpen = el.lyricOverlay.classList.contains('is-open');
  const panelVisible = !lyricsOpen && (!isNarrow() || el.panel.classList.contains('is-up'));
  const curView = store.get().view;
  el.rail
    .querySelectorAll('button[data-view]')
    .forEach((b) => {
      const on = panelVisible && b.dataset.view === curView;
      b.setAttribute('aria-current', String(on));
      b.classList.toggle('on', on);
    });
  const flipBtn = $('railFlip');
  if (flipBtn) {
    flipBtn.setAttribute('aria-current', String(lyricsOpen));
    flipBtn.classList.toggle('on', lyricsOpen);
  }
  document.querySelectorAll('#dialCardinals g[data-dial-nav]').forEach((g) => {
    const nav = g.dataset.dialNav;
    const on = nav === 'lyrics' ? lyricsOpen : (panelVisible && nav === curView);
    g.classList.toggle('on', on);
  });
}

function highlightQueueRow(index) {
  if (index < 0) return;
  const trigger = () => {
    const row = $('queueSizer')?.querySelector?.(`.row[data-index="${index}"]`);
    if (!row) return false;
    row.classList.remove('is-spotlit');
    void row.offsetWidth;
    row.classList.add('is-spotlit');
    return true;
  };
  if (!trigger()) {
    setTimeout(trigger, 140);
  }
}

function locateCurrentInQueue(behavior = 'auto') {
  const cur = store.get().index;
  if (cur < 0) return;
  queueList.scrollTo(cur, behavior);
  if (behavior === 'auto' && typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(() => {
      if (store.get().view === 'queue' && store.get().index >= 0) {
        queueList.scrollTo(store.get().index, 'auto');
      }
    });
  }
}

function showView(name, { locate = true } = {}) {
  if (!VIEWS.includes(name)) name = 'queue';
  for (const v of VIEWS) {
    $(`view${v[0].toUpperCase()}${v.slice(1)}`).hidden = v !== name;
    $(`tab${v[0].toUpperCase()}${v.slice(1)}`).setAttribute('aria-selected', String(v === name));
  }
  store.set({ view: name });
  el.panel.dataset.view = name;
  syncRailCurrent();
  if (name === 'queue') {
    syncCoversAcrossLists({ render: false });
    queueList.render(true);
    if (locate) locateCurrentInQueue('auto');
  }
  if (name === 'search') searchList.render(true);
  if (name === 'library') {
    syncCoversAcrossLists({ render: false });
    showLibrarySection();
  }
  if (name === 'charts') {
    // Fetched on first visit, not at boot: charts cost an upstream call and
    // most sessions never open this panel.
    //
    // Nothing is rendered here on purpose. Rendering immediately drew an empty
    // list — and showed "this chart is empty" — because the fetch hadn't
    // returned yet. loadCharts and selectChart each render once they have data.
    loadCharts();
    // Leaving the panel and coming back is the most natural retry gesture
    // there is, and it used to be inert: a chart that failed left the strip
    // populated and `chartsLoaded` true, so nothing fired and the same error
    // was still sitting there.
    if (chartPending && !chartTracks.length) chartPending();
    if (chartTracks.length) {
      $('chartEmpty').hidden = true;
      $('chartScroller').hidden = false;
      chartList.render(true);
    }
  }
}

function raisePanel(up) {
  if (up && el.lyricOverlay.classList.contains('is-open')) closeLyrics();
  if (!isNarrow()) return;
  el.panel.classList.toggle('is-up', up);
  el.panelScrim.classList.toggle('is-on', up);
  document.body.classList.toggle('on-card', up);
  document.querySelector('.shell')?.classList.toggle('dim', up);
  document.body.style.overflow = up ? 'hidden' : '';
  syncRailCurrent();
  syncMainStageLanyardActivity();
  if (up && store.get().view === 'queue') {
    queueList.render(true);
    locateCurrentInQueue('auto');
  }
}

/**
 * Turn the instrument over. Lyrics belong to the thing that is playing, so they
 * live on its back rather than in a list panel beside it — the same move a
 * record-player app makes when you tap the disc.
 */

/* ------------------------------- readout paint ------------------------------ */

function paintBeaufort(force) {
  const bars = el.beaufort.children;
  if (bars.length !== 5) {
    el.beaufort.textContent = '';
    for (let i = 0; i < 5; i++) {
      const bar = document.createElement('u');
      bar.style.height = `${4 + i * 2}px`;
      el.beaufort.append(bar);
    }
  }
  const lit = force == null ? 3 : Math.max(1, Math.round((force / 12) * 5));
  [...el.beaufort.children].forEach((bar, i) => bar.classList.toggle('on', i < lit));
}

function paintTicker() {
  const s = store.get();
  const lines = s.lyrics;
  if (!lines.length) {
    el.lyricTicker.hidden = true;
    return;
  }
  el.lyricTicker.hidden = false;
  // Before playback starts lyricIndex is -1, and -1 + 1 lands back on the line
  // being shown as current — so both rows read the same words.
  const cur = Math.max(0, s.lyricIndex);
  el.tickerNow.textContent = lines[cur]?.words || '';
  const after = lines[cur + 1];
  el.tickerNext.textContent = after ? after.trans || after.words || '' : '';
}

function currentPlayingTrack() {
  const s = store.get();
  return s.track || (s.index >= 0 ? s.tracks[s.index] : null) || null;
}

let lastReadoutTitle = null;

const FRIENDLY_SOURCE = { 163: '网易云', qq: 'QQ', kg: '酷狗' };

function friendlyQualityOnly(level, rawLabel = '') {
  const txt = `${level || ''} ${rawLabel || ''}`.toLowerCase();
  if (txt.includes('jymaster') || txt.includes('母带')) return '母带';
  if (txt.includes('hires') || txt.includes('高解析')) return '高解析';
  if (txt.includes('lossless') || txt.includes('flac') || txt.includes('无损')) return '无损';
  if (txt.includes('exhigh') || txt.includes('320') || txt.includes('高清')) return '高清';
  if (txt.includes('standard') || txt.includes('128') || txt.includes('标准')) return '标准';
  return '自动';
}

function friendlyQualityBadge(t, s, level) {
  if (!t) return '自动';
  const raw = String(s?.levelLabel || '');
  const low = raw.toLowerCase();
  if (raw.includes('测速寻源')) return '找线中…';
  if (raw.includes('切换备用') || raw.includes('正在换线')) return '正在换线…';
  const qName = friendlyQualityOnly(level, raw);
  if (low.includes('离线')) return `${qName} · 已离线`;
  if (low.includes('lib') || low.includes('库')) return `${qName} · 共享曲库`;
  if (low.includes('降级')) return '标准 · 流畅线路';
  if (
    low.includes('meting') ||
    low.includes('gd-api') ||
    low.includes('vkey') ||
    low.includes('kugou') ||
    low.includes('direct') ||
    low.includes('gequbao') ||
    low.includes('歌曲宝') ||
    low.includes('xunhuisi') ||
    low.includes('nianxin') ||
    low.includes('kxwa') ||
    low.includes('公共') ||
    low.includes('直连') ||
    low.includes('备用') ||
    low.includes('custom') ||
    low.includes('primary')
  ) {
    return `${qName} · 在线专线`;
  }
  return qName;
}

function friendlyPlaybackError(raw) {
  const msg = String(raw || '').trim();
  if (!msg) return '';
  if (/MUSIC_API_KEY|apikey|上游拒绝/i.test(msg)) return '当前线路繁忙，请稍后重试或切换音源';
  if (/401|失效|登录/.test(msg)) return '通行凭证已过期，请重新进入';
  if (/后台切歌/.test(msg)) return '手机锁屏暂停了切换，点播放继续';
  if (/断点|网络中断/.test(msg)) return '网络波动暂停了，点播放从断点继续';
  if (/离线/.test(msg)) return '本机文件损坏，请重新下载这首歌';
  if (/连续多首/.test(msg)) return '当前网络不太稳，换首歌或稍后再试';
  if (
    /502|503|404|超时|timeout|熔断|备用源|节点|upstream|meting|gd-|vkey|kugou|url|打不开|地址无法加载|解析失败|暂不可用/i.test(msg)
  ) {
    return '这首歌当前线路有点堵';
  }
  return msg;
}

function paintReadout() {
  const s = store.get();
  const t = currentPlayingTrack();

  const titleText = t?.name || '选一首歌开始吧';
  // paintReadout runs for a dozen unrelated keys (quality, favourites, loading…).
  // Rebuilding the title node and measuring it forces a layout each time, so it
  // is only done when the words actually changed.
  if (lastReadoutTitle !== titleText || !el.title.firstChild) {
    lastReadoutTitle = titleText;
    el.title.textContent = '';
    const titleSpan = document.createElement('span');
    titleSpan.className = 'readout__title-inner';
    titleSpan.textContent = titleText;
    el.title.append(titleSpan);
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => {
        const overflow = (titleSpan.scrollWidth || 0) - (el.title.clientWidth || 320);
        if (overflow > 8) {
          el.title.dataset.marquee = 'true';
          el.title.style.setProperty('--marquee-shift', `-${Math.ceil(overflow + 12)}px`);
        } else {
          el.title.dataset.marquee = 'false';
          el.title.style.setProperty('--marquee-shift', '0px');
        }
      });
    }
  }
  el.artist.textContent = t
    ? [t.artist, t.album].filter(Boolean).join(' · ') || '—'
    : '点搜索或榜单挑喜欢的歌';
  el.artist.dataset.clickable = String(Boolean(t?.artist));
  el.artist.title = t?.artist ? `搜索歌手 · ${t.artist}` : '';
  document.title = t ? `${t.name} · ${t.artist}` : 'VPlayer · Vane';
  paintNowFav();

  const level = t?.level || api.resolveQuality(s.quality);
  el.qualityText.textContent = friendlyQualityBadge(t, s, level);
  paintBeaufort(t ? api.forceOf(level) : null);

  el.sourceChip.textContent = t
    ? FRIENDLY_SOURCE[api.sourceOf(t.id)] || api.SOURCE_NAME[api.sourceOf(t.id)] || t.source || '—'
    : '—';


  // The resolver is a setting, not a per-track control, so it isn't shown on
  // the player face. Which backend actually served the current track is still
  // visible: the quality chip carries it (e.g. "FLAC · HUIBQ").

  // Settings pick mirrors the same state.
  el.resolverRow.hidden = false;
  if (el.resolverPick) {
    el.resolverPick.querySelectorAll('button[data-resolver]').forEach((b) => {
      b.setAttribute('aria-pressed', String(b.dataset.resolver === s.resolver));
    });
  }

  const friendlyErr = friendlyPlaybackError(s.playbackError);
  el.fault.hidden = !friendlyErr;
  if (friendlyErr && t?.id && !s.loading) {
    el.fault.dataset.retry = 'true';
    el.fault.title = '点一下自动换一条线路播放';
    el.fault.textContent = `${friendlyErr}（点这里换线试试）`;
  } else {
    el.fault.dataset.retry = 'false';
    el.fault.title = '';
    el.fault.textContent = friendlyErr;
  }

  const posTag = s.index >= 0 && s.tracks.length ? `${s.index + 1}/${s.tracks.length}` : `${s.tracks.length}`;
  const primaryArtist = t?.artist ? String(t.artist).split(/[\/、,&，]/)[0].trim() : '';
  el.stationRead.textContent = s.tracks.length
    ? `${primaryArtist ? primaryArtist + ' · ' : ''}${s.playlistName || '典藏精选'} · ${posTag}`
    : '等待选曲';

  el.queueCount.textContent = s.tracks.length ? String(s.tracks.length) : '';
  el.station.dataset.loading = String(s.loading);

  if (el.lyricOverlay.classList.contains('is-open')) {
    el.lyricInfo.textContent = t ? `${t.name} · ${t.artist}` : '';
  }
}

function paintNowFav() {
  const t = currentPlayingTrack();
  const hasTrack = Boolean(t && (t.id || t.name));
  const fav = Boolean(hasTrack && isFav(t));
  el.nowFavBtn.disabled = !hasTrack;
  el.nowFavBtn.classList.toggle('is-on', fav);
  el.nowFavBtn.setAttribute('aria-pressed', String(fav));
  el.nowFavBtn.setAttribute('aria-label', fav ? '取消收藏当前歌曲' : '收藏当前歌曲');
  el.nowFavBtn.title = fav ? '取消收藏当前歌曲' : '收藏当前歌曲';
  if (el.lyricFavBtn) {
    el.lyricFavBtn.disabled = !hasTrack;
    el.lyricFavBtn.classList.toggle('is-on', fav);
    el.lyricFavBtn.setAttribute('aria-pressed', String(fav));
    el.lyricFavBtn.setAttribute('aria-label', fav ? '取消收藏当前歌曲' : '收藏当前歌曲');
    el.lyricFavBtn.title = fav ? '取消收藏当前歌曲' : '收藏当前歌曲';
  }
  if (el.lyricShareBtn) {
    el.lyricShareBtn.disabled = !hasTrack;
  }
}

function paintTransport() {
  const { playing, mode } = store.get();
  el.station.dataset.playing = String(playing);
  document.body.classList.toggle('np', Boolean(playing));
  const icon = playing ? '#i-pause' : '#i-play';
  el.playIcon.querySelector('use').setAttribute('href', icon);
  el.playBtn.setAttribute('aria-label', playing ? 'Pause' : 'Play');
  if (el.lyricPlayBtn) {
    el.lyricPlayBtn.classList.toggle('is-playing', Boolean(playing));
    el.lyricPlayBtn.setAttribute('aria-pressed', String(Boolean(playing)));
    el.lyricPlayBtn.setAttribute('aria-label', playing ? '暂停' : '播放');
  }
  syncAmbienceWithPlayback(playing);

  const modeIcon = { sequence: '#i-seq', random: '#i-shuffle', single: '#i-single' }[mode] || '#i-seq';
  el.modeIcon.querySelector('use').setAttribute('href', modeIcon);
  el.modeBtn.setAttribute('aria-pressed', String(mode !== 'sequence'));
  el.modeBtn.classList.toggle('act', mode !== 'sequence');
  el.modeBtn.title = { sequence: '顺序播放', random: '随机播放', single: '单曲循环' }[mode] || '顺序播放';
}

let triggerCloudUploadReview = null;

async function copyTextWithToast(text, okMsg = '已复制到剪贴板') {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
    } else {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.cssText = 'position:fixed;opacity:0;pointer-events:none';
      document.body.append(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    toast(okMsg);
    return true;
  } catch {
    toast('复制失败，请手动复制', 'error');
    return false;
  }
}

function buildTrackShareUrl(item) {
  const q = [item?.name, item?.artist].filter(Boolean).join(' ').trim() || String(item?.id || '');
  return `${location.origin}/?song=${encodeURIComponent(q)}`;
}

function appendToQueue(item) {
  if (!item) return;
  const s = store.get();
  if (s.tracks.some((x) => isSameTrack(x, item))) {
    toast(`「${item.name || '该歌曲'}」已在队列中`);
    return;
  }
  store.set({ tracks: [...s.tracks, item] });
  queueList.render(true);
  paintContext();
  toast(`已加入队列末尾 · ${item.name || ''}`);
}

async function shareTrackToCloud(item) {
  if (!item?.id || String(item.id).startsWith('local:')) {
    toast('本地文件无法直接上传共享曲库', 'error');
    return;
  }
  try {
    const lib = await api.library();
    if (!store.get().libraryAvailable) store.set({ libraryAvailable: true });
    const inR2 = new Set((lib.tracks || []).map((t) => normId(t.id)));
    if (inR2.has(normId(item.id))) {
      toast('这首歌已在共享曲库中');
      return;
    }
    ingestFreeMb =
      Number.isFinite(lib.quotaBytes) && Number.isFinite(lib.totalBytes)
        ? Math.max(0, Math.round((lib.quotaBytes - lib.totalBytes) / 1048576))
        : null;
    triggerCloudUploadReview?.([item]);
  } catch (err) {
    toast(/未配置/.test(err.message) ? '未配置云端曲库' : err.message, 'error');
  }
}

function closeRowMenu() {
  if (!el.rowMenu || el.rowMenu.hidden) return;
  el.rowMenu.hidden = true;
  el.rowMenu.textContent = '';
}

function openRowMenu(item, index, anchorBtn, { context = '' } = {}) {
  if (!el.rowMenu || !item) return;
  const wasSameAnchor = !el.rowMenu.hidden && el.rowMenu._anchor === anchorBtn;
  closeRowMenu();
  if (wasSameAnchor) return;
  el.rowMenu._anchor = anchorBtn || null;

  const s = store.get();
  const isLocal = String(item.id || '').startsWith('local:');
  const cached = Boolean(findOfflineMatch(item));
  const key = normKey(item);
  const inCloud =
    s.libraryIds.has(String(item.id)) ||
    s.libraryIds.has(normId(item.id)) ||
    Boolean(key && cloudTracks.some((t) => normKey(t) === key));

  const items = [];
  if (context !== 'queue') {
    items.push({ label: '设为下一首播', hint: '插播', onClick: () => queueNext(item) });
  } else if (typeof index === 'number' && index >= 0 && index !== s.index) {
    items.push({ label: '提至下一首播', hint: '插播', onClick: () => promoteInQueue(index) });
  }
  items.push({ label: '加入队列末尾', hint: '排队', onClick: () => appendToQueue(item) });
  items.push({
    label: '复制分享链接',
    hint: '链接',
    onClick: () => copyTextWithToast(buildTrackShareUrl(item), '已复制歌曲分享链接'),
  });
  if (cached) {
    items.push({ label: '删除本机离线', hint: '清理', onClick: () => removeOffline(item) });
  } else if (!isLocal) {
    items.push({ label: '下载到本机', hint: '离线', onClick: () => enqueueDownload(item) });
  }
  if (s.libraryAvailable && !isLocal && !inCloud) {
    items.push({ label: '存到共享曲库', hint: '云端', onClick: () => shareTrackToCloud(item) });
  }
  if (context === 'cloud' && currentAuthRole !== 'member') {
    items.push({ sep: true });
    items.push({
      label: '从云端曲库删除',
      hint: '删除',
      confirm: true,
      onClick: async () => {
        try {
          await api.libraryRemove(item.id);
          cloudTracks = cloudTracks.filter((t) => normId(t.id) !== normId(item.id));
          const nextIds = new Set(store.get().libraryIds);
          nextIds.delete(String(item.id));
          nextIds.delete(normId(item.id));
          const rKey = normKey(item);
          markFavDeleted(item);
          const nextFavs = store.get().favorites.filter(
            (f) => normId(f.id) !== normId(item.id) && (!rKey || normKey(f) !== rKey)
          );
          store.set({ libraryIds: nextIds, favorites: nextFavs });
          el.cloudCount.textContent = cloudTracks.length ? String(cloudTracks.length) : '';
          showLibrarySection();
          paintStorage();
          toast(`已从云端移除 · ${item.name || ''}`);
        } catch (err) {
          toast(err.message, 'error');
        }
      },
    });
  }

  el.rowMenu.textContent = '';
  for (const entry of items) {
    if (entry.sep) {
      const sep = document.createElement('div');
      sep.className = 'row-menu__sep';
      el.rowMenu.append(sep);
      continue;
    }
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.role = 'menuitem';
    const left = document.createElement('span');
    left.textContent = entry.label;
    const right = document.createElement('span');
    right.textContent = entry.hint || '';
    btn.append(left, right);
    let armed = false;
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (entry.confirm && !armed) {
        armed = true;
        left.textContent = '再点确认删除';
        right.textContent = '!';
        btn.style.color = 'var(--danger)';
        return;
      }
      closeRowMenu();
      entry.onClick?.();
    });
    el.rowMenu.append(btn);
  }

  el.rowMenu.style.visibility = 'hidden';
  el.rowMenu.hidden = false;
  const mw = el.rowMenu.offsetWidth || 184;
  const mh = el.rowMenu.offsetHeight || 160;
  const rect = anchorBtn?.getBoundingClientRect?.() || { left: window.innerWidth / 2, right: window.innerWidth / 2, top: window.innerHeight / 2, bottom: window.innerHeight / 2 };
  const leftPos = Math.max(10, Math.min(rect.right - mw, window.innerWidth - mw - 10));
  const spaceBelow = window.innerHeight - rect.bottom - 12;
  const topPos = spaceBelow >= mh || rect.top < mh
    ? Math.max(10, Math.min(rect.bottom + 6, window.innerHeight - mh - 10))
    : Math.max(10, rect.top - mh - 6);
  el.rowMenu.style.left = `${Math.round(leftPos)}px`;
  el.rowMenu.style.top = `${Math.round(topPos)}px`;
  el.rowMenu.style.visibility = '';
}

/**
 * Words that often mark a version that wasn't asked for. Purely a hint: it
 * draws the eye and decides nothing, since plenty of tracks legitimately are
 * live recordings or remixes.
 *
 * At module scope because both the pre-ingest review and the after-the-fact
 * library audit need it, and they live in different functions.
 */
const SUSPECT = /\b(live|cover|remix|inst(rumental)?|karaoke|dj|mix|acoustic|demo|remaster)\b|翻唱|伴奏|现场|纯音乐|重制|前奏|中文版|抖音/i;
const looksSuspect = (t) => SUSPECT.test(`${t.name || ''} ${t.album || ''}`);

/* -------------------------------- ingest state ------------------------------ */

/**
 * State for the ingest review, at module scope.
 *
 * These sit here rather than inside the favourites bindings because the quality
 * picker is built in boot() — a different function — and reading a local from
 * there threw a ReferenceError that took the whole app down on load. The same
 * mistake as looksSuspect last round: a value used across two functions has to
 * live above both.
 */
let ingestPending = [];
/**
 * Quality for this run only.
 *
 * Ingest used downloadLevel() — the saved download setting, which itself
 * defaults to "follow the playback quality" — and never showed what that
 * resolved to. Null means "use the saved setting", so default behaviour is
 * unchanged; picking overrides it for one batch without rewriting the
 * preference.
 */
let ingestQualityOverride = null;
/** Remaining R2 space in MB when the review opened, for the size warning. */
let ingestFreeMb = null;
const ingestLevel = () => ingestQualityOverride || downloadLevel();

function refreshIngestCount() {
  const list = $('ingestList');
  const n = list.querySelectorAll('input:checked').length;
  const level = ingestLevel();
  const label = api.labelOf(level) || level;
  // Rough total, so "200 tracks at lossless" is a decision made with the size
  // in view rather than discovered afterwards in the storage meter.
  const perMin = api.BYTES_PER_MIN[level] || api.BYTES_PER_MIN.exhigh;
  const mb = Math.round((perMin * 4 * n) / 1048576);
  $('ingestCount').textContent = `${n}/${ingestPending.length}`;
  $('ingestConfirm').textContent = n
    ? `确认上传 ${n} 首 · ${label} · 约 ${mb} MB`
    : '没有选中的歌曲';
  $('ingestConfirm').disabled = n === 0;

  // Say so when the run won't fit. At lossless, 200 tracks is roughly 7.9 GB
  // against an 8 GB bucket, and hires is three times over — worth knowing
  // before the run rather than when the quota bites halfway through.
  const freeMb = ingestFreeMb;
  const note = $('ingestQualityNote');
  if (n && freeMb != null && mb > freeMb) {
    note.textContent = `云端只剩约 ${freeMb} MB，这一批约需 ${mb} MB —— 换低一档音质或少选一些`;
    note.style.color = 'var(--danger)';
  } else {
    note.style.color = '';
  }
}

/** Set the per-run quality and repaint the estimate. */
function setIngestQuality(level) {
  ingestQualityOverride = level;
  refreshIngestCount();
}

/* ------------------------------ library news -------------------------------- */

/**
 * When was the cloud library last looked at, so additions from elsewhere can be
 * pointed out.
 *
 * The library is shared: ingesting on a laptop puts tracks somewhere a phone
 * can already play from, but nothing said so — you had to open Settings and
 * notice the count had changed. This marks the difference instead.
 *
 * Stored as a timestamp rather than a count so removals can't mask additions:
 * delete two and add two and a count would look unchanged.
 */
const LIBRARY_SEEN_KEY = 'vane.librarySeen';

function librarySeenAt() {
  try { return Number(localStorage.getItem(LIBRARY_SEEN_KEY)) || 0; } catch { return 0; }
}
function markLibrarySeen() {
  try { localStorage.setItem(LIBRARY_SEEN_KEY, String(Date.now())); } catch {}
  el.libraryDot.hidden = true;
  el.libraryNewCount.textContent = '';
}

/** Paint the badge from a library listing we already have in hand. */
function paintLibraryNews(tracks) {
  const since = librarySeenAt();
  // With no mark yet, treat everything as already seen: a first run shouldn't
  // announce the entire library as new.
  if (!since) { markLibrarySeen(); return; }
  const fresh = (tracks || []).filter((t) => Number(t.created_at) > since).length;
  el.libraryDot.hidden = fresh === 0;
  el.libraryNewCount.textContent = fresh ? `+${fresh}` : '';
}

/* --------------------------------- storage ---------------------------------- */

const mb = (n) => {
  const v = Math.max(0, Number(n) || 0);
  return `${(v / 1048576).toFixed(v < 10485760 ? 1 : 0)} MB`;
};

/**
 * Records saved before downloads merged the row's metadata have no title. They
 * are perfectly good audio with no name on them, which makes the library
 * unusable. Anything still known by id — from favourites or the current queue —
 * is filled back in, at no network cost.
 */
async function repairOfflineNames(rows) {
  const known = new Map();
  for (const t of [...store.get().favorites, ...store.get().tracks]) {
    if (t?.name) known.set(String(t.id), t);
  }

  let fixed = 0;
  for (const row of rows) {
    if (row.name || row.local) continue;
    const src = known.get(String(row.id));
    if (!src) continue;
    const ok = await offline.amend(row.id, {
      name: src.name,
      artist: src.artist || '',
      album: src.album || '',
      cover: row.cover || src.cover || '',
    });
    if (ok) fixed += 1;
  }
  return fixed;
}

function sameStringSet(a, b) {
  if (a === b) return true;
  if (!(a instanceof Set) || !(b instanceof Set) || a.size !== b.size) return false;
  for (const v of a) if (!b.has(v)) return false;
  return true;
}

function sameTrackSnapshotList(a, b) {
  if (a === b) return true;
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i];
    const y = b[i];
    if (!x || !y) return false;
    if (
      String(x.id) !== String(y.id) ||
      (x.name || '') !== (y.name || '') ||
      (x.artist || '') !== (y.artist || '') ||
      (x.cover || '') !== (y.cover || '') ||
      (x.bytes || 0) !== (y.bytes || 0)
    ) {
      return false;
    }
  }
  return true;
}

async function refreshOfflineIds() {
  await offline.dedupe?.().catch(() => {});
  let rows = await offline.list();
  if (rows.some((r) => !r.name && !r.local)) {
    const fixed = await repairOfflineNames(rows);
    if (fixed) {
      await offline.dedupe?.().catch(() => {});
      rows = await offline.list();
    }
  }

  const nextIds = new Set(rows.map((r) => r.id));
  const cur = store.get();
  const changed = !sameStringSet(cur.offlineIds, nextIds) || !sameTrackSnapshotList(cur.offlineTracks, rows);
  if (changed) {
    store.set({ offlineIds: nextIds, offlineTracks: rows });
    queueList.render(true);
    searchList.render(true);
    favList.render(true);
    offlineList.render(true);
    cloudList.render(true);
  }
  syncCoversAcrossLists({ render: true });
  el.offlineCount.textContent = rows.length ? String(rows.length) : '';
  if (changed) showLibrarySection();
  return rows;
}

async function paintStorage() {
  if (!offline.available()) return;
  el.storageRow.hidden = false;
  const u = await offline.usage();
  const room = u.quota ? ` · 本机可用约 ${mb(Math.max(0, u.quota - u.used))}` : '';

  // Without persistence granted, everything here is "best effort" storage the
  // browser may reclaim under pressure — and on Safari, data from a site not
  // visited for a week is cleared outright. That distinction matters enough to
  // state rather than leave to a button nobody presses.
  const persisted = await offline.isPersisted();
  const keep = persisted ? ' · 已常驻' : ' · 未常驻';
  const cap = store.get().offlineQuota;
  const capText = cap ? ` / ${mb(cap)}` : '';
  const pinnedCount = u.count - u.cachedCount;
  const parts = [];
  if (pinnedCount) parts.push(`下载 ${pinnedCount} 首`);
  if (u.cachedCount) parts.push(`缓存 ${u.cachedCount} 首`);

  el.offlineUsage.textContent = u.count
    ? `${parts.join(' · ')} · 共 ${mb(u.bytes)}${capText}${keep}`
    : '暂无本机离线曲目';
  el.offlinePersistBtn.hidden = persisted;
  el.offlineCacheClearBtn.hidden = !u.cachedCount;
  paintOfflineList();

  // Probe the library directly rather than trusting the boot-time flag. If it
  // answers, show the section and self-heal the flag; a 501 (未配置) hides it.
  try {
    const lib = await api.library();
    adoptCloudLibrary(lib);
    el.libraryRow.hidden = false;
    el.libraryUsage.textContent = `${lib.tracks.length} 首 · ${mb(lib.totalBytes ?? lib.usedBytes)} / ${mb(lib.quotaBytes)}`;
    // Keep #libraryList clean by default; it only expands when a diagnostic filter (过短曲目 / 可疑版本) is active
    if (!el.libraryShortBtn?.classList.contains('is-on') && !el.librarySuspectBtn?.classList.contains('is-on')) {
      el.libraryList.textContent = '';
    }
  } catch (err) {
    if (/未配置/.test(err.message)) {
      el.libraryRow.hidden = true;
      if (store.get().libraryAvailable) store.set({ libraryAvailable: false });
    } else {
      // Transient — keep the section as it was.
      el.libraryUsage.textContent = '读取失败，稍后重试';
    }
  }
}

const QUOTA_CHOICES = [
  { bytes: 512 * 1024 * 1024, label: '512M' },
  { bytes: 2 * 1024 * 1024 * 1024, label: '2G' },
  { bytes: 8 * 1024 * 1024 * 1024, label: '8G' },
  { bytes: 0, label: '不限' },
];

/**
 * The ceiling is a visible control, not a constant. Past it the least recently
 * played tracks are dropped to make room, so the store settles at a size the
 * listener chose rather than growing until the browser starts refusing writes —
 * which surfaces as a download failing for no stated reason.
 */
function buildQuotaPicker() {
  el.quotaPick.textContent = '';
  for (const choice of QUOTA_CHOICES) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = choice.label;
    btn.dataset.bytes = String(choice.bytes);
    btn.setAttribute('aria-pressed', String(choice.bytes === store.get().offlineQuota));
    btn.addEventListener('click', async () => {
      store.set({ offlineQuota: choice.bytes });
      el.quotaPick
        .querySelectorAll('button')
        .forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.bytes) === choice.bytes)));
      if (choice.bytes) {
        const dropped = await offline.evictTo(0, choice.bytes);
        if (dropped.length) {
          await refreshOfflineIds();
          toast(`上限收紧，清掉了 ${dropped.length} 首最久没听的`);
        }
      }
      paintStorage();
    });
    el.quotaPick.append(btn);
  }
}

/** Which tier a download should use — its own setting, or the playback one. */
function downloadLevel() {
  const s = store.get();
  return s.dlQuality === 'follow' ? s.quality : s.dlQuality;
}

/**
 * In-flight downloads, keyed by track id, read by both lists on paint so
 * scrolling a downloading row back into view still shows where it is.
 */

const downloads = new Map();
const downloadQueue = [];
const autoOfflineFailed = new Set();
let draining = false;

function paintRowProgress(id) {
  queueList.updateProgress(id);
  searchList.updateProgress(id);
  favList.updateProgress(id);
  cloudList.updateProgress(id);
}

/**
 * One at a time. Firing several downloads in parallel split the same connection
 * between them, so everything crawled and nothing finished — worse than a queue
 * on every measure except the illusion of activity.
 */
/**
 * @param pinned Whether the listener asked for this. Automatic copies are not
 *   pinned, so they are what eviction reclaims first.
 * @param level Which tier to store at, or null to let runDownload decide. The
 *   sweep names its own, because neither existing default fits it: `dlQuality`
 *   is deliberately modest for manual downloads and playback quality is too
 *   large to hold a whole 收藏.
 */
const normId = (id) => String(id ?? '').replace(/^(163|wy)_/, '');
const normArtist = (a) =>
  String(a || '')
    .trim()
    .toLowerCase()
    .replace(/\s*[、/,，&]\s*/g, '/')
    .replace(/\s+/g, ' ');
const normKey = (item) => {
  const n = String(item?.name || '').trim().toLowerCase().replace(/\s+/g, ' ');
  const a = normArtist(item?.artist);
  return n && n !== '加载中…' && n !== '未知歌曲' ? `${n}::${a}` : '';
};
const isSameTrack = (a, b) => {
  if (!a || !b) return false;
  const idA = normId(a.id);
  const idB = normId(b.id);
  if (idA && idB && idA === idB) return true;
  const keyA = normKey(a);
  const keyB = normKey(b);
  return Boolean(keyA && keyB && keyA === keyB);
};

/**
 * Find an existing local offline copy of a track by ID or by normalized song title + artist
 * across different sources (163 / QQ / KuGou), preventing duplicate local downloads.
 */
function findOfflineMatch(item) {
  if (!item) return null;
  const s = store.get();
  const rawId = String(item.id ?? '');
  const nId = normId(rawId);
  if (rawId && s.offlineIds.has(rawId)) {
    return (Array.isArray(s.offlineTracks) && s.offlineTracks.find((r) => String(r.id) === rawId)) || { id: rawId };
  }
  if (nId && s.offlineIds.has(nId)) {
    return (Array.isArray(s.offlineTracks) && s.offlineTracks.find((r) => normId(r.id) === nId)) || { id: nId };
  }
  const key = normKey(item);
  if (key && Array.isArray(s.offlineTracks)) {
    const match = s.offlineTracks.find((r) => normKey(r) === key);
    if (match && s.offlineIds.has(String(match.id))) return match;
  }
  return null;
}

function enqueueDownload(item, { pinned = true, level = null, auto = false } = {}) {
  const id = String(item.id);
  const itemKey = normKey(item);
  const loud = pinned && !auto;
  if (!offline.available()) {
    if (loud) toast('浏览器不支持离线存储', 'error');
    return;
  }
  if (downloads.has(id) || (itemKey && downloadQueue.some((q) => normKey(q.item) === itemKey))) {
    if (loud) toast(`${item.name} 已在下载队列里`);
    return;
  }
  if (!auto) autoOfflineFailed.delete(id);
  // Cross-source check: if the same song (by ID or title+artist) is already on the device,
  // do not download a duplicate copy.
  const existingOffline = findOfflineMatch(item);
  if (existingOffline) {
    if (!loud) return;
    offline.pin(existingOffline.id).then((changed) => {
      if (changed) {
        refreshOfflineIds();
        toast(`${item.name} 已固定，不会被自动清理`);
      } else {
        toast(`${item.name} 已在本机`);
      }
    });
    return;
  }

  downloads.set(id, { received: 0, total: 0 });
  downloadQueue.push({ item, pinned, level, auto });
  paintRowProgress(id);
  // An automatic download is not something anyone is waiting on, so it does not
  // get to interrupt with its queue position.
  if (loud && downloadQueue.length > 1) toast(`已排入下载队列 · 第 ${downloadQueue.length} 位`);
  drainDownloads();
}

let downloadsPaused = false;

/**
 * One at a time. In parallel they split the same connection, so everything
 * crawls and nothing completes.
 *
 * An interrupted transfer keeps its place at the head of the queue rather than
 * being dropped. Backgrounding a PWA suspends the read loop and there is no
 * background fetch on iOS to fall back on, so the honest arrangement is to keep
 * what arrived and carry on when the app is in front again.
 */
async function drainDownloads() {
  if (draining) return;
  draining = true;
  downloadsPaused = false;

  try {
    while (downloadQueue.length) {
      const { item, pinned, level, auto } = downloadQueue[0];
      const outcome = await runDownload(item, pinned, level, auto);
      if (outcome === 'retry') {
        downloadsPaused = true;
        return; // keep it queued; visibility will restart us
      }
      downloadQueue.shift();
      downloads.delete(String(item.id));
      paintRowProgress(item.id);
    }
  } finally {
    draining = false;
    releaseDownloadLock();
    await refreshOfflineIds();
    refreshCloudLibrary();
    paintStorage();
  }
}

/**
 * A screen that stays awake is the only lever a page has over being suspended
 * mid-transfer. It is not a guarantee — the OS still wins — but it turns a
 * download that dies on the walk to the door into one that finishes.
 */
let downloadLock = null;

async function holdDownloadLock() {
  try {
    if (!downloadLock && 'wakeLock' in navigator) {
      downloadLock = await navigator.wakeLock.request('screen');
      downloadLock.addEventListener('release', () => {
        downloadLock = null;
      });
    }
  } catch {
    /* denied or unsupported; the download still runs */
  }
}

function releaseDownloadLock() {
  downloadLock?.release?.().catch(() => {});
  downloadLock = null;
}

/**
 * A count and a size say nothing about which tracks they are. Each row here can
 * be played or deleted, which are the only two things anyone comes to this
 * screen wanting to do with a specific file.
 */
function paintLibraryList(tracks) {
  el.libraryList.textContent = '';
  const playList = tracks.map((r) => ({
    id: r.id,
    name: r.name || '未知歌曲',
    artist: r.artist || '',
    album: r.album || '',
    cover: r.cover || '',
    source: r.source || '',
  }));
  tracks.forEach((row, idx) => {
    el.libraryList.append(
      makeFileRow({
        name: row.name || '未知歌曲',
        sub: [row.artist, row.level, mb(row.bytes || 0)].filter(Boolean).join(' · '),
        onPlay: () => {
          closeScrim(el.settingsScrim);
          playFrom(playList, {
            name: '云端曲库',
            at: idx,
          });
        },
        onDelete: async () => {
          try {
            await api.libraryRemove(row.id);
            cloudTracks = cloudTracks.filter((t) => String(t.id) !== String(row.id));
            const nextIds = new Set(store.get().libraryIds);
            nextIds.delete(String(row.id));
            nextIds.delete(normId(row.id));
            const rKey = normKey(row);
            markFavDeleted(row);
            const nextFavs = store.get().favorites.filter(
              (f) => normId(f.id) !== normId(row.id) && (!rKey || normKey(f) !== rKey)
            );
            store.set({ libraryIds: nextIds, favorites: nextFavs });
            el.cloudCount.textContent = cloudTracks.length ? String(cloudTracks.length) : '';
            cloudList.render(true);
            toast(`已从云端删除 · ${row.name}`);
          } catch (err) {
            toast(err.message, 'error');
          }
        },
      })
    );
  });
}

/**
 * A swipable row: slide left to reveal a delete action behind it, the way iOS
 * list rows work. Two-step confirmation is built in — the swipe reveals, the
 * tap confirms.
 */
/**
 * A settings file row. Delete is a two-step armed button — first tap arms it
 * (turns red, says 确认删除), second tap fires. Disarms after 2.5 s.
 */
function makeFileRow({ name, sub, onPlay, onDelete }) {
  const wrap = document.createElement('div');
  wrap.className = 'sfile';

  const meta = document.createElement('span');
  meta.className = 'sfile__meta';
  const nm = document.createElement('span');
  nm.className = 'sfile__name';
  nm.textContent = name;
  const sb = document.createElement('span');
  sb.className = 'sfile__sub';
  sb.textContent = sub;
  meta.append(nm, sb);

  wrap.append(meta);

  if (onPlay) {
    const play = document.createElement('button');
    play.type = 'button';
    play.setAttribute('aria-label', '播放');
    play.innerHTML = '<svg viewBox="0 0 24 24"><use href="#i-play"/></svg>';
    play.addEventListener('click', onPlay);
    wrap.append(play);
  }

  if (onDelete) {
    const drop = document.createElement('button');
    drop.type = 'button';
    drop.className = 'sfile__del';
    drop.innerHTML = '<svg viewBox="0 0 24 24"><use href="#i-trash"/></svg>';
    let armed = false;
    let timer = 0;

    drop.addEventListener('click', () => {
      if (armed) {
        clearTimeout(timer);
        wrap.remove();
        onDelete();
        return;
      }
      armed = true;
      drop.classList.add('is-armed');
      drop.innerHTML = '确认删除';
      clearTimeout(timer);
      timer = setTimeout(() => {
        armed = false;
        drop.classList.remove('is-armed');
        drop.innerHTML = '<svg viewBox="0 0 24 24"><use href="#i-trash"/></svg>';
      }, 2500);
    });
    wrap.append(drop);
  }

  return wrap;
}

function paintOfflineList() {
  const rows = store.get().offlineTracks;
  el.offlineList.textContent = '';

  for (const row of rows) {
    el.offlineList.append(
      makeFileRow({
        name: row.name || '未知歌曲',
        sub: [row.artist, row.levelLabel || row.level, mb(row.bytes || 0)]
          .filter(Boolean)
          .join(' · '),
        onPlay: () => {
          const list = store.get().offlineTracks;
          const at = list.findIndex((r) => String(r.id) === String(row.id));
          closeScrim(el.settingsScrim);
          playFrom(list, { name: '本机音乐', at: Math.max(0, at) });
        },
        onDelete: () => removeOffline(row),
      })
    );
  }
}

/**
 * Two tiers, each doing what it is good for. The device pulls once, directly.
 * The server fetches its own copy in parallel and is never awaited — awaiting it
 * meant the same file moved twice in series with no progress during the first
 * leg.
 */
async function runDownload(item, pinned = true, requested = null, auto = false) {
  const loud = pinned && !auto;
  const id = String(item.id);
  // Three callers, three tiers, and the choice is not interchangeable:
  //
  //   - the sweep names its own (autoOfflineQuality) — see the store comment
  //   - an automatic cache copy follows *playback* quality, because once a copy
  //     is local resolveTrack stops asking the cloud, and storing a lower tier
  //     would silently downgrade every song heard twice
  //   - a manual press uses dlQuality, which the listener chose
  //
  // None of this applies to a track already in the shared library: /api/song
  // prefers the R2 copy and ignores `level` entirely, so those come back at
  // whatever tier they were ingested at. That is the right trade — a stable url
  // that does not expire beats a tier request — but it does mean the setting
  // only governs tracks the library has never seen.
  const level = requested || (pinned ? downloadLevel() : store.get().quality);
  holdDownloadLock();

  try {
    const resolved = await api.song(id, level, undefined, store.get().resolver, undefined, {
      name: item.name,
      artist: item.artist,
      duration: Number(item.duration) || 0,
      ...(item.vip ? { vip: true } : {}),
    });

    // The resolve returns null for anything the upstream omitted — QQ leaves out
    // name and singer entirely — so it cannot be stored as-is. The list row
    // already knows those, having come from a search; the resolve only supplies
    // what it actually has. Skipping this merge is why the device library filled
    // up with 未知歌曲.
    const song = { ...item };
    for (const [k, v] of Object.entries(resolved)) {
      if (v !== null && v !== undefined && v !== '') song[k] = v;
    }

    // Deliberate downloads only. An automatic copy that also offered the track
    // to the shared library would turn a quiet evening's listening into fifty
    // rows in the owner's 待审上传 queue — nobody asked for that, and an
    // automatic action should not create work for a third party.
    if (loud && store.get().libraryAvailable && !song.fromLibrary && !id.startsWith('local:')) {
      api.libraryIngest(id, level, 0, {
        name: song.name,
        artist: song.artist,
        album: song.album,
        cover: song.cover,
        source: song.source,
      }).then((res) => {
        // A member's upload is a request. Saying so matters: the device copy
        // downloads either way, so without this the cloud badge simply never
        // appears and it looks like the upload quietly failed.
        if (res?.pending) {
          toast(`已提交到云端曲库，等待站长确认 · ${song.name}`);
          // Show it immediately rather than on the next time the panel opens.
          refreshRequests();
        } else {
          refreshCloudLibrary();
        }
      }).catch((err) => {
        console.warn('[library] ingest failed; the device copy is unaffected', err);
      });
    }

    let lastPaint = 0;
    const record = await offline.save(song, {
      quota: store.get().offlineQuota || 0,
      pinned,
      onProgress: (received, total) => {
        const entry = downloads.get(id);
        if (entry) {
          entry.received = received;
          entry.total = total;
        }
        const now = performance.now();
        if (now - lastPaint < 180) return;
        lastPaint = now;
        paintRowProgress(id);
      },
    });

    // Warm the lyric cache under the same key playback reads, so a track taken
    // offline still has words with no signal. Cheap, and it has to happen while
    // there is still a connection.
    api.lyrics(id, item ? { name: item.name, artist: item.artist } : undefined).catch(() => {});

    // Only worth asking once there is something to lose.
    offline.requestPersistence();
    // Automatic copies stay quiet. The point of them is that nobody had to
    // think about it, and a toast per track undoes exactly that — the settings
    // panel is where the total belongs.
    if (loud) {
      const freed = record.evicted?.length
        ? `，为腾空间清掉了 ${record.evicted.length} 首最久没听的`
        : '';
      toast(`已离线 · ${record.name || item.name}${record.levelLabel ? ` (${record.levelLabel})` : ''} · ${mb(record.bytes)}${freed}`);
    }
    return 'done';
  } catch (err) {
    const carried = await offline.partialSize(id).catch(() => 0);
    if (carried > 0) {
      const entry = downloads.get(id);
      if (entry) entry.received = carried;
      paintRowProgress(id);
      if (loud) toast(`${item.name} 传输中断，已保留 ${mb(carried)}，回到前台会继续`);
      return 'retry';
    }
    if (auto) autoOfflineFailed.add(id);
    if (loud) toast(`${item.name} 下载失败 · ${err.message}`, 'error');
    else console.warn('[autocache]', item.name, err.message);
    return 'failed';
  }
}

/**
 * Symmetry with downloadTrack: that writes both tiers, so this clears both. The
 * server copy is shared across devices, so removing it here removes it
 * everywhere — which is what a single-listener library should do, and why the
 * button says 文件 rather than 本机.
 */
async function removeOffline(item) {
  const s = store.get();
  // Deleting the blob revokes the object url the element is playing from, which
  // breaks the audio mid-song. Refuse rather than do that quietly.
  const activeSameSong =
    s.track &&
    (String(s.track.id) === String(item.id) ||
      (normKey(s.track) && normKey(s.track) === normKey(item)));
  if (activeSameSong && String(engine.element().src).startsWith('blob:')) {
    toast('正在播放，切歌后再删', 'error');
    return;
  }

  const matched = findOfflineMatch(item);
  const targetId = String(matched?.id ?? item.id);
  const qIdx = downloadQueue.findIndex((q) => String(q.item?.id) === String(item.id) || String(q.item?.id) === targetId);
  if (qIdx >= 0) downloadQueue.splice(qIdx, 1);
  downloads.delete(String(item.id));
  downloads.delete(targetId);

  await offline.remove(targetId);
  await refreshOfflineIds();
  paintStorage();
  toast(`已从本机删除 · ${item.name}`);
}

/* ---------------------------------- queue ----------------------------------- */

function promoteInQueue(index) {
  const s = store.get();
  if (index < 0 || index >= s.tracks.length) return;
  if (index === s.index) {
    toast('这首歌正在播放');
    return;
  }
  const targetSlot = s.index >= 0 ? s.index + 1 : 0;
  if (index === targetSlot) {
    toast(`${s.tracks[index].name} 已经是下一首`);
    return;
  }
  const nextTracks = [...s.tracks];
  const [picked] = nextTracks.splice(index, 1);
  let newCurIdx = s.index;
  if (index < s.index) newCurIdx -= 1;
  const insertAt = newCurIdx >= 0 ? newCurIdx + 1 : 0;
  nextTracks.splice(insertAt, 0, picked);
  store.set({ tracks: nextTracks, index: newCurIdx });
  saveSession();
  queueList.render(true);
  paintContext();
  toast(`已提至下一首播放 · ${picked.name}`);
}

const queueList = new TrackList({
  scroller: $('queueScroller'),
  sizer: $('queueSizer'),
  items: () => store.get().tracks,
  currentIndex: () => store.get().index,
  progress: () => downloads,
  onPrewarm: (item) => engine.prewarmTrack?.(item),
  onActivate: (_item, index) => {
    engine.playIndex(index).catch((err) => toast(friendlyPlaybackError(err.message), 'error'));
  },
  actions: (item, index) => [
    {
      icon: 'heart',
      label: isFav(item) ? '取消收藏' : '收藏',
      on: isFav(item),
      run: toggleFav,
    },
    {
      icon: 'close',
      label: '移除',
      run: (_i, idx) => removeAt(idx ?? index),
    },
    {
      icon: 'more',
      label: '更多操作',
      run: (i, idx, btn) => openRowMenu(i, idx ?? index, btn, { context: 'queue' }),
    },
  ],
});

function removeAt(index) {
  const s = store.get();
  const wasCurrent = index === s.index;
  const wasPlaying = s.playing;
  const tracks = s.tracks.filter((_, i) => i !== index);
  let nextIdx = s.index;
  if (index < s.index) nextIdx -= 1;
  else if (wasCurrent) nextIdx = Math.min(index, tracks.length - 1);

  if (!tracks.length) {
    engine.stop?.();
    store.set({
      tracks: [],
      index: -1,
      track: null,
      playing: false,
      elapsed: 0,
      duration: 0,
      lyrics: [],
      lyricIndex: -1,
    });
    saveSession();
    queueList.render(true);
    paintContext();
    if (wasPlaying && s.upNext.length) engine.next();
    return;
  }

  store.set({ tracks, index: nextIdx });
  saveSession();
  queueList.render(true);
  paintContext();
  if (wasCurrent && nextIdx >= 0) {
    if (wasPlaying) {
      engine.playIndex(nextIdx).catch((err) => toast(friendlyPlaybackError(err.message), 'error'));
    } else {
      store.set({ track: tracks[nextIdx], elapsed: 0, duration: 0, lyrics: [], lyricIndex: -1 });
      saveSession();
    }
  }
}

/**
 * Start playing a list, from a position in it.
 *
 * This is the only way playback begins, and it is what makes the model
 * consistent: whatever list you touched becomes the context, so "next" means
 * the next thing in the list you were looking at. Previously a search result
 * was spliced into whatever queue happened to exist, so playing the third hit
 * for 晴天 and pressing next landed on a song searched ten minutes earlier.
 */
function playFrom(tracks, { name = '', id = null, at = 0, autoplay = true } = {}) {
  const list = [...tracks];
  // Set a preliminary track immediately so the readout shows the name while the
  // resolve is running. Without this, "Nothing on the air" flashes between the
  // old track and the new one, and if the user's eyes land during that window
  // it looks like the app forgot what it was playing.
  const preliminary = list[Math.max(0, at)] || null;
  // A track without a name shows as "." in the card header, which is worse
  // than showing nothing.
  if (preliminary && !preliminary.name) preliminary.name = '加载中…';
  store.set({
    tracks: list,
    index: preliminary ? Math.max(0, at) : -1,
    track: preliminary,
    elapsed: 0,
    duration: Number(preliminary?.duration) > 0 ? Number(preliminary.duration) : 0,
    playlistName: name,
    playlistId: id,
  });
  queueList.render(true);
  paintContext();
  if (autoplay && list.length) {
    engine.playIndex(Math.max(0, at)).catch((err) => toast(friendlyPlaybackError(err.message), 'error'));
  }
}

function loadTracks(tracks, opts = {}) {
  playFrom(tracks, opts);
  showView('queue');
}

/**
 * Play one track from a *browsing* surface — search results, a chart — without
 * throwing away a queue the listener built on purpose.
 *
 * Two surfaces had drifted into opposite behaviours for the same gesture.
 * Search called playFrom(), which replaces `tracks` outright, so tapping a
 * result destroyed a loaded playlist. Charts appended all fifty rows, which
 * preserved the queue but grew it by fifty entries nobody asked for. One
 * gesture, two costs, neither guessable from the UI.
 *
 * The rule here depends only on whether there is anything to protect:
 *
 *   - Empty queue → the browsing list becomes the context, so "next" walks
 *     down the results you are looking at. Nothing is lost; there was nothing
 *     there. This is the case the original playFrom() design was written for.
 *   - Non-empty queue → only the tapped track is inserted, immediately after
 *     the playhead. The queue survives, "next" carries on through it, and the
 *     footprint of a curious tap is exactly one row.
 *
 * Making the results *be* the context is still available, but it now has to be
 * asked for: 全部播放 / 加入队列, the same pair the 收藏 and 榜单 panels have.
 */
function playFromBrowse(list, at, name) {
  const items = [...list];
  if (!items.length) return;
  const index = Math.max(0, Math.min(at, items.length - 1));
  const s = store.get();

  if (!s.tracks.length) {
    playFrom(items, { name, at: index });
    return;
  }

  const item = items[index];
  // Already queued (by ID or by cross-chart/cross-source normalized song title + artist):
  // move the playhead to the copy that exists rather than making a duplicate row.
  const existing = s.tracks.findIndex((x) => isSameTrack(x, item));
  if (existing >= 0) {
    const prevRow = s.tracks[existing];
    if ((item.cover && !prevRow.cover) || String(prevRow.id) !== String(item.id)) {
      const nextTracks = [...s.tracks];
      nextTracks[existing] = {
        ...prevRow,
        ...item,
        cover: item.cover || prevRow.cover || '',
        album: item.album || prevRow.album || '',
        duration: item.duration || prevRow.duration || 0,
      };
      store.set({ tracks: nextTracks });
    }
    engine.playIndex(existing).catch((err) => toast(friendlyPlaybackError(err.message), 'error'));
    return;
  }

  const insertAt = s.index >= 0 ? s.index + 1 : 0;
  const tracks = [...s.tracks];
  tracks.splice(insertAt, 0, item);
  store.set({ tracks });
  queueList.render(true);
  paintContext();
  engine.playIndex(insertAt).catch((err) => toast(friendlyPlaybackError(err.message), 'error'));
}

/**
 * Append a browsing list to the queue without interrupting anything. Deduplicates
 * by both track ID and normalized song key (title + artist) so adding songs from
 * different charts or sources never creates duplicate tracks in the queue.
 */
function queueAll(list, name) {
  if (!list.length) return 0;
  const queue = store.get().tracks;
  const haveIds = new Set(queue.map((t) => normId(t.id)).filter(Boolean));
  const haveKeys = new Set(queue.map((t) => normKey(t)).filter(Boolean));
  const toAdd = [];
  for (const t of list) {
    if (!t) continue;
    const id = normId(t.id);
    const k = normKey(t);
    if ((id && haveIds.has(id)) || (k && haveKeys.has(k))) continue;
    if (id) haveIds.add(id);
    if (k) haveKeys.add(k);
    toAdd.push(t);
  }
  if (!toAdd.length) return 0;
  store.set({
    tracks: [...queue, ...toAdd],
    // Only name the context if it did not have a name — we are extending it,
    // not taking it over.
    playlistName: queue.length ? store.get().playlistName : name,
  });
  queueList.render(true);
  paintContext();
  return toAdd.length;
}

/** Queue a track to play after the current one, without disturbing the context. */
function queueNext(item) {
  const s = store.get();
  const list = s.upNext;
  if (list.some((t) => isSameTrack(t, item))) {
    toast(`${item.name} 已经在「接下来」里`);
    return;
  }
  const existingIdx = s.tracks.findIndex((t) => isSameTrack(t, item));
  if (existingIdx >= 0 && existingIdx === s.index) {
    toast(`${item.name} 正在播放`);
    return;
  }
  store.set({ upNext: [...list, item] });
  paintContext();
  toast(`接下来播放 · ${item.name}`);
}

function paintContext() {
  const s = store.get();
  el.contextLabel.textContent = s.tracks.length
    ? `接下来播放 · ${s.tracks.length} 首`
    : '队列为空';
  el.contextLabel.dataset.hasCurrent = String(s.index >= 0);
  el.contextLabel.title = s.index >= 0 ? '点击定位到当前播放歌曲' : '';
  el.contextLabel.style.cursor = s.index >= 0 ? 'pointer' : '';

  const isEmptyQueue = s.tracks.length === 0 && s.upNext.length === 0;
  el.queueEmpty.hidden = !isEmptyQueue;
  el.queueScroller.hidden = s.tracks.length === 0;

  el.upNextBox.hidden = s.upNext.length === 0;
  el.upNextCount.textContent = s.upNext.length ? String(s.upNext.length) : '';
  el.upNextList.textContent = '';

  s.upNext.forEach((item, i) => {
    const row = document.createElement('div');
    row.className = 'upnext__row';
    const name = document.createElement('span');
    name.className = 'upnext__name';
    name.style.cursor = 'pointer';
    name.title = '立即播放';
    name.textContent = item.name || '未知歌曲';
    const sub = document.createElement('span');
    sub.textContent = ` · ${item.artist || ''}`;
    name.append(sub);
    name.addEventListener('click', () => {
      const cur = store.get();
      const rest = cur.upNext.filter((_, n) => n !== i);
      const existIdx = cur.tracks.findIndex((t) => isSameTrack(t, item));
      if (existIdx >= 0) {
        store.set({ upNext: rest });
        queueList.render(true);
        paintContext();
        engine.playIndex(existIdx).catch((err) => toast(friendlyPlaybackError(err.message), 'error'));
        return;
      }
      const at = cur.index >= 0 ? cur.index + 1 : 0;
      const tracks = [...cur.tracks];
      tracks.splice(at, 0, item);
      store.set({ tracks, upNext: rest });
      queueList.render(true);
      paintContext();
      engine.playIndex(at).catch((err) => toast(friendlyPlaybackError(err.message), 'error'));
    });

    const acts = document.createElement('span');
    acts.className = 'upnext__actions';
    const favBtn = document.createElement('button');
    favBtn.type = 'button';
    const favOn = isFav(item);
    favBtn.classList.toggle('is-on', favOn);
    favBtn.setAttribute('aria-label', favOn ? '取消收藏' : '收藏');
    favBtn.setAttribute('aria-pressed', String(favOn));
    favBtn.title = favOn ? '取消收藏' : '收藏';
    favBtn.innerHTML = '<svg viewBox="0 0 24 24"><use href="#i-heart"/></svg>';
    favBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleFav(item);
      paintContext();
    });
    acts.append(favBtn);
    if (i > 0) {
      const pin = document.createElement('button');
      pin.type = 'button';
      pin.setAttribute('aria-label', '移到最前');
      pin.title = '置顶优先播放';
      pin.textContent = '↑';
      pin.addEventListener('click', (e) => {
        e.stopPropagation();
        const nextUp = [...store.get().upNext];
        const [picked] = nextUp.splice(i, 1);
        nextUp.unshift(picked);
        store.set({ upNext: nextUp });
        paintContext();
      });
      acts.append(pin);
    }

    const drop = document.createElement('button');
    drop.type = 'button';
    drop.setAttribute('aria-label', '从接下来移除');
    drop.innerHTML = '<svg viewBox="0 0 24 24"><use href="#i-close"/></svg>';
    drop.addEventListener('click', (e) => {
      e.stopPropagation();
      store.set({ upNext: store.get().upNext.filter((_, n) => n !== i) });
      paintContext();
    });
    acts.append(drop);

    row.append(name, acts);
    el.upNextList.append(row);
  });
}

/* -------------------------------- favourites -------------------------------- */

/**
 * Saved tracks, kept as metadata rather than audio — what to fetch, not the
 * bytes. Downloading them is a separate, deliberate act, which is what makes a
 * favourite cheap enough to add on impulse.
 */
const FAV_DELETED_KEY = 'vplayer:favdeleted_v2';
const FAV_DELETED_TTL_MS = 14 * 86400 * 1000;
let favDeleted = new Map();
try {
  const rawDel = JSON.parse(localStorage.getItem(FAV_DELETED_KEY) || 'null');
  const nowTs = Date.now();
  if (rawDel && typeof rawDel === 'object' && !Array.isArray(rawDel)) {
    for (const [k, ts] of Object.entries(rawDel)) {
      const n = Number(ts) || 0;
      if (n > 0 && nowTs - n < FAV_DELETED_TTL_MS) favDeleted.set(k, n);
    }
  }
} catch {}
function saveFavDeleted() {
  try {
    const nowTs = Date.now();
    const out = {};
    for (const [k, ts] of [...favDeleted.entries()].slice(-500)) {
      if (nowTs - ts < FAV_DELETED_TTL_MS) out[k] = ts;
    }
    localStorage.setItem(FAV_DELETED_KEY, JSON.stringify(out));
  } catch {}
}
function markFavDeleted(item) {
  if (!item) return;
  const ts = Date.now();
  const id = normId(item.id);
  const raw = String(item.id ?? '');
  const key = normKey(item);
  if (id) favDeleted.set(id, ts);
  if (raw) favDeleted.set(raw, ts);
  if (key) favDeleted.set(key, ts);
  saveFavDeleted();
}
function unmarkFavDeleted(item) {
  if (!item) return;
  favDeleted.delete(normId(item.id));
  favDeleted.delete(String(item.id ?? ''));
  const key = normKey(item);
  if (key) favDeleted.delete(key);
  saveFavDeleted();
}
function isFavDeleted(item, serverAddedAt = 0) {
  if (!item) return false;
  const delAt = Math.max(
    favDeleted.get(normId(item.id)) || 0,
    favDeleted.get(String(item.id ?? '')) || 0,
    (normKey(item) && favDeleted.get(normKey(item))) || 0
  );
  if (!delAt) return false;
  // Cross-device safety: if another device re-favorited the track AFTER this device deleted it,
  // respect the newer remote favorite instead of deleting it again.
  if (serverAddedAt > 0 && serverAddedAt > delAt + 1500) {
    unmarkFavDeleted(item);
    return false;
  }
  return true;
}
const isFav = (itemOrId) => {
  const favs = store.get().favorites;
  if (!favs.length) return false;
  const rawId = typeof itemOrId === 'object' && itemOrId !== null ? itemOrId.id : itemOrId;
  const id = normId(rawId);
  if (id && favs.some((f) => normId(f.id) === id)) return true;
  if (typeof itemOrId === 'object' && itemOrId !== null) {
    const key = normKey(itemOrId);
    if (key && favs.some((f) => normKey(f) === key)) return true;
  }
  return false;
};

/* --------------------------- favourite sync --------------------------- */

/**
 * Keep the cloud copy of a member's favourites in step, automatically.
 *
 * This replaces a pair of buttons — 收藏上传 and 收藏下载 — that were not a
 * coherent design:
 *
 *  - 上传 wrote the whole local list over the cloud one. A phone that had just
 *    joined, with five favourites, would silently erase the two hundred saved
 *    from a laptop. The destructive direction was one tap away and looked like
 *    a backup.
 *  - 下载 merged instead of replacing, so the two were not inverses. Removing a
 *    favourite on one device could never propagate: the next 下载 anywhere
 *    would add it straight back.
 *  - Both were manual, so the normal state of two devices was "drifted", and
 *    the only way to notice was to compare them by eye.
 *
 * What is here instead: every toggle is queued as a delta and flushed to the
 * server, which applies it and answers with the authoritative set. Removals
 * therefore propagate, nothing is ever wholesale overwritten, and the queue is
 * persisted so a toggle made offline is not lost.
 */
/**
 * Refresh whatever upload-queue list is on screen.
 *
 * A module-level hook assigned from inside bindEvents, because the painters are
 * nested there while the ingest call sites are not — and a nested `function` is
 * invisible from a sibling scope. That mistake has already shipped once in this
 * file, as four key bindings calling an `openLyrics` they could not see.
 */
let refreshRequests = () => {};

const FAV_QUEUE_KEY = 'vplayer:favqueue';
/** Coalesce a burst of taps into one request. */
const FAV_FLUSH_MS = 350;

let favQueue = { add: {}, remove: {}, removeNames: [] };
try {
  const saved = JSON.parse(localStorage.getItem(FAV_QUEUE_KEY) || 'null');
  if (saved && typeof saved === 'object') {
    favQueue = { add: saved.add || {}, remove: saved.remove || {}, removeNames: Array.isArray(saved.removeNames) ? saved.removeNames : [] };
  }
} catch {
  /* unreadable — start with an empty queue */
}

function saveFavQueue() {
  try {
    localStorage.setItem(FAV_QUEUE_KEY, JSON.stringify(favQueue));
  } catch {
    /* quota or private mode; the in-memory queue still works this session */
  }
}

const favQueueSize = () =>
  Object.keys(favQueue.add).length +
  Object.keys(favQueue.remove).length +
  (Array.isArray(favQueue.removeNames) ? favQueue.removeNames.length : 0);

/**
 * Whether this device has ever completed a sync.
 *
 * The first one has to be a merge, not a delta. A device that just signed in
 * has a local list the server has never been told about, so treating it as
 * "no changes" and adopting the server's answer would delete every favourite
 * made before signing in. Seeding the queue with the whole local list makes
 * the first sync purely additive; every one after it is a true delta.
 */
const FAV_SYNCED_KEY = 'vplayer:favsynced';
const everSynced = () => {
  try {
    return localStorage.getItem(FAV_SYNCED_KEY) === '1';
  } catch {
    return false;
  }
};
const markSynced = () => {
  try {
    localStorage.setItem(FAV_SYNCED_KEY, '1');
  } catch {
    /* nothing depends on this beyond skipping one extra merge */
  }
};

const favMap = (list) => new Map(list.map((f) => [normId(f.id) || String(f.id), f]));

/** What the queue has already accounted for. */
let favSnapshot = favMap(store.get().favorites);
/** Set while adopting the server's answer, so it is not queued straight back. */
let adoptingFavs = false;

/**
 * Queue whatever changed, derived from the store rather than from call sites.
 *
 * The first version had callers pair `store.set({ favorites })` with a
 * `queueFav(...)` call, and two of the three sites did not — 全部收藏 and
 * 曲库→收藏 both wrote the store and queued nothing. Their additions were then
 * silently deleted by the next flush, which sends an empty delta and adopts
 * whatever the server answers. Reported as "收藏的歌曲会给覆盖掉", and it was
 * exactly the failure mode of the manual buttons this replaced: a step you have
 * to remember, that loses data when you forget.
 *
 * Diffing the store makes it impossible to forget. There is one write path to
 * favourites and it is watched.
 */
store.on('favorites', () => {
  const next = favMap(store.get().favorites);
  if (adoptingFavs) {
    favSnapshot = next;
    return;
  }

  for (const [id, f] of next) {
    const prev = favSnapshot.get(id);
    const gainedMeta = Boolean(prev && ((!prev.cover && f.cover) || (!prev.album && f.album)));
    if (prev && !gainedMeta) continue;
    delete favQueue.remove[id];
    const { name, artist, album, cover, source } = f;
    favQueue.add[id] = { id, name, artist, album, cover, source };
  }
  for (const [id, oldItem] of favSnapshot.entries()) {
    if (next.has(id)) continue;
    delete favQueue.add[id];
    favQueue.remove[id] = true;
    if (oldItem?.name) {
      favQueue.removeNames = [...(favQueue.removeNames || []), { name: oldItem.name, artist: oldItem.artist || '' }].slice(-200);
    }
  }

  favSnapshot = next;
  saveFavQueue();
  scheduleFavFlush();
});

let favFlushTimer = 0;
let favFlushing = false;
const repairedFavCoverIds = new Set();

function buildCoverPools(extra = []) {
  const s = store.get();
  const byId = new Map();
  const byKey = new Map();
  const record = (t) => {
    if (!t?.cover) return;
    const nid = normId(t.id);
    if (nid && !byId.has(nid)) byId.set(nid, t);
    const nk = normKey(t);
    if (nk && !byKey.has(nk)) byKey.set(nk, t);
  };
  for (const list of [
    extra,
    [currentPlayingTrack()],
    s.tracks,
    s.favorites,
    cloudTracks,
    s.offlineTracks,
    chartTracks,
  ]) {
    if (Array.isArray(list)) list.forEach(record);
  }
  return { byId, byKey };
}

function enrichTrackFromPools(item, { byId, byKey }) {
  if (!item) return { item, changed: false };
  const nid = normId(item.id);
  const nk = normKey(item);
  const hit = (nid && byId.get(nid)) || (nk && byKey.get(nk)) || null;
  if (!hit) return { item, changed: false };
  const nextCover = item.cover || hit.cover || '';
  const nextAlbum = item.album || hit.album || '';
  const nextArtist = item.artist || hit.artist || '';
  const nextName = item.name || hit.name || '';
  if (
    nextCover === (item.cover || '') &&
    nextAlbum === (item.album || '') &&
    nextArtist === (item.artist || '') &&
    nextName === (item.name || '')
  ) {
    return { item, changed: false };
  }
  return {
    item: {
      ...item,
      ...(nextCover ? { cover: nextCover } : {}),
      ...(nextAlbum ? { album: nextAlbum } : {}),
      ...(nextArtist ? { artist: nextArtist } : {}),
      ...(nextName ? { name: nextName } : {}),
    },
    changed: true,
  };
}

function syncCoversAcrossLists({ extra = [], render = true } = {}) {
  const pools = buildCoverPools(extra);
  if (!pools.byId.size && !pools.byKey.size) return false;
  const cur = store.get();
  const mapList = (list) => {
    if (!Array.isArray(list) || !list.length) return null;
    let dirty = false;
    const out = list.map((row) => {
      const res = enrichTrackFromPools(row, pools);
      if (res.changed) dirty = true;
      return res.item;
    });
    return dirty ? out : null;
  };
  const nextTracks = mapList(cur.tracks);
  const nextFavs = mapList(cur.favorites);
  const nextCur = cur.track ? enrichTrackFromPools(cur.track, pools) : { changed: false };
  const nextOffline = mapList(cur.offlineTracks);
  const nextCloud = mapList(cloudTracks);

  if (nextCloud) cloudTracks = nextCloud;
  const patch = {
    ...(nextTracks ? { tracks: nextTracks } : {}),
    ...(nextFavs ? { favorites: nextFavs } : {}),
    ...(nextCur.changed ? { track: nextCur.item } : {}),
    ...(nextOffline ? { offlineTracks: nextOffline } : {}),
  };
  if (Object.keys(patch).length) store.set(patch);
  if (render) {
    if (nextTracks) queueList.render(true);
    if (nextFavs) favList.render(true);
    if (nextCloud) cloudList.render(true);
    if (nextOffline) offlineList.render(true);
  }
  return Boolean(Object.keys(patch).length || nextCloud);
}

function scheduleFavFlush(delay = FAV_FLUSH_MS) {
  if (!api.memberToken()) return;
  clearTimeout(favFlushTimer);
  favFlushTimer = setTimeout(() => { flushFav().catch(() => {}); }, delay);
}

/**
 * Send the queue and adopt what comes back.
 *
 * The queue is detached before the request and only cleared on success, so a
 * failure leaves it intact to retry rather than dropping the change. Anything
 * queued *during* the request is re-applied on top of the server's answer —
 * without that, a tap made while the flush was in flight would be visibly
 * undone a moment later.
 */
async function flushFav({ quiet = true } = {}) {
  if (favFlushing || !api.memberToken()) return null;

  // First sync on this device: send everything, so it merges rather than being
  // overwritten by a server list that has never heard of these.
  if (!everSynced()) {
    for (const f of store.get().favorites) {
      const { id, name, artist, album, cover, source } = f;
      favQueue.add[String(id)] = { id, name, artist, album, cover, source };
    }
  }

  const sending = favQueue;
  favQueue = { add: {}, remove: {}, removeNames: [] };
  favFlushing = true;
  try {
    const cloud = await api.patchMemberFavorites({
      add: Object.values(sending.add),
      remove: Object.keys(sending.remove),
      removeNames: sending.removeNames || [],
    });
    saveFavQueue();

    const curFavs = store.get().favorites;
    const coverPools = buildCoverPools();
    const seenKeys = new Set();
    const merged = [];
    for (const f of cloud) {
      const fid = normId(f.id) || String(f.id);
      const addedAt = Number(f.added_at) || 0;
      if (favQueue.remove[fid] || favQueue.remove[String(f.id)] || isFavDeleted(f, addedAt)) {
        favQueue.remove[String(f.id)] = true;
        if (f?.name) favQueue.removeNames.push({ name: f.name, artist: f.artist || '' });
        continue;
      }
      const fk = normKey(f) || fid;
      if (fk && seenKeys.has(fk)) continue;
      if (fk) seenKeys.add(fk);
      const rawCloudCover = f.cover || '';
      const { item: enriched } = enrichTrackFromPools(f, coverPools);
      merged.push(enriched);
      if (!rawCloudCover && enriched.cover && fid && !repairedFavCoverIds.has(fid)) {
        repairedFavCoverIds.add(fid);
        const { name, artist, album, cover, source } = enriched;
        favQueue.add[String(enriched.id || fid)] = { id: enriched.id || fid, name, artist, album, cover, source };
      }
    }
    const have = new Set(merged.map((f) => normId(f.id) || String(f.id)));
    for (const f of Object.values(favQueue.add)) {
      const fid = normId(f.id) || String(f.id);
      if (!have.has(fid)) merged.unshift(f);
    }

    if (!sameTrackSnapshotList(curFavs, merged)) {
      adoptingFavs = true;
      store.set({ favorites: merged });
      adoptingFavs = false;
      favList.render(true);
      paintFavourites();
    }
    syncCoversAcrossLists({ render: true });
    markSynced();
    if (favQueueSize()) scheduleFavFlush(1500);
    return merged;
  } catch (err) {
    // Put it back, newest wins on conflict, and try again later.
    favQueue = {
      add: { ...sending.add, ...favQueue.add },
      remove: { ...sending.remove, ...favQueue.remove },
      removeNames: [...(sending.removeNames || []), ...(favQueue.removeNames || [])].slice(-200),
    };
    saveFavQueue();
    if (!quiet) toast(err.message, 'error');
    return null;
  } finally {
    favFlushing = false;
  }
}

function toggleFav(item) {
  if (!item) return;
  const list = store.get().favorites;
  const id = normId(item.id);
  const key = normKey(item);
  let at = id ? list.findIndex((f) => normId(f.id) === id) : -1;
  if (at < 0 && key) {
    at = list.findIndex((f) => normKey(f) === key);
  }

  if (at >= 0) {
    const target = list[at] || item;
    markFavDeleted(target);
    markFavDeleted(item);
    store.set({
      favorites: list.filter((f, i) => i !== at && normId(f.id) !== id && (!key || normKey(f) !== key)),
    });
    toast(`已取消收藏 · ${item.name}`);
  } else {
    unmarkFavDeleted(item);
    const { name, artist, album, cover, source } = item;
    store.set({ favorites: [{ id: id || item.id, name, artist, album, cover, source }, ...list] });
    toast(`已收藏 · ${item.name}`);
  }
  // If the favourites list *is* what is playing, keep manual queue edits intact:
  // removing a favourite removes only that track from the queue; adding a
  // favourite prepends it only if it isn't already queued.
  if (store.get().playlistName === '收藏') {
    const curQueue = store.get().tracks;
    const current = curQueue[store.get().index];
    if (at >= 0) {
      const filteredQueue = curQueue.filter((t) => normId(t.id) !== id && (!key || normKey(t) !== key));
      const curAt = current ? filteredQueue.findIndex((t) => normId(t.id) === normId(current.id)) : -1;
      store.set({ tracks: filteredQueue, index: curAt });
    } else if (!curQueue.some((t) => normId(t.id) === id)) {
      const { name, artist, album, cover, source } = item;
      const nextQueue = [{ id: id || item.id, name, artist, album, cover, source }, ...curQueue];
      const curAt = current ? nextQueue.findIndex((t) => normId(t.id) === normId(current.id)) : -1;
      store.set({ tracks: nextQueue, index: curAt });
    }
    saveSession();
    paintContext();
  }

  queueList.render(true);
  searchList.render(true);
  favList.render(true);
  offlineList.render(true);
  cloudList.render(true);
  if (chartTracks.length) chartList.render(true);
  paintFavourites();
}

let libFilterQuery = '';
const filterTrackItems = (items) => {
  if (!libFilterQuery || !Array.isArray(items)) return items || [];
  const q = libFilterQuery.toLowerCase();
  return items.filter(
    (t) =>
      String(t.name || '').toLowerCase().includes(q) ||
      String(t.artist || '').toLowerCase().includes(q) ||
      String(t.album || '').toLowerCase().includes(q)
  );
};

const currentIdIndex = (items) => {
  const cur = currentPlayingTrack();
  if (!cur?.id || !Array.isArray(items)) return -1;
  return items.findIndex((t) => isSameTrack(t, cur));
};

const favList = new TrackList({
  scroller: $('favScroller'),
  sizer: $('favSizer'),
  items: () => filterTrackItems(store.get().favorites),
  currentIndex: () => currentIdIndex(filterTrackItems(store.get().favorites)),
  progress: () => downloads,
  onPrewarm: (item) => engine.prewarmTrack?.(item),
  onActivate: (item) => {
    const all = store.get().favorites;
    const at = all.findIndex((t) => String(t.id) === String(item.id));
    playFrom(all, { name: '收藏', at: Math.max(0, at) });
  },
  actions: (item) => {
    const cached = Boolean(findOfflineMatch(item));
    const s = store.get();
    const key = normKey(item);
    const inCloud =
      s.libraryIds.has(String(item.id)) ||
      s.libraryIds.has(normId(item.id)) ||
      Boolean(key && cloudTracks.some((t) => normKey(t) === key));
    return [
      cached
        ? { icon: 'cached', label: '已存本机，再点删除本机缓存', on: true, confirm: true, run: removeOffline }
        : inCloud
          ? { icon: 'cloud', label: '已在云端曲库 · 点击下载到本机', on: true, run: enqueueDownload }
          : null,
      { icon: 'heart', label: '取消收藏', on: true, run: toggleFav },
      {
        icon: 'more',
        label: '更多操作',
        run: (i, idx, btn) => openRowMenu(i, idx, btn, { context: 'fav' }),
      },
    ].filter(Boolean);
  },
});

function paintFavourites() {
  const rows = store.get().favorites;
  el.favCount.textContent = rows.length ? String(rows.length) : '';
  el.favIngestBtn.hidden = false;
  paintNowFav();
  paintVoyageLog();
  showLibrarySection();
}

/** Queue every favourite that is not already on the device. */
function downloadAllFavourites() {
  const pending = store.get().favorites.filter((f) => !findOfflineMatch(f));
  if (!pending.length) {
    toast('收藏都已在本机');
    return;
  }
  toast(`开始下载 ${pending.length} 首未离线收藏`);
  pending.forEach((item) => enqueueDownload(item));
}

/* ---------------------------- automatic offline ---------------------------- */

/**
 * Whether this looks like a connection worth spending freely on.
 *
 * `null` means the browser will not say. That is not an edge case — Safari has
 * no Network Information API at all, so on iOS this is always null, and a
 * 'wifi' setting there would be a switch that silently never fires. The callers
 * treat null as "don't", and the panel says so, which is why 'always' exists as
 * a separate choice rather than being the obvious default.
 */
function onWifi() {
  const c = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
  if (!c) return null;
  // An explicit data-saver request outranks everything else here.
  if (c.saveData) return false;
  if (c.type) return c.type === 'wifi' || c.type === 'ethernet';
  return null;
}

/** Does a policy of 'off' | 'wifi' | 'always' allow spending bytes right now? */
function autoAllowed(setting) {
  if (setting === 'always') return true;
  if (setting !== 'wifi') return false;
  return onWifi() === true;
}

/**
 * Keep 收藏 and the queue on the device.
 *
 * Cheap in the way auto-caching is not: one transfer per track, through the
 * ordinary download path, and aimed at the tracks somebody has already said
 * they want again. Spending bytes on a song in 收藏 is a bet that has already
 * been won; spending them on everything played is a bet on every song.
 *
 * Deliberately capped per pass. Two hundred favourites is eight hundred
 * megabytes, and starting all of it the moment the app opens is how a
 * background feature becomes the foreground problem — the queue drains one at a
 * time anyway, so the rest simply comes on the next pass.
 */
const AUTO_OFFLINE_PER_PASS = 12;

function sweepAutoOffline() {
  const s = store.get();
  if (!offline.available()) return;
  if (!autoAllowed(s.autoOffline)) return;
  if (el.loginGate && !el.loginGate.hidden) return;
  if ((s.libraryAvailable || api.memberToken()) && !cloudLibraryInitialLoaded) return;
  if (draining || downloadQueue.length) return;

  const seen = new Set();
  const cloudKeySet = new Set(cloudTracks.map((t) => normKey(t)).filter(Boolean));
  const wanted = [];
  const queue = Array.isArray(s.tracks) ? s.tracks : [];
  const saved = Array.isArray(s.favorites) ? s.favorites : [];
  for (const item of [...queue, ...saved]) {
    if (!item?.id) continue;
    const id = String(item.id);
    const nId = normId(id);
    const key = normKey(item);
    if (
      seen.has(id) ||
      (nId && seen.has(nId)) ||
      (key && seen.has(key)) ||
      findOfflineMatch(item) ||
      s.libraryIds.has(id) ||
      (nId && s.libraryIds.has(nId)) ||
      (key && cloudKeySet.has(key)) ||
      downloads.has(id) ||
      autoOfflineFailed.has(id) ||
      id.startsWith('local:')
    ) {
      continue;
    }
    seen.add(id);
    if (nId) seen.add(nId);
    if (key) seen.add(key);
    wanted.push(item);
    if (wanted.length >= AUTO_OFFLINE_PER_PASS) break;
  }
  for (const item of wanted) {
    enqueueDownload(item, { pinned: true, level: store.get().autoOfflineQuality, auto: true });
  }
}

/**
 * Keep whatever got listened to. Off unless someone turned it on.
 *
 * Fires from the engine's 60% mark, and everything about the cost is in the
 * store's comment on `autoCache`. The one thing worth repeating here: these
 * copies are unpinned, so they are the first thing eviction takes, which is
 * what makes sharing one ceiling with deliberate downloads survivable.
 */
function cacheListened(track) {
  const s = store.get();
  if (!offline.available()) return;
  if (!autoAllowed(s.autoCache)) return;
  if (!track?.id) return;
  if (findOfflineMatch(track)) return;
  enqueueDownload(track, { pinned: false, auto: true });
}

/* --------------------------------- library ---------------------------------- */

/**
 * Everything held on this device, browsable without searching for it again.
 * Downloads were being stored correctly and then had nowhere to be seen: a
 * track only showed as offline if it happened to still be in the queue, so
 * every launch looked like the library was empty.
 */
const offlineList = new TrackList({
  scroller: $('offlineScroller'),
  sizer: $('offlineSizer'),
  items: () => filterTrackItems(store.get().offlineTracks),
  currentIndex: () => currentIdIndex(filterTrackItems(store.get().offlineTracks)),
  progress: () => downloads,
  onActivate: (item) => {
    const all = store.get().offlineTracks;
    const at = all.findIndex((t) => String(t.id) === String(item.id));
    playFrom(all, { name: '本机音乐', at: Math.max(0, at) });
  },
  actions: (item) => [
    { icon: 'heart', label: isFav(item) ? '取消收藏' : '收藏', on: isFav(item), run: toggleFav },
    { icon: 'plus', label: '下一首播', run: queueNext },
    {
      icon: 'more',
      label: '更多操作',
      run: (i, idx, btn) => openRowMenu(i, idx, btn, { context: 'offline' }),
    },
  ],
});

let cloudTracks = [];
let cloudLoading = false;
let cloudLibraryInitialLoaded = false;

const cloudList = new TrackList({
  scroller: $('cloudScroller'),
  sizer: $('cloudSizer'),
  items: () => filterTrackItems(cloudTracks),
  currentIndex: () => currentIdIndex(filterTrackItems(cloudTracks)),
  progress: () => downloads,
  onActivate: (item) => {
    const at = cloudTracks.findIndex((t) => String(t.id) === String(item.id));
    playFrom(cloudTracks, { name: '云端曲库', at: Math.max(0, at) });
  },
  actions: (item) => [
    { icon: 'heart', label: isFav(item) ? '取消收藏' : '收藏', on: isFav(item), run: toggleFav },
    { icon: 'plus', label: '下一首播', run: queueNext },
    {
      icon: 'more',
      label: '更多操作',
      run: (i, idx, btn) => openRowMenu(i, idx, btn, { context: 'cloud' }),
    },
  ],
});

function adoptCloudLibrary(lib) {
  cloudLibraryInitialLoaded = true;
  if (!lib || !Array.isArray(lib.tracks)) return;
  const favById = new Map(store.get().favorites.map((f) => [String(f.id), f]));
  cloudTracks = lib.tracks.map((t) => {
    const local = favById.get(String(t.id));
    return {
      id: t.id,
      name: t.name || local?.name || '未知歌曲',
      artist: t.artist || local?.artist || '',
      album: t.album || local?.album || '',
      cover: t.cover || local?.cover || '',
      source: t.source || local?.source || '',
      level: t.level,
      bytes: t.bytes,
      created_at: t.created_at,
    };
  });
  const pools = buildCoverPools(cloudTracks);
  const fillMissingCover = (list) => {
    let dirty = false;
    const out = (list || []).map((item) => {
      const res = enrichTrackFromPools(item, pools);
      if (res.changed) dirty = true;
      return res.item;
    });
    return dirty ? out : null;
  };
  const nextLibraryIds = new Set(lib.tracks.map((t) => String(t.id)));
  const cur = store.get();
  const nextTracks = fillMissingCover(cur.tracks);
  const nextFavs = fillMissingCover(cur.favorites);
  const nextCurRes = cur.track ? enrichTrackFromPools(cur.track, pools) : { changed: false };
  const nextCurTrack = nextCurRes.changed ? nextCurRes.item : null;
  const nextCloud = fillMissingCover(cloudTracks);
  if (nextCloud) cloudTracks = nextCloud;
  if (!cur.libraryAvailable || !sameStringSet(cur.libraryIds, nextLibraryIds) || nextTracks || nextFavs || nextCurTrack) {
    store.set({
      libraryAvailable: true,
      libraryIds: nextLibraryIds,
      ...(nextTracks ? { tracks: nextTracks } : {}),
      ...(nextFavs ? { favorites: nextFavs } : {}),
      ...(nextCurTrack ? { track: nextCurTrack } : {}),
    });
    if (nextTracks) queueList.render(true);
    if (nextFavs) favList.render(true);
  }
  el.cloudCount.textContent = cloudTracks.length ? String(cloudTracks.length) : '';
  paintLibraryNews(lib.tracks);
  cloudList.render(true);
  if (librarySection === 'cloud') {
    el.cloudScroller.hidden = cloudTracks.length === 0;
    el.cloudEmpty.hidden = cloudTracks.length > 0;
  }
}

async function refreshCloudLibrary() {
  if (cloudLoading) return cloudTracks;
  cloudLoading = true;
  try {
    const lib = await api.library();
    adoptCloudLibrary(lib);
    return cloudTracks;
  } catch {
    return cloudTracks;
  } finally {
    cloudLibraryInitialLoaded = true;
    cloudLoading = false;
  }
}

async function restoreCloudToFavorites() {
  try {
    const lib = await api.library();
    adoptCloudLibrary(lib);
    if (!lib.tracks.length) {
      toast('云端曲库为空');
      return;
    }
    const favs = store.get().favorites;
    const existing = new Set(favs.map((f) => String(f.id)));
    const byId = new Map(favs.map((f) => [String(f.id), f]));
    const toAdd = lib.tracks
      .filter((t) => !existing.has(String(t.id)))
      .map((t) => {
        const local = byId.get(String(t.id));
        return {
          id: t.id,
          name: t.name || local?.name || '',
          artist: t.artist || local?.artist || '',
          album: t.album || local?.album || '',
          cover: t.cover || local?.cover || '',
          source: t.source || local?.source || '',
        };
      });
    if (!toAdd.length) {
      toast('云端歌曲都已在收藏');
      return;
    }
    store.set({ favorites: [...toAdd, ...favs] });
    favList.render(true);
    paintFavourites();
    toast(`已恢复 ${toAdd.length} 首到收藏`);
  } catch (err) {
    toast(err.message, 'error');
  }
}

/**
 * Which library pane is showing. Kept here rather than read back off the DOM,
 * because visibility having two owners is what put both lists on screen at
 * once: the section switcher hid the device list, and then any refresh of the
 * device list unhid it again on its own authority.
 */
let librarySection = 'fav';

function updateEmptyBlock(elBlock, isFilteredEmpty, defaultTitle, defaultSub) {
  if (!elBlock || elBlock.__missing) return;
  elBlock.textContent = '';
  const strong = document.createElement('strong');
  strong.textContent = isFilteredEmpty ? `没有匹配「${libFilterQuery}」的歌曲` : defaultTitle;
  elBlock.append(strong, document.createTextNode(isFilteredEmpty ? '换个筛选词，或点击右侧清除筛选' : defaultSub));
}

function showLibrarySection(which) {
  if (which) librarySection = which;
  const s = store.get();
  const on = (name) => librarySection === name;

  const favItems = filterTrackItems(s.favorites);
  const offlineItems = filterTrackItems(s.offlineTracks);
  const cloudItems = filterTrackItems(cloudTracks);

  el.favTools.hidden = !on('fav');
  el.favScroller.hidden = !on('fav') || favItems.length === 0;
  el.favEmpty.hidden = !on('fav') || favItems.length > 0;
  if (on('fav') && favItems.length === 0) {
    updateEmptyBlock(el.favEmpty, s.favorites.length > 0 && Boolean(libFilterQuery), '还没有收藏', '在搜索或队列里点心形收藏');
  }

  el.offlineTools.hidden = !on('offline');
  el.offlineScroller.hidden = !on('offline') || offlineItems.length === 0;
  el.offlineEmpty.hidden = !on('offline') || offlineItems.length > 0;
  if (on('offline') && offlineItems.length === 0) {
    updateEmptyBlock(el.offlineEmpty, s.offlineTracks.length > 0 && Boolean(libFilterQuery), '本机暂无音乐', '下载队列歌曲，或导入本地文件');
  }

  el.cloudTools.hidden = !on('cloud');
  el.cloudScroller.hidden = !on('cloud') || cloudItems.length === 0;
  el.cloudEmpty.hidden = !on('cloud') || cloudItems.length > 0;
  if (on('cloud') && cloudItems.length === 0) {
    updateEmptyBlock(
      el.cloudEmpty,
      cloudTracks.length > 0 && Boolean(libFilterQuery),
      cloudLoading ? '正在同步云端曲库…' : '云端曲库暂无歌曲',
      cloudLoading ? '请稍候' : '在收藏里点「存云端」或在设置中上传'
    );
  }

  el.libPick
    .querySelectorAll('button')
    .forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.lib === librarySection)));

  if (on('fav')) favList.render(true);
  if (on('offline')) offlineList.render(true);
  if (on('cloud')) {
    markLibrarySeen();
    cloudList.render(true);
    refreshCloudLibrary().then(() => {
      if (librarySection === 'cloud') {
        const items = filterTrackItems(cloudTracks);
        el.cloudScroller.hidden = items.length === 0;
        el.cloudEmpty.hidden = items.length > 0;
        if (items.length === 0) {
          updateEmptyBlock(
            el.cloudEmpty,
            cloudTracks.length > 0 && Boolean(libFilterQuery),
            '云端曲库暂无歌曲',
            '在收藏里点「存云端」或在设置中上传'
          );
        }
      }
    });
  }
}

/**
 * Files already on the device. Anything DRM-wrapped — KuGou's .kgm and .kgma,
 * NetEase's .ncm — is encrypted and will not decode; those need exporting to a
 * plain format from the app that downloaded them first.
 */
async function importFiles(fileList) {
  const files = [...fileList];
  if (!files.length) return;

  let added = 0;
  for (const file of files) {
    if (/\.(kgm|kgma|vpr|ncm|qmc\w*|mflac|mgg)$/i.test(file.name)) {
      toast(`${file.name} 是加密格式，需要先在原应用里导出为 MP3 或 FLAC`, 'error');
      continue;
    }
    try {
      const record = await offline.importFile(file, { quota: store.get().offlineQuota || 0 });
      added += 1;
      toast(`已导入 ${record.name} · ${mb(record.bytes)}`);
    } catch (err) {
      toast(`${file.name} · ${err.message}`, 'error');
    }
  }

  if (added) {
    offline.requestPersistence();
    await refreshOfflineIds();
    paintStorage();
  }
}

/* --------------------------------- search ----------------------------------- */

const searchList = new TrackList({
  scroller: $('searchScroller'),
  sizer: $('searchSizer'),
  items: () => store.get().results,
  currentIndex: () => currentIdIndex(store.get().results),
  progress: () => downloads,
  onPrewarm: (item) => engine.prewarmTrack?.(item),
  onActivate: (item, index) => {
    playFromBrowse(store.get().results, index, `搜索 · ${lastQuery || store.get().source}`);
  },
  actions: (item) => [
    { icon: 'heart', label: isFav(item) ? '取消收藏' : '收藏', on: isFav(item), run: toggleFav },
    { icon: 'plus', label: '下一首播', run: queueNext },
    {
      icon: 'more',
      label: '更多操作',
      run: (i, idx, btn) => openRowMenu(i, idx, btn, { context: 'search' }),
    },
  ],
});

let searchAbort = null;
let lastQuery = '';
const SEARCH_PAGE_SIZE = 30;
let searchOffset = 0;
let searchHasMore = false;
let searchLoadingMore = false;

/* --------------------------------- charts ---------------------------------- */

/**
 * Charts give the app a way in that doesn't require already knowing what you
 * want. Everything else here starts from a search box or a list you built
 * yourself; this is the one surface where music arrives unasked.
 */
let chartTracks = [];
let chartList = null;
let chartName = '';
let chartsLoaded = false;
/**
 * Tracks per chart id, so flicking back to one already seen is free.
 *
 * Only non-empty results go in. Writing before checking meant one flaky
 * response pinned a chart to "empty" for the rest of the session, and because
 * a cache hit skips the fetch entirely, no amount of clicking got it back.
 */
const chartCache = new Map();
/**
 * Every chart request gets a number. A response whose number is stale lost a
 * race — the reader has clicked something else since — and rendering it would
 * put one chart's tracks under another chart's name.
 */
let chartSeq = 0;
/** The in-flight chart request, so a new click cancels the old one. */
let chartAbort = null;
/** What to re-attempt when the network comes back, or when 重试 is pressed. */
let chartPending = null;

/**
 * Append the current chart to the queue and start playing one of its tracks.
 *
 * Charts are a browsing surface: you open one to sample what's around, not to
 * commit to it. Replacing the queue — which is what playFrom does, and what the
 * favourites list is right to do — meant that dipping into a chart threw away a
 * queue you had built deliberately. So here playback is additive: tracks not
 * already queued are appended, and the playhead moves to the one you asked for.
 */
function playFromChart(at = 0) {
  if (!chartTracks.length) return;
  const queue = store.get().tracks;
  const haveIds = new Set(queue.map((t) => normId(t.id)).filter(Boolean));
  const haveKeys = new Set(queue.map((t) => normKey(t)).filter(Boolean));
  const toAdd = [];
  for (const t of chartTracks) {
    if (!t) continue;
    const id = normId(t.id);
    const k = normKey(t);
    if ((id && haveIds.has(id)) || (k && haveKeys.has(k))) continue;
    if (id) haveIds.add(id);
    if (k) haveKeys.add(k);
    toAdd.push(t);
  }
  const merged = toAdd.length ? [...queue, ...toAdd] : queue;

  // Where the requested track ended up in the merged queue — it may already
  // have been there (by ID or by cross-chart title+artist), in which case we jump to the existing copy.
  const wantedItem = chartTracks[Math.max(0, Math.min(at, chartTracks.length - 1))];
  const index = merged.findIndex((t) => isSameTrack(t, wantedItem));

  store.set({
    tracks: merged,
    playlistName: queue.length ? store.get().playlistName : (chartName ? `榜单 · ${chartName}` : '榜单'),
  });
  queueList.render(true);
  paintContext();
  if (index >= 0) engine.playIndex(index).catch((err) => toast(friendlyPlaybackError(err.message), 'error'));
}

chartList = new TrackList({
  scroller: $('chartScroller'),
  sizer: $('chartSizer'),
  items: () => chartTracks,
  currentIndex: () => currentIdIndex(chartTracks),
  progress: () => downloads,
  showRank: true,
  onPrewarm: (item) => engine.prewarmTrack?.(item),
  onActivate: (item, index) => {
    playFromBrowse(chartTracks, index, chartName ? `榜单 · ${chartName}` : '榜单');
  },
  actions: (item) => [
    { icon: 'heart', label: isFav(item) ? '取消收藏' : '收藏', on: isFav(item), run: toggleFav },
    { icon: 'plus', label: '下一首播', run: queueNext },
    {
      icon: 'more',
      label: '更多操作',
      run: (i, idx, btn) => openRowMenu(i, idx, btn, { context: 'chart' }),
    },
  ],
});

let chartsLoading = false;
let chartPlatformFilter = 'all';

function applyChartPlatformFilter(plat = 'all', { autoSelect = true } = {}) {
  chartPlatformFilter = plat || 'all';
  if (el.chartPlatformPick) {
    el.chartPlatformPick.querySelectorAll('button[data-plat]').forEach((b) => {
      const on = b.dataset.plat === chartPlatformFilter;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-selected', String(on));
    });
  }
  const strip = $('chartStrip');
  if (!strip) return;
  const visible = [];
  strip.querySelectorAll('.chartstrip__item').forEach((btn) => {
    const show = chartPlatformFilter === 'all' || btn.dataset.plat === chartPlatformFilter;
    btn.hidden = !show;
    if (show) visible.push(btn);
  });
  strip.hidden = visible.length <= 1;
  if (autoSelect && visible.length) {
    const curSelected = visible.find((b) => b.getAttribute('aria-selected') === 'true');
    if (!curSelected) {
      const target = visible[0];
      const title = target.querySelector('.chartstrip__name')?.textContent || '';
      selectChart(target.dataset.chartId, title);
    }
    if (chartPlatformFilter === 'all' && strip.scrollLeft) {
      strip.scrollLeft = 0;
    } else if (curSelected && typeof curSelected.scrollIntoView === 'function') {
      curSelected.scrollIntoView({ behavior: 'smooth', inline: 'nearest', block: 'nearest' });
    }
  } else {
    strip.scrollLeft = 0;
  }
  const cs = $('chartScroller');
  if (cs) cs.scrollTop = 0;
}

/**
 * The charts panel's one state line.
 *
 * Written through textContent rather than innerHTML: the retry button is a real
 * element that has to survive every state change, and an innerHTML assignment
 * would delete it. `retry` is a thunk, so the button always re-attempts the
 * thing that just failed rather than whatever failed first.
 */
function setChartNote(title, detail, retry = null) {
  $('chartEmpty').hidden = false;
  $('chartScroller').hidden = true;
  $('chartEmptyTitle').textContent = title;
  $('chartEmptyNote').textContent = detail || '';
  chartPending = retry;
  $('chartRetryBtn').hidden = !retry;
}

/**
 * What to tell someone whose chart didn't arrive.
 *
 * "这个榜单是空的" was being shown for three different situations, only one of
 * which was emptiness. Offline is a fact worth stating — it tells the reader
 * the app is fine and the tunnel isn't — and it's the one case where waiting is
 * genuinely the right move, because the `online` listener will pick it up.
 */
function chartFailureNote(err) {
  if (!navigator.onLine) return ['当前离线', '恢复网络后会自动重新载入'];
  if (/超时/.test(err?.message || '')) return ['网络太慢，没能取到', '信号好一点再试'];
  // A standing refusal, not a hiccup. Saying "稍后再试" under a button that
  // will fail again for the next several minutes is the kind of advice that
  // teaches people to stop trusting the message.
  if (err?.retryable === false) return ['网易云限流了', err.message || '这是按 IP 的风控，过几分钟会自动解除'];
  return ['榜单没能加载', err?.message || '稍后再试'];
}

const FALLBACK_CHART_TRACKS = [
  { id: '569200213', source: '163', name: '消愁', artist: '毛不易', album: '平凡的一天', duration: 261, h: 225, cover: 'https://p1.music.126.net/vmCcDvD1H04e9gm97xsCqg==/109951163350929740.jpg' },
  { id: '65766', source: '163', name: '富士山下', artist: '陈奕迅', album: 'What\'s Going On…?', duration: 259, h: 195, cover: 'https://p1.music.126.net/oSMs7RzJFx0TgWCqRC8XjA==/109951171844247587.jpg' },
  { id: '233931', source: '163', name: '泡沫', artist: 'G.E.M.邓紫棋', album: 'Xposed', duration: 259, h: 340, cover: 'https://p2.music.126.net/3XEICRFzQPrHPUMD0xm1Jw==/109951163069323980.jpg' },
  { id: '1293886117', source: '163', name: '年少有为', artist: '李荣浩', album: '耳朵', duration: 279, h: 275, cover: 'https://p1.music.126.net/tt8xwK-ASC2iqXNUXYKoDQ==/109951163606377163.jpg' },
];

function applyBuiltInChart() {
  chartsLoaded = true;
  const strip = $('chartStrip');
  strip.textContent = '';
  strip.hidden = true;
  const pools = buildCoverPools();
  chartTracks = FALLBACK_CHART_TRACKS.map((t) => enrichTrackFromPools(t, pools).item);
  chartName = '本周热播';
  $('chartEmpty').hidden = true;
  $('chartScroller').hidden = false;
  chartPending = null;
  $('chartTools').hidden = false;
  el.chartTitleLabel.textContent = '本周热播';
  if (el.chartPlatformPick) el.chartPlatformPick.hidden = true;
  syncCoversAcrossLists({ extra: chartTracks, render: false });
  chartList.render(true);
}

async function loadCharts({ force = false } = {}) {
  if ((chartsLoaded && !force) || chartsLoading) return;
  chartsLoading = true;
  setChartNote('载入中…', '正在取榜单');
  try {
    const list = await api.charts({
      onRetry: (n) => setChartNote('载入中…', `网络不太好，第 ${n + 1} 次尝试`),
    });
    if (!list.length) {
      applyBuiltInChart();
      return;
    }
    chartsLoaded = true;
    if (el.chartPlatformPick) el.chartPlatformPick.hidden = list.length <= 1;

    const strip = $('chartStrip');
    strip.textContent = '';
    strip.hidden = list.length <= 1;
    for (const c of list) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'chartstrip__item';
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-selected', 'false');
      btn.dataset.chartId = c.id;
      btn.dataset.plat = String(c.id).startsWith('qq:') ? 'qq' : String(c.id).startsWith('kg:') ? 'kg' : '163';

      const art = document.createElement('img');
      art.className = 'chartstrip__art';
      art.loading = 'lazy';
      art.alt = '';
      if (c.cover) art.src = api.coverUrl(c.cover, 184);

      const name = document.createElement('span');
      name.className = 'chartstrip__name';
      name.textContent = c.name;

      const freq = document.createElement('span');
      freq.className = 'chartstrip__freq';
      freq.textContent = c.updateFrequency || '';

      btn.append(art, name, freq);
      btn.addEventListener('click', () => selectChart(c.id, c.name));
      strip.append(btn);
    }

    applyChartPlatformFilter(chartPlatformFilter, { autoSelect: true });
  } catch (err) {
    applyBuiltInChart();
    console.warn('[charts]', err);
  } finally {
    chartsLoading = false;
  }
}

async function selectChart(id, name, { force = false } = {}) {
  const strip = $('chartStrip');
  strip.querySelectorAll('.chartstrip__item').forEach((b) => {
    b.setAttribute('aria-selected', String(b.dataset.chartId === String(id)));
  });

  // Claim this slot before anything awaits. Any response still in flight from a
  // previous click is now stale and will drop itself on the way back.
  const seq = ++chartSeq;
  chartAbort?.abort();
  chartAbort = new AbortController();
  const { signal } = chartAbort;

  chartName = name || '';
  setChartNote('载入中…', '正在取当日热歌');
  $('chartTools').hidden = true;

  try {
    let data = force ? null : chartCache.get(String(id));
    if (!data) {
      data = await api.chart(id, {
        signal,
        onRetry: (n) => {
          if (seq === chartSeq) setChartNote('载入中…', `网络不太好，第 ${n + 1} 次尝试`);
        },
      });
    }
    if (seq !== chartSeq) return;

    // Only a chart with something in it earns a cache entry. An empty one is
    // either genuinely empty — cheap to re-ask — or a symptom, and remembering
    // a symptom is how this became permanent.
    if (data.tracks.length) chartCache.set(String(id), data);

    const pools = buildCoverPools();
    chartTracks = data.tracks.map((t) => enrichTrackFromPools(t, pools).item);
    chartName = data.name || chartName;
    syncCoversAcrossLists({ extra: chartTracks, render: false });
    if (!chartTracks.length) {
      // Reachable now only when the upstream really does return a chart with
      // no tracks: the Function answers 502 for every failure that used to
      // land here, so this no longer doubles as an error message.
      setChartNote('这个榜单是空的', '换一个试试', () => selectChart(id, name, { force: true }));
      chartList.render(true);
      return;
    }
    $('chartEmpty').hidden = true;
    $('chartScroller').hidden = false;
    chartPending = null;
    $('chartTools').hidden = false;
    el.chartTitleLabel.textContent = chartName || '本周热播';
    chartList.render(true);
    $('chartScroller').scrollTop = 0;
    engine.prewarmTracks?.(chartTracks, 5);
  } catch (err) {
    // Superseded by a newer click: that request owns the panel now, and an
    // abort we caused ourselves is not news.
    if (seq !== chartSeq) return;
    const [title, detail] = chartFailureNote(err);
    setChartNote(title, detail, () => selectChart(id, name, { force: true }));
    console.warn('[charts]', err);
  }
}

/**
 * Coming out of a tunnel should look like the app fixing itself.
 *
 * Nothing here listened for `online`, so a failure taken in a dead spot stayed
 * on screen until the reader thought to leave the panel and come back — and
 * even that did nothing, because `chartsLoaded` and the chart cache both said
 * the work was already done.
 */
function bindChartRecovery() {
  // "Nothing happened" was a fair description even when it worked: pressing
  // 重试 fired a request that failed the same way in under a second, and the
  // panel ended up on the identical screen it started from. A control has to
  // acknowledge the press even when the answer is the same answer.
  $('chartRetryBtn').addEventListener('click', async () => {
    const again = chartPending;
    const btn = $('chartRetryBtn');
    if (!again || btn.disabled) return;
    btn.disabled = true;
    btn.textContent = '重试中…';
    try {
      await again();
    } finally {
      btn.disabled = false;
      btn.textContent = '重试';
    }
  });

  window.addEventListener('online', () => {
    if (store.get().view !== 'charts') return;
    if (chartPending) chartPending();
    else if (!chartsLoaded) loadCharts({ force: true });
  });

  window.addEventListener('offline', () => {
    if (store.get().view !== 'charts') return;
    // Only rewrite a note that is already an error. A rendered chart stays
    // rendered — it is still perfectly readable with no signal.
    if (!chartPending || chartTracks.length) return;
    const again = chartPending;
    setChartNote('当前离线', '恢复网络后会自动重新载入', again);
  });
}


/**
 * Results keyed by source + query. Switching between NETEASE/QQ/KUGOU on the
 * same query costs at most one upstream call per source, and switching back is
 * free — the upstream is quota-metered, so re-billing for a tab click is not
 * acceptable. Bounded so a long session can't grow it without limit.
 */
const searchCache = new Map();
const CACHE_LIMIT = 40;
const CACHE_TTL = 5 * 60 * 1000;

const cacheKey = (source, query, resolver = store.get().resolver) =>
  `v3:${resolver || 'auto'}:${source}\u0000${query}`;

function readCache(source, query, resolver = store.get().resolver) {
  const hit = searchCache.get(cacheKey(source, query, resolver));
  if (!hit) return null;
  // Entries expire rather than offering a "force refresh" control: staying
  // fresh matters less than not re-billing a metered API for a tab click, and
  // a bounded staleness window gets both without adding a button.
  if (Date.now() - hit.at > CACHE_TTL) {
    searchCache.delete(cacheKey(source, query, resolver));
    return null;
  }
  return hit.items;
}

function writeCache(source, query, items, resolver = store.get().resolver) {
  if (searchCache.size >= CACHE_LIMIT) {
    searchCache.delete(searchCache.keys().next().value);
  }
  searchCache.set(cacheKey(source, query, resolver), { items, at: Date.now() });
}

const SOURCE_LABEL = { 163: '网易云', qq: 'QQ 音乐', kg: '酷狗' };
const SEARCH_HISTORY_KEY = 'vplayer:searchHistory';
const SEARCH_HISTORY_LIMIT = 10;

function readSearchHistory() {
  try {
    const raw = JSON.parse(localStorage.getItem(SEARCH_HISTORY_KEY) || '[]');
    return Array.isArray(raw) ? raw.filter((x) => typeof x === 'string' && x.trim()) : [];
  } catch {
    return [];
  }
}

function cleanSearchPaste(raw) {
  let text = String(raw || '').trim();
  if (!text) return '';
  if (/^(\d{5,}|qq:.+|kg:.+)$/.test(text)) return text;
  // Strip common music-app share wrappers like "分享周杰伦的单曲《晴天》https://..."
  const quoted = text.match(/分享\s*([^的\n《》]{1,24})\s*的单曲\s*[《「“]([^》」”]+)[》」”]/);
  if (quoted) return `${quoted[2].trim()} ${quoted[1].trim()}`;
  const songOnly = text.match(/[《「]([^》」]+)[》」]/);
  if (songOnly && /https?:\/\//i.test(text)) return songOnly[1].trim();
  text = text.replace(/https?:\/\/\S+/gi, ' ');
  text = text.replace(/^\s*(?:\d{1,3}[.、)\]]\s*|[•·*]\s+)/, '');
  text = text.replace(/\s+/g, ' ').trim();
  return text;
}

function recordSearchHistory(query) {
  const q = String(query || '').trim();
  if (!q || /^(\d{5,}|qq:.+|kg:.+)$/.test(q)) return;
  const qLow = q.toLowerCase();
  const next = [q, ...readSearchHistory().filter((x) => x.toLowerCase() !== qLow)].slice(0, SEARCH_HISTORY_LIMIT);
  try {
    localStorage.setItem(SEARCH_HISTORY_KEY, JSON.stringify(next));
  } catch {}
  paintSearchHistory();
}

function removeSearchHistoryItem(term) {
  const low = String(term || '').toLowerCase();
  const next = readSearchHistory().filter((x) => x.toLowerCase() !== low);
  try {
    if (next.length) localStorage.setItem(SEARCH_HISTORY_KEY, JSON.stringify(next));
    else localStorage.removeItem(SEARCH_HISTORY_KEY);
  } catch {}
  paintSearchHistory();
}

function clearSearchHistory() {
  try {
    localStorage.removeItem(SEARCH_HISTORY_KEY);
  } catch {}
  paintSearchHistory();
}

function paintSearchHistory() {
  const items = readSearchHistory();
  const hasResults = store.get().results.length > 0;
  if (!items.length || hasResults) {
    el.searchHistory.hidden = true;
    el.searchHistory.textContent = '';
    return;
  }
  el.searchHistory.hidden = false;
  el.searchHistory.textContent = '';
  for (const term of items) {
    const wrap = document.createElement('span');
    wrap.className = 'search-history__chip-wrap';
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'search-history__chip';
    chip.textContent = term;
    chip.addEventListener('click', () => {
      el.searchInput.value = term;
      el.searchClearBtn.hidden = false;
      runSearch();
    });
    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'search-history__del';
    del.setAttribute('aria-label', `删除历史 ${term}`);
    del.textContent = '×';
    del.addEventListener('click', (e) => {
      e.stopPropagation();
      removeSearchHistoryItem(term);
    });
    wrap.append(chip, del);
    el.searchHistory.append(wrap);
  }
  const clearBtn = document.createElement('button');
  clearBtn.type = 'button';
  clearBtn.className = 'search-history__clear';
  clearBtn.textContent = '清空历史';
  clearBtn.addEventListener('click', clearSearchHistory);
  el.searchHistory.append(clearBtn);
}

/** The 全部播放 / 加入队列 pair only makes sense when there are rows. */
function paintSearchTools() {
  $('searchTools').hidden = store.get().results.length === 0;
  paintSearchHistory();
}

/** Inline state for the results panel. Passing null clears it. */
function setSearchNote(title, detail) {
  const scroller = $('searchScroller');
  if (!title) {
    el.searchNote.hidden = true;
    if (scroller) scroller.hidden = false;
    return;
  }
  el.searchNote.textContent = '';
  const strong = document.createElement('strong');
  strong.textContent = title;
  el.searchNote.append(strong);
  if (detail) el.searchNote.append(document.createTextNode(detail));
  el.searchNote.hidden = false;
  if (scroller) scroller.hidden = true;
}

function syncSearchMoreBar() {
  if (!el.searchMoreBar) return;
  const items = store.get().results || [];
  el.searchMoreBar.hidden = !items.length || !searchHasMore;
  if (el.searchLoadMoreBtn && !searchLoadingMore) {
    el.searchLoadMoreBtn.disabled = false;
    el.searchLoadMoreBtn.textContent = '加载更多结果';
  }
}

function resetSearchScroll({ settle = true } = {}) {
  const scroller = $('searchScroller');
  if (!scroller) return;
  // Interrupt iOS -webkit-overflow-scrolling inertia so scrollTop = 0 sticks reliably.
  const prevOverflow = scroller.style.overflowY;
  scroller.style.overflowY = 'hidden';
  scroller.scrollTop = 0;
  void scroller.offsetHeight;
  scroller.style.overflowY = prevOverflow;
  scroller.scrollTop = 0;
  if (settle && typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(() => {
      scroller.scrollTop = 0;
      searchList.render(true);
    });
  }
}

async function runSearch() {
  const query = cleanSearchPaste(el.searchInput.value);
  if (!query) return;
  if (query !== el.searchInput.value.trim()) {
    el.searchInput.value = query;
    el.searchClearBtn.hidden = false;
  }
  el.searchInput.blur?.();

  lastQuery = query;
  recordSearchHistory(query);
  const source = store.get().source;
  const resolver = store.get().resolver;
  searchAbort?.abort();
  searchOffset = 0;
  searchHasMore = false;
  searchLoadingMore = false;
  el.searchBtn.textContent = '搜';

  const cached = readCache(source, query, resolver);
  if (cached) {
    searchOffset = cached.length;
    searchHasMore = cached.length >= SEARCH_PAGE_SIZE;
    setSearchNote(null);
    store.set({ results: cached, searching: false });
    resetSearchScroll({ settle: false });
    searchList.render(true);
    paintSearchTools();
    syncSearchMoreBar();
    resetSearchScroll({ settle: true });
    return;
  }

  // A bare id is a direct request to play, not a search.
  if (/^(\d{5,}|qq:.+|kg:.+)$/.test(query)) {
    syncSearchMoreBar();
    const item = { id: query, name: `曲目 ${query}`, artist: '解析中…', cover: '' };
    store.set({ tracks: [...store.get().tracks, item] });
    const index = store.get().tracks.length - 1;
    queueList.render(true);
    paintContext();
    engine.playIndex(index).catch((err) => toast(friendlyPlaybackError(err.message), 'error'));
    if (isNarrow()) raisePanel(false);
    return;
  }

  searchAbort?.abort();
  searchAbort = new AbortController();
  store.set({ searching: true });
  syncSearchMoreBar();
  el.searchBtn.textContent = '…';

  try {
    const items = await api.search(query, source, searchAbort.signal, resolver, {
      offset: 0,
      limit: SEARCH_PAGE_SIZE,
    });
    // An empty result isn't cached: upstreams here go through transient
    // outages, and a 5 minute sticky "no results" would outlast most of them.
    if (items.length) writeCache(source, query, items, resolver);
    searchOffset = items.length;
    searchHasMore = items.length >= SEARCH_PAGE_SIZE;
    store.set({ results: items, searching: false });
    resetSearchScroll({ settle: false });
    searchList.render(true);
    paintSearchTools();
    syncSearchMoreBar();
    resetSearchScroll({ settle: true });
    engine.prewarmTracks?.(items, 5);
    setSearchNote(items.length ? null : `${SOURCE_LABEL[source]}没有匹配的结果`, items.length ? '' : '换个关键词或音源试试');
  } catch (err) {
    if (err.name === 'AbortError') return;
    searchHasMore = false;
    store.set({ searching: false, results: [] });
    resetSearchScroll({ settle: false });
    searchList.render(true);
    paintSearchTools();
    syncSearchMoreBar();
    // Leaving the previous source's rows on screen under a different tab is
    // worse than showing nothing — it reads as though this source answered.
    const breaker = /熔断|503|连续失败/.test(err.message);
    setSearchNote(
      breaker ? `${SOURCE_LABEL[source]}上游正在恢复` : `${SOURCE_LABEL[source]}搜索失败`,
      breaker ? '这一路暂时不可用，过一会儿再试，或者换个音源' : err.message
    );
  } finally {
    el.searchBtn.textContent = '搜';
  }
}

async function loadMoreSearch() {
  if (searchLoadingMore || !lastQuery || !searchHasMore) return;
  const source = store.get().source;
  const resolver = store.get().resolver;
  searchLoadingMore = true;
  if (el.searchLoadMoreBtn) {
    el.searchLoadMoreBtn.disabled = true;
    el.searchLoadMoreBtn.textContent = '正在加载更多…';
  }
  try {
    const more = await api.search(lastQuery, source, searchAbort?.signal, resolver, {
      offset: searchOffset,
      limit: SEARCH_PAGE_SIZE,
    });
    const prev = store.get().results || [];
    const seen = new Set(prev.map((x) => normId(x.id)));
    const added = more.filter((x) => x?.id && !seen.has(normId(x.id)));
    searchOffset += more.length;
    searchHasMore = more.length >= SEARCH_PAGE_SIZE && added.length > 0;
    searchLoadingMore = false;
    syncSearchMoreBar();
    if (added.length) {
      const merged = [...prev, ...added];
      writeCache(source, lastQuery, merged, resolver);
      store.set({ results: merged });
      searchList.render(true);
      paintSearchTools();
      engine.prewarmTracks?.(added, 3);
    } else {
      toast('已显示全部搜索结果');
    }
  } catch (err) {
    if (err.name !== 'AbortError') toast(`加载更多失败：${err.message}`, 'error');
  } finally {
    searchLoadingMore = false;
    syncSearchMoreBar();
  }
}

/* --------------------------- playlist ingestion ----------------------------- */

async function loadPlaylistFromInput() {
  const raw = el.playlistInput.value.trim();
  const id = api.extractPlaylistId(raw);
  if (!id) {
    toast('无法识别 ID，可粘贴分享链接', 'error');
    return;
  }

  el.loadPlaylistBtn.disabled = true;
  el.loadPlaylistBtn.textContent = '…';
  try {
    const pl = await api.playlist(id, {
      onFresh: (fresh) => {
        if (String(store.get().playlistId || '') !== String(id)) return;
        store.set({ tracks: fresh.tracks });
        queueList.render(true);
        toast('歌单已更新');
      },
    });
    loadTracks(pl.tracks, { name: pl.name, id: pl.id });
    el.playlistInput.value = '';
    el.queueImportBar.hidden = true;
    el.queueImportToggle.setAttribute('aria-expanded', 'false');
    toast(`${pl.name} · ${pl.tracks.length} 首`);
  } catch (err) {
    toast(err.message, 'error');
  } finally {
    el.loadPlaylistBtn.disabled = false;
    el.loadPlaylistBtn.textContent = '载入';
  }
}

async function ingestFile(file) {
  if (!file) return;
  try {
    const parsed = api.normalizeImport(await file.text());
    loadTracks(parsed.tracks, { name: parsed.name });
    if (el.batchImportScrim?.classList.contains('is-open')) closeScrim(el.batchImportScrim);
    closeScrim(el.settingsScrim);
    toast(`${parsed.name} · ${parsed.tracks.length} 首`);
  } catch (err) {
    toast(err.message, 'error');
  }
}

/* --------------------------------- shuffle ---------------------------------- */

function shuffleQueue() {
  const s = store.get();
  if (s.tracks.length < 2) return;

  const current = s.tracks[s.index] ?? null;
  const rest = s.tracks.filter((_, i) => i !== s.index);
  for (let i = rest.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [rest[i], rest[j]] = [rest[j], rest[i]];
  }
  // The playing track stays put at the top so the shuffle doesn't interrupt it.
  const tracks = current ? [current, ...rest] : rest;
  store.set({ tracks, index: current ? 0 : -1 });
  queueList.render(true);
  queueList.scrollTo(0, 'auto');
  toast('队列已打乱');
}

/* --------------------------------- settings --------------------------------- */

/**
 * Both ladders render as one row of chips with a single line describing the
 * current choice, rather than a stack of tall option rows. Eight full-width
 * rows, twice, was most of the settings sheet — and picking a tier is a
 * one-dimensional choice, which is what a chip row is for.
 */
/**
 * Chip rows for the ladders that still live in settings.
 */
function buildQualityPicker({ host, note, options, current, onPick }) {
  host.textContent = '';
  for (const opt of options) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = opt.name;
    btn.dataset.level = opt.level;
    btn.setAttribute('aria-pressed', String(opt.level === current()));
    btn.addEventListener('click', () => {
      onPick(opt);
      host.querySelectorAll('button').forEach((b) =>
        b.setAttribute('aria-pressed', String(b.dataset.level === opt.level))
      );
      note.textContent = opt.note;
    });
    host.append(btn);
  }
  note.textContent = options.find((o) => o.level === current())?.note || '';
}

/**
 * Playback quality is chosen on the badge that reports it, not inside a settings
 * sheet. The badge already says "bft 12 · 飓风"; making it the control removes a
 * whole section from settings and puts the choice where the information is.
 */
function buildQualityPop() {
  el.qualityPop.textContent = '';
  for (const opt of api.QUALITY) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.role = 'option';
    btn.dataset.level = opt.level;

    const force = document.createElement('span');
    force.className = 'gauge';
    force.textContent = opt.subName || (opt.bft == null ? '自适应' : `风级 ${opt.bft}`);
    const label = document.createElement('span');
    label.textContent = opt.name;
    const note = document.createElement('small');
    note.textContent = opt.note;
    label.append(note);

    btn.append(force, label);
    btn.addEventListener('click', () => {
      closeQualityPop();
      selectQuality(opt.level);
    });
    el.qualityPop.append(btn);
  }
}

function openQualityPop() {
  // On a phone the popover must not open below the viewport.
  buildQualityPop();
  const current = store.get().quality;
  el.qualityPop.querySelectorAll('button').forEach((b) =>
    b.setAttribute('aria-selected', String(b.dataset.level === current))
  );
  el.qualityPop.hidden = false;
  el.qualityChip.setAttribute('aria-expanded', 'true');
}

let lastAudibleVol = 1;
function paintVolume() {
  const vol = Math.max(0, Math.min(1, Number(store.get().volume ?? 1)));
  if (vol > 0.01) lastAudibleVol = vol;
  const pct = Math.round(vol * 100);
  const iconRef = pct === 0 ? '#i-volume-x' : '#i-volume';
  if (el.volBtnIcon) el.volBtnIcon.setAttribute('href', iconRef);
  if (el.volPopIcon) el.volPopIcon.setAttribute('href', iconRef);
  if (el.volRange && Number(el.volRange.value) !== pct) el.volRange.value = String(pct);
  if (el.volVal) el.volVal.textContent = `${pct}%`;
  if (el.volBtn) el.volBtn.classList.toggle('is-on', pct === 0);
}

function openVolPop() {
  if (!el.qualityPop.hidden) closeQualityPop();
  paintVolume();
  el.volPop.hidden = false;
  el.volBtn.setAttribute('aria-expanded', 'true');
}

function closeVolPop() {
  el.volPop.hidden = true;
  el.volBtn.setAttribute('aria-expanded', 'false');
}

function closeQualityPop() {
  el.qualityPop.hidden = true;
  el.qualityChip.setAttribute('aria-expanded', 'false');
}


/**
 * The download ladder, with what a four-minute track actually costs at each
 * tier. Storage is the whole point of this setting, so the number belongs next
 * to the choice rather than in documentation.
 */

async function selectQuality(level) {
  const s = store.get();
  if (level === s.quality) return;
  store.set({ quality: level });

  // Re-resolve the current track at the new level, keeping the playhead.
  if (s.track && s.index >= 0) {
    const at = store.get().elapsed;
    const wasPlaying = s.playing;
    try {
      await engine.playIndex(s.index, { autoplay: wasPlaying });
      if (at > 0.5) engine.seek(at);
      toast(`已切到 ${api.labelOf(level)}`);
    } catch (err) {
      toast(err.message, 'error');
    }
  }
  paintReadout();
}

/* ----------------------------------- scrims --------------------------------- */

function openScrim(scrim) {
  scrim.classList.add('is-open');
  syncMainStageLanyardActivity();
  scrim.querySelector('input, button')?.focus?.({ preventScroll: true });
}
let stopSettingsPoll = () => {};
let activeLanyard = null;
let currentAuthRole = 'guest';
let currentMemberName = '';
let siteRequiresAuth = false;
let gateShownForAuth = false;
let swUpdatePending = false;
let swUpdateVer = '';
let dockInstance = null;
function destroyPostcardLanyard() {
  if (activeLanyard) {
    try { activeLanyard.destroy(); } catch {}
    activeLanyard = null;
  }
}

function closeScrim(scrim) {
  scrim.classList.remove('is-open');
  if (scrim === el.settingsScrim) stopSettingsPoll();
  if (scrim === el.postcardScrim) destroyPostcardLanyard();
  syncMainStageLanyardActivity();
}

/* ------------------------------- panel gesture ------------------------------ */

/**
 * On narrow screens the panel is dragged up from the bottom edge. Threshold is
 * distance-or-velocity so a quick flick works as well as a slow pull.
 */
/*
 * There was a drag-to-dismiss here, and before that a drag-to-open. Neither
 * belongs on a card that opens in the middle: it is a modal, and modals close by
 * their scrim, their close button, or Escape. Removing the gesture removed the
 * handle it needed, which was the last piece of sheet furniture left over from
 * the design this replaced.
 */

/* --------------------------------- gestures --------------------------------- */

/*
 * There was a swipe here to open the panel. It is gone: the rail is four
 * always-visible buttons doing the same job, and once the panel started coming
 * in from the right that swipe shared an axis with the hub's change-track swipe
 * on the surface immediately next to it. A gesture that duplicates a visible
 * control and collides with its neighbour is not worth the ambiguity.
 *
 * What remains: swipe the cover to change track (dial.js). The panel is a modal
 * card now and closes by its scrim, its close button, or Escape.
 */

/* -------------------------------- keyboard ---------------------------------- */

/* ------------------------------ lyrics overlay ------------------------------ */

/**
 * Module scope, not bindEvents() scope.
 *
 * These lived inside bindEvents() as nested declarations while bindKeys() —
 * a sibling top-level function — called them from four places. A nested
 * `function` is scoped to the body it is written in, so those calls resolved
 * against nothing: pressing `l`, or `1`/`2`/`3`, or Escape with the overlay
 * open, threw `ReferenceError: closeLyrics is not defined` and the keystroke
 * did nothing at all. `node --check` cannot see this — the syntax is fine and
 * the failure is a scope resolution at call time.
 */
function openLyrics() {
  if (isNarrow() && el.panel.classList.contains('is-up')) raisePanel(false);
  const t = currentPlayingTrack();
  el.lyricOverlay.classList.add('is-open');
  el.lyricOverlay.setAttribute('aria-hidden', 'false');
  syncRailCurrent();
  syncMainStageLanyardActivity();
  document.body.style.overflow = 'hidden';
  // Set the cover as backdrop — even without a cover the bg is --ink.
  el.lyricInfo.textContent = t ? `${t.name} · ${t.artist}` : '';

  lyrics.sync();
  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(() => lyrics.sync());
  }

  // If lyrics haven't loaded yet (empty cache from a previous bug), retry.
  if (t && !store.get().lyrics.length) {
    api.lyrics(t.id, { name: t.name, artist: t.artist }).then((lines) => {
      if (lines.length) store.set({ lyrics: lines });
    }).catch(() => {});
  }
}

function closeLyrics() {
  lyrics.stop?.();
  el.lyricOverlay.classList.remove('is-open');
  el.lyricOverlay.setAttribute('aria-hidden', 'true');
  syncRailCurrent();
  syncMainStageLanyardActivity();
  if (!el.panel.classList.contains('is-up')) {
    document.body.style.overflow = '';
  }
}

function bindKeys() {
  document.querySelectorAll('.scroller').forEach((sc) => {
    sc.addEventListener('scroll', closeRowMenu, { passive: true });
  });
  store.on(['view'], () => closeRowMenu());
  document.addEventListener('keydown', (e) => {
    if (e.target.matches('input, textarea')) {
      if (e.key === 'Escape') e.target.blur();
      return;
    }
    if (e.metaKey || e.ctrlKey || e.altKey) return;

    // A focused button already responds to Space and Enter. Letting the
    // shortcut through as well toggled playback twice after any mouse click on
    // the transport.
    if ((e.key === ' ' || e.key === 'Enter') && e.target.closest?.('button, [role="button"]')) return;

    switch (e.key) {
      case ' ':
        e.preventDefault();
        engine.toggle();
        break;
      case 'j':
        engine.next();
        break;
      case 'k':
        engine.prev();
        break;
      case 'm':
        cycleMode();
        break;
      case '=':
      case '+':
        nudgeVolume(0.05);
        break;
      case '-':
      case '_':
        nudgeVolume(-0.05);
        break;
      case '/':
        e.preventDefault();
        showView('search');
        raisePanel(true);
        document.documentElement.classList.add('kb-open'); el.searchInput.focus?.({ preventScroll: true });
        break;
      case 'Escape': {
        if (!el.volPop.hidden) {
          closeVolPop();
          break;
        }
        if (!el.qualityPop.hidden) {
          closeQualityPop();
          break;
        }
        if (el.postcardScrim.classList.contains('is-open')) {
          closeScrim(el.postcardScrim);
          break;
        }
        if (el.lyricOverlay.classList.contains('is-open')) {
          closeLyrics();
          break;
        }
        // One layer at a time. Closing a dialog and collapsing the sheet on the
        // same press meant losing two things when you meant to lose one.
        const openScrimEl = [
          $('verScrim'),
          $('ingestScrim'),
          el.batchImportScrim,
          el.settingsScrim,
        ].find((x) => x?.classList?.contains('is-open'));
        if (openScrimEl) closeScrim(openScrimEl);
        else raisePanel(false);
        break;
      }
      case 'l':
        if (el.lyricOverlay.classList.contains('is-open')) closeLyrics();
        else openLyrics();
        break;
      default:
        if (/^[1-4]$/.test(e.key)) {
          closeLyrics();
          showView(VIEWS[Number(e.key) - 1]);
          raisePanel(true);
        }
    }
  });
}

/**
 * Volume has no chrome of its own — it rides the dial. Scrolling over the dial
 * or pressing +/- adjusts it, and the readout borrows the toast rather than
 * adding a slider that would compete with the pointer for attention.
 */
function nudgeVolume(delta) {
  engine.setVolume(store.get().volume + delta);
  const pct = Math.round(store.get().volume * 100);
  toast(`音量 ${pct}%`);
}

function cycleMode() {
  const order = ['sequence', 'random', 'single'];
  const next = order[(order.indexOf(store.get().mode) + 1) % order.length];
  store.set({ mode: next });
  toast({ sequence: '顺序播放', random: '随机播放', single: '单曲循环' }[next]);
}

/* ---------------------------------- session --------------------------------- */

const SESSION_KEY = 'vplayer:session';
let sessionReady = false;
let sessionSaveTimer = 0;

function scheduleSaveSession(delayMs = 800) {
  if (!sessionReady) return;
  clearTimeout(sessionSaveTimer);
  sessionSaveTimer = setTimeout(() => {
    sessionSaveTimer = 0;
    saveSession();
  }, delayMs);
}

function saveSession() {
  clearTimeout(sessionSaveTimer);
  sessionSaveTimer = 0;
  const s = store.get();
  try {
    if (!s.tracks.length && !s.upNext.length) {
      localStorage.setItem(
        SESSION_KEY,
        JSON.stringify({
          name: '',
          id: null,
          index: -1,
          elapsed: 0,
          upNext: [],
          tracks: [],
          cleared: true,
        })
      );
      return;
    }
    const sliceStart = s.index >= 800 ? Math.max(0, s.index - 400) : 0;
    const slicedTracks = s.tracks.slice(sliceStart, sliceStart + 800);
    const savedIndex = s.index >= 0 ? s.index - sliceStart : -1;
    localStorage.setItem(
      SESSION_KEY,
      JSON.stringify({
        name: s.playlistName,
        id: s.playlistId,
        index: savedIndex,
        elapsed: Math.floor(s.elapsed),
        upNext: s.upNext.slice(0, 50),
        // Cap the stored queue around the playhead so a huge playlist keeps the active track.
        tracks: slicedTracks,
      })
    );
  } catch {
    /* quota — the session is a convenience */
  }
}

function hydrateSessionSync() {
  let saved = null;
  try {
    saved = JSON.parse(localStorage.getItem(SESSION_KEY) || 'null');
  } catch {
    saved = null;
  }
  if (saved?.cleared && !saved?.tracks?.length) {
    return { status: 'cleared', saved: null, index: -1, elapsed: 0, restoredId: '' };
  }
  if (!saved?.tracks?.length) {
    return { status: 'empty', saved: null, index: -1, elapsed: 0, restoredId: '' };
  }
  if (saved.name === '本机音乐' && (saved.index == null || saved.index < 0)) {
    return { status: 'empty', saved: null, index: -1, elapsed: 0, restoredId: '' };
  }

  const normalizedTracks = saved.tracks.map((x) => {
    const id = String(x?.id ?? '').replace(/^(163|wy)_/, '');
    return x && id !== String(x.id) ? { ...x, id } : x;
  });
  const index = Math.max(0, Math.min(saved.index ?? 0, normalizedTracks.length - 1));
  const current = normalizedTracks[index] || null;
  store.set({
    // Same `163_` normalisation the favourites list gets on read: a session
    // saved while a chart was playing carries the prefixed ids too.
    tracks: normalizedTracks,
    playlistName: saved.name || '',
    playlistId: saved.id || null,
    upNext: Array.isArray(saved.upNext) ? saved.upNext : [],
    index,
    track: current,
    duration: Number(current?.duration) || 0,
  });
  queueList.render(true);
  paintContext();
  paintReadout();
  syncCoversAcrossLists({ render: true });
  return {
    status: 'session',
    saved,
    index,
    elapsed: Number(saved.elapsed) || 0,
    restoredId: String(current?.id ?? ''),
  };
}

async function resolveRestoredSessionAudio({ index = -1, elapsed = 0, restoredId = '' } = {}) {
  if (index < 0) return;
  try {
    await engine.playIndex(index, { autoplay: false });
    // If the user already tapped a song while session restore was resolving,
    // never pause or seek over their active playback!
    if (store.get().playing || (restoredId && String(store.get().track?.id ?? '') !== restoredId)) {
      return;
    }
    const audioEl = engine.element();
    if (!audioEl.paused) audioEl.pause();
    const at = Number(elapsed) || 0;
    if (at > 3) {
      const applyRestoredSeek = () => {
        if (restoredId && String(store.get().track?.id ?? '') !== restoredId) return;
        if (Number.isFinite(audioEl.duration) && audioEl.duration > 0 && at < audioEl.duration * 0.95) {
          engine.seek(at);
        }
      };
      if (Number.isFinite(audioEl.duration) && audioEl.duration > 0) {
        applyRestoredSeek();
      } else {
        audioEl.addEventListener('loadedmetadata', applyRestoredSeek, { once: true });
      }
    }
  } catch {
    /* the track may have expired upstream */
  }
}

async function restoreSession({ resolveAudio = true } = {}) {
  const hydrated = hydrateSessionSync();
  if (hydrated.status === 'cleared') return 'cleared';
  if (hydrated.status !== 'session') return false;
  if (resolveAudio) {
    await resolveRestoredSessionAudio(hydrated);
  }
  return true;
}

/* ------------------------------------ boot ---------------------------------- */


/* ---------------- F1–F4: Postcard, Ambience, Sonic Drift, Voyage Log ---------------- */

const VOYAGE_KEY = 'vplayer:voyageLog';
const DRIFT_KEY = 'vplayer:sonicDrift';
const AMBIENCE_KEY = 'vplayer:ambience';

function readVoyageLog() {
  try {
    const raw = JSON.parse(localStorage.getItem(VOYAGE_KEY) || 'null');
    if (raw && typeof raw === 'object') {
      return {
        seconds: Number(raw.seconds) || 0,
        tracks: Number(raw.tracks) || 0,
        artists: raw.artists && typeof raw.artists === 'object' ? raw.artists : {},
      };
    }
  } catch {}
  return { seconds: 0, tracks: 0, artists: {} };
}

function recordVoyageTrack(track) {
  if (!track) return;
  const log = readVoyageLog();
  const dur = Math.max(60, Math.min(900, Math.round(store.get().duration || 210)));
  log.seconds += dur;
  log.tracks += 1;
  const primary = String(track.artist || '').split(/[\/、,&，]/)[0].trim();
  if (primary && primary !== '解析中…') {
    log.artists[primary] = (log.artists[primary] || 0) + 1;
  }
  try {
    localStorage.setItem(VOYAGE_KEY, JSON.stringify(log));
  } catch {}
  paintVoyageLog();
}

function paintVoyageLog() {
  if (!el.voyageLog || el.voyageLog.__missing) return;
  const log = readVoyageLog();
  const mins = Math.max(0, Math.round(log.seconds / 60));
  const favTotal = store.get().favorites.length;
  el.voyageLog.textContent = '';
  const left = document.createElement('span');
  left.textContent = `航程 ${mins} 分钟 · 听过 ${log.tracks} 首 · 红心 ${favTotal} 首`;
  el.voyageLog.append(left);
}

/* ---- F2: Independent Web Audio Ambience Generator (Waves / Rain / Vinyl) ---- */
let ambCtx = null;
let ambGain = null;
let ambTimer = 0;
let ambMode = 'off';
try {
  ambMode = localStorage.getItem(AMBIENCE_KEY) || 'off';
} catch {}

function ensureAmbienceGraph(mode) {
  if (mode === 'off') {
    if (ambCtx) {
      ambCtx.close().catch(() => {});
      ambCtx = null;
      ambGain = null;
    }
    clearInterval(ambTimer);
    ambTimer = 0;
    return;
  }
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return;
  if (ambCtx) {
    ambCtx.close().catch(() => {});
    ambCtx = null;
    ambGain = null;
  }
  clearInterval(ambTimer);

  try {
    ambCtx = new Ctx();
    const sr = ambCtx.sampleRate;
    const len = sr * 4;
    const buf = ambCtx.createBuffer(1, len, sr);
    const data = buf.getChannelData(0);
    let lastOut = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      // Pink/brownish noise base
      lastOut = (lastOut + 0.035 * white) / 1.035;
      if (mode === 'vinyl' && Math.random() < 0.0012) {
        data[i] = lastOut * 1.4 + (Math.random() * 0.55 - 0.27);
      } else {
        data[i] = lastOut * 2.8;
      }
    }
    const src = ambCtx.createBufferSource();
    src.buffer = buf;
    src.loop = true;

    const filter = ambCtx.createBiquadFilter();
    if (mode === 'waves') {
      filter.type = 'lowpass';
      filter.frequency.value = 320;
    } else if (mode === 'rain') {
      filter.type = 'bandpass';
      filter.frequency.value = 1150;
      filter.Q.value = 0.7;
    } else {
      filter.type = 'bandpass';
      filter.frequency.value = 1600;
      filter.Q.value = 0.5;
    }

    ambGain = ambCtx.createGain();
    const baseVol = mode === 'waves' ? 0.08 : mode === 'rain' ? 0.065 : 0.05;
    ambGain.gain.value = store.get().playing ? baseVol : 0.0001;

    src.connect(filter);
    filter.connect(ambGain);
    ambGain.connect(ambCtx.destination);
    src.start();

    if (mode === 'waves') {
      let phase = 0;
      ambTimer = setInterval(() => {
        if (!ambCtx || !ambGain || !store.get().playing) return;
        phase += 0.35;
        const swell = 0.045 + (Math.sin(phase) + 1) * 0.032;
        filter.frequency.setTargetAtTime(220 + (Math.sin(phase) + 1) * 160, ambCtx.currentTime, 0.4);
        ambGain.gain.setTargetAtTime(swell, ambCtx.currentTime, 0.4);
      }, 450);
    }
  } catch {
    /* Web Audio unavailable */
  }
}

let ambSuspendTimer = 0;
function syncAmbienceWithPlayback(playing) {
  if (!ambCtx || !ambGain || ambMode === 'off') return;
  try {
    clearTimeout(ambSuspendTimer);
    if (playing) {
      if (ambCtx.state === 'suspended') ambCtx.resume().catch(() => {});
      const target = ambMode === 'waves' ? 0.075 : ambMode === 'rain' ? 0.06 : 0.045;
      ambGain.gain.setTargetAtTime(target, ambCtx.currentTime, 0.35);
    } else {
      ambGain.gain.setTargetAtTime(0.0001, ambCtx.currentTime, 0.2);
      // Suspend Web Audio after fade-out so iOS yields headphones to WeChat voice/calls.
      ambSuspendTimer = setTimeout(() => {
        if (!store.get().playing && ambCtx?.state === 'running') {
          ambCtx.suspend?.().catch(() => {});
        }
      }, 450);
    }
  } catch {}
}

function setAmbience(mode) {
  ambMode = mode || 'off';
  try {
    localStorage.setItem(AMBIENCE_KEY, ambMode);
  } catch {}
  if (el.ambiencePick) {
    el.ambiencePick.querySelectorAll('button[data-ambience]').forEach((b) => {
      b.setAttribute('aria-pressed', String(b.dataset.ambience === ambMode));
    });
  }
  const labels = {
    off: '独立音频发生器合成微弱背景氛围，不经过主播放器，不影响 iOS 锁屏。',
    waves: '已开启「海浪」潮汐律动氛围层（随播放自动呼吸起伏）。',
    rain: '已开启「甲板细雨」白噪音氛围层（随音乐轻柔伴奏）。',
    vinyl: '已开启「黑胶暖噪」复古电台底噪层。',
  };
  if (el.ambienceNote) el.ambienceNote.textContent = labels[ambMode] || labels.off;
  ensureAmbienceGraph(ambMode);
}

/* ---- F3: Sonic Drift (Auto-continuation when queue nears end) ---- */
let sonicDriftOn = false;
try {
  const savedDrift = localStorage.getItem(DRIFT_KEY);
  if (savedDrift !== null) sonicDriftOn = savedDrift === '1';
} catch {}

let driftInFlight = false;
async function maybeSonicDrift() {
  if (!sonicDriftOn || driftInFlight) return;
  const s = store.get();
  if (!s.tracks.length || s.upNext.length > 0) return;
  // Trigger when on the last track of the queue
  if (s.index < s.tracks.length - 1) return;

  driftInFlight = true;
  try {
    const have = new Set(s.tracks.map((t) => normId(t.id)));
    const pool = [...s.favorites, ...cloudTracks, ...s.offlineTracks].filter(
      (t) => t?.id && !have.has(normId(t.id))
    );
    let picks = [];
    if (pool.length) {
      const shuffled = [...pool].sort(() => Math.random() - 0.5);
      picks = shuffled.slice(0, 5);
    } else if (s.track?.artist) {
      const primary = String(s.track.artist).split(/[\/、,&，]/)[0].trim();
      if (primary) {
        const found = await api.search(primary, s.source).catch(() => []);
        picks = found.filter((t) => !have.has(normId(t.id))).slice(0, 5);
      }
    }
    if (picks.length) {
      const added = queueAll(picks, s.playlistName || '随风漫游');
      if (added) toast(`随风漫游 · 已自动续播 ${added} 首相似曲目`);
    }
  } finally {
    driftInFlight = false;
  }
}

/* ---- F1: Nautical Lyric Postcard Generator ---- */
async function openPostcard(customLineIndex = null, themeOverride = null) {
  postcardModalKind = 'song';
  lastPostcardLineIndex = customLineIndex;
  const s = store.get();
  const t = currentPlayingTrack();
  const canvas = el.postcardCanvas;
  if (!canvas || !canvas.getContext) return;
  const ctx = canvas.getContext('2d');
  const W = 720;
  const H = 960;
  canvas.width = W;
  canvas.height = H;

  // 1. Background gradient
  const grad = ctx.createLinearGradient(0, 0, 0, H);
  grad.addColorStop(0, '#11161d');
  grad.addColorStop(0.55, '#0b0e13');
  grad.addColorStop(1, '#080a0e');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);

  // 2. Subtle compass circles & brass hairline frame
  ctx.strokeStyle = 'rgba(216, 162, 74, 0.28)';
  ctx.lineWidth = 2;
  ctx.strokeRect(28, 28, W - 56, H - 56);
  ctx.strokeStyle = 'rgba(130, 180, 215, 0.12)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(W / 2, 230, 145, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(W / 2, 230, 118, 0, Math.PI * 2);
  ctx.stroke();

  // 3. Draw cover disc if available
  if (t?.cover) {
    try {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      await new Promise((resolve) => {
        img.onload = resolve;
        img.onerror = resolve;
        img.src = api.coverUrl(t.cover, 320);
      });
      if (img.complete && img.naturalWidth > 0) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(W / 2, 230, 110, 0, Math.PI * 2);
        ctx.closePath();
        ctx.clip();
        ctx.drawImage(img, W / 2 - 110, 230 - 110, 220, 220);
        ctx.restore();
      }
    } catch {}
  }

  // 4. Header telemetry (Beaufort + Bearing)
  const deg = Math.round(store.bearing());
  const level = t?.level || api.resolveQuality(s.quality);
  const bftLabel = friendlyQualityBadge(t, s, level);
  ctx.fillStyle = '#d8a24a';
  ctx.font = '600 18px ui-monospace, SFMono-Regular, monospace';
  ctx.textAlign = 'left';
  ctx.fillText(`VANE · ${bftLabel}`, 56, 72);
  ctx.textAlign = 'right';
  ctx.fillStyle = '#84b4c8';
  ctx.fillText(`BEARING ${String(deg).padStart(3, '0')}°`, W - 56, 72);

  // 5. Lyric lines
  const lines = s.lyrics || [];
  const idx = customLineIndex != null && customLineIndex >= 0
    ? customLineIndex
    : Math.max(0, s.lyricIndex);
  const mainLine = lines[idx]?.words || t?.name || '选一首歌开始吧';
  const subLine = lines[idx]?.trans || lines[idx + 1]?.words || '';

  ctx.textAlign = 'center';
  ctx.fillStyle = '#f2ede2';
  ctx.font = '600 34px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';

  const wrapText = (text, maxWidth) => {
    const chars = [...String(text)];
    const rows = [];
    let cur = '';
    for (const ch of chars) {
      if (ctx.measureText(cur + ch).width > maxWidth && cur) {
        rows.push(cur);
        cur = ch;
      } else {
        cur += ch;
      }
    }
    if (cur) rows.push(cur);
    return rows.slice(0, 3);
  };

  const mainRows = wrapText(mainLine, W - 130);
  let y = 475;
  for (const r of mainRows) {
    ctx.fillText(r, W / 2, y);
    y += 50;
  }

  if (subLine) {
    ctx.fillStyle = 'rgba(242, 237, 226, 0.58)';
    ctx.font = '400 24px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
    const subRows = wrapText(subLine, W - 150);
    y += 14;
    for (const r of subRows.slice(0, 2)) {
      ctx.fillText(r, W / 2, y);
      y += 38;
    }
  }

  // 6. Decorative wave divider
  ctx.strokeStyle = 'rgba(216, 162, 74, 0.55)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  for (let x = W / 2 - 90; x <= W / 2 + 90; x += 4) {
    const wy = 720 + Math.sin((x - W / 2) * 0.08) * 4;
    if (x === W / 2 - 90) ctx.moveTo(x, wy);
    else ctx.lineTo(x, wy);
  }
  ctx.stroke();

  // 7. Track title, artist, and date footer
  ctx.fillStyle = '#d8a24a';
  ctx.font = '600 26px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
  ctx.fillText(t?.name || 'VPlayer · Vane', W / 2, 790);

  ctx.fillStyle = '#9aa6b5';
  ctx.font = '400 20px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
  ctx.fillText(t?.artist || 'Vane Marine Audio', W / 2, 830);

  const dateStr = new Date().toISOString().slice(0, 10);
  ctx.fillStyle = 'rgba(154, 166, 181, 0.5)';
  ctx.font = '500 15px ui-monospace, SFMono-Regular, monospace';
  ctx.fillText(`VPLAYER · VANE  |  ${dateStr}`, W / 2, 900);

  const surroundingLyrics = [];
  for (let i = idx; i < Math.min(lines.length, idx + 5); i++) {
    if (lines[i]?.words) surroundingLyrics.push(lines[i].words);
    if (lines[i]?.trans && surroundingLyrics.length < 7) surroundingLyrics.push(lines[i].trans);
  }

  const preset = AI_CREW_CHARACTERS[themeOverride || postcardCrewChar || activeCrewChar] || AI_CREW_CHARACTERS.crimson;
  const cardMeta = {
    kind: 'song',
    themeId: preset.id,
    headerLeft: 'Vane Audio',
    watermark: 'VANE',
    strapWord: 'VANE AUDIO',
    statusLine: `${bftLabel.toUpperCase()} · ${preset.serial}`,
    serial: preset.serial,
    themeColor: preset.themeColor,
    accentColor: preset.accentColor,
    paperColor: preset.paperColor,
    progress: s.duration > 0 ? Math.min(1, Math.max(0, (s.elapsed || 0) / s.duration)) : 0,
    tagPill: `+ ${String(bftLabel).split('·')[0].trim().toUpperCase()}`,
    badge: String(bftLabel).split('·')[0].trim().toUpperCase(),
    bearingText: `BRG ${String(deg).padStart(3, '0')}°`,
    title: t?.name || 'VPlayer · Vane',
    artist: [t?.artist, t?.album].filter(Boolean).join(' · ') || 'Vane Studio',
    lyric: mainLine,
    tlyric: subLine || '拖拽把玩物理挂绳 · 轻点铭牌翻面查看词谱',
    lyricsLines: surroundingLyrics,
    tags: [bftLabel.toUpperCase(), (t?.source || '163').toUpperCase(), 'HI-RES', 'VANE'],
    footerTag: 'DRAG TO SWING · TAP TO FLIP · VANE LYRIC PASS',
    serialLine: `VANE AUDIO PASS · ${String(t?.id || preset.serial).toUpperCase().slice(0, 14)}`,
    shortDate: dateStr,
    dateLine: `VPLAYER · VANE  |  ${dateStr}`,
  };

  syncPostcardCharButtons(preset.id);
  el.postcardTitle.textContent = '航海铭牌 · 3D 铭牌与歌词票';
  openScrim(el.postcardScrim);
  setPostcardViewMode(postcardViewMode, cardMeta, t?.cover ? api.coverUrl(t.cover, 320) : undefined, 'silver');
}

let postcardViewMode = '3d';
let postcardModalKind = 'identity';
let lastPostcardLineIndex = null;
let lastPostcardMeta = null;
let lastPostcardCover = undefined;
let lastPostcardMetal = 'silver';
let activeCrewChar = localStorage.getItem('vplayer:passTheme') || 'crimson';
let postcardCrewChar = localStorage.getItem('vplayer:identityTheme') || activeCrewChar;
let mainStageLanyard = null;
let mainStageLanyardPromise = null;
let mainStageMode = localStorage.getItem('vplayer:stageMode') || 'lanyard';
const storedFinish = localStorage.getItem('vplayer:passFinish');
let activePassFinish = FINISHES[storedFinish] ? storedFinish : 'glossy';

function syncStageFinishButton() {
  if (!el.stageFinishBtn) return;
  el.stageFinishBtn.textContent = (FINISHES[activePassFinish] || FINISHES.glossy).label;
}

function isMainStageObscured() {
  if (mainStageMode !== 'lanyard') return true;
  if (el.lyricOverlay?.classList.contains('is-open')) return true;
  if (el.panel?.classList.contains('is-up') && isNarrow()) return true;
  if (el.loginGate && !el.loginGate.hidden) return true;
  return [el.settingsScrim, el.batchImportScrim, el.postcardScrim, $('ingestScrim'), $('verScrim')].some((x) =>
    x?.classList?.contains('is-open')
  );
}

function syncMainStageLanyardActivity() {
  if (!mainStageLanyard) return;
  if (isMainStageObscured()) mainStageLanyard.pause?.();
  else mainStageLanyard.resume?.();
}

function syncCrewCharButtons(themeKey) {
  const preset = AI_CREW_CHARACTERS[themeKey] || AI_CREW_CHARACTERS.crimson;
  activeCrewChar = preset.id;
  try { localStorage.setItem('vplayer:passTheme', activeCrewChar); } catch {}
  if (el.stageThemePick) {
    el.stageThemePick.querySelectorAll('button[data-crew-char]').forEach((btn) => {
      btn.setAttribute('aria-pressed', String(btn.dataset.crewChar === activeCrewChar));
    });
  }
  if (el.gateThemePick) {
    el.gateThemePick.querySelectorAll('button[data-crew-char]').forEach((btn) => {
      btn.setAttribute('aria-pressed', String(btn.dataset.crewChar === activeCrewChar));
    });
  }
}

function syncPostcardCharButtons(themeKey) {
  const preset = AI_CREW_CHARACTERS[themeKey] || AI_CREW_CHARACTERS.crimson;
  postcardCrewChar = preset.id;
  try { localStorage.setItem('vplayer:identityTheme', postcardCrewChar); } catch {}
  if (el.postcardCharPick) {
    el.postcardCharPick.querySelectorAll('button[data-crew-char]').forEach((btn) => {
      btn.setAttribute('aria-pressed', String(btn.dataset.crewChar === postcardCrewChar));
    });
  }
  if (el.postcardLanyardWrap?.style) {
    el.postcardLanyardWrap.style.setProperty('--crew-brand', preset.themeColor || '#b9343c');
    el.postcardLanyardWrap.style.setProperty('--crew-paper', preset.paperColor || '#f8f3f4');
  }
}

function applyCrewStageTheme(meta) {
  const preset = AI_CREW_CHARACTERS[meta?.themeId || activeCrewChar] || AI_CREW_CHARACTERS.crimson;
  const brand = meta?.themeColor || preset.themeColor || '#b9343c';
  const accent = meta?.accentColor || preset.accentColor || '#e0314b';
  const paper = meta?.paperColor || preset.paperColor || '#f8f3f4';
  const ink = preset.inkColor || '#27171b';
  const rootStyle = document.documentElement?.style;
  if (rootStyle) {
    rootStyle.setProperty('--crew-brand', brand);
    rootStyle.setProperty('--crew-accent', accent);
    rootStyle.setProperty('--crew-paper', paper);
    rootStyle.setProperty('--crew-ink', ink);
  }
  if (el.stageLanyard?.style) {
    el.stageLanyard.style.setProperty('--crew-brand', brand);
    el.stageLanyard.style.setProperty('--crew-paper', paper);
  }
  if (mainStageMode === 'lanyard') {
    syncDocumentThemeMeta(true, paper);
  }
  inkFluid?.setBrand(brand, document.documentElement.dataset.passSkin !== 'true');
}

function buildLiveStagePassMeta(themeId = activeCrewChar) {
  const s = store.get();
  const preset = AI_CREW_CHARACTERS[themeId] || AI_CREW_CHARACTERS.crimson;
  const t = currentPlayingTrack();
  const level = api.resolveQuality(s.quality);
  const bftLabel = friendlyQualityBadge(t, s, level);
  const shortQuality = friendlyQualityOnly(level, s.levelLabel);
  const srcName = t ? FRIENDLY_SOURCE[api.sourceOf(t.id)] || String(t.source || s.source || '网易云') : '网易云';
  const lines = s.lyrics || [];
  const isCredit = (w) => /^(词|曲|作词|作曲|编曲|制作|制作人|演唱|原唱|吉他|贝斯|鼓|弦乐|和声|录音|混音|母带|统筹|监制|出品|OP|SP|Lyricist|Composer|Arranger)\s*[:：]/i.test(String(w || '').trim());
  let idx = s.lyricIndex >= 0 ? s.lyricIndex : 0;
  if (idx < lines.length && isCredit(lines[idx]?.words) && (s.elapsed || 0) < 12) {
    const firstSung = lines.findIndex((ln) => ln?.words && !isCredit(ln.words));
    if (firstSung >= 0) idx = firstSung;
  }
  const mainLine = lines[idx]?.words || (t?.name ? `${t.name}` : 'VANE AUDIO PASS');
  const subLine =
    lines[idx]?.trans ||
    lines[idx + 1]?.words ||
    [t?.artist, t?.album].filter(Boolean).join(' · ') ||
    '';
  const surrounding = [];
  for (let i = idx; i < Math.min(lines.length, idx + 4); i++) {
    if (lines[i]?.words) surrounding.push(lines[i].words);
  }
  const progress = s.duration > 0 ? Math.min(1, Math.max(0, (s.elapsed || 0) / s.duration)) : 0;

  return {
    kind: 'song',
    themeId: preset.id,
    headerLeft: 'Vane Audio',
    watermark: 'VANE',
    strapWord: 'VANE AUDIO',
    statusLine: `${s.playing ? 'ON AIR' : 'STANDBY'} · ${bftLabel}`,
    serial: preset.serial,
    themeColor: preset.themeColor,
    accentColor: preset.accentColor,
    paperColor: preset.paperColor,
    progress,
    tagPill: `+ ${shortQuality}`,
    badge: shortQuality,
    title: t?.name || '选一首歌开始吧',
    artist: [t?.artist, t?.album].filter(Boolean).join(' · ') || '左右甩切歌 · 下拉播停 · 轻点翻面',
    sloganEn: 'Angle carries time.',
    sloganZh: [t?.name, t?.artist].filter(Boolean).join(' · ') || 'VPlayer · Vane Studio',
    lyric: mainLine,
    tlyric: subLine,
    lyricsLines: surrounding,
    tags: [
      bftLabel,
      srcName,
      `队列 ${(s.tracks || []).length}`,
      `收藏 ${(s.favorites || []).length}`,
    ],
    footerTag: 'ANGLE CARRIES TIME',
    serialLine: `VANE AUDIO PASS · ${preset.serial}`,
  };
}

function syncMainStagePass() {
  if (!el.stageLanyardHost || mainStageMode !== 'lanyard') return;
  const meta = buildLiveStagePassMeta(activeCrewChar);
  applyCrewStageTheme(meta);
  const t = currentPlayingTrack();
  const coverUrl = t?.cover ? api.coverUrl(t.cover, 512) : undefined;
  syncStageFinishButton();
  if (!mainStageLanyard) {
    if (!mainStageLanyardPromise) {
      mainStageLanyardPromise = mountLanyard(el.stageLanyardHost, {
        frontImage: coverUrl,
        backImage: coverUrl,
        finish: activePassFinish,
        strapColor: meta.themeColor,
        metal: 'silver',
        size: 0.76,
        strapLength: 0.25,
        transparentStage: true,
        cardMeta: meta,
        // engine.next() stays synchronous: iOS only lets audio start inside the
        // gesture. Everything visual that follows is deferred (see bindStore), and
        // the toast is gone — the card flying off is the feedback, and the toast
        // forced an extra layout in the very frame the animation starts.
        onFlingNext: () => {
          engine.next();
        },
        onFlingPrev: () => {
          if (store.get().elapsed > 3) engine.seek(0);
          else engine.prev();
        },
        onPullToggle: () => {
          engine.toggle();
        },
        onTearTicket: () => {
          openTearTicketModal(true);
        },
        onDoubleTap: () => {
          const cur = currentPlayingTrack();
          if (!cur?.id) return;
          toggleFav(cur);
        },
      }).then((ctrl) => {
        mainStageLanyardPromise = null;
        if (mainStageMode !== 'lanyard') {
          ctrl.destroy();
          return null;
        }
        mainStageLanyard = ctrl;
        syncMainStageLanyardActivity();
        return ctrl;
      }).catch(() => {
        mainStageLanyardPromise = null;
        return null;
      });
    }
  } else {
    mainStageLanyard.update({
      frontImage: coverUrl,
      backImage: coverUrl,
      strapColor: meta.themeColor,
      cardMeta: meta,
    });
  }
}

const GESTURE_TIP_KEY = 'vane:gestureTipDismissed';

function syncGestureTipVisibility() {
  if (!el.lanyardGestureTip) return;
  let dismissed = false;
  try { dismissed = localStorage.getItem(GESTURE_TIP_KEY) === '1'; } catch {}
  el.lanyardGestureTip.hidden = dismissed || mainStageMode !== 'lanyard';
}

function setMainStageMode(mode) {
  mainStageMode = mode === 'dial' ? 'dial' : 'lanyard';
  try { localStorage.setItem('vplayer:stageMode', mainStageMode); } catch {}
  const isPassSkin = mainStageMode === 'lanyard';
  if (document.documentElement) {
    document.documentElement.dataset.stageMode = mainStageMode;
    document.documentElement.dataset.passSkin = String(isPassSkin);
  }
  const preset = AI_CREW_CHARACTERS[activeCrewChar] || AI_CREW_CHARACTERS.crimson;
  syncDocumentThemeMeta(isPassSkin, preset.paperColor || '#f8f3f4');
  if (el.stageBox) {
    el.stageBox.dataset.stageMode = mainStageMode;
  }
  syncGestureTipVisibility();
  if (mainStageMode === 'lanyard') {
    syncMainStagePass();
  } else {
    if (mainStageLanyard) {
      mainStageLanyard.destroy();
      mainStageLanyard = null;
    }
    dockInstance?.refresh?.();
    dial.wake();
  }
}

function playTearSound() {
  // iOS WebKit shares hardware audio routing across AudioContext and <audio>;
  // creating an ephemeral AudioContext mid-playback risks ducking or cutting sound.
  if (IS_IOS_PLATFORM) return;
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const dur = 0.22;
    const len = Math.floor(ctx.sampleRate * dur);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      const t = i / len;
      const env = Math.sin(t * Math.PI) * Math.pow(1 - t, 0.55);
      const rip = (Math.random() * 2 - 1) * (0.65 + 0.35 * Math.sin(i * 0.08));
      data[i] = rip * env * 0.28;
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 1850;
    filter.Q.value = 1.4;
    src.connect(filter);
    filter.connect(ctx.destination);
    src.start();
    src.onended = () => {
      try { ctx.close(); } catch {}
    };
  } catch {}
}

function paintTornLyricTicketCanvas(meta = lastPostcardMeta) {
  const canvas = el.postcardCanvas;
  if (!canvas || !canvas.getContext || !meta) return;
  const ctx = canvas.getContext('2d');
  const W = 720;
  const H = 920;
  canvas.width = W;
  canvas.height = H;

  const brand = meta.themeColor || '#b9343c';
  const paper = meta.paperColor || '#f8f3f4';
  ctx.clearRect(0, 0, W, H);

  // Warm ambient backdrop
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, paper);
  bg.addColorStop(1, '#ede5e7');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  // Subtle technical grid
  ctx.strokeStyle = 'rgba(39, 23, 27, 0.05)';
  ctx.lineWidth = 1;
  for (let x = 36; x < W; x += 36) {
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke();
  }
  for (let y = 36; y < H; y += 36) {
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke();
  }

  // Ticket body card with scalloped/perforated top edge
  const tx = 54;
  const ty = 84;
  const tw = W - 108;
  const th = H - 168;
  ctx.save();
  ctx.shadowColor = 'rgba(39, 23, 27, 0.18)';
  ctx.shadowBlur = 32;
  ctx.shadowOffsetY = 16;
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.moveTo(tx, ty);
  const teeth = 18;
  const step = tw / teeth;
  for (let i = 0; i < teeth; i++) {
    const cx = tx + (i + 0.5) * step;
    ctx.lineTo(cx - step * 0.28, ty);
    ctx.arc(cx, ty, step * 0.22, Math.PI, 0, true);
  }
  ctx.lineTo(tx + tw, ty);
  ctx.lineTo(tx + tw, ty + th - 28);
  ctx.quadraticCurveTo(tx + tw, ty + th, tx + tw - 28, ty + th);
  ctx.lineTo(tx + 28, ty + th);
  ctx.quadraticCurveTo(tx, ty + th, tx, ty + th - 28);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  // Brand top stripe & header with vector Lucide Scissors icon
  ctx.save();
  ctx.translate(tx + 38, ty + 43);
  ctx.strokeStyle = brand;
  ctx.lineWidth = 2.2;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath(); ctx.arc(5.5, 5.5, 2.8, 0, Math.PI * 2); ctx.stroke();
  ctx.beginPath(); ctx.arc(5.5, 16.5, 2.8, 0, Math.PI * 2); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(7.5, 7.5); ctx.lineTo(18.5, 18.5); ctx.moveTo(18.5, 3.5); ctx.lineTo(7.5, 14.5); ctx.stroke();
  ctx.restore();
  ctx.fillStyle = brand;
  ctx.font = '800 18px ui-monospace, SFMono-Regular, monospace';
  ctx.textAlign = 'left';
  ctx.fillText('VANE AUDIO // LYRIC TICKET', tx + 66, ty + 61);

  ctx.textAlign = 'right';
  ctx.fillStyle = '#71717a';
  ctx.font = '700 17px ui-monospace, SFMono-Regular, monospace';
  ctx.fillText(meta.shortDate || new Date().toISOString().slice(0, 10), tx + tw - 38, ty + 61);

  // Song Title & Artist
  ctx.textAlign = 'left';
  ctx.fillStyle = '#18181b';
  ctx.font = '800 38px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
  ctx.fillText(String(meta.title || 'Nothing on the air').slice(0, 18), tx + 38, ty + 136);

  ctx.fillStyle = '#52525b';
  ctx.font = '600 23px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
  ctx.fillText(String(meta.artist || 'Vane Studio').slice(0, 26), tx + 38, ty + 178);

  // Lyric Quote Box
  const qx = tx + 36;
  const qy = ty + 216;
  const qw = tw - 72;
  const qh = 330;
  ctx.fillStyle = 'rgba(185, 52, 60, 0.05)';
  ctx.beginPath();
  if (typeof ctx.roundRect === 'function') {
    ctx.roundRect(qx, qy, qw, qh, 22);
  } else {
    ctx.rect(qx, qy, qw, qh);
  }
  ctx.fill();

  ctx.fillStyle = brand;
  ctx.font = '800 34px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
  const wrapTicketLines = (str, maxW, maxRows) => {
    const chars = [...String(str || '')];
    const rows = [];
    let cur = '';
    for (const ch of chars) {
      if (ctx.measureText(cur + ch).width > maxW && cur) {
        rows.push(cur);
        cur = ch;
      } else {
        cur += ch;
      }
    }
    if (cur) rows.push(cur);
    return rows.slice(0, maxRows);
  };
  const mRows = wrapTicketLines(`“${meta.lyric || '风向标指向的地方，就是下一段航程的起点。'}”`, qw - 64, 3);
  let lyY = qy + 78;
  for (const r of mRows) {
    ctx.fillText(r, qx + 32, lyY);
    lyY += 48;
  }

  if (meta.tlyric) {
    ctx.fillStyle = '#52525b';
    ctx.font = '600 24px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
    const sRows = wrapTicketLines(meta.tlyric, qw - 64, 2);
    lyY += 12;
    for (const r of sRows) {
      ctx.fillText(r, qx + 32, lyY);
      lyY += 36;
    }
  }

  // Barcode & serial footer
  let bx = tx + 38;
  const by = ty + th - 110;
  const bars = [4, 2, 6, 2.5, 2, 5, 3, 5.5, 2, 3.5, 5, 2, 4, 3, 2, 4.5];
  ctx.fillStyle = brand;
  bars.forEach((bw, idx) => {
    const wPx = bw * 3.2;
    if (idx % 2 === 0) ctx.fillRect(bx, by, wPx, 58);
    bx += wPx + 3.5;
  });

  const textX = bx + 18;
  const maxTextW = tx + tw - 36 - textX;
  const fitCanvasText = (str, width) => {
    const val = String(str || '');
    if (ctx.measureText(val).width <= width) return val;
    let out = val;
    while (out.length > 1 && ctx.measureText(`${out}…`).width > width) {
      out = out.slice(0, -1);
    }
    return `${out}…`;
  };

  ctx.textAlign = 'left';
  ctx.fillStyle = '#18181b';
  ctx.font = '700 19px ui-monospace, SFMono-Regular, monospace';
  ctx.fillText(fitCanvasText(meta.serialLine || 'VANE AUDIO PASS // ADMIT ONE', maxTextW), textX, by + 25);
  ctx.fillStyle = brand;
  ctx.font = '700 16px ui-monospace, SFMono-Regular, monospace';
  ctx.fillText(fitCanvasText(`${meta.statusLine || 'HI-RES'} · ${meta.bearingText || 'BRG 000°'}`, maxTextW), textX, by + 51);
}

function populateTicketDom(meta = lastPostcardMeta, coverUrl = lastPostcardCover, autoTear = false) {
  if (!el.postcardTicketWrap || !meta) return;
  const s = store.get();
  const curMin = Math.floor((s.elapsed || 0) / 60);
  const curSec = String(Math.floor((s.elapsed || 0) % 60)).padStart(2, '0');
  if (el.ticketHeadMeta) el.ticketHeadMeta.textContent = `VANE AUDIO · ${meta.serial || 'NO. VP-01'}`;
  if (el.ticketHeadTime) el.ticketHeadTime.textContent = `${curMin}:${curSec} · ${meta.badge || 'HI-RES'}`;
  if (el.ticketCoverImg) {
    el.ticketCoverImg.src = coverUrl || '/img/vane-192.png';
    el.ticketCoverImg.hidden = false;
  }
  if (el.ticketSongTitle) el.ticketSongTitle.textContent = meta.title || 'Nothing on the air';
  if (el.ticketSongArtist) el.ticketSongArtist.textContent = meta.artist || 'Vane Studio';
  if (el.ticketBadgePill) el.ticketBadgePill.textContent = meta.tagPill || `+ ${meta.badge || 'HI-RES'}`;
  if (el.ticketLyricMain) el.ticketLyricMain.textContent = `“${meta.lyric || '正在播放'}”`;
  if (el.ticketLyricSub) el.ticketLyricSub.textContent = meta.tlyric || '';
  if (el.ticketSerialFoot) el.ticketSerialFoot.textContent = `ADMIT ONE · ${meta.serialLine || 'VANE AUDIO PASS'}`;

  el.postcardTicketWrap.style.setProperty('--crew-brand', meta.themeColor || '#b9343c');
  el.postcardTicketWrap.style.setProperty('--crew-paper', meta.paperColor || '#f8f3f4');
  el.postcardTicketWrap.classList.remove('is-torn');
  el.postcardTicketWrap.style.setProperty('--tear-p', '0');
  if (el.ticketTearHint) el.ticketTearHint.textContent = '沿虚线向右滑动撕下歌词票';

  paintTornLyricTicketCanvas(meta);

  if (autoTear) {
    setTimeout(() => triggerTicketTearComplete(), 160);
  }
}

function triggerTicketTearComplete() {
  if (!el.postcardTicketWrap) return;
  el.postcardTicketWrap.style.setProperty('--tear-p', '1');
  el.postcardTicketWrap.classList.add('is-torn');
  if (el.ticketTearHint) el.ticketTearHint.textContent = '✓ 已撕下歌词票根 · 点击下方按钮保存或分享';
  try { navigator.vibrate?.([14, 28, 22]); } catch {}
  playTearSound();
  paintTornLyricTicketCanvas(lastPostcardMeta);
}

async function openTearTicketModal(autoTear = false) {
  postcardViewMode = 'ticket';
  await openPostcard(null, activeCrewChar);
  setPostcardViewMode('ticket', lastPostcardMeta, lastPostcardCover, lastPostcardMetal, autoTear);
}

function setPostcardViewMode(mode, meta = lastPostcardMeta, coverUrl = lastPostcardCover, metal = lastPostcardMetal, autoTear = false) {
  postcardViewMode = mode === '2d' ? '2d' : mode === 'ticket' ? 'ticket' : '3d';
  if (meta) lastPostcardMeta = meta;
  if (coverUrl !== undefined) lastPostcardCover = coverUrl;
  if (metal) lastPostcardMetal = metal;

  // Keep #postcardScrim completely isolated from the main PWA stage: only style
  // #postcardLanyardWrap locally and never wire onFlingNext/onFlingPrev/onPullToggle!
  if (el.postcardLanyardWrap?.style && lastPostcardMeta) {
    el.postcardLanyardWrap.style.setProperty('--crew-brand', lastPostcardMeta.themeColor || '#b9343c');
    el.postcardLanyardWrap.style.setProperty('--crew-paper', lastPostcardMeta.paperColor || '#f8f3f4');
  }

  const is3d = postcardViewMode === '3d';
  const isTicket = postcardViewMode === 'ticket';
  const is2d = postcardViewMode === '2d';
  el.postcardMode3d.setAttribute('aria-pressed', String(is3d));
  el.postcardModeTicket?.setAttribute('aria-pressed', String(isTicket));
  el.postcardMode2d.setAttribute('aria-pressed', String(is2d));
  el.postcardLanyardWrap.hidden = !is3d;
  if (el.postcardTicketWrap) el.postcardTicketWrap.hidden = !isTicket;
  el.postcardCanvas.hidden = !is2d;

  if (isTicket) {
    destroyPostcardLanyard();
    populateTicketDom(lastPostcardMeta, lastPostcardCover, autoTear);
    return;
  }

  if (is3d && el.postcardScrim.classList.contains('is-open')) {
    const strapColor = lastPostcardMeta?.themeColor || '#b9343c';
    if (!activeLanyard) {
      mountLanyard(el.postcardLanyardStage, {
        frontImage: lastPostcardCover,
        backImage: lastPostcardCover,
        finish: activePassFinish,
        strapColor,
        metal: lastPostcardMetal || 'silver',
        cardMeta: lastPostcardMeta,
      }).then((ctrl) => {
        if (!el.postcardScrim.classList.contains('is-open') || postcardViewMode !== '3d') {
          ctrl.destroy();
          return;
        }
        activeLanyard = ctrl;
        el.postcardFinishBtn.textContent = ctrl.getFinishLabel?.() || '高定原卡';
      }).catch(() => {});
    } else {
      activeLanyard.update({
        frontImage: lastPostcardCover,
        backImage: lastPostcardCover,
        strapColor,
        metal: lastPostcardMetal || 'silver',
        cardMeta: lastPostcardMeta,
      });
    }
  } else if (!is3d) {
    destroyPostcardLanyard();
  }
}

function buildCrewPassMeta(themeId = postcardCrewChar) {
  const s = store.get();
  const preset = AI_CREW_CHARACTERS[themeId] || AI_CREW_CHARACTERS.crimson;
  const idText = String(el.memberIdentity?.textContent || '');
  const detectedRole =
    currentAuthRole !== 'guest'
      ? currentAuthRole
      : idText.includes('站长') || $('ownerRoleBadge')?.textContent === '已认证'
        ? 'owner'
        : !el.memberInfo?.hidden && idText
          ? 'member'
          : 'guest';
  const roleLabel =
    detectedRole === 'owner'
      ? 'STATION OWNER · 站长铭牌'
      : detectedRole === 'member'
        ? `CREW MEMBER · ${currentMemberName || '认证船员'}`
        : 'GUEST PASS · 访客铭牌';
  const displayName =
    detectedRole === 'owner'
      ? (currentMemberName || 'Owner · 站长')
      : (currentMemberName || preset.name);
  const favCount = (s.favorites || []).length;
  const offlineCount = (s.offlineTracks || []).length;
  const queueCount = (s.tracks || []).length;
  const themeRole = preset.role || `${preset.name || 'AUDIO'} EDITION`;
  const themeDept = preset.dept || 'VANE STUDIO';
  const themeQuote = preset.quoteZh || '风向标指向的地方，就是下一段航程的起点。';
  return {
    kind: 'identity',
    role: detectedRole,
    themeId: preset.id,
    headerLeft: 'Vane Studio',
    watermark: 'CREW',
    strapWord: 'VANE CREW PASS',
    statusLine: `${detectedRole.toUpperCase()} · ${preset.serial}`,
    serial: preset.serial,
    themeColor: preset.themeColor,
    accentColor: preset.accentColor,
    paperColor: preset.paperColor,
    progress: 1,
    tagPill: detectedRole === 'owner' ? '+ STATION OWNER' : (preset.tagPill || '+ VANE PASS'),
    badge: detectedRole === 'owner' ? 'OWNER' : 'CREW',
    title: displayName,
    artist: `${roleLabel} · ${themeRole}`,
    sloganEn: preset.sloganEn || 'ANGLE CARRIES TIME',
    sloganZh: preset.sloganZh || '风向所指 · 声浪同行',
    lyric: themeQuote,
    tlyric: `红心收藏 ${favCount} 首 · 本机离线 ${offlineCount} 首 · 队列 ${queueCount} 首`,
    lyricsLines: [
      themeQuote,
      `身份权限：${roleLabel}`,
      `收藏曲库：${favCount} 首 · 本机离线：${offlineCount} 首`,
      `专属编号：${preset.serial} · ${themeDept}`,
    ],
    tags: [
      detectedRole === 'owner' ? 'OWNER' : 'CREW',
      `FAV ${favCount}`,
      `LOCAL ${offlineCount}`,
      preset.serial,
    ],
    footerTag: 'DRAG TO SWING · TAP TO FLIP · VANE IDENTITY PASS',
    serialLine: `VANE IDENTITY PASS · ${preset.serial}`,
    shortDate: new Date().toISOString().slice(0, 10),
  };
}

function openIdentityPass(themeId = postcardCrewChar) {
  postcardModalKind = 'identity';
  const preset = AI_CREW_CHARACTERS[themeId] || AI_CREW_CHARACTERS.crimson;
  const passMeta = buildCrewPassMeta(preset.id);
  syncPostcardCharButtons(preset.id);

  const canvas = el.postcardCanvas;
  if (canvas && canvas.getContext) {
    canvas.width = 720;
    canvas.height = 1012;
    paintVPlayerPassCard(canvas, 'front', passMeta, null, 'glossy');
  }

  el.postcardTitle.textContent = passMeta.role === 'owner' ? '站长身份铭牌 · 3D 专属铭牌' : '船员身份铭牌 · 3D 专属铭牌';
  openScrim(el.postcardScrim);
  setPostcardViewMode('3d', passMeta, null, passMeta.role === 'owner' ? 'gold' : 'silver');
}

function bindEvents() {
  el.playBtn.addEventListener('click', () => engine.toggle());
  el.nextBtn.addEventListener('click', () => { mainStageLanyard?.triggerTrackTransition?.('next'); engine.next(); });
  el.prevBtn.addEventListener('click', () => {
    if (store.get().elapsed > 3) {
      engine.seek(0);
    } else {
      mainStageLanyard?.triggerTrackTransition?.('prev');
      engine.prev();
    }
  });
  el.queueLocateBtn.addEventListener('click', () => locateCurrentInQueue('smooth'));
  el.queueMoreBtn.addEventListener('click', () => {
    const open = el.queueMoreBar.hidden;
    el.queueMoreBar.hidden = !open;
    el.queueMoreBtn.setAttribute('aria-expanded', String(open));
  });
  el.modeBtn.addEventListener('click', cycleMode);
  const toggleCurrentTrackFav = (e) => {
    e?.stopPropagation?.();
    const t = currentPlayingTrack();
    if (!t?.id) return;
    toggleFav(t);
  };
  el.nowFavBtn.addEventListener('click', toggleCurrentTrackFav);
  el.lyricFavBtn?.addEventListener('click', toggleCurrentTrackFav);
  el.lyricPlayBtn?.addEventListener('click', () => engine.toggle());
  el.lyricNextBtn?.addEventListener('click', () => {
    mainStageLanyard?.triggerTrackTransition?.('next');
    engine.next();
  });
  el.lyricPrevBtn?.addEventListener('click', () => {
    if (store.get().elapsed > 3) {
      engine.seek(0);
    } else {
      mainStageLanyard?.triggerTrackTransition?.('prev');
      engine.prev();
    }
  });
  el.lyricShareBtn?.addEventListener('click', () => {
    const t = currentPlayingTrack();
    if (t) copyTextWithToast(buildTrackShareUrl(t), '已复制歌曲分享链接');
  });
  el.lanyardGestureTipClose?.addEventListener('click', (e) => {
    e.stopPropagation();
    try { localStorage.setItem(GESTURE_TIP_KEY, '1'); } catch {}
    syncGestureTipVisibility();
  });
  el.chartPlatformPick?.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-plat]');
    if (!btn) return;
    applyChartPlatformFilter(btn.dataset.plat, { autoSelect: true });
  });
  el.searchLoadMoreBtn?.addEventListener('click', loadMoreSearch);
  document.addEventListener('click', (e) => {
    if (el.rowMenu && !el.rowMenu.hidden && !e.target.closest('#rowMenu')) closeRowMenu();
  });
  document.querySelectorAll('.scroller').forEach((sc) => {
    sc.addEventListener('scroll', closeRowMenu, { passive: true });
  });
  store.on(['view'], () => closeRowMenu());
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeRowMenu();
  });

  const SLEEP_STEPS = [0, 15, 30, 60];
  let sleepStepIdx = 0;
  let sleepEndAt = 0;
  let sleepTickTimer = 0;
  const paintSleepChip = () => {
    const active = sleepEndAt > Date.now();
    el.sleepChip.classList.toggle('is-on', active);
    el.sleepChip.setAttribute('aria-pressed', String(active));
    if (!active) {
      el.sleepText.textContent = '';
      return;
    }
    const minsLeft = Math.max(1, Math.ceil((sleepEndAt - Date.now()) / 60000));
    el.sleepText.textContent = `${minsLeft}m`;
  };
  el.sleepChip.addEventListener('click', (e) => {
    e.stopPropagation();
    sleepStepIdx = (sleepStepIdx + 1) % SLEEP_STEPS.length;
    const mins = SLEEP_STEPS[sleepStepIdx];
    clearInterval(sleepTickTimer);
    if (!mins) {
      sleepEndAt = 0;
      paintSleepChip();
      toast('已关闭睡眠定时');
      return;
    }
    sleepEndAt = Date.now() + mins * 60000;
    paintSleepChip();
    toast(`睡眠定时 · ${mins} 分钟后自动暂停`);
    sleepTickTimer = setInterval(() => {
      const remMs = sleepEndAt - Date.now();
      if (remMs <= 0) {
        clearInterval(sleepTickTimer);
        sleepStepIdx = 0;
        sleepEndAt = 0;
        paintSleepChip();
        if (store.get().playing || engine.holdingSession()) {
          const savedVol = store.get().volume || 1;
          let fadeStep = 0;
          const fadeTimer = setInterval(() => {
            fadeStep += 1;
            if (fadeStep < 6) {
              try { engine.element().volume = Math.max(0.05, savedVol * (1 - fadeStep / 6)); } catch {}
            } else {
              clearInterval(fadeTimer);
              if (store.get().playing) engine.toggle();
              try { engine.element().volume = savedVol; } catch {}
              toast('睡眠定时已到，晚安');
            }
          }, 300);
        }
        return;
      }
      paintSleepChip();
    }, 10000);
  });

  el.lyricCardBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    openPostcard();
  });
  el.nowPassBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    postcardViewMode = '3d';
    openPostcard();
  });
  el.memberPassBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    openIdentityPass(postcardCrewChar);
  });
  el.postcardCharPick?.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-crew-char]');
    if (!btn) return;
    e.stopPropagation();
    const picked = btn.dataset.crewChar;
    syncPostcardCharButtons(picked);
    if (postcardModalKind === 'song') {
      openPostcard(lastPostcardLineIndex, picked);
    } else {
      openIdentityPass(picked);
    }
  });
  el.stageThemePick?.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-crew-char]');
    if (!btn) return;
    e.stopPropagation();
    const picked = btn.dataset.crewChar;
    syncCrewCharButtons(picked);
    syncMainStagePass();
  });
  el.gateThemePick?.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-crew-char]');
    if (!btn) return;
    e.stopPropagation();
    const picked = btn.dataset.crewChar;
    syncCrewCharButtons(picked);
    applyCrewStageTheme({ themeId: picked });
    syncMainStagePass();
  });
  el.stageFinishBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    if (!mainStageLanyard?.cycleFinish) return;
    activePassFinish = mainStageLanyard.cycleFinish();
    try { localStorage.setItem('vplayer:passFinish', activePassFinish); } catch {}
    syncStageFinishButton();
    const label = mainStageLanyard.getFinishLabel?.() || (FINISHES[activePassFinish] || FINISHES.glossy).label;
    toast(`铭牌材质已切换 · ${label}`);
  });
  el.stageModeToggle?.addEventListener('click', (e) => {
    e.stopPropagation();
    setMainStageMode('dial');
    toast('已切换至经典航向表盘');
  });
  el.dialToPassBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    setMainStageMode('lanyard');
    toast('已切换至 3D 挂绳铭牌舞台');
  });
  el.postcardMode3d.addEventListener('click', () => setPostcardViewMode('3d'));
  el.postcardModeTicket?.addEventListener('click', () => setPostcardViewMode('ticket'));
  el.postcardMode2d.addEventListener('click', () => setPostcardViewMode('2d'));

  if (el.postcardTicketWrap && el.ticketTearZone) {
    let tearDrag = null;
    const beginTear = (e) => {
      if (el.postcardTicketWrap.classList.contains('is-torn')) {
        el.postcardTicketWrap.classList.remove('is-torn');
        el.postcardTicketWrap.style.setProperty('--tear-p', '0');
        if (el.ticketTearHint) el.ticketTearHint.textContent = '沿虚线向右滑动撕下歌词票';
        return;
      }
      const rect = el.ticketTearZone.getBoundingClientRect();
      tearDrag = {
        startX: e.clientX,
        startY: e.clientY,
        width: Math.max(160, rect.width - 36),
        lastTick: 0,
      };
      el.ticketTearZone.setPointerCapture?.(e.pointerId);
    };
    const moveTear = (e) => {
      if (!tearDrag) return;
      const dx = Math.max(0, e.clientX - tearDrag.startX);
      const dy = Math.max(0, e.clientY - tearDrag.startY);
      const prog = Math.min(1, Math.max(dx / tearDrag.width, dy / 95));
      el.postcardTicketWrap.style.setProperty('--tear-p', prog.toFixed(3));
      const step = Math.floor(prog * 6);
      if (step > tearDrag.lastTick) {
        tearDrag.lastTick = step;
        try { navigator.vibrate?.(6); } catch {}
      }
      if (prog >= 0.56) {
        tearDrag = null;
        triggerTicketTearComplete();
      }
    };
    const endTear = (e) => {
      if (!tearDrag) return;
      const dx = Math.abs((e.clientX ?? tearDrag.startX) - tearDrag.startX);
      const dy = Math.abs((e.clientY ?? tearDrag.startY) - tearDrag.startY);
      tearDrag = null;
      if (dx < 8 && dy < 8) {
        triggerTicketTearComplete();
        return;
      }
      if (!el.postcardTicketWrap.classList.contains('is-torn')) {
        el.postcardTicketWrap.style.setProperty('--tear-p', '0');
      }
    };
    el.ticketTearZone.addEventListener('pointerdown', beginTear);
    el.ticketTearZone.addEventListener('pointermove', moveTear);
    el.ticketTearZone.addEventListener('pointerup', endTear);
    el.ticketTearZone.addEventListener('pointercancel', endTear);
    el.ticketStubCard?.addEventListener('pointerdown', beginTear);
    el.ticketStubCard?.addEventListener('pointermove', moveTear);
    el.ticketStubCard?.addEventListener('pointerup', endTear);
  }
  el.postcardFlipBtn.addEventListener('click', () => {
    activeLanyard?.flip?.();
  });
  el.postcardFinishBtn.addEventListener('click', () => {
    if (!activeLanyard?.cycleFinish) return;
    activeLanyard.cycleFinish();
    el.postcardFinishBtn.textContent = activeLanyard.getFinishLabel?.() || '全息闪卡';
  });
  $('lyrics').addEventListener('lyric:postcard', (e) => {
    openPostcard(e.detail?.index ?? null);
  });
  el.postcardClose.addEventListener('click', () => closeScrim(el.postcardScrim));
  el.postcardScrim.addEventListener('click', (e) => {
    if (e.target === el.postcardScrim) closeScrim(el.postcardScrim);
  });
  const canvasToBlob = (canvas) =>
    new Promise((resolve) => {
      if (canvas?.toBlob) {
        canvas.toBlob((blob) => resolve(blob || null), 'image/png');
        return;
      }
      resolve(null);
    });

  const shareCanvasImage = async () => {
    if (postcardViewMode === 'ticket') paintTornLyricTicketCanvas(lastPostcardMeta);
    const t = currentPlayingTrack();
    const prefix = postcardViewMode === 'ticket' ? 'vane-ticket' : 'vane-lyric';
    const fileName = `${prefix}-${(t?.name || 'card').replace(/\s+/g, '_')}.png`;
    const blob = await canvasToBlob(el.postcardCanvas);
    if (!blob) return false;
    const file = new File([blob], fileName, { type: 'image/png' });
    const shareData = {
      title: t?.name || 'VPlayer · Vane',
      text: `${t?.name || ''} · ${t?.artist || ''}`,
      files: [file],
    };
    if (navigator.share && (!navigator.canShare || navigator.canShare({ files: [file] }))) {
      await navigator.share(shareData);
      return true;
    }
    return false;
  };

  el.postcardSaveBtn.addEventListener('click', async () => {
    try {
      if (postcardViewMode === 'ticket') paintTornLyricTicketCanvas(lastPostcardMeta);
      const t = currentPlayingTrack();
      const prefix = postcardViewMode === 'ticket' ? 'vane-ticket' : 'vane-lyric';
      const fileName = `${prefix}-${(t?.name || 'card').replace(/\s+/g, '_')}.png`;

      // iOS Safari & Standalone PWA ignore `<a download>` for data URLs or trap users on an isolated image view.
      if (IS_IOS_PLATFORM) {
        try {
          if (await shareCanvasImage()) return;
        } catch (err) {
          if (err?.name === 'AbortError') return;
        }
        if (postcardViewMode === '3d') {
          toast('请切换至「歌词海图签」并长按图片，或点击「系统分享 → 存储图像」');
        } else {
          toast('请点击「系统分享」并选择「存储图像」保存到相册');
        }
        return;
      }

      const blob = await canvasToBlob(el.postcardCanvas);
      const a = document.createElement('a');
      a.download = fileName;
      if (blob) {
        const objUrl = URL.createObjectURL(blob);
        a.href = objUrl;
        a.click();
        setTimeout(() => URL.revokeObjectURL(objUrl), 5000);
      } else {
        a.href = el.postcardCanvas.toDataURL('image/png');
        a.click();
      }
      toast(postcardViewMode === 'ticket' ? '已保存撕下的歌词票' : '已保存歌词海图签');
    } catch {
      toast('保存失败，请尝试「系统分享」或截图保存', 'error');
    }
  });
  el.postcardShareBtn.addEventListener('click', async () => {
    if (!navigator.share || !el.postcardCanvas.toBlob) {
      el.postcardSaveBtn.click();
      return;
    }
    try {
      const ok = await shareCanvasImage();
      if (!ok) el.postcardSaveBtn.click();
    } catch (err) {
      if (err?.name !== 'AbortError') {
        el.postcardSaveBtn.click();
      }
    }
  });

  el.upNextClearBtn.addEventListener('click', () => {
    if (!store.get().upNext.length) return;
    store.set({ upNext: [] });
    paintContext();
    toast('已清空接下来插播');
  });

  el.queueGoSearchBtn.addEventListener('click', () => {
    showView('search');
    document.documentElement.classList.add('kb-open'); el.searchInput.focus?.({ preventScroll: true });
  });
  el.queuePlayFavBtn.addEventListener('click', () => {
    const favs = store.get().favorites;
    if (!favs.length) {
      showView('library');
      toast('还没有收藏歌曲，去搜索或云端看看');
      return;
    }
    loadTracks(favs, { name: '收藏' });
  });

  el.ambiencePick.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-ambience]');
    if (!btn) return;
    setAmbience(btn.dataset.ambience);
  });
  setAmbience(ambMode);

  const paintDriftPick = () => {
    el.driftPick.querySelectorAll('button[data-drift]').forEach((b) => {
      b.setAttribute('aria-pressed', String((b.dataset.drift === '1') === sonicDriftOn));
    });
  };
  el.driftPick.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-drift]');
    if (!btn) return;
    sonicDriftOn = btn.dataset.drift === '1';
    try { localStorage.setItem(DRIFT_KEY, sonicDriftOn ? '1' : '0'); } catch {}
    paintDriftPick();
    toast(sonicDriftOn ? '已开启随风漫游自动续播' : '已关闭随风漫游');
  });
  paintDriftPick();

  el.artist.addEventListener('click', () => {
    const t = currentPlayingTrack();
    if (!t?.artist) return;
    const primaryArtist = String(t.artist).split(/[\/、,&，]/)[0].trim() || String(t.artist).trim();
    if (!primaryArtist) return;
    closeLyrics();
    raisePanel(true);
    showView('search');
    el.searchInput.value = primaryArtist;
    el.searchClearBtn.hidden = false;
    runSearch();
  });

  dockInstance = initGlassIcons(el.rail, {
    size: 42,
    roundness: 0.58,
    refraction: 0.82,
    bevel: 0.62,
    dispersion: 0.14,
    frost: 0.22,
    shine: 0.88,
    tint: '#dfdfdf',
    tintOpacity: 0.18,
    iconColor: '#ffffff',
    plate: 'tilt',
    tilt: 26,
    spread: 0.44,
    hover: 'press',
    parallax: 1,
    theme: 'dark',
    colors: {
      lyrics: 'indigo',
      queue: 'blue',
      search: 'teal',
      library: 'red',
      charts: 'orange',
    },
  });

  el.rail.addEventListener('click', (e) => {
    const btn = e.target.closest('button');
    if (!btn) return;
    if (btn.dataset.flip) {
      if (el.lyricOverlay.classList.contains('is-open')) closeLyrics();
      else openLyrics();
      return;
    }
    const targetView = btn.dataset.view;
    if (isNarrow() && el.panel.classList.contains('is-up') && store.get().view === targetView) {
      raisePanel(false);
      return;
    }
    raisePanel(true);
    showView(targetView);
  });

  el.contextLabel.addEventListener('click', () => {
    if (store.get().index >= 0) queueList.scrollTo(store.get().index, 'smooth');
  });

  el.stationRead.addEventListener('click', () => {
    const s = store.get();
    if (!s.tracks.length) {
      raisePanel(true);
      showView('search');
      el.searchInput.focus?.({ preventScroll: true });
      return;
    }
    const wasQueue = s.view === 'queue';
    raisePanel(true);
    if (!wasQueue) showView('queue', { locate: false });
    if (s.index >= 0) {
      queueList.scrollTo(s.index, 'smooth');
      requestAnimationFrame(() => highlightQueueRow(s.index));
      const cur = currentPlayingTrack();
      if (!isNarrow() && cur?.name) {
        toast(`已定位 · ${cur.name}`);
      }
    }
  });

  // Both routes to close: the scrim behind the card, and clicking anywhere on
  // the card's chrome that is not a control.
  el.panelScrim.addEventListener('click', () => raisePanel(false));

  el.lyricClose.addEventListener('click', closeLyrics);

  // Tap between lines or on the scrim closes; tapping a line is already handled
  // by lyrics.js (which seeks and re-engages auto-follow).
  $('lyrics').addEventListener('click', (e) => {
    if (e.target.closest('.lyric')) return;
    closeLyrics();
  });

  el.lyricOverlay.addEventListener('click', (e) => {
    if (e.target === el.lyricOverlay || e.target.classList.contains('lyric-overlay__scrim')) {
      closeLyrics();
    }
  });
  el.panel.addEventListener('click', (e) => {
    // Only the empty areas of the panel dismiss it, not its controls.
    if (e.target === el.panel) raisePanel(false);
  });


  // Pull-down gesture on mobile panel header & lyric overlay header to dismiss
  const bindPullDownClose = (handle, onClose) => {
    let startY = null;
    let startX = null;
    let lastY = null;
    let lastX = null;
    const begin = (x, y, target) => {
      if (target?.closest?.('button, input')) return;
      startX = x;
      startY = y;
      lastX = x;
      lastY = y;
    };
    const finish = (x, y) => {
      if (startY == null) return;
      const dy = (y ?? lastY ?? startY) - startY;
      const dx = Math.abs((x ?? lastX ?? startX) - startX);
      startY = null;
      startX = null;
      lastY = null;
      lastX = null;
      if (dy > 48 && dy > dx * 1.3) onClose();
    };
    handle.addEventListener('pointerdown', (e) => begin(e.clientX, e.clientY, e.target), { passive: true });
    handle.addEventListener('pointermove', (e) => {
      if (startY != null) { lastX = e.clientX; lastY = e.clientY; }
    }, { passive: true });
    handle.addEventListener('pointerup', (e) => finish(e.clientX, e.clientY), { passive: true });
    handle.addEventListener('touchstart', (e) => {
      const t = e.touches?.[0];
      if (t) begin(t.clientX, t.clientY, e.target);
    }, { passive: true });
    handle.addEventListener('touchmove', (e) => {
      const t = e.touches?.[0];
      if (t && startY != null) { lastX = t.clientX; lastY = t.clientY; }
    }, { passive: true });
    handle.addEventListener('touchend', (e) => {
      const t = e.changedTouches?.[0];
      finish(t?.clientX, t?.clientY);
    }, { passive: true });
  };
  bindPullDownClose(el.cardHead, () => {
    if (isNarrow()) raisePanel(false);
  });
  el.cardHead.addEventListener('click', (e) => {
    if (e.target.closest('button')) return;
    if (isNarrow()) raisePanel(false);
  });
  bindPullDownClose(el.lyricInfo, closeLyrics);

  document.querySelectorAll('.rose__tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      const targetView = tab.dataset.view;
      const alreadyQueue = store.get().view === 'queue' && targetView === 'queue';
      raisePanel(true);
      showView(targetView);
      if (alreadyQueue && store.get().index >= 0) {
        queueList.scrollTo(store.get().index, 'smooth');
      }
    });
  });

  el.queueImportToggle.addEventListener('click', () => {
    const open = el.queueImportBar.hidden;
    el.queueImportBar.hidden = !open;
    el.queueImportToggle.setAttribute('aria-expanded', String(open));
    if (open) { document.documentElement.classList.add('kb-open'); void el.panel.offsetHeight; el.playlistInput.focus?.({ preventScroll: true }); }
  });
  el.loadPlaylistBtn.addEventListener('click', loadPlaylistFromInput);
  el.playlistInput.addEventListener('keydown', (e) => e.key === 'Enter' && loadPlaylistFromInput());
  el.shuffleBtn.addEventListener('click', shuffleQueue);

  // Favourite every track in the queue at once, skipping ones already saved, so
  // an imported batch doesn't need a heart tapped on each row.
  el.queueFavAllBtn.addEventListener('click', () => {
    const tracks = store.get().tracks;
    if (!tracks.length) { toast('队列为空'); return; }
    const favs = store.get().favorites;
    const toAdd = tracks
      .filter((t) => !isFav(t))
      .map(({ id, name, artist, album, cover, source }) => ({ id: normId(id) || id, name, artist, album, cover, source }));
    if (!toAdd.length) { toast('队列歌曲都已收藏'); return; }
    store.set({ favorites: [...toAdd, ...favs] });
    queueList.render(true);
    favList.render(true);
    paintFavourites();
    toast(`已收藏 ${toAdd.length} 首`);
  });

  let clearQueueArmed = false;
  let clearQueueTimer = 0;
  el.queueClearBtn.addEventListener('click', () => {
    if (!store.get().tracks.length && !store.get().upNext.length) {
      toast('队列已是空的');
      return;
    }
    if (!clearQueueArmed) {
      clearQueueArmed = true;
      el.queueClearBtn.classList.add('is-armed');
      el.queueClearBtn.textContent = '确认清空';
      clearTimeout(clearQueueTimer);
      clearQueueTimer = setTimeout(() => {
        clearQueueArmed = false;
        el.queueClearBtn.classList.remove('is-armed');
        el.queueClearBtn.textContent = '清空';
      }, 2500);
      return;
    }
    clearTimeout(clearQueueTimer);
    clearQueueArmed = false;
    el.queueClearBtn.classList.remove('is-armed');
    el.queueClearBtn.textContent = '清空';
    engine.stop?.();
    store.set({
      tracks: [],
      upNext: [],
      index: -1,
      track: null,
      playing: false,
      elapsed: 0,
      duration: 0,
      lyrics: [],
      lyricIndex: -1,
      playlistName: '',
    });
    queueList.render(true);
    paintContext();
    toast('队列已清空');
  });

  el.searchBtn.addEventListener('click', runSearch);
  el.searchInput.addEventListener('keydown', (e) => {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      runSearch();
    }
  });
  el.searchInput.addEventListener('paste', (e) => {
    const raw = e.clipboardData?.getData('text/plain');
    if (!raw) return;
    const cleaned = cleanSearchPaste(raw);
    if (cleaned && cleaned !== raw.trim()) {
      e.preventDefault();
      el.searchInput.value = cleaned;
      el.searchClearBtn.hidden = false;
      toast('已自动清理分享文案');
    }
  });
  el.searchInput.addEventListener('focus', () => {
    if (!el.searchInput.value.trim()) paintSearchHistory();
  });
  el.searchInput.addEventListener('input', () => {
    const hasVal = Boolean(el.searchInput.value);
    el.searchClearBtn.hidden = !hasVal;
    if (!hasVal) {
      searchOffset = 0;
      searchHasMore = false;
      if (store.get().results.length) {
        store.set({ results: [] });
        resetSearchScroll({ settle: false });
        searchList.render(true);
      }
      paintSearchTools();
      syncSearchMoreBar();
      setSearchNote('搜点什么', '歌名、歌手，或者直接粘一个歌曲 ID');
      paintSearchHistory();
    }
  });
  el.searchClearBtn.addEventListener('click', () => {
    el.searchInput.value = '';
    el.searchClearBtn.hidden = true;
    searchOffset = 0;
    searchHasMore = false;
    store.set({ results: [] });
    searchList.render(true);
    paintSearchTools();
    syncSearchMoreBar();
    setSearchNote('搜点什么', '歌名、歌手，或者直接粘一个歌曲 ID');
  paintSearchHistory();
    document.documentElement.classList.add('kb-open'); el.searchInput.focus?.({ preventScroll: true });
  });

  const applyLibFilter = () => {
    libFilterQuery = el.libFilterInput.value.trim();
    el.libFilterClear.hidden = !libFilterQuery;
    el.libFilterToggle.classList.toggle('is-on', Boolean(libFilterQuery));
    showLibrarySection();
  };
  el.libFilterToggle.addEventListener('click', () => {
    const open = el.libFilterBar.hidden;
    el.libFilterBar.hidden = !open;
    el.libFilterToggle.setAttribute('aria-expanded', String(open));
    if (open) {
      document.documentElement.classList.add('kb-open');
      void el.panel.offsetHeight;
      el.libFilterInput.focus?.({ preventScroll: true });
    } else if (el.libFilterInput.value) {
      el.libFilterInput.value = '';
      applyLibFilter();
    }
  });
  el.libFilterInput.addEventListener('input', applyLibFilter);
  el.libFilterClear.addEventListener('click', () => {
    el.libFilterInput.value = '';
    applyLibFilter();
    document.documentElement.classList.add('kb-open');
    el.libFilterInput.focus?.({ preventScroll: true });
  });
  el.sourcePick.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-source]');
    if (!btn) return;
    const src = btn.dataset.source;
    store.set({ source: src });
    el.sourcePick.querySelectorAll('button').forEach((b) =>
      b.setAttribute('aria-pressed', String(b === btn))
    );
    // Not a forced search: if this source+resolver already answered this query,
    // readCache hits immediately; otherwise clear old platform rows while loading.
    if (el.searchInput.value.trim()) {
      const q = el.searchInput.value.trim();
      if (!readCache(src, q, store.get().resolver)) {
        searchOffset = 0;
        searchHasMore = false;
        store.set({ results: [] });
        resetSearchScroll({ settle: false });
        searchList.render(true);
        paintSearchTools();
        syncSearchMoreBar();
        setSearchNote(`正在切换 ${SOURCE_LABEL[src] || src} 搜索…`, q);
      } else {
        resetSearchScroll({ settle: false });
      }
      runSearch();
    }
  });

  el.lyricTicker.addEventListener('click', () => openLyrics());


  el.offlinePersistBtn.addEventListener('click', async () => {
    const ok = await offline.requestPersistence();
    toast(ok ? '已获得常驻存储，系统不会自动清理' : '浏览器拒绝了常驻请求');
  });

  el.offlineClearBtn.addEventListener('click', async () => {
    await offline.clear();
    await refreshOfflineIds();
    paintStorage();
    toast('离线文件已清空');
  });

  el.offlineCacheClearBtn.addEventListener('click', async () => {
    const dropped = await offline.clearCache();
    await refreshOfflineIds();
    paintStorage();
    toast(dropped ? `清掉了 ${dropped} 首缓存，下载的没动` : '没有缓存可清');
  });

  /* ------------------------ automatic offline settings ---------------------- */

  // 'wifi' relies on the Network Information API reporting connection *type*,
  // which only Chromium does. Rather than let the middle option look like it
  // works everywhere, the note says what this browser can actually tell.
  const autoNote = (setting, kind) => {
    const wifiKnown = onWifi() !== null;
    if (setting === 'off') return kind === 'cache' ? '仅保留手动下载曲目' : '已关闭自动批量下载';
    if (setting === 'wifi' && !wifiKnown) {
      return 'iOS 无法识别 Wi-Fi，如需启用请选「总是」';
    }
    if (kind === 'cache') {
      return setting === 'wifi' ? 'Wi-Fi 下听满 60% 自动缓存' : '听满 60% 自动缓存（含蜂窝）';
    }
    return setting === 'wifi' ? 'Wi-Fi 下每轮后台缓存 12 首' : '每轮后台缓存 12 首（含蜂窝）';
  };

  const bindAutoPick = (pick, note, key, kind, after) => {
    const paint = () => {
      const cur = store.get()[key];
      pick.querySelectorAll('button').forEach((b) => {
        b.setAttribute('aria-pressed', String(b.dataset.auto === cur));
      });
      note.textContent = autoNote(cur, kind);
    };
    pick.addEventListener('click', (e) => {
      const btn = e.target.closest('button');
      if (!btn) return;
      store.set({ [key]: btn.dataset.auto });
      paint();
      after?.();
    });
    paint();
  };

  const syncAutoOfflineQualityVis = () => {
    const off = store.get().autoOffline === 'off';
    if (el.autoOfflineQualityPick) el.autoOfflineQualityPick.hidden = off;
    if (el.autoOfflineQualityNote) el.autoOfflineQualityNote.hidden = off;
  };
  bindAutoPick(el.autoOfflinePick, el.autoOfflineNote, 'autoOffline', 'offline', () => {
    syncAutoOfflineQualityVis();
    if (autoAllowed(store.get().autoOffline)) sweepAutoOffline();
  });
  syncAutoOfflineQualityVis();
  bindAutoPick(el.autoCachePick, el.autoCacheNote, 'autoCache', 'cache');

  // The engine reports a track heard past 60%; what to do about it is decided
  // in cacheListened, which is off unless someone turned it on.
  engine.onListened((track) => {
    cacheListened(track);
    recordVoyageTrack(track);
    maybeSonicDrift();
  });

  // Favourites and the queue both move, so the sweep cannot be a launch-time
  // one-shot. Cheap enough to re-run on every change: it is set arithmetic, and
  // enqueueDownload drops anything already stored or already queued. 'tracks'
  // is the queue — this said 'playlist', a key that does not exist, so half of
  // this subscription was silently dead.
  store.on(['favorites', 'tracks'], () => sweepAutoOffline());
  window.addEventListener('online', () => sweepAutoOffline());
  navigator.connection?.addEventListener?.('change', () => {
    // A move onto WiFi is the moment 'wifi' was waiting for, and the note text
    // depends on what the connection now says.
    sweepAutoOffline();
    el.autoOfflineNote.textContent = autoNote(store.get().autoOffline, 'offline');
    el.autoCacheNote.textContent = autoNote(store.get().autoCache, 'cache');
  });

  // ---- Membership ----
  //
  // Remembered here rather than read from the store, because the store has no
  // `member` key — identity comes from api.whoAmI(). The first version of the
  // refresh hook below read `store.get().member?.isOwner`, which is always
  // undefined, so the owner was silently treated as an ordinary member and
  // shown their own (empty) queue instead of everyone's.
  let iAmOwner = false;
  let authEpoch = 0;

  async function paintSourceHealth(expectedEpoch = authEpoch) {
    if (expectedEpoch !== authEpoch) return;
    if (siteRequiresAuth && !api.memberToken()) {
      if (el.sourceHealthSummary) el.sourceHealthSummary.textContent = '登录后查看并自动优选全站备用节点';
      if (el.sourceHealthList) el.sourceHealthList.textContent = '';
      return;
    }
    try {
      const data = await api.sourcesList();
      if (expectedEpoch !== authEpoch || (siteRequiresAuth && !api.memberToken())) return;
      const sources = Array.isArray(data?.sources) ? data.sources : [];
      const healthyCount = sources.filter((x) => !x.disabled && x.status !== 'open').length;
      const best = sources.find((x) => x.isBest) || sources.find((x) => !x.disabled && x.status !== 'open');
      const pri = data?.primary;
      const priTag = !pri?.configured
        ? '无主源Key'
        : pri.open
          ? `主源已熔断(${pri.cooldownSec}s)`
          : '主源正常';
      if (el.sourceHealthSummary) {
        el.sourceHealthSummary.textContent = best
          ? `${priTag} · 首选 ${best.name} (${best.ewmaMs}ms) · ${healthyCount}/${sources.length} 备用在线`
          : `${priTag} · 备用节点探测中 (${healthyCount}/${sources.length})`;
      }
      if (el.sourceHealthList && (iAmOwner || currentAuthRole === 'guest')) {
        el.sourceHealthList.textContent = '';
        for (const node of sources) {
          const row = document.createElement('div');
          row.className = 'sfile';
          const dot = document.createElement('span');
          dot.className = `source-dot ${node.disabled ? 'is-disabled' : node.status === 'open' ? 'is-open' : node.status === 'healthy' ? 'is-healthy' : ''}`;
          const meta = document.createElement('span');
          meta.className = 'sfile__meta';
          const name = document.createElement('span');
          name.className = 'sfile__name';
          name.append(dot, document.createTextNode(`${node.name}${node.isBest ? ' · ★首选' : ''}${node.custom ? ' · 自定义' : ''}`));
          const sub = document.createElement('span');
          sub.className = 'sfile__sub num';
          const errBit = node.lastError ? ` · ${node.lastError}` : '';
          sub.textContent = node.disabled
            ? `已停用 · ${node.platforms}`
            : node.status === 'open'
              ? `熔断恢复 ${node.cooldownSec}s · ${node.style} [${node.platforms}]${errBit}`
              : `评分 ${node.score} · ${node.ewmaMs}ms · 成${node.successCount}/败${node.failCount} · ${node.style} [${node.platforms}]`;
          meta.append(name, sub);
          row.append(meta);

          if (iAmOwner) {
            const toggleBtn = document.createElement('button');
            toggleBtn.type = 'button';
            toggleBtn.className = 'sfile__act';
            toggleBtn.textContent = node.disabled ? '启用' : '停用';
            toggleBtn.addEventListener('click', async () => {
              toggleBtn.disabled = true;
              try {
                await api.sourcesToggle(node.name, !node.disabled);
                toast(node.disabled ? `已启用 ${node.name}` : `已停用 ${node.name}`);
                paintSourceHealth();
              } catch (err) {
                toast(err.message, 'error');
                toggleBtn.disabled = false;
              }
            });
            row.append(toggleBtn);
            if (node.custom) {
              const delBtn = document.createElement('button');
              delBtn.type = 'button';
              delBtn.className = 'sfile__act sfile__act--danger';
              delBtn.textContent = '删除';
              delBtn.addEventListener('click', async () => {
                delBtn.disabled = true;
                try {
                  await api.sourcesDelete(node.name);
                  toast(`已移除自定义节点 ${node.name}`);
                  paintSourceHealth();
                } catch (err) {
                  toast(err.message, 'error');
                  delBtn.disabled = false;
                }
              });
              row.append(delBtn);
            }
          }
          el.sourceHealthList.append(row);
        }
      }
    } catch {
      if (el.sourceHealthSummary) el.sourceHealthSummary.textContent = '备用源状态将在听歌时自动同步';
    }
  }

  async function paintMemberRecovery() {
    if (!el.memberRecoveryBox) return;
    if (iAmOwner || currentAuthRole !== 'member') {
      el.memberRecoveryBox.hidden = true;
      return;
    }
    el.memberRecoveryBox.hidden = false;
    try {
      const info = await api.getMemberRecovery();
      if (el.memberRecoveryCode) {
        el.memberRecoveryCode.textContent = info?.recoveryCode || '暂无找回码';
        el.memberRecoveryCode.dataset.code = info?.recoveryCode || '';
      }
      if (el.memberPinInput) {
        el.memberPinInput.placeholder = info?.hasPin ? '已启用重入暗号（留空保存可清除）' : '设置重入暗号（多人码防撞名）';
      }
    } catch {
      el.memberRecoveryBox.hidden = true;
    }
  }

  async function paintMembership() {
    const myEpoch = authEpoch;
    const me = await api.whoAmI();
    if (myEpoch !== authEpoch) return;
    const claimCard = $('ownerClaimFold');
    const roleBadge = $('ownerRoleBadge');
    if (!me) {
      iAmOwner = false;
      currentAuthRole = 'guest';
      currentMemberName = '';
      el.memberJoin.hidden = false;
      el.memberInfo.hidden = true;
      if (el.memberRecoveryBox) el.memberRecoveryBox.hidden = true;
      el.ownerPanel.hidden = true;
      el.libraryMaintFold.hidden = true;
      el.myRequests.hidden = true;
      if (el.probeSourcesBtn) el.probeSourcesBtn.hidden = siteRequiresAuth;
      if (el.sourceManageFold) el.sourceManageFold.hidden = siteRequiresAuth;
      if (el.lxTestBtn) el.lxTestBtn.hidden = siteRequiresAuth;
      if ($('sourceHealthBar')) $('sourceHealthBar').hidden = siteRequiresAuth;
      if (el.lxTestResult) el.lxTestResult.hidden = siteRequiresAuth;
      if ($('advancedSettingsFold')) $('advancedSettingsFold').hidden = siteRequiresAuth;
      if (claimCard) claimCard.hidden = false;
      if (roleBadge) roleBadge.textContent = '';
      paintSourceHealth(myEpoch);
      syncPwaManifestLink();
      return;
    }
    el.memberJoin.hidden = true;
    el.memberInfo.hidden = false;
    iAmOwner = Boolean(me.isOwner);
    currentAuthRole = me.isOwner ? 'owner' : 'member';
    currentMemberName = me.name || '';
    el.memberIdentity.textContent = `已加入 · ${me.name}${me.isOwner ? ' · 站长' : ''}`;
    if (claimCard) claimCard.hidden = Boolean(me.isOwner);
    if (roleBadge) roleBadge.textContent = me.isOwner ? '已认证' : '';
    if ($('advancedSettingsFold')) $('advancedSettingsFold').hidden = siteRequiresAuth && !me.isOwner;
    el.ownerPanel.hidden = !me.isOwner;
    el.libraryMaintFold.hidden = !me.isOwner;
    if (el.probeSourcesBtn) el.probeSourcesBtn.hidden = !me.isOwner;
    if (el.sourceManageFold) el.sourceManageFold.hidden = !me.isOwner;
    const hideOps = siteRequiresAuth && !me.isOwner;
    if (el.lxTestBtn) el.lxTestBtn.hidden = hideOps;
    if ($('sourceHealthBar')) $('sourceHealthBar').hidden = hideOps;
    if (el.lxTestResult) el.lxTestResult.hidden = hideOps;
    paintFavSyncState();
    syncPwaManifestLink();
    flushFav().catch(() => {});
    paintSourceHealth(myEpoch);
    if (me.isOwner) {
      if (el.memberRecoveryBox) el.memberRecoveryBox.hidden = true;
      paintOwnerPanel();
    } else {
      paintMemberRecovery();
      paintMyRequests();
    }
  }

  /** "Did it save?" answered in one line. */
  function paintFavSyncState() {
    const n = favQueueSize();
    el.favSyncState.textContent = n
      ? `收藏自动同步 · ${n} 项待上传`
      : '收藏自动同步 · 已是最新';
  }

  refreshRequests = () => {
    // Only if the panel is actually on screen; otherwise this is a request
    // nobody is waiting for.
    if (!el.settingsScrim.classList.contains('is-open')) return;
    // And not in the middle of a batch run: the rows are being decided one at
    // a time from a snapshot, so a repaint here only makes the list flicker
    // under a progress bar that is already reporting the same thing.
    if (approveRunning) return;
    if (iAmOwner) paintOwnerPanel();
    else paintMyRequests();
  };

  /**
   * Poll while the settings panel is open, and only then.
   *
   * A submission from one device has to show up on another, and there is no
   * push channel — so the alternative was closing and reopening the panel,
   * which is what "感觉有延迟" was. Bounded to a visible panel on a visible
   * page: a queue nobody is looking at does not need polling.
   */
  let requestPoll = 0;
  function startRequestPoll() {
    clearInterval(requestPoll);
    requestPoll = setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      refreshRequests();
    }, 15000);
  }
  function stopRequestPoll() {
    clearInterval(requestPoll);
    requestPoll = 0;
  }
  stopSettingsPoll = stopRequestPoll;

  /** A member's own queue, so a submitted song is visibly waiting. */
  async function paintMyRequests() {
    try {
      const { requests } = await api.libraryRequests();
      el.myRequests.hidden = requests.length === 0;
      el.myRequestList.textContent = '';
      for (const r of requests) {
        const row = document.createElement('div');
        row.className = 'sfile';
        const meta = document.createElement('span');
        meta.className = 'sfile__meta';
        const name = document.createElement('span');
        name.className = 'sfile__name';
        name.textContent = r.name || r.id;
        const sub = document.createElement('span');
        sub.className = 'sfile__sub';
        sub.textContent = `${r.artist || ''}${r.artist ? ' · ' : ''}${
          r.status === 'rejected' ? '已驳回' : '等待站长确认'
        }`;
        meta.append(name, sub);
        row.append(meta);
        el.myRequestList.append(row);
      }
    } catch {
      el.myRequests.hidden = true;
    }
  }

  async function paintOwnerPanel() {
    try {
      const [invites, members, queue] = await Promise.all([
        api.listInvites(),
        api.listMembers(),
        api.libraryRequests().catch(() => ({ requests: [] })),
      ]);

      // Pending uploads first: it is the only part of this panel that someone
      // is actively waiting on.
      const pending = queue.requests.filter((r) => r.status !== 'rejected');
      el.pendingCount.textContent = pending.length ? `${pending.length} 首待审申请` : '暂无待审申请';
      // The batch controls exist for a queue, not for one row: with a single
      // request 全部通过 and 通过 are the same button twice.
      el.approveTools.hidden = pending.length < 2 || approveRunning;
      approvePending = pending;
      el.requestList.textContent = '';
      for (const r of pending) {
        const row = document.createElement('div');
        row.className = 'sfile';
        const meta = document.createElement('span');
        meta.className = 'sfile__meta';
        const name = document.createElement('span');
        name.className = 'sfile__name';
        name.textContent = r.name || r.id;
        const sub = document.createElement('span');
        sub.className = 'sfile__sub';
        sub.textContent = `${r.artist || '未知歌手'} · ${r.member_name || '成员'}`;
        meta.append(name, sub);

        const decide = async (approve, btn) => {
          btn.disabled = true;
          try {
            await api.decideRequest(r.id, approve);
            toast(approve ? `已通过 · ${r.name || r.id}` : '已驳回');
            paintOwnerPanel();
            // The approved track is now in the library, so its numbers moved.
            paintStorage();
          } catch (err) {
            toast(err.message, 'error');
            btn.disabled = false;
          }
        };

        const ok = document.createElement('button');
        ok.type = 'button';
        ok.className = 'sfile__act sfile__act--ok';
        ok.textContent = '通过';
        ok.addEventListener('click', () => decide(true, ok));

        const no = document.createElement('button');
        no.type = 'button';
        no.className = 'sfile__act sfile__act--danger';
        no.textContent = '驳回';
        no.addEventListener('click', () => decide(false, no));

        row.append(meta, ok, no);
        el.requestList.append(row);
      }

      el.inviteList.textContent = '';
      for (const inv of invites) {
        const row = document.createElement('div');
        row.className = 'sfile';
        const meta = document.createElement('span');
        meta.className = 'sfile__meta';
        const name = document.createElement('span');
        name.className = 'sfile__name';
        name.textContent = inv.code;
        const sub = document.createElement('span');
        sub.className = 'sfile__sub';
        const uses = inv.max_uses === 0 ? '不限' : `${inv.used}/${inv.max_uses}`;
        sub.textContent = `已用 ${uses}${inv.label ? ' · ' + inv.label : ''}`;
        meta.append(name, sub);
        const copy = document.createElement('button');
        copy.type = 'button';
        copy.className = 'sfile__act';
        copy.textContent = '复制';
        copy.addEventListener('click', async () => {
          try {
            await navigator.clipboard.writeText(inv.code);
            toast(`已复制邀请码 · ${inv.code}`);
          } catch {
            toast(`邀请码：${inv.code}`);
          }
        });
        const copyLink = document.createElement('button');
        copyLink.type = 'button';
        copyLink.className = 'sfile__act';
        copyLink.textContent = '链接';
        copyLink.title = '复制直达邀请链接';
        copyLink.addEventListener('click', async () => {
          const shareUrl = `${location.origin}/?invite=${inv.code}`;
          try {
            await navigator.clipboard.writeText(shareUrl);
            toast(`已复制邀请链接 · ${inv.code}`);
          } catch {
            toast(`邀请链接：${shareUrl}`);
          }
        });
        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'sfile__act sfile__act--danger';
        del.textContent = '删除';
        del.addEventListener('click', async () => {
          // Two taps, because there is no undo and the button sits next to 复制.
          if (del.dataset.armed !== '1') {
            del.dataset.armed = '1';
            del.classList.add('is-armed');
            del.textContent = '确认删除';
            setTimeout(() => {
              if (!del.isConnected) return;
              del.dataset.armed = '';
              del.classList.remove('is-armed');
              del.textContent = '删除';
            }, 3000);
            return;
          }
          del.disabled = true;
          try {
            await api.deleteInvite(inv.code);
            // Deleting a code does not evict anyone who already used it; their
            // token is what authenticates them.
            toast(`已删除 ${inv.code}${inv.used ? '（已加入的成员不受影响）' : ''}`);
            paintOwnerPanel();
          } catch (err) {
            toast(err.message, 'error');
            del.disabled = false;
          }
        });

        row.append(meta, copy, copyLink, del);
        el.inviteList.append(row);
      }

      el.memberList.textContent = '';
      for (const m of members) {
        const row = document.createElement('div');
        row.className = 'sfile';
        const meta = document.createElement('span');
        meta.className = 'sfile__meta';
        const name = document.createElement('span');
        name.className = 'sfile__name';
        name.textContent = m.name + (m.is_owner ? ' · 站长' : '');
        const sub = document.createElement('span');
        sub.className = 'sfile__sub';
        const seen = m.last_seen ? new Date(m.last_seen).toLocaleDateString() : '';
        const invTag = m.invite_code ? ` · 码 ${m.invite_code}` : '';
        sub.textContent = `加入于 ${new Date(m.created_at).toLocaleDateString()}${seen ? ' · 最近 ' + seen : ''}${invTag}`;
        meta.append(name, sub);
        row.append(meta);
        if (!m.is_owner) {
          const recBtn = document.createElement('button');
          recBtn.type = 'button';
          recBtn.className = 'sfile__act';
          recBtn.textContent = '找回链接';
          recBtn.title = '生成并复制该成员的跨设备直达找回链接';
          recBtn.addEventListener('click', async () => {
            recBtn.disabled = true;
            try {
              const res = await api.createMemberRecoveryLink(m.id);
              const shareUrl = `${location.origin}/?invite=${res.recoveryCode}`;
              try {
                await navigator.clipboard.writeText(shareUrl);
                toast(`已复制 ${m.name} 的找回链接（${res.recoveryCode}）`);
              } catch {
                toast(`找回码：${res.recoveryCode}`);
              }
            } catch (err) {
              toast(err.message, 'error');
            } finally {
              recBtn.disabled = false;
            }
          });
          const del = document.createElement('button');
          del.type = 'button';
          del.className = 'sfile__act sfile__act--danger';
          del.textContent = '移除';
          del.addEventListener('click', async () => {
            if (del.dataset.armed !== '1') {
              del.dataset.armed = '1';
              del.classList.add('is-armed');
              del.textContent = '确认移除';
              setTimeout(() => {
                if (!del.isConnected) return;
                del.dataset.armed = '';
                del.classList.remove('is-armed');
                del.textContent = '移除';
              }, 3000);
              return;
            }
            del.disabled = true;
            try {
              await api.removeMember(m.id);
              toast(`已移除 ${m.name}`);
              paintOwnerPanel();
            } catch (err) {
              toast(err.message, 'error');
              del.disabled = false;
            }
          });
          row.append(recBtn, del);
        }
        el.memberList.append(row);
      }

      // The counts live in the summaries, so a folded list still says how much
      // is inside it.
      el.inviteCount.textContent = invites.length ? String(invites.length) : '';
      el.memberCount.textContent = members.length ? String(members.length) : '';
    } catch (err) {
      console.warn('[members] owner panel', err);
    }
  }

  /* ------------------------- batch approve / reject ------------------------- */

  /**
   * Approving is not a state change, it is a download: the Function goes and
   * fetches the audio into R2. So a queue of twenty is twenty waits, and the
   * only honest way to batch it is sequentially, with somewhere to look while
   * it happens and a way out.
   */
  let approvePending = [];
  let approveRunning = false;
  let approveCancel = false;

  async function runDecideAll(approve) {
    if (approveRunning) return;
    const todo = approvePending.slice();
    if (todo.length < 2) return;

    approveRunning = true;
    approveCancel = false;
    el.approveTools.hidden = true;
    el.approveProgress.hidden = false;
    el.approveCancelBtn.textContent = '取消';
    el.approveCancelBtn.disabled = false;
    el.approveFill.style.width = '0%';

    let done = 0;
    let ok = 0;
    const failed = [];

    const paint = (nowPlaying) => {
      el.approveFill.style.width = `${Math.round((done / todo.length) * 100)}%`;
      const verb = approve ? '通过' : '驳回';
      el.approveLabel.textContent = nowPlaying
        ? `${verb}中 ${done + 1}/${todo.length} · ${nowPlaying}`
        : `${verb} ${done}/${todo.length}`;
    };
    paint(todo[0].name || todo[0].id);

    for (const r of todo) {
      if (approveCancel) break;
      paint(r.name || r.id);
      try {
        await api.decideRequest(r.id, approve, done);
        ok += 1;
      } catch (err) {
        failed.push({ name: r.name || r.id, why: err.message });
        // Quota and auth failures apply to every remaining item, so grinding
        // through the rest just produces the same error nineteen more times
        // and, if approving, leaves the owner unsure what actually landed.
        if (/配额|quota|401|403|未配置/i.test(err.message)) {
          approveCancel = true;
          toast(err.message, 'error');
        }
      }
      done += 1;
      paint(null);
    }

    approveRunning = false;
    el.approveCancelBtn.disabled = true;
    const verb = approve ? '通过' : '驳回';
    if (failed.length) {
      // Names alone sent an owner hunting: "1 个失败：乌梅子酱" says nothing
      // about whether to retry, re-request at a lower quality, or give up. With
      // one failure there is room for the whole reason.
      el.approveLabel.textContent =
        failed.length === 1
          ? `${verb} ${ok}/${todo.length} · ${failed[0].name} 失败：${failed[0].why}`
          : `${verb} ${ok}/${todo.length} · ${failed.length} 个失败：${failed
              .slice(0, 3)
              .map((f) => f.name)
              .join('、')}${failed.length > 3 ? ' 等' : ''}`;
      toast(
        failed.length === 1 ? failed[0].why : `${failed.length} 个没能${verb}，剩下的还在列表里`,
        'error'
      );
    } else if (approveCancel) {
      el.approveLabel.textContent = `已取消 · ${verb}了 ${ok}/${todo.length}`;
      toast(`已停下，${verb}了 ${ok} 个`);
    } else {
      el.approveLabel.textContent = `${verb}完成 · ${ok}/${todo.length}`;
      toast(`已${verb} ${ok} 个`);
      // Nothing left to look at, so don't leave a finished bar sitting there.
      setTimeout(() => {
        if (!approveRunning) el.approveProgress.hidden = true;
      }, 2500);
    }

    // Whatever happened, the list and the storage numbers moved.
    paintOwnerPanel();
    if (approve) paintStorage();
  }

  el.approveCancelBtn.addEventListener('click', () => {
    approveCancel = true;
    el.approveCancelBtn.textContent = '停止中…';
    el.approveCancelBtn.disabled = true;
  });

  el.approveAllBtn.addEventListener('click', () => runDecideAll(true));

  // Two presses, because this one cannot be undone and the button sits next to
  // the one that can. The label says what the second press will do.
  let rejectArmed = false;
  let rejectDisarm = null;
  el.rejectAllBtn.addEventListener('click', () => {
    if (!rejectArmed) {
      rejectArmed = true;
      el.rejectAllBtn.textContent = `确认驳回 ${approvePending.length} 个`;
      el.rejectAllBtn.style.color = 'var(--danger)';
      clearTimeout(rejectDisarm);
      rejectDisarm = setTimeout(() => {
        rejectArmed = false;
        el.rejectAllBtn.textContent = '全部驳回';
        el.rejectAllBtn.style.color = '';
      }, 4000);
      return;
    }
    clearTimeout(rejectDisarm);
    rejectArmed = false;
    el.rejectAllBtn.textContent = '全部驳回';
    el.rejectAllBtn.style.color = '';
    runDecideAll(false);
  });

  // ---- Login gate handlers (mirror the settings join/claim) ----
  const parseInviteFromLocation = () => {
    try {
      const sp = new URLSearchParams(location.search);
      const qCode = (sp.get('invite') || sp.get('code') || '').trim().toUpperCase();
      if (/^(?:REC-)?[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(qCode)) return qCode;
      const m = location.pathname.match(/^\/((?:REC-)?[A-Za-z0-9]{4}-[A-Za-z0-9]{4})\/?$/);
      if (m) return m[1].toUpperCase();
    } catch {}
    return '';
  };

  const cleanTargetUrl = () => {
    try {
      const sp = new URLSearchParams(location.search);
      sp.delete('invite');
      sp.delete('code');
      const qs = sp.toString();
      return qs ? `/?${qs}` : '/';
    } catch {
      return '/';
    }
  };

  const prefillInviteInputs = () => {
    let code = parseInviteFromLocation();
    try {
      if (code) sessionStorage.setItem('vane.pendingInvite', code);
      else code = (sessionStorage.getItem('vane.pendingInvite') || '').trim().toUpperCase();
    } catch {}
    if (!code) return;
    if (el.gateCode && !el.gateCode.value.trim()) el.gateCode.value = code;
    if (el.inviteCodeInput && !el.inviteCodeInput.value.trim()) el.inviteCodeInput.value = code;
  };
  prefillInviteInputs();

  const cleanInviteLocation = () => {
    try {
      if (parseInviteFromLocation()) {
        history.replaceState(null, '', cleanTargetUrl());
      }
    } catch {}
  };

  async function completeAuthSession(member, { isOwner = false, fromGate = false } = {}) {
    gateShownForAuth = false;
    try { sessionStorage.removeItem('vane.pendingInvite'); } catch {}
    cleanInviteLocation();
    syncPwaManifestLink();
    const docEl = document.documentElement;
    if (docEl) {
      delete docEl.dataset.preGate;
      docEl.classList.remove('is-hydrating');
    }
    cloudTracks = [];
    await refreshCloudLibrary();
    try {
      const cloudFavs = await api.memberFavorites();
      if (cloudFavs.length) {
        const have = new Set(store.get().favorites.map((f) => String(f.id)));
        const merged = [...cloudFavs.filter((f) => !have.has(String(f.id))), ...store.get().favorites];
        if (!sameTrackSnapshotList(store.get().favorites, merged)) {
          store.set({ favorites: merged });
          favList.render(true);
          paintFavourites();
        }
      }
    } catch {}
    if (el.loginGate) el.loginGate.hidden = true;
    if (el.gateSecret) el.gateSecret.value = '';
    if (el.gateStatus) el.gateStatus.textContent = '';
    if (el.ownerSecretInput) el.ownerSecretInput.value = '';
    syncMainStageLanyardActivity();
    await paintMembership();
    if (isOwner) paintStorage();
    paintReadout();
    const audioEl = engine.element?.();
    if (audioEl && !audioEl.src && !store.get().playing && store.get().index >= 0) {
      engine.playIndex(store.get().index, { autoplay: false }).catch(() => {});
    }
    if (isOwner) {
      toast(member?.existing ? '已恢复站长身份' : '已解锁站长管理');
    } else if (!fromGate) {
      toast(member?.recovered ? `欢迎回来，${member.name}` : `欢迎，${member?.name || '成员'}`);
    } else {
      toast(member?.recovered ? `欢迎回来，${member.name}` : `欢迎，${member?.name || '朋友'}`);
    }
    maybeShowIosInstallHint();
  }

  el.gateJoinBtn.addEventListener('click', async () => {
    const code = el.gateCode.value.trim().toUpperCase();
    if (!code) { el.gateStatus.textContent = '请先填邀请码'; return; }
    el.gateJoinBtn.disabled = true;
    el.gateStatus.textContent = '正在核验…';
    try {
      const member = await api.joinWithInvite(code, el.gateName.value.trim(), el.gatePasskey?.value?.trim() || '');
      el.gateStatus.textContent = '验证通过，正在进入…';
      await completeAuthSession(member, { isOwner: false, fromGate: true });
    } catch (err) {
      el.gateStatus.textContent = err.message;
      const moreFold = $('gateMoreFold');
      if (moreFold && /暗号|口令|找回/.test(err?.message || '')) {
        moreFold.open = true;
        el.gatePasskey?.focus?.();
      }
    } finally {
      el.gateJoinBtn.disabled = false;
    }
  });
  el.gateClaimBtn.addEventListener('click', async () => {
    const secret = el.gateSecret.value.trim();
    if (!secret) { el.gateStatus.textContent = '请输入 OWNER_SECRET'; return; }
    el.gateClaimBtn.disabled = true;
    el.gateStatus.textContent = '认领中…';
    try {
      const owner = await api.bootstrapOwner(secret, el.gateName.value.trim() || 'Owner');
      siteRequiresAuth = true;
      el.gateStatus.textContent = '认领成功，正在加载乐库…';
      await completeAuthSession(owner, { isOwner: true, fromGate: true });
    } catch (err) {
      el.gateStatus.textContent = err.message;
    } finally {
      el.gateClaimBtn.disabled = false;
    }
  });

  el.joinBtn.addEventListener('click', async () => {
    const code = el.inviteCodeInput.value.trim().toUpperCase();
    if (!code) { el.joinStatus.textContent = '请输入邀请码或个人找回码'; return; }
    el.joinBtn.disabled = true;
    el.joinStatus.textContent = '加入中…';
    try {
      const member = await api.joinWithInvite(
        code,
        el.memberNameInput.value.trim(),
        el.memberPasskeyInput?.value?.trim() || ''
      );
      await completeAuthSession(member, { isOwner: false, fromGate: false });
      el.joinStatus.textContent = `已加入 · ${member.name}`;
    } catch (err) {
      el.joinStatus.textContent = err.message;
    }
    el.joinBtn.disabled = false;
  });

  el.copyRecoveryBtn.addEventListener('click', async () => {
    const code = el.memberRecoveryCode?.dataset?.code || el.memberRecoveryCode?.textContent || '';
    if (!code || code.includes('•')) return;
    try {
      await navigator.clipboard.writeText(code);
      toast(`已复制个人找回码 · ${code}`);
    } catch {
      toast(`个人找回码：${code}`);
    }
  });

  el.saveMemberPinBtn.addEventListener('click', async () => {
    const pin = el.memberPinInput?.value?.trim() || '';
    el.saveMemberPinBtn.disabled = true;
    try {
      const res = await api.saveMemberRecovery({ passkey: pin });
      el.memberPinInput.value = '';
      el.memberPinInput.placeholder = res.hasPin ? '已启用重入暗号（留空保存可清除）' : '设置重入暗号（多人码防撞名）';
      toast(res.hasPin ? '重入暗号已更新' : '重入暗号已清除');
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      el.saveMemberPinBtn.disabled = false;
    }
  });

  el.probeSourcesBtn.addEventListener('click', async () => {
    el.probeSourcesBtn.disabled = true;
    const prev = el.probeSourcesBtn.textContent;
    el.probeSourcesBtn.textContent = '探测中…';
    try {
      const r = await api.sourcesProbe();
      toast(r.bestNode ? `自动优选完成 · 当前最佳 ${r.bestNode}` : '探测完成');
      paintSourceHealth();
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      el.probeSourcesBtn.disabled = false;
      el.probeSourcesBtn.textContent = prev || '测速优选';
    }
  });

  el.addCustomSourceBtn.addEventListener('click', async () => {
    const name = el.customSourceName?.value?.trim() || '';
    const base = el.customSourceBase?.value?.trim() || '';
    const style = el.customSourceStyle?.value || 'path';
    const platforms = el.customSourcePlatforms?.value?.trim() || 'wy,tx,kg';
    if (!base) { toast('请输入备用源接口基地址 https://...', 'error'); return; }
    el.addCustomSourceBtn.disabled = true;
    el.addCustomSourceBtn.textContent = '验证中…';
    try {
      const r = await api.sourcesAdd({ name, base, style, platforms });
      el.customSourceName.value = '';
      el.customSourceBase.value = '';
      toast(`节点 ${r.name} 验证通过 (${r.verifiedMs || 0}ms) 并已自动启用`);
      paintSourceHealth();
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      el.addCustomSourceBtn.disabled = false;
      el.addCustomSourceBtn.textContent = '验证并添加';
    }
  });

  el.fault.addEventListener('click', () => {
    if (el.fault.dataset.retry === 'true') {
      engine.retryCurrentAlternate?.();
    }
  });

  el.claimOwnerBtn.addEventListener('click', async () => {
    const secret = el.ownerSecretInput.value.trim();
    if (!secret) { el.claimStatus.textContent = '请输入 OWNER_SECRET'; return; }
    el.claimOwnerBtn.disabled = true;
    el.claimStatus.textContent = '认领中…';
    try {
      const owner = await api.bootstrapOwner(secret, el.memberNameInput.value.trim() || 'Owner');
      siteRequiresAuth = true;
      await completeAuthSession(owner, { isOwner: true, fromGate: false });
      el.claimStatus.textContent = owner.existing ? '已恢复 Owner' : '已成为 Owner';
    } catch (err) {
      el.claimStatus.textContent = err.message;
    }
    el.claimOwnerBtn.disabled = false;
  });

  el.gateCode.addEventListener('keydown', (e) => e.key === 'Enter' && el.gateJoinBtn.click());
  el.gateName.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    if (el.gateSecret.value.trim()) el.gateClaimBtn.click();
    else el.gateJoinBtn.click();
  });
  el.gateSecret.addEventListener('keydown', (e) => e.key === 'Enter' && el.gateClaimBtn.click());
  el.inviteCodeInput.addEventListener('keydown', (e) => e.key === 'Enter' && el.joinBtn.click());
  el.memberNameInput.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    if (el.ownerSecretInput.value.trim()) el.claimOwnerBtn.click();
    else el.joinBtn.click();
  });
  el.ownerSecretInput.addEventListener('keydown', (e) => e.key === 'Enter' && el.claimOwnerBtn.click());

  // Two halves of the same idea, and both are needed.
  //
  // These are not the same thing as 恢复到收藏 in the cloud-library section,
  // which is a common enough confusion to be worth stating: that one copies
  // tracks whose AUDIO is in R2 into your favourites. These move the favourites
  // LIST itself — names and artists, no audio — between this device and your
  // member record on the server, which is what makes it follow you.
  // Favourites sync on their own; this is the "do it now" for peace of mind.
  el.favSyncNowBtn.addEventListener('click', async () => {
    el.favSyncNowBtn.disabled = true;
    const result = await flushFav({ quiet: false });
    paintFavSyncState();
    if (result) toast(`已同步 · 云端 ${result.length} 首`);
    el.favSyncNowBtn.disabled = false;
  });

  el.memberLogoutBtn.addEventListener('click', () => {
    authEpoch += 1;
    api.setMemberToken('');
    gateShownForAuth = false;
    cloudTracks = [];
    store.set({ libraryIds: new Set() });
    syncPwaManifestLink();
    setIosInstallUrlActive(false);
    engine.stop?.();
    stopRequestPoll();
    if (el.settingsScrim?.classList.contains('is-open')) {
      closeScrim(el.settingsScrim);
    }
    toast('已退出');
    paintMembership();
    if (siteRequiresAuth && el.loginGate) {
      document.documentElement.dataset.preGate = '1';
      el.loginGate.hidden = false;
      syncMainStageLanyardActivity();
      if (el.gateStatus) el.gateStatus.textContent = '';
    }
  });

  el.createInviteBtn.addEventListener('click', async () => {
    if (el.createInviteBtn.disabled) return;
    el.createInviteBtn.disabled = true;
    try {
      const rawMax = Number(el.inviteUsesSelect?.value ?? 1);
      const maxUses = rawMax === 0 ? 0 : (Math.max(1, rawMax) || 1);
      const invite = await api.createInvite({ maxUses });
      const shareUrl = `${location.origin}/?invite=${invite.code}`;
      toast(`已生成邀请码：${invite.code}`);
      try {
        await navigator.clipboard.writeText(shareUrl);
        toast(`已复制邀请链接 · ${invite.code}`);
      } catch {}
      paintOwnerPanel();
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      el.createInviteBtn.disabled = false;
    }
  });

  el.libraryRestoreBtn.addEventListener('click', restoreCloudToFavorites);
  el.cloudRestoreFavBtn.addEventListener('click', restoreCloudToFavorites);
  el.cloudPlayAllBtn.addEventListener('click', () => {
    const rows = filterTrackItems(cloudTracks);
    if (!rows.length) {
      toast(cloudTracks.length ? '没有匹配筛选的云端歌曲' : '云端曲库为空');
      return;
    }
    loadTracks(rows, { name: '云端曲库' });
    if (isNarrow()) raisePanel(false);
  });
  el.cloudQueueBtn.addEventListener('click', () => {
    const rows = filterTrackItems(cloudTracks);
    if (!rows.length) {
      toast(cloudTracks.length ? '没有匹配筛选的云端歌曲' : '云端曲库为空');
      return;
    }
    const added = queueAll(rows, '云端曲库');
    toast(added ? `已加入队列 ${added} 首` : '云端歌曲都已在队列里');
  });

  el.libraryRepairBtn.addEventListener('click', async () => {
    // Use the union of favourites and queue as the metadata source — those have
    // real names. The server only fills rows whose name is currently empty.
    const known = [...store.get().favorites, ...store.get().tracks];
    const seen = new Set();
    const tracks = [];
    for (const t of known) {
      const key = String(t.id);
      if (t.name && !seen.has(key)) { seen.add(key); tracks.push({ id: t.id, name: t.name, artist: t.artist, album: t.album, cover: t.cover }); }
    }
    if (!tracks.length) { toast('本地没有可用于修复的歌曲信息'); return; }
    el.libraryRepairBtn.disabled = true;
    try {
      const r = await api.libraryRepair(tracks);
      toast(r.fixed ? `已修复 ${r.fixed} 首` : '没有需要修复的歌曲');
      paintStorage();
    } catch (err) {
      toast(err.message, 'error');
    }
    el.libraryRepairBtn.disabled = false;
  });

  // Surface tracks whose stored audio is suspiciously short — a truncated
  // download or a preview clip rather than the full song. They're loaded into
  // the queue so you can listen, then re-download or re-ingest a good copy.
  // Filter the cloud-library list down to suspiciously short tracks rather than
  // hijacking the queue — the previous version called loadTracks, which threw
  // away whatever you were listening to. Each row keeps its own play and delete
  // buttons, so a bad copy can be auditioned and removed in place.
  const DEFAULT_DANGER_NOTE = '点「过短曲目」或「可疑版本」可展开筛查列表；清理操作不可撤销。';
  const setDangerNote = (msg) => {
    const noteEl = $('libraryDangerNote');
    if (noteEl) noteEl.textContent = msg || DEFAULT_DANGER_NOTE;
  };

  let shortFilterOn = false;
  let shortList = [];
  let suspectFilterOn = false;

  const resetDiagnosticFilters = () => {
    shortFilterOn = false;
    shortList = [];
    suspectFilterOn = false;
    el.libraryShortBtn.classList.remove('is-on');
    el.libraryShortBtn.textContent = '过短曲目';
    el.libraryShortDelBtn.hidden = true;
    el.librarySuspectBtn.classList.remove('is-on');
    el.librarySuspectBtn.textContent = '可疑版本';
    el.libraryList.textContent = '';
    setDangerNote(DEFAULT_DANGER_NOTE);
  };

  el.libraryShortBtn.addEventListener('click', async () => {
    if (shortFilterOn) {
      resetDiagnosticFilters();
      paintStorage();
      return;
    }
    if (suspectFilterOn) resetDiagnosticFilters();
    el.libraryShortBtn.disabled = true;
    try {
      const lib = await api.library();
      const SHORT_BYTES = 2 * 60 * 1024 * 16;
      const short = (lib.tracks || []).filter((t) => Number(t.bytes) > 0 && Number(t.bytes) < SHORT_BYTES);
      if (!short.length) {
        toast('云端没有过短的曲目');
        setDangerNote('检测完成：未发现小于 2 分钟的过短音频文件。');
        el.libraryShortBtn.disabled = false;
        return;
      }
      shortFilterOn = true;
      shortList = short;
      el.libraryShortBtn.classList.add('is-on');
      el.libraryShortBtn.textContent = `过短 ${short.length} · 收起`;
      el.libraryShortDelBtn.hidden = false;
      el.libraryShortDelBtn.textContent = `删除过短 (${short.length})`;
      paintLibraryList(short);
      setDangerNote(`已筛出 ${short.length} 首疑似试听片段或残缺音频，试听确认后可单删或一键清理。`);
    } catch (err) {
      toast(err.message, 'error');
    }
    el.libraryShortBtn.disabled = false;
  });

  let shortDelArmed = false;
  let shortDelTimer = 0;
  el.libraryShortDelBtn.addEventListener('click', async () => {
    if (!shortList.length) return;
    if (!shortDelArmed) {
      shortDelArmed = true;
      el.libraryShortDelBtn.textContent = `确认删 ${shortList.length} 首？`;
      el.libraryShortDelBtn.classList.add('is-armed');
      clearTimeout(shortDelTimer);
      shortDelTimer = setTimeout(() => {
        shortDelArmed = false;
        el.libraryShortDelBtn.textContent = `删除过短 (${shortList.length})`;
        el.libraryShortDelBtn.classList.remove('is-armed');
      }, 3000);
      return;
    }
    clearTimeout(shortDelTimer);
    shortDelArmed = false;
    el.libraryShortDelBtn.classList.remove('is-armed');
    el.libraryShortDelBtn.disabled = true;

    const total = shortList.length;
    let done = 0, failed = 0;
    for (const t of shortList) {
      try { await api.libraryRemove(t.id); done += 1; } catch { failed += 1; }
      el.libraryShortDelBtn.textContent = `删除中 ${done + failed}/${total}`;
    }
    el.libraryShortDelBtn.disabled = false;
    resetDiagnosticFilters();
    toast(failed ? `已删除 ${done} 首，${failed} 首失败` : `已删除 ${done} 首过短曲目`);
    paintStorage();
  });

  let purgeArmed = false;
  let purgeTimer = 0;
  el.librarySuspectBtn.addEventListener('click', async () => {
    if (suspectFilterOn) {
      resetDiagnosticFilters();
      paintStorage();
      return;
    }
    if (shortFilterOn) resetDiagnosticFilters();
    el.librarySuspectBtn.disabled = true;
    try {
      const lib = await api.library();
      const favByName = new Map();
      for (const f of store.get().favorites) {
        if (f.name) favByName.set(`${f.name}`.toLowerCase(), f);
      }

      const suspect = (lib.tracks || []).filter((t) => {
        if (looksSuspect(t)) return true;
        const fav = favByName.get(`${t.name || ''}`.toLowerCase());
        if (fav && fav.artist && t.artist && !t.artist.includes(fav.artist) && !fav.artist.includes(t.artist)) {
          return true;
        }
        return false;
      });

      if (!suspect.length) {
        toast('没有发现可疑版本');
        setDangerNote('检测完成：未发现疑似翻唱、伴奏或歌手不符曲目。');
        el.librarySuspectBtn.disabled = false;
        return;
      }
      suspectFilterOn = true;
      el.librarySuspectBtn.classList.add('is-on');
      el.librarySuspectBtn.textContent = `可疑 ${suspect.length} · 收起`;
      paintLibraryList(suspect);
      setDangerNote(`已筛出 ${suspect.length} 首可能是翻唱、伴奏或歌手不符曲目，试听确认后可单删。`);
    } catch (err) {
      toast(err.message, 'error');
    }
    el.librarySuspectBtn.disabled = false;
  });

  el.libraryPurgeBtn.addEventListener('click', async () => {
    if (!purgeArmed) {
      purgeArmed = true;
      el.libraryPurgeBtn.textContent = '确认清理？';
      el.libraryPurgeBtn.classList.add('is-armed');
      clearTimeout(purgeTimer);
      purgeTimer = setTimeout(() => {
        purgeArmed = false;
        el.libraryPurgeBtn.textContent = '清理无名';
        el.libraryPurgeBtn.classList.remove('is-armed');
      }, 3000);
      return;
    }
    clearTimeout(purgeTimer);
    purgeArmed = false;
    el.libraryPurgeBtn.classList.remove('is-armed');
    el.libraryPurgeBtn.textContent = '清理中…';
    el.libraryPurgeBtn.disabled = true;
    try {
      const r = await api.libraryPurge();
      toast(r.removed ? `已清理 ${r.removed} 首无名曲目` : '没有需要清理的无名曲目');
      paintStorage();
    } catch (err) {
      toast(err.message, 'error');
    }
    el.libraryPurgeBtn.disabled = false;
    el.libraryPurgeBtn.textContent = '清理无名';
  });

  let pruneArmed = false;
  let pruneTimer = 0;
  el.libraryPruneBtn.addEventListener('click', async () => {
    if (!pruneArmed) {
      pruneArmed = true;
      el.libraryPruneBtn.textContent = '确认清理？';
      el.libraryPruneBtn.classList.add('is-armed');
      clearTimeout(pruneTimer);
      pruneTimer = setTimeout(() => {
        pruneArmed = false;
        el.libraryPruneBtn.textContent = '清理久未播';
        el.libraryPruneBtn.classList.remove('is-armed');
      }, 3000);
      return;
    }
    clearTimeout(pruneTimer);
    pruneArmed = false;
    el.libraryPruneBtn.classList.remove('is-armed');
    el.libraryPruneBtn.textContent = '清理中…';
    el.libraryPruneBtn.disabled = true;
    try {
      const r = await api.libraryPrune();
      toast(r.evicted.length ? `已清理 ${r.evicted.length} 首久未播曲目` : '云端容量充裕，无需淘汰久未播曲目');
      paintStorage();
    } catch (err) {
      toast(err.message, 'error');
    }
    el.libraryPruneBtn.disabled = false;
    el.libraryPruneBtn.textContent = '清理久未播';
  });

  el.qualityChip.addEventListener('click', (e) => {
    e.stopPropagation();
    if (!el.volPop.hidden) closeVolPop();
    if (el.qualityPop.hidden) openQualityPop();
    else closeQualityPop();
  });
  el.volBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (el.volPop.hidden) openVolPop();
    else closeVolPop();
  });
  el.volRange.addEventListener('input', () => {
    const v = Math.max(0, Math.min(100, Number(el.volRange.value) || 0)) / 100;
    engine.setVolume(v);
    paintVolume();
  });
  el.volMuteBtn.addEventListener('click', () => {
    const cur = store.get().volume ?? 1;
    engine.setVolume(cur > 0.01 ? 0 : (lastAudibleVol > 0.05 ? lastAudibleVol : 1));
    paintVolume();
  });
  document.addEventListener('click', (e) => {
    if (!el.qualityPop.hidden && !el.qualityPop.contains(e.target)) closeQualityPop();
    if (!el.volPop.hidden && !el.volPop.contains(e.target) && !el.volBtn.contains(e.target)) closeVolPop();
  });

  // ---- Batch import ----
  /**
   * Smart line parser: handles three formats:
   * 1. "歌名 - 歌手" (one per line, the explicit format)
   * 2. Raw pasted text from a music app webpage, where songs appear as
   *    consecutive lines of name, artist, quality tags, etc.
   * 3. Just song names, one per line
   */
  /**
   * Accepts three formats:
   * 1. JSON from KuGou's API response (data.info[].name = "Artist - Song")
   * 2. "歌名 - 歌手" lines
   * 3. Raw pasted text from a music webpage
   */
  function parseLines(raw) {
    const joined = raw.join('\n').trim();

    // ---- Format 1: JSON (pasted from DevTools Response tab) ----
    if (joined.startsWith('{') || joined.startsWith('[')) {
      try {
        let json = JSON.parse(joined);
        // KuGou: { data: { info: [ { name: "Artist - Song" } ] } }
        const list = json?.data?.info || json?.info || json?.data?.songs || json?.songs || (Array.isArray(json) ? json : []);
        if (list.length) {
          return list.map(item => {
            // KuGou uses "Artist - SongName" in the name field
            const n = item.name || item.song_name || item.songname || item.filename || '';
            const parts = n.split(/\s-\s/);
            if (parts.length >= 2) {
              return { name: parts.slice(1).join(' - ').trim(), artist: parts[0].trim(), cover: item.album_sizable_cover || item.cover || '' };
            }
            return { name: n.trim(), artist: item.singer_name || item.singername || item.author_name || '', cover: item.cover || '' };
          }).filter(s => s.name);
        }
      } catch { /* not valid JSON, fall through */ }
    }

    const lines = raw
      .map((l) => l.trim().replace(/^\s*(?:\d{1,3}[.、)\]]\s*|[•·*]\s+)/, '').trim())
      .filter((l) => l && !l.startsWith('#'));

    // ---- Format 1.5: Tracklist with leading timestamps ("3:56 阿杜 撕夜", "[01:02:30] 刀郎 2002年的第一场雪") ----
    const tsRe = /^\s*\[?\d{1,2}[:：]\d{2}(?:[:：]\d{2})?\]?\s*[-–—·.:：]?\s*/;
    const parseOneLine = (line, forceSpaceArtistTitle = false) => {
      const hadTs = tsRe.test(line);
      const body = line.replace(tsRe, '').trim();
      if (!body) return null;
      if (/\s*[-–—]\s/.test(body)) {
        const parts = body.split(/\s*[-–—]\s/);
        return { name: parts[0].trim(), artist: parts.slice(1).join(' - ').trim() };
      }
      if (hadTs || forceSpaceArtistTitle) {
        const toks = body.split(/\s+/).filter(Boolean);
        if (toks.length >= 2) {
          // Tracklists like "3:56 阿杜 撕夜" or "17:23 刀郎 2002年的第一场雪" list Artist first, then Title.
          return { artist: toks[0].trim(), name: toks.slice(1).join(' ').trim() };
        }
      }
      return { name: body, artist: '', hadTs };
    };

    const tsCount = lines.filter((l) => tsRe.test(l)).length;
    if (tsCount >= Math.max(1, Math.floor(lines.length * 0.3))) {
      return lines
        .map((l) => parseOneLine(l, false))
        .filter((x) => x && x.name)
        .map(({ name, artist }) => ({ name, artist }));
    }

    // ---- Format 2: "歌名 - 歌手" lines ----
    if (lines.filter((l) => /\s*[-–—]\s/.test(l)).length > lines.length * 0.3) {
      return lines
        .map((l) => parseOneLine(l, false))
        .filter((x) => x && x.name)
        .map(({ name, artist }) => ({ name, artist }));
    }

    // ---- Format 2.5: Clean "歌手 歌名" whitespace-separated lines (2+ tokens, no noise) ----
    const noise = /^(Hi-Res|SQ|VIP|HQ|标准|无损|独家|MV|\d+首歌曲?|\d+万|播放|下载|收藏|分享|更多|\.\.\.|\d+:\d+|评论|歌词)$/i;
    const cleaned = lines.filter((l) => !noise.test(l) && l.length > 1 && l.length < 80);
    const spaceSplitCount = cleaned.filter((l) => l.split(/\s+/).filter(Boolean).length === 2).length;
    if (cleaned.length >= 2 && spaceSplitCount >= cleaned.length * 0.6) {
      return cleaned
        .map((l) => parseOneLine(l, true))
        .filter((x) => x && x.name)
        .map(({ name, artist }) => ({ name, artist }));
    }

    // ---- Format 3: raw webpage text ----
    const songs = [];
    let i = 0;
    while (i < cleaned.length) {
      const name = cleaned[i];
      const next = cleaned[i + 1];
      if (next && next.length < name.length * 1.5 && !next.includes('(') && !next.includes('（') && !/^\d/.test(next) && !tsRe.test(name)) {
        songs.push({ name, artist: next });
        i += 2;
      } else {
        const one = parseOneLine(name, false);
        if (one?.name) songs.push({ name: one.name, artist: one.artist });
        i += 1;
      }
    }
    return songs;
  }

  let batchRunning = false;
  let batchCancel = false;

  const normBatchKey = (str) =>
    String(str || '')
      .toLowerCase()
      .replace(/[（(\[【][^）)\]】]*[）)\]】]/g, '')
      .replace(/[\s\u00a0·・'"`~!?,.;:，。！？、：；“”‘’\-–—\/&]/g, '')
      .trim();

  const artistTokensMatch = (wantArtist, candArtist) => {
    const want = String(wantArtist || '').split(/[\/,，、&;]/).map(normBatchKey).filter(Boolean);
    const cand = String(candArtist || '').split(/[\/,，、&;]/).map(normBatchKey).filter(Boolean);
    if (!want.length || !cand.length) return false;
    return want.some((w) => cand.some((c) => c === w || (w.length >= 2 && (c.includes(w) || w.includes(c)))));
  };

  const trackDedupKey = (name, artist) => `${normBatchKey(name)}::${normBatchKey(artist)}`;

  const setBatchProgress = (done, total) => {
    if (!el.batchProgress || !el.batchProgressFill || !el.batchProgressPct) return;
    if (total <= 0) {
      el.batchProgress.hidden = true;
      el.batchProgressFill.style.width = '0%';
      el.batchProgressPct.textContent = '0%';
      return;
    }
    const pct = Math.max(0, Math.min(100, Math.round((done / total) * 100)));
    el.batchProgress.hidden = false;
    el.batchProgressFill.style.width = `${pct}%`;
    el.batchProgressPct.textContent = `${pct}%`;
  };

  const pickBestBatchMatch = (results, query, artist) => {
    if (!Array.isArray(results) || !results.length) return null;
    const qNorm = normBatchKey(query);
    if (artist) {
      const exactBoth = results.find((r) => normBatchKey(r.name) === qNorm && artistTokensMatch(artist, r.artist));
      if (exactBoth) return exactBoth;
      const containsBoth = results.find((r) => {
        const rn = normBatchKey(r.name);
        return rn && qNorm && (rn.includes(qNorm) || qNorm.includes(rn)) && artistTokensMatch(artist, r.artist);
      });
      if (containsBoth) return containsBoth;
      // Never silently insert a cover or unrelated track when the user specified an artist.
      return null;
    }
    const exactTitle = results.find((r) => normBatchKey(r.name) === qNorm);
    if (exactTitle) return exactTitle;
    const partialTitle = results.find((r) => {
      const rn = normBatchKey(r.name);
      return rn && qNorm && (rn.includes(qNorm) || qNorm.includes(rn));
    });
    return partialTitle || null;
  };

  async function batchImport(lines) {
    if (batchRunning) {
      batchCancel = true;
      el.batchImportBtn.textContent = '停止中…';
      el.batchImportBtn.disabled = true;
      return;
    }
    const clean = parseLines(lines);
    if (!clean.length) { toast('没有可导入的歌曲'); return; }
    batchRunning = true;
    batchCancel = false;
    el.batchImportBtn.textContent = '停止导入';
    el.batchImportBtn.disabled = false;
    if (el.batchClearBtn) el.batchClearBtn.disabled = true;
    if (el.batchReport) {
      el.batchReport.hidden = true;
      el.batchReport.textContent = '';
    }
    setBatchProgress(0, clean.length);

    // Dedup against favourites, current queue, AND songs added in this batch (normalized)
    const favKeys = new Set(store.get().favorites.map((f) => trackDedupKey(f.name, f.artist)));
    const queueKeys = new Set(store.get().tracks.map((t) => trackDedupKey(t.name, t.artist)));
    const existing = new Set([...favKeys, ...queueKeys]);

    const added = [];
    const dupNames = [];
    const missedNames = [];
    for (let i = 0; i < clean.length; i++) {
      if (batchCancel) break;
      const { name: query, artist } = clean[i];
      const displayLabel = artist ? `${query} - ${artist}` : query;
      if (!query) {
        missedNames.push('（空行）');
        setBatchProgress(i + 1, clean.length);
        continue;
      }
      el.batchStatus.textContent = `${i + 1}/${clean.length} · 正在匹配「${displayLabel}」…`;
      try {
        const searchTerm = artist ? `${query} ${artist}` : query;
        const primarySrc = store.get().source;
        let results = await api.search(searchTerm, primarySrc);
        let best = pickBestBatchMatch(results, query, artist);
        if (!best && el.batchMultiSource?.checked) {
          for (const src of ['kg', '163', 'qq']) {
            if (src === primarySrc) continue;
            results = await api.search(searchTerm, src);
            best = pickBestBatchMatch(results, query, artist);
            if (best) break;
          }
        }
        if (!best) {
          missedNames.push(displayLabel);
          setBatchProgress(i + 1, clean.length);
          continue;
        }
        const key = trackDedupKey(best.name, best.artist);
        if (existing.has(key)) {
          dupNames.push(`${best.name}${best.artist ? ' - ' + best.artist : ''}`);
          setBatchProgress(i + 1, clean.length);
          continue;
        }
        existing.add(key);
        added.push({ id: best.id, name: best.name, artist: best.artist, album: best.album || '', cover: best.cover || '', source: best.source || '' });

        // Update the queue every 5 tracks so progress is visible
        if (added.length % 5 === 0) {
          store.set({ tracks: [...store.get().tracks, ...added.slice(-5)], playlistName: '导入' });
          queueList.render(true);
          paintContext();
        }
      } catch {
        missedNames.push(displayLabel);
      }
      setBatchProgress(i + 1, clean.length);
      await new Promise((r) => setTimeout(r, 300));
    }

    // Final: add remaining tracks to the queue
    if (added.length) {
      const remainder = added.slice(Math.floor(added.length / 5) * 5);
      if (remainder.length) {
        store.set({ tracks: [...store.get().tracks, ...remainder], playlistName: '导入' });
      }
      queueList.render(true);
      paintContext();
    }

    el.batchImportBtn.disabled = false;
    el.batchImportBtn.textContent = '开始导入';
    batchRunning = false;
    if (el.batchClearBtn) {
      el.batchClearBtn.disabled = false;
      el.batchClearBtn.hidden = !el.batchInput.value && !el.batchStatus.textContent;
    }

    const reportLines = [];
    if (dupNames.length) reportLines.push(`重复跳过（${dupNames.length}）：${dupNames.slice(0, 10).join('、')}${dupNames.length > 10 ? '…' : ''}`);
    if (missedNames.length) reportLines.push(`未找到或歌手不符（${missedNames.length}）：${missedNames.slice(0, 10).join('、')}${missedNames.length > 10 ? '…' : ''}`);
    if (el.batchReport) {
      if (reportLines.length) {
        el.batchReport.textContent = reportLines.join('\n');
        el.batchReport.hidden = false;
      } else {
        el.batchReport.textContent = '';
        el.batchReport.hidden = true;
      }
    }

    const summary = `已入队列 ${added.length} 首${dupNames.length ? ` · 重复跳过 ${dupNames.length} 首` : ''}${missedNames.length ? ` · 未匹配 ${missedNames.length} 首` : ''}`;
    if (batchCancel) {
      el.batchStatus.textContent = `已停止 · ${summary}`;
      toast(`已停止导入 · 已入队列 ${added.length} 首`);
    } else {
      el.batchStatus.textContent = `完成 · ${summary}`;
      if (added.length && !dupNames.length && !missedNames.length) {
        toast(`${added.length} 首已全部精准入队列`);
        if (el.batchImportScrim?.classList.contains('is-open')) closeScrim(el.batchImportScrim);
        closeScrim(el.settingsScrim);
        showView('queue');
        raisePanel(true);
      } else if (added.length) {
        toast(`已入队列 ${added.length} 首，详情见导入弹窗`);
      }
    }
    batchCancel = false;
  }


  // Copy the KuGou extraction script to clipboard
  const copyScriptBtn = $('copyKugouScript');
  const scriptEl = $('kugouScript');
  if (copyScriptBtn && scriptEl) {
    copyScriptBtn.addEventListener('click', async () => {
      scriptEl.select();
      try {
        await navigator.clipboard.writeText(scriptEl.value);
      } catch {
        document.execCommand('copy');
      }
      copyScriptBtn.textContent = '已复制';
      setTimeout(() => { copyScriptBtn.textContent = '酷狗脚本'; }, 1500);
    });
  }

  let batchMode = 'paste';
  const setBatchMode = (mode) => {
    batchMode = mode === 'single' ? 'single' : 'paste';
    el.batchModePick?.querySelectorAll('button[data-batch-mode]').forEach((b) => {
      const on = b.dataset.batchMode === batchMode;
      b.setAttribute('aria-pressed', String(on));
      b.setAttribute('aria-selected', String(on));
    });
    if (el.batchPastePane) el.batchPastePane.hidden = batchMode !== 'paste';
    if (el.batchSinglePane) el.batchSinglePane.hidden = batchMode !== 'single';
  };

  const renderBatchPreview = () => {
    const rawText = el.batchInput?.value || '';
    const parsed = rawText.trim() ? parseLines(rawText.split('\n')) : [];
    if (el.batchClearBtn) {
      el.batchClearBtn.hidden = !rawText && !el.batchStatus?.textContent;
      el.batchClearBtn.disabled = batchRunning;
    }
    if (el.batchCountLabel) {
      el.batchCountLabel.textContent = parsed.length ? `已识别 ${parsed.length} 首` : '尚未填入歌曲';
    }
    if (el.batchPreviewCount) {
      el.batchPreviewCount.textContent = `已识别 ${parsed.length} 首`;
    }
    if (!el.batchPreview || !el.batchPreviewList) return;
    if (!parsed.length) {
      el.batchPreview.hidden = true;
      el.batchPreviewList.textContent = '';
      return;
    }
    el.batchPreview.hidden = false;
    el.batchPreviewList.textContent = '';
    const maxPreview = 40;
    parsed.slice(0, maxPreview).forEach((item, idx) => {
      const row = document.createElement('div');
      row.className = 'batch-preview__item';
      const meta = document.createElement('span');
      meta.className = 'batch-preview__meta';
      const title = document.createElement('b');
      title.textContent = item.name;
      meta.append(title);
      if (item.artist) {
        const artist = document.createElement('em');
        artist.textContent = item.artist;
        meta.append(artist);
      }
      const rm = document.createElement('button');
      rm.type = 'button';
      rm.className = 'batch-preview__rm';
      rm.setAttribute('aria-label', `剔除 ${item.name}`);
      rm.textContent = '×';
      rm.addEventListener('click', () => {
        if (batchRunning) return;
        const nextList = parsed.filter((_, j) => j !== idx);
        el.batchInput.value = nextList
          .map((x) => (x.artist ? `${x.name} - ${x.artist}` : x.name))
          .join('\n');
        renderBatchPreview();
      });
      row.append(meta, rm);
      el.batchPreviewList.append(row);
    });
    if (parsed.length > maxPreview) {
      const more = document.createElement('p');
      more.className = 'opt__note num';
      more.textContent = `其余 ${parsed.length - maxPreview} 首已就绪，点「开始导入」一并处理`;
      el.batchPreviewList.append(more);
    }
  };

  const syncBatchClearBtn = () => {
    renderBatchPreview();
  };

  el.openBatchImportBtn?.addEventListener('click', () => {
    if (el.batchImportScrim) {
      renderBatchPreview();
      openScrim(el.batchImportScrim);
    }
  });
  el.batchImportClose?.addEventListener('click', () => {
    if (el.batchImportScrim) closeScrim(el.batchImportScrim);
  });
  el.batchImportScrim?.addEventListener('click', (e) => {
    if (e.target === el.batchImportScrim) closeScrim(el.batchImportScrim);
  });
  el.batchModePick?.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-batch-mode]');
    if (!btn) return;
    setBatchMode(btn.dataset.batchMode);
    if (btn.dataset.batchMode === 'single') {
      el.batchSingleInput?.focus?.({ preventScroll: true });
    }
  });

  const appendSingleBatchSong = () => {
    const raw = cleanSearchPaste(el.batchSingleInput?.value || '');
    if (!raw) return;
    const prev = el.batchInput.value.trim();
    el.batchInput.value = prev ? `${prev}\n${raw}` : raw;
    el.batchSingleInput.value = '';
    renderBatchPreview();
    toast(`已加入待导列表：${raw}`);
  };
  el.batchSingleAddBtn?.addEventListener('click', appendSingleBatchSong);
  el.batchSingleInput?.addEventListener('keydown', (e) => {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      appendSingleBatchSong();
    }
  });

  el.batchPasteBtn?.addEventListener('click', async () => {
    if (batchRunning) return;
    try {
      if (!navigator.clipboard?.readText) throw new Error('clipboard unsupported');
      const clip = await navigator.clipboard.readText();
      const text = String(clip || '').trim();
      if (!text) {
        toast('剪贴板是空的，先去复制歌单吧');
        return;
      }
      el.batchInput.value = text;
      setBatchMode('paste');
      renderBatchPreview();
      const n = parseLines(text.split('\n')).length;
      toast(n ? `已从剪贴板识别 ${n} 首歌曲` : '已填入剪贴板内容');
    } catch {
      setBatchMode('paste');
      el.batchInput?.focus?.({ preventScroll: true });
      toast('浏览器未允许读取剪贴板，请长按输入框点「粘贴」');
    }
  });

  el.batchInput.addEventListener('input', syncBatchClearBtn);
  el.batchClearBtn?.addEventListener('click', () => {
    if (batchRunning) return;
    el.batchInput.value = '';
    if (el.batchSingleInput) el.batchSingleInput.value = '';
    if (el.batchStatus) el.batchStatus.textContent = '';
    if (el.batchReport) {
      el.batchReport.textContent = '';
      el.batchReport.hidden = true;
    }
    setBatchProgress(0, 0);
    syncBatchClearBtn();
    toast('已清空待导歌单');
  });

  el.batchImportBtn.addEventListener('click', () => {
    if (batchRunning) {
      batchImport([]);
      return;
    }
    const text = el.batchInput.value;
    if (!text.trim()) { toast('请先粘贴剪贴板或添加歌曲'); return; }
    syncBatchClearBtn();
    batchImport(text.split('\n'));
  });

  el.batchFileInput.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    el.batchInput.value = text;
    setBatchMode('paste');
    syncBatchClearBtn();
    batchImport(text.split('\n'));
    e.target.value = '';
  });

  el.settingsBtn.addEventListener('click', () => {
    openScrim(el.settingsScrim);
    paintStorage();
    paintMembership();
    startRequestPoll();
  });
  el.settingsClose.addEventListener('click', () => {
    closeScrim(el.settingsScrim);
    stopRequestPoll();
  });
  el.settingsScrim.addEventListener('click', (e) => {
    if (e.target !== el.settingsScrim) return;
    closeScrim(el.settingsScrim);
    stopRequestPoll();
  });
  el.fileInput.addEventListener('change', (e) => {
    ingestFile(e.target.files?.[0]);
    e.target.value = '';
  });

  // ---- lock-screen session hold (iOS only) ----
  //
  // Guarded because this markup is optional in a way the rest is not: it only
  // renders on iOS, and it is the block most likely to be edited or dropped.
  // Every listener in the app is registered inside this one function, so a
  // single null here takes the rest of them with it and nothing works at all —
  // which is what happened when the settings panel was edited by character
  // range and this block was removed along with its neighbour. The real fix is
  // for main.js to stop being one function's worth of scope; until then, the
  // optional part fails on its own rather than taking the app down.
  if ($('lockScreenGroup') && $('keepAlivePick') && $('retirePlayPick')) {
    const isIOS =
      /iPhone|iPad|iPod/.test(navigator.userAgent) ||
      (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
    $('lockScreenGroup').hidden = !isIOS;
    const paint = () => {
      const on = store.get().iosKeepAlive !== false;
      $('keepAlivePick')
        .querySelectorAll('button')
        .forEach((b) => b.setAttribute('aria-pressed', String((b.dataset.keepalive === '1') === on)));
    };
    const paintRetire = () => {
      const on = store.get().iosRetirePlay !== false;
      $('retirePlayPick')
        .querySelectorAll('button')
        .forEach((b) => b.setAttribute('aria-pressed', String((b.dataset.retire === '1') === on)));
    };
    $('retirePlayPick').addEventListener('click', (e) => {
      const btn = e.target.closest('button');
      if (!btn) return;
      store.set({ iosRetirePlay: btn.dataset.retire === '1' });
      paintRetire();
      toast(store.get().iosRetirePlay ? '锁屏暂停后将撤掉播放键' : '锁屏暂停后保留播放键');
    });
    paintRetire();

    $('keepAlivePick').addEventListener('click', (e) => {
      const btn = e.target.closest('button');
      if (!btn) return;
      store.set({ iosKeepAlive: btn.dataset.keepalive === '1' });
      paint();
      toast(store.get().iosKeepAlive ? '锁屏暂停将保持会话' : '锁屏暂停将真正停止播放');
    });
    paint();
  }

  $('chartPlayAllBtn').addEventListener('click', () => {
    if (!chartTracks.length) return;
    playFromChart(0);
    if (isNarrow()) raisePanel(false);
  });

  $('chartQueueBtn').addEventListener('click', () => {
    if (!chartTracks.length) return;
    const added = queueAll(chartTracks, chartName ? `榜单 · ${chartName}` : '榜单');
    toast(added ? `已加入队列 ${added} 首` : '这些歌都已在队列里');
  });

  bindChartRecovery();

  $('searchPlayAllBtn').addEventListener('click', () => {
    const rows = store.get().results;
    if (!rows.length) return;
    loadTracks(rows, { name: `搜索 · ${lastQuery || store.get().source}` });
    if (isNarrow()) raisePanel(false);
  });

  $('searchQueueBtn').addEventListener('click', () => {
    const rows = store.get().results;
    if (!rows.length) return;
    const added = queueAll(rows, `搜索 · ${lastQuery || store.get().source}`);
    toast(added ? `已加入队列 ${added} 首` : '这些歌都已在队列里');
  });

  el.favPlayAllBtn.addEventListener('click', () => {
    const rows = filterTrackItems(store.get().favorites);
    if (!rows.length) {
      toast(store.get().favorites.length ? '没有匹配筛选的收藏歌曲' : '暂无收藏');
      return;
    }
    loadTracks(rows, { name: '收藏' });
    if (isNarrow()) raisePanel(false);
  });

  // Append favourites to the queue without disturbing what's playing. 全部播放
  // replaces the queue and starts over; this adds to the end, skipping anything
  // already queued, so a cloud restore can be folded into the current session.
  el.favQueueBtn.addEventListener('click', () => {
    const favs = filterTrackItems(store.get().favorites);
    if (!favs.length) { toast(store.get().favorites.length ? '没有匹配筛选的收藏歌曲' : '暂无收藏'); return; }
    const added = queueAll(favs, '收藏');
    toast(added ? `已加入队列 ${added} 首` : '收藏都已在队列里');
  });

  // Bulk ingest to R2, cancellable, with backend rotation and a failed-track
  // list so a partial run can be retried without redoing what succeeded.
  let ingestCancel = false;       // set by the cancel button
  let ingestFailed = [];          // tracks that errored, for 重试失败
  let ingestRunning = false;

  async function runIngest(tracks) {
    if (ingestRunning) return;
    if (!tracks.length) { toast('没有需要存到云端的歌曲'); return; }

    // Confirm the library exists (self-heals the flag; a 501 means unconfigured).
    let lib;
    try {
      lib = await api.library();
    } catch (err) {
      toast(/未配置/.test(err.message) ? '未配置云端曲库' : err.message, 'error');
      return;
    }
    if (!store.get().libraryAvailable) store.set({ libraryAvailable: true });

    // Skip anything already in R2, so a retry only touches what's missing.
    const inR2 = new Set(lib.tracks.map((t) => normId(t.id)));
    const todo = tracks.filter((r) => !inR2.has(normId(r.id)) && !String(r.id).startsWith('local:'));
    if (!todo.length) { toast('这些歌都已存到云端'); el.favRetryBtn.hidden = true; return; }

    ingestRunning = true;
    ingestCancel = false;
    ingestFailed = [];
    el.favIngestBtn.disabled = true;
    el.favIngestBtn.textContent = '上传中…';
    el.favRetryBtn.hidden = true;
    el.ingestProgress.hidden = false;
    el.ingestCancelBtn.textContent = '取消';
    el.ingestFill.style.width = '0%';

    const total = todo.length;
    let done = 0;
    let queued = 0, failed = 0;
    // Circuit breaker: how many failures in a row before we accept that the
    // problem isn't the tracks.
    const HALT_AFTER = 5;
    let consecutiveFails = 0;
    let lastIngestError = '';
    let ingestHalted = false;
    const started = Date.now();

    const paint = () => {
      const n = done + failed;
      el.ingestFill.style.width = `${Math.round((n / total) * 100)}%`;
      const elapsed = (Date.now() - started) / 1000;
      const rate = n / Math.max(elapsed, 0.1);
      const remain = rate > 0 ? Math.round((total - n) / rate) : 0;
      const eta = n < total && remain > 0
        ? ` · 约剩 ${remain < 60 ? remain + ' 秒' : Math.ceil(remain / 60) + ' 分'}`
        : '';
      el.ingestLabel.textContent = `${n}/${total}${failed ? ` · ${failed} 失败` : ''}${eta}`;
    };
    paint();

    // Two-wide worker pool over a shared cursor. Each worker checks the cancel
    // flag before taking the next track, so 取消 stops promptly.
    //
    // Two rather than three: a run that got 28 tracks in before failing 30 in a
    // row was hitting a rate limit, and three parallel resolves against a
    // metered API reach that limit sooner for no real gain — the download, not
    // the resolve, is what takes the time.
    const CONCURRENCY = 2;
    let cursor = 0;
    async function worker() {
      while (cursor < todo.length && !ingestCancel && !ingestHalted) {
        const i = cursor++;
        const track = todo[i];
        try {
          const res = await api.libraryIngest(track.id, ingestLevel(), i, {
            name: track.name,
            artist: track.artist,
            album: track.album,
            cover: track.cover,
            source: track.source,
          });
          // A member's submission is queued, not stored. Counting it as done
          // would report "已入库 40 首" for a library that gained nothing.
          if (res?.pending) queued += 1;
          else done += 1;
          // A success means whatever went wrong before has passed.
          consecutiveFails = 0;
        } catch (err) {
          failed += 1;
          consecutiveFails += 1;
          ingestFailed.push(track);
          lastIngestError = err.message || '未知错误';

          // Stop when failures stop looking like bad tracks and start looking
          // like a closed door.
          //
          // A run that succeeds 28 times and then fails 30 in a row has not met
          // 30 unplayable songs — the upstream has begun refusing, usually on
          // rate or quota. Continuing spends a request per track to be told no
          // again, so the run halts and says why. What's left is already in
          // ingestFailed, so 重试失败 picks up where this stopped.
          if (consecutiveFails >= HALT_AFTER) {
            ingestHalted = true;
            // Everything not yet started is unprocessed, not failed.
            const unstarted = todo.slice(cursor);
            ingestFailed = [...ingestFailed, ...unstarted];
            break;
          }

          // Rate limits often clear on their own; give a moment back before the
          // next attempt rather than tightening the loop on a struggling API.
          if (/频繁|429|超时|timeout/i.test(lastIngestError)) {
            await new Promise((r) => setTimeout(r, 1500));
          }
        }
        paint();
      }
    }
    await Promise.all(Array.from({ length: CONCURRENCY }, worker));

    ingestRunning = false;
    el.favIngestBtn.disabled = false;
    el.favIngestBtn.textContent = '存云端';

    if (ingestCancel) {
      el.ingestLabel.textContent = `已取消 · ${done} 首已存云端${queued ? `，${queued} 首待确认` : ''}，${todo.length - done - queued - failed} 首未处理`;
      // Un-processed + failed can be retried together.
      const unprocessed = todo.slice(cursor);
      ingestFailed = [...ingestFailed, ...unprocessed];
    } else if (ingestHalted) {
      // Say what stopped it. "30 failed" invites the conclusion that thirty
      // songs are broken, when in fact the run hit a wall after the first few.
      el.ingestLabel.textContent = `已停止 · ${done} 首成功，连续失败后中断：${lastIngestError}`;
    } else {
      el.ingestLabel.textContent = failed
        ? `完成 · ${done} 首成功，${failed} 首失败${queued ? `，${queued} 首待站长确认` : ''}`
        : queued
          ? `完成 · ${queued} 首已提交，等待站长确认${done ? `，${done} 首已存云端` : ''}`
          : `完成 · ${done} 首已存云端`;
    }

    el.favRetryBtn.hidden = ingestFailed.length === 0;
    if (ingestFailed.length) {
      el.favRetryBtn.textContent = `重试失败 (${ingestFailed.length})`;
    }
    // Keep the bar up if there's something to retry; otherwise tuck it away.
    if (!ingestFailed.length) setTimeout(() => { el.ingestProgress.hidden = true; }, 4000);

    toast(
      ingestCancel ? `已取消 · 上传 ${done} 首`
        : ingestHalted ? `连续失败，已停在 ${done} 首 · ${lastIngestError}`
        : failed ? `上传完成 ${done} 首，${failed} 首失败`
        : `已存到云端 ${done} 首`,
      ingestHalted ? 'error' : 'info'
    );
    paintStorage();
  }


  // Bound once, not per open: re-binding on every open stacked duplicate
  // listeners for the lifetime of the page.
  $('ingestList').addEventListener('change', refreshIngestCount);

  const setAllIngest = (fn) => {
    const boxes = $('ingestList').querySelectorAll('input');
    boxes.forEach((b, i) => { b.checked = fn(ingestPending[i]); });
    refreshIngestCount();
  };
  $('ingestAll').addEventListener('click', () => setAllIngest(() => true));
  $('ingestNone').addEventListener('click', () => setAllIngest(() => false));
  $('ingestOnlyClean').addEventListener('click', () =>
    setAllIngest((t) => !t.artistMismatch && !looksSuspect(t))
  );

  /* ---- Version picker ---- */

  let verTarget = null; // { track, row }
  let verSource = '163';

  async function openVersionPicker(track, row) {
    verTarget = { track, row };
    $('verFor').textContent = `${track.name || ''} · ${track.artist || ''}`;
    openScrim($('verScrim'));
    await runVersionSearch();
  }

  async function runVersionSearch() {
    if (!verTarget) return;
    const { track } = verTarget;
    const list = $('verList');
    list.textContent = '';

    const note = document.createElement('p');
    note.className = 'opt__note';
    note.style.cssText = 'padding:10px;margin:0';
    note.textContent = '搜索中…';
    list.append(note);

    $('verSrc').querySelectorAll('button[data-vsrc]').forEach((b) => {
      b.setAttribute('aria-pressed', String(b.dataset.vsrc === verSource));
    });

    try {
      // Same query the import used, so the alternatives are the ones it passed
      // over rather than a different search entirely.
      const term = track.artist ? `${track.name} ${track.artist}` : track.name;
      const results = await api.search(term, verSource);
      list.textContent = '';
      if (!results?.length) {
        note.textContent = '这个音源没有找到';
        list.append(note);
        return;
      }
      for (const r of results.slice(0, 20)) {
        const item = document.createElement('button');
        item.type = 'button';
        item.className = 'ingest-row';
        item.style.cssText = 'width:100%;text-align:left;background:none;border-bottom:1px solid var(--hairline)';
        // Same three-column shape as the review rows, minus the checkbox.
        item.style.gridTemplateColumns = '36px 1fr auto';

        const art = document.createElement('img');
        art.className = 'ingest-row__art';
        art.loading = 'lazy';
        art.alt = '';
        if (r.cover) art.src = api.coverUrl(r.cover, 72);

        const meta = document.createElement('span');
        meta.className = 'ingest-row__meta';
        const nm = document.createElement('span');
        nm.className = 'ingest-row__name';
        nm.textContent = r.name || '未知歌曲';
        const sub = document.createElement('span');
        sub.className = 'ingest-row__sub';
        sub.textContent = [r.artist, r.album].filter(Boolean).join(' · ') || '—';
        meta.append(nm, sub);

        const pick = document.createElement('span');
        pick.className = 'chip chip--act';
        pick.textContent = '选它';
        pick.style.cssText = 'padding:4px 9px;font-size:11px';

        item.append(art, meta, pick);
        item.addEventListener('click', () => chooseVersion(r));
        list.append(item);
      }
    } catch (err) {
      list.textContent = '';
      note.textContent = err.message;
      list.append(note);
    }
  }

  /** Repoint the reviewed row — and the favourite it came from — at `picked`. */
  function chooseVersion(picked) {
    if (!verTarget) return;
    const { track, row } = verTarget;
    const replacement = {
      id: picked.id,
      name: picked.name,
      artist: picked.artist,
      album: picked.album,
      cover: picked.cover,
      source: picked.source,
    };

    // Swap it into the pending list so the ingest run uses the new id.
    const at = ingestPending.findIndex((t) => String(t.id) === String(track.id));
    if (at >= 0) ingestPending[at] = replacement;

    // And into favourites, so the correction sticks rather than being re-made
    // on the next ingest.
    const favs = store.get().favorites;
    const favAt = favs.findIndex((f) => String(f.id) === String(track.id));
    if (favAt >= 0) {
      const next = [...favs];
      next[favAt] = replacement;
      store.set({ favorites: next });
      favList.render(true);
      paintFavourites();
    }

    // Redraw just this row in place.
    const box = row.querySelector('input');
    if (box) box.dataset.id = String(replacement.id);
    const art = row.querySelector('.ingest-row__art');
    if (art) art.src = replacement.cover ? api.coverUrl(replacement.cover, 72) : '';
    const nm = row.querySelector('.ingest-row__name');
    if (nm) {
      nm.textContent = replacement.name || '未知歌曲';
      if (looksSuspect(replacement)) {
        const flag = document.createElement('span');
        flag.className = 'ingest-flag';
        flag.textContent = '?';
        flag.title = '可能是翻唱、现场或伴奏版本';
        nm.append(' ', flag);
      }
    }
    const sub = row.querySelector('.ingest-row__sub');
    if (sub) sub.textContent = [replacement.artist, replacement.album].filter(Boolean).join(' · ') || '—';

    closeScrim($('verScrim'));
    verTarget = null;
    toast(`已换成 ${replacement.artist || ''} 的版本`);
  }

  $('verSrc').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-vsrc]');
    if (!btn) return;
    verSource = btn.dataset.vsrc;
    runVersionSearch();
  });
  $('verClose').addEventListener('click', () => { closeScrim($('verScrim')); verTarget = null; });
  $('verScrim').addEventListener('click', (e) => {
    if (e.target === $('verScrim')) { closeScrim($('verScrim')); verTarget = null; }
  });

  triggerCloudUploadReview = openIngestReview;

  function openIngestReview(tracks) {
    ingestPending = tracks;
    const list = $('ingestList');
    list.textContent = '';

    for (const t of tracks) {
      const row = document.createElement('label');
      row.className = 'ingest-row';

      const box = document.createElement('input');
      box.type = 'checkbox';
      box.checked = true;
      box.dataset.id = String(t.id);

      const art = document.createElement('img');
      art.className = 'ingest-row__art';
      art.loading = 'lazy';
      art.alt = '';
      if (t.cover) art.src = api.coverUrl(t.cover, 72);

      const meta = document.createElement('span');
      meta.className = 'ingest-row__meta';
      const name = document.createElement('span');
      name.className = 'ingest-row__name';
      name.textContent = t.name || '未知歌曲';
      if (t.artistMismatch) {
        // Stronger than the keyword hint, because this one isn't a guess: the
        // import asked for a specific artist and the source had nobody but
        // strangers. Searching "晴天 周杰伦" returns thirty covers and no Jay
        // Chou recording at all, so without this the substitution is only
        // discovered on playback.
        const flag = document.createElement('span');
        flag.className = 'ingest-flag ingest-flag--warn';
        flag.textContent = '!';
        flag.title = `要找的是「${t.artistMismatch}」，这个音源只有别人的版本`;
        name.append(' ', flag);
      } else if (looksSuspect(t)) {
        const flag = document.createElement('span');
        flag.className = 'ingest-flag';
        flag.textContent = '?';
        flag.title = '可能是翻唱、现场或伴奏版本';
        name.append(' ', flag);
      }
      const sub = document.createElement('span');
      sub.className = 'ingest-row__sub';
      sub.textContent = [t.artist, t.album].filter(Boolean).join(' · ') || '—';
      meta.append(name, sub);

      // A "swap" affordance per row. It is a button inside a label, so clicking
      // it must not also toggle the checkbox the label is bound to.
      const acts = document.createElement('span');
      acts.style.cssText = 'display:flex;gap:4px;align-items:center';

      const swap = document.createElement('button');
      swap.type = 'button';
      swap.className = 'chip chip--act';
      swap.textContent = '换';
      swap.title = '换一个版本';
      swap.style.cssText = 'padding:4px 8px;font-size:11px';
      swap.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        openVersionPicker(t, row);
      });

      const drop = document.createElement('button');
      drop.type = 'button';
      drop.className = 'chip chip--act chip--warn';
      drop.textContent = '移除';
      drop.title = '从收藏中彻底删除这首歌';
      drop.style.cssText = 'padding:4px 8px;font-size:11px';
      drop.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        markFavDeleted(t);
        const tId = normId(t.id);
        const tKey = normKey(t);
        ingestPending = ingestPending.filter((x) => normId(x.id) !== tId && (!tKey || normKey(x) !== tKey));
        const nextFavs = store.get().favorites.filter((f) => normId(f.id) !== tId && (!tKey || normKey(f) !== tKey));
        store.set({ favorites: nextFavs });
        row.remove();
        refreshIngestCount();
        toast(`已从收藏移除 · ${t.name}`);
        if (!ingestPending.length) closeScrim($('ingestScrim'));
      });

      acts.append(swap, drop);
      row.append(box, art, meta, acts);
      list.append(row);
    }

    refreshIngestCount();
    openScrim($('ingestScrim'));
  }

  // 全部下载 was written and never given a button — eslint's no-unused-vars was
  // the only thing that ever mentioned it. Its cloud-side twin 全部入库 is right
  // beside it, which is presumably how it went missing.
  el.favDownloadAllBtn.addEventListener('click', () => {
    downloadAllFavourites();
  });

  el.favIngestBtn.addEventListener('click', async () => {
    const rows = store.get().favorites;
    if (!rows.length) { toast('收藏为空'); return; }

    // Work out what would actually be ingested before asking about it — there
    // is no point reviewing tracks that are already in the cloud.
    el.favIngestBtn.disabled = true;
    try {
      const lib = await api.library();
      if (!store.get().libraryAvailable) store.set({ libraryAvailable: true });
      const inR2 = new Set(lib.tracks.map((t) => normId(t.id)));
      const inR2Keys = new Set(lib.tracks.map((t) => normKey(t)).filter(Boolean));
      const todo = rows.filter((r) => {
        if (String(r.id).startsWith('local:') || isFavDeleted(r)) return false;
        if (inR2.has(normId(r.id))) return false;
        const rk = normKey(r);
        if (rk && inR2Keys.has(rk)) return false;
        return true;
      });
      if (!todo.length) {
        const notLocal = rows.filter((r) => !findOfflineMatch(r)).length;
        toast(notLocal ? `收藏均已在云端曲库（另有 ${notLocal} 首未存本机，可点「全部下载」）` : '收藏歌曲均已在云端与本机');
        return;
      }
      ingestFreeMb =
        Number.isFinite(lib.quotaBytes) && Number.isFinite(lib.totalBytes)
          ? Math.max(0, Math.round((lib.quotaBytes - lib.totalBytes) / 1048576))
          : null;
      openIngestReview(todo);
    } catch (err) {
      toast(/未配置/.test(err.message) ? '未配置云端曲库' : err.message, 'error');
    } finally {
      el.favIngestBtn.disabled = false;
    }
  });

  $('ingestConfirm').addEventListener('click', () => {
    const checked = new Set(
      [...$('ingestList').querySelectorAll('input:checked')].map((b) => b.dataset.id)
    );
    const chosen = ingestPending.filter((t) => checked.has(String(t.id)));
    closeScrim($('ingestScrim'));
    if (chosen.length) runIngest(chosen);
  });

  $('ingestCancel').addEventListener('click', () => closeScrim($('ingestScrim')));
  $('ingestScrim').addEventListener('click', (e) => {
    if (e.target === $('ingestScrim')) closeScrim($('ingestScrim'));
  });

  el.favRetryBtn.addEventListener('click', () => {
    const failed = ingestFailed;
    if (!failed.length) { el.favRetryBtn.hidden = true; return; }
    runIngest(failed);
  });

  el.ingestCancelBtn.addEventListener('click', () => {
    if (!ingestRunning) return;
    ingestCancel = true;
    el.ingestCancelBtn.textContent = '停止中…';
  });
  // Seeing the section is what counts as having seen it — not opening Settings,
  // since the library sits far enough down that it can be missed entirely.
  el.libraryRow.addEventListener('pointerdown', markLibrarySeen, { passive: true });
  let libDownTarget = '';
  el.libPick.addEventListener('pointerdown', (e) => {
    const btn = e.target.closest('button[data-lib]');
    if (btn) libDownTarget = btn.dataset.lib || '';
  }, { passive: true });
  el.libPick.addEventListener('pointerup', (e) => {
    const btn = e.target.closest('button[data-lib]');
    const target = btn?.dataset?.lib || libDownTarget;
    libDownTarget = '';
    if (target) showLibrarySection(target);
  }, { passive: true });
  el.libPick.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-lib]');
    if (btn) showLibrarySection(btn.dataset.lib);
  });

  el.importInput.addEventListener('change', (e) => {
    importFiles(e.target.files);
    e.target.value = '';
  });

  el.offlinePlayAllBtn.addEventListener('click', () => {
    const rows = filterTrackItems(store.get().offlineTracks);
    if (!rows.length) {
      toast(store.get().offlineTracks.length ? '没有匹配筛选的本机音乐' : '本机暂无音乐');
      return;
    }
    loadTracks(rows, { name: '本机音乐' });
    if (isNarrow()) raisePanel(false);
  });



  // Settings resolver pick — mirrors the readout chip, both write store.resolver.
  el.lxTestBtn.addEventListener('click', async () => {
    el.lxTestBtn.disabled = true;
    el.lxTestResult.textContent = '正在深度验证高可用节点池与三平台（搜索 / 歌词 / 播放与上传）…';
    try {
      const r = await api.lxTest('', 'exhigh');
      const lines = r.results.map((x) => {
        const tag = x.platforms ? ` [${x.platforms}]` : '';
        const cleanErr = String(x.error || '')
          .replace(/<[^>]+>/g, ' ')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 96);
        return x.ok ? `✓ ${x.name}${tag} · ${x.ms}ms` : `✗ ${x.name}${tag} · ${cleanErr || '不可用'}`;
      });
      const alive = r.results.filter((x) => x.ok).length;
      const deepLines = [];
      const platforms = Array.isArray(r.deep?.platforms) ? r.deep.platforms : Array.isArray(r.deep) ? r.deep : [];
      if (platforms.length) {
        deepLines.push('\n—— 全链路功能验证（搜索 / 歌词 / 播放与上传）——');
        for (const d of platforms) {
          if (typeof d.ok === 'boolean') {
            deepLines.push(d.ok ? `✓ ${d.label}：${d.detail}` : `✗ ${d.label}：${d.error}`);
            continue;
          }
          const sOk = d.search?.ok ? `搜索✓(${d.search.count})` : '搜索✗';
          const lOk = d.lyric?.ok ? '歌词✓' : '歌词✗';
          const pOk = d.play?.ok ? `播放✓(${d.play.backend || 'lx'})` : `播放✗`;
          const allOk = Boolean(d.search?.ok && d.lyric?.ok && d.play?.ok);
          deepLines.push(`${allOk ? '✓' : '△'} ${d.label} [${d.ms}ms]：${sOk} · ${lOk} · ${pOk}`);
        }
        deepLines.push('提示：播放时表盘下方徽章显示「320K · 节点名」即代表正走该备用源播放与缓存。');
      }
      el.lxTestResult.textContent = `${alive}/${r.poolSize} 个音源节点可用\n` + lines.join('\n') + deepLines.join('\n');
    } catch (err) {
      el.lxTestResult.textContent = '测试失败：' + err.message;
    }
    el.lxTestBtn.disabled = false;
  });

  el.resolverPick.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-resolver]');
    if (!btn) return;
    const next = btn.dataset.resolver;
    store.set({ resolver: next, playbackError: '' });
    toast(next === 'lx' ? '已切到备用专线（听歌、搜歌走备选线路）' : '已设为智能自动选线');
  });


  // Drag a playlist file anywhere onto the window — but only a file. Accepting
  // every drag made the whole document a drop target, so dragging a cover image
  // out of a list looked like the list itself coming apart.
  const isFileDrag = (e) => [...(e.dataTransfer?.types || [])].includes('Files');

  document.addEventListener('dragover', (e) => {
    if (isFileDrag(e)) e.preventDefault();
  });
  document.addEventListener('drop', (e) => {
    if (!isFileDrag(e)) return;
    e.preventDefault();
    const file = e.dataTransfer?.files?.[0];
    if (file) ingestFile(file);
  });

  $('dial').addEventListener('dial:tap', () => {
    engine.toggle();
  });
  $('bearing')?.addEventListener('click', () => {
    if (el.lyricOverlay.classList.contains('is-open')) closeLyrics();
    else openLyrics();
  });
  $('dialCardinals')?.addEventListener('click', (e) => {
    const g = e.target.closest('g[data-dial-nav]');
    if (!g) return;
    e.stopPropagation();
    const target = g.dataset.dialNav;
    if (target === 'lyrics') {
      if (el.lyricOverlay.classList.contains('is-open')) closeLyrics();
      else openLyrics();
      return;
    }
    if (isNarrow() && el.panel.classList.contains('is-up') && store.get().view === target) {
      raisePanel(false);
      return;
    }
    raisePanel(true);
    showView(target);
  });

  $('dial').addEventListener('dial:doubletap', () => {
    const t = currentPlayingTrack();
    if (!t?.id) return;
    toggleFav(t);
    el.dialHeartBurst.classList.remove('is-burst');
    void el.dialHeartBurst.offsetWidth;
    el.dialHeartBurst.classList.add('is-burst');
  });

  $('dial').addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      nudgeVolume(e.deltaY > 0 ? -0.04 : 0.04);
    },
    { passive: false }
  );

  // Keep centred modal cards above the iOS virtual keyboard. In standalone PWA
  // mode 100dvh does not shrink when the keyboard rises; visualViewport does.
  {
    let baseAppH = 0;
    let baseVpOffset = 0;
    let lastIsLandscape = null;
    const isTextInput = (node) =>
      Boolean(
        node &&
          (node.tagName === 'TEXTAREA' ||
            node.isContentEditable ||
            (node.tagName === 'INPUT' && node.type !== 'file' && node.type !== 'checkbox' && node.type !== 'radio'))
      );

    const lockScrollOrigin = () => {
      const ae = document.activeElement;
      if (isTextInput(ae) && (ae.closest?.('#settingsScrim') || ae.closest?.('#batchImportScrim'))) {
        return;
      }
      if ((window.scrollY || 0) !== 0 || (window.scrollX || 0) !== 0) {
        window.scrollTo?.(0, 0);
      }
      if (document.documentElement.scrollTop !== 0) document.documentElement.scrollTop = 0;
      if (document.body && document.body.scrollTop !== 0) document.body.scrollTop = 0;
    };

    let vpRaf = 0;
    const scheduleSyncViewport = () => {
      if (vpRaf) return;
      vpRaf = requestAnimationFrame(() => {
        vpRaf = 0;
        syncViewport();
      });
    };

    const syncViewport = () => {
      lockScrollOrigin();
      const docEl = document.documentElement;
      const ih = window.innerHeight || 0;
      const iw = window.innerWidth || 0;
      const isLandscape = iw > ih;
      if (lastIsLandscape !== null && isLandscape !== lastIsLandscape) {
        baseAppH = 0;
        baseVpOffset = 0;
      }
      lastIsLandscape = isLandscape;

      const sw = window.screen ? window.screen.width : 0;
      const sh = window.screen ? window.screen.height : 0;
      const screenH = iw <= ih ? Math.max(sw, sh) : Math.min(sw, sh);
      const screenW = iw <= ih ? Math.min(sw, sh) : Math.max(sw, sh);
      const vv = window.visualViewport;
      const activeInput = isTextInput(document.activeElement);
      const standalone =
        window.navigator.standalone === true ||
        Boolean(window.matchMedia?.('(display-mode: standalone)')?.matches);
      const isCoarseTouch =
        IS_IOS_PLATFORM ||
        Boolean(window.matchMedia?.('(pointer: coarse)')?.matches) ||
        (navigator.maxTouchPoints || 0) > 0;
      const fullRefH = baseAppH || ih;
      const vvH = vv ? vv.height : ih;
      const shrinkDetected = Boolean(
        isCoarseTouch &&
          vv &&
          ((ih > 0 && vvH < ih * 0.78) || (baseAppH > 0 && fullRefH > 0 && vvH < fullRefH * 0.78))
      );
      const kbOpen = Boolean(isCoarseTouch && (activeInput || shrinkDetected));

      if (!kbOpen) {
        let appH = ih;
        let vpOffset = 0;
        if (standalone && IS_IOS_PLATFORM && screenH > ih && Math.abs(iw - screenW) <= 12 && screenH - ih <= 120) {
          appH = screenH;
          vpOffset = screenH - ih;
        }
        if (appH > 0) {
          baseAppH = appH;
          baseVpOffset = vpOffset;
          docEl.style.setProperty('--app-h', `${Math.round(appH)}px`);
          docEl.style.setProperty('--ios-vp-offset', `${Math.round(vpOffset)}px`);
        }
      } else if (baseAppH > 0) {
        docEl.style.setProperty('--app-h', `${Math.round(baseAppH)}px`);
        docEl.style.setProperty('--ios-vp-offset', `${Math.round(baseVpOffset)}px`);
      }

      docEl.classList.toggle('kb-open', kbOpen);
      docEl.style.setProperty('--vv-h', `${Math.round(vvH)}px`);
      docEl.style.setProperty('--vv-top', `${Math.round(vv ? vv.offsetTop : 0)}px`);
    };

    const resetOrientationBase = () => {
      baseAppH = 0;
      baseVpOffset = 0;
      setTimeout(syncViewport, 80);
      setTimeout(syncViewport, 280);
    };
    window.addEventListener('orientationchange', resetOrientationBase, { passive: true });
    window.screen?.orientation?.addEventListener?.('change', resetOrientationBase, { passive: true });

    // Pre-position .panel.card into the top safe viewport BEFORE iOS computes keyboard scroll offset
    const preEnterKeyboard = (e) => {
      const t = e.target;
      const isCoarseTouch =
        IS_IOS_PLATFORM ||
        Boolean(window.matchMedia?.('(pointer: coarse)')?.matches) ||
        (navigator.maxTouchPoints || 0) > 0;
      if (isCoarseTouch && isTextInput(t) && t.closest('#panel')) {
        document.documentElement.classList.add('kb-open');
        lockScrollOrigin();
      }
    };
    document.addEventListener('touchstart', preEnterKeyboard, { passive: true, capture: true });
    document.addEventListener('pointerdown', preEnterKeyboard, { passive: true, capture: true });
    document.addEventListener('focusin', (e) => {
      if (isTextInput(e.target)) {
        document.documentElement.classList.add('kb-open');
        scheduleSyncViewport();
        setTimeout(scheduleSyncViewport, 120);
        setTimeout(scheduleSyncViewport, 280);
        const target = e.target;
        if (target.closest?.('#settingsScrim') || target.closest?.('#batchImportScrim')) {
          setTimeout(() => {
            if (document.activeElement !== target) return;
            const vv = window.visualViewport;
            const vvBottom = vv ? vv.offsetTop + vv.height : window.innerHeight;
            const rect = target.getBoundingClientRect();
            if (rect.bottom > vvBottom - 16) {
              target.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
            }
          }, 320);
        }
      }
    });
    document.addEventListener('focusout', () => {
      setTimeout(() => {
        if (!isTextInput(document.activeElement)) {
          document.documentElement.classList.remove('kb-open');
          lockScrollOrigin();
          scheduleSyncViewport();
        }
      }, 60);
    });
    window.addEventListener('scroll', lockScrollOrigin, { passive: true });
    window.addEventListener('resize', scheduleSyncViewport, { passive: true });
    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', scheduleSyncViewport, { passive: true });
      window.visualViewport.addEventListener('scroll', scheduleSyncViewport, { passive: true });
    }
    syncViewport();
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    if (downloadsPaused && downloadQueue.length) drainDownloads();
  });

  window.addEventListener('beforeunload', (e) => {
    saveSession();
    // A download has no resume, so leaving discards it. Worth one prompt.
    if (downloads.size) {
      e.preventDefault();
      e.returnValue = '';
    }
  });
  window.addEventListener('pagehide', () => saveSession());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      saveSession();
      if (favQueueSize()) flushFav().catch(() => {});
    }
  });
  // Commit the position the moment playback stops. A pause on the lock screen
  // can be followed by iOS discarding the app, and the last thing the listener
  // did should survive that.
  store.on(['playing'], () => {
    if (!store.get().playing) saveSession();
  });
}

/**
 * Coalesce a repaint to two frames from now. A track change fans out through
 * store.set() to every subscriber synchronously — inside the pointerup that
 * started a lanyard fling. Anything that is not the play button's own feedback
 * can wait a frame or two, and several keys changing together still repaint
 * once. (Audio start and the card animation are not affected: they never go
 * through here.)
 */
function deferred(fn) {
  let queued = false;
  return () => {
    if (queued) return;
    queued = true;
    const run = () => {
      queued = false;
      try {
        fn();
      } catch (err) {
        console.error('[deferred paint]', err);
      }
    };
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => requestAnimationFrame(run));
    } else {
      setTimeout(run, 0);
    }
  };
}

function bindStore() {
  store.on(
    [
      'track',
      'tracks',
      'index',
      'favorites',
      'loading',
      'levelLabel',
      'playlistName',
      'quality',
      'resolver',
      'fallbackAvailable',
      'playbackError',
    ],
    deferred(paintReadout)
  );
  store.on(['playing', 'mode'], paintTransport);
  let stageSyncQueued = false;
  const scheduleSyncMainStagePass = () => {
    if (stageSyncQueued) return;
    stageSyncQueued = true;
    const flush = () => {
      stageSyncQueued = false;
      syncMainStagePass();
    };
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(flush);
    else setTimeout(flush, 0);
  };
  store.on(['lyrics', 'lyricIndex'], () => {
    paintTicker();
    scheduleSyncMainStagePass();
  });
  store.on(['track', 'playing', 'quality', 'levelLabel'], () => {
    scheduleSyncMainStagePass();
  });
  store.on(['elapsed', 'duration'], () => {
    const s = store.get();
    if (mainStageLanyard && s.duration > 0) {
      mainStageLanyard.setProgress((s.elapsed || 0) / s.duration);
    }
  });
  store.on(['tracks', 'playlistName', 'upNext'], deferred(paintContext));
  store.on(['volume'], paintVolume);

  // A favourite is captured from a search row, which may carry no artwork at
  // all — covers for QQ and KuGou only exist once a track is resolved. When
  // that happens, fill the saved copy in rather than leaving it blank forever.
  store.on(['track'], deferred(() => {
    const t = store.get().track;
    if (!t) return;
    syncCoversAcrossLists({ extra: [t], render: true });
  }));
  store.on(['tracks', 'index', 'upNext', 'playlistName'], () => {
    scheduleSaveSession(800);
  });
  store.on(['index', 'track'], deferred(() => {
    queueList.render(true);
    paintContext();
    const v = store.get().view;
    if (v === 'queue') queueList.scrollTo(store.get().index);
    else if (v === 'library') {
      if (librarySection === 'fav') favList.render();
      else if (librarySection === 'offline') offlineList.render();
      else if (librarySection === 'cloud') cloudList.render();
    } else if (v === 'search') {
      searchList.render();
    } else if (v === 'charts' && chartTracks.length) {
      chartList.render();
    }
  }));
  store.on(['offlineTracks'], () => offlineList.render(true));
  const renderAllFavDependentLists = deferred(() => {
    queueList.render(true);
    searchList.render(true);
    favList.render(true);
    offlineList.render(true);
    cloudList.render(true);
    if (chartTracks.length) chartList.render(true);
  });
  store.on(['favorites', 'libraryAvailable', 'libraryIds'], () => {
    paintFavourites();
    paintNowFav();
    renderAllFavDependentLists();
  });
}

async function boot() {
  const docEl = document.documentElement;
  const finishBootHydration = () => {
    if (!docEl) return;
    docEl.classList.remove('is-hydrating');
    const releaseTransitionLock = () => docEl.classList.remove('is-booting');
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => requestAnimationFrame(releaseTransitionLock));
    } else {
      setTimeout(releaseTransitionLock, 32);
    }
  };

  engine.init();
  dial.init();
  lyrics.init();
  buildQualityPicker({
    host: el.dlQualityPick,
    note: el.dlQualityNote,
    options: [
      { level: 'follow', name: '跟随', note: '与播放音质一致' },
      ...api.QUALITY.filter((q) => q.level !== 'auto').map((q) => ({
        level: q.level,
        name: q.name,
        note: `${q.note} · 四分钟约 ${Math.round((api.BYTES_PER_MIN[q.level] * 4) / 1048576)} MB`,
      })),
    ],
    current: () => store.get().dlQuality,
    onPick: (opt) => store.set({ dlQuality: opt.level }),
  });

  // The sweep's tier gets its own picker, and its note is sized against the
  // listener's actual 收藏 rather than a generic per-track figure. "四分钟约
  // 10 MB" is not the question anyone has here; "will 209 songs fit under my
  // ceiling" is, and a tier that cannot fit just makes the store thrash.
  const autoOfflineSizeNote = (level) => {
    const n = store.get().favorites.length;
    const per = api.BYTES_PER_MIN[level] * 4;
    if (!n) return '收藏还是空的';
    return `收藏 ${n} 首约 ${mb(per * n)}`;
  };
  buildQualityPicker({
    host: el.autoOfflineQualityPick,
    note: el.autoOfflineQualityNote,
    options: api.QUALITY.filter((q) => q.level !== 'auto').map((q) => ({
      level: q.level,
      name: q.name,
      note: `${q.note} · ${autoOfflineSizeNote(q.level)}`,
    })),
    current: () => store.get().autoOfflineQuality,
    onPick: (opt) => store.set({ autoOfflineQuality: opt.level }),
  });

  buildQualityPicker({
    host: $('ingestQualityPick'),
    note: $('ingestQualityNote'),
    options: [
      { level: 'follow', name: '默认', note: '跟随「下载音质」设置' },
      ...api.QUALITY.filter((q) => q.level !== 'auto').map((q) => ({
        level: q.level,
        name: q.name,
        note: `${q.note} · 四分钟约 ${Math.round((api.BYTES_PER_MIN[q.level] * 4) / 1048576)} MB`,
      })),
    ],
    current: () => ingestQualityOverride || 'follow',
    onPick: (opt) => setIngestQuality(opt.level === 'follow' ? null : opt.level),
  });

  buildQuotaPicker();
  bindEvents();
  bindStore();
  bindKeys();
  bindInkFluidPick();
  if (store.get().inkFluid !== false) syncInkFluid();
  else initCursorAura();
  initInstall();

  el.sourcePick.querySelectorAll('button').forEach((b) =>
    b.setAttribute('aria-pressed', String(b.dataset.source === store.get().source))
  );

  // Shared links: ?playlist= / ?song= / ?q=
  const params = new URLSearchParams(location.search);
  const sharedPlaylist = params.get('playlist');
  const sharedSong = params.get('song');
  const sharedQuery = params.get('q');
  // Manifest shortcuts open straight into a view.
  const sharedView = params.get('view');
  const keepSharedView = Boolean(sharedView && VIEWS.includes(sharedView));

  let hydratedSession = { status: 'empty', index: -1, elapsed: 0, restoredId: '' };
  if (!sharedPlaylist && !sharedSong && !sharedQuery) {
    hydratedSession = hydrateSessionSync();
    if (hydratedSession.status === 'session' || hydratedSession.status === 'cleared') {
      if (!keepSharedView) showView('queue');
    } else if (store.get().favorites.length) {
      if (!keepSharedView) showView('library');
      showLibrarySection('fav');
      paintFavourites();
      paintContext();
    } else {
      const starter = [
        { id: '569200213', source: '163', name: '消愁', artist: '毛不易', album: '平凡的一天', duration: 261, h: 225, cover: 'https://p1.music.126.net/vmCcDvD1H04e9gm97xsCqg==/109951163350929740.jpg' },
        { id: '65766', source: '163', name: '富士山下', artist: '陈奕迅', album: 'What\'s Going On…?', duration: 259, h: 195, cover: 'https://p1.music.126.net/oSMs7RzJFx0TgWCqRC8XjA==/109951171844247587.jpg' },
        { id: '233931', source: '163', name: '泡沫', artist: 'G.E.M.邓紫棋', album: 'Xposed', duration: 259, h: 340, cover: 'https://p2.music.126.net/3XEICRFzQPrHPUMD0xm1Jw==/109951163069323980.jpg' },
        { id: '1293886117', source: '163', name: '年少有为', artist: '李荣浩', album: '耳朵', duration: 279, h: 275, cover: 'https://p1.music.126.net/tt8xwK-ASC2iqXNUXYKoDQ==/109951163606377163.jpg' },
      ];
      store.set({
        tracks: starter,
        favorites: starter,
        index: 0,
        track: starter[0],
        duration: 261,
        playlistName: '典藏精选',
      });
      queueList.render(true);
      favList.render(true);
      paintFavourites();
      paintContext();
      paintReadout();
      if (!keepSharedView) showView('queue');
      hydratedSession = { status: 'starter', index: 0, elapsed: 0, restoredId: String(starter[0].id) };
    }
  } else {
    showView(VIEWS.includes(store.get().view) ? store.get().view : 'queue');
  }
  if (keepSharedView) {
    showView(sharedView);
    raisePanel(true);
  }

  setSearchNote('搜点什么', '歌名、歌手，或者直接粘一个歌曲 ID');
  if (store.get().view !== 'library' || hydratedSession.status === 'session') {
    showLibrarySection('fav');
  }
  paintTransport();
  paintVolume();
  paintFavourites();
  paintContext();
  paintReadout();
  syncCrewCharButtons(activeCrewChar);
  // Mount 3D Lanyard / Dial AFTER synchronous session store hydration so Frame 1
  // draws the real active track + cover rather than "Nothing on the air".
  setMainStageMode(mainStageMode);

  let lastInkDesktop = window.innerWidth > 900;
  window.addEventListener('resize', () => {
    const isDesk = window.innerWidth > 900;
    if (isDesk !== lastInkDesktop) {
      lastInkDesktop = isDesk;
      inkFluid?.setGlyphLines?.(isDesk ? ['VA', 'NE'] : null);
    }
  }, { passive: true });
  const APP_BUILD_VER = 'V191';
  const verBadgeEarly = document.querySelector('#settingsScrim .vr');
  if (verBadgeEarly) {
    verBadgeEarly.textContent = `VANE · ${APP_BUILD_VER}`;
  }

  if (docEl?.dataset?.preGate === '1' && el.loginGate) {
    el.loginGate.hidden = false;
  }

  const hasSavedToken = Boolean(api.memberToken());
  const authHint = (() => {
    try { return localStorage.getItem('vane:authRequired'); } catch { return null; }
  })();
  const healthPromise = api
    .health()
    .catch(() =>
      new Promise((r) => setTimeout(r, 1200))
        .then(() => api.health())
        .catch(() => null)
    );

  // When a brand-new visitor lands without a cached auth hint or token, resolve
  // /api/health before dropping the splash curtain so #loginGate opens cleanly
  // with zero main-stage flash.
  const needsPreGateWait = !hasSavedToken && authHint !== '0';
  const waiters = [];
  if (!sharedPlaylist && !sharedSong && !sharedQuery && mainStageMode === 'lanyard' && mainStageLanyardPromise) {
    waiters.push(Promise.race([mainStageLanyardPromise, new Promise((r) => setTimeout(r, 380))]));
  }
  let earlyHealth = null;
  if (needsPreGateWait) {
    waiters.push(
      Promise.race([healthPromise, new Promise((r) => setTimeout(() => r(null), 900))]).then((h) => {
        earlyHealth = h;
      })
    );
  }
  if (waiters.length) await Promise.all(waiters);

  if (earlyHealth) {
    const preMustGate = Boolean(earlyHealth.authRequired && !earlyHealth.signedIn);
    if (preMustGate && el.loginGate) {
      if (docEl) docEl.dataset.preGate = '1';
      el.loginGate.hidden = false;
    }
  }
  finishBootHydration();
  sessionReady = true;

  if (sharedPlaylist) {
    el.playlistInput.value = sharedPlaylist;
    await loadPlaylistFromInput();
  } else if (sharedSong) {
    el.searchInput.value = sharedSong;
    showView('search');
    await runSearch();
  } else if (sharedQuery) {
    el.searchInput.value = sharedQuery;
    showView('search');
    await runSearch();
  }

  refreshOfflineIds().catch(() => {});

  api.setUnauthorizedHandler((sentAuth = true) => {
    if (gateShownForAuth) return;
    gateShownForAuth = true;
    if (sentAuth) api.setMemberToken('');
    if (docEl) docEl.dataset.preGate = '1';
    el.loginGate.hidden = false;
    syncMainStageLanyardActivity();
    if (el.gateStatus) {
      el.gateStatus.textContent = sentAuth ? '登录已失效，请凭原邀请码与昵称重新佩牌' : '';
    }
  });

  let healthApplied = false;
  const applyHealth = (h) => {
    if (healthApplied) return;
    if (!h) {
      if (docEl?.dataset?.preGate === '1' && !hasSavedToken) {
        finishBootHydration();
      }
      return;
    }
    healthApplied = true;
    siteRequiresAuth = Boolean(h.authRequired);
    try {
      localStorage.setItem('vane:authRequired', siteRequiresAuth ? '1' : '0');
    } catch {}
    store.set({
      fallbackAvailable: h.fallbackConfigured !== false,
      libraryAvailable: Boolean(h.libraryConfigured),
    });
    // Gate the app if this deployment requires membership and we're not signed in.
    const mustGate = Boolean(h.authRequired && !h.signedIn);
    if (mustGate && api.memberToken()) {
      api.setMemberToken('');
      if (el.gateStatus) {
        el.gateStatus.textContent = '通行凭证已失效，请凭原邀请码与昵称重新佩牌';
      }
    }
    if (docEl) {
      if (mustGate) docEl.dataset.preGate = '1';
      else delete docEl.dataset.preGate;
    }
    el.loginGate.hidden = !mustGate;
    syncMainStageLanyardActivity();
    if (h.signedIn) {
      syncPwaManifestLink();
      maybeShowIosInstallHint();
    }
    if (!mustGate && /^(?:\/(?:REC-)?[A-Za-z0-9]{4}-[A-Za-z0-9]{4})\/?$/.test(location.pathname)) {
      try { history.replaceState(null, '', '/'); } catch {}
    }
    (async () => {
      if (!mustGate) {
        await refreshCloudLibrary();
      } else {
        cloudLibraryInitialLoaded = true;
      }
      if (!mustGate && !sharedPlaylist && !sharedSong && !sharedQuery) {
        const audioEl = engine.element?.();
        const sNow = store.get();
        if (audioEl && !audioEl.src && !sNow.playing && sNow.index >= 0) {
          if (hydratedSession.status === 'session') {
            resolveRestoredSessionAudio(hydratedSession);
          } else {
            engine.playIndex(sNow.index, { autoplay: false }).catch(() => {});
          }
        }
      }
      if (h.signedIn || (!h.authRequired && api.memberToken())) {
        await flushFav().catch(() => {});
      }
      paintFavourites();
      paintReadout();
    })();
  };
  if (earlyHealth) applyHealth(earlyHealth);
  else healthPromise.then(applyHealth);

  // Anything stored before downloads were length-checked could be short, and a
  // short file plays for a while and then stops with nothing explaining it.
  offline
    .pruneCorrupt()
    .then((dropped) => {
      if (dropped.length) {
        toast(`已清除 ${dropped.length} 个不完整的离线文件，需要重新下载`, 'error');
      }
      return refreshOfflineIds();
    })
    // Only once the device inventory is loaded: sweeping against an empty
    // offlineIds would re-download everything already sitting here.
    .then(() => sweepAutoOffline())
    .catch(() => refreshOfflineIds().catch(() => {}));

  // Look for library additions at launch and whenever the app comes back into
  // view. This calls /api/library, which is free — it reads D1, not the metered
  // upstream — so it can be done casually.
  const verBadge = document.querySelector('#settingsScrim .vr');
  if (verBadge) {
    verBadge.textContent = `VANE · ${APP_BUILD_VER}`;
    verBadge.style.cursor = 'pointer';
    verBadge.title = '点击检查并刷新最新版本';
    verBadge.addEventListener('click', async () => {
      if (swUpdatePending) {
        location.reload();
        return;
      }
      if ('serviceWorker' in navigator) {
        const reg = await navigator.serviceWorker.getRegistration().catch(() => null);
        await reg?.update().catch(() => {});
        if (reg?.waiting) {
          location.reload();
          return;
        }
      }
      if (swUpdatePending) location.reload();
      else toast(`当前已是最新版本 · VANE ${APP_BUILD_VER}`);
    });
  }

  let lastForegroundSyncAt = 0;
  const checkLibraryNews = () => {
    if (!el.loginGate.hidden) return;
    const nowMs = Date.now();
    if (nowMs - lastForegroundSyncAt >= 20_000) {
      lastForegroundSyncAt = nowMs;
      refreshCloudLibrary();
      if (api.memberToken()) flushFav().catch(() => {});
    }
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.getRegistration().then((reg) => reg?.update()).catch(() => {});
    }
  };
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') checkLibraryNews();
  });
  window.addEventListener('online', () => {
    checkLibraryNews();
  });
  window.addEventListener('offline', () => {
    toast('网络已断开：本机离线曲目仍可正常播放', 'error');
  });

  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    const hadController = Boolean(navigator.serviceWorker.controller);
    const markUpdateReady = (ver = '') => {
      swUpdatePending = true;
      if (ver) swUpdateVer = String(ver).toUpperCase();
      if (verBadge) {
        verBadge.textContent = swUpdateVer ? `VANE · ${APP_BUILD_VER} → ${swUpdateVer}` : `VANE · ${APP_BUILD_VER} · 有新版本`;
      }
    };
    navigator.serviceWorker.addEventListener('message', (e) => {
      if (e.data?.type === 'VANE_UPDATE_AVAILABLE') {
        markUpdateReady(e.data.version);
      }
    });
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      // Never ambush-reload mid-boot; mark update ready only when a *different* build controller activates.
      if (!hadController) return;
      const ctrlUrl = navigator.serviceWorker.controller?.scriptURL || '';
      if (ctrlUrl.includes(`v=${APP_BUILD_VER.toLowerCase()}`)) return;
      markUpdateReady();
    });
    navigator.serviceWorker.register('/sw.js?v=v191', { updateViaCache: 'none' }).then((reg) => {
      reg.update().catch(() => {});
    }).catch(() => {});
  }
}

boot().catch((err) => {
  console.error('[vane] boot failed', err);
  toast('启动失败，请查看控制台', 'error');
});
