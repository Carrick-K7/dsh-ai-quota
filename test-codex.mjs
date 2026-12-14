// Cordis host regression tests. Only the in-process RPC and local CLI are fakes.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { mkdtemp, realpath, rmdir, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Context } from '@deepseek-ai/cordis';
import { AiQuotaGateway, summarizeResult } from './index.js';
import { TYPERT } from './typert.host.js';

const originalPath = process.env.PATH;
let dir;
before(async () => {
  dir = await mkdtemp(join(await realpath(tmpdir()), 'dsh-quota-codex-'));
  // Never launch a real codex or rely on a local login in these tests.
  const cli = `#!${process.execPath}
    const rl = require('node:readline').createInterface({ input: process.stdin });
    rl.on('line', line => {
      const { method, id } = JSON.parse(line);
      if (method === 'initialize') console.log(JSON.stringify({ id, result: {} }));
      if (method !== 'account/rateLimits/read') return;
      const reply = process.argv[1].endsWith('expired')
        ? { error: { code: -32603, message: 'GET failed: 401 Unauthorized; body=synthetic-secret' } }
        : { result: { rateLimits: { planType: 'cli', primary: { windowDurationMins: 300, usedPercent: 31 } } } };
      console.log(JSON.stringify({ id, ...reply }));
    });`;
  for (const name of ['codex', 'expired']) await writeFile(join(dir, name), cli, { mode: 0o700 });
  process.env.PATH = dir;
});
after(async () => {
  process.env.PATH = originalPath;
  assert.equal(await realpath(dir), dir);
  for (const name of ['codex', 'expired']) {
    const path = join(dir, name);
    assert.equal(await realpath(path), path);
    await unlink(path);
  }
  await rmdir(dir);
});

const owner = { principal: { kind: 'owner' } };
const usage = {
  planType: 'plus', accountId: 'synthetic-secret',
  rateLimits: [
    { id: 'codex', windows: [
      { windowSeconds: 18000, usedPercent: 0, resetsAt: 1800000000 },
      { windowSeconds: 604800, usedPercent: 62.5, resetsAt: 1800003600 },
    ] },
    { id: 'spark', name: 'Spark', windows: [{ windowSeconds: 604800, usedPercent: 100 }] },
  ],
};

async function setup(t, reply, options = {}) {
  const ctx = new Context();
  t.after(() => ctx.fiber.dispose());
  let tool;
  ctx.provide('tools', { register(value) { tool = value; return () => {}; } });
  const calls = [];
  if (reply) ctx.provide('connection', {
    browserPeer: owner,
    createSharedFetchHandler(channel) {
      return { async fetch(request, peer) {
        const body = await request.json();
        calls.push({ channel, request, peer, body });
        const result = await reply(request);
        return result instanceof Response ? result : Response.json({ type: 'server-response', rpcId: body.rpcId, result });
      } };
    },
  });
  await ctx.plugin(AiQuotaGateway, { enabled: true, timeoutMs: 2000, ...options });
  const remote = peer => ctx.extend({ invocation: { peer } }).get('aiQuota');
  return { remote, tool, calls, refresh: async () => (await ctx.aiQuota.refresh(['codex'])).providers.codex };
}

