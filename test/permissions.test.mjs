/**
 * The permission boundary, exercised against the real route handler.
 *
 * This is the one part of the app where a silent regression is not a cosmetic
 * problem: if the owner check stops working, any invited member can delete
 * songs out of the shared library and there is nothing to undo it with. Hiding
 * the buttons is not the guard — the server refusing is — so the server is what
 * is tested here.
 *
 * D1 and R2 are replaced with in-memory stand-ins good enough for the queries
 * these routes actually run. That is a real limit: they do not validate SQL
 * against SQLite. What they do validate is the branching, which is where the
 * decisions live.
 *
 *   node test/permissions.test.mjs
 */

import assert from 'node:assert/strict';

const { onRequest, __test } = await import('../functions/api/[[path]].js');

/* ------------------------------ fake bindings ----------------------------- */

/**
 * A D1 stand-in that understands the handful of statement shapes these routes
 * use. Matching on substrings rather than parsing SQL: crude, but it fails
 * loudly on an unrecognised statement instead of quietly returning nothing,
 * which is the property that matters for a test like this.
 */
function makeDB(state) {
  state.memberRecovery ??= [];
  state.sourceHealth ??= [];
  state.customSources ??= [];
  const run = (sql, binds) => {
    const s = sql.replace(/\s+/g, ' ').trim();

    if (s.startsWith('CREATE TABLE IF NOT EXISTS')) {
      return { run: async () => ({ meta: { changes: 0 } }) };
    }
    if (s.startsWith('SELECT * FROM members WHERE token')) {
      return { first: () => state.members.find((m) => m.token === binds[0]) || null };
    }
    if (s.startsWith('SELECT * FROM members WHERE id = ? AND is_owner = 0')) {
      return { first: () => state.members.find((m) => m.id === binds[0] && m.is_owner === 0) || null };
    }
    if (s.startsWith('SELECT id, name, is_owner FROM members WHERE id')) {
      return { first: () => state.members.find((m) => m.id === binds[0]) || null };
    }
    // The access gate's own probe. Without this case it answered null, the gate
    // concluded the site was still fresh, and every test in this file ran with
    // authentication switched off — including the ones about who may do what.
    if (s.startsWith('SELECT 1 FROM members LIMIT 1')) {
      return { first: () => (state.members.length ? { 1: 1 } : null) };
    }
    if (s.startsWith('UPDATE members SET last_seen')) return { run: async () => ({}) };
    if (s.startsWith('SELECT * FROM members WHERE invite_code') || s.startsWith('SELECT id FROM members WHERE invite_code')) {
      const list = state.members.filter((m) => m.invite_code === binds[0] && m.is_owner === 0);
      return {
        all: async () => ({ results: list }),
        first: () => list[0] || null,
      };
    }
    if (s.startsWith('SELECT is_owner FROM members WHERE id')) {
      return { first: () => state.members.find((m) => m.id === binds[0]) || null };
    }
    if (s.startsWith('DELETE FROM members WHERE id')) {
      return {
        run: async () => {
          const before = state.members.length;
          state.members = state.members.filter((m) => !(m.id === binds[0] && m.is_owner === 0));
          return { meta: { changes: before - state.members.length } };
        },
      };
    }
    if (s.startsWith('INSERT INTO members')) {
      return {
        run: async () => {
          const isOwner = s.includes(', 1,') ? 1 : 0;
          const [id, token, name, inviteCode, createdAt, lastSeen] = binds;
          state.members.push({ id, token, name, invite_code: inviteCode, is_owner: isOwner, created_at: createdAt, last_seen: lastSeen });
          return { meta: { changes: 1 } };
        },
      };
    }
    if (s.includes('COUNT(*) AS n FROM members')) {
      return { first: () => ({ n: state.members.length }) };
    }
    if (s.startsWith('SELECT * FROM tracks WHERE id')) {
      return { first: () => state.tracks.find((t) => t.id === binds[0]) || null };
    }
    if (s.startsWith('UPDATE tracks')) {
      return {
        run: async () => {
          const id = binds[binds.length - 1];
          const row = state.tracks.find((t) => String(t.id) === String(id));
          if (row && !row.cover && binds[0]) row.cover = binds[0];
          return { meta: { changes: row ? 1 : 0 } };
        },
      };
    }
    if (s.startsWith('DELETE FROM tracks WHERE id')) {
      return {
        run: async () => {
          const before = state.tracks.length;
          state.tracks = state.tracks.filter((t) => t.id !== binds[0]);
          return { meta: { changes: before - state.tracks.length } };
        },
      };
    }
    if (s.startsWith('SELECT * FROM track_requests WHERE id')) {
      return { first: () => state.requests.find((r) => r.id === binds[0]) || null };
    }
    if (s.includes('INSERT INTO track_requests')) {
      return {
        run: async () => {
          const [id, memberId, memberName, name, artist] = binds;
          const existing = state.requests.find((r) => r.id === id);
          if (existing) Object.assign(existing, { status: 'pending' });
          else state.requests.push({ id, member_id: memberId, member_name: memberName, name, artist, status: 'pending', requested_at: Date.now() });
          return { meta: { changes: 1 } };
        },
      };
    }
    if (s.includes("FROM track_requests WHERE status = 'pending'")) {
      return { all: async () => ({ results: state.requests.filter((r) => r.status === 'pending') }) };
    }
    if (s.includes("FROM track_requests WHERE member_id") && s.includes("COUNT(*)")) {
      return { first: () => ({ n: state.requests.filter((r) => r.member_id === binds[0] && r.status === 'pending').length }) };
    }
    if (s.includes('FROM track_requests WHERE member_id')) {
      return { all: async () => ({ results: state.requests.filter((r) => r.member_id === binds[0]) }) };
    }
    if (s.startsWith('UPDATE track_requests SET status')) {
      return {
        run: async () => {
          const row = state.requests.find((r) => r.id === binds[2]);
          if (row) row.status = binds[0];
          return { meta: { changes: row ? 1 : 0 } };
        },
      };
    }
    if (s.startsWith('DELETE FROM track_requests WHERE id')) {
      return {
        run: async () => {
          state.requests = state.requests.filter((r) => r.id !== binds[0]);
          return { meta: { changes: 1 } };
        },
      };
    }
    if (s.startsWith('DELETE FROM invites WHERE code')) {
      return {
        run: async () => {
          const before = state.invites.length;
          state.invites = state.invites.filter((i) => i.code !== binds[0]);
          return { meta: { changes: before - state.invites.length } };
        },
      };
    }
    if (s.startsWith('INSERT INTO invites')) {
      return {
        run: async () => {
          const [code, label, maxUses, createdAt, expiresAt] = binds;
          state.invites.push({ code, label, max_uses: maxUses, used: 0, created_at: createdAt, expires_at: expiresAt });
          return { meta: { changes: 1 } };
        },
      };
    }
    if (s.startsWith('SELECT * FROM invites WHERE code')) {
      return { first: () => state.invites.find((i) => i.code === binds[0]) || null };
    }
    if (s.startsWith('UPDATE invites SET used = used + 1')) {
      return {
        run: async () => {
          const inv = state.invites.find((i) => i.code === binds[0] && (i.max_uses === 0 || i.used < i.max_uses));
          if (!inv) return { meta: { changes: 0 } };
          inv.used += 1;
          return { meta: { changes: 1 } };
        },
      };
    }
    if (s.includes('FROM invites')) {
      return { all: async () => ({ results: state.invites }) };
    }
    if (s.startsWith('DELETE FROM member_favorites WHERE member_id')) {
      return {
        run: async () => {
          state.favorites = state.favorites.filter((f) => f.member_id !== binds[0]);
          return { meta: { changes: 1 } };
        },
      };
    }
    if (s.includes('member_favorites')) {
      return { run: async () => ({}), all: async () => ({ results: state.favorites }) };
    }
    if (s.startsWith('DELETE FROM member_recovery WHERE member_id')) {
      return {
        run: async () => {
          state.memberRecovery = state.memberRecovery.filter((r) => r.member_id !== binds[0]);
          return { meta: { changes: 1 } };
        },
      };
    }
    if (s.startsWith('SELECT * FROM member_recovery WHERE recovery_code')) {
      return { first: () => state.memberRecovery.find((r) => r.recovery_code === binds[0]) || null };
    }
    if (s.startsWith('SELECT * FROM member_recovery WHERE member_id')) {
      return { first: () => state.memberRecovery.find((r) => r.member_id === binds[0]) || null };
    }
    if (s.startsWith('INSERT INTO member_recovery')) {
      return {
        run: async () => {
          const [member_id, pin_hash, recovery_code, updated_at] = binds;
          const idx = state.memberRecovery.findIndex((r) => r.member_id === member_id);
          const row = { member_id, pin_hash, recovery_code, updated_at };
          if (idx >= 0) state.memberRecovery[idx] = row;
          else state.memberRecovery.push(row);
          return { meta: { changes: 1 } };
        },
      };
    }
    if (s.startsWith('SELECT * FROM source_health')) {
      return { all: async () => ({ results: state.sourceHealth }) };
    }
    if (s.startsWith('DELETE FROM source_health WHERE name')) {
      return {
        run: async () => {
          state.sourceHealth = state.sourceHealth.filter((r) => r.name !== binds[0]);
          return { meta: { changes: 1 } };
        },
      };
    }
    if (s.startsWith('INSERT INTO source_health')) {
      return {
        run: async () => {
          const [name, score, ewma_ms, success_count, fail_count, consecutive_fail, cooldown_until, last_ok_at, last_probe_at, last_error, disabled, updated_at] = binds;
          const row = { name, score, ewma_ms, success_count, fail_count, consecutive_fail, cooldown_until, last_ok_at, last_probe_at, last_error, disabled, updated_at };
          const idx = state.sourceHealth.findIndex((r) => r.name === name);
          if (idx >= 0) state.sourceHealth[idx] = row;
          else state.sourceHealth.push(row);
          return { meta: { changes: 1 } };
        },
      };
    }
    if (s.startsWith('SELECT * FROM custom_sources')) {
      return { all: async () => ({ results: state.customSources.filter((c) => c.enabled !== 0) }) };
    }
    if (s.startsWith('DELETE FROM custom_sources WHERE name')) {
      return {
        run: async () => {
          state.customSources = state.customSources.filter((c) => c.name !== binds[0]);
          return { meta: { changes: 1 } };
        },
      };
    }
    if (s.startsWith('INSERT INTO custom_sources')) {
      return {
        run: async () => {
          const [name, base, api_key, style, platforms, priority, created_at] = binds;
          const row = { name, base, api_key, style, platforms, priority, enabled: 1, created_at };
          const idx = state.customSources.findIndex((c) => c.name === name);
          if (idx >= 0) state.customSources[idx] = row;
          else state.customSources.push(row);
          return { meta: { changes: 1 } };
        },
      };
    }
    if (s.includes("sqlite_master")) {
      return { first: () => (state.migrated ? { name: 'track_requests' } : null) };
    }
    if (s.includes('library_meta')) {
      return { first: () => ({ value: 0 }), run: async () => ({}) };
    }
    if (s.startsWith('SELECT') && s.includes('FROM tracks')) {
      return { all: async () => ({ results: state.tracks }), first: () => state.tracks[0] || null };
    }

    state.unknownSql.push(s.slice(0, 90));
    return { first: () => null, all: async () => ({ results: [] }), run: async () => ({ meta: { changes: 0 } }) };
  };

  /**
   * Every method returns a promise, because the real D1 does and the code
   * relies on it — `isOwner` ends with `.first().catch(() => null)`, which on a
   * stub that returned plain values threw "Cannot read properties of null
   * (reading 'catch')" and turned eleven permission tests red for a reason that
   * had nothing to do with permissions.
   */
  const wrap = (sql, binds) => {
    const h = run(sql, binds);
    return {
      first: async () => (h.first ? h.first() : null),
      all: async () => (h.all ? h.all() : { results: [] }),
      run: async () => (h.run ? h.run() : { meta: { changes: 0 } }),
    };
  };

  return {
    prepare(sql) {
      return {
        bind: (...binds) => wrap(sql, binds),
        first: () => wrap(sql, []).first(),
        all: () => wrap(sql, []).all(),
        run: () => wrap(sql, []).run(),
      };
    },
    batch: async (stmts) => Promise.all(stmts.map((st) => (st?.run ? st.run() : {}))),
  };
}

function makeEnv(state) {
  return {
    DB: makeDB(state),
    MUSIC: {
      get: async () => null,
      put: async () => ({}),
      delete: async () => ({}),
      head: async () => null,
    },
    LIBRARY_QUOTA_MB: '1024',
  };
}

function freshState() {
  return {
    members: [
      { id: 'own', token: 'owner-token', name: '站长', is_owner: 1, created_at: 1, last_seen: 1 },
      { id: 'mem', token: 'member-token', name: '小明', is_owner: 0, created_at: 1, last_seen: 1 },
    ],
    tracks: [{ id: '111', name: 'Song', artist: 'A', object_key: 'audio/x.mp3', bytes: 10, level: '' }],
    requests: [],
    invites: [{ code: 'AAAA-BBBB', label: '', max_uses: 1, used: 0, created_at: 1, expires_at: null }],
    favorites: [],
    memberRecovery: [],
    sourceHealth: [],
    customSources: [],
    migrated: true,
    unknownSql: [],
  };
}

/** Call the worker the way Pages Functions does. */
async function call(state, path, { method = 'GET', token, body, headers: extraHeaders } = {}) {
  const url = `https://vplayer.test/api/${path}`;
  const headers = { 'content-type': 'application/json', ...(extraHeaders || {}) };
  if (token) headers.authorization = `Bearer ${token}`;
  const request = new Request(url, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const waits = [];
  const res = await onRequest({
    request,
    env: makeEnv(state),
    params: { path: path.split('?')[0].split('/') },
    waitUntil: (p) => waits.push(Promise.resolve(p).catch(() => {})),
  });
  if (waits.length) await Promise.all(waits);
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json, headers: res.headers };
}

/* --------------------------------- tests ---------------------------------- */

const results = [];
async function test(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true });
  } catch (err) {
    results.push({ name, ok: false, err });
  }
}

await test('a member cannot delete a cloud track', async () => {
  const state = freshState();
  const { status, json } = await call(state, 'library/111', { method: 'DELETE', token: 'member-token' });
  assert.equal(status, 403, `expected 403, got ${status}: ${JSON.stringify(json)}`);
  assert.equal(state.tracks.length, 1, 'the track was deleted anyway');
});

await test('the owner can delete a cloud track', async () => {
  const state = freshState();
  const { status } = await call(state, 'library/111', { method: 'DELETE', token: 'owner-token' });
  assert.equal(status, 200);
  assert.equal(state.tracks.length, 0, 'the owner was refused');
});

await test('no token cannot delete either', async () => {
  const state = freshState();
  const { status } = await call(state, 'library/111', { method: 'DELETE' });
  // 401 now, not 403. This asserted 403 because the harness never answered the
  // gate's `SELECT 1 FROM members LIMIT 1` probe, so the gate concluded the site
  // was still single-user and the request reached the owner check instead.
  // Unauthenticated is the more accurate of the two answers; what the test is
  // really about is that the row survives.
  assert.ok(status === 401 || status === 403, `expected a refusal, got ${status}`);
  assert.equal(state.tracks.length, 1);
});

await test('a member upload becomes a request, and fetches nothing', async () => {
  const state = freshState();
  const { status, json } = await call(state, 'library/222', {
    method: 'PUT',
    token: 'member-token',
    body: { name: '合拍', artist: '许嵩' },
  });
  assert.equal(status, 200, JSON.stringify(json));
  assert.equal(json.pending, true, 'the upload was not queued');
  assert.equal(state.requests.length, 1);
  assert.equal(state.requests[0].member_name, '小明');
  // Nothing was ingested: a queued request must not cost storage or quota.
  assert.equal(state.tracks.length, 1, 'a pending request ingested bytes anyway');
});

await test('a member sees their own queue; the owner sees everyone\'s', async () => {
  const state = freshState();
  await call(state, 'library/222', { method: 'PUT', token: 'member-token', body: { name: 'X' } });

  const mine = await call(state, 'library/requests', { token: 'member-token' });
  assert.equal(mine.json.owner, false);
  assert.equal(mine.json.requests.length, 1);

  const theirs = await call(state, 'library/requests', { token: 'owner-token' });
  assert.equal(theirs.json.owner, true, 'the owner was not recognised as such');
  assert.equal(theirs.json.requests.length, 1);
});

await test('a member cannot approve their own request', async () => {
  const state = freshState();
  await call(state, 'library/222', { method: 'PUT', token: 'member-token', body: { name: 'X' } });
  const { status } = await call(state, 'library/requests/decide', {
    method: 'POST',
    token: 'member-token',
    body: { id: '222', approve: true },
  });
  assert.equal(status, 403, 'a member approved their own upload');
  assert.equal(state.requests[0].status, 'pending');
});

await test('the owner can reject, and the row records it', async () => {
  const state = freshState();
  await call(state, 'library/222', { method: 'PUT', token: 'member-token', body: { name: 'X' } });
  const { status, json } = await call(state, 'library/requests/decide', {
    method: 'POST',
    token: 'owner-token',
    body: { id: '222', approve: false },
  });
  assert.equal(status, 200, JSON.stringify(json));
  assert.equal(json.approved, false);
  assert.equal(state.requests[0].status, 'rejected');
});

