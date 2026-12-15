/**
 * Multi-user access for VPlayer.
 *
 * Model (chosen deliberately):
 *   - ONE shared cloud library (the `tracks` table + R2 objects). Song bytes are
 *     stored once and everyone plays from the same copy — no per-user duplication.
 *   - Per-member favourites (`member_favorites`). Each person keeps an independent
 *     list; it lives server-side so it follows them across devices/contexts.
 *   - Invite codes gate who can join. The owner generates a code; redeeming it
 *     mints a member row and a bearer token the client stores.
 *
 * A token is not a password — it's an opaque random string. It identifies the
 * member on every request via the Authorization header or a `token` query param.
 * This is intentionally lightweight: no registration, no email, no sessions.
 *
 * The whole system is optional. With no members table or no invites, VPlayer
 * behaves exactly as the single-user app it was — membersReady() gates it.
 */

export const membersReady = (env) => Boolean(env.DB);

function now() {
  return Date.now();
}

/** A URL-safe random token. */
function randToken(bytes = 24) {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return [...buf].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** A short, human-typeable invite code: 4-4 uppercase alphanumerics. */
function randCode(prefix = '') {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no ambiguous chars
  const buf = new Uint8Array(8);
  crypto.getRandomValues(buf);
  const chars = [...buf].map((b) => alphabet[b % alphabet.length]);
  return `${prefix}${chars.slice(0, 4).join('')}-${chars.slice(4).join('')}`;
}

async function sha256Hex(text) {
  const data = new TextEncoder().encode(String(text || ''));
  const digest = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

let recoveryTableReady = false;
async function ensureRecoveryTable(env) {
  if (!membersReady(env) || recoveryTableReady) return;
  try {
    await env.DB.prepare(
      `CREATE TABLE IF NOT EXISTS member_recovery (
         member_id     TEXT PRIMARY KEY,
         pin_hash      TEXT NOT NULL DEFAULT '',
         recovery_code TEXT NOT NULL DEFAULT '',
         updated_at    INTEGER NOT NULL
       )`
    ).run();
    recoveryTableReady = true;
  } catch {
    /* ignore in unit mocks or read-only replicas */
  }
}

async function getMemberRecoveryRow(env, memberId) {
  if (!membersReady(env)) return null;
  await ensureRecoveryTable(env);
  return env.DB.prepare('SELECT * FROM member_recovery WHERE member_id = ?')
    .bind(String(memberId))
    .first()
    .catch(() => null);
}

async function ensureRecoveryForMember(env, memberId, { passkey = undefined, rotateCode = false } = {}) {
  if (!membersReady(env)) return { recoveryCode: '', hasPin: false };
  await ensureRecoveryTable(env);
  const existing = await getMemberRecoveryRow(env, memberId);
  const nextCode = rotateCode || !existing?.recovery_code ? randCode('REC-') : existing.recovery_code;
  let nextPinHash = existing?.pin_hash || '';
  if (passkey !== undefined) {
    const cleanPin = String(passkey || '').trim().slice(0, 64);
    nextPinHash = cleanPin ? await sha256Hex(`${memberId}:${cleanPin}`) : '';
  }
  const t = now();
  await env.DB.prepare(
    `INSERT INTO member_recovery (member_id, pin_hash, recovery_code, updated_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(member_id) DO UPDATE SET
       pin_hash = excluded.pin_hash,
       recovery_code = excluded.recovery_code,
       updated_at = excluded.updated_at`
  )
    .bind(String(memberId), nextPinHash, nextCode, t)
    .run()
    .catch(() => {});
  return { recoveryCode: nextCode, hasPin: Boolean(nextPinHash) };
}

/** Read the bearer token from Authorization: Bearer <t> or ?token=<t>. */
export function tokenFromRequest(request) {
  const auth = request.headers.get('authorization') || '';
  const m = auth.match(/^Bearer\s+(.+)$/i);
  if (m) return m[1].trim();
  try {
    return new URL(request.url).searchParams.get('token') || '';
  } catch {
    return '';
  }
}

/** Resolve the member for a request, or null. Touches last_seen. */
export async function memberFromRequest(env, request) {
  if (!membersReady(env)) return null;
  const token = tokenFromRequest(request);
  if (!token) return null;
  const row = await env.DB.prepare('SELECT * FROM members WHERE token = ?').bind(token).first();
  if (!row) return null;
  // Best-effort last-seen bump; don't block the response on it.
  env.DB.prepare('UPDATE members SET last_seen = ? WHERE id = ?').bind(now(), row.id).run().catch(() => {});
  return row;
}

/**
 * Bootstrap: if there are no members yet, the first person to hit /api/members/
 * bootstrap with the OWNER_SECRET becomes the owner. This avoids a chicken-and-
 * egg problem (you need to be a member to create invites, but there are no
 * members). OWNER_SECRET is an env var only you know.
 */
export async function bootstrapOwner(env, secret, name) {
  if (!membersReady(env)) throw new Error('未配置数据库');
  if (!env.OWNER_SECRET) throw new Error('未设置 OWNER_SECRET');
  const enc = new TextEncoder();
  const a = enc.encode(String(secret ?? ''));
  const b = enc.encode(String(env.OWNER_SECRET ?? ''));
  let diff = a.length ^ b.length;
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i++) diff |= (a[i] || 0) ^ (b[i] || 0);
  if (diff !== 0) throw new Error('密钥不正确');

  const existing = await env.DB.prepare('SELECT COUNT(*) AS n FROM members WHERE is_owner = 1').first();
  if (existing && existing.n > 0) {
    // Owner already exists — return their token so you can recover it.
    const owner = await env.DB.prepare('SELECT * FROM members WHERE is_owner = 1 LIMIT 1').first();
    return { id: owner.id, token: owner.token, name: owner.name, isOwner: true, existing: true };
  }

  const cleanName = String(name || 'Owner').trim().slice(0, 64) || 'Owner';
  const id = randToken(8);
  const token = randToken(24);
  const t = now();
  await env.DB.prepare(
    'INSERT INTO members (id, token, name, invite_code, is_owner, created_at, last_seen) VALUES (?, ?, ?, ?, 1, ?, ?)'
  ).bind(id, token, cleanName, '', t, t).run();
  return { id, token, name: cleanName, isOwner: true, existing: false };
}

/** Create an invite code. Owner only. */
export async function createInvite(env, { label = '', maxUses = 1, expiresInDays = 0 } = {}) {
  if (!membersReady(env)) throw new Error('未配置数据库');
  const code = randCode();
  const t = now();
  const cleanMaxUses = maxUses === 0 ? 0 : Math.max(1, Math.min(1000, Math.floor(Number(maxUses)) || 1));
  const cleanLabel = String(label || '').trim().slice(0, 64);
  const expiresAt = expiresInDays > 0 ? t + expiresInDays * 86400000 : null;
  await env.DB.prepare(
    'INSERT INTO invites (code, label, max_uses, used, created_at, expires_at) VALUES (?, ?, ?, 0, ?, ?)'
  ).bind(code, cleanLabel, cleanMaxUses, t, expiresAt).run();
  return { code, label: cleanLabel, maxUses: cleanMaxUses, expiresAt };
}

/** Redeem an invite or personal REC- recovery code → creates or safely recovers a member. */
export async function redeemInvite(env, code, name, passkey = '') {
  if (!membersReady(env)) throw new Error('未配置数据库');
  const normCode = String(code || '').trim().toUpperCase();
  if (!normCode) throw new Error('请输入邀请码或个人找回码');
  const rawName = String(name ?? '').trim();
  const cleanName = rawName.slice(0, 64) || 'Member';
  const cleanPasskey = String(passkey ?? '').trim().slice(0, 64);

  // 0. Personal capability recovery code (`REC-XXXX-XXXX`)
  if (/^REC-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(normCode)) {
    await ensureRecoveryTable(env);
    const rec = await env.DB.prepare('SELECT * FROM member_recovery WHERE recovery_code = ?')
      .bind(normCode)
      .first()
      .catch(() => null);
    if (!rec?.member_id) throw new Error('个人找回码无效或已重置');
    const member = await env.DB.prepare('SELECT * FROM members WHERE id = ? AND is_owner = 0')
      .bind(rec.member_id)
      .first()
      .catch(() => null);
    if (!member) throw new Error('个人找回码对应的成员已不存在');
    await env.DB.prepare('UPDATE members SET last_seen = ? WHERE id = ?')
      .bind(now(), member.id)
      .run()
      .catch(() => {});
    return {
      id: member.id,
      token: member.token,
      name: member.name,
      isOwner: false,
      recovered: true,
      recoveryCode: rec.recovery_code,
    };
  }

  const invite = await env.DB.prepare('SELECT * FROM invites WHERE code = ?').bind(normCode).first();
  if (!invite) throw new Error('邀请码无效');
  if (invite.expires_at && now() > invite.expires_at) throw new Error('邀请码已过期');

  // Re-entry / multi-device recovery:
  // - Single-use invites (`max_uses === 1`): recover on matching nickname (plus passkey if set).
  // - Multi-use / unlimited invites (`max_uses !== 1`): NEVER let a newcomer hijack another member
  //   solely by happening to type a common nickname (e.g. "小明"). Require matching passkey if set,
  //   and otherwise prompt newcomers to pick a distinct nickname or recover with their personal REC- code.
  let boundMembers = [];
  if (rawName) {
    const existingRes = await env.DB.prepare(
      'SELECT * FROM members WHERE invite_code = ? AND is_owner = 0 ORDER BY created_at ASC'
    ).bind(invite.code).all().catch(() => ({ results: [] }));
    boundMembers = Array.isArray(existingRes?.results) ? existingRes.results : [];
    const sameNameMembers = boundMembers.filter(
      (m) => String(m?.name || '').trim().toLowerCase() === cleanName.toLowerCase()
    );

    if (sameNameMembers.length) {
      if (invite.max_uses === 1) {
        const matched = sameNameMembers[0];
        const rec = await getMemberRecoveryRow(env, matched.id);
        if (rec?.pin_hash) {
          const suppliedHash = cleanPasskey ? await sha256Hex(`${matched.id}:${cleanPasskey}`) : '';
          if (suppliedHash !== rec.pin_hash) {
            throw new Error('该账号已设置重入暗号，请填写原暗号或使用个人找回码');
          }
        }
        const ensuredRec = rec?.recovery_code ? rec : await ensureRecoveryForMember(env, matched.id).catch(() => rec);
        await env.DB.prepare('UPDATE members SET last_seen = ? WHERE id = ?')
          .bind(now(), matched.id)
          .run()
          .catch(() => {});
        return {
          id: matched.id,
          token: matched.token,
          name: matched.name,
          isOwner: false,
          recovered: true,
          recoveryCode: ensuredRec?.recovery_code || ensuredRec?.recoveryCode || '',
        };
      }

      // Multi-use / unlimited invite: only allow same-name recovery when passkey verifies ownership.
      if (cleanPasskey) {
        for (const m of sameNameMembers) {
          const rec = await getMemberRecoveryRow(env, m.id);
          if (rec?.pin_hash) {
            const suppliedHash = await sha256Hex(`${m.id}:${cleanPasskey}`);
            if (suppliedHash === rec.pin_hash) {
              const ensuredRec = rec?.recovery_code ? rec : await ensureRecoveryForMember(env, m.id).catch(() => rec);
              await env.DB.prepare('UPDATE members SET last_seen = ? WHERE id = ?')
                .bind(now(), m.id)
                .run()
                .catch(() => {});
              return {
                id: m.id,
                token: m.token,
                name: m.name,
                isOwner: false,
                recovered: true,
                recoveryCode: ensuredRec?.recovery_code || ensuredRec?.recoveryCode || '',
              };
            }
          }
        }
      }

      const slotsLeft = invite.max_uses === 0 || invite.used < invite.max_uses;
      const hasAnyPin = await Promise.all(sameNameMembers.map((m) => getMemberRecoveryRow(env, m.id)))
        .then((rows) => rows.some((r) => Boolean(r?.pin_hash)));
      if (slotsLeft) {
        throw new Error(
          hasAnyPin
            ? '该多人邀请码下已有同名成员：本人重进请填对原重入暗号，新成员请换个昵称'
            : '该多人邀请码下已有成员使用此昵称；老成员换设备请用「设置 -> 个人找回码」，新成员请换一个昵称'
        );
      }
      throw new Error(
        hasAnyPin
          ? '邀请码名额已满；本人重进请填对原重入暗号或个人找回码'
          : '邀请码已被用完；已加入成员请使用个人找回码恢复'
      );
    }
  }

  if (invite.max_uses !== 0 && invite.used >= invite.max_uses) {
    if (invite.max_uses === 1) {
      const anyBound = boundMembers.length
        ? boundMembers[0]
        : await env.DB.prepare('SELECT id FROM members WHERE invite_code = ? AND is_owner = 0 LIMIT 1')
            .bind(invite.code)
            .first()
            .catch(() => null);
      if (anyBound) {
        throw new Error('该邀请码已绑定成员；重新进入请填写加入时的原昵称，或向站长获取新邀请码');
      }
    }
    throw new Error('邀请码已被用完');
  }

  const upd = await env.DB.prepare(
    'UPDATE invites SET used = used + 1 WHERE code = ? AND (max_uses = 0 OR used < max_uses)'
  ).bind(invite.code).run();
  if (upd?.meta && upd.meta.changes === 0) {
    throw new Error('邀请码已被用完');
  }

  const id = randToken(8);
  const token = randToken(24);
  const t = now();
  await env.DB.prepare(
    'INSERT INTO members (id, token, name, invite_code, is_owner, created_at, last_seen) VALUES (?, ?, ?, ?, 0, ?, ?)'
  ).bind(id, token, cleanName, invite.code, t, t).run();
  const recovery = await ensureRecoveryForMember(env, id, {
    passkey: cleanPasskey || undefined,
    rotateCode: true,
  });
  return { id, token, name: cleanName, isOwner: false, recoveryCode: recovery.recoveryCode };
}

/** List members (owner only). */
export async function listMembers(env) {
  if (!membersReady(env)) return [];
  const { results } = await env.DB.prepare(
    'SELECT id, name, invite_code, is_owner, created_at, last_seen FROM members ORDER BY created_at ASC'
  ).all();
  return results || [];
}

/** List invites (owner only). */
export async function listInvites(env) {
  if (!membersReady(env)) return [];
  const { results } = await env.DB.prepare(
    'SELECT code, label, max_uses, used, created_at, expires_at FROM invites ORDER BY created_at DESC'
  ).all();
  return results || [];
}

/** Remove a member (owner only). Their favourites go too. */
export async function removeMember(env, memberId) {
  if (!membersReady(env)) throw new Error('未配置数据库');
  const target = await env.DB.prepare('SELECT is_owner FROM members WHERE id = ?').bind(memberId).first().catch(() => null);
  if (target?.is_owner) throw new Error('不能移除站长账号');
  await env.DB.batch([
    env.DB.prepare('DELETE FROM member_favorites WHERE member_id = ?').bind(memberId),
    env.DB.prepare('DELETE FROM members WHERE id = ? AND is_owner = 0').bind(memberId),
  ]);
  await env.DB.prepare('DELETE FROM member_recovery WHERE member_id = ?').bind(memberId).run().catch(() => {});
  await env.DB.prepare("DELETE FROM track_requests WHERE member_id = ? AND status = 'pending'").bind(memberId).run().catch(() => {});
  return { ok: true };
}

/** Get a member's favourites. */
export async function getFavorites(env, memberId) {
  if (!membersReady(env)) return [];
  const { results } = await env.DB.prepare(
    'SELECT id, name, artist, album, cover, source, added_at FROM member_favorites WHERE member_id = ? ORDER BY added_at DESC'
  ).bind(memberId).all();
  return results || [];
}

/**
 * Replace a member's whole favourites list. The client owns the ordering and
 * membership of the list; the server just persists it. Simpler and more robust
 * than diffing add/remove, and the lists are small (hundreds of rows).
 */
export async function setFavorites(env, memberId, favorites) {
  if (!membersReady(env)) throw new Error('未配置数据库');
  const t = now();
  const rows = Array.isArray(favorites) ? favorites : [];

  // Build all INSERTs first. added_at descends with index so the DESC read
  // order matches the client's list order.
  const inserts = rows.map((f, i) =>
    env.DB.prepare(
      'INSERT INTO member_favorites (member_id, id, name, artist, album, cover, source, added_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    ).bind(memberId, String(f.id), f.name || '', f.artist || '', f.album || '', f.cover || '', f.source || '', t - i)
  );

  // D1 runs a batch as one transaction. To keep the whole replace atomic we'd
  // want DELETE + every INSERT in a single batch, but a batch has a statement
  // cap. So: do the INSERTs into a fresh set FIRST (chunked), then DELETE the
  // old rows and keep only the new ones — but that needs a marker. Simpler and
  // safe enough for lists of hundreds: run DELETE + all INSERTs in one batch and
  // rely on D1's 1000-statement limit, which comfortably covers a personal
  // favourites list. If it's ever exceeded, fall back to chunked mode where a
  // failure leaves the old list intact by NOT deleting until inserts succeed.
  const del = env.DB.prepare('DELETE FROM member_favorites WHERE member_id = ?').bind(memberId);

  if (inserts.length + 1 <= 100) {
    await env.DB.batch([del, ...inserts]);
    return { ok: true, count: rows.length };
  }

  // Oversized: stage inserts into a temp added_at range, then swap. Insert all
  // new rows with a sentinel (negative added_at offset), and only once every
  // chunk has landed do we delete the old rows. This way a mid-way failure
  // leaves the previous list untouched.
  const staged = rows.map((f, i) =>
    env.DB.prepare(
      'INSERT OR REPLACE INTO member_favorites (member_id, id, name, artist, album, cover, source, added_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    ).bind(memberId, String(f.id), f.name || '', f.artist || '', f.album || '', f.cover || '', f.source || '', t - i)
  );
  for (let i = 0; i < staged.length; i += 100) {
    await env.DB.batch(staged.slice(i, i + 100));
  }
  // Remove any rows not in the new set (added_at older than this run).
  await env.DB.prepare('DELETE FROM member_favorites WHERE member_id = ? AND added_at < ?')
    .bind(memberId, t - rows.length).run();
  return { ok: true, count: rows.length };
}

/**
 * Route handler for /api/members/*. Returns a Response or null if the path is
 * not a members route (so the caller can fall through).
 */
/**
 * Delete an invite code.
 *
 * Members who already redeemed it keep their access — their token is what
 * authenticates them, and the code is only the door. Revoking a member is a
 * separate action, `remove`, and conflating the two would make deleting a
 * stale code a surprise eviction.
 */
export async function deleteInvite(env, code) {
  const key = String(code || '').trim().toUpperCase();
  if (!key) throw new Error('缺少邀请码');
  const res = await env.DB.prepare('DELETE FROM invites WHERE code = ?').bind(key).run();
  if (!res.meta?.changes) throw new Error('没有这个邀请码');
  return { code: key };
}

/**
 * Apply a delta to a member's favourites.
 *
 * A delta rather than a whole-list write, because the whole-list write was the
 * problem. `setFavorites` replaces everything a member has, so a device that
 * had only just joined — five favourites against another device's two hundred
 * — would wipe the cloud copy the moment its owner pressed 上传. And since the
 * download half merged instead of replacing, the two buttons were not even
 * inverses of each other: one lost data, the other could not remove anything.
 *
 * With add/remove applied server-side, un-favouriting propagates and nothing
 * has to be replaced.
 */
export async function patchFavorites(env, memberId, { add = [], remove = [], removeNames = [] } = {}) {
  const ts = now();
  const stmts = [];

  for (const f of Array.isArray(add) ? add : []) {
    if (!f?.id) continue;
    stmts.push(
      env.DB.prepare(
        `INSERT INTO member_favorites (member_id, id, name, artist, album, cover, source, added_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(member_id, id) DO UPDATE SET
           name = CASE WHEN excluded.name != '' THEN excluded.name ELSE member_favorites.name END,
           artist = CASE WHEN excluded.artist != '' THEN excluded.artist ELSE member_favorites.artist END,
           album = CASE WHEN excluded.album != '' THEN excluded.album ELSE member_favorites.album END,
           cover = CASE WHEN excluded.cover != '' THEN excluded.cover ELSE member_favorites.cover END,
           source = CASE WHEN excluded.source != '' THEN excluded.source ELSE member_favorites.source END`
      ).bind(
        memberId, String(f.id), f.name || '', f.artist || '',
        f.album || '', f.cover || '', f.source || '', ts
      )
    );
  }

  for (const rawId of Array.isArray(remove) ? remove : []) {
    if (!rawId) continue;
    const s = String(rawId);
    const bare = s.replace(/^(qq|kg):/, '').replace(/^(163|wy|kg)_/, '');
    const variants = new Set([s, bare, `163_${bare}`, `wy_${bare}`, `qq:${bare}`, `qq:wy_${bare}`, `kg:${bare}`]);
    for (const v of variants) {
      if (!v) continue;
      stmts.push(
        env.DB.prepare('DELETE FROM member_favorites WHERE member_id = ? AND id = ?')
          .bind(memberId, v)
      );
    }
  }

  for (const item of Array.isArray(removeNames) ? removeNames : []) {
    const nm = String(item?.name || '').trim();
    if (!nm) continue;
    const ar = String(item?.artist || '').trim();
    if (ar) {
      stmts.push(
        env.DB.prepare(
          'DELETE FROM member_favorites WHERE member_id = ? AND LOWER(TRIM(name)) = LOWER(TRIM(?)) AND LOWER(TRIM(artist)) = LOWER(TRIM(?))'
        ).bind(memberId, nm, ar)
      );
    } else {
      stmts.push(
        env.DB.prepare(
          'DELETE FROM member_favorites WHERE member_id = ? AND LOWER(TRIM(name)) = LOWER(TRIM(?))'
        ).bind(memberId, nm)
      );
    }
  }

  for (let i = 0; i < stmts.length; i += 100) {
    await env.DB.batch(stmts.slice(i, i + 100));
  }
  return { added: (add || []).length, removed: (remove || []).length };
}

const AUTH_WINDOW_MS = 10 * 60 * 1000;
const AUTH_MAX_FAILURES = 6;
const AUTH_LOCK_BASE_MS = 60 * 1000;
const authAttempts = new Map();

function clientIpFromRequest(request) {
  const cfIp = request.headers.get('cf-connecting-ip');
  if (cfIp) return cfIp.trim();
  const xff = request.headers.get('x-forwarded-for');
  if (xff) return xff.split(',')[0].trim();
  return 'local';
}

function checkAuthRateLimit(request, action, scope = '') {
  const ip = clientIpFromRequest(request);
  const normScope = String(scope || '').trim().toUpperCase().slice(0, 32);
  const keys = normScope ? [`${action}:${ip}:${normScope}`, `${action}:ip:${ip}`] : [`${action}:ip:${ip}`];
  const t = now();
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    const limit = i === 0 && normScope ? AUTH_MAX_FAILURES : 24;
    const rec = authAttempts.get(key);
    if (!rec) continue;
    if (rec.blockedUntil > t) {
      return { keys, blockedSec: Math.max(1, Math.ceil((rec.blockedUntil - t) / 1000)) };
    }
    if (t - rec.firstAt > AUTH_WINDOW_MS) {
      authAttempts.delete(key);
    } else if (rec.count >= limit) {
      rec.blockedUntil = t + AUTH_LOCK_BASE_MS;
      return { keys, blockedSec: Math.max(1, Math.ceil(AUTH_LOCK_BASE_MS / 1000)) };
    }
  }
  return { keys, blockedSec: 0 };
}

function recordAuthFailure(keys) {
  const list = Array.isArray(keys) ? keys : [keys];
  const t = now();
  if (authAttempts.size > 2048) {
    for (const [k, v] of authAttempts) {
      if (t - v.firstAt > AUTH_WINDOW_MS && v.blockedUntil <= t) authAttempts.delete(k);
      if (authAttempts.size <= 1024) break;
    }
  }
  list.forEach((key, idx) => {
    const limit = key.includes(':ip:') && list.length > 1 ? 24 : AUTH_MAX_FAILURES;
    const prev = authAttempts.get(key);
    const rec = prev && t - prev.firstAt <= AUTH_WINDOW_MS
      ? prev
      : { count: 0, firstAt: t, blockedUntil: 0 };
    rec.count += 1;
    if (rec.count >= limit) {
      const exp = Math.min(4, rec.count - limit);
      rec.blockedUntil = t + AUTH_LOCK_BASE_MS * (2 ** exp);
    }
    authAttempts.set(key, rec);
  });
}

function clearAuthFailures(keys) {
  const list = Array.isArray(keys) ? keys : [keys];
  for (const key of list) authAttempts.delete(key);
}

export async function membersRoute(context, rest, json, fail) {
  const { request, env } = context;
  const sub = rest[0] || '';

  if (!membersReady(env)) return fail('未配置数据库（需要 D1 绑定 DB）', 501);

  // --- Public: redeem an invite, no token needed ---
  if (sub === 'redeem' && request.method === 'POST') {
    const body = await request.json().catch(() => ({}));
    const rate = checkAuthRateLimit(request, 'redeem', body.code || '');
    if (rate.blockedSec > 0) {
      return fail(`尝试过于频繁，请 ${rate.blockedSec} 秒后再试`, 429);
    }
    try {
      const member = await redeemInvite(env, body.code, body.name, body.passkey || '');
      clearAuthFailures(rate.keys);
      return json({ ok: true, member });
    } catch (err) {
      recordAuthFailure(rate.keys);
      return fail(err.message, 400);
    }
  }

  // --- Owner bootstrap with the secret ---
  if (sub === 'bootstrap' && request.method === 'POST') {
    const rate = checkAuthRateLimit(request, 'bootstrap');
    if (rate.blockedSec > 0) {
      return fail(`密钥验证失败次数过多，请 ${rate.blockedSec} 秒后再试`, 429);
    }
    const body = await request.json().catch(() => ({}));
    try {
      const owner = await bootstrapOwner(env, body.secret, body.name);
      clearAuthFailures(rate.keys);
      return json({ ok: true, member: owner });
    } catch (err) {
      recordAuthFailure(rate.keys);
      return fail(err.message, 403);
    }
  }

  // Everything below needs a valid member token.
  const member = await memberFromRequest(env, request);
  if (!member) return fail('需要有效的成员令牌', 401);

  // --- Who am I ---
  if (sub === 'me' && request.method === 'GET') {
    const rec = member.is_owner ? null : await getMemberRecoveryRow(env, member.id);
    return json({
      ok: true,
      member: {
        id: member.id,
        name: member.name,
        isOwner: Boolean(member.is_owner),
        hasPin: Boolean(rec?.pin_hash),
        recoveryCode: rec?.recovery_code || '',
      },
    });
  }

  // --- Personal recovery code & re-entry PIN ---
  if (sub === 'recovery') {
    if (request.method === 'GET') {
      if (member.is_owner) return json({ ok: true, recoveryCode: '', hasPin: false });
      const info = await ensureRecoveryForMember(env, member.id);
      return json({ ok: true, ...info });
    }
    if (request.method === 'POST') {
      if (member.is_owner) return fail('站长请使用 OWNER_SECRET 认领恢复', 400);
      const body = await request.json().catch(() => ({}));
      const info = await ensureRecoveryForMember(env, member.id, {
        passkey: body.passkey !== undefined ? body.passkey : undefined,
        rotateCode: Boolean(body.rotate),
      });
      return json({ ok: true, ...info });
    }
  }

  // --- Favourites: get / set ---
  if (sub === 'favorites') {
    if (request.method === 'GET') {
      return json({ ok: true, favorites: await getFavorites(env, member.id), serverTime: now() });
    }
    if (request.method === 'PUT') {
      const body = await request.json().catch(() => ({}));
      const result = await setFavorites(env, member.id, body.favorites);
      return json({ ok: true, ...result, serverTime: now() });
    }
    // The delta form, which is what the client actually uses now.
    if (request.method === 'PATCH') {
      const body = await request.json().catch(() => ({}));
      const result = await patchFavorites(env, member.id, body);
      return json({ ok: true, ...result, favorites: await getFavorites(env, member.id), serverTime: now() });
    }
  }

  // --- Owner-only: manage invites and members ---
  const ownerOnly = () => Boolean(member.is_owner);

  if (sub === 'recovery-link' && request.method === 'POST') {
    if (!ownerOnly()) return fail('仅 Owner 可为成员生成恢复链接', 403);
    const body = await request.json().catch(() => ({}));
    const targetId = String(body.memberId || '').trim();
    if (!targetId) return fail('缺少 memberId', 400);
    const target = await env.DB.prepare('SELECT id, name, is_owner FROM members WHERE id = ?')
      .bind(targetId)
      .first()
      .catch(() => null);
    if (!target || target.is_owner) return fail('未找到该普通成员', 404);
    const info = await ensureRecoveryForMember(env, target.id, { rotateCode: Boolean(body.rotate) });
    return json({ ok: true, memberId: target.id, name: target.name, recoveryCode: info.recoveryCode });
  }

  if (sub === 'invites') {
    if (!ownerOnly()) return fail('仅 Owner 可管理邀请码', 403);
    if (request.method === 'GET') {
      return json({ ok: true, invites: await listInvites(env) });
    }
    if (request.method === 'POST') {
      const body = await request.json().catch(() => ({}));
      const invite = await createInvite(env, {
        label: body.label,
        maxUses: body.maxUses === 0 || body.maxUses === '0' ? 0 : Math.max(1, Math.min(1000, Math.floor(Number(body.maxUses)) || 1)),
        expiresInDays: Number(body.expiresInDays) || 0,
      });
      return json({ ok: true, invite });
    }
    if (request.method === 'DELETE') {
      const body = await request.json().catch(() => ({}));
      try {
        return json({ ok: true, ...(await deleteInvite(env, body.code)) });
      } catch (err) {
        return fail(err.message, 400);
      }
    }
  }

  if (sub === 'list') {
    if (!ownerOnly()) return fail('仅 Owner 可查看 Members', 403);
    return json({ ok: true, members: await listMembers(env) });
  }

  if (sub === 'remove' && request.method === 'POST') {
    if (!ownerOnly()) return fail('仅 Owner 可移除 Member', 403);
    const body = await request.json().catch(() => ({}));
    await removeMember(env, body.memberId);
    return json({ ok: true });
  }

  return fail(`未知成员接口 /api/members/${sub}`, 404);
}
