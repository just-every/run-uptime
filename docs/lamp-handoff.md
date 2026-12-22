# Follow an outage through Lamp

Use the owner's paired agent in each installation. Lamp controls the public
wording, publishing policy, subscription preferences and notification queue.
A successful intake can leave a private incident with no public update.

## Connect a monitor

1. Read the monitor ID in Uptime. In Lamp, use `lamp.components.list` to
   select the component on the intended page. Call `lamp.alerts.connect_uptime`
   with a fresh 32-byte base64url key and `monitor_mappings` containing
   `{monitor_id, component_id}`. To replace an existing source's mappings use
   `lamp.alerts.map_uptime_monitors` with its source ID and the complete list.
2. With the Lamp page's HTTPS origin configured as `LAMP_INTAKE_ORIGIN`,
   pass `address_base` plus a slash and the key privately as `url` to
   `uptime.destinations.connect_lamp`. Keep the address out of reports.
   The connection uses the default signed JSON. It does not map components.
3. Check the existing routing with `uptime.routes.read`. Preview any change
   with `uptime.routes.preview` and apply that same route and digest with
   `uptime.routes.update`. Preserve other intended contacts. Use a unique
   idempotency key for each mutation and reuse it for an exact replay.
4. Check the address without an outage: call `uptime.destinations.test`, then
   read `latestTest` with `uptime.destinations.read`. A test opens no incident
   and changes no page. `accepted` means that Lamp took it. A Lamp version that
   answers tests with status 400 still received it; 401 or 404 means that the
   address is wrong.

For a monitor created later, add its component with
`lamp.alerts.patch_uptime_monitors`. Until then Lamp refuses its alerts, and
`uptime.incidents.list` shows `lampRefused`. Uptime does not send a refused
alert again, so draft that incident in Lamp from its `startedAt` and `reason`.

## Follow the same incident

Call `uptime.incidents.list` with no arguments for the open incidents and, in
`recovered`, those that ended in the last 24 hours. For an earlier one, add a
time range in epoch milliseconds. The unscoped owner's
Business agent gets the notice ID in `lamp`. For the delivery details, pass the
incident's `id` to `uptime.incidents.read`.
Check `machineState` and `transport.truncated`. Pair trigger and recovery
jobs by `destinationRef`. A `jobRef` stays the same across attempts.

- `state` gives the current transport state. `acceptance.at` is evidence of
  endpoint acceptance. Rejected and uncertain jobs remain distinct.
- `lastAttempt` gives the latest integration attempt number, finish time and
  HTTP status when known. A queued delivery's `nextAttemptAt` is the stored
  earliest attempt time in epoch milliseconds. A missing time is unknown.
  Let the existing dispatcher retry. Creating another send risks duplicates.
- A validated 202 from the configured Lamp intake adds `lamp.receiptRef`
  and `lamp.replayed`. The unscoped owner's Business agent also gets
  `lamp.incidentId` for that attempt. Missing or null means there is no
  confirmed link. Older scrubbed outcomes cannot supply it. Never infer a
  public update from a 202 or match a draft by title.

In Lamp, use the linked ID and the current draft revision with
`lamp.incidents.draft`. A fresh, untouched Uptime intake draft starts at
`<incidentId>:0`. A revision conflict requires reading the current draft in
Lamp. Supply customer impact, audience and the next update time. Publish
with `lamp.incidents.declare` and the returned revision and selected channels.
Keep the returned revision and `update_id`. Confirm the public update with
`lamp.incidents.list`. After scheduled recovery, verify the matching Lamp
incident ID before drafting and publishing a resolution with
`lamp.incidents.resolve`. Lamp applies its own recovery check. Uptime
internal comments stay private.

## Check delivery in Lamp

With Lamp operator read access, use
`GET /api/app/incidents/{incidentId}/reach?updateId={update_id}` on the
Lamp app origin. Read the matching update's channel totals and coverage.
Only confirmed delivery counts as delivered. Keep failures, bounces,
complaints, suppressed and queued sends separate. Email accepted without
a final receipt remains unknown. Lamp can include that send in both
`providerAccepted` and `queued` while awaiting confirmation. On the
delivery row, look for `providerAcceptedAt` with a queued outcome.
Never add these totals or resend to resolve an unknown. An endpoint
acknowledgment cannot establish human receipt.

For individual reconciliation the authorized Lamp operator can filter
`GET /api/app/deliveries?incidentUpdateId={update_id}` and follow
`hasMore` with `offset`. Keep addresses and raw rows inside Lamp. An agent
with only the two MCP grants can verify publication and handoff, but has
no subscriber delivery read grant. Report that result as unknown.