await test('a member cannot prune or purge the library', async () => {
  for (const path of ['library/prune', 'library/purge']) {
    const state = freshState();
    const { status } = await call(state, path, { method: 'POST', token: 'member-token' });
    assert.equal(status, 403, `${path} was allowed for a member`);
  }
});

await test('a member cannot rewrite shared metadata', async () => {
  const state = freshState();
  const { status } = await call(state, 'library/repair', {
    method: 'POST',
    token: 'member-token',
    body: { tracks: [{ id: '111', name: 'hijacked' }] },
  });
  assert.equal(status, 403, 'a member repaired shared metadata');
});

await test('a member can still play from the library', async () => {
  // The whole point of a shared library. A permission model that blocks this
  // has broken the feature rather than secured it.
  const state = freshState();
  const { status } = await call(state, 'library', { token: 'member-token' });
  assert.equal(status, 200, 'a member could not list the shared library');
});

await test('only the owner can delete an invite', async () => {
  const state = freshState();
  const denied = await call(state, 'members/invites', {
    method: 'DELETE',
    token: 'member-token',
    body: { code: 'AAAA-BBBB' },
  });
  assert.equal(denied.status, 403, 'a member deleted an invite code');
  assert.equal(state.invites.length, 1);

  const ok = await call(state, 'members/invites', {
    method: 'DELETE',
    token: 'owner-token',
    body: { code: 'AAAA-BBBB' },
  });
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
  assert.equal(state.invites.length, 0);
});

await test('deleting a missing invite says so rather than reporting success', async () => {
  const state = freshState();
  const { status } = await call(state, 'members/invites', {
    method: 'DELETE',
    token: 'owner-token',
    body: { code: 'ZZZZ-ZZZZ' },
  });
  assert.equal(status, 400);
});

await test('with no members at all, the app stays single-user', async () => {
  // The library predates the member system and has to keep working without it,
  // or adding invites would lock the original owner out of their own app.
  const state = freshState();
  state.members = [];
  const { status } = await call(state, 'library/111', { method: 'DELETE' });
  assert.equal(status, 200, 'a single-user install was refused its own library');
});

await test('before the migration, an upload says so instead of erroring', async () => {
  const state = freshState();
  state.migrated = false;
  const { status, json } = await call(state, 'library/222', {
    method: 'PUT',
    token: 'member-token',
    body: { name: 'X' },
  });
  assert.equal(status, 503, `expected 503, got ${status}: ${JSON.stringify(json)}`);
  assert.match(json.error, /0002/, 'the message does not say which migration to run');
});

await test('before the migration, the queue is empty rather than broken', async () => {
  // Deploying and migrating cannot be simultaneous, so one is always first.
  // Opening the settings panel in that window must not look like a failure.
  const state = freshState();
  state.migrated = false;
  const { status, json } = await call(state, 'library/requests', { token: 'owner-token' });
  assert.equal(status, 200, JSON.stringify(json));
  assert.deepEqual(json.requests, []);
  assert.equal(json.migrated, false);
});

await test('after the migration, nothing about that is reported', async () => {
  const state = freshState();
  const { json } = await call(state, 'library/requests', { token: 'owner-token' });
  assert.notEqual(json.migrated, false, 'still reporting itself unmigrated');
});

/* ------------------ the token an audio tag has to put in the url ----------- */

/**
 * `<audio src>` and `<img src>` cannot send an Authorization header, so the
 * access gate accepts `?token=` as well — its own comment says so. The client
 * has to actually put it there, and for /api/library/audio/:id it did not: once
 * a member row existed the gate went live and every library track answered 401,
 * the element errored, skipBroken advanced, and the whole queue scrolled past.
 *
 * These pin the server half. api.song() now runs a resolved /api/ url through
 * withToken(), which is the client half.
 */
await test('a library route accepts the token in the query string', async () => {
  const state = freshState();
  const { status, json } = await call(state, 'library?token=member-token');
  assert.equal(status, 200, `expected 200, got ${status}: ${JSON.stringify(json)}`);
});

await test('without a token at all it is still 401', async () => {
  const state = freshState();
  const { status } = await call(state, 'library');
  assert.equal(status, 401);
});

await test('a wrong token in the query string does not open the gate', async () => {
  const state = freshState();
  const { status } = await call(state, 'library?token=not-a-real-token');
  assert.equal(status, 401);
});

/* ------------------- what an owner is told when ingest fails --------------- */
/**
 * The bug this covers: approving an upload resolves the audio primary-first
 * and falls back to the community pool, but the ingest paths dropped the
 * primary's error and let the fallback's propagate alone. An owner saw
 * "lxv5 返回 404" and concluded the app had gone to a backup source behind
 * their back. The fallback is not a source anyone picks — it only ever runs
 * after the primary has already failed — so the primary's reason has to lead.
 */
const realFetch = globalThis.fetch;

/** Every upstream call fails, so resolution has to give up and explain itself. */
function stubAllUpstreamsDown() {
  globalThis.fetch = async (input) => {
    const url = String(input?.url ?? input);
    if (url.includes('api.chksz.com')) return new Response(JSON.stringify({ code: 404 }), { status: 404 });
    // Every backend in the fallback pool.
    return new Response('not found', { status: 404 });
  };
}

await test('an approval that cannot resolve names the primary, not only the fallback', async () => {
  const state = freshState();
  state.requests.push({
    id: '999', member_id: 'mem', member_name: '小明', name: '乌梅子酱 (粤语版)',
    artist: '何乾樑', status: 'pending', requested_at: 1,
  });
  stubAllUpstreamsDown();
  try {
    const { status, json } = await call(state, 'library/requests/decide', {
      method: 'POST', token: 'owner-token', body: { id: '999', approve: true },
    });
    assert.notEqual(status, 200, 'it claimed success with nothing resolved');
    assert.match(json.error || '', /主源/, 'the message does not mention the primary at all');
  } finally {
    globalThis.fetch = realFetch;
  }
});

await test('a fallback washout names every backend it tried, not just the last', async () => {
  const state = freshState();
  state.requests.push({
    id: '998', member_id: 'mem', member_name: '小明', name: 'X',
    artist: 'Y', status: 'pending', requested_at: 1,
  });
  stubAllUpstreamsDown();
  try {
    const { json } = await call(state, 'library/requests/decide', {
      method: 'POST', token: 'owner-token', body: { id: '998', approve: true },
    });
    // `startAt` rotates, so whichever backend came last was arbitrary — the
    // count is what actually tells the owner this is not one backend's fault.
    assert.match(json.error || '', /备用源 \d+ 个都没给出地址/, `got: ${json.error}`);
  } finally {
    globalThis.fetch = realFetch;
  }
});

await test('rejecting never touches a resolver at all', async () => {
  const state = freshState();
  state.requests.push({
    id: '997', member_id: 'mem', member_name: '小明', name: 'Z',
    artist: 'Y', status: 'pending', requested_at: 1,
  });
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    return new Response('{}', { status: 200 });
  };
  try {
    const { status } = await call(state, 'library/requests/decide', {
      method: 'POST', token: 'owner-token', body: { id: '997', approve: false },
    });
    assert.equal(status, 200);
    assert.equal(calls, 0, 'a rejection went looking for audio it is never going to store');
  } finally {
    globalThis.fetch = realFetch;
  }
});


/* ---------------- LX_POOL multi-protocol & keyless fallback ---------------- */

await test('LX_POOL ships 6 live-verified nodes across meting, gd, qq-direct, and kg-direct protocols', async () => {
  assert.equal(__test.LX_POOL.length, 6);
  assert.ok(!__test.LX_POOL.some((b) => b.name === 'meting-duanjinglin'), 'SafeLine WAF node meting-duanjinglin should be removed');
  assert.equal(__test.LX_POOL.find((b) => b.name === 'meting-injahow')?.base, 'https://api.injahow.cn/meting/');
  assert.ok(!__test.LX_POOL.find((b) => b.name === 'meting-pentsuo')?.platforms?.includes('tx'), 'meting-pentsuo should omit broken tx route');
  const styles = new Set(__test.LX_POOL.map((b) => b.style));
  for (const expected of ['meting', 'gd', 'qq-direct', 'kg-direct']) {
    assert.ok(styles.has(expected), `missing protocol style: ${expected}`);
  }
});

await test('GD Studio 2026.09.25 signature uses customized K[29]=0xFCFEA3F8 MD5 and maps flac24bit to br=999 with auto-downgrade', async () => {
  // Verify customized K[29] MD5 matches CharlesPikachu/musicdl GDStudioMusicClient.makesign
  const sig = __test.makeGdSign('36990266', 'music.gdstudio.xyz', '2026.09.25', 1792037000);
  assert.equal(sig, '5B41691B');

  const askedUrls = [];
  globalThis.fetch = async (input, init) => {
    const u = String(input?.url ?? input);
    askedUrls.push(u);
    if (u.includes('br=999')) {
      // Simulate track having no Hi-Res tier (GD Studio returns 200 with br: -1, url: '')
      return new Response(JSON.stringify({ url: '', br: -1, size: 0 }), { status: 200 });
    }
    if (u.includes('br=740')) {
      return new Response(JSON.stringify({ url: 'https://cdn.gdstudio.test/lossless.flac', br: 740, size: 24000000 }), { status: 200 });
    }
    return new Response('unexpected', { status: 500 });
  };
  try {
    const gdNode = __test.LX_POOL.find((b) => b.name === 'gd-api');
    const url = await __test.askLxBackend(gdNode, 'wy', '36990266', 'flac24bit', undefined);
    assert.equal(url, 'https://cdn.gdstudio.test/lossless.flac');
    assert.equal(askedUrls.length, 2, 'should try br=999 then auto-downgrade to br=740');
    assert.match(askedUrls[0], /br=999/);
    assert.match(askedUrls[0], /[?&]s=[0-9A-F]{8}/);
    assert.match(askedUrls[1], /br=740/);
  } finally {
    globalThis.fetch = realFetch;
  }
});

await test('ncm protocol rejects 30s freeTrialInfo clips and falls back to /song/url/match', async () => {
  const asked = [];
  globalThis.fetch = async (input, init) => {
    const u = String(input?.url ?? input);
    asked.push(u);
    if (u.includes('/song/url/v1')) {
      return new Response(
        JSON.stringify({
          code: 200,
          data: [{ id: 36990266, url: 'https://m8.music.126.net/trial-30s.mp3', freeTrialInfo: { start: 0, end: 30 } }],
        }),
        { status: 200 }
      );
    }
    if (u.includes('/song/url/match')) {
      return new Response(
        JSON.stringify({ code: 200, data: { url: 'https://unblocked.cdn.test/full-track.mp3' } }),
        { status: 200 }
      );
    }
    return new Response('not found', { status: 404 });
  };
  try {
    const ncmNode = { name: 'ncm-custom-test', base: 'https://ncm.example.test', key: '', style: 'ncm', platforms: ['wy'] };
    const url = await __test.askLxBackend(ncmNode, 'wy', '36990266', '320k', undefined);
    assert.equal(url, 'https://unblocked.cdn.test/full-track.mp3');
    assert.equal(asked.length, 2);
  } finally {
    globalThis.fetch = realFetch;
  }
});

await test('meting protocol handles 302 Location redirects and rejects /404 placeholder redirects', async () => {
  const metingNode = __test.LX_POOL.find((b) => b.name === 'meting-qijieya');
  globalThis.fetch = async () =>
    new Response(null, {
      status: 302,
      headers: { location: 'https://music.163.com/404' },
    });
  try {
    await assert.rejects(
      () => __test.askLxBackend(metingNode, 'wy', '36990266', '320k', undefined),
      /重定向到无效地址/
    );

    globalThis.fetch = async () =>
      new Response(null, {
        status: 302,
        headers: { location: 'https://m701.music.126.net/real-stream.mp3' },
      });
    const url = await __test.askLxBackend(metingNode, 'wy', '36990266', '320k', undefined);
    assert.equal(url, 'https://m701.music.126.net/real-stream.mp3');
  } finally {
    globalThis.fetch = realFetch;
  }
});

await test('resolveViaLx skips incompatible platform nodes in 0ms and prioritizes healthy nodes over cooling nodes', async () => {
  __test.clearLxHealth();
  const hitHosts = [];
  globalThis.fetch = async (input, init) => {
    const u = String(input?.url ?? input);
    hitHosts.push(new URL(u).hostname);
    if (u.includes('api.qijieya.cn')) {
      return new Response('server error', { status: 502 });
    }
    if (u.includes('api.injahow.cn')) {
      return new Response(JSON.stringify({ url: 'https://wy.cdn.test/song.mp3' }), { status: 200 });
    }
    return new Response('not found', { status: 404 });
  };
  try {
    // Resolve a NetEase track: qq-vkey and kugou-direct must never be called
    const res1 = await __test.resolveViaLx({}, 'https://vplayer.test', '36990266', 'exhigh', undefined, 0);
    assert.equal(res1.backend, 'meting-injahow');
    assert.equal(res1.url, 'https://wy.cdn.test/song.mp3');
    assert.ok(!hitHosts.some((h) => h.includes('u.y.qq.com') || h.includes('m.kugou.com')));

    // On the next call with startAt=0, meting-qijieya is in cooldown so meting-injahow is tried FIRST
    hitHosts.length = 0;
    const res2 = await __test.resolveViaLx({}, 'https://vplayer.test', '36990266', 'exhigh', undefined, 0);
    assert.equal(res2.backend, 'meting-injahow');
    assert.equal(hitHosts[0], 'api.injahow.cn', 'cooling node meting-qijieya should be deprioritized behind healthy meting-injahow');
  } finally {
    __test.clearLxHealth();
    globalThis.fetch = realFetch;
  }
});

await test('keyless deployment (no MUSIC_API_KEY) resolves /api/song, /api/lyric, and /api/search via fallbacks', async () => {
  __test.clearLxHealth();
  const state = freshState();
  globalThis.fetch = async (input, init) => {
    const u = String(input?.url ?? input);
    if (u.includes('api.chksz.com')) {
      return new Response('Unauthorized', { status: 401 });
    }
    if (u.includes('music-api.gdstudio.xyz/api.php?types=url')) {
      return new Response(JSON.stringify({ url: 'http://cdn.gdstudio.test/stream.mp3', br: 320, size: 9000000 }), { status: 200 });
    }
    if (u.includes('music.163.com/api/song/lyric')) {
      return new Response(JSON.stringify({ lrc: { lyric: '[00:00.00]无密钥歌词兜底' }, tlyric: { lyric: '[00:00.00]keyless lyric' } }), { status: 200 });
    }
    if (u.includes('music-api.gdstudio.xyz/api.php?types=search')) {
      return new Response(JSON.stringify([{ id: '0039MnYb0qxYhV', name: '晴天', artist: ['周杰伦'], album: '叶惠美', source: 'tencent' }]), { status: 200 });
    }
    return new Response('not found', { status: 404 });
  };
  try {
    const songRes = await call(state, 'song?id=36990266&level=exhigh', { token: 'member-token' });
    assert.equal(songRes.status, 200, JSON.stringify(songRes.json));
    assert.equal(songRes.json.song.via, 'lx');
    assert.equal(songRes.json.song.backend, 'gd-api');
    assert.match(songRes.json.song.url, /^(?:https:\/\/vplayer\.test)?\/api\/stream\?url=/);

    const lyricRes = await call(state, 'lyric?id=36990266&fresh=1', { token: 'member-token' });
    assert.equal(lyricRes.status, 200, JSON.stringify(lyricRes.json));
    assert.equal(lyricRes.json.lrc, '[00:00.00]无密钥歌词兜底');
    assert.equal(lyricRes.json.tlrc, '[00:00.00]keyless lyric');

    const searchRes = await call(state, 'search?q=%E6%99%B4%E5%A4%A9&source=qq', { token: 'member-token' });
    assert.equal(searchRes.status, 200, JSON.stringify(searchRes.json));
    assert.equal(searchRes.json.items.length, 1);
    assert.equal(searchRes.json.items[0].id, 'qq:0039MnYb0qxYhV');
    assert.equal(searchRes.json.items[0].artist, '周杰伦');
  } finally {
    __test.clearLxHealth();
    globalThis.fetch = realFetch;
  }
});


