/**
 * api.js — everything that leaves the tab.
 *
 * All requests are same-origin (/api/*) and land in the Pages Function, which
 * holds the upstream key. The browser no longer knows the upstream exists.
 *
 * Quality ladder mapped onto the Beaufort wind scale, because a player built
 * around a weather vane should measure its own fidelity in wind force.
 */

/**
 * The ladder as the upstream actually defines it. There is no `higher` level —
 * an earlier version of this list invented one, and requesting it would have
 * been silently coerced. NetEase accepts all seven; QQ and KuGou map onto a
 * shorter native ladder server-side (128k/320k/flac/hires/master).
 */
/** Rough bytes per minute, for showing what a download will actually cost. */
const MEMBER_TOKEN_KEY = 'vane.memberToken';

export function memberToken() {
  try { return localStorage.getItem(MEMBER_TOKEN_KEY) || ''; } catch { return ''; }
}
export function setMemberToken(token) {
  try {
    if (token) localStorage.setItem(MEMBER_TOKEN_KEY, token);
    else localStorage.removeItem(MEMBER_TOKEN_KEY);
  } catch {}
}
/** Authorization header for the current member, or {} when signed out. */
function authHeaders() {
  const t = memberToken();
  return t ? { authorization: `Bearer ${t}` } : {};
}
/** Append ?token= to a URL for tags that can't send headers (audio/img). */
/** True if the URL is a same-origin /api/ endpoint (or reverse-proxied Pages /api/ media relay). */
export function isApiUrl(url) {
  if (!url) return false;
  try {
    const u = new URL(url, location.origin);
    if (u.origin === location.origin && u.pathname.startsWith('/api/')) return true;
    if (
      u.protocol === 'https:' &&
      u.hostname.endsWith('.pages.dev') &&
      /^\/api\/(?:library\/audio|stream|image)\b/.test(u.pathname)
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function withToken(url) {
  const t = memberToken();
  if (!t || !isApiUrl(url)) return url;
  const u = new URL(url, location.origin);
  u.searchParams.set('token', t);
  return u.pathname + u.search;
}

export const BYTES_PER_MIN = {
  standard: 0.96e6,
  exhigh: 2.4e6,
  lossless: 10.6e6,
  hires: 34e6,
  jyeffect: 26e6,
  sky: 26e6,
  jymaster: 34e6,
};

export const QUALITY = [
  { level: 'auto', bft: null, name: '智能自动', subName: '自适应', note: '手机自动省流无损 · 电脑优先至臻母带' },
  { level: 'standard', bft: 2, name: '流畅 128K', subName: '轻风', note: '最省流量 · 弱网秒播' },
  { level: 'exhigh', bft: 5, name: '高清 320K', subName: '强风', note: '兼容性最好 · 推荐日常使用' },
  { level: 'lossless', bft: 8, name: '无损 FLAC', subName: '大风', note: '48 kHz / 16 bit · 细腻原声' },
  { level: 'hires', bft: 10, name: '高解析 24bit', subName: '狂风', note: '192 kHz / 24 bit · 录音室细节' },
  { level: 'jymaster', bft: 12, name: '至臻母带', subName: '飓风', note: '192 kHz / 24 bit · 超清母带' },
];

const BY_LEVEL = new Map(QUALITY.map((q) => [q.level, q]));

/** Beaufort force for a level, for the little bar gauge next to the title. */
export function forceOf(level) {
  return BY_LEVEL.get(level)?.bft ?? null;
}

export function labelOf(level) {
  const q = BY_LEVEL.get(level);
  if (q) return q.subName && q.bft != null ? `${q.name} · ${q.subName}` : q.name;
  const s = String(level || '').trim();
  return s ? s.toUpperCase() : '未知';
}

/**
 * `auto` resolves per device: phones and tablets get lossless (a 24/192 master
 * over cellular is a bad trade), desktops get the master.
 */
export function resolveQuality(level) {
  if (level !== 'auto') return level;
  const ua = navigator.userAgent;
  const mobile = /Android|iPhone|iPad|iPod|HarmonyOS|Windows Phone/i.test(ua) ||
    (navigator.maxTouchPoints > 1 && /Macintosh/.test(ua));
  return mobile ? 'lossless' : 'jymaster';
}

/* ---------------------------------- fetch ---------------------------------- */

// The app registers a callback here; when any request comes back 401 (token
// missing, expired, or revoked by the owner) we invoke it so the UI can show
// the login gate instead of leaving the user staring at silent failures.
let onUnauthorized = null;
export function setUnauthorizedHandler(fn) {
  onUnauthorized = fn;
}

async function call(path, params = {}, { signal } = {}) {
  const url = new URL(`/api/${path}`, location.origin);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
  }
  const sentAuth = Boolean(memberToken());
  const res = await fetch(url, { signal, headers: { accept: 'application/json', ...authHeaders() } });

  if (res.status === 401 && onUnauthorized) onUnauthorized(sentAuth);

  // A 200 carrying HTML means the request never reached the Function and Pages
  // served the SPA shell instead — usually a _routes.json mistake. Say so here
  // rather than letting `null` surface as a property error three frames later.
  const body = await res.json().catch(() => null);
  if (body === null) {
    throw apiError(
      res.ok
        ? `/api/${path} 返回的不是 JSON —— 接口未生效，检查 _routes.json 与 Function 部署`
        : `请求失败（${res.status}）`,
      res.status
    );
  }
  if (!res.ok || body.ok === false) {
    const err = apiError(body.error || `请求失败（${res.status}）`, res.status);
    // The server can say "don't bother": NetEase risk control attaches to the
    // egress IP and lasts minutes, so three attempts 600ms apart just make the
    // same wall three times and cost two seconds of spinner.
    if (body.retryable === false) err.retryable = false;
    throw err;
  }
  return body;
}

/**
 * Errors carry the status they came back with.
 *
 * Without it a retry layer can only pattern-match on the message, and the
 * distinction it needs — 502 is worth asking again, 400 never will be — is
 * exactly the one a string doesn't preserve.
 */
function apiError(message, status) {
  const err = new Error(message);
  err.status = status;
  return err;
}

/** A fetch that rejected outright has no status: offline, DNS, reset, timeout. */
function worthRetrying(err) {
  if (err?.retryable === false) return false;
  const s = err?.status;
  if (s === undefined) return true;
  return s === 408 || s === 425 || s === 429 || s >= 500;
}

const sleep = (ms, signal) =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        reject(new DOMException('Aborted', 'AbortError'));
      },
      { once: true }
    );
  });

