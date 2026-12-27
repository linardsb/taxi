# Land

Which ready changes would land without an ask, how a change is merged, and what happens after a landing. `engineering.md` beside this file applies here too, its Merging section above all.

## The gate is in shadow

`land_gate` is `shadow`: the land gate asks Linards before every merge, whatever this policy says. Its ask says whether this policy would have landed the change, and which lines below did not hold. Only Linards's recorded land answer lets the land stage merge. Before `land_gate` could ever become `policy`, `engineering.md`'s "No change lands without that answer" would have to change first.

## Would land without an ask

A ready change would land without an ask only when every line holds:

- Every required check (`check`, `audit-diff`, `codeql`; `docs/runbooks/pr-gate.md` §5) is green at the change's head.
- The review, the test check and the product review left no open finding.
- At most 400 lines change, added plus removed, not counting files a tool generates (such as the snapshots in `db/migrations/meta/`).
- It adds, removes or renumbers no migration under `db/migrations/`. A migration renumbered under the `rulings.md` rule still means ask.
- It changes no dependency: no dependency entry in a `package.json` and no change to `pnpm-lock.yaml`.
- It touches no code that handles sign-in, tokens or sessions, payments, or personal data (person codes, phone numbers, erasure, access logs).
- It touches none of the files `engineering.md` lists under Never, and nothing in the root `app/` or `backend/`.

Any other change: ask.

## Merging

- One squashed commit, and only after Linards's land answer.
- The check before landing is the host's required checks at the change's head; there is no combined-tree command.
- If a change is still a draft when it reaches the land stage, end `stop` and say so. Do not end `merge`: the merge step would take it out of draft.

## After landing

- This policy names no checks that `main` must pass after a landing, on purpose: nothing is held while `main` is red.
- After landing, wait for nothing and start no work. Linards orders any fix. Open no repair issue and no `factory-repair` issue (`engineering.md`, No new issues).
