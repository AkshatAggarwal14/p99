# P99

Can you keep a site online when traffic jumps from 300 to 1,900 requests per second? You have 60 seconds and a $500 budget.

[Play P99](https://p99-oncall-8605.akshataggarwal1411.workers.dev/) · [Try today's challenge](https://p99-oncall-8605.akshataggarwal1411.workers.dev/?daily=1) · [Watch how GPT-6.3 Astra built P99](https://p99-oncall-8605.akshataggarwal1411.workers.dev/story)

The eight-slide walkthrough runs for 40 seconds. [Download the offline HTML](https://github.com/AkshatAggarwal14/p99/raw/refs/heads/main/docs/P99-Astra.html) or [get the MP4](https://github.com/AkshatAggarwal14/p99/raw/refs/heads/main/docs/P99-Astra.mp4). Press Play in the HTML player, use the arrow keys to step through the slides or expand the notes below the player for the build and deployment details.

![Launch Day, the first mission in P99](docs/launch-day.png)

## Play a round

1. Choose **4×** and **Start**. Watch what happens to the database as traffic builds.
2. Use **Retry** or drag the timeline back to just before the incident.
3. Try a different architecture. Click hardware to place and connect it automatically, or drag it into position. Select any node to inspect its load and routes.
4. Compare the new result with your first run. Save a PNG or copy the link to challenge a friend.

A second counts as healthy when the error rate and P99 latency both meet the mission limits. P99 is the time within which 99% of successful requests finish. The first mission requires 48 healthy seconds out of 60.

**Campaign** has 15 missions. **Daily challenge** changes at midnight UTC. In **Sandbox** you can configure the traffic peak, write percentage, failure and duration.

## Accounts and scoring

Play as a guest to keep results in this browser. Sign in to sync personal bests and join the global rankings. Your leaderboard nickname is separate from the username you sign in with.

- **Continue with GitHub** is live on the hosted game. P99 uses your public GitHub account ID to find your player. It does not request private repository access. If you already have a password or passkey profile, signing in with GitHub creates a separate player. Use the same method each time to keep your scores together.
- **Passkey** lets you sign in through your device or password manager. To use a password on the same profile, sign in with your passkey first and choose **Add a password**. Confirm your passkey when prompted.
- **Create account** under Sign in gives you a username and password profile when password sign-in is enabled. Choose a username of 3–24 letters, numbers, underscores or hyphens and a password of 15–128 characters.
- **Save the five recovery codes** somewhere private. They appear once. If you forget the password, use your username and one code to reset it. Resetting or changing a password or replacing codes invalidates every previous code and signs out other sessions. There is no email reset.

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
  Browser -->|Sign-in, replays and rankings| Worker["Cloudflare Worker"]
  Worker -->|Recalculate the result| Engine["Shared simulation rules"]
  Worker -->|SQL| DB["D1 · accounts and best runs"]
```

- [Game controls and timeline](public/game.js) manage the interactive board and one-second snapshots.
- [Simulation](public/engine.js) models aggregate request flows, finite capacity, cache warmup, queues, retries and temporary failures. Timing curves and dollar amounts are gameplay approximations.
- [Missions](public/levels.js) define reproducible traffic traces and incidents. The [build](build.mjs) omits the test solutions from the deployed assets.
- [Worker](src/worker.mjs) handles API requests. [Replay checks](src/verify.mjs) use the same [daily and score rules](public/rules.js) as the browser.
- [D1 migrations](migrations) define the player, session, login challenge, credential and score tables.

## Run locally

Use Node.js 22.13 or newer and npm. This project uses a local D1 database in development. No Cloudflare login or provider keys are needed for local play.

```sh
npm ci
npm run setup
npm run dev
```

For password testing, follow the [local secret setup](docs/Deployment.md#password-sign-in) before starting the server. Open [localhost:8787](http://localhost:8787). Use localhost for passkey testing. Run `npm run build` again after editing browser assets.

### Tests

```sh
npm test
```

This runs the simulation, authentication and replay tests, then checks that each mission needs intervention and has a working solution within budget. OAuth tests use simulated providers.

For the optional browser checks, keep the local server running. Run the commands below in a second terminal.

```sh
npm install --no-save --package-lock=false playwright
npx playwright install chromium
node test/ui-tests.cjs
node test/online.cjs
node test/password-ui.cjs
```

The first suite plays all 15 missions with an accelerated clock. The second exercises local registration, renaming, global ranking, sign-out, restoration from D1, and deletion using a disposable virtual passkey. The third requires password sign-in to be enabled locally. It covers desktop and mobile sign-in, account recovery and linking a password to a passkey.

## Render the walkthrough

Open `docs/P99-Astra.html` directly or visit `/story` on the local server. The HTML contains the artwork, music, fonts, slide text, timing and animation code. After installing Playwright and Chromium as above and installing FFmpeg, run the following to export a new 1080 × 1080 video at 30 frames per second.

```sh
node scripts/render-video.cjs my-p99-video.mp4
```

Choose a new filename for each export. The script leaves existing files untouched.

[Deploy a copy and configure optional integrations](docs/Deployment.md)
