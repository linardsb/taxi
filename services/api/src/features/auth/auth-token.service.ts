import { Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { jwtClaimsSchema, type JwtClaims, type UserRole } from '@taxi/shared';
import { AuthRepository } from './auth.repository';

@Injectable()
export class AuthTokenService {
  constructor(
    private readonly jwt: JwtService,
    private readonly auth: AuthRepository,
  ) {}

  /**
   * `expiresAt` is derived from the token's own `exp` rather than recomputed
   * from JWT_EXPIRES_IN — that is a string like '30d' we would have to parse
   * ourselves, and the two could drift.
   */
  async issue(user: { id: string; role: UserRole }): Promise<{
    accessToken: string;
    expiresAt: string;
  }> {
    const accessToken = await this.jwt.signAsync({
      sub: user.id,
      role: user.role,
    });
    const claims = jwtClaimsSchema.parse(this.jwt.decode(accessToken));
    return {
      accessToken,
      expiresAt: new Date(claims.exp * 1000).toISOString(),
    };
  }

  /**
   * Throws UnauthorizedException on any bad/expired/malformed token. The
   * decoded payload is parsed, not trusted: verifyAsync returns `any`, and a
   * token signed by an earlier build could carry a role that no longer exists.
   *
   * An erased rider's token is refused too (#320): one read of
   * `erasure_requests`, for rider tokens only. Staff, driver and carrier
   * tokens are never looked up.
   */
  async verify(token: string): Promise<JwtClaims> {
    let claims: JwtClaims;
    try {
      claims = jwtClaimsSchema.parse(await this.jwt.verifyAsync(token));
    } catch {
      throw new UnauthorizedException('invalid_token');
    }
    if (claims.role === 'rider' && (await this.auth.isErased(claims.sub))) {
      throw new UnauthorizedException('invalid_token');
    }
    return claims;
  }
}
