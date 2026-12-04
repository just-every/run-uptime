# Paired specialist events

Use this server-side module with signed Business settings, owner claim, operator-auth
and the import door's revoked key ledger. Apply schema.sql as a numbered migration.
Pass the configured owner-claim trust, the import door's permanent installation key,
and the deployment's existing session secret to specialistPairing. An unpaired
deployment can pass null to the key route and omit queue and delivery work.

Mount specialistKeyResponse at POST /api/rer/specialist-event-key before session
middleware. RER proves possession of a current platform signing key. The reply
binds the public coordinates of the installation's event key to that challenge.
The module lazily generates the P-256 key and seals it with operator-auth's
AES-GCM primitive in a singleton installation-local D1 row.

Include queueSpecialistEvent in the same D1 batch as the event's source transition.
Supply a stable eventId, resourceId, type, timezone-qualified occurredAt and an
optional small operational payload. For an insert that may lose a conflict,
afterInsert requires that the immediately preceding statement inserted a row.
Only a running Business with matching signed settings and a claimed owner queues work.
Call sendDueSpecialistEvent from existing scheduled work to deliver one pending event.
It checks the pairing again, signs the saved body, and removes it on a matching
acceptance or duplicate receipt. A refused or unreachable endpoint leaves a
retry time, attempt count and value-free error code in the local queue.

Exclude the queue and the signing key row from portable archives. Remove
pending payloads when their source resource is erased.
