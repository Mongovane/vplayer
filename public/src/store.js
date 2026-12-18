/**
 * store.js — one place where state lives.
 *
 * The previous build kept ~20 mutable module-level bindings (playlist,
 * currentIndex, playMode, requestedLevel, actualLevel, desiredSongId,
 * currentPlayingSongId, songRequestSequence…) and every UI function reached
 * in and read them directly. Adding a view meant remembering which of those to
 * poke. Here, views subscribe to keys and are told when they change.
 */

const PREFIX = 'vplayer:';

/** Preferences that survive reload, with their defaults. */
const PERSISTED = {
  quality: 'auto',
  mode: 'sequence',
  volume: 1,
  source: '163',
  view: 'lyrics',
  // 'auto' tries the primary and lets the fallback cover for it; 'lx' goes
  // straight to the fallback.
  resolver: 'auto',
  // Downloads get their own tier, and it is deliberately modest. Sharing the
  // playback setting meant a listener on 飓风 was storing 100 MB masters without
  // ever choosing to. Keeping a whole library at master quality is not the point
  // of downloading — having it available offline is. Raise it per session for
  // the few tracks that deserve it; 'follow' opts back into playback quality.
  dlQuality: 'standard',
  // Device-side ceiling in bytes; 0 means no limit. Visible rather than a
  // constant, because "how much of my phone is this using" is the whole worry.
  offlineQuota: 2 * 1024 * 1024 * 1024,
  /**
   * Hold the audio session through a lock-screen pause, on iOS.
   *
   * What it does: a pause taken while the app is out of view mutes the element
   * and pins the playhead instead of stopping it. What it buys: prev/next and
   * resume keep working on the lock screen. What it costs: iOS may go on
   * showing "playing" in the transport, and the decoder keeps running, so it
   * uses battery. Capped at five minutes, after which it gives up and pauses
   * for real.
   *
   * On by default on iOS because the alternative is measured, not theoretical:
   * with a real pause, a synchronously-bound local blob still produces silence.
   */
  iosKeepAlive: true,
  /** Background ink fluid; idle screen stays the plain grid either way. */
  inkFluid: true,
  /**
   * Take the play/pause control off the lock screen once a pause there has
   * killed the session, leaving only previous/next.
   *
   * Only ever reached when `iosKeepAlive` is off or could not engage — with the
   * hold working there is no real pause to recover from. It exists because the
   * alternative is a button that is drawn, is pressed, and does nothing: a
   * pause taken on a locked iOS screen is not recoverable from inside the page,
   * measured as play() neither resolving nor rejecting.
   */
  iosRetirePlay: true,
  /**
   * Keep 收藏 and the queue on the device without being asked. 'off' | 'wifi' |
   * 'always'.
   *
   * Default is 'off' (opt-in) so signing in as a member or syncing cloud
   * favourites on WiFi never starts mass-downloading songs in the background
   * unless the listener explicitly enables it in Settings.
   */
  autoOffline: 'off',
  /**
   * Which tier the automatic sweep stores at. Its own setting, not `dlQuality`.
   *
   * `dlQuality` defaults to `standard` (128k), and that default was chosen when
   * downloading was manual and rare — "keeping a whole library at master
   * quality is not the point". Once the sweep made it automatic that reasoning
   * stopped holding: a local copy is what resolveTrack plays from, so pinning
   * 收藏 at 128k would quietly become the permanent playback quality for every
   * song someone cared enough to save.
   *
   * `exhigh` because it is the tier the ceiling can actually hold. At 2.4 MB a
   * minute, two hundred favourites of four minutes come to about 2.0 GB, which
   * lands just under the 2 GB default — against roughly 8.7 GB at lossless. A
   * quota that cannot fit the thing it is filling only thrashes, evicting to
   * make room for the next eviction.
   */
  autoOfflineQuality: 'exhigh',
  /**
   * Keep whatever gets listened to, at 60% of its length. 'off' | 'wifi' |
   * 'always'. Off by default, because it is the expensive one.
   *
   * The bytes for a play cannot be reused — `<audio>` does not hand them over,
   * and the Range requests it makes are why sw.js leaves audio alone — so a
   * track has to be fetched a second time to be kept. First play costs double
   * and every play after it is free, which breaks even on the second listen and
   * loses on anything heard once. 60% is where a track someone chose to hear
   * separates from one they skipped, and skipping early costs almost nothing
   * because the element only fetched what it played.
   *
   * Deliberately follows playback quality, not `dlQuality`. Once a copy is on
   * the device resolveTrack stops asking the cloud, so caching at a lower tier
   * would permanently downgrade every song you liked enough to hear twice —
   * quietly, which is worse than the traffic.
   */
  autoCache: 'off',
  /** Saved tracks. Persisted as plain metadata — no audio, just what to fetch. */
  favorites: [],
};

