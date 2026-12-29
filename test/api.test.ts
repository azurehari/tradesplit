import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/app.js';
const payload = {
  type: 'BUY',
  amount: '100',
  portfolio: [
    { symbol: 'AAPL', weight: '60' },
    { symbol: 'TSLA', weight: '40' },
  ],
};

test('create, retrieve, paginate and filter order history', async (t) => {
  const app = buildApp({ logger: false, now: () => new Date('2026-12-26T12:00:00Z') });
  t.after(() => app.close());
  const created = await app.inject({ method: 'POST', url: '/orders', payload });
  assert.equal(created.statusCode, 201);
  const order = created.json();
  assert.equal(order.executeAt, '2026-12-28T00:00:00.000Z');
  assert.equal(created.headers.location, `/orders/${order.id}`);
  assert.equal(order.status, 'PLANNED');
  assert.deepEqual((await app.inject({ url: created.headers.location as string })).json(), order);
  const sell = await app.inject({
    method: 'POST',
    url: '/orders',
    payload: { ...payload, type: 'SELL' },
  });
  const history = (await app.inject({ url: '/orders?limit=1' })).json();
  assert.equal(history.total, 2);
  assert.equal(history.data[0].id, sell.json().id);
  assert.equal((await app.inject({ url: '/orders?offset=1&limit=1' })).json().data[0].id, order.id);
  assert.equal((await app.inject({ url: '/orders?type=BUY' })).json().total, 1);
  assert.deepEqual((await app.inject({ url: '/orders?offset=10' })).json().data, []);
});

