# Old Alex Hub 2.0

Local review build, January 1, 2027. The two MERN repositories remain separate. No production migration, deployment, live mail, payment or pricing activation was performed.

## Implemented

- Company website, interactive fleet preview and three illustrative demos, ownership, ethics and commitments. The company mission focuses on small and midsize businesses. The founder appears briefly on About.
- Versioned 28-feature questionnaire, six company tiers, shared dependencies, staged scope and profitability checks, optional annual agreements, payment schedule, three ownership options, anonymous PDF and four-way comparison. See [pricing approval](PRICING.md).
- Consent-based inquiry snapshots, two notifications, customer profile, review of ambiguous activities, approved estimates, proposals and verified research credits. A simulated credit is never automatically booked.
- Six admin destinations, four client sections, read-only preview, expiring activation links, scoped files, project dates, milestones, approved changes, conversations, priorities, service timers and reports.
- Numbered invoices, customer PDFs, payment records and adjustments. Scheduled service billing, advance notices, reminders, escalation, weekly summaries and monthly reporting use MongoDB state and leases. Outgoing messages use the existing Resend integration with HTML, plain text, deduplication, attempt status and retry for retained payloads. Private links require a new invitation.
- Embedded Stripe Payment Element, verified webhooks, consent-based optional autopay and payment reconciliation. See [Stripe setup](STRIPE_SETUP.md). No additional billing provider.

## Compatibility and rollout

1. Back up both application versions and MongoDB. Rehearse with a restored copy, local mail and disabled collection. Install locked dependencies with `npm ci` in each repository. Preserve environment files and compare each with its own example.
2. Start the API against the copy. Mongoose initializes the registered collections and indexes, including CommercialControls.key, StripeEvents.event, sparse unique record key and number indexes, and Notifications.dedupe. Verify index creation privileges and check any manually populated keys or numbers for duplicates before startup. Preserve the counters with the invoices during backup and restore. No bulk rewrite is needed.
3. Check historical proposals, portal visibility, balances and research references against the backup. Legacy private records stay private. Legacy agreements without an anchor stay outside automatic billing. Review prior deposits and next billing dates before enrolling existing customers. Avoid creating a second agreement for an existing service.
4. Approve a versioned policy through Settings. Confirm commercial targets separately. Keep jobs off until the invoice prefix, timezone, next dates, terms, document access and recipients have been checked. Billing catches up past periods. Test the scheduler and payment events with sandbox data first.
5. If rollout must pause, stop new checkout and scheduled work, reconcile in-flight events before disabling webhook processing and preserve all financial history. Retain the previous approved terms and both application builds. Rehearse rollback on the copy.

## Approval and verification

- Confirm release scope definitions, engineering hours, reserves, capacity and margin feasibility, especially Micro maintenance. Confirm the 12-month discounts, any existing-client reduction, rollover, infrastructure allowances, taxes, cancellation, renewal and third-party charges.
- Confirm support staffing, business hours, holidays, escalation and actual monitoring, recovery, backup and availability evidence. Targets are unpublished until reviewed. Reports use recorded time, shared tickets and administrator-entered measurements. Missing measurements remain unverified. The website does not provision external monitoring or perform backups.
- Approve the production host, payment account, ACH mandates, billing calendar and recurring payment notices. The payment ledger treats refunds as reductions of the sale and reversals as reopened balances. Review provider adjustments against Stripe before financial close.
- Production activation remains pending. Stripe sandbox credentials were unavailable. External payment processing, actual email delivery and production data migration have not been verified.

## Local checks

January 1 local verification passed. Both repositories passed type checking, builds, lint and whitespace checks. Vitest passed 48 server tests and one client test. Playwright passed 10 public browser tests and one integrated workflow. Responsive checks covered phone, tablet and desktop layouts. The local health check returned a connected database and the pricing preview returned 28 features.

Run `npm run build`, `npm run lint`, `npm test -- --no-file-parallelism` and `npm run e2e` separately in each repository. The server build runs TypeScript without emission. Browser checks need both local servers. Use an isolated database, local mail and disabled jobs. Server tests use disposable MongoDB databases. Provider calls are mocked and webhook signatures are tested locally.
