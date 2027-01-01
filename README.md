# Old Alex Hub API

Node.js 24, Express, MongoDB, Mongoose and TypeScript. Run the commands in this folder. The React client runs separately.

## Development

```sh
npm ci
npm run dev
```

The development command starts the API on http://127.0.0.1:4000 and a persistent local MongoDB process on port 27018. The first start downloads the MongoDB binary. If needed, run `npm run db:local` first, wait for the download to finish, then stop it before starting both services. For an existing MongoDB set MONGODB_URI in .env and use `npm run dev:api`.

The API loads .env from this directory. Copy .env.example only on a fresh setup. Keep private settings out of version control. Test readiness at /api/health. The API initializes indexes, roles and the first pricing policy on startup.

## Accounts

For a dedicated administrator, configure both ADMIN_USERNAME and ADMIN_PASSWORD in the server .env file. Restart the API and sign in through Client Portal at /portal using the username. The React client routes administrators to /admin after checking their session. Production requires at least 14 password characters. Changes invalidate previous sessions. Removing both values and restarting removes this login. This account is independent of accounts created by email.

Run `npm run admin -- you@example.test --mfa` in an interactive terminal while MongoDB is running. Enter at least 14 characters. Save the displayed TOTP enrollment secret privately. Omit the MFA flag to create a password-only administrator. There are no default credentials.

Provision client accounts against verified organizations. The first sign-in link on the portal uses the account recovery workflow. Local messages are written under .local/mail and may contain private links.

## Structure

- server.ts starts the listener and connects to MongoDB. app.ts assembles Express middleware and endpoints.
- routes connects HTTP methods to controllers. middleware checks session identity, CSRF and access.
- models defines MongoDB collections and indexes. db owns the connection.
- services contains pricing, PDF creation and email delivery. shared contains the public calculation and form contracts used by the client.
- scripts contains development database, initialization, account and isolated demo seed commands.

## Checks

```sh
npm run typecheck
npm run lint
npm test
```

For the full browser workflow, run the client on port 3000, install Chromium with `npx playwright install chromium --only-shell` and run `npm run e2e`. The test uses an isolated API and disposable database.

See [API](docs/API.md), [pricing conventions](docs/PRICING.md), [operations](docs/OPERATIONS.md) and [status](docs/PROJECT_STATUS.md).