/**
 * `call` with a deadline and a couple of second chances.
 *
 * Two separate failures need covering and they want opposite treatment. An
 * upstream that refuses intermittently wants an immediate-ish retry. A subway
 * tunnel wants a *deadline*: a fetch on a dying connection does not reject, it
 * hangs — for tens of seconds, sometimes minutes — and a spinner that never
 * resolves is worse than an error, because the reader can act on an error.
 *
 * So each attempt gets its own AbortController and its own timeout, and a
 * timeout counts as a retryable failure rather than a cancellation. The
 * caller's signal still wins outright: if they aborted, we stop.
 */
async function callWithRetry(path, params = {}, { signal, tries = 3, timeout = 8000, onRetry } = {}) {
  let lastErr;

  for (let attempt = 0; attempt < tries; attempt++) {
    const ac = new AbortController();
    const relay = () => ac.abort();
    signal?.addEventListener('abort', relay, { once: true });
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      ac.abort();
    }, timeout);

    try {
      return await call(path, params, { signal: ac.signal });
    } catch (err) {
      // The caller pulled the plug — a newer request, or a closed panel. Not
      // ours to retry.
      if (signal?.aborted) throw err;
      lastErr = timedOut ? apiError(`请求超时（${timeout / 1000}s）`, undefined) : err;
      if (!worthRetrying(lastErr)) throw lastErr;
      if (attempt === tries - 1) break;
      onRetry?.(attempt + 1, lastErr);
      // 600ms, 1.2s. Long enough for a handover between cells, short enough
      // that someone watching the panel doesn't conclude it's dead.
      await sleep(600 * 2 ** attempt, signal);
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', relay);
    }
  }

  throw lastErr;
}

export const sourceOf = (id) => {
  const s = String(id ?? '');
  if (s.startsWith('qq:')) return 'qq';
  if (s.startsWith('kg:')) return 'kg';
  return '163';
};

export const SOURCE_NAME = { 163: 'NetEase', qq: 'QQ', kg: 'KuGou' };

/* -------------------------------- IndexedDB -------------------------------- */

const DB_NAME = 'vplayer';
const DB_VERSION = 1;
let dbPromise = null;

function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const name of ['playlists', 'lyrics']) {
        if (!db.objectStoreNames.contains(name)) db.createObjectStore(name, { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  }).catch((err) => {
    console.warn('[api] IndexedDB unavailable, running without cache', err);
    return null;
  });
  return dbPromise;
}

async function cacheGet(store, key) {
  const db = await openDb();
  if (!db) return null;
  return new Promise((resolve) => {
    const req = db.transaction(store, 'readonly').objectStore(store).get(key);
    req.onsuccess = () => resolve(req.result?.value ?? null);
    req.onerror = () => resolve(null);
  });
}

async function cachePut(store, key, value) {
  const db = await openDb();
  if (!db) return;
  try {
    db.transaction(store, 'readwrite').objectStore(store).put({ key, value, at: Date.now() });
  } catch {
    /* cache writes are best effort */
  }
}

/* --------------------------------- endpoints -------------------------------- */

function activeResolver(explicit) {
  if (explicit) return explicit;
  try {
    const raw = localStorage.getItem('vplayer:resolver');
    return raw ? JSON.parse(raw) : 'auto';
  } catch {
    return 'auto';
  }
}

