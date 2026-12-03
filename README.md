# Waka Campa Engine

Waka Campa's own booking stack, replacing Rental Car Manager one subsystem at a time. It began as
a replacement for RCM's Agent API: a portal travel agents sign in to, and an Agent API behind it that speaks RCM's method names and response envelope, so moving agents off RCM's Agent API needs no retraining and minimal code changes for any agency that integrates directly.

| Part | Where it runs | What it does |
| --- | --- | --- |
| `site/agents/` | GitHub Pages (static) | Agent sign-in, search, extras, hirer details, book or quote, My bookings, booking detail, cancel |
| `site/booking/` | GitHub Pages (static) | Public booking page. Quote requests create a GHL contact and an opportunity in Booking Pipeline v1.1 at New Lead. The Book now button is present but deliberately inert |
| `site/admin/` | GitHub Pages (static) | Hire rates and the on-request rules. Passcode sign-in |
| `site/grooming/` | GitHub Pages (static) | Grooming jobs portal, pre-hire checks form, pre-hire evidence |
| `n8n/` | n8n (`dev_Agent API` on staging) | The Agent API: one webhook, `POST {"method": ...}` with a Bearer session token |
| `engine/` | Inside n8n Code nodes, in the portal's demo mode, and in tests | Pricing, availability and booking rules (RCM step1/2/3, calctotal, booking, bookinginfo, agentbookings, cancel) |
| GHL | GoHighLevel | Agents (Contacts tagged `agent_user`), agencies (Companies with agent fields), the agent booking register (Booking custom object) |

Spec and architecture: see the "Waka Campa Agent Portal - Spec & Architecture" doc.

## Phases

