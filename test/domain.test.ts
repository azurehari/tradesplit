import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Decimal as DecimalBase } from 'decimal.js';
import { executionTime, planOrder, type CreateOrder } from '../src/domain.js';
import { OrderStore } from '../src/store.js';
const Decimal = DecimalBase.clone({ precision: 40 });

const now = new Date('2026-12-29T10:00:00.000Z');
const input: CreateOrder = {
  type: 'BUY',
  amount: '100',
  portfolio: [
    { symbol: 'AAPL', weight: '60' },
    { symbol: 'TSLA', weight: '40' },
  ],
};
test('splits the assessment example with default prices', () => {
  const order = planOrder(input, 3, now);
  assert.deepEqual(
    order.items.map((i) => [i.allocatedAmount, i.quantity, i.priceSource]),
    [
      ['60.00', '0.600', 'DEFAULT'],
      ['40.00', '0.400', 'DEFAULT'],
    ],
  );
  assert.equal(order.unallocatedAmount, '0.00');
  assert.equal(order.executeAt, now.toISOString());
});
test('provided prices override the fallback independently per stock', () => {
  const order = planOrder(
    {
      ...input,
      portfolio: [
        { symbol: 'AAPL', weight: '60', price: '200' },
        { symbol: 'TSLA', weight: '40' },
      ],
    },
    3,
    now,
  );
  assert.equal(order.items[0]!.quantity, '0.300');
  assert.equal(order.items[0]!.priceSource, 'PROVIDED');
  assert.equal(order.items[1]!.price, '100.00');
});
test('allocates remaining cents deterministically without changing the total', () => {
  const order = planOrder(
    {
      ...input,
      amount: '0.01',
      portfolio: [
        { symbol: 'A', weight: '50' },
        { symbol: 'B', weight: '50' },
      ],
    },
    3,
    now,
  );
  assert.deepEqual(
    order.items.map((i) => i.allocatedAmount),
    ['0.01', '0.00'],
  );
  assert.equal(order.unallocatedAmount, '0.01');
});
test('largest fractional remainder gets the extra cent', () => {
  const order = planOrder(
    {
      ...input,
      amount: '0.02',
      portfolio: [
        { symbol: 'A', weight: '33.3333' },
        { symbol: 'B', weight: '33.3333' },
        { symbol: 'C', weight: '33.3334' },
      ],
    },
    3,
    now,
  );
  assert.deepEqual(
    order.items.map((i) => i.allocatedAmount),
    ['0.01', '0.00', '0.01'],
  );
});
test('quantity truncation reports exact residual and supports seven decimals', () => {
  const request: CreateOrder = {
    type: 'SELL',
    amount: '1',
    portfolio: [{ symbol: 'A', weight: '100', price: '3' }],
  };
  const three = planOrder(request, 3, now);
  assert.equal(three.items[0]!.quantity, '0.333');
  assert.equal(three.estimatedAmount, '0.999');
  assert.equal(three.unallocatedAmount, '0.001');
  const seven = planOrder(request, 7, now);
  assert.equal(seven.items[0]!.quantity, '0.3333333');
  assert.equal(seven.unallocatedAmount, '0.0000001');
  assert.equal(seven.type, 'SELL');
  assert.equal(planOrder(request, 0, now).items[0]!.quantity, '0');
});
test('exact decimal conservation across amounts, prices and all supported precisions', () => {
  for (const amount of ['0.01', '0.29', '100.01', '999999999999.99']) {
    for (let precision = 0; precision <= 7; precision++) {
      const order = planOrder(
        {
          type: 'BUY',
          amount,
          portfolio: [
            { symbol: 'A', weight: '33.3333', price: '0.01' },
            { symbol: 'B', weight: '66.6667', price: '999999999999.99' },
          ],
        },
        precision,
        now,
      );
      const allocated = order.items.reduce((sum, i) => sum.plus(i.allocatedAmount), new Decimal(0));
      assert(allocated.eq(amount));
      assert(new Decimal(order.estimatedAmount).plus(order.unallocatedAmount).eq(amount));
      for (const item of order.items) {
        assert(new Decimal(item.quantity).times(item.price).eq(item.estimatedAmount));
        assert(new Decimal(item.estimatedAmount).lte(item.allocatedAmount));
        assert(new Decimal(item.unallocatedAmount).gte(0));
      }
    }
  }
});
for (const [date, expected] of [
  ['2026-12-25T23:59:59Z', '2026-12-25T23:59:59.000Z'],
  ['2026-12-26T09:00:00Z', '2026-12-28T00:00:00.000Z'],
  ['2026-12-27T23:59:59Z', '2026-12-28T00:00:00.000Z'],
  ['2026-12-28T00:00:00Z', '2026-12-28T00:00:00.000Z'],
  ['2022-12-31T12:00:00Z', '2023-01-02T00:00:00.000Z'],
] as const) {
  test(`weekday scheduling: ${date}`, () => {
    const dateObject = new Date(date);
    assert.equal(executionTime(dateObject), expected);
    assert.equal(dateObject.toISOString(), new Date(date).toISOString());
  });
}
test('store snapshots cannot be changed by callers', () => {
  const store = new OrderStore(2);
  const order = planOrder(input, 3, now);
  store.add(order);
  order.items[0]!.quantity = '999';
  const firstRead = store.get(order.id);
  assert.equal(firstRead.items[0]!.quantity, '0.600');
  firstRead.items[0]!.quantity = '888';
  const list = store.list(0, 20);
  list.data[0]!.items[0]!.quantity = '777';
  assert.equal(store.get(order.id).items[0]!.quantity, '0.600');
});
