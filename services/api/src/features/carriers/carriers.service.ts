import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Carrier, CarrierCreate, CarrierUpdate } from '@taxi/shared';
import {
  CarriersRepository,
  isRegisterNumberConflict,
} from './carriers.repository';

/** Carrier records for the admin (#319). Every caller is `@Roles('admin')`. */
@Injectable()
export class CarriersService {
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
