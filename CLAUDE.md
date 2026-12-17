# BlueprintHub

Node 24 + Fastify + SQLite site for sharing Unreal Engine graphs. Read `docs/HANDOFF.md` first, then `docs/DEV_GUIDE.md`.

| Task | Command |
| --- | --- |
| Run | `npm run dev` |
| Test | `npm test` |
| Types | `npm run typecheck` |
| Lint | `npm run lint` |
| Load | `npm run test:load` |
| Engine style | `npm run sync:engine-style -- "D:\UE5 Engines\UE_5.9"` |

Rules:
- Rules and SQL go in `src/functions/`; routes stay thin.
- Inside `db.tx` use only the `q` argument.
- Every list or read of blueprints goes through the visibility rules in `functions/blueprints.ts`.
- Write our own code; never copy from blueprintue.com or other sites. Unreal engine images are allowed only in `public/img/engine/` (owner's decision, 2026-12-16).
- Keep README, CHANGELOG, FEATURES and both guides current.
- The home page shows CHANGELOG.md to everyone: write it for visitors. Maintainer, server and security notes go in `docs/DEV_GUIDE.md`.
- Commit author `ohmcodes <ohmcodes@gmail.com>`, trailer `Co-authored-by: Mark-Oasan <markoasan@gmail.com>`. No Claude co-author. Do not push without being asked.
