# Running the API

Use Node 24 with npm and a persistent MongoDB instance. Run commands from the server directory. For a production install run npm ci --omit=dev, configure NODE_ENV=production, an HTTPS SITE_URL and authenticated MONGODB_URI, then run npm start. Use a restricted operating system account. The listener defaults to 127.0.0.1 port 4000. Set BIND_ADDRESS and PORT for the hosting environment.

Serve the client build through an HTTPS host with an SPA fallback. Forward /api to Express, preserving the public origin and cookies. Set TRUST_PROXY=1 only for one trusted proxy that controls forwarded headers. Keep the database private. Use a shared rate-limit store before scaling to multiple API processes.

## Mail

Use MAIL_MODE=local for development. Local EML files in .local/mail may contain access links. For approved delivery set MAIL_MODE=resend, RESEND_API_URL=https://api.resend.com, RESEND_API_KEY, RESEND_EMAIL_FROM and INTERNAL_EMAIL. Restart the API. Review provider IDs and failures in Notifications. Acceptance by Resend does not confirm inbox delivery.

## Backup and restoration

Use MongoDB Database Tools with a protected credential configuration. Keep secrets outside the repository. Back up the database, configuration and any required local messages separately. For a consistent single-node backup pause writers, run mongodump against the application database with --gzip and --archive, check the result and restart writers. Encrypt backups, keep an off-host copy and restrict access.

Test mongorestore with --gzip, --archive and --stopOnError into a separate empty database. Use --nsFrom and --nsTo to map the original database into the recovery namespace. Verify counts, unique indexes, proposal revisions, payments, files and organization permissions. Invalidate sessions and reset links before reopening access. Record the recovery time, validate mail isolation and preserve the prior database until recovery is approved.