import type { Ledger } from './ledger';

export type PaymentMethod = 'CASH' | 'UPI' | 'CARD' | 'CHEQUE';
export type ReversalKind = 'REVERSAL' | 'BOUNCED';
export type ReversalRequestStatus = 'PENDING' | 'APPROVED' | 'REJECTED';

export interface Student {
  id: string;
  admissionNo: string;
  fullName: string;
  classLevel: number;
  section: string;
  parentName: string;
  parentPhone: string;
  siblingRank: number;
  isStaffChild: boolean;
  transportOptIn: boolean;
}

export interface StudentWithDues extends Student {
  totalOutstandingPaise: number;
  baseOutstandingPaise: number;
  lateOutstandingPaise: number;
  bounceOutstandingPaise: number;
  ledger: Ledger;
}

export interface StudentAccount {
  student: Student;
  ledger: Ledger;
  receipts: ReceiptSummary[];
  traces: FeeTrace[];
}

export interface ReceiptSummary {
  id: string;
  receiptNumber: string;
  amountPaise: number;
  method: PaymentMethod;
  reference: string | null;
  paidOn: string;
  receivedAt: string;
  receivedByName: string;
  status: 'POSTED' | 'REVERSED';
  reversalType: ReversalKind | null;
  pendingReversal: boolean;
}

export interface FeeTrace {
  chargeId: string;
  kind: 'TUITION' | 'TRANSPORT' | 'BOUNCE';
  quarter: number | null;
  description: string;
  amountPaise: number;
  paidPaise: number;
  outstandingPaise: number;
  appliedReceipts: { receiptId: string; receiptNumber: string; paidOn: string; amountPaise: number }[];
}

export interface AllocationView {
  component: 'TUITION' | 'TRANSPORT' | 'LATE_FEE' | 'BOUNCE_FEE';
  quarter: number | null;
  chargeId: string | null;
  amountPaise: number;
  label: string;
  detail: string | null;
}

export interface ReversalRequestView {
  id: string;
  paymentId: string;
  receiptNumber: string;
  kind: ReversalKind;
  reason: string;
  status: ReversalRequestStatus;
  requestedAt: string;
  requestedBy: { id: string; fullName: string };
  decidedAt: string | null;
  decidedBy: { id: string; fullName: string } | null;
  decisionNote: string | null;
  student: { id: string; fullName: string; admissionNo: string; classLevel: number; section: string };
  amountPaise: number;
  method: PaymentMethod;
  reference: string | null;
  paidOn: string;
}

export interface ReceiptView {
  id: string;
  receiptNumber: string;
  student: Student;
  amountPaise: number;
  method: PaymentMethod;
  reference: string | null;
  paidOn: string;
  receivedAt: string;
  receivedBy: { id: string; fullName: string };
  status: 'POSTED' | 'REVERSED';
  reversal: {
    id: string;
    type: ReversalKind;
    reason: string;
    approvedAt: string;
    approvedBy: { id: string; fullName: string };
    reissuedChargeReceiptId?: string | null;
  } | null;
  latestRequest: ReversalRequestView | null;
  allocations: AllocationView[];
  totalLateFeePaidPaise: number;
}
