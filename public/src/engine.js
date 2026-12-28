/**
 * engine.js — the audio path.
 *
 * Two behaviours carried over from the old build because they were right:
 *   1. Audio first. The playable url is fetched and handed to the element
 *      before lyrics or artwork are touched, so nothing blocks sound.
 *   2. Monotonic request tokens. Rapid skipping used to let a slow response
 *      from track 3 overwrite the state of track 5; every async step re-checks
 *      that it is still the newest request before writing anything.
 */

import * as store from './store.js';
import * as api from './api.js';
import * as offline from './offline.js';

/**
 * iOS suspends an AudioContext the moment the app is backgrounded, and once an
 * element has been routed through createMediaElementSource its output goes
 * through that context permanently — so the spectrum ring costs all audio the
 * second you switch apps. There is no way to have both on iOS, so the ring is
 * the thing that gets dropped.
 *
 * iPadOS reports itself as a Mac, hence the touch-point check.
 */
const IS_IOS =
  /iPhone|iPad|iPod/.test(navigator.userAgent) ||
  (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

// Dial.js renders a smooth wind wave whenever engine.spectrum() returns null.
// Avoiding createMediaElementSource + crossOrigin='anonymous' on the singleton
// <audio> prevents browser CORS errors, double loads, silent mixed playback
// after R2 library tracks, and forced /api/stream proxying of external CDNs.
const WANT_ANALYSER = false;

/**
 * A diagnostics log used to live here: a persisted ring buffer of engine
 * events, surfaced through a panel in settings. It did its job — it is what
 * identified that WebKit pauses the element before invoking the transport
 * handler, and that presses made while the page is suspended arrive in a burst
 * on unlock — and it is removed now that those answers are in the code itself.
 * `git log` has it if it is ever wanted back.
 */

// One-time cleanup of what the log left in storage.
try { localStorage.removeItem('vplayer:diaglog'); } catch { /* nothing to remove */ }

/**
 * One media element, and only one.
 *
 * A two-element arrangement did fix the sound on a locked screen, but it broke
 * the lock screen itself: iOS binds the now-playing session to a single element
 * in the document, and with two candidates it attached to the wrong (silent)
 * one — the transport showed that element's paused state while the other played,
 * and its buttons controlled the element making no sound.
 *
 * The blob experiment is what corrected the underlying theory. Playing a
 * `blob:` url assigns src at the moment of the change too, and that worked
 * fine while locked. So assigning a source is not what a locked screen
 * objects to — reaching for the *network* is. Hence: one element for correct
 * session binding, and the next track's bytes fetched into the HTTP cache
 * beforehand so the assignment resolves locally.
 */
const audio = new Audio();
audio.preload = 'metadata';
// Required for inline playback on iOS; without it Safari can take the element
// fullscreen or refuse to start.
audio.setAttribute('playsinline', '');
audio.playsInline = true;
// Only needed so the analyser can read samples. Where there is no analyser it
// is pure downside — a CDN that omits CORS headers would block playback.
if (WANT_ANALYSER) audio.crossOrigin = 'anonymous';

// A detached media element is unreliable on iOS: Safari treats an element in
// the document as the page's audio and keeps it running when backgrounded.
//
// It must not be display:none, and this is subtler than it looks: the UA
// stylesheet gives an <audio> without a `controls` attribute `display: none`,
// so appending it and styling only position/opacity still computes to none.
// iOS then treats it as not really present — it starts, but won't reliably keep
// playing in the background or bind the lock-screen transport to it.
audio.setAttribute('aria-hidden', 'true');
audio.style.cssText =
  'display:block;position:fixed;left:0;bottom:0;width:1px;height:1px;opacity:0;pointer-events:none;z-index:-1';
if (document.body) document.body.append(audio);
else document.addEventListener('DOMContentLoaded', () => document.body.append(audio), { once: true });

let token = 0;
let controller = null;
let analyser = null;
/** The element→context node, kept so it can be unrouted when backgrounded. */
let analyserSource = null;
let audioCtx = null;
let freq = null;
let wakeLock = null;
/** Whether the current load is intended to play (false during session restore). */
let wantPlay = false;
/** True once the <audio> element has been unlocked inside a user gesture. */
let audioUnlocked = false;
/** Re-entrancy guard so overlapping media error events cannot race each other. */
let errorHandling = false;
/** True only during hands-free auto-advance / auto-skip chains, never explicit user track picks. */
let autoSkipAllowed = false;
/** Watchdog detecting hung initial stream loads stuck at 0:00 with playing=true. */
let startWatchdog = 0;

function clearStartWatchdog() {
  clearTimeout(startWatchdog);
  startWatchdog = 0;
}

function armStartWatchdog(index, track, expectedToken) {
  clearStartWatchdog();
  if (!IS_REAL_AUDIO || !track) return;
  startWatchdog = setTimeout(() => {
    startWatchdog = 0;
    if (expectedToken !== token || !wantPlay || keepAlive || errorHandling) return;
    if (silentBlobUrl && audio.src === silentBlobUrl) return;
    if (!audio.paused && audio.readyState < 2 && audio.currentTime < 0.2) {
      console.warn('[engine] initial load stalled at 0:00, recovering', track?.name || track?.id);
      recoverBadSource(index, track, expectedToken);
    }
  }, 7000);
}

export function element() {
  return audio;
}

/**
 * Where playback was last paused, or 0 if it wasn't.
 *
 * The element's own currentTime is unreliable after a pause on a locked iOS
 * screen: the media resource may have been released and reloaded from the
 * start. This is the value to resume from.
 */
export function resumePoint() {
  return pausedAt;
}

/* -------------------------- cover → --wind tinting ------------------------- */

/**
 * The old build fed the cover's dominant colour into --primary-color, so the
 * entire interface changed hue per track and brand recognition evaporated.
 * Here exactly one variable moves, and its lightness and chroma are clamped in
 * oklch so a muddy sleeve can't wash out the panel.
 */
async function tintFromCover(url) {
  if (!url) return;
  try {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.src = url;
    await img.decode();

    const n = 24;
    const canvas = document.createElement('canvas');
    canvas.width = n;
    canvas.height = n;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, n, n);
    const { data } = ctx.getImageData(0, 0, n, n);

    // Average in linear space, weighted toward saturated pixels — a mean over
    // sRGB bytes on a mostly-black sleeve returns grey every time.
    let r = 0;
    let g = 0;
    let b = 0;
    let weight = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] < 128) continue;
      const pr = data[i] / 255;
      const pg = data[i + 1] / 255;
      const pb = data[i + 2] / 255;
      const max = Math.max(pr, pg, pb);
      const min = Math.min(pr, pg, pb);
      const sat = max - min;
      const w = 0.15 + sat * 2.2;
      r += pr * pr * w;
      g += pg * pg * w;
      b += pb * pb * w;
      weight += w;
    }
    if (!weight) return;
    const to255 = (v) => Math.round(Math.sqrt(v / weight) * 255);

    const tint = `rgb(${to255(r)} ${to255(g)} ${to255(b)})`;
    // Clamp through oklch: keep the hue, force a usable lightness and chroma.
    document.documentElement.style.setProperty(
      '--wind',
      `oklch(from ${tint} clamp(0.62, l, 0.78) clamp(0.07, c, 0.15) h)`
    );
  } catch {
    /* cross-origin or decode failure — keep the previous tint */
  }
}

/* -------------------------------- analyser --------------------------------- */

/**
 * Wired lazily on first play: constructing an AudioContext before a gesture
 * leaves it suspended on iOS, and an unused context still costs battery.
 */
/**
 * Prepare or resume the desktop AudioContext inside a synchronous user gesture,
 * without hijacking <audio> output while the context is still suspended.
 */
function unlockAnalyserContext() {
  if (!WANT_ANALYSER || !window.AudioContext) return;
  try {
    if (!audioCtx) {
      audioCtx = new AudioContext();
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 128;
      analyser.smoothingTimeConstant = 0.82;
      analyser.connect(audioCtx.destination);
      freq = new Uint8Array(analyser.frequencyBinCount);
      audioCtx.addEventListener('statechange', () => {
        if (audioCtx.state === 'suspended' && store.get().playing) {
          audioCtx.resume().catch(() => {});
        }
        if (audioCtx.state === 'running' && store.get().playing) {
          maybeAttachAnalyser();
        }
      });
    }
    if (audioCtx.state === 'suspended') {
      audioCtx.resume().catch(() => {});
    }
  } catch (err) {
    console.warn('[engine] analyser unlock failed', err);
    analyser = null;
  }
}

/**
 * Only route <audio> into WebAudio once the AudioContext is actually running
 * and the element allows CORS, so a suspended context can never silence playback.
 */
function maybeAttachAnalyser() {
  if (!WANT_ANALYSER || analyserSource || !window.AudioContext) return;
  if (!audioCtx) unlockAnalyserContext();
  if (!audioCtx || !analyser || audioCtx.state !== 'running') return;
  if (
    audio.crossOrigin !== 'anonymous' &&
    !String(currentUrl).startsWith('blob:') &&
    !String(currentUrl).startsWith('/')
  ) {
    return;
  }
  try {
    analyserSource = audioCtx.createMediaElementSource(audio);
    analyserSource.connect(analyser);
  } catch (err) {
    console.warn('[engine] analyser unavailable', err);
    analyser = null;
  }
}

/**
 * Normalised spectrum for the wind barbs, or null when unavailable — which is
 * always the case on iOS or before AudioContext is running safely.
 */
export function spectrum() {
  if (!analyser || !analyserSource || audioCtx?.state !== 'running') return null;
  analyser.getByteFrequencyData(freq);
  return freq;
}

/* --------------------- safe desktop FFT tap (captureStream) --------------------- */
// Uses captureStream() WITHOUT createMediaElementSource or crossOrigin='anonymous'
// so external CDNs never fail CORS and iOS lock-screen audio is never hijacked.
let fftCtx = null;
let fftAnalyser = null;
let fftSource = null;
let fftStreamUrl = '';
let fftBins = new Uint8Array(128);
let fftFailed = false;
let lastLyricPulseIdx = -1;
let lastLyricPulseAt = 0;

function isSameOriginAudio(url) {
  const str = String(url || '');
  if (!str) return false;
  if (str.startsWith('blob:')) return true;
  if (str.startsWith('/')) return true;
  try {
    return new URL(str, location.href).origin === location.origin;
  } catch {
    return false;
  }
}

function disconnectFftTap() {
  try { fftSource?.disconnect(); } catch {}
  fftSource = null;
  fftStreamUrl = '';
  if (fftCtx?.state === 'running') {
    fftCtx.suspend?.().catch(() => {});
  }
}

function ensureFftTap() {
  if (IS_IOS || fftFailed || document.hidden) return false;
  if (!isSameOriginAudio(currentUrl) || audio.paused) {
    disconnectFftTap();
    return false;
  }
  const captureFn = audio.captureStream || audio.mozCaptureStream;
  if (typeof captureFn !== 'function') return false;
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return false;
  try {
    if (!fftCtx) {
      fftCtx = new Ctx();
      fftAnalyser = fftCtx.createAnalyser();
      fftAnalyser.fftSize = 256;
      fftAnalyser.smoothingTimeConstant = 0.78;
      fftBins = new Uint8Array(fftAnalyser.frequencyBinCount);
    }
    if (fftCtx.state === 'suspended') {
      fftCtx.resume?.().catch(() => {});
    }
    if (!fftSource || fftStreamUrl !== currentUrl) {
      try { fftSource?.disconnect(); } catch {}
      const stream = captureFn.call(audio);
      if (!stream || !stream.getAudioTracks?.().length) return false;
      fftSource = fftCtx.createMediaStreamSource(stream);
      fftSource.connect(fftAnalyser); // Deliberately NOT connected to destination
      fftStreamUrl = currentUrl;
    }
    return fftCtx.state === 'running';
  } catch {
    fftFailed = true;
    disconnectFftTap();
    return false;
  }
}

/**
 * Normalised audio energy for desktop ink reactivity.
 * Returns mode: 'fft' (real captureStream spectrum on same-origin tracks),
 * 'pulse' (zero-CORS gentle lyric/harmonic breathing on external CDN tracks),
 * or 'idle' (paused, hidden, keepAlive, or iOS).
 */