export function search(query, source, signal, resolver, opts = {}) {
  const via = activeResolver(resolver) === 'lx' ? 'lx' : undefined;
  const offset = Number(opts?.offset) > 0 ? String(Math.floor(Number(opts.offset))) : undefined;
  const limit = Number(opts?.limit) > 0 && Number(opts.limit) !== 30 ? String(Math.floor(Number(opts.limit))) : undefined;
  const searchTimeout = source === 'qq' ? 22000 : 12000;
  return call('search', { q: query, source, via, offset, limit }, { signal, tries: 1, timeout: searchTimeout }).then((b) => b.items || []);
}

export function song(id, level, signal, resolver, rotate, meta) {
  const via = activeResolver(resolver) === 'lx' ? 'lx' : undefined;
  return callWithRetry(
    'song',
    {
      id,
      level: resolveQuality(level),
      via,
      rotate: rotate ? String(rotate) : undefined,
      fresh: meta?.fresh ? '1' : undefined,
      name: meta?.name || undefined,
      artist: meta?.artist || undefined,
      duration: meta?.duration ? String(Math.round(Number(meta.duration))) : undefined,
      vip: meta?.vip ? '1' : undefined,
    },
    { signal, tries: 1, timeout: (via === 'lx' || Number(rotate) > 0) ? 30000 : 22000 }
  ).then((b) => {
    const s = b.song;
    // A url that points back at our own /api/ has to carry the token in the
    // query string. `<audio src>` cannot send an Authorization header — which
    // is why the access gate's own comment says "audio/image tags (which can't
    // send headers) still work with ?token=" — and /api/image has always done
    // this. /api/library/audio/:id never did.
    //
    // It only broke once the gate went live, which happens the moment the first
    // member row exists, and only when R2_PUBLIC_BASE is unset so the url comes
    // back pointing at the Worker instead of a public bucket. Then every
    // library track answered 401, the element raised an error, skipBroken
    // advanced, and the next track did the same — the queue scrolled past in a
    // couple of seconds with nothing on screen explaining it.
    //
    // This covers /api/stream too, which proxies http-only upstream urls and
    // sits behind the same gate.
    if (s?.url) s.url = withToken(s.url);
    return s;
  });
}

/** Config only — no upstream probe, so this is free to call on every load. */
export function health() {
  return call('health');
}

/** Test which fallback backends are alive. */
export function lxTest(id, level) {
  return call('lxtest', { id, level, deep: '1' });
}

/* ---------------------------- server-side library --------------------------- */

export function library() {
  return call('library');
}

/** Copy a track into R2 so its url stops expiring. */
export async function libraryIngest(id, level, rotate, meta) {
  const url = new URL(`/api/library/${encodeURIComponent(id)}`, location.origin);
  if (level) url.searchParams.set('level', resolveQuality(level));
  if (rotate) url.searchParams.set('rotate', String(rotate));
  if (activeResolver() === 'lx') url.searchParams.set('via', 'lx');
  // Send the metadata the client already knows (name/artist/cover). The
  // fallback resolver returns only a url, so without this a track ingested via
  // the backup source lands in the library with an empty name → "未知歌曲".
  const res = await fetch(url, {
    method: 'PUT',
    headers: { 'content-type': 'application/json', ...authHeaders() },
    body: meta ? JSON.stringify(meta) : undefined,
  });
  if (res.status === 401 && onUnauthorized) onUnauthorized(Boolean(memberToken()));
  const body = await res.json().catch(() => null);
  if (!res.ok || body?.ok === false) throw new Error(body?.error || `入库失败（${res.status}）`);
  return body;
}

export async function libraryRemove(id) {
  const res = await fetch(`/api/library/${encodeURIComponent(id)}`, { method: 'DELETE', headers: authHeaders() });
  if (res.status === 401 && onUnauthorized) onUnauthorized(Boolean(memberToken()));
  const body = await res.json().catch(() => null);
  if (!res.ok || body?.ok === false) throw new Error(body?.error || `删除失败（${res.status}）`);
  return body;
}

export async function libraryPrune() {
  const res = await fetch('/api/library/prune', { method: 'POST', headers: authHeaders() });
  if (res.status === 401 && onUnauthorized) onUnauthorized(Boolean(memberToken()));
  const body = await res.json().catch(() => null);
  if (!res.ok || body?.ok === false) throw new Error(body?.error || '清理失败');
  return body;
}

/**
 * Playlists are served cache-first and refreshed in the background, so a
 * returning listener sees their queue instantly. `onFresh` fires only when the
 * network copy differs from what was handed back synchronously.
 */
export async function playlist(id, { onFresh } = {}) {
  const key = `pl:${id}`;
  const cached = await cacheGet('playlists', key);

  const network = call('playlist', { id })
    .then((b) => b.playlist)
    .then((fresh) => {
      cachePut('playlists', key, fresh);
      if (cached && onFresh && fresh.tracks.length !== cached.tracks.length) onFresh(fresh);
      return fresh;
    });

  if (cached) {
    network.catch(() => {}); // background refresh must not surface as unhandled
    return cached;
  }
  return network;
}