await test("direct keyless QQ & KuGou search, lyrics, and song playback work when MUSIC_API_KEY is absent", async () => {
  __test.clearLxHealth();
  const state = freshState();
  let chkszCalls = 0;
  globalThis.fetch = async (input, init) => {
    const u = String(input?.url ?? input);
    if (u.includes("api.chksz.com")) {
      chkszCalls += 1;
      return new Response("Unauthorized", { status: 401 });
    }
    if (u.includes("u.y.qq.com/cgi-bin/musicu.fcg")) {
      const bodyText = String(init?.body || "");
      if (bodyText.includes("DoSearchForQQMusicDesktop")) {
        return new Response(JSON.stringify({
          req_0: {
            data: {
              body: {
                song: {
                  list: [{
                    mid: "0039MnYb0qxYhV",
                    name: "晴天",
                    singer: [{ name: "周杰伦" }],
                    album: { name: "叶惠美", mid: "000MkMni19ClKG" },
                    interval: 269,
                  }],
                },
              },
            },
          },
        }), { status: 200 });
      }
      return new Response(JSON.stringify({
        req_0: {
          data: {
            sip: ["https://dl.stream.qqmusic.qq.com/"],
            midurlinfo: [{ purl: "C4000039MnYb0qxYhV.m4a?vkey=abc123" }],
          },
        },
      }), { status: 200 });
    }
    if (u.includes("c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg")) {
      const lrcB64 = Buffer.from("[00:01.00]故事的小黄花&#10;[00:05.00]从出生那年就飘着", "utf8").toString("base64");
      const transB64 = Buffer.from("[00:01.00]Little yellow flower", "utf8").toString("base64");
      return new Response(JSON.stringify({ lyric: lrcB64, trans: transB64 }), { status: 200 });
    }
    if (u.includes("mobilecdn.kugou.com/api/v3/search/song")) {
      return new Response(JSON.stringify({
        data: {
          info: [{
            hash: "64A02D156E84471E2C8E8279F0A921A3",
            songname: "晴天",
            singername: "周杰伦",
            album_name: "叶惠美",
            duration: 269,
            trans_param: { union_cover: "http://imge.kugou.com/stdmusic/{size}/20200101/cover.jpg" },
          }],
        },
      }), { status: 200 });
    }
    if (u.includes("krcs.kugou.com/search")) {
      return new Response(JSON.stringify({
        candidates: [{ id: "998877", accesskey: "acc_xyz" }],
      }), { status: 200 });
    }
    if (u.includes("lyrics.kugou.com/download")) {
      const kgLrcB64 = Buffer.from("[00:02.00]刮风这天我试过握着你手", "utf8").toString("base64");
      return new Response(JSON.stringify({ content: kgLrcB64 }), { status: 200 });
    }
    if (u.includes("m.kugou.com/app/i/getSongInfo.php")) {
      return new Response(JSON.stringify({
        url: "https://fs.ios.kugou.com/20261017/track.mp3",
        songName: "晴天",
        singerName: "周杰伦",
        album_img: "http://imge.kugou.com/stdmusic/{size}/cover.jpg",
        timeLength: 269,
        bitRate: 320,
      }), { status: 200 });
    }
    if (u.includes("fs.ios.kugou.com/20261017/track.mp3")) {
      return new Response(new Uint8Array(16), { status: 206, headers: { "content-type": "audio/mpeg", "content-range": "bytes 0-15/8500000" } });
    }
    return new Response("not found", { status: 404 });
  };
  try {
    // 1. QQ direct search
    const qqSearch = await call(state, "search?q=%E6%99%B4%E5%A4%A9&source=qq", { token: "member-token" });
    assert.equal(qqSearch.status, 200);
    assert.equal(qqSearch.json.items[0].id, "qq:0039MnYb0qxYhV");
    assert.match(qqSearch.json.items[0].cover, /y.gtimg.cn.*000MkMni19ClKG.jpg/);

    // 2. QQ direct lyric (Base64 + HTML entity decoding)
    const qqLyric = await call(state, "lyric?id=qq:0039MnYb0qxYhV&fresh=1", { token: "member-token" });
    assert.equal(qqLyric.status, 200);
    assert.match(qqLyric.json.lrc, /故事的小黄花/);
    assert.match(qqLyric.json.tlrc, /Little yellow flower/);

    // 3. QQ direct song (and resolveWithDowngrade fast-fails after 1 call on 401!)
    chkszCalls = 0;
    const qqSong = await call(state, "song?id=qq:0039MnYb0qxYhV&level=lossless", { token: "member-token" });
    assert.equal(qqSong.status, 200, JSON.stringify(qqSong.json));
    assert.equal(chkszCalls, 1, "resolveWithDowngrade should break immediately on 401 instead of looping 5 times");
    assert.match(qqSong.json.song.url, /dl\.stream\.qqmusic\.qq\.com.*C4000039MnYb0qxYhV\.m4a/);

    // 4. KuGou direct search
    const kgSearch = await call(state, "search?q=%E6%99%B4%E5%A4%A9&source=kg", { token: "member-token" });
    assert.equal(kgSearch.status, 200);
    assert.equal(kgSearch.json.items[0].id, "kg:64A02D156E84471E2C8E8279F0A921A3");
    assert.match(kgSearch.json.items[0].cover, /https:\/\/imge\.kugou\.com\/stdmusic\/400\//);

    // 5. KuGou direct two-step lyric
    const kgLyric = await call(state, "lyric?id=kg:64A02D156E84471E2C8E8279F0A921A3&fresh=1", { token: "member-token" });
    assert.equal(kgLyric.status, 200);
    assert.match(kgLyric.json.lrc, /刮风这天我试过握着你手/);

    // 6. KuGou direct song
    chkszCalls = 0;
    const kgSong = await call(state, "song?id=kg:64A02D156E84471E2C8E8279F0A921A3&level=exhigh", { token: "member-token" });
    assert.equal(kgSong.status, 200, JSON.stringify(kgSong.json));
    assert.equal(chkszCalls, 1);
    assert.equal(kgSong.json.song.url, "https://fs.ios.kugou.com/20261017/track.mp3");
    assert.equal(kgSong.json.song.name, "晴天");
  } finally {
    globalThis.fetch = realFetch;
  }
});

await test("lxtest tests every node in LX_POOL with a platform-compatible track id (wy, tx, kg)", async () => {
  const state = freshState();
  globalThis.fetch = async (input, init) => {
    const u = String(input?.url ?? input);
    if (u.includes("u.y.qq.com")) {
      return new Response(JSON.stringify({
        req_0: { data: { sip: ["https://dl.stream.qqmusic.qq.com/"], midurlinfo: [{ purl: "C400test.m4a?vkey=1" }] } },
      }), { status: 200 });
    }
    if (u.includes("m.kugou.com")) {
      return new Response(JSON.stringify({ url: "https://fs.ios.kugou.com/test.mp3" }), { status: 200 });
    }
    return new Response(JSON.stringify({ code: 0, url: "https://cdn.test/ok.mp3", data: { url: "https://cdn.test/ok.mp3" } }), { status: 200 });
  };
  try {
    const res = await call(state, "lxtest?level=exhigh", { token: "member-token" });
    assert.equal(res.status, 200);
    assert.equal(res.json.poolSize, 6);
    const alive = res.json.results.filter((r) => r.ok);
    assert.equal(alive.length, 6, `expected 6/6 alive, got ${alive.length}: ${JSON.stringify(res.json.results)}`);
  } finally {
    globalThis.fetch = realFetch;
  }
});

await test("listTracks filters out metadata-only stubs (bytes = 0) so libraryIds never points at 404 R2 objects", async () => {
  const state = freshState();
  state.tracks.push({ id: "stub-zero", name: "Broken Stub", artist: "X", object_key: "", bytes: 0, level: "" });
  const res = await call(state, "library", { token: "member-token" });
  assert.equal(res.status, 200);
  const ids = res.json.tracks.map((t) => t.id);
  assert.ok(ids.includes("111"));
  assert.ok(!ids.includes("stub-zero"), "metadata-only stub with 0 bytes leaked into /api/library");
});


await test("Screenshot 1-4 regression: lxtest 12/12 failover, QQ search 404 cascade + covers, KuGou via=lx cross-source match, and NetEase cloudsearch covers", async () => {
  __test.clearLxHealth();
  const state = freshState();
  globalThis.fetch = async (input) => {
    const u = String(input?.url ?? input);
    // Simulate Screenshot 3: api.chksz.com returns 404 on /qq_music, u.y.qq.com returns empty
    if (u.includes("api.chksz.com")) return new Response("not found", { status: 404 });
    if (u.includes("u.y.qq.com")) return new Response(JSON.stringify({ req_0: { data: { midurlinfo: [{ purl: "" }] } } }), { status: 200 });
    if (u.includes("c.y.qq.com/soso")) return new Response("forbidden", { status: 403 });

    // Simulate Screenshot 1: gd-xyz and gd-org return 401 Invalid request, huibq returns 503, yiyuzhang returns 502
    if (u.includes("music.gdstudio.xyz/api.php") || u.includes("music.gdstudio.org/api.php")) {
      return new Response(JSON.stringify({ detail: "Invalid request." }), { status: 401 });
    }
    if (u.includes("lxmusicapi.onrender.com")) return new Response("Service Unavailable", { status: 503 });
    if (u.includes("yiyuzhang.xyz")) return new Response("Bad Gateway", { status: 502 });

    // Simulate Screenshot 2: KuGou m.kugou.com returns metadata but empty url (overseas IP block)
    if (u.includes("m.kugou.com/app/i/getSongInfo.php")) {
      return new Response(JSON.stringify({
        errcode: 0, status: 1, url: "",
        songName: "Waiting for Love", singerName: "Avicii",
        album_img: "http://imge.kugou.com/stdmusic/{size}/cover.jpg",
      }), { status: 200 });
    }
    if (u.includes("gateway.kugou.com")) return new Response(JSON.stringify({ status: 0, url: [] }), { status: 200 });

    // Working nodes from Screenshot 1: music-api.gdstudio.xyz, viniport.com, yybbmusic.top, meting-*
    if (u.includes("music-api.gdstudio.xyz/api.php?types=search")) {
      return new Response(JSON.stringify([{
        id: "001AviciiMid",
        name: "Waiting For Love",
        artist: ["Avicii"],
        album: "Stories",
        pic_id: "002AlbumMid",
        source: "tencent",
      }]), { status: 200 });
    }
    if (u.includes("music-api.gdstudio.xyz/api.php?types=url")) {
      return new Response(JSON.stringify({ url: "https://cdn.gdstudio.test/playable-stream.mp3", br: 320, size: 9000000 }), { status: 200 });
    }
    if (u.includes("viniport.com") || u.includes("yybbmusic.top")) {
      return new Response(JSON.stringify({ code: 200, data: [{ id: 1, url: "https://ncm.cdn.test/playable.mp3" }] }), { status: 200 });
    }
    if (u.includes("duanjinglin.com") || u.includes("pentsuo.com") || u.includes("injahow.cn") || u.includes("qijieya.cn")) {
      return new Response(JSON.stringify({ url: "https://meting.cdn.test/playable.mp3" }), { status: 200 });
    }
    if (u.includes("music.163.com/api/cloudsearch/pc")) {
      return new Response(JSON.stringify({
        result: {
          songs: [{
            id: 31877628,
            name: "Waiting For Love",
            ar: [{ name: "Avicii" }],
            al: { name: "Stories", picUrl: "http://p1.music.126.net/avicii-cover.jpg" },
          }],
        },
      }), { status: 200 });
    }
    return new Response("not found", { status: 404 });
  };
  try {
    // 1. Screenshot 1: lxtest?id=36990266&level=exhigh -> all verified nodes pass!
    const lxRes = await call(state, "lxtest?id=36990266&level=exhigh", { token: "member-token" });
    assert.equal(lxRes.status, 200);
    const okCount = lxRes.json.results.filter((r) => r.ok).length;
    assert.equal(okCount, 6, `expected 6/6 nodes ok in lxtest, got ${okCount}: ${JSON.stringify(lxRes.json.results)}`);

    // 2. Screenshot 2: KuGou track played in 备用源 (via=lx) mode resolves via cross-source match!
    const kgPlay = await call(
      state,
      "song?id=kg:ABCD1234&level=exhigh&via=lx&name=Waiting+for+Love&artist=Avicii",
      { token: "member-token" }
    );
    assert.equal(kgPlay.status, 200, JSON.stringify(kgPlay.json));
    assert.match(kgPlay.json.song.url, /playable-stream.mp3/);

    // 3. Screenshot 3: QQ search for Avicii cascades past 404 to GD Studio and populates y.gtimg.cn cover!
    const qqSearch = await call(state, "search?q=Avicii&source=qq", { token: "member-token" });
    assert.equal(qqSearch.status, 200);
    assert.equal(qqSearch.json.items.length, 1);
    assert.equal(qqSearch.json.items[0].id, "qq:001AviciiMid");
    assert.equal(qqSearch.json.items[0].cover, "https://y.gtimg.cn/music/photo_new/T002R300x300M000002AlbumMid.jpg");

    // 4. Screenshot 4: NetEase search for Avicii returns cloudsearch/pc covers!
    const wySearch = await call(state, "search?q=Avicii&source=163", { token: "member-token" });
    assert.equal(wySearch.status, 200);
    assert.equal(wySearch.json.items[0].cover, "https://p1.music.126.net/avicii-cover.jpg");
  } finally {
    __test.clearLxHealth();
    globalThis.fetch = realFetch;
  }
});

await test("Deep verification (via=lx): 12/12 NCM node failover, QQ 502/503 mirror search + play + lyric + PWA/cloud upload without touching api.chksz.com, and lxtest?deep=1", async () => {
  __test.clearLxHealth();
  const state = freshState();
  let chkszCalls = 0;
  globalThis.fetch = async (input) => {
    const u = String(input?.url ?? input);
    if (u.includes("api.chksz.com")) {
      chkszCalls += 1;
      return new Response("Bad Gateway", { status: 502 });
    }
    // Simulate ALL 3 NCM nodes (yiyuzhang, yybbmusic, viniport) failing/timing out
    if (u.includes("yiyuzhang.xyz") || u.includes("yybbmusic.top") || u.includes("viniport.com")) {
      return new Response("Gateway Timeout", { status: 504 });
    }
    // Simulate Tencent search & GD Studio source=tencent search returning empty (overseas Worker IP block + disabled site)
    if (u.includes("u.y.qq.com") || u.includes("c.y.qq.com/soso") || u.includes("shc.y.qq.com/soso")) {
      return new Response(JSON.stringify({ code: 0, data: { song: { list: [] } } }), { status: 200 });
    }
    if (u.includes("music-api.gdstudio.xyz/api.php?types=search") && u.includes("source=tencent")) {
      return new Response(JSON.stringify([]), { status: 200 });
    }
    if (u.includes("music-api.gdstudio.xyz/api.php?types=search")) {
      return new Response(JSON.stringify([{
        id: "27591651",
        name: "医生",
        artist: ["许嵩"],
        album: "苏格拉没有底",
        source: "netease",
      }]), { status: 200 });
    }
    if (u.includes("music.163.com/api/cloudsearch/pc")) {
      const isQt = u.includes("%E6%99%B4%E5%A4%A9") || u.includes("晴天");
      return new Response(JSON.stringify({
        result: {
          songs: [
            isQt
              ? {
                  id: 186016,
                  name: "晴天",
                  ar: [{ name: "周杰伦" }],
                  al: { name: "叶惠美", picUrl: "http://p1.music.126.net/qingtian-cover.jpg" },
                  dt: 269000,
                }
              : {
                  id: 27591651,
                  name: "医生",
                  ar: [{ name: "许嵩" }],
                  al: { name: "苏格拉没有底", picUrl: "http://p1.music.126.net/yisheng-cover.jpg" },
                },
          ],
        },
      }), { status: 200 });
    }
    if (u.includes("mobilecdn.kugou.com/api/v3/search/song")) {
      return new Response(JSON.stringify({
        data: {
          info: [{
            hash: "64A02D156E84471E2C8E8279F0A921A3",
            songname: "晴天",
            singername: "周杰伦",
            album_name: "叶惠美",
            duration: 269,
          }],
        },
      }), { status: 200 });
    }
    if (u.includes("music.163.com/api/song/lyric") || u.includes("music-api.gdstudio.xyz/api.php?types=lyric")) {
      return new Response(JSON.stringify({ lrc: { lyric: "[00:00.00]她是第几个爱上医生的病人" }, lyric: "[00:00.00]她是第几个爱上医生的病人" }), { status: 200 });
    }
    if (u.includes("c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg")) {
      const b64 = Buffer.from("[00:00.00]QQ歌词验证通过", "utf8").toString("base64");
      return new Response(JSON.stringify({ lyric: b64 }), { status: 200 });
    }
    if (u.includes("krcs.kugou.com/search")) {
      return new Response(JSON.stringify({ candidates: [{ id: "1", accesskey: "k" }] }), { status: 200 });
    }
    if (u.includes("lyrics.kugou.com/download")) {
      const b64 = Buffer.from("[00:00.00]酷狗歌词验证通过", "utf8").toString("base64");
      return new Response(JSON.stringify({ content: b64 }), { status: 200 });
    }
    if (u.includes("music-api.gdstudio.xyz/api.php?types=url") || u.includes("pentsuo.com") || u.includes("duanjinglin.com") || u.includes("injahow.cn") || u.includes("qijieya.cn")) {
      return new Response(JSON.stringify({ url: "https://cdn.gdstudio.test/yisheng-320k.mp3", br: 320, size: 8800000 }), { status: 200 });
    }
    if (u.includes("cdn.gdstudio.test/yisheng-320k.mp3")) {
      return new Response(new Uint8Array(4096), { status: 200, headers: { "content-type": "audio/mpeg", "content-length": "4096" } });
    }
    return new Response("not found", { status: 404 });
  };

  try {
    // 1. lxtest?deep=1 -> all verified nodes pass + 3-platform deep pipeline passes!
    const deepRes = await call(state, "lxtest?id=36990266&level=exhigh&deep=1", { token: "member-token" });
    assert.equal(deepRes.status, 200);
    assert.equal(deepRes.json.results.filter((r) => r.ok).length, 6, `all 6 nodes should pass: ${JSON.stringify(deepRes.json.results.filter(r => !r.ok))}`);
    assert.ok(deepRes.json.deep, "deep verification report should be returned");
    assert.equal(deepRes.json.deep.platforms.length, 3);
    for (const p of deepRes.json.deep.platforms) {
      assert.ok(p.search.ok, `deep search failed for ${p.code}: ${JSON.stringify(p)}`);
      assert.ok(p.lyric.ok, `deep lyric failed for ${p.code}: ${JSON.stringify(p)}`);
      assert.ok(p.play.ok, `deep play failed for ${p.code}: ${JSON.stringify(p)}`);
    }
    assert.equal(chkszCalls, 0, "deep verification in via=lx mode must never call api.chksz.com");

    // 2. QQ search for 医生 with via=lx succeeds via mirror search and returns qq:wy_27591651 with cover
    const qqSearch = await call(state, "search?q=%E5%8C%BB%E7%94%9F&source=qq&via=lx", { token: "member-token" });
    assert.equal(qqSearch.status, 200);
    assert.equal(qqSearch.json.items.length, 1);
    const item = qqSearch.json.items[0];
    assert.equal(item.id, "qq:wy_27591651");
    assert.equal(item.name, "医生");
    assert.equal(item.artist, "许嵩");
    assert.equal(item.source, "QQ");
    assert.equal(item.cover, "https://p1.music.126.net/yisheng-cover.jpg");
    assert.equal(chkszCalls, 0, "search?via=lx must never call api.chksz.com");

    // 3. Playing qq:wy_27591651 and fetching lyrics in via=lx mode both succeed without api.chksz.com
    const qqPlay = await call(state, `song?id=${encodeURIComponent(item.id)}&level=exhigh&via=lx`, { token: "member-token" });
    assert.equal(qqPlay.status, 200);
    assert.equal(qqPlay.json.song.via, "lx");
    assert.equal(qqPlay.json.song.backend, "meting-qijieya");
    assert.match(qqPlay.json.song.levelLabel, /320K · meting-qijieya/);

    const qqLrc = await call(state, `lyric?id=${encodeURIComponent(item.id)}&fresh=1&via=lx`, { token: "member-token" });
    assert.equal(qqLrc.status, 200);
    assert.match(qqLrc.json.lrc, /她是第几个爱上医生的病人/);

    // 4. Uploading/ingesting qq:wy_27591651 to PWA/cloud library via=lx stores fallback provenance
    const ingestRes = await call(state, `library/${encodeURIComponent(item.id)}?level=exhigh&via=lx`, {
      method: "PUT",
      token: "owner-token",
      body: { name: item.name, artist: item.artist, album: item.album, cover: item.cover, source: item.source },
    });
    assert.equal(ingestRes.status, 200, JSON.stringify(ingestRes.json));
    assert.equal(ingestRes.json.via, "lx");
    assert.equal(ingestRes.json.backend, "meting-qijieya");
    assert.match(ingestRes.json.levelLabel, /320K · meting-qijieya/);
    assert.equal(chkszCalls, 0, "library upload with via=lx must never call api.chksz.com");
  } finally {
    __test.clearLxHealth();
    globalThis.fetch = realFetch;
  }
});

await test("serveTrack validates malformed/out-of-bounds Range headers (416) and ingestTrack blocks private SSRF hosts", async () => {
  const { ingestTrack, serveTrack } = await import("../functions/api/_library.js");
  const state = freshState();
  state.tracks.push({ id: "100", name: "Song", bytes: 1000, object_key: "audio/100.mp3", content_type: "audio/mpeg" });
  const env = makeEnv(state);
  env.MUSIC.get = async (_key, opts) => ({
    body: new Uint8Array(1000),
    range: opts?.range,
  });

  // Out-of-bounds Range start >= totalBytes -> 416
  const r416 = await serveTrack(env, new Request("https://vplayer.test/api/library/audio/100", { headers: { range: "bytes=2000-2500" } }), "100");
  assert.equal(r416.status, 416);

  // Empty Range bytes=- -> falls back to 200 full response (no NaN)
  const r200 = await serveTrack(env, new Request("https://vplayer.test/api/library/audio/100", { headers: { range: "bytes=-" } }), "100");
  assert.equal(r200.status, 200);

  // Private SSRF host in ingestTrack -> rejected before fetch
  await assert.rejects(
    () => ingestTrack(env, { id: "999", url: "http://127.0.0.1:8080/secret.mp3" }),
    /不支持的入库音源目标地址/
  );
});

await test("Security regressions: /api/image blocks SVG XSS & SSRF redirects, /api/stream blocks redirects, /api/lxtest?probe= requires owner public URL, and /api/members/redeem rate limits", async () => {
  const realFetchNow = globalThis.fetch;
  try {
    // 1. /api/image: known music CDN allows raster JPEG with sandbox CSP; rejects SVG & 302-to-private SSRF; non-whitelist requires auth
    globalThis.fetch = async (url) => {
      const s = String(url);
      if (s.includes("svg-payload.jpg")) {
        return new Response("<svg onload=alert(1)></svg>", {
          status: 200,
          headers: { "content-type": "image/svg+xml" },
        });
      }
      if (s.includes("redir-private.jpg")) {
        return new Response("", {
          status: 302,
          headers: { location: "http://127.0.0.1:8080/internal" },
        });
      }
      if (s.includes("jpg-cover.jpg")) {
        return new Response(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), {
          status: 200,
          headers: { "content-type": "image/jpg" },
        });
      }
      if (s.includes("valid-cover.jpg")) {
        return new Response(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), {
          status: 200,
          headers: { "content-type": "image/jpeg" },
        });
      }
      if (s.includes("redir-audio")) {
        return new Response("", {
          status: 302,
          headers: { location: "http://169.254.169.254/latest/meta-data/" },
        });
      }
      return new Response("<html>not media</html>", {
        status: 200,
        headers: { "content-type": "text/html" },
      });
    };

    const state = freshState();

    const svgRes = await call(state, `image?url=${encodeURIComponent("https://p1.music.126.net/svg-payload.jpg")}`);
    assert.equal(svgRes.status, 415, "relayImage must reject SVG payloads (415)");

    const redirImgRes = await call(state, `image?url=${encodeURIComponent("https://p1.music.126.net/redir-private.jpg")}`);
    assert.equal(redirImgRes.status, 400, "relayImage must reject 302 redirects to loopback/private IPs");

    const okImgRes = await call(state, `image?url=${encodeURIComponent("https://p1.music.126.net/valid-cover.jpg")}`);
    assert.equal(okImgRes.status, 200);
    assert.equal(okImgRes.headers.get("content-security-policy"), "default-src 'none'; sandbox");
    assert.equal(okImgRes.headers.get("x-content-type-options"), "nosniff");

    const jpgCoverRes = await call(state, `image?url=${encodeURIComponent("https://imge.kugou.com/jpg-cover.jpg")}`);
    assert.equal(jpgCoverRes.status, 200, "relayImage must normalize image/jpg responses to image/jpeg");
    assert.equal(jpgCoverRes.headers.get("content-type"), "image/jpeg");

    const customCdnRes = await call(state, `image?url=${encodeURIComponent("https://p.qpic.cn/valid-cover.jpg")}`);
    assert.equal(customCdnRes.status, 200, "public raster music covers on third-party CDNs must render without query tokens");

    // 2. /api/stream: blocks 302 redirect to metadata/private IP & rejects text/html
    const redirAudioRes = await call(state, `stream?url=${encodeURIComponent("https://cdn.example.com/redir-audio.mp3")}`, {
      token: "member-token",
    });
    assert.equal(redirAudioRes.status, 400, "relayAudio must reject 302 redirects to private/metadata IPs");

    const htmlAudioRes = await call(state, `stream?url=${encodeURIComponent("https://cdn.example.com/page.mp3")}`, {
      token: "member-token",
    });
    assert.equal(htmlAudioRes.status, 415, "relayAudio must reject HTML responses");

    // 3. /api/lxtest?probe=: blocked for regular members (403) and blocks private URLs for owner (400)
    const memberProbe = await call(state, `lxtest?probe=${encodeURIComponent("https://api.example.com")}`, {
      token: "member-token",
    });
    assert.equal(memberProbe.status, 403, "lxtest?probe= must require Owner");

    const ownerPrivateProbe = await call(state, `lxtest?probe=${encodeURIComponent("http://127.0.0.1:8787")}`, {
      token: "owner-token",
    });
    assert.equal(ownerPrivateProbe.status, 400, "lxtest?probe= must reject private/loopback URLs");

    // 4. /api/members/redeem rate limit (429 after 6 bad attempts from same IP)
    let got429 = false;
    for (let i = 0; i < 8; i++) {
      const req = new Request("https://vplayer.test/api/members/redeem", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "cf-connecting-ip": "203.0.113.99",
        },
        body: JSON.stringify({ code: "BAD-CODE", name: "attacker" }),
      });
      const r = await onRequest({
        request: req,
        env: makeEnv(state),
        params: { path: ["members", "redeem"] },
        waitUntil: () => {},
      });
      if (r.status === 429) {
        got429 = true;
        break;
      }
    }
    assert.equal(got429, true, "POST /api/members/redeem must return 429 after repeated failed attempts");
  } finally {
    globalThis.fetch = realFetchNow;
  }
});

