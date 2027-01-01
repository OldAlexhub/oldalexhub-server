# Old Alex Hub payments

1. Open the [Stripe Dashboard](https://dashboard.stripe.com/) in a sandbox. In Developers → API keys copy the matching sandbox pair. Put `sk_test_…` in `server/.env` as `STRIPE_SECRET_KEY` and `pk_test_…` in `client/.env` as `VITE_STRIPE_PUBLISHABLE_KEY`. Keep keys out of source control. Start with `STRIPE_MODE=test`, `STRIPE_CURRENCY=usd`, `STRIPE_ACH_ENABLED=true`. Leave collection, autopay and billing jobs off until testing with an isolated database and local mail.
2. Complete business verification before activation. In Settings → Bank accounts and scheduling, add and verify an eligible US business checking account for USD [payouts](https://docs.stripe.com/payouts). In Settings → Payment methods enable Cards and [ACH Direct Debit](https://docs.stripe.com/payments/ach-direct-debit), review mandate and notification settings, and complete any requested Financial Connections onboarding. A payout bank account is separate from a customer's debit authorization.
3. In Workbench → Webhooks create an account event destination for snapshot events. The intended production endpoint is `https://oldalexhub.com/api/stripe/webhook`. Confirm the canonical host and route POST directly to Express without redirects or body changes. Match the installed server SDK API version. Select these exact events from `services/stripe.ts`.

```text
payment_intent.succeeded
payment_intent.processing
payment_intent.payment_failed
payment_intent.canceled
payment_intent.requires_action
setup_intent.succeeded
setup_intent.setup_failed
setup_intent.canceled
charge.updated
charge.refunded
charge.dispute.created
charge.dispute.updated
charge.dispute.closed
charge.dispute.funds_reinstated
charge.dispute.funds_withdrawn
refund.updated
refund.failed
mandate.updated
payment_method.detached
```

4. Reveal the destination signing secret and set `STRIPE_WEBHOOK_SECRET=whsec_…` on the server. For local testing use the separate secret printed by [Stripe CLI](https://docs.stripe.com/webhooks) after running the following commands. Keep the listener open.

```sh
stripe login
stripe listen --events payment_intent.succeeded,payment_intent.processing,payment_intent.payment_failed,payment_intent.canceled,payment_intent.requires_action,setup_intent.succeeded,setup_intent.setup_failed,setup_intent.canceled,charge.updated,charge.refunded,charge.dispute.created,charge.dispute.updated,charge.dispute.closed,charge.dispute.funds_reinstated,charge.dispute.funds_withdrawn,refund.updated,refund.failed,mandate.updated,payment_method.detached --forward-to http://localhost:4000/api/stripe/webhook
```

5. In the isolated sandbox set `STRIPE_ENABLED=true`, restart both apps and open Settings → Commercial settings. Issue a test invoice for a sandbox customer. Sign in as that customer, choose Invoices → Pay Invoice and use Stripe's [test cards](https://docs.stripe.com/testing) and [ACH test accounts](https://docs.stripe.com/payments/ach-direct-debit#test-your-integration). Check failed and interrupted checkout, delayed confirmation, duplicate deliveries, refunds, disputes, receipts, fees and the open balance against the Dashboard. Use actual OAH invoices so the test objects carry the correct metadata. An unrelated CLI fixture will not settle one.
6. Test recurring invoices separately with `BILLING_JOBS_ENABLED=true`, `BILLING_TIMEZONE=America/New_York` and `INVOICE_PREFIX=OAH`. Enable `STRIPE_AUTOPAY_ENABLED=true` only for testing [saved payment methods](https://docs.stripe.com/payments/save-and-reuse) with consent. Verify opt-in, advance notice, revocation, one charge on the billing date and manual retry after failure. OAH owns recurrence. Do not create parallel subscriptions in Stripe.
7. After approval, repeat the Dashboard configuration in live mode. Require HTTPS, protect redirect query strings from access logs, set the real `SITE_URL`, install matching live keys, live destination secret and `STRIPE_MODE=live`. Rebuild the client and restart the API. Enable payments, jobs and autopay separately. Monitor delivery failures and reconcile pending intents before changing keys or modes. Never switch an existing ledger between sandbox and live.
