import { randomUUID } from 'node:crypto';
import { Decimal } from 'decimal.js';

const D = Decimal.clone({ precision: 40, rounding: Decimal.ROUND_DOWN });
export class ApiError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}
export interface PortfolioItem {
  symbol: string;
  weight: string;
  price?: string;
}
export interface CreateOrder {
  type: 'BUY' | 'SELL';
  amount: string;
  portfolio: PortfolioItem[];
}
export interface OrderLine {
  symbol: string;
  weight: string;
  price: string;
  priceSource: 'PROVIDED' | 'DEFAULT';
  allocatedAmount: string;
  quantity: string;
  estimatedAmount: string;
  unallocatedAmount: string;
}
export interface Order {
  id: string;
  type: 'BUY' | 'SELL';
  status: 'PLANNED';
  currency: 'USD';
  amount: string;
  estimatedAmount: string;
  unallocatedAmount: string;
  shareDecimalPlaces: number;
  createdAt: string;
  executeAt: string;
  items: OrderLine[];
}
export function executionTime(now: Date): string {
  const result = new Date(now);
  const day = result.getUTCDay();
  if (day === 0 || day === 6) {
    result.setUTCDate(result.getUTCDate() + (day === 6 ? 2 : 1));
    result.setUTCHours(0, 0, 0, 0);
  }
  return result.toISOString();
}
export function planOrder(input: CreateOrder, precision: number, now: Date): Order {
  const symbols = new Set<string>();
  let totalWeight = new D(0);
  for (const item of input.portfolio) {
    if (symbols.has(item.symbol))
      throw new ApiError(400, 'INVALID_PORTFOLIO', 'Stock symbols must be unique.');
    symbols.add(item.symbol);
    totalWeight = totalWeight.plus(item.weight);
    if (new D(item.price ?? '100').lte(0))
      throw new ApiError(400, 'INVALID_PRICE', 'Stock prices must be positive.');
    if (new D(item.weight).lte(0))
      throw new ApiError(400, 'INVALID_PORTFOLIO', 'Weights must be positive.');
  }
  if (!totalWeight.eq(100))
    throw new ApiError(400, 'INVALID_PORTFOLIO', 'Portfolio weights must sum to exactly 100.');
  const amount = new D(input.amount);
  if (amount.lte(0)) throw new ApiError(400, 'INVALID_AMOUNT', 'Amount must be positive.');
  // Largest remainders conserve every cent; equal remainders follow input order.
  const totalCents = amount.times(100);
  const allocations = input.portfolio.map((item, index) => {
    const exact = totalCents.times(item.weight).div(100);
    return { item, index, cents: exact.floor(), remainder: exact.minus(exact.floor()) };
  });
  const missing = totalCents
    .minus(allocations.reduce((sum, a) => sum.plus(a.cents), new D(0)))
    .toNumber();
  const ranked = [...allocations].sort((a, b) => b.remainder.cmp(a.remainder) || a.index - b.index);
  for (let i = 0; i < missing; i++) ranked[i]!.cents = ranked[i]!.cents.plus(1);
  const items: OrderLine[] = allocations.map(({ item, cents }) => {
    const price = new D(item.price ?? '100');
    const allocated = cents.div(100);
    const quantity = allocated.div(price).toDecimalPlaces(precision, Decimal.ROUND_DOWN);
    const estimated = quantity.times(price);
    const remaining = allocated.minus(estimated);
    return {
      symbol: item.symbol,
      weight: new D(item.weight).toString(),
      price: price.toFixed(2),
      priceSource: item.price === undefined ? 'DEFAULT' : 'PROVIDED',
      allocatedAmount: allocated.toFixed(2),
      quantity: quantity.toFixed(precision),
      estimatedAmount: estimated.toFixed(Math.max(2, estimated.decimalPlaces())),
      unallocatedAmount: remaining.toFixed(Math.max(2, remaining.decimalPlaces())),
    };
  });
  const estimated = items.reduce((sum, item) => sum.plus(item.estimatedAmount), new D(0));
  const remaining = amount.minus(estimated);
  return {
    id: randomUUID(),
    type: input.type,
    status: 'PLANNED',
    currency: 'USD',
    amount: amount.toFixed(2),
    estimatedAmount: estimated.toFixed(Math.max(2, estimated.decimalPlaces())),
    unallocatedAmount: remaining.toFixed(Math.max(2, remaining.decimalPlaces())),
    shareDecimalPlaces: precision,
    createdAt: now.toISOString(),
    executeAt: executionTime(now),
    items,
  };
}
