# Deploy P99 on Cloudflare

The [live game](https://p99-oncall-8605.akshataggarwal1411.workers.dev/) serves the board and API from a single origin. This guide sets up a separate installation. The [animated HTML walkthrough](https://p99-oncall-8605.akshataggarwal1411.workers.dev/story) shows a real simulation and explains what GPT-6.3 Astra built. Open the notes below the player for more detail.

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

## Password sign-in

Apply both SQL migrations. The second creates the password table and leaves existing profiles intact. The buttons appear only when the Worker has a `PASSWORD_PEPPER` secret. Passkeys and guest play work independently.

For local testing, create a fresh local-only key once before starting Wrangler. This command refuses to overwrite an existing `.dev.vars`. If the file already exists, add a separate random key to it with a local editor.

```sh
node -e "require('node:fs').writeFileSync('.dev.vars','PASSWORD_PEPPER='+require('node:crypto').randomBytes(32).toString('hex')+'\n',{flag:'wx',mode:0o600})"
```

For a new live installation, generate a different random 32-byte value with a password manager, keep a protected backup and enter its 64 hexadecimal characters at the Wrangler prompt. Set it **once** after the first deployment.

```sh
npx wrangler secret put PASSWORD_PEPPER --config wrangler.live.jsonc
```

Losing or replacing the key disables existing passwords and recovery codes. Keep it out of Git and browser code. Do not rerun the secret command on routine deployments.

The browser uses PBKDF2-SHA256 with 600,000 iterations and a username-specific salt. The resulting key acts as a password over HTTPS. Treat it as sensitive and never log request bodies. The Worker uses a random per-record salt and a separate HMAC key held outside D1 to verify that key. D1 stores the verifier and keyed digests of five random codes. Browser-side derivation means the server cannot enforce the original password length on custom clients. Passkeys remain the preferred option for phishing resistance.

A player can add a password to an existing passkey profile after verifying that passkey. Changing a password, using a recovery code or generating replacement codes revokes the entire previous set and all existing sessions. The successful request creates a fresh session. A separate registration creates a separate account.

## Verify a release

- Open the home page as a guest. The initial board has five components and costs $390.
- Create a passkey using a test profile. Add one cache in Launch Day, then press Start. The result should be 60 healthy seconds, zero failures and 9,090 points.
- If passwords are enabled, add a password to that test profile, sign out and sign back in by password. Check that the score is still there.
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
