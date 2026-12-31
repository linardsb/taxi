import {
  HttpException,
  InternalServerErrorException,
  Logger,
} from '@nestjs/common';
import { InvalidRideTransitionError, type RideStatus } from '@taxi/shared';
import type { Db } from '@taxi/db';
import { DrizzleQueryError } from 'drizzle-orm';
import { inspect } from 'node:util';
import type { RideNotificationsService } from '../notifications';
import type { RealtimeService } from '../realtime';
import { RideTransitionService, type DbTx } from './ride-transition.service';

const RIDE_ID = '3f2a1b0c-9d8e-4f7a-8b6c-5d4e3f2a1b0c';
const ORDER_ID = '11111111-2222-4333-8444-555555555555';
const RIDER_ID = '99999999-8888-4777-8666-555555555555';

const rideRow = (status: RideStatus) => ({
  id: RIDE_ID,
  orderId: ORDER_ID,
  status,
  riderId: RIDER_ID,
  driverId: null,
  geozoneId: null,
  createdAt: new Date('2026-08-05T10:00:00.000Z'),
});

/**
 * A fake Drizzle whose `update().set().where().returning()` chain returns
 * whatever `rows` is set to — which is how "the conditional UPDATE matched no
 * row" is expressed without a database.
 *
 * `touched` records that the DB was reached at all, so the illegal-transition
 * case can assert `assertTransition` fired BEFORE any query was built.
 */
function build(rows: unknown[] = [rideRow('offered')]) {
  const touched = jest.fn();
  // `insertRideEvent` (#316) reaches `tx.insert(rideEvents).values(…)`.
  const insertValues = jest.fn(() => Promise.resolve());

  const chain = {
    update: (...args: unknown[]) => {
      touched(...args);
      return chain;
    },
    set: () => chain,
    where: () => chain,
    returning: () => Promise.resolve(rows),
    insert: () => ({ values: insertValues }),
    transaction: (fn: (tx: DbTx) => Promise<unknown>) =>
      fn(chain as unknown as DbTx),
  };

  const emitToRide = jest.fn();
  const realtime = { emitToRide } as unknown as RealtimeService;

  const onStatus = jest.fn().mockResolvedValue(undefined);
  const notifications = { onStatus } as unknown as RideNotificationsService;

  const service = new RideTransitionService(
    chain as unknown as Db,
    realtime,
    notifications,
  );

  return {
    service,
    emitToRide,
    touched,
    onStatus,
    insertValues,
    tx: chain as unknown as DbTx,
  };
}

const ACTOR = { kind: 'driver', id: RIDER_ID } as const;