function needsChineseTrans(parsed) {
  if (!Array.isArray(parsed) || parsed.length < 3) return false;
  if (parsed.some((l) => l.trans && /[\u4e00-\u9fff]/.test(l.trans))) return false;
  const contentLines = parsed.filter((l) => l.words && !/^(?:作词|作曲|编曲|制作|词|曲|by|offset)\s*[:：]/i.test(l.words));
  if (contentLines.length < 3) return false;
  const latin = contentLines.filter((l) => /[a-zA-Z]{2,}/.test(l.words)).length;
  const cjk = contentLines.filter((l) => /[\u4e00-\u9fff]/.test(l.words)).length;
  return latin >= Math.ceil(contentLines.length * 0.5) && cjk < Math.ceil(contentLines.length * 0.2);
}

function isInstrumentalOnlyLyrics(parsed, trackName = '') {
  if (!Array.isArray(parsed) || !parsed.length) return false;
  if (/纯音乐|伴奏|inst|piano|guitar|轻音乐|bgm/i.test(String(trackName || ''))) return false;
  const contentLines = parsed.filter(
    (l) => l.words && !/^(?:作词|作曲|编曲|混音|制作人|母带|出品|发行|未经.*许可|by|offset)\s*[:：]/i.test(l.words)
  );
  return (
    contentLines.length <= 4 &&
    contentLines.some((l) => /(?:没有填词的纯音乐|此歌曲为没有填词|纯音乐[，,\s]*请(?:您)?欣赏)/i.test(l.words))
  );
}

export async function lyrics(id, meta) {
  if (String(id).startsWith('local:')) return [];

  const effectiveId = meta?.matchedId ? String(meta.matchedId) : String(id);
  const key = `ly2:${effectiveId}`;
  const cached = await cacheGet('lyrics', key);
  const cachedBogusInst = isInstrumentalOnlyLyrics(cached, meta?.name);
  if (cached?.length && !needsChineseTrans(cached) && !cachedBogusInst) return cached;

  let primaryParsed = cached?.length && !cachedBogusInst ? cached : [];

  // If audio was resolved via a cross-source match (meta.matchedId), fetch lyrics
  // for that exact matched recording first so intro length and timestamps align.
  if (meta?.matchedId && String(meta.matchedId) !== String(id)) {
    try {
      const body = await call('lyric', {
        id: meta.matchedId,
        via: activeResolver() === 'lx' ? 'lx' : undefined,
        fresh: cachedBogusInst ? '1' : undefined,
        name: meta?.name || undefined,
        artist: meta?.artist || undefined,
        duration: meta?.duration ? String(Math.round(Number(meta.duration))) : undefined,
      });
      const parsed = parseLyrics(body.lrc, body.tlrc, body.rlrc);
      if (parsed.length && !isInstrumentalOnlyLyrics(parsed, meta?.name)) {
        if (!needsChineseTrans(parsed)) {
          cachePut('lyrics', key, parsed);
          return parsed;
        }
        primaryParsed = parsed;
      }
    } catch {}
  }

  // Primary: the track's own id.
  if (!primaryParsed.length) {
    try {
      const body = await call('lyric', {
        id,
        via: activeResolver() === 'lx' ? 'lx' : undefined,
        fresh: cachedBogusInst ? '1' : undefined,
        name: meta?.name || undefined,
        artist: meta?.artist || undefined,
        duration: meta?.duration ? String(Math.round(Number(meta.duration))) : undefined,
      });
      const parsed = parseLyrics(body.lrc, body.tlrc, body.rlrc);
      if (parsed.length && !isInstrumentalOnlyLyrics(parsed, meta?.name)) {
        if (!needsChineseTrans(parsed)) {
          cachePut('lyrics', key, parsed);
          return parsed;
        }
        primaryParsed = parsed;
      }
    } catch {}
  }

  // Fallback: if the primary source had no lyrics and we know the song's name
  // and artist, search other sources and pick the candidate whose title, artist,
  // and duration best match the playing audio (preventing Radio Edit vs Album intro drift).
  if (meta?.name) {
    const term = meta.artist ? `${meta.name} ${meta.artist}` : meta.name;
    const ownSrc = sourceOf(id);
    const targetDur = Number(meta.duration) || 0;
    const norm = (s) => String(s || '').trim().toLowerCase();
    const wantName = norm(meta.name);
    const wantArtist = norm(meta.artist).split(/[\/,，、&]/)[0]?.trim() || '';

    for (const src of ['163', 'qq', 'kg']) {
      if (src === ownSrc) continue;
      try {
        const found = await search(term, src);
        if (!Array.isArray(found) || !found.length) continue;
        const scored = found.map((r, idx) => {
          let score = 0;
          const rName = norm(r.name);
          const rArtist = norm(r.artist);
          if (rName === wantName) score += 50;
          else if (rName.startsWith(wantName) || wantName.startsWith(rName)) score += 25;
          if (!/live|remix|伴奏|inst|demo|cover|翻唱/i.test(rName) || /live|remix/i.test(wantName)) score += 20;
          if (wantArtist && rArtist.includes(wantArtist)) score += 35;
          const rDur = Number(r.duration) || 0;
          if (targetDur > 20 && rDur > 20) {
            const diff = Math.abs(rDur - targetDur);
            if (diff <= 2) score += 60;
            else if (diff <= 5) score += 30;
            else if (diff > 12) score -= 40;
          }
          return { r, score: score - idx * 2 };
        });
        scored.sort((a, b) => b.score - a.score);
        const hit = scored[0]?.r || found[0];
        if (!hit) continue;
        const body = await call('lyric', { id: hit.id, via: activeResolver() === 'lx' ? 'lx' : undefined });
        const parsed = parseLyrics(body.lrc, body.tlrc, body.rlrc);
        if (parsed.length) {
          if (!primaryParsed.length || !needsChineseTrans(parsed)) {
            cachePut('lyrics', key, parsed);
            return parsed;
          }
        }
      } catch {}
    }
  }

  if (primaryParsed.length) {
    cachePut('lyrics', key, primaryParsed);
    return primaryParsed;
  }
  return [];
}

