## What was your approach to tackling this project?

I separated the task into request validation, financial calculations, execution scheduling, and history storage. The HTTP layer uses Fastify with strict JSON schemas. Calculation and scheduling functions are independent of the server, and the clock is injectable for deterministic tests. A separate in-memory store keeps snapshots rather than mutable references.

The main correctness concern was preserving the requested amount while allowing fractional shares. Financial fields use decimal strings and decimal.js rather than JavaScript floating-point arithmetic. I allocate whole cents using largest remainders, then truncate quantities to the configured precision. The response distinguishes allocated budgets from estimated share value and explicitly reports residuals. This makes any effect of precision visible to the caller.

The implementation uses a small number of dependencies and does not introduce a database, background worker, or brokerage integration beyond the requested proof of concept. Tests exercise both pure calculations and complete HTTP requests, including failure paths. Build and type-check commands verify that the submitted TypeScript compiles.

## What assumptions did you make?

- All requests use USD. BUY and SELL both accept a positive monetary target; type determines direction. Holdings and available cash are not known, so neither is verified.
- Weights are positive percentages totaling exactly 100, with up to four decimal places. Symbols are unique and uppercase; the API does not validate whether a ticker actually exists.
- Amounts and prices have at most two decimal places and twelve integer digits. Financial fields are decimal strings. The portfolio contains 1–100 stocks.
- A stock's optional supplied price replaces the $100 fallback independently. It is a plan-time snapshot, not a guaranteed execution quote.
- Share precision is an internal startup setting, between 0 and 7. Quantities are rounded down for both order types. Any unused target value is reported; zero-quantity lines are retained.
- Cent allocation follows largest remainders, with input order breaking ties. Estimated values and residuals can have sub-cent precision; actual broker settlement is outside scope.
- Markets are executable for the entire UTC weekday. Weekend plans become eligible Monday at 00:00 UTC. Exchange hours, holidays and daylight-saving changes are omitted because only weekdays were specified.
- Orders are plans with status PLANNED. Creating a plan records it in history immediately, even if execution eligibility is in the future. This API does not execute trades or change status automatically.
- History is global to this standalone process, newest insertion first, with optional type filtering and pagination. It is not scoped to users because identity is outside the brief.
- Every POST creates a distinct plan. There is no idempotency or duplicate-request suppression.
- History is bounded by MAX_ORDERS to prevent unlimited process memory growth. At capacity, new plans are rejected with 503 rather than evicting existing records. Restarting clears history as required.

## What challenges did you face when creating your solution?

The most important design challenge was reconciling three requirements: exact monetary allocation, configurable fractional-share precision, and faithful portfolio weighting. Simply rounding each allocation or each share quantity independently can overshoot the requested amount or hide a shortfall. The chosen approach conserves cents first, truncates quantities second, and reports the remaining value explicitly. Tests verify these invariants across very small and large values and all supported precision settings.


## What would change for a fully functional production environment?

The assessment intentionally clears data on restart. A production service would instead need durable transactional storage, schema migrations, backups, recovery procedures and defined retention. Order submission would need idempotency keys, atomic state transitions and an outbox/queue to prevent inconsistent broker submissions across retries and process failures.

Authentication and authorization would identify partners and users and isolate access to each account's orders. TLS, restricted network access, managed secrets, request throttling, account-level quotas, audit trails and redaction policies would protect access and sensitive data. Security review, dependency maintenance and automated scanning would be part of delivery.

A broker integration would require positions and buying-power checks, supported-symbol and fractional-share rules, compliance checks, quote timestamps and staleness limits, a real exchange holiday/session calendar, fees and settlement rules. Execution workers would revalidate prices and availability, handle partial fills and cancellations, reconcile broker state, and preserve audit evidence. Retry policies must distinguish retryable failures from requests whose submission outcome is unknown.

Operational controls would include metrics and tracing, latency/error dashboards, alerting, readiness checks, load testing, resource limits, service-level objectives and deployment rollback. Durable history would use indexed queries and cursor pagination rather than scanning process memory. Performance figures would be established under representative loads rather than inferred from unit tests.

## How and where were LLMs used, and how did they help?

AI assistance helped produce and validate a complete first implementation.