describe('RideTransitionService', () => {
  afterEach(() => jest.restoreAllMocks());

  it('appends one status event with the actor on a matched UPDATE (expected, #316)', async () => {
    const { service, insertValues, tx } = build([rideRow('accepted')]);

    await service.transitionInTx(tx, RIDE_ID, 'offered', 'accepted', ACTOR);

    expect(insertValues).toHaveBeenCalledTimes(1);
    expect(insertValues).toHaveBeenCalledWith(
      expect.objectContaining({
        rideId: RIDE_ID,
        kind: 'status',
        fromStatus: 'offered',
        toStatus: 'accepted',
        actorKind: 'driver',
        actorId: RIDER_ID,
      }),
    );
  });

  it('writes no event when the UPDATE matched no row — a lost race (edge, #316)', async () => {
    const { service, insertValues, tx } = build([]);

    await service.transitionInTx(tx, RIDE_ID, 'offered', 'accepted', ACTOR);

    expect(insertValues).not.toHaveBeenCalled();
  });

  it('keeps the reason text out of the log and the error when the event insert fails (failure, #322)', async () => {
    const text = 'riepa, zvaniet 26123456';
    const error = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    const { service, insertValues, tx } = build([rideRow('requested')]);
    const pg = Object.assign(new Error('value too long'), { code: '22001' });
    const queryError = new DrizzleQueryError('insert …', [text], pg);
    // The premise: drizzle's own message carries the params.
    expect(queryError.message).toContain(text);
    insertValues.mockRejectedValue(queryError);

    const thrown: unknown = await service
      .transitionInTx(tx, RIDE_ID, 'offered', 'requested', {
        ...ACTOR,
        reasonCode: 'decline_other',
        reasonText: text,
      })
      .catch((e: unknown) => e);

    expect(thrown).toBeInstanceOf(InternalServerErrorException);
    expect((thrown as HttpException).cause).toBeUndefined();
    expect(inspect(thrown)).not.toContain(text);
    expect(error).toHaveBeenCalledTimes(1);
    expect(error).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'ride.transition.event_write_failed',
        rideId: RIDE_ID,
        reason: 'query_failed:22001',
      }),
    );
    expect(inspect(error.mock.calls, { depth: null })).not.toContain(text);
  });

  it('updates and emits ride:status with the previous status (expected)', async () => {
    const { service, emitToRide } = build([rideRow('accepted')]);

    const ride = await service.transition(
      RIDE_ID,
      'offered',
      'accepted',
      ACTOR,
    );

    expect(ride?.status).toBe('accepted');
    expect(emitToRide).toHaveBeenCalledTimes(1);
    const [rideId, event, payload] = emitToRide.mock.calls[0] as [
      string,
      string,
      { status: string; previousStatus: string; orderId: string; at: string },
    ];
    expect(rideId).toBe(RIDE_ID);
    expect(event).toBe('ride:status');
    expect(payload.status).toBe('accepted');
    expect(payload.previousStatus).toBe('offered');
    // The emit needs `orderId`, which RETURNING * supplies — never a second read.
    expect(payload.orderId).toBe(ORDER_ID);
  });

  it("carries a driver's reason and a no-driver reason to the ride room and the push, never a dispatcher's other code (expected + edge, #326)", () => {
    const { service, emitToRide, onStatus } = build();
    const byDriver = rideRow('cancelled_by_driver');
    const byDispatcher = rideRow('cancelled_by_dispatcher');
    const bySystem = rideRow('cancelled_by_system');

    service.emitStatus(byDriver, 'accepted', null, 'driver_vehicle_problem');
    service.emitStatus(byDispatcher, 'accepted', null, 'dispatcher_other');
    service.emitStatus(
      byDispatcher,
      'requested',
      null,
      'dispatcher_no_driver_available',
    );
    service.emitStatus(bySystem, 'requested', null, 'system_no_driver_found');

    expect(
      emitToRide.mock.calls.map(
        ([, , payload]: [string, string, { cancelReasonCode: unknown }]) =>
          payload.cancelReasonCode,
      ),
    ).toEqual([
      'driver_vehicle_problem',
      null,
      'dispatcher_no_driver_available',
      'system_no_driver_found',
    ]);
    expect(onStatus.mock.calls).toEqual([
      [byDriver, 'accepted', 'driver_vehicle_problem'],
      [byDispatcher, 'accepted', null],
      [byDispatcher, 'requested', 'dispatcher_no_driver_available'],
      [bySystem, 'requested', 'system_no_driver_found'],
    ]);
  });

  it('returns undefined and emits nothing when no row matched (edge)', async () => {
    const { service, emitToRide } = build([]);

    // The caller lost the race: someone else already moved this ride.
    await expect(
      service.transition(RIDE_ID, 'offered', 'accepted', ACTOR),
    ).resolves.toBeUndefined();
    expect(emitToRide).not.toHaveBeenCalled();
  });

  it('rejects an illegal transition before touching the database (failure)', async () => {
    const { service, touched, emitToRide, tx } = build();

    // `requested → accepted` is absent from ALLOWED_TRANSITIONS; force-assign
    // exists in the shape it does precisely because of this.
    await expect(
      service.transitionInTx(tx, RIDE_ID, 'requested', 'accepted', ACTOR),
    ).rejects.toBeInstanceOf(InvalidRideTransitionError);
    expect(touched).not.toHaveBeenCalled();
    expect(emitToRide).not.toHaveBeenCalled();
  });

  /**
   * The split's own guarantee. This is what stops a later refactor from quietly
   * folding the emit back into the write half and reintroducing the
   * mid-transaction-emit bug: a `ride:assigned` that reaches the driver's phone
   * and is then rolled back is worse than the 409 it replaced.
   */
  it('emits nothing on a SUCCESSFUL transitionInTx (the no-emit-in-transaction rule)', async () => {
    const { service, emitToRide, tx } = build([rideRow('offered')]);

    const ride = await service.transitionInTx(
      tx,
      RIDE_ID,
      'requested',
      'offered',
      ACTOR,
    );

    expect(ride?.status).toBe('offered');
    expect(emitToRide).not.toHaveBeenCalled();
  });
});
