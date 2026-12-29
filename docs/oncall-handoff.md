# Hand an Uptime incident to Oncall

Uptime owns checks, retained evidence, alert routing, repeat reminders and
monitoring reports. An owner can feed confirmed incidents to
[Oncall](https://github.com/just-every/run-oncall) for responder coordination.
Whether Oncall pages anyone, and how, is set in Oncall. This connector makes no
capability claim for PagerDuty, Splunk On-Call, Lamp or Atlassian Statuspage.

## Carry an incident yourself

An agent that works in both tools can pass a confirmed incident on without a
direct connection. An Oncall administrator creates an **Events API** source for
the service and gives the agent its key. Put planned work in
[maintenance](/docs/monitors) first, so it opens no incident to carry.

Read `uptime.incidents.list` with the `monitorId` and a `from` time, and copy its
IDs into the event sent to Oncall's `/api/ingress/SOURCE`. Without a time the list
holds only what is still open, so it never shows a recovery. Do not make up your
own IDs:

| Oncall field | Trigger | Recovery |
| --- | --- | --- |
| `intent` | `trigger` | `recover` |
| `eventId` | `triggerId` | `recoveryId` |
| `key` | `monitorId` | the same |
| `generation` | `key` from the list | the same |
| `observedAt` | `startedAt` as ISO time | `endedAt` as ISO time |

Also send `source`, `environment`, `severity` and a `title` that names the
monitor, as that source's page in Oncall describes.

- Nothing reaches Oncall while the agent is not running. For cover at all hours,
  have the owner add the direct destination below.
- Send a trigger only while `endedAt` is null. An incident that is already over
  needs nobody woken.
- Send a recovery only once `recoveryId` is present, and only for a trigger you
  sent. A blank or missing field can itself page someone as an incomplete event.
- To retry, repeat the same values. Oncall answers `duplicate: true` and pages
  nobody again. Changed values under the same `eventId` are refused with 409. A
  new `key` or `generation` is a new alert and pages again.
- Use either this or a direct destination for a monitor, not both. They are
  separate sources in Oncall, so each would page.

Oncall holds the record of who was paged and when. Copy what you learned to the
incident with `uptime.incidents.note`.

## Configure the private owner API

In Oncall, create a **Native Events API** routed key with **Bearer token**
authentication, an explicit allowed service and a published catch-all to that
service. Use its internal service ID and exact environment. Keep that credential
in a private secret store. The key grants intake only.

Create a destination through `POST /api/notifications/destinations`:

```json
{
  "name": "Oncall incident intake",
  "kind": "webhook",
  "url": "https://oncall.example.com/api/ingress/intake:KEY_ID",
  "webhookSigning": true,
  "webhookTemplate": {
    "version": 1,
    "method": "POST",
    "mode": "oncall",
    "template": {
      "source": "intake:KEY_ID",
      "service": "SERVICE_ID",
      "environment": "production",
      "severity": "critical"
    },
    "headerNames": ["authorization"]
  },
  "webhookHeaders": {
    "authorization": "Bearer REPLACE_WITH_PRIVATE_SCOPED_TOKEN"
  }
}
```

Replace the uppercase placeholders. The URL's source and the configured source
must agree. The route selected by Oncall must select the configured service;
an unrouted receipt cannot acknowledge this handoff. Severity accepts
`critical`, `warning` or `info` and defaults to `critical`. The endpoint and
bearer header remain encrypted installation-local credential material. Portable
configuration contains header names, never their values. The ordinary Uptime
webhook signatures remain enabled; Oncall authenticates this profile with its
scoped bearer token, independently of those signatures.

### The company's own Oncall, without a second factor

Saving a destination normally asks for a second factor verified in the last
five minutes. If the deployment sets `ONCALL_HANDOFF_URL` to the intake address
above, exactly (`https://oncall.example.com/api/ingress/intake:KEY_ID`, with no
trailing slash, port, query or fragment), the owner can create this destination
with that URL without one. Only the hosting account can set the address. The
source must name the same intake key, and signing and the bearer shape are
checked as usual. The audit trail records a `step_up_exempt_oncall` entry.
Every other case still asks for a factor: any other URL or request format, an
admin or member, a later change to the URL, a key rotation, and erasure.

Review and apply the destination selection through the existing
`POST /api/monitors/:id/alert-route/preview` and
`POST /api/monitors/:id/alert-route/apply` doors. These require the current
owner session and fresh second-factor proof. The latter uses the preview digest.
Contact repeats, recovery and fallback settings retain their existing semantics.

This profile sends confirmed failures, their configured reminders and matched
recoveries. Generic test sends, drills, reports and unrelated warning types
cannot manufacture an incident handoff. They fail preparation for this profile.

## Inspect an isolated Oncall drill

The agent that created a paused monitor with `lifecycle: "creator_managed"` can
call `uptime.drills.prepare` with its `id` and current `version`. Preparation
requires a fresh monitor and one enabled Oncall destination matching the
deployment's `ONCALL_HANDOFF_URL`. If an ordinary report already contains
the monitor, preparation returns `disposable_in_use`. Create a fresh monitor
to preserve that report's history. Once prepared, the monitor is excluded from
ordinary scheduled and recurring service report deliveries. Pass the returned `credential_sha256` to
`oncall.drills.prepare`, then give the resulting route ID to `uptime.drills.bind`
as `route_id` alongside the monitor ID and version. Enable the route in Oncall
and resume the monitor in Uptime.

Call `uptime.drills.inspect` with the monitor ID. The top-level `state` advances
from `prepared` to `bound`, then to `opened` and `recovered` as Oncall
acknowledges each event. The response includes the route ID, the acknowledged
alert ID, and the opening and recovery acknowledgment times in Unix milliseconds.

The `jobs` object starts empty. Each queued event adds a `trigger` or
`recovery` entry with `state`, `attempts`, and the last outcome `code`.
A `queued` entry with zero attempts awaits its first send. A `queued` entry with
attempts remaining after a refusal awaits a retry. A `sending` entry has been
claimed for dispatch, `accepted` records a validated suppressed receipt, and
`failed` is terminal. After inspection, pause and dispose of the monitor in
Uptime and retire its route in Oncall.

### Remove a recovered drill and read its notes

The creating agent can remove the drill after its own incident work, including
acknowledgments and comments. Recovery resolves the incident. A manual
resolution by a console operator is separate work and remains protected.

1. Wait for `recovered` and both jobs to show `accepted`. Leave an already
   retired route closed. There is no need to run the drill again.
2. Confirm `uptime.monitors.read` shows the paused monitor. Pass its `id` and
   current revision as `version` to `uptime.monitors.dispose`. After a direct
   `disposable_in_use` refusal, reuse the original `idempotency_key`.
3. Keep the returned `receiptId`. The identical request retrieves the same
   receipt under current authorization during the 30-day replay window.
4. To read retained notes, call `uptime.drills.inspect` with only
   `{"receipt_id":"<receiptId>"}`. The `comments` array includes edit
   history. Deleted text stays deleted. The monitor and live incident are gone.

The private record stays on the original installation with the local receipt,
outside product backups. It survives call expiry. Erasing the sponsoring
operator removes it. Reads require the same agent, owner sponsor, client
and consent under current policy.

Cleanup also works for existing drills while Uptime can verify the original
decisions and call results. Missing evidence, another participant’s work,
shared assignments or attached deliveries still block disposal.

## The native event and the three facts

Only Oncall's native event fields are sent: `source`, `eventId`, `service`,
`environment`, `key`, `generation`, `intent`, `severity`, `title`,
`observedAt` and `evidence`. The title reads `Down: <monitor name> (<host>) · seen from <networks>`, or
`Recovered: ...`, so a page says in plain words what is down. It carries the monitor's
name, the target host and the distinct failing network labels, never an id. Multiple checks with the same label contribute
one label, never independent locations. The evidence URL opens the authenticated
Uptime incident. Oversized native fields refuse preparation.

The monitor's key stays stable. Each confirmed incident supplies a new
generation, shared by its trigger, reminders and recovery. Each observation has
its own event ID; retries preserve that ID and the exact original bytes.
Recovery uses `intent: "recover"`. Source recovery never resolves an Oncall
human incident.

Read `handoff` in `GET /api/notifications`, or the incident's deliveries and
`sibling_handoff` timeline entry in `GET /api/incidents/:id`.

| Fact | Evidence and time |
| --- | --- |
| acknowledged | A 2xx native response with a matching event ID, service and observation time, receiver receipt UUID and canonical acceptance time. The fact includes the local response time, receiver time and original attempt reference. |
| deliveryAcknowledged | The same validated evidence for this delivery ID. It is Unknown until this delivery has its own receipt. |
| received | Unknown, with no invented source or time. The native intake credential has no scoped native alert receipt read door. |
| responded | Unknown, with no invented source or time. No scoped native door attributes a human response to this source, key and generation. |

Acknowledgment is not receipt, and receipt is not response. A repeated request,
reminder or recovery retains the first evidenced acknowledgment for that
destination credential and incident generation. It does not add a second incident-level
`sibling_handoff` timeline entry. The raw response body is not retained as handoff evidence;
only the bounded receipt identity and timestamp survive.

Oncall's `GET /api/v1/incidents` uses a separately provisioned service account
and describes declared coordination incidents. Its documented machine
acknowledgment is explicitly not proof that a person responded. Uptime does not
borrow a human session or promote that machine action into responder evidence.

## Read transport evidence through a paired agent

Call `uptime.incidents.read` with `{"id":"<trigger.id>"}` from the native
monitor report. The existing `uptime:read` and monitor permissions apply.
Match `transport.jobs` by `eventId`, `kind` (trigger or recovery) and
`destinationRef`. This reference groups one destination and credential
version within this incident. Use `jobRef` to distinguish jobs. The first
100 jobs in creation and ID order are shown. Check `transport.truncated`.

Each job gives its channel, recorded state and nullable `acceptance`.
Use only `acceptance.at` for Uptime's local time in Unix milliseconds.
Its source is an accepted `integration_attempt` with an `attemptRef`, or an
accepted email `notification_job`. A state alone, a development email,
a resolution or an attempt start supplies no acceptance time.

`transport.oncallAcknowledgments` gives the first retained validated return
per represented destination version. Its `eventId`, `kind`, `jobRef` and
`attemptRef` identify the actual origin, which can be a reminder. Its source
is `oncall_native_intake`. Compare local `at` in Unix milliseconds with
`receiverAcceptedAt` on Oncall's ISO clock. `receiptRef` and the other
references are opaque and incident-specific. The send classifier checks
the request echoes. The read checks the recorded outcome and the retained
receipt pair. Missing evidence stays unknown, including when the receipt
was scrubbed. Neither clock proves downstream delivery, a coordination
action or a human response. Top-level `acknowledgedAt` remains local
incident coordination.

The unscoped owner's Business agent gets Oncall's own receipt in
`uptime.incidents.list`, as `oncall[].receiptId` with the alert's `key`. In
`oncall.alerts.list`, the matching alert has that `key` and lists the receipt in
`observations[].receipt`. Oncall does not send Uptime the alert's own ID.

## Loss and uncertainty

Connection loss, timeout, 5xx, 429 and a 2xx missing a valid matching receipt
remain uncertain while the existing bounded retry policy permits another
attempt. Exhaustion is failed, never delivered. Retries reuse the original key,
generation, event ID and bytes so a returning Oncall can deduplicate an alert
already stored before a lost response.

Missing or stale probes stay Unknown or insufficient. They cannot confirm an
outage, prove availability or produce a recovery. This handoff supplies neither
an availability guarantee nor evidence of human delivery.

Configure the handoff in Settings › Alerts → Add destination → Webhook → Request
format **Oncall handoff**. Sent alerts shows Acknowledged, Received and Responded
for each alert. When the acknowledgment shows the incident's first alert on
a later row, **This delivery** shows that row's own validated Oncall intake
time or Unknown. Received and Responded stay Unknown.

In the operator JSON, `handoff.acknowledged` is still the first receipt for
this incident and destination version. `handoff.deliveryAcknowledged` is
the receipt for the row's own delivery ID. For Oncall readback, find the
alert by its trigger's receipt and then match the recovery observation by
the exact recovery `eventId` within that alert's generation.
