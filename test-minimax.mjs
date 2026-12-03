import assert from 'node:assert/strict';
import test from 'node:test';
import { minimaxBalanceUrl, minimaxKeyType, minimaxPlanUrl, queryMiniMax, summarizeResult } from './index.js';
import { TYPERT } from './typert.host.js';

function contextWithKey(key, refName = 'MINIMAX_API_API_KEY') {
  return {
    get(name) {
      assert.equal(name, 'credentials');
      return {
        async resolve(ref) {
          return key && String(ref) === refName ? { value: key } : undefined;
        },
      };
    },
  };
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

async function withFetch(handler, run) {
  const original = globalThis.fetch;
  globalThis.fetch = handler;
  try {
    return await run();
  } finally {
    globalThis.fetch = original;
  }
}

test('minimaxBalanceUrl keeps only the API origin', () => {
  assert.equal(minimaxBalanceUrl('https://api.minimax.cn/v1'), 'https://api.minimax.cn/account/query_balance');
  assert.equal(minimaxBalanceUrl('https://api.minimax.io/anthropic'), 'https://api.minimax.io/account/query_balance');
  assert.equal(minimaxBalanceUrl('api.minimaxi.com/v1/'), 'https://api.minimaxi.com/account/query_balance');
  assert.equal(minimaxBalanceUrl('not a url'), 'https://api.minimax.cn/account/query_balance');
});

test('queryMiniMax uses the existing credential fallback and maps the CN wallet', async () => {
  let request;
  const result = await withFetch(async (url, options) => {
    request = { url: String(url), authorization: options.headers.Authorization };
    return jsonResponse({
      base_resp: { status_code: 0, status_msg: 'success' },
      available_amount: '96.46',
      cash_balance: '90.00',
      voucher_balance: '6.46',
      credit_balance: '0.00',
      owed_amount: '0.00',
    });
  }, () => queryMiniMax(contextWithKey('synthetic-key'), { minimaxBaseUrl: 'https://api.minimax.cn/v1' }, 1000));

  assert.deepEqual(request, {
    url: 'https://api.minimax.cn/account/query_balance',
    authorization: 'Bearer synthetic-key',
  });
  assert.equal(result.status, 'ok');
  assert.equal(result.keyConfigured, true);
  assert.deepEqual(result.balances, [{
    currency: 'CNY',
    totalBalance: '96.46',
    grantedBalance: '6.46',
    toppedUpBalance: '90.00',
  }]);
});

test('queryMiniMax maps the international wallet to USD', async () => {
  const result = await withFetch(async () => jsonResponse({
    base_resp: { status_code: 0 },
    available_amount: 12.5,
    cash_balance: 10,
    voucher_balance: 2.5,
  }), () => queryMiniMax(contextWithKey('synthetic-key', 'MINIMAX_API_KEY'), {
    minimaxApiKeyEnv: 'MINIMAX_API_KEY',
    minimaxBaseUrl: 'https://api.minimax.io/anthropic',
  }, 1000));

  assert.equal(result.balances[0].currency, 'USD');
  assert.equal(result.balances[0].totalBalance, '12.5');
  assert.equal(result.balances[0].toppedUpBalance, '10');
  assert.equal(result.balances[0].grantedBalance, '2.5');
});

for (const [label, extra, expectedGranted, expectedToppedUp] of [
  ['credit is granted', { credit_balance: '30.00' }, null, null],
  ['an amount is owed', { owed_amount: '10.00' }, null, null],
  ['parts do not add up to the total', { cash_balance: '95.00' }, null, null],
  ['a component is missing', { voucher_balance: undefined }, null, null],
]) {
  test(`queryMiniMax omits the breakdown when ${label}`, async () => {
    const result = await withFetch(async () => jsonResponse({
      base_resp: { status_code: 0 },
      available_amount: '100.00',
      cash_balance: '90.00',
      voucher_balance: '10.00',
      credit_balance: '0.00',
      owed_amount: '0.00',
      ...extra,
    }), () => queryMiniMax(contextWithKey('synthetic-key'), {}, 1000));
    assert.equal(result.status, 'ok');
    assert.equal(result.balances[0].totalBalance, '100.00');
    assert.equal(result.balances[0].grantedBalance, expectedGranted);
    assert.equal(result.balances[0].toppedUpBalance, expectedToppedUp);
  });
}

test('an M Plan key queries the documented quota endpoint and returns windows', async () => {
  assert.equal(minimaxKeyType('sk-cp-synthetic'), 'subscription');
  assert.equal(minimaxKeyType('sk-synthetic'), 'standard');
  assert.equal(minimaxPlanUrl('https://api.minimax.io/v1'), 'https://www.minimax.io/v1/token_plan/remains');
  const urls = [];
  const result = await withFetch(async (url) => {
    urls.push(String(url));
    return jsonResponse({
      base_resp: { status_code: 0, status_msg: 'success' },
      model_remains: [
        {
          model_name: 'general', current_interval_status: 1, current_interval_remaining_percent: 90, end_time: 1796330436374,
          current_weekly_status: 1, current_weekly_remaining_percent: 7, weekly_end_time: 1796917066144,
        },
        {
          model_name: 'video', current_interval_status: 3,
          current_weekly_status: 1, current_weekly_remaining_percent: 50, weekly_end_time: 1796917066999,
        },
      ],
    });
  }, () => queryMiniMax(contextWithKey('sk-cp-synthetic', 'MINIMAX_API_KEY'), {
    minimaxApiKeyEnv: 'MINIMAX_API_KEY',
    minimaxBaseUrl: 'https://api.minimax.cn/v1',
  }, 1000));
  assert.deepEqual(urls, ['https://www.minimax.cn/v1/token_plan/remains']);
  assert.equal(result.kind, 'subscription');
  assert.equal(result.status, 'ok');
  assert.deepEqual(result.windows, [
    { name: '5h', usedPercent: 10, resetsAt: new Date(1796330436374).toISOString(), limitWindowSeconds: 18000 },
    { name: 'weekly', usedPercent: 93, resetsAt: new Date(1796917066144).toISOString(), limitWindowSeconds: 604800 },
  ]);
});

test('a pay-as-you-go key the wallet rejects falls back to the quota endpoint', async () => {
  const urls = [];
  const result = await withFetch(async (url) => {
    urls.push(String(url));
    return String(url).includes('/account/query_balance')
      ? jsonResponse({}, 401)
      : jsonResponse({
          base_resp: { status_code: 0 },
          model_remains: [{
            model_name: 'general', current_interval_remaining_percent: 100, end_time: 1796330436374,
            current_weekly_remaining_percent: 94, weekly_end_time: 1796917066144,
          }],
        });
  }, () => queryMiniMax(contextWithKey('synthetic-key'), {}, 1000));
  assert.deepEqual(urls, ['https://api.minimax.cn/account/query_balance', 'https://www.minimax.cn/v1/token_plan/remains']);
  assert.equal(result.kind, 'subscription');
  assert.equal(result.windows.length, 2);
});

test('an M Plan key without an active plan falls back to the wallet', async () => {
  const urls = [];
  const result = await withFetch(async (url) => {
    urls.push(String(url));
    return String(url).includes('/account/query_balance')
      ? jsonResponse({
          base_resp: { status_code: 0 }, available_amount: '74.85', cash_balance: '74.85',
          voucher_balance: '0.00', credit_balance: '0.00', owed_amount: '0.00',
        })
      : jsonResponse({ base_resp: { status_code: 2062, status_msg: 'no active token plan subscription' } });
  }, () => queryMiniMax(contextWithKey('sk-cp-synthetic', 'MINIMAX_API_KEY'), { minimaxApiKeyEnv: 'MINIMAX_API_KEY' }, 1000));
  assert.deepEqual(urls, ['https://www.minimax.cn/v1/token_plan/remains', 'https://api.minimax.cn/account/query_balance']);
  assert.equal(result.kind, 'balance');
  assert.equal(result.balances[0].totalBalance, '74.85');
});

test('queryMiniMax reports a missing key without making a request', async () => {
  let calls = 0;
  const result = await withFetch(async () => {
    calls++;
    return jsonResponse({});
  }, () => queryMiniMax(contextWithKey(undefined), {}, 1000));
  assert.equal(calls, 0);
  assert.equal(result.status, 'not-configured');
  assert.equal(result.error, 'no-api-key');
  assert.equal(result.keyConfigured, false);
});

for (const [label, response, expected] of [
  ['HTTP auth failure', jsonResponse({}, 401), 'unauthorized'],
  ['envelope auth failure', jsonResponse({ base_resp: { status_code: 1004 } }), 'unauthorized'],
  ['other envelope failure', jsonResponse({ base_resp: { status_code: 2062 } }), 'api-2062'],
  ['missing endpoint', jsonResponse({}, 404), 'http-404'],
]) {
  test(`queryMiniMax maps ${label}`, async () => {
    const result = await withFetch(async () => response, () => queryMiniMax(
      contextWithKey('synthetic-key'), {}, 1000,
    ));
    assert.equal(result.status, 'error');
    assert.equal(result.error, expected);
    assert.equal(result.keyConfigured, true);
    assert.deepEqual(result.balances, []);
  });
}

test('queryMiniMax maps transport failures', async () => {
  const result = await withFetch(async () => { throw new TypeError('synthetic offline'); }, () => queryMiniMax(
    contextWithKey('synthetic-key'), {}, 1000,
  ));
  assert.equal(result.status, 'error');
  assert.equal(result.error, 'network');
});

test('summarizeResult includes the MiniMax balance without any credential', () => {
  const text = summarizeResult({ providers: { minimax: {
    status: 'ok',
    balances: [{ currency: 'CNY', totalBalance: '96.46', toppedUpBalance: '90.00', grantedBalance: '6.46' }],
  } } });
  assert.equal(text, 'MiniMax: CNY 96.46（充值 90.00 / 赠金 6.46）');
  assert(!text.includes('synthetic-key'));
});

test('Typert schemas accept MiniMax filters and both result shapes', () => {
  const invocation = TYPERT.invocations[0];
  assert.deepEqual(invocation.parameters[0].codec.create().parse(['minimax']), ['minimax']);
  const subscription = (keyConfigured = true) => ({
    kind: 'subscription', status: 'skipped', keyConfigured, error: null, plan: null, windows: [],
  });
  const balance = {
    kind: 'balance', status: 'skipped', keyConfigured: false, error: null, available: null, balances: [],
  };
  const others = {
    codex: { kind: 'subscription', status: 'skipped', error: null, plan: null, windows: [] },
    kimi: subscription(),
    glm: subscription(),
    deepseek: balance,
    ai302: balance,
    opencodeGo: subscription(),
  };
  const wallet = invocation.result.create().parse({
    fetchedAt: '',
    providers: {
      ...others,
      minimax: {
        ...balance,
        status: 'ok',
        keyConfigured: true,
        balances: [{
          currency: 'CNY', totalBalance: '96.46', grantedBalance: '0.00', toppedUpBalance: '96.46', remainingAmount: 96.46,
        }],
      },
    },
  });
  assert.equal(wallet.providers.minimax.balances[0].remainingAmount, 96.46);
  const plan = invocation.result.create().parse({
    fetchedAt: '',
    providers: {
      ...others,
      minimax: {
        kind: 'subscription', status: 'ok', keyConfigured: true, error: null, plan: null,
        windows: [{ name: '5h', usedPercent: 10, remainingPercent: 90, resetsAt: null, limitWindowSeconds: 18000 }],
      },
    },
  });
  assert.equal(plan.providers.minimax.windows[0].remainingPercent, 90);
});
