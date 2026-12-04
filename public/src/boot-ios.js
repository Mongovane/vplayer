(function () {
  try {
    var lockedAppH = 0;
    var lockedVpOffset = 0;
    var lastIsLandscape = null;

    function syncIosViewport() {
      var docEl = document.documentElement;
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
        var row = document.getElementById('installRow');
        if (row) row.hidden = true;
      }
    }

    syncIosViewport();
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

    document.documentElement.classList.add('is-booting');
    setTimeout(function () {
      document.documentElement.classList.remove('is-booting');
    }, 360);

    var VER = 'v170';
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
    /* ignore storage/viewport errors in restricted environments */
  }
})();
