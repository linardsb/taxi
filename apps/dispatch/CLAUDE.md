@AGENTS.md

# dispatch — app-specific rules

**The merged web app** (decision 2026-08-07): Dina's console at `/dispatch`, the admin panel at `/admin` (#20), the carrier portal at `/carrier` (#323), and the public tracking page at `t/[token]` — one Next.js app, one auth, one deploy. The retired `apps/admin` workspace's scope lives on as the `/admin` route group. Read the root `CLAUDE.md` first; contracts come from `@taxi/shared`.

## Auth model (#18)

- OTP login at `/login`; the session (`{accessToken, expiresAt, user}`) lives in **localStorage** (`taxi.console.session`) because the socket handshake needs the raw token client-side. The XSS exposure was accepted when only our own staff signed in; since #323 carriers, outside companies, sign in to the same app, with a token that opens only their own carrier.
- **The client guard (`RequireRole`) is UX only** — there is deliberately no `middleware.ts` (localStorage is invisible to edge middleware). Enforcement is the API's: `@Roles` on every console and `/admin` route, `@CarrierScoped()` on every `/carrier` one, plus the gateway's handshake + token sweep. A signed-in role on a page that does not admit it goes to its own home (`homeFor`), not to `/login`; the root `/` relies on this.
- Dispatchers are **provisioned**, never signed up: `pnpm --filter @taxi/api provision:dispatcher +371… [name]` (no `--` — pnpm 10 forwards it literally). Admins likewise: `provision:admin +371… [name]` (#20). Carriers likewise: `provision:carrier +371… <register number> [name]` (#323) links the phone to one carrier. The login form sends no role, so verify signs in an existing user only (403 `no_account` for an unknown phone, no row created); `homeFor` (`features/auth/session.ts`) sends a dispatcher to `/dispatch`, an admin to `/admin` and a carrier to `/carrier`, and discards a rider's or driver's token.

## Console surfaces

- `/dispatch` — the live board (#18): full-state `dispatch:board` frames every 2 s, wholesale state replace, REST snapshot (`GET /dispatch/board`) on every (re)connect, 5 s read-only polling fallback when offline. The connection pill derives from **frame receipt** (`board-state.pillFrom`), never socket flags — zero silent staleness. Last frame persists to localStorage so the driver phone list survives anything.
- A multi-car order (#22) is one card in a section of its own above the three queues (`OrderCard` in `ride-queue.tsx`), with a row per car, ended cars too; its cars are in no queue. Which cars an order has, their numbers and its status come only from `frame.orders` (`carNumberOf`, `orderProgressFor`), never from grouping `frame.rides`. Each car keeps the single ride's buttons (`RideRowActions`), and the dialog they open names the car.
- Sockets: direct browser→API via `NEXT_PUBLIC_API_URL` (baked at build — declared on turbo's `build.env`); no client-initiated room joins, ever (the server places sockets by role).
- Alarm discipline (ISA-18.2): toast/flash/beep ONLY for `dispatch:unclaimed`, `dispatch:sms_failed`, and the socket going offline. Ride progress recolors in place.
- `/admin` scope (#20; driver review at `/admin/drivers`, the list of cars waiting for approval at `/admin/vehicles` (#391), the city's `platform_config` settings at `/admin/config` and the trips list with its CSV at `/admin/trips` (the carrier's `TripsScreen` with the admin's columns) are live; tariffs and zones are not edited there): statistics (orders accepted/rejected/duration by hour/day/month/year; per-geozone and per-driver later), config surfaces (commission %, dispatch mode per geozone, pricing model per category, city/geozone management — never constants in code), driver onboarding review (documents, licence, car photos — approval gates a driver's first shift), legal.
- `/carrier` (#323): a top bar (`CarrierNav`) with Drivers at `/carrier`, Vehicles at `/carrier/vehicles` (add and view only), Trips at `/carrier/trips` and Licences at `/carrier/licences` (the carrier's ATD licence and its cars' licence cards). A car's status and a licence's state are the api's, never computed here. The screens that load once (home, drivers, vehicles, licences) load through `useCarrierLoad` (`carrier-load.tsx`), which keeps the retry button mounted and focused. Trips defaults its date range to the last 30 days in the UI only (the API has no default and no floor) and downloads the CSV through `adminFetchBlob`, because a plain link cannot carry the bearer token. The two add forms share their open, saved and focus behaviour through `useAddPanel`.
- Phone-order entry, force-assign UI, zone/queue view — #19; build so a caller-ID lookup can prefill the order form. Keyboard-first: a dispatcher on a call must manage without the mouse.

## Conventions

- Organize by feature (Vertical Slice): `src/features/<name>/` with `index.ts` as the slice's public API.
- UI language: LV first (Dina's working language); every string via `formatMessage` from the shared catalog anyway.
- Styling: inline `style={{}}` with `var(--color-*)` etc. from `themeCssVars()` (injected per segment layout); no Tailwind utilities in feature components.
- Tests: vitest + RTL (jsdom), co-located `src/features/<name>/*.test.tsx`; no `globals: true` — import `describe/it/expect/vi`; structural stubs per file (leaflet, socket.io-client); run via `pnpm turbo run test --filter @taxi/dispatch` (a direct `pnpm --filter … test` needs a built `@taxi/shared`).
