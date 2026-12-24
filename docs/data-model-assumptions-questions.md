# Data model, assumptions and questions

**Prepared by:** Ritik Joshi · **Date:** 24 December 2026
**Re:** Aryavrut trial assignment — Fee Desk + Option A (Teacher Cover Planner)

The first section is the short reply intended for the first 24 hours (half a page). The sections after it are the fuller working notes behind it; they are also reflected in the README and the code.

---

## 1. First-24-hours reply (ready to send)

> **Subject: Trial assignment — scope, data model and questions before I build**
>
> Hi Aryavrut team,
>
> Here is my read of the assignment before the build, so any wrong assumption is cheap to fix now.
>
> **What I am building**
> - **Assignment 1 (Fee Desk):** an append-only fee ledger for one school (academic year 2026–27, Asia/Kolkata, amounts in paise). Balances, late fees and dues for any past date are *derived* from charges and posted receipts, never stored as a running number. Cashier records payments; only the principal approves reversals (enforced on the server). Receipts are never edited or deleted.
> - **Assignment 2 (Option A, Teacher Cover Planner):** a weekly timetable, a daily absence screen, and a greedy suggestion engine. A cover teacher must be free in that period and take at most 2 covers a day; ranking is same subject → teaches that class → fewest covers in the last 30 days, with a stated reason, an admin override and an explicit "unfilled" state.
>
> **Core tables**
> - People & setup: `students`, `users` (cashier/principal), `academic_years`, `teachers`, `classes`, `periods`.
> - Fees: `fee_charges` (tuition/transport/bounce) → `payment_allocations` ← `payments`; `reversal_requests` → `payment_reversals`.
> - Cover: `timetable_entries`, `cover_plans`, `cover_assignments`.
>
> **Assumptions I will build on unless told otherwise**
> 1. Quarters are invoiced from 1 Apr / 1 Jul / 1 Oct / 1 Jan and due on the 10th; on 24 Dec 2026, Q4 is not yet due.
> 2. Late fee is ₹50 per calendar day after the due date through the settlement date, capped at ₹1,000 per quarter; paying that quarter's tuition + transport stops the clock, and a bounced cheque reopens it.
> 3. Part payments are allocated oldest quarter first, fees before late fee, bounce charges last; overpayment is rejected (no unallocated credit).
> 4. Staff-child 50% beats sibling 10%; concessions apply to tuition only.
> 5. A bounced cheque adds a flat ₹500 charge effective on the principal's approval date; a plain correction adds nothing.
> 6. In the cover planner "last 30 days" means the 30 calendar days before the selected date; cover plans are for Monday–Friday.
>
> **Questions**
> 1. Should a payment received after a quarter's due date count as "on time" if it was paid before the 10th, or is the paid-on date always the settlement date?
> 2. Is there any case where a student may carry an advance/credit balance, or should overpayment always be refused?
> 3. Should the principal also be able to record payments, or is the cashier-only split strict?
> 4. For cover, is "last 30 days" calendar days or school days, and should a teacher who teaches that class *and* the same subject get one priority over the other?
> 5. Should a rejected reversal be reopenable by the cashier, and does a bounced cheque charge apply per cheque or per receipt?
>
> I'll start building on the assumptions above and adjust as answers come in.
>
> Thanks,
> Ritik

---

## 2. Data model (as implemented)

Schema: [`db/migrations/001_init.sql`](../db/migrations/001_init.sql). All primary keys are UUIDs; all money is `BIGINT` paise; all dates are `DATE` and all timestamps `TIMESTAMPTZ`.

### School setup and people

| Table | Key columns | Notes |
| --- | --- | --- |
| `academic_years` | `label` (`2026–27`), `start_date`, `end_date` | One active year seeded. Charges and receipts carry `academic_year_id` so multi-year rollover is possible later. |
| `students` | `admission_no` (unique), `full_name`, `class_level` 0–10 (0 = Nursery), `section`, parent name/phone, `sibling_rank`, `is_staff_child`, `transport_opt_in`, `active` | Class is a level int rather than a table so fee bands are trivial; sections are text (`A`/`B`). |
| `users` | `email` (unique, lowercased), `password_hash`, `password_salt`, `role` (`CASHIER` \| `PRINCIPAL`), `full_name`, `active` | Passwords hashed with scrypt. No plaintext anywhere. |
| `sessions` | `token_hash` (PK), `user_id`, `expires_at` | Server-side session; cookie holds a signed random token. Logout deletes the row. |

