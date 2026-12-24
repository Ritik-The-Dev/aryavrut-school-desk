-- Aryavrut School Desk — initial schema
-- Money is stored as integer paise. Calendar dates are DATE (school-local, Asia/Kolkata).

CREATE TABLE IF NOT EXISTS schema_migrations (
  filename TEXT PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT NOT NULL,
  full_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('CASHIER', 'PRINCIPAL')),
  password_hash TEXT NOT NULL,
  active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX users_email_lower_unique ON users (lower(email));

CREATE TABLE academic_years (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  label TEXT NOT NULL UNIQUE,
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  is_current BOOLEAN NOT NULL DEFAULT false,
  CHECK (end_date > start_date)
);

CREATE TABLE students (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  admission_no TEXT NOT NULL UNIQUE,
  full_name TEXT NOT NULL,
  class_level SMALLINT NOT NULL CHECK (class_level BETWEEN 0 AND 10),
  section TEXT NOT NULL DEFAULT 'A',
  parent_name TEXT NOT NULL,
  parent_phone TEXT NOT NULL,
  -- 1 = first child, 2 = second child, 3 = third child, ...
  sibling_rank SMALLINT NOT NULL DEFAULT 1 CHECK (sibling_rank >= 1),
  is_staff_child BOOLEAN NOT NULL DEFAULT false,
  transport_opt_in BOOLEAN NOT NULL DEFAULT true,
  active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (class_level, section, full_name)
);
CREATE INDEX students_name_search_idx ON students (lower(full_name));
CREATE INDEX students_class_idx ON students (class_level, section, full_name);

-- Append-only charge ledger. Base charges exist per quarter; bounce charges are
-- created only when a bounced-cheque reversal is approved.
CREATE TABLE fee_charges (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id UUID NOT NULL REFERENCES students(id),
  academic_year_id UUID NOT NULL REFERENCES academic_years(id),
  quarter SMALLINT CHECK (quarter BETWEEN 1 AND 4),
  kind TEXT NOT NULL CHECK (kind IN ('TUITION', 'TRANSPORT', 'BOUNCE')),
  amount_paise BIGINT NOT NULL CHECK (amount_paise > 0),
  due_date DATE NOT NULL,
  effective_date DATE NOT NULL,
  description TEXT NOT NULL,
  source_reversal_id UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (
    (kind IN ('TUITION', 'TRANSPORT') AND quarter IS NOT NULL)
    OR (kind = 'BOUNCE' AND quarter IS NULL)
  )
);
CREATE UNIQUE INDEX fee_charges_base_unique
  ON fee_charges (student_id, academic_year_id, quarter, kind)
  WHERE quarter IS NOT NULL;
CREATE UNIQUE INDEX fee_charges_bounce_unique
  ON fee_charges (source_reversal_id)
  WHERE source_reversal_id IS NOT NULL;
CREATE INDEX fee_charges_student_idx ON fee_charges (student_id, effective_date);

CREATE SEQUENCE receipt_number_seq START WITH 1 INCREMENT BY 1;

-- A receipt is a posted payment. Rows are append-only: a correction is a
-- payment_reversals row, never an UPDATE or DELETE here.
CREATE TABLE payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  receipt_number TEXT NOT NULL UNIQUE
    DEFAULT ('R-' || lpad(nextval('receipt_number_seq')::text, 6, '0')),
  student_id UUID NOT NULL REFERENCES students(id),
  academic_year_id UUID NOT NULL REFERENCES academic_years(id),
  amount_paise BIGINT NOT NULL CHECK (amount_paise > 0),
  method TEXT NOT NULL CHECK (method IN ('CASH', 'UPI', 'CARD', 'CHEQUE')),
  reference TEXT,
  paid_on DATE NOT NULL,
  received_by UUID NOT NULL REFERENCES users(id),
  received_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  idempotency_key TEXT NOT NULL,
  request_fingerprint TEXT NOT NULL,
  UNIQUE (received_by, idempotency_key)
);
CREATE INDEX payments_student_idx ON payments (student_id, paid_on);
CREATE INDEX payments_paid_on_idx ON payments (paid_on);

CREATE TABLE payment_allocations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_id UUID NOT NULL REFERENCES payments(id),
  student_id UUID NOT NULL REFERENCES students(id),
  academic_year_id UUID NOT NULL REFERENCES academic_years(id),
  quarter SMALLINT CHECK (quarter BETWEEN 1 AND 4),
  component TEXT NOT NULL CHECK (component IN ('TUITION', 'TRANSPORT', 'LATE_FEE', 'BOUNCE_FEE')),
  charge_id UUID REFERENCES fee_charges(id),
  amount_paise BIGINT NOT NULL CHECK (amount_paise > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (
    (component IN ('TUITION', 'TRANSPORT') AND charge_id IS NOT NULL AND quarter IS NOT NULL)
    OR (component = 'LATE_FEE' AND charge_id IS NULL AND quarter IS NOT NULL)
    OR (component = 'BOUNCE_FEE' AND charge_id IS NOT NULL AND quarter IS NULL)
  )
);
CREATE INDEX payment_allocations_payment_idx ON payment_allocations (payment_id);
CREATE INDEX payment_allocations_student_idx ON payment_allocations (student_id);
CREATE INDEX payment_allocations_charge_idx ON payment_allocations (charge_id);