test('the quota tool and settings share the selected subscription and emit only normalized windows', async t => {
  const { remote, tool, calls } = await setup(t, () => ({ ok: true, value: usage }));
  const [result, settings] = await Promise.all([tool.execute({ providers: ['codex'] }), remote(owner).refresh(['codex'])]);
  assert.deepEqual(result, settings);
  assert.deepEqual(TYPERT.invocations[1].result.create().parse(settings), settings);
  assert.equal(calls.length, 1);
  const { channel, request, peer, body } = calls[0];
  assert.equal(channel, '/api');
  assert.equal(peer, owner);
  assert.equal(new URL(request.url).pathname, '/api/codex-subscription/usage');
  assert.equal(request.method, 'POST');
  assert.equal(request.headers.get('content-type'), 'application/json');
  assert.equal(request.headers.has('authorization'), false);
  assert.equal(typeof body.rpcId, 'string');
  assert.deepEqual(body, { type: 'client-request', rpcId: body.rpcId, method: 'codex-subscription/usage', payload: { force: true } });
  assert.deepEqual(result.providers.codex, {
    kind: 'subscription', status: 'ok', error: null, plan: 'plus', windows: [
      { name: '5h', usedPercent: 0, remainingPercent: 100, limitWindowSeconds: 18000, resetsAt: '2027-01-15T08:00:00.000Z' },
      { name: '7d', usedPercent: 62.5, remainingPercent: 37.5, limitWindowSeconds: 604800, resetsAt: '2027-01-15T09:00:00.000Z' },
      { name: 'Spark 7d', usedPercent: 100, remainingPercent: 0, limitWindowSeconds: 604800, resetsAt: null },
    ],
  });
  assert.match(summarizeResult(result), /7d 已用 62.5%，剩余 37.5%/);
  assert(!JSON.stringify(result).includes('synthetic-secret'));
  assert.equal(result.providers.kimi.status, 'skipped');
});

test('non-owner calls cannot trigger, join, or read the owner subscription cache', async t => {
  const { remote, calls } = await setup(t, () => ({ ok: true, value: usage }));
  const guest = remote({ principal: { kind: 'guest' } });
  const apiOwner = { principal: { kind: 'owner' } };
  const pending = remote(apiOwner).refresh(['codex']);
  assert.equal((await guest.refresh(['codex'])).providers.codex.status, 'skipped');
  await pending;
  assert.equal((await guest.query(['codex'])).providers.codex.status, 'skipped');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].peer, apiOwner);
});

for (const [label, reply] of [
  ['no Connection service', undefined],
  ['no subscription route', () => new Response(null, { status: 404 })],
  ['signed out', () => ({ ok: false, error: { message: 'ChatGPT subscription is not signed in' } })],
]) test(`CLI fallback: ${label}`, async t => {
  const { refresh } = await setup(t, reply);
  const result = await refresh();
  assert.equal(result.plan, 'cli');
  assert.equal(result.windows[0].remainingPercent, 69);
});

test('a custom CLI stays authoritative and reports an expired login without leaking error bodies', async t => {
  const { refresh, calls } = await setup(t, () => ({ ok: true, value: usage }), { codexCli: join(dir, 'expired') });
  const result = await refresh();
  assert.equal(result.error, 'codex-cli-login-required');
  assert(!JSON.stringify(result).includes('synthetic-secret'));
  assert.equal(calls.length, 0);
});

for (const [label, reply, error] of [
  ['expired session', () => ({ ok: false, error: { message: 'ChatGPT sign-in needs to be renewed' } }), 'codex-subscription-login-required'],
  ['provider error', () => ({ ok: false, error: { message: 'synthetic-secret' } })],
  ['transport error', () => { throw new Error('synthetic-secret'); }],
  ['invalid window', () => ({ ok: true, value: { rateLimits: [{ id: 'codex', windows: [{ windowSeconds: 18000, usedPercent: -1 }] }] } })],
  ['wrong RPC id', () => Response.json({ type: 'server-response', rpcId: 'wrong', result: { ok: true, value: usage } })],
]) test(`no accidental switch to a different CLI account on ${label}`, async t => {
  const { refresh } = await setup(t, reply);
  const result = await refresh();
  assert.equal(result.status, 'error');
  assert.equal(result.error, error ?? 'rate-limits-unavailable');
  assert.deepEqual(result.windows, []);
  assert(!JSON.stringify(result).includes('synthetic-secret'));
});

test('the subscription request is bounded and cancelled on timeout', async t => {
  const { refresh, calls } = await setup(t, () => new Promise(() => {}), { timeoutMs: 50 });
  assert.equal((await refresh()).error, 'timeout');
  assert.equal(calls[0].request.signal.aborted, true);
});