### Fee ledger (append-only)

| Table | Key columns | Notes |
| --- | --- | --- |
| `fee_charges` | `student_id`, `academic_year_id`, `kind` (`TUITION` \| `TRANSPORT` \| `BOUNCE`), `quarter` (1–4, null for bounce), `amount_paise`, `due_date`, `effective_date`, `description`, `source_reversal_id` (nullable, unique) | Generated on read? **No** — seeded/created once: at seed time for the year's tuition and transport charges, and at reversal-approval time for the ₹500 bounce charge. `effective_date` is the quarter start (or approval date for bounce). `CHECK` constraints enforce quarter/kind consistency. |
| `payments` | `receipt_number` (`R-000001…`, unique, from `receipt_number_seq`), `student_id`, `academic_year_id`, `amount_paise`, `method` (`CASH` \| `UPI` \| `CARD` \| `CHEQUE`), `reference`, `paid_on`, `received_by` → `users`, `received_at`, `idempotency_key`, `request_fingerprint`, `UNIQUE (received_by, idempotency_key)` | A receipt *is* a posted payment. `request_fingerprint` is a hash of student, amount, method and reference (not date) so a retry with the same key and payload replays, and a different payload conflicts (409). |
| `payment_allocations` | `payment_id`, `student_id`, `academic_year_id`, `quarter`, `component` (`TUITION` \| `TRANSPORT` \| `LATE_FEE` \| `BOUNCE_FEE`), `charge_id` (nullable for late fee), `amount_paise` | The exact split of a receipt. Late-fee allocations have no charge row because the late fee is derived; they exist to freeze which late fee was paid and keep the audit trail. |
| `reversal_requests` | `payment_id`, `kind` (`REVERSAL` \| `BOUNCED`), `reason` (≥ 5 chars), `status` (`PENDING` \| `APPROVED` \| `REJECTED`), `requested_by`, `requested_at`, `decided_by`, `decided_at`, `decision_note` | Maker side. Partial unique index `reversal_requests_one_pending` allows only one pending request per receipt. `CHECK` ties decided fields to non-pending status. |
| `payment_reversals` | `payment_id` (unique), `request_id` (unique), `reversal_type`, `reason`, `approved_by`, `approved_at` | Checker side. A receipt can be reversed at most once. Stores who/when/why. |

**Database-level invariants**

- Triggers `payments_append_only`, `payment_allocations_append_only`, `fee_charges_append_only`, `payment_reversals_append_only` raise an exception on any `UPDATE` or `DELETE`.
- `fee_charges_bounce_unique` ensures at most one ₹500 charge per approved reversal.
- Allocation `CHECK` ensures tuition/transport allocations always point to a charge and quarter; late-fee allocations have a quarter and no charge; bounce allocations point to a charge and have no quarter.

**How balances are derived (no stored balance)**

`computeLedger({ charges, postedPayments, asOf })` in [`src/lib/fees/ledger.ts`](../src/lib/fees/ledger.ts):

1. Keep charges with `effectiveDate <= asOf`. Keep payments with `paidOn <= asOf` that do **not** have an approved reversal (reversed receipts are excluded for every date).
2. For each quarter, sum posted allocations to its tuition and transport charges. The quarter's **settlement date** is the first payment date on which cumulative base allocations reach the quarter's effective base total (null if still unpaid).
3. Late fee assessed = `min(max(0, days(dueDate → (settlementDate ?? asOf))) × ₹50, ₹1,000)`; late fee paid = sum of posted `LATE_FEE` allocations for that quarter; outstanding = max(0, assessed − paid).
4. Bounce charges reduce by posted `BOUNCE_FEE` allocations.
5. Totals = sum of quarter base outstanding + late fee outstanding + bounce outstanding.