export function audioEnergy() {
  if (IS_IOS || document.hidden || keepAlive || audio.paused || !store.get().playing) {
    if (fftCtx?.state === 'running') disconnectFftTap();
    return { active: false, mode: 'idle', bass: 0, mid: 0, treble: 0, centroid: 0.5 };
  }

  if (ensureFftTap() && fftAnalyser) {
    fftAnalyser.getByteFrequencyData(fftBins);
    let bassSum = 0;
    let midSum = 0;
    let trebleSum = 0;
    let weighted = 0;
    let total = 0;
    for (let i = 1; i <= 6; i++) bassSum += fftBins[i] || 0;
    for (let i = 7; i <= 28; i++) midSum += fftBins[i] || 0;
    for (let i = 29; i <= 70; i++) trebleSum += fftBins[i] || 0;
    for (let i = 1; i <= 70; i++) {
      const v = fftBins[i] || 0;
      weighted += v * i;
      total += v;
    }
    if (total > 24) {
      return {
        active: true,
        mode: 'fft',
        bass: Math.min(1, bassSum / (6 * 255)),
        mid: Math.min(1, midSum / (22 * 255)),
        treble: Math.min(1, trebleSum / (42 * 255)),
        centroid: Math.max(0, Math.min(1, weighted / (total * 70))),
      };
    }
  }

  // Smooth lyric-phrasing & harmonic fallback when external CDN lacks CORS or Safari lacks captureStream
  const now = performance.now();
  const s = store.get();
  if (s.lyricIndex !== lastLyricPulseIdx) {
    lastLyricPulseIdx = s.lyricIndex;
    lastLyricPulseAt = now;
  }
  const lyricBump = Math.exp(-Math.max(0, now - lastLyricPulseAt) / 650) * 0.24;
  const t = now * 0.001;
  const bass = Math.min(1, 0.16 + 0.18 * Math.pow(0.5 + 0.5 * Math.sin(t * 2.15), 2) + lyricBump);
  const mid = Math.min(1, 0.26 + 0.2 * (0.5 + 0.5 * Math.sin(t * 1.13 + 0.9)) + lyricBump * 0.8);
  const treble = Math.min(1, 0.14 + 0.16 * (0.5 + 0.5 * Math.sin(t * 3.4 + 1.8)));
  const centroid = 0.35 + 0.35 * (0.5 + 0.5 * Math.sin(t * 0.42));
  return { active: true, mode: 'pulse', bass, mid, treble, centroid };
}

/* -------------------------------- wake lock -------------------------------- */

async function holdScreen(active) {
  try {
    if (active && !wakeLock && 'wakeLock' in navigator) {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => {
        wakeLock = null;
      });
    } else if (!active && wakeLock) {
      await wakeLock.release();
      wakeLock = null;
    }
  } catch {
    /* denied or unsupported — playback is unaffected */
  }
}

/* ------------------------------ media session ------------------------------ */

const loadedCovers = new Set();
const failedCovers = new Set();
const pendingCovers = new Map();

const FALLBACK_ARTWORK = [
  { src: '/img/vane-192.png', sizes: '192x192', type: 'image/png' },
  { src: '/img/vane-512.png', sizes: '512x512', type: 'image/png' },
  { src: '/img/vane-maskable.svg', sizes: 'any', type: 'image/svg+xml' },
];

function preloadCover(url, onReady) {
  if (!url || !IS_REAL_AUDIO || typeof Image !== 'function') return;
  if (loadedCovers.has(url)) {
    onReady?.();
    return;
  }
  if (failedCovers.has(url)) return;
  if (pendingCovers.has(url)) {
    if (onReady) pendingCovers.get(url).push(onReady);
    return;
  }
  const cbs = onReady ? [onReady] : [];
  pendingCovers.set(url, cbs);
  const img = new Image();
  img.decoding = 'async';
  img.onload = () => {
    pendingCovers.delete(url);
    loadedCovers.add(url);
    for (const fn of cbs) {
      try { fn(); } catch { /* ignore */ }
    }
  };
  img.onerror = () => {
    pendingCovers.delete(url);
    failedCovers.add(url);
  };
  img.src = url;
}

let lastArtKey = '';
let lastMetaKey = '';

function publishSession(track, { playing = null, lyricLine = '' } = {}) {
  if (!('mediaSession' in navigator) || !track) return;
  navigator.mediaSession.playbackState =
    playing === null ? (audio.paused ? 'paused' : 'playing') : playing ? 'playing' : 'paused';
  const cleanLyric = String(lyricLine || '').trim();
  const trackLabel = [track.name, track.artist].filter(Boolean).join(' · ');
  const title = cleanLyric || track.name || '';
  const artist = cleanLyric ? trackLabel || track.artist || '' : track.artist || '';
  const album = track.album || '';

  let artwork = FALLBACK_ARTWORK;
  if (track.cover) {
    const hdCover = api.coverUrl(track.cover, 512);
    if (!failedCovers.has(hdCover)) {
      // Publish the 512x512 cover URL once from the very start instead of
      // swapping FALLBACK_ARTWORK -> hdCover 150ms later (which caused iOS
      // Lock Screen to flash and reload the artwork a second time).
      artwork = [
        ...[512, 192].map((s) => ({
          src: api.coverUrl(track.cover, s),
          sizes: `${s}x${s}`,
          type: 'image/jpeg',
        })),
        ...FALLBACK_ARTWORK,
      ];
      preloadCover(hdCover);
    }
  }

  const artKey = artwork[0]?.src || '';
  const metaKey = `${title}\0${artist}\0${album}\0${artKey}`;
  const existing = navigator.mediaSession.metadata;
  if (!existing || artKey !== lastArtKey) {
    lastArtKey = artKey;
    lastMetaKey = metaKey;
    navigator.mediaSession.metadata = new MediaMetadata({
      title,
      artist,
      album,
      artwork,
    });
  } else if (metaKey !== lastMetaKey) {
    lastMetaKey = metaKey;
    // Update title/artist/album in-place on the existing MediaMetadata instance
    // so iOS WebKit updates the text on the Lock Screen without destroying and
    // re-fetching the already-loaded artwork image.
    try {
      existing.title = title;
      existing.artist = artist;
      existing.album = album;
    } catch {
      navigator.mediaSession.metadata = new MediaMetadata({
        title,
        artist,
        album,
        artwork,
      });
    }
  }
  publishPosition();
}

/**
 * True when the last pause happened with the app out of view.
 *
 * That is the pause that can leave an iOS element unable to make sound again:
 * play() resolves, the transport says "playing", and nothing is heard — and it
 * does not reject, so there is nothing to catch. The only thing that revives it
 * is rebinding the source, so this flag says which of the two the play handler
 * should do.
 */
let pausedWhileHidden = false;

/**
 * Rebind the current track's source and start it, synchronously.
 *
 * This is the same thing playIndex's fast path does, and it is why the
 * play/pause control no longer has to be taken off the lock screen after a
 * pause. The previous build removed it, on the reasoning that a resume from a
 * locked screen could never work while prev/next "genuinely work — they go
 * through playIndex and build playback afresh". The second half of that was not
 * true: prev/next were reaching the network and were just as silent. Now all
 * three take the same warm, synchronous path, so the asymmetry that justified
 * hiding the button is gone.
 *
 * Returns false when there is nothing warm to rebind with, in which case the
 * caller should fall back to a plain play() and let the retry cover it.
 */
function rebuildCurrent() {
  const s = store.get();
  if (s.index < 0) return false;
  const track = s.tracks[s.index];
  const entry = track && warmGet(track.id);
  if (!entry) return false;
  // No awaits between here and play(): the whole point is to stay inside the
  // gesture. The 'playing' handler puts the playhead back to pausedAt.
  wantPlay = true;
  currentUrl = warmUrl(entry).startsWith('blob:') ? warmUrl(entry) : api.withToken(entry.url);
  audio.src = currentUrl;
  const p = audio.play();
  if (p) p.catch(() => {});
  return true;
}

/* ----------------------------- transport gating ---------------------------- */

const TRANSPORT_MIN_GAP_MS = 200;
let lastTransportAt = 0;

function transportAllowed() {
  const now = Date.now();
  if (now - lastTransportAt < TRANSPORT_MIN_GAP_MS) {
    return false;
  }
  lastTransportAt = now;
  return true;
}

/* ------------------------------- keep-alive -------------------------------- */

const KEEPALIVE_MAX_MS = 5 * 60 * 1000;
let keepAlive = false;
let keepAliveMark = 0;
let keepAliveSince = 0;
let keepAliveExitedAt = 0;
let keepAliveSongUrl = '';
let keepAliveDuration = 0;
let silentBlobUrl = '';
let silentBlobSeconds = 0;

const IS_REAL_AUDIO =
  typeof HTMLAudioElement !== 'undefined' && audio instanceof HTMLAudioElement;

/**
 * Build a duration-matched 1 kHz mono 8-bit PCM WAV blob URL (~1 KB/s) with
 * sub-audible (±1 LSB) samples. Matching the WAV duration to the song's real
 * duration (e.g. 235s = 3:55) and seeking it to keepAliveMark prevents iOS
 * WebKit's native HTMLMediaElement bridge from overwriting MPNowPlayingInfoCenter
 * duration with 10s (which previously caused the Lock Screen to show -0:00 at 3:15).
 */
function getSilentBlobUrl(targetDuration = 240) {
  const seconds = Math.max(60, Math.min(1800, Math.ceil(Number(targetDuration) || 240)));
  if (silentBlobUrl && Math.abs(silentBlobSeconds - seconds) <= 2) return silentBlobUrl;
  if (silentBlobUrl) {
    try { URL.revokeObjectURL(silentBlobUrl); } catch { /* ignore */ }
    silentBlobUrl = '';
  }
  try {
    const sampleRate = 1000;
    const numSamples = sampleRate * seconds;
    const dataSize = numSamples;
    const buf = new ArrayBuffer(44 + dataSize);
    const view = new DataView(buf);
    const bytes = new Uint8Array(buf, 44, dataSize);
    const writeStr = (off, str) => {
      for (let i = 0; i < str.length; i++) view.setUint8(off + i, str.charCodeAt(i));
    };
    writeStr(0, 'RIFF');
    view.setUint32(4, 36 + dataSize, true);
    writeStr(8, 'WAVE');
    writeStr(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate, true);
    view.setUint16(32, 1, true);
    view.setUint16(34, 8, true);
    writeStr(36, 'data');
    view.setUint32(40, dataSize, true);
    for (let i = 0; i < dataSize; i++) {
      bytes[i] = i & 1 ? 129 : 127;
    }
    silentBlobSeconds = seconds;
    silentBlobUrl = URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }));
    return silentBlobUrl;
  } catch {
    return '';
  }
}

function keepAliveBlockedBy() {
  if (!IS_IOS) return 'not ios';
  if (!store.get().iosKeepAlive) return 'setting off';
  if (document.visibilityState !== 'hidden') return 'visible';
  if (!(audio.currentTime > 0) && !(store.get().elapsed > 0)) return 'no position';
  if (!audio.src) return 'no source';
  return '';
}

let keepAliveFromOsAt = 0;

function setAudioSessionType(type) {
  if (!('audioSession' in navigator)) return;
  try {
    if (navigator.audioSession.type !== type) navigator.audioSession.type = type;
  } catch { /* unsupported */ }
}

function claimAudioSession() {
  setAudioSessionType('playback');
}

function releaseAudioSession() {
  setAudioSessionType('auto');
}

/** Returns true if the pause was held instead of performed. */
function enterKeepAlive({ fromOsPause = false } = {}) {
  if (keepAlive) return true;
  if (fromOsPause) {
    // An OS-initiated background pause (WeChat voice, phone call, Siri, AirPods removal)
    // must yield the headphone AVAudioSession instead of looping silent WAV over it.
    releaseAudioSession();
    return false;
  }
  if (keepAliveBlockedBy()) return false;

  const s = store.get();
  keepAlive = true;
  if (fromOsPause) keepAliveFromOsAt = Date.now();
  keepAliveMark = audio.currentTime > 0 ? audio.currentTime : Number(s.elapsed) || 0;
  keepAliveSince = Date.now();
  pausedAt = keepAliveMark;
  keepAliveDuration =
    Number.isFinite(audio.duration) && audio.duration > 0
      ? audio.duration
      : Number(s.duration) || Number(s.track?.duration) || 0;

  if (IS_REAL_AUDIO) {
    const sil = getSilentBlobUrl(keepAliveDuration);
    if (sil) {
      keepAliveSongUrl = currentUrl || audio.src;
      currentUrl = sil;
      audio.muted = false;
      audio.loop = true;
      audio.src = sil;
      if (keepAliveMark > 0.2) {
        try { audio.currentTime = keepAliveMark; } catch { /* loadedmetadata will set it */ }
      }
      const p = audio.play();
      if (p) {
        p.catch(() => {
          keepAlive = false;
          audio.loop = false;
          if (keepAliveSongUrl) audio.src = keepAliveSongUrl;
        });
      }
    } else {
      audio.muted = true;
      if (audio.paused) {
        const p = audio.play();
        if (p) {
          p.catch(() => {
            keepAlive = false;
            audio.muted = false;
          });
        }
      }
    }
  } else {
    audio.muted = true;
    if (audio.paused) {
      const p = audio.play();
      if (p) {
        p.catch(() => {
          keepAlive = false;
          audio.muted = false;
        });
      }
    }
  }

  store.set({ playing: false, elapsed: keepAliveMark });
  const activeTrack = s.track || s.tracks[s.index];
  const lineText = s.lyricIndex >= 0 ? s.lyrics[s.lyricIndex]?.words || '' : '';
  if (activeTrack) {
    publishSession(activeTrack, { playing: false, lyricLine: lineText });
  } else if ('mediaSession' in navigator) {
    navigator.mediaSession.playbackState = 'paused';
  }
  publishPosition(keepAliveMark);
  scheduleWarm(50, { bytes: true, includeCurrent: IS_REAL_AUDIO });
  return true;
}

