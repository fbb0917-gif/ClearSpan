# ClearSpan

**A 940 mm exhibit case fits through the entrance. Can it get back out?**

At the fictional Mistral hall the answer is **HOLD**. The [installation route](cards/install.md) has 150 mm to spare. The [strike plan](cards/strike.md) lists a tempting 1,140 mm opening, but a [baffle](cards/change.md) takes it down to 935 mm. Measure **S3 at the lift**. At least 940 mm there would complete the return trip.

```mermaid
flowchart LR
    D[Dock] -->|I1 · 1190| A[Arc]
    A -->|I2 · 1090| S[Stage]
    S -->|S1 · 935 after change| L[Lane]
    L -->|S2 · 1050| R[Dock]
    S -.->|S3 · survey needed| F[Lift]
    F -->|S4 · 1080| R
    S -.->|S5 · closed| X[Arc]
    X -->|S8 · 1190| R
    L -->|S6 · 1240| B[Bend]
    B -->|S7 · 1170| L
```

Dock and Arc are repeated to separate the two phases. All widths are in millimetres.

## Try the decision offline

Use Node.js 22 or later. These commands need no packages.

```sh
node --test test.mjs
node route.mjs 940
node route.mjs 940 S3=939
node route.mjs 940 S3=940
```

| Packed width | Decision before survey | Why |
| --- | --- | --- |
| 1–935 | FIT | A fully measured return path exists |
| 936–1080 | HOLD | Only the lift can work, pending S3 |
| 1081 and up | BLOCKED | Even an unlimited S3 cannot fix S4 |

A proposed reading only affects that run. The solver minimizes missing measurements, then hops. A blocked phase lists the reachable rooms and the edges cutting them off. The tests independently enumerate paths with every unknown closed and every unknown open at each integer width from 1 to 1,300.

## Replay the evidence

```sh
pnpm install --frozen-lockfile --ignore-scripts
node pack.mjs verify
node pack.mjs replay
node pack.mjs build
```

- **verify** runs Knolo CLI 6.2.11 on the shipped [bundle](proof/receipt.json) and [image](proof/files.v5), comparing the [verification](proof/verify.json) and [citation](proof/cite.json) with the saved outputs.
- **replay** mounts that image over local MCP stdio, searches for `"Mistral R7 crate clearance"`, fetches all four complete objects and derives the [decision](proof/evidence.json) from those bodies. The expired R6 card must stay out. A new redacted query receipt must verify and return the same object IDs.
- **build** indexes just five named Markdown files with Knolo Box, checks the public export, compares the bytes and repeats the replay. Local scratch files are disposable. No account or network is needed after dependency installation.

```text
sha256     990ea3413f739bd09f011166ed113397ea0df88c22ced62a93be03efc3e00590
stateRoot  sha256-b5d546fe11962ccb645f59131a10641717152e3f96e889a08794f2bf1906916e
```

## Reuse

Import `parse`, `assess` and `survey` from [decision.mjs](decision.mjs). Adapt the tables and the [leg manifest](cards/brief.md) together. Keep phase directions separate. Reissue changed source material with a fresh pin and receipt.

Pass one width per reading, either a positive safe integer or its decimal string without leading zeros. An array such as `[940]` throws an error. A hypothetical survey returns a new plan and leaves the original measurement open.

```js
import { loadCards } from './route.mjs'
import { assess, parse, survey } from './decision.mjs'

const plan = parse(loadCards())
assess(survey(plan, 'S3', 939), 940).decision   // BLOCKED
assess(survey(plan, 'S3', '940'), 940).decision // FIT
assess(plan, 940).decision                      // HOLD
```

A receipt checks query integrity. The solver makes the decision separately. This synthetic width-only exercise omits turning, height, weight and operational constraints. It cannot authorize a move.

Built with OpenAI Codex for [Knolo Challenge #294, Lane 3](https://github.com/HiveForensics-AI/knolo-core/issues/294). Original code, fictional data and the pack are provided under [Apache-2.0](LICENSE). The workflow follows the upstream [mount](https://github.com/HiveForensics-AI/knolo-core/blob/main/docs/guides/pack-share-mount.md) and [receipt](https://github.com/HiveForensics-AI/knolo-core/blob/main/docs/guides/receipt-bundle.md) guides.
