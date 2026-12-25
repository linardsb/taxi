import { Controller, Get } from '@nestjs/common';
import { carriers, users } from '@taxi/db';
import {
  authSessionSchema,
  jwtClaimsSchema,
  type JwtClaims,
} from '@taxi/shared';
import { eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import {
  createTestApp,
  insertUser,
  phoneFor,
  type TestApp,
} from '../../../test/harness';
import { provisionCarrierLogin } from '../carriers';
import { AuthTokenService } from './auth-token.service';
import { CurrentUser } from './decorators/current-user.decorator';
import { Roles } from './decorators/roles.decorator';

/**
 * Test-only. The app ships no non-@Public() route yet, so this is what the
 * global JwtAuthGuard/RolesGuard pair can actually be probed against.
 */
@Controller('probe')
class ProbeController {
  @Get('me')
  me(@CurrentUser() user: JwtClaims): { sub: string; role: string } {
    return { sub: user.sub, role: user.role };
  }

  @Get('admin')
  @Roles('admin')
  adminOnly(): { ok: true } {
    return { ok: true };
  }
}

/** `+371210` is this spec file's E.164 range — see phoneFor(). */
const p = (n: number) => phoneFor('+371210', n);

describe('auth (integration)', () => {
  let ctx: TestApp;
  let http: ReturnType<typeof request>;

  beforeAll(async () => {
    ctx = await createTestApp({ controllers: [ProbeController] });
    http = request(ctx.app.getHttpServer());
  });

  afterAll(async () => {
    await ctx.app.close(); // or the Drizzle pool keeps jest alive
  });

  /**
   * request → read the stub's code → verify. The whole OTP round trip, with
   * the response parsed through the shared schema so the test reads typed
   * fields rather than `any` off the wire.
   */
  async function signIn(phone: string, role: 'rider' | 'driver' = 'driver') {
    await http.post('/auth/otp/request').send({ phone, role }).expect(200);
    const code = ctx.sms.lastCodeFor(phone)!;
    const res = await http
      .post('/auth/otp/verify')
      .send({ phone, code })
      .expect(200);
    return authSessionSchema.parse(res.body);
  }

  it('signs a new phone in end-to-end and creates the user row (expected)', async () => {
    const phone = p(1);

    const requested = await http
      .post('/auth/otp/request')
      .send({ phone, role: 'driver' })
      .expect(200);
    expect(requested.body).toEqual({
      expiresInSeconds: 300,
      resendAfterSeconds: 60,
    });

    // No row exists until the code is verified — an unverified phone cannot
    // create rows, and the request response is identical either way.
    expect(
      await ctx.db.select().from(users).where(eq(users.phone, phone)),
    ).toHaveLength(0);

    const code = ctx.sms.lastCodeFor(phone)!;
    const verified = await http
      .post('/auth/otp/verify')
      .send({ phone, code })
      .expect(200);

    const session = authSessionSchema.parse(verified.body);
    expect(session.user.phone).toBe(phone);
    expect(session.user.role).toBe('driver');

    const rows = await ctx.db
      .select()
      .from(users)
      .where(eq(users.phone, phone));
    expect(rows).toHaveLength(1);
    expect(rows[0]!.role).toBe('driver');
  });

  it('keeps /health reachable without a token under the global guard (expected)', async () => {
    await http.get('/health').expect(200, { status: 'ok', service: 'api' });
  });

  it('returns the same user id on a second sign-in (edge — find-or-create)', async () => {
    const phone = p(2);
    const first = await signIn(phone);

    ctx.kv.advance(400); // past the code TTL, so the resend cooldown is clear
    const second = await signIn(phone);

    expect(second.user.id).toBe(first.user.id);
  });

  it("keeps a provisioned dispatcher's role when they claim 'rider' (edge — privilege escalation)", async () => {
    const phone = p(3);
    const { id } = await insertUser(ctx.db, { phone, role: 'dispatcher' });

    const session = await signIn(phone, 'rider');

    expect(session.user.id).toBe(id);
    expect(session.user.role).toBe('dispatcher');

    // The claim in the token must not have been minted as 'rider' either.
    const claims = jwtClaimsSchema.parse(
      await ctx.app.get(AuthTokenService).verify(session.accessToken),
    );
    expect(claims.role).toBe('dispatcher');

    const rows = await ctx.db
      .select()
      .from(users)
      .where(eq(users.phone, phone));
    expect(rows[0]!.role).toBe('dispatcher');
  });

  it('rejects a wrong code with 401 (failure)', async () => {
    const phone = p(4);
    await http
      .post('/auth/otp/request')
      .send({ phone, role: 'rider' })
      .expect(200);

    await http
      .post('/auth/otp/verify')
      .send({ phone, code: '000000' })
      .expect(401);
  });

  it('rejects a non-E.164 phone with 400 validation_failed (failure)', async () => {
    const res = await http
      .post('/auth/otp/request')
      .send({ phone: '26123456', role: 'rider' })
      .expect(400);

    const body = res.body as { message: string; issues: unknown[] };
    expect(body.message).toBe('validation_failed');
    expect(body.issues.length).toBeGreaterThan(0);
  });

  it('rejects a self-claimed admin role at the contract with 400 (failure)', async () => {
    await http
      .post('/auth/otp/request')
      .send({ phone: p(5), role: 'admin' })
      .expect(400);
  });

  it('signs in a user whose stored language is off-enum (failure — a 500 on the one screen that cannot take one)', async () => {
    const phone = p(8);
    // `users.language` is plain `text` with no pg enum and no CHECK, so the
    // column genuinely permits this. Written directly because nothing in the
    // app can produce it — which is exactly why the cast went unnoticed.
    await ctx.db.insert(users).values({ phone, role: 'rider', language: 'xx' });

    const session = await signIn(phone, 'rider');

    // Parsed through the shared schema, so an unparsed value would have thrown
    // a ZodError inside the service and surfaced as a 500 rather than this.
    expect(session.user.language).toBe('lv');
    expect(session.user.phone).toBe(phone);
  });

  it('keeps a legacy blank display name out of the session (edge — #269)', async () => {
    const phone = p(9);
    await ctx.db
      .insert(users)
      .values({ phone, role: 'rider', displayName: '   ' });

    const session = await signIn(phone, 'rider');

    // `readDisplayName` in `toUser`: no blank row label in the rider app.
    expect('displayName' in session.user).toBe(false);
  });

  it('refuses a guarded route without a token, and with a junk one (failure — fail-closed)', async () => {
    await http.get('/probe/me').expect(401);
    await http
      .get('/probe/me')
      .set('authorization', 'Bearer not-a-jwt')
      .expect(401);
    await http.get('/probe/me').set('authorization', 'Basic abc').expect(401);
  });

  it('admits a valid token and exposes its claims to the handler (expected)', async () => {
    const session = await signIn(p(6));

    const res = await http
      .get('/probe/me')
      .set('authorization', `Bearer ${session.accessToken}`)
      .expect(200);

    expect(res.body).toEqual({ sub: session.user.id, role: 'driver' });
  });

  it('forbids a driver on an @Roles(admin) route with 403, not 401 (failure)', async () => {
    const session = await signIn(p(7));

    await http
      .get('/probe/admin')
      .set('authorization', `Bearer ${session.accessToken}`)
      .expect(403);
  });
  describe('sign-in with no role claimed (#323)', () => {
    /** request with no `role` → read the code → verify, the web console's path. */
    async function verifyWithoutRole(phone: string) {
      await http.post('/auth/otp/request').send({ phone }).expect(200);
      const code = ctx.sms.lastCodeFor(phone)!;
      return http.post('/auth/otp/verify').send({ phone, code });
    }

    it('signs a provisioned carrier in as carrier (expected)', async () => {
      const phone = p(30);
      const registerNumber = randomUUID().replace(/-/g, '').slice(0, 11);
      await ctx.db.insert(carriers).values({
        legalName: 'SIA Auth Pārvadātājs',
        registerNumber,
        vatStatus: 'registered',
        licenceNumber: 'ATD-0210',
        licenceExpiresOn: '2099-12-31',
        licenceVerifiedBy: 'admin_document_check',
        licenceDocumentRef: 'scan-0210.pdf',
      });
      const provisioned = await provisionCarrierLogin(ctx.db, {
        phone,
        registerNumber,
      });
      expect(provisioned.outcome).toBe('created');

      const res = await verifyWithoutRole(phone);

      expect(res.status).toBe(200);
      expect(authSessionSchema.parse(res.body).user.role).toBe('carrier');
    });

    it('refuses an unknown phone with 403 no_account and creates no row (failure)', async () => {
      const phone = p(31);

      const res = await verifyWithoutRole(phone);

      expect(res.status).toBe(403);
      expect((res.body as { message: string }).message).toBe('no_account');
      expect(
        await ctx.db.select().from(users).where(eq(users.phone, phone)),
      ).toHaveLength(0);
    });

    it("refuses a self-claimed 'carrier' role at the contract with 400 (failure)", async () => {
      await http
        .post('/auth/otp/request')
        .send({ phone: p(32), role: 'carrier' })
        .expect(400);
    });
  });
  describe('provisional rows (#123)', () => {
    /** A row the phone path minted on `p(n)`, filed by the dispatcher on `p(n + 50)`. */
    async function provisional(n: number, role: 'rider' | 'dispatcher') {
      const phone = p(n);
      const dispatcher = await insertUser(ctx.db, {
        phone: p(n + 50),
        role: 'dispatcher',
      });
      const [row] = await ctx.db
        .insert(users)
        .values({ phone, role, provisionedBy: dispatcher.id })
        .returning();
      return row!;
    }

    const stored = async (phone: string) =>
      (await ctx.db.select().from(users).where(eq(users.phone, phone)))[0]!;

    it('adopts a provisional rider row at the signup role, once (expected)', async () => {
      const phone = p(20);
      const row = await provisional(20, 'rider');

      const session = await signIn(phone, 'driver');

      expect(session.user.id).toBe(row.id);
      expect(session.user.role).toBe('driver');
      const claims = jwtClaimsSchema.parse(
        await ctx.app.get(AuthTokenService).verify(session.accessToken),
      );
      expect(claims.role).toBe('driver');
      expect((await stored(phone)).provisionedBy).toBeNull();

      // One-shot: the marker is gone, so a later 'rider' claim changes nothing.
      ctx.kv.advance(400);
      const again = await signIn(phone, 'rider');
      expect(again.user.role).toBe('driver');
    });

    it('never changes the role of a row its owner created (failure — escalation defence)', async () => {
      const phone = p(21);
      await insertUser(ctx.db, { phone, role: 'rider' });

      const session = await signIn(phone, 'driver');

      expect(session.user.role).toBe('rider');
      const row = await stored(phone);
      expect(row.role).toBe('rider');
      expect(row.provisionedBy).toBeNull();
    });

    it('never demotes a staff row that carries the marker (failure)', async () => {
      const phone = p(22);
      await provisional(22, 'dispatcher');

      const session = await signIn(phone, 'driver');

      expect(session.user.role).toBe('dispatcher');
      expect((await stored(phone)).role).toBe('dispatcher');
    });

    it('cannot adopt INTO a staff role: the contract refuses the claim (failure)', async () => {
      const phone = p(23);
      await provisional(23, 'rider');

      await http
        .post('/auth/otp/request')
        .send({ phone, role: 'dispatcher' })
        .expect(400);

      const row = await stored(phone);
      expect(row.role).toBe('rider');
      expect(row.provisionedBy).not.toBeNull();
    });

    it('signs a provisional rider in as rider with no role claimed, and adopts nothing (edge — #323)', async () => {
      const phone = p(34);
      const row = await provisional(34, 'rider');

      await http.post('/auth/otp/request').send({ phone }).expect(200);
      const code = ctx.sms.lastCodeFor(phone)!;
      const res = await http
        .post('/auth/otp/verify')
        .send({ phone, code })
        .expect(200);

      const session = authSessionSchema.parse(res.body);
      expect(session.user.id).toBe(row.id);
      expect(session.user.role).toBe('rider');
      expect((await stored(phone)).provisionedBy).toBe(row.provisionedBy);
      expect(row.provisionedBy).not.toBeNull();
    });
  });
});
