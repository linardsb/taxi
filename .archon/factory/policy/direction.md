# Direction

What an item is judged against. The documents below hold the content; this file only says which to read.

- What the product is and who it is for: `docs/epics/sakta-cab.prd.md`, and for operating lawfully in Latvia `docs/epics/sakta-cab-compliance.prd.md`.
- How it is built and what was decided: `docs/epics/sakta-cab.architecture.md` and `docs/epics/sakta-cab-compliance.architecture.md`.
- Which ticket carries which intent, and what was deferred: `docs/epics/mvp-traceability.md`.
- What is being worked on: the epics #1 (MVP) and #315 (compliance), with their tickets.
- `docs/build-playbook.md`, `docs/prd/00-lean-prd.md` and `docs/skeleton-proposal.md` are background. Where they disagree with `CLAUDE.md`, the epic documents or an open issue, those win.
- The root `app/`, `backend/`, `DEPLOY.md`, `JAUTAJUMI.md` and `PLAN.md` are the separate anketa project. They are out of scope.

An item is ready when its issue says why, what changes, and how to tell it is done. Ask, do not build, when:

- it carries `blocked`, `blocked:accounts`, `blocked:hardware` or `post-demo`;
- it needs a deploy, a live system, a real account, a device or a person's check (for example #13, live Stripe, a store build, VoiceOver on a phone);
- something it depends on has not landed;
- it has more than one reasonable reading;
- it would change a hard rule in `CLAUDE.md`.
- it is more than one change: say how you would cut it. The factory orders no pieces (`engineering.md`, "No new issues").
