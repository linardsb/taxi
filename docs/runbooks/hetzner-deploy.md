# Runbook — the Hetzner environment (#13)

One Hetzner CX22 runs the API, Postgres+PostGIS and Redis from the repo's own
`docker-compose.yml` plus the `compose.prod.yml` overlay, behind Caddy and the
Cloudflare proxy. Deploys are a manual GitHub Actions run. Migrations run on
every deploy; the Rīga seed runs once, by hand. Backups are a nightly `pg_dump`,
encrypted on the box (#149), to off-box object storage, **and a restore has to
be rehearsed** (§6.2).

A reader should be able to provision a second box from this document alone.
Where a figure appears it is labelled `observed` (a run or invoice produced
it — named), `derived` (arithmetic shown, condition stated) or `expected` (not
yet run), per the root `CLAUDE.md` rule.

Sources of truth this document defers to: `compose.prod.yml` (the stack),
`services/api/Dockerfile` (the image), `.github/workflows/deploy.yml` (the
deploy), `scripts/backup-db.sh` (the backup),
`services/api/src/common/config/env.schema.ts` (every variable and every
production gate), and the plan `.claude/plans/deploy-hetzner-environment.md`.
Hosting decision and its reasoning: `docs/epics/sakta-cab.architecture.md` →
*Hosting decision revised (2026-08-16)*; cost evidence:
`docs/research/hosting-sms-cost-research.md`.

## 0 · What runs where

```
phone / driver app ──https──▶ Cloudflare proxy ──https (Origin CA cert)──▶ Caddy :443 ──http──▶ api :3001
                                                                                                  ├──▶ db    (Postgres 16 + PostGIS 3.4, compose network only)
                                                                                                  ├──▶ redis (7, compose network only)
                                                                                                  └──▶ osrm  (routing, Latvia graph, compose network only)
```

| Service | Image | Reachable from | Persistent data |
|---|---|---|---|
| `caddy` | `caddy:2-alpine` | the internet, 80 + 443 | `caddy-data`, `caddy-config` volumes (nothing precious) |
| `api` | `ghcr.io/linardsb/taxi-api:<tag>` | `caddy` only | none |
| `db` | `postgis/postgis:16-3.4-alpine` | `api` only | `db-data` volume — **the only thing that matters** |
| `redis` | `redis:7-alpine` | `api` only | none (presence, live positions, idempotency keys — all rebuilt or expired) |
| `osrm` | `ghcr.io/project-osrm/osrm-backend:v26.4.0` | `api` only | `osrm-data` volume — the routing graph, rebuilt from the internet by `osrm-prep` (§5.5), so not backed up |
| `osrm-prep` | same image, one-shot | nothing (exits) | writes `osrm-data`; a no-op once the graph exists |

On the box, everything lives in `/opt/taxi`:

```
/opt/taxi/
  docker-compose.yml     ← from the repo, synced by every deploy
  compose.prod.yml       ← from the repo, synced by every deploy
  Caddyfile              ← from the repo, synced by every deploy
  scripts/backup-db.sh   ← from the repo, synced by every deploy
  .env                   ← hand-written, NEVER in the repo (§3)
  certs/origin.pem       ← Cloudflare Origin CA certificate (§2.3)
  certs/origin.key
```

`ufw` does **not** filter Docker-published ports (Docker writes its own
iptables chain ahead of ufw's). That is why the overlay *removes* the 5432 and
6379 publishes rather than relying on the firewall to hide them.

## 1 · Provision the box (once)

### 1.1 Create it

Hetzner Cloud console → new server:

- **Type** CX22 (2 vCPU / 4 GB / 40 GB NVMe), x86. OSRM is no longer a reason
  to avoid the ARM CAX line — the pinned `osrm-backend:v26.4.0` publishes
  `linux/amd64` and `linux/arm64` (`observed`, its manifest list read
  2026-09-29, #134) — but the api image is built for amd64 only
  (`deploy.yml`), so ARM still needs that changed first.
- **Location** Falkenstein or Helsinki.
- **Image** Ubuntu 24.04.
- **Networking** IPv4 **and** IPv6. IPv4 costs ~€0.60/mo extra (`observed`
  vendor page 2026-08-14, research §3) and was taken deliberately for the
  first deploy: IPv6-only saves that but makes SSH from an IPv4-only network
  impossible, and a lockout on day one costs more than a year of the saving.
  Revisit once the box is boring.
- **SSH key** your own public key. Password login is disabled in 1.2.

**Record the actual monthly price at purchase in §7.** The €4.49 in this
document is `observed` from Hetzner's page on 2026-08-14; Hetzner adjusted
prices twice in 2026.

### 1.2 Harden it

As root, first login:

```bash
adduser --disabled-password --gecos '' deploy
usermod -aG sudo deploy
mkdir -p /home/deploy/.ssh && cp ~/.ssh/authorized_keys /home/deploy/.ssh/
chown -R deploy:deploy /home/deploy/.ssh && chmod 700 /home/deploy/.ssh && chmod 600 /home/deploy/.ssh/authorized_keys
echo 'deploy ALL=(ALL) NOPASSWD:ALL' > /etc/sudoers.d/deploy

# SSH: key-only, no root. A drop-in, not a sed on sshd_config: Ubuntu 24.04's
# file opens with `Include /etc/ssh/sshd_config.d/*.conf` and sshd keeps the
# FIRST value it reads, so an edit lower down loses to whatever cloud-init
# dropped in there; `00-` sorts ahead of all of them.
printf 'PasswordAuthentication no\nPermitRootLogin no\n' > /etc/ssh/sshd_config.d/00-hardening.conf
systemctl restart ssh
sshd -T | grep -Ei '^(passwordauthentication|permitrootlogin) '   # both must read `no` before you close this shell

# Firewall: 22, 80, 443 and nothing else
apt-get update && apt-get install -y ufw unattended-upgrades
ufw default deny incoming && ufw default allow outgoing
ufw allow 22/tcp && ufw allow 80/tcp && ufw allow 443/tcp
ufw --force enable
dpkg-reconfigure -f noninteractive unattended-upgrades
```

Open a **second** terminal and confirm `ssh deploy@<ip>` works before closing
the root one.

### 1.3 Docker

As `deploy`:

```bash
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker deploy
# log out and back in, then:
docker run --rm hello-world
docker compose version          # needs ≥ 2.24 for the `!reset` tag in compose.prod.yml
sudo mkdir -p /opt/taxi/scripts /opt/taxi/certs /var/backups/taxi /var/log/taxi
sudo chown -R deploy:deploy /opt/taxi /var/backups/taxi /var/log/taxi
sudo chmod 700 /var/backups/taxi   # dumps are the whole database; `mkdir` alone leaves 0755
```

### 1.4 The deploy key (for GitHub Actions)

On your Mac, a key pair used only by the workflow:

```bash
ssh-keygen -t ed25519 -f ~/.ssh/taxi-deploy -N '' -C 'github-actions deploy'
ssh-copy-id -i ~/.ssh/taxi-deploy.pub deploy@<ip>
ssh-keyscan -H <ip>                 # → the SSH_KNOWN_HOSTS secret, verbatim
```

Then in GitHub → repo → Settings → Secrets and variables → Actions:

| Secret | Value |
|---|---|
| `SSH_HOST` | the box's public IPv4 |
| `SSH_KEY` | the contents of `~/.ssh/taxi-deploy` (the private key) |
| `SSH_KNOWN_HOSTS` | the `ssh-keyscan -H` output — pinned so a changed host key fails the run |
| `GHCR_TOKEN` | a classic PAT with `read:packages` — the box uses it to pull the private image. **It stays on the box**: `docker login --password-stdin` writes it to `deploy`'s `~/.docker/config.json` and the deploy does not log out, because §5.2's rollback `pull` needs that login and an incident is the wrong time to go hunting for a PAT. Accepted (§9): the box holds a read-only but **account-wide** packages token at rest — a classic PAT's `read:packages` covers every package the account can see, not just this repo's. Rotate it here and re-run the deploy to replace the copy on the box. |

And one **variable** (not a secret): `API_DOMAIN` = `api.<your domain>`, used
by the workflow's final health check. Leave it unset until §2 is done; the
step skips itself.

## 2 · Domain and Cloudflare (once)

### 2.1 The domain

Buy a **short** one — `sakta.lv`-length, not `saktacab.lv`-length. #136 needs
the linked SMS at one segment, and at 59 characters there are 11 to spare;
choosing a long domain now makes that lever impossible without a second
migration. Add the zone to Cloudflare (free plan) and point the registrar's
nameservers at it.

### 2.2 DNS

| Record | Name | Value | Proxy |
|---|---|---|---|
| A | `api` | the box's IPv4 | **on** (orange cloud) |
| AAAA | `api` | the box's IPv6 | **on** |

The tracking page's hostname (`PUBLIC_TRACKING_BASE_URL`, §3) is the dispatch
app's, which #18/#19 deploy. Whatever you set there **404s until then** — known
and accepted; it exists now because the schema refuses localhost in production.

**Since #136 it must also be at most 10 characters of host, and because it IS
the dispatch app's own origin, that gate constrains the dispatch domain
itself** — not a separate tracking host. `sakta.lv` is 8 and fits;
`dispatch.example.lv` is 19 and the API refuses to boot on it. Pick the
dispatch app's domain with this in mind before #18/#19 deploy, and keep
`CORS_ORIGINS` on the same origin. §3's row carries the arithmetic.

**Since #246 the length is no longer the only rule** — the scheme must be a
lowercase `http://`/`https://`, and the value must carry no `@`, `?`, `#`,
`\`, whitespace or control character. Length alone never was a shape filter;
it only hid how little it caught, because a short domain leaves room for the
junk. §3's row lists all four rules.

### 2.3 TLS — Origin CA certificate, mode Full (strict)

Cloudflare → SSL/TLS:

1. **Overview** → encryption mode **Full (strict)**.
2. **Origin Server** → *Create Certificate* → RSA 2048, hostnames `api.<domain>`
   (add `*.<domain>` if you want one cert for the tracking host later), 15
   years. Copy the certificate to `/opt/taxi/certs/origin.pem` and the private
   key to `/opt/taxi/certs/origin.key` on the box; `chmod 600` both.
3. **Edge Certificates** → *Always Use HTTPS* on.

Why this and not the alternatives is in the `Caddyfile` header: Flexible mode
would carry OTP codes and JWTs Cloudflare → Hetzner in the clear, and ACME
through the proxy is fragile. The origin cert is trusted by exactly one client,
Cloudflare, which is the only client that ever reaches port 443.

Anyone who knows the IP can still hit the origin directly (they get a
certificate warning, not a refusal). Restricting 443 to Cloudflare's published
IP ranges in `ufw` closes that; not done for the first deploy — one more thing
to get wrong on day one — and worth doing before the pilot opens.

### 2.4 WebSockets

Cloudflare → Network → *WebSockets* on (it is on by default on the free plan).
`expected`: Cloudflare closes proxied connections idle for ~100 s, and
Socket.IO's server ping every 25 s (its default `pingInterval`) keeps a
connection non-idle. **This is an expectation, not an observation** — §8.2
holds a real connection open for longer than a minute through the proxy, and
that run is what turns it into one.

## 3 · The host `.env`

Hand-written at `/opt/taxi/.env`, `chmod 600`, never committed. Compose reads
it for the `${…}` substitutions in `compose.prod.yml` **and** hands the whole
file to the `api` container. `DATABASE_URL` and `REDIS_URL` are deliberately
**not** in it — the overlay composes them from `POSTGRES_PASSWORD` and the
compose hostnames, so the database password lives in one place.

| Variable | Value | Why |
|---|---|---|
| `POSTGRES_PASSWORD` | `openssl rand -hex 16` | **Hex only** — the overlay interpolates it into `DATABASE_URL` unescaped and the `:?` guard checks presence, not shape. `observed` against this tree's `pg-connection-string` 2.14.0, the parser `new Pool` uses: `/`, `#` or `?` fail the parse at boot with `Invalid URL`; a `%` followed by two hex digits is silently **decoded** (`%41` → `A`), so `pg` authenticates with a password nobody set and the boot fails on auth with nothing naming the password's shape — that is the one to fear; `@` and `:` happen to survive the parse, but do not rely on it. Read by `initdb` on the volume's **first** start only. To change it later: `ALTER ROLE taxi PASSWORD '…'` in psql, then edit here, then `up -d`. |
| `API_DOMAIN` | `api.<domain>` | The one placeholder the `Caddyfile` reads. |
| `API_IMAGE_TAG` | written by the workflow | Which image `up` starts. Rollback = edit this, `up -d api` (§5.2). |
| `API_PORT` | `3001` | Must match the healthcheck in `compose.prod.yml` and `reverse_proxy api:3001` in the `Caddyfile`. |
| `JWT_SECRET` | `openssl rand -hex 32` | **Production refuses** the committed dev value, anything under 32 chars, and equality with `OTP_PEPPER`. A published signing key mints `admin` tokens with no revocation. |
| `OTP_PEPPER` | `openssl rand -hex 32`, **different** | Peppers OTP hashes and nothing else, so rotating the JWT key does not invalidate every OTP in flight. |
| `PERSONAL_DATA_KEY` | `openssl rand -hex 32` | Encrypts drivers' person codes in the database (#319). **Required in every environment**, exactly 64 lowercase hex characters, and production refuses the value committed to `.env.example`. Unlike the two above it must not be rotated casually: read §3.1 and store the copy it asks for **before** the first deploy that needs it. |
| `JWT_EXPIRES_IN` | `30d` | Schema default; listed so it is a decision, not an accident. |
| `DEFAULT_CITY_ID` | `00000000-0000-4000-8000-000000000001` | Rīga, as seeded. Dispatchers join `dispatch:<this>`. |
| `CORS_ORIGINS` | `https://<dispatch app origin>` | Single source of truth for REST **and** the Socket.IO handshake. A missing origin fails the handshake in a way that looks like an auth error. Native apps do not send an Origin; the dispatch app's browser does. |
| `PUBLIC_TRACKING_BASE_URL` | `https://sakta.lv` | Where SMS tracking links point. **Production applies four rules** (#136, #246), and a value must clear all of them. (1) Not a localhost origin. (2) **Lowercase `http://` or `https://`** — the link builder strips exactly that spelling, so `HTTPS://` or `ftp://` is carried into the SMS as part of the host. (3) **No `@`, `?`, `#`, `\`, whitespace or control character** anywhere in what reaches the SMS — each breaks the link differently and the refusal names which. (4) **At most 10 characters of host**, measured after the scheme is stripped. The host is a term in the rider SMS's 70-character UCS-2 segment budget and the binding template (RU `driver_assigned`) has **zero spare at 10**, so `saktacab.lv` (11) would double the SMS bill on every phone-booked ride. A trailing slash does not count — `https://sakta.lv/` is 8 — and the scheme is not counted either, but rule (2) means its *spelling* is still checked. A path prefix (`https://sakta.lv/app`) is supported and **does** count against the 10. 404s until #18/#19. |
| `PUSH_PROVIDER` | `expo` | **Required in production** (#14): the push factory refuses to boot on the stub, which delivers nothing — a driver whose app was force-quit would never get the "you've gone offline" nudge. Expo's push API needs no credential, so this value is the whole switch. |
| `EXPO_PUSH_ACCESS_TOKEN` | empty | Optional: Expo's "enhanced push security" token, sent as a Bearer on every push. Empty reads as unset. |
| `OSRM_URL` | **not in this file** | Routes (#134). The overlay sets it to `http://osrm:5000`, like `DATABASE_URL`. **Production refuses to boot without it, and nothing relaxes that.** #13's routes switch (`ALLOW_STUB_*`) is deleted: a box whose file still carries that line boots — `envSchema` strips unknown keys — and the line does nothing. Leave it there until the first OSRM deploy has passed §8, because it is what lets §5.2 roll back to a pre-#134 image; then delete it. |
| `GOOGLE_MAPS_API_KEY` | a Maps Platform key with *Places API (New)* enabled | **Required in production**: OSRM routes but does not search addresses, and a missing key is a dead typeahead (#19). Google's free monthly credit covers pilot volume; re-check before opening the pilot. |
| `MAPS_ROUTE_CACHE_TTL_SECONDS` … `MAPS_PLACE_CACHE_TTL_SECONDS`, `PLACES_*` | omit → schema defaults | The spend knobs. Defaults are the pilot's; `env.schema.ts` explains each. |
| `TWILIO_ACCOUNT_SID` | `AC…` from console.twilio.com | **All three or none — the schema refuses a partial trio in every environment.** A **trial** account is enough for testing: it sends only to numbers verified in the console (Atis, Dina, Linards) and the sender must be the trial number. Paid account + alphanumeric sender (`SaktaCab`) before the pilot opens (#137). |
| `TWILIO_AUTH_TOKEN` | the auth token | |
| `TWILIO_FROM_NUMBER` | the trial number, E.164 (`+371…`) | |
| `SMS_PROVIDER` | `twilio` | **Required in production** (#137), in the same sense `PUSH_PROVIDER` is: `stub` — the schema default, and what an omitted line means — delivers nothing and logs OTP codes in full, so the factory refuses it at boot. The only thing that selects a provider: naming `twilio`, `bulkgate` or `budgetsms` binds that vendor and makes its whole credential group **required at boot**, and **a funded credential group does NOT bind on its own.** Selection, never failover — exactly one provider binds and there is no fallback to a second vendor. `auto` was retired: it meant "the `TWILIO_*` trio decides", which silently preferred Twilio over a candidate account somebody had just funded. To change vendors, §5.4. |
| `BULKGATE_APPLICATION_ID`, `BULKGATE_APPLICATION_TOKEN`, `BULKGATE_SENDER_ID_VALUE` | omit | #137 bake-off candidate. **All three or none, in every environment.** Only reached with `SMS_PROVIDER=bulkgate`. Sender is `gText`/alphanumeric (`SaktaCab`) — never an E.164 number. |
| `BUDGETSMS_USERNAME`, `BUDGETSMS_USERID`, `BUDGETSMS_HANDLE`, `BUDGETSMS_FROM` | omit | #137 bake-off candidate. **FOUR keys, not three — all or none.** `BUDGETSMS_HANDLE` is the API secret and `BUDGETSMS_USERID` is the numeric account id, not the username. The endpoint is GET-only, so the secret and every message body travel in the URL — row 16 of `docs/research/sms-bakeoff-scorecard.md`, and a decision to record before binding this in production. |
| `STRIPE_SECRET_KEY` | **leave empty** | No SIA, no key (the card rail lands in #321). Empty binds `CardPaymentsDisabledProvider`, which **refuses** every card charge (§9). A `sk_live_…` is refused at boot in every environment. |
| `STRIPE_WEBHOOK_SECRET` | empty | Unused (no webhooks). |
| `VID_BASE_URL`, `VID_CLIENT_ID`, `VID_CLIENT_SECRET` | omit | VID e-reporting (#327). **All three or none, in every environment.** Complete binds `HttpVidProvider`; omitted binds `UnconfiguredVidProvider`, which sends nothing (§9). The boot log names which: `ride.vid.provider_bound` with `provider` `http` or `unconfigured`. What a failed delivery's `reason` means: §3.2. `VID_BASE_URL` is a bare https origin (VID's test host is `https://edstest.vid.gov.lv`; the production host is not yet known). One platform credential only: per-carrier credentials do not exist yet (#327). None can exist before the company (A1) and VID test access (#328). |

A template to copy:

```dotenv
POSTGRES_PASSWORD=
API_DOMAIN=api.example.lv
API_PORT=3001
JWT_SECRET=
OTP_PEPPER=
PERSONAL_DATA_KEY=
JWT_EXPIRES_IN=30d
DEFAULT_CITY_ID=00000000-0000-4000-8000-000000000001
# Same origin as PUBLIC_TRACKING_BASE_URL — the dispatch app serves both.
CORS_ORIGINS=https://sakta.lv
# <=10 characters of host (#136), so this constrains the DISPATCH domain.
PUBLIC_TRACKING_BASE_URL=https://sakta.lv
PUSH_PROVIDER=expo
EXPO_PUSH_ACCESS_TOKEN=
GOOGLE_MAPS_API_KEY=
TWILIO_ACCOUNT_SID=
TWILIO_AUTH_TOKEN=
TWILIO_FROM_NUMBER=
SMS_PROVIDER=twilio
STRIPE_SECRET_KEY=
STRIPE_WEBHOOK_SECRET=
VID_BASE_URL=
VID_CLIENT_ID=
VID_CLIENT_SECRET=
```

Every one of these gates was exercised against the built image on a laptop
before a server existed (§8.3) — a wrong value fails the container at boot with
a message naming the variable, and `up -d --wait` fails the deploy. **Five
exceptions, not yet booted against an image**: the scheme rule, the
breaker-character rule and the whitespace rule on `PUBLIC_TRACKING_BASE_URL`
(#246), `PERSONAL_DATA_KEY` (#319) and the `VID_*` group (#327). They are
`derived` from `envSchema` and pinned by its spec; §8.3's table marks the same
five and says how to promote them. That second
half is `observed` too, not inferred: 2026-09-03, docker 29.2.1 / compose 5.1.0,
this overlay and an image built from the round-2 head, `up -d --wait
--wait-timeout 45 api` on this table's values — **exit 0 in 12 s**, api healthy;
with `PUSH_PROVIDER` alone removed, **exit 1 in 15 s**, `container … is
unhealthy`, `RestartCount` 4. It fails, and it fails inside the timeout rather
than parking on it. #134 changed the overlay (the api now waits on `osrm`
healthy); the healthy half was re-observed on the changed overlay on
2026-09-29 — §5.5 has the run. (Times vary — 8–15 s over the runs; what is stable is the
exit code and that neither case reaches 45 s.)

### 3.1 `PERSONAL_DATA_KEY` — what it protects, where it lives, what a loss means (#319)

**What it encrypts.** Each driver's person code or VID taxpayer code, in
`drivers.person_code_encrypted` and in every `driver_licence_versions` row
(AES-256-GCM, `services/api/src/common/crypto/personal-data-cipher.ts`), and
the VID report body of every completed ride, `ride_snapshots.body_encrypted`
(#327), which holds the code too. Everything else in the database, names and
phone numbers included, is not covered by it.

**Where it lives.** In two places: this host's env file, and the copy a person
keeps in the password manager. Never in the repo, the database or a backup. A
dump holds only the encrypted codes, so a restored backup (§6.3) needs the key
that was in use when each code was written.

**If it is lost or changed.** Every code written under the old key is
unreadable for good, history included: history rows cannot be updated, so they
can never be re-encrypted. The api keeps running. A driver's own profile shows
no code, `driver.licence.person_code_unreadable` is logged at error level on
each such read, and `hasPersonCode` in the admin API still says `true`, because
it means "stored", not "readable". A ride that driver completes still
completes, but writes no VID record (`ride.vid.snapshot_refused`), and a VID
body stored under the old key cannot be read to send. Such a body is never
sent: its delivery turns `rejected` (`body_unreadable`), with
`ride.vid.delivery_rejected` logged at error level, and the rides queued behind
it are still sent. Those rides count as missing from VID in reconciliation
until a new revision of each is written, and nothing calls `revise` yet. VID
may already hold one that was sent before and whose answer was lost.
`attempts` 0 means it was never sent; above 0 proves nothing (the stand-in
provider, timeouts and 5xx answers all raise it). Only VID's EDS report
«Pārskats par taksometru datu saņemšanu tiešsaistē» settles it: check it
before counting such a ride missing or revising it. To list those rows,
read-only (`dc` as in §5.3):

```bash
dc exec -T db psql -U taxi -d taxi -c 'SET default_transaction_read_only = on' -c "SELECT d.id, s.ride_id, s.revision, d.attempts, d.updated_at FROM vid_deliveries d JOIN ride_snapshots s ON s.id = d.snapshot_id WHERE d.status = 'rejected' AND d.last_response = 'body_unreadable' ORDER BY d.created_at"
```

**Recovery.** If the old key exists anywhere, put it back. If not, generate a
new one, then re-enter the code of every driver through
`PATCH /admin/drivers/:id`. The old history stays unreadable. Rides completed
after the code is re-entered are reported as usual; those already `rejected`
(`body_unreadable`) stay missing from VID until a new revision of each is
written, apart from any VID already held (above). Putting the old key back
does not undo that: a `rejected` row is never sent again. A wrong key left
in place even for minutes dead-letters up to 51 waiting records per 30 s sweep
(`derived`: the oldest `blocked` row plus a batch of 50, `VID_BATCH_LIMIT`),
and while the `VID_*` group is unset every record is waiting (§9).

**Changing it on purpose.** The api reads one key at a time, so a change has
the same effect as a loss for the values already stored. Keep the old key for
as long as the records are kept. Each stored value names its key: in
`v1.<key id>.…` the id is the first 8 hex characters of SHA-256 over the 32 key
bytes, so an old key can be matched to the values it wrote.

**Handing it over to VID (MK 541 p. 10, #320).** This is the default until
lawyer question D5 (`docs/research/jautajumi-juristam.md`) is answered; if the
answer differs, this paragraph changes with it.

- **When:** within **10 working days** of VID's request for access to the ride
  data (MK 541 p. 10, quoted in `docs/research/vid-platform-reporting.md` R6).
  The request does not have to mention a key: the law asks for the key whenever
  the data is encrypted. First check that the request is genuine, by calling
  VID on a number from its own website; the 10 days run meanwhile.
- **What:** `PERSONAL_DATA_KEY`, together with the data it opens, and any
  earlier key that stored values still name (see "Changing it on purpose"
  above). The backup crypt passphrase (§6.1) only if D5 says encrypted backups
  are covered; until then it is not handed over.
- **Who:** Linards, and nobody else.
- **How:** electronically, as the law says, over an encrypted channel. Use the
  one VID offers. If it offers none, send the key as an encrypted file and give
  that file's password by phone. Never put the key in a plain email or chat,
  nor in the same message as the data or the password (the #149 lesson in
  §6.1).
- **Record:** the date, the VID officer's name, the request's reference, and
  what was handed over, kept beside the key's entry in the password manager.
- **After:** the key stays in use. Changing it would not take back what VID
  has: its copy still opens every value written under that key. It would only
  stop the api reading those values, and VID's copy would not open newer ones.

### 3.2 VID delivery: what a stalled or failed delivery means (#327)

Every VID answer that is not a success ends up as a fixed `reason` code: in
the `ride.vid.delivery_blocked` (error), `ride.vid.delivery_rejected` (error)
or `ride.vid.delivery_retried` (warn) log line, and in the row's
`vid_deliveries.last_response`. The codes come from `HttpVidProvider`
(`services/api/src/features/vid/http-vid.provider.ts`); none carries VID's
response text.

**Which code is pausing the queue now.** `ride.vid.delivery_blocked` is logged
once, when a row first turns `blocked`, and `ride.vid.queue_stalled` carries
no reason. A row the stand-in provider blocked (`vid_not_configured`, §9)
stays the probe after `VID_*` is set, and a new refusal changes only its
`last_response`, with no new log line. So read the oldest blocked row,
read-only (`dc` as in §5.3):

```bash
dc exec -T db psql -U taxi -d taxi -c 'SET default_transaction_read_only = on' -c "SELECT d.id, d.last_response, d.attempts, d.updated_at FROM vid_deliveries d WHERE d.status = 'blocked' ORDER BY d.created_at LIMIT 1"
```

| `reason` | Result | Likely cause | Action |
|---|---|---|---|
| `vid_not_configured` | `blocked` | `VID_*` is unset, so the stand-in provider is bound | Expected until A1 and #328 (§9) |
| `auth_http_400`, `auth_http_401`, `auth_http_403` | `blocked` | VID refused the client id or secret: wrong, rotated or expired. The research doc's S5 lists a "Taksometru API" key scope valid for at most 90 days; whether it applies to this login is unknown | Get a working credential from the EDS account, put it in `/opt/taxi/.env`, then `dc up -d --wait api` |
| `auth_http_404`, `http_404`, any `auth_http_3xx` or `http_3xx` | `blocked` | `VID_BASE_URL` points at the wrong host, or VID moved the API | Correct `VID_BASE_URL`, then `dc up -d --wait api` |
| `auth_malformed` | `blocked` | VID's login reply arrived but has no usable `access_token` and `expires_in`: VID changed its contract | Compare with VID's developer guide (#328); a code change follows |
| `http_401` | `blocked` | A fresh token was refused for sending: the login works but may not send carriage records | Check the EDS user's rights for the "Taksometri" API |
| `http_403` | `blocked` | VID refused access to the carriage call | Check the EDS user's rights for the "Taksometri" API |
| `http_400` | `rejected` | VID refused the record's data | The ride is missing from VID: nothing calls `revise` yet, so it stays missing until a new revision is written |
| `body_unreadable` | `rejected` | The stored body cannot be decrypted | §3.1 |
| `http_429`, `http_5xx`, `auth_http_429`, `auth_http_5xx` | `retryable` | VID rate limit or outage | None: the row is sent again later (a `pending` row backs off up to 30 min, `VID_BACKOFF_MAX_MS`) |
| `timeout`, `network` | `retryable` | The call or its reply did not complete | None, unless it persists; then check the box's outbound network |
| `receipt_unread` | `retryable` | VID answered 201 but its receipt could not be read | None: the resend gets 409 and the row becomes `delivered` |

After a `blocked` cause is fixed and the api restarted, the next sweep resends
the probe and, once VID accepts it, the queue drains in order with no data
edit.

## 4 · First deploy

1. §1–§3 done: the box answers `ssh deploy@<ip> docker ps`, `/opt/taxi/.env`
   and `/opt/taxi/certs/` are in place, the four Actions secrets exist.
2. Trigger the workflow from a checkout of `main`:

   ```bash
   gh workflow run deploy.yml --ref main
   gh run watch
   ```

   It builds the image for `linux/amd64`, pushes `ghcr.io/linardsb/taxi-api`
   tagged `sha-<12 chars>` and `latest`, copies the four compose files to
   `/opt/taxi`, then on the box: `docker login ghcr.io`, `pull`, **build the
   routing graph** (`run --rm osrm-prep` — a no-op once it exists, §5.5),
   **migrate with the new image**, `up -d --wait`, reloads Caddy, records
   `API_IMAGE_TAG` in `.env`, prunes every image no container uses. The first
   run also creates the `db-data` volume and runs `initdb` with
   `POSTGRES_PASSWORD`, and creates `osrm-data` and builds the graph into it.

   That list is `observed` end-to-end, not read off the file: 2026-09-03 the
   box script was extracted from the workflow exactly as `bash -s` receives it,
   a marker put after every line, and piped to `bash -s` with a `docker` shim
   that drains stdin on `run`/`exec` the way the real CLI does. **All 11
   markers print.** Before the round-2 fix only the first 5 did — the migration
   swallowed the rest of the script and the step still exited 0 (round 2, N1).

   Re-run for #134's added `run --rm osrm-prep` line, 2026-09-29, by a
   different harness: the step's own `run:` text executed by `bash` with an
   `ssh` shim that inserts `echo MARK-n` after every executable line of the
   expanded heredoc and pipes it to `bash -s`, the same draining `docker` shim,
   and a GNU-style `sed -i` shim (the Mac's is BSD). Its rule counts **17**
   markers (it skips comments and `then` lines, so its totals are not
   comparable with the 11 above). Both branches of the tag `if` run to the
   end, exit 0: **14 print** when the box env file already has
   `API_IMAGE_TAG` (the 3 `else`-branch markers are the unreachable ones),
   **16** when it does not (the `sed` line's). The same harness on
   `origin/main`'s script: 13 of 16. **Negative control**: with the
   `</dev/null` removed from the osrm-prep line only **6** print and the step
   still **exits 0** — the #147 failure, reproduced on the new line.
3. **Seed once, by hand:**

   ```bash
   ssh deploy@<ip>
   cd /opt/taxi
   docker compose -f docker-compose.yml -f compose.prod.yml run --rm api node node_modules/@taxi/db/dist/seed/run.js
   ```

   Why once and never on deploy: `seedRiga()` is idempotent and keeps the
   city's `platform_config` row once it exists, but it **re-asserts the zones
   and the tariffs** on conflict. Commission, the debt limit, the dispatch
   phone and the other settings are corrected at `/admin/config` (#20), never
   by a re-seed. **An api image from before #20's settings editor still resets
   the commission to 15 and the debt limit to €50 on every seed run**, so do
   not seed from one after an admin has changed a setting.
   The complaints address (#326) is not on that screen: §5.6 sets it by hand.
4. Verify with §8. Then set the `API_DOMAIN` repo variable so future runs
   check `/health` from the outside themselves.

## 5 · Routine deploy, rollback, by-hand operations

### 5.1 Deploy

Merge to `main`, then `gh workflow run deploy.yml --ref main`. Manual on
purpose: auto-deploy on merge is a decision for after the first hand-triggered
run has succeeded, and CI does not exercise a production boot. When a run
fails, the step name says which half: **build** (the Dockerfile — reproduce
with `docker build -f services/api/Dockerfile .` locally) or **deploy** (the
box — `ssh` in and read `docker compose … logs api`).

Migrations are **forward-only**: the runner applies what `db/migrations` holds
and nothing undoes one. A migration that fails leaves the previous API running
(the `up` never happens) — fix forward.

#### Migration 0019 (#317) — the card-only CHECK

```
LIVE CHANGE
Site / system:   Hetzner box, compose stack (api + Postgres)
Target folder:   none — no files are written; the deploy workflow applies 0019
Files written:   none
Files never touched: .env, compose.prod.yml, Caddyfile
Backup first:    BACKUP_RCLONE_REMOTE=r2crypt: scripts/backup-db.sh (note the time)
Rollback:        none needed if 0019 refuses: the whole migration rolls back and the previous API keeps running (forward-only migrations, above)
Check after:     api /health green; the deploy log has no `cash_rides_in_flight` line
```

0019 adds `rides_payment_method_not_cash_ck` as `NOT VALID` (existing rows are
not scanned or rewritten), then refuses to finish while any cash ride is still
in flight, because such a ride could never change status again under the
CHECK. No SQL is run on the box by hand:

0. Ship the rider build first, so the new build works against both APIs.
   A post-#317 build sends `card`, which the old API also accepts:
   `BOOKABLE_PAYMENT_METHODS` pre-#317 was `['cash', 'card']` (`0a7e41f`,
   `observed` with `git show`). Shipping first does not stop the 400s: any
   device still on a pre-#317 build books with `cash` by default
   (`booking-draft.ts:44` at `0a7e41f`) and gets a 400 on booking once this
   deploy lands, in either order. There is no forced-update gate.
1. Back up (§6) and note the time.
2. Deploy (above).
3. If the deploy fails with `cash_rides_in_flight: <ride ids>`, the whole
   migration has rolled back and the previous API is still running. Each named
   ride must leave the guarded set: its driver finishes it in the driver app,
   or you cancel it through the API (block below), then deploy again. The
   dispatch console is not deployed (§9), so it cannot do this. The guard is
   the check; nobody queries the live database.

   **Finish or cancel.** All eight guarded statuses (`scheduled`, `requested`,
   `offered`, `queued`, `accepted`, `arriving`, `arrived`, `in_progress`) have
   an edge to `cancelled_by_dispatcher` in `ALLOWED_TRANSITIONS`
   (`packages/shared/src/ride-state-machine.ts`), so a dispatcher or admin
   token can cancel any of them. For `arrived` and `in_progress` (driver at
   the pickup, or passenger aboard) let the driver finish instead: `completed`
   is outside the guard, so a finished ride unblocks the deploy without a
   cancel. Cancel the rest.

   ```
   LIVE CHANGE
   Site / system:   api.<domain>, the running api container (the previous image)
   Target folder:   none; one API call per ride id the deploy log names
   Files written:   none
   Files never touched: .env, compose.prod.yml, Caddyfile
   Backup first:    the step-1 backup (note its time)
   Rollback:        none. A cancel cannot be undone: `cancelled_by_*` has no
                    outgoing edge in the state machine, and the rider and driver
                    are notified at once. Restoring the step-1 backup is not an
                    undo: it discards every write made since.
   Check after:     each cancel answers {"ok":true}; deploy again and the log has
                    no `cash_rides_in_flight` line
   ```

   a. Sign in. **Warning before you run it:** a phone the box does not know
      gets a new `rider` row on verify, which is a live write that stays on
      the box (`users.phone` is unique, so that number is then taken). Use
      only the phone of an existing `dispatcher` or `admin` user. The
      token carries the role stored on that row (an OTP sign-in never changes
      a staff row's role); `role` in the request is required by the schema and
      ignored for an existing user.

      ```bash
      curl -sS --fail-with-body -X POST https://api.<domain>/auth/otp/request \
        -H 'content-type: application/json' -d '{"phone":"+371…","role":"rider"}'
      curl -sS --fail-with-body -X POST https://api.<domain>/auth/otp/verify \
        -H 'content-type: application/json' -d '{"phone":"+371…","code":"<6 digits>"}'
      ```

      Read `user.role` in the second answer. Unless it is `dispatcher` or
      `admin`, stop: creating a staff row is a database write this step does
      not cover. Otherwise copy `accessToken`.

   b. Per ride id, `POST /rides/:rideId/cancel` (`ride-lifecycle.controller.ts`,
      roles rider, driver, dispatcher, admin):

      ```bash
      curl -sS --fail-with-body -X POST https://api.<domain>/rides/<rideId>/cancel \
        -H "authorization: Bearer <accessToken>" -H 'content-type: application/json' \
        -d '{"reasonCode":"dispatcher_other","reasonText":"Ride cancelled by Sakta Cab"}'
      ```

      A dispatcher or admin cancel needs a `dispatcher_*` reason code (422
      `cancel_reason_required` without one); `dispatcher_other` needs
      `reasonText`, which is stored for good in `ride_events` and sent to the
      rider, so keep it neutral. An admin token lands as
      `cancelled_by_dispatcher`. 409 `ride_not_cancellable` means the ride has
      already left the guarded set; move to the next id.

   c. Deploy again. The previous API still accepts bookings from the old rider
      app, so the redeploy may name new ride ids; repeat this step for them.

#### Migrations 0020 and 0021 (#319) — carriers, licence cards, history

```
LIVE CHANGE
Site / system:   Hetzner box, compose stack (api + Postgres)
Target folder:   none — no files are written; the deploy workflow applies 0020 and 0021
Files written:   none
Files never touched: .env, compose.prod.yml, Caddyfile
Backup first:    BACKUP_RCLONE_REMOTE=r2crypt: scripts/backup-db.sh (note the time) — required: 0020 renames a column
Rollback:        restore that backup (§6.3); an image rollback alone fails against the renamed column
Check after:     api /health green; GET /admin/drivers answers 200 with an admin token
```

0020 adds `carriers`, the two version tables and the car's licence-card
columns, and **renames** `drivers.fleet_id` to `drivers.carrier_id` (a column
no code wrote, null on every row). The rename is not additive: an api image
from before #319 selects `fleet_id` and fails on every `drivers` read once
0020 has run. That happens twice:

- between the migration and the container swap of this deploy, so deploy
  with no ride in progress;
- after an image rollback (§5.2) to a pre-#319 tag, which is why the rollback
  here is the restore of §6.3, from the backup taken first.

0021 adds the triggers: every change to a carrier or a car copies the
previous row into `carrier_versions` / `vehicle_versions`, and a carrier can
no longer be deleted. No SQL is run on the box by hand.

The Rīga seed gains a placeholder carrier
(`00000000-0000-4000-8000-000000000301`, `pending`, licence expired
2000-01-01). Do **not** re-seed the box to get it: a re-seed also re-asserts
the zones and the tariffs (§4 step 3), and production does not need
the placeholder. Real carriers go in through `POST /admin/carriers` with an
admin token; a carrier can then be corrected (`PATCH /admin/carriers/:id`)
but never deleted. Its status moves only through
`PUT /admin/carriers/:id/approval` (migrations 0024 and 0025 below).

#### Migrations 0022 and 0023 (#319) — driver licence data, `PERSONAL_DATA_KEY`

```
LIVE CHANGE
Site / system:   Hetzner box, compose stack (api + Postgres)
Target folder:   /opt/taxi
Files written:   .env (already there) — one added line, PERSONAL_DATA_KEY, by hand, BEFORE the deploy
Files never touched: compose.prod.yml, Caddyfile
Backup first:    BACKUP_RCLONE_REMOTE=r2crypt: scripts/backup-db.sh (note the time)
Rollback:        image rollback (§5.2); the new columns and the added line stay
Check after:     api /health green; GET /admin/drivers answers 200 with an admin token
```

**Set the key first.** Generate it (`openssl rand -hex 32`), store it in the
password manager, then add it to the env file (§3, §3.1). Without it the new
api does not start and the deploy fails, naming the variable.

0022 adds four columns to `drivers` and the `driver_licence_versions` table.
It is additive: an older api image ignores both, so an image rollback works.
0023 adds the trigger that copies a driver's previous licence data and carrier
into `driver_licence_versions` when one of them changes. No SQL is run on the
box by hand.

#### Migrations 0024 and 0025 (#319) — approval decisions

```
LIVE CHANGE
Site / system:   Hetzner box, compose stack (api + Postgres)
Target folder:   none — no files are written; the deploy workflow applies 0024 and 0025
Files written:   none
Files never touched: .env, compose.prod.yml, Caddyfile
Backup first:    BACKUP_RCLONE_REMOTE=r2crypt: scripts/backup-db.sh (note the time)
Rollback:        image rollback (§5.2); the new table and its triggers stay
Check after:     api /health green; GET /admin/carriers answers 200 with an admin token
```

0024 adds the `approval_decisions` table and its two enums; 0025 adds the
triggers that refuse UPDATE, DELETE and TRUNCATE on it. Both are additive: an
older api image ignores the table, so an image rollback works. No SQL is run
on the box by hand.

A carrier's status moves only through `PUT /admin/carriers/:id/approval` with
an admin token and a body such as
`{ "decision": "approve", "reasonCode": "approve_checks_passed", "reasonText": "…" }`.
Each call records an `approval_decisions` row with the reason and the admin.

#### The licence gate (#319) — approved drivers stop until their licence data is in

```
LIVE CHANGE
Site / system:   Hetzner box, compose stack (api + Postgres), through the api's admin routes
Target folder:   none — no files are written, and the gate has no migration of its own
Files written:   none
Files never touched: .env, compose.prod.yml, Caddyfile
Backup first:    BACKUP_RCLONE_REMOTE=r2crypt: scripts/backup-db.sh (note the time)
Rollback:        image rollback (§5.2): the older api checks approval only; the entered data stays
Check after:     GET /dispatch/drivers with an admin token lists every driver expected to work
```

From this release an approved driver works only with all of: an active carrier
whose ATD licence has not expired, a register number and person code, and a
car in service whose licence card has not expired. Drivers approved earlier
are not exempt: without the data they cannot go online, are offered nothing
and cannot be assigned, while `/health` stays green.

Enter the data with an admin token, in this order:

1. `POST /admin/carriers`, once per carrier.
2. `PUT /admin/carriers/:id/approval`, once per carrier.
3. `PATCH /admin/drivers/:id`: the driver's carrier and licence data.
4. `PATCH /admin/vehicles/:id`: the car's licence card, or the car's form at
   `/admin/drivers`.

The request bodies are in `driver-device-day.md` step 1. The values there are
made up; here they are the real ones, so keep the person code out of notes,
chat and shell history. A driver who is already approved needs no new approval.

**When:** before the deploy if the running image already has these routes (it
was built from #353 or later), so that no driver stops. Otherwise straight
after the deploy, at a time when no driver is needed until the data is in.

**Check:** `GET /dispatch/drivers` lists only drivers who may work. After the
deploy, compare it with the drivers you expect; one who is missing lacks an
item above.

Later, a driver who changes a car's plate clears that car's licence card:
repeat step 4 for that car. If they were online and have no other car with a
valid card, the api has taken them offline, so once the card is recorded they
must go online again in the app: until then `GET /dispatch/drivers` lists them
with `status: offline`.

The `Caddyfile` is bind-mounted and Caddy reads it at start only; `up` does
not recreate a service because a mounted file's *content* changed. The
workflow therefore runs `caddy reload` after `up` — zero-downtime, a no-op
when the file is unchanged. A Caddyfile edited by hand on the box needs the
same command (§5.3).

### 5.2 Rollback

Every deployed image stays on ghcr.io under its `sha-…` tag. The box does
**not** keep the previous one: each deploy ends with `docker image prune -af`,
which removes every image no container is using, so a rollback is a re-pull
(the `pull` below), not a local switch. That pull works without a `docker
login` because the deploy leaves `GHCR_TOKEN` in `deploy`'s
`~/.docker/config.json` (§1.4) — deliberate, and the reason the script does not
log out. If the PAT has been rotated since the last deploy, `docker login
ghcr.io` by hand first. To go back one deploy:

```bash
cd /opt/taxi
sed -i 's/^API_IMAGE_TAG=.*/API_IMAGE_TAG=sha-<previous>/' .env     # the previous run's tag is in its Actions log
docker compose -f docker-compose.yml -f compose.prod.yml pull api
docker compose -f docker-compose.yml -f compose.prod.yml up -d --wait api
```

**Rolling back past #134** (to an image from before OSRM): that image refuses
to boot in production unless the host file carries #13's routes switch set to
`true` — which is why §3 says to keep that line until the first OSRM deploy has
passed §8. The `osrm` services stay up and are simply unused by the old api.

If the deploy being rolled back **also shipped a migration**, the old code
runs against the new schema. Additive migrations (a new nullable column, a new
table) are fine; a destructive one is not, and the honest rollback is a restore
from the backup taken before the deploy (§6.3). Take one by hand before any
migration that drops or renames: `BACKUP_RCLONE_REMOTE=r2crypt: scripts/backup-db.sh`.

### 5.3 By hand on the box

```bash
cd /opt/taxi
alias dc='docker compose -f docker-compose.yml -f compose.prod.yml'
dc ps                              # what is running, and health
dc logs -f --tail 200 api          # structured JSON events (see .claude/references/logging-standard.md)
dc restart api
dc exec db psql -U taxi -d taxi    # the database
dc run --rm api node node_modules/@taxi/db/dist/migrate-run.js   # migrate without a deploy (no-op when current)
dc exec -T caddy caddy reload --config /etc/caddy/Caddyfile        # after a by-hand Caddyfile edit; the deploy does this itself
dc logs --tail 50 osrm-prep        # when the graph was built, or why it failed
dc exec osrm cat /data/graph/READY # the graph's build time (UTC)
```

### 5.4 Switch the SMS provider

`SMS_PROVIDER` is the only thing that selects a vendor (#137), so a switch is
one line in `/opt/taxi/.env` plus a restart. **No image change and no deploy**
— which is also why §5.2's image rollback is not the procedure to reach for if
this goes wrong; step 7 below is.

**Before the retirement image is ever deployed — the one-time pre-step.** A box
running today most likely has *no* `SMS_PROVIDER` line at all: the template in
§3 omitted it until this ticket added it. Once the retirement lands, an absent
line means `stub`, and `smsProviderFactory` refuses to boot on `stub` — the
container crash-loops, the previous one is already gone, and the API is down
until someone edits the file. `up -d --wait` fails the deploy step loudly
rather than leaving a broken stack running, but the outage is real and starts
at the deploy, not at the first SMS.

The remedy is ordering and it is free, because `SMS_PROVIDER=twilio` was
**already valid before the retirement** and already bound Twilio. So:

```bash
ssh <box> "grep -c '^TWILIO_[A-Z_]*=..*' /opt/taxi/.env"   # must print 3
```

Naming a kind makes that kind's whole group required in **every** environment,
so setting the selector on a box with two of three `TWILIO_*` variables would
cause exactly the outage the pre-step exists to prevent — and would do it
*before* the retirement, when nobody is watching for it. A running box should
have all three (under the old default, one lacking them would already be
refusing to boot), but check rather than assume. Then set `SMS_PROVIDER=twilio`
in `/opt/taxi/.env`, `up -d --wait api`, and confirm `/health` still answers.
Behaviour is unchanged; the retirement is then a no-op on the box.

**The switch itself:**

1. **Preconditions.** `docs/research/sms-bakeoff-scorecard.md`'s **Verdict**
   section is filled in and names this vendor. The account is funded with more
   than one month's segments. For `budgetsms` specifically: scorecard **row 16**
   — the endpoint is GET-only, so the `handle` API secret *and every OTP body*
   travel in the URL — has been read and accepted as a decision, not
   discovered afterwards.
2. **Add the incoming group** to `/opt/taxi/.env` (`BULKGATE_*`, `BUDGETSMS_*`
   or `TWILIO_*`; all keys of that group or none — four for BudgetSMS, three
   for the others). **Do not remove the outgoing vendor's group** — it is the
   rollback in step 7, and removing it makes step 7 a two-edit job under
   pressure.
3. **Flip** `SMS_PROVIDER` to the new kind. One line, one value.
4. **Restart:**
   ```bash
   cd /opt/taxi
   docker compose -f docker-compose.yml -f compose.prod.yml up -d --wait api
   ```
   `--wait` fails the command on a crash loop rather than leaving one running
   (compose 5.1.0). A non-zero exit here means the schema refused the config —
   read `dc logs api` against §8.3's table, which quotes every SMS refusal
   verbatim.
5. **Verify from the log, before any rider does:**
   ```bash
   docker compose -f docker-compose.yml -f compose.prod.yml logs api | grep -c auth.sms.provider_bound
   ```
   **Expect `2`**, both lines naming the new kind. Two because `AuthModule` and
   `NotificationsModule` each bind the factory — OTP and ride SMS are separate
   bindings of the same function. `observed` 2026-09-21: a production container
   with `SMS_PROVIDER=bulkgate` printed exactly two, both
   `provider: 'bulkgate'`. **One line means only one SMS path switched** and is
   the signal to roll back at step 7 rather than to investigate in production.
6. **One live OTP** to a handset on each operator you care about, checking the
   sender string and the body render. **Owed to #137's verdict loop, not
   performed here** — it needs a funded account and an LV SIM, which the
   machine this procedure was written on does not have.
7. **Rollback.** Flip `SMS_PROVIDER` back to the outgoing kind (its credentials
   are still in the file, per step 2), `up -d --wait api`, re-run step 5's
   count and confirm both lines name the old kind again. No image change is
   involved, so **§5.2 is not the procedure** — reaching for it would re-pull
   an image that is not the problem. Steps 1-5 and this rollback's mechanics
   were exercised against a real container; the *live* rollback under real
   traffic is **untested**, for the same reason step 6 is owed.

### 5.5 The routing graph (OSRM, #134)

Routes come from `osrm-routed` on a graph built from Geofabrik's Latvia
extract. Two services in `compose.prod.yml`: **`osrm-prep`** builds the graph
into the `osrm-data` volume (download → `osrm-extract` → `osrm-partition` →
`osrm-customize`, the MLD pipeline) and exits; **`osrm`** serves it. The api
`depends_on` `osrm` healthy, and `osrm`'s healthcheck is a real Rīga route, so
an api never starts against a routing server that cannot route.

**First build — hands-off.** The deploy runs `run --rm osrm-prep` before the
migration; on a box with no graph that step downloads and builds it, bounded by
the job's 20 min rather than `up`'s 120 s. It builds into `/data/next` and swaps
it in only after every step succeeded, so a failed download or build fails the
step with the old stack still running.

That sequence is `observed` end to end on 2026-09-29 through this overlay, on
the laptop, fresh project and fresh volumes, an image built from #134's branch,
and a host env file from §3 that still carried #13's old switch line: `run --rm
osrm-prep` exit 0 in 61 s (download and build), `run --rm api …migrate-run.js`
exit 0 in 7 s, `up -d --wait --wait-timeout 120` (api, osrm, osrm-prep; not
Caddy, which needs the certs) exit 0 in 8 s with api, osrm, db and redis
healthy and osrm-prep `Exited (0)`; a seeded quote Old Town → RIX through that
api priced off 10 851 m. A second `up`, the routine-deploy shape, exit 0 in 2 s.

What it costs, all `observed` on 2026-09-29 on a **laptop, not the box**
(Intel Mac, Docker VM with 4 CPUs / 7.75 GiB, image `v26.4.0`, extract
`latvia-latest.osm.pbf` of 140 652 214 bytes downloaded that day):

| Step | Wall | Peak RSS |
|---|---|---|
| `osrm-extract` (car profile) | 46 s | 1 315 884 kB (`time -v`) |
| `osrm-partition` | 8 s | 293 852 kB |
| `osrm-customize` | 3 s | 256 256 kB |
| whole first `up -d --wait osrm` on an empty volume, download included | 81 s | — |
| forced rebuild (`OSRM_REBUILD=1`) with `osrm` still serving | 207 s | — |
| second `up` (graph present, prep a no-op) | 2 s | — |
| `osrm-routed` serving, after a few routes | — | 257 368 kB `VmRSS` |

The graph on disk is 370.5 MB (`du`, same run). The 81 s and 207 s differ by
more than the extract — the download is the unmeasured variable, so budget
from the slower. On the CX22's 2 vCPU the extract is `derived` at ~92 s
(46 s × 4/2 CPUs, **if** it is CPU-bound and scales linearly — not measured),
and its ~1.3 GB peak runs beside a stack of ~1 GB (`expected`, #134's issue estimate) inside
4 GB. **Record the box's own figures here after the first deploy**: `dc logs
osrm-prep | grep -E 'peak bytes|RAM'` and `dc exec osrm grep VmRSS
/proc/1/status`.

**Refresh** — OSM edits (a new street, a changed one-way) reach routes only
through a rebuild. Monthly is plenty for a pilot; nothing schedules it:

```bash
cd /opt/taxi && alias dc='docker compose -f docker-compose.yml -f compose.prod.yml'
dc run --rm -e OSRM_REBUILD=1 osrm-prep </dev/null   # builds beside the live graph
dc restart osrm                                       # loads the new one; routes fail meanwhile (below)
dc exec osrm cat /data/graph/READY                    # the new build time
```

The restart is a short routing outage: `observed` 2026-09-29 on the laptop
stack, a poller hitting a route every ~0.2 s saw 5 failures spread over 2
wall-clock seconds, then only successes. A quote in that window fails (the
quote path does not negative-cache), so refresh outside busy hours.

A failed refresh leaves the old graph serving (`observed` 2026-09-29: a 404
from the download URL exited 1 and `READY` kept its earlier timestamp).

**No stale stub quotes — nothing to flush.** The quote cache holds a route
for `MAPS_ROUTE_CACHE_TTL_SECONDS` (24 h default), and before #134 its keys did
not say which provider priced them: `observed` 2026-09-29 against the dev
Redis, a production-mode api bound to OSRM quoted Old Town → RIX at €13.94 —
the stub's figure, read from a cached `v1` key. #134 moved the keys to `v2`
(`caching-maps.provider.ts`), so the first OSRM deploy never reads a stub-era
entry; the old keys expire unread within the TTL.

**Locally**, for real routes in dev: build the graph in a directory under
`$HOME` (the Docker VM does not share the scratchpad), run it, set
`OSRM_URL=http://localhost:5000` in the root env file:

```bash
I=ghcr.io/project-osrm/osrm-backend:v26.4.0
curl -fL -o latvia.osm.pbf https://download.geofabrik.de/europe/latvia-latest.osm.pbf
docker run --rm -v "$PWD:/data" $I osrm-extract -p /opt/car.lua /data/latvia.osm.pbf
docker run --rm -v "$PWD:/data" $I osrm-partition /data/latvia.osrm
docker run --rm -v "$PWD:/data" $I osrm-customize /data/latvia.osrm
docker run -d --name osrm -p 5000:5000 -v "$PWD:/data:ro" $I osrm-routed --algorithm mld /data/latvia.osrm
```

### 5.6 Set the complaints address and the dispatch phone (before the pilot opens)

```
LIVE CHANGE
Site / system:   Hetzner box, Postgres: the one row of platform_config
Target folder:   none — no files are written; /opt/taxi is only where the commands run
Files written:   none
Files never touched: .env, compose.prod.yml, Caddyfile
Backup first:    BACKUP_RCLONE_REMOTE=r2crypt: scripts/backup-db.sh (note the time); also write down both values step 1 prints
Rollback:        step 2 again with the old and the new value swapped
Check after:     step 3: the row reads as intended and the log grep prints nothing
```

The seed's values are placeholders. Riders see the first one under «Noteikumi
un sūdzības» in the app and on the tracking page (#326), beside a promise of a
reply within 15 working days, and mail to `.invalid` is never delivered. The
tracking page's call button dials the second. An admin can also change the
dispatch phone at `/admin/config` (#20); no admin screen or api route edits the
complaints address, so this section is the only way to set it.

**A badly formed value stops more than its own screen.** Every read checks the
whole row, so a mistyped address or number also stops price quotes, dispatch,
the tracking page, the rider's trip card and `/admin/config` itself, at once
and without a restart, until step 2 puts the old value back. So a phone number
that is badly formed cannot be repaired at `/admin/config`, only here. The
address is a bare one (`name@domain`: no spaces, no `mailto:`, no `<>`),
written in plain Latin letters only: no Latvian letters on either side of the
`@`. `sudzibas@sakta.lv` is accepted; `sūdzības@sakta.lv` and
`sudzibas@sūdzības.lv` are refused, so they stop all of the above. The phone is
`+` and digits only. Do this with no ride in progress.

1. Read the row (read-only). One row prints:

   ```bash
   cd /opt/taxi && alias dc='docker compose -f docker-compose.yml -f compose.prod.yml'
   dc exec -T db psql -U taxi -d taxi -c 'SET default_transaction_read_only = on' -c 'SELECT complaints_email, dispatch_phone FROM platform_config'
   ```

2. Replace each value, naming the old one. An admin may already have changed the
   phone, so take its old value from step 1. Each command answers `UPDATE 1`;
   `UPDATE 0` means the old value did not match and nothing changed:

   ```bash
   dc exec -T db psql -U taxi -d taxi -c "UPDATE platform_config SET complaints_email = '<new address>' WHERE complaints_email = 'placeholder-sudzibas@example.invalid'"
   dc exec -T db psql -U taxi -d taxi -c "UPDATE platform_config SET dispatch_phone = '<new number>' WHERE dispatch_phone = '<the number step 1 printed>'"
   ```

3. Check (read-only). Run step 1's `SELECT` again and compare it letter by
   letter. Wait 15 seconds, then look for failures of the dispatch loop, which
   reads the row every second. The command prints nothing when all is well:

   ```bash
   dc logs --since 10s api | grep -A3 'dispatch.sweep.pass_failed'
   ```

   A failure prints as four lines, repeated every second: the event, the loop
   step (`pass`), the `reason`, which names the bad field (here
   `complaintsEmail` or `dispatchPhone`), and the time. Any output: roll back
   at once with step 2. Last, send a mail to the new address from outside,
   confirm that it arrives, and confirm who reads that mailbox.

## 6 · Backups and restore

Redis is not backed up: presence, live positions and idempotency keys are
rebuilt or expire, and every piece of dispatch state is a `ride_offers` row in
Postgres, so a restart strands nothing. **Postgres is the ledger** — rides and
money — and it is backed up nightly, off the box.

**Backups are a disaster-recovery window, not the retention store** (#320, G7).
The script keeps 30 days remote and 7 days local (`observed`:
`KEEP_REMOTE_DAYS=30`, `KEEP_LOCAL_DAYS=7` at `scripts/backup-db.sh:27-28`,
2026-12-25). The primary database is the store that keeps ride records for
five years (Autopārvadājumu likums 35.² (6)); nothing purges protected data
until lawyer question E3 is answered. The one purge that runs is the api's
hourly delete of `staff_access_log` rows older than 365 days (FPDAL 37).

### 6.1 Install

**The bucket is `sakta-backups-eu`, locked to R2's EU jurisdiction (P4, #320),
and it does not exist yet.** Do not set a box up on `sakta-backups`, the bucket
of the 2026-09-16 rehearsal: that one has only the WEUR location hint, which is
"a best effort and not a guarantee". A jurisdiction "guarantee[s] objects in a
bucket are stored within a specific jurisdiction", and it cannot be added to an
existing bucket (Cloudflare,
`developers.cloudflare.com/r2/reference/data-location/`, read 2026-12-25).

```
LIVE CHANGE
Site / system:   Cloudflare R2 (new bucket, new token), the Hetzner box (rclone config, crontab)
Target folder:   ~/.config/rclone/ on the box, as deploy
Files written:   ~/.config/rclone/rclone.conf (by `rclone config`), deploy's crontab
Files never touched: .env, compose.prod.yml, Caddyfile, scripts/backup-db.sh
Backup first:    none — this installs the first backup; §7 says nothing is deployed
Rollback:        remove the cron line and the two remotes; the old bucket is not touched
Check after:     the two listings below, then §6.2 against the new bucket
```

First, from a machine logged in to the Cloudflare account, create the bucket:

```bash
npx wrangler r2 bucket create sakta-backups-eu --jurisdiction eu
```

Then create an R2 API token (Object Read & Write, scoped to `sakta-backups-eu`)
and save it in the "Sakta R2 backups" password-manager entry in place of the
old one. The crypt passphrase in that entry stays the same.

On the box, as `deploy`. Two rclone remotes: `r2` is the R2 account, and
`r2crypt` wraps the `sakta-backups-eu` bucket in it so that every dump is
encrypted on the box before it leaves (#149) —
a dump is every rider's and driver's name, phone number and address, and until
#149 the bucket's API token was the only thing protecting it. The script, the
cron line and the by-hand backup (§5.2) only ever name `r2crypt:`.

```bash
sudo apt-get install -y rclone                       # no postgresql-client: the sanity check runs pg_restore in the db container, like §6.2's restore
rclone config                                        # new remote → s3 → provider Cloudflare (R2) → the R2 token from the password-manager entry → endpoint https://<account id>.eu.r2.cloudflarestorage.com (the .eu. is required for this bucket); name it r2. Watch the provider prompt: it takes free text, so a typo saves silently and behaves as generic S3
rclone config update r2 no_check_bucket true         # NOT optional — without it every upload dies 403 on CreateBucket; see below
rclone config                                        # new remote → crypt → remote r2:sakta-backups-eu → filename encryption standard → directory names encrypted → password: y, the passphrase → password2 (salt): n → name it r2crypt
crontab -e
```

Both secrets come from the **"Sakta R2 backups"** password-manager entry: an
R2 API token (Object Read & Write, scoped to the `sakta-backups-eu` bucket)
and the crypt passphrase. The passphrase also exists as a printed copy at home —
the custody decision on #149, 2026-09-12. **A lost passphrase is a lost
backup**: nothing on Cloudflare's side can open a dump, so the passphrase must
never live in one place only. There is no salt (`password2` left blank), so it
is one secret to keep, not two.

**The passphrase in the entry dates from 2026-09-16 and is the second one.**
The first pair — the token `sakta-backups-box` and the passphrase generated
alongside it — was pasted into a Slack channel hours after §6.2's rehearsal created them.
The token was deleted (`rclone lsf` then answering 401 on both remotes,
`observed`); the passphrase was retired, because a passphrase cannot be
revoked, only abandoned. The single object encrypted under it was deleted from
the plain side, and the rehearsal was re-run end to end under the new pair.

**That this cost a regeneration and not a breach is the whole of #149.** The
only thing ever encrypted under the leaked passphrase was a development seed
dump; nothing real had been backed up, because there is no box. After the first
nightly cron the same paste hands every reader of that channel every rider's
and driver's name, phone number and address. The token alone would not — that
is what the crypt layer buys — but the two together do, which is the argument
for never putting them in the same message.

The two are not equally replaceable, and that should decide how carefully each
is handled. A **token** is cheap: delete, mint another, nothing is destroyed.
A **passphrase** is cheap only while the bucket holds nothing you need — after
the first real dump, changing it orphans every backup written under the old
one, and losing it orphans them just as completely. Generate it in the password
manager itself, so it never lands somewhere that has to be cleaned up
afterwards.

To revoke an R2 token, **do not look on the R2 pages** — they offer no delete.
R2 tokens are account API tokens, listed at
`dash.cloudflare.com/<account id>/api-tokens` (Account home → Manage Account →
Account API Tokens), where the row's ⋮ menu has Roll and Delete. The R2 token
edit screen has neither, and saving it changes nothing about the leaked pair.
Prefer Delete over Roll for an exposed R2 token: Roll replaces the Secret
Access Key but the Access Key ID is the token's own id and survives, so a
rolled token is only half-rotated. Confirm the revocation rather than assuming
it — `rclone lsf r2:sakta-backups-eu` must answer `401 Unauthorized`
(`observed` 2026-09-16 on the old bucket, both remotes, immediately after the
delete).

Do not delete the *bucket* in response to a leaked token. It is the backup
destination this whole section is built on, recreating it needs Admin scope
that the box's token does not have, and the token would still exist — pointed
at a name you intend to reuse.

On the box,
`~/.config/rclone/rclone.conf` then holds the token and the passphrase
*obscured*, not encrypted — `rclone reveal` prints them back — so the file is
a secret too; rclone creates it 0600 (`observed` 2026-09-12, rclone v1.75.1),
leave it that way. The bucket is created with wrangler, not `rclone mkdir`,
because an Object Read & Write token cannot create buckets. The old bucket was
made the same way (`wrangler r2 bucket create sakta-backups --location weur`,
`observed` 2026-09-12, WEUR).

That same token scope is why `no_check_bucket` is not optional. rclone's S3
backend issues a `CreateBucket` before its first upload to a bucket it has not
seen, R2 refuses it at this scope, and the copy dies without ever attempting
the object — `observed` 2026-09-16, three identical retries of
`api error AccessDenied: Access Denied` on `operation error S3: CreateBucket`.
Setting the flag and repeating the same command with the same token and the
same file put the object in the bucket, which `rclone lsf` then listed. The
failure is worth recognising because it names the wrong operation: nothing in
the message mentions the upload, and `rclone lsf` against the same remote
succeeds throughout, so the token looks fine.

Add:

```
0 3 * * * BACKUP_RCLONE_REMOTE=r2crypt: /opt/taxi/scripts/backup-db.sh >> /var/log/taxi/backup.log 2>&1
```

Then run it once by hand, read the log line, and look at the bucket from both
sides — this is the check that the encryption is actually in the path:

```bash
rclone lsf r2crypt:            # taxi-<UTC stamp>.dump — the real name, because this side has the passphrase
rclone lsf r2:sakta-backups-eu # the same object under a base32 name. If THIS side shows taxi-…, a dump went up readable: delete it, fix the cron line
```

The second listing is also the check on the EU lock: through a jurisdiction's
endpoint "you will not be able to access R2 resources outside of that
jurisdiction" (same Cloudflare page), so a bucket that lists there is in it.

`observed` 2026-09-16 against the old `sakta-backups` bucket, rclone v1.75.1
(§6.2's rehearsal, a development dump — the box does not exist yet):

```
$ rclone lsf r2crypt:
taxi-20260916T195224Z.dump
$ rclone lsf r2:sakta-backups
co8g5ombu73aanpp6aljt8k9k94sf2e786u3l7nb31sur2b2pm6g
```

That is the whole check: one object, two names. The plain side's 52 characters
are base32 and carry nothing — not the stamp, not the extension. The object's
first five bytes are `52 43 4c 4f 4e` (`RCLON`, rclone's crypt magic) where a
dump would read `50 47 44 4d 50` (`PGDMP`), and `pg_restore --list` on it exits
1 rather than printing a table of contents.

What the script does: `pg_dump -Fc` inside the `db` container →
`/var/backups/taxi/taxi-<UTC stamp>.dump` → refuses to upload a dump with no
`geozones` table → `rclone copy` to `r2crypt:` (content and name encrypted on
the way out) → prunes remote copies older than 30 days and local ones older
than 7. Cloudflare R2's free tier (10 GB) holds years of dumps at pilot size —
`observed` 57 KB for a 24-ride development database (§6.2); crypt adds a
32-byte header plus 16 bytes per 64 KiB block (rclone's documented file
format), which changes nothing here. On R2 that came to 48 bytes on a
57 015-byte dump — `observed` 2026-09-16, 57 015 plaintext against 57 063
stored, and `derived` 32 + 16 = 48 because 57 015 < 64 KiB is a single block.

Once §6.2 has passed against `sakta-backups-eu`, delete the old `sakta-backups`
bucket and its token. Look before deleting: it should hold one object, the
development dump (`observed` 2026-09-16, §7). R2 deletes only an empty bucket,
so empty it first through the plain remote, which needs no passphrase:
`rclone delete r2:sakta-backups`, then `rclone lsf r2:sakta-backups` lists
nothing. Then delete the bucket in the dashboard, and its token. Then change the R2 row of
`docs/research/gdpr-platform-obligations.md` from the WEUR hint to the EU
jurisdiction.

### 6.2 Restore rehearsal — do this once, then after any Postgres upgrade

**A backup that has never been restored is not a backup.** And since #149 the
bucket holds ciphertext, so the rehearsal also proves that the *passphrase* in
the password manager still opens it. Run it from a machine that is not the box
— the laptop — starting from nothing but the "Sakta R2 backups" entry: that is
the situation a dead box leaves you in. Do not copy `rclone.conf` over from
the box; configure both remotes by hand from the entry, exactly as §6.1 says.

Provenance so far. The restore half was run on 2026-08-25 against the local
compose Postgres with the same image tag, dump format and restore flags
(`observed`): a 57 015-byte dump, `pg_restore` exit 0, restored counts
identical to the source (4 geozones, 24 rides, 10 applied migrations),
`PostGIS_Full_Version()` answering `3.4.3`. The crypt half was run on
2026-09-12 with rclone v1.75.1 against a crypt remote wrapping a local
directory in place of R2 (`observed`): a second `rclone.conf` built from only
the passphrase copied the dump back byte-identical, and the plain side listed
one base32 name, not `taxi-…`.

The block below then ran end to end against the old `sakta-backups` bucket —
`observed` 2026-09-16, laptop, rclone v1.75.1, logged in §7. What that run
does and does not cover:

- **Not covered.** `sakta-backups-eu`, its token and its `.eu.` endpoint: the
  bucket does not exist yet (§6.1). Run the block once against it.
- **Covered.** The R2 token, the bucket, the crypt remote, and this
  document's own instructions. Two configs were involved, and they prove
  different halves. The **first** was built on a laptop that had never held an
  `rclone.conf` — the strict form of "a machine that is not the box", since
  there is no box to copy one from — with the token pasted in from the
  dashboard and the passphrase from the file it had just been generated into —
  a file on the Desktop, which is one of the two routes that then leaked them,
  and why §6.1 now says to generate the passphrase inside the password manager.
  It did the upload, both `lsf` sides, and `rclone delete --min-age 30d`
  (exit 0; the 1-day-old dump correctly survived it). The **second** reused
  that token and
  rebuilt only the crypt layer, from the passphrase file and nothing else;
  that is the config that downloaded the dump back, `cmp` exit 0 against the
  source. So the passphrase alone is shown to open the ciphertext, and the
  token is shown to work from a fresh machine — but no single config here
  was built twice from scratch end to end.
- **Not covered.** `scripts/backup-db.sh` itself. It runs `docker compose -f
  docker-compose.yml -f compose.prod.yml`, which does not exist on a laptop,
  so the dump was taken by hand with the script's own flags (`pg_dump -U taxi
  -d taxi -Fc` inside the `db` container) and the script's exact `rclone copy`
  and `rclone delete` lines were run against the result. The script end to end
  is covered only by PR #197's shim run, never on R2.
- **Not covered.** Production data — there is none. The dump was the
  development seed, so the counts in §7's log are the seed's, not a fleet's.

That development dump is still in the old bucket, and is the only object
there. The box never writes to or prunes that bucket, so the dump goes when the
bucket is deleted (§6.1).

**The figures above are the second run.** The first, hours earlier, used the
secrets that then leaked (§6.1); its object was deleted from the plain side —
`rclone delete r2:sakta-backups/<base32 name>`, which needs no passphrase —
because nothing could open it once the passphrase was retired. The whole block
was then repeated under the new pair, which is where every number here comes
from. The two runs agreed on everything that is not a name: same 57 015-byte
dump, same +48 stored, same counts.

That the sequence survived a full secret rotation mid-way is worth one line of
reassurance: nothing in it depends on a particular token or passphrase, so the
box can rotate either at any time. Only the objects already written are bound
to the passphrase — which is the reason §6.1 asks you to treat the two secrets
so differently.

```bash
sudo apt-get install -y rclone      # laptop: brew install rclone
rclone config                       # r2 and r2crypt, from the password-manager entry, exactly as §6.1 — including `rclone config update r2 no_check_bucket true`
rclone copy "r2crypt:$(rclone lsf r2crypt: | sort | tail -1)" /tmp/
dump=$(ls -t /tmp/taxi-*.dump | head -1)
cd <repo root>                      # laptop: the dev compose, `docker compose up -d --wait` first
alias dc='docker compose'           # on the box instead: cd /opt/taxi; alias dc='docker compose -f docker-compose.yml -f compose.prod.yml'
dc exec -T db psql -U taxi -d postgres -c 'CREATE DATABASE taxi_restore'
dc exec -T db pg_restore -U taxi -d taxi_restore --no-owner < "$dump"
dc exec -T db psql -U taxi -d taxi_restore -c 'SELECT count(*) FROM geozones'        # → 4
dc exec -T db psql -U taxi -d taxi_restore -c 'SELECT count(*) FROM rides'           # → matches production
dc exec -T db psql -U taxi -d postgres -c 'DROP DATABASE taxi_restore'
rm /tmp/taxi-*.dump                 # the laptop now holds production data readable; do not leave it there
```

Record the date, the machine and the counts in §7's log.

### 6.3 A real restore

Only after §6.2 has been done at least once. Stops the API — nothing writes
while the database is replaced:

```bash
cd /opt/taxi
alias dc='docker compose -f docker-compose.yml -f compose.prod.yml'
dc stop api caddy
# Erasures (#320) made after the dump would come back with it: export them first.
dc exec -T db psql -U taxi -d taxi -c "\copy (select user_id, erased_at, addresses_erased from erasure_requests) to stdout with (format csv)" > /tmp/erasures-<stamp>.csv
dc exec -T db psql -U taxi -d postgres -c 'DROP DATABASE taxi' -c 'CREATE DATABASE taxi'
dc exec -T db pg_restore -U taxi -d taxi --no-owner < /tmp/taxi-<stamp>.dump
dc run --rm api node node_modules/@taxi/db/dist/migrate-run.js   # no-op if the dump is current; applies anything newer
dc run --rm -T api node dist/features/privacy/reapply-erasures.js < /tmp/erasures-<stamp>.csv   # erases every listed rider again
dc up -d --wait
```

Then §8.1. Rides that happened after the dump was taken are gone; say so in the
support thread if a driver asks about one.

The re-apply runner inserts each exported row whose user exists in the
restored database, keeping its `erased_at`, then erases every rider in
`erasure_requests` again; it prints the count and the number of file rows with
no user. Running it twice changes nothing. If the database itself is lost and
there is nothing to export, erasures made after the dump survive only in the
operator's own record of erasure requests (§6.4): re-run `erase:rider` for
each one after the restore. `scripts/erasure-restore-rehearsal.sh` rehearses
this sequence against the local compose Postgres.

### 6.4 Erase a rider (#320)

```
LIVE CHANGE
Site / system:   the production api (POST /admin/riders/:id/erasure), which writes Postgres
Target folder:   none — run from the laptop against the api's public URL
Files written:   none
Files never touched: .env, compose.prod.yml, Caddyfile
Backup first:    none needed; the change cannot be undone, so check the rider id twice
Rollback:        none — an erasure is permanent by design (GDPR art. 17)
Check after:     the response body; the rider's app is signed out on its next request
```

A rider asks for their data to be erased. Find their user id from the phone
they wrote from: `GET /customers/lookup?phone=<phone>` with the same admin
token answers it as `userId` (the read is logged in `staff_access_log`). Then, with the token in
`ADMIN_TOKEN`:

```bash
ADMIN_TOKEN=<admin token> pnpm --filter @taxi/api erase:rider https://<api host> <rider user id>
```

What it does, in one transaction: the phone is replaced with a random
`erased:` token, and the name, email and push token are cleared; the rider's
customer label and notes are cleared and their saved places deleted; the
addresses of the rider's ended rides are nulled (unless `ERASE_ADDRESSES=false`
in the host env file, pending lawyer question E1); a row goes into
`erasure_requests`. The ride rows themselves, their events, offers and VID
records stay (APL 35.² (5), GDPR art. 17(3)(b)). From then on the rider's
tokens answer 401 and a past ride of theirs answers 410 `ride_erased`.

Refusals: 404 `rider_not_found`, 409 `not_a_rider` (drivers and staff are not
erased this way), and 409 `rider_has_open_ride` while any ride of the rider has
not ended. A ride has ended only at `settled` or a `cancelled_*` status. The
409 does not say which ride is open, and no api route lists a rider's rides by
status, so list them read-only on the box (§6.3's `dc` alias):

```bash
dc exec -T db psql -U taxi -d taxi -c "SELECT id, status, scheduled_for FROM rides WHERE rider_id = '<rider user id>' AND status::text NOT LIKE 'cancelled%' AND status <> 'settled' ORDER BY created_at"
```

`status` says which of the cases below applies; `id` is the `rideId` for the
cancel call in the scheduled case.

- **A ride in progress** (`requested` to `in_progress`): wait until it is
  cancelled or completed, then read on.
- **A ride at `completed`**: `completed` is not an end, because settlement
  (`completed → settled`) still has to read the ride's request. **Until
  settlement exists in production (#321), every finished ride stays at
  `completed`, so a rider who has ever finished a ride cannot be erased.**
  Meanwhile, answer the rider that the request is recorded and will be carried
  out once their ride is settled; note it in your own record of requests
  (below), and run `erase:rider` again for each recorded request once #321 is
  live and their rides have settled. Do not try to get round the refusal: an
  erased `completed` ride could never be settled, and the driver would not be
  paid for it.
- **A scheduled ride** (a booking for later, status `scheduled`): ask the rider
  whether to cancel it. If yes, cancel it first (`POST /rides/:rideId/cancel`
  with the admin token and body `{ "reasonCode": "dispatcher_rider_request" }`,
  or the rider cancels it in the app) and run
  `erase:rider` again; if not, wait until the ride has taken place and ended
  as above.

Pre-#317 cash rides keep their addresses: the database refuses any write to
them, and the response counts them as `cashRidesSkipped`.

Keep your own record of each request (date, rider id, the response): it is
the only copy if the database is lost before the next backup (§6.3).

## 7 · Spend, against the <€100/mo guardrail

### Derived — before the first invoice

Rates `observed` from vendor pages on 2026-08-14 (research §3, §5.2); totals
`derived` here. Conditions: **IPv4 taken** (§1.1 — the research's €5.49 assumed
IPv6-only), no paid routing provider (self-hosted OSRM since #134, €0
marginal; it adds disk and RAM on the same box, not a line), Twilio **trial** (€0) through testing, no
Hetzner backup add-on (`pg_dump` to R2's free tier instead), Cloudflare free
plan.

| Line | €/mo | Provenance |
|---|---|---|
| CX22 | 4.49 | `observed` 2026-08-14, Hetzner pricing page |
| Primary IPv4 | 0.60 | `observed` 2026-08-14 ("~€0.60", research §3) |
| Domain | ~1.00 | `derived`, research §5.2 (annual price ÷ 12) |
| Backups (R2 free tier), Cloudflare, Twilio trial | 0 | free tiers as of 2026-08-14 |
| **Infra total, testing phase** | **≈ 6.09** | `derived`: 4.49 + 0.60 + 1.00 |
| **Pilot all-in, both SMS levers (#135, #136)** | **≈ 21.24** | `derived`: 6.09 + 15.15 (research §4.3, month-3 target rate — the busiest month, not the average) |
| **Pilot all-in, no levers** | **≈ 47.98** | `derived`: 6.09 + 41.89 (same source) |

The guardrail is not the binding constraint at any phase. SMS is the largest
line item and the only component that cannot run on our own hardware. VAT is
whatever the vendor pages showed on 2026-08-14 — re-observe at purchase.

### Observed — from invoices

**No invoice yet.** Nothing has been deployed at the time of writing
(2026-08-25). Replace this paragraph with the first full month's Hetzner
invoice and Twilio usage, dated, and keep the derived table above as the
prediction it was measured against.

| Date | Item | Value | Source |
|---|---|---|---|
| — | — | — | — |

Also log here: the price shown at purchase (§1.1), the restore rehearsal
(§6.2), and the >60 s Socket.IO hold (§8.2) — `observed` facts this document
cannot contain until someone produces them. The rehearsal is done against the
old bucket and owed against `sakta-backups-eu` (§6.1); the other two are still
owed.

**Restore rehearsal log (§6.2).**

| Date | Machine | From | Result |
|---|---|---|---|
| 2026-08-25 | laptop, dev compose | a local dump, no R2 | `pg_restore` exit 0; 4 geozones, 24 rides, 10 migrations; PostGIS 3.4.3 |
| 2026-09-12 | laptop, scratchpad | crypt remote over a local directory | second config from the passphrase alone copied back byte-identical |
| 2026-09-16 | laptop, dev compose | `r2crypt:` over the real `sakta-backups`, first secret pair | same result as the row below; superseded when that pair leaked and its object was deleted |
| 2026-09-16 | laptop, dev compose | **`r2crypt:` over the real `sakta-backups`, second pair** | `cmp` exit 0 against the source; restored 4 geozones, 24 rides, 1 driver, 10 migrations; PostGIS 3.4.3; `taxi_restore` dropped and the local plaintext deleted |

The last row is the standing one — same day as the row above it, re-run under
the replacement secrets after the first pair leaked (§6.1). Both are listed
because a rehearsal log that quietly drops a run is not a log. The counts are
the development seed's, not production's — see §6.2 for what the run does and
does not cover. Re-run after any Postgres major upgrade, and once more on real
data after the first nightly cron on the box.

That run is also the only R2 usage so far: `observed` 2026-09-16, `rclone lsl
r2:sakta-backups` → 1 object, 57 063 bytes. Against the 10 GB free tier that
is €0, which is why the table above is still empty rather than carrying a
line for it — the table takes invoice figures, and there is no invoice.

## 8 · Verify — the acceptance criteria

### 8.1 Health and Socket.IO from OUTSIDE the LAN

From a phone on cellular (not Wi-Fi), or a remote shell:

```bash
curl -fsS https://api.<domain>/health          # → {"status":"ok","service":"api"}
```

Socket.IO connect through the proxy (from any machine with `socket.io-client`,
e.g. `services/api` after `pnpm install`):

```bash
node -e "const io=require('socket.io-client');const s=io('https://api.<domain>',{transports:['websocket']});s.on('connect',()=>{console.log('connected',s.id);process.exit(0)});s.on('connect_error',e=>{console.error(e.message);process.exit(1)});setTimeout(()=>{console.error('timeout');process.exit(1)},10000)"
```

A `connect_error` that reads like an auth failure is usually `CORS_ORIGINS`
(§3) — the adapter enforces it on the handshake.

### 8.2 The connection survives the proxy's idle limit

```bash
node -e "const io=require('socket.io-client');const s=io('https://api.<domain>',{transports:['websocket']});const t0=Date.now();s.on('connect',()=>console.log('connected'));s.on('disconnect',r=>{console.error('disconnected after',Math.round((Date.now()-t0)/1000),'s:',r);process.exit(1)});setTimeout(()=>{console.log('held',Math.round((Date.now()-t0)/1000),'s');process.exit(0)},90000)"
```

`held 90 s` turns §2.4's `expected` into `observed`; log it in §7.

### 8.3 Migrations, seed, and the gates

```bash
cd /opt/taxi && alias dc='docker compose -f docker-compose.yml -f compose.prod.yml'
dc exec db psql -U taxi -d taxi -c 'SELECT PostGIS_Full_Version();'
dc exec db psql -U taxi -d taxi -c 'SELECT count(*) FROM geozones;'              # → 4
dc exec db psql -U taxi -d taxi -c 'SELECT commission_pct FROM platform_config;'  # → 15, until an admin changes it at /admin/config
dc run --rm api node node_modules/@taxi/db/dist/migrate-run.js                    # → "Migrations up to date", exit 0
```

Gates — each of these must **fail the container at boot** (`up -d --wait`
exits non-zero, `dc logs api` names the variable; §3 carries the run behind the
`up -d --wait` half). The six rows this loop did not touch — `JWT_SECRET`,
the maps routes gate (then #13's switch — its row below is #134's replacement),
`PUBLIC_TRACKING_BASE_URL`, the partial `TWILIO_*`
trio, `GOOGLE_MAPS_API_KEY` and `PUSH_PROVIDER` — were `observed`
on 2026-09-03 against the image built from PR #147's round-1 fix commit,
before any server existed. All but `PUSH_PROVIDER` were also observed on
2026-08-25; it reached `main` with #14 on 2026-08-31 and the rebase
inherited the 2026-08-25 boot without re-running it — the review caught it
(round 1, F1). **After any base move, boot the image again; the gate never
runs under `NODE_ENV=production` and cannot see a new one of these.**

The three SMS rows are `observed` as of **2026-09-21**, and the sentence that
used to stand here — asking whoever next booted the image to confirm the #137
refusal stops the container rather than only failing a spec — is **discharged**:
it does stop it. Image `taxi-api:switch137` (389 MB), built from
`services/api/Dockerfile` at the switch loop's head, booted four ways on the
`taxi_default` network against a scratch `sms137` database. Each message below
is the container's own text, copied from `docker logs`, not a prediction.

Two of those rows used to be one, and the split is the point: before the
`'auto'` retirement, an un-migrated env file and a *retired-value* env file
produced **byte-identical** output. They now refuse from different layers —
the retired value inside `ConfigModule.forRoot`'s `validate`
(`app-config.module.ts:20`), before anything dials Postgres; the stub inside
the provider factory, during `InstanceLoader`.

| Break | Refusal |
|---|---|
| `JWT_SECRET=dev-only-change-me` | `JWT_SECRET is the value committed to .env.example and is public` |
| no `PERSONAL_DATA_KEY`, or one that is not 64 lowercase hex characters (#319, **`derived`**) | `PERSONAL_DATA_KEY must be 64 lowercase hex characters (32 bytes): openssl rand -hex 32` — from `envSchema`, so every environment |
| `VID_*` partly set, or `VID_BASE_URL` not a bare https origin (#327, **`derived`**) | One issue per missing key, e.g. `VID_CLIENT_SECRET is missing: VID_* must be set all together or not at all (a partial group leaves VID unbound).`, or `VID_BASE_URL must be a bare https origin with no path or trailing slash, e.g. https://edstest.vid.gov.lv` — from `envSchema`, so every environment |
| no `OSRM_URL` — with #13's old switch line still `true`, without it, and blank (#134, `observed` 2026-09-29, three boots) | `No production MapsProvider is bound: no OSRM_URL is set, so routes would fall back to StubMapsProvider, which prices rides off straight-line distance and returns no polyline (#134; compose.prod.yml sets it to the osrm service). Fix every gap named before running with NODE_ENV=production.` — exit 1 all three times. The overlay sets `OSRM_URL`, so on the box this row is reached only by editing `compose.prod.yml` |
| `PUBLIC_TRACKING_BASE_URL=http://localhost:3000` | `PUBLIC_TRACKING_BASE_URL is a localhost origin` |
| `PUBLIC_TRACKING_BASE_URL=https://u@sakta.lv` (#246, **`derived`** — see the note under this table) | `PUBLIC_TRACKING_BASE_URL would put "u@sakta.lv" in the rider SMS (#136), and the "@" breaks the link: everything before it is read as userinfo, so the link resolves to a different host than the one it reads as. Configure a bare origin, optionally with a path prefix: https://<domain> or https://<domain>/<prefix>.` |
| `PUBLIC_TRACKING_BASE_URL=https://sakta.lv ` — one trailing space (#246, **`derived`**) | `PUBLIC_TRACKING_BASE_URL would put "sakta.lv " in the rider SMS (#136), and every SMS linkifier ends the link there: the rider taps a truncated URL and the token never travels. Configure a bare origin, optionally with a path prefix: https://<domain> or https://<domain>/<prefix>.` — the most ordinary way this is hit, because §3 has you hand-write the file |
| `PUBLIC_TRACKING_BASE_URL=HTTPS://SAKTA.LV` (#246, **`derived`**) | `PUBLIC_TRACKING_BASE_URL must begin with a lowercase http:// or https:// (got "HTTPS://SAKTA.LV"). The SMS link builder strips exactly that prefix, so any other spelling is carried into the rider SMS as part of the host: "HTTPS://SAKTA.LV".` — plus the length refusal, since the unstripped scheme counts as 16 characters of "host". Both issues in one boot |
| `PUBLIC_TRACKING_BASE_URL=https://saktacab.lv` (#136) | `PUBLIC_TRACKING_BASE_URL's host is 11 characters (saktacab.lv); the limit is 10. The linked rider SMS must fit one billed UCS-2 segment (#136) and the Russian driver_assigned template has zero spare, so a longer host doubles the SMS bill on every phone-booked ride. Use a shorter domain — sakta.lv is 8.` — from `envSchema`'s production block, so production only; dev and CI keep booting on `localhost:3000` (14) |
| two of three `TWILIO_*` | `TWILIO_FROM_NUMBER is missing: TWILIO_* must be set all together or not at all` |
| `SMS_PROVIDER=stub`, or **no `SMS_PROVIDER` line at all** (#137, `observed`) | `Error: No production SmsProvider is bound: SMS_PROVIDER is stub (or unset, which defaults to stub), and StubSmsProvider delivers nothing and logs OTP codes in full. Set SMS_PROVIDER to twilio, bulkgate or budgetsms together with that kind's whole credential group — TWILIO_* (#85), BULKGATE_* or BUDGETSMS_* (#137). A complete credential group does NOT bind on its own. Then run with NODE_ENV=production.` — thrown by `smsProviderFactory`, so production only. **This is the deploy-day failure if the box's env file is not migrated first — see §5.4's preamble.** |
| `SMS_PROVIDER=auto` (#137, `observed`) | `ZodError: … "message": "SMS_PROVIDER must be one of: stub \| twilio \| bulkgate \| budgetsms. 'auto' was retired (#137) — name the provider outright; 'stub' delivers nothing and production refuses it."` — `code: "invalid_enum_value"`, raised by `envSchema`, so it fires in **every** environment and stops a local `pnpm test` the same way it stops the container |
| `GOOGLE_MAPS_API_KEY` unset | `No production MapsProvider is bound: no GOOGLE_MAPS_API_KEY is set` |
| `PUSH_PROVIDER` unset | `No production PushProvider is bound: StubPushProvider delivers nothing. Set PUSH_PROVIDER=expo (#14) …` |
| `SMS_PROVIDER=bulkgate` with its group incomplete (#137, `observed`) | Three issues in one `ZodError`: `BULKGATE_APPLICATION_TOKEN is missing: BULKGATE_* must be set all together or not at all (a partial config silently binds the stub).`, the same for `BULKGATE_SENDER_ID_VALUE`, then `SMS_PROVIDER=bulkgate needs BULKGATE_APPLICATION_TOKEN, BULKGATE_SENDER_ID_VALUE.` The last issue names **only the keys actually missing** — this run set `BULKGATE_APPLICATION_ID` and omitted the other two, so it lists two, not the whole group. From `envSchema`, so every environment |

**The `#319` row, the `#327` row and the three `#246` rows are `derived`, not
`observed`, and that is the whole difference from every other row here.** The
`#319` text is the message `personal-data-env.schema.ts` holds, and the `#327`
text the messages `vid-env.schema.ts` holds, both pinned by the same spec. The `#246`
text is the exact string `envSchema` emits — read out of the compiled
`services/api/dist/common/config/env.schema.js` on 2026-09-21 by parsing each
value under `NODE_ENV=production`, and pinned by
`services/api/src/common/config/env.schema.spec.ts` — but **no container was
booted on them**. The other rows were copied from `docker logs`. These
five say what the schema returns; whoever next boots the image should run
them and promote the rows to `observed`, exactly as the #137 rows were
promoted on 2026-09-21. The refusal reaches `docker logs` by the same
`ConfigModule.forRoot` `validate` path as the localhost and length rows
directly below, which *were* observed against the image — that is the reason
to expect it, not evidence that it happened.

**Quotes price off roads (#134).** With the graph built and the stack up, a
quote for a real Rīga corridor must differ from straight-line × 1.35. `observed`
2026-09-29, image built from #134's branch, production env from §3 plus
`OSRM_URL`, OSRM `v26.4.0` on the local graph (§5.5), each api on its own
empty Redis database so no cached route could answer:

| Corridor | OSRM (`route_fetched`) | Stub, same image in development | Quote OSRM → stub |
|---|---|---|---|
| Brīvības iela 36 → Stacijas laukums | 1 507 m, 169 s | 1 196 m (886 m straight × 1.35), 108 s | €3.63 → €3.50 |
| Old Town → RIX | 10 851 m, 1 205 s | 11 655 m (8 634 m × 1.35), 1 049 s | €13.69 → €13.94 |

On the box: `POST /rides/quote` with a rider token, then
`dc logs api | grep -A4 route_fetched` — `distanceMeters` is the road figure.

And one that must **not** be a boot failure: with `STRIPE_SECRET_KEY` empty,
the API boots and a card settlement answers **409 `payment_instrument_missing`**
while no rider has a card enrolled (#17), and **502 `payment_provider_error`**
once one has — never 201. See §9.

## 9 · Known-broken and accepted for this deploy

| What | Why | Until |
|---|---|---|
| `/t/:token` links 404 | The dispatch app is not deployed; `PUBLIC_TRACKING_BASE_URL` had to be a real hostname because the schema refuses localhost | #18/#19 |
| **No ride can settle** | Card-only since #317 and no card rail until #321: settle answers 409 `payment_instrument_missing` before reaching the provider, because no rider has a card enrolled (#17); once one has, `CardPaymentsDisabledProvider` refuses and settle answers 502 `payment_provider_error`. Rides stay `completed`, nothing is charged, and card rides settle once #321 lands; pre-#317 cash rides stay `completed` (settle refuses them with 409 `payment_method_unsupported`). | #321 |
| **No ride reaches VID** | While the `VID_*` group is unset (every host until A1 and #328, §3), the api binds `UnconfiguredVidProvider`, which sends nothing and answers `blocked` (`vid_not_configured`). The first completed ride's delivery turns `blocked` and pauses the VID queue, logged once as `ride.vid.delivery_blocked` with `reason: "vid_not_configured"`; every later ride waits `pending` behind it. `ride.vid.queue_stalled` then repeats at error level every 15 min, and that is expected. While this row stands, every stall has this cause, since no other provider is bound. `queue_stalled` itself carries no reason. Once `HttpVidProvider` is bound, the latest `ride.vid.delivery_blocked` line still names `vid_not_configured`, because the probe's new cause changes only its `last_response`: read that with §3.2's query, and the code with §3.2's table. The records are kept, encrypted, and are sent in order once `HttpVidProvider` is bound. | `VID_*` set (A1, #328) |
| Phone form promises an SMS pay link nothing sends | `console.payment_card_sms` ("Card — the caller pays by SMS link", LV/RU/EN) ships with #317; the link itself is #324. Harmless while the console is undeployed (row above). **Do not deploy the console before #324.** | #324 |
| SMS reaches verified numbers only | Twilio trial | #137 |
| **A rider's complaint reaches nobody**: the app and the tracking page show a placeholder address, and the page's call button dials a placeholder number | The seed writes placeholders to `platform_config.complaints_email` (#326) and `dispatch_phone`. An admin replaces the phone at `/admin/config` (#20), and only §5.6, by hand, replaces the address; a re-seed changes neither | before the pilot opens |
| Direct-to-IP requests bypass Cloudflare | §2.3 | before the pilot opens |
| No uptime monitoring, no alerting | Uptime Kuma / GlitchTip are the intended €0 answers (architecture amendment) and are not installed here | when someone other than Linards needs to know it is down |
| A `read:packages` PAT sits at rest on the box | `docker login` persists `GHCR_TOKEN` to `deploy`'s `~/.docker/config.json`; the deploy does not log out because §5.2's rollback pull depends on it. Read-only, but **account-wide** — a classic PAT's `read:packages` covers every package the account can see, not just this repo's; one private package exists today. On a key-only box behind a 22/80/443 firewall. A repo-scoped fine-grained token, or `docker logout` plus a documented rollback login, are the two ways out if that reads worse written down | a registry the box can read with its own identity |

## 10 · Resize, snapshot, destroy

Hetzner bills hourly with no commitment. Resize in place to CX33 (4 vCPU /
8 GB, €8.49 `observed` 2026-08-14) from the console when metrics say so —
OSRM (#134) serves at ~257 MB RSS and peaks ~1.3 GB while building its graph
(`observed` on a laptop, §5.5 — the box's own figures are still owed), which
fits CX22.
To stop paying between testing sessions: take a snapshot (€0.0143/GB/mo
`observed` 2026-08-14), destroy the server, recreate from the snapshot later —
the volume comes back with it, but take a §6.1 backup first anyway. A demo day
costs roughly €0.30 (`derived`, research §3 note 4).
