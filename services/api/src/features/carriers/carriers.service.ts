import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import type {
  ApprovalDecisionBody,
  Carrier,
  CarrierCreate,
  CarrierUpdate,
} from '@taxi/shared';
import { isUnknownActor } from '../approval-decisions';
import {
  CarriersRepository,
  isRegisterNumberConflict,
} from './carriers.repository';

/** Carrier records for the admin (#319). Every caller is `@Roles('admin')`. */
@Injectable()
export class CarriersService {
  private readonly logger = new Logger(CarriersService.name);

  constructor(private readonly carriers: CarriersRepository) {}

  create(input: CarrierCreate): Promise<Carrier> {
    return this.refuseTakenNumber(() => this.carriers.create(input));
  }

  list(): Promise<Carrier[]> {
    return this.carriers.list();
  }

  async detail(id: string): Promise<Carrier> {
    const carrier = await this.carriers.find(id);
    if (!carrier) throw new NotFoundException('carrier_not_found');
    return carrier;
  }

  async update(id: string, patch: CarrierUpdate): Promise<Carrier> {
    const carrier = await this.refuseTakenNumber(() =>
      this.carriers.update(id, patch),
    );
    if (!carrier) throw new NotFoundException('carrier_not_found');
    return carrier;
  }

  /** A move `ALLOWED_DECISIONS` does not list, a repeat included, is a 409 and records nothing. */
  async decide(
    actorId: string,
    id: string,
    body: ApprovalDecisionBody,
  ): Promise<Carrier> {
    const result = await this.carriers
      .decide(id, actorId, body)
      .catch((err: unknown) => {
        // A signed token naming no user. Unmapped, Nest's error log would
        // print the failed insert's parameters, the note among them.
        if (isUnknownActor(err))
          throw new UnauthorizedException('invalid_token');
        throw err;
      });
    if (result.outcome === 'not_found')
      throw new NotFoundException('carrier_not_found');
    if (result.outcome === 'not_allowed')
      throw new ConflictException('decision_not_allowed');
    // The note (`reasonText`) is never logged.
    this.logger.log({
      event: 'carrier.approval.status_changed',
      carrierId: id,
      actorId,
      decision: body.decision,
      reasonCode: body.reasonCode,
      from: result.from,
      to: result.carrier.status,
      at: new Date().toISOString(),
    });
    return result.carrier;
  }

  /**
   * A duplicate register number is a 409, not a 500. A carrier can never be
   * deleted, so a duplicate let through could never be undone.
   */
  private async refuseTakenNumber<T>(write: () => Promise<T>): Promise<T> {
    try {
      return await write();
    } catch (err) {
      if (isRegisterNumberConflict(err))
        throw new ConflictException('register_number_taken');
      throw err;
    }
  }
}
