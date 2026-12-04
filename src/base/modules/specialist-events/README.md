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
AES-GCM primitive in installation-local D1. Each session-secret generation has a separate sealed
signer. A keyed lookup tag identifies its row without granting decryption.
A previously sealed preview signer is adopted when its original secret is available.

Rotate SESSION_SECRET through the normal deployment secret update and allow the
rollout to finish. The new workers generate a new signing key under the new
secret. RER obtains its public key through a fresh verified challenge. During
a mixed rollout a challenge can reach an older worker, so a delivery can be
refused and retried with the same saved bytes. A rollback reuses the previous
generation's key. Losing the old secret does not block the new generation.
Keep retired session secrets out of service after a compromise. A damaged key
in the active generation fails closed; rotate to a fresh secret to recover.
Never export sealed signers or erase the outbox during rotation.

Include queueSpecialistEvent in the same D1 batch as the event's source transition.
Supply a stable eventId, resourceId, type, timezone-qualified occurredAt and an
optional small operational payload. If a wire resource ID differs from the native
ID, supply localResourceId for local erasure; it is never included in the body. For an insert that may lose a conflict,
afterInsert requires that the immediately preceding statement inserted a row.
Only a running Business with matching signed settings and a claimed owner queues work.
Call sendDueSpecialistEvent from existing scheduled work to deliver one pending event.
It checks the pairing again, signs the saved body, and removes it on a matching
acceptance or duplicate receipt. A refused or unreachable endpoint leaves a
retry time, attempt count and value-free error code in the local queue.

Exclude the queue and the signing key row from portable archives. Remove
pending payloads when their source resource is erased.
