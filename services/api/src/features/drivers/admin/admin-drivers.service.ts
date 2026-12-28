import {
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import {
  vehicleApprovalStatus,
  type AdminDriverDetail,
  type AdminDriverSummary,
  type AdminDriverUpdate,
  type AdminPendingVehicle,
  type AdminVehicle,
  type AdminVehicleUpdate,
  type ApprovalDecisionBody,
  type DriverApprovalStatus,
  type Vehicle,
} from '@taxi/shared';
import { APP_ENV, type Env } from '../../../common/config/env.schema';
import { isUnknownActor } from '../../approval-decisions';
import { APPROVAL_REFUSAL } from '../driver-eligibility';
import { DriversRepository } from '../drivers.repository';
import {
  DRIVER_LOCATION_STORE,
  type DriverLocationStore,
} from '../location/driver-location.store';
import { isPlateConflict, VehiclesRepository } from '../vehicles.repository';
import { VehiclesService } from '../vehicles.service';
import {
  AdminDriversRepository,
  isUnknownCarrier,
} from './admin-drivers.repository';

/** Driver review and CRUD for the admin panel (#20). Every caller is `@Roles('admin')`. */
@Injectable()
export class AdminDriversService {
  private readonly logger = new Logger(AdminDriversService.name);

  constructor(
    private readonly admin: AdminDriversRepository,
    private readonly drivers: DriversRepository,
    private readonly vehicles: VehiclesRepository,
    private readonly vehiclesService: VehiclesService,
    @Inject(DRIVER_LOCATION_STORE)
    private readonly locations: DriverLocationStore,
    @Inject(APP_ENV) private readonly env: Env,
  ) {}

  list(approval?: DriverApprovalStatus): Promise<AdminDriverSummary[]> {
    return this.admin.list(approval);
  }

  /** The cars waiting for an admin's decision (#391). */
  pendingVehicles(): Promise<AdminPendingVehicle[]> {
    return this.admin.pendingVehicles();
  }

  async detail(userId: string): Promise<AdminDriverDetail> {
    const [profile, fields, vehicles, decisions] = await Promise.all([
      this.drivers.find(userId),
      this.admin.detailFields(userId),
      this.vehicles.listForDriver(userId),
      this.admin.decisions({ kind: 'driver', id: userId }),
    ]);
    if (!profile || !fields) throw new NotFoundException('driver_not_found');
    return {
      userId,
      ...fields,
      approvalStatus: profile.approvalStatus,
      status: profile.status,
      profile,
      vehicles: await Promise.all(vehicles.map((v) => this.withDecisions(v))),
      decisions,
    };
  }

  private async withDecisions(vehicle: Vehicle): Promise<AdminVehicle> {
    const subject = { kind: 'vehicle', id: vehicle.id } as const;
    return { ...vehicle, decisions: await this.admin.decisions(subject) };
  }

  async update(
    userId: string,
    patch: AdminDriverUpdate,
  ): Promise<AdminDriverDetail> {
    let found: boolean;
    try {
      found = await this.admin.update(userId, patch);
    } catch (err) {
      if (isUnknownCarrier(err))
        throw new NotFoundException('carrier_not_found');
      throw err;
    }
    if (!found) throw new NotFoundException('driver_not_found');
    return this.detail(userId);
  }

  /**
   * Postgres FIRST, then Redis — the opposite of `setPresence`'s offline
   * branch. The locked transaction is what decides whether the driver is on a
   * ride; clearing Redis before it would strand an `on_ride` driver's position
   * feed (the case `markOfflineByServer` repairs). A failure between the two
   * leaves a Redis member whose row says offline and not approved, which
   * `candidate-filter` rejects on both counts — still undispatchable.
   *
   * Not `markOfflineByServer`: that stamps the "you've gone offline, come
   * back" nudge, the wrong push for a suspended or rejected driver.
   *
   * A move `ALLOWED_DECISIONS` does not list, a repeat included, is a 409 and
   * records nothing. Every branch below reads the move's RESULT, not the
   * decision: approve and reinstate both lead to `approved`, and both are
   * refused with a 409 naming the missing or expired item unless the driver
   * is licensed (`APPROVAL_REFUSAL`, #319), again recording nothing.
   */
  async setApproval(
    actorId: string,
    userId: string,
    body: ApprovalDecisionBody,
  ): Promise<AdminDriverDetail> {
    const result = await this.admin
      .setApproval(userId, actorId, body)
      .catch((err: unknown) => {
        // A signed token naming no user: an authentication failure, so a 401
        // and not a 500.
        if (isUnknownActor(err))
          throw new UnauthorizedException('invalid_token');
        throw err;
      });
    if (result.outcome === 'not_found')
      throw new NotFoundException('driver_not_found');
    if (result.outcome === 'not_allowed')
      throw new ConflictException('decision_not_allowed');
    if (result.outcome === 'on_ride')
      throw new ConflictException('driver_on_ride');
    if (result.outcome === 'not_eligible')
      throw new ConflictException(APPROVAL_REFUSAL[result.item]);

    const approved = result.approval === 'approved';
    // Idempotent, and also drops a stale member for an already-offline row.
    if (!approved)
      await this.locations.markOffline(this.env.DEFAULT_CITY_ID, userId);

    // The note (`reasonText`) is never logged.
    this.logger.log({
      event: 'driver.approval.status_changed',
      driverId: userId,
      actorId,
      decision: body.decision,
      reasonCode: body.reasonCode,
      from: result.previousApproval,
      to: result.approval,
      forcedOffline: !approved && result.previousStatus === 'online',
      at: new Date().toISOString(),
    });
    return this.detail(userId);
  }

  async updateVehicle(
    vehicleId: string,
    patch: AdminVehicleUpdate,
  ): Promise<AdminVehicle> {
    let updated: Vehicle | undefined;
    try {
      updated = await this.admin.updateVehicle(vehicleId, patch);
    } catch (err) {
      if (isPlateConflict(err)) throw new ConflictException('plate_taken');
      if (isUnknownCarrier(err))
        throw new NotFoundException('carrier_not_found');
      throw err;
    }
    if (!updated) {
      // The car is there, so what did not match is the card's plate.
      if (await this.admin.vehicleOwner(vehicleId))
        throw new ConflictException('plate_changed');
      throw new NotFoundException('vehicle_not_found');
    }
    return this.withDecisions(updated);
  }

  /**
   * Approves or rejects a car (#323). A move `vehicleDecisionsFrom` does not
   * list, a repeat, suspend and reinstate included, is a 409 and records
   * nothing. The driver's status and presence are left alone:
   * `licensedVehicle` reads the decision wherever a car has to count.
   */
  async setVehicleApproval(
    actorId: string,
    vehicleId: string,
    body: ApprovalDecisionBody,
  ): Promise<AdminVehicle> {
    const result = await this.admin
      .setVehicleApproval(vehicleId, actorId, body)
      .catch((err: unknown) => {
        // A signed token naming no user: a 401, as in `setApproval`.
        if (isUnknownActor(err))
          throw new UnauthorizedException('invalid_token');
        throw err;
      });
    if (result.outcome === 'not_found')
      throw new NotFoundException('vehicle_not_found');
    if (result.outcome === 'not_allowed')
      throw new ConflictException('decision_not_allowed');
    // The note (`reasonText`) is never logged.
    this.logger.log({
      event: 'driver.vehicle.approval_changed',
      vehicleId,
      driverId: result.vehicle.driverId,
      actorId,
      decision: body.decision,
      reasonCode: body.reasonCode,
      from: result.from,
      to: vehicleApprovalStatus(body.decision),
      at: new Date().toISOString(),
    });
    return this.withDecisions(result.vehicle);
  }

  /** Delegates to the driver's own retire, so its on-ride refusal and last-car-goes-offline rule are reused. */
  async retireVehicle(vehicleId: string): Promise<void> {
    const ownerId = await this.admin.vehicleOwner(vehicleId);
    if (!ownerId) throw new NotFoundException('vehicle_not_found');
    await this.vehiclesService.retire(ownerId, vehicleId);
  }
}