await test("v171 regressions: reject empty tc.qq.com root, reject outer/url->/404 HTML, resolve valid outer/url->mp3, and query c.y.qq.com without new_json=1", async () => {
  __test.clearLxHealth();
  const state = freshState();
  const seenUrls = [];
  globalThis.fetch = async (input) => {
    const u = String(input?.url ?? input);
    seenUrls.push(u);
    if (u.includes("u.y.qq.com")) {
      return new Response(JSON.stringify({ req_1: { code: 2001, data: { body: { song: { list: [] } } } } }), { status: 200 });
    }
    if (u.includes("c.y.qq.com/soso/fcgi-bin/client_search_cp")) {
      if (u.includes("new_json=1")) {
        return new Response(JSON.stringify({ code: 0, data: { song: { list: [] } } }), { status: 200 });
      }
      return new Response(
        JSON.stringify({
          code: 0,
          data: {
            song: {
              list: [
                {
                  songmid: "0039MnYb0qxYhV",
                  songname: "晴天",
                  singer: [{ name: "周杰伦" }],
                  albumname: "叶惠美",
                  albummid: "000MkMni19ClKG",
                  interval: 269,
                },
              ],
            },
          },
        }),
        { status: 200 }
      );
    }
    if (u.includes("music.pentsuo.com/api") && u.includes("server=tencent")) {
      return new Response(JSON.stringify({ url: "https://aqqmusic.tc.qq.com/" }), { status: 200 });
    }
    if (u.includes("music.pentsuo.com/api") && u.includes("id=186016")) {
      return new Response(null, { status: 302, headers: { location: "https://music.163.com/song/media/outer/url?id=186016.mp3" } });
    }
    if (u.includes("music.163.com/song/media/outer/url?id=186016")) {
      return new Response(null, { status: 302, headers: { location: "http://music.163.com/404" } });
    }
    if (u.includes("music.pentsuo.com/api") && u.includes("id=36990266")) {
      return new Response(null, { status: 302, headers: { location: "https://music.163.com/song/media/outer/url?id=36990266.mp3" } });
    }
    if (u.includes("music.163.com/song/media/outer/url?id=36990266")) {
      return new Response(null, { status: 302, headers: { location: "https://m7.music.126.net/resolved-36990266.mp3" } });
    }
    return new Response("not found", { status: 404 });
  };
  try {
    const metingNode = __test.LX_POOL.find((b) => b.name === "meting-pentsuo");
    await assert.rejects(() => __test.askLxBackend(metingNode, "tx", "0039MnYb0qxYhV", "320k", undefined));
    await assert.rejects(() => __test.askLxBackend(metingNode, "wy", "186016", "320k", undefined));
    const resolvedFree = await __test.askLxBackend(metingNode, "wy", "36990266", "320k", undefined);
    assert.equal(resolvedFree, "https://m7.music.126.net/resolved-36990266.mp3");

    const qqSearch = await call(state, "search?q=%E6%99%B4%E5%A4%A9&source=qq&via=lx", { token: "member-token" });
    assert.equal(qqSearch.status, 200);
    assert.equal(qqSearch.json.items[0].id, "qq:0039MnYb0qxYhV");
    assert.equal(qqSearch.json.items[0].artist, "周杰伦");
    assert.ok(!seenUrls.some((u) => u.includes("new_json=1")), "c.y.qq.com request must omit new_json=1");
  } finally {
    __test.clearLxHealth();
    globalThis.fetch = realFetch;
  }
});