const invalid: [string, unknown][] = [
  ['numeric amount', { ...payload, amount: 100 }],
  ['zero amount', { ...payload, amount: '0' }],
  ['negative amount', { ...payload, amount: '-1' }],
  ['fractional cent', { ...payload, amount: '1.001' }],
  ['exponent', { ...payload, amount: '1e2' }],
  ['excessive amount', { ...payload, amount: '1000000000000' }],
  ['unknown field', { ...payload, user: 'someone' }],
  ['invalid side', { ...payload, type: 'HOLD' }],
  ['missing side', { amount: '100', portfolio: payload.portfolio }],
  ['empty portfolio', { ...payload, portfolio: [] }],
  ['wrong total', { ...payload, portfolio: [{ symbol: 'A', weight: '99' }] }],
  [
    'duplicate symbol',
    {
      ...payload,
      portfolio: [
        { symbol: 'A', weight: '50' },
        { symbol: 'A', weight: '50' },
      ],
    },
  ],
  ['zero price', { ...payload, portfolio: [{ symbol: 'A', weight: '100', price: '0' }] }],
  ['negative price', { ...payload, portfolio: [{ symbol: 'A', weight: '100', price: '-1' }] }],
  ['numeric price', { ...payload, portfolio: [{ symbol: 'A', weight: '100', price: 100 }] }],
  [
    'zero weight',
    {
      ...payload,
      portfolio: [
        { symbol: 'A', weight: '0' },
        { symbol: 'B', weight: '100' },
      ],
    },
  ],
  ['numeric weight', { ...payload, portfolio: [{ symbol: 'A', weight: 100 }] }],
  ['weight precision', { ...payload, portfolio: [{ symbol: 'A', weight: '100.00001' }] }],
  ['lowercase symbol', { ...payload, portfolio: [{ symbol: 'aapl', weight: '100' }] }],
  [
    'unknown stock field',
    { ...payload, portfolio: [{ symbol: 'A', weight: '100', currency: 'EUR' }] },
  ],
  [
    'too many stocks',
    {
      ...payload,
      portfolio: Array.from({ length: 101 }, (_, i) => ({ symbol: `A${i}`, weight: '1' })),
    },
  ],
];
test('invalid requests fail without entering history', async (t) => {
  const app = buildApp({ logger: false });
  t.after(() => app.close());
  for (const [name, body] of invalid) {
    const response = await app.inject({ method: 'POST', url: '/orders', payload: body as object });
    assert.equal(response.statusCode, 400, name);
    assert.equal(typeof response.json().error.code, 'string', name);
  }
  assert.equal((await app.inject({ url: '/orders' })).json().total, 0);
});
test('malformed JSON, oversized bodies, unsupported content and unknown routes', async (t) => {
  const app = buildApp({ logger: false });
  t.after(() => app.close());
  assert.equal(
    (
      await app.inject({
        method: 'POST',
        url: '/orders',
        payload: '{',
        headers: { 'content-type': 'application/json' },
      })
    ).statusCode,
    400,
  );
  assert.equal(
    (
      await app.inject({
        method: 'POST',
        url: '/orders',
        payload: 'x'.repeat(70_000),
        headers: { 'content-type': 'application/json' },
      })
    ).statusCode,
    413,
  );
  assert.equal(
    (
      await app.inject({
        method: 'POST',
        url: '/orders',
        payload: 'x',
        headers: { 'content-type': 'application/xml' },
      })
    ).statusCode,
    415,
  );
  assert.equal((await app.inject({ url: '/missing' })).statusCode, 404);
  assert.equal(
    (await app.inject({ url: '/orders/00000000-0000-4000-8000-000000000000' })).statusCode,
    404,
  );
  assert.equal((await app.inject({ url: '/orders/not-a-uuid' })).statusCode, 400);
});
test('history query bounds and unknown parameters are rejected', async (t) => {
  const app = buildApp({ logger: false });
  t.after(() => app.close());
  for (const query of [
    'limit=0',
    'limit=101',
    'limit=1.5',
    'offset=-1',
    'offset=abc',
    'type=HOLD',
    'extra=1',
    'limit=1&limit=2',
  ]) {
    assert.equal((await app.inject({ url: `/orders?${query}` })).statusCode, 400, query);
  }
});
test('new application starts with empty history', async (t) => {
  const first = buildApp({ logger: false });
  const second = buildApp({ logger: false });
  t.after(async () => {
    await first.close();
    await second.close();
  });
  await first.inject({ method: 'POST', url: '/orders', payload });
  assert.equal((await second.inject({ url: '/orders' })).json().total, 0);
});
test('capacity limit does not evict existing history', async (t) => {
  const app = buildApp({ logger: false, maxOrders: 1 });
  t.after(() => app.close());
  assert.equal((await app.inject({ method: 'POST', url: '/orders', payload })).statusCode, 201);
  const rejected = await app.inject({ method: 'POST', url: '/orders', payload });
  assert.equal(rejected.statusCode, 503);
  assert.equal(rejected.json().error.code, 'CAPACITY_REACHED');
  assert.equal((await app.inject({ url: '/orders' })).json().total, 1);
});
test('configured precision applies to API calculations', async (t) => {
  const app = buildApp({ logger: false, shareDecimalPlaces: 7 });
  t.after(() => app.close());
  const response = await app.inject({
    method: 'POST',
    url: '/orders',
    payload: { type: 'SELL', amount: '1', portfolio: [{ symbol: 'A', weight: '100', price: '3' }] },
  });
  assert.equal(response.json().items[0].quantity, '0.3333333');
});
test('concurrent requests produce distinct complete history records', async (t) => {
  const app = buildApp({ logger: false });
  t.after(() => app.close());
  const results = await Promise.all(
    Array.from({ length: 25 }, () => app.inject({ method: 'POST', url: '/orders', payload })),
  );
  assert(results.every((r) => r.statusCode === 201));
  assert.equal(new Set(results.map((r) => r.json().id)).size, 25);
  assert.equal((await app.inject({ url: '/orders' })).json().total, 25);
});
test('invalid internal configuration fails at startup', () => {
  for (const shareDecimalPlaces of [-1, 8, 1.5, NaN])
    assert.throws(() => buildApp({ shareDecimalPlaces }));
  for (const maxOrders of [0, -1, 1.5, Infinity]) assert.throws(() => buildApp({ maxOrders }));
});