-- Maker-checker reversal workflow. Cashier requests; only the principal decides.
CREATE TABLE reversal_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_id UUID NOT NULL REFERENCES payments(id),
  kind TEXT NOT NULL CHECK (kind IN ('REVERSAL', 'BOUNCED')),
  reason TEXT NOT NULL CHECK (char_length(trim(reason)) >= 5),
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED')),
  requested_by UUID NOT NULL REFERENCES users(id),
  requested_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  decided_by UUID REFERENCES users(id),
  decided_at TIMESTAMPTZ,
  decision_note TEXT,
  CHECK (
    (status = 'PENDING' AND decided_by IS NULL AND decided_at IS NULL)
    OR (status IN ('APPROVED', 'REJECTED') AND decided_by IS NOT NULL AND decided_at IS NOT NULL)
  )
);
CREATE UNIQUE INDEX reversal_requests_one_pending
  ON reversal_requests (payment_id) WHERE status = 'PENDING';
CREATE INDEX reversal_requests_status_idx ON reversal_requests (status, requested_at);

-- Append-only reversal / credit memo. Unique payment_id means a receipt can be
-- reversed at most once.
CREATE TABLE payment_reversals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_id UUID NOT NULL UNIQUE REFERENCES payments(id),
  request_id UUID NOT NULL UNIQUE REFERENCES reversal_requests(id),
  reversal_type TEXT NOT NULL CHECK (reversal_type IN ('REVERSAL', 'BOUNCED')),
  reason TEXT NOT NULL,
  approved_by UUID NOT NULL REFERENCES users(id),
  approved_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'payments_append_only') THEN
    CREATE FUNCTION forbid_ledger_mutation() RETURNS trigger AS $fn$
    BEGIN
      RAISE EXCEPTION 'Ledger rows are append-only. Create a principal-approved reversal instead.';
    END;
    $fn$ LANGUAGE plpgsql;
    CREATE TRIGGER payments_append_only BEFORE UPDATE OR DELETE ON payments
      FOR EACH ROW EXECUTE FUNCTION forbid_ledger_mutation();
    CREATE TRIGGER payment_allocations_append_only BEFORE UPDATE OR DELETE ON payment_allocations
      FOR EACH ROW EXECUTE FUNCTION forbid_ledger_mutation();
    CREATE TRIGGER fee_charges_append_only BEFORE UPDATE OR DELETE ON fee_charges
      FOR EACH ROW EXECUTE FUNCTION forbid_ledger_mutation();
    CREATE TRIGGER payment_reversals_append_only BEFORE UPDATE OR DELETE ON payment_reversals
      FOR EACH ROW EXECUTE FUNCTION forbid_ledger_mutation();
  END IF;
END $$;

-- Bounce charges reference the reversal that created them. Added after both
-- tables exist to keep the migration readable.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fee_charges_source_reversal_fk') THEN
    ALTER TABLE fee_charges
      ADD CONSTRAINT fee_charges_source_reversal_fk
      FOREIGN KEY (source_reversal_id) REFERENCES payment_reversals(id);
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- Teacher cover planner (Assignment 2, Option A)
-- ---------------------------------------------------------------------------

CREATE TABLE teachers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_code TEXT NOT NULL UNIQUE,
  full_name TEXT NOT NULL,
  primary_subject TEXT NOT NULL,
  subjects TEXT[] NOT NULL,
  active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE school_classes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL UNIQUE,
  class_level SMALLINT NOT NULL UNIQUE CHECK (class_level BETWEEN 1 AND 10),
  sort_order SMALLINT NOT NULL
);

CREATE TABLE periods (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  period_no SMALLINT NOT NULL UNIQUE CHECK (period_no BETWEEN 1 AND 12),
  label TEXT NOT NULL,
  start_time TIME NOT NULL,
  end_time TIME NOT NULL,
  CHECK (end_time > start_time)
);

CREATE TABLE timetable_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  day_of_week SMALLINT NOT NULL CHECK (day_of_week BETWEEN 1 AND 5),
  period_id UUID NOT NULL REFERENCES periods(id) ON DELETE CASCADE,
  class_id UUID NOT NULL REFERENCES school_classes(id) ON DELETE CASCADE,
  teacher_id UUID NOT NULL REFERENCES teachers(id) ON DELETE CASCADE,
  subject TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (day_of_week, period_id, class_id),
  UNIQUE (day_of_week, period_id, teacher_id)
);
CREATE INDEX timetable_teacher_idx ON timetable_entries (teacher_id, day_of_week, period_id);
CREATE INDEX timetable_class_idx ON timetable_entries (class_id, day_of_week, period_id);

CREATE TABLE cover_plans (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_date DATE NOT NULL UNIQUE,
  created_by UUID NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE cover_plan_absences (
  plan_id UUID NOT NULL REFERENCES cover_plans(id) ON DELETE CASCADE,
  teacher_id UUID NOT NULL REFERENCES teachers(id),
  PRIMARY KEY (plan_id, teacher_id)
);

CREATE TABLE cover_assignments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id UUID NOT NULL REFERENCES cover_plans(id) ON DELETE CASCADE,
  period_id UUID NOT NULL REFERENCES periods(id),
  class_id UUID NOT NULL REFERENCES school_classes(id),
  subject TEXT NOT NULL,
  absent_teacher_id UUID NOT NULL REFERENCES teachers(id),
  assigned_teacher_id UUID REFERENCES teachers(id),
  reason TEXT NOT NULL,
  same_subject BOOLEAN NOT NULL DEFAULT false,
  teaches_class BOOLEAN NOT NULL DEFAULT false,
  prior_covers INTEGER NOT NULL DEFAULT 0 CHECK (prior_covers >= 0),
  is_override BOOLEAN NOT NULL DEFAULT false,
  overridden_by UUID REFERENCES users(id),
  overridden_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (plan_id, period_id, class_id)
);
CREATE INDEX cover_assignments_plan_idx ON cover_assignments (plan_id);
CREATE INDEX cover_assignments_assigned_idx ON cover_assignments (assigned_teacher_id);
CREATE INDEX cover_assignments_absence_idx ON cover_assignments (absent_teacher_id);
