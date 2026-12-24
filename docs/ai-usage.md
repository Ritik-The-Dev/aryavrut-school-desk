# Where AI was used

The brief asks that AI use be stated clearly. This is the honest breakdown for the trial assignment.

## Tooling

- **AI coding agent** (an LLM-based agent running in the editor/terminal, with shell, file editing and browser-automation tools) was used throughout as a pair-programmer.
- **No AI features are built into the product itself.** Aryavrut School Desk has no model calls, no external AI APIs and no generated content at runtime. The cover planner is a deterministic rule engine (`src/lib/cover/planner.ts`), and fee calculations are deterministic code (`src/lib/fees/ledger.ts`).

## What AI was used for

| Area | AI involvement |
| --- | --- |
| **Scope & model** | Discussed the brief, compared Assignment 2 options (A vs B), drafted the data model, fee waterfall, late-fee settlement rule, maker–checker reversal design and the cover-planner ranking/eligibility rules. Final choices were reviewed and adopted by me (Ritik). |
| **Implementation** | Drafted the Next.js App Router pages, API routes, PostgreSQL migration, domain logic (ledger, policy, planner), services and CSS design system. Code was reviewed, type-checked, and exercised in a real browser. |
| **Tests** | Drafted the 26 unit tests, 16 integration tests and 2 Playwright browser tests. All were run locally against PostgreSQL 17 and Chrome; failures found during runs (for example allocation ordering in a receipt) were fixed and re-run. |
| **Seed data** | Generated the synthetic school — 72 students, 30 teachers, timetable, payment history and prior cover plans — with deterministic code in `scripts/lib/seed-core.ts`. No real student, parent or staff data was used. |
| **QA** | Used browser automation for visual checks, responsive layout fixes, CSV export verification, and the end-to-end browser tests. |
| **Docs** | Drafted the README, the data-model/assumptions/questions note, and this note. |
| **Product note** | Summarised the public aryavrut.com pages and two competitors (Fedena, Teachmint) and drafted the two-page recommendation. Facts and figures were taken from the cited public pages on 24 December 2026; the analysis and recommendations are my own. |
| **Demo recording** | The screen recording is a scripted Playwright walkthrough of the running app with captions; it was not narrated live. |

## What was not delegated

- Choosing the product scope, what to build first, and what to leave out.
- Deciding how the fee rules should behave at ambiguous edges (late-fee clock, bounce charge timing, concession precedence, overpayment) — recorded in `docs/data-model-assumptions-questions.md`.
- Judging the product-note recommendations and the claims made about competitors.
- Final verification: `npm run lint`, `npm run test:unit`, `npm run test:integration`, `npm run test:e2e`, `npm run build`, and manual browser walkthrough of each flow.

## Verification performed

- **Static:** `npm run lint` (TypeScript) passes; `npm run build` succeeds.
- **Unit:** 26 tests pass (`npm run test:unit`).
- **Integration (real PostgreSQL):** 16 tests pass (`npm run test:integration`), including race-condition idempotency, role enforcement, append-only triggers and date-recomputed dues.
- **Browser:** 2 Playwright tests pass (`npm run test:e2e`) against Chrome and a running server.
- **Manual:** each page checked in the browser on a fresh seed; CSV downloaded and inspected; receipt print view checked.

## Caveats

- AI-generated code can carry subtle errors; the automated tests and the explicit assumptions list are the main mitigation. Anything not covered by a test is listed under "Unfinished / next" in the README.
- Competitor details in the product note are limited to what their public pages state as of 24 December 2026; pricing in this market changes and several vendors quote privately.
