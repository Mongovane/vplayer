/**
 * _library.js — the server-side music library.
 *
 * Two bindings, each doing what it is good at:
 *   env.MUSIC (R2)  the audio bytes. Serves byte ranges natively and its egress
 *                   is free, which is what seeking through a 40 MB FLAC needs.
 *   env.DB    (D1)  the bookkeeping. Ordering by last use and summing sizes is
 *                   exactly what SQL is for; storing the audio here would not
 *                   work at all, since a query response is capped and cannot be
 *                   range-read.
 *
 * The payoff is not offline — a copy on Cloudflare is unreachable when the phone
 * has no signal. It is *stability*: upstream urls expire and their CDNs answer
 * 503, and a track in the library plays from a url that does neither.
 *
 * Leading underscore keeps this out of Pages' route table; it is imported, not
 * routed.
 */

/** Refuse anything implausible for a single song, in bytes. */
const MAX_TRACK_BYTES = 120 * 1024 * 1024;

/** Total library ceiling. Past this, least-recently-played rows are evicted. */
const DEFAULT_QUOTA_BYTES = 8 * 1024 * 1024 * 1024;

export const libraryReady = (env) => Boolean(env.MUSIC && env.DB);

const quotaOf = (env) => Number(env.LIBRARY_QUOTA_BYTES) || DEFAULT_QUOTA_BYTES;

/**
 * Object keys carry a random suffix so the library cannot be enumerated.
 * Without it a key is `audio/<song id>.flac`, and song ids are public
 * information — so a bucket with public access would be fully guessable. The
 * key is stored in D1 anyway, so nothing needs to derive it.
 */
function randomToken() {
  const bytes = new Uint8Array(8);
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function isPrivateAudioHost(hostname) {
  const h = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!h || h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal') || h.endsWith('.localhost')) return true;
  if (/^(0x[0-9a-f]+|\d+)$/i.test(h)) return true;
  if (h === '::1' || h === '::' || h === '0:0:0:0:0:0:0:1' || h.startsWith('::ffff:') || h.startsWith('fc') || h.startsWith('fd') || h.startsWith('fe80:')) return true;
  const ipv4 = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const octets = [Number(ipv4[1]), Number(ipv4[2]), Number(ipv4[3]), Number(ipv4[4])];
    if (octets.some((o) => o > 255)) return true;
    const [a, b] = octets;
    if (a === 0 || a === 10 || a === 127 || a >= 224) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 198 && (b === 18 || b === 19)) return true;
  }
  return false;
}

function refererForAudioHost(urlObj) {
  const h = urlObj.hostname.toLowerCase();
  if (h.endsWith('.qq.com') || h.endsWith('.gtimg.cn') || h.endsWith('.gtimg.com')) return 'https://y.qq.com/';
  if (h.endsWith('.kugou.com')) return 'https://www.kugou.com/';
  if (h.endsWith('.163.com') || h.endsWith('.126.net')) return 'https://music.163.com/';
  return urlObj.origin;
}

function extFor(contentType, url) {
  const fromUrl = (String(url).match(/\.(flac|mp3|m4a|ogg|wav|aac)(?:\?|$)/i) || [])[1];
  if (fromUrl) return fromUrl.toLowerCase();
  const t = String(contentType || '').toLowerCase();
  if (t.includes('flac')) return 'flac';
  if (t.includes('mp4') || t.includes('m4a') || t.includes('aac')) return 'm4a';
  if (t.includes('ogg')) return 'ogg';
  return 'mp3';
}

/* --------------------------------- queries ---------------------------------- */

export async function findTrack(env, id) {
  if (!libraryReady(env)) return null;
  const row = await env.DB.prepare('SELECT * FROM tracks WHERE id = ?').bind(String(id)).first();
  // A row with no audio (bytes = 0 or no object key) is a metadata-only stub —
  // left behind by a failed ingest or a metadata repair. Treating it as
  // "in library" made playback resolve to /api/library/audio/:id, which 404s
  // because R2 has nothing, which made the player skip to the next track and
  // loop forever. Only a row with real bytes counts as playable.
  if (!row || !row.object_key || !(Number(row.bytes) > 0)) return null;
  return row;
}