`planPayment(ledger, amountPaise)` then runs the same order as a waterfall against today's outstanding lines.

### Teacher cover planner

| Table | Key columns | Notes |
| --- | --- | --- |
| `teachers` | `employee_code` (unique), `full_name`, `primary_subject`, `subjects TEXT[]` | 30 seeded: 5 teachers for each of 6 subjects. Eligibility uses `subjects` (not only primary). |
| `classes` | `name` (`Class 1`…`Class 10`), `sort_order` | Sort order drives deterministic vacancy processing. |
| `periods` | `period_no` 1–7, `label`, `start_time`, `end_time` | Shared by all weekdays. |
| `timetable_entries` | `day_of_week` 1–5, `period_id`, `class_id`, `teacher_id`, `UNIQUE (day_of_week, period_id, class_id)` | The weekly timetable. A teacher double-booked in the same period is rejected by the service before the atomic replace. |
| `cover_plans` | `plan_date` (unique), `day_of_week`, `absent_teacher_ids UUID[]`, `created_by`, `created_at`, `summary JSONB` | One active plan per date; regenerating replaces it (the old plan and its assignments are deleted in the same transaction). |
| `cover_assignments` | `plan_id`, `period_id`, `class_id`, `absent_teacher_id`, `assigned_teacher_id` (nullable = unfilled), `reason`, `same_subject`, `teaches_class`, `prior_covers`, `daily_covers_after`, `is_override`, `overridden_by`, `overridden_at`, `UNIQUE (plan_id, period_id, class_id)` | One row per vacancy. Stores the reason and inputs to the ranking so the UI can explain every suggestion and overrides can be audited. |

---

## 3. Assumptions (with reasoning)

