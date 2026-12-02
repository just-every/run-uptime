The manager uses the installation’s Base MCP door at `POST /mcp`. Give it
`uptime:manage` for ordinary public HTTP monitors and `uptime:backup` for the
whole installation’s portable backup. Either scope can be issued alone.
Company policy must allow the action. Monitor creation and changes use the
standard, live and external classes according to their effects. Backups use the
sensitive class because they contain private product history.

On a Business-paired install, use the existing owner-sponsored consent with
the trusted issuer advertised at `/.well-known/oauth-protected-resource/mcp`.
The issuer supplies an ES256 access token with the exact installation’s
`/mcp` audience, the signed Business owner subject and current address, agent
ID, client ID, consent and the selected scopes. The issuer renews short-lived
tokens under that consent. The Business CLI’s own bearer has a different
audience. The owner can revoke the agent in **Agents** or revoke its Business
consent. For programmatic revocation, the signed-in owner lists the agents with
`GET /agents/api/agents`, then sends a same-origin
`POST /agents/api/agents/:id/revoke` for the manager’s ID. Revocation applies
to the next call, including a read of an already prepared backup.

For a native installation, the owner sets the company policy in **Agents** and
issues a workspace credential using the existing key command. With the owner’s
freshly verified session in `UPTIME_ACCESS_COOKIE`, create a specification
with the needed scopes. This example grants both for 30 days.

```sh
node --input-type=module > manager-spec.json <<'JS'
console.log(JSON.stringify({
  name: 'Company manager',
  scopes: ['uptime:manage', 'uptime:backup'],
  expiresAt: Date.now() + 30 * 86400000,
  resources: {mode: 'workspace', monitorIds: [], tags: []}
}))
JS
```

Save the one-time response directly to a new private file on the manager’s
computer. Its `credential.id` is the ID the owner uses to revoke it.

```sh
(umask 077; set -C; node scripts/api-keys.mjs --origin "$UPTIME_ORIGIN" create < manager-spec.json > manager-credential.json)
```

The manager can now use its own credential file. A Business client may use a
private file containing the installation-audience bearer instead. The client
reads it anew for each request. Choose an output path inside company custody.

```sh
export UPTIME_AGENT_TOKEN_FILE="$PWD/manager-credential.json"
node scripts/manager.mjs "$UPTIME_ORIGIN" save < create.json
node scripts/manager.mjs "$UPTIME_ORIGIN" save < change.json
node scripts/manager.mjs "$UPTIME_ORIGIN" save < pause.json
mkdir -p backups
node scripts/manager.mjs "$UPTIME_ORIGIN" export backups/uptime.rer
```

Use the returned monitor ID and revision for the next change. For example,
`create.json` can contain `{"changes":{"name":"Store","url":"https://store.example.org/health"}}`.
For `change.json` use `{"id":"MONITOR_ID","version":1,"changes":{"intervalMs":180000}}`.
For `pause.json` use `{"id":"MONITOR_ID","version":2,"changes":{"enabled":false}}`.
Supply a stable `idempotency_key` in each file to retry that operation. An
enabled check needs the same independent external check or runner coverage as
a monitor saved in the console. A public HTTP GET or HEAD check with ordinary
trust and no request credential can be edited. The manager cannot set alert
recipients, change access or ownership, attach a credential or restore data.

The backup client verifies the complete archive and saves it mode 0600.
Restore through the normal owner workflow into an empty receiving installation.
To revoke a native credential, the owner verifies a factor and runs
`node scripts/api-keys.mjs --origin "$UPTIME_ORIGIN" revoke --id CREDENTIAL_ID`.
Native and Business agent actions are recorded with the agent and its sponsor
under **Agents**. Existing browser step-up rules still apply to archive access,
credential issuance, and directing alerts to a new external address.

## MCP calls for a backup client

Call `uptime.backups.prepare` with `{"action":"start","idempotency_key":"…"}`.
Use the returned `id` as `job`. Call the same tool with `action:"advance"`,
`job`, `expectedPart:0` and a new idempotency key. While the phase is
`building`, repeat using the returned `completed` count and a new key for each
advance. When complete, call `uptime.backups.read` with `job` and each integer
`line` from zero through `total + 1`. Write each `structuredContent.line`
verbatim. The first line is the Base manifest and the last is the checksum
receipt. Verify with Base’s `readArchive`, then release the capture with
`uptime.backups.prepare`, `action:"release"`, `job` and a new idempotency key.
The job belongs to the same sponsor, agent, client and consent throughout.
An MCP client can follow a held decision using Base’s approval handle and
request state. The command above requires policy that permits unattended work.
