import { describe, expect, it } from 'vitest';
import {
  APPROVAL_DECISIONS,
  APPROVAL_REASONS,
  APPROVAL_REASON_CODES,
  approvalMove,
  isApprovalReasonFor,
  STATUS_DECISIONS,
} from '../src/approval';
import type { CarrierStatus } from '../src/enums';
import { RIDE_REASON_CODES } from '../src/reasons';
import { approvalDecisionBodySchema } from '../src/schemas/reasons';

/**
 * #319's move list, written out by hand from the item's rules — never derived
 * from `ALLOWED_DECISIONS`, or the test would agree with any table.
 */
const MOVES: [
  CarrierStatus,
  (typeof STATUS_DECISIONS)[number],
  string | null,
][] = [
  ['pending', 'approve', 'active'],
  ['pending', 'reject', 'rejected'],
  ['pending', 'suspend', null],
  ['pending', 'reinstate', null],
  ['active', 'approve', null],
  ['active', 'reject', 'rejected'],
  ['active', 'suspend', 'suspended'],
  ['active', 'reinstate', null],
  ['suspended', 'approve', null],
  ['suspended', 'reject', 'rejected'],
  ['suspended', 'suspend', null],
  ['suspended', 'reinstate', 'active'],
  ['rejected', 'approve', 'active'],
  ['rejected', 'reject', null],
  ['rejected', 'suspend', null],
  ['rejected', 'reinstate', null],
];

/** The 19 codes per decision, from the item's rules. */
const EXPECTED_REASONS = {
  approve: [
    'approve_checks_passed',
    'approve_decision_reviewed',
    'approve_other',
  ],
  reject: [
    'reject_documents_missing',
    'reject_documents_invalid',
    'reject_requirements_not_met',
    'reject_safety_concern',
    'reject_other',
  ],
  suspend: [
    'suspend_documents_expired',
    'suspend_requirements_not_met',
    'suspend_safety_concern',
    'suspend_complaint_under_review',
    'suspend_own_request',
    'suspend_other',
  ],
  reinstate: [
    'reinstate_issue_resolved',
    'reinstate_decision_reviewed',
    'reinstate_own_request',
    'reinstate_other',
  ],
  review_requested: ['review_requested_by_subject'],
};

describe('approvalMove (#319)', () => {
  it('the table covers every status × status-decision pair: 16, 7 allowed (expected)', () => {
    expect(MOVES).toHaveLength(16);
    expect(MOVES.filter(([, , to]) => to !== null)).toHaveLength(7);
    expect(new Set(MOVES.map(([f, d]) => `${f}:${d}`)).size).toBe(16);
    expect([...STATUS_DECISIONS].sort()).toEqual(
      ['approve', 'reinstate', 'reject', 'suspend'].sort(),
    );
  });

  it.each(MOVES)('%s + %s → %s', (from, decision, to) => {
    expect(approvalMove(from, decision)).toBe(to);
  });

  it('repeating the current decision is refused (edge)', () => {
    expect(approvalMove('active', 'approve')).toBeNull();
    expect(approvalMove('suspended', 'suspend')).toBeNull();
    expect(approvalMove('rejected', 'reject')).toBeNull();
  });
});

describe('approval reason codes (#319)', () => {
  it('the decisions are exactly the five the item names (expected)', () => {
    expect([...APPROVAL_DECISIONS].sort()).toEqual(
      ['approve', 'reject', 'reinstate', 'review_requested', 'suspend'].sort(),
    );
  });

  it('each decision carries exactly its codes (expected)', () => {
    expect(APPROVAL_REASONS).toEqual(EXPECTED_REASONS);
  });

  it('APPROVAL_REASON_CODES is the flattened map: 19 codes, no duplicates (expected)', () => {
    const flat = Object.values(APPROVAL_REASONS).flat();
    expect(APPROVAL_REASON_CODES).toHaveLength(19);
    expect(new Set(APPROVAL_REASON_CODES).size).toBe(19);
    expect([...APPROVAL_REASON_CODES].sort()).toEqual([...flat].sort());
    expect(flat).toHaveLength(19);
  });

  it("every code starts with its decision's name and `_` — the DB check relies on it (edge)", () => {
    for (const d of APPROVAL_DECISIONS) {
      for (const code of APPROVAL_REASONS[d]) {
        expect(code.startsWith(`${d}_`), `${code} under ${d}`).toBe(true);
      }
    }
  });

  it('a code belongs to exactly one decision (edge)', () => {
    for (const code of APPROVAL_REASON_CODES) {
      const owners = APPROVAL_DECISIONS.filter((d) =>
        isApprovalReasonFor(d, code),
      );
      expect(owners, code).toHaveLength(1);
    }
  });

  it('no approval code is a ride reason code (failure)', () => {
    const ride = new Set<string>(RIDE_REASON_CODES);
    for (const code of APPROVAL_REASON_CODES) {
      expect(ride.has(code), code).toBe(false);
    }
  });
});

describe('approvalDecisionBodySchema (#319)', () => {
  it('a decision with its code and a trimmed note passes (expected)', () => {
    expect(
      approvalDecisionBodySchema.parse({
        decision: 'approve',
        reasonCode: 'approve_checks_passed',
        reasonText: '  dokumenti kārtībā  ',
      }),
    ).toEqual({
      decision: 'approve',
      reasonCode: 'approve_checks_passed',
      reasonText: 'dokumenti kārtībā',
    });
  });

  it('the note is optional; 280 characters is the limit (edge)', () => {
    expect(
      approvalDecisionBodySchema.parse({
        decision: 'suspend',
        reasonCode: 'suspend_safety_concern',
      }).reasonText,
    ).toBeNull();
    expect(
      approvalDecisionBodySchema.safeParse({
        decision: 'suspend',
        reasonCode: 'suspend_safety_concern',
        reasonText: 'x'.repeat(280),
      }).success,
    ).toBe(true);
    expect(
      approvalDecisionBodySchema.safeParse({
        decision: 'suspend',
        reasonCode: 'suspend_safety_concern',
        reasonText: 'x'.repeat(281),
      }).success,
    ).toBe(false);
  });

  it.each(['approve', 'reject', 'suspend', 'reinstate'] as const)(
    'every %s_other code needs a note (failure)',
    (decision) => {
      const r = approvalDecisionBodySchema.safeParse({
        decision,
        reasonCode: `${decision}_other`,
      });
      expect(r.success).toBe(false);
      expect(r.error?.issues[0]?.path).toEqual(['reasonText']);
      expect(r.error?.issues[0]?.message).toBe('reason_text_required');
    },
  );

  it('a code from another decision is refused (failure)', () => {
    const r = approvalDecisionBodySchema.safeParse({
      decision: 'approve',
      reasonCode: 'reject_other',
      reasonText: 'note',
    });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.path).toEqual(['reasonCode']);
    expect(r.error?.issues[0]?.message).toBe('reason_code_not_allowed');
  });

  it('review_requested may not be sent (failure)', () => {
    expect(
      approvalDecisionBodySchema.safeParse({
        decision: 'review_requested',
        reasonCode: 'review_requested_by_subject',
      }).success,
    ).toBe(false);
  });

  it('a missing reason code is refused (failure)', () => {
    expect(
      approvalDecisionBodySchema.safeParse({ decision: 'approve' }).success,
    ).toBe(false);
  });
});
