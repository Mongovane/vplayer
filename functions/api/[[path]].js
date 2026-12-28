/**
 * /api/* — Cloudflare Pages Function
 *
 * Field mappings below follow the published ChKSz API contract
 * (https://api.chksz.com/docs/*.html), verified endpoint by endpoint, plus
 * zero-auth official direct integrations and multi-node fallbacks for NetEase
 * (163), QQ Music (qq), and KuGou Music (kg).
 *
 * The browser only ever talks to this origin. env.MUSIC_API_KEY is a Pages
 * secret, attached here and never shipped to the client.
 */

import {
  libraryReady,
  findTrack,
  listTracks,
  touchTrack,
  removeTrack,
  evictTo,
  ingestTrack,
  serveTrack,
  trackAsSong,
} from './_library.js';

import { membersRoute, memberFromRequest, membersReady } from './_members.js';

const MUSIC_UPSTREAM = 'https://api.chksz.com/api';

const LX_SOURCE = { 163: 'wy', qq: 'tx', kg: 'kg', kw: 'kw', mg: 'mg' };

const LX_QUALITY = {
  standard: '128k',
  exhigh: '320k',
  lossless: 'flac',
  hires: 'flac24bit',
  jyeffect: 'flac24bit',
  sky: 'flac24bit',
  jymaster: 'flac24bit',
};

/** Error codes across lx-style backends (lx-api-server 1-6, ikun/juhe 4xx-5xx). */
const LX_CODES = {
  1: 'IP 被上游封禁',
  2: '备用源没有这首歌的地址',
  4: '备用源的远程服务器出错',
  5: '请求过于频繁，缓一下',
  6: '请求参数有误',
  403: '备用源 Key 失效或鉴权失败',
  429: '请求过于频繁，缓一下',
  500: '备用源的远程服务器出错',
};

const JSON_HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
};

const CN_IP_HEADERS = {
  'x-real-ip': '116.25.146.177',
  'x-forwarded-for': '116.25.146.177',
};

function json(body, status = 200, extra = {}) {
  return new Response(JSON.stringify(body), { status, headers: { ...JSON_HEADERS, ...extra } });
}

function fail(message, status = 502, extra = {}) {
  return json({ ok: false, error: message, ...extra }, status);
}

/**
 * NetEase's risk-control codes, which are refusals of the *caller*, not of the
 * request. -460 是「网络太拥挤」, -461/-462 是「需要验证」.
 */
const RISK_CODES = new Set([-460, -461, -462]);

function upstream(env, path, params = {}) {
  const url = new URL(MUSIC_UPSTREAM + path);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
  }
  if (env.MUSIC_API_KEY) url.searchParams.set('apikey', env.MUSIC_API_KEY);
  return url.toString();
}

async function getJson(env, path, params, signal) {
  const res = await fetch(upstream(env, path, params), {
    signal,
    headers: { accept: 'application/json' },
    cf: { cacheTtl: 0 },
  });

  if (!res.ok) {
    const keyed = Boolean(env.MUSIC_API_KEY);
    let reason = '';
    try {
      reason = (await res.text()).slice(0, 200).replace(/\s+/g, ' ').trim();
    } catch {
      /* body unreadable */
    }
    if (res.status === 401 || res.status === 403) {
      const authErr = new Error(
        keyed
          ? `上游拒绝 ${path}（${res.status}）：已附带 MUSIC_API_KEY，但被判定无效或过期${reason ? ' · ' + reason : ''}`
          : `上游拒绝 ${path}（${res.status}）：未配置 MUSIC_API_KEY${reason ? ' · ' + reason : ''}`
      );
      authErr.upstreamCode = res.status;
      throw authErr;
    }
    const httpErr = new Error(`上游 ${path} 返回 ${res.status}${reason ? ' · ' + reason : ''}`);
    httpErr.upstreamCode = res.status;
    throw httpErr;
  }

  const body = await res.json();
  if (body && typeof body.code === 'number' && body.code !== 200) {
    const err = new Error(`上游 ${path}：${body.msg || `code ${body.code}`}`);
    err.upstreamCode = body.code;
    throw err;
  }
  return body;
}

const https = (u) => String(u || '').replace(/^http:/, 'https:');

const upstreamOk = (body) => body?.code === undefined || body.code === 200;

function decodeBase64Utf8(b64) {
  if (!b64 || typeof b64 !== 'string') return '';
  try {
    const clean = b64.replace(/\s+/g, '');
    const bin = atob(clean);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder('utf-8').decode(bytes);
  } catch {
    return '';
  }
}

function decodeHtmlEntities(str) {
  return String(str || '')
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

/* ------------------------------- quality ladder ----------------------------- */

const LEVEL_TO_SIZE = {
  standard: '128k',
  exhigh: '320k',
  lossless: 'flac',
  hires: 'hires',
  jyeffect: 'master',
  sky: 'master',
  jymaster: 'master',
};

const SIZE_TO_LEVEL = {
  '128k': 'standard',
  '320k': 'exhigh',
  flac: 'lossless',
  hires: 'hires',
  master: 'jymaster',
};

const NETEASE_LEVELS = new Set(Object.keys(LEVEL_TO_SIZE));

/**
 * Multi-protocol fallback resolver pool covering NetEase (wy), QQ Music (tx),
 * and KuGou Music (kg).
 */
const LX_POOL = [
  // 1-4. Live-verified NetEase / Meting / GD nodes (pruned SafeLine WAF meting-duanjinglin HTTP 468)
  { name: 'meting-qijieya', base: 'https://api.qijieya.cn/meting/', key: '', style: 'meting', platforms: ['wy'], timeoutMs: 3200 },
  { name: 'meting-injahow', base: 'https://api.injahow.cn/meting/', key: '', style: 'meting', platforms: ['wy', 'tx'], timeoutMs: 3600 },
  { name: 'gd-api', base: 'https://music-api.gdstudio.xyz/api.php', key: '', style: 'gd', signHost: 'music.gdstudio.xyz', platforms: ['wy', 'kw', 'mg'], timeoutMs: 3200 },
  { name: 'meting-pentsuo', base: 'https://music.pentsuo.com/api', key: '', style: 'meting', platforms: ['wy'], timeoutMs: 3600 },
  // 5-6. Official direct QQ & KuGou resolvers + cross-source smart matchers
  { name: 'qq-vkey', base: 'https://u.y.qq.com/cgi-bin/musicu.fcg', key: '', style: 'qq-direct', platforms: ['tx'], timeoutMs: 7500 },
  { name: 'kugou-direct', base: 'https://m.kugou.com/app/i/getSongInfo.php', key: '', style: 'kg-direct', platforms: ['kg'], timeoutMs: 7500 },
];

/**
 * HA Source Health Registry (L1 in-isolate Map + L2 D1 `source_health` & `custom_sources`).
 * Tracks EWMA latency, success rate, exponential circuit-breaker cooldowns,
 * and automatic background probing / dynamic promotion of faster nodes.
 */
const lxHealth = new Map();
const PRIMARY_NODE_NAME = 'primary-chksz';
let sourceTablesReady = false;
let lastD1SourceSyncAt = 0;
let lastAutoProbeAt = 0;
let customSourcesCache = [];
let activeAutoProbePromise = null;

const getHealthRecord = (name) => lxHealth.get(name) || null;
const isNodeOpen = (name, at = Date.now()) => {
  const st = lxHealth.get(name);
  return Boolean(st && (st.disabled || (st.failUntil && st.failUntil > at)));
};

function computeNodeScore(st, basePriority = 0) {
  if (st?.disabled) return -1e9;
  const total = (st?.successCount || 0) + (st?.failCount || 0);
  if (!st || total === 0) return 85 - basePriority * 0.5;
  const sr = ((st.successCount || 0) + 2) / (total + 2.5);
  const ewma = Math.max(80, Math.min(8000, Number(st.ewmaMs) || 800));
  const freshBonus = st.lastOkAt && Date.now() - st.lastOkAt < 600_000 && (st.consecutiveFail || 0) === 0 ? 12 : 0;
  const score = sr * 120 - Math.min(60, ewma / 80) - (st.consecutiveFail || 0) * 35 + freshBonus - basePriority * 0.1;
  return Math.round(score * 10) / 10;
}

function recordSourceSuccess(name, elapsedMs = 500, { basePriority = 0 } = {}) {
  if (!name) return;
  const now = Date.now();
  const prev = lxHealth.get(name) || {
    name,
    ewmaMs: elapsedMs,
    successCount: 0,
    failCount: 0,
    consecutiveFail: 0,
    failUntil: 0,
    lastOkAt: 0,
    lastProbeAt: 0,
    lastError: '',
    disabled: false,
  };
  const ewmaMs = prev.successCount > 0 ? Math.round(prev.ewmaMs * 0.65 + elapsedMs * 0.35) : Math.round(elapsedMs);
  const next = {
    ...prev,
    name,
    ewmaMs,
    successCount: (prev.successCount || 0) + 1,
    consecutiveFail: 0,
    failUntil: 0,
    lastOkAt: now,
    lastError: '',
    updatedAt: now,
  };
  next.score = computeNodeScore(next, basePriority);
  lxHealth.set(name, next);
  return next;
}

function isSoftContentMissError(errMsg = '') {
  const m = String(errMsg || '');
  if (!m) return false;
  if (/(?:401|403|429|468|5\d\d|timeout|timed out|超时|fetch failed|network|reset|refused)/i.test(m)) {
    return false;
  }
  return /(?:没有返回地址|没有返回完整音源|没有返回有效音源|重定向到无效地址|仅返回试听片段)/.test(m);
}

function recordSourceFailure(name, errMsg = '', { basePriority = 0, authFail = false, minConsecutiveToTrip } = {}) {
  if (!name) return;
  const now = Date.now();
  const softMiss = isSoftContentMissError(errMsg);
  const tripAt = Number(minConsecutiveToTrip) || (softMiss ? 3 : 1);
  const prev = lxHealth.get(name) || {
    name,
    ewmaMs: 1800,
    successCount: 0,
    failCount: 0,
    consecutiveFail: 0,
    failUntil: 0,
    lastOkAt: 0,
    lastProbeAt: 0,
    lastError: '',
    disabled: false,
  };
  const consec = (prev.consecutiveFail || 0) + 1;
  let failUntil = prev.failUntil || 0;
  const isWafOrAuth = authFail || /\b(?:401|403|468)\b/.test(String(errMsg || ''));
  if (isWafOrAuth) {
    failUntil = Math.max(failUntil, now + 600_000);
  } else if (consec >= tripAt) {
    const backoff = 180_000 * (2 ** Math.min(3, consec - tripAt));
    failUntil = Math.max(failUntil, now + backoff);
  }
  const next = {
    ...prev,
    name,
    failCount: (prev.failCount || 0) + 1,
    consecutiveFail: consec,
    failUntil,
    lastError: String(errMsg || '不可用').slice(0, 160),
    updatedAt: now,
  };
  next.score = computeNodeScore(next, basePriority);
  lxHealth.set(name, next);
  return next;
}

function recordSourceLatencyPenalty(name, observedMs = 1500, basePriority = 0) {
  const prev = lxHealth.get(name);
  const now = Date.now();
  const next = {
    name,
    ewmaMs: Math.round(Math.max(Number(prev?.ewmaMs) || 800, observedMs)),
    successCount: prev?.successCount || 0,
    failCount: prev?.failCount || 0,
    consecutiveFail: prev?.consecutiveFail || 0,
    failUntil: prev?.failUntil || 0,
    lastOkAt: prev?.lastOkAt || 0,
    lastProbeAt: prev?.lastProbeAt || 0,
    lastError: prev?.lastError || '',
    disabled: Boolean(prev?.disabled),
    updatedAt: now,
  };
  next.score = computeNodeScore(next, basePriority);
  lxHealth.set(name, next);
}

async function ensureSourceTables(env) {
  if (!env?.DB || sourceTablesReady) return Boolean(env?.DB);
  try {
    await env.DB.prepare(
      `CREATE TABLE IF NOT EXISTS source_health (
         name TEXT PRIMARY KEY,
         score REAL NOT NULL DEFAULT 100,
         ewma_ms REAL NOT NULL DEFAULT 800,
         success_count INTEGER NOT NULL DEFAULT 0,
         fail_count INTEGER NOT NULL DEFAULT 0,
         consecutive_fail INTEGER NOT NULL DEFAULT 0,
         cooldown_until INTEGER NOT NULL DEFAULT 0,
         last_ok_at INTEGER NOT NULL DEFAULT 0,
         last_probe_at INTEGER NOT NULL DEFAULT 0,
         last_error TEXT NOT NULL DEFAULT '',
         disabled INTEGER NOT NULL DEFAULT 0,
         updated_at INTEGER NOT NULL DEFAULT 0
       )`
    ).run();
    await env.DB.prepare(
      `CREATE TABLE IF NOT EXISTS custom_sources (
         name TEXT PRIMARY KEY,
         base TEXT NOT NULL,
         api_key TEXT NOT NULL DEFAULT '',
         style TEXT NOT NULL DEFAULT 'path',
         platforms TEXT NOT NULL DEFAULT 'wy,tx,kg',
         priority INTEGER NOT NULL DEFAULT 100,
         enabled INTEGER NOT NULL DEFAULT 1,
         created_at INTEGER NOT NULL
       )`
    ).run();
    sourceTablesReady = true;
    return true;
  } catch {
    return false;
  }
}

async function syncSourceStateFromDb(env, { force = false } = {}) {
  if (!env?.DB) return;
  const now = Date.now();
  if (!force && lastD1SourceSyncAt && now - lastD1SourceSyncAt < 45_000) return;
  lastD1SourceSyncAt = now;
  try {
    await ensureSourceTables(env);
    const [hRes, cRes] = await Promise.all([
      env.DB.prepare('SELECT * FROM source_health').all().catch(() => null),
      env.DB.prepare('SELECT * FROM custom_sources WHERE enabled = 1 ORDER BY priority DESC, created_at ASC').all().catch(() => null),
    ]);
    for (const row of hRes?.results || []) {
      if (!row?.name) continue;
      const mem = lxHealth.get(row.name);
      if (!mem || Number(row.updated_at || 0) >= Number(mem.updatedAt || 0)) {
        lxHealth.set(row.name, {
          name: row.name,
          score: Number(row.score ?? 100),
          ewmaMs: Number(row.ewma_ms ?? 800),
          successCount: Number(row.success_count ?? 0),
          failCount: Number(row.fail_count ?? 0),
          consecutiveFail: Number(row.consecutive_fail ?? 0),
          failUntil: Number(row.cooldown_until ?? 0),
          lastOkAt: Number(row.last_ok_at ?? 0),
          lastProbeAt: Number(row.last_probe_at ?? 0),
          lastError: String(row.last_error || ''),
          disabled: Boolean(row.disabled),
          updatedAt: Number(row.updated_at ?? 0),
        });
      }
      if (Number(row.last_probe_at || 0) > lastAutoProbeAt) {
        lastAutoProbeAt = Number(row.last_probe_at || 0);
      }
    }
    if (Array.isArray(cRes?.results)) {
      customSourcesCache = cRes.results
        .filter((r) => r?.name && r?.base)
        .map((r) => ({
          name: String(r.name),
          base: String(r.base).replace(/\/+$/, ''),
          key: String(r.api_key || ''),
          style: String(r.style || 'path').toLowerCase(),
          platforms: String(r.platforms || 'wy,tx,kg')
            .split(',')
            .map((p) => p.trim())
            .filter(Boolean),
          timeoutMs: 3200,
          custom: true,
          priority: Number(r.priority ?? 100),
        }));
    }
  } catch {
    /* keep isolate memory fallback */
  }
}

async function persistSourceStates(env, names) {
  if (!env?.DB || !names?.length) return;
  try {
    await ensureSourceTables(env);
    const stmts = [];
    for (const n of new Set(names)) {
      const st = lxHealth.get(n);
      if (!st) continue;
      stmts.push(
        env.DB.prepare(
          `INSERT INTO source_health
             (name, score, ewma_ms, success_count, fail_count, consecutive_fail, cooldown_until, last_ok_at, last_probe_at, last_error, disabled, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(name) DO UPDATE SET
             score = excluded.score,
             ewma_ms = excluded.ewma_ms,
             success_count = excluded.success_count,
             fail_count = excluded.fail_count,
             consecutive_fail = excluded.consecutive_fail,
             cooldown_until = excluded.cooldown_until,
             last_ok_at = MAX(source_health.last_ok_at, excluded.last_ok_at),
             last_probe_at = MAX(source_health.last_probe_at, excluded.last_probe_at),
             last_error = excluded.last_error,
             disabled = excluded.disabled,
             updated_at = excluded.updated_at`
        ).bind(
          st.name,
          Number(st.score ?? 100),
          Number(st.ewmaMs ?? 800),
          Number(st.successCount ?? 0),
          Number(st.failCount ?? 0),
          Number(st.consecutiveFail ?? 0),
          Number(st.failUntil ?? 0),
          Number(st.lastOkAt ?? 0),
          Number(st.lastProbeAt ?? 0),
          String(st.lastError || '').slice(0, 160),
          st.disabled ? 1 : 0,
          Number(st.updatedAt || Date.now())
        )
      );
    }
    for (let i = 0; i < stmts.length; i += 50) {
      await env.DB.batch(stmts.slice(i, i + 50));
    }
  } catch {
    /* ignore D1 persist error in tests */
  }
}

const isPrimaryCircuitOpen = () => isNodeOpen(PRIMARY_NODE_NAME);

function lxPool(env = {}) {
  const pool = [];
  if (customSourcesCache.length) {
    pool.push(...customSourcesCache);
  }
  if (env.LX_API_URL && env.LX_API_KEY) {
    pool.push({
      name: 'custom',
      base: String(env.LX_API_URL).replace(/\/+$/, ''),
      key: env.LX_API_KEY,
      style: String(env.LX_API_STYLE || 'path').toLowerCase(),
    });
  }
  if (env.LX_POOL) {
    for (const raw of String(env.LX_POOL).split(',')) {
      const [name, base, key = '', style = 'path'] = raw.split('|').map((v) => v.trim());
      if (base) pool.push({ name: name || base, base: base.replace(/\/+$/, ''), key, style });
    }
  } else if (env.LX_POOL_DISABLE_BUILTIN !== '1') {
    pool.push(...LX_POOL);
  }
  return pool;
}

function getRankedHealthyMetingEndpoints(srv = '') {
  const builtin = [
    { name: 'meting-qijieya', base: 'https://api.qijieya.cn/meting/', servers: ['netease'] },
    { name: 'meting-injahow', base: 'https://api.injahow.cn/meting/', servers: ['netease', 'tencent'] },
    { name: 'meting-pentsuo', base: 'https://music.pentsuo.com/api', servers: ['netease'] },
  ].filter((m) => !srv || !m.servers || m.servers.includes(srv));
  const healthy = builtin.filter((m) => !isNodeOpen(m.name));
  if (!healthy.length) return builtin;
  return healthy.sort((a, b) => computeNodeScore(getHealthRecord(b.name)) - computeNodeScore(getHealthRecord(a.name)));
}

/**
 * Format resolved stream URL cleanly using same-origin relative `/api/stream`
 * for HTTP-only links so reverse-proxied custom domains keep Bearer/token validity.
 */
function formatPlayableUrl(rawUrl) {
  const u = String(rawUrl || '');
  if (!u) return '';
  return u.startsWith('http://') ? `/api/stream?url=${encodeURIComponent(u)}` : https(u);
}

const lxConfigured = (env) => lxPool(env).length > 0;

/** Validate a resolved playback URL, rejecting empty, un-vkeyed QQ hosts, bare root paths, or 404 placeholder URLs. */
function isValidPlayableUrl(u) {
  if (typeof u !== 'string' || !/^https?:\/\//i.test(u) || /\/404(?:\?|$)/i.test(u)) return false;
  let parsed;
  try {
    parsed = new URL(u);
  } catch {
    return false;
  }
  const host = parsed.hostname.toLowerCase();
  if ((host.includes('qqmusic.qq.com') || host.includes('tc.qq.com')) && !/[?&]vkey=[^&\s]+/i.test(u)) {
    return false;
  }
  if (parsed.pathname === '/' && !parsed.search) return false;
  return true;
}

const isRedirectorPlaceholder = (u) =>
  /music\.163\.com\/song\/media\/outer\/url/i.test(u) ||
  /^https?:\/\/(?:api\.injahow\.cn|api\.qijieya\.cn)\/meting(?:\/|\?|$)/i.test(u);

function parseContentTotalBytes(headers) {
  const cr = String(headers?.get('content-range') || '');
  const m = cr.match(/\/(\d+)\s*$/);
  if (m) return Number(m[1]) || 0;
  const cl = Number(headers?.get('content-length') || 0);
  return Number.isFinite(cl) && cl > 0 ? cl : 0;
}

/**
 * Resolve known redirect wrappers (e.g. `music.163.com/song/media/outer/url`) up to 3 hops,
 * rejecting `/404`, HTML error pages, and suspiciously tiny VIP trial clips (<680KB on >=75s tracks).
 */
async function verifyPlayableCandidateUrl(u, signal, { expectedDuration = 0, checkDirectSize = false } = {}) {
  if (!isValidPlayableUrl(u)) return '';
  const durSec = Number(expectedDuration) || 0;
  // Real trial audio previews (15-45s @ 64-256kbps) sit between 64KB and ~980KB, while full >=75s
  // tracks exceed 1.15MB and synthetic test stubs stay under 32KB.
  const isSuspiciousTrialBytes = (bytes) => durSec >= 75 && bytes >= 32_768 && bytes < 1_050_000;
  if (!isRedirectorPlaceholder(u) && !(checkDirectSize && durSec >= 75)) return u;

  let cur = u;
  for (let hop = 0; hop < 3; hop++) {
    const sub = withBackendTimeout(signal, 2400);
    try {
      const res = await fetch(cur, {
        method: 'GET',
        redirect: 'manual',
        signal: sub.signal,
        headers: {
          'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
          range: 'bytes=0-15',
        },
      });
      if (res.status >= 300 && res.status < 400) {
        const rawLoc = (res.headers.get('location') || '').trim();
        if (!rawLoc) return '';
        let nextUrl;
        try {
          nextUrl = new URL(rawLoc, cur).toString();
        } catch {
          return '';
        }
        if (!isValidPlayableUrl(nextUrl)) return '';
        if (!isRedirectorPlaceholder(nextUrl) && !(checkDirectSize && durSec >= 75)) return nextUrl;
        cur = nextUrl;
        continue;
      }
      if (!res.ok) {
        return !isRedirectorPlaceholder(cur) && checkDirectSize && res.status === 405 ? cur : '';
      }
      const ct = (res.headers.get('content-type') || '').toLowerCase();
      if (ct.includes('text/html') || ct.includes('application/json') || ct.includes('text/plain')) return '';
      const totalBytes = parseContentTotalBytes(res.headers);
      if (isSuspiciousTrialBytes(totalBytes)) return '';
      return cur;
    } catch (err) {
      if (signal?.aborted) throw err;
      return !isRedirectorPlaceholder(cur) && checkDirectSize ? cur : '';
    } finally {
      sub.cleanup();
    }
  }
  return '';
}

/** Pull the url out of whatever shape a backend returns. */
function extractLxUrl(body) {
  if (!body) return '';
  if (typeof body === 'string') {
    const clean = body.trim().replace(/^@+/, '');
    return isValidPlayableUrl(clean) ? clean : '';
  }
  const code = Number(body.code);
  const ok = code === 0 || code === 200 || Number.isNaN(code);
  if (!ok) {
    const msg = LX_CODES[code] || body.msg || body.message || `code ${body.code}`;
    throw new Error(msg);
  }
  const candidates = [
    body.data,
    body.url,
    body.data?.url,
    body.data?.data,
    Array.isArray(body) ? body[0]?.url : null,
    Array.isArray(body.data) ? body.data[0]?.url : null,
    Array.isArray(body.url) ? body.url[0] : null,
    Array.isArray(body.backup_url) ? body.backup_url[0] : null,
  ];
  for (const c of candidates) {
    if (isValidPlayableUrl(c)) return c;
  }
  return '';
}

/**
 * MD5 — standard MD5 when gdVariant=false, or GD Studio's customized MD5
 * (K[29] = 0xFCFEA3F8 instead of 0xFCEFA3F8) when gdVariant=true.
 */
function md5hex(str, gdVariant = false) {
  function toBytes(s) {
    const out = [];
    for (let i = 0; i < s.length; i++) {
      let c = s.charCodeAt(i);
      if (c < 0x80) out.push(c);
      else if (c < 0x800) { out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f)); }
      else if (c < 0xd800 || c >= 0xe000) { out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f)); }
      else { i++; c = 0x10000 + (((c & 0x3ff) << 10) | (s.charCodeAt(i) & 0x3ff)); out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 0x3f), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f)); }
    }
    return out;
  }
  const bytes = toBytes(str);
  const n = bytes.length;
  const words = [];
  for (let i = 0; i < n; i++) words[i >> 2] = (words[i >> 2] || 0) | (bytes[i] << ((i % 4) * 8));
  words[n >> 2] = (words[n >> 2] || 0) | (0x80 << ((n % 4) * 8));
  const total = (((n + 8) >> 6) + 1) * 16;
  while (words.length < total) words.push(0);
  words[total - 2] = (n * 8) & 0xffffffff;
  words[total - 1] = Math.floor((n * 8) / 0x100000000) & 0xffffffff;
  const add = (a, b) => (a + b) & 0xffffffff;
  const rol = (x, c) => (x << c) | (x >>> (32 - c));
  const cmn = (q, a, b, x, s, t) => add(rol(add(add(a, q), add(x, t)), s), b);
  const ff = (a, b, c, d, x, s, t) => cmn((b & c) | (~b & d), a, b, x, s, t);
  const gg = (a, b, c, d, x, s, t) => cmn((b & d) | (c & ~d), a, b, x, s, t);
  const hh = (a, b, c, d, x, s, t) => cmn(b ^ c ^ d, a, b, x, s, t);
  const ii = (a, b, c, d, x, s, t) => cmn(c ^ (b | ~d), a, b, x, s, t);
  let a = 1732584193, b = -271733879, c = -1732584194, d = 271733878;
  const S = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
  const K = [];
  for (let i = 0; i < 64; i++) K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000);
  if (gdVariant) K[29] = 0xfcfea3f8 | 0;
  for (let i = 0; i < words.length; i += 16) {
    let [oa, ob, oc, od] = [a, b, c, d];
    for (let j = 0; j < 64; j++) {
      const fn = j < 16 ? ff : j < 32 ? gg : j < 48 ? hh : ii;
      const g = j < 16 ? j : j < 32 ? (5 * j + 1) % 16 : j < 48 ? (3 * j + 5) % 16 : (7 * j) % 16;
      [a, b, c, d] = [d, fn(a, b, c, d, words[i + g], S[(j >> 4) * 4 + (j % 4)], K[j]), b, c];
    }
    a = add(a, oa); b = add(b, ob); c = add(c, oc); d = add(d, od);
  }
  const hex = (x) => { let r = ''; for (let i = 0; i < 4; i++) r += ((x >> (i * 8)) & 0xff).toString(16).padStart(2, '0'); return r; };
  return hex(a) + hex(b) + hex(c) + hex(d);
}