export async function listTracks(env) {
  if (!libraryReady(env)) return { tracks: [], totalBytes: 0, quotaBytes: 0 };
  const { results } = await env.DB.prepare(
    `SELECT id, source, name, artist, album, cover, object_key, bytes, level, duration,
            created_at, last_played, play_count
       FROM tracks ORDER BY last_played DESC`
  ).all();
  const total = await env.DB.prepare('SELECT COALESCE(SUM(bytes), 0) AS n FROM tracks').first();
  const valid = (results || []).filter(
    (r) => Number(r.bytes) > 0 && (r.object_key === undefined || Boolean(r.object_key))
  );
  return {
    tracks: valid,
    totalBytes: Number(total?.n || 0),
    quotaBytes: quotaOf(env),
  };
}

/** Fire-and-forget: a play should never wait on bookkeeping. */
export function touchTrack(env, id) {
  if (!libraryReady(env)) return Promise.resolve();
  return env.DB.prepare(
    'UPDATE tracks SET last_played = ?, play_count = play_count + 1 WHERE id = ?'
  )
    .bind(Date.now(), String(id))
    .run()
    .catch(() => {});
}

export async function removeTrack(env, id) {
  if (!libraryReady(env)) throw new Error('未配置音乐库（R2 / D1）');
  const row = await findTrack(env, id);
  if (!row) return { removed: false };
  await env.MUSIC.delete(row.object_key).catch(() => {});
  await env.DB.prepare('DELETE FROM tracks WHERE id = ?').bind(String(id)).run();
  return { removed: true, bytes: row.bytes };
}

/**
 * Evict least-recently-played tracks until the library fits under `headroom`
 * bytes of the quota. Returns what was dropped so the caller can report it.
 */
export async function evictTo(env, headroom = 0) {
  if (!libraryReady(env)) return [];
  const quota = quotaOf(env);
  const evicted = [];

  for (;;) {
    const total = await env.DB.prepare('SELECT COALESCE(SUM(bytes), 0) AS n FROM tracks').first();
    if (Number(total?.n || 0) + headroom <= quota) break;

    const victim = await env.DB.prepare(
      'SELECT id, name, bytes, object_key FROM tracks ORDER BY last_played ASC LIMIT 1'
    ).first();
    if (!victim) break;

    await env.MUSIC.delete(victim.object_key).catch(() => {});
    await env.DB.prepare('DELETE FROM tracks WHERE id = ?').bind(victim.id).run();
    evicted.push({ id: victim.id, name: victim.name, bytes: victim.bytes });
  }
  return evicted;
}

/* ---------------------------------- ingest ---------------------------------- */

const inflightIngest = new Map();

/**
 * Copy a resolved track into the library.
 *
 * The upstream body is streamed straight into R2 rather than buffered, so a
 * large FLAC does not have to fit in the Worker's memory. Concurrent requests
 * for the same song id coalesce onto one R2 upload so no duplicate object is
 * stranded as an orphan.
 */
export async function ingestTrack(env, resolved, signal) {
  if (!libraryReady(env)) throw new Error('未配置音乐库（R2 / D1）');
  if (!resolved?.url) throw new Error('没有可入库的地址');

  const id = String(resolved.id);
  const existing = await findTrack(env, id);
  if (existing) return { already: true, bytes: existing.bytes };

  const active = inflightIngest.get(id);
  if (active) return active;

  const task = ingestTrackInner(env, id, resolved, signal).finally(() => {
    inflightIngest.delete(id);
  });
  inflightIngest.set(id, task);
  return task;
}