/**
 * Stop holding. `resume` decides whether sound comes back or the element is
 * genuinely paused at the mark.
 */
function exitKeepAlive({ resume, why }) {
  if (!keepAlive) return;
  keepAlive = false;
  keepAliveFromOsAt = 0;
  audio.loop = false;
  audio.muted = false;
  const mark = keepAliveMark;

  if (IS_REAL_AUDIO && keepAliveSongUrl) {
    const s = store.get();
    const track = s.tracks[s.index];
    const entry = track && warmGet(track.id);
    const restoredUrl =
      entry && warmUrl(entry).startsWith('blob:')
        ? warmUrl(entry)
        : keepAliveSongUrl;
    keepAliveSongUrl = '';
    if (resume) {
      keepAliveExitedAt = Date.now();
      wantPlay = true;
      pausedAt = mark;
      currentUrl = restoredUrl;
      audio.src = currentUrl;
      if (mark > 0.2) {
        try { audio.currentTime = mark; } catch { /* loadedmetadata/playing will land on pausedAt */ }
      }
      const p = audio.play();
      if (p) {
        p.catch(() => {
          rebuildCurrent();
        });
      }
      store.set({ playing: true, elapsed: mark });
      bindSession();
      const activeTrack = track || s.track;
      const lineText = s.lyricIndex >= 0 ? s.lyrics[s.lyricIndex]?.words || '' : '';
      if (activeTrack) {
        publishSession(activeTrack, { playing: true, lyricLine: lineText });
      } else if ('mediaSession' in navigator) {
        navigator.mediaSession.playbackState = 'playing';
      }
      publishPosition(mark);
      holdScreen(true);
      return;
    }
    wantPlay = false;
    pausedAt = mark;
    currentUrl = restoredUrl;
    audio.src = currentUrl;
    audio.pause();
    if (mark > 1) {
      try { audio.currentTime = mark; } catch { /* pausedAt covers it */ }
    }
    store.set({ playing: false, elapsed: mark });
    return;
  }

  if (resume) {
    if (why === 'transport-pause-toggle') keepAliveExitedAt = Date.now();
    wantPlay = true;
    pausedAt = 0;
    if (mark > 1 && Math.abs(audio.currentTime - mark) > 1.2) {
      try { audio.currentTime = mark; } catch { /* not seekable yet */ }
    }
    if (audio.paused || why === 'transport-pause-toggle') {
      const p = audio.play();
      if (p) {
        p.catch(() => {
          rebuildCurrent();
        });
      }
    }
    store.set({ playing: true, elapsed: mark > 0 ? mark : audio.currentTime });
    bindSession();
    const s = store.get();
    const activeTrack = s.track || s.tracks[s.index];
    const lineText = s.lyricIndex >= 0 ? s.lyrics[s.lyricIndex]?.words || '' : '';
    if (activeTrack) {
      publishSession(activeTrack, { playing: true, lyricLine: lineText });
    } else if ('mediaSession' in navigator) {
      navigator.mediaSession.playbackState = 'playing';
    }
    publishPosition(mark > 0 ? mark : audio.currentTime);
    holdScreen(true);
  } else {
    wantPlay = false;
    audio.pause();
    if (mark > 1) {
      try { audio.currentTime = mark; } catch { /* not seekable; pausedAt covers it */ }
    }
  }
}

/** True while the session is being held, for the UI to explain itself. */
export function holdingSession() {
  return keepAlive;
}

let playControlsRetired = false;

function retirePlayControls() {
  if (!('mediaSession' in navigator) || playControlsRetired) return;
  if (!store.get().iosRetirePlay || store.get().iosKeepAlive) return;
  playControlsRetired = true;
  for (const action of ['play', 'pause']) {
    try {
      navigator.mediaSession.setActionHandler(action, null);
    } catch {
      /* unsupported — nothing to remove */
    }
  }
}

/** Give the control back. Pause and resume behave normally in the foreground. */
function restorePlayControls() {
  if (!playControlsRetired) return;
  playControlsRetired = false;
  bindSession();
}

/** For the UI, so it can say whether the transport is currently reduced. */
export function playControlsAvailable() {
  return !playControlsRetired;
}

function bindSession({ onlyPlayPause = false } = {}) {
  if (!('mediaSession' in navigator)) return;
  const handlers = {
    play: () => {
      wantPlay = true;
      brokenRun = 0;
      if (keepAlive) { exitKeepAlive({ resume: true, why: 'transport' }); return; }
      if (audioCtx?.state === 'suspended') audioCtx.resume().catch(() => {});
      if (IS_IOS && pausedWhileHidden && rebuildCurrent()) return;
      if (pausedAt > 1 && audio.currentTime < 0.5) {
        try { audio.currentTime = pausedAt; } catch { /* not seekable yet */ }
      }
      const p = audio.play();
      if (p) {
        p.catch(() => {
          rebuildCurrent();
        });
      }
    },
    pause: () => {
      if (keepAlive) {
        if (Date.now() - keepAliveSince > 180 && Date.now() - keepAliveFromOsAt > 1800) {
          exitKeepAlive({ resume: true, why: 'transport-pause-toggle' });
        } else if (IS_REAL_AUDIO && audio.paused && silentBlobUrl && audio.src === silentBlobUrl) {
          const p = audio.play();
          if (p) p.catch(() => {});
        }
        return;
      }
      if (enterKeepAlive()) return;
      wantPlay = false;
      audio.pause();
    },
    previoustrack: () => { if (transportAllowed('prev')) prev(); },
    nexttrack: () => { if (transportAllowed('next')) next(); },
    seekto: (d) => d.seekTime != null && seek(d.seekTime),
  };
  for (const [action, fn] of Object.entries(handlers)) {
    if (onlyPlayPause && action !== 'play' && action !== 'pause') continue;
    try {
      navigator.mediaSession.setActionHandler(action, fn);
    } catch {
      /* action unsupported on this platform */
    }
  }
}

/**
 * Keep the lock screen's scrubber in step. Without a position state iOS shows a
 * dead progress bar, and on some builds refuses to draw prev/next at all.
 */
function publishPosition(overridePos = null) {
  if (!('mediaSession' in navigator) || !navigator.mediaSession.setPositionState) return;
  const rawD = keepAlive ? keepAliveDuration : audio.duration;
  const s = store.get();
  const fallbackD = Number(s.duration) || Number(s.track?.duration) || 0;
  const d = Number.isFinite(rawD) && rawD > 0 ? rawD : fallbackD;
  if (!Number.isFinite(d) || d <= 0) return;
  const fallbackPos = pausedAt > 0.2 ? pausedAt : Number(s.elapsed) || 0;
  const rawPos =
    overridePos !== null
      ? overridePos
      : keepAlive
        ? keepAliveMark
        : audio.currentTime > 0.2
          ? audio.currentTime
          : fallbackPos;
  const position = Math.min(Math.max(rawPos, 0), d);
  // While paused or holding in keepAlive, playbackRate must be near-zero so
  // iOS MPNowPlayingInfoCenter does not advance the Lock Screen progress bar
  // while the silent keepAlive WAV blob is playing in the background.
  const isPaused = keepAlive || audio.paused || !s.playing;
  const rate = isPaused ? 0.0000001 : audio.playbackRate || 1;
  try {
    navigator.mediaSession.setPositionState({
      duration: d,
      playbackRate: rate,
      position,
    });
  } catch {
    try {
      navigator.mediaSession.setPositionState({
        duration: d,
        playbackRate: 1,
        position,
      });
    } catch {
      /* some engines reject a position state mid-seek; harmless */
    }
  }
}

/* ---------------------------------- loading -------------------------------- */

/**
 * Load the track at `index` and start it. Resolves when audio is playing (or
 * has failed); lyrics and tint continue in the background.
 *
 * `autoplay` is passed in rather than inferred from the element.
 */