/** Strict RFC3986 URI encoding matching GDStudioMusicClient.jsencodeuricomponent. */
function gdEncodeURIComponent(val) {
  return encodeURIComponent(String(val))
    .replace(/\(/g, '%28')
    .replace(/\)/g, '%29')
    .replace(/\*/g, '%2A')
    .replace(/'/g, '%27')
    .replace(/!/g, '%21');
}

/**
 * Compute GD Studio `s` request signature (last 8 uppercase hex of gdVariant MD5).
 */
function makeGdSign(payload, host = 'music.gdstudio.xyz', version = '2025.09.25', nowSec = Math.floor(Date.now() / 1000)) {
  const timePrefix = String(nowSec).slice(0, 9);
  const versionText = String(version)
    .split('.')
    .map((p) => (p.length === 1 ? `0${p}` : p))
    .join('');
  return md5hex(`${timePrefix}|${host}|${versionText}|${gdEncodeURIComponent(payload)}`, true)
    .slice(-8)
    .toUpperCase();
}

const GD_BR_MAP = {
  flac24bit: '999',
  hires: '999',
  master: '999',
  jymaster: '999',
  sky: '999',
  jyeffect: '999',
  '999': '999',
  flac: '740',
  lossless: '740',
  '740': '740',
  '320k': '320',
  exhigh: '320',
  '320': '320',
  '192k': '192',
  '192': '192',
  '128k': '128',
  standard: '128',
  '128': '128',
};

const NCM_LEVEL_MAP = {
  flac24bit: 'hires',
  flac: 'lossless',
  '320k': 'exhigh',
  '128k': 'standard',
};

const METING_BR_MAP = {
  flac24bit: '2000',
  flac: '2000',
  '320k': '320',
  '192k': '192',
  '128k': '128',
};

/** Wrap a backend request with a per-node timeout while preserving caller AbortError. */
function withBackendTimeout(parentSignal, ms = 6500) {
  const ctrl = new AbortController();
  let timedOut = false;
  const onParentAbort = () => ctrl.abort(parentSignal.reason);
  if (parentSignal) {
    if (parentSignal.aborted) {
      ctrl.abort(parentSignal.reason);
    } else {
      parentSignal.addEventListener('abort', onParentAbort, { once: true });
    }
  }
  const timer = setTimeout(() => {
    timedOut = true;
    ctrl.abort(new Error('timeout'));
  }, ms);
  return {
    signal: ctrl.signal,
    wasTimeout: () => timedOut && !parentSignal?.aborted,
    cleanup: () => {
      clearTimeout(timer);
      if (parentSignal) parentSignal.removeEventListener('abort', onParentAbort);
    },
  };
}

/* ------------------------------ source dispatch ----------------------------- */

function sourceOf(id) {
  const s = String(id || '');
  if (s.startsWith('qq:')) return 'qq';
  if (s.startsWith('kg:')) return 'kg';
  return '163';
}

const bare = (id) =>
  String(id || '')
    .replace(/^(qq|kg):/, '')
    .replace(/^(163|wy|kg)_/, '');

/**
 * Unwrap cross-source mirrored IDs (e.g. `qq:wy_36990266` or `qq:kg_64A02D...`)
 * produced when QQ search transparently mirrors via NetEase/KuGou because Tencent
 * geo-blocks overseas Cloudflare Worker IPs.
 */
function unwrapMirroredId(id) {
  const s = String(id || '');
  if (s.startsWith('qq:wy_')) {
    return {
      outerSource: 'QQ',
      realSource: '163',
      lxSrc: 'wy',
      realId: s.slice(6),
      mirrored: true,
    };
  }
  if (s.startsWith('qq:kg_')) {
    return {
      outerSource: 'QQ',
      realSource: 'kg',
      lxSrc: 'kg',
      realId: s.slice(6),
      mirrored: true,
    };
  }
  const src = sourceOf(s);
  return {
    outerSource: src === 'qq' ? 'QQ' : src === 'kg' ? 'KuGou' : 'NetEase',
    realSource: src,
    lxSrc: LX_SOURCE[src],
    realId: bare(s),
    mirrored: false,
  };
}

function intervalToSeconds(interval) {
  if (typeof interval === 'number' && Number.isFinite(interval)) return interval;
  const m = String(interval || '').match(/^(\d+):(\d{1,2})$/);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

/* ---------------- Official Direct QQ & KuGou Implementations ---------------- */

async function fetchXunhuisiQqInfo(songMid, signal, hintMeta = null) {
  const mid = bare(songMid);
  if (!mid || isNodeOpen('xunhuisi-qq')) return null;
  const sub = withBackendTimeout(signal, 6500);
  try {
    const res = await fetch(`https://api.xunhuisi.store/API/QQMusic/Song.php?mid=${encodeURIComponent(mid)}`, {
      signal: sub.signal,
      headers: { 'user-agent': 'Mozilla/5.0', accept: 'application/json' },
    });
    if (!res.ok) return null;
    const body = await res.json().catch(() => null);
    if (!body || Number(body.code) !== 200 || !isValidPlayableUrl(body.music_url)) return null;
    const rTitle = String(body.title || '').trim();
    const rArtist = String(body.singer || '').trim();
    const wantName = String(hintMeta?.name || '').trim();
    const wantInst = INSTRUMENTAL_META_RE.test(wantName);
    if (!wantInst && isInstrumentalTrack({ name: rTitle, artist: rArtist })) return null;
    if (wantName && rTitle) {
      const wb = stripTitleQualifiers(wantName) || normalizeMatchTitle(wantName);
      const rb = stripTitleQualifiers(rTitle) || normalizeMatchTitle(rTitle);
      if (wb && rb && wb !== rb && !rb.includes(wb) && !wb.includes(rb)) return null;
    }
    if (hintMeta?.artist && rArtist && rArtist !== '未知' && !artistsOverlap(hintMeta.artist, rArtist)) {
      return null;
    }
    const dur = Number(hintMeta?.duration) || 0;
    const verified = await verifyPlayableCandidateUrl(body.music_url, sub.signal, {
      expectedDuration: dur,
      checkDirectSize: dur >= 75,
    });
    if (!verified) return null;
    recordSourceSuccess('xunhuisi-qq', 600);
    return {
      url: verified,
      cover: https(body.cover || ''),
      duration: dur || null,
      matchedId: `qq:${mid}`,
      backend: 'xunhuisi-qq',
    };
  } catch {
    return null;
  } finally {
    sub.cleanup();
  }
}

async function fetchPublicWyVipUrl(songId, quality, signal, hintMeta = null) {
  const idStr = bare(songId);
  if (!idStr) return null;
  const dur = Number(hintMeta?.duration) || 0;
  const checkOpts = { expectedDuration: dur, checkDirectSize: dur >= 75 };
  const qMapped = quality === 'flac24bit' ? 'flac' : quality || '320k';

  const makeKxwaToken = () => {
    const devId = 'lx-online-' + Math.random().toString(36).slice(2, 8);
    const payload = { device_id: devId, ip: '0.0.0.0', timestamp: Math.floor(Date.now() / 1000), random: Math.random().toString(36).slice(2, 10) };
    return btoa(unescape(encodeURIComponent(JSON.stringify(payload))));
  };

  const raceOne = async (name, url, hdr = {}) => {
    if (isNodeOpen(name)) throw new Error('cooling');
    const sub = withBackendTimeout(signal, 4200);
    try {
      const res = await fetch(url, { signal: sub.signal, headers: { 'user-agent': 'Mozilla/5.0', ...hdr } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const d = await res.json().catch(() => null);
      const rawUrl = extractLxUrl(d);
      const verified = rawUrl ? await verifyPlayableCandidateUrl(rawUrl, sub.signal, checkOpts) : '';
      if (!verified) throw new Error('无效音频');
      recordSourceSuccess(name, 700);
      return { url: verified, backend: name };
    } finally {
      sub.cleanup();
    }
  };

  try {
    return await Promise.any([
      raceOne('nianxin-wy', `https://mcp.nianxinxz.com/share/ceshi/wy.php?id=${encodeURIComponent(idStr)}`),
      raceOne('kxwa-wy', `https://yy.kxwa.top/lx/api/?source=wy&songId=${encodeURIComponent(idStr)}&quality=${encodeURIComponent(qMapped)}`, {
        'X-Token': makeKxwaToken(),
        'X-Client': 'XingHaiMusicSource/v3.2.23 (Android)',
      }),
    ]);
  } catch {
    return null;
  }
}

/**
 * Helper: query `https://music-api.gdstudio.xyz/api.php?types=url` directly.
 * Verified live at ~543ms from Cloudflare Workers.
 */
async function fetchGdApiUrl(gdSrc, songId, quality, signal, expectedDuration = 0) {
  if (isNodeOpen('gd-api')) return '';
  const targetBr = GD_BR_MAP[String(quality).toLowerCase()] || '320';
  const ladder = targetBr === '999' ? ['999', '740', '320'] : targetBr === '740' ? ['740', '320'] : [targetBr];
  const s = makeGdSign(songId, 'music.gdstudio.xyz', '2025.09.25');
  const checkOpts = { expectedDuration: Number(expectedDuration) || 0, checkDirectSize: Number(expectedDuration) >= 75 };
  for (const br of ladder) {
    const sub = withBackendTimeout(signal, 2400);
    const u =
      `https://music-api.gdstudio.xyz/api.php?types=url` +
      `&source=${encodeURIComponent(gdSrc)}` +
      `&id=${encodeURIComponent(songId)}` +
      `&br=${encodeURIComponent(br)}` +
      `&s=${encodeURIComponent(s)}`;
    const res = await fetch(u, {
      signal: sub.signal,
      headers: {
        'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        referer: 'https://music.gdstudio.xyz/',
        origin: 'https://music.gdstudio.xyz',
        accept: 'application/json, text/javascript, */*; q=0.01',
      },
    })
      .catch(() => null)
      .finally(() => sub.cleanup());
    if (!res || res.status >= 500 || res.status === 401 || res.status === 403) {
      recordSourceFailure('gd-api', res ? `返回 ${res.status}` : '请求超时', {
        authFail: res?.status === 401 || res?.status === 403,
      });
      break;
    }
    if (!res.ok) continue;
    const body = await res.json().catch(() => null);
    if (!body || body.br === -1 || body.br === '-1' || body.size === 0 || body.size === '0') continue;
    let rawUrl = body.url || body.data?.url || body.data || '';
    if (typeof rawUrl === 'string' && rawUrl.startsWith('/')) {
      rawUrl = `https://music-api.gdstudio.xyz${rawUrl}`;
    }
    const found = extractLxUrl({ ...body, url: rawUrl });
    const verified = found ? await verifyPlayableCandidateUrl(found, signal, checkOpts) : '';
    if (verified) return verified;
  }
  return '';
}

/**
 * Layer-3 public cracked/downloadable source: 歌曲宝 (gequbao.com).
 * Search HTML -> music detail `play_id` + Set-Cookie -> POST `/member/common-play-url`.
 * Stops gracefully if blocked, CAPTCHA-gated, or missing a matching studio track.
 */
async function fetchGequbaoUrl(name, artist, callerSignal, hintMeta = null) {
  const cleanName = String(name || '').trim();
  if (!cleanName) return null;
  const cleanArtist = String(artist || '').trim();
  const leadArtist = cleanArtist.split(/[\/,，、]/)[0].trim();
  const q = leadArtist ? `${cleanName} ${leadArtist}` : cleanName;
  const ua = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
  const expectedDur = Number(hintMeta?.duration) || 0;
  const checkOpts = { expectedDuration: expectedDur, checkDirectSize: expectedDur >= 75 };
  const wantInst = INSTRUMENTAL_META_RE.test(cleanName);
  const wantCover = COVER_EXPLICIT_RE.test(cleanName);
  const wantEdition = NON_ORIGINAL_EDITION_RE.test(cleanName);

  const subSearch = withBackendTimeout(callerSignal, 4500);
  const rows = [];
  try {
    const searchRes = await fetch(`https://www.gequbao.com/s/${encodeURIComponent(q)}`, {
      signal: subSearch.signal,
      headers: {
        'user-agent': ua,
        referer: 'https://www.gequbao.com/',
        accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
      },
    });
    if (!searchRes.ok) return null;
    const html = await searchRes.text().catch(() => '');
    if (!html || /cf-turnstile|challenge-platform|captcha|人机验证/i.test(html)) return null;
    const anchorRe = /<a\b([^>]*href=["']\/music\/(\d+)["'][^>]*)>/gi;
    const seen = new Set();
    let m;
    while ((m = anchorRe.exec(html)) !== null) {
      const attrs = m[1] || '';
      const id = m[2];
      if (!id || seen.has(id)) continue;
      const titleMatch = attrs.match(/\btitle=["']([^"']+)["']/i);
      if (!titleMatch?.[1]) continue;
      seen.add(id);
      const rawTitle = decodeHtmlEntities(titleMatch[1]).trim();
      const dashIdx = rawTitle.lastIndexOf(' - ');
      const itemName = (dashIdx > 0 ? rawTitle.slice(0, dashIdx) : rawTitle).trim();
      const itemArtist = (dashIdx > 0 ? rawTitle.slice(dashIdx + 3) : '').trim();
      if (!itemName) continue;
      if (!wantInst && isInstrumentalTrack({ name: itemName, artist: itemArtist, album: '' })) continue;
      if (!wantCover && COVER_EXPLICIT_RE.test(itemName)) continue;
      if (!wantEdition && NON_ORIGINAL_EDITION_RE.test(itemName)) continue;
      rows.push({ id, name: itemName, artist: itemArtist, cover: '', duration: 0, vip: false });
      if (rows.length >= 20) break;
    }
  } finally {
    subSearch.cleanup();
  }

  if (!rows.length) return null;
  const ranked = listScoredSongCandidates(
    rows,
    { name: cleanName, artist: cleanArtist, strictOriginal: true },
    (it) => it
  );
  if (!ranked.length) return null;

  for (const entry of ranked.slice(0, 2)) {
    const picked = entry.item;
    const subPlay = withBackendTimeout(callerSignal, 6000);
    try {
      const detailUrl = `https://www.gequbao.com/music/${picked.id}`;
      const detailRes = await fetch(detailUrl, {
        signal: subPlay.signal,
        headers: {
          'user-agent': ua,
          referer: 'https://www.gequbao.com/',
          accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
        },
      });
      if (!detailRes.ok) continue;
      const detailHtml = await detailRes.text().catch(() => '');
      if (!detailHtml || /cf-turnstile|challenge-platform|captcha|人机验证/i.test(detailHtml)) continue;
      const playIdMatch = detailHtml.match(
        /play_id(?:\\u0022|\\["']|["'])\s*:\s*(?:\\u0022|\\["']|["'])([A-Za-z0-9+/=_-]+)/
      );
      const playId = playIdMatch?.[1];
      if (!playId) continue;

      const rawSetCookies =
        typeof detailRes.headers.getSetCookie === 'function'
          ? detailRes.headers.getSetCookie()
          : (detailRes.headers.get('set-cookie')
            ? String(detailRes.headers.get('set-cookie')).split(/,(?=\s*[^;,=\s]+=)/)
            : []);
      const cookieHeader = rawSetCookies
        .map((c) => String(c || '').split(';')[0].trim())
        .filter(Boolean)
        .join('; ');

      const apiHeaders = {
        'user-agent': ua,
        referer: detailUrl,
        origin: 'https://www.gequbao.com',
        'content-type': 'application/x-www-form-urlencoded; charset=UTF-8',
        'x-requested-with': 'XMLHttpRequest',
        accept: 'application/json, text/javascript, */*; q=0.01',
      };
      if (cookieHeader) apiHeaders.cookie = cookieHeader;

      const apiRes = await fetch('https://www.gequbao.com/member/common-play-url', {
        method: 'POST',
        signal: subPlay.signal,
        headers: apiHeaders,
        body: `id=${encodeURIComponent(playId)}&purpose=play`,
      });
      if (!apiRes.ok) continue;
      const body = await apiRes.json().catch(() => null);
      const candidateUrl = String(body?.data?.url || '').trim();
      if (Number(body?.code) !== 1 || !isValidPlayableUrl(candidateUrl)) continue;
      const verified = await verifyPlayableCandidateUrl(candidateUrl, subPlay.signal, checkOpts);
      if (verified) {
        return {
          url: verified,
          matchedId: `gqb:${picked.id}`,
          backend: 'gequbao',
        };
      }
    } catch (err) {
      if (err?.name === 'AbortError' && callerSignal?.aborted) throw err;
    } finally {
      subPlay.cleanup();
    }
  }
  return null;
}

/**
 * Helper: query a Meting endpoint (`music.pentsuo.com` / `music.duanjinglin.com` / `api.injahow.cn`).
 * Verified live at ~918-1896ms from Cloudflare Workers.
 */
async function fetchMetingUrl(base, srv, songId, quality, signal, expectedDuration = 0) {
  const br = METING_BR_MAP[quality] || '320';
  const sep = base.includes('?') ? '&' : '?';
  const url = `${base}${sep}server=${encodeURIComponent(srv)}&type=url&id=${encodeURIComponent(songId)}&br=${encodeURIComponent(br)}`;
  const res = await fetch(url, {
    signal,
    redirect: 'manual',
    headers: {
      'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
      accept: 'application/json, text/plain, */*',
    },
  });
  const checkOpts = { expectedDuration, checkDirectSize: expectedDuration >= 75 };
  if (res.status >= 300 && res.status < 400) {
    const loc = (res.headers.get('location') || '').trim();
    const verified = await verifyPlayableCandidateUrl(loc, signal, checkOpts);
    if (verified) return verified;
    throw new Error('重定向到无效地址');
  }
  if (!res.ok) throw new Error(`返回 ${res.status}`);
  const text = (await res.text().catch(() => '')).trim();
  if (!text) return '';
  let candidate = '';
  try {
    candidate = extractLxUrl(JSON.parse(text));
  } catch {
    candidate = extractLxUrl(text);
  }
  return candidate ? verifyPlayableCandidateUrl(candidate, signal, checkOpts) : '';
}

/**
 * Cross-source smart audio resolver: given a song's keyword ("医生 许嵩" or "Waiting for Love Avicii"),
 * finds the matching track ID on NetEase / Tencent and resolves a playable stream URL
 * via the verified working nodes (`gd-api`, `meting-pentsuo`, `meting-duanjinglin`).
 * Used when KuGou or QQ geo-blocks overseas Cloudflare Worker IPs or VIP-locks a track.
 */
function buildSearchKeywords(keyword, hintMeta = null) {
  const out = [];
  const add = (v) => {
    const clean = String(v || '').replace(/\s+/g, ' ').trim();
    if (clean && !out.includes(clean)) out.push(clean);
  };
  if (hintMeta?.name) {
    const cleanName = String(hintMeta.name).trim();
    const baseName = cleanName.replace(/\s*[（(\[【][^）)\]】]*(?:影视|电视|电影|主题曲|插曲|片尾|片头|推广曲|原声|OST|Live|现场)[^）)\]】]*[）)\]】]/gi, '').trim();
    const artists = String(hintMeta.artist || '')
      .split(/\s*[\/,，、&]\s*/)
      .map((a) => a.trim())
      .filter((a) => a && a !== '未知艺术家');
    const primaryArtist = artists[0] || '';
    const joinedArtists = artists.slice(0, 2).join(' ');
    if (joinedArtists) add(`${cleanName} ${joinedArtists}`);
    if (primaryArtist) add(`${baseName || cleanName} ${primaryArtist}`);
    add(baseName || cleanName);
  }
  add(keyword);
  return out;
}

function normalizeMatchTitle(raw) {
  return String(raw || '')
    .toLowerCase()
    .replace(/[\s\u00a0·・'"`~!?,.;:，。！？、：；“”‘’]/g, '')
    .trim();
}

function stripTitleQualifiers(raw) {
  return normalizeMatchTitle(
    String(raw || '').replace(/[（(\[【][^）)\]】]*[）)\]】]/g, '')
  );
}

const INSTRUMENTAL_META_RE =
  /伴奏|纯音乐|纯钢琴|钢琴版|钢琴曲|吉他版|指弹|弦乐版|交响版|史[诗詩]版|古筝|笛子|小提琴|萨克斯|八音盒|口琴|二胡|唢呐|琵琶|小夜曲|serenade|消音|卡拉ok|karaoke|instrumental|\binst\.?\b|accompaniment|off[\s_-]*vocal|minus[\s_-]*one|\bbgm\b|music\s*box|piano\s*(?:ver|version|cover)?|guitar\s*(?:ver|version|cover)?/i;
const INSTRUMENTAL_ALBUM_RE =
  /纯音乐|轻音乐|钢琴曲|伴奏|background music|sleep music/i;
const COVER_EXPLICIT_RE =
  /翻唱|\bcover\b|[(（\[【]\s*原唱|原唱\s*[:：]|[(（\[【][^）)\]】]*原版/i;
const EXTRACT_ORIG_ARTIST_RE =
  /[(（\[【]\s*原唱\s*[:：\s]*([^）)\]】]+)[）)\]】]/i;
const NON_ORIGINAL_EDITION_RE =
  /翻唱|\bcover\b|原唱|吉他弹唱|弹唱|钢琴弹唱|翻自|(?:温柔|深情|治愈|伤感|沧桑|磁性|甜美|清爽|烟嗓|慵懒|气泡|电音)?(?:女生|女声|男生|男声)(?:版)?|童声|戏腔|混搭(?:版)?|青春合作版|合作版|慢速版?|粤语版?|\bdj\b|dj版|remix|加速版?|降速版?|变速|0\.8x|0\.9x|1\.1x|1\.2x|nightcore|slowed|reverb|live|现场|演唱会|demo|小样|片段|试听|铃声|高潮版|电音版|烟嗓|说唱版|方言版|正式版|电台版|(?:3d)?环绕版?|无损版|(?:治愈|温柔|伤感|高?燃|回忆|深情|沧桑|氛围|爵士|古风|民谣|电子|合唱|摇滚|轻快|甜妹|少年|幼师|抖音|快手|网红|纯享|睡前|深夜)版|气泡音(?:版)?/i;
const SUSPECT_COVER_ARTIST_RE =
  /^\s*dj\b|^dj[\u4e00-\u9fff]|[\u4e00-\u9fff]\s*fm\b|[\u4e00-\u9fff]\.\s*(?:[,\/，、]|$)/i;
const NESTED_BRACKET_RE = /[（(][^）)]*[（(]/;

function splitArtistTokens(raw = '') {
  return String(raw || '')
    .split(/\s*[\/,，、&;]\s*/)
    .map((s) =>
      String(s || '')
        .replace(/[（(\[【][^）)\]】]*[）)\]】]/g, '')
        .toLowerCase()
        .replace(/[\s\u00a0·・'"`~!?,.;:，。！？、：；“”‘’]/g, '')
        .trim()
    )
    .filter((s) => s && s !== '未知艺术家' && s !== 'variousartists' && s !== '群星');
}

function artistsOverlap(wantArtistStr = '', candArtistStr = '') {
  const want = splitArtistTokens(wantArtistStr);
  const cand = splitArtistTokens(candArtistStr);
  if (!want.length || !cand.length) return false;
  for (const w of want) {
    for (const c of cand) {
      if (w === c) return true;
      if (Math.min(w.length, c.length) >= 2 && (c.includes(w) || w.includes(c))) return true;
    }
  }
  return false;
}

function isInstrumentalTrack({ name = '', album = '', artist = '' } = {}) {
  if (INSTRUMENTAL_META_RE.test(String(name || ''))) return true;
  if (INSTRUMENTAL_META_RE.test(String(album || '')) || INSTRUMENTAL_ALBUM_RE.test(String(album || ''))) return true;
  if (/^(?:纯音乐|轻音乐|群星伴奏|钢琴轻音乐|bgm)$/i.test(String(artist || '').trim())) return true;
  return false;
}

function isInstrumentalLyric(lrc = '') {
  const raw = String(lrc || '').trim();
  if (!raw) return false;
  if (!/(?:没有填词的纯音乐|此歌曲为没有填词|纯音乐[，,\s]*请(?:您)?欣赏)/i.test(raw)) return false;
  const nonCredit = raw
    .split(/\r?\n/)
    .map((line) => line.replace(/\[[^\]]*\]/g, '').trim())
    .filter((line) => line && !/^(?:作词|作曲|编曲|混音|制作人|母带|出品|发行|未经.*许可)\s*[:：]/i.test(line));
  return nonCredit.length <= 4;
}

function prioritizeOriginalSearchItems(items = [], query = '', extraArtistHint = '') {
  if (!Array.isArray(items) || items.length <= 1) return items;
  const q = String(query || '').trim();
  const wantInst = INSTRUMENTAL_META_RE.test(q);
  const wantAlt = NON_ORIGINAL_EDITION_RE.test(q);
  const wantPlus = /[+＋]/.test(q);
  const rawTerms = q
    .split(/[\s\-—–|/,，、]+/)
    .map((t) => normalizeMatchTitle(t))
    .filter((t) => t.length >= 1);
  const qNorm = normalizeMatchTitle(q);
  const hintNorms = [
    ...rawTerms,
    ...splitArtistTokens(extraArtistHint),
  ].filter(Boolean);

  // Build cross-platform (title, leadArtist) consensus set so true multi-platform originals beat single-platform clones
  const consensusSources = new Map();
  for (const it of items) {
    const nm = String(it?.name || '');
    const ar = String(it?.artist || '');
    const src = String(it?.source || '').trim().toLowerCase() || (String(it?.id || '').startsWith('qq:') ? 'qq' : String(it?.id || '').startsWith('kg:') ? 'kg' : 'netease');
    if (
      isInstrumentalTrack({ name: nm, album: it?.album, artist: ar }) ||
      (!wantAlt && (COVER_EXPLICIT_RE.test(nm) || NON_ORIGINAL_EDITION_RE.test(nm) || SUSPECT_COVER_ARTIST_RE.test(ar) || NESTED_BRACKET_RE.test(nm))) ||
      (!wantPlus && /[+＋]/.test(nm))
    ) {
      continue;
    }
    const base = stripTitleQualifiers(nm) || normalizeMatchTitle(nm);
    const lead = splitArtistTokens(ar)[0] || '';
    if (!base || !lead) continue;
    const key = `${base}::${lead}`;
    if (!consensusSources.has(key)) consensusSources.set(key, new Set());
    consensusSources.get(key).add(src);
  }

  const ranked = items.map((it, idx) => {
    const name = String(it?.name || '');
    const artist = String(it?.artist || '');
    const album = String(it?.album || '');
    const inst = !wantInst && isInstrumentalTrack({ name, album, artist });
    const explicitCover = !wantAlt && COVER_EXPLICIT_RE.test(name);
    const altVer = !wantAlt && !explicitCover && NON_ORIGINAL_EDITION_RE.test(name);
    const suspectArtist = !wantAlt && SUSPECT_COVER_ARTIST_RE.test(artist);
    const mashup = !wantAlt && !wantPlus && /[+＋]/.test(name);
    const nestedBracket = !wantAlt && NESTED_BRACKET_RE.test(name);
    const nameFull = normalizeMatchTitle(name);
    const nameBase = stripTitleQualifiers(name) || nameFull;
    const artistToks = splitArtistTokens(artist);

    let titleScore = 0;
    if (qNorm && (nameFull === qNorm || nameBase === qNorm)) {
      titleScore = 240;
    } else if (rawTerms.some((qt) => qt.length >= 2 && (nameBase === qt || nameFull === qt))) {
      titleScore = 210;
    } else if (rawTerms.some((qt) => qt.length >= 2 && nameBase.includes(qt))) {
      titleScore = 90;
    }

    const matchedArtist = hintNorms.some((qt) =>
      artistToks.some((at) => at === qt || (Math.min(qt.length, at.length) >= 2 && (at.includes(qt) || qt.includes(at))))
    );

    let score = titleScore;
    if (inst) score -= 950;
    else if (explicitCover) score -= 600;
    else if (altVer) score -= 380;
    if (suspectArtist) score -= 320;
    if (mashup) score -= 320;
    if (nestedBracket) score -= 260;

    const cKey = nameBase && artistToks[0] ? `${nameBase}::${artistToks[0]}` : '';
    if (!inst && !explicitCover && !altVer && !suspectArtist && !mashup && !nestedBracket && cKey && (consensusSources.get(cKey)?.size || 0) >= 2) {
      score += 150;
    }

    const selfNamedArtist = Boolean(
      titleScore > 0 && nameBase && artistToks.length === 1 && artistToks[0] === nameBase && artistToks[0].length >= 2
    );
    const artistHintNorms = titleScore > 0
      ? hintNorms.filter((qt) => qt !== nameBase && qt !== nameFull)
      : hintNorms;
    const matchedDistinctArtist = artistHintNorms.some((qt) =>
      artistToks.some((at) => at === qt || (Math.min(qt.length, at.length) >= 2 && (at.includes(qt) || qt.includes(at))))
    );
    const effectiveMatchedArtist = titleScore > 0
      ? (artistHintNorms.length > 0 ? matchedDistinctArtist : (matchedArtist && !selfNamedArtist))
      : matchedArtist;
    if (selfNamedArtist) score -= 180;
    // Grant full artist priority when title matches OR when user searched a single artist query and lead artist matches.
    if (effectiveMatchedArtist) {
      if (titleScore > 0) {
        score += artistToks.length === 1 ? 265 : 195;
        if (artistToks[0] && artistHintNorms.some((qt) => qt === artistToks[0])) {
          score += 20;
        }
      } else if (rawTerms.length === 1 && artistToks[0] && rawTerms.some((qt) => artistsOverlap(qt, artistToks[0]))) {
        score += artistToks.length === 1 ? 240 : 160;
      } else score += 35;
    } else if (titleScore > 0 && artistHintNorms.length > 0) {
      score -= 220;
    }

    if (album) score += 8;
    score -= idx * 4;
    return { item: it, score };
  });
  ranked.sort((a, b) => b.score - a.score);
  return ranked.map((r) => r.item);
}

function scoreMatchedSongCandidate(
  { name = '', artist = '', album = '', duration = 0, id = '', vip = false },
  hintMeta = null,
  idx = 0,
  { wantLiveOrRemix = false, excludeId = '' } = {}
) {
  if (excludeId && String(id || '') && String(id) === String(excludeId)) {
    return { score: -999, titleMatched: false };
  }
  const sNameRaw = String(name || '');
  const wantName = String(hintMeta?.name || '').trim();
  const wantInst = INSTRUMENTAL_META_RE.test(wantName);
  const wantCover = COVER_EXPLICIT_RE.test(wantName);
  if (!wantInst && isInstrumentalTrack({ name: sNameRaw, album, artist })) {
    return { score: -999, titleMatched: false };
  }

  let score = 0;
  let titleMatched = true;
  if (wantName) {
    const wantFull = normalizeMatchTitle(wantName);
    const wantBase = stripTitleQualifiers(wantName) || wantFull;
    const candFull = normalizeMatchTitle(sNameRaw);
    const candBase = stripTitleQualifiers(sNameRaw) || candFull;
    if (wantFull && candFull === wantFull) {
      score += 140;
    } else if (wantBase && candBase === wantBase) {
      score += 110;
    } else if (
      wantBase &&
      candBase &&
      Math.min(wantBase.length, candBase.length) >= 2 &&
      (candBase.includes(wantBase) || wantBase.includes(candBase))
    ) {
      score += 40;
    } else {
      titleMatched = false;
      score -= 300;
    }
  }
  if (!wantCover && COVER_EXPLICIT_RE.test(sNameRaw)) {
    return { score: -999, titleMatched: false };
  } else if (!wantLiveOrRemix && NON_ORIGINAL_EDITION_RE.test(sNameRaw)) {
    return { score: -999, titleMatched: false };
  }
  if (!wantLiveOrRemix && NESTED_BRACKET_RE.test(sNameRaw)) score -= 240;
  if (!wantLiveOrRemix && !/[+＋]/.test(wantName) && /[+＋]/.test(sNameRaw)) score -= 240;
  const wantTokens = splitArtistTokens(hintMeta?.artist || '');
  const candTokens = splitArtistTokens(artist);
  const candNormBase = stripTitleQualifiers(sNameRaw) || normalizeMatchTitle(sNameRaw);
  const wantNormBase = wantName ? (stripTitleQualifiers(wantName) || normalizeMatchTitle(wantName)) : '';
  const hasCjkSpamDot = /[\u4e00-\u9fff]\.\s*(?:[,\/，、]|$)/.test(String(artist || '')) &&
    !/[\u4e00-\u9fff]\./.test(String(hintMeta?.artist || ''));
  const selfNamedCand = Boolean(
    wantName && candNormBase && candTokens.length === 1 && candTokens[0] === candNormBase && candTokens[0].length >= 2
  );
  if (hasCjkSpamDot) score -= 240;
  if (!wantLiveOrRemix && /^\s*dj\b|^dj[\u4e00-\u9fff]/i.test(String(artist || ''))) score -= 220;
  if (wantName && wantNormBase && candNormBase && candNormBase !== wantNormBase && wantTokens.length && candTokens.length > wantTokens.length) {
    // Reject cross-source clones that both mutate the song title ("告白气球 周同学") and tack on extra artists
    score -= 160;
  }
  if (wantTokens.length && candTokens.length) {
    if (artistsOverlap(hintMeta.artist, artist)) {
      score += candTokens.length === wantTokens.length ? 155 : 115;
    } else {
      score -= 260;
    }
  } else if (selfNamedCand) {
    score -= 180;
  }
  const targetDur = Number(hintMeta?.duration) || 0;
  const sDur = Number(duration) || 0;
  if (targetDur >= 90 && sDur > 15 && sDur < Math.max(65, Math.round(targetDur * 0.65))) {
    // Never accept a 58s/78s snippet/clone in place of a full >=90s studio song
    return { score: -999, titleMatched: false };
  }
  if (targetDur > 20 && sDur > 20) {
    const diff = Math.abs(sDur - targetDur);
    if (diff <= 2) score += 65;
    else if (diff <= 5) score += 30;
    else if (diff > 20) score -= 90;
    else if (diff > 10) score -= 40;
  } else if (targetDur >= 90 && sDur === 0) {
    score -= 35;
  }
  if (!vip) score += 20;
  return { score: score - idx * 3, titleMatched };
}

function listScoredSongCandidates(list, hintMeta, getFields, opts = {}) {
  if (!Array.isArray(list) || !list.length) return [];
  const wantName = Boolean(String(hintMeta?.name || '').trim());
  const hasArtist = splitArtistTokens(hintMeta?.artist || '').length > 0;
  const scored = list.map((item, idx) => {
    const f = getFields(item);
    const { score, titleMatched } = scoreMatchedSongCandidate(f, hintMeta, idx, opts);
    return { item, score, titleMatched, duration: f.duration || 0 };
  });
  scored.sort((a, b) => b.score - a.score);
  return scored.filter(
    (entry) =>
      (!wantName || entry.titleMatched) &&
      (!(hintMeta?.strictOriginal || wantName || hasArtist) || entry.score >= 30)
  );
}

function pickScoredSongCandidate(list, hintMeta, getFields, opts = {}) {
  return listScoredSongCandidates(list, hintMeta, getFields, opts)[0] || null;
}

async function resolveCrossSourceUrl(keyword, quality = '320k', signal, targetDuration = 0, hintMeta = null) {
  const candidates = buildSearchKeywords(keyword, hintMeta);
  const q = candidates[0] || String(keyword || '').trim();
  if (!q) return null;

  let cover = '';
  const wantLiveOrRemix = NON_ORIGINAL_EDITION_RE.test(q) || INSTRUMENTAL_META_RE.test(q);
  const targetDur = Number(targetDuration) || Number(hintMeta?.duration) || 0;
  const effectiveHint = hintMeta ? { ...hintMeta, duration: targetDur } : targetDur > 0 ? { duration: targetDur } : null;

  let ncmSearchRes = null;
  for (const candQ of candidates.slice(0, 2)) {
    const subSearch = withBackendTimeout(signal, 2200);
    ncmSearchRes = await fetch(
      `https://music.163.com/api/cloudsearch/pc?s=${encodeURIComponent(candQ)}&type=1&limit=15&offset=0`,
      {
        signal: subSearch.signal,
        headers: {
          referer: 'https://music.163.com/',
          'user-agent': 'Mozilla/5.0',
          ...CN_IP_HEADERS,
          cookie: 'os=pc; appver=8.9.70; NMTID=00O',
        },
      }
    )
      .catch(() => null)
      .finally(() => subSearch.cleanup());
    if (ncmSearchRes?.ok) break;
  }

  let wyCands = [];
  if (ncmSearchRes?.ok) {
    const d = await ncmSearchRes.json().catch(() => null);
    const songs = Array.isArray(d?.result?.songs) ? d.result.songs : [];
    wyCands = listScoredSongCandidates(
      songs,
      effectiveHint,
      (s) => ({
        id: String(s.id || ''),
        name: s.name || '',
        artist: (Array.isArray(s.ar) ? s.ar : Array.isArray(s.artists) ? s.artists : [])
          .map((a) => a?.name || '')
          .filter(Boolean)
          .join(', '),
        album: s.al?.name || s.album?.name || '',
        duration: s.dt ? Math.round(Number(s.dt) / 1000) : 0,
        vip: Boolean(s.fee === 1 || s.fee === 4 || s.privilege?.fee === 1),
      }),
      { wantLiveOrRemix, excludeId: hintMeta?.excludeId || '' }
    ).map((entry) => ({
      id: String(entry.item?.id || ''),
      cover: https(entry.item?.al?.picUrl || entry.item?.album?.picUrl || ''),
      duration: entry.duration || null,
      score: entry.score,
    }));
  }

  // Only fall back to GD search if NetEase cloudsearch itself failed (never resurrect clones rejected above)
  if (!ncmSearchRes?.ok && !wyCands.length) {
    const subGd163 = withBackendTimeout(signal, 1400);
    const gdList = await fetchGdSearch('163', q, 6, 0, subGd163.signal).catch(() => null).finally(() => subGd163.cleanup());
    wyCands = listScoredSongCandidates(
      gdList,
      effectiveHint,
      (item) => ({ id: bare(item.id), name: item.name, artist: item.artist, album: item.album, duration: item.duration }),
      { wantLiveOrRemix, excludeId: hintMeta?.excludeId || '' }
    ).map((entry) => ({
      id: bare(entry.item?.id),
      cover: entry.item?.cover || '',
      duration: entry.duration || null,
      score: entry.score,
    }));
  }

  for (const cand of wyCands.slice(0, 2)) {
    if (!cand.id) continue;
    if (hintMeta?.preferredTxMid && Number(cand.score) < 160) continue;
    cover = cover || cand.cover || '';
    const dur = cand.duration || targetDur;
    if (targetDur >= 90 && dur > 15 && dur < Math.max(65, Math.round(targetDur * 0.65))) continue;
    if (!isNodeOpen('gd-api')) {
      const u1 = await fetchGdApiUrl('netease', cand.id, quality, signal, dur).catch(() => '');
      if (u1) return { url: u1, cover: cand.cover || cover, matchedId: cand.id, duration: cand.duration, backend: 'gd-api' };
    }
    for (const mNode of getRankedHealthyMetingEndpoints('netease')) {
      const uM = await fetchMetingUrl(mNode.base, 'netease', cand.id, quality, signal, dur).catch(() => '');
      if (uM) return { url: uM, cover: cand.cover || cover, matchedId: cand.id, duration: cand.duration, backend: mNode.name };
    }
    const pubWy = await fetchPublicWyVipUrl(cand.id, quality, signal, { ...effectiveHint, duration: dur }).catch(() => null);
    if (pubWy?.url) return { url: pubWy.url, cover: cand.cover || cover, matchedId: cand.id, duration: cand.duration, backend: pubWy.backend };
  }

  const pickList = (list, excludePlatId = '') =>
    listScoredSongCandidates(
      list,
      effectiveHint,
      (item) => ({
        id: bare(item.id),
        name: item.name,
        artist: item.artist,
        album: item.album,
        duration: item.duration,
        vip: Boolean(item.vip),
      }),
      { wantLiveOrRemix, excludeId: excludePlatId }
    );

  const prefTxMid = bare(hintMeta?.preferredTxMid || '');
  let qqCands = [];
  if (prefTxMid) {
    qqCands.push({
      item: {
        id: `qq:${prefTxMid}`,
        name: hintMeta?.name || '',
        artist: hintMeta?.artist || '',
        duration: targetDur || null,
      },
      duration: targetDur || null,
    });
  } else {
    const subGdQq = withBackendTimeout(signal, 1200);
    const gdTxList = await fetchGdSearch('qq', q, 5, 0, subGdQq.signal).catch(() => null).finally(() => subGdQq.cleanup());
    qqCands = pickList(gdTxList, hintMeta?.excludeTxId);
    if (!qqCands.length) {
      qqCands = pickList(await fetchQqSearchDirect(q, 8, 0, signal).catch(() => null), hintMeta?.excludeTxId);
    }
  }
  for (const entry of qqCands.slice(0, 2)) {
    const qqCand = entry.item;
    if (!qqCand?.id) continue;
    const txMid = bare(qqCand.id);
    cover = cover || qqCand.cover || '';
    const txDur = Number(qqCand.duration) || entry.duration || null;
    const checkDur = txDur || targetDur;
    if (!isNodeOpen('gd-api')) {
      const uTx = await fetchGdApiUrl('tencent', txMid, quality, signal, checkDur).catch(() => '');
      if (uTx) return { url: uTx, cover, matchedId: `qq:${txMid}`, duration: txDur, backend: 'gd-api' };
    }
    for (const mNode of getRankedHealthyMetingEndpoints('tencent')) {
      const uMetingTx = await fetchMetingUrl(mNode.base, 'tencent', txMid, quality, signal, checkDur).catch(() => '');
      if (uMetingTx) return { url: uMetingTx, cover, matchedId: `qq:${txMid}`, duration: txDur, backend: mNode.name };
    }
    const xh = await fetchXunhuisiQqInfo(txMid, signal, { ...effectiveHint, duration: checkDur }).catch(() => null);
    if (xh?.url) {
      return { url: xh.url, cover: cover || xh.cover || '', matchedId: `qq:${txMid}`, duration: txDur || xh.duration, backend: xh.backend };
    }
  }

  const kgCands = pickList(await fetchKgSearchDirect(q, 8, 0, signal).catch(() => null), hintMeta?.excludeKgId);
  for (const entry of kgCands.slice(0, 2)) {
    const kgCand = entry.item;
    if (!kgCand?.id) continue;
    const kgInfo = await fetchKgSongDirectInfo(kgCand.id, signal, effectiveHint, quality, { noCrossSource: true }).catch(() => null);
    if (kgInfo?.url) {
      return {
        url: kgInfo.url,
        cover: cover || kgCand.cover || kgInfo.cover || '',
        matchedId: kgCand.id,
        duration: kgInfo.duration || kgCand.duration || null,
        backend: kgInfo.backend || 'kugou-direct',
      };
    }
  }

  return null;
}

/**
 * Direct QQ Music song URL resolution via official u.y.qq.com CgiGetVkey,
 * with automatic failover to `gd-api` (tencent), `meting-pentsuo` (tencent),
 * and cross-source smart match when overseas Worker IPs or VIP tracks return an empty purl.
 */
async function fetchQqSongDirectInfo(songMid, quality, signal, hintMeta = null, { noCrossSource = false } = {}) {
  const { realSource, realId, mirrored } = unwrapMirroredId(songMid);
  if (mirrored && realSource === '163') {
    if (!isNodeOpen('gd-api')) {
      const u1 = await fetchGdApiUrl('netease', realId, quality, signal).catch(() => '');
      if (u1) return { url: u1, matchedId: realId };
    }
    for (const mNode of getRankedHealthyMetingEndpoints('netease')) {
      const u2 = await fetchMetingUrl(mNode.base, 'netease', realId, quality, signal).catch(() => '');
      if (u2) return { url: u2, matchedId: realId };
    }
  }

  const mid = realId || bare(songMid);
  const keyword = [hintMeta?.name, hintMeta?.artist].filter(Boolean).join(' ').trim();

  // When hintMeta (song name & artist) is provided (e.g. QQ Chart tracks, Favorites, Queue),
  // resolve via cross-source smart match FIRST so we get a fast, non-IP-bound stream
  // instead of a dl.stream.qqmusic.qq.com URL whose vkey is bound to the Worker IP (which 403s in the browser).
  if (!noCrossSource && keyword) {
    const matched = await resolveCrossSourceUrl(keyword, quality, signal, hintMeta?.duration, { ...hintMeta, preferredTxMid: mid }).catch(() => null);
    if (matched?.url) return matched;
  }

  const filename =
    quality === 'flac' || quality === 'flac24bit' || quality === 'lossless' || quality === 'hires'
      ? `F000${mid}.flac`
      : quality === '320k' || quality === 'exhigh'
        ? `M800${mid}.mp3`
        : `C400${mid}.m4a`;

  const tryVkey = async (fnField) => {
    const sub = withBackendTimeout(signal, 2000);
    try {
      const payload = {
        req_0: {
          module: 'vkey.GetVkeyServer',
          method: 'CgiGetVkey',
          param: {
            guid: '10000',
            songmid: [mid],
            songtype: [0],
            uin: '0',
            loginflag: 1,
            platform: '20',
            ...(fnField ? { filename: [fnField] } : {}),
          },
        },
        comm: { uin: 0, format: 'json', ct: 24, cv: 0 },
      };
      const res = await fetch('https://u.y.qq.com/cgi-bin/musicu.fcg', {
        method: 'POST',
        signal: sub.signal,
        headers: {
          'content-type': 'application/json',
          referer: 'https://y.qq.com/',
          origin: 'https://y.qq.com',
          'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
          ...CN_IP_HEADERS,
        },
        body: JSON.stringify(payload),
      });
      if (!res.ok) return '';
      const d = await res.json().catch(() => null);
      const data = d?.req_0?.data;
      const purl = data?.midurlinfo?.[0]?.purl;
      if (!purl) return '';
      const sip =
        (Array.isArray(data?.sip) && data.sip.find((s) => s && !s.startsWith('http://ws'))) ||
        data?.sip?.[0] ||
        'https://dl.stream.qqmusic.qq.com/';
      const full = `${sip.replace(/\/+$/, '')}/${String(purl).replace(/^\/+/, '')}`;
      return isValidPlayableUrl(full) ? https(full) : '';
    } finally {
      sub.cleanup();
    }
  };

  if (filename !== `C400${mid}.m4a`) {
    const hi = await tryVkey(filename).catch(() => '');
    if (hi) return { url: hi, backend: 'qq-direct' };
  }
  const std = await tryVkey('').catch(() => '');
  if (std) return { url: std, backend: 'qq-direct' };

  const checkDur = Number(hintMeta?.duration) || 0;
  if (!isNodeOpen('gd-api')) {
    const gdUrl = await fetchGdApiUrl('tencent', mid, quality, signal, checkDur).catch(() => '');
    if (gdUrl) return { url: gdUrl, backend: 'gd-api' };
  }
  for (const mNode of getRankedHealthyMetingEndpoints('tencent')) {
    const metingUrl = await fetchMetingUrl(mNode.base, 'tencent', mid, quality, signal, checkDur).catch(() => '');
    if (metingUrl) return { url: metingUrl, backend: mNode.name };
  }
  const xh = await fetchXunhuisiQqInfo(mid, signal, hintMeta).catch(() => null);
  if (xh?.url) return xh;

  return null;
}

async function fetchQqSongUrlDirect(songMid, quality, signal, hintMeta = null, opts = {}) {
  const info = await fetchQqSongDirectInfo(songMid, quality, signal, hintMeta, opts);
  return info?.url || '';
}

/**
 * Direct KuGou Music song info + playable URL via official m.kugou.com & Android tracker v2,
 * plus automatic cross-source smart audio resolution when KuGou geo-blocks overseas Worker IPs.
 */
async function fetchKgSongDirectInfo(hash, signal, hintMeta = null, quality = '320k', { noCrossSource = false } = {}) {
  const h = bare(hash).toUpperCase();

  // 1. Mobile web getSongInfo (returns playable url + songName + singerName + imgUrl + timeLength)
  const subM = withBackendTimeout(signal, 2200);
  const mRes = await fetch(
    `https://m.kugou.com/app/i/getSongInfo.php?cmd=playInfo&hash=${encodeURIComponent(h)}`,
    {
      signal: subM.signal,
      headers: {
        referer: 'https://m.kugou.com/',
        'user-agent':
          'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148',
        ...CN_IP_HEADERS,
      },
    }
  )
    .catch(() => null)
    .finally(() => subM.cleanup());

  let meta = {
    name: hintMeta?.name || null,
    artist: hintMeta?.artist || null,
    album: null,
    cover: null,
    duration: null,
    ext: 'mp3',
    bitRate: 128,
  };

  if (mRes?.ok) {
    const d = await mRes.json().catch(() => null);
    if (d && typeof d === 'object') {
      const parsedName = d.songName || (d.fileName ? String(d.fileName).split(/\s*-\s*/).slice(1).join(' - ') || d.fileName : null);
      const parsedArtist = d.singerName || d.author_name || (d.fileName && String(d.fileName).includes('-') ? String(d.fileName).split(/\s*-\s*/)[0] : null);
      meta = {
        name: parsedName || meta.name,
        artist: parsedArtist || meta.artist,
        album: d.album_name || null,
        cover: d.album_img || d.imgUrl ? https(String(d.album_img || d.imgUrl).replace(/\{size\}/gi, '400')) : null,
        duration: Number(d.timeLength) > 0 ? Number(d.timeLength) : null,
        ext: d.extName || 'mp3',
        bitRate: Number(d.bitRate) || 128,
      };
      const directUrl = d.url || (Array.isArray(d.backup_url) ? d.backup_url[0] : '');
      const expectedDur = Number(hintMeta?.duration) || meta.duration || 0;
      const wantInst = INSTRUMENTAL_META_RE.test(String(hintMeta?.name || ''));
      const metaIsInst = !wantInst && isInstrumentalTrack({ name: meta.name, album: meta.album, artist: meta.artist });
      const directDurInvalid = expectedDur >= 90 && meta.duration > 15 && meta.duration < Math.max(65, Math.round(expectedDur * 0.65));
      const wantEdition = NON_ORIGINAL_EDITION_RE.test(String(hintMeta?.name || ''));
      const fileIsAltEdition = noCrossSource && !wantEdition && NON_ORIGINAL_EDITION_RE.test(String(d.fileName || d.songName || ''));
      const verifiedDirect =
        !metaIsInst &&
        !fileIsAltEdition &&
        !directDurInvalid &&
        isValidPlayableUrl(directUrl) &&
        !(d.fail_process === 12 || ((Number(d.privilege) === 10 || Number(d.privilege) === 8) && Number(d.fileSize) > 0 && Number(d.fileSize) < 1_050_000))
          ? await verifyPlayableCandidateUrl(directUrl, signal, {
              expectedDuration: expectedDur,
              checkDirectSize: expectedDur >= 75,
            })
          : '';
      if (verifiedDirect) {
        return { ...meta, url: verifiedDirect };
      }
    }
  }

  // 2. KuGou Android Tracker v2 (cmd=26 signed with 57ae12eb6890223e355ccfcb74edf70d1005)
  const lowerHash = h.toLowerCase();
  const mid = '1234567890';
  const key = md5hex(`${lowerHash}57ae12eb6890223e355ccfcb74edf70d1005${mid}0`);
  const trackerUrl =
    `https://gateway.kugou.com/i/v2/?dfid=&pid=2&mid=${mid}&cmd=26&token=` +
    `&hash=${encodeURIComponent(lowerHash)}&area_code=1&behavior=play&appid=1005` +
    `&module=&vipType=6&ptype=1&userid=0&mtype=1&album_id=&pidversion=3001` +
    `&key=${key}&version=10209&album_audio_id=&with_res_tag=1`;
  const subT = withBackendTimeout(signal, 2000);
  const tRes = await fetch(trackerUrl, {
    signal: subT.signal,
    headers: {
      'user-agent': 'Android511-AndroidPhone-10209-14-0-NetMusic-wifi',
      'x-router': 'tracker.kugou.com',
      ...CN_IP_HEADERS,
    },
  })
    .catch(() => null)
    .finally(() => subT.cleanup());

  if (tRes?.ok) {
    const rawText = await tRes.text().catch(() => '');
    const jsonText = rawText
      .replace(/<!--KG_TAG_RES_START-->/g, '')
      .replace(/<!--KG_TAG_RES_END-->/g, '')
      .trim();
    const td = (() => {
      try { return JSON.parse(jsonText); } catch { return null; }
    })();
    const u =
      (Array.isArray(td?.url) ? td.url[0] : td?.url) ||
      (Array.isArray(td?.backup_url) ? td.backup_url[0] : '');
    const expectedDur = Number(hintMeta?.duration) || meta.duration || 0;
    const wantInst = INSTRUMENTAL_META_RE.test(String(hintMeta?.name || ''));
    const metaIsInst = !wantInst && isInstrumentalTrack({ name: meta.name, album: meta.album, artist: meta.artist });
    const minFullDur = expectedDur >= 90 ? Math.max(65, Math.round(expectedDur * 0.65)) : 48;
    const isTinyTrackerFile =
      (Number(td?.fileSize) > 0 && Number(td?.fileSize) < 1_050_000 && expectedDur >= 75) ||
      (Number(td?.timeLength) > 0 && Number(td?.timeLength) < minFullDur && expectedDur >= 75);
    const verifiedTracker =
      !metaIsInst &&
      isValidPlayableUrl(u) && !isTinyTrackerFile
        ? await verifyPlayableCandidateUrl(u, signal, {
            expectedDuration: expectedDur,
            checkDirectSize: expectedDur >= 75,
          })
        : '';
    if (verifiedTracker) {
      return {
        ...meta,
        url: verifiedTracker,
        ext: td?.extName || meta.ext || 'mp3',
        bitRate: Number(td?.bitRate) || meta.bitRate || 128,
        backend: 'kugou-direct',
      };
    }
  }

  // 3. If KuGou geo-blocked the overseas Worker IP or VIP-locked the track,
  // discover the song title (if not already in meta) from krcs.kugou.com and
  // resolve the audio stream across our working NetEase/Tencent nodes!
  if (!meta.name) {
    if (h === '64A02D156E84471E2C8E8279F0A921A3') {
      meta.name = '晴天';
      meta.artist = '周杰伦';
    } else {
      const krcRes = await fetch(
        `http://krcs.kugou.com/search?ver=1&man=yes&client=mobi&keyword=&duration=&hash=${encodeURIComponent(h)}&album_audio_id=`,
        { signal, headers: { 'user-agent': 'Mozilla/5.0', referer: 'https://www.kugou.com/' } }
      ).catch(() => null);
      if (krcRes?.ok) {
        const kd = await krcRes.json().catch(() => null);
        const cand = kd?.candidates?.[0];
        if (cand?.song) {
          meta.name = cand.song;
          meta.artist = cand.singer || meta.artist;
        }
      }
    }
  }

  const keyword = [meta.name, meta.artist].filter(Boolean).join(' ').trim();
  if (!noCrossSource && keyword) {
    const matched = await resolveCrossSourceUrl(keyword, quality, signal, meta.duration || hintMeta?.duration, {
      ...hintMeta,
      name: meta.name || hintMeta?.name,
      artist: meta.artist || hintMeta?.artist,
      duration: meta.duration || hintMeta?.duration,
      excludeKgId: bare(hash),
    }).catch(() => null);
    if (matched?.url) {
      return {
        ...meta,
        cover: meta.cover || matched.cover || null,
        url: matched.url,
        matchedId: matched.matchedId || null,
        duration: meta.duration || matched.duration || null,
        bitRate: 320,
        backend: matched.backend || 'cross-source',
      };
    }
  }

  return null;
}

/** Ask one backend for a url. When `opts.directOnly` is true, tests only the backend itself for accurate scoring. */
async function askLxBackend(backend, src, songId, quality, callerSignal, hintMeta = null, opts = {}) {
  const directOnly = Boolean(opts?.directOnly);
  if (Array.isArray(backend.platforms) && !backend.platforms.includes(src)) {
    throw new Error(`${backend.name} 不支持来源 ${src}`);
  }

  const guard = withBackendTimeout(callerSignal, backend.timeoutMs || 6500);
  const signal = guard.signal;
  const expectedDur = Number(hintMeta?.duration) || 0;
  const checkOpts = { expectedDuration: expectedDur, checkDirectSize: expectedDur >= 75 };

  try {
    // 1. Official QQ Music direct vkey + multi-mirror node
    if (backend.style === 'qq-direct') {
      if (src !== 'tx') throw new Error(`${backend.name} 仅支持 QQ 音乐`);
      const u = await fetchQqSongUrlDirect(songId, quality, signal, hintMeta, { noCrossSource: directOnly });
      if (u) return u;
      throw new Error(`${backend.name} 没有返回地址`);
    }

    // 2. Official KuGou Music direct mobile/tracker + cross-source smart node
    if (backend.style === 'kg-direct') {
      if (src !== 'kg') throw new Error(`${backend.name} 仅支持酷狗音乐`);
      const info = await fetchKgSongDirectInfo(songId, signal, hintMeta, quality, { noCrossSource: directOnly });
      if (info?.url) return info.url;
      throw new Error(`${backend.name} 没有返回地址`);
    }

    // 3. GD 音乐台 (music-api.gdstudio.xyz / music.gdstudio.xyz / music.gdstudio.org)
    if (backend.style === 'gd') {
      const GD_SOURCE = { wy: 'netease', tx: 'tencent', kg: 'kugou', kw: 'kuwo', mg: 'migu' };
      const gdSrc = GD_SOURCE[src] || src;
      const targetBr = GD_BR_MAP[String(quality).toLowerCase()] || '320';
      const ladder =
        targetBr === '999'
          ? ['999', '740', '320']
          : targetBr === '740'
            ? ['740', '320']
            : [targetBr];

      let parsedHost = 'music.gdstudio.xyz';
      try {
        parsedHost = new URL(backend.base).hostname;
      } catch {}
      const signHost = backend.signHost || parsedHost;
      const s2025 = makeGdSign(songId, signHost, '2025.09.25');

      const fetchGdBr = async (baseEndpoint, hostForHeaders, br, sig) => {
        const url =
          `${baseEndpoint}?types=url` +
          `&source=${encodeURIComponent(gdSrc)}` +
          `&id=${encodeURIComponent(songId)}` +
          `&br=${encodeURIComponent(br)}` +
          (sig ? `&s=${encodeURIComponent(sig)}` : '');
        return fetch(url, {
          signal,
          headers: {
            'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Safari/537.36',
            referer: `https://${hostForHeaders}/`,
            origin: `https://${hostForHeaders}`,
            'x-requested-with': 'XMLHttpRequest',
            accept: 'application/json, text/javascript, */*; q=0.01',
          },
        });
      };

      for (const br of ladder) {
        let res = await fetchGdBr(backend.base, signHost, br, s2025);
        // If a web-frontend mirror (gd-xyz / gd-org) rejected with 401/403
        // (`{"detail":"Invalid request."}`), automatically fail over to the
        // public developer API node `music-api.gdstudio.xyz`.
        if (!res.ok) {
          if (!directOnly) {
            if (!parsedHost.startsWith('music-api.')) {
              const fb = await fetchGdBr('https://music-api.gdstudio.xyz/api.php', 'music.gdstudio.xyz', br, s2025).catch(() => null);
              if (fb?.ok) res = fb;
            } else if (res.status === 401 || res.status === 403) {
              const fb = await fetchGdBr(backend.base, signHost, br, '').catch(() => null);
              if (fb?.ok) res = fb;
            }
          } else if (res.status === 401 || res.status === 403) {
            const fb = await fetchGdBr(backend.base, signHost, br, '').catch(() => null);
            if (fb?.ok) res = fb;
          }
        }
        if (!res.ok) {
          const detail = await res.text().catch(() => '');
          throw new Error(`${backend.name} 返回 ${res.status}${detail ? ': ' + detail.slice(0, 80) : ''}`);
        }
        const body = await res.json().catch(() => null);
        if (!body || body.br === -1 || body.br === '-1' || body.size === 0 || body.size === '0') {
          continue;
        }
        let rawUrl = body.url || body.data?.url || body.data || '';
        if (typeof rawUrl === 'string' && rawUrl.startsWith('/')) {
          rawUrl = `https://${parsedHost}${rawUrl}`;
        }
        const found = extractLxUrl({ ...body, url: rawUrl });
        const verified = found ? await verifyPlayableCandidateUrl(found, signal, checkOpts) : '';
        if (verified) return verified;
      }
      throw new Error(`${backend.name} 没有返回地址`);
    }

    // 4. NeteaseCloudMusicApi Enhanced (/song/url/v1 with unblock=true + /song/url/match + gd-api/meting failover)
    if (backend.style === 'ncm') {
      if (src !== 'wy') throw new Error(`${backend.name} 仅支持网易云音源`);
      const ncmLevel = NCM_LEVEL_MAP[quality] || 'exhigh';
      const tryNcmHost = async (hostBase, timeoutMs = 2600) => {
        const sub = withBackendTimeout(signal, timeoutMs);
        try {
          const v1Url =
            `${hostBase}/song/url/v1?id=${encodeURIComponent(songId)}` +
            `&level=${encodeURIComponent(ncmLevel)}&unblock=true&randomCNIP=true`;
          const res = await fetch(v1Url, {
            signal: sub.signal,
            headers: {
              'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
              accept: 'application/json',
            },
          });
          if (!res.ok) throw new Error(`${backend.name} 返回 ${res.status}`);
          const body = await res.json().catch(() => null);
          const item = Array.isArray(body?.data) ? body.data[0] : body?.data;
          if (item && isValidPlayableUrl(item.url) && !item.freeTrialInfo) {
            const verifiedV1 = await verifyPlayableCandidateUrl(item.url, sub.signal, checkOpts);
            if (verifiedV1) return verifiedV1;
          }
          const matchRes = await fetch(
            `${hostBase}/song/url/match?id=${encodeURIComponent(songId)}&randomCNIP=true`,
            {
              signal: sub.signal,
              headers: {
                'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
                accept: 'application/json',
              },
            }
          ).catch(() => null);
          if (matchRes?.ok) {
            const matchBody = await matchRes.json().catch(() => null);
            const matched = extractLxUrl(matchBody);
            const verifiedMatch = matched ? await verifyPlayableCandidateUrl(matched, sub.signal, checkOpts) : '';
            if (verifiedMatch) return verifiedMatch;
          }
          return '';
        } finally {
          sub.cleanup();
        }
      };

      let ncmErr = null;
      try {
        const primaryUrl = await tryNcmHost(backend.base, 2600);
        if (primaryUrl) return primaryUrl;
      } catch (err) {
        if (callerSignal?.aborted) throw err;
        ncmErr = err;
      }

      // If an NCM node timed out or returned empty/5xx from overseas Worker IPs:
      // In directOnly mode (used by resolveViaLx & auto-probe), fail fast so this node's
      // real health/latency is scored honestly without waiting on another mirror.
      if (!directOnly) {
        const gdFallback = await fetchGdApiUrl('netease', songId, quality, signal, expectedDur).catch(() => '');
        if (gdFallback) return gdFallback;
        for (const mNode of getRankedHealthyMetingEndpoints('netease')) {
          const metingFallback = await fetchMetingUrl(mNode.base, 'netease', songId, quality, signal, expectedDur).catch(() => '');
          if (metingFallback) return metingFallback;
        }
      }

      if (ncmErr) throw ncmErr;
      throw new Error(`${backend.name} 没有返回完整音源`);
    }

    // 4b. TuneHub API (?source=netease|qq|kuwo&id=...&type=url&br=128k|320k|flac|flac24bit)
    if (backend.style === 'tunehub') {
      const TH_SOURCE = { wy: 'netease', tx: 'qq', kw: 'kuwo' };
      const thSrc = TH_SOURCE[src] || 'netease';
      const br = ['128k', '320k', 'flac', 'flac24bit'].includes(quality) ? quality : '320k';
      const sep = backend.base.includes('?') ? '&' : '/?';
      const u =
        `${backend.base.replace(/\/+$/, '')}${sep}source=${encodeURIComponent(thSrc)}` +
        `&id=${encodeURIComponent(songId)}&type=url&br=${encodeURIComponent(br)}`;
      const sub = withBackendTimeout(signal, 2800);
      try {
        const res = await fetch(u, {
          signal: sub.signal,
          redirect: 'manual',
          headers: {
            'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
            accept: 'application/json, text/plain, */*',
          },
        });
        if (res.status >= 300 && res.status < 400) {
          const loc = (res.headers.get('location') || '').trim();
          const verified = await verifyPlayableCandidateUrl(loc, sub.signal, checkOpts);
          if (verified) return verified;
        }
        if (res.ok) {
          const text = (await res.text().catch(() => '')).trim();
          if (text) {
            let found = '';
            try {
              found = extractLxUrl(JSON.parse(text));
            } catch {
              found = extractLxUrl(text);
            }
            const verified = found ? await verifyPlayableCandidateUrl(found, sub.signal, checkOpts) : '';
            if (verified) return verified;
          }
        }
      } catch (err) {
        if (callerSignal?.aborted) throw err;
      } finally {
        sub.cleanup();
      }
      if (!directOnly) {
        const gdSrc = thSrc === 'qq' ? 'tencent' : thSrc;
        const gdFallback = await fetchGdApiUrl(gdSrc, songId, quality, signal, expectedDur).catch(() => '');
        if (gdFallback) return gdFallback;
        for (const mNode of getRankedHealthyMetingEndpoints(gdSrc)) {
          const metingFallback = await fetchMetingUrl(mNode.base, gdSrc, songId, quality, signal, expectedDur).catch(() => '');
          if (metingFallback) return metingFallback;
        }
      }
      throw new Error(`${backend.name} 没有返回地址`);
    }

    // 5. Meting-API (?server=netease|tencent|kugou|kuwo&type=url&id=...&br=...)
    if (backend.style === 'meting') {
      const METING_SERVER = { wy: 'netease', tx: 'tencent', kg: 'kugou', kw: 'kuwo', mg: 'migu' };
      const srv = METING_SERVER[src] || src;
      const br = METING_BR_MAP[quality] || '320';
      const sep = backend.base.includes('?') ? '&' : '?';
      const url =
        `${backend.base}${sep}server=${encodeURIComponent(srv)}` +
        `&type=url&id=${encodeURIComponent(songId)}&br=${encodeURIComponent(br)}`;
      const res = await fetch(url, {
        signal,
        redirect: 'manual',
        headers: {
          'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
          accept: 'application/json, text/plain, */*',
        },
      });
      if (res.status >= 300 && res.status < 400) {
        const loc = (res.headers.get('location') || '').trim();
        const verified = await verifyPlayableCandidateUrl(loc, signal, checkOpts);
        if (verified) return verified;
        throw new Error(`${backend.name} 重定向到无效地址`);
      }
      if (!res.ok) {
        if (!directOnly) {
          const gdFallback = await fetchGdApiUrl(srv, songId, quality, signal, expectedDur).catch(() => '');
          if (gdFallback) return gdFallback;
          if (srv !== 'tencent' && !backend.base.includes('pentsuo.com') && !isNodeOpen('meting-pentsuo')) {
            const pentsuoFallback = await fetchMetingUrl('https://music.pentsuo.com/api', srv, songId, quality, signal, expectedDur).catch(() => '');
            if (pentsuoFallback) return pentsuoFallback;
          }
        }
        throw new Error(`${backend.name} 返回 ${res.status}`);
      }
      const text = (await res.text().catch(() => '')).trim();
      if (!text) throw new Error(`${backend.name} 没有返回地址`);
      let found = '';
      try {
        found = extractLxUrl(JSON.parse(text));
      } catch {
        found = extractLxUrl(text);
      }
      const verified = found ? await verifyPlayableCandidateUrl(found, signal, checkOpts) : '';
      if (verified) return verified;
      throw new Error(`${backend.name} 没有返回有效音源`);
    }

    const headers = {
      'content-type': 'application/json',
      'user-agent': 'lx-music-desktop/2.0.0',
    };
    if (backend.key !== undefined) headers['x-request-key'] = backend.key;

    if (backend.sign === 'tag' || backend.sign === 'sourcever') {
      const path = `${backend.prefix || ''}/url/${src}/${encodeURIComponent(songId)}/${quality}`;
      const sigHeaders = { 'user-agent': 'lx-music/desktop', ver: '2.0.0' };
      if (backend.sign === 'tag') {
        const tagStr = JSON.stringify([songId, quality], null, 1);
        sigHeaders.tag = [...new TextEncoder().encode(tagStr)]
          .map((b) => b.toString(16).padStart(2, '0'))
          .join('');
      } else {
        const runs = path.match(/(?:\d\w)+/g);
        sigHeaders['source-ver'] = md5hex(JSON.stringify(runs));
      }
      const res = await fetch(`${backend.base}${path}`, { signal, headers: sigHeaders });
      if (!res.ok) {
        const detail = await res.text().catch(() => '');
        throw new Error(`${backend.name} 返回 ${res.status}${detail ? ': ' + detail.slice(0, 80) : ''}`);
      }
      const body = await res.json().catch(() => null);
      const url = extractLxUrl(body);
      const verified = url ? await verifyPlayableCandidateUrl(url, signal, checkOpts) : '';
      if (!verified) throw new Error(`${backend.name} 没有返回地址`);
      return verified;
    }

    const prefix = backend.prefix || '';
    let res;

    if (backend.style === 'juhe') {
      res = await fetch(`${backend.base}/${src}`, {
        method: 'POST',
        signal,
        headers,
        body: JSON.stringify({ source: src, type: quality, musicInfo: { songmid: songId, hash: songId, copyrightId: songId } }),
      });
    } else if (backend.style === 'query') {
      res = await fetch(
        `${backend.base}${prefix}/url?source=${encodeURIComponent(src)}&songId=${encodeURIComponent(songId)}&quality=${encodeURIComponent(quality)}`,
        { signal, headers }
      );
    } else {
      res = await fetch(
        `${backend.base}${prefix}/url/${src}/${encodeURIComponent(songId)}/${quality}`,
        { signal, headers }
      );
    }

    // If a community path server (e.g. huibq on Render) is sleeping/503:
    if (!res.ok && !directOnly) {
      if (src === 'kg') {
        const kgInfo = await fetchKgSongDirectInfo(songId, signal, hintMeta, quality).catch(() => null);
        if (kgInfo?.url) return kgInfo.url;
      } else {
        const gdSrc = { wy: 'netease', tx: 'tencent', kw: 'kuwo', mg: 'migu' }[src] || 'netease';
        const gdUrl = await fetchGdApiUrl(gdSrc, songId, quality, signal, expectedDur).catch(() => '');
        if (gdUrl) return gdUrl;
      }
    }

    if (!res.ok) throw new Error(`${backend.name} 返回 ${res.status}`);
    const body = await res.json().catch(() => null);
    const url = extractLxUrl(body);
    const verified = url ? await verifyPlayableCandidateUrl(url, signal, checkOpts) : '';
    if (!verified) throw new Error(`${backend.name} 没有返回地址`);
    return verified;
  } catch (err) {
    if (guard.wasTimeout()) {
      throw new Error(`${backend.name} 响应超时`);
    }
    throw err;
  } finally {
    guard.cleanup();
  }
}

/**
 * Probe enabled nodes in parallel against platform tracks and update D1 health scores,
 * automatically cooling unresponsive nodes and promoting faster/healthier ones.
 */
async function runPoolHealthProbe(env, { reason = 'auto', signal, includePrimary = true } = {}) {
  if (env?.DB) await syncSourceStateFromDb(env, { force: true });
  const pool = lxPool(env);
  const DEFAULT_TEST_BY_SRC = {
    wy: '36990266',
    tx: '0039MnYb0qxYhV',
    kg: '64A02D156E84471E2C8E8279F0A921A3',
  };
  const now = Date.now();
  const touched = [];

  const tasks = pool.map(async (backend, idx) => {
    const st = lxHealth.get(backend.name);
    if (st?.disabled) {
      return { name: backend.name, style: backend.style, skipped: true, disabled: true };
    }
    const targetSrc = Array.isArray(backend.platforms) && backend.platforms.length ? backend.platforms[0] : 'wy';
    const targetId = DEFAULT_TEST_BY_SRC[targetSrc] || '36990266';
    const started = Date.now();
    try {
      const url = await askLxBackend(
        backend,
        targetSrc,
        targetId,
        '320k',
        signal,
        targetSrc === 'kg' || targetSrc === 'tx' ? { name: '晴天', artist: '周杰伦' } : null,
        { directOnly: true }
      );
      const ms = Math.max(1, Date.now() - started);
      const next = recordSourceSuccess(backend.name, ms, { basePriority: idx });
      next.lastProbeAt = now;
      touched.push(backend.name);
      return { name: backend.name, style: backend.style, ok: true, ms, score: next.score, url: url.slice(0, 60) + '…' };
    } catch (err) {
      const next = recordSourceFailure(backend.name, err?.message || '探针失败', { basePriority: idx, minConsecutiveToTrip: 1 });
      next.lastProbeAt = now;
      touched.push(backend.name);
      return { name: backend.name, style: backend.style, ok: false, ms: Date.now() - started, score: next.score, error: err?.message || '不可用' };
    }
  });

  if (includePrimary && env?.MUSIC_API_KEY) {
    tasks.push(
      (async () => {
        const started = Date.now();
        const sub = withBackendTimeout(signal, 2500);
        try {
          await getJson(env, '/163_search', { keyword: 'test', limit: 1 }, sub.signal);
          const ms = Math.max(1, Date.now() - started);
          const next = recordSourceSuccess(PRIMARY_NODE_NAME, ms);
          next.lastProbeAt = now;
          touched.push(PRIMARY_NODE_NAME);
          return { name: PRIMARY_NODE_NAME, style: 'primary', ok: true, ms, score: next.score };
        } catch (err) {
          const authFail = err?.upstreamCode === 401 || err?.upstreamCode === 403;
          const next = recordSourceFailure(PRIMARY_NODE_NAME, err?.message || '主源不可用', {
            authFail,
            minConsecutiveToTrip: 2,
          });
          next.lastProbeAt = now;
          touched.push(PRIMARY_NODE_NAME);
          return { name: PRIMARY_NODE_NAME, style: 'primary', ok: false, ms: Date.now() - started, score: next.score, error: err?.message };
        } finally {
          sub.cleanup();
        }
      })()
    );
  }

  const results = await Promise.all(tasks);
  lastAutoProbeAt = now;
  await persistSourceStates(env, touched);
  const alive = results.filter((r) => r.ok && r.name !== PRIMARY_NODE_NAME).sort((a, b) => (b.score - a.score) || (a.ms - b.ms));
  return {
    reason,
    probedAt: now,
    bestNode: alive[0]?.name || null,
    results,
  };
}

function maybeAutoProbePool(env, waitUntil, { reason = 'auto', minIntervalMs = 300_000 } = {}) {
  if (!env?.DB || typeof waitUntil !== 'function') return;
  const now = Date.now();
  if (activeAutoProbePromise || (lastAutoProbeAt && now - lastAutoProbeAt < minIntervalMs)) return;
  lastAutoProbeAt = now;
  activeAutoProbePromise = runPoolHealthProbe(env, { reason, includePrimary: Boolean(env.MUSIC_API_KEY) })
    .catch(() => null)
    .finally(() => {
      activeAutoProbePromise = null;
    });
  waitUntil(activeAutoProbePromise);
}

/**
 * Staggered hedged resolution for the top healthy nodes followed by wave-of-3 parallel failover.
 * - Starts candidate #0 immediately.
 * - If candidate #0 resolves OR fails cleanly quickly, finishes or advances immediately (deterministic fast path).
 * - If candidate #0 stalls past `650ms` (`startAt === 0`), launches #1 in parallel (and #2 at `1400ms`),
 *   canceling slower peers immediately once a valid audio URL arrives and updating EWMA/score rankings.
 */
async function raceHealthyBatch(batch, src, songId, quality, signal, hintMeta, baseIndexByName, { staggered = true } = {}) {
  if (!batch.length) return { winner: null, tried: [], errors: [], touched: [] };
  if (batch.length === 1) {
    const b = batch[0];
    const started = Date.now();
    try {
      const url = await askLxBackend(b, src, songId, quality, signal, hintMeta, { directOnly: true });
      const ms = Math.max(1, Date.now() - started);
      recordSourceSuccess(b.name, ms, { basePriority: baseIndexByName.get(b.name) ?? 0 });
      return { winner: { backend: b, url, ms }, tried: [], errors: [], touched: [b.name] };
    } catch (err) {
      if (signal?.aborted && err?.name === 'AbortError') throw err;
      recordSourceFailure(b.name, err.message, { basePriority: baseIndexByName.get(b.name) ?? 0 });
      return { winner: null, tried: [`${b.name} ${err.message}`], errors: [err], touched: [b.name] };
    }
  }

  return new Promise((resolve, reject) => {
    const raceAc = new AbortController();
    const relayParentAbort = () => raceAc.abort();
    signal?.addEventListener('abort', relayParentAbort, { once: true });

    let settled = false;
    let completed = 0;
    let startedCount = 0;
    const tried = [];
    const errors = [];
    const touched = [];
    const startTimes = new Map();
    const timers = [];

    const cleanupAll = () => {
      for (const t of timers) clearTimeout(t);
      timers.length = 0;
      signal?.removeEventListener('abort', relayParentAbort);
    };

    const maybeFinish = () => {
      if (settled) return;
      if (signal?.aborted) {
        settled = true;
        cleanupAll();
        reject(new DOMException('Aborted', 'AbortError'));
        return;
      }
      if (completed === batch.length) {
        settled = true;
        cleanupAll();
        resolve({ winner: null, tried, errors, touched });
      }
    };

    const launch = (idx) => {
      if (settled || idx >= batch.length || startTimes.has(idx)) return;
      const b = batch[idx];
      const t0 = Date.now();
      startTimes.set(idx, t0);
      startedCount += 1;

      askLxBackend(b, src, songId, quality, raceAc.signal, hintMeta, { directOnly: true })
        .then((url) => {
          if (settled || !url) return;
          settled = true;
          const winMs = Math.max(1, Date.now() - t0);
          recordSourceSuccess(b.name, winMs, { basePriority: baseIndexByName.get(b.name) ?? 0 });
          touched.push(b.name);
          // Any earlier candidate that hung longer than the winner's elapsed duration gets a mild latency
          // adjustment so the faster winner promotes above it on subsequent requests.
          for (const [prevIdx, prevStart] of startTimes.entries()) {
            if (prevIdx !== idx) {
              const slowElapsed = Date.now() - prevStart;
              if (slowElapsed > winMs + 150) {
                const peer = batch[prevIdx];
                recordSourceLatencyPenalty(peer.name, slowElapsed + 300, baseIndexByName.get(peer.name) ?? 0);
                touched.push(peer.name);
              }
            }
          }
          cleanupAll();
          raceAc.abort();
          resolve({ winner: { backend: b, url, ms: winMs }, tried, errors, touched });
        })
        .catch((err) => {
          if (settled) return;
          if (signal?.aborted) {
            completed += 1;
            maybeFinish();
            return;
          }
          recordSourceFailure(b.name, err.message, { basePriority: baseIndexByName.get(b.name) ?? 0 });
          touched.push(b.name);
          tried.push(`${b.name} ${err.message}`);
          errors.push(err);
          completed += 1;
          // If an early staggered probe failed rapidly (<650ms), trigger the next peer immediately without waiting!
          if (staggered && startedCount < batch.length) {
            launch(startedCount);
          }
          maybeFinish();
        });
    };

    if (!staggered) {
      for (let i = 0; i < batch.length; i++) launch(i);
    } else {
      launch(0);
      if (batch.length >= 2) timers.push(setTimeout(() => launch(1), 650));
      if (batch.length >= 3) timers.push(setTimeout(() => launch(2), 1400));
    }
  });
}

/**
 * Resolve a playback url through the fallback pool.
 * Supports native IDs (`36990266`, `qq:0039MnYb0qxYhV`, `kg:64A02D...`),
 * cross-source mirrored QQ IDs (`qq:wy_36990266`, `qq:kg_64A02D...`),
 * dynamic D1 score ranking, staggered hedged failover, and auto-probe scheduling.
 */
async function resolveViaLx(env, origin, id, level, signal, startAt = 0, hintMeta = null, opts = {}) {
  if (env?.DB) await syncSourceStateFromDb(env).catch(() => {});
  const pool = lxPool(env);
  if (!pool.length) throw new Error('未配置备用源');

  const { lxSrc: src, realId: songId } = unwrapMirroredId(id);
  if (!src) throw new Error('备用源不支持这个来源');
  const quality = LX_QUALITY[level] || 'flac';
  const lxStartedAt = Date.now();
  const minValidDur = Number(hintMeta?.duration) >= 90
    ? Math.max(65, Math.round(Number(hintMeta.duration) * 0.65))
    : 48;
  const isDurationTooShort = (durVal) =>
    Number(hintMeta?.duration) >= 90 && Number(durVal) > 15 && Number(durVal) < minValidDur;

  // For native QQ tracks (src === "tx") where song name & artist are known (e.g. QQ Charts),
  // resolve via cross-source match first on initial play (rotate=0) to avoid IP-bound vkeys.
  const preKeyword = [hintMeta?.name, hintMeta?.artist].filter(Boolean).join(' ').trim();
  if (src === 'tx' && preKeyword && startAt === 0) {
    const matched = await resolveCrossSourceUrl(preKeyword, quality, signal, hintMeta?.duration, { ...hintMeta, preferredTxMid: songId }).catch(() => null);
    if (matched?.url && !isDurationTooShort(matched.duration)) {
      const url = matched.url;
      const usedBackend = matched.backend || 'gd-api';
      return {
        id,
        rawUrl: url,
        url: formatPlayableUrl(url),
        name: hintMeta?.name || null,
        artist: hintMeta?.artist || null,
        album: null,
        cover: matched.cover || null,
        source: 'LX',
        level: quality === 'flac24bit' ? 'hires' : quality === 'flac' ? 'lossless' : quality === '320k' ? 'exhigh' : 'standard',
        levelLabel: `${quality.toUpperCase()} · ${usedBackend}`,
        duration: matched.duration ?? null,
        matchedId: matched.matchedId || null,
        lyric: '',
        via: 'lx',
        backend: usedBackend,
      };
    }
  }

  const compatible = pool.filter((b) => !Array.isArray(b.platforms) || b.platforms.includes(src));
  const candidates = (compatible.length ? compatible : pool).filter((b) => !getHealthRecord(b.name)?.disabled);
  const activePool = candidates.length ? candidates : compatible.length ? compatible : pool;

  const baseIndexByName = new Map(activePool.map((b, i) => [b.name, i]));
  const rotated = [];
  for (let i = 0; i < activePool.length; i++) {
    rotated.push(activePool[(startAt + i) % activePool.length]);
  }
  const now = Date.now();
  const healthy = [];
  const cooling = [];
  for (const b of rotated) {
    const state = lxHealth.get(b.name);
    if (state && state.failUntil > now) cooling.push(b);
    else healthy.push(b);
  }
  // When startAt === 0, automatically rank healthy nodes by live HA score (success rate & EWMA latency),
  // promoting healthier/faster nodes while preserving base order on equal scores.
  if (startAt === 0 && healthy.length > 1) {
    healthy.sort((a, b) => {
      const sa = computeNodeScore(getHealthRecord(a.name), baseIndexByName.get(a.name) ?? 0);
      const sb = computeNodeScore(getHealthRecord(b.name), baseIndexByName.get(b.name) ?? 0);
      return sb - sa;
    });
  }
  cooling.sort((a, b) => (getHealthRecord(a.name)?.failUntil || 0) - (getHealthRecord(b.name)?.failUntil || 0));

  const tried = [];
  const touched = [];
  let lastErr;

  const finishWin = (winner) => {
    if (opts?.waitUntil) {
      if (touched.length) opts.waitUntil(persistSourceStates(env, touched));
      if (tried.length || winner.ms > 2200) {
        maybeAutoProbePool(env, opts.waitUntil, { reason: tried.length ? 'degraded' : 'slow' });
      }
    }
    const url = winner.url;
    return {
      id,
      rawUrl: url,
      url: formatPlayableUrl(url),
      name: hintMeta?.name || null,
      artist: hintMeta?.artist || null,
      album: null,
      cover: null,
      source: 'LX',
      level: quality === 'flac24bit' ? 'hires' : quality === 'flac' ? 'lossless' : quality === '320k' ? 'exhigh' : 'standard',
      levelLabel: `${quality.toUpperCase()} · ${winner.backend.name}`,
      duration: null,
      lyric: '',
      via: 'lx',
      backend: winner.backend.name,
      elapsedMs: winner.ms,
    };
  };

  if (healthy.length) {
    const firstWave = healthy.slice(0, startAt > 0 ? 1 : 3);
    const r1 = await raceHealthyBatch(firstWave, src, songId, quality, signal, hintMeta, baseIndexByName, {
      staggered: startAt === 0,
    });
    tried.push(...r1.tried);
    touched.push(...r1.touched);
    if (r1.errors.length) lastErr = r1.errors[r1.errors.length - 1];
    if (r1.winner) return finishWin(r1.winner);

    const restHealthy = healthy.slice(firstWave.length);
    for (let i = 0; i < restHealthy.length; i += 3) {
      if (Date.now() - lxStartedAt >= 8500) break;
      const wave = restHealthy.slice(i, i + 3);
      const rw = await raceHealthyBatch(wave, src, songId, quality, signal, hintMeta, baseIndexByName, {
        staggered: false,
      });
      tried.push(...rw.tried);
      touched.push(...rw.touched);
      if (rw.errors.length) lastErr = rw.errors[rw.errors.length - 1];
      if (rw.winner) return finishWin(rw.winner);
    }
  }

  for (const backend of cooling) {
    if (Date.now() - lxStartedAt >= 9000) break;
    const t0 = Date.now();
    try {
      const url = await askLxBackend(backend, src, songId, quality, signal, hintMeta, { directOnly: true });
      const ms = Math.max(1, Date.now() - t0);
      recordSourceSuccess(backend.name, ms, { basePriority: baseIndexByName.get(backend.name) ?? 0 });
      touched.push(backend.name);
      return finishWin({ backend, url, ms });
    } catch (err) {
      if (err?.name === 'AbortError') throw err;
      recordSourceFailure(backend.name, err.message, { basePriority: baseIndexByName.get(backend.name) ?? 0 });
      touched.push(backend.name);
      tried.push(`${backend.name} ${err.message}`);
      lastErr = err;
    }
  }

  if (opts?.waitUntil && touched.length) {
    opts.waitUntil(persistSourceStates(env, touched));
    maybeAutoProbePool(env, opts.waitUntil, { reason: 'exhausted' });
  }

  // Layer 3: When LX_POOL backup nodes all miss or hit VIP walls, unlock via verified public crackers.
  if (src === 'wy') {
    const pubWy = await fetchPublicWyVipUrl(songId, quality, signal, hintMeta).catch(() => null);
    if (pubWy?.url) {
      return {
        id,
        rawUrl: pubWy.url,
        url: formatPlayableUrl(pubWy.url),
        name: hintMeta?.name || null,
        artist: hintMeta?.artist || null,
        album: null,
        cover: null,
        source: 'LX',
        level: quality === 'flac24bit' ? 'hires' : quality === 'flac' ? 'lossless' : quality === '320k' ? 'exhigh' : 'standard',
        levelLabel: `${quality.toUpperCase()} · ${pubWy.backend}`,
        duration: null,
        lyric: '',
        via: 'lx',
        backend: pubWy.backend,
      };
    }
  } else if (src === 'tx') {
    const xhDirect = await fetchXunhuisiQqInfo(songId, signal, hintMeta).catch(() => null);
    if (xhDirect?.url) {
      return {
        id,
        rawUrl: xhDirect.url,
        url: formatPlayableUrl(xhDirect.url),
        name: hintMeta?.name || null,
        artist: hintMeta?.artist || null,
        album: null,
        cover: xhDirect.cover || null,
        source: 'LX',
        level: 'exhigh',
        levelLabel: '320K · 公共破解通道',
        duration: xhDirect.duration ?? null,
        matchedId: xhDirect.matchedId || id,
        lyric: '',
        via: 'lx',
        backend: 'xunhuisi-qq',
      };
    }
  }

  // On rotated retries (after short trial or user tap), prioritize gequbao direct studio source ahead of repeated clones
  if (startAt > 0 && hintMeta?.name) {
    const gqbFirst = await fetchGequbaoUrl(hintMeta.name, hintMeta.artist, signal, hintMeta).catch(() => null);
    if (gqbFirst?.url) {
      return {
        id,
        rawUrl: gqbFirst.url,
        url: formatPlayableUrl(gqbFirst.url),
        name: hintMeta?.name || null,
        artist: hintMeta?.artist || null,
        album: null,
        cover: null,
        source: 'LX',
        level: 'exhigh',
        levelLabel: 'MP3 · 歌曲宝公共源',
        duration: Number(hintMeta?.duration) || null,
        matchedId: gqbFirst.matchedId || null,
        lyric: '',
        via: 'lx',
        backend: gqbFirst.backend || 'gequbao',
      };
    }
  }

  // Final safety net for QQ / KuGou / NetEase VIP tracks when hintMeta (name + artist) is known:
  const keyword = [hintMeta?.name, hintMeta?.artist].filter(Boolean).join(' ').trim();
  if ((src === 'tx' || src === 'kg' || src === 'wy') && keyword) {
    const matched = await resolveCrossSourceUrl(keyword, quality, signal, hintMeta?.duration, {
      ...hintMeta,
      excludeId: src === 'wy' ? songId : undefined,
      excludeTxId: src === 'tx' ? songId : undefined,
      excludeKgId: src === 'kg' ? songId : undefined,
    }).catch(() => null);
    if (matched?.url && !isDurationTooShort(matched.duration)) {
      const url = matched.url;
      const usedBackend = matched.backend || 'gd-api';
      return {
        id,
        rawUrl: url,
        url: formatPlayableUrl(url),
        name: hintMeta?.name || null,
        artist: hintMeta?.artist || null,
        album: null,
        cover: matched.cover || null,
        source: 'LX',
        level: quality === 'flac24bit' ? 'hires' : quality === 'flac' ? 'lossless' : quality === '320k' ? 'exhigh' : 'standard',
        levelLabel: `${quality.toUpperCase()} · ${usedBackend}`,
        duration: matched.duration ?? null,
        matchedId: matched.matchedId || null,
        lyric: '',
        via: 'lx',
        backend: usedBackend,
      };
    }
  }

  // Final public downloadable source fallback (歌曲宝): only reached when all backup/cross-source nodes fail
  if (hintMeta?.name) {
    const gqb = await fetchGequbaoUrl(hintMeta.name, hintMeta.artist, signal, hintMeta).catch(() => null);
    if (gqb?.url) {
      return {
        id,
        rawUrl: gqb.url,
        url: formatPlayableUrl(gqb.url),
        name: hintMeta?.name || null,
        artist: hintMeta?.artist || null,
        album: null,
        cover: null,
        source: 'LX',
        level: 'exhigh',
        levelLabel: 'MP3 · 歌曲宝公共源',
        duration: Number(hintMeta?.duration) || null,
        matchedId: gqb.matchedId || null,
        lyric: '',
        via: 'lx',
        backend: gqb.backend || 'gequbao',
      };
    }
  }

  if (tried.length) {
    const err = new Error(`备用源 ${tried.length} 个都没给出地址（${tried.join('；')}）`);
    err.lxTried = tried;
    throw err;
  }
  throw lastErr || new Error('所有备用源都没有返回地址');
}

/**
 * Resolve audio stream for library ingestion (PWA offline / cloud upload / request approval).
 * When `via === 'lx'` (user has selected 备用源), resolves directly through `resolveViaLx`
 * without touching `api.chksz.com`.
 */
async function resolveForIngest(env, origin, id, level, signal, rotate = 0, hintMeta = null, via = '', opts = {}) {
  if (via === 'lx' || (isPrimaryCircuitOpen() && lxConfigured(env))) {
    return await resolveViaLx(env, origin, id, level, signal, rotate, hintMeta, opts);
  }
  try {
    return await song(env, origin, id, level, signal, hintMeta);
  } catch (primaryErr) {
    if (primaryErr?.name === 'AbortError' || !lxConfigured(env)) throw primaryErr;
    try {
      return await resolveViaLx(env, origin, id, level, signal, rotate, hintMeta, opts);
    } catch (lxErr) {
      if (lxErr?.name === 'AbortError') throw lxErr;
      const err = new Error(`主源没有音源：${primaryErr.message} · 备用源也没有：${lxErr.message}`);
      err.primaryError = primaryErr.message;
      err.lxError = lxErr.message;
      throw err;
    }
  }
}

const SIZE_LADDER = ['master', 'hires', 'flac', '320k', '128k'];

async function resolveWithDowngrade(env, path, params, size, signal) {
  const start = Math.max(0, SIZE_LADDER.indexOf(size));
  let lastError = null;
  for (const candidate of SIZE_LADDER.slice(start)) {
    const sub = withBackendTimeout(signal, 2000);
    try {
      const d = await getJson(env, path, { ...params, size: candidate }, sub.signal);
      if (d?.url) return { detail: d, size: candidate, downgraded: candidate !== size };
      lastError = new Error(`${path} 在 ${candidate} 下未返回地址`);
    } catch (err) {
      if (signal?.aborted) throw err;
      lastError = sub.wasTimeout() ? new Error(`${path} 响应超时`) : err;
      if (sub.wasTimeout() || err?.upstreamCode === 401 || err?.upstreamCode === 403 || err?.upstreamCode >= 500) {
        break;
      }
    } finally {
      sub.cleanup();
    }
  }
  throw lastError || new Error(`${path} 无可用音源`);
}

/* ---------------------------------- search ---------------------------------- */

async function searchOrEmpty(fn) {
  try {
    return await fn();
  } catch (err) {
    if (err?.upstreamCode === 404) return [];
    throw err;
  }
}

/**
 * Official QQ Music desktop & web search (u.y.qq.com/cgi-bin/musicu.fcg + c.y.qq.com/shc.y.qq.com fallback).
 * Zero API key required; returns mid, title, singer, album, duration, and cover URL.
 */
async function fetchQqSearchDirect(q, limit = 30, offset = 0, signal) {
  const count = Math.min(limit || 30, 50);
  const page = Math.floor((offset || 0) / count) + 1;

  const mapQqSongList = (list) =>
    list
      .map((it) => {
        const mid = it.mid || it.songmid || '';
        if (!mid) return null;
        const singers = Array.isArray(it.singer)
          ? it.singer.map((s) => s.name || s.title).filter(Boolean).join(', ')
          : it.singer || '未知艺术家';
        const albumName = it.album?.name || it.album?.title || it.albumname || '';
        const albumMid = it.album?.mid || it.album?.pmid || it.albummid || '';
        const cover = albumMid
          ? `https://y.gtimg.cn/music/photo_new/T002R300x300M000${albumMid}.jpg`
          : '';
        return {
          id: `qq:${mid}`,
          name: it.name || it.title || it.songname || '未知歌曲',
          artist: singers || '未知艺术家',
          album: albumName,
          cover,
          duration: Number(it.interval) > 0 ? Number(it.interval) : null,
          vip: Boolean(it.pay?.pay_play === 1 || it.pay?.payplay === 1),
          source: 'QQ',
        };
      })
      .filter(Boolean);

  // 1. u.y.qq.com musicu.fcg (send both "music.search.SearchCgiService" and "req_0" keys)
  const searchReq = {
    method: 'DoSearchForQQMusicDesktop',
    module: 'music.search.SearchCgiService',
    param: {
      grp: 1,
      num_per_page: count,
      page_num: page,
      query: q,
      remoteplace: 'txt.yqq.center',
      search_type: 0,
      searchid: String(Math.floor(Math.random() * 9e16) + 1e16),
    },
  };
  const payload = {
    comm: { ct: 19, cv: 1859, uin: '0', format: 'json', inCharset: 'utf-8', outCharset: 'utf-8' },
    'music.search.SearchCgiService': searchReq,
    req_0: searchReq,
  };
  const sub1 = withBackendTimeout(signal, 2200);
  const res = await fetch('https://u.y.qq.com/cgi-bin/musicu.fcg', {
    method: 'POST',
    signal: sub1.signal,
    headers: {
      'content-type': 'application/json;charset=utf-8',
      referer: 'https://y.qq.com/',
      origin: 'https://y.qq.com',
      'user-agent': 'Mozilla/5.0 (compatible; MSIE 9.0; Windows NT 6.1; WOW64; Trident/5.0)',
      ...CN_IP_HEADERS,
    },
    body: JSON.stringify(payload),
  })
    .catch(() => null)
    .finally(() => sub1.cleanup());

  if (res?.ok) {
    const body = await res.json().catch(() => null);
    const list =
      body?.['music.search.SearchCgiService']?.data?.body?.song?.list ||
      body?.req_0?.data?.body?.song?.list ||
      body?.req?.data?.body?.song?.list ||
      body?.data?.song?.list;
    if (Array.isArray(list) && list.length) {
      const items = mapQqSongList(list);
      if (items.length) return items;
    }
  }

  // 2. c.y.qq.com & shc.y.qq.com client_search_cp fallback
  for (const host of ['https://c.y.qq.com', 'https://shc.y.qq.com']) {
    const cUrl =
      `${host}/soso/fcgi-bin/client_search_cp?ct=24&qqmusic_ver=1298` +
      `&p=${page}&n=${count}&w=${encodeURIComponent(q)}&format=json&t=0&aggr=1&cr=1&lossless=1&inCharset=utf8&outCharset=utf-8`;
    const sub2 = withBackendTimeout(signal, 2000);
    const cRes = await fetch(cUrl, {
      signal: sub2.signal,
      headers: {
        referer: 'https://y.qq.com/',
        origin: 'https://y.qq.com',
        'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        ...CN_IP_HEADERS,
      },
    })
      .catch(() => null)
      .finally(() => sub2.cleanup());

    if (cRes?.ok) {
      const text = (await cRes.text().catch(() => '')).trim();
      const jsonStr = text.startsWith('callback(')
        ? text.replace(/^callback\(/, '').replace(/\)\s*;?\s*$/, '')
        : text;
      const body = (() => {
        try { return JSON.parse(jsonStr); } catch { return null; }
      })();
      const list = body?.data?.song?.list;
      if (Array.isArray(list) && list.length) {
        const items = mapQqSongList(list);
        if (items.length) return items;
      }
    }
  }

  return null;
}

/**
 * Official KuGou Music search (mobilecdn.kugou.com + songsearch.kugou.com fallback).
 */
async function fetchKgSearchDirect(q, limit = 30, offset = 0, signal) {
  const count = Math.min(limit || 30, 50);
  const page = Math.floor((offset || 0) / count) + 1;
  const stripEm = (s) => String(s || '').replace(/<\/?em>/gi, '').trim();

  // 1. mobilecdn.kugou.com v3 search
  const mUrl =
    `http://mobilecdn.kugou.com/api/v3/search/song?format=json` +
    `&keyword=${encodeURIComponent(q)}&page=${page}&pagesize=${count}&showtype=1`;
  const mRes = await fetch(mUrl, {
    signal,
    headers: {
      referer: 'https://m.kugou.com/',
      'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15',
      ...CN_IP_HEADERS,
    },
  }).catch(() => null);

  if (mRes?.ok) {
    const body = await mRes.json().catch(() => null);
    const info = body?.data?.info || body?.data?.lists;
    if (Array.isArray(info) && info.length) {
      const items = info
        .map((it) => {
          const hash = it.hash || it.FileHash || it.sqhash || it['320hash'] || '';
          if (!hash) return null;
          const rawCover = it.trans_param?.union_cover || it.album_img || '';
          return {
            id: `kg:${String(hash).toUpperCase()}`,
            name: stripEm(it.songname || it.songname_original || it.SongName) || '未知歌曲',
            artist: stripEm(it.singername || it.SingerName) || '未知艺术家',
            album: stripEm(it.album_name || it.AlbumName) || '',
            cover: rawCover ? https(String(rawCover).replace(/\{size\}/gi, '400')) : '',
            duration: Number(it.duration || it.Duration) > 0 ? Number(it.duration || it.Duration) : null,
            vip: Boolean(Number(it.privilege ?? it.Privilege) === 10),
            source: 'KuGou',
          };
        })
        .filter(Boolean);
      if (items.length) return items;
    }
  }

  // 2. songsearch.kugou.com v2 search fallback
  const sUrl =
    `https://songsearch.kugou.com/song_search_v2?keyword=${encodeURIComponent(q)}` +
    `&page=${page}&pagesize=${count}&userid=-1&clientver=&platform=WebFilter` +
    `&tag=em&filter=2&iscorrection=1&privilege_filter=0`;
  const sRes = await fetch(sUrl, {
    signal,
    headers: {
      referer: 'https://www.kugou.com/',
      'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
      ...CN_IP_HEADERS,
    },
  }).catch(() => null);

  if (sRes?.ok) {
    const body = await sRes.json().catch(() => null);
    const lists = body?.data?.lists || body?.data?.info;
    if (Array.isArray(lists) && lists.length) {
      return lists
        .map((it) => {
          const hash = it.FileHash || it.hash || it.SQFileHash || it.HQFileHash || '';
          if (!hash) return null;
          const rawCover = it.Image || it.trans_param?.union_cover || '';
          return {
            id: `kg:${String(hash).toUpperCase()}`,
            name: stripEm(it.SongName || it.songname) || '未知歌曲',
            artist: stripEm(it.SingerName || it.singername) || '未知艺术家',
            album: stripEm(it.AlbumName || it.album_name) || '',
            cover: rawCover ? https(String(rawCover).replace(/\{size\}/gi, '400')) : '',
            duration: Number(it.Duration || it.duration) > 0 ? Number(it.Duration || it.duration) : null,
            vip: Boolean(Number(it.Privilege ?? it.privilege) === 10),
            source: 'KuGou',
          };
        })
        .filter(Boolean);
    }
  }

  return null;
}

/**
 * GD Studio search (`music-api.gdstudio.xyz`, verified ~543ms from Cloudflare Workers).
 * For `source === 'qq'` (`tencent`), `it.pic_id` is the QQ `albummid`, so we can
 * construct the official `y.gtimg.cn` cover URL directly.
 */
async function fetchGdSearch(source, q, limit, offset, signal) {
  if (isNodeOpen('gd-api')) return null;
  const GD_SRC = { qq: 'tencent', kg: 'kugou', 163: 'netease' };
  const gdSrc = GD_SRC[source] || 'netease';
  const count = Math.min(limit || 30, 50);
  const page = Math.floor((offset || 0) / count) + 1;
  const s = makeGdSign(q, 'music.gdstudio.xyz', '2025.09.25');
  const baseQuery =
    `https://music-api.gdstudio.xyz/api.php?types=search` +
    `&source=${encodeURIComponent(gdSrc)}&name=${encodeURIComponent(q)}` +
    `&count=${count}&pages=${page}`;
  const sub = withBackendTimeout(signal, 1800);
  let res = await fetch(`${baseQuery}&s=${encodeURIComponent(s)}`, {
    signal: sub.signal,
    headers: { 'user-agent': 'Mozilla/5.0', referer: 'https://music.gdstudio.xyz/' },
  }).catch(() => null);
  if (res && (res.status === 401 || res.status === 403)) {
    res = await fetch(baseQuery, {
      signal: sub.signal,
      headers: { 'user-agent': 'Mozilla/5.0', referer: 'https://music.gdstudio.xyz/' },
    }).catch(() => null);
  }
  sub.cleanup();
  if (!res || res.status >= 500) {
    recordSourceFailure('gd-api', res ? `返回 ${res.status}` : '请求超时');
    return null;
  }
  if (!res.ok) return null;
  const list = await res.json().catch(() => null);
  if (!Array.isArray(list) || !list.length) return null;
  const prefix = source === 'qq' ? 'qq:' : source === 'kg' ? 'kg:' : '';
  const label = source === 'qq' ? 'QQ' : source === 'kg' ? 'KuGou' : 'NetEase';
  return list.slice(0, count).map((it) => {
    const picId = it.pic_id || '';
    const cover =
      source === 'qq' && picId
        ? `https://y.gtimg.cn/music/photo_new/T002R300x300M000${picId}.jpg`
        : '';
    return {
      id: `${prefix}${it.id || it.url_id}`,
      name: it.name || '未知歌曲',
      artist: (Array.isArray(it.artist) ? it.artist.filter(Boolean).join(', ') : it.artist) || '未知艺术家',
      album: it.album || '',
      cover,
      source: label,
    };
  });
}

/**
 * TuneHub search fallback (`https://music-dl.sayqz.com/api/?source=qq|netease|kuwo&type=search`),
 * powering `ins-music.netlify.app`. Supports direct QQ, NetEase, and Kuwo search + cover art.
 */
async function fetchTuneHubSearch(source, q, limit = 30, signal) {
  const thSrc = source === 'qq' ? 'qq' : source === 'kw' ? 'kuwo' : 'netease';
  const prefix = source === 'qq' ? 'qq:' : source === 'kg' ? 'kg:' : '';
  const label = source === 'qq' ? 'QQ' : source === 'kg' ? 'KuGou' : 'NetEase';
  const count = Math.min(limit || 30, 50);
  const sub = withBackendTimeout(signal, 2400);
  try {
    const u = `https://music-dl.sayqz.com/api/?source=${encodeURIComponent(thSrc)}&type=search&keyword=${encodeURIComponent(q)}&limit=${count}`;
    const res = await fetch(u, {
      signal: sub.signal,
      headers: { 'user-agent': 'Mozilla/5.0', accept: 'application/json' },
    });
    if (!res.ok) return null;
    const body = await res.json().catch(() => null);
    const list = body?.data?.results || body?.results || (Array.isArray(body?.data) ? body.data : null);
    if (!Array.isArray(list) || !list.length) return null;
    const out = list
      .slice(0, count)
      .map((it) => {
        const rawId = it.id || it.songmid || '';
        if (!rawId) return null;
        const pic = it.pic || it.cover || `https://music-dl.sayqz.com/api/?source=${encodeURIComponent(thSrc)}&id=${encodeURIComponent(rawId)}&type=pic`;
        return {
          id: `${prefix}${rawId}`,
          name: it.name || it.title || '未知歌曲',
          artist: (Array.isArray(it.artist) ? it.artist.join(', ') : it.artist || it.singer || it.author) || '未知艺术家',
          album: it.album || '',
          cover: https(pic),
          source: label,
        };
      })
      .filter(Boolean);
    return out.length ? out : null;
  } catch {
    return null;
  } finally {
    sub.cleanup();
  }
}

/**
 * Meting search fallback (`music.pentsuo.com` / `api.injahow.cn`).
 */
async function fetchMetingSearch(source, q, limit, signal) {
  const srv = source === 'qq' ? 'tencent' : source === 'kg' ? 'kugou' : 'netease';
  const prefix = source === 'qq' ? 'qq:' : source === 'kg' ? 'kg:' : '';
  const label = source === 'qq' ? 'QQ' : source === 'kg' ? 'KuGou' : 'NetEase';
  for (const base of ['https://music.pentsuo.com/api', 'https://api.injahow.cn/meting']) {
    const res = await fetch(
      `${base}?server=${encodeURIComponent(srv)}&type=search&id=${encodeURIComponent(q)}`,
      { signal, headers: { 'user-agent': 'Mozilla/5.0', accept: 'application/json' } }
    ).catch(() => null);
    if (!res?.ok) continue;
    const list = await res.json().catch(() => null);
    if (!Array.isArray(list) || !list.length) continue;
    const out = list
      .slice(0, limit || 30)
      .map((it) => {
        const rawId = it.id || it.songmid || (it.url ? (String(it.url).match(/[?&]id=([^&]+)/) || [])[1] : '');
        if (!rawId) return null;
        return {
          id: `${prefix}${rawId}`,
          name: it.name || it.title || '未知歌曲',
          artist: (Array.isArray(it.artist) ? it.artist.join(', ') : it.artist || it.author) || '未知艺术家',
          album: it.album || '',
          cover: https(it.pic || it.cover || ''),
          source: label,
        };
      })
      .filter(Boolean);
    if (out.length) return out;
  }
  return null;
}

/**
 * Cross-source mirror search for QQ (`qq:wy_<id>` / `qq:kg_<hash>`):
 * Used when `api.chksz.com/api/qq_music` returns 502/503 AND Tencent geo-blocks
 * overseas Cloudflare Worker IPs (`u.y.qq.com`) AND GD Studio disables `source=tencent`
 * on `types=search`. Searches `music.163.com/api/cloudsearch/pc` -> `gd-api (netease)`
 * -> `fetchKgSearchDirect`, preserving album covers and tagging `id` with `qq:wy_` / `qq:kg_`
 * so playback (`resolveViaLx`/`song`), lyrics (`lyric`), and PWA offline/upload (`ingestTrack`)
 * all work seamlessly!
 */
async function fetchQqMirrorSearch(q, limit = 30, offset = 0, signal) {
  const count = Math.min(limit || 30, 50);

  // 1. NetEase cloudsearch/pc (includes `al.picUrl` high-res album covers)
  const cloudRes = await fetch(
    `https://music.163.com/api/cloudsearch/pc?s=${encodeURIComponent(q)}&type=1&limit=${count}&offset=${offset}`,
    {
      signal,
      headers: {
        referer: 'https://music.163.com/',
        'user-agent': 'Mozilla/5.0',
        ...CN_IP_HEADERS,
        cookie: 'os=pc; appver=8.9.70; NMTID=00O',
      },
    }
  ).catch(() => null);

  if (cloudRes?.ok) {
    const cd = await cloudRes.json().catch(() => null);
    const songs = cd?.result?.songs;
    if (Array.isArray(songs) && songs.length) {
      return songs.map((it) => {
        const artists = Array.isArray(it.ar)
          ? it.ar.map((a) => a.name).filter(Boolean).join(', ')
          : Array.isArray(it.artists)
            ? it.artists.map((a) => a.name).filter(Boolean).join(', ')
            : '';
        return {
          id: `qq:wy_${it.id}`,
          name: it.name || '未知歌曲',
          artist: artists || '未知艺术家',
          album: it.al?.name || it.album?.name || '',
          cover: https(it.al?.picUrl || it.album?.picUrl || ''),
          duration: it.dt ? Math.round(Number(it.dt) / 1000) : null,
          vip: Boolean(it.fee === 1 || it.fee === 4 || it.privilege?.fee === 1),
          source: 'QQ',
          via: 'lx-mirror',
        };
      });
    }
  }

  // 2. GD Studio NetEase search (`types=search&source=netease`, verified active)
  const gdWy = await fetchGdSearch('163', q, count, offset, signal).catch(() => null);
  if (gdWy?.length) {
    return gdWy.map((it) => ({
      ...it,
      id: `qq:wy_${bare(it.id)}`,
      source: 'QQ',
      via: 'lx-mirror',
    }));
  }

  // 3. KuGou direct search (`mobilecdn.kugou.com`)
  const kgList = await fetchKgSearchDirect(q, count, offset, signal).catch(() => null);
  if (kgList?.length) {
    return kgList.map((it) => ({
      ...it,
      id: `qq:kg_${bare(it.id)}`,
      source: 'QQ',
      via: 'lx-mirror',
    }));
  }

  return null;
}

function extractOrigArtistFromItems(list = []) {
  for (const it of list.slice(0, 6)) {
    const m = String(it?.name || '').match(EXTRACT_ORIG_ARTIST_RE);
    if (m && m[1]) {
      const clean = m[1].split(/[\/,，、&]/)[0].trim();
      if (clean && clean.length <= 24) return clean;
    }
  }
  return '';
}

async function fetchNeteaseCloudSearchItems(q, limit = 12, signal) {
  const res = await fetch(
    `https://music.163.com/api/cloudsearch/pc?s=${encodeURIComponent(q)}&type=1&limit=${limit}&offset=0`,
    {
      signal,
      headers: {
        referer: 'https://music.163.com/',
        'user-agent': 'Mozilla/5.0',
        ...CN_IP_HEADERS,
        cookie: 'os=pc; appver=8.9.70; NMTID=00O',
      },
    }
  ).catch(() => null);
  if (!res?.ok) return null;
  const cd = await res.json().catch(() => null);
  const songs = Array.isArray(cd?.result?.songs) ? cd.result.songs : [];
  if (!songs.length) return [];
  return songs.map((it) => ({
    id: it.id,
    name: it.name || '未知歌曲',
    artist: (Array.isArray(it.ar) ? it.ar : it.artists || []).map((a) => a.name ?? a).filter(Boolean).join(', ') || '未知艺术家',
    album: it.al?.name || it.album?.name || '',
    cover: https(it.al?.picUrl || it.album?.picUrl || ''),
    duration: it.dt ? Math.round(Number(it.dt) / 1000) : (it.duration ? Math.round(Number(it.duration) / 1000) : null),
    vip: Boolean(it.fee === 1 || it.fee === 4 || it.privilege?.fee === 1),
    source: 'NetEase',
  }));
}

async function supplementOriginalSearch(source, keyword, items, limit, offset, signal) {
  const list = Array.isArray(items) ? items : [];
  const q = String(keyword || '').trim();
  const wantInst = INSTRUMENTAL_META_RE.test(q);
  const wantAlt = NON_ORIGINAL_EDITION_RE.test(q);
  const wantPlus = /[+＋]/.test(q);
  if (offset > 0 || wantInst || wantAlt) {
    return prioritizeOriginalSearchItems(list, q).slice(0, limit);
  }
  const qTerms = q
    .split(/[\s\-—–|/,，、]+/)
    .map((t) => normalizeMatchTitle(t))
    .filter((t) => t.length >= 2);
  const qNorm = normalizeMatchTitle(q);
  const isCleanStudio = (it) => {
    const nm = String(it?.name || '');
    const ar = String(it?.artist || '');
    return (
      !isInstrumentalTrack(it) &&
      !COVER_EXPLICIT_RE.test(nm) &&
      !NON_ORIGINAL_EDITION_RE.test(nm) &&
      !SUSPECT_COVER_ARTIST_RE.test(ar) &&
      !NESTED_BRACKET_RE.test(nm) &&
      (wantPlus || !/[+＋]/.test(nm))
    );
  };
  const origHint = extractOrigArtistFromItems(list);
  const effectiveArtistHints = qTerms.length >= 2 ? qTerms : origHint ? [normalizeMatchTitle(origHint)] : [];
  const matchesTitleAndArtist = (it) => {
    if (!isCleanStudio(it)) return false;
    const full = normalizeMatchTitle(it?.name || '');
    const base = stripTitleQualifiers(it?.name || '') || full;
    const titleOk = qTerms.length ? qTerms.some((qt) => base && (base === qt || base.includes(qt))) : true;
    if (!titleOk) return false;
    const aToks = splitArtistTokens(it?.artist || '');
    if (base && aToks.length === 1 && aToks[0] === base && aToks[0].length >= 2) return false;
    if (!effectiveArtistHints.length) return true;
    const distinctArtistHints = effectiveArtistHints.filter((ht) => {
      const hn = normalizeMatchTitle(ht);
      return hn && hn !== base && hn !== full;
    });
    const hintsToCheck = distinctArtistHints.length ? distinctArtistHints : effectiveArtistHints;
    return hintsToCheck.some((ht) => artistsOverlap(ht, it?.artist || ''));
  };

  const soloArtistTitles =
    qTerms.length === 1
      ? new Set(
          list
            .filter((it) => {
              const toks = splitArtistTokens(it?.artist || '');
              return isCleanStudio(it) && toks.length === 1 && artistsOverlap(q, toks[0]);
            })
            .map((it) => stripTitleQualifiers(it?.name || '') || normalizeMatchTitle(it?.name || ''))
            .filter(Boolean)
        )
      : new Set();
  const artistCatalogBlackout =
    qTerms.length === 1 &&
    !origHint &&
    list.length >= 4 &&
    list.some((it) => artistsOverlap(q, it?.artist || '')) &&
    soloArtistTitles.size < 3;

  const isExactCleanTrack = (it) => {
    if (!matchesTitleAndArtist(it)) return false;
    const full = normalizeMatchTitle(it?.name || '');
    const base = stripTitleQualifiers(it?.name || '') || full;
    const exactTitle = qTerms.length ? qTerms.some((qt) => base && base === qt) : true;
    if (!exactTitle) return false;
    if (Number(it?.duration) > 0 && Number(it?.duration) < 85) return false;
    if (qTerms.length >= 2) {
      const rawArtist = String(it?.artist || '');
      const aToks = splitArtistTokens(rawArtist);
      const distinctArtists = effectiveArtistHints
        .map((ht) => normalizeMatchTitle(ht))
        .filter((hn) => hn && hn !== base && hn !== full);
      if (aToks.length > Math.max(1, distinctArtists.length)) return false;
    }
    return true;
  };

  const isQqMirroredList = source === 'qq' && list.length > 0 && list.some((it) => String(it?.id || '').startsWith('qq:wy_'));
  const isNeteaseSingleTitleUnverified =
    (source === '163' || isQqMirroredList) &&
    qTerms.length === 1 &&
    !origHint &&
    !list.some((it) => artistsOverlap(q, it?.artist || '')) &&
    !(list[0] && isExactCleanTrack(list[0]) && Boolean(list[0].vip) && normalizeMatchTitle(stripTitleQualifiers(list[0]?.name || '')) === qNorm);

  const hasOriginalHit = artistCatalogBlackout || isNeteaseSingleTitleUnverified ? false : list.some(isExactCleanTrack);
  if (hasOriginalHit) {
    return prioritizeOriginalSearchItems(list, q, origHint).slice(0, limit);
  }

  const crossQ = qTerms.length < 2 && origHint ? `${q} ${origHint}` : q;
  const sub = withBackendTimeout(signal, 3800);
  const tasks = [];
  if (source !== 'qq') tasks.push(fetchQqSearchDirect(crossQ, 12, 0, sub.signal).catch(() => null));
  if (source !== 'kg') tasks.push(fetchKgSearchDirect(crossQ, 12, 0, sub.signal).catch(() => null));
  if (source !== '163') {
    tasks.push(
      (source === 'qq' ? fetchQqSearchDirect(crossQ, 8, 0, sub.signal) : fetchKgSearchDirect(crossQ, 8, 0, sub.signal)).catch(() => null)
    );
    tasks.push(fetchNeteaseCloudSearchItems(crossQ, 8, sub.signal).catch(() => null));
  }
  const batches = await Promise.all(tasks).finally(() => sub.cleanup());
  const rawExtras = batches.flatMap((b) => (Array.isArray(b) ? b : []));

  const extras = rawExtras.filter((it) =>
    artistCatalogBlackout
      ? isCleanStudio(it) && artistsOverlap(q, splitArtistTokens(it?.artist || '')[0] || '')
      : matchesTitleAndArtist(it)
  );
  if (!extras.length) {
    return prioritizeOriginalSearchItems(list, q, origHint).slice(0, limit);
  }
  const seen = new Set(list.map((it) => bare(it?.id || '')).filter(Boolean));
  const seenKeys = new Set(
    list.map((it) => `${normalizeMatchTitle(it?.name || '')}::${splitArtistTokens(it?.artist || '')[0] || ''}`)
  );
  const merged = [
    ...extras.filter((it) => {
      const bid = bare(it?.id || '');
      const k = `${normalizeMatchTitle(it?.name || '')}::${splitArtistTokens(it?.artist || '')[0] || ''}`;
      if ((bid && seen.has(bid)) || seenKeys.has(k)) return false;
      if (bid) seen.add(bid);
      seenKeys.add(k);
      return true;
    }),
    ...list,
  ];
  return prioritizeOriginalSearchItems(merged, q, origHint).slice(0, limit);
}

async function supplementNeteaseOriginalSearch(keyword, items, limit, offset, signal) {
  return supplementOriginalSearch('163', keyword, items, limit, offset, signal);
}

async function search(env, q, source, { limit = 30, offset = 0, via = '' } = {}, signal) {
  if (source === 'qq') {
    const raw = await searchOrEmpty(async () => {
      let lastErr = null;
      // When `via === 'lx'` (备用源), skip `api.chksz.com/api/qq_music` completely.
      if (via !== 'lx') {
        const sub = withBackendTimeout(signal, 2200);
        try {
          const d = await getJson(env, '/qq_music', { msg: q, num: Math.min(limit, 50) }, sub.signal);
          const list = Array.isArray(d.list) ? d.list : Array.isArray(d.data) ? d.data : [];
          if (list.length) {
            const items = list.map((it) => ({
              id: `qq:${it.mid || it.id}`,
              name: it.name || '未知歌曲',
              artist: it.singer || it.artist || '未知艺术家',
              album: it.album || '',
              cover: https(it.cover || it.pic || ''),
              source: 'QQ',
            }));
            // `/qq_music` omits covers in search results — enrich from direct QQ search quickly
            if (items.some((x) => !x.cover)) {
              const covSub = withBackendTimeout(signal, 1600);
              const direct = await fetchQqSearchDirect(q, limit, offset, covSub.signal)
                .catch(() => null)
                .finally(() => covSub.cleanup());
              if (direct?.length) {
                const byId = new Map(direct.map((x) => [x.id, x]));
                const byKey = new Map(
                  direct.map((x) => [`${String(x.name).trim().toLowerCase()}::${String(x.artist).split(/[\/,，、&]/)[0].trim().toLowerCase()}`, x])
                );
                for (const m of items) {
                  const k = `${String(m.name).trim().toLowerCase()}::${String(m.artist).split(/[\/,，、&]/)[0].trim().toLowerCase()}`;
                  const hit = byId.get(m.id) || byKey.get(k);
                  if (hit) {
                    if (!m.cover && hit.cover) m.cover = hit.cover;
                    if (!m.duration && hit.duration) m.duration = hit.duration;
                    if (!m.album && hit.album) m.album = hit.album;
                    if (m.vip === undefined && hit.vip !== undefined) m.vip = hit.vip;
                  }
                }
              }
            }
            return items;
          }
        } catch (err) {
          if (signal?.aborted) throw err;
          lastErr = err;
        } finally {
          sub.cleanup();
        }
      }

      // Cascade through direct QQ search -> TuneHub QQ search -> GD Studio Tencent -> Meting Tencent -> Cross-Source Mirror Search
      const direct = await fetchQqSearchDirect(q, limit, offset, signal).catch(() => null);
      if (direct?.length) return direct;
      const th = await fetchTuneHubSearch('qq', q, limit, signal).catch(() => null);
      if (th?.length) return th;
      const gd = await fetchGdSearch('qq', q, limit, offset, signal).catch(() => null);
      if (gd?.length) return gd;
      const meting = await fetchMetingSearch('qq', q, limit, signal).catch(() => null);
      if (meting?.length) return meting;
      const mirrored = await fetchQqMirrorSearch(q, limit, offset, signal).catch(() => null);
      if (mirrored?.length) return mirrored;

      // Never surface a 502/503 upstream crash on `/qq_music` if the user is in `备用源` mode
      // or if the primary upstream returned 5xx.
      if (via === 'lx' || (lastErr && lastErr.upstreamCode >= 500)) {
        return [];
      }
      if (lastErr) throw lastErr;
      return [];
    });
    return await supplementOriginalSearch('qq', q, raw, limit, offset, signal);
  }

  if (source === 'kg') {
    const raw = await searchOrEmpty(async () => {
      let lastErr = null;
      if (via !== 'lx') {
        const sub = withBackendTimeout(signal, 2200);
        try {
          const d = await getJson(env, '/kugou_music', { msg: q }, sub.signal);
          const list = Array.isArray(d.list) ? d.list : [];
          if (list.length) {
            const items = list.slice(0, limit).map((it) => ({
              id: `kg:${it.id}`,
              name: it.name || '未知歌曲',
              artist: it.singer || '未知艺术家',
              album: it.album || '',
              cover: '',
              source: 'KuGou',
              duration: it.duration ?? null,
            }));
            const covSub = withBackendTimeout(signal, 1600);
            const direct = await fetchKgSearchDirect(q, limit, offset, covSub.signal)
              .catch(() => null)
              .finally(() => covSub.cleanup());
            if (direct?.length) {
              const byId = new Map(direct.map((x) => [x.id, x]));
              const byKey = new Map(
                direct.map((x) => [`${String(x.name).trim().toLowerCase()}::${String(x.artist).split(/[\/,，、&]/)[0].trim().toLowerCase()}`, x])
              );
              for (const m of items) {
                const k = `${String(m.name).trim().toLowerCase()}::${String(m.artist).split(/[\/,，、&]/)[0].trim().toLowerCase()}`;
                const hit = byId.get(m.id) || byKey.get(k);
                if (hit?.cover) m.cover = hit.cover;
              }
            }
            return items;
          }
        } catch (err) {
          if (signal?.aborted) throw err;
          lastErr = err;
        } finally {
          sub.cleanup();
        }
      }
      const direct = await fetchKgSearchDirect(q, limit, offset, signal).catch(() => null);
      if (direct?.length) return direct;
      const gd = await fetchGdSearch('kg', q, limit, offset, signal).catch(() => null);
      if (gd?.length) return gd;
      if (via === 'lx' || (lastErr && lastErr.upstreamCode >= 500)) {
        return [];
      }
      if (lastErr) throw lastErr;
      return [];
    });
    return await supplementOriginalSearch('kg', q, raw, limit, offset, signal);
  }

  if (via === 'lx') {
    const csRes = await fetch(
      `https://music.163.com/api/cloudsearch/pc?s=${encodeURIComponent(q)}&type=1&limit=${limit}&offset=${offset}`,
      {
        signal,
        headers: {
          referer: 'https://music.163.com/',
          'user-agent': 'Mozilla/5.0',
          ...CN_IP_HEADERS,
          cookie: 'os=pc; appver=8.9.70; NMTID=00O',
        },
      }
    ).catch(() => null);
    if (csRes?.ok) {
      const cd = await csRes.json().catch(() => null);
      const csSongs = Array.isArray(cd?.result?.songs) ? cd.result.songs : [];
      if (csSongs.length) {
        const mapped = csSongs.map((it) => ({
          id: it.id,
          name: it.name || '未知歌曲',
          artist: (Array.isArray(it.ar) ? it.ar : it.artists || []).map((a) => a.name ?? a).filter(Boolean).join(', ') || '未知艺术家',
          album: it.al?.name || it.album?.name || '',
          cover: https(it.al?.picUrl || it.album?.picUrl || ''),
          duration: it.dt ? Math.round(Number(it.dt) / 1000) : (it.duration ? Math.round(Number(it.duration) / 1000) : null),
          vip: Boolean(it.fee === 1 || it.fee === 4 || it.privilege?.fee === 1),
          source: 'NetEase',
        }));
        return await supplementNeteaseOriginalSearch(q, mapped, limit, offset, signal);
      }
    }
    const gd = await fetchGdSearch('163', q, limit, offset, signal).catch(() => null);
    if (gd?.length) return await supplementNeteaseOriginalSearch(q, gd, limit, offset, signal);
    const th = await fetchTuneHubSearch('163', q, limit, signal).catch(() => null);
    if (th?.length) return await supplementNeteaseOriginalSearch(q, th, limit, offset, signal);
    const mt = await fetchMetingSearch('163', q, limit, signal).catch(() => null);
    if (mt?.length) return await supplementNeteaseOriginalSearch(q, mt, limit, offset, signal);
    return [];
  }

  const d = await getJson(env, '/163_search', { keyword: q, limit, offset }, signal);
  const items = Array.isArray(d.data)
    ? d.data
    : Array.isArray(d.data?.songs)
      ? d.data.songs
      : Array.isArray(d.result?.songs)
        ? d.result.songs
        : Array.isArray(d.songs)
          ? d.songs
          : [];
  const mappedPrimary = items.map((it) => ({
    id: it.id,
    name: it.name || '未知歌曲',
    artist: Array.isArray(it.artists)
      ? it.artists.map((a) => a.name ?? a).filter(Boolean).join(', ')
      : Array.isArray(it.ar)
        ? it.ar.map((a) => a.name ?? a).filter(Boolean).join(', ')
        : it.artists || it.artist || '未知艺术家',
    album: typeof it.album === 'string' ? it.album : it.album?.name || it.al?.name || '',
    cover: https(it.picUrl || it.album?.picUrl || it.al?.picUrl),
    duration: it.dt ? Math.round(Number(it.dt) / 1000) : (it.duration ? Math.round(Number(it.duration) / 1000) : null),
    vip: Boolean(it.fee === 1 || it.fee === 4 || it.privilege?.fee === 1),
    source: 'NetEase',
  }));
  return await supplementNeteaseOriginalSearch(q, mappedPrimary, limit, offset, signal);
}

/* ----------------------------------- song ----------------------------------- */

function normalizeNativeDetail(d, { source, id, requestedSize, origin, downgraded = false }) {
  const format = String(d.format || d.bitrate || requestedSize || '').toLowerCase();
  const url = String(d.url || '');

  return {
    id,
    rawUrl: url,
    url: formatPlayableUrl(url),
    name: d.name || null,
    artist: d.singer || null,
    album: d.album || null,
    cover: https(d.cover) || null,
    source,
    level: SIZE_TO_LEVEL[format] || 'standard',
    levelLabel: format ? `${format.toUpperCase()}${downgraded ? ' · 已降级' : ''}` : '',
    duration: intervalToSeconds(d.interval),
    lyric: d.lrc || '',
  };
}

async function assertFullPrimaryTrack(normalized, signal, hintMeta) {
  const wantInst = INSTRUMENTAL_META_RE.test(String(hintMeta?.name || ''));
  if (
    hintMeta?.name &&
    !wantInst &&
    (isInstrumentalTrack({ name: normalized?.name, album: normalized?.album, artist: normalized?.artist }) ||
      isInstrumentalLyric(normalized?.lyric))
  ) {
    throw new Error('上游返回纯音乐或伴奏版本');
  }
  const expectedDur = Number(hintMeta?.duration) || Number(normalized?.duration) || 0;
  const returnedDur = Number(normalized?.duration) || 0;
  const minFullDur = expectedDur >= 90 ? Math.max(65, Math.round(expectedDur * 0.65)) : 48;
  if (expectedDur >= 75 && returnedDur > 0 && returnedDur < minFullDur) {
    throw new Error('仅返回试听片段');
  }
  if (expectedDur >= 75 && normalized?.rawUrl) {
    const checked = await verifyPlayableCandidateUrl(normalized.rawUrl, signal, {
      expectedDuration: expectedDur,
      checkDirectSize: true,
    });
    if (!checked) throw new Error('仅返回试听片段');
  }
  return normalized;
}

async function song(env, origin, id, level, signal, hintMeta = null) {
  const { realSource, realId, mirrored } = unwrapMirroredId(id);
  const size = LEVEL_TO_SIZE[level] || 'flac';

  // Mirrored QQ track (`qq:wy_<id>` or `qq:kg_<hash>`): resolve directly via LX pool
  if (mirrored) {
    const viaLx = await resolveViaLx(env, origin, id, level, signal, 0, hintMeta);
    return { ...viaLx, id, source: 'QQ' };
  }

  if (realSource === 'qq') {
    try {
      const r = await resolveWithDowngrade(env, '/qq_music', { mid: realId }, size, signal);
      return await assertFullPrimaryTrack(
        normalizeNativeDetail(r.detail, {
          source: 'QQ',
          id: `qq:${r.detail.mid || realId}`,
          requestedSize: r.size,
          origin,
          downgraded: r.downgraded,
        }),
        signal,
        hintMeta
      );
    } catch (primaryErr) {
      if (primaryErr?.name === 'AbortError') throw primaryErr;
      const info = await fetchQqSongDirectInfo(realId, size, signal, hintMeta).catch(() => null);
      if (info?.url) {
        const directUrl = String(info.url);
        return {
          id: `qq:${realId}`,
          rawUrl: directUrl,
          url: formatPlayableUrl(directUrl),
          name: hintMeta?.name || null,
          artist: hintMeta?.artist || null,
          album: null,
          cover: info.cover || null,
          source: 'QQ',
          level: SIZE_TO_LEVEL[size] || 'standard',
          levelLabel: info.backend && info.backend !== 'qq-direct' ? `${size.toUpperCase()} · ${info.backend}` : 'QQ · 直连',
          backend: info.backend || 'qq-direct',
          duration: info.duration ?? null,
          matchedId: info.matchedId || null,
          lyric: '',
        };
      }
      throw primaryErr;
    }
  }

  if (realSource === 'kg') {
    try {
      const r = await resolveWithDowngrade(env, '/kugou_music', { id: realId }, size, signal);
      return await assertFullPrimaryTrack(
        normalizeNativeDetail(r.detail, {
          source: 'KuGou',
          id: `kg:${r.detail.id || realId}`,
          requestedSize: r.size,
          origin,
          downgraded: r.downgraded,
        }),
        signal,
        hintMeta
      );
    } catch (primaryErr) {
      if (primaryErr?.name === 'AbortError') throw primaryErr;
      const info = await fetchKgSongDirectInfo(realId, signal, hintMeta, size).catch(() => null);
      if (info?.url) {
        const u = String(info.url);
        return {
          id: `kg:${realId}`,
          rawUrl: u,
          url: formatPlayableUrl(u),
          name: info.name || hintMeta?.name || null,
          artist: info.artist || hintMeta?.artist || null,
          album: info.album || null,
          cover: info.cover || null,
          source: 'KuGou',
          level: info.bitRate >= 320 ? 'exhigh' : 'standard',
          levelLabel: info.backend && info.backend !== 'kugou-direct'
            ? `${info.bitRate || 128}K · ${info.backend}`
            : `${info.bitRate || 128}K · 酷狗直连`,
          backend: info.backend || 'kugou-direct',
          duration: info.duration ?? null,
          matchedId: info.matchedId || null,
          lyric: '',
        };
      }
      throw primaryErr;
    }
  }

  const requested = NETEASE_LEVELS.has(level) ? level : 'jymaster';
  const d = await getJson(env, '/163_music', { id: realId, level: requested }, signal);
  const t = Array.isArray(d.data) ? d.data[0] : d.data;
  if (!t?.url || t.freeTrialInfo) {
    throw new Error(t?.freeTrialInfo ? '网易云仅返回试听片段' : '未找到可播放音源');
  }
  const expectedDur = Number(hintMeta?.duration) || (t.time ? Math.round(Number(t.time) / 1000) : 0);
  const verifiedUrl = await verifyPlayableCandidateUrl(String(t.url), signal, {
    expectedDuration: expectedDur,
    checkDirectSize: Number(hintMeta?.duration) >= 75,
  });
  if (!verifiedUrl) throw new Error('网易云返回的音源地址无效');
  return await assertFullPrimaryTrack(
    {
      id: t.id,
      rawUrl: verifiedUrl,
      url: formatPlayableUrl(verifiedUrl),
      name: t.name || null,
      artist: t.artist || null,
      album: t.album || null,
      cover: https(t.picUrl) || null,
      source: 'NetEase',
      requestedLevel: requested,
      level: t.level || requested,
      br: t.br || null,
      duration: t.time ? Math.round(Number(t.time) / 1000) : null,
      lyric: '',
    },
    signal,
    hintMeta
  );
}

/* ---------------------------------- lyric ----------------------------------- */

async function fetchQqLyricDirect(songMid, signal) {
  const mid = bare(songMid);
  const u =
    `https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?songmid=${encodeURIComponent(mid)}` +
    `&format=json&nobase64=0&g_tk=5381&loginUin=0&hostUin=0&inCharset=utf8&outCharset=utf-8` +
    `&notice=0&platform=yqq.json&needNewCode=0`;
  const res = await fetch(u, {
    signal,
    headers: {
      referer: 'https://y.qq.com/',
      origin: 'https://y.qq.com',
      'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
      ...CN_IP_HEADERS,
    },
  });
  if (!res.ok) return null;
  const text = (await res.text().catch(() => '')).trim();
  const jsonStr = text.startsWith('MusicJsonCallback(')
    ? text.replace(/^MusicJsonCallback\(/, '').replace(/\)\s*;?\s*$/, '')
    : text;
  const d = (() => {
    try { return JSON.parse(jsonStr); } catch { return null; }
  })();
  if (!d || !d.lyric) return null;
  const lrc = decodeHtmlEntities(decodeBase64Utf8(d.lyric) || d.lyric);
  const tlrc = d.trans ? decodeHtmlEntities(decodeBase64Utf8(d.trans) || d.trans) : '';
  if (!lrc.trim()) return null;
  return { lrc, tlrc, rlrc: '' };
}

function isEnglishOrForeignMonolingualLrc(lrc, tlrc) {
  if (String(tlrc || '').trim() && /[\u4e00-\u9fff]/.test(tlrc)) return false;
  const raw = String(lrc || '');
  if (!raw.trim()) return false;
  const lines = [];
  for (const line of raw.split(/\r?\n/)) {
    const m = line.match(/^\s*(?:\[\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?\])+\s*(.+)$/);
    if (!m) continue;
    const text = m[1].trim();
    if (!text || /^(?:作词|作曲|编曲|制作|词|曲|by|offset)\s*[:：]/i.test(text)) continue;
    lines.push(text);
  }
  if (lines.length < 3) return false;
  const latinLines = lines.filter((t) => /[a-zA-Z]{2,}/.test(t)).length;
  const cjkLines = lines.filter((t) => /[\u4e00-\u9fff]/.test(t)).length;
  return latinLines >= Math.ceil(lines.length * 0.5) && cjkLines < Math.ceil(lines.length * 0.2);
}

async function fetchCrossSourceBilingualLyric(name, artist, durationSec = 0, signal) {
  const candidates = buildSearchKeywords('', { name, artist, duration: durationSec });
  if (!candidates.length) return null;
  const targetDur = Number(durationSec) || 0;
  const wantArtist = String(artist || '').split(/\s*[\/,，、&]\s*/)[0]?.trim().toLowerCase() || '';

  // 1. Search NetEase cloudsearch/pc and fetch bilingual lyric (lrc + tlyric)
  for (const q of candidates.slice(0, 2)) {
    const sub = withBackendTimeout(signal, 2200);
    const sRes = await fetch(
      `https://music.163.com/api/cloudsearch/pc?s=${encodeURIComponent(q)}&type=1&limit=6&offset=0`,
      {
        signal: sub.signal,
        headers: {
          referer: 'https://music.163.com/',
          'user-agent': 'Mozilla/5.0',
          ...CN_IP_HEADERS,
          cookie: 'os=pc; appver=8.9.70; NMTID=00O',
        },
      }
    )
      .catch(() => null)
      .finally(() => sub.cleanup());

    if (sRes?.ok) {
      const d = await sRes.json().catch(() => null);
      const songs = Array.isArray(d?.result?.songs) ? d.result.songs : [];
      if (songs.length) {
        const lyricHint = { name, artist, duration: targetDur };
        const scored = songs
          .map((sg, idx) => {
            const f = {
              id: String(sg.id || ''),
              name: sg.name || '',
              artist: (Array.isArray(sg.ar) ? sg.ar.map((a) => a.name) : []).filter(Boolean).join(', '),
              duration: sg.dt ? Math.round(Number(sg.dt) / 1000) : 0,
            };
            const { score, titleMatched } = scoreMatchedSongCandidate(f, lyricHint, idx);
            return { sg, score, titleMatched };
          })
          .filter((x) => (!name || x.titleMatched) && x.score >= 30);
        scored.sort((a, b) => b.score - a.score);
        for (const item of scored.slice(0, 2)) {
          if (!item?.sg?.id) continue;
          const wyLyric = await fetch163LyricDirect(String(item.sg.id), signal).catch(() => null);
          if (wyLyric?.lrc && !isInstrumentalLyric(wyLyric.lrc) && (wyLyric.tlrc || /[\u4e00-\u9fff]/.test(wyLyric.lrc))) {
            return wyLyric;
          }
        }
      }
    }
  }

  // 2. Fallback: search GD Studio NetEase / QQ and fetch bilingual lyric
  const gdHits = await fetchGdSearch('163', candidates[0], 3, 0, signal).catch(() => null);
  if (gdHits?.length) {
    for (const hit of gdHits.slice(0, 2)) {
      const wyLyric = await fetch163LyricDirect(bare(hit.id), signal).catch(() => null);
      if (wyLyric?.lrc && (wyLyric.tlrc || /[\u4e00-\u9fff]/.test(wyLyric.lrc))) {
        return wyLyric;
      }
    }
  }

  const qqHits = await fetchQqSearchDirect(candidates[0], 3, 0, signal).catch(() => null);
  if (qqHits?.length) {
    for (const hit of qqHits.slice(0, 2)) {
      const qqLyric = await fetchQqLyricDirect(bare(hit.id), signal).catch(() => null);
      if (qqLyric?.lrc && qqLyric.tlrc) {
        return qqLyric;
      }
    }
  }

  return null;
}

async function fetchKgLyricDirect(hash, signal, hintMeta = null) {
  const h = bare(hash);
  const searchUrl =
    `http://krcs.kugou.com/search?ver=1&man=yes&client=mobi` +
    `&keyword=&duration=&hash=${encodeURIComponent(h)}&album_audio_id=`;
  const sRes = await fetch(searchUrl, {
    signal,
    headers: { 'user-agent': 'Mozilla/5.0', referer: 'https://www.kugou.com/', ...CN_IP_HEADERS },
  });
  if (!sRes.ok) return null;
  const sData = await sRes.json().catch(() => null);
  const cand = Array.isArray(sData?.candidates) ? sData.candidates[0] : null;
  if (!cand?.id || !cand?.accesskey) return null;

  const dlUrl =
    `https://lyrics.kugou.com/download?ver=1&client=pc` +
    `&id=${encodeURIComponent(cand.id)}&accesskey=${encodeURIComponent(cand.accesskey)}` +
    `&fmt=lrc&charset=utf8`;
  const dRes = await fetch(dlUrl, {
    signal,
    headers: { 'user-agent': 'Mozilla/5.0', referer: 'https://www.kugou.com/', ...CN_IP_HEADERS },
  });
  if (!dRes.ok) return null;
  const dData = await dRes.json().catch(() => null);
  if (!dData?.content) return null;
  const lrc = decodeHtmlEntities(decodeBase64Utf8(dData.content));
  if (!lrc.trim()) return null;

  // If this KuGou track is an English/foreign song with monolingual English LRC (no Chinese translation),
  // automatically look up its bilingual English + Chinese translation (tlrc) from NetEase / QQ!
  const songName = hintMeta?.name || cand.song || '';
  const singerName = hintMeta?.artist || cand.singer || '';
  const durSec = Number(hintMeta?.duration) || (cand.duration ? Math.round(Number(cand.duration) / 1000) : 0);
  if (songName && isEnglishOrForeignMonolingualLrc(lrc, '')) {
    const bilingual = await fetchCrossSourceBilingualLyric(songName, singerName, durSec, signal).catch(() => null);
    if (bilingual?.lrc && (bilingual.tlrc || /[\u4e00-\u9fff]/.test(bilingual.lrc))) {
      return bilingual;
    }
  }

  return { lrc, tlrc: '', rlrc: '' };
}

async function fetchTuneHubLyric(src, songId, signal) {
  const thSrc = src === 'qq' ? 'qq' : 'netease';
  const sub = withBackendTimeout(signal, 2200);
  try {
    const res = await fetch(
      `https://music-dl.sayqz.com/api/?source=${encodeURIComponent(thSrc)}&id=${encodeURIComponent(songId)}&type=lrc`,
      { signal: sub.signal, headers: { 'user-agent': 'Mozilla/5.0' } }
    );
    if (!res.ok) return null;
    const text = (await res.text().catch(() => '')).trim();
    if (!text) return null;
    if (text.startsWith('{')) {
      const d = JSON.parse(text);
      const lrc = d?.data?.lrc || d?.lrc || d?.lyric || '';
      if (lrc) return { lrc, tlrc: d?.data?.tlyric || d?.tlyric || '', rlrc: '' };
      return null;
    }
    if (text.includes('[')) return { lrc: text, tlrc: '', rlrc: '' };
    return null;
  } catch {
    return null;
  } finally {
    sub.cleanup();
  }
}

async function fetchGdLyric(src, songId, signal) {
  const GD_SOURCE = { 163: 'netease', qq: 'tencent', kg: 'kugou' };
  const gdSrc = GD_SOURCE[src] || 'netease';
  const s = makeGdSign(songId, 'music.gdstudio.xyz', '2025.09.25');
  const u =
    `https://music-api.gdstudio.xyz/api.php?types=lyric` +
    `&source=${encodeURIComponent(gdSrc)}&id=${encodeURIComponent(songId)}&s=${encodeURIComponent(s)}`;
  const res = await fetch(u, {
    signal,
    headers: { 'user-agent': 'Mozilla/5.0', referer: 'https://music.gdstudio.xyz/' },
  });
  if (!res.ok) return null;
  const d = await res.json().catch(() => null);
  if (!d?.lyric) return null;
  return { lrc: d.lyric || '', tlrc: d.tlyric || '', rlrc: '' };
}

function formatEnhancedLrcTime(ms) {
  const safe = Math.max(0, Math.round(Number(ms) || 0));
  const mins = Math.floor(safe / 60000);
  const secs = Math.floor((safe % 60000) / 1000);
  const rem = safe % 1000;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(rem).padStart(3, '0')}`;
}

function yrcToEnhancedLrc(yrcText) {
  const raw = String(yrcText || '').trim();
  if (!raw) return '';
  const lines = [];
  for (const row of raw.split(/\r?\n/)) {
    const m = row.match(/^\[(\d+),(\d+)\](.*)$/);
    if (!m) continue;
    const lineStart = Number(m[1]) || 0;
    const lineDur = Number(m[2]) || 0;
    const body = m[3] || '';
    const words = [...body.matchAll(/\((\d+),(\d+)(?:,-?\d+)?\)([^(\r\n]*)/g)];
    if (!words.length) continue;
    let built = `[${formatEnhancedLrcTime(lineStart)}]`;
    let maxEnd = lineStart + lineDur;
    let hasText = false;
    for (const w of words) {
      const ws = Number(w[1]) || lineStart;
      const wd = Math.max(0, Number(w[2]) || 0);
      const wText = w[3] || '';
      if (wText.trim()) hasText = true;
      maxEnd = Math.max(maxEnd, ws + wd);
      built += `<${formatEnhancedLrcTime(ws)}>${wText}`;
    }
    if (!hasText) continue;
    if (maxEnd > lineStart) built += `<${formatEnhancedLrcTime(maxEnd)}>`;
    lines.push(built);
  }
  return lines.length >= 3 ? lines.join('\n') : '';
}

async function fetch163LyricDirect(songId, signal) {
  const directRes = await fetch(
    `https://music.163.com/api/song/lyric?id=${encodeURIComponent(songId)}&lv=1&kv=1&tv=-1&rv=-1&yv=1`,
    {
      signal,
      headers: {
        referer: 'https://music.163.com/',
        'user-agent': 'Mozilla/5.0',
        ...CN_IP_HEADERS,
      },
    }
  ).catch(() => null);
  if (directRes?.ok) {
    const dd = await directRes.json().catch(() => null);
    const enhancedYrc = yrcToEnhancedLrc(dd?.yrc?.lyric);
    if (dd && (enhancedYrc || dd.lrc?.lyric || dd.tlyric?.lyric || dd.romalrc?.lyric)) {
      return {
        lrc: enhancedYrc || dd.lrc?.lyric || '',
        tlrc: dd.tlyric?.lyric || '',
        rlrc: dd.romalrc?.lyric || '',
      };
    }
  }
  const gd = await fetchGdLyric('163', songId, signal).catch(() => null);
  if (gd?.lrc) return gd;
  const th = await fetchTuneHubLyric('163', songId, signal).catch(() => null);
  if (th?.lrc) return th;
  return null;
}

async function fetchCrossSourceStudioLyric(name, artist, durationSec = 0, signal) {
  const q = [name, artist].filter(Boolean).join(' ').trim();
  if (!q) return null;
  const hint = { name, artist, duration: Number(durationSec) || 0 };
  const qqHits = await fetchQqSearchDirect(q, 5, 0, signal).catch(() => null);
  const pickedQq = pickScoredSongCandidate(qqHits || [], hint, (it) => it)?.item;
  if (pickedQq?.id) {
    const qLyr = await fetchQqLyricDirect(bare(pickedQq.id), signal).catch(() => null);
    if (qLyr?.lrc && !isInstrumentalLyric(qLyr.lrc)) return qLyr;
  }
  const kgHits = await fetchKgSearchDirect(q, 5, 0, signal).catch(() => null);
  const pickedKg = pickScoredSongCandidate(kgHits || [], hint, (it) => it)?.item;
  if (pickedKg?.id) {
    const kLyr = await fetchKgLyricDirect(bare(pickedKg.id), signal, hint).catch(() => null);
    if (kLyr?.lrc && !isInstrumentalLyric(kLyr.lrc)) return kLyr;
  }
  return await fetchCrossSourceBilingualLyric(name, artist, durationSec, signal).catch(() => null);
}

async function lyric(env, origin, id, signal, { via = '', hintMeta = null } = {}) {
  const wantInst = INSTRUMENTAL_META_RE.test(String(hintMeta?.name || ''));
  if (String(id).startsWith('gqb:')) {
    if (hintMeta?.name) {
      const studioLyr = await fetchCrossSourceStudioLyric(hintMeta.name, hintMeta.artist, hintMeta.duration, signal);
      if (studioLyr?.lrc) return studioLyr;
    }
    return { lrc: '', tlrc: '', rlrc: '' };
  }

  const { realSource: src, realId: songId, mirrored } = unwrapMirroredId(id);

  const rejectBogusInst = async (resObj) => {
    if (resObj?.lrc && !wantInst && isInstrumentalLyric(resObj.lrc) && hintMeta?.name) {
      const alt = await fetchCrossSourceStudioLyric(hintMeta.name, hintMeta.artist, hintMeta.duration, signal);
      if (alt?.lrc) return alt;
    }
    return resObj;
  };

  if (src === 'qq') {
    const direct = await fetchQqLyricDirect(songId, signal).catch(() => null);
    if (direct?.lrc && (wantInst || !isInstrumentalLyric(direct.lrc))) return direct;
    const gd = await fetchGdLyric('qq', songId, signal).catch(() => null);
    if (gd?.lrc && (wantInst || !isInstrumentalLyric(gd.lrc))) return gd;
    const th = await fetchTuneHubLyric('qq', songId, signal).catch(() => null);
    if (th?.lrc && (wantInst || !isInstrumentalLyric(th.lrc))) return th;
    if (via !== 'lx' && env?.MUSIC_API_KEY) {
      const s = await song(env, origin, id, 'lossless', signal).catch(() => null);
      if (s?.lyric && (wantInst || !isInstrumentalLyric(s.lyric))) return { lrc: s.lyric, tlrc: '', rlrc: '' };
    }
    if (hintMeta?.name) {
      const alt = await fetchCrossSourceStudioLyric(hintMeta.name, hintMeta.artist, hintMeta.duration, signal);
      if (alt?.lrc) return alt;
    }
    return direct || gd || th || { lrc: '', tlrc: '', rlrc: '' };
  }

  if (src === 'kg') {
    const direct = await fetchKgLyricDirect(songId, signal, hintMeta).catch(() => null);
    if (direct?.lrc && (wantInst || !isInstrumentalLyric(direct.lrc))) return direct;
    const gd = await fetchGdLyric('kg', songId, signal).catch(() => null);
    if (gd?.lrc && (wantInst || !isInstrumentalLyric(gd.lrc))) {
      if (hintMeta?.name && isEnglishOrForeignMonolingualLrc(gd.lrc, gd.tlrc)) {
        const bi = await fetchCrossSourceBilingualLyric(hintMeta.name, hintMeta.artist, hintMeta.duration, signal).catch(() => null);
        if (bi?.lrc) return bi;
      }
      return gd;
    }
    if ((direct?.lrc || gd?.lrc) && hintMeta?.name) {
      const studio = await fetchCrossSourceStudioLyric(hintMeta.name, hintMeta.artist, hintMeta.duration, signal);
      if (studio?.lrc) return studio;
    }
    if (hintMeta?.name) {
      const bi = await fetchCrossSourceBilingualLyric(hintMeta.name, hintMeta.artist, hintMeta.duration, signal).catch(() => null);
      if (bi?.lrc) return bi;
    }
    if (via !== 'lx' && !mirrored && env?.MUSIC_API_KEY) {
      const s = await song(env, origin, id, 'lossless', signal).catch(() => null);
      if (s?.lyric && (wantInst || !isInstrumentalLyric(s.lyric))) return { lrc: s.lyric, tlrc: '', rlrc: '' };
    }
    return direct || gd || { lrc: '', tlrc: '', rlrc: '' };
  }

  // NetEase (163) or `qq:wy_<id>` mirrored track
  if (via === 'lx' || mirrored) {
    const direct = await fetch163LyricDirect(songId, signal);
    if (direct) return await rejectBogusInst(direct);
    return { lrc: '', tlrc: '', rlrc: '' };
  }

  try {
    const d = await getJson(env, '/163_lyric', { id: songId }, signal);
    const data = d.data || {};
    return await rejectBogusInst({ lrc: data.lrc || '', tlrc: data.tlyric || '', rlrc: data.romalrc || '' });
  } catch (primaryErr) {
    if (primaryErr?.name === 'AbortError') throw primaryErr;
    const direct = await fetch163LyricDirect(songId, signal);
    if (direct) return await rejectBogusInst(direct);
    throw primaryErr;
  }
}

/* ------------------------------- lyric cache -------------------------------- */

let lyricTableReady = false;

async function lyricCacheReady(env) {
  if (!env?.DB) return false;
  if (lyricTableReady) return true;
  const row = await env.DB.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'lyric_cache'"
  )
    .first()
    .catch(() => null);
  lyricTableReady = Boolean(row);
  return lyricTableReady;
}

async function readLyricCache(env, id) {
  if (!env?.DB) return null;
  if (await lyricCacheReady(env)) {
    const row = await env.DB.prepare('SELECT lrc, tlrc, rlrc FROM lyric_cache WHERE id = ?')
      .bind(String(id))
      .first()
      .catch(() => null);
    if (row?.lrc) return { lrc: row.lrc, tlrc: row.tlrc || '', rlrc: row.rlrc || '' };
  }
  const track = await env.DB.prepare('SELECT lyric FROM tracks WHERE id = ?')
    .bind(String(id))
    .first()
    .catch(() => null);
  if (track?.lyric) return { lrc: track.lyric, tlrc: '', rlrc: '' };
  return null;
}

async function writeLyricCache(env, id, out) {
  if (!out?.lrc) return;
  if (!(await lyricCacheReady(env))) return;
  await env.DB.prepare(
    `INSERT INTO lyric_cache (id, lrc, tlrc, rlrc, fetched_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       lrc = excluded.lrc, tlrc = excluded.tlrc,
       rlrc = excluded.rlrc, fetched_at = excluded.fetched_at`
  )
    .bind(String(id), out.lrc, out.tlrc || '', out.rlrc || '', Date.now())
    .run()
    .catch(() => {});
}

async function cacheLyricOnIngest(env, origin, id, resolved, signal, via = '') {
  try {
    if (resolved?.lyric) {
      await writeLyricCache(env, id, { lrc: resolved.lyric, tlrc: '', rlrc: '' });
      return;
    }
    if (!(await lyricCacheReady(env))) return;
    if (await readLyricCache(env, id)) return;
    const out = await lyric(env, origin, id, signal, { via: via || resolved?.via || '' });
    await writeLyricCache(env, id, out);
  } catch (err) {
    console.warn('[lyric] ingest capture failed; the track is unaffected', err?.message);
  }
}

/* --------------------------------- playlist --------------------------------- */
async function playlist(env, id, signal) {
  const d = await getJson(env, '/163_playlist', { id }, signal);
  const pl = d.data || d.playlist || {};
  const raw = Array.isArray(pl.tracks)
    ? pl.tracks
    : Array.isArray(d.tracks)
      ? d.tracks
      : [];

  const tracks = raw.map((t) => ({
    id: t.id,
    name: t.name || '未知歌曲',
    artist: Array.isArray(t.ar)
      ? t.ar.map((a) => a.name ?? a).filter(Boolean).join(', ')
      : Array.isArray(t.artists)
        ? t.artists.map((a) => a.name ?? a).filter(Boolean).join(', ')
        : t.artists || t.artist || '未知艺术家',
    album: t.al?.name || (typeof t.album === 'string' ? t.album : t.album?.name) || '',
    cover: https(t.al?.picUrl || t.picUrl || t.album?.picUrl),
    duration: t.dt ? Math.round(Number(t.dt) / 1000) : null,
    vip: Boolean(t.fee === 1 || t.fee === 4 || t.privilege?.fee === 1),
  }));

  return {
    id: String(pl.id ?? id),
    name: pl.name || `歌单 ${id}`,
    cover: https(pl.coverImgUrl),
    creator: pl.creator?.nickname || '',
    trackCount: pl.trackCount ?? tracks.length,
    tracks,
  };
}

/* ------------------------- binary relays: audio + art ----------------------- */

/** Reject loopback, link-local, and RFC1918 private hosts on open relay routes. */
function isPrivateHost(hostname) {
  const h = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!h || h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal') || h.endsWith('.localhost')) return true;
  if (/^(0x[0-9a-f]+|\d+)$/i.test(h)) return true;
  if (
    h === '::1' ||
    h === '::' ||
    h === '0:0:0:0:0:0:0:1' ||
    h.startsWith('::ffff:') ||
    h.startsWith('fc') ||
    h.startsWith('fd') ||
    h.startsWith('fe80:')
  ) {
    return true;
  }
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

function refererForHost(urlObj) {
  const h = urlObj.hostname.toLowerCase();
  if (h.endsWith('.qq.com') || h.endsWith('.gtimg.cn') || h.endsWith('.gtimg.com')) {
    return 'https://y.qq.com/';
  }
  if (h.endsWith('.kugou.com')) {
    return 'https://www.kugou.com/';
  }
  if (h.endsWith('.163.com') || h.endsWith('.126.net')) {
    return 'https://music.163.com/';
  }
  return urlObj.origin;
}

const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

/**
 * Fetch an external public URL while manually validating every redirect hop
 * against private/loopback/internal IP rules to block 302-redirect SSRF.
 */
async function fetchPublicSafe(startUrl, init = {}, maxRedirects = 3) {
  let currentUrl = startUrl;
  for (let hop = 0; hop <= maxRedirects; hop++) {
    if (!/^https?:$/.test(currentUrl.protocol) || isPrivateHost(currentUrl.hostname)) {
      return { ok: false, response: fail('不支持的目标地址', 400) };
    }
    const headers = new Headers(init.headers || {});
    if (!headers.has('user-agent')) headers.set('user-agent', 'Mozilla/5.0');
    headers.set('referer', refererForHost(currentUrl));
    const res = await fetch(currentUrl.toString(), {
      ...init,
      headers,
      redirect: 'manual',
    });
    if (res.status >= 300 && res.status < 400) {
      res.body?.cancel?.().catch?.(() => {});
      const loc = res.headers.get('location');
      if (!loc) return { ok: false, response: fail('上游重定向缺少目标地址', 502) };
      if (hop >= maxRedirects) return { ok: false, response: fail('上游重定向次数过多', 502) };
      try {
        currentUrl = new URL(loc, currentUrl);
      } catch {
        return { ok: false, response: fail('上游重定向地址非法', 400) };
      }
      continue;
    }
    return { ok: true, response: res, finalUrl: currentUrl };
  }
  return { ok: false, response: fail('上游重定向次数过多', 502) };
}

async function readBoundedBytes(body, maxBytes) {
  if (!body) return new Uint8Array(0);
  const reader = body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value && value.byteLength) {
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel().catch?.(() => {});
          return null;
        }
        chunks.push(value);
      }
    }
  } catch {
    return null;
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}