/**
 * Ids that a previous build wrote with a `163_` prefix.
 *
 * The charts endpoint emitted `163_2166519574` for a while, and those ids went
 * into saved favourites and saved sessions, where they outlive the server fix.
 * The resolver reads a prefix it does not recognise as NetEase and forwards it
 * verbatim, so a favourite saved from a chart stayed unplayable. Normalising on
 * read also collapses the duplicate that would otherwise appear next to the
 * same song saved from search.
 */
const legacyId = (id) => String(id ?? '').replace(/^(163|wy)_/, '');

function migrateTrackIds(rows) {
  if (!Array.isArray(rows)) return rows;
  const seen = new Set();
  const out = [];
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const id = legacyId(row.id);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(row.id === id ? row : { ...row, id });
  }
  return out;
}

const VALID_QUALITIES = new Set(['auto', 'standard', 'exhigh', 'lossless', 'hires', 'jyeffect', 'sky', 'jymaster']);

function normalizeQualityPref(q) {
  if (q === '128k') return 'standard';
  if (q === '320k') return 'exhigh';
  return VALID_QUALITIES.has(q) ? q : PERSISTED.quality;
}

function readPref(key, fallback) {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    if (raw === null) return fallback;
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function writePref(key, value) {
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify(value));
  } catch {
    /* private mode / quota — preferences are a nicety, not a requirement */
  }
}

// One-time migration: an earlier build defaulted `autoOffline` to `'wifi'` and
// could write `'128k'` into `quality` on playback error. Clean both up once so
// upgrading clients don't inherit an unintended auto-offline download loop.
try {
  if (typeof localStorage !== 'undefined' && !localStorage.getItem(PREFIX + 'auto_offline_v2')) {
    localStorage.setItem(PREFIX + 'auto_offline_v2', '1');
    if (readPref('autoOffline', 'off') === 'wifi') {
      writePref('autoOffline', 'off');
    }
    const savedQ = readPref('quality', 'auto');
    if (!VALID_QUALITIES.has(savedQ)) {
      writePref('quality', normalizeQualityPref(savedQ));
    }
  }
  // Restore iosKeepAlive: true for devices where lockscreen_default_v2 previously
  // wrote iosKeepAlive: false into localStorage and disabled lock-screen hold.
  if (typeof localStorage !== 'undefined' && !localStorage.getItem(PREFIX + 'lockscreen_default_v3')) {
    localStorage.setItem(PREFIX + 'lockscreen_default_v3', '1');
    writePref('iosKeepAlive', true);
    writePref('iosRetirePlay', true);
  }
  // Reset any lingering desktop autoOffline / autoCache preference so signing in
  // on desktop never starts background batch-downloading songs automatically.
  if (typeof localStorage !== 'undefined' && !localStorage.getItem(PREFIX + 'auto_offline_v3')) {
    localStorage.setItem(PREFIX + 'auto_offline_v3', '1');
    if (readPref('autoOffline', 'off') !== 'off') {
      writePref('autoOffline', 'off');
    }
    if (readPref('autoCache', 'off') !== 'off') {
      writePref('autoCache', 'off');
    }
  }
} catch {}