export async function playIndex(index, { autoplay = true, fromSkip = false, fromAutoAdvance = false } = {}) {
  const s = store.get();
  const track = s.tracks[index];
  if (!track) return;

  controller?.abort();
  controller = new AbortController();
  const mine = ++token;
  const current = () => mine === token;
  trackStartedAt = Date.now();
  if (autoplay) claimAudioSession();

  wantPlay = Boolean(autoplay);
  autoSkipAllowed = Boolean(autoplay && (fromSkip || fromAutoAdvance));
  errorHandling = false;
  if (autoplay && !fromSkip) {
    brokenRun = 0;
  }

  clearStall();
  clearStartWatchdog();
  cancelWarm();
  stallRecoveries = 0;
  if (autoplay) unlockAnalyserContext();

  pausedAt = 0;
  currentRotateCount = 0;
  currentUrlResolvedAt = 0;
  if (!fromAutoAdvance) {
    advancing = false;
    lastAutoAdvanceAt = 0;
  }
  peakDuration = Number(track.duration) > 0 ? Number(track.duration) : 0;
  keepAliveExitedAt = 0;
  keepAliveSongUrl = '';
  audio.loop = false;
  if (keepAlive && autoplay) {
    keepAlive = false;
  }
  audio.preload = autoplay ? 'auto' : 'metadata';
  if (autoplay && audio.muted) {
    audio.muted = false;
  }
  if (WANT_ANALYSER && audio.crossOrigin !== 'anonymous') {
    audio.crossOrigin = 'anonymous';
  }

  // ---- The synchronous window -------------------------------------------
  //
  // Everything that grants permission to make sound lives in this block, and
  // it runs before the first await deliberately.
  let preresolved = autoplay ? warmGet(track.id) : null;
  if (!preresolved && autoplay) {
    const liveBlob = offline.peekObjectUrl?.(track.id);
    if (liveBlob) {
      preresolved = {
        id: track.id,
        local: liveBlob,
        url: liveBlob,
        levelLabel: '离线',
      };
    } else if (
      s.libraryIds &&
      s.libraryIds.has(String(track.id)) &&
      !(s.offlineIds && s.offlineIds.has(String(track.id)))
    ) {
      preresolved = {
        id: track.id,
        url: `/api/library/audio/${encodeURIComponent(track.id)}`,
        levelLabel: 'LIB · 库',
      };
    }
  }
  let resolved = preresolved;
  let startPromise = null;
  if (preresolved) {
    audioUnlocked = true;
    currentUrl = warmUrl(preresolved).startsWith('blob:')
      ? warmUrl(preresolved)
      : api.withToken(preresolved.url);
    audio.src = currentUrl;
    startPromise = audio.play();
    if (startPromise) startPromise.catch(() => {});
  } else if (autoplay && IS_REAL_AUDIO && (document.visibilityState === 'hidden' || !audioUnlocked)) {
    // Rapid lock-screen skip or first foreground gesture before warm is ready:
    // bind an in-memory silent WAV blob synchronously inside the user gesture so
    // iOS WebKit unlocks <audio> before the async resolveTrack() network call.
    pausedAt = 0;
    try { audio.currentTime = 0; } catch {}
    const bridgeSil = getSilentBlobUrl(track.duration || 240);
    if (bridgeSil) {
      audioUnlocked = true;
      audio.src = bridgeSil;
      const bp = audio.play();
      if (bp) bp.catch(() => {});
    }
  } else if (IS_REAL_AUDIO && document.visibilityState !== 'hidden') {
    // Immediately pause the old track when switching to an un-warmed track in the
    // foreground so the previous song never keeps playing while resolveTrack runs.
    // Reset currentTime & pausedAt BEFORE pause() so the async DOM "pause" event
    // from the previous track cannot capture the old playhead into pausedAt.
    pausedAt = 0;
    try { audio.currentTime = 0; } catch {}
    try { audio.pause(); } catch {}
  }

  const prevActiveCover =
    String(s.track?.id ?? '') === String(track.id ?? '') && s.track?.cover ? s.track.cover : '';
  const baseTrack = track.cover ? track : prevActiveCover ? { ...track, cover: prevActiveCover } : track;
  const prelimTrack = preresolved
    ? {
        ...baseTrack,
        ...Object.fromEntries(
          Object.entries(preresolved).filter(([k, v]) => (k === 'cover' && baseTrack.cover ? false : v !== null && v !== undefined && v !== ''))
        ),
      }
    : baseTrack;
  store.set({
    index,
    track: prelimTrack,
    loading: true,
    ...(autoplay ? {} : { playing: false }),
    lyrics: [],
    lyricIndex: -1,
    elapsed: 0,
    duration: Number(prelimTrack.duration) > 0 ? Number(prelimTrack.duration) : 0,
    playbackError: '',
  });
  publishSession(prelimTrack, { playing: autoplay });

  // ---- The slow path ----------------------------------------------------
  let slowHintTimer = 0;
  if (!resolved) {
    if (autoplay) {
      slowHintTimer = setTimeout(() => {
        if (current() && wantPlay && store.get().loading) {
          store.set({ levelLabel: '测速寻源中…' });
        }
      }, 1200);
    }
    resolved = await resolveTrack(track, s, controller.signal).catch((err) => {
      clearTimeout(slowHintTimer);
      if (err.name === 'AbortError' || !current()) return null;
      wantPlay = false;
      if (silentBlobUrl && audio.src === silentBlobUrl) {
        try { audio.pause(); } catch {}
      }
      store.set({
        playing: false,
        loading: false,
        ...(autoplay ? { playbackError: err.message || '解析失败' } : { playbackError: '' }),
      });
      throw err;
    });
    clearTimeout(slowHintTimer);
    if (!resolved || !current()) return;
  }

  // Spreading `resolved` wholesale let its nulls erase what the search result
  // already knew — QQ's resolve omits name, singer and lyrics in practice.
  // Take each field from the resolve only when it actually came back.
  const latestQueueTrack = store.get().tracks?.[index];
  const knownCover = baseTrack.cover || latestQueueTrack?.cover || '';
  const merged = { ...baseTrack, ...(knownCover ? { cover: knownCover } : {}) };
  for (const [k, v] of Object.entries(resolved)) {
    if (k === 'cover' && merged.cover) continue;
    if (v !== null && v !== undefined && v !== '') merged[k] = v;
  }

  // Fold the resolved artwork and titles back into the queue entry only when a
  // field actually changed, avoiding redundant store notifications on every skip.
  const tracks = store.get().tracks;
  if (tracks[index]) {
    const prevRow = tracks[index];
    const nextName = merged.name ?? prevRow.name;
    const nextArtist = merged.artist ?? prevRow.artist;
    const nextAlbum = merged.album ?? prevRow.album;
    const nextCover = merged.cover ?? prevRow.cover;
    if (
      nextName !== prevRow.name ||
      nextArtist !== prevRow.artist ||
      nextAlbum !== prevRow.album ||
      nextCover !== prevRow.cover
    ) {
      const nextTracks = [...tracks];
      nextTracks[index] = {
        ...prevRow,
        name: nextName,
        artist: nextArtist,
        album: nextAlbum,
        cover: nextCover,
      };
      store.set({ tracks: nextTracks });
    }
  }

  if (Number(merged.duration) > peakDuration) {
    peakDuration = Number(merged.duration);
  }
  store.set({
    track: merged,
     ...(peakDuration > 0 && !(store.get().duration > 0) ? { duration: peakDuration } : {}),
    levelLabel: resolved.levelLabel || api.labelOf(resolved.level || api.resolveQuality(s.quality)),
    loading: false,
  });

  if (!preresolved) {
    pausedAt = 0;
    currentUrl = api.withToken(resolved.url);
    currentUrlResolvedAt = Date.now();
    warmPut(track.id, { ...resolved, id: track.id, url: currentUrl });
    audio.src = currentUrl;
    try { audio.currentTime = 0; } catch {}
    if (autoplay) {
      startPromise = audio.play();
      if (startPromise) startPromise.catch(() => {});
    }
  } else {
    currentUrlResolvedAt = Date.now();
  }

  if (autoplay && current()) {
    armStartWatchdog(index, track, mine);
  }

  offline.releaseAllExcept([track.id, resolved?.offlineId, ...warmIds()].filter(Boolean));
  publishSession(merged, { playing: autoplay });

  if (autoplay) {
    try {
      maybeAttachAnalyser();
      if (audioCtx?.state === 'suspended') audioCtx.resume().catch(() => {});
      if (startPromise) await startPromise;
    } catch (err) {
      if (current() && wantPlay) {
        if (
          IS_REAL_AUDIO &&
          err?.name === 'NotAllowedError' &&
          !audio.error &&
          document.visibilityState !== 'hidden'
        ) {
          clearStartWatchdog();
          wantPlay = false;
          store.set({ playing: false, loading: false, playbackError: '' });
        } else {
          if (err.name !== 'AbortError') console.warn('[engine] start refused', err);
          setTimeout(() => {
            if (!current() || !wantPlay) return;
            audio.play().catch((retryErr) => {
              if (!current() || !wantPlay) return;
              if (
                IS_REAL_AUDIO &&
                (retryErr?.name === 'NotAllowedError' || retryErr?.name === 'AbortError') &&
                !audio.error &&
                document.visibilityState !== 'hidden'
              ) {
                clearStartWatchdog();
                wantPlay = false;
                store.set({ playing: false, loading: false, playbackError: '' });
                return;
              }
              recoverBadSource(index, track, mine);
            });
          }, 120);
        }
      }
    }
  }

  if (String(currentUrl).startsWith('blob:')) offline.touch(resolved?.offlineId || track.id).catch(() => {});

  if (autoplay) {
    scheduleWarm();
  }

  // Non-blocking tail: artwork tint, then lyrics.
  tintFromCover(api.coverUrl(merged.cover, 512));

  api
    .lyrics(track.id, {
      name: track.name,
      artist: track.artist,
      duration: Number(merged.duration) || Number(track.duration) || 0,
      matchedId: resolved?.matchedId || undefined,
    })
    .then((lines) => {
      if (!current()) return;
      if (lines.length) store.set({ lyrics: lines });
      else if (resolved.lyric) store.set({ lyrics: api.parseLyrics(resolved.lyric, '') });
      else store.set({ lyrics: [] });
    })
    .catch(() => {
      if (!current()) return;
      store.set({ lyrics: resolved.lyric ? api.parseLyrics(resolved.lyric, '') : [] });
    });
}

/**
 * Find a playable url for a track: device copy first, then the api.
 */
async function resolveTrack(track, s, signal, { touch = true, fresh = false } = {}) {
  const curStore = store.get();
  const idKey = String(track.id);
  let offlineTargetId = curStore.offlineIds.has(idKey) ? idKey : null;
  if (!offlineTargetId && track?.name && Array.isArray(curStore.offlineTracks)) {
    const normA = (v) => String(v || '').trim().toLowerCase().replace(/\s*[、/,，&]\s*/g, '/').replace(/\s+/g, ' ');
    const tKey = `${String(track.name || '').trim().toLowerCase().replace(/\s+/g, ' ')}::${normA(track.artist)}`;
    if (tKey !== '::') {
      const hit = curStore.offlineTracks.find(
        (r) => r?.id && `${String(r.name || '').trim().toLowerCase().replace(/\s+/g, ' ')}::${normA(r.artist)}` === tKey
      );
      if (hit && curStore.offlineIds.has(String(hit.id))) offlineTargetId = String(hit.id);
    }
  }
  if (offlineTargetId) {
    const stored = await offline.meta(offlineTargetId).catch(() => null);
    if (!stored) {
      curStore.offlineIds.delete(offlineTargetId);
    } else {
      const sound = await offline.verify(offlineTargetId).catch(() => ({ ok: false }));
      if (!sound.ok) {
        console.warn('[offline] discarding unusable copy', offlineTargetId, sound);
        curStore.offlineIds.delete(offlineTargetId);
        await offline.remove(offlineTargetId).catch(() => {});
      } else {
        const url = await offline.objectUrl(offlineTargetId).catch(() => null);
        if (url) {
          if (touch) offline.touch(offlineTargetId).catch(() => {});
          return {
            ...stored,
            id: track.id,
            offlineId: offlineTargetId,
            url,
            source: stored.source || track.source || '',
            levelLabel: `${(stored.levelLabel || stored.level || '').split(' · ')[0] || '离线'} · 离线`,
          };
        }
        curStore.offlineIds.delete(offlineTargetId);
      }
    }
  }

  const inflight = inflightPrewarm.get(idKey);
  if (inflight) {
    const pre = await inflight.catch(() => null);
    if (pre?.url) return pre;
  }

  return api.song(track.id, s.quality, signal, s.resolver, undefined, {
    name: track.name,
    artist: track.artist,
    duration: Number(track.duration) || 0,
    ...(track.vip ? { vip: true } : {}),
    ...(fresh ? { fresh: true } : {}),
  });
}

const inflightPrewarm = new Map();

/**
 * Pre-resolve a single track (e.g. on pointerdown in Search or Charts) so that
 * by the time click -> playIndex runs, warmGet(track.id) hits synchronously.
 */
let prewarmEpoch = 0;
let prewarmController = null;

export function prewarmTrack(track, expectedEpoch = prewarmEpoch) {
  if (!track?.id || expectedEpoch !== prewarmEpoch) return null;
  const key = String(track.id);
  const hit = warmGet(key);
  if (hit) return Promise.resolve(hit);
  if (inflightPrewarm.has(key)) return inflightPrewarm.get(key);
  if (track.cover) preloadCover(api.coverUrl(track.cover, 512));
  const s = store.get();
  if (!prewarmController || prewarmController.signal.aborted) {
    prewarmController = new AbortController();
  }
  const p = resolveTrack(track, s, prewarmController.signal, { touch: false })
    .then((res) => {
      if (expectedEpoch !== prewarmEpoch) return null;
      if (res?.url) {
        if (res.cover) preloadCover(api.coverUrl(res.cover, 512));
        const entry = { ...res, id: track.id, url: api.withToken(res.url) };
        warmPut(track.id, entry);
        return entry;
      }
      return null;
    })
    .catch(() => null)
    .finally(() => {
      inflightPrewarm.delete(key);
    });
  inflightPrewarm.set(key, p);
  return p;
}

/**
 * Pre-resolve the top visible tracks of a newly loaded Chart or Search list
 * in the background so tapping the top tracks starts playback with zero delay.
 */
export async function prewarmTracks(tracks, count = 4) {
  if (!Array.isArray(tracks) || !tracks.length) return;
  const myEpoch = prewarmEpoch;
  for (const item of tracks.slice(0, count)) {
    if (myEpoch !== prewarmEpoch) return;
    if (!item?.id || warmGet(item.id)) continue;
    await prewarmTrack(item, myEpoch);
  }
}

/** Tracks already re-resolved after a bad source, so this happens once each. */
const badSourceRetried = new Set();

/**
 * Last resort when the element will not load a url at all.
 */
async function recoverBadSource(index, track, expectedToken = token) {
  if (expectedToken !== token || !wantPlay || errorHandling) return;
  const key = String(track.id);
  if (badSourceRetried.has(key)) {
    clearStartWatchdog();
    wantPlay = false;
    try { audio.pause(); } catch {}
    store.set({
      playing: false,
      loading: false,
      playbackError:
        document.visibilityState === 'hidden'
          ? '后台切歌被系统拦截，回到应用点播放继续'
          : '这首歌的音源打不开，换个音质或音源再试',
    });
    return;
  }
  badSourceRetried.add(key);

  // If the failing source was a stale cloud-library stub or corrupt offline
  // blob, drop that shortcut so resolveTrack fetches a fresh upstream URL.
  const wasLibUrl = String(audio.src).includes('/api/library/audio/');
  if (wasLibUrl) {
    store.get().libraryIds?.delete(key);
  }
  if (String(audio.src).startsWith('blob:') && store.get().offlineIds?.has(key)) {
    store.get().offlineIds.delete(key);
    offline.remove(track.id).catch(() => {});
  }
  warmDrop(key);

  try {
    const resolved = await resolveTrack(track, store.get(), controller?.signal, { fresh: true });
    if (!resolved?.url) throw new Error('no url');
    if (expectedToken !== token || store.get().index !== index || !wantPlay) return;
    currentUrl = api.withToken(resolved.url);
    currentUrlResolvedAt = Date.now();
    warmPut(track.id, { ...resolved, id: track.id, url: currentUrl });
    audio.src = currentUrl;
    store.set({
      levelLabel: resolved.levelLabel || api.labelOf(resolved.level || api.resolveQuality(store.get().quality)),
      playbackError: '',
    });
    await audio.play();
  } catch (err) {
    if (expectedToken === token) {
      if (
        IS_REAL_AUDIO &&
        (err?.name === 'NotAllowedError' || err?.name === 'AbortError') &&
        !audio.error &&
        document.visibilityState !== 'hidden'
      ) {
        wantPlay = false;
        store.set({ playing: false, loading: false, playbackError: '' });
        return;
      }
      if (await recoverViaFallback(expectedToken)) return;
      clearStartWatchdog();
      wantPlay = false;
      try { audio.pause(); } catch {}
      store.set({ playing: false, loading: false, playbackError: '这首歌的音源打不开，换个音质或音源再试' });
    }
  }
}