await test("v172 regressions: member invite recovery, multi-use/unlimited invites, cover enrichment, freeTrial rejection, and relayAudio no-store", async () => {
  __test.clearLxHealth();
  const state = freshState();

  // 1. Owner creates 5-use and unlimited (0) invites
  const inv5 = await call(state, "members/invites", {
    method: "POST",
    token: "owner-token",
    body: { label: "朋友们", maxUses: 5 },
  });
  assert.equal(inv5.status, 200);
  assert.equal(inv5.json.invite.maxUses, 5);

  const invUnlim = await call(state, "members/invites", {
    method: "POST",
    token: "owner-token",
    body: { label: "公开体验", maxUses: 0 },
  });
  assert.equal(invUnlim.status, 200);
  assert.equal(invUnlim.json.invite.maxUses, 0);

  // 2. Member redeems single-use AAAA-BBBB as 飞花花花, then recovers existing session on revisit/PWA
  const firstJoin = await call(state, "members/redeem", {
    method: "POST",
    headers: { "cf-connecting-ip": "198.51.100.21" },
    body: { code: "AAAA-BBBB", name: "飞花花花" },
  });
  assert.equal(firstJoin.status, 200, JSON.stringify(firstJoin.json));
  assert.ok(firstJoin.json.member?.token);
  const boundInvite = state.invites.find((i) => i.code === "AAAA-BBBB");
  assert.equal(boundInvite.used, 1);

  const recoverJoin = await call(state, "members/redeem", {
    method: "POST",
    headers: { "cf-connecting-ip": "198.51.100.22" },
    body: { code: "aaaa-bbbb", name: "  飞花花花 " },
  });
  assert.equal(recoverJoin.status, 200, JSON.stringify(recoverJoin.json));
  assert.equal(recoverJoin.json.member?.recovered, true);
  assert.equal(recoverJoin.json.member?.token, firstJoin.json.member.token);
  assert.equal(recoverJoin.json.member?.id, firstJoin.json.member.id);
  assert.equal(boundInvite.used, 1, "re-entry recovery must not consume another invite slot");

  const meRes = await call(state, "members/me", { token: recoverJoin.json.member.token });
  assert.equal(meRes.status, 200);
  assert.equal(meRes.json.member?.name, "飞花花花");

  // 3. Wrong or blank nickname on bound single-use invite rejects cleanly without leaking existing nickname
  const wrongNameJoin = await call(state, "members/redeem", {
    method: "POST",
    headers: { "cf-connecting-ip": "198.51.100.23" },
    body: { code: "AAAA-BBBB", name: "路人甲" },
  });
  assert.equal(wrongNameJoin.status, 400);
  assert.match(wrongNameJoin.json.error || "", /该邀请码已绑定成员/);
  assert.ok(!String(wrongNameJoin.json.error || "").includes("飞花花花"), "error message must not leak existing member name");

  // 4. Removed member cannot reclaim the consumed single-use invite
  const delRes = await call(state, "members/remove", {
    method: "POST",
    token: "owner-token",
    body: { memberId: firstJoin.json.member.id },
  });
  assert.equal(delRes.status, 200);
  const afterRemoveJoin = await call(state, "members/redeem", {
    method: "POST",
    headers: { "cf-connecting-ip": "198.51.100.24" },
    body: { code: "AAAA-BBBB", name: "飞花花花" },
  });
  assert.equal(afterRemoveJoin.status, 400);
  assert.equal(afterRemoveJoin.json.error, "邀请码已被用完");

  // 5. Cover enrichment on /qq_music & /kugou_music, NetEase freeTrialInfo -> wy cross-source fallback, and relayAudio no-store on 403
  globalThis.fetch = async (input) => {
    const u = String(input?.url ?? input);
    if (u.includes("api.chksz.com") && u.includes("qq_music")) {
      return new Response(
        JSON.stringify({
          list: [{ mid: "003UaBZ10T3UQB", name: "第三十八年夏至", singer: "河图", album: "风起天阑" }],
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }
    if (u.includes("api.chksz.com") && u.includes("kugou_music")) {
      return new Response(
        JSON.stringify({
          list: [{ id: "KG123456", name: "倾尽天下", singer: "河图", album: "倾尽天下" }],
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }
    if (u.includes("c.y.qq.com/soso/fcgi-bin/client_search_cp")) {
      const isYiLu = u.includes("%E4%B8%80%E8%B7%AF%E5%90%91%E5%8C%97") || u.includes("一路向北");
      return new Response(
        JSON.stringify({
          code: 0,
          data: {
            song: {
              list: [
                isYiLu
                  ? {
                      songmid: "001YiLuXiangBei",
                      songname: "一路向北",
                      singer: [{ name: "周杰伦" }],
                      albumname: "J III",
                      albummid: "001AlbumYL",
                      interval: 295,
                    }
                  : {
                      songmid: "003UaBZ10T3UQB",
                      songname: "第三十八年夏至",
                      singer: [{ name: "河图" }],
                      albumname: "风起天阑",
                      albummid: "002HetuCover",
                      interval: 230,
                    },
              ],
            },
          },
        }),
        { status: 200 }
      );
    }
    if (u.includes("mobilecdn.kugou.com/api/v3/search/song")) {
      return new Response(
        JSON.stringify({
          status: 1,
          data: {
            info: [
              {
                hash: "KG123456",
                songname: "倾尽天下",
                singername: "河图",
                album_name: "倾尽天下",
                album_img: "http://imge.kugou.com/stdmusic/{size}/20200101/hetu.jpg",
                duration: 260,
              },
            ],
          },
        }),
        { status: 200 }
      );
    }
    if (u.includes("api.chksz.com") && u.includes("163_music")) {
      return new Response(
        JSON.stringify({
          code: 200,
          data: [
            {
              id: 185811,
              url: "https://m7.music.126.net/trial-clip.mp3",
              freeTrialInfo: { start: 0, end: 30 },
              level: "exhigh",
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }
    if (u.includes("api.injahow.cn/meting") && u.includes("server=tencent") && u.includes("001YiLuXiangBei")) {
      return new Response(null, { status: 302, headers: { location: "https://dl.stream.qqmusic.qq.com/full-yilu.mp3?vkey=TESTVKEY" } });
    }
    if (u.includes("dl.stream.qqmusic.qq.com/full-yilu.mp3")) {
      return new Response(new Uint8Array([0x49, 0x44, 0x33, 0x03]), {
        status: 206,
        headers: { "content-type": "audio/mpeg", "content-range": "bytes 0-3/1024" },
      });
    }
    if (u.includes("cdn.example.com/blocked.mp3")) {
      return new Response("Forbidden", { status: 403, headers: { "content-type": "text/plain" } });
    }
    return new Response(JSON.stringify({ code: 404 }), { status: 404 });
  };
  try {
    const qqCov = await call(state, "search?q=%E6%B2%B3%E5%9B%BE&source=qq", { token: "member-token" });
    assert.equal(qqCov.status, 200, JSON.stringify(qqCov.json));
    assert.ok(qqCov.json.items.length >= 1);
    assert.match(qqCov.json.items[0].cover || "", /002HetuCover\.jpg/, "QQ search via chksz must enrich blank cover");

    const kgCov = await call(state, "search?q=%E6%B2%B3%E5%9B%BE&source=kg", { token: "member-token" });
    assert.equal(kgCov.status, 200, JSON.stringify(kgCov.json));
    assert.ok(kgCov.json.items.length >= 1);
    assert.match(kgCov.json.items[0].cover || "", /imge\.kugou\.com/, "KuGou search via chksz must enrich blank cover");

    const wyTrialFallback = await call(
      state,
      `song?id=185811&level=exhigh&name=${encodeURIComponent("一路向北")}&artist=${encodeURIComponent("周杰伦")}&duration=295`,
      { token: "member-token" }
    );
    assert.equal(wyTrialFallback.status, 200, JSON.stringify(wyTrialFallback.json));
    assert.ok(!String(wyTrialFallback.json.song.url).includes("trial-clip"), "freeTrialInfo clip must be rejected");
    assert.equal(wyTrialFallback.json.song.url, "https://dl.stream.qqmusic.qq.com/full-yilu.mp3?vkey=TESTVKEY");

    const stream403 = await call(state, `stream?url=${encodeURIComponent("https://cdn.example.com/blocked.mp3")}`, {
      token: "member-token",
    });
    assert.equal(stream403.status, 403);
    assert.equal(stream403.headers.get("cache-control"), "no-store");
  } finally {
    __test.clearLxHealth();
    globalThis.fetch = realFetch;
  }
});

await test("v173 regressions: multi-user collision defense, REC- recovery, NAT rate-limit scoping, pending quota, ingest dedup, HA node auto-promotion, and primary circuit breaker", async () => {
  __test.clearLxHealth();
  const state = freshState();
  state.invites.push({ code: "MUL5-CODE", label: "多人组", max_uses: 5, used: 0, created_at: 1, expires_at: null });
  state.invites.push({ code: "GOOD-CODE", label: "好码", max_uses: 5, used: 0, created_at: 1, expires_at: null });

  // 1. Multi-use invite: prevents nickname hijack, enforces passkey, supports personal REC- recovery, revokes on removal
  const userA = await call(state, "members/redeem", {
    method: "POST",
    headers: { "cf-connecting-ip": "198.51.100.31" },
    body: { code: "MUL5-CODE", name: "小明", passkey: "pin-alpha" },
  });
  assert.equal(userA.status, 200, JSON.stringify(userA.json));
  assert.match(userA.json.member.recoveryCode || "", /^REC-[A-Z0-9]{4}-[A-Z0-9]{4}$/);

  const strangerHijack = await call(state, "members/redeem", {
    method: "POST",
    headers: { "cf-connecting-ip": "198.51.100.32" },
    body: { code: "MUL5-CODE", name: "小明" },
  });
  assert.equal(strangerHijack.status, 400);
  assert.ok(!strangerHijack.json.member?.token, "same nickname on multi-use invite must never hijack user A's token");

  const wrongPinHijack = await call(state, "members/redeem", {
    method: "POST",
    headers: { "cf-connecting-ip": "198.51.100.33" },
    body: { code: "MUL5-CODE", name: "小明", passkey: "wrong-pin" },
  });
  assert.equal(wrongPinHijack.status, 400);

  const userAReenter = await call(state, "members/redeem", {
    method: "POST",
    headers: { "cf-connecting-ip": "198.51.100.34" },
    body: { code: "MUL5-CODE", name: "小明", passkey: "pin-alpha" },
  });
  assert.equal(userAReenter.status, 200);
  assert.equal(userAReenter.json.member.recovered, true);
  assert.equal(userAReenter.json.member.token, userA.json.member.token);

  const userAByRec = await call(state, "members/redeem", {
    method: "POST",
    headers: { "cf-connecting-ip": "198.51.100.35" },
    body: { code: userA.json.member.recoveryCode, name: "" },
  });
  assert.equal(userAByRec.status, 200);
  assert.equal(userAByRec.json.member.token, userA.json.member.token);

  const userB = await call(state, "members/redeem", {
    method: "POST",
    headers: { "cf-connecting-ip": "198.51.100.36" },
    body: { code: "MUL5-CODE", name: "小红" },
  });
  assert.equal(userB.status, 200);
  assert.notEqual(userB.json.member.id, userA.json.member.id);

  const ownerRecLink = await call(state, "members/recovery-link", {
    method: "POST",
    token: "owner-token",
    body: { memberId: userB.json.member.id },
  });
  assert.equal(ownerRecLink.status, 200);
  assert.match(ownerRecLink.json.recoveryCode, /^REC-/);

  await call(state, "members/remove", { method: "POST", token: "owner-token", body: { memberId: userB.json.member.id } });
  const revokedRec = await call(state, "members/redeem", {
    method: "POST",
    headers: { "cf-connecting-ip": "198.51.100.37" },
    body: { code: ownerRecLink.json.recoveryCode },
  });
  assert.equal(revokedRec.status, 400);

  // 2. Shared-NAT rate-limit isolation: spamming BAD-1 6 times on an office IP never locks out colleague redeeming GOOD-CODE
  for (let i = 0; i < 6; i++) {
    await call(state, "members/redeem", {
      method: "POST",
      headers: { "cf-connecting-ip": "203.0.113.150" },
      body: { code: "BAD-1", name: "oops" },
    });
  }
  const lockedBad = await call(state, "members/redeem", {
    method: "POST",
    headers: { "cf-connecting-ip": "203.0.113.150" },
    body: { code: "BAD-1", name: "oops" },
  });
  assert.equal(lockedBad.status, 429);
  const colleagueGood = await call(state, "members/redeem", {
    method: "POST",
    headers: { "cf-connecting-ip": "203.0.113.150" },
    body: { code: "GOOD-CODE", name: "同事A" },
  });
  assert.equal(colleagueGood.status, 200, "healthy code on shared NAT IP must not be collateral-blocked");

  // 3. Pending request per-member cap (30) & concurrent ingestTrack R2 deduplication
  for (let i = 0; i < 30; i++) {
    state.requests.push({ id: `req-${i}`, member_id: "mem", member_name: "小明", status: "pending", requested_at: 1 });
  }
  const overQuota = await call(state, "library/999888", {
    method: "PUT",
    token: "member-token",
    body: { name: "超限曲目" },
  });
  assert.equal(overQuota.status, 429);

  const { ingestTrack } = await import("../functions/api/_library.js");
  let putCalls = 0;
  let fetchCalls = 0;
  const dedupEnv = makeEnv(freshState());
  dedupEnv.MUSIC.put = async (_key, body) => {
    putCalls += 1;
    await new Response(body).arrayBuffer();
    return { size: 2048 };
  };
  globalThis.fetch = async (u) => {
    fetchCalls += 1;
    return new Response(new Uint8Array(2048), { status: 200, headers: { "content-type": "audio/mpeg", "content-length": "2048" } });
  };
  const [ingA, ingB] = await Promise.all([
    ingestTrack(dedupEnv, { id: "777666", url: "https://cdn.example.com/song.mp3", name: "Dedup" }),
    ingestTrack(dedupEnv, { id: "777666", url: "https://cdn.example.com/song.mp3", name: "Dedup" }),
  ]);
  assert.equal(putCalls, 1, "concurrent ingestTrack for same id must coalesce onto 1 R2 put");
  assert.equal(fetchCalls, 1);
  assert.equal(ingA.bytes, 2048);
  assert.equal(ingB.bytes, 2048);

  // 4. HA node probing, D1 score promotion, custom node verification/addition, and primary circuit breaker
  let primaryHits = 0;
  globalThis.fetch = async (input) => {
    const u = String(input?.url ?? input);
    if (u.includes("api.chksz.com")) {
      primaryHits += 1;
      return new Response("Unauthorized", { status: 401 });
    }
    if (u.includes("custom-fast.example.com")) {
      return new Response(JSON.stringify({ url: "https://cdn.example.com/custom-fast.mp3" }), { status: 200 });
    }
    if (u.includes("music-api.gdstudio.xyz/api.php?types=url")) {
      return new Response("down", { status: 502 });
    }
    if (u.includes("injahow.cn")) {
      return new Response(JSON.stringify({ url: "https://m7.music.126.net/injahow-fast.mp3" }), { status: 200 });
    }
    return new Response("not found", { status: 404 });
  };

  try {
    const addCustom = await call(state, "sources", {
      method: "POST",
      token: "owner-token",
      body: { name: "custom-fast", base: "https://custom-fast.example.com", style: "path", platforms: "wy,tx" },
    });
    assert.equal(addCustom.status, 200, JSON.stringify(addCustom.json));

    const probeRes = await call(state, "sources/probe", { method: "POST", token: "owner-token" });
    assert.equal(probeRes.status, 200);
    assert.ok(["custom-fast", "meting-injahow"].includes(probeRes.json.bestNode));

    const listSources = await call(state, "sources", { token: "member-token" });
    assert.equal(listSources.status, 200);
    assert.ok(listSources.json.sources.some((s) => s.name === "gd-api" && s.status === "open"));
    assert.ok(listSources.json.sources.findIndex((s) => s.name === "custom-fast") < listSources.json.sources.findIndex((s) => s.name === "gd-api"));

    // Simulate worker cold-start clearing in-memory cache while preserving D1 source_health & custom_sources
    __test.clearLxHealth();
    const firstSong = await call(state, "song?id=36990266&level=exhigh", { token: "member-token" });
    assert.equal(firstSong.status, 200, JSON.stringify(firstSong.json));
    assert.ok(["custom-fast", "meting-injahow"].includes(firstSong.json.song.backend));
    assert.equal(primaryHits, 1, "first 401 should trip primary-chksz circuit breaker");

    const secondSong = await call(state, "song?id=186016&level=exhigh", { token: "member-token" });
    assert.equal(secondSong.status, 200);
    assert.equal(secondSong.json.song.primaryBypassed, true);
    assert.equal(primaryHits, 1, "open primary circuit must bypass api.chksz.com in 0ms");

    await call(state, "sources", { method: "PATCH", token: "owner-token", body: { name: "custom-fast", disabled: true } });
    const afterDisable = await call(state, "sources", { token: "member-token" });
    assert.equal(afterDisable.json.sources.find((s) => s.name === "custom-fast")?.disabled, true);
    await call(state, "sources", { method: "DELETE", token: "owner-token", body: { name: "custom-fast" } });
  } finally {
    __test.clearLxHealth();
    globalThis.fetch = realFetch;
  }
});

await test("v174 regressions: meting-qijieya integration, Meting server filtering, gd-api tx isolation, and dead-node pruning", async () => {
  __test.clearLxHealth();
  const names = __test.LX_POOL.map((b) => b.name);
  assert.ok(names.includes("meting-qijieya"));
  assert.equal(__test.LX_POOL.find((b) => b.name === "meting-qijieya")?.base, "https://api.qijieya.cn/meting/");
  for (const dead of ["tunehub-sayqz", "yinyueku-gd", "gd-xyz", "gd-org", "huibq", "ncm-yiyuzhang", "ncm-yybb", "ncm-viniport"]) {
    assert.ok(!names.includes(dead), `dead/archived node ${dead} should be pruned from LX_POOL`);
  }

  const neteaseMeting = __test.getRankedHealthyMetingEndpoints("netease").map((m) => m.name);
  const tencentMeting = __test.getRankedHealthyMetingEndpoints("tencent").map((m) => m.name);
  assert.ok(neteaseMeting.includes("meting-qijieya"));
  assert.ok(!tencentMeting.includes("meting-qijieya"), "netease-only meting-qijieya should be skipped for tencent");

  const gdApi = __test.LX_POOL.find((b) => b.name === "gd-api");
  assert.ok(gdApi && !gdApi.platforms.includes("tx"), "gd-api should exclude unsupported tx so QQ 400s never poison NetEase score");

  // Trailing-slashless custom qijieya base should still resolve 301 -> 302 -> .mp3 cleanly
  globalThis.fetch = async (input) => {
    const u = String(input?.url ?? input);
    if (u.startsWith("https://api.qijieya.cn/meting?")) {
      return new Response(null, { status: 301, headers: { location: u.replace("/meting?", "/meting/?") } });
    }
    if (u.startsWith("https://api.qijieya.cn/meting/?")) {
      return new Response(null, { status: 302, headers: { location: "https://m801.music.126.net/qijieya-track.mp3" } });
    }
    return new Response("not found", { status: 404 });
  };
  try {
    const url = await __test.askLxBackend(
      { name: "qijieya-custom", base: "https://api.qijieya.cn/meting", style: "meting", platforms: ["wy"] },
      "wy",
      "36990266",
      "320k",
      undefined
    );
    assert.equal(url, "https://m801.music.126.net/qijieya-track.mp3");
  } finally {
    __test.clearLxHealth();
    globalThis.fetch = realFetch;
  }
});

await test("v175 regressions: zero-flash boot ordering, SWR sw.js without controllerchange reload, WebGL no-op resize guard, and legacy recovery backfill", async () => {
  const { readFile } = await import("node:fs/promises");
  const indexHtml = await readFile("public/index.html", "utf8");
  const bootJs = await readFile("public/src/boot-ios.js", "utf8");
  const swJs = await readFile("public/sw.js", "utf8");
  const mainJs = await readFile("public/src/main.js", "utf8");
  const lanyardJs = await readFile("public/src/lanyard.js", "utf8");
  const vaneCss = await readFile("public/styles/vane.css", "utf8");
  const apiJs = await readFile("public/src/api.js", "utf8");

  const ver = indexHtml.match(/data-app-version="(v\d+)"/)?.[1];
  assert.ok(ver && Number(ver.slice(1)) >= 176);

  // 1. Pre-paint head script runs before CSS & body so theme/mode/gate paint on Frame 1
  const bootTagPos = indexHtml.indexOf(`<script src="/src/boot-ios.js?v=${ver}"></script>`);
  const cssTagPos = indexHtml.indexOf(`<link rel="stylesheet" href="/styles/vane.css?v=${ver}">`);
  const headClosePos = indexHtml.indexOf("</head>");
  assert.ok(bootTagPos > 0 && cssTagPos > bootTagPos && headClosePos > cssTagPos, "boot-ios.js must run synchronously inside <head> before vane.css");
  assert.ok(bootJs.includes(`var VER = '${ver}';`));
  assert.match(bootJs, /is-hydrating/);
  assert.match(bootJs, /preGate/);
  assert.match(vaneCss, /html\.is-hydrating \.shell/);
  assert.match(vaneCss, /html\[data-pre-gate="1"\] #loginGate/);
  assert.match(vaneCss, /animation:\s*none\s*!important/);

  // 2. Service worker serves cached shell/modules immediately and never forces a controllerchange reload flash
  assert.ok(swJs.includes(`const CACHE = 'vplayer-runtime-${ver}';`));
  const ccSlice = mainJs.slice(mainJs.indexOf("controllerchange"), mainJs.indexOf("navigator.serviceWorker.register"));
  assert.ok(ccSlice && !/location\.reload\s*\(/.test(ccSlice), "controllerchange must not call location.reload() mid-boot");
  assert.match(mainJs, /VANE_UPDATE_AVAILABLE/);
  assert.ok(mainJs.includes(`/sw.js?v=${ver}`));
  assert.match(mainJs, /hydrateSessionSync\(\)/);
  assert.ok(mainJs.indexOf("hydrateSessionSync()") < mainJs.indexOf("setMainStageMode(mainStageMode)"), "main.js must hydrate saved track/session before mounting Lanyard/Dial");
  assert.ok(!/function\s+gateSucceed\s*\(\)/.test(mainJs) && mainJs.includes("completeAuthSession"), "gate login should complete cleanly in-place without flashing location.reload");
  assert.ok(!mainJs.includes("14 节点"), "lxTest progress text should not hardcode stale 14-node count");
  assert.ok(!/onUnauthorized\(\)/.test(apiJs), "every 401 handler in api.js should pass Boolean(memberToken())");

  // 3. WebGL lanyard resize() skips redundant setSize/apply when layout geometry has not changed
  assert.match(lanyardJs, /if \(placed && !dimensionsChanged\)/);

  // 4. Pre-v173 single-use member re-entry automatically backfills REC- recoveryCode when member_recovery row is missing
  const legacyState = freshState();
  legacyState.invites = [{ code: "OLD1-TEST", label: "legacy", max_uses: 1, used: 1, created_at: 1000, expires_at: null }];
  legacyState.members = [
    { id: "m_legacy", token: "tok_legacy", name: "老成员", invite_code: "OLD1-TEST", is_owner: 0, created_at: 1000, last_seen: 1000 },
  ];
  const legacyEnv = { ...makeEnv(legacyState), SITE_INVITE_ONLY: "1" };
  const { redeemInvite } = await import("../functions/api/_members.js");
  const recMember = await redeemInvite(legacyEnv, "OLD1-TEST", "老成员");
  assert.equal(recMember.recovered, true);
  assert.match(recMember.recoveryCode, /^REC-[A-Z0-9]{4}-[A-Z0-9]{4}$/);
});

await test("v176 regressions: sw.js never requests /index.html and never serves redirected=true navigation responses under Cloudflare Pretty URLs", async () => {
  const { readFile } = await import("node:fs/promises");
  const vm = await import("node:vm");
  const swJs = await readFile("public/sw.js", "utf8");
  const swCode = swJs.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  assert.ok(!swCode.includes("'/index.html'"), "sw.js executable code must not reference /index.html (Cloudflare Pages 308-redirects it to /)");

  const cacheMap = new Map();
  const fakeCache = {
    async put(req, res) { cacheMap.set(typeof req === "string" ? req : req.url, res); },
    async match(req) {
      const k = typeof req === "string" ? req : req.url;
      const v = cacheMap.get(k);
      return v ? v.clone() : undefined;
    },
    async keys() { return [...cacheMap.keys()].map((u) => ({ url: u })); },
    async delete(k) { cacheMap.delete(typeof k === "string" ? k : k.url); },
  };
  const listeners = new Map();
  const fakeRes = new Response('<!doctype html><html data-app-version="v176"></html>', {
    status: 200,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
  Object.defineProperty(fakeRes, "redirected", { value: true });

  const ctx = {
    location: { origin: "https://vplayer4.pages.dev" },
    URL,
    Headers,
    Request,
    Response,
    caches: {
      open: async () => fakeCache,
      keys: async () => ["vplayer-runtime-v176"],
      delete: async () => true,
      match: async () => undefined,
    },
    fetch: async () => fakeRes.clone(),
    self: null,
  };
  ctx.self = {
    addEventListener: (ev, fn) => listeners.set(ev, fn),
    skipWaiting: async () => {},
    clients: { claim: async () => {}, matchAll: async () => [] },
    registration: { update: async () => {} },
  };
  vm.runInNewContext(swJs, ctx);

  let navPromise = null;
  listeners.get("fetch")({
    request: { method: "GET", url: "https://vplayer4.pages.dev/?source=pwa", mode: "navigate" },
    respondWith: (p) => { navPromise = p; },
    waitUntil: (p) => p,
  });
  const navRes = await navPromise;
  assert.equal(navRes.status, 200);
  assert.equal(navRes.redirected, false, "navigation response must have redirected === false so Chrome never throws ERR_FAILED");
});

await test("v177 regressions: personalized /api/manifest handoff, mt param extraction in boot-ios.js, minimalist 2-field gate, and friendly main-stage copy", async () => {
  const { readFile } = await import("node:fs/promises");
  const { onRequest } = await import("../functions/api/[[path]].js");
  const st = freshState();
  const env = makeEnv(st);

  // Authenticated manifest embeds start_url with mt=<token> and marks response private, no-store
  const authManRes = await onRequest({
    request: new Request("https://vane4.cc.cd/api/manifest?token=member-token"),
    env,
    params: { path: ["manifest"] },
    waitUntil: () => {},
  });
  assert.equal(authManRes.status, 200);
  assert.equal(authManRes.headers.get("cache-control"), "private, no-store");
  const authMan = await authManRes.json();
  assert.equal(authMan.start_url, "/?source=pwa&mt=member-token");

  // Anonymous/invalid manifest degrades cleanly to default /?source=pwa without 401
  const anonManRes = await onRequest({
    request: new Request("https://vane4.cc.cd/api/manifest?token=bad-token"),
    env,
    params: { path: ["manifest"] },
    waitUntil: () => {},
  });
  assert.equal(anonManRes.status, 200);
  const anonMan = await anonManRes.json();
  assert.equal(anonMan.start_url, "/?source=pwa");

  const bootJs = await readFile("public/src/boot-ios.js", "utf8");
  const indexHtml = await readFile("public/index.html", "utf8");
  const mainJs = await readFile("public/src/main.js", "utf8");
  assert.match(bootJs, /vane\.memberToken/);
  assert.match(bootJs, /install_pass/);
  assert.match(bootJs, /\{4,256\}/);
  assert.match(indexHtml, /id="appManifest"/);
  assert.match(indexHtml, /<details class="gate__more" id="gateMoreFold">/);
  assert.ok(!/<details class="gate__more"[^>]*\bopen\b/.test(indexHtml), "#gateMoreFold must ship collapsed");
  assert.match(mainJs, /function friendlyQualityBadge/);
  assert.match(mainJs, /function friendlyPlaybackError/);
  assert.match(mainJs, /function syncPwaManifestLink/);
});

await test("v180 regressions: custom-domain R2 relative URLs, strict cross-source title scoring, trial-clip filtering, and v180 UX contracts", async () => {
  const { readFile } = await import("node:fs/promises");
  const { trackAsSong } = await import("../functions/api/_library.js");
  __test.clearLxHealth();

  // 1. trackAsSong returns relative /api/library/audio/:id so custom domains (vane4.cc.cd -> vplayer4.pages.dev) stay same-origin
  const r2Song = trackAsSong({ id: "186016", name: "晴天", artist: "周杰伦", album: "叶惠美", duration: 269, object_key: "audio/186016.mp3" }, "https://vplayer4.pages.dev", {});
  assert.equal(r2Song.url, "/api/library/audio/186016");

  // 2. api.js normalizes reverse-proxied .pages.dev/api/library/audio/:id URLs to relative + token
  const origLocation = globalThis.location;
  globalThis.location = new URL("https://vane4.cc.cd/");
  globalThis.localStorage = { getItem: (k) => (k === "vane.memberToken" ? "mem-tok-123" : null), setItem: () => {}, removeItem: () => {} };
  try {
    const apiMod = await import(`../public/src/api.js?t=${Date.now()}`);
    assert.equal(apiMod.isApiUrl("https://vplayer4.pages.dev/api/library/audio/186016"), true);
    assert.equal(apiMod.withToken("https://vplayer4.pages.dev/api/library/audio/186016"), "/api/library/audio/186016?token=mem-tok-123");
    assert.equal(apiMod.isApiUrl("https://cdn.example.com/music.mp3"), false);
  } finally {
    if (origLocation === undefined) delete globalThis.location;
    else globalThis.location = origLocation;
  }

  // 3. Cross-source matching for "晴天 周杰伦" never selects unrelated song "布拉格广场 (210049)" even if artist & duration score high
  const realFetchBackup = globalThis.fetch;
  globalThis.fetch = async (input) => {
    const u = String(input?.url ?? input);
    if (u.includes("music.163.com/api/cloudsearch/pc")) {
      return new Response(
        JSON.stringify({
          result: {
            songs: [
              { id: 2668397359, name: "晴天 (原唱 周杰伦)", ar: [{ name: "RyaVocal" }], dt: 271000 },
              { id: 210049, name: "布拉格广场", ar: [{ name: "蔡依林" }, { name: "周杰伦" }], dt: 295000 },
            ],
          },
        }),
        { status: 200 }
      );
    }
    if (u.includes("u.y.qq.com/cgi-bin/musicu.fcg")) {
      return new Response(
        JSON.stringify({
          req: {
            data: {
              body: {
                song: {
                  list: [{ mid: "0039MnYb0qxYhV", name: "晴天", singer: [{ name: "周杰伦" }], album: { name: "叶惠美", mid: "000MkMNI19ClKG" }, interval: 269 }],
                },
              },
            },
          },
        }),
        { status: 200 }
      );
    }
    if (u.includes("api.injahow.cn/meting")) {
      return new Response(JSON.stringify({ url: "https://qq.cdn.test/qingtian-full.mp3" }), { status: 200 });
    }
    if (u.includes("qq.cdn.test/qingtian-full.mp3")) {
      return new Response(new Uint8Array(16), { status: 206, headers: { "content-type": "audio/mpeg", "content-range": "bytes 0-15/8200000" } });
    }
    return new Response("not found", { status: 404 });
  };
  try {
    const matched = await __test.resolveCrossSourceUrl("晴天 周杰伦", "320k", undefined, 269, { name: "晴天", artist: "周杰伦", duration: 269 });
    assert.ok(matched, "should still find QQ full match after skipping NetEase 210049 mismatch");
    assert.equal(matched.matchedId, "qq:0039MnYb0qxYhV");
    assert.notEqual(matched.matchedId, "210049");
  } finally {
    __test.clearLxHealth();
    globalThis.fetch = realFetchBackup;
  }

  // 4. Trial-clip (<680KB) KuGou preview is rejected when expectedDuration >= 75s, falling back to full cross-source stream
  globalThis.fetch = async (input) => {
    const u = String(input?.url ?? input);
    if (u.includes("m.kugou.com/app/i/getSongInfo.php")) {
      return new Response(JSON.stringify({ songName: "天龙八部之宿敌", singerName: "许嵩", timeLength: 264, fileSize: 450000, url: "https://kg.trial.test/28s-preview.mp3" }), { status: 200 });
    }
    if (u.includes("gateway.kugou.com")) return new Response(JSON.stringify({ status: 2, fail_process: ["pkg"] }), { status: 200 });
    if (u.includes("music.163.com/api/cloudsearch/pc")) {
      return new Response(JSON.stringify({ result: { songs: [{ id: 167691, name: "天龙八部之宿敌", ar: [{ name: "许嵩" }], dt: 264000, al: { picUrl: "https://p1.music.126.net/sudi.jpg" } }] } }), { status: 200 });
    }
    if (u.includes("music-api.gdstudio.xyz/api.php?types=url")) {
      return new Response(JSON.stringify({ url: "https://wy.full.test/sudi-320k.mp3", br: 320, size: 10500000 }), { status: 200 });
    }
    if (u.includes("wy.full.test/sudi-320k.mp3")) {
      return new Response(new Uint8Array(16), { status: 206, headers: { "content-type": "audio/mpeg", "content-range": "bytes 0-15/10500000" } });
    }
    return new Response("not found", { status: 404 });
  };
  try {
    const info = await __test.fetchKgSongDirectInfo("9092283E08915874302A9C64032BC79D", undefined, { name: "天龙八部之宿敌", artist: "许嵩", duration: 264 }, "320k");
    assert.ok(info?.url);
    assert.equal(info.url, "https://wy.full.test/sudi-320k.mp3");
    assert.equal(info.matchedId, "167691");
  } finally {
    __test.clearLxHealth();
    globalThis.fetch = realFetchBackup;
  }

  // 5. Soft VIP empty miss shouldn't trip node until 3rd consecutive failure; HTTP 502 trips immediately
  globalThis.fetch = async (input) => {
    const u = String(input?.url ?? input);
    if (u.includes("api.qijieya.cn")) return new Response("", { status: 200 });
    return new Response("err", { status: 502 });
  };
  try {
    const qj = __test.LX_POOL.find((b) => b.name === "meting-qijieya");
    await __test.resolveViaLx({}, "https://vane4.cc.cd", "185811", "exhigh", undefined, 0).catch(() => null);
    const st1 = __test.getSourceHealth("meting-qijieya");
    assert.equal(st1?.failUntil || 0, 0, "1 soft VIP miss should not open circuit breaker immediately");
    assert.ok((__test.getSourceHealth("meting-injahow")?.failUntil || 0) > Date.now(), "502 should trip immediately");
    void qj;
  } finally {
    __test.clearLxHealth();
    globalThis.fetch = realFetchBackup;
  }

  // 6. Frontend v182 stability, cover sync, fling smoothness, lyrics & gate UX contracts
  const [indexHtml, bootJs, swJs, engineJs, mainJs, listJs, apiJs, lyricsJs, lanyardJs, css, membersJs] = await Promise.all([
    readFile("public/index.html", "utf8"),
    readFile("public/src/boot-ios.js", "utf8"),
    readFile("public/sw.js", "utf8"),
    readFile("public/src/engine.js", "utf8"),
    readFile("public/src/main.js", "utf8"),
    readFile("public/src/list.js", "utf8"),
    readFile("public/src/api.js", "utf8"),
    readFile("public/src/lyrics.js", "utf8"),
    readFile("public/src/lanyard.js", "utf8"),
    readFile("public/styles/vane.css", "utf8"),
    readFile("functions/api/_members.js", "utf8"),
  ]);
  assert.match(indexHtml, /data-app-version="v193"/);
  assert.match(indexHtml, /name="apple-mobile-web-app-status-bar-style" content="black-translucent"/);
  assert.match(bootJs, /hasGateUrlHint/);
  assert.match(bootJs, /var VER = 'v193'/);
  assert.match(bootJs, /metaStatus\.setAttribute\('content', 'black-translucent'\)/);
  assert.match(bootJs, /pwaStandalone = 'true'/);
  assert.match(swJs, /vplayer-runtime-v193/);
  assert.match(swJs, /vplayer-covers-v4/);
  assert.match(engineJs, /const WANT_ANALYSER = false/);
  assert.match(engineJs, /isShortTrialClip/);
  assert.match(mainJs, /APP_BUILD_VER = 'V193'/);
  assert.match(mainJs, /\/sw\.js\?v=v193/);
  assert.match(mainJs, /const statusStyle = 'black-translucent'/);
  assert.match(mainJs, /syncCoversAcrossLists/);
  assert.match(mainJs, /scheduleSaveSession/);
  assert.match(mainJs, /needsPreGateWait/);
  assert.match(mainJs, /advancedSettingsFold/);
  assert.match(mainJs, /e\.isComposing/);
  assert.match(lanyardJs, /getPassBaseCanvas/);
  assert.match(lanyardJs, /buildCardMetaSignature/);
  assert.match(lanyardJs, /flingBoostUntil = Date\.now\(\) \+ 620/);
  assert.match(lanyardJs, /STRAP_SEGMENTS = 44/);
  assert.match(lanyardJs, /MAX_SUBSTEPS = 10/);
  assert.match(lanyardJs, /pendingImgTimer/);
  assert.match(listJs, /loading = 'eager'/);
  assert.match(listJs, /cell\.art\.classList\.remove\('is-empty'\)/);
  assert.match(listJs, /action\.run\(item, index, btn\)/);
  assert.match(listJs, /dataset\.retries/);
  assert.match(apiJs, /subName:\s*'轻风'/);
  assert.match(apiJs, /Number\(opts\?\.offset\) > 0/);
  assert.match(lyricsJs, /▶ 跳播/);
  assert.match(css, /opacity 0\.18s ease/);
  assert.match(css, /\.row__thumb\.th\.has-art \.row__art:not\(\.is-empty\)/);
  assert.match(css, /\.lyric-ctl/);
  assert.match(css, /\.pop\.row-menu/);
  assert.match(css, /\.panel\.card \.chart-platforms \.chip\s*\{[\s\S]*justify-content:\s*center/);
  assert.ok(!/text-shadow:[^;]*rgba\(255,\s*255,\s*255/.test(css), "full-screen lyric seek targets must never draw white text-shadow halos");
  assert.match(css, /html\[data-pass-skin="true"\] #lyricOverlay \.lyrics p\.lyric\.is-seek-target[\s\S]*text-shadow:\s*none !important/);
  assert.match(css, /html\[data-pass-skin="true"\] #settingsScrim details\.fold-row\[open\]/);
  assert.match(css, /#settingsScrim #dlQualityPick/);
  assert.match(css, /#settingsScrim \.sfile\s*\{[\s\S]*display:\s*flex/);
  assert.match(css, /\.gate__turntable/);
  assert.match(membersJs, /CASE WHEN excluded\.cover != '' THEN excluded\.cover ELSE member_favorites\.cover END/);

  // 7. v181 backend batch cover healing for /api/library
  const origFetch = globalThis.fetch;
  const stCov = freshState();
  stCov.tracks = [{ id: '185809', name: '夜曲', artist: '周杰伦', album: '', cover: '', object_key: 'audio/185809.mp3', bytes: 2048, level: 'exhigh' }];
  globalThis.fetch = async (input) => {
    const u = String(input?.url ?? input);
    if (u.includes('music.163.com/api/v3/song/detail')) {
      return new Response(JSON.stringify({
        code: 200,
        songs: [{ id: 185809, al: { name: '十一月的萧邦', picUrl: 'http://p1.music.126.net/yeqv-cover.jpg' } }],
      }), { status: 200 });
    }
    return new Response('not found', { status: 404 });
  };
  try {
    const libRes = await call(stCov, 'library', { token: 'member-token' });
    assert.equal(libRes.status, 200);
    assert.equal(libRes.json.tracks[0].cover, 'https://p1.music.126.net/yeqv-cover.jpg');
    assert.equal(stCov.tracks[0].cover, 'https://p1.music.126.net/yeqv-cover.jpg', 'repaired cover should persist back to D1');
  } finally {
    globalThis.fetch = origFetch;
  }

  // 8. v182 hierarchy, non-plastic login gate, lyric controls & terminology checks
  assert.match(indexHtml, /id="lyricPrevBtn"[\s\S]*id="lyricPlayBtn"[\s\S]*id="lyricNextBtn"[\s\S]*id="lyricFavBtn"[\s\S]*id="lyricShareBtn"/);
  assert.match(indexHtml, /id="chartPlatformPick"[\s\S]*data-plat="163"[\s\S]*data-plat="qq"[\s\S]*data-plat="kg"/);
  assert.match(indexHtml, /id="searchMoreBar"[\s\S]*id="searchLoadMoreBtn"/);
  assert.match(indexHtml, /id="rowMenu"/);
  assert.match(indexHtml, /id="lanyardGestureTip"[\s\S]*id="lanyardGestureTipClose"/);
  assert.match(indexHtml, /id="ambienceFold"/);
  assert.match(indexHtml, /class="gate__turntable"[\s\S]*use href="#i-vane"/);
  assert.ok(!/gate__strap|gate__clamp|gate__slot|gate__barcode/.test(indexHtml), "#loginGate must not use plastic hanging badge/strap/barcode markup");
  assert.ok(!/<details\b[^>]*\bopen\b/i.test(indexHtml), "no <details> should carry open attribute");
  const posInstall = indexHtml.indexOf('id="installRow"');
  const posMember = indexHtml.indexOf('id="memberRow"');
  const posResolver = indexHtml.indexOf('id="resolverRow"');
  const posStorage = indexHtml.indexOf('id="storageRow"');
  const posAdvanced = indexHtml.indexOf('id="advancedGroup"');
  assert.ok(posInstall > 0 && posInstall < posMember && posMember < posResolver && posResolver < posStorage && posStorage < posAdvanced,
    "Settings cards must follow Install -> Member -> Playback -> Storage -> Advanced order");
  assert.ok(!indexHtml.includes("VANE // N 000°") && !indexHtml.includes("N 000° · 0:00") && !indexHtml.includes("XPBD"),
    "Technical telemetry strings VANE // N 000° / N 000° · 0:00 / XPBD should not appear in lyrics/settings UI");
  assert.match(mainJs, /openRowMenu/);
  assert.match(mainJs, /loadMoreSearch/);
  assert.match(mainJs, /applyChartPlatformFilter/);
  assert.match(mainJs, /GESTURE_TIP_KEY/);

  // 9. v183 gate badge copy & 4 verified non-Jay starter tracks
  assert.match(indexHtml, /class="gate__badge">INVITE ONLY<\/span>/);
  assert.ok(!indexHtml.includes("私有声场 · INVITE ONLY"), ".gate__badge must keep only INVITE ONLY");
  assert.match(mainJs, /const starter = \[\s*\{ id: '569200213'[\s\S]*毛不易[\s\S]*65766[\s\S]*陈奕迅[\s\S]*233931[\s\S]*邓紫棋[\s\S]*1293886117[\s\S]*李荣浩[\s\S]*\]/);
  assert.ok(!/const starter = \[[^\]]*周杰伦/.test(mainJs), "starter playlist must replace Jay Chou tracks with 4 other artists");
});

await test("v183 original-vocal search/VIP priority & word-level YRC/weighted lyric sweep contracts", async () => {
  __test.clearLxHealth();

  // 1. Hard instrumental rejection + original artist requirement in scoreMatchedSongCandidate
  assert.equal(__test.isInstrumentalTrack({ name: "晴天 (钢琴版) [原唱: 周杰伦]", album: "钢琴轻音乐", artist: "钢琴家" }), true);
  const instScore = __test.scoreMatchedSongCandidate(
    { id: "9001", name: "晴天 (伴奏)", artist: "周杰伦", album: "叶惠美", duration: 269 },
    { name: "晴天", artist: "周杰伦", duration: 269 }
  );
  assert.ok(instScore.score < 0 && !instScore.titleMatched, "same-artist accompaniment/instrumental must be hard rejected");

  const coverScore = __test.scoreMatchedSongCandidate(
    { id: "2668397359", name: "晴天 (原唱 周杰伦)", artist: "RyaVocal", album: "晴天", duration: 271 },
    { name: "晴天", artist: "周杰伦", duration: 269 }
  );
  assert.ok(coverScore.score < 30, "wrong-artist cover must not clear strict match threshold");

  const picked = __test.pickScoredSongCandidate(
    [
      { id: "1945894789", name: "晴天 (钢琴版) [原唱: 周杰伦]", ar: [{ name: "轻音乐" }], al: { name: "钢琴曲" }, dt: 269000 },
      { id: "2668397359", name: "晴天 (原唱 周杰伦)", ar: [{ name: "RyaVocal" }], al: { name: "翻唱" }, dt: 270000 },
      { id: "186016", name: "晴天", ar: [{ name: "周杰伦" }], al: { name: "叶惠美" }, dt: 269000, fee: 8 },
    ],
    { name: "晴天", artist: "周杰伦", duration: 269 },
    (s) => ({
      id: String(s.id),
      name: s.name,
      artist: s.ar.map((a) => a.name).join(" "),
      album: s.al.name,
      duration: Math.round(s.dt / 1000),
      vip: s.fee === 1,
    })
  );
  assert.equal(picked?.item?.id, "186016", "pickScoredSongCandidate must prioritize original studio vocal");

  // 2. Search ranking + cross-source original supplementation when NetEase only returns piano/covers/wrong-song
  const realFetch = globalThis.fetch;
  const state = freshState();
  globalThis.fetch = async (input) => {
    const u = String(input?.url ?? input);
    if (u.includes("music.163.com/api/cloudsearch/pc")) {
      return new Response(JSON.stringify({
        result: {
          songs: [
            { id: 3419724488, name: "我爱你", ar: [{ name: "周杰伦♚" }], al: { name: "我爱你", picUrl: "http://p1.music.126.net/w.jpg" }, dt: 180000, fee: 0 },
            { id: 1945894789, name: "晴天 (钢琴版) [原唱: 周杰伦]", ar: [{ name: "轻音乐" }], al: { name: "钢琴曲", picUrl: "http://p1.music.126.net/p.jpg" }, dt: 269000, fee: 0 },
            { id: 2668397359, name: "晴天 (原唱 周杰伦)", ar: [{ name: "RyaVocal" }], al: { name: "Cover", picUrl: "http://p1.music.126.net/r.jpg" }, dt: 270000, fee: 8 },
          ],
        },
      }), { status: 200 });
    }
    if (u.includes("u.y.qq.com/cgi-bin/musicu.fcg")) {
      return new Response(JSON.stringify({
        req_0: {
          data: {
            body: {
              song: {
                list: [
                  { mid: "0039MnYb0qxYhV", name: "晴天", singer: [{ name: "周杰伦" }], album: { name: "叶惠美", mid: "000MkMni19ClKG" }, interval: 269, pay: { pay_play: 1 } },
                ],
              },
            },
          },
        },
      }), { status: 200 });
    }
    // VIP Meting trial (<720KB) should be rejected on checkDirectSize=true
    if (u.includes("api.qijieya.cn/meting")) {
      return new Response(null, { status: 302, headers: { location: "https://m7.music.126.net/vip-trial.mp3" } });
    }
    if (u.includes("m7.music.126.net/vip-trial.mp3")) {
      return new Response(new Uint8Array(16), { status: 206, headers: { "content-type": "audio/mpeg", "content-range": "bytes 0-15/480000" } });
    }
    if (u.includes("api.injahow.cn/meting")) {
      return new Response(null, { status: 302, headers: { location: "https://qq.cdn.test/qingtian-real-10mb.mp3" } });
    }
    if (u.includes("qq.cdn.test/qingtian-real-10mb.mp3")) {
      return new Response(new Uint8Array(16), { status: 206, headers: { "content-type": "audio/mpeg", "content-range": "bytes 0-15/10485760" } });
    }
    return new Response("not found", { status: 404 });
  };
  try {
    const sr = await call(state, `search?q=${encodeURIComponent("晴天 周杰伦")}&source=163&via=lx`, { token: "member-token" });
    assert.equal(sr.status, 200, JSON.stringify(sr.json));
    assert.equal(sr.json.items[0].name, "晴天", "wrong-title track by matching artist must not beat QQ original 晴天");
    assert.equal(sr.json.items[0].artist, "周杰伦", "search must promote genuine original artist above covers & piano");
    assert.equal(sr.json.items[0].vip, true, "VIP status must propagate in search items");
    assert.equal(sr.json.items[sr.json.items.length - 1].name, "晴天 (钢琴版) [原唱: 周杰伦]", "instrumental piano must sink to bottom");

    // VIP original must not lose to free covers in prioritizeOriginalSearchItems
    const rankedGu = __test.prioritizeOriginalSearchItems([
      { id: "1901371647", name: "孤勇者", artist: "陈奕迅", album: "孤勇者", vip: true },
      { id: "3443814109", name: "孤勇者", artist: "DJ阿福", album: "孤勇者", vip: false },
      { id: "2669933439", name: "孤勇者 (童声版)", artist: "王静瑶", album: "童星集", vip: false },
    ], "孤勇者");
    assert.equal(rankedGu[0].artist, "陈奕迅", "VIP studio original must stay ranked #1 ahead of free covers");

    // Playing VIP track skips 480KB trial preview and resolves full 10MB cross-source stream
    const songRes = await call(
      state,
      `song?id=186016&via=lx&vip=1&name=${encodeURIComponent("晴天")}&artist=${encodeURIComponent("周杰伦")}&duration=269`,
      { token: "member-token" }
    );
    assert.equal(songRes.status, 200, JSON.stringify(songRes.json));
    assert.ok(!songRes.json.song.url.includes("vip-trial"), "480KB VIP trial clip must be rejected across Meting pool");
    assert.equal(songRes.json.song.url, "https://qq.cdn.test/qingtian-real-10mb.mp3");
  } finally {
    __test.clearLxHealth();
    globalThis.fetch = realFetch;
  }

  // 3. YRC -> Enhanced LRC conversion + api.parseLyrics wordMarks + lyrics.js sweep weights
  const sampleYrc = [
    '{"t":0,"c":[{"tx":"作词 : 毛不易"}]}',
    '[10000,1500](10000,300,0)一(10300,400,0)杯(10700,800,0)敬(11500,500,0)朝(12000,500,0)阳',
    '[20000,1200](20000,400,0)Hello (20400,800,0)world',
    '[25000,1200](25000,500,0)再(25500,700,0)见',
  ].join('\n');
  const enhanced = __test.yrcToEnhancedLrc(sampleYrc);
  assert.ok(enhanced.includes("[00:10.000]<00:10.000>一<00:10.300>杯<00:10.700>敬"), "yrcToEnhancedLrc must emit Enhanced LRC word tags and skip JSON header rows");

  const apiMod = await import("../public/src/api.js");
  const parsedEnhanced = apiMod.parseLyrics(enhanced, "", "");
  assert.equal(parsedEnhanced.length, 3);
  assert.equal(parsedEnhanced[0].words, "一杯敬朝阳");
  assert.equal(parsedEnhanced[0].wordMarks.length, 5);
  assert.equal(parsedEnhanced[0].wordMarks[0].start, 10);
  assert.equal(parsedEnhanced[0].wordMarks[1].start, 10.3);
  assert.equal(parsedEnhanced[1].words, "Hello world");
  assert.equal(parsedEnhanced[1].wordMarks[0].start, 20);
  assert.equal(parsedEnhanced[1].wordMarks[1].start, 20.4);

  // 4. Layer-3 public VIP crackers (xunhuisi-qq, nianxin-wy) + 721KB trial rejection + artist catalog blackout ("周杰伦")
  const realFetch2 = globalThis.fetch;
  const st2 = freshState();
  globalThis.fetch = async (input) => {
    const u = String(input?.url ?? input);
    // Simulate NetEase blackout for artist query "周杰伦" (only Live/duets, zero solo studio hits)
    if (u.includes("music.163.com/api/cloudsearch/pc")) {
      return new Response(JSON.stringify({
        result: {
          songs: [
            { id: 509781655, name: "想你就写信 (Live)", ar: [{ name: "周杰伦" }], al: { name: "Live" }, dt: 240000, fee: 1 },
            { id: 5257138, name: "屋顶", ar: [{ name: "周杰伦" }, { name: "温岚" }], al: { name: "屋顶" }, dt: 319000, fee: 8 },
            { id: 210049, name: "布拉格广场", ar: [{ name: "蔡依林" }, { name: "周杰伦" }], al: { name: "看我72变" }, dt: 294000, fee: 1 },
            { id: 490595315, name: "因为爱情 (Live)", ar: [{ name: "周杰伦" }, { name: "那英" }], al: { name: "中国新歌声" }, dt: 260000, fee: 1 },
          ],
        },
      }), { status: 200 });
    }
    if (u.includes("u.y.qq.com/cgi-bin/musicu.fcg")) {
      return new Response(JSON.stringify({
        req_0: {
          data: {
            body: {
              song: {
                list: [
                  { mid: "0039MnYb0qxYhV", name: "晴天", singer: [{ name: "周杰伦" }], album: { name: "叶惠美", mid: "000MkMni19ClKG" }, interval: 269, pay: { pay_play: 1 } },
                  { mid: "004Z8Ihr0JIu5s", name: "七里香", singer: [{ name: "周杰伦" }], album: { name: "七里香", mid: "002Neh8l0NzvoD" }, interval: 299, pay: { pay_play: 1 } },
                ],
              },
            },
          },
        },
      }), { status: 200 });
    }
    if (u.includes("api.injahow.cn/meting") && u.includes("386936")) {
      return new Response(null, { status: 302, headers: { location: "https://m802.music.126.net/trial-721kb.mp3" } });
    }
    if (u.includes("m802.music.126.net/trial-721kb.mp3")) {
      return new Response(new Uint8Array(16), { status: 206, headers: { "content-type": "audio/mpeg", "content-range": "bytes 0-15/721023" } });
    }
    if (u.includes("mcp.nianxinxz.com/share/ceshi/wy.php")) {
      return new Response(JSON.stringify({ code: 200, url: "https://m701.music.126.net/full-zhiming-11mb.flac" }), { status: 200 });
    }
    if (u.includes("m701.music.126.net/full-zhiming-11mb.flac")) {
      return new Response(new Uint8Array(16), { status: 206, headers: { "content-type": "audio/flac", "content-range": "bytes 0-15/11277627" } });
    }
    if (u.includes("api.xunhuisi.store/API/QQMusic/Song.php")) {
      return new Response(JSON.stringify({
        code: 200,
        title: "晴天",
        singer: "周杰伦",
        cover: "https://y.gtimg.cn/music/photo_new/T002R300x300M000000MkMni19ClKG.jpg",
        music_url: "https://isure6.stream.qqmusic.qq.com/C600003Qui1q2u1Zho.m4a?guid=10022&vkey=TESTKEY",
      }), { status: 200 });
    }
    if (u.includes("isure6.stream.qqmusic.qq.com")) {
      return new Response(new Uint8Array(16), { status: 206, headers: { "content-type": "application/x-www-form-urlencoded", "content-range": "bytes 0-15/6519764" } });
    }
    return new Response("not found", { status: 404 });
  };
  try {
    // A. Artist search "周杰伦" on 163 supplements solo QQ studio hits ahead of Live/featured tracks
    const jaySearch = await call(st2, `search?q=${encodeURIComponent("周杰伦")}&source=163`, { token: "member-token" });
    assert.equal(jaySearch.status, 200, JSON.stringify(jaySearch.json));
    assert.equal(jaySearch.json.items[0].name, "晴天", "single-artist search must promote QQ solo studio catalog above NetEase Live/featured");
    assert.equal(jaySearch.json.items[0].id, "qq:0039MnYb0qxYhV");

    // B. 721KB VIP trial from injahow on 386936 (志明与春娇) is rejected and unlocked via nianxin-wy public cracker
    const zmPlay = await call(
      st2,
      `song?id=386936&via=lx&vip=1&name=${encodeURIComponent("志明与春娇")}&artist=${encodeURIComponent("五月天")}&duration=259`,
      { token: "member-token" }
    );
    assert.equal(zmPlay.status, 200, JSON.stringify(zmPlay.json));
    assert.equal(zmPlay.json.song.backend, "nianxin-wy");
    assert.ok(!zmPlay.json.song.url.includes("721kb"), "721KB 30s VIP preview must be rejected (<1.05MB)");

    // C. QQ VIP track 0039MnYb0qxYhV (晴天) falls through empty backup nodes to xunhuisi-qq public cracker
    const qtPlay = await call(
      st2,
      `song?id=qq:0039MnYb0qxYhV&via=lx&vip=1&name=${encodeURIComponent("晴天")}&artist=${encodeURIComponent("周杰伦")}&duration=269`,
      { token: "member-token" }
    );
    assert.equal(qtPlay.status, 200, JSON.stringify(qtPlay.json));
    assert.equal(qtPlay.json.song.backend, "xunhuisi-qq");
    assert.match(qtPlay.json.song.url, /C600003Qui1q2u1Zho\.m4a/);
  } finally {
    __test.clearLxHealth();
    globalThis.fetch = realFetch2;
  }

  // D. Prioritize genuine solo studio originals over self-named pirates ("告白气球/告白气球") and "治愈版" collabs
  const sortedBalloon = __test.prioritizeOriginalSearchItems([
    { id: 2649867243, name: "告白气球", artist: "告白气球", album: "", vip: false },
    { id: 418603077, name: "告白气球", artist: "周杰伦", album: "周杰伦的床边故事", vip: true },
  ], "告白气球 周杰伦");
  assert.equal(sortedBalloon[0].id, 418603077, "self-named pirate uploader must never beat real artist周杰伦");

  const sortedDao = __test.prioritizeOriginalSearchItems([
    { id: 3381542797, name: "稻香(治愈版)", artist: "周杰伦., 街道办GDC/欧阳耀莹.", album: "稻香", vip: false },
    { id: 185665, name: "稻香", artist: "周杰伦", album: "魔杰座", vip: true },
  ], "稻香 周杰伦");
  assert.equal(sortedDao[0].id, 185665, "solo studio 稻香 must beat 治愈版 multi-artist remix");

  const sortedMandarin = __test.prioritizeOriginalSearchItems([
    { id: 55001, name: "志明与春娇 (Live)", artist: "五月天", album: "演唱会" },
    { id: 55002, name: "志明与春娇 (国语版)", artist: "五月天", album: "爱情万岁" },
  ], "志明与春娇 五月天");
  assert.equal(sortedMandarin[0].id, 55002, "legitimate 国语版 must not be penalized like 治愈版/Live");

  // E. Search supplement + Layer-3 gequbao fallback & honest Meting backend label
  const st3 = freshState();
  const realFetch3 = globalThis.fetch;
  __test.clearLxHealth();
  let seenCookie = "";
  globalThis.fetch = async (input, init = {}) => {
    const u = String(input?.url ?? input);
    const hdrs = init?.headers || {};
    if (u.includes("music.163.com/api/cloudsearch/pc") && u.includes(encodeURIComponent("告白气球"))) {
      return new Response(JSON.stringify({
        code: 200,
        result: {
          songs: [
            { id: 2649867243, name: "告白气球", ar: [{ name: "告白气球" }], al: { name: "告白气球" }, dt: 215000, fee: 0 },
            { id: 3361467146, name: "告白气球 周同学", ar: [{ name: "周杰伦." }, { name: "街道办GDC" }, { name: "欧阳耀莹." }], al: { name: "告白气球" }, dt: 215000, fee: 0 },
            { id: 418603077, name: "告白气球", ar: [{ name: "周杰伦" }], al: { name: "周杰伦的床边故事", picUrl: "https://p1.music.126.net/jay.jpg" }, dt: 215000, fee: 1 },
          ],
        },
      }), { status: 200 });
    }
    if (u.startsWith("https://www.gequbao.com/s/")) {
      return new Response(
        `<a href="/music/9901" title="晴天(翻唱) - 路人甲">x</a><a title="晴天 - 周杰伦" href="/music/4188">y</a>`,
        { status: 200, headers: { "content-type": "text/html" } }
      );
    }
    if (u === "https://www.gequbao.com/music/4188") {
      return new Response(
        `<script>window.__DATA__ = {"play_id":"U09NRUNPREU="};</script>`,
        { status: 200, headers: { "content-type": "text/html", "set-cookie": "PHPSESSID=gqb_sess_4188; path=/" } }
      );
    }
    if (u === "https://www.gequbao.com/member/common-play-url") {
      seenCookie = hdrs.cookie || "";
      assert.equal(hdrs["x-requested-with"], "XMLHttpRequest");
      assert.match(String(init?.body || ""), /id=U09NRUNPREU%3D&purpose=play/);
      return new Response(JSON.stringify({ code: 1, data: { url: "https://cdn.gequbao.example/qingtian-4mb.mp3" } }), { status: 200 });
    }
    if (u === "https://cdn.gequbao.example/qingtian-4mb.mp3") {
      return new Response(new Uint8Array(16), { status: 206, headers: { "content-type": "audio/mpeg", "content-range": "bytes 0-15/4317292" } });
    }
    if (u.includes("api.qijieya.cn/meting") && u.includes("type=url") && u.includes("185811")) {
      return new Response(null, { status: 302, headers: { location: "https://m701.music.126.net/cross-wy-4mb.mp3" } });
    }
    if (u === "https://m701.music.126.net/cross-wy-4mb.mp3") {
      return new Response(new Uint8Array(16), { status: 206, headers: { "content-type": "audio/mpeg", "content-range": "bytes 0-15/4200000" } });
    }
    if (u.includes("music.163.com/api/cloudsearch/pc") && u.includes(encodeURIComponent("珊瑚海"))) {
      return new Response(JSON.stringify({
        code: 200,
        result: {
          songs: [
            { id: 185811, name: "珊瑚海", ar: [{ name: "周杰伦" }, { name: "梁心颐" }], al: { name: "十一月的萧邦", picUrl: "https://p1.music.126.net/185811.jpg" }, dt: 256000, fee: 1 },
          ],
        },
      }), { status: 200 });
    }
    return new Response("not found", { status: 404 });
  };
  try {
    const balloonRes = await call(st3, `search?q=${encodeURIComponent("告白气球 周杰伦")}&source=163`, { token: "member-token" });
    assert.equal(balloonRes.status, 200, JSON.stringify(balloonRes.json));
    assert.equal(balloonRes.json.items[0].artist, "周杰伦");
    assert.equal(balloonRes.json.items[0].id, 418603077);

    const gqbSong = await call(
      st3,
      `song?id=186016&via=lx&vip=1&name=${encodeURIComponent("晴天")}&artist=${encodeURIComponent("周杰伦")}&duration=269`,
      { token: "member-token" }
    );
    assert.equal(gqbSong.status, 200, JSON.stringify(gqbSong.json));
    assert.equal(gqbSong.json.song.backend, "gequbao");
    assert.equal(gqbSong.json.song.levelLabel, "MP3 · 歌曲宝公共源");
    assert.equal(gqbSong.json.song.matchedId, "gqb:4188");
    assert.match(seenCookie, /PHPSESSID=gqb_sess_4188/);

    const crossRes = await __test.resolveCrossSourceUrl("珊瑚海 周杰伦", "320k", new AbortController().signal, 256, {
      name: "珊瑚海",
      artist: "周杰伦 / 梁心颐",
      excludeId: "999999",
    });
    assert.equal(crossRes.backend, "meting-qijieya", "cross-source Meting hit must report actual meting node name, not gd-api");

    const blockedDotClone = __test.pickScoredSongCandidate(
      [
        { id: 3361467146, name: "告白气球 周同学", artist: "周杰伦., 街道办GDC/欧阳耀莹.", duration: 215, vip: false },
      ],
      { name: "告白气球", artist: "周杰伦", duration: 215 },
      (it) => it
    );
    assert.equal(blockedDotClone, null, "cross-source scorer must reject CJK dot-spam title-mutated clones");

    const gemIntact = __test.pickScoredSongCandidate(
      [{ id: 900001, name: "泡沫", artist: "G.E.M. 邓紫棋", duration: 258, vip: false }],
      { name: "泡沫", artist: "G.E.M. 邓紫棋", duration: 258 },
      (it) => it
    );
    assert.equal(gemIntact?.item?.id, 900001, "ASCII acronym dots like G.E.M. must not trigger CJK dot penalty");
  } finally {
    __test.clearLxHealth();
    globalThis.fetch = realFetch3;
  }
});

await test("v184 unified multi-platform original search, clone/instrumental defense, rotated gequbao & lyric healing", async () => {
  const realFetch4 = globalThis.fetch;
  const st4 = freshState();
  let gd163Called = false;

  globalThis.fetch = async (input, init = {}) => {
    const u = String(input?.url ?? input);
    const hdrs = init?.headers || {};
    if (u.includes("api.chksz.com/api/qq_music") && u.includes("mid=004Uln1G2Aunqw")) {
      return new Response(JSON.stringify({
        code: 200,
        data: {
          mid: "004Uln1G2Aunqw",
          name: "春娇与志明",
          singer: "街道办GDC, 欧阳耀莹",
          interval: "03:24",
          format: "flac",
          url: "https://fake.primary.example/inst-guaji.mp3",
          lrc: "[00:00.00] 编曲 : 呱唧\n[00:01.00] 纯音乐，请欣赏",
        },
      }), { status: 200 });
    }
    if (u.includes("api.chksz.com/api/qq_music") && u.includes(encodeURIComponent("夜曲"))) {
      return new Response(JSON.stringify({
        code: 200,
        list: [
          { mid: "000q2p8k15tUXb", name: "夜曲 (Live)", singer: "周杰伦", album: "2007世界巡回演唱会" },
        ],
      }), { status: 200 });
    }
    if (u.includes("music.163.com/api/cloudsearch/pc") && u.includes(encodeURIComponent("春娇与志明"))) {
      return new Response(JSON.stringify({
        code: 200,
        result: {
          songs: [
            { id: 3470424735, name: "春娇与志明（有个女仔令我思想变得大个）", ar: [{ name: "DJ冷冰冰" }], al: { name: "" }, dt: 98000, fee: 0 },
            { id: 1299889486, name: "戒不掉（原声版）", ar: [{ name: "欧阳耀莹" }], al: { name: "" }, dt: 187000, fee: 1 },
            { id: 3384855080, name: "春娇与志明(正式版）", ar: [{ name: "街道办GDC/欧阳耀莹." }], al: { name: "你不是余春娇我也不是张志明" }, dt: 78000, fee: 0 },
            { id: 3365866164, name: "春娇与志明（罗生门（原版）", ar: [{ name: "街道办GDC/欧阳耀莹." }, { name: "沈幼楚" }], al: { name: "春娇与志明" }, dt: 58000, fee: 0 },
          ],
        },
      }), { status: 200 });
    }
    if (u.includes("music-api.gdstudio.xyz") && u.includes("types=search") && u.includes("netease")) {
      gd163Called = true;
      return new Response(JSON.stringify([
        { id: 3384855080, name: "春娇与志明(正式版）", artist: ["街道办GDC", "欧阳耀莹."], album: "" },
      ]), { status: 200 });
    }
    if (u.includes("music.163.com/api/cloudsearch/pc") && u.includes(encodeURIComponent("夜曲"))) {
      return new Response(JSON.stringify({
        code: 200,
        result: {
          songs: [
            { id: 185813, name: "夜曲", ar: [{ name: "周杰伦" }], al: { name: "十一月的萧邦" }, dt: 226000, fee: 1 },
          ],
        },
      }), { status: 200 });
    }
    if (u.includes("u.y.qq.com/cgi-bin/musicu.fcg")) {
      return new Response(JSON.stringify({
        req_0: {
          data: {
            body: {
              song: {
                list: [
                  { mid: "004Uln1G2Aunqw", name: "春娇与志明", singer: [{ name: "街道办GDC" }, { name: "欧阳耀莹" }], album: { name: "春娇与志明" }, interval: 204, pay: { pay_play: 1 } },
                  { mid: "001zMQr71F1Qo8", name: "夜曲", singer: [{ name: "周杰伦" }], album: { name: "十一月的萧邦" }, interval: 226, pay: { pay_play: 1 } },
                ],
              },
            },
          },
        },
      }), { status: 200 });
    }
    if (u.includes("mobilecdn.kugou.com/api/v3/search/song")) {
      return new Response(JSON.stringify({
        data: {
          info: [
            { hash: "E84947402A5E0952FA067566C10264CB", songname: "春娇与志明", singername: "街道办GDC、欧阳耀莹", album_name: "春娇与志明", duration: 204, privilege: 10 },
            { hash: "16C8AB298231370293D16BCF9E5FF9B6", songname: "夜曲", singername: "周杰伦", album_name: "十一月的萧邦", duration: 226, privilege: 10 },
          ],
        },
      }), { status: 200 });
    }
    if (u.includes("c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg") && u.includes("004Uln1G2Aunqw")) {
      return new Response(JSON.stringify({
        lyric: Buffer.from("[00:02.10]词：街道办GDC\n[00:22.97]有个她叫余春娇", "utf8").toString("base64"),
      }), { status: 200 });
    }
    if (u.startsWith("https://www.gequbao.com/s/")) {
      return new Response(`<a href="/music/5903" title="春娇与志明 - 街道办GDC&欧阳耀莹">hit</a>`, { status: 200 });
    }
    if (u === "https://www.gequbao.com/music/5903") {
      return new Response(`<script>{"play_id":"NTkwMw=="}</script>`, { status: 200, headers: { "set-cookie": "SESS=gqb5903; path=/" } });
    }
    if (u === "https://www.gequbao.com/member/common-play-url") {
      return new Response(JSON.stringify({ code: 1, data: { url: "https://cdn.gequbao.example/chunjiao-204s.mp3" } }), { status: 200 });
    }
    if (u === "https://cdn.gequbao.example/chunjiao-204s.mp3") {
      return new Response(new Uint8Array(16), { status: 206, headers: { "content-type": "audio/mpeg", "content-range": "bytes 0-15/3264000" } });
    }
    return new Response("not found", { status: 404 });
  };

  try {
    // 1. Default 163 search for single title "春娇与志明" supplements QQ+KuGou consensus original to #1
    const wyChun = await call(st4, `search?q=${encodeURIComponent("春娇与志明")}&source=163`, { token: "member-token" });
    assert.equal(wyChun.status, 200, JSON.stringify(wyChun.json));
    assert.equal(wyChun.json.items[0].name, "春娇与志明");
    assert.match(wyChun.json.items[0].artist, /街道办GDC/);

    // 2. QQ search for "夜曲" when primary only returned Live pulls studio original "夜曲 - 周杰伦" to #1
    const qqNocturne = await call(st4, `search?q=${encodeURIComponent("夜曲")}&source=qq`, { token: "member-token" });
    assert.equal(qqNocturne.status, 200, JSON.stringify(qqNocturne.json));
    assert.equal(qqNocturne.json.items[0].name, "夜曲");
    assert.equal(qqNocturne.json.items[0].artist, "周杰伦");

    // 3. Primary returning "纯音乐，请欣赏" + rejected 58s/78s clones must fail through to gequbao (never resurrect via gd-api search)
    const qqPlay = await call(
      st4,
      `song?id=qq:004Uln1G2Aunqw&fresh=1&name=${encodeURIComponent("春娇与志明")}&artist=${encodeURIComponent("街道办GDC, 欧阳耀莹")}&duration=204&vip=1`,
      { token: "member-token" }
    );
    assert.equal(qqPlay.status, 200, JSON.stringify(qqPlay.json));
    assert.equal(gd163Called, false, "must never resurrect rejected NCM clones via duration-less gdSearch");
    assert.equal(qqPlay.json.song.backend, "gequbao");
    assert.equal(qqPlay.json.song.matchedId, "gqb:5903");

    // 4. Rotated retry (rotate=1, via=lx) goes straight to gequbao studio stream
    const rotated = await call(
      st4,
      `song?id=kg:E84947402A5E0952FA067566C10264CB&via=lx&rotate=1&fresh=1&name=${encodeURIComponent("春娇与志明")}&artist=${encodeURIComponent("街道办GDC")}&duration=204&vip=1`,
      { token: "member-token" }
    );
    assert.equal(rotated.status, 200, JSON.stringify(rotated.json));
    assert.equal(rotated.json.song.backend, "gequbao");

    // 5. gqb:5903 lyric lookup resolves studio lyrics cleanly via hintMeta
    const gqbLyric = await call(
      st4,
      `lyric?id=gqb:5903&name=${encodeURIComponent("春娇与志明")}&artist=${encodeURIComponent("街道办GDC, 欧阳耀莹")}&duration=204`,
      { token: "member-token" }
    );
    assert.equal(gqbLyric.status, 200, JSON.stringify(gqbLyric.json));
    assert.match(gqbLyric.json.lrc || "", /有个她叫余春娇/);

    // 6. Cross-source matcher never accepts DJ/Live editions ("(DJ耀仔版)", "(2019地表最强世界巡回演唱会)") as studio stand-ins
    assert.equal(
      __test.pickScoredSongCandidate(
        [{ id: "kg:83C2", name: "春娇与志明 (DJ耀仔版)", artist: "街道办GDC、欧阳耀莹", duration: 210 }],
        { name: "春娇与志明", artist: "街道办GDC, 欧阳耀莹", duration: 204 },
        (it) => it
      ),
      null
    );
    assert.equal(
      __test.pickScoredSongCandidate(
        [{ id: "kg:5DDD", name: "夜曲 (2019地表最强世界巡回演唱会)", artist: "周杰伦", duration: 225 }],
        { name: "夜曲", artist: "周杰伦", duration: 226 },
        (it) => it
      ),
      null
    );
  } finally {
    __test.clearLxHealth();
    globalThis.fetch = realFetch4;
  }
});

/* --------------------------------- report --------------------------------- */

let failed = 0;
for (const r of results) {
  if (r.ok) console.log(`  ✓ ${r.name}`);
  else {
    failed += 1;
    console.log(`  ✗ ${r.name}`);
    console.log(`      ${String(r.err.message).replace(/\n/g, " ")}`);
  }
}
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
