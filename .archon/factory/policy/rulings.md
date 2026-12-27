# Rulings

Questions Linards has already answered. Read this before asking. One entry per ruling: the question, the answer, and the document it rests on.

- **Who may merge?** Only Linards decides a merge. The factory's land stage may merge after Linards's recorded land answer for that change. (`engineering.md`, Merging)
- **May the factory take a pull request out of draft?** No. Only CI's `ready` job does. (`host.md`)
- **May a change edit the CI workflows, the Claude hooks or their settings, or the deploy files?** No. (`engineering.md`, Never)
- **May the factory deploy?** No. (`engineering.md`, Never)
- **Is a `post-demo` issue built?** No. It is asked, like `blocked`. (`direction.md`)
- **Do `Caddyfile` and `services/api/Dockerfile` count as deploy files?** Yes. (`engineering.md`, Never)
- **What if a change is still a draft when it reaches the land stage?** End `stop` and say so. (`engineering.md`, Merging)
- **May the next piece of an issue start after a landing?** No. Each piece starts only on Linards's order; a work-left `next` starts nothing. (Linards, 25 Dec 2026)
- **What if an item is more than one change?** Stop and ask, saying how you would cut it. The factory orders no pieces. (`direction.md`; `engineering.md`, No new issues)
- **Should something noticed outside the change become an issue?** No. One line in the pull request's report, or a comment on the source issue. (`engineering.md`, No new issues)
- **Main has gained migrations since this change began, and the change's migration number is taken. What now?** Renumber the change's migration to the next free number, keep `db/migrations/meta/` in step with `main`, and say so in the pull request. Do not ask. (Linards's land answers on #379, #380 and #384)
- **Which database may a stage test against?** The builder's gate uses the compose database (`engineering.md`, The gate); "connect to no other database" covers the gate only. The test check and product review run after the gate and may start their own throwaway Postgres and Redis containers. (Linards, 27 Dec 2026)
