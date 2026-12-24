import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Patch,
  Post,
  Put,
} from '@nestjs/common';
import {
  driverProfileUpdateSchema,
  driverStatusUpdateSchema,
  pushTokenUpdateSchema,
  type DriverMe,
  type DriverProfile,
  type DriverProfileUpdate,
  type DriverStatusUpdate,
  type JwtClaims,
  type PushTokenUpdate,
} from '@taxi/shared';
import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import { CurrentUser, Roles } from '../auth';
import { DriverReviewService } from './approval/driver-review.service';
import { DriversService } from './drivers.service';

/**
 * Driver-self only. There is deliberately NO `:id` route here: `@Get(':id')`
 * would shadow `@Get('me')` under Express path matching (first registration
 * wins and `me` is a valid `:id` string). #20's admin-facing driver reads
 * belong on an `/admin/drivers` controller.
 *
 * The driver id always comes from the JWT, never a param or a body — the same
 * boundary `driverLocationPingSchema` enforces for sockets.
 */
@Controller('drivers')
@Roles('driver')
export class DriversController {
  constructor(
    private readonly drivers: DriversService,
    private readonly reviews: DriverReviewService,
  ) {}

  @Get('me')
  getMe(@CurrentUser() user: JwtClaims): Promise<DriverMe> {
    return this.drivers.getMe(user.sub);
  }

  @Patch('me')
  updateMe(
    @CurrentUser() user: JwtClaims,
    @Body(new ZodValidationPipe(driverProfileUpdateSchema))
    body: DriverProfileUpdate,
  ): Promise<DriverProfile> {
    return this.drivers.updateProfile(user.sub, body);
  }

  @Put('me/status')
  setStatus(
    @CurrentUser() user: JwtClaims,
    @Body(new ZodValidationPipe(driverStatusUpdateSchema))
    body: DriverStatusUpdate,
  ): Promise<DriverProfile> {
    return this.drivers.setPresence(user.sub, body.status);
  }

  /** Asks for a review of a rejection or suspension (#322); a repeat is a 204 too. */
  @Post('me/review-request')
  @HttpCode(204)
  requestReview(@CurrentUser() user: JwtClaims): Promise<void> {
    return this.reviews.requestReview(user.sub);
  }

  /** Registered on every signed-in app start (#14); the token never appears in any response body. */
  @Put('me/push-token')
  @HttpCode(204)
  setPushToken(
    @CurrentUser() user: JwtClaims,
    @Body(new ZodValidationPipe(pushTokenUpdateSchema)) body: PushTokenUpdate,
  ): Promise<void> {
    return this.drivers.setPushToken(user.sub, body.token);
  }

  @Delete('me/push-token')
  @HttpCode(204)
  clearPushToken(@CurrentUser() user: JwtClaims): Promise<void> {
    return this.drivers.clearPushToken(user.sub);
  }
}