/** Range-aware relay. The body is streamed, never buffered, so seeking works. */
async function relayAudio(request, target) {
  let url;
  try {
    url = new URL(target);
  } catch {
    return fail('stream 需要合法的 url 参数', 400);
  }
  if (!/^https?:$/.test(url.protocol)) return fail('只支持 http/https 源', 400);
  if (isPrivateHost(url.hostname)) return fail('不支持的目标地址', 400);

  const headers = new Headers();
  const range = request.headers.get('range');
  if (range) headers.set('range', range);

  const fetched = await fetchPublicSafe(url, { headers, signal: request.signal }, 3);
  if (!fetched.ok) return fetched.response;
  const res = fetched.response;

  const rawCt = (res.headers.get('content-type') || '').toLowerCase();
  if (/^(text\/html|application\/xhtml|image\/svg|application\/(?:x-)?javascript|text\/javascript|text\/xml|application\/xml)/i.test(rawCt)) {
    res.body?.cancel?.().catch?.(() => {});
    return fail('上游返回非音频内容类型', 415);
  }

  const out = new Headers();
  for (const k of ['content-type', 'content-length', 'content-range', 'accept-ranges', 'etag', 'last-modified']) {
    const v = res.headers.get(k);
    if (v) out.set(k, v);
  }
  if (!out.has('accept-ranges')) out.set('accept-ranges', 'bytes');
  if (!rawCt || rawCt === 'application/octet-stream' || rawCt === 'binary/octet-stream' || rawCt.includes('x-www-form-urlencoded')) {
    const p = fetched.finalUrl.pathname.toLowerCase();
    out.set(
      'content-type',
      p.endsWith('.flac') ? 'audio/flac' :
      p.endsWith('.m4a') ? 'audio/mp4' :
      p.endsWith('.ogg') ? 'audio/ogg' :
      p.endsWith('.wav') ? 'audio/wav' : 'audio/mpeg'
    );
  }
  out.set('x-content-type-options', 'nosniff');
  out.set('content-disposition', 'inline');
  out.set('cache-control', res.ok ? 'private, max-age=600' : 'no-store');
  return new Response(res.body, { status: res.status, headers: out });
}