const state = {
  /* What is playing, and where it came from.
   *
   * `tracks` is the *context*: the list you started playing from — a search,
   * your favourites, a playlist. Playing anything from a list makes that list
   * the context, which is how every mainstream player behaves and is the thing
   * this app previously got inconsistent about.
   *
   * `upNext` is separate on purpose. It holds tracks you deliberately queued,
   * and they play before the context continues, surviving a change of context.
   * Without it, "add to queue" and "play this" were the same operation wearing
   * two labels. */
  tracks: [],
  index: -1,
  playlistName: '',
  playlistId: null,
  upNext: [],

  /* transport */
  playing: false,
  loading: false,
  elapsed: 0,
  duration: 0,

  /* current track, as resolved by the api */
  track: null,
  levelLabel: '',
  lyrics: [],
  lyricIndex: -1,

  /* search */
  results: [],
  searching: false,

  /* preferences */
  quality: normalizeQualityPref(readPref('quality', PERSISTED.quality)),
  mode: readPref('mode', PERSISTED.mode),
  volume: readPref('volume', PERSISTED.volume),
  source: readPref('source', PERSISTED.source),
  view: readPref('view', PERSISTED.view),
  resolver: readPref('resolver', PERSISTED.resolver),
  dlQuality: readPref('dlQuality', PERSISTED.dlQuality),
  offlineQuota: readPref('offlineQuota', PERSISTED.offlineQuota),
  iosKeepAlive: readPref('iosKeepAlive', PERSISTED.iosKeepAlive),
  inkFluid: readPref('inkFluid', PERSISTED.inkFluid),
  iosRetirePlay: readPref('iosRetirePlay', PERSISTED.iosRetirePlay),
  autoOffline: readPref('autoOffline', PERSISTED.autoOffline),
  autoOfflineQuality: readPref('autoOfflineQuality', PERSISTED.autoOfflineQuality),
  autoCache: readPref('autoCache', PERSISTED.autoCache),
  favorites: migrateTrackIds(readPref('favorites', PERSISTED.favorites)),
  fallbackAvailable: true,
  libraryAvailable: false,
  /** Ids held on the device. A Set so row rendering can test it synchronously. */
  offlineIds: new Set(),
  // Ids present in the shared cloud library (R2). Lets a row show that a track
  // is already safe in the cloud rather than offering the same download again.
  libraryIds: new Set(),
  /** Full records for the library view, newest first. */
  offlineTracks: [],
  /** Why the current track will not play, or '' when it is fine. */
  playbackError: '',
};

const listeners = new Map(); // key -> Set<fn>

/** Subscribe to one or more keys. Returns an unsubscribe function. */
export function on(keys, fn) {
  const list = Array.isArray(keys) ? keys : [keys];
  for (const k of list) {
    if (!listeners.has(k)) listeners.set(k, new Set());
    listeners.get(k).add(fn);
  }
  return () => {
    for (const k of list) listeners.get(k)?.delete(fn);
  };
}

function notify(keys) {
  const called = new Set();
  for (const k of keys) {
    const set = listeners.get(k);
    if (!set) continue;
    for (const fn of set) {
      if (called.has(fn)) continue;
      called.add(fn);
      try {
        fn(state, k);
      } catch (err) {
        console.error('[store] listener threw for', k, err);
      }
    }
  }
}

/**
 * Merge a patch into state and notify only the keys that actually changed.
 * Shallow equality is intentional: arrays are always replaced, never mutated
 * in place, so a new reference means new content.
 */
/** History of played track indices for accurate 'previous' navigation in random mode. */
let playHistory = [];
let navigatingBack = false;

