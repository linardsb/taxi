import {
  Controller,
  Get,
  Query,
  StreamableFile,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  carrierTripExportQuerySchema,
  carrierTripListQuerySchema,
  type AdminTripPage,
  type CarrierTripExportQuery,
  type CarrierTripFilter,
  type CarrierTripListQuery,
} from '@taxi/shared';
import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import { Roles } from '../auth';
import { StaffAccess } from '../privacy';
import { adminTripsCsv } from './trips-csv';
import { TripsRepository, type AdminTripScope } from './trips.repository';

/** The one place the admin's trip scope is built: the filters named one by one. */
const adminScope = (query: CarrierTripFilter): AdminTripScope => ({
  kind: 'admin',
  driverId: query.driverId,
  from: query.from,
  to: query.to,
});

/**
 * The admin's trips (#20): the ride each driver accepted, every carrier's,
 * with the carrier's filters and CSV. `@Roles('admin')` per handler, as in
 * `AdminDriversController`: a dispatcher has none of these. Both reads show
 * drivers' names to staff, so each writes a `staff_access_log` row (K11).
 */
@Controller('admin/trips')
export class AdminTripsController {
  constructor(private readonly trips: TripsRepository) {}

  /** Newest first, with no time floor. */
  @Get()
  @Roles('admin')
  @StaffAccess()
  list(
    @Query(new ZodValidationPipe(carrierTripListQuerySchema))
    query: CarrierTripListQuery,
  ): Promise<AdminTripPage> {
    return this.trips.listForAdmin(adminScope(query), query.before);
  }

  /** The same trips as a CSV. Over the cap, 422 before any byte is sent. */
  @Get('export')
  @Roles('admin')
  @StaffAccess()
  async export(
    @Query(new ZodValidationPipe(carrierTripExportQuerySchema))
    query: CarrierTripExportQuery,
  ): Promise<StreamableFile> {
    const trips = await this.trips.exportForAdmin(adminScope(query));
    if (trips === 'too_large') {
      throw new UnprocessableEntityException('export_too_large');
    }
    return new StreamableFile(Buffer.from(adminTripsCsv(trips, query.lang)), {
      type: 'text/csv; charset=utf-8',
      disposition: 'attachment; filename="trips.csv"',
    });
  }
}