/**
 * Explicitly rotate to an alternate healthy backup node for the current track
 * while preserving the user's current playhead position.
 */
export async function retryCurrentAlternate() {
  const s = store.get();
  const track = s.track || s.tracks[s.index];
  if (!track?.id) return;
  const resumeAt = Math.max(pausedAt, Number(s.elapsed) || 0);
  const mine = ++token;
  controller?.abort();
  controller = new AbortController();
  wantPlay = true;
  autoSkipAllowed = false;
  brokenRun = 0;
  currentRotateCount += 1;
  clearStartWatchdog();
  unlockAnalyserContext();

  const key = String(track.id);
  warmDrop(key);
  badSourceRetried.delete(key);
  fallbackTried.delete(key);
  lowQualityRetryFor.delete(key);

  if (IS_REAL_AUDIO && !audioUnlocked) {
    const bridgeSil = getSilentBlobUrl(track.duration || 240);
    if (bridgeSil) {
      audioUnlocked = true;
      audio.src = bridgeSil;
      const bp = audio.play();
      if (bp) bp.catch(() => {});
    }
  }
  store.set({ loading: true, playbackError: '', levelLabel: '切换备用源…' });
  try {
    const alt = await api.song(track.id, s.quality, controller.signal, 'lx', currentRotateCount, {
      name: track.name,
      artist: track.artist,
      duration: Number(track.duration) || 0,
      ...(track.vip ? { vip: true } : {}),
      fresh: true,
    });
    if (!alt?.url || mine !== token || !wantPlay) return;
    currentUrl = api.withToken(alt.url);
    currentUrlResolvedAt = Date.now();
    pausedAt = resumeAt > 1 ? resumeAt : 0;
    warmPut(track.id, { ...alt, id: track.id, url: currentUrl });
    audio.src = currentUrl;
    store.set({
      loading: false,
      playbackError: '',
      levelLabel: alt.levelLabel || '备用源',
    });
    armStartWatchdog(s.index, track, mine);
    await audio.play();
    api
      .lyrics(track.id, {
        name: track.name,
        artist: track.artist,
        duration: Number(alt.duration) || Number(track.duration) || 0,
        matchedId: alt.matchedId || undefined,
      })
      .then((lines) => {
        if (mine === token && lines.length) store.set({ lyrics: lines });
      })
      .catch(() => {});
  } catch (err) {
    if (mine !== token) return;
    clearStartWatchdog();
    wantPlay = false;
    store.set({
      loading: false,
      playing: false,
      playbackError: err?.message || '所有备用源均暂不可用，请稍后重试',
    });
  }
}

/* --------------------------------- transport ------------------------------- */

export async function toggle() {
  const s = store.get();
  if (keepAlive) {
    exitKeepAlive({ resume: true, why: 'toggle' });
    return;
  }
  if (!s.track) {
    if (s.tracks.length) await playIndex(s.index >= 0 ? s.index : 0);
    else if (s.upNext.length) next();
    return;
  }
  if (audio.paused) {
    wantPlay = true;
    brokenRun = 0;
    unlockAnalyserContext();

    const mark = pausedAt;

    const isExternalStale =
      Boolean(currentUrl) &&
      !String(currentUrl).startsWith('blob:') &&
      !String(currentUrl).includes('/api/library/audio/') &&
      currentUrlResolvedAt > 0 &&
      Date.now() - currentUrlResolvedAt > 12 * 60 * 1000;

    if (!audio.src || audio.error || isExternalStale) {
      if (isExternalStale && IS_REAL_AUDIO && !audioUnlocked) {
        const bridgeSil = getSilentBlobUrl(s.track.duration || 240);
        if (bridgeSil) {
          audioUnlocked = true;
          audio.src = bridgeSil;
          const bp = audio.play();
          if (bp) bp.catch(() => {});
        }
      }
      if (isExternalStale) {
        try {
          const refreshed = await resolveTrack(s.track, store.get(), controller?.signal, { fresh: true });
          if (refreshed?.url && wantPlay) {
            currentUrl = api.withToken(refreshed.url);
            currentUrlResolvedAt = Date.now();
            pausedAt = mark;
            warmPut(s.track.id, { ...refreshed, id: s.track.id, url: currentUrl });
            audio.src = currentUrl;
            store.set({ levelLabel: refreshed.levelLabel || store.get().levelLabel, playbackError: '' });
            await audio.play();
            if (mark > 1 && Math.abs(audio.currentTime - mark) > 1.5) seek(mark);
            return;
          }
        } catch {
          /* fall through to playIndex */
        }
      }
      await playIndex(s.index >= 0 ? s.index : 0);
      if (mark > 1) seek(mark);
      return;
    }

    if (mark > 1 && audio.currentTime < 0.5) {
      try {
        audio.currentTime = mark;
      } catch {
        /* not seekable yet; the 'playing' handler will correct it */
      }
    }

    audioUnlocked = true;
    audio.preload = 'auto';
    store.set({ playbackError: '' });
    armStartWatchdog(s.index, s.track || s.tracks[s.index], token);
    try {
      await audio.play();
    } catch (err) {
      if (IS_REAL_AUDIO && err?.name === 'NotAllowedError') {
        clearStartWatchdog();
        wantPlay = false;
        store.set({ playing: false, loading: false, playbackError: '' });
      } else {
        recoverBadSource(s.index, s.track || s.tracks[s.index], token);
      }
    }
  } else {
    clearStartWatchdog();
    wantPlay = false;
    audio.pause();
    disconnectFftTap();
    releaseAudioSession();
    if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'paused';
  }
}

/** Fully stop playback, abort in-flight loads, and release the OS audio session (e.g. on logout). */
export function stop() {
  prewarmEpoch += 1;
  prewarmController?.abort();
  prewarmController = null;
  controller?.abort();
  controller = null;
  token += 1;
  wantPlay = false;
  autoSkipAllowed = false;
  errorHandling = false;
  advancing = false;
  clearStall();
  clearStartWatchdog();
  cancelWarm();
  if (keepAlive) {
    keepAlive = false;
    keepAliveSongUrl = '';
  }
  audio.loop = false;
  try { audio.pause(); } catch {}
  disconnectFftTap();
  releaseAudioSession();
  store.set({ playing: false, loading: false, playbackError: '' });
  holdScreen(false);
  if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'paused';
}

const warm = new Map(); // id -> { url, level, levelLabel, at, ... }
const WARM_MAX = 24;
/** At most this many entries may hold downloaded bytes at once. */
const WARM_BLOB_MAX = 3;
/** Upstream urls expire — NetEase's in about twenty minutes. Re-resolve first. */
const WARM_TTL = 8 * 60 * 1000;

function warmGet(id) {
  const hit = warm.get(String(id));
  if (!hit) return null;
  if (!String(warmUrl(hit)).startsWith('blob:') && Date.now() - hit.at > WARM_TTL) {
    warmDrop(String(id));
    return null;
  }
  return hit;
}

/** Revoke anything this entry allocated, then forget it. */
function warmDrop(key) {
  const hit = warm.get(String(key));
  if (
    hit?.local &&
    hit.local !== currentUrl &&
    hit.local !== keepAliveSongUrl &&
    hit.local !== audio.src
  ) {
    try { URL.revokeObjectURL(hit.local); } catch { /* already gone */ }
  }
  warm.delete(String(key));
}

function warmPut(id, entry) {
  const key = String(id);
  const previous = warm.get(key);
  const local = entry.local ?? previous?.local ?? null;
  if (previous && previous.local && previous.local !== local) warmDrop(key);
  warm.delete(key);
  warm.set(key, { ...entry, local, at: Date.now() });
  const playing = String(store.get().tracks[store.get().index]?.id ?? '');
  while (warm.size > WARM_MAX) {
    const victim = [...warm.keys()].find((k) => k !== playing);
    if (!victim) break;
    warmDrop(victim);
  }
}

/** Clear everything, revoking as it goes. */
function warmClear() {
  for (const key of [...warm.keys()]) warmDrop(key);
}

function warmUrl(entry) {
  return entry?.local || entry?.url || '';
}

function warmIds() {
  const out = [...warm.keys()];
  for (const v of warm.values()) {
    if (v?.offlineId) out.push(String(v.offlineId));
  }
  return out;
}

let warmAbort = null;
/** The url the element is playing, when it was resolved, and rotation index. */
let currentUrl = '';
let currentUrlResolvedAt = 0;
let currentRotateCount = 0;
/** Where playback was paused, so a reloaded element can be put back. */
let pausedAt = 0;

/** Abandon an in-flight warm — used when the playing track starts to starve. */
function cancelWarm() {
  clearTimeout(warmTimer);
  warmBytesPending = false;
  warmRerunBytes = false;
  try { warmAbort?.abort(); } catch { /* already settled */ }
  warmAbort = null;
}

/** Above this, a track is streamed rather than held; a master can be 60MB+. */
const MAX_WARM_BLOB = 48 * 1024 * 1024;

async function warmBlob(url, entry = null) {
  cancelWarm();
  warmAbort = new AbortController();
  const signal = warmAbort.signal;
  try {
    let res;
    try {
      res = await fetch(url, { cache: 'force-cache', priority: 'low', signal });
    } catch (err) {
      if (err?.name === 'AbortError' || signal.aborted) return null;
      const canRelay =
        typeof location !== 'undefined' &&
        Boolean(location.origin) &&
        /^https?:\/\//i.test(url) &&
        !String(url).startsWith(location.origin);
      if (!canRelay) return null;
      res = await fetch(api.withToken(`/api/stream?url=${encodeURIComponent(url)}`), {
        cache: 'force-cache',
        priority: 'low',
        signal,
      });
    }
    if (!res.ok) return null;
    const declared = Number(res.headers.get('content-length')) || 0;
    if (declared > MAX_WARM_BLOB) {
      if (entry) entry.oversized = true;
      try { res.body?.cancel(); } catch { /* already closed */ }
      return null;
    }
    const blob = await res.blob();
    if (signal.aborted) return null;
    if (blob.size > MAX_WARM_BLOB) {
      if (entry) entry.oversized = true;
      return null;
    }
    return URL.createObjectURL(blob);
  } catch {
    return null;
  }
}

function warmTargets() {
  const s = store.get();
  const out = [];
  const seen = new Set();
  const add = (item) => {
    if (!item?.id || seen.has(String(item.id))) return;
    seen.add(String(item.id));
    out.push(item);
  };

  const plan = store.whatsNext();
  if (plan) add(plan.from === 'upNext' ? s.upNext[0] : s.tracks[plan.index]);

  if (s.tracks.length > 2 && s.index >= 0 && s.mode !== 'random') {
    add(s.tracks[(s.index + 2) % s.tracks.length]);
  }

  const back = store.prevIndex();
  if (back >= 0) add(s.tracks[back]);

  if (s.index >= 0) add(s.tracks[s.index]);
  return out;
}

function warmResolveTargets() {
  const s = store.get();
  const out = warmTargets();
  const seen = new Set(out.map((t) => String(t.id)));
  const add = (item) => {
    if (!item?.id || seen.has(String(item.id))) return;
    seen.add(String(item.id));
    out.push(item);
  };
  for (const item of s.upNext.slice(0, 3)) add(item);
  const len = s.tracks.length;
  if (len > 1 && s.index >= 0 && s.mode !== 'random') {
    for (let step = 2; step <= 8; step++) {
      add(s.tracks[(s.index + step) % len]);
    }
    for (let step = 2; step <= 2; step++) {
      add(s.tracks[(s.index - step + len) % len]);
    }
  }
  return out;
}

let warming = false;
let warmRerunResolve = false;
let warmRerunBytes = false;
let warmRerunIncludeCurrent = false;

