import {
  Body,
  ConflictException,
  Controller,
  Get,
  NotFoundException,
  Post,
  Query,
  StreamableFile,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  carrierDriverCreateSchema,
  carrierTripExportQuerySchema,
  carrierTripListQuerySchema,
  carrierVehicleCreateSchema,
  type Carrier,
  type CarrierDriver,
  type CarrierDriverCreate,
  type CarrierLicenceList,
  type CarrierTripExportQuery,
  type CarrierTripFilter,
  type CarrierTripListQuery,
  type CarrierTripPage,
  type CarrierVehicle,
  type CarrierVehicleCreate,
} from '@taxi/shared';
import { ZodValidationPipe } from '../../../common/zod-validation.pipe';
import { TripsRepository, type CarrierTripScope } from '../../trips';
import { CarrierPortalRepository } from './carrier-portal.repository';
import {
  CarrierScoped,
  CurrentCarrier,
  type CarrierScope,
} from './carrier-scope';
import { tripsCsv } from './trips-csv';

/**
 * The one place a carrier's trip scope is built: the carrier from the guard,
 * the filters named one by one. Never spread the query.
 */
const tripScope = (
  scope: CarrierScope,
  query: CarrierTripFilter,
): CarrierTripScope => ({
  carrierId: scope.carrierId,
  driverId: query.driverId,
  from: query.from,
  to: query.to,
});

/**
 * The carrier portal (#323): a carrier reads its own records, licences and
 * trips and adds its drivers and cars, scoped by the token's user, never by a
 * carrier id in the request. Every route here is `@CarrierScoped()` (class level) and needs a probe in
 * `carrier-portal.integration.spec.ts`'s `CASES`, or that spec fails.
 */
@Controller('carrier')
@CarrierScoped()
export class CarrierPortalController {
  constructor(
    private readonly repo: CarrierPortalRepository,
    private readonly trips: TripsRepository,
  ) {}

  @Get('me')
  me(@CurrentCarrier() scope: CarrierScope): Promise<Carrier> {
    return this.repo.own(scope);
  }

  @Get('drivers')
  drivers(@CurrentCarrier() scope: CarrierScope): Promise<CarrierDriver[]> {
    return this.repo.drivers(scope);
  }

  /** 409 `phone_taken`, never 403: the web client signs out on 401/403. */
  @Post('drivers')
  async addDriver(
    @CurrentCarrier() scope: CarrierScope,
    @Body(new ZodValidationPipe(carrierDriverCreateSchema))
    body: CarrierDriverCreate,
  ): Promise<CarrierDriver> {
    const driver = await this.repo.addDriver(scope, body);
    if (driver === 'phone_taken') throw new ConflictException('phone_taken');
    return driver;
  }

  /** Its cars in service, with where each stands and why one was rejected. */
  @Get('vehicles')
  vehicles(@CurrentCarrier() scope: CarrierScope): Promise<CarrierVehicle[]> {
    return this.repo.vehicles(scope);
  }

  /** 409 `plate_taken`, never 403, as for a driver's phone. */
  @Post('vehicles')
  async addVehicle(
    @CurrentCarrier() scope: CarrierScope,
    @Body(new ZodValidationPipe(carrierVehicleCreateSchema))
    body: CarrierVehicleCreate,
  ): Promise<CarrierVehicle> {
    const car = await this.repo.addVehicle(scope, body);
    if (car === 'driver_not_found')
      throw new NotFoundException('driver_not_found');
    if (car === 'plate_taken') throw new ConflictException('plate_taken');
    return car;
  }

  /** Its licence and its cars' licence cards, each with its state today. */
  @Get('licences')
  licences(@CurrentCarrier() scope: CarrierScope): Promise<CarrierLicenceList> {
    return this.repo.licences(scope);
  }

  /** Trips stamped with this carrier, newest first, with no time floor. */
  @Get('trips')
  listTrips(
    @CurrentCarrier() scope: CarrierScope,
    @Query(new ZodValidationPipe(carrierTripListQuerySchema))
    query: CarrierTripListQuery,
  ): Promise<CarrierTripPage> {
    return this.trips.listForCarrier(tripScope(scope, query), query.before);
  }

  /** The same trips as a CSV. Over the cap, 422 before any byte is sent. */
  @Get('trips/export')
  async exportTrips(
    @CurrentCarrier() scope: CarrierScope,
    @Query(new ZodValidationPipe(carrierTripExportQuerySchema))
    query: CarrierTripExportQuery,
  ): Promise<StreamableFile> {
    const trips = await this.trips.exportForCarrier(tripScope(scope, query));
    if (trips === 'too_large') {
      throw new UnprocessableEntityException('export_too_large');
    }
    return new StreamableFile(Buffer.from(tripsCsv(trips, query.lang)), {
      type: 'text/csv; charset=utf-8',
      disposition: 'attachment; filename="trips.csv"',
    });
  }
}