1. **Mirror mode (built).** Search, prices, availability and the booking itself go to RCM's Web Booking API, so RCM stays the one inventory while web bookings still live there. The existing RCM to GHL workflows (New Booking etc.) keep creating the opportunity and sending emails. bookinginfo and cancel go through RCM's Post-Booking API. Our side owns sign-in, agency scoping (an agent only ever sees and cancels their agency's bookings, and the agent code is forced from the agency record), and the agent booking register in GHL.
2. **Own engine (built and tested, not switched on).** `engine/core.js` reproduces RCM's step2/step3/calctotal maths from a catalogue held in GHL. Run it side by side with RCM until totals match, then flip the n8n route.
3. **Cutover.** Web bookings move too; RCM is switched off.

## Run it

```bash
npm test                 # engine + n8n flow tests (no network)
npm run build:portal     # copies the engine and demo data into site/agents/vendor
npm run serve            # http://localhost:8080 - demo mode, sign-in code 123456
```

Point the agent portal at the real API by setting `apiUrl` in `site/agents/config.js`:

- staging: `https://n8n.wakacampa.com/webhook/dev-agent-api`
- live (later): `https://n8n.wakacampa.com/webhook/agent-api`

## The pages

GitHub Pages publishes the whole `site/` folder, so each page has its own path:

| Path | Page | Backing workflow |
| --- | --- | --- |
| `/` | Index of the four pages | none |
| `/agents/` | Agent portal | `Agent API` |
| `/booking/` | Public booking page | `Web Quote Intake` -> `/webhook/quote-intake` |
| `/admin/` | Admin: availability sheet, rates and rules | `Admin API - *` -> `/webhook/admin-*` |
| `/grooming/` | Grooming jobs, pre-hire form, evidence | `Groomer API`, `Pre-hire Evidence`, `Pre-hire Photo Upload` |

The booking page is also served straight from n8n at `/webhook/quote` as a stopgap. That copy works,
but n8n wraps webhook responses in a sandbox CSP without `allow-same-origin`, so `localStorage`
throws there and the light/dark choice is forgotten on reload. The GitHub Pages copy has no such
problem. Prefer this one once it is live.


### The grooming pages are a staging build

They came from the `dev-pre-hire-form` repo, where a `make_pages.py` rewrote one line,
`var HOOK`, to choose the environment: `"dev-"` for staging, `""` for production. The copies
here are the staging build and are left that way deliberately. Checked 3 Dec 2026:

| Path the pages call | Production | Staging |
| --- | --- | --- |
| `groomer-api` | `Groomer API`, active | `dev_Groomer API` |
| `prehire-evidence` | **missing** | `dev_Pre-hire Evidence` |
| `prehire-photo` | **missing** | `dev_Pre-hire Photo Upload` |
| `prehire-submission` | **no workflow under either prefix** | |

So the grooming jobs portal could go live today, and the pre-hire form and evidence pages could
not. Promote those workflows before flipping `HOOK`. Nothing customer-facing depends on these
pages yet: the live Pre-Hire Tasks email sends people to `wakacampa.com/app` in GoHighLevel.

## Data captured out of RCM

Exported through the browser during the December 2026 RCM API outage, into n8n data tables:

| Table | Rows | Source |
| --- | --- | --- |
| `rcm_fleet` | 123 (90 real, the rest RCM's overbooking placeholders) | booking sheet `loadcardata.ashx`, `mode=availability`. Superseded as the supply list by the GHL fleet register, which has all 92 |
| `rcm_bookings` | 3,512 rows across three capture batches, 2022 to 2027, maintenance blocks included | booking sheet `loadcardata.ashx` |
| `wc_blocks` | 717 engine-shaped blocks: the last 45 days plus everything forward, deduped | rebuilt from `rcm_bookings` |
| `rcm_rates` | 346 retail daily rates by category, branch and season | Rates Export report |
| `wc_rate_overrides` | our own rate edits, keyed by category, branch, season **and season start** | admin portal |
| `wc_settings` | on-request thresholds | admin portal |

Two traps worth remembering. Season names repeat year to year (`11-31 January` exists for 2026 at
$269 and 2027 at $309), so anything keyed on the season name alone will apply one year's price to
another. And RCM writes `reservationno: 0` on a whole class of bookings, so a booking is not
uniquely identified by its reservation number.

## The availability engine

Built during the December 2026 RCM outage so Waka Campa can answer "what is free" without
RCM's API. Sources live in `n8n/engine/`; the `gen-*.py` scripts wrap them into n8n Workflow
SDK code. Edit the `.js` files, never the nodes.

| Endpoint | Workflow | What it does |
| --- | --- | --- |
| `POST /webhook/availability` | `WC Availability` | Free vehicles per category for a branch and date range. Public, CORS-limited to the site origins |
| `POST /webhook/admin-sheet` | `Admin API - Availability Sheet` | One row per vehicle, one column per day, with the branch each van sits at. Admin token required |
| `POST /webhook/wc-blocks-rebuild` | `WC Blocks Rebuild` | Rebuilds `wc_blocks` from the raw booking export |
| `POST /webhook/wc-fleet-dump` | `WC Fleet Dump` | Read-only dump of the GHL fleet register, shared-secret guarded |

**Supply** is the GHL custom object `custom_objects.vehicle_fleets`, which Ops maintains by hand.
**Demand** is `wc_blocks`. A van is offered only when it is on fleet for the whole window,
unbooked across it, and its own chain of bookings leaves it at the pick-up branch that day.

The chain is the part that matters. Around a third of hires are one-way, so a van that is free
on a calendar is regularly in the wrong island. Replayed against 2,546 real bookings that had
prior history, the chain put the van at the right branch 2,538 times (99.69%); the 8 misses are
repositions RCM recorded no booking for.

Rules the engine enforces, all overridable from `wc_settings`:

| Rule | Default | Why |
| --- | --- | --- |
| `min_hire_days` | 1 | Brix |
| `pickup_cutoff_hours` | 24 | Brix |
| `turnaround_hours` | 0 | What RCM actually does: the shortest gap between two hires on one van in five years was 12 minutes |
| `onrequest_lead_days`, `onrequest_hire_days` | from the admin portal | Flag an enquiry as on request rather than refusing it |

One-way hires are allowed. Category substitution is not: the pools are separate.

### Things that will bite you

- `reservationno` is `0` on a whole class of RCM bookings, so it is not a key. A booking is
  identified by the van plus its exact window.
- `mode=availability` on the booking sheet feed is **not** a complete supply list. It returns 90
  vehicles and hides T224 and T159, and pads with 33 virtual placeholders. `mode=reservations`
  returns all 92 real vehicles and the full booking history back to 2022.
- `locationoriginalid` is Auckland for every vehicle. It is where the van was registered, not
  where it is. `current_branch` in GHL, or the chain, is the real answer.
- `responseCode` on a Respond to Webhook node belongs under `options`. Set at the top level it
  is silently ignored and every response returns 200.
- Code node bodies must be embedded as JSON string literals. A backtick template literal eats
  the backslashes, which destroys every regex in the body and leaves a workflow that looks
  correct and rejects everything.

## Deploy the n8n workflow

Code nodes are generated from `n8n/src/*.js` - edit those, not the nodes.

```bash
AGENT_TOKEN_SECRET=... RCM_USERNAME=... RCM_PASSWORD=... \
  node scripts/build-n8n.js --env staging --out /tmp/agent-api.staging.js
```

Then create/update the workflow from that file (n8n MCP `update_workflow`, id `h92Mh5FWvUH0shwP` for staging). The committed `n8n/agent-api.staging.workflow.js` has `__SET_IN_N8N__` placeholders and no secrets.

After deploying:

1. In n8n, set the GHL credential on the 6 GHL HTTP nodes (Find Agent Contact, Get Agency Record, Email Login Code, Load Agent Bookings, Save Agent Booking, Mark Booking Cancelled) to the staging private-integration header credential the other dev_ workflows use.
2. Publish the workflow. Login codes live in workflow static data, which n8n only saves on production executions.

## Set up an agency in GHL

See `ghl/setup.md`.

## API

`POST /webhook/dev-agent-api`, JSON body `{ "method": "<name>", ...params }`, header `Authorization: Bearer <token>` (except the two login methods). Responses use RCM's envelope: `{ status: "OK"|"ERR", error, results: [...], issues, ms, code? }`.

| Method | Notes |
| --- | --- |
| `login.request` `{email}` | Emails a 6-digit code if the email is an agent user of an enabled agency. Same reply either way. |
| `login.verify` `{email, code}` | Returns `{token, user, agency}`. Token lasts 12 h. |
| `me` | Agency, agent code, commission %, cancel permission |
| `step1`, `step2`/`search`, `step3`/`select`, `calctotal` | As RCM v3.2. `agentcode` is always the agency's. |
| `booking` | As RCM v3.2. `agentcode`, `agentname`, `agentemail` are forced from the session; `agentcollectedamount` only if the agency allows it. Optional `expectedtotal` and `display*` fields are used for the register. |
| `agentbookings` | `reservationno`, or `startdate`+`enddate` (+ `bookingstatus`, `datefield=pickup`) |
| `bookinginfo` | `reservationref` or `reservationno`; own agency only |
| `cancelreasons`, `cancelbooking` | Own agency only, and only if the agency has `can_cancel` |
| `locations`, `locationdetails`, `categorytypes`, `categorylist`, `driverages`, `countries`, `donotrent`, `packages`, `relocationspecials`, `customfields` | Passed through to RCM |

`docs/rcm-agent-api-reference.md` has every RCM method, parameter and output field captured from the sandbox.