async function ingestTrackInner(env, id, resolved, signal) {
  const recheck = await findTrack(env, id);
  if (recheck) return { already: true, bytes: recheck.bytes };

  const fetchTarget = resolved.rawUrl || resolved.url;
  let parsedUrl;
  try {
    parsedUrl = new URL(fetchTarget);
  } catch {
    throw new Error('无效的入库音源地址');
  }
  let currentUrl = parsedUrl;
  let res = null;
  for (let hop = 0; hop <= 3; hop++) {
    if (!/^https?:$/i.test(currentUrl.protocol) || isPrivateAudioHost(currentUrl.hostname)) {
      throw new Error('不支持的入库音源目标地址');
    }
    res = await fetch(currentUrl.toString(), {
      signal,
      headers: {
        'user-agent': 'Mozilla/5.0',
        referer: refererForAudioHost(currentUrl),
      },
      redirect: 'manual',
    });
    if (res.status >= 300 && res.status < 400) {
      res.body?.cancel?.().catch?.(() => {});
      const loc = res.headers.get('location');
      if (!loc) throw new Error('入库音源重定向缺少目标地址');
      if (hop >= 3) throw new Error('入库音源重定向次数过多');
      try {
        currentUrl = new URL(loc, currentUrl);
      } catch {
        throw new Error('无效的入库音源重定向地址');
      }
      continue;
    }
    break;
  }
  if (!res || !res.ok || !res.body) throw new Error(`音源返回 ${res?.status ?? 502}，无法入库`);
  const upstreamCt = (res.headers.get('content-type') || '').toLowerCase();
  if (/^(text\/html|application\/xhtml|image\/svg|application\/(?:x-)?javascript|text\/javascript)/i.test(upstreamCt)) {
    res.body?.cancel?.().catch?.(() => {});
    throw new Error('上游返回非音频内容类型，拒绝入库');
  }

  const declared = Number(res.headers.get('content-length')) || 0;
  if (declared > MAX_TRACK_BYTES) {
    throw new Error(`单曲 ${(declared / 1048576).toFixed(0)} MB 超过上限`);
  }

  // Make room before writing, not after, so the quota is never exceeded even
  // transiently.
  const evicted = await evictTo(env, declared || 40 * 1024 * 1024);

  const contentType = res.headers.get('content-type') || 'application/octet-stream';
  const key = `audio/${id.replace(/[^\w:.-]/g, '_')}-${randomToken()}.${extFor(contentType, resolved.rawUrl || resolved.url)}`;

  const object = await env.MUSIC.put(key, res.body, {
    httpMetadata: { contentType },
  });

  const bytes = Number(object?.size || declared || 0);
  if (bytes <= 0) {
    await env.MUSIC.delete(key).catch(() => {});
    throw new Error('入库音频为空文件，已回滚');
  }
  if (bytes > MAX_TRACK_BYTES) {
    await env.MUSIC.delete(key).catch(() => {});
    throw new Error('入库后发现文件超过上限，已回滚');
  }

  const now = Date.now();
  await env.DB.prepare(
    `INSERT INTO tracks
       (id, source, name, artist, album, cover, object_key, content_type,
        bytes, level, duration, lyric, created_at, last_played, play_count)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,0)
     ON CONFLICT(id) DO UPDATE SET
       name = CASE WHEN excluded.name != '' THEN excluded.name ELSE tracks.name END,
       artist = CASE WHEN excluded.artist != '' THEN excluded.artist ELSE tracks.artist END,
       album = CASE WHEN excluded.album != '' THEN excluded.album ELSE tracks.album END,
       cover = CASE WHEN excluded.cover != '' THEN excluded.cover ELSE tracks.cover END,
       object_key = excluded.object_key,
       content_type = excluded.content_type,
       bytes = excluded.bytes,
       level = excluded.level,
       duration = COALESCE(excluded.duration, tracks.duration),
       lyric = CASE WHEN excluded.lyric != '' THEN excluded.lyric ELSE tracks.lyric END,
       last_played = excluded.last_played`
  )
    .bind(
      id,
      resolved.source || '',
      resolved.name || '',
      resolved.artist || '',
      resolved.album || '',
      resolved.cover || '',
      key,
      contentType,
      bytes,
      resolved.levelLabel || resolved.level || '',
      resolved.duration ?? null,
      resolved.lyric || '',
      now,
      now
    )
    .run();

  return { already: false, bytes, evicted };
}

/* ---------------------------------- serving --------------------------------- */

/**
 * Range-aware read from R2. R2 does the slicing, so seeking costs one ranged
 * read rather than a full object fetch — which is the whole reason the bytes are
 * not in D1.
 */
