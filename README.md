# n8n nodes for FlightByte

[FlightByte](https://flightbyte.dev) is a flight status API with signed webhooks. This package adds two nodes to [n8n](https://n8n.io):

- **FlightByte** looks flights up and manages the flights you watch.
- **FlightByte Trigger** starts a workflow when a watched flight changes: gate, time, delay, cancellation, diversion, baggage belt and more. It checks the signature of every webhook.

One trigger serves any number of flights, and flights can be added at any time, by any workflow.

[Installation](#installation) · [Credential](#credential) · [Operations](#operations) · [Watch many flights](#watch-many-flights) · [Test and production URLs](#test-and-production-urls) · [Cost](#cost-and-duplicates) · [Troubleshooting](#troubleshooting)

## Installation

| Where n8n runs | How to install |
| --- | --- |
| Self-hosted, n8n 2 | An owner or admin opens **Settings > Community nodes > Install** and enters `@flightbyte/n8n-nodes-flightbyte`. See n8n's [installation guide](https://docs.n8n.io/integrations/community-nodes/installation/). |
| Self-hosted, n8n 3 | As above, but n8n 3 blocks packages that n8n has not verified. Until this one is verified, start n8n with the environment variable `N8N_UNVERIFIED_PACKAGES_ENABLED=true`. This allows every unverified package, not only this one. |
| n8n Cloud | Only after n8n has verified the package. |

The package is on [npm](https://www.npmjs.com/package/@flightbyte/n8n-nodes-flightbyte). Verification by n8n is a separate step. **This package is not verified yet.** This section will say so when that changes.

Tested with n8n 2.50 and 3.7, in regular and queue mode. No runtime dependencies.

## Credential

Create a **FlightByte API** credential and use the same one in both nodes.

| Field | What to enter |
| --- | --- |
| **API Key** | Your key from [app.flightbyte.dev](https://app.flightbyte.dev/signup). |
| **Webhook Signing Secret** | A long random text you make up, at least 24 characters. For example `whsec_` followed by the output of `openssl rand -hex 24`. Flight lookups work without it. Creating watches and the trigger need it. |
| **Previous Signing Secret** | Only when you change the secret. See below. |

Testing the credential reads one row of your watches. It uses one request and no watched flight.

**Changing the secret.** A watch keeps the secret it was created with. Move the old secret to *Previous Signing Secret* and enter the new one. The trigger accepts both. Clear the old one when those flights are over.

## Operations

| Resource | Operation | Uses |
| --- | --- | --- |
| Flight | Get, Get Timeline | 1 request |
| Watch | **Create** | **1 watched flight or credit**, plus 1 request, and 1 or 2 more to look for an existing watch |
| Watch | Get, Update, Delete, Pause, Resume, Send Test Event | 1 request |
| Watch | Get Many | 1 request per 200 watches |
| Watch | Get Many Events, Get Many Deliveries | 1 request, the latest 100 at most |

A *watch* is what the FlightByte docs call a [subscription](https://flightbyte.dev/docs/subscriptions).

**Dates** are the local departure date at the origin, as `YYYY-MM-DD`. In an expression: `{{ $json.departure.toDateTime().toFormat('yyyy-MM-dd') }}`.

**A flight number can have several legs in a day.** TK1 may fly SAW to AMS in the morning and IST to JFK in the afternoon.

- *Flight > Get* without an **Origin** returns a default leg. The simplified output lists all of them in `legs`, and the full output in `alternates`.
- *Watch > Create* does not guess. It stops, bills nothing and lists the legs. Set **Origin**.

## Watch many flights

1. **Receive.** Add **FlightByte Trigger** to a workflow and publish the workflow (*Activate* in older n8n versions). Open the node, expand **Webhook URLs** and copy the **Production URL**.
2. **Watch.** In any workflow, add **FlightByte** with *Watch > Create* and paste that URL into **Webhook URL**. Every input item becomes one watch, so a sheet, form or database query can feed it. Add your booking reference under **Metadata**.
3. **React.** Every watch posts to the same trigger. Use `type`, `subscriptionId` and `metadata` to tell events apart, then add Slack, Telegram, email or any other node.

A node cannot read the URL of a trigger, so step 1 is done by hand, once.

Two workflows to import are in [`examples`](examples):

- [`flight-alerts-to-slack.json`](examples/flight-alerts-to-slack.json): the trigger, duplicate removal and Slack messages.
- [`watch-flights-from-a-list.json`](examples/watch-flights-from-a-list.json): creates one watch per flight in a list.

### What the trigger returns

The [event](https://flightbyte.dev/docs/webhooks#payload) exactly as FlightByte signed it:

```json
{
  "id": "evt_2f0c8a4e-6f1d-4d0d-9a3b-0f1e2d3c4b5a",
  "type": "flight.updated",
  "subscriptionId": "sub_7fd9fa92faf3475db99b",
  "flightKey": "TK1848:2027-03-14@ATH-IST",
  "flight": { "...": "the full flight" },
  "changes": [
    { "type": "departure.gate.changed", "from": "A11", "to": "A22", "message": "Departure gate changed from A11 to A22" }
  ],
  "metadata": { "bookingRef": "BK-1042" }
}
```

A message for Slack, Telegram or email can be as short as:

```text
{{ $json.changes.map((change) => change.message).join('\n') }}
```

### Repeats and order

FlightByte sends an event again when your answer was late or lost, and a retry can arrive after a newer event. The trigger passes on everything that is correctly signed. It does not remove repeats or sort.

- **Repeats** have the same `id`. Put n8n's **Remove Duplicates** node after the trigger, with *Remove Items Processed in Previous Executions* on `{{ $json.id }}`. In that node's settings, turn **Retry On Fail** on. Events that arrive at the same moment share one stored list, and without the retry some of those executions stop there and their events are lost.
- **Order**: compare `createdAt`, or `flight.fetchedAt`.

## Test and production URLs

| | Test URL | Production URL |
| --- | --- | --- |
| Answers | after you start a test in the editor, for a short time and one event | while the workflow is published (active) |
| Use it for | building the workflow | real watches |

*Watch > Create* refuses a test URL, because the watch would lose its changes. To try a workflow in the editor with an existing watch:

1. *Watch > Update*: set **Webhook URL** to the Test URL.
2. Start the test on the trigger (**Execute step**), then run *Watch > Send Test Event*.
3. *Watch > Update*: set the Production URL again.

To build one from the start, turn on **Allow Test URL** under *Additional Fields* of *Create*. It still uses a watched flight.

### When the workflow changes

The trigger never creates, pauses or deletes watches. Publishing a workflow is therefore free, and unpublishing it does not stop your watches.

| What happens | Effect | What to do |
| --- | --- | --- |
| Workflow unpublished (deactivated) or deleted | n8n answers 404. FlightByte does not send those events again, and suspends a watch after 20 in a row. | Pause or delete the watches you do not need. |
| Workflow published again | The same URL works. | *Get Many Events* shows what was missed. *Resume* suspended watches. |
| URL changed (workflow copied, new domain) | Watches still post to the old URL. | *Get Many*, then *Update* the **Webhook URL**. |
| n8n restarted | FlightByte retries for about eight minutes. | Nothing. |

## Cost and duplicates

FlightByte and n8n are separate products with separate prices. See [FlightByte pricing](https://flightbyte.dev/pricing).

- A watch uses one watched flight or prepaid credit **when it is created**, however many webhooks it sends.
- **Deleting a watch does not give it back.**
- Every other operation, and every lookup, counts only as requests.

**Running a workflow twice does not bill twice.** By default, *Watch > Create* first looks for a watch with the same flight, webhook URL and metadata, made with the same API key. If there is one, it comes back with `"reused": true` and nothing is billed, even if that flight is already over. A repeat within 24 hours is also caught by FlightByte itself. To change an existing watch, use *Update*.

Good to know:

- Some airports have two codes, such as IST and ISL for Istanbul. Either one finds the existing watch.
- Different metadata means a different watch. For several travellers on one flight, create one watch and keep the travellers in your own table.
- With a **Flight ID**, only the 24-hour check applies.
- *Create Another Watch* turns both checks off.

## Troubleshooting

| What you see | Why, and what to do |
| --- | --- |
| *Package … is not vetted for installation* | n8n 3 blocks packages that n8n has not verified. See [Installation](#installation). |
| *FlightByte did not accept the API key* | The key is mistyped, revoked or expired. Copy it again from [app.flightbyte.dev/keys](https://app.flightbyte.dev/keys). |
| *No watched flights are left* (402) | Your plan, overage cap or credits are used up. The message says which one and when the count starts over. Nothing was created or billed. |
| *The FlightByte request quota … is used up* (429) | For the minute limit, turn on **Retry On Fail** or add a **Wait** node. For the day or month limit, wait or change the plan. |
| *'Webhook URL' is not a public https address* | FlightByte needs public HTTPS. Behind a proxy or tunnel, set n8n's `WEBHOOK_URL` so the node shows the right address. |
| The workflow does not go live | *Webhook Signing Secret* is empty in the trigger's credential. n8n tries for a while before it says so. |
| Deliveries show `401` | The secret differs. Use the same credential in both nodes. For watches created elsewhere, put their secret in *Previous Signing Secret*. If the secrets match, check the clock of the n8n server: more than five minutes off is refused. |
| Deliveries show `404` | The workflow is not published, or the watch has the Test URL or an old URL. |
| Deliveries show `500` with *no signing secret* | The credential of the trigger lost its secret. FlightByte retries for about eight minutes. |
| A watch is `suspended` | 20 deliveries in a row did not arrive, or the leg was unclear. Read `statusReason` with *Watch > Get*. Repair the cause and use *Resume*. For an unclear leg, create the watch again with **Origin**. |
| A watch is `pending` | The airline has not published the flight yet, usually until about two days before. It starts by itself. |
| No test event arrives | A paused watch does not deliver. *Resume* it first. |

*Watch > Get Many Deliveries* shows each attempt with its HTTP status.

## Security

- The trigger computes HMAC-SHA256 over the exact bytes received, compares in constant time and refuses signatures more than five minutes old. Without a signing secret it accepts nothing.
- The API key, the signing secret and its hint, and custom delivery headers of a watch are never part of the output or of messages. To protect those headers, this node also does not set them.
- Metadata is sent to FlightByte and comes back in every webhook. Use a reference, not personal data.

## Not included

- *Search flights*: the API's search is the same lookup as *Flight > Get*.
- Revealing or rotating a watch's secret: it would put a secret into workflow data, and a rotated watch would no longer match the credential.

## Development

Needs Node.js 22 or later and npm 11.

```bash
npm install
npm run lint
npm test            # unit tests, no network
npm run build
npm run test:e2e    # n8n 2 and 3 and queue mode in Docker, with a stub API
npm run dev         # n8n with these nodes at http://localhost:5678
```

No test uses a real key or a credit. Releases are described in [docs/PUBLISHING.md](docs/PUBLISHING.md).

## Resources

- [FlightByte documentation](https://flightbyte.dev/docs), [webhooks](https://flightbyte.dev/docs/webhooks), [API reference](https://flightbyte.dev/docs/reference)
- Support: [flightbyte.dev/contact](https://flightbyte.dev/contact) or [Telegram](https://t.me/flightbyte)
- [n8n community nodes](https://docs.n8n.io/integrations/community-nodes/)

## License

[MIT](LICENSE)