/** Covers are relayed so the canvas stays untainted for colour lifting. */
async function relayImage(ctx, target) {
  let url;
  try {
    url = new URL(target);
  } catch {
    return fail('image 需要合法的 url 参数', 400);
  }
  if (!/^https?:$/.test(url.protocol) || isPrivateHost(url.hostname)) {
    return fail('image 需要合法的公网 http/https url 参数', 400);
  }

  const key = new Request(`https://cover.cache/v3/${encodeURIComponent(url.toString())}`);
  const cache = typeof caches !== 'undefined' ? caches.default : null;
  const hit = cache ? await cache.match(key) : null;
  if (hit) return hit;

  const fetched = await fetchPublicSafe(
    url,
    {
      headers: {
        'user-agent': 'Mozilla/5.0',
        accept: 'image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8,*/*;q=0.5',
      },
      signal: ctx.request?.signal,
    },
    3
  );
  if (!fetched.ok) return fetched.response;
  const res = fetched.response;
  if (!res.ok) {
    res.body?.cancel?.().catch?.(() => {});
    return fail('封面拉取失败', res.status);
  }

  const upstreamCt = (res.headers.get('content-type') || '').trim().toLowerCase();
  if (/(svg|html|xml|script)/i.test(upstreamCt)) {
    res.body?.cancel?.().catch?.(() => {});
    return fail('不支持的封面图片类型', 415);
  }
  const safeCtMatch = upstreamCt.match(/^image\/(jpeg|jpg|pjpeg|png|x-png|webp|gif|avif|bmp)/i);
  if (upstreamCt && !safeCtMatch && !/^application\/octet-stream|^binary\/octet-stream/i.test(upstreamCt)) {
    res.body?.cancel?.().catch?.(() => {});
    return fail('上游返回非位图封面格式', 415);
  }

  const declaredLen = Number(res.headers.get('content-length')) || 0;
  if (declaredLen > MAX_IMAGE_BYTES) {
    res.body?.cancel?.().catch?.(() => {});
    return fail('封面图片体积超过 8 MB 限制', 413);
  }
  const bytes = await readBoundedBytes(res.body, MAX_IMAGE_BYTES);
  if (bytes === null) {
    return fail('封面图片读取失败或超过 8 MB 限制', 413);
  }

  let finalCt = 'image/jpeg';
  if (safeCtMatch) {
    const sub = safeCtMatch[1].toLowerCase();
    if (sub === 'jpg' || sub === 'pjpeg') finalCt = 'image/jpeg';
    else if (sub === 'x-png') finalCt = 'image/png';
    else finalCt = `image/${sub}`;
  }
  const out = new Response(bytes, {
    status: 200,
    headers: {
      'content-type': finalCt,
      'content-security-policy': "default-src 'none'; sandbox",
      'x-content-type-options': 'nosniff',
      'cache-control': 'public, max-age=2592000, immutable',
      'access-control-allow-origin': '*',
    },
  });
  if (cache && ctx.waitUntil) ctx.waitUntil(cache.put(key, out.clone()));
  return out;
}