export async function serveTrack(env, request, id) {
  const row = await findTrack(env, id);
  if (!row) return null;

  const rangeHeader = request.headers.get('range');
  let range;
  let status = 200;

  if (rangeHeader) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
    if (m && (m[1] !== '' || m[2] !== '')) {
      const totalBytes = Number(row.bytes) || 0;
      const start = m[1] === '' ? undefined : Number(m[1]);
      const rawEnd = m[2] === '' ? undefined : Number(m[2]);
      if (start === undefined && rawEnd !== undefined && rawEnd > 0) {
        range = { suffix: Math.min(rawEnd, totalBytes || rawEnd) };
        status = 206;
      } else if (start !== undefined) {
        if (totalBytes > 0 && start >= totalBytes) {
          return new Response(null, {
            status: 416,
            headers: { 'content-range': `bytes */${totalBytes}`, 'accept-ranges': 'bytes' },
          });
        }
        const end = rawEnd !== undefined && totalBytes > 0 ? Math.min(rawEnd, totalBytes - 1) : rawEnd;
        if (end !== undefined && end < start) {
          return new Response(null, {
            status: 416,
            headers: { 'content-range': `bytes */${totalBytes || '*'}`, 'accept-ranges': 'bytes' },
          });
        }
        range = end === undefined ? { offset: start } : { offset: start, length: end - start + 1 };
        status = 206;
      }
    }
  }

  const object = await env.MUSIC.get(row.object_key, { range, onlyIf: undefined });
  if (!object) {
    await env.DB.prepare('DELETE FROM tracks WHERE id = ?').bind(String(id)).run().catch(() => {});
    return null;
  }

  const headers = new Headers();
  let mime = String(row.content_type || '').trim();
  if (!mime || mime === 'application/octet-stream' || mime === 'binary/octet-stream') {
    const ext = extFor('', row.object_key || '');
    mime =
      ext === 'flac' ? 'audio/flac' :
      ext === 'm4a' ? 'audio/mp4' :
      ext === 'aac' ? 'audio/aac' :
      ext === 'ogg' ? 'audio/ogg' :
      ext === 'wav' ? 'audio/wav' : 'audio/mpeg';
  }
  headers.set('content-type', mime);
  headers.set('content-disposition', 'inline');
  headers.set('accept-ranges', 'bytes');
  // Audio bytes in R2 never change for a given id — the id IS the content — so
  // they are safe to cache for a long time. This was `private, max-age=0`, which
  // forbade reuse: every play re-downloaded the whole file, and the pre-buffered
  // copy the warmer element fetched could not be handed to the main element,
  // which is why warming the next track had no effect at all.
  //
  // `private` still applies: the response is tied to one member's token, so it
  // must live only in that browser's cache, never in a shared one.
  headers.set('cache-control', 'private, max-age=31536000, immutable');
  if (object.httpEtag) headers.set('etag', object.httpEtag);

  if (status === 206 && object.range) {
    const offset = object.range.offset ?? 0;
    const length = object.range.length ?? row.bytes - offset;
    headers.set('content-range', `bytes ${offset}-${offset + length - 1}/${row.bytes}`);
    headers.set('content-length', String(length));
  } else {
    status = 200;
    headers.set('content-length', String(row.bytes));
  }

  return new Response(object.body, { status, headers });
}

/**
 * The library's view of a track, shaped like a resolve response.
 *
 * With R2_PUBLIC_BASE set the browser fetches from R2 directly — one less hop
 * and no Worker CPU per byte, at the cost of the bucket being public. Unset,
 * everything goes through the Function and the bucket stays private.
 */
export function trackAsSong(row, origin, env) {
  const base = env?.R2_PUBLIC_BASE ? String(env.R2_PUBLIC_BASE).replace(/\/+$/, '') : '';
  return {
    id: row.id,
    url: base
      ? `${base}/${row.object_key}`
      : `${origin}/api/library/audio/${encodeURIComponent(row.id)}`,
    name: row.name || null,
    artist: row.artist || null,
    album: row.album || null,
    cover: row.cover || null,
    source: row.source || '',
    level: row.level || 'lossless',
    levelLabel: `${(row.level || '').toUpperCase() || 'LIB'} · 库`,
    duration: row.duration ?? null,
    lyric: row.lyric || '',
    fromLibrary: true,
  };
}