export function set(patch) {
  const changed = [];
  // A shuffled pick is only valid for the queue, mode and position it was made
  // under. Any of those moving invalidates it.
  if ('tracks' in patch || 'mode' in patch || 'index' in patch) plannedNext = null;
  if ('tracks' in patch && Array.isArray(patch.tracks) && patch.tracks.length === 0) {
    playHistory = [];
  }
  if (
    'index' in patch &&
    typeof patch.index === 'number' &&
    patch.index >= 0 &&
    state.index >= 0 &&
    patch.index !== state.index
  ) {
    if (!navigatingBack && playHistory[playHistory.length - 1] !== state.index) {
      playHistory.push(state.index);
      if (playHistory.length > 50) playHistory.shift();
    }
    navigatingBack = false;
  }
  for (const [k, v] of Object.entries(patch)) {
    const nextVal = k === 'quality' ? normalizeQualityPref(v) : v;
    if (state[k] === nextVal) continue;
    state[k] = nextVal;
    changed.push(k);
    if (k in PERSISTED) writePref(k, nextVal);
  }
  if (changed.length) notify(changed);
  return changed;
}

export function get() {
  return state;
}

/* ---- derived helpers, so views never recompute the same thing ---- */

/**
 * Fractional progress 0–1, which the dial turns into a bearing.
 *
 * Duration is treated as unknown below a second, not merely as a small number.
 * While metadata loads it can briefly report a fraction while `elapsed` already
 * holds a restored position, and elapsed/duration then clamps to 1 — the dial
 * would flash a full sweep for a frame before snapping back.
 */
export function progress() {
  if (!(state.duration > 1)) return 0;
  return Math.min(1, Math.max(0, state.elapsed / state.duration));
}

/** Bearing in degrees, clockwise from north. The core metaphor. */
export function bearing() {
  return progress() * 360;
}

/**
 * Where playback goes next, and why. Anything queued by hand comes first; only
 * once that is empty does the context advance.
 */
export function whatsNext() {
  if (state.upNext.length) return { from: 'upNext' };
  const i = nextIndex();
  return i < 0 ? null : { from: 'context', index: i };
}

/** The shuffled pick, held so the warmer and the player agree on it. */
let plannedNext = null;

/**
 * The index that will play next.
 *
 * Two subtleties, both of which used to break lock-screen playback:
 *
 * Shuffle has to be *decided*, not rolled on demand. This is called once by
 * whatsNext() when a track ends and again by the engine when it wants to warm
 * the next track — and two rolls gave two different answers, so the warmed
 * track was almost never the one that played. The choice is therefore made once
 * and remembered until it is consumed or invalidated.
 *
 * Repeat-one is deliberately NOT special-cased here. The 'ended' handler already
 * repeats the track without going through this, so the only thing that reaches
 * nextIndex in that mode is someone explicitly asking for the next track — and
 * they mean the next one, not this one again.
 */
export function nextIndex() {
  const n = state.tracks.length;
  if (!n) return -1;
  if (state.mode === 'random') {
    if (n === 1) return 0;
    if (
      plannedNext !== null &&
      plannedNext >= 0 &&
      plannedNext < n &&
      plannedNext !== state.index
    ) {
      return plannedNext;
    }
    let i;
    do {
      i = Math.floor(Math.random() * n);
    } while (i === state.index);
    plannedNext = i;
    return i;
  }
  return (state.index + 1) % n;
}


export function prevIndex() {
  const n = state.tracks.length;
  if (!n) return -1;
  if (state.mode === 'random') {
    for (let i = playHistory.length - 1; i >= 0; i--) {
      const candidate = playHistory[i];
      if (candidate >= 0 && candidate < n && candidate !== state.index) {
        return candidate;
      }
    }
  }
  return (state.index - 1 + n) % n;
}

export function consumePrevIndex() {
  const n = state.tracks.length;
  if (!n) return -1;
  if (state.mode === 'random') {
    while (playHistory.length) {
      const candidate = playHistory.pop();
      if (candidate >= 0 && candidate < n && candidate !== state.index) {
        navigatingBack = true;
        return candidate;
      }
    }
  }
  return (state.index - 1 + n) % n;
}
