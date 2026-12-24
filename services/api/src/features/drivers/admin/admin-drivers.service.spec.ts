import { ConflictException } from '@nestjs/common';
import type { ApprovalDecisionBody, DriverProfile } from '@taxi/shared';
import type { Env } from '../../../common/config/env.schema';
import type { DriversRepository } from '../drivers.repository';
import type { DriverLocationStore } from '../location/driver-location.store';
import type { VehiclesRepository } from '../vehicles.repository';
import type { VehiclesService } from '../vehicles.service';
import type {
  AdminDriversRepository,
  SetApprovalResult,
} from './admin-drivers.repository';
import { AdminDriversService } from './admin-drivers.service';

const CITY = 'riga';
const DRIVER_ID = '1a2b3c4d-5e6f-4a8b-9c0d-1e2f3a4b5c6d';
const ADMIN_ID = '9a2b3c4d-5e6f-4a8b-9c0d-1e2f3a4b5c6d';

function build(result: SetApprovalResult) {
  const markOffline = jest.fn(() => Promise.resolve());
  const setApproval = jest.fn(() => Promise.resolve(result));
  const profile: DriverProfile = {
    userId: DRIVER_ID,
    status: 'offline',
    approvalStatus: 'rejected',
    spokenLanguages: ['lv'],
    carrierId: null,
    balanceCents: 0,
    commissionPctOverride: null,
  };
  const service = new AdminDriversService(
    {
      setApproval,
      detailFields: () =>
        Promise.resolve({
          displayName: null,
          phone: '+37120000001',
          createdAt: new Date(),
        }),
      decisions: () => Promise.resolve([]),
    } as unknown as AdminDriversRepository,
    { find: () => Promise.resolve(profile) } as unknown as DriversRepository,
    {
      listForDriver: () => Promise.resolve([]),
    } as unknown as VehiclesRepository,
    {} as VehiclesService,
    { markOffline } as unknown as DriverLocationStore,
    { DEFAULT_CITY_ID: CITY } as Env,
  );
  return { service, markOffline, setApproval };
}

const SUSPEND: ApprovalDecisionBody = {
  decision: 'suspend',
  reasonCode: 'suspend_safety_concern',
  reasonText: null,
};
const REINSTATE: ApprovalDecisionBody = {
  decision: 'reinstate',
  reasonCode: 'reinstate_issue_resolved',
  reasonText: null,
};
const APPROVE: ApprovalDecisionBody = {
  decision: 'approve',
  reasonCode: 'approve_checks_passed',
  reasonText: null,
};

describe('AdminDriversService.setApproval (#20, #319)', () => {
  it('T12: a suspended result clears Redis presence once, passing the body through (expected)', async () => {
    const { service, markOffline, setApproval } = build({
      outcome: 'ok',
      previousStatus: 'online',
      previousApproval: 'approved',
      approval: 'suspended',
    });

    await service.setApproval(ADMIN_ID, DRIVER_ID, SUSPEND);

    // The service takes (actor, driver); the repository (driver, actor).
    expect(setApproval).toHaveBeenCalledWith(DRIVER_ID, ADMIN_ID, SUSPEND);
    expect(markOffline).toHaveBeenCalledTimes(1);
    expect(markOffline).toHaveBeenCalledWith(CITY, DRIVER_ID);
  });

  it('T12: a rejected result clears Redis presence too (expected)', async () => {
    const { service, markOffline } = build({
      outcome: 'ok',
      previousStatus: 'online',
      previousApproval: 'approved',
      approval: 'rejected',
    });

    await service.setApproval(ADMIN_ID, DRIVER_ID, {
      decision: 'reject',
      reasonCode: 'reject_safety_concern',
      reasonText: null,
    });

    expect(markOffline).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['approve', APPROVE, 'pending'],
    ['reinstate', REINSTATE, 'suspended'],
  ] as const)(
    'T12: an approved result after %s touches no presence — the result decides, not the decision (edge)',
    async (_name, body, previousApproval) => {
      const { service, markOffline } = build({
        outcome: 'ok',
        previousStatus: 'offline',
        previousApproval,
        approval: 'approved',
      });

      await service.setApproval(ADMIN_ID, DRIVER_ID, body);

      expect(markOffline).not.toHaveBeenCalled();
    },
  );

  it('T12: not_allowed is a 409 decision_not_allowed and leaves Redis alone (failure)', async () => {
    const { service, markOffline } = build({ outcome: 'not_allowed' });

    const attempt = service.setApproval(ADMIN_ID, DRIVER_ID, SUSPEND);
    await expect(attempt).rejects.toBeInstanceOf(ConflictException);
    await expect(attempt).rejects.toThrow('decision_not_allowed');
    expect(markOffline).not.toHaveBeenCalled();
  });

  it('refuses revoking an on-ride driver and leaves Redis alone (failure)', async () => {
    const { service, markOffline } = build({ outcome: 'on_ride' });

    const attempt = service.setApproval(ADMIN_ID, DRIVER_ID, SUSPEND);
    await expect(attempt).rejects.toBeInstanceOf(ConflictException);
    await expect(attempt).rejects.toThrow('driver_on_ride');
    // Postgres decides first: clearing Redis for an on-ride driver would
    // strand the ride's position feed.
    expect(markOffline).not.toHaveBeenCalled();
  });
});