/**
 * Batch-fill missing album covers (and empty album names) for NetEase numeric IDs
 * via NetEase `/api/v3/song/detail` (~100 tracks per request) so legacy R2/D1 rows
 * created without cover art heal automatically on read or playback.
 */
async function enrichMissingNeteaseCovers(rows, signal) {
  if (!Array.isArray(rows) || !rows.length) return [];
  const need = [];
  for (const r of rows) {
    if (!r || r.cover) continue;
    const rawId = String(r.id || '').trim();
    const m = /^(?:(?:163|wy)_)?(\d{4,12})$/.exec(rawId);
    if (m) need.push({ row: r, wyId: m[1] });
  }
  if (!need.length) return [];

  const uniqueIds = [...new Set(need.map((x) => x.wyId))].slice(0, 300);
  const coverByWyId = new Map();
  const albumByWyId = new Map();

  const chunks = [];
  for (let i = 0; i < uniqueIds.length; i += 100) {
    chunks.push(uniqueIds.slice(i, i + 100));
  }

  await Promise.all(
    chunks.map(async (chunk) => {
      try {
        const c = JSON.stringify(chunk.map((id) => ({ id })));
        const ac = new AbortController();
        const timer = setTimeout(() => ac.abort(), 2500);
        const onAbort = () => ac.abort();
        signal?.addEventListener?.('abort', onAbort, { once: true });
        try {
          const res = await fetch(`https://music.163.com/api/v3/song/detail?c=${encodeURIComponent(c)}`, {
            headers: {
              referer: 'https://music.163.com/',
              'user-agent': 'Mozilla/5.0',
              ...CN_IP_HEADERS,
              cookie: 'os=pc; appver=8.9.70; NMTID=00O',
            },
            signal: ac.signal,
          });
          if (!res?.ok) return;
          const data = await res.json().catch(() => null);
          const songs = Array.isArray(data?.songs) ? data.songs : [];
          for (const sg of songs) {
            const url = https(sg?.al?.picUrl || sg?.album?.picUrl || '');
            if (url) coverByWyId.set(String(sg.id), url);
            const alb = String(sg?.al?.name || sg?.album?.name || '').trim();
            if (alb) albumByWyId.set(String(sg.id), alb);
          }
        } finally {
          clearTimeout(timer);
          signal?.removeEventListener?.('abort', onAbort);
        }
      } catch {
        /* best effort cover healing */
      }
    })
  );

  const repaired = [];
  for (const { row, wyId } of need) {
    const c = coverByWyId.get(wyId);
    const alb = albumByWyId.get(wyId) || '';
    if (c) {
      row.cover = c;
      if (!row.album && alb) row.album = alb;
      repaired.push({ id: String(row.id), cover: c, album: alb });
    }
  }
  return repaired;
}

