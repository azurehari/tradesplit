# Portfolio Order Splitter

A Node.js / TypeScript REST API that converts a weighted USD model portfolio into BUY or SELL order plans. It returns per-stock allocations, fractional share quantities, an execution timestamp, and in-memory order history.

## Run

Requires Node.js 22 or newer and npm.

```sh
npm ci
npm run check
npm start
```

`check` verifies formatting, type-checks application and tests, compiles the application, and runs all tests. The server defaults to `http://127.0.0.1:3000`. For development use `npm run dev`. Production start requires `npm run build` first. Stop with Ctrl+C; all history is lost when the process exits.

Configuration is read from environment variables:

| Variable               | Default     | Allowed values                                 |
| ---------------------- | ----------- | ---------------------------------------------- |
| `PORT`                 | `3000`      | Integer 1–65535                                |
| `HOST`                 | `127.0.0.1` | Listen interface; use `0.0.0.0` in a container |
| `SHARE_DECIMAL_PLACES` | `3`         | Integer 0–7                                    |
| `MAX_ORDERS`           | `10000`     | Positive safe integer; maximum retained plans  |

`.env.example` is a template. `.env` files are not automatically loaded. Alternatively, after copying the template to `.env`, run `node --env-file=.env dist/server.js`.

PowerShell configuration example:

```powershell
$env:SHARE_DECIMAL_PLACES = '7'
npm start
```

## API

For interactive testing, import the collection and local environment from [`postman/`](postman/README.md). The collection contains 34 requests with automated assertions and saves order IDs for history checks.

| Method | Endpoint      | Result                                                        |
| ------ | ------------- | ------------------------------------------------------------- |
| POST   | `/orders`     | Create and record an order plan; 201 with a `Location` header |
| GET    | `/orders`     | Paginated history, newest insertion first                     |
| GET    | `/orders/:id` | Retrieve a saved plan by UUID                                 |
| GET    | `/health`     | Liveness response: `{"status":"ok"}`                          |

### Create an order

All financial inputs and outputs are **decimal strings**, avoiding binary floating-point conversion by clients. JSON numbers are rejected for amount, weight, and price. The request body must be JSON and at most 64 KiB. Unknown properties are rejected.

```json
{
  "type": "BUY",
  "amount": "100.00",
  "portfolio": [
    { "symbol": "AAPL", "weight": "60" },
    { "symbol": "TSLA", "weight": "40" }
  ]
}
```

Save this request as `examples/buy.json` (included), then run:

```sh
curl -i -X POST http://127.0.0.1:3000/orders -H "Content-Type: application/json" --data-binary @examples/buy.json
```

On Windows PowerShell, use `curl.exe` or:

```powershell
$order = Invoke-RestMethod -Method Post -Uri http://127.0.0.1:3000/orders -ContentType 'application/json' -Body (Get-Content examples/buy.json -Raw)
$order | ConvertTo-Json -Depth 10
Invoke-RestMethod "http://127.0.0.1:3000/orders/$($order.id)"
```

Example response (ID and timestamps vary):

```json
{
  "id": "12345678-1234-4234-8234-123456789abc",
  "type": "BUY",
  "status": "PLANNED",
  "currency": "USD",
  "amount": "100.00",
  "estimatedAmount": "100.00",
  "unallocatedAmount": "0.00",
  "shareDecimalPlaces": 3,
  "createdAt": "2026-12-29T10:00:00.000Z",
  "executeAt": "2026-12-29T10:00:00.000Z",
  "items": [
    {
      "symbol": "AAPL",
      "weight": "60",
      "price": "100.00",
      "priceSource": "DEFAULT",
      "allocatedAmount": "60.00",
      "quantity": "0.600",
      "estimatedAmount": "60.00",
      "unallocatedAmount": "0.00"
    },
    {
      "symbol": "TSLA",
      "weight": "40",
      "price": "100.00",
      "priceSource": "DEFAULT",
      "allocatedAmount": "40.00",
      "quantity": "0.400",
      "estimatedAmount": "40.00",
      "unallocatedAmount": "0.00"
    }
  ]
}
```

Request rules:

| Field       | Rules                                                                                                          |
| ----------- | -------------------------------------------------------------------------------------------------------------- |
| `type`      | Required; `BUY` or `SELL`, case sensitive                                                                      |
| `amount`    | Positive USD decimal string; at most 12 integer digits and 2 fractional digits                                 |
| `portfolio` | 1–100 stock entries                                                                                            |
| `symbol`    | Unique uppercase ticker, 1–15 characters; starts with a letter, then letters, digits, `.` or `-`               |
| `weight`    | Positive percentage decimal string; at most 4 fractional digits; all weights must sum to exactly 100           |
| `price`     | Optional positive USD decimal string with the same format as amount; overrides the $100 default for that stock |

Scientific notation, signs, whitespace, leading zeroes other than `0`, and fractional cents in input amounts/prices are rejected. There is no external ticker validation or market-price lookup.

To supply custom prices and create a SELL plan:

