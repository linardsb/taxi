# Product

What the product review holds a change to: who uses it, and how it should feel to them. The documents below hold the content; this file says which to read and adds the bar Linards has set on the web screens.

## Who it is for

- `docs/epics/sakta-cab.prd.md` §5: the driver first; then underserved riders (elderly phone-bookers, hotels and restaurants, groups, scheduled pickups, blind riders). §5's non-users and §8's non-goals are out of scope, and so is the separate anketa project (the root `app/` and `backend/`; `direction.md`). Operating lawfully in Latvia: `docs/epics/sakta-cab-compliance.prd.md`.
- The surfaces: the rider app (`apps/rider`), the driver app (`apps/driver`), and the web app (`apps/dispatch`): the dispatcher console, the admin panel, the carrier portal and the public tracking page.

## How it should feel

- The root `CLAUDE.md` rules for user-facing work: LV/RU/EN strings from the catalogs and theme values by their semantic names, never hardcoded; each plan's UX section (loading, empty, error and offline states; 44 px touch targets; visible focus; the friction audit).
- The rider app is fully usable with VoiceOver and TalkBack, and has no map, on purpose (`apps/rider/CLAUDE.md`; `docs/research/rider-ux-evidence.md`; the script in `docs/runbooks/rider-a11y-walkthrough.md`).
- What drivers and dispatchers need: `docs/research/driver-ux-evidence.md` and `docs/research/dispatch-ops-ux-evidence.md`.
- When a ticket's acceptance lines bind to a row in `docs/ux-metrics-ledger.md`, the change is judged against that row's target.
- A cosmetic question is logged in `.claude/references/ui-decisions.md`, not raised as a finding.

## The web screens

Every screen in `apps/dispatch` also holds to these, from the land send-backs on PRs #388 to #390:

- Keyboard focus is visible on every control.
- After a save, keyboard focus is not lost: it stays on, or moves to, a control the user can act on next.
- A second press while a save is running is ignored.
- Every field's error is shown, not only the first.
- An error message says what to do, or names the limit that was not met.
