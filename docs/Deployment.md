# Deploy P99 on Cloudflare

The [live game](https://p99-oncall-8605.akshataggarwal1411.workers.dev/) serves the board and API from a single origin. This guide sets up a separate installation. The Word [walkthrough](How-P99-works.docx) explains the design and includes a one-minute demo.

## Prepare a separate installation

1. Install Node.js 22.13 or newer. From the repository root, run `npm ci` and `npm test`.
2. Run `npx wrangler login` and `npx wrangler whoami` to check the destination account.
3. Pick a unique name and run `npx wrangler d1 create p99-game --no-update-config`, substituting your database name. Copy the returned database ID.
4. Copy `wrangler.jsonc` to `wrangler.live.jsonc`. Set the Worker name, database name and database ID in that copy. Keep the binding named `DB`. The all-zero ID in the public template is for local development.
5. Build the app and preview the deployment. Only files under `dist/` become public assets.

```sh
npm run build
npx wrangler deploy --config wrangler.live.jsonc --dry-run
```

6. Check the database name, apply the schema and publish.

```sh
npx wrangler d1 migrations apply DB --config wrangler.live.jsonc --remote
npx wrangler deploy --config wrangler.live.jsonc
```

Open the HTTPS address printed by Wrangler. Use the same hostname going forward because passkeys are specific to the relying party. Passkeys work without Google or GitHub credentials. The Worker stores public keys, hashed session tokens and expiring challenges. A session lasts up to 14 days.

## Verify a release

- Open the home page as a guest. The initial board has five components and costs $390.
- Create a passkey using a test profile. Add one cache in Launch Day, then press Start. The result should be 60 healthy seconds, zero failures and 9,090 points.
- Open Leaderboard and select Global. Confirm the test nickname and score. Sign out and sign back in with the same passkey to check the saved replay.
- If this is a throwaway profile, remove it in the profile dialog and remove the corresponding passkey from your password manager.

For updates, rerun tests and the build. Review and apply any new migrations before deploying to the same Worker. Check [Worker deployments](https://developers.cloudflare.com/workers/configuration/versions-and-deployments/) for version history. Reverting Worker code does not revert D1 data.

## Optional Google and GitHub login

The buttons appear only when both secrets for that provider exist. Register each application for the intended public origin and use the exact HTTPS callback. For the original deployment the callbacks are

- Google — `https://p99-oncall-8605.akshataggarwal1411.workers.dev/api/auth/google/callback`
- GitHub — `https://p99-oncall-8605.akshataggarwal1411.workers.dev/api/auth/github/callback`

For a new deployment replace the hostname. Follow the [Google web application guide](https://developers.google.com/identity/protocols/oauth2/web-server) or [GitHub OAuth app guide](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/creating-an-oauth-app). Google uses OpenID Connect and GitHub uses the provider account ID. Each provider creates a separate profile. Profiles are never combined by email or nickname.

Use Wrangler's interactive prompts to supply the corresponding values. Keep secrets out of chat, shell command arguments, browser code and Git.

```sh
npx wrangler secret put GOOGLE_CLIENT_ID --config wrangler.live.jsonc
npx wrangler secret put GOOGLE_CLIENT_SECRET --config wrangler.live.jsonc
npx wrangler secret put GITHUB_CLIENT_ID --config wrangler.live.jsonc
npx wrangler secret put GITHUB_CLIENT_SECRET --config wrangler.live.jsonc
```

Visit `/api/me` while signed out. The `providers` list shows which integrations have both values. Test each provider with its own account before announcing availability. For local development use a separate provider application and the ignored `.dev.vars` file.

## Optional Web Analytics

Workers request metrics are available in the Cloudflare dashboard. For page-level data, [add the hostname in Cloudflare Web Analytics](https://developers.cloudflare.com/web-analytics/get-started/) and select manual installation. Supply the 32-character site token through the following prompt.

```sh
npx wrangler secret put WEB_ANALYTICS_TOKEN --config wrangler.live.jsonc
```

The game loads the beacon only when the token is configured. The beacon token is a public site identifier. Never enter a Cloudflare account API token in its place.
