import { ArgumentsHost, BadRequestException, Catch } from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';

/**
 * Keeps a refused request's own text out of the answer (#319). Nest turns a
 * body-parser or URL-decoding error into a 400 whose message quotes the
 * request (`Unexpected token ''', ..."rsonCode":'010190-12"...`), which would
 * repeat a person code back.
 *
 * Those errors are raised before any route runs, so the request has no
 * `route`; a 400 thrown by a handler or a pipe does, and passes unchanged.
 */
@Catch(BadRequestException)
export class MalformedRequestFilter extends BaseExceptionFilter {
  override catch(exception: BadRequestException, host: ArgumentsHost): void {
    const { route } = host.switchToHttp().getRequest<{ route?: unknown }>();
    super.catch(
      route === undefined
        ? new BadRequestException('malformed_request')
        : exception,
      host,
    );
  }
}
