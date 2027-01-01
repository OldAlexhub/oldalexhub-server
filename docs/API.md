# HTTP API

Use the same origin with base path `/api`. JSON requests require Content-Type application/json. Files use application/pdf. Errors return an error string. Invalid input generally returns 400, missing authentication 401, denied access 403, unavailable records 404, duplicate records 409 and policy checks 422. Rate limits return 429.

## Session

POST `/auth/login` with username (or email) and secret. Only accounts enrolled in two-factor authentication receive a challenge response. For those accounts repeat the login with the verification code in `code` to finish sign-in. Keep the HTTP-only session cookie. GET `/me` returns identity, role, organization and csrf. Include the latter as X-CSRF-Token on authenticated writes. POST `/auth/logout` with an empty object revokes this session. POST `/auth/forgot` with email generates a one-use 30-minute token for an existing account. POST `/auth/reset` with key and secret invalidates existing sessions. Browser origins must match SITE_URL.

## Public

- GET `/health` returns database readiness. GET `/content` returns published material.
- GET `/public/pricing` returns the effective version, size bands, starting rates, terms and solution names. Unapproved pricing returns 503 outside loopback development.
- POST `/public/pricing/estimate` using the current catalog version and zero-based selections. A feature example is `{"tier":1,"plan":1,"design":{"eligibility":"None of the above","products":[1,2],"functions":[],"mobile":[],"desktop":[],"ai":[],"management":[0,0,0,0,0,0,0,0],"contract":false}}`. For automatic classification replace tier with company and at least two measures from employees, locations, users and revenue (range lower endpoint). For legacy catalogs without release use solution and investment. The server rejects supplied totals and stale versions.
- POST `/public/pricing/pdf` with the returned selection. The server recalculates the PDF. Neither operation creates a lead. To include an estimate with an inquiry, send that selection under `pricing` with `sharePricing: true` after explicit consent.
- POST `/comparison.pdf` accepts the assumptions in `shared/comparison.ts` and returns PDF bytes.
- POST `/intake/inquiry` creates a lead, organization and contact. Send eligibility set to `None of the above`, name, company, email, industry, employees (a positive integer string), problem, optional phone and consent set to true. Identical submissions are acknowledged once. The requester and internal inbox receive separate messages through the configured mail transport.
- POST `/intake` accepts the five groups of fields in `shared/forms.ts`. With an `invitation` key and the original email, the assessment attaches to the existing lead and organization. Without a key, the standalone form retains the original behavior. Numeric intake answers use strings. Consent must be true. An identical email, company and problem combination is acknowledged without creating a second lead.
- POST `/proposal` with link reads a valid bearer link. Include decision with status, name, hosting and optional reason to respond. The browser transports tokens in fragments so server access logs omit them.

## Staff and administrator

Use the `/admin` prefix for this section.

| Method and path | Purpose |
| --- | --- |
| GET /overview | Leads, organizations, contacts, users, follow-ups and counts. Optional since, until, page, stage, q, org and discovery=1. Dates are UTC YYYY-MM-DD |
| GET /metrics | Operational aggregates, pending tasks and project comparisons. Optional since and until |
| POST /organizations | Create from name |
| POST /contacts or PATCH /contacts/:id | Save name, email, phone and title for an existing org |
| POST /leads | Record an internal lead with name, email and either org or company. Accepts phone, title, value, stage, followUp and note. No email is sent |
| POST /leads/:id/discovery | Create a single-use key for a Qualified or Discovery Scheduled lead. It expires in seven days. A replacement invalidates the previous key. Share the resulting /discovery#invite=… link privately |
| GET or PATCH /leads/:id | Read discovery and activity or update stage, value, assigned, followUp, tags, kind and note |
| GET or POST /records/:type | List by org and page or save a record. Include id and revision on edits. See shared operations schema |
| POST /records/:type/:id/archive | Administrator archival |
| GET or POST /files | List by org or upload a private PDF up to 5 MB with query parameters org, kind, name and optional lead |
| POST /files/:id | Administrator approval with shared boolean |

Download authorized files using GET `/files/:id` without the admin prefix. CRM attachments remain private.

## Administrator only

These endpoints use the `/admin` prefix.

| Route | Action |
| --- | --- |
| POST /users, POST /users/:id/revoke | Provision role and organization, or set disabled and revoke sessions |
| GET /roles, GET /audit | Role definitions and latest 200 audit records |
| GET /pricing, GET /discovery/:org | Private policies, scenarios, proposals, research and discovery import |
| POST /policy/preview | Compare a proposed policy and selection with the effective version. Includes publication checks and a customer preview. No write |
| POST /policy, POST /policy/:id/publish | Validate a draft, then approve with optional ISO effective timestamp |
| POST /estimate | Send input for simulation. Include save, version, name, org and scope to persist. Exceptions also require approve and input.reason |
| POST /research, PATCH /research/:id | Record a paid engagement or update progress and sharing |
| POST /proposals | Scenario ID and ordered fields as defined in shared proposal schema. Revisions require previous ID and revision |
| GET /proposals/:id/pdf, GET /proposals/:id/history | Render or inspect historical snapshots |
| POST /proposals/:id/status | Advance status using current revision. Sending requires recipient |
| GET or POST /content/:type | List editorial entries or save slug, draft, action and reviewed flag |

## Client only

GET `/portal` reads the session organization. POST `/portal/tickets` accepts type, name and description. POST `/portal/proposals/:id` accepts revision and decision fields. GET `/portal/proposals/:id/pdf` downloads a proposal. Clients cannot select another organization in these requests.

## Commercial workflows

- GET `/public/benchmarks` exposes reviewed service targets and sourced wages. POST `/public/alternatives` takes comparison assumptions plus wage, hours, benefits share, management, infrastructure and supplier charges.
- Administrators use GET or POST `/admin/commercial`, GET `/admin/preview/:org` and POST under `/admin` to `onboard`, `invite/:id`, `estimate/inquiry/:id`, `project/:id`, `agreement/:id`, `milestone/:id`, `issue`, `invoice/:id`, `refund/:id`, `reconcile/:id` or `retry/:id`. Use a fresh UUID per custom invoice and reuse that key on retry.
- Staff and administrators read `/admin/inbox` and post to `/admin/thread/:id`. The client counterpart is `/portal/thread/:id`. Client-only POST `/portal/checkout/:id` takes an invoice ID and POST `/portal/autopay/:id` takes an agreement ID and boolean consent. GET `/billing/:id/pdf` accepts an optional payment ID as `payment`.
- Stripe sends signed raw events to POST `/stripe/webhook`. See [payment setup](STRIPE_SETUP.md).