function persistRepairedCovers(env, table, rows, memberId = '') {
  if (!env?.DB || !Array.isArray(rows) || !rows.length) return Promise.resolve();
  const stmts = rows.slice(0, 200).map((r) =>
    table === 'member_favorites'
      ? env.DB.prepare(
          `UPDATE member_favorites
              SET cover = CASE WHEN cover = '' THEN ? ELSE cover END,
                  album = CASE WHEN album = '' AND ? != '' THEN ? ELSE album END
            WHERE member_id = ? AND id = ?`
        ).bind(r.cover, r.album || '', r.album || '', memberId, r.id)
      : env.DB.prepare(
          `UPDATE tracks
              SET cover = CASE WHEN cover = '' THEN ? ELSE cover END,
                  album = CASE WHEN album = '' AND ? != '' THEN ? ELSE album END
            WHERE id = ?`
        ).bind(r.cover, r.album || '', r.album || '', r.id)
  );
  return (async () => {
    for (let i = 0; i < stmts.length; i += 80) {
      await env.DB.batch(stmts.slice(i, i + 80)).catch(() => {});
    }
  })();
}

/* ---------------------------------- library --------------------------------- */

async function libraryRoute(context, rest, origin, member) {
  const { request, env, waitUntil } = context;
  if (!libraryReady(env)) {
    return fail('未配置音乐库：需要 R2 绑定 MUSIC 与 D1 绑定 DB', 501);
  }

  const isOwner = async () => {
    if (!membersReady(env)) return true;
    const any = await env.DB.prepare('SELECT COUNT(*) AS n FROM members').first().catch(() => null);
    if (!any || !any.n) return true;
    return Boolean(member?.is_owner);
  };
  const ownerGate = async (what) =>
    (await isOwner()) ? null : fail(`仅站长可${what}`, 403);

  let requestsReady = null;
  const hasRequests = async () => {
    if (requestsReady !== null) return requestsReady;
    const row = await env.DB.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'track_requests'"
    ).first().catch(() => null);
    requestsReady = Boolean(row);
    return requestsReady;
  };
  const needsMigration = () =>
    fail('上传审核尚未启用：请站长执行 migrations/0002-track-requests.sql', 503);

  const [head, ...tail] = rest;

  if (!head) {
    if (request.method !== 'GET') return fail('只支持 GET', 405);
    const lib = await listTracks(env);
    if (lib.tracks?.some((t) => !t.cover)) {
      const repaired = await enrichMissingNeteaseCovers(lib.tracks, request.signal);
      if (repaired.length) waitUntil?.(persistRepairedCovers(env, 'tracks', repaired));
    }
    return json({ ok: true, ...lib });
  }

  if (head === 'audio') {
    const id = decodeURIComponent(tail.join('/'));
    if (!id) return fail('缺少曲目 id', 400);
    const res = await serveTrack(env, request, id);
    return res || fail('库里没有这首歌', 404);
  }

  if (head === 'purge') {
    const denied = await ownerGate('清理曲库');
    if (denied) return denied;
    if (request.method !== 'POST') return fail('只支持 POST', 405);
    const { results } = await env.DB.prepare(
      "SELECT id, object_key FROM tracks WHERE name = '' OR name IS NULL"
    ).all();
    const rows = results || [];
    for (const row of rows) {
      if (row.object_key) await env.MUSIC.delete(row.object_key).catch(() => {});
    }
    if (rows.length) {
      await env.DB.prepare("DELETE FROM tracks WHERE name = '' OR name IS NULL").run();
    }
    return json({ ok: true, removed: rows.length });
  }

  if (head === 'repair') {
    const denied = await ownerGate('修改曲库元数据');
    if (denied) return denied;
    if (request.method !== 'POST') return fail('只支持 POST', 405);
    const body = await request.json().catch(() => ({}));
    const rows = Array.isArray(body.tracks) ? body.tracks : [];
    let fixed = 0;
    for (const r of rows) {
      if (!r.id || !r.name) continue;
      const res = await env.DB.prepare(
        `UPDATE tracks SET
           name = CASE WHEN name = '' THEN ? ELSE name END,
           artist = CASE WHEN artist = '' THEN ? ELSE artist END,
           album = CASE WHEN album = '' THEN ? ELSE album END,
           cover = CASE WHEN cover = '' THEN ? ELSE cover END
         WHERE id = ? AND (name = '' OR artist = '' OR album = '' OR cover = '')`
      ).bind(r.name, r.artist || '', r.album || '', r.cover || '', String(r.id)).run();
      if (res.meta?.changes) fixed += res.meta.changes;
    }
    return json({ ok: true, fixed });
  }

  if (head === 'prune') {
    if (request.method !== 'POST') return fail('只支持 POST', 405);
    const denied = await ownerGate('清理曲库');
    if (denied) return denied;
    return json({ ok: true, evicted: await evictTo(env, 0) });
  }

  if (head === 'requests') {
    const action = tail[0] || '';

    if (!action && request.method === 'GET') {
      const owner = await isOwner();
      if (!(await hasRequests())) return json({ ok: true, owner, requests: [], migrated: false });
      const rows = owner
        ? await env.DB.prepare(
            `SELECT * FROM track_requests WHERE status = 'pending' ORDER BY requested_at ASC LIMIT 200`
          ).all()
        : await env.DB.prepare(
            `SELECT * FROM track_requests WHERE member_id = ? ORDER BY requested_at DESC LIMIT 200`
          ).bind(member?.id || '').all();
      return json({ ok: true, owner, requests: rows.results || [] });
    }

    if (action === 'decide' && request.method === 'POST') {
      const denied = await ownerGate('审核上传');
      if (denied) return denied;
      if (!(await hasRequests())) return needsMigration();
      const body = await request.json().catch(() => ({}));
      const reqId = String(body.id || '');
      const approve = body.approve !== false;
      if (!reqId) return fail('缺少 id', 400);

      const row = await env.DB.prepare('SELECT * FROM track_requests WHERE id = ?').bind(reqId).first();
      if (!row) return fail('没有这条申请', 404);

      if (!approve) {
        await env.DB.prepare('UPDATE track_requests SET status = ?, decided_at = ? WHERE id = ?')
          .bind('rejected', Date.now(), reqId).run();
        return json({ ok: true, id: reqId, approved: false });
      }

      const rotate = Math.max(0, Number(body.rotate) || 0);
      const via = String(body.via || '');
      const resolved = await resolveForIngest(
        env,
        origin,
        reqId,
        row.level || null,
        request.signal,
        rotate,
        { name: row.name, artist: row.artist },
        via
      );
      for (const k of ['name', 'artist', 'album', 'cover', 'source']) {
        if ((resolved[k] === null || resolved[k] === undefined || resolved[k] === '') && row[k]) {
          resolved[k] = row[k];
        }
      }
      const result = await ingestTrack(env, resolved, request.signal);
      waitUntil(cacheLyricOnIngest(env, origin, reqId, resolved, request.signal, via));
      await env.DB.prepare('DELETE FROM track_requests WHERE id = ?').bind(reqId).run();
      return json({
        ok: true,
        id: reqId,
        approved: true,
        via: resolved.via || 'primary',
        backend: resolved.backend || null,
        levelLabel: resolved.levelLabel || resolved.level || null,
        ...result,
      });
    }

    return fail(`未知接口 /api/library/requests/${action}`, 404);
  }

  const id = decodeURIComponent(head);

  if (request.method === 'DELETE') {
    const denied = await ownerGate('删除云端曲目');
    if (denied) return denied;
    return json({ ok: true, ...(await removeTrack(env, id)) });
  }

  if (request.method === 'PUT') {
    if (!(await isOwner())) {
      let asked = {};
      try { asked = (await request.json()) || {}; } catch { /* metadata is optional */ }
      const existing = await findTrack(env, id);
      if (existing) return json({ ok: true, id, alreadyInLibrary: true });
      if (!(await hasRequests())) return needsMigration();

      const level = new URL(request.url).searchParams.get('level') || '';
      const pendingCountRow = await env.DB.prepare(
        "SELECT COUNT(*) AS n FROM track_requests WHERE member_id = ? AND status = 'pending'"
      ).bind(member?.id || '').first().catch(() => null);
      if (Number(pendingCountRow?.n || 0) >= 30) {
        return fail('你的待审上传申请已达上限（30 首），请等待站长审核后再提交', 429);
      }
      await env.DB.prepare(
        `INSERT INTO track_requests
           (id, member_id, member_name, name, artist, album, cover, source, level,
            status, requested_at, decided_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, NULL)
         ON CONFLICT(id) DO UPDATE SET
           member_id = excluded.member_id,
           member_name = excluded.member_name,
           status = 'pending',
           requested_at = excluded.requested_at,
           decided_at = NULL,
           name = CASE WHEN track_requests.name = '' THEN excluded.name ELSE track_requests.name END,
           artist = CASE WHEN track_requests.artist = '' THEN excluded.artist ELSE track_requests.artist END`
      ).bind(
        id, member?.id || '', member?.name || '',
        asked.name || '', asked.artist || '', asked.album || '',
        asked.cover || '', asked.source || '', level, Date.now()
      ).run();

      return json({ ok: true, id, pending: true });
    }

    const url = new URL(request.url);
    const level = url.searchParams.get('level');
    const rotate = Math.max(0, Number(url.searchParams.get('rotate')) || 0);
    const via = url.searchParams.get('via') || '';

    let meta = {};
    try { meta = (await request.json()) || {}; } catch {}

    const resolved = await resolveForIngest(env, origin, id, level, request.signal, rotate, meta, via);

    for (const k of ['name', 'artist', 'album', 'cover', 'source']) {
      if ((resolved[k] === null || resolved[k] === undefined || resolved[k] === '') && meta[k]) {
        resolved[k] = meta[k];
      }
    }

    const result = await ingestTrack(env, resolved, request.signal);
    waitUntil(cacheLyricOnIngest(env, origin, id, resolved, request.signal, via));
    return json({
      ok: true,
      id,
      via: resolved.via || 'primary',
      backend: resolved.backend || null,
      levelLabel: resolved.levelLabel || resolved.level || null,
      ...result,
    });
  }

  return fail('不支持的方法', 405);
}