```sh
curl -i -X POST http://127.0.0.1:3000/orders -H "Content-Type: application/json" --data-binary @examples/sell.json
```

### History

```sh
curl "http://127.0.0.1:3000/orders?type=BUY&limit=20&offset=0"
curl http://127.0.0.1:3000/orders/12345678-1234-4234-8234-123456789abc
```

List response: `{"data":[...],"total":1,"offset":0,"limit":20}`. `total` counts matching records before pagination. Optional `type` filters BUY/SELL; default includes both. `limit` defaults to 20 and allows 1–100; `offset` defaults to 0 and allows 0–9999999. Unknown query parameters are rejected. An offset beyond the history returns an empty list. Order history includes every successfully created plan, including plans scheduled for the future. Stored prices, precision, calculations and timestamps are snapshots and are not recalculated on retrieval.

### Errors

Errors use `{"error":{"code":"INVALID_PORTFOLIO","message":"Portfolio weights must sum to exactly 100."}}`.

| Status | Meaning                                                                     |
| ------ | --------------------------------------------------------------------------- |
| 400    | Invalid body, portfolio, amount, price, ID format, query, or malformed JSON |
| 404    | Unknown route or well-formed order ID not found                             |
| 413    | Body exceeds 64 KiB                                                         |
| 415    | Unsupported content type                                                    |
| 500    | Unexpected server failure; details logged server-side                       |
| 503    | History capacity reached; existing history remains available                |

Failed requests do not create history records. Repeating a successful POST creates another plan; idempotency keys are outside this proof of concept.

## Calculation and scheduling rules

1. Validate the complete request before saving anything.
2. Multiply total cents by each percentage weight. Allocate the integer cents first, then distribute remaining cents to the largest fractional remainders; ties follow portfolio input order. Allocations sum exactly to the requested amount.
3. Divide each allocation by its supplied price or $100 fallback. Round share quantity **down** to the configured precision for both BUY and SELL, so the requested value is never exceeded.
4. Calculate `estimatedAmount = quantity × price`. Return the exact residual as `unallocatedAmount`, both per stock and in total. This can include sub-cent precision; it is a mathematical estimate, not broker settlement or a cash-ledger entry. Tiny allocations may produce zero shares; those lines remain in the plan for transparency.
5. Record the plan in memory and return it. No automatic execution, quote refresh, position checks, fees, taxes, currency conversion, or broker calls occur.

For example, $1 at a $3 stock price and 3-decimal precision yields `0.333` shares, estimated value `0.999`, and residual `0.001`. Residuals are not silently redistributed, since that would change the requested portfolio weights further. For SELL, the residual is the part of the requested sale value not represented by the planned shares; it is not cash being held.

Scheduling uses the brief's **weekday-only** model, in **UTC**. Monday–Friday requests can execute at `createdAt`; Saturday/Sunday requests receive the following Monday at 00:00 UTC. Holidays, exchange-specific hours, and daylight-saving calendars are deliberately excluded. `executeAt` expresses eligibility under this simplified model, not a guarantee of a live market fill. Supplied prices are a snapshot at plan creation, including weekend plans.

## Structure and dependencies

- `src/app.ts`: HTTP routes, request schemas, error responses, request timing, application factory.
- `src/domain.ts`: exact-decimal allocation and weekday scheduling, with no HTTP or storage dependencies.
- `src/store.ts`: bounded in-memory snapshot storage; one store per application instance.
- `src/server.ts`: environment configuration, startup and graceful shutdown.
- `test/`: calculation, scheduling, storage and HTTP integration tests using an injected clock.

Runtime dependencies: **Fastify** provides routing, JSON Schema validation and structured console logging; **decimal.js** provides base-10 arithmetic with an isolated 40-significant-digit context. Input bounds and quantity precision keep intermediate results within that precision. Development dependencies: **TypeScript**, **@types/node** (Node 22), **tsx**, and **Prettier**. Tests use Node's built-in test runner and Fastify's in-process HTTP injection; no database or external services are required. Exact resolved dependency versions are in `package-lock.json`.

Each completed request logs `method`, route template, `statusCode`, and numeric `responseTimeMs` to stdout. The duration is server-side request processing time, not client network latency. Bodies are not logged. History list work is linear in the configured bounded capacity; creating a plan sorts at most 100 stock entries.

## Verification and submission

Use `npm run format` to format source and documentation, or `npm run format:check` to check formatting without changing files.

```sh
npm run check
```

Tests cover the brief's example, SELL, supplied/default prices, deterministic cent allocation, exact conservation at numeric bounds across precision settings, residuals, weekend/year boundaries, invalid requests, pagination/filtering, restart isolation, immutable snapshots, capacity and concurrent creates. GitHub Actions runs the checks on Node 22 and 24.

See `ANSWERS.md` for design decisions and production improvements. Before submission, review that file so it accurately reflects your understanding and experience. Create a public repository in your own GitHub account and push this source, including the lockfile. Do not upload the confidential assessment PDF, environment files, local caches, or dependencies; they are not part of the implementation.
