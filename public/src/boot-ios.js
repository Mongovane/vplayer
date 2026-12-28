(function () {
  try {
    var docEl = document.documentElement;
    var lockedAppH = 0;
    var lockedVpOffset = 0;
    var lastIsLandscape = null;

    var CREW_THEMES = {
      crimson: { brand: '#b9343c', accent: '#e0314b', paper: '#f8f3f4', ink: '#27171b' },
      cobalt: { brand: '#4964a0', accent: '#3b66c4', paper: '#f3f5fa', ink: '#162033' },
      lavender: { brand: '#9b86bc', accent: '#8465b5', paper: '#f7f5fa', ink: '#221b2e' },
      terracotta: { brand: '#ba7159', accent: '#c96442', paper: '#faf5f2', ink: '#291c17' },
      amethyst: { brand: '#9161c6', accent: '#7c4dff', paper: '#f6f3fb', ink: '#211730' },
      indigo: { brand: '#6669b3', accent: '#565add', paper: '#f4f4fa', ink: '#1b1c30' },
      moonstone: { brand: '#7779ad', accent: '#5e619e', paper: '#f4f5f9', ink: '#1d1e2e' },
      slate: { brand: '#575f75', accent: '#435373', paper: '#f3f5f8', ink: '#191d26' },
      amber: { brand: '#ac884b', accent: '#b8862d', paper: '#f9f6f0', ink: '#261f12' },
    };
    CREW_THEMES.doubao = CREW_THEMES.crimson;
    CREW_THEMES.deepseek = CREW_THEMES.cobalt;
    CREW_THEMES.gpt = CREW_THEMES.lavender;
    CREW_THEMES.claude = CREW_THEMES.terracotta;
    CREW_THEMES.gemini = CREW_THEMES.amethyst;
    CREW_THEMES.qwen = CREW_THEMES.indigo;
    CREW_THEMES.kimi = CREW_THEMES.moonstone;
    CREW_THEMES.glm = CREW_THEMES.slate;
    CREW_THEMES.grok = CREW_THEMES.amber;

    var savedStageMode = 'lanyard';
    try {
      if (localStorage.getItem('vplayer:stageMode') === 'dial') savedStageMode = 'dial';
    } catch {}
    var isPassSkin = savedStageMode === 'lanyard';
    docEl.dataset.stageMode = savedStageMode;
    docEl.dataset.passSkin = isPassSkin ? 'true' : 'false';

    var savedThemeKey = 'crimson';
    try {
      savedThemeKey = localStorage.getItem('vplayer:passTheme') || 'crimson';
    } catch {}
    var theme = CREW_THEMES[savedThemeKey] || CREW_THEMES.crimson;
    if (isPassSkin) {
      docEl.style.setProperty('--crew-brand', theme.brand);
      docEl.style.setProperty('--crew-accent', theme.accent);
      docEl.style.setProperty('--crew-paper', theme.paper);
      docEl.style.setProperty('--crew-ink', theme.ink);
    }

    var metaScheme = document.querySelector('meta[name="color-scheme"]');
    if (metaScheme) metaScheme.setAttribute('content', isPassSkin ? 'light' : 'dark');
    var metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) metaTheme.setAttribute('content', isPassSkin ? theme.paper : '#06090c');
    var metaStatus = document.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]');
    if (metaStatus) metaStatus.setAttribute('content', 'black-translucent');

    try {
      var locSearch = window.location.search || '';
      if (locSearch.indexOf('mt=') !== -1 || locSearch.indexOf('install_pass=') !== -1) {
        var sp = new URLSearchParams(locSearch);
        var handoff = (sp.get('mt') || sp.get('install_pass') || '').trim();
        if (handoff && /^[A-Za-z0-9_.-]{4,256}$/.test(handoff)) {
          localStorage.setItem('vane.memberToken', handoff);
        }
        sp.delete('mt');
        sp.delete('install_pass');
        var nextQs = sp.toString();
        var nextUrl = (window.location.pathname || '/') + (nextQs ? '?' + nextQs : '') + (window.location.hash || '');
        if (window.history && window.history.replaceState) {
          window.history.replaceState(null, '', nextUrl || '/');
        }
      }
    } catch {}

    var authRequiredHint = false;
    var hasMemberToken = false;
    var hasGateUrlHint = false;
    try {
      authRequiredHint = localStorage.getItem('vane:authRequired') === '1';
      hasMemberToken = Boolean(localStorage.getItem('vane.memberToken'));
      hasGateUrlHint =
        /[?&](?:invite|code)=/.test(window.location.search || '') ||
        /^\/(?:REC-)?[A-Za-z0-9]{4}-[A-Za-z0-9]{4}\/?$/.test(window.location.pathname || '');
    } catch {}

    docEl.classList.add('is-booting');
    if (!hasMemberToken && (authRequiredHint || hasGateUrlHint)) {
      docEl.dataset.preGate = '1';
    } else {
      docEl.classList.add('is-hydrating');
    }

    function syncIosViewport() {
      var ih = window.innerHeight || 0;
      var iw = window.innerWidth || 0;
      var isLandscape = iw > ih;
      if (lastIsLandscape !== null && isLandscape !== lastIsLandscape) {
        lockedAppH = 0;
        lockedVpOffset = 0;
      }
      lastIsLandscape = isLandscape;

      var standalone =
        window.navigator.standalone === true ||
        (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches);
      var ua = navigator.userAgent || '';
      var isIOS =
        /iPhone|iPad|iPod/i.test(ua) ||
        (/Macintosh/i.test(ua) && (navigator.maxTouchPoints || 0) > 1);
      var isCoarseTouch =
        isIOS ||
        Boolean(window.matchMedia && window.matchMedia('(pointer: coarse)').matches) ||
        (navigator.maxTouchPoints || 0) > 0;

      var sw = window.screen ? window.screen.width : 0;
      var sh = window.screen ? window.screen.height : 0;
      var screenH = iw <= ih ? Math.max(sw, sh) : Math.min(sw, sh);
      var screenW = iw <= ih ? Math.min(sw, sh) : Math.max(sw, sh);
      var vv = window.visualViewport;
      var vvH = vv ? vv.height : ih;
      var refH = lockedAppH || ih;
      var kbLikely = Boolean(
        isCoarseTouch &&
          vv &&
          ((ih > 0 && vvH < ih * 0.78) || (lockedAppH > 0 && refH > 0 && vvH < refH * 0.78))
      );

      if (!kbLikely) {
        var appH = ih;
        var vpOffset = 0;
        if (standalone && isIOS && screenH > ih && Math.abs(iw - screenW) <= 12 && screenH - ih <= 120) {
          appH = screenH;
          vpOffset = screenH - ih;
        }
        if (appH > 0) {
          lockedAppH = appH;
          lockedVpOffset = vpOffset;
          docEl.style.setProperty('--app-h', Math.round(appH) + 'px');
          docEl.style.setProperty('--ios-vp-offset', Math.round(vpOffset) + 'px');
        }
      } else if (lockedAppH > 0) {
        docEl.style.setProperty('--app-h', Math.round(lockedAppH) + 'px');
        docEl.style.setProperty('--ios-vp-offset', Math.round(lockedVpOffset) + 'px');
      }

      if (standalone) {
        docEl.dataset.pwaStandalone = 'true';
        var row = document.getElementById('installRow');
        if (row) row.hidden = true;
      } else {
        delete docEl.dataset.pwaStandalone;
      }
    }

    syncIosViewport();
    window.addEventListener('DOMContentLoaded', syncIosViewport, { once: true });
    window.addEventListener('resize', syncIosViewport, { passive: true });
    var onOrient = function () {
      lockedAppH = 0;
      lockedVpOffset = 0;
      setTimeout(syncIosViewport, 80);
      setTimeout(syncIosViewport, 280);
    };
    window.addEventListener('orientationchange', onOrient, { passive: true });
    if (window.screen && window.screen.orientation && window.screen.orientation.addEventListener) {
      window.screen.orientation.addEventListener('change', onOrient, { passive: true });
    }

    // Generous safety ceilings; main.js removes both cleanly right after the initial
    // hydrated frame paints so cold start never hangs even if a module fails.
    setTimeout(function () {
      docEl.classList.remove('is-hydrating');
    }, 1350);
    setTimeout(function () {
      docEl.classList.remove('is-booting');
    }, 1900);

    var VER = 'v188';
    var prev = localStorage.getItem('vane:build');
    if (prev !== VER) {
      localStorage.setItem('vane:build', VER);
      if (!localStorage.getItem('vplayer:lockscreen_default_v3')) {
        localStorage.setItem('vplayer:iosKeepAlive', 'true');
        localStorage.setItem('vplayer:iosRetirePlay', 'true');
        localStorage.setItem('vplayer:lockscreen_default_v3', '1');
      }
    }
  } catch {
    try {
      document.documentElement.classList.remove('is-hydrating', 'is-booting');
    } catch {}
  }
})();