/** Covers go through the relay so the canvas stays untainted for colour lifting. */
export function coverUrl(url, size = 512) {
  if (!url) return '';
  const raw = String(url).trim();
  if (!raw) return '';
  if (raw.startsWith('/') || raw.startsWith('blob:') || /^data:image\/(png|jpe?g|webp|gif|avif);base64,/i.test(raw)) return raw;
  if (!/^https?:\/\//i.test(raw)) return '';
  // Normalize into two canonical sizes (120 for compact list rows, 512 for the
  // Dial, iOS Lock Screen, lyric backdrop, colour tint, and neighbour preloader)
  // so every surface shares one cached /api/image response instead of firing
  // six duplicate proxy requests at different dimensions for the same song.
  const bucket = size <= 120 ? 120 : 512;
  let clean = raw
    .replace(/^http:\/\//i, 'https://')
    .replace(/\/\/p[1-4]\.music\.126\.net\//i, '//p1.music.126.net/')
    .replace(/\{size\}/gi, String(Math.max(bucket, 240)));
  if (/music\.126\.net/.test(clean)) {
    clean = `${clean.split('?')[0]}?param=${bucket}y${bucket}`;
  } else if (/gtimg\.cn/.test(clean)) {
    clean = clean.replace(/T002R\d+x\d+M000/i, 'T002R300x300M000');
  }
  return `/api/image?url=${encodeURIComponent(clean)}`;
}

/* ---------------------------------- lyrics --------------------------------- */

const LRC_TAG_SINGLE = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/;
const LRC_LINE = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
const LRC_LEADING = /^(?:\s*\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\])+/;
const LRC_TRAILING = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]\s*$/;
const INLINE_WORD_TIME = /<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>|\(\d+,\d+\)/g;

function tagToSeconds(m) {
  const frac = m[3] ? Number(`0.${m[3]}`) : 0;
  return Number(m[1]) * 60 + Number(m[2]) + frac;
}

function extractWordMarks(rawRest, lineTime, offsetSec, trailingEnd = 0) {
  const tagRe = /<(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?>/g;
  const matches = [...String(rawRest || '').matchAll(tagRe)];
  if (!matches.length) return null;

  const cleanSeg = (s) =>
    String(s || '')
      .replace(LRC_LINE, ' ')
      .replace(/\|+\s*$/, '')
      .replace(/\s+/g, ' ');

  const spans = [];
  const leadChunk = cleanSeg(rawRest.slice(0, matches[0].index));
  if (leadChunk.trim()) {
    const nextT = Math.max(lineTime, tagToSeconds(matches[0]) - offsetSec);
    spans.push({ start: lineTime, end: nextT > lineTime ? nextT : lineTime + 0.2, text: leadChunk });
  }

  for (let i = 0; i < matches.length; i++) {
    const m = matches[i];
    const t = Math.max(0, tagToSeconds(m) - offsetSec);
    const textStart = m.index + m[0].length;
    const textEnd = i + 1 < matches.length ? matches[i + 1].index : rawRest.length;
    const seg = cleanSeg(rawRest.slice(textStart, textEnd));
    if (!seg) {
      if (spans.length && t > spans[spans.length - 1].start) {
        spans[spans.length - 1].end = t;
      }
      continue;
    }
    const nextStart =
      i + 1 < matches.length
        ? Math.max(t, tagToSeconds(matches[i + 1]) - offsetSec)
        : trailingEnd > t
          ? trailingEnd
          : 0;
    spans.push({ start: t, end: nextStart, text: seg });
  }
  if (spans.length) {
    spans[0].text = spans[0].text.replace(/^\s+/, '');
    spans[spans.length - 1].text = spans[spans.length - 1].text.replace(/\s+$/, '');
  }
  const nonEmpty = spans.filter((sp) => sp.text.length > 0);
  return nonEmpty.length >= 2 ? nonEmpty : null;
}

function parseLrc(text) {
  const rawText = String(text || '');
  // Honor standard LRC [offset:+/-ms] header tag: positive offset shifts lyrics earlier.
  const offsetMatch = rawText.match(/\[offset:\s*([+-]?\d+)\s*\]/i);
  const offsetSec = offsetMatch ? (Number(offsetMatch[1]) || 0) / 1000 : 0;

  const out = [];
  for (const rawLine of rawText.split(/\r?\n/)) {
    const leadMatch = rawLine.match(LRC_LEADING);
    if (!leadMatch) continue;

    const leadPart = leadMatch[0];
    let rest = rawLine.slice(leadPart.length);

    // If a single-timestamp line carries a trailing end-timestamp (e.g. [00:12.10]Lyrics[00:15.80]),
    // extract it as endTime instead of creating a duplicate lyric line at 00:15.80!
    let trailingEnd = 0;
    const leadTags = [...leadPart.matchAll(LRC_LINE)];
    if (leadTags.length === 1) {
      const tm = rest.match(LRC_TRAILING);
      if (tm && rest.slice(0, tm.index).trim().length > 0) {
        trailingEnd = Math.max(0, tagToSeconds(tm) - offsetSec);
        rest = rest.slice(0, tm.index);
      }
    }

    const baseLineTime = Math.max(0, tagToSeconds(leadTags[0]) - offsetSec);
    const wordMarks = leadTags.length === 1 ? extractWordMarks(rest, baseLineTime, offsetSec, trailingEnd) : null;

    const words = rest
      .replace(LRC_LINE, ' ')
      .replace(INLINE_WORD_TIME, '')
      .replace(/\|+\s*$/, '')
      .replace(/\s+/g, ' ')
      .trim();

    for (const m of leadTags) {
      const time = Math.max(0, tagToSeconds(m) - offsetSec);
      out.push({
        time,
        words,
        ...(trailingEnd > time + 0.3 ? { endTime: trailingEnd } : {}),
        ...(wordMarks ? { wordMarks } : {}),
      });
    }
  }
  return out.sort((a, b) => a.time - b.time);
}

/**
 * Merge the original, its translation, and its romanisation into one timeline.
 *   - Converts blank timestamp lines ([00:15.80]) into explicit endTime on the preceding line.
 *   - Merges same-timestamp bilingual pairs (English line + Chinese line at identical timestamp
 *     inside a single LRC string, common in KuGou/TuneHub/NetEase) into { words, trans } so the
 *     English line is never skipped in 0ms.
 *   - Matches external tlrc/rlrc within 350ms (closest hit) to tolerate centisecond/tenth rounding.
 */
export function parseLyrics(lrc, tlrc, rlrc) {
  const rawParsed = parseLrc(lrc);
  const withEnds = [];
  for (let i = 0; i < rawParsed.length; i++) {
    const cur = rawParsed[i];
    if (!cur.words) {
      // Blank timestamp marker: records the exact end time of the preceding vocal line
      if (withEnds.length > 0) {
        const prev = withEnds[withEnds.length - 1];
        if (!prev.endTime && cur.time > prev.time + 0.4) {
          prev.endTime = cur.time;
        }
      }
      continue;
    }
    withEnds.push({ ...cur });
  }
  if (!withEnds.length) return [];

  // Merge same-timestamp bilingual lines when tlrc is not separately provided
  const hasSeparateTlrc = Boolean(String(tlrc || '').trim());
  const main = [];
  for (let i = 0; i < withEnds.length; i++) {
    const cur = withEnds[i];
    if (
      !hasSeparateTlrc &&
      main.length > 0 &&
      Math.abs(cur.time - main[main.length - 1].time) < 0.05 &&
      !main[main.length - 1].trans &&
      cur.words !== main[main.length - 1].words
    ) {
      main[main.length - 1].trans = cur.words;
      if (cur.endTime && !main[main.length - 1].endTime) {
        main[main.length - 1].endTime = cur.endTime;
      }
      continue;
    }
    main.push(cur);
  }

  const align = (text) => {
    const side = parseLrc(text).filter((l) => l.words);
    if (!side.length) return () => '';
    return (line, idx) => {
      let best = null;
      let bestDiff = 0.36;
      for (const s of side) {
        const diff = Math.abs(s.time - line.time);
        if (diff < bestDiff) {
          bestDiff = diff;
          best = s;
        }
      }
      if (!best) return '';
      // Ensure this side line is not closer to an adjacent main line
      const prevMain = idx > 0 ? main[idx - 1] : null;
      const nextMain = idx + 1 < main.length ? main[idx + 1] : null;
      if (prevMain && Math.abs(best.time - prevMain.time) < bestDiff - 0.01) return '';
      if (nextMain && Math.abs(best.time - nextMain.time) < bestDiff - 0.01) return '';
      return best.words !== line.words ? best.words : '';
    };
  };

  const trans = align(tlrc);
  const roma = align(rlrc);
  return main.map((line, idx) => ({
    ...line,
    trans: line.trans || trans(line, idx),
    roma: line.roma || roma(line, idx),
  }));
}

/** Index of the line active at `time`; -1 before the first line. */
export function lyricIndexAt(lines, time) {
  let lo = 0;
  let hi = lines.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid].time <= time) {
      found = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return found;
}

/* ----------------------------- playlist ingestion --------------------------- */

/** Pull a numeric playlist id out of a share blob, url, or bare id. */
export function extractPlaylistId(raw) {
  const s = String(raw || '').trim();
  if (/^\d{5,}$/.test(s)) return s;
  const m = s.match(/playlist(?:\?|\/|%3F)(?:id=)?(\d{5,})/i) || s.match(/[?&]id=(\d{5,})/);
  return m ? m[1] : null;
}

/**
 * Normalise anything a user might drop on us: a bare array, `{tracks}`,
 * `{data:{tracks}}`, or a legacy `playlist.js` that assigns
 * `window.LOCAL_PLAYLIST`. Every field is treated as untrusted text.
 */
export function normalizeImport(text) {
  let data = null;
  const trimmed = String(text || '').trim();

  try {
    data = JSON.parse(trimmed);
  } catch {
    const m = trimmed.match(/LOCAL_PLAYLIST\s*=\s*([[{][\s\S]*?)(?:;\s*)?$/);
    if (m) {
      try {
        data = JSON.parse(m[1]);
      } catch {
        data = null;
      }
    }
  }
  if (!data) throw new Error('无法解析这个文件，需要 JSON 数组或旧版 playlist.js');

  const rows = Array.isArray(data)
    ? data
    : data.tracks || data.data?.tracks || data.songs || data.data?.songs || [];
  if (!Array.isArray(rows) || !rows.length) throw new Error('文件里没有找到歌曲');

  const tracks = rows
    .map((t) => ({
      id: t.id ?? t.songId ?? null,
      name: String(t.name ?? t.title ?? '未知歌曲'),
      artist: String(
        Array.isArray(t.artists) ? t.artists.map((a) => a.name ?? a).join(', ') : t.artists ?? t.artist ?? '未知艺术家'
      ),
      album: String(typeof t.album === 'string' ? t.album : t.album?.name ?? ''),
      cover: String(t.picUrl ?? t.cover ?? t.album?.picUrl ?? ''),
    }))
    .filter((t) => t.id !== null && t.id !== '');

  if (!tracks.length) throw new Error('歌曲都缺少 id，没法播放');
  return { name: String(data.title ?? data.name ?? '导入的歌单'), tracks };
}

/* ------------------------------- membership -------------------------------- */
// Multi-user access. The token lives in localStorage and is sent as a Bearer
// header on member requests. With no token, none of this is used and VPlayer is
// the single-user app it always was.

async function memberCall(path, { method = 'GET', body } = {}) {
  const res = await fetch(`/api/members/${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...authHeaders() },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 401 && onUnauthorized) onUnauthorized(Boolean(memberToken()));
  const data = await res.json().catch(() => null);
  if (!res.ok || data?.ok === false) throw new Error(data?.error || `请求失败（${res.status}）`);
  return data;
}

/** Redeem an invite or REC- recovery code → stores the token, returns the member. */
export async function joinWithInvite(code, name, passkey = '') {
  const data = await memberCall('redeem', { method: 'POST', body: { code, name, passkey } });
  if (data.member?.token) setMemberToken(data.member.token);
  return data.member;
}

export function getMemberRecovery() {
  return memberCall('recovery');
}

export function saveMemberRecovery({ passkey, rotate = false } = {}) {
  return memberCall('recovery', { method: 'POST', body: { passkey, rotate } });
}

export function createMemberRecoveryLink(memberId, rotate = false) {
  return memberCall('recovery-link', { method: 'POST', body: { memberId, rotate } });
}

export function sourcesList() {
  return call('sources');
}

export function sourcesProbe() {
  return fetch('/api/sources/probe', { method: 'POST', headers: { accept: 'application/json', ...authHeaders() } })
    .then(async (res) => {
      if (res.status === 401 && onUnauthorized) onUnauthorized(Boolean(memberToken()));
      const data = await res.json().catch(() => null);
      if (!res.ok || data?.ok === false) throw new Error(data?.error || `探测失败（${res.status}）`);
      return data;
    });
}

export function sourcesAdd(payload) {
  return fetch('/api/sources', {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json', ...authHeaders() },
    body: JSON.stringify(payload),
  }).then(async (res) => {
    if (res.status === 401 && onUnauthorized) onUnauthorized(Boolean(memberToken()));
    const data = await res.json().catch(() => null);
    if (!res.ok || data?.ok === false) throw new Error(data?.error || `添加失败（${res.status}）`);
    return data;
  });
}

export function sourcesToggle(name, disabled) {
  return fetch('/api/sources', {
    method: 'PATCH',
    headers: { 'content-type': 'application/json', accept: 'application/json', ...authHeaders() },
    body: JSON.stringify({ name, disabled }),
  }).then(async (res) => {
    if (res.status === 401 && onUnauthorized) onUnauthorized(Boolean(memberToken()));
    const data = await res.json().catch(() => null);
    if (!res.ok || data?.ok === false) throw new Error(data?.error || `操作失败（${res.status}）`);
    return data;
  });
}

export function sourcesDelete(name) {
  return fetch('/api/sources', {
    method: 'DELETE',
    headers: { 'content-type': 'application/json', accept: 'application/json', ...authHeaders() },
    body: JSON.stringify({ name }),
  }).then(async (res) => {
    if (res.status === 401 && onUnauthorized) onUnauthorized(Boolean(memberToken()));
    const data = await res.json().catch(() => null);
    if (!res.ok || data?.ok === false) throw new Error(data?.error || `删除失败（${res.status}）`);
    return data;
  });
}

/** Owner bootstrap with the secret → stores the token. */
export async function bootstrapOwner(secret, name) {
  const data = await memberCall('bootstrap', { method: 'POST', body: { secret, name } });
  if (data.member?.token) setMemberToken(data.member.token);
  return data.member;
}

export async function whoAmI() {
  if (!memberToken()) return null;
  try { return (await memberCall('me')).member; } catch { return null; }
}

export function memberFavorites() {
  return memberCall('favorites').then((d) => d.favorites || []);
}
export function saveMemberFavorites(favorites) {
  return memberCall('favorites', { method: 'PUT', body: { favorites } });
}

/**
 * Apply a delta to the cloud favourites and get the resulting set back.
 *
 * Returning the full set is what makes one round trip enough: the client sends
 * what changed, the server applies it and answers with the truth, and there is
 * no window in which the two disagree about what was just written.
 */
export function patchMemberFavorites({ add = [], remove = [], removeNames = [] } = {}) {
  return memberCall('favorites', { method: 'PATCH', body: { add, remove, removeNames } })
    .then((d) => d.favorites || []);
}

export function createInvite(opts) {
  return memberCall('invites', { method: 'POST', body: opts }).then((d) => d.invite);
}
export function listInvites() {
  return memberCall('invites').then((d) => d.invites || []);
}
export function listMembers() {
  return memberCall('list').then((d) => d.members || []);
}
export function removeMember(memberId) {
  return memberCall('remove', { method: 'POST', body: { memberId } });
}

/**
 * Delete an invite code. Anyone who already used it keeps their access — the
 * token is what authenticates a member, not the code they arrived by.
 */
export function deleteInvite(code) {
  return memberCall('invites', { method: 'DELETE', body: { code } });
}

/** Backfill metadata onto nameless cloud-library rows from the given tracks. */
export async function libraryRepair(tracks) {
  const res = await fetch('/api/library/repair', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...authHeaders() },
    body: JSON.stringify({ tracks }),
  });
  if (res.status === 401 && onUnauthorized) onUnauthorized(Boolean(memberToken()));
  const body = await res.json().catch(() => null);
  if (!res.ok || body?.ok === false) throw new Error(body?.error || `修复失败（${res.status}）`);
  return body;
}

/** Delete cloud-library rows that still have no name after a repair. */
/**
 * The upload queue. Owners get everyone's pending requests; a member gets their
 * own, so they can see that theirs is waiting rather than lost.
 */
export async function libraryRequests() {
  const res = await fetch(withToken('/api/library/requests'), { headers: authHeaders() });
  if (res.status === 401 && onUnauthorized) onUnauthorized(Boolean(memberToken()));
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.ok) throw new Error(data.error || '读取上传申请失败');
  return { owner: Boolean(data.owner), requests: data.requests || [] };
}

/**
 * Approve (fetches the bytes) or reject a queued upload. Owner only.
 *
 * `rotate` staggers which fallback backend the server starts from, so a batch
 * run spreads across the community pool instead of asking one backend twenty
 * times. Pass the item's position in the run.
 */
export async function decideRequest(id, approve, rotate = 0) {
  const res = await fetch(withToken('/api/library/requests/decide'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...authHeaders() },
    body: JSON.stringify({ id, approve, rotate, via: activeResolver() === 'lx' ? 'lx' : undefined }),
  });
  if (res.status === 401 && onUnauthorized) onUnauthorized(Boolean(memberToken()));
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.ok) throw new Error(data.error || '审核失败');
  return data;
}

export async function libraryPurge() {
  const res = await fetch('/api/library/purge', { method: 'POST', headers: authHeaders() });
  if (res.status === 401 && onUnauthorized) onUnauthorized(Boolean(memberToken()));
  const body = await res.json().catch(() => null);
  if (!res.ok || body?.ok === false) throw new Error(body?.error || `清理失败（${res.status}）`);
  return body;
}

/* --------------------------------- charts ---------------------------------- */

/**
 * The list of available charts.
 *
 * Retrying, and cancellable. This is the one surface where music arrives
 * unasked, which means there is no query to re-run and no obvious thing for the
 * reader to do when it fails — so it has to look after itself.
 */
export function charts({ signal, onRetry } = {}) {
  return callWithRetry('charts', { multi: '1' }, { signal, onRetry }).then((d) => d.charts || []);
}

/** The tracks in one chart. */
export function chart(id, { signal, onRetry } = {}) {
  return callWithRetry('charts', { id }, { signal, onRetry })
    .then((d) => ({ name: d.name || '', tracks: d.tracks || [] }));
}
