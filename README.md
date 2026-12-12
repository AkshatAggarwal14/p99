# P99

Can you keep a site online when traffic jumps from 300 to 1,900 requests per second? You have 60 seconds and a $500 budget.

[Play P99](https://p99-oncall-8605.akshataggarwal1411.workers.dev/) · [Try today's challenge](https://p99-oncall-8605.akshataggarwal1411.workers.dev/?daily=1) · [Download the two-page walkthrough](https://github.com/AkshatAggarwal14/p99/raw/refs/heads/main/docs/How-P99-works.docx)

![Launch Day, the first mission in P99](docs/launch-day.png)

## Play a round

1. Choose **4×** and **Start**. Watch what happens to the database as traffic builds.
2. Use **Retry** or drag the timeline back to just before the incident.
3. Try a different architecture. Click hardware to place and connect it automatically, or drag it into position. Select any node to inspect its load and routes.
4. Compare the new result with your first run. Save a PNG or copy the link to challenge a friend.

A second counts as healthy when the error rate and P99 latency both meet the mission limits. P99 is the time within which 99% of successful requests finish. The first mission requires 48 healthy seconds out of 60.

**Campaign** has 15 missions. **Daily challenge** changes at midnight UTC. In **Sandbox** you can configure the traffic peak, write percentage, failure and duration.

## Accounts and scoring

Play as a guest to keep your results in this browser. Use **Sign in → Create passkey** for a player profile, synced personal bests and public rankings. The game assigns a nickname that you can change. To play on another device, use the same passkey through a synced password manager or a supported cross-device sign-in. Keep access to that passkey. There is no email recovery.

Guest scores remain separate. **Import guest scores** checks eligible guest replays before publishing them. Only today's daily run and campaign bests are eligible. Public rankings show each player's nickname, points and healthy time or number of missions cleared. The account menu lets you sign out or delete the account.

The browser sends a replay with the starting network and timed edits. The Worker checks the budget, routes, tier limits and queue state, then repeats the simulation. Scores come from the replay. A valid replay establishes that the design works under the game rules. Automated play is still possible.

| Score component | Maximum |
| --- | ---: |
| Time within both targets | 7,000 |
| Request success rate | 1,000 |
| Unspent budget at peak running cost | 1,000 |
| Mission objective reached | 1,000 |

## How it works

```mermaid
flowchart LR
  Browser["Browser · game and guest saves"] -->|Fetch HTML, sprites and scripts| Assets["Workers Static Assets"]
  Browser -->|Passkeys, replays and rankings| Worker["Cloudflare Worker"]
  Worker -->|Recalculate the result| Engine["Shared simulation rules"]
  Worker -->|SQL| DB["D1 · accounts and best runs"]
```

- [Game controls and timeline](public/game.js) manage the interactive board and one-second snapshots.
- [Simulation](public/engine.js) models aggregate request flows, finite capacity, cache warmup, queues, retries and temporary failures. Timing curves and dollar amounts are gameplay approximations.
- [Missions](public/levels.js) define reproducible traffic traces and incidents. The [build](build.mjs) omits the test solutions from the deployed assets.
- [Worker](src/worker.mjs) handles API requests. [Replay checks](src/verify.mjs) use the same [daily and score rules](public/rules.js) as the browser.
- [D1 migration](migrations/0001_players.sql) defines the player, session, login challenge, credential and score tables.

## Run locally

Use Node.js 22.13 or newer and npm. This project uses a local D1 database in development. No Cloudflare login or provider keys are needed for local play.

```sh
npm ci
npm run setup
npm run dev
```

Open [localhost:8787](http://localhost:8787). Use localhost for passkey testing. Run `npm run build` again after editing browser assets.

### Tests

```sh
npm test
```

This runs the simulation, OAuth and replay tests, then checks that each mission needs intervention and has a working solution within budget. OAuth tests use simulated providers.

For the optional browser checks, keep the local server running. Run the commands below in a second terminal.

```sh
npm install --no-save --package-lock=false playwright
npx playwright install chromium
node test/ui-tests.cjs
node test/online.cjs
```

The first suite plays all 15 missions with an accelerated clock. The second exercises local registration, renaming, global ranking, sign-out, restoration from D1, and deletion using a disposable virtual passkey.

[Deploy a copy and configure optional integrations](docs/Deployment.md)