1. **Single school, single academic year, Asia/Kolkata.** The brief describes one school's fee desk. The schema keeps `academic_year_id` on ledger rows for later multi-year support, but no UI to switch years.
2. **Quarter invoicing.** Tuition and transport charges are raised per quarter effective on the quarter start date (1 Apr, 1 Jul, 1 Oct, 1 Jan). They are collectible from that date. On 24 Dec 2026 a Class 4 student has Q1–Q3 effective and Q4 scheduled (₹7,500 due 10 Jan 2027), so Q4 is shown but not counted in dues.
3. **Late-fee day count.** `days(dueDate → endDate)` in calendar days; the due date itself is day 0 (no late fee on 10 July). "Through the payment date" means a payment on 15 July is 5 days late (11–15 July). Cap is ₹1,000 per quarter (20 days × ₹50), so any delay of 20+ days reaches the cap.
4. **What stops the clock.** Only the quarter's **effective tuition + transport** stops the late-fee clock. Late fees are penalties, not fees; paying them does not accelerate or delay settlement. Once the quarter's base is settled, its late fee is frozen at the assessed amount forever (unless a base receipt is reversed, which reopens it).
5. **Concession order.** Staff child 50% is larger than second-child 10%, so staff child wins. Concessions are computed per quarter and rounded to the nearest paisa (no half-paise issues arise at these amounts: 10% of ₹9,000 = ₹900; 50% of ₹12,000 = ₹6,000, etc.).
6. **Transport is not concessional.** Transport ₹3,000 per quarter is charged only when opted in and is never discounted.
7. **Waterfall.** Oldest quarter first; within a quarter tuition before transport; then late fees oldest quarter first; then bounce charges oldest first. Rationale: a parent's rupee settles principal fees first, which stops the late-fee clock as early as possible; penalties are cleared after principal. Overpayment is refused because holding unallocated credit creates an accounting liability outside the brief's model.
8. **Bounce charge timing.** The ₹500 charge is attached to the approval event, effective that date. Looking at dues for a date before approval shows the receipt as never paid but no ₹500 charge yet; from approval onward both apply. This matches "state where the money went" and keeps history reproducible.
9. **Reversal semantics.** Reversed receipt rows remain for audit; the ledger ignores them on every date; allocations made to other receipts are unaffected because every receipt is re-planned at the time it was taken (we never rewrite history). If a later receipt had partially covered a quarter that a reversal reopens, the late-fee clock recomputes on the next read.
10. **Role split is strict.** Cashier: record payments, raise requests, view student ledgers. Principal: view dues/CSV, decide reversals, timetable and cover planner. Neither can do the other's actions, and the API enforces this independently of the UI.
11. **Idempotency.** The client generates a UUID per payment attempt (kept across retries, regenerated when amount/method/reference change). Server replay returns the original receipt, and conflicting reuse returns 409. Concurrent identical requests are serialized by a transaction advisory lock and the student row lock.
12. **Cover planner is a weekday planner.** Monday–Friday only; selecting a weekend returns 422. The UI date picker restricts to today ±60 days to keep seeded timetable/date reasoning sane; the server itself only rejects weekends and invalid dates.
13. **Greedy, deterministic assignment.** Vacancies are filled in `(period number, class sort order)` order; for each, eligible teachers are sorted by (same subject, teaches that class, prior covers in the last 30 days, full name, id). Earlier choices reduce later eligibility (daily cap, same-period other class), which is why the order is fixed and the result is deterministic no matter the order absences were ticked.
14. **Prior covers window.** Covers on dates `[date − 30 days, date)` from any saved plan; the current day's covers are tracked separately via the running daily count. Seeded cover plans for recent weekdays give the fairness input realistic values.
15. **Overrides are still constrained.** Admin override may pick any eligible teacher from the server-computed candidate list or leave the row unfilled; it cannot break being free, not absent, or the 2-cover daily cap. Overrides set `is_override`, `overridden_by`, `overridden_at` and replace the reason with "Override by …".
16. **Seed timetable.** 30 teachers (5 per subject), 10 classes, 7 periods, 5 weekdays = 350 slots; 300 are filled with a deterministic conflict-free pattern, leaving some free slots/periods. Only the principal edits it; saving a day replaces that day atomically and rejects double-booking (409) or an incomplete grid (422).
17. **Demo mode** is opt-in via `DEMO_MODE=true`, which exposes one-click sign-in as the synthetic cashier or principal. It is off by default in `.env.example` and must never be enabled on a real deployment.

---

## 4. Questions for the review call (and what I did meanwhile)

| # | Question | Default used in the build |
| --- | --- | --- |
| 1 | Is a payment counted from `paid_on` (cash received date) or from `received_at` (entry time)? E.g. cash taken on 9 July but entered on 11 July. | Use `paid_on` (the date entered on the receipt; defaults to today in IST). |
| 2 | Can a student carry an advance/credit, or should overpayment be refused? | Refuse overpayment (422 `EXCEEDS_DUES`); record only up to total dues. |
| 3 | May the principal also record payments at the counter? | No — strict split: principal gets 403 from `POST /api/payments`. |
| 4 | Is "last 30 days" calendar days or school days? And during seeding, how should prior covers be split? | Calendar days, half-open `[date−30, date)`; covers from recent weekdays seeded evenly. |
| 5 | Should a bounced cheque charge be ₹500 per bounced cheque or per receipt? | Per approved bounce reversal: one ₹500 charge per reversed receipt. |
| 6 | Is late fee charged on transport as well as tuition, and does partial payment of a quarter count proportionately? | Late fee is per quarter on the combined tuition+transport obligation; it stops only when that quarter's base is fully paid (no pro-rata reduction). |
| 7 | Should a rejected reversal be reopenable by the cashier? | Yes — a fresh request can be raised after rejection; the history keeps the rejection. |
| 8 | Real school branding, receipt series reset per year, or GST fields? | Synthetic single year, single series `R-000001…`, no GST fields. |
| 9 | For cover, can a teacher refuse a cover or be marked unavailable for a specific period (e.g. exam duty)? | Not modelled yet; eligibility is purely timetable + daily cap + absence. |
| 10 | Should the cover planner run for a full week or multi-day absence? | One date at a time; multi-day absence is listed under next steps. |