async function warmNeighbours({ bytes = false, includeCurrent = false } = {}) {
  if (IS_REAL_AUDIO && !audioUnlocked && !wantPlay && !store.get().playing && !keepAlive) {
    return;
  }
  if (warming) {
    warmRerunResolve = true;
    if (bytes) warmRerunBytes = true;
    if (includeCurrent) warmRerunIncludeCurrent = true;
    return;
  }
  warming = true;
  try {
    const s = store.get();
    const startIdx = s.index;
    const playingId = s.index >= 0 ? String(s.tracks[s.index]?.id ?? '') : '';
    const rawTargets = warmTargets();
    // When holding with a silent blob, warm the current track first so resume is local.
    const targets =
      includeCurrent && playingId
        ? [
            ...rawTargets.filter((t) => String(t.id) === playingId),
            ...rawTargets.filter((t) => String(t.id) !== playingId),
          ]
        : rawTargets;
    const resolveList = warmResolveTargets();

    for (const item of resolveList) {
      if (store.get().index !== startIdx) {
        warmRerunResolve = true;
        break;
      }
      if (item?.cover) preloadCover(api.coverUrl(item.cover, 512));
      const existing = warmGet(item.id);
      if (existing) {
        if (existing.cover) preloadCover(api.coverUrl(existing.cover, 512));
        continue;
      }
      let resolved = null;
      try {
        resolved = await resolveTrack(item, s, undefined, { touch: false });
      } catch {
        continue;
      }
      if (!resolved?.url) continue;
      if (resolved.cover) preloadCover(api.coverUrl(resolved.cover, 512));
      warmPut(item.id, { ...resolved, id: item.id, url: api.withToken(resolved.url) });
    }

    if (!bytes) return;

    const targetIds = new Set(targets.map((t) => String(t.id)));
    for (const item of targets) {
      if (!includeCurrent && String(item.id) === playingId) continue;
      const entry = warm.get(String(item.id));
      if (!entry || entry.local || entry.oversized) continue;
      const url = String(entry.url);
      if (url.startsWith('blob:') || url === currentUrl) continue;
      const heldEntries = [...warm.entries()].filter(([, x]) => x.local);
      if (heldEntries.length >= WARM_BLOB_MAX) {
        const victim =
          heldEntries.find(([k]) => !targetIds.has(k) && k !== playingId) ||
          heldEntries.find(([k]) => k !== String(item.id) && k !== playingId);
        if (victim) {
          try { URL.revokeObjectURL(victim[1].local); } catch { /* already gone */ }
          victim[1].local = null;
        } else {
          return;
        }
      }
      const local = await warmBlob(url, entry);
      if (local) {
        const still = warm.get(String(item.id));
        if (still === entry) {
          entry.local = local;
        } else {
          try { URL.revokeObjectURL(local); } catch { /* already gone */ }
        }
      }
      const remainingTargets = targets.filter((t) => {
        if (!includeCurrent && String(t.id) === playingId) return false;
        const e = warm.get(String(t.id));
        return e && !e.local && !e.oversized;
      });
      const currentBlobs = [...warm.values()].filter((x) => x.local).length;
      if (remainingTargets.length > 0 && currentBlobs < WARM_BLOB_MAX) {
        warmRerunBytes = true;
        if (includeCurrent) warmRerunIncludeCurrent = true;
      }
      return;
    }
  } finally {
    warming = false;
    if (warmRerunBytes || warmRerunResolve) {
      const wantBytes = warmRerunBytes;
      const inc = warmRerunIncludeCurrent || (keepAlive && IS_REAL_AUDIO);
      warmRerunResolve = false;
      warmRerunBytes = false;
      warmRerunIncludeCurrent = false;
      scheduleWarm(60, { bytes: wantBytes, includeCurrent: inc });
    }
  }
}

let warmTimer = 0;
let warmBytesPending = false;
let warmIncludeCurrentPending = false;
function scheduleWarm(delay = 800, opts = {}) {
  if (opts.bytes) warmBytesPending = true;
  if (opts.includeCurrent) warmIncludeCurrentPending = true;
  clearTimeout(warmTimer);
  warmTimer = setTimeout(() => {
    const bytes = Boolean(opts.bytes || warmBytesPending);
    const includeCurrent = Boolean(opts.includeCurrent || warmIncludeCurrentPending);
    warmBytesPending = false;
    warmIncludeCurrentPending = false;
    warmNeighbours({ bytes, includeCurrent });
  }, delay);
}

export function next({ fromAutoAdvance = false } = {}) {
  const plan = store.whatsNext();
  if (!plan) return;

  if (fromAutoAdvance) {
    advancing = true;
    lastAutoAdvanceAt = Date.now();
  }

  if (plan.from === 'upNext') {
    const s = store.get();
    const [item, ...rest] = s.upNext;
    const at = s.index >= 0 ? s.index + 1 : 0;
    const tracks = [...s.tracks];
    tracks.splice(at, 0, item);
    store.set({ tracks, upNext: rest });
    playIndex(at, { fromAutoAdvance }).catch(() => skipBroken());
    return;
  }

  playIndex(plan.index, { fromAutoAdvance }).catch(() => skipBroken());
}

export function prev() {
  const i = store.consumePrevIndex ? store.consumePrevIndex() : store.prevIndex();
  if (i >= 0) playIndex(i).catch(() => skipBroken());
}

/** Consecutive failed tracks; stops automatic skipping once > 3. */
let brokenRun = 0;
/** Sources already retried without CORS, so a second failure is final. */
const corsRetryFor = new Set();
/** Tracks already retried at 128k, so a bad one can't loop the downgrade. */
const lowQualityRetryFor = new Set();
/** Tracks already re-resolved through the fallback, so we ask it only once. */
const fallbackTried = new Set();

/**
 * Ask the fallback resolver for a different link before writing the track off.
 */
async function recoverViaFallback(expectedToken = token) {
  const s = store.get();
  const track = s.tracks[s.index];
  if (!track || !s.fallbackAvailable || s.resolver === 'lx') return false;
  if (String(audio.src).startsWith('blob:')) return false;

  const key = String(track.id);
  if (fallbackTried.has(key)) return false;
  fallbackTried.add(key);

  try {
    const alt = await api.song(track.id, s.quality, controller?.signal, 'lx', undefined, {
      name: track.name,
      artist: track.artist,
      duration: Number(track.duration) || 0,
      ...(track.vip ? { vip: true } : {}),
    });
    if (!alt?.url || expectedToken !== token || !wantPlay) return false;
    currentUrl = api.withToken(alt.url);
    currentUrlResolvedAt = Date.now();
    audio.src = currentUrl;
    store.set({ levelLabel: alt.levelLabel || '备用源', playbackError: '' });
    await audio.play();
    return true;
  } catch {
    return false;
  }
}

let lastSkipAt = 0;
function skipBroken() {
  if (!wantPlay) return;
  clearStartWatchdog();
  const nowMs = performance.now();
  if (nowMs - lastSkipAt < 900 && brokenRun >= 2) {
    brokenRun = 99;
  }
  lastSkipAt = nowMs;

  if (++brokenRun > 3) {
    // Do NOT reset brokenRun = 0 here: leaving brokenRun > 3 and clearing
    // wantPlay prevents any late asynchronous error callback from restarting
    // another 3-track skip cycle across the playlist.
    wantPlay = false;
    try { audio.pause(); } catch {}
    store.set({
      playing: false,
      loading: false,
      playbackError: '连续多首无法播放，已停止。请检查网络或音源。',
    });
    return;
  }
  const i = store.nextIndex();
  if (i >= 0 && i !== store.get().index) {
    playIndex(i, { autoplay: true, fromSkip: true }).catch(() => skipBroken());
  } else {
    wantPlay = false;
    try { audio.pause(); } catch {}
    store.set({ playing: false, loading: false });
  }
}

const listenedHandlers = new Set();
let listenedFired = '';

export function onListened(fn) {
  listenedHandlers.add(fn);
  return () => listenedHandlers.delete(fn);
}

export function seek(seconds) {
  const s = store.get();
  const rawD = keepAlive ? keepAliveDuration : audio.duration;
  const d =
    Number.isFinite(rawD) && rawD > 0
      ? rawD
      : Number(s.duration) || Number(s.track?.duration) || 0;
  if (!Number.isFinite(d) || d <= 0) {
    const pending = Math.max(0, Number(seconds) || 0);
    if (pending > 0) {
      pausedAt = pending;
      store.set({ elapsed: pending });
    }
    return;
  }
  const target = Math.max(0, Math.min(d, Number(seconds) || 0));
  if (!keepAlive) cancelWarm();
  if (keepAlive) keepAliveMark = target;
  if (audio.paused || keepAlive || pausedAt > 0) pausedAt = target;
  if (!(keepAlive && IS_REAL_AUDIO && keepAliveSongUrl)) {
    try {
      audio.currentTime = target;
    } catch {
      /* not seekable yet; pausedAt will land on it when playing fires */
    }
  }
  const patch = { elapsed: target };
  if (s.lyrics.length) {
    const li = api.lyricIndexAt(s.lyrics, target);
    if (li !== s.lyricIndex) {
      patch.lyricIndex = li;
      const lineText = li >= 0 ? s.lyrics[li]?.words || '' : '';
      if (s.track) publishSession(s.track, { lyricLine: lineText });
    }
  }
  store.set(patch);
  publishPosition(target);
}

/** Seek to an absolute time in seconds. */
export function seekTo(seconds) {
  seek(seconds);
}

/**
 * Seek to `seconds` AND start/resume playback synchronously inside the user
 * gesture. Used by full-screen lyrics (跳播 pill and tapping a lyric line) so
 * seeking while paused or before first play immediately produces sound on iOS.
 */
export function seekAndPlay(seconds) {
  const target = Math.max(0, Number(seconds) || 0);
  const s = store.get();

  // 1. If holding in iOS Lock Screen keepAlive, update the mark and exit with resume=true
  if (keepAlive) {
    keepAliveMark = target;
    pausedAt = target;
    exitKeepAlive({ resume: true, why: "lyric-seek" });
    return;
  }

  // 2. If no track is loaded on <audio> yet (cold boot or session restore),
  //    set pausedAt = target and start playIndex synchronously inside the gesture.
  if (!audio.src) {
    const idx = s.index >= 0 ? s.index : 0;
    if (s.tracks.length > idx) {
      wantPlay = true;
      brokenRun = 0;
      playIndex(idx, { autoplay: true })
        .then(() => {
          if (target > 0.2) seek(target);
        })
        .catch(() => {});
      if (target > 0.2) {
        pausedAt = target;
        store.set({ elapsed: target });
      }
    }
    return;
  }

  // 3. Seek to target, then if paused, start playback synchronously inside the gesture.
  seek(target);
  if (audio.paused || !s.playing) {
    wantPlay = true;
    brokenRun = 0;
    if (audioCtx?.state === "suspended") audioCtx.resume().catch(() => {});
    if (IS_IOS && pausedWhileHidden && rebuildCurrent()) return;
    if (pausedAt > 0.2 && Math.abs(audio.currentTime - pausedAt) > 1) {
      try { audio.currentTime = pausedAt; } catch { /* playing handler will land on pausedAt */ }
    }
    const p = audio.play();
    if (p && typeof p.catch === "function") {
      p.catch(() => {
        rebuildCurrent();
      });
    }
  }
}

export function seekBearing(degrees) {
  const d = ((degrees % 360) + 360) % 360;
  const s = store.get();
  const rawD = keepAlive ? keepAliveDuration : audio.duration;
  const dur =
    Number.isFinite(rawD) && rawD > 0
      ? rawD
      : Number(s.duration) || Number(s.track?.duration) || 0;
  if (dur > 0) seek((d / 360) * dur);
}

export function setVolume(v) {
  const clamped = Math.max(0, Math.min(1, Number(v) || 0));
  try {
    audio.volume = clamped;
  } catch {
    /* read-only on some iOS builds */
  }
  if (!keepAlive) {
    audio.muted = clamped === 0;
  }
  store.set({ volume: clamped });
}

/* ---------------------------------- stalls ---------------------------------- */

let stallTimer = 0;
let lastProgressAt = 0;
let advancing = false;
let lastAutoAdvanceAt = 0;
let autoAdvancedForToken = -1;
let trackStartedAt = 0;
let peakDuration = 0;
let stallRecoveries = 0;

function expectedTrackDuration(s = store.get()) {
  const trackDur = Number(s.track?.duration) || 0;
  const storeDur = Number(s.duration) || 0;
  const lastLyricTime =
    Array.isArray(s.lyrics) && s.lyrics.length > 0
      ? (Number(s.lyrics[s.lyrics.length - 1]?.time) || 0) + 8
      : 0;
  return Math.max(peakDuration, trackDur, storeDur, lastLyricTime);
}

function clearStall() {
  clearTimeout(stallTimer);
  stallTimer = 0;
}

function armStall() {
  if (keepAlive || (silentBlobUrl && audio.src === silentBlobUrl)) return;
  if (audio.readyState < 3) cancelWarm();
  if (stallTimer || !store.get().playing || audio.paused) return;
  const armedAtPos = audio.currentTime;
  stallTimer = setTimeout(async () => {
    stallTimer = 0;
    if (keepAlive || !store.get().playing || audio.paused) return;
    if (performance.now() - lastProgressAt < 6000) return;
    // On a locked iOS screen, WebKit throttles timeupdate events while audio
    // continues playing normally in hardware. If currentTime moved forward,
    // playback is NOT stalled.
    if (Math.abs(audio.currentTime - armedAtPos) > 0.2) {
      lastProgressAt = performance.now();
      return;
    }

    const at = audio.currentTime;
    if (++stallRecoveries > 3) {
      store.set({ playbackError: '音源持续中断，已停止重试' });
      audio.pause();
      return;
    }

    console.warn('[engine] stalled, reloading at', at);
    const src = audio.src;
    audio.load();
    audio.src = src;
    try {
      await audio.play();
      audio.currentTime = at;
      return;
    } catch {
      /* fall through to a full re-resolve */
    }

    if (document.visibilityState === 'hidden') {
      pausedAt = at;
      return;
    }
    const s = store.get();
    if (s.index >= 0) {
      try {
        await playIndex(s.index);
        seek(at);
      } catch {
        store.set({ playbackError: '音源中断且无法重新获取' });
      }
    }
  }, 8000);
}