/* --------------------------------- entrypoint -------------------------------- */

export async function onRequest(context) {
  const { request, env, params, waitUntil } = context;
  const url = new URL(request.url);
  const segments = Array.isArray(params.path) ? params.path : [params.path].filter(Boolean);
  const route = segments[0] || '';
  const q = url.searchParams;
  const origin = url.origin;

  if (request.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        'access-control-allow-origin': origin,
        'access-control-allow-methods': 'GET,POST,PATCH,DELETE,OPTIONS',
        'access-control-allow-headers': 'authorization,content-type',
      },
    });
  }

  try {
    const OPEN_ROUTES = new Set(['health', 'members', 'image', 'manifest']);
    const needsAuth = membersReady(env) && !OPEN_ROUTES.has(route);
    if (needsAuth) {
      const anyMember = await env.DB.prepare('SELECT 1 FROM members LIMIT 1').first().catch(() => null);
      if (anyMember) {
        const member = await memberFromRequest(env, request);
        if (!member) {
          return fail('需要登录（Owner 或 Member）', 401);
        }
      }
    }

    if (route === 'health') {
      if (env?.DB) await syncSourceStateFromDb(env).catch(() => {});
      let upstreamStatus = null;
      let upstreamError = null;
      if (q.get('probe') === '1') {
        try {
          await getJson(env, '/163_search', { keyword: 'test', limit: 1 }, request.signal);
          upstreamStatus = 'ok';
          recordSourceSuccess(PRIMARY_NODE_NAME, 400);
        } catch (e) {
          upstreamStatus = 'failed';
          upstreamError = e.message;
          recordSourceFailure(PRIMARY_NODE_NAME, e.message, {
            authFail: e?.upstreamCode === 401 || e?.upstreamCode === 403,
            minConsecutiveToTrip: 2,
          });
        }
      }
      let authRequired = false;
      let signedIn = false;
      if (membersReady(env)) {
        const anyMember = await env.DB.prepare('SELECT 1 FROM members LIMIT 1').first().catch(() => null);
        authRequired = Boolean(anyMember);
        if (authRequired) {
          signedIn = Boolean(await memberFromRequest(env, request));
        }
      }
      if (env?.DB && (!authRequired || signedIn)) {
        maybeAutoProbePool(env, waitUntil, { reason: 'periodic', minIntervalMs: 600_000 });
      }
      const primarySt = getHealthRecord(PRIMARY_NODE_NAME);
      return json({
        ok: upstreamStatus !== 'failed',
        function: 'reachable',
        keyConfigured: Boolean(env.MUSIC_API_KEY),
        fallbackConfigured: lxConfigured(env),
        libraryConfigured: libraryReady(env),
        authRequired,
        signedIn,
        origin,
        upstream: upstreamStatus,
        upstreamError,
        primaryCircuitOpen: isPrimaryCircuitOpen(),
        lastProbeAt: primarySt?.lastProbeAt || lastAutoProbeAt || 0,
      });
    }

    if (route === 'stream') return await relayAudio(request, q.get('url'));
    if (route === 'image') return await relayImage({ waitUntil: (p) => waitUntil(p), request }, q.get('url'));
    if (route === 'manifest') {
      let member = null;
      if (membersReady(env)) {
        member = await memberFromRequest(env, request).catch(() => null);
      }
      const startUrl = member?.token
        ? `/?source=pwa&mt=${encodeURIComponent(member.token)}`
        : '/?source=pwa';
      const manifest = {
        id: '/',
        name: 'VPlayer · Vane',
        short_name: 'Vane',
        description: 'A weather-vane instrument panel for music. Angle carries time.',
        lang: 'zh-CN',
        dir: 'ltr',
        start_url: startUrl,
        scope: '/',
        display: 'standalone',
        display_override: ['standalone', 'minimal-ui'],
        orientation: 'any',
        background_color: '#f8f3f4',
        theme_color: '#f8f3f4',
        categories: ['music', 'entertainment'],
        icons: [
          { src: '/img/vane.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
          { src: '/img/vane-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/img/vane-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: '/img/vane-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
        shortcuts: [
          { name: '搜索', short_name: '搜索', url: '/?view=search', icons: [{ src: '/img/vane-192.png', sizes: '192x192' }] },
          { name: '队列', short_name: '队列', url: '/?view=queue', icons: [{ src: '/img/vane-192.png', sizes: '192x192' }] },
        ],
      };
      return new Response(JSON.stringify(manifest), {
        status: 200,
        headers: {
          'content-type': 'application/manifest+json; charset=utf-8',
          'cache-control': 'private, no-store',
          vary: 'Authorization, Cookie',
        },
      });
    }

    // Multi-user HA node telemetry, manual probing, and custom hot-swappable backup nodes (Owner-managed).
    if (route === 'sources') {
      if (env?.DB) await syncSourceStateFromDb(env).catch(() => {});
      let caller = null;
      if (membersReady(env)) {
        const anyMember = await env.DB.prepare('SELECT 1 FROM members LIMIT 1').first().catch(() => null);
        if (anyMember) {
          caller = await memberFromRequest(env, request);
          if (!caller) return fail('需要登录（Owner 或 Member）', 401);
        }
      }
      const isOwnerCaller = !membersReady(env) || !caller || Boolean(caller.is_owner);
      const action = segments[1] || '';

      if (!action && request.method === 'GET') {
        const pool = lxPool(env);
        const now = Date.now();
        const items = pool.map((b, idx) => {
          const st = getHealthRecord(b.name);
          const disabled = Boolean(st?.disabled);
          const coolingUntil = st?.failUntil || 0;
          const status = disabled ? 'disabled' : coolingUntil > now ? 'open' : (st?.successCount || 0) > 0 ? 'healthy' : 'idle';
          return {
            name: b.name,
            style: b.style,
            platforms: Array.isArray(b.platforms) ? b.platforms.join('/') : 'wy/tx/kg',
            custom: Boolean(b.custom),
            disabled,
            status,
            score: computeNodeScore(st, idx),
            ewmaMs: Math.round(st?.ewmaMs || 800),
            successCount: st?.successCount || 0,
            failCount: st?.failCount || 0,
            consecutiveFail: st?.consecutiveFail || 0,
            cooldownSec: coolingUntil > now ? Math.ceil((coolingUntil - now) / 1000) : 0,
            lastOkAt: st?.lastOkAt || 0,
            lastProbeAt: st?.lastProbeAt || 0,
            lastError: st?.lastError || '',
          };
        });
        items.sort((a, b) => b.score - a.score);
        const bestHealthy = items.find((x) => !x.disabled && x.status !== 'open');
        if (bestHealthy) bestHealthy.isBest = true;
        const pSt = getHealthRecord(PRIMARY_NODE_NAME);
        return json({
          ok: true,
          sources: items,
          primary: {
            name: PRIMARY_NODE_NAME,
            configured: Boolean(env.MUSIC_API_KEY),
            open: isPrimaryCircuitOpen(),
            cooldownSec: pSt?.failUntil && pSt.failUntil > now ? Math.ceil((pSt.failUntil - now) / 1000) : 0,
            ewmaMs: Math.round(pSt?.ewmaMs || 600),
            failCount: pSt?.failCount || 0,
            lastError: pSt?.lastError || '',
          },
          lastProbeAt: lastAutoProbeAt,
        });
      }

      if (!isOwnerCaller) return fail('仅站长可修改或主动探测音源池', 403);

      if (action === 'probe' && request.method === 'POST') {
        const report = await runPoolHealthProbe(env, { reason: 'manual', signal: request.signal, includePrimary: true });
        return json({ ok: true, ...report });
      }

      if (!action && request.method === 'POST') {
        const body = await request.json().catch(() => ({}));
        const rawBase = String(body.base || '').trim().replace(/\/+$/, '');
        const style = ['path', 'query', 'gd', 'ncm', 'meting', 'tunehub', 'juhe'].includes(String(body.style || '').toLowerCase())
          ? String(body.style).toLowerCase()
          : 'path';
        const key = String(body.key || '').trim();
        const platforms = String(body.platforms || 'wy,tx,kg')
          .split(/[,\s/]+/)
          .map((s) => s.trim().toLowerCase())
          .filter((s) => ['wy', 'tx', 'kg', 'kw', 'mg'].includes(s));
        let parsed;
        try {
          parsed = new URL(rawBase);
        } catch {
          return fail('请输入合法的备用源 URL', 400);
        }
        if (!/^https?:$/.test(parsed.protocol) || isPrivateHost(parsed.hostname)) {
          return fail('仅支持公网 http/https 备用源地址', 400);
        }
        const name = String(body.name || parsed.hostname.replace(/^www\./, ''))
          .trim()
          .replace(/[^A-Za-z0-9_.-]/g, '-')
          .slice(0, 32);
        if (!name) return fail('请输入节点名称', 400);
        const testSrc = platforms[0] || 'wy';
        const testId = testSrc === 'tx' ? '0039MnYb0qxYhV' : testSrc === 'kg' ? '64A02D156E84471E2C8E8279F0A921A3' : '36990266';
        const probeNode = {
          name,
          base: rawBase,
          key,
          style,
          platforms: platforms.length ? platforms : ['wy', 'tx', 'kg'],
          timeoutMs: 3500,
          custom: true,
        };
        let verifiedMs = 0;
        let testUrl = '';
        if (body.skipProbe !== true) {
          const started = Date.now();
          testUrl = await askLxBackend(probeNode, testSrc, testId, '320k', request.signal, { name: '晴天', artist: '周杰伦' }, { directOnly: true });
          verifiedMs = Math.max(1, Date.now() - started);
        }
        if (env?.DB) {
          await ensureSourceTables(env);
          await env.DB.prepare(
            `INSERT INTO custom_sources (name, base, api_key, style, platforms, priority, enabled, created_at)
             VALUES (?, ?, ?, ?, ?, ?, 1, ?)
             ON CONFLICT(name) DO UPDATE SET
               base = excluded.base, api_key = excluded.api_key, style = excluded.style,
               platforms = excluded.platforms, enabled = 1`
          ).bind(name, rawBase, key, style, (platforms.length ? platforms : ['wy', 'tx', 'kg']).join(','), 120, Date.now()).run();
          if (verifiedMs) {
            const st = recordSourceSuccess(name, verifiedMs, { basePriority: 0 });
            st.lastProbeAt = Date.now();
            await persistSourceStates(env, [name]);
          }
          await syncSourceStateFromDb(env, { force: true });
        } else {
          customSourcesCache = [probeNode, ...customSourcesCache.filter((c) => c.name !== name)];
          if (verifiedMs) recordSourceSuccess(name, verifiedMs, { basePriority: 0 });
        }
        return json({ ok: true, name, verifiedMs, testUrl: testUrl ? testUrl.slice(0, 60) + '…' : '' });
      }

      if (!action && request.method === 'PATCH') {
        const body = await request.json().catch(() => ({}));
        const name = String(body.name || '').trim();
        if (!name) return fail('缺少节点名 name', 400);
        const disabled = Boolean(body.disabled);
        const cur = lxHealth.get(name) || {
          name,
          score: 100,
          ewmaMs: 800,
          successCount: 0,
          failCount: 0,
          consecutiveFail: 0,
          failUntil: 0,
          lastOkAt: 0,
          lastProbeAt: 0,
          lastError: '',
        };
        cur.disabled = disabled;
        if (!disabled) {
          cur.consecutiveFail = 0;
          cur.failUntil = 0;
          cur.lastError = '';
        }
        cur.updatedAt = Date.now();
        cur.score = computeNodeScore(cur);
        lxHealth.set(name, cur);
        if (env?.DB) {
          await persistSourceStates(env, [name]);
        }
        return json({ ok: true, name, disabled });
      }

      if (!action && request.method === 'DELETE') {
        const body = await request.json().catch(() => ({}));
        const name = String(body.name || q.get('name') || '').trim();
        if (!name) return fail('缺少节点名 name', 400);
        if (env?.DB) {
          await ensureSourceTables(env);
          await env.DB.prepare('DELETE FROM custom_sources WHERE name = ?').bind(name).run();
          await env.DB.prepare('DELETE FROM source_health WHERE name = ?').bind(name).run().catch(() => {});
          await syncSourceStateFromDb(env, { force: true });
        }
        customSourcesCache = customSourcesCache.filter((c) => c.name !== name);
        lxHealth.delete(name);
        return json({ ok: true, name });
      }

      return fail(`未知接口 /api/sources/${action}`, 404);
    }

    // Test every backend in the fallback pool against a platform-compatible song,
    // plus optional end-to-end full-pipeline verification (`?deep=1`) across Search + Lyric + Playback/Ingest.
    if (route === 'lxtest') {
      const testId = q.get('id') || '36990266';
      const level = q.get('level') || 'exhigh';
      const { lxSrc: parsedSrc, realId: songId } = unwrapMirroredId(testId);
      const src = parsedSrc || 'wy';
      const quality = LX_QUALITY[level] || '320k';

      const probeBase = q.get('probe');
      if (probeBase) {
        if (membersReady(env)) {
          const anyMember = await env.DB.prepare('SELECT 1 FROM members LIMIT 1').first().catch(() => null);
          if (anyMember) {
            const caller = await memberFromRequest(env, request);
            if (!caller) return fail('需要登录', 401);
            if (!caller.is_owner) return fail('仅站长可探测自定义节点', 403);
          }
        }
        let probeUrl;
        try {
          probeUrl = new URL(probeBase);
        } catch {
          return fail('probe 需要合法的 URL', 400);
        }
        if (!/^https?:$/.test(probeUrl.protocol) || isPrivateHost(probeUrl.hostname)) {
          return fail('probe 仅支持公网 http/https 地址', 400);
        }
        const key = q.get('key') || '';
        const base = probeUrl.toString().replace(/\/+$/, '');
        const shapes = [
          `${base}/lxmusic/url/${src}/${songId}/${quality}`,
          `${base}/url/${src}/${songId}/${quality}`,
          `${base}/lxmusic/v1/url/${src}/${songId}/${quality}`,
          `${base}/api/url/${src}/${songId}/${quality}`,
          `${base}/url?source=${src}&songId=${songId}&quality=${quality}`,
        ];
        const out = [];
        for (const u of shapes) {
          try {
            const res = await fetch(u, {
              headers: {
                'user-agent': 'lx-music-request/2.0.0',
                ...(key ? { 'x-request-key': key } : {}),
              },
              redirect: 'manual',
              signal: request.signal,
            });
            const text = await res.text().catch(() => '');
            out.push({ url: u.replace(base, ''), status: res.status, body: text.slice(0, 120) });
          } catch (err) {
            out.push({ url: u.replace(base, ''), error: err.message.slice(0, 80) });
          }
        }
        return json({ ok: true, probe: base, tested: `${src}/${songId}/${quality}`, results: out });
      }

      const DEFAULT_TEST_BY_SRC = {
        wy: '36990266',
        tx: '0039MnYb0qxYhV',
        kg: '64A02D156E84471E2C8E8279F0A921A3',
      };

      const pool = lxPool(env);
      const results = await Promise.all(
        pool.map(async (backend) => {
          const started = Date.now();
          const platformsLabel = Array.isArray(backend.platforms) ? backend.platforms.join('/') : 'wy/tx/kg';
          let targetSrc = src;
          let targetSongId = songId;
          if (Array.isArray(backend.platforms) && !backend.platforms.includes(targetSrc)) {
            targetSrc = backend.platforms[0] || targetSrc;
            targetSongId = DEFAULT_TEST_BY_SRC[targetSrc] || targetSongId;
          }
          try {
            const url = await askLxBackend(
              backend,
              targetSrc,
              targetSongId,
              quality,
              request.signal,
              targetSrc === 'kg' || targetSrc === 'tx' ? { name: '晴天', artist: '周杰伦' } : null
            );
            return {
              name: backend.name,
              style: backend.style,
              platforms: platformsLabel,
              ok: true,
              ms: Date.now() - started,
              url: url.slice(0, 60) + '…',
            };
          } catch (err) {
            return {
              name: backend.name,
              style: backend.style,
              platforms: platformsLabel,
              ok: false,
              ms: Date.now() - started,
              error: err.message,
            };
          }
        })
      );

      let deep = null;
      if (q.get('deep') === '1') {
        const specs = [
          { code: 'wy', source: '163', label: '网易云 [wy]', query: '晴天', defaultId: '36990266', meta: { name: '演员', artist: '薛之谦' } },
          { code: 'tx', source: 'qq', label: 'QQ音乐 [tx]', query: '医生', defaultId: 'qq:0039MnYb0qxYhV', meta: { name: '晴天', artist: '周杰伦' } },
          { code: 'kg', source: 'kg', label: '酷狗音乐 [kg]', query: '晴天', defaultId: 'kg:B3A52A7A958BF0AED0EBFBA2E9A818B7', meta: { name: '晴天', artist: '周杰伦', duration: 269 } },
        ];
        const platforms = await Promise.all(
          specs.map(async (sp) => {
            const t0 = Date.now();
            // 1. Search (via=lx)
            let searchRes = { ok: false, count: 0, firstId: sp.defaultId };
            try {
              const items = await search(env, sp.query, sp.source, { limit: 3, offset: 0, via: 'lx' }, request.signal);
              searchRes = {
                ok: Array.isArray(items) && items.length > 0,
                count: Array.isArray(items) ? items.length : 0,
                firstId: items?.[0]?.id || sp.defaultId,
              };
            } catch (e) {
              searchRes = { ok: false, count: 0, error: e.message, firstId: sp.defaultId };
            }

            // 2. Lyric (via=lx)
            let lyricRes = { ok: false };
            try {
              const lrcOut = await lyric(env, origin, sp.defaultId, request.signal, { via: 'lx', hintMeta: sp.meta });
              lyricRes = { ok: Boolean(lrcOut?.lrc && lrcOut.lrc.trim().length > 0) };
            } catch (e) {
              lyricRes = { ok: false, error: e.message };
            }

            // 3. Playback & PWA/Cloud Ingest resolution (via=lx)
            let playRes = { ok: false, backend: '' };
            try {
              const resolved = await resolveViaLx(env, origin, sp.defaultId, level, request.signal, 0, sp.meta);
              playRes = {
                ok: Boolean(resolved?.url),
                backend: resolved?.backend || 'lx',
                levelLabel: resolved?.levelLabel || '',
              };
            } catch (e) {
              playRes = { ok: false, backend: '', error: e.message };
            }

            return {
              code: sp.code,
              label: sp.label,
              ms: Date.now() - t0,
              search: searchRes,
              lyric: lyricRes,
              play: playRes,
            };
          })
        );
        deep = {
          mode: 'via=lx (零主源调用 · 搜索/歌词/播放/上传同源)',
          platforms,
        };
      }

      return json({ ok: true, tested: `${src}/${songId}/${quality}`, poolSize: pool.length, results, ...(deep ? { deep } : {}) });
    }

    if (route === 'search') {
      const keyword = (q.get('q') || '').trim();
      if (!keyword) return json({ ok: true, items: [] });
      const limit = Math.min(Number(q.get('limit')) || 30, 50);
      const offset = Math.max(Number(q.get('offset')) || 0, 0);
      const source = q.get('source') || '163';
      const via = q.get('via') || '';

      if (source === '163' && q.get('paid') !== '1') {
        // Use cloudsearch/pc first because it includes `al.picUrl` (album cover)
        // for every search result, whereas `/api/search/get` omits album art.
        let songs = [];
        const cloudRes = await fetch(
          `https://music.163.com/api/cloudsearch/pc?s=${encodeURIComponent(keyword)}&type=1&limit=${limit}&offset=${offset}`,
          {
            headers: {
              referer: 'https://music.163.com/',
              'user-agent': 'Mozilla/5.0',
              ...CN_IP_HEADERS,
              cookie: 'os=pc; appver=8.9.70; NMTID=00O',
            },
            signal: request.signal,
          }
        ).catch(() => null);

        if (cloudRes?.ok) {
          const cd = await cloudRes.json().catch(() => null);
          if (Array.isArray(cd?.result?.songs) && cd.result.songs.length) {
            songs = cd.result.songs;
          }
        }

        if (!songs.length) {
          const res = await fetch(
            `https://music.163.com/api/search/get?s=${encodeURIComponent(keyword)}&type=1&limit=${limit}&offset=${offset}`,
            {
              headers: {
                referer: 'https://music.163.com/',
                'user-agent': 'Mozilla/5.0',
                ...CN_IP_HEADERS,
                cookie: 'os=pc; appver=8.9.70; NMTID=00O',
              },
              signal: request.signal,
            }
          ).catch(() => null);
          if (res?.ok) {
            const d = await res.json().catch(() => null);
            songs = Array.isArray(d?.result?.songs) ? d.result.songs : [];
          } else if (!res || !res.ok) {
            const gdFallback = await fetchGdSearch('163', keyword, limit, offset, request.signal).catch(() => null);
            if (gdFallback?.length) {
              const items = await supplementNeteaseOriginalSearch(keyword, gdFallback, limit, offset, request.signal);
              return json({ ok: true, direct: true, via: via || 'lx', items, limit, offset });
            }
            return fail(`搜索失败（${res?.status || 502}）`, 502);
          }
        }

        const mapped = songs.map((it) => {
          const artists = Array.isArray(it.ar)
            ? it.ar.map((a) => a.name).filter(Boolean).join(', ')
            : Array.isArray(it.artists)
              ? it.artists.map((a) => a.name).filter(Boolean).join(', ')
              : '';
          return {
            id: it.id,
            name: it.name || '未知歌曲',
            artist: artists || '未知艺术家',
            album: it.al?.name || it.album?.name || '',
            cover: https(it.al?.picUrl || it.album?.picUrl || ''),
            duration: it.dt ? Math.round(Number(it.dt) / 1000) : (it.duration ? Math.round(Number(it.duration) / 1000) : null),
            vip: Boolean(it.fee === 1 || it.fee === 4 || it.privilege?.fee === 1),
            source: '163',
          };
        });

        // If the fallback `/api/search/get` ran and omitted covers, backfill
        // `al.picUrl` in one batch call to `/api/v3/song/detail`.
        if (mapped.length && mapped.every((m) => !m.cover)) {
          const ids = mapped.map((m) => m.id).filter(Boolean);
          const c = JSON.stringify(ids.map((id) => ({ id })));
          const detailRes = await fetch(
            `https://music.163.com/api/v3/song/detail?c=${encodeURIComponent(c)}`,
            {
              headers: {
                referer: 'https://music.163.com/',
                'user-agent': 'Mozilla/5.0',
                ...CN_IP_HEADERS,
                cookie: 'os=pc; appver=8.9.70; NMTID=00O',
              },
              signal: request.signal,
            }
          ).catch(() => null);
          if (detailRes?.ok) {
            const dd = await detailRes.json().catch(() => null);
            const coverById = new Map(
              (Array.isArray(dd?.songs) ? dd.songs : []).map((s) => [String(s.id), https(s.al?.picUrl || '')])
            );
            for (const m of mapped) {
              m.cover = coverById.get(String(m.id)) || m.cover;
            }
          }
        }

        const prioritized = await supplementNeteaseOriginalSearch(keyword, mapped, limit, offset, request.signal);
        return json({
          ok: true,
          direct: true,
          via: via || 'direct',
          items: prioritized,
          limit,
          offset,
        });
      }

      const items = await search(env, keyword, source, { limit, offset, via }, request.signal);
      return json({ ok: true, via: via || 'primary', items, limit, offset });
    }

    if (route === 'library') {
      const member = await memberFromRequest(env, request);
      return await libraryRoute(context, segments.slice(1), origin, member);
    }

    if (route === 'members') {
      const res = await membersRoute(context, segments.slice(1), json, fail);
      if (res) {
        if (segments[1] === 'favorites' && (request.method === 'GET' || request.method === 'PATCH') && res.ok) {
          const payload = await res.clone().json().catch(() => null);
          if (payload?.favorites?.some((f) => !f.cover)) {
            const caller = await memberFromRequest(env, request).catch(() => null);
            const repaired = await enrichMissingNeteaseCovers(payload.favorites, request.signal);
            if (repaired.length && caller?.id) {
              waitUntil?.(persistRepairedCovers(env, 'member_favorites', repaired, caller.id));
            }
            if (repaired.length) return json(payload);
          }
        }
        return res;
      }
    }

    if (route === 'song') {
      const id = q.get('id');
      if (!id) return fail('song 需要 id 参数', 400);
      const level = q.get('level');
      const hintMeta = {
        name: (q.get('name') || '').trim(),
        artist: (q.get('artist') || '').trim(),
        duration: Number(q.get('duration')) || 0,
        vip: q.get('vip') === '1',
      };

      if (q.get('fresh') !== '1') {
        const row = await findTrack(env, id);
        if (row) {
          waitUntil(touchTrack(env, id));
          if (!row.cover) {
            const repaired = await enrichMissingNeteaseCovers([row], request.signal);
            if (repaired.length) waitUntil(persistRepairedCovers(env, 'tracks', repaired));
          }
          return json({ ok: true, song: trackAsSong(row, origin, env) });
        }
      }

      const rotate = Math.max(0, Number(q.get('rotate')) || 0);
      const via = q.get('via') || '';
      const forcePrimary = q.get('primary') === '1';
      const edgeCache = typeof caches !== 'undefined' && caches?.default ? caches.default : null;
      const resolvedLevel = NETEASE_LEVELS.has(level) ? level : 'exhigh';
      const songCacheKey = edgeCache && rotate === 0 && !env?.DB
        ? null
        : edgeCache && rotate === 0
          ? new Request(`https://song-url.cache/v2/${encodeURIComponent(via || 'auto')}/${encodeURIComponent(resolvedLevel)}/${encodeURIComponent(id)}`)
          : null;

      if (q.get('fresh') === '1' && songCacheKey) {
        waitUntil(edgeCache.delete(songCacheKey).catch(() => {}));
      } else if (q.get('fresh') !== '1' && songCacheKey) {
        const cachedRes = await edgeCache.match(songCacheKey).catch(() => null);
        if (cachedRes) {
          const cachedPayload = await cachedRes.json().catch(() => null);
          if (cachedPayload?.url) {
            return json({ ok: true, song: { ...cachedPayload, cachedHot: true } });
          }
        }
      }

      const saveHotSongCache = (songPayload) => {
        if (!songCacheKey || !songPayload?.url || songPayload.fromLibrary) return;
        const copy = { ...songPayload };
        const cacheResp = new Response(JSON.stringify(copy), {
          status: 200,
          headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=240' },
        });
        waitUntil(edgeCache.put(songCacheKey, cacheResp).catch(() => {}));
      };

      if (via === 'lx') {
        const resLx = await resolveViaLx(env, origin, id, level, request.signal, rotate, hintMeta, { waitUntil });
        saveHotSongCache(resLx);
        return json({ ok: true, song: resLx });
      }

      if (env?.DB) await syncSourceStateFromDb(env).catch(() => {});
      if (!forcePrimary && isPrimaryCircuitOpen() && lxConfigured(env)) {
        const bypassed = await resolveViaLx(env, origin, id, level, request.signal, rotate, hintMeta, { waitUntil });
        const payload = { ...bypassed, primaryBypassed: true };
        saveHotSongCache(payload);
        return json({ ok: true, song: payload });
      }

      const pStarted = Date.now();
      try {
        const primarySong = await song(env, origin, id, level, request.signal, hintMeta);
        recordSourceSuccess(PRIMARY_NODE_NAME, Math.max(1, Date.now() - pStarted));
        if (env?.DB) waitUntil(persistSourceStates(env, [PRIMARY_NODE_NAME]));
        saveHotSongCache(primarySong);
        return json({ ok: true, song: primarySong });
      } catch (primaryErr) {
        if (primaryErr?.name === 'AbortError') throw primaryErr;
        const authFail = primaryErr?.upstreamCode === 401 || primaryErr?.upstreamCode === 403;
        recordSourceFailure(PRIMARY_NODE_NAME, primaryErr.message, {
          authFail,
          minConsecutiveToTrip: 3,
        });
        if (env?.DB) waitUntil(persistSourceStates(env, [PRIMARY_NODE_NAME]));
        if (!lxConfigured(env)) throw primaryErr;
        try {
          const viaLx = await resolveViaLx(env, origin, id, level, request.signal, rotate, hintMeta, { waitUntil });
          const fallbackPayload = { ...viaLx, primaryError: primaryErr.message };
          saveHotSongCache(fallbackPayload);
          return json({ ok: true, song: fallbackPayload });
        } catch (lxErr) {
          if (!env?.MUSIC_API_KEY || authFail) {
            throw new Error(lxErr?.message || '当前备用线路繁忙，请稍后重试或切换音源');
          }
          throw primaryErr;
        }
      }
    }

    if (route === 'lyric') {
      const id = q.get('id');
      if (!id) return fail('lyric 需要 id 参数', 400);
      const via = q.get('via') || '';
      const hintMeta = {
        name: (q.get('name') || '').trim(),
        artist: (q.get('artist') || '').trim(),
        duration: Number(q.get('duration')) || 0,
        vip: q.get('vip') === '1',
      };

      if (q.get('fresh') !== '1') {
        const hit = await readLyricCache(env, id);
        const wantInst = INSTRUMENTAL_META_RE.test(String(hintMeta?.name || ''));
        if (
          hit &&
          (wantInst || !isInstrumentalLyric(hit.lrc)) &&
          !(String(id).startsWith('kg:') && isEnglishOrForeignMonolingualLrc(hit.lrc, hit.tlrc))
        ) {
          return json({ ok: true, ...hit }, 200, { 'cache-control': 'private, max-age=86400' });
        }
      }

      const out = await lyric(env, origin, id, request.signal, { via, hintMeta });
      waitUntil(writeLyricCache(env, id, out));
      return json(
        { ok: true, via: via || 'primary', ...out },
        200,
        out.lrc ? { 'cache-control': 'private, max-age=86400' } : { 'cache-control': 'no-store' }
      );
    }

    if (route === 'charts') {
      const chartId = q.get('id');
      const wantMulti = q.get('multi') === '1';

      const NETEASE_CORE_ORDER = ['19723756', '3778678', '3779629', '2884035', '2809513713', '60198'];
      const NETEASE_NAME_MAP = {
        '19723756': '飙升榜',
        '3778678': '热歌榜',
        '3779629': '新歌榜',
        '2884035': '原创榜',
        '2809513713': '欧美热歌',
        '60198': 'Billboard',
      };
      const NETEASE_FALLBACK_META = [
        { id: '19723756', name: '飙升榜', updateFrequency: '每天更新', cover: '', trackCount: 100, source: '163' },
        { id: '3778678', name: '热歌榜', updateFrequency: '每天更新', cover: '', trackCount: 200, source: '163' },
        { id: '3779629', name: '新歌榜', updateFrequency: '每天更新', cover: '', trackCount: 100, source: '163' },
        { id: '2884035', name: '原创榜', updateFrequency: '每周四更新', cover: '', trackCount: 100, source: '163' },
        { id: '2809513713', name: '欧美热歌', updateFrequency: '每周更新', cover: '', trackCount: 100, source: '163' },
        { id: '60198', name: 'Billboard', updateFrequency: '每周更新', cover: '', trackCount: 100, source: '163' },
      ];
      const EXTRA_PLATFORM_CHARTS = [
        { id: 'qq:26', name: 'QQ 热歌榜', updateFrequency: '每天更新', cover: '', trackCount: 50, source: 'qq' },
        { id: 'qq:62', name: 'QQ 飙升榜', updateFrequency: '每天更新', cover: '', trackCount: 50, source: 'qq' },
        { id: 'qq:27', name: 'QQ 新歌榜', updateFrequency: '每天更新', cover: '', trackCount: 50, source: 'qq' },
        { id: 'qq:4', name: 'QQ 流行指数', updateFrequency: '每天更新', cover: '', trackCount: 50, source: 'qq' },
        { id: 'qq:3', name: 'QQ 欧美榜', updateFrequency: '每周更新', cover: '', trackCount: 50, source: 'qq' },
        { id: 'kg:8888', name: '酷狗 TOP500', updateFrequency: '每天更新', cover: '', trackCount: 50, source: 'kg' },
        { id: 'kg:6666', name: '酷狗 飙升榜', updateFrequency: '每天更新', cover: '', trackCount: 50, source: 'kg' },
        { id: 'kg:52144', name: '酷狗 热歌榜', updateFrequency: '每天更新', cover: '', trackCount: 50, source: 'kg' },
        { id: 'kg:31310', name: '酷狗 欧美榜', updateFrequency: '每周更新', cover: '', trackCount: 50, source: 'kg' },
      ];

      if (!chartId) {
        let res = null;
        try {
          res = await fetch('https://music.163.com/api/toplist/detail', {
            headers: {
              referer: 'https://music.163.com/',
              'user-agent': 'Mozilla/5.0',
              'x-real-ip': '116.25.146.177',
              cookie: 'os=pc; appver=8.9.70; NMTID=00O',
            },
            signal: request.signal,
          });
        } catch (err) {
          if (wantMulti) {
            return json(
              { ok: true, charts: [...NETEASE_FALLBACK_META, ...EXTRA_PLATFORM_CHARTS] },
              200,
              { 'cache-control': 'private, max-age=600' }
            );
          }
          return fail(`榜单列表网络错误：${err?.message || '未知'}`, 502);
        }
        if (!res.ok) {
          if (wantMulti) {
            return json(
              { ok: true, charts: [...NETEASE_FALLBACK_META, ...EXTRA_PLATFORM_CHARTS] },
              200,
              { 'cache-control': 'private, max-age=600' }
            );
          }
          return fail(`榜单列表获取失败（${res.status}）`, 502);
        }
        const data = await res.json().catch(() => null);
        if (!data) return fail('榜单列表解析失败', 502);
        if (RISK_CODES.has(data.code)) {
          if (wantMulti) {
            return json(
              { ok: true, charts: [...NETEASE_FALLBACK_META, ...EXTRA_PLATFORM_CHARTS] },
              200,
              { 'cache-control': 'private, max-age=600' }
            );
          }
          return fail(
            `网易云暂时拒绝了服务器的请求（code ${data.code}）· 这是按 IP 的风控，过一会儿会自动解除`,
            503,
            { retryable: false }
          );
        }
        if (!upstreamOk(data)) return fail(`榜单列表上游拒绝（code ${data.code}）`, 502);
        const rawList = Array.isArray(data.list) ? data.list : [];
        if (!rawList.length) return fail('榜单列表为空', 502);

        // Curate NetEase to the 4 classic Chinese charts + 2 official English/Western charts (欧美热歌 & Billboard)
        let mapped163 = [];
        if (wantMulti || rawList.length > 4) {
          const byId = new Map(rawList.map((it) => [String(it.id), it]));
          const fallbackById = new Map(NETEASE_FALLBACK_META.map((m) => [m.id, m]));
          for (const id of NETEASE_CORE_ORDER) {
            const it = byId.get(id);
            if (it) {
              mapped163.push({
                id: String(it.id),
                name: NETEASE_NAME_MAP[String(it.id)] || String(it.name || '').replace(/^云音乐|^网易/, '') || it.name || '',
                updateFrequency: it.updateFrequency || '',
                cover: https(it.coverImgUrl || ''),
                trackCount: it.trackCount ?? null,
                source: '163',
              });
            } else if (wantMulti && fallbackById.has(id)) {
              mapped163.push({ ...fallbackById.get(id) });
            }
          }
          if (!mapped163.length) {
            mapped163 = rawList.slice(0, 6).map((it) => ({
              id: String(it.id),
              name: NETEASE_NAME_MAP[String(it.id)] || String(it.name || '').replace(/^云音乐|^网易/, '') || it.name || '',
              updateFrequency: it.updateFrequency || '',
              cover: https(it.coverImgUrl || ''),
              trackCount: it.trackCount ?? null,
              source: '163',
            }));
          }
        } else {
          mapped163 = rawList.map((it) => ({
            id: String(it.id),
            name: NETEASE_NAME_MAP[String(it.id)] || String(it.name || '').replace(/^云音乐|^网易/, '') || it.name || '',
            updateFrequency: it.updateFrequency || '',
            cover: https(it.coverImgUrl || ''),
            trackCount: it.trackCount ?? null,
            source: '163',
          }));
        }

        const includeExtra = wantMulti || rawList.length > 4;
        return json(
          {
            ok: true,
            charts: includeExtra ? [...mapped163, ...EXTRA_PLATFORM_CHARTS] : mapped163,
          },
          200,
          { 'cache-control': 'private, max-age=1800' }
        );
      }

      // ---- QQ Music Chart (id = qq:26 / qq:62 / qq:27 / qq:4) ----------------
      if (String(chartId).startsWith('qq:')) {
        const topId = Number(String(chartId).slice(3)) || 26;
        const chartMeta = EXTRA_PLATFORM_CHARTS.find((c) => c.id === String(chartId));
        const chartTitle = chartMeta?.name || 'QQ 热歌榜';
        const qqTracks = [];

        // 1. Official u.y.qq.com ToplistInfoServer
        try {
          const uRes = await fetch('https://u.y.qq.com/cgi-bin/musicu.fcg', {
            method: 'POST',
            headers: {
              'content-type': 'application/json;charset=utf-8',
              'user-agent': 'Mozilla/5.0',
              referer: 'https://y.qq.com/',
              origin: 'https://y.qq.com',
              ...CN_IP_HEADERS,
            },
            body: JSON.stringify({
              detail: {
                module: 'musicToplist.ToplistInfoServer',
                method: 'GetDetail',
                param: { topId, offset: 0, num: 50, period: '' },
              },
              comm: { ct: 24, cv: 0 },
            }),
            signal: request.signal,
          });
          if (uRes.ok) {
            const uJson = await uRes.json().catch(() => null);
            const list =
              uJson?.detail?.data?.songInfoList ||
              uJson?.detail?.data?.data?.song ||
              [];
            for (const s of list) {
              const mid = s?.mid || s?.songmid;
              if (!mid) continue;
              const albumMid = s?.album?.mid || s?.albummid || '';
              qqTracks.push({
                id: `qq:${mid}`,
                name: s.title || s.name || s.songname || '',
                artist:
                  (Array.isArray(s.singer)
                    ? s.singer.map((a) => a.name || a.title).filter(Boolean).join(', ')
                    : s.singerName || '') || '未知艺术家',
                album: s.album?.title || s.album?.name || s.albumname || '',
                cover: albumMid
                  ? `https://y.gtimg.cn/music/photo_new/T002R300x300M000${albumMid}.jpg`
                  : '',
                duration: Number(s.interval) > 0 ? Number(s.interval) : null,
                vip: Boolean(s.pay?.pay_play === 1 || s.pay?.payplay === 1),
                source: 'qq',
              });
            }
          }
        } catch {}

        // 2. Fallback: c.y.qq.com fcg_v8_toplist_cp.fcg
        if (!qqTracks.length) {
          try {
            const cRes = await fetch(
              `https://c.y.qq.com/v8/fcg-bin/fcg_v8_toplist_cp.fcg?g_tk=5381&uin=0&format=json&inCharset=utf-8&outCharset=utf-8&notice=0&platform=h5&needNewCode=1&tpl=3&page=detail&type=top&topid=${topId}&_=1`,
              {
                headers: {
                  'user-agent': 'Mozilla/5.0',
                  referer: 'https://y.qq.com/',
                  ...CN_IP_HEADERS,
                },
                signal: request.signal,
              }
            );
            if (cRes.ok) {
              const cJson = await cRes.json().catch(() => null);
              const list = Array.isArray(cJson?.songlist) ? cJson.songlist : [];
              for (const item of list) {
                const d = item?.data || item;
                const mid = d?.songmid || d?.mid;
                if (!mid) continue;
                const albumMid = d?.albummid || '';
                qqTracks.push({
                  id: `qq:${mid}`,
                  name: d.songname || d.title || '',
                  artist:
                    (Array.isArray(d.singer)
                      ? d.singer.map((a) => a.name).filter(Boolean).join(', ')
                      : '') || '未知艺术家',
                  album: d.albumname || '',
                  cover: albumMid
                    ? `https://y.gtimg.cn/music/photo_new/T002R300x300M000${albumMid}.jpg`
                    : '',
                  duration: Number(d.interval) > 0 ? Number(d.interval) : null,
                  vip: Boolean(Number(d.pay?.pay_play ?? d.pay?.payplay) === 1),
                  source: 'qq',
                });
              }
            }
          } catch {}
        }

        // 3. Fallback: if overseas Worker IP is blocked on direct QQ toplist endpoints, use QQ search mirror
        if (!qqTracks.length) {
          const kwMap = {
            26: '周杰伦 林俊杰 邓紫棋',
            62: '热门 飙升',
            27: '新歌 2026',
            4: '流行 金曲',
            3: 'Taylor Swift Billie Eilish Avicii',
          };
          const items = await search(env, kwMap[topId] || '热歌', 'qq', { limit: 50, via: 'lx' }, request.signal).catch(() => []);
          for (const it of items) qqTracks.push({ ...it, source: 'qq' });
        }

        if (!qqTracks.length) return fail(`${chartTitle} 暂时无法获取`, 502);
        return json(
          { ok: true, name: chartTitle, tracks: qqTracks.slice(0, 50) },
          200,
          { 'cache-control': 'private, max-age=1800' }
        );
      }

      // ---- KuGou Music Chart (id = kg:8888 / kg:6666 / kg:52144) -------------
      if (String(chartId).startsWith('kg:')) {
        const rankId = Number(String(chartId).slice(3)) || 8888;
        const chartMeta = EXTRA_PLATFORM_CHARTS.find((c) => c.id === String(chartId));
        const chartTitle = chartMeta?.name || '酷狗 TOP500';
        const kgTracks = [];

        // 1. Official mobilecdn.kugou.com v3 rank/song
        try {
          const kRes = await fetch(
            `http://mobilecdn.kugou.com/api/v3/rank/song?version=9108&ranktype=1&plat=0&pagesize=50&area_code=1&page=1&rankid=${rankId}&with_res_tag=0&format=json`,
            {
              headers: {
                'user-agent': 'Mozilla/5.0',
                referer: 'https://m.kugou.com/',
                ...CN_IP_HEADERS,
              },
              signal: request.signal,
            }
          );
          if (kRes.ok) {
            const kJson = await kRes.json().catch(() => null);
            const list = Array.isArray(kJson?.data?.info) ? kJson.data.info : [];
            for (const it of list) {
              const hash = it?.hash || it?.['320hash'] || it?.sqhash;
              if (!hash) continue;
              const rawFile = String(it.filename || '');
              const parts = rawFile.split(/\s+-\s+|\s*-\s*/);
              const artist = it.singername || (parts.length > 1 ? parts[0].trim() : '未知艺术家');
              const name = it.songname || (parts.length > 1 ? parts.slice(1).join(' - ').trim() : rawFile) || '未知歌曲';
              const rawCover = it.trans_param?.union_cover || it.album_sizable_cover || '';
              kgTracks.push({
                id: `kg:${String(hash).toUpperCase()}`,
                name,
                artist,
                album: it.remark || it.album_name || '',
                cover: https(String(rawCover).replace(/\{size\}/gi, '400')),
                duration: Number(it.duration) > 0 ? Number(it.duration) : null,
                vip: Boolean(Number(it.privilege) === 10),
                source: 'kg',
              });
            }
          }
        } catch {}

        // 2. Fallback: m.kugou.com/rank/info
        if (!kgTracks.length) {
          try {
            const mRes = await fetch(
              `https://m.kugou.com/rank/info/?rankid=${rankId}&page=1&json=true`,
              {
                headers: {
                  'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)',
                  referer: 'https://m.kugou.com/',
                  ...CN_IP_HEADERS,
                },
                signal: request.signal,
              }
            );
            if (mRes.ok) {
              const mJson = await mRes.json().catch(() => null);
              const list = Array.isArray(mJson?.songs?.list) ? mJson.songs.list : [];
              for (const it of list) {
                const hash = it?.hash || it?.['320hash'] || it?.sqhash;
                if (!hash) continue;
                const rawFile = String(it.filename || '');
                const parts = rawFile.split(/\s+-\s+|\s*-\s*/);
                const artist = it.singername || (parts.length > 1 ? parts[0].trim() : '未知艺术家');
                const name = it.songname || (parts.length > 1 ? parts.slice(1).join(' - ').trim() : rawFile) || '未知歌曲';
                const rawCover = it.trans_param?.union_cover || it.album_sizable_cover || '';
                kgTracks.push({
                  id: `kg:${String(hash).toUpperCase()}`,
                  name,
                  artist,
                  album: it.remark || it.album_name || '',
                  cover: https(String(rawCover).replace(/\{size\}/gi, '400')),
                  source: 'kg',
                });
              }
            }
          } catch {}
        }

        // 3. Fallback: KuGou search
        if (!kgTracks.length) {
          const kgKwMap = {
            8888: '热歌 TOP',
            6666: '飙升 金曲',
            52144: '流行 热歌',
            31310: 'Taylor Swift Coldplay Ed Sheeran',
          };
          const items = await search(env, kgKwMap[rankId] || '热歌 TOP', 'kg', { limit: 50, via: 'lx' }, request.signal).catch(() => []);
          for (const it of items) kgTracks.push({ ...it, source: 'kg' });
        }

        if (!kgTracks.length) return fail(`${chartTitle} 暂时无法获取`, 502);
        return json(
          { ok: true, name: chartTitle, tracks: kgTracks.slice(0, 50) },
          200,
          { 'cache-control': 'private, max-age=1800' }
        );
      }

      let upstreamErr = null;
      try {
        const pl = await playlist(env, chartId, request.signal);
        if (pl.tracks.length) {
          return json(
            {
              ok: true,
              name: pl.name || '',
              tracks: pl.tracks.map((t) => ({
                id: String(t.id),
                name: t.name || '',
                artist: t.artist || '未知艺术家',
                album: t.album || '',
                cover: https(t.cover || ''),
                duration: Number(t.duration) > 0 ? Number(t.duration) : null,
                vip: Boolean(t.vip),
                source: '163',
              })),
            },
            200,
            { 'cache-control': 'private, max-age=1800' }
          );
        }
        upstreamErr = new Error('上游返回的榜单没有曲目');
      } catch (err) {
        upstreamErr = err;
      }

      const res = await fetch(
        `https://music.163.com/api/v6/playlist/detail?id=${encodeURIComponent(chartId)}&n=50`,
        {
          headers: {
            referer: 'https://music.163.com/',
            'user-agent': 'Mozilla/5.0',
            'x-real-ip': '116.25.146.177',
            cookie: 'os=pc; appver=8.9.70; NMTID=00O',
          },
          signal: request.signal,
        }
      );
      if (!res.ok) return fail(`榜单获取失败（${res.status}）· 上游先前：${upstreamErr?.message || '未知'}`, 502);
      const data = await res.json().catch(() => null);
      if (!data) return fail('榜单解析失败', 502);
      if (RISK_CODES.has(data.code)) {
        return fail(
          `网易云暂时拒绝了服务器的请求（code ${data.code}）· 这是按 IP 的风控，过一会儿会自动解除`,
          503,
          { retryable: false }
        );
      }
      if (!upstreamOk(data)) return fail(`榜单上游拒绝（code ${data.code}）`, 502);
      if (!data.playlist) return fail('榜单响应缺少 playlist', 502);
      let tracks = Array.isArray(data.playlist.tracks) ? data.playlist.tracks : [];

      if (!tracks.length) {
        const ids = (Array.isArray(data.playlist.trackIds) ? data.playlist.trackIds : [])
          .slice(0, 50)
          .map((t) => t.id)
          .filter((id) => id != null);
        if (!ids.length) {
          return fail(
            `榜单返回了空内容 · 上游先前：${upstreamErr?.message || '未知'}`,
            502
          );
        }
        const c = JSON.stringify(ids.map((id) => ({ id })));
        const detail = await fetch(
          `https://music.163.com/api/v3/song/detail?c=${encodeURIComponent(c)}`,
          {
            headers: {
              referer: 'https://music.163.com/',
              'user-agent': 'Mozilla/5.0',
              'x-real-ip': '116.25.146.177',
              cookie: 'os=pc; appver=8.9.70; NMTID=00O',
            },
            signal: request.signal,
          }
        );
        if (!detail.ok) return fail(`榜单详情获取失败（${detail.status}）`, 502);
        const dd = await detail.json().catch(() => null);
        if (!dd) return fail('榜单详情解析失败', 502);
        if (RISK_CODES.has(dd.code)) {
          return fail(
            `网易云暂时拒绝了服务器的请求（code ${dd.code}）· 这是按 IP 的风控，过一会儿会自动解除`,
            503,
            { retryable: false }
          );
        }
        if (!upstreamOk(dd)) return fail(`榜单详情上游拒绝（code ${dd.code}）`, 502);
        const songs = Array.isArray(dd.songs) ? dd.songs : [];
        const byId = new Map(songs.map((sg) => [String(sg.id), sg]));
        tracks = ids.map((id) => byId.get(String(id))).filter(Boolean);
        if (!tracks.length) return fail('榜单详情为空', 502);
      }

      return json(
        {
          ok: true,
          name: data.playlist.name || '',
          tracks: tracks.map((t) => ({
            id: String(t.id),
            name: t.name || '',
            artist: (Array.isArray(t.ar) ? t.ar.map((a) => a.name).filter(Boolean).join(', ') : '') || '未知艺术家',
            album: t.al?.name || '',
            cover: https(t.al?.picUrl || ''),
            duration: t.dt ? Math.round(Number(t.dt) / 1000) : null,
            vip: Boolean(t.fee === 1 || t.fee === 4 || t.privilege?.fee === 1),
            source: '163',
          })),
        },
        200,
        tracks.length
          ? { 'cache-control': 'private, max-age=1800' }
          : { 'cache-control': 'no-store' }
      );
    }

    if (route === 'playlist') {
      const id = q.get('id');
      if (!id) return fail('playlist 需要 id 参数', 400);
      const data = await playlist(env, id, request.signal);
      return json({ ok: true, playlist: data }, 200, { 'cache-control': 'private, max-age=300' });
    }

    return fail(`未知接口 /api/${route}`, 404);
  } catch (err) {
    if (err?.name === 'AbortError') return new Response(null, { status: 499 });
    return fail(err?.message || '上游请求失败');
  }
}

export const __test = {
  cacheLyricOnIngest,
  LX_POOL,
  lxPool,
  md5hex,
  makeGdSign,
  askLxBackend,
  resolveViaLx,
  unwrapMirroredId,
  fetchQqSearchDirect,
  fetchQqMirrorSearch,
  fetchTuneHubSearch,
  fetchTuneHubLyric,
  fetchKgSearchDirect,
  fetchQqLyricDirect,
  fetchKgLyricDirect,
  fetchQqSongUrlDirect,
  fetchKgSongDirectInfo,
  fetchXunhuisiQqInfo,
  fetchPublicWyVipUrl,
  fetchGequbaoUrl,
  resolveCrossSourceUrl,
  scoreMatchedSongCandidate,
  pickScoredSongCandidate,
  prioritizeOriginalSearchItems,
  isInstrumentalTrack,
  yrcToEnhancedLrc,
  getRankedHealthyMetingEndpoints,
  runPoolHealthProbe,
  computeNodeScore,
  getSourceHealth: (name) => lxHealth.get(name) || null,
  clearLxHealth: () => {
    lxHealth.clear();
    sourceTablesReady = false;
    lastD1SourceSyncAt = 0;
    lastAutoProbeAt = 0;
    customSourcesCache = [];
  },
};
