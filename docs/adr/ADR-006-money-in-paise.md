# ADR-006: Storing Monetary Amounts in Integer Paise (`BIGINT`)

- **Status:** Accepted
- **Date:** 2026-12-23
- **Deciders:** Expense Service Owners (Tasks B-09, B-10, B-12)

## Context

CircleUp's `expense-service` (Node.js + Express + PostgreSQL) calculates `EQUAL`, `AMOUNT`, and `PERCENT` splits, validates exact participant sums, persists ledger rows in `expenses`, `expense_splits`, and `settlements`, and computes simplified group debt balances and gRPC summaries (`expense.proto`).

Using IEEE-754 floating-point numbers (`Number` in JavaScript, `DOUBLE PRECISION`/`REAL` in PostgreSQL) for decimal currency causes binary representation drift (e.g., `0.1 + 0.2 === 0.30000000000000004`, or ₹100 split 3 ways becoming `33.33 * 3 = 99.99` and losing ₹0.01 per split).

## Decision

Represent, store, split, and aggregate **all INR monetary amounts internally and in persistence/gRPC contracts as signed/non-negative 64-bit integer minor units (paise, where `100` paise = ₹`1.00`)**:

1. **PostgreSQL Storage (`services/expense-service/migrations/V1__init.sql`)**:
   - Store all currency values in `BIGINT` minor-unit columns (`expenses.amount_cents`, `expense_splits.share_cents`, `settlements.amount_cents`, `rules.max_expense_amount_cents`) paired with `currency CHAR(3) NOT NULL DEFAULT 'INR'` and SQL `CHECK` constraints (`> 0` or `>= 0`).
2. **gRPC Contract (`proto/src/main/proto/expense.proto`)**:
   - Exchange rule limits and ledger aggregates strictly in `int64` minor units (`max_expense_amount_cents`, `net_balance_cents`, `total_expenses_cents`) so Java and Node.js consumers never serialize float money values across service boundaries.
3. **Deterministic Split & Conversion Boundary (`services/expense-service/src/expenses/splitEngine.js`)**:
   - Parse REST decimal inputs (validated up to 2 decimal places via `/^\d+(?:\.\d{1,2})?$/`) directly by string splitting (`parseRupeesToUnits`) into exact integer hundredths (`paise`) — never multiplying floats by `100`.
   - For `EQUAL`, `PERCENT` and `SHARES` splits, use integer floor division (`Math.floor`) and distribute any remaining individual paise deterministically (first-N / largest-remainder allocation) so `sum(participant.units) === totalUnits` is an exact mathematical invariant.
   - Convert minor units back to rupees (`toRupees` / `formatRupees`) only at the JSON presentation boundary.

## Alternatives Considered

- **`NUMERIC(19, 2)` in PostgreSQL + string decimal libraries in Node.js:** Avoids float drift in SQL, but still requires custom big-decimal math in JavaScript (`Number` loses precision on arithmetic) and complex string marshalling across gRPC. Integer paise maps directly to native PostgreSQL `BIGINT` and gRPC `int64`.
- **`DOUBLE PRECISION` / IEEE-754 floats:** Unacceptable rounding bugs in split validation (`Participant amounts must sum to ...`) and long-lived balance ledgers.

## Consequences

### Positive
- Zero floating-point precision loss across split math, sum equality checks, balance aggregation, and debt simplification.
- Simple, deterministic remainder distribution guarantees every split balances to the exact paisa.
- Compact, fast `BIGINT` arithmetic in PostgreSQL indexes and `int64` Proto3 serialization.

### Negative & Mitigations
- Integer column names end in `*_cents` (matching the initial B-09 SQL/proto convention) even though the default currency is `INR` (`paise`, `100` minor units per rupee). Documented clearly in `services/expense-service/README.md`, `V1__init.sql`, and this ADR.
- Adding a future currency with ≠2 decimal places (e.g., 0-decimal JPY or 3-decimal KWD) would require scaling by currency exponent; currently constrained cleanly to 2-decimal `INR` at the API boundary.