/* ----------------------------------- wiring -------------------------------- */

export function init() {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      try {
        analyserSource?.disconnect();
        analyser?.disconnect();
      } catch {
        /* already disconnected */
      }
    } else {
      pausedWhileHidden = false;
      restorePlayControls();
      exitKeepAlive({ resume: false, why: 'foreground' });
      scheduleWarm(400);
      if (audioCtx?.state === 'suspended') audioCtx.resume().catch(() => {});
      try {
        if (audioCtx && analyserSource && analyser) {
          analyserSource.connect(analyser);
          analyser.connect(audioCtx.destination);
        }
      } catch {
        /* already connected */
      }
    }
  });

  // Claim playback session lazily when audio actually starts; release on pause/OS interrupt
  // so WeChat voice messages & calls on iOS headphones are never muted by the PWA.
  audio.volume = store.get().volume;
  bindSession();

  store.on(['quality', 'resolver'], () => {
    warmClear();
    corsRetryFor.clear();
    lowQualityRetryFor.clear();
    fallbackTried.clear();
    badSourceRetried.clear();
  });
  store.on(['tracks', 'mode', 'upNext', 'index'], () => {
    if (!IS_REAL_AUDIO || audioUnlocked || wantPlay || store.get().playing || keepAlive) {
      scheduleWarm(1200);
    }
  });

  for (const ev of ['waiting', 'stalled']) {
    audio.addEventListener(ev, armStall);
  }
  audio.addEventListener('playing', () => {
    lastProgressAt = performance.now();
    clearStall();
    errorHandling = false;
    const tid = String(store.get().track?.id ?? '');
    badSourceRetried.delete(tid);
    midSongErrorRetried.delete(tid);
  });

  let sessionBoundOnGesture = false;
  audio.addEventListener('play', () => {
    if (!sessionBoundOnGesture) {
      sessionBoundOnGesture = true;
      bindSession();
    }
    if (keepAlive) {
      store.set({ playing: false });
      if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'paused';
      publishPosition(keepAliveMark);
      return;
    }
    if (silentBlobUrl && audio.src === silentBlobUrl) {
      // Synchronous iOS audio-unlock carrier only — wait for the real resolved URL
      // before flipping the transport button to [||].
      return;
    }
    lastProgressAt = performance.now();
    pausedWhileHidden = false;
    restorePlayControls();
    store.set({ playbackError: '' });
    store.set({ playing: true });
    claimAudioSession();
    holdScreen(true);
    if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'playing';
  });

  audio.addEventListener('pause', () => {
    clearStartWatchdog();
    if (Date.now() - keepAliveExitedAt < 2500 && wantPlay) {
      if (audio.paused) {
        const p = audio.play();
        if (p) p.catch(() => {});
      }
      return;
    }
    if (!keepAlive && !audio.paused) return;
    // Never treat an end-of-stream pause (fired by HTML5 right before "ended") as a user pause!
    if (audio.ended || (Number.isFinite(audio.duration) && audio.duration > 0 && audio.duration - audio.currentTime < 0.6)) {
      return;
    }
    // Never treat a transitional pause fired while switching to an un-warmed track (loading && wantPlay)
    // as a pause of the new track, or its old currentTime will overwrite pausedAt and seek the new song!
    if (store.get().loading && wantPlay) {
      return;
    }
    // When the OS (WeChat voice, phone call, Siri, or AirPods removal) pauses <audio>
    // directly while hidden, immediately yield the audio route and preserve pausedAt
    // instead of hijacking AVAudioSession with a looping silent WAV.
    if (IS_REAL_AUDIO && !keepAlive && wantPlay && document.visibilityState === 'hidden' && !store.get().loading) {
      wantPlay = false;
      if (audio.currentTime > 1) {
        pausedAt = audio.currentTime;
        store.set({ elapsed: pausedAt });
      }
      pausedWhileHidden = true;
      store.set({ playing: false });
      holdScreen(false);
      releaseAudioSession();
      if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'paused';
      scheduleWarm(200, { bytes: true });
      return;
    }
    // If a 2nd OS pause arrives while already holding silentBlobUrl (e.g. user clicked
    // a WeChat voice message on headphones), immediately exit keepAlive and yield the
    // audio session — never fight the OS by calling audio.play() on silentBlobUrl.
    if (keepAlive) {
      pausedWhileHidden = document.visibilityState === 'hidden';
      if (IS_REAL_AUDIO && Date.now() - keepAliveSince > 180) {
        exitKeepAlive({ resume: false, why: 'os-interrupt' });
        releaseAudioSession();
        return;
      }
      store.set({ playing: false });
      holdScreen(false);
      if ('mediaSession' in navigator) {
        navigator.mediaSession.playbackState = 'paused';
      }
      publishPosition(keepAliveMark);
      scheduleWarm(50, { bytes: true, includeCurrent: IS_REAL_AUDIO });
      return;
    }
    if (audio.currentTime > 1) {
      pausedAt = audio.currentTime;
      store.set({ elapsed: pausedAt });
    }
    pausedWhileHidden = document.visibilityState === 'hidden';
    if (IS_IOS && pausedWhileHidden && !keepAlive && !store.get().loading) retirePlayControls();
    store.set({ playing: false });
    holdScreen(false);
    releaseAudioSession();
    if ('mediaSession' in navigator) {
      navigator.mediaSession.playbackState = 'paused';
    }

    scheduleWarm(200, { bytes: true });
  });

  audio.addEventListener('playing', () => {
    clearStartWatchdog();
    if (keepAlive) {
      // WebKit sets NowPlaying to Playing when silentBlobUrl starts decoding;
      // immediately re-assert paused state and frozen keepAliveMark position.
      if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'paused';
      publishPosition(keepAliveMark);
      return;
    }
    maybeAttachAnalyser();
    let resumedAt = null;
    if (pausedAt > 0.2 && audio.currentTime < 0.5) {
      const at = pausedAt;
      pausedAt = 0;
      resumedAt = at;
      try { audio.currentTime = at; } catch { /* not seekable yet */ }
    } else if (audio.currentTime > 1) {
      pausedAt = 0;
    }
    if (Date.now() - keepAliveExitedAt < 5000) {
      bindSession();
      const s = store.get();
      const activeTrack = s.track || s.tracks[s.index];
      const lineText = s.lyricIndex >= 0 ? s.lyrics[s.lyricIndex]?.words || '' : '';
      if (activeTrack) publishSession(activeTrack, { playing: true, lyricLine: lineText });
    }
    publishPosition(resumedAt);
  });

  audio.addEventListener('loadedmetadata', () => {
    if (keepAlive) {
      if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'paused';
      publishPosition(keepAliveMark);
      return;
    }
    let targetPos = null;
    if (pausedAt > 0.2 && audio.currentTime < 0.5) {
      targetPos = pausedAt;
      try { audio.currentTime = pausedAt; } catch { /* playing listener will retry */ }
    }
    if (Number.isFinite(audio.duration) && audio.duration > 0) {
      if (audio.duration > peakDuration) {
        peakDuration = audio.duration;
      }
      store.set({ duration: peakDuration });
    } else {
      store.set({ duration: peakDuration || 0 });
    }
    publishPosition(targetPos);
  });

  audio.addEventListener('durationchange', () => {
    if (keepAlive) {
      if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'paused';
      publishPosition(keepAliveMark);
      return;
    }
    if (Number.isFinite(audio.duration) && audio.duration > 0) {
      if (audio.duration > peakDuration) {
        peakDuration = audio.duration;
      }
      store.set({ duration: peakDuration });
    }
    publishPosition(pausedAt > 0.2 && audio.currentTime < 0.5 ? pausedAt : null);
  });
  audio.addEventListener('seeked', () => {
    if (keepAlive) {
      if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'paused';
      publishPosition(keepAliveMark);
      return;
    }
    publishPosition();
  });

  let lastPosPush = 0;
  let lastWarmAt = 0;
  audio.addEventListener('timeupdate', () => {
    if (store.get().loading) return;
    lastProgressAt = performance.now();
    if (stallTimer) clearStall();

    if (keepAlive) {
      if (Date.now() - keepAliveSince > KEEPALIVE_MAX_MS) {
        exitKeepAlive({ resume: false, why: 'timeout' });
        return;
      }
      if (!IS_REAL_AUDIO && audio.currentTime > keepAliveMark + 0.35) {
        try { audio.currentTime = keepAliveMark; } catch { /* mid-seek */ }
      }
      if ('mediaSession' in navigator && navigator.mediaSession.playbackState !== 'paused') {
        navigator.mediaSession.playbackState = 'paused';
      }
      const holdNow = performance.now();
      if (holdNow - lastPosPush > 250) {
        lastPosPush = holdNow;
        publishPosition(keepAliveMark);
      }
      return;
    }
    const nowMs = performance.now();
    if (nowMs - lastPosPush > 1000) { lastPosPush = nowMs; publishPosition(); }

    const left = audio.duration - audio.currentTime;
    if (Number.isFinite(left) && left > 5 && nowMs - lastWarmAt > 5000) {
      lastWarmAt = nowMs;
      let bufferedAhead = 0;
      try {
        const b = audio.buffered;
        if (b.length) bufferedAhead = b.end(b.length - 1) - audio.currentTime;
      } catch {
        /* buffered can throw on some engines mid-seek */
      }
      const localSource = String(currentUrl).startsWith('blob:');
      if (!localSource && bufferedAhead > 0 && bufferedAhead < 5 && left > 8 && warmAbort) {
        cancelWarm();
      } else if (localSource || bufferedAhead > 10 || bufferedAhead >= left - 1) {
        warmNeighbours({ bytes: true });
      }
    }

    const sCur = store.get();
    const expDur = expectedTrackDuration(sCur);
    const isSilentSrc = Boolean(silentBlobUrl && audio.src === silentBlobUrl);
    const localBlobPlaying = String(currentUrl).startsWith('blob:');
    const fullDurLoaded =
      audio.duration >= 30 &&
      (expDur > 30
        ? audio.duration >= expDur * 0.92 && audio.currentTime >= expDur * 0.92
        : localBlobPlaying);
    const nextPlan = store.whatsNext();
    const nextCandidate = nextPlan
      ? nextPlan.from === 'upNext'
        ? sCur.upNext[0]
        : sCur.tracks[nextPlan.index]
      : null;
    const nextWarmReady = Boolean(
      nextCandidate?.id &&
        (warmGet(nextCandidate.id) || sCur.libraryIds?.has(String(nextCandidate.id)))
    );
    if (
      document.visibilityState === 'hidden' &&
      !isSilentSrc &&
      !sCur.loading &&
      pausedAt === 0 &&
      Date.now() - keepAliveExitedAt > 2500 &&
      Date.now() - lastAutoAdvanceAt > 2500 &&
      fullDurLoaded &&
      nextWarmReady &&
      Number.isFinite(left) &&
      left > 0 &&
      left < 0.35 &&
      !audio.paused &&
      sCur.mode !== 'single' &&
      autoAdvancedForToken !== token &&
      !advancing
    ) {
      advancing = true;
      autoAdvancedForToken = token;
      lastAutoAdvanceAt = Date.now();
      next({ fromAutoAdvance: true });
      const postToken = token;
      setTimeout(() => { if (token === postToken || Date.now() - lastAutoAdvanceAt >= 3800) advancing = false; }, 4000);
    }
    if (audio.currentTime > 0.5) {
      brokenRun = 0;
      if (audio.currentTime >= 1.2 && left > 5 && Date.now() - lastAutoAdvanceAt > 3500) {
        advancing = false;
      }
    }
    const s = store.get();
    const t = pausedAt > 0.2 && audio.currentTime < 0.5 ? pausedAt : audio.currentTime;
    const patch = { elapsed: t };
    if (s.lyrics.length) {
      const li = api.lyricIndexAt(s.lyrics, t);
      if (li !== s.lyricIndex) {
        patch.lyricIndex = li;
        const lineText = li >= 0 ? s.lyrics[li]?.words || '' : '';
        if (s.track) publishSession(s.track, { playing: !audio.paused && !keepAlive, lyricLine: lineText });
      }
    }
    store.set(patch);

    const dur = audio.duration;
    if (s.track && dur > 0 && t / dur >= 0.6 && listenedFired !== String(s.track.id)) {
      listenedFired = String(s.track.id);
      for (const fn of listenedHandlers) {
        try {
          fn(s.track);
        } catch (err) {
          console.warn('[listened] handler threw', err);
        }
      }
    }
  });

  const truncatedStreamRetries = new Map();
  const shortClipRetried = new Set();
  const midSongErrorRetried = new Set();
  audio.addEventListener('ended', () => {
    clearStartWatchdog();
    if (keepAlive || (silentBlobUrl && audio.src === silentBlobUrl)) {
      if (keepAlive) {
        audio.currentTime = keepAliveMark > 0.2 ? keepAliveMark : 0;
        audio.play().catch(() => {});
      }
      return;
    }
    if (Date.now() - keepAliveExitedAt < 1500) return;
    if (autoAdvancedForToken === token) return;
    if (advancing || Date.now() - lastAutoAdvanceAt < 3500) return;
    if (
      trackStartedAt > 0 &&
      Date.now() - trackStartedAt < 2500 &&
      audio.currentTime < 3 &&
      Number.isFinite(audio.duration) &&
      audio.duration > 10
    ) {
      return;
    }

    // If an HTTP/R2 stream hit premature EOF well before the song's real duration
    // (e.g. stopped at 1:20 = 80s or 3:15 = 195s when the song is 3:55 = 235s),
    // reload and seek to the cutoff point so the remaining seconds play through
    // instead of stopping early or falsely advancing to the next song.
    const s = store.get();
    const trackId = String(s.track?.id ?? '');
    const knownDur = expectedTrackDuration(s);
    const pos = audio.currentTime || pausedAt || Number(s.elapsed) || 0;
    const isShortTrialClip =
      wantPlay &&
      trackId &&
      knownDur > 60 &&
      pos > 5 &&
      knownDur - pos > 15 &&
      Number.isFinite(audio.duration) &&
      audio.duration > 5 &&
      audio.duration < knownDur - 20 &&
      pos >= audio.duration - 2.5 &&
      !String(currentUrl).startsWith('blob:');
    if (isShortTrialClip) {
      if (!shortClipRetried.has(trackId)) {
        shortClipRetried.add(trackId);
        const errToken = token;
        (async () => {
          try {
            const alt = await api.song(
              trackId,
              s.quality,
              controller?.signal,
              'lx',
              ++currentRotateCount,
              {
                name: s.track?.name,
                artist: s.track?.artist,
                duration: knownDur,
                ...(s.track?.vip ? { vip: true } : {}),
                fresh: true,
              }
            );
            if (alt?.url && errToken === token && wantPlay) {
              const nextUrl = api.withToken(alt.url);
              if (nextUrl !== currentUrl) {
                currentUrl = nextUrl;
                currentUrlResolvedAt = Date.now();
                pausedAt = 0;
                warmPut(trackId, { ...alt, id: trackId, url: currentUrl });
                audio.src = currentUrl;
                store.set({
                  levelLabel: alt.levelLabel || '完整音源 · 切换',
                  playbackError: '检测到试听片段，已自动切换完整备用源',
                });
                await audio.play();
                api
                  .lyrics(trackId, {
                    name: s.track?.name,
                    artist: s.track?.artist,
                    duration: Number(alt.duration) || knownDur,
                    matchedId: alt.matchedId || undefined,
                  })
                  .then((lines) => {
                    if (errToken === token && lines.length) store.set({ lyrics: lines });
                  })
                  .catch(() => {});
                return;
              }
            }
          } catch {}
          if (errToken !== token) return;
          wantPlay = false;
          store.set({
            playing: false,
            loading: false,
            playbackError: `${s.track?.name || '这首歌'} 仅返回试听片段，暂未找到完整版`,
          });
        })();
        return;
      }
      wantPlay = false;
      store.set({
        playing: false,
        loading: false,
        playbackError: `${s.track?.name || '这首歌'} 仅返回试听片段`,
      });
      return;
    }

    const retryCount = truncatedStreamRetries.get(trackId) || 0;
    if (
      wantPlay &&
      trackId &&
      knownDur > 40 &&
      pos > 5 &&
      knownDur - pos > 8 &&
      !String(currentUrl).startsWith('blob:')
    ) {
      if (retryCount < 2) {
        truncatedStreamRetries.set(trackId, retryCount + 1);
        pausedAt = pos;
        const warmEntry = warmGet(trackId);
        if (warmEntry?.local && String(warmEntry.local).startsWith('blob:')) {
          currentUrl = warmEntry.local;
          audio.src = currentUrl;
        } else {
          const base = currentUrl.replace(/([?&])_r=\d+(&?)/, (_, p1, p2) => (p2 ? p1 : '')).replace(/[?&]$/, '');
          const sep = base.includes('?') ? '&' : '?';
          audio.src = `${base}${sep}_r=${Date.now()}`;
        }
        try { audio.currentTime = pos; } catch { /* loadedmetadata/playing will seek to pausedAt */ }
        const p = audio.play();
        if (p) p.catch(() => {});
        return;
      }
      if (document.visibilityState === 'hidden') {
        pausedAt = pos;
        store.set({ playing: false, elapsed: pos });
        return;
      }
    }
    if (trackId) truncatedStreamRetries.delete(trackId);

    if (s.mode === 'single') {
      audio.currentTime = 0;
      audio.play().catch(() => {});
    } else if (!advancing && autoAdvancedForToken !== token) {
      advancing = true;
      autoAdvancedForToken = token;
      lastAutoAdvanceAt = Date.now();
      next({ fromAutoAdvance: true });
      const postToken = token;
      setTimeout(() => { if (token === postToken || Date.now() - lastAutoAdvanceAt >= 3800) advancing = false; }, 4000);
    }
  });

  audio.addEventListener('error', async () => {
    if (!audio.src || errorHandling || keepAlive || (silentBlobUrl && audio.src === silentBlobUrl)) return;

    const s = store.get();
    const track = s.tracks[s.index] || s.track;
    const trackKey = String(track?.id ?? '');

    // If this load was a quiet session restore (autoplay: false) and the user
    // has not pressed Play, never auto-start, retry, or skip on background load errors.
    if (!wantPlay) {
      const failedQuietSrc = String(audio.src);
      if (failedQuietSrc.includes('/api/library/audio/') && trackKey) {
        store.get().libraryIds?.delete(trackKey);
      }
      if (trackKey) warmDrop(trackKey);
      store.set({ loading: false, playbackError: '' });
      if (track && trackKey && failedQuietSrc.includes('/api/library/audio/')) {
        resolveTrack(track, store.get(), undefined, { touch: false, fresh: true })
          .then((freshRes) => {
            if (!freshRes?.url || wantPlay || String(store.get().track?.id ?? '') !== trackKey) return;
            currentUrl = api.withToken(freshRes.url);
            warmPut(track.id, { ...freshRes, id: track.id, url: currentUrl });
            audio.src = currentUrl;
            store.set({
              levelLabel: freshRes.levelLabel || api.labelOf(freshRes.level || api.resolveQuality(store.get().quality)),
              playbackError: '',
            });
          })
          .catch(() => {});
      }
      return;
    }

    const errToken = token;
    const stillActive = () => errToken === token && (wantPlay || store.get().playing);
    errorHandling = true;

    try {
      const failedSrc = String(audio.src);
      const midSongPos = Math.max(Number(pausedAt) || 0, Number(s.elapsed) || 0);
      const isMidSong = midSongPos > 2;
      if (audio.currentTime > 1 && Number(s.elapsed) > 1) {
        pausedAt = audio.currentTime;
      } else if (midSongPos > 1) {
        pausedAt = midSongPos;
      }

      // If a synchronous cloud-library shortcut (/api/library/audio/:id) 404ed
      // (for example, a metadata stub in D1 with no object in R2), evict the id
      // from libraryIds and warm cache so we re-resolve from upstream/fallback.
      if (failedSrc.includes('/api/library/audio/') && trackKey) {
        store.get().libraryIds?.delete(trackKey);
        warmDrop(trackKey);
      }

      // If an offline device blob failed to decode, remove the corrupt copy and
      // fall through to online resolution instead of getting stuck.
      if (failedSrc.startsWith('blob:') && trackKey) {
        if (store.get().offlineIds?.has(trackKey)) {
          store.get().offlineIds.delete(trackKey);
          offline.remove(track.id).catch(() => {});
        }
        warmDrop(trackKey);
      }

      // 0. If the track was already playing (mid-song stream drop at > 2s),
      //    reconnect synchronously BEFORE any await so a locked iOS screen does
      //    not lose playback activation or skip to the next track.
      if (
        isMidSong &&
        trackKey &&
        !failedSrc.includes('/api/library/audio/') &&
        !midSongErrorRetried.has(trackKey)
      ) {
        midSongErrorRetried.add(trackKey);
        const warmEntry = warmGet(trackKey);
        if (warmEntry?.local && String(warmEntry.local).startsWith('blob:') && warmEntry.local !== failedSrc) {
          currentUrl = warmEntry.local;
          audio.src = currentUrl;
        } else if (!failedSrc.startsWith('blob:')) {
          const base = currentUrl.replace(/([?&])_r=\d+(&?)/, (_, p1, p2) => (p2 ? p1 : '')).replace(/[?&]$/, '');
          const sep = base.includes('?') ? '&' : '?';
          audio.src = `${base}${sep}_r=${Date.now()}`;
        }
        try { audio.currentTime = pausedAt; } catch { /* loadedmetadata/playing will seek to pausedAt */ }
        try {
          await audio.play();
          return;
        } catch {
          /* fall through to quality/fallback recovery */
        }
      }

      // 1. One retry for external streams that omit ACAO headers: if WebAudio analyser
      // is already attached to <audio>, dropping crossOrigin would silence WebAudio output,
      // so route through our same-origin /api/stream relay first; otherwise retry without CORS.
      if (
        audio.crossOrigin &&
        !failedSrc.startsWith('blob:') &&
        !failedSrc.includes('/api/library/audio/') &&
        !failedSrc.includes('/api/stream?') &&
        !corsRetryFor.has(failedSrc)
      ) {
        corsRetryFor.add(failedSrc);
        if (analyserSource && /^https?:\/\//i.test(failedSrc)) {
          currentUrl = api.withToken(`/api/stream?url=${encodeURIComponent(failedSrc)}`);
          audio.src = currentUrl;
        } else {
          audio.crossOrigin = null;
          audio.src = failedSrc;
        }
        try {
          await audio.play();
          return;
        } catch {
          /* fall through to 128k / fallback recovery */
        }
      }

      // 2. Retry at standard (128k) quality without mutating the user's saved
      // quality preference in store.js.
      if (track && trackKey && !lowQualityRetryFor.has(trackKey)) {
        lowQualityRetryFor.add(trackKey);
        try {
          const low = await api.song(track.id, 'standard', controller?.signal, store.get().resolver, undefined, {
            name: track.name,
            artist: track.artist,
            duration: Number(track.duration) || 0,
            ...(track.vip ? { vip: true } : {}),
            ...(failedSrc.includes('/api/library/audio/') ? { fresh: true } : {}),
          });
          if (low?.url && stillActive()) {
            currentUrl = api.withToken(low.url);
            audio.src = currentUrl;
            store.set({
              levelLabel: low.levelLabel || '128K · 降级',
              playbackError: '当前音质放不出来，已降到 128K',
            });
            try {
              await audio.play();
              return;
            } catch {
              /* fall through to fallback pool */
            }
          }
        } catch {
          /* fall through to fallback pool */
        }
      }

      // 3. Try the multi-node fallback pool (via=lx).
      if (stillActive() && (await recoverViaFallback(errToken))) {
        return;
      }

      if (!stillActive()) return;

      const name = store.get().track?.name || '这首歌';
      clearStartWatchdog();
      if (isMidSong || (document.visibilityState === 'hidden' && midSongPos > 0.5)) {
        wantPlay = false;
        store.set({
          loading: false,
          playing: false,
          elapsed: midSongPos,
          playbackError: `${name} 网络中断，点播放从断点继续`,
        });
        return;
      }
      if (!autoSkipAllowed) {
        wantPlay = false;
        try { audio.pause(); } catch {}
        store.set({
          playing: false,
          loading: false,
          playbackError: `${name} 放不出来，请换个音质或音源再试`,
        });
        return;
      }
      store.set({ loading: false, playbackError: `${name} 放不出来，音源地址无法加载` });
      skipBroken();
    } finally {
      if (errToken === token) {
        errorHandling = false;
      }
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    if (!store.get().playing) return;
    holdScreen(true);
    if (audioCtx?.state === 'suspended') audioCtx.resume().catch(() => {});
  });
}
