# API Exchange

A shared HTTP client for a small, trusted team. Everyone edits the same collections. Each person has a private request library and their own credentials. The app uses Node.js, SQLite and plain browser JavaScript with no npm dependencies.

## Start

1. Use Node.js 22.13 or newer. If upgrading, stop Node and back up `~/.api-exchange/workspace.sqlite` first.
2. Run `npm start`. See [Storage and recovery](#storage-and-recovery) before upgrading. Open [the workspace](http://127.0.0.1:3010) or use the address printed if you set `PORT`.
3. The first account owns the workspace. Choose a password of 12–256 characters and keep it safe. There is no recovery. Existing owners can sign in as before. Their old requests stay private.

## Invite a teammate

Run one Node process on one trusted machine. Everyone needs the same instance. The owner opens **Team & keys → Invite teammate** and privately shares the single-use code, valid for 24 hours. The recipient opens **Joining a team?**, enters the code, chooses a new username and password, then signs in.

For team access, follow [Hosting a private pilot](#hosting-a-private-pilot). The local mode can reach private services and is intended for individual use.

## Send a request

Paste a full public HTTP or HTTPS URL and choose **Send**. No environment setup is required. Use HTTPS for sensitive data. Redirects are displayed so you can review the next destination.

## Share a request

1. Select **Development**, **QA**, **UAT** or **Production**. In **Team & keys**, the owner sets that environment’s HTTPS base URL. Each user saves their own credentials there. Saving replaces all four personal fields.
2. Choose **New request**, enter a name and use a URL such as `{{baseUrl}}/accounts/123`. In **Headers**, use the placeholders below. Leave the personal **Auth** fields empty when publishing.
3. Choose **Publish to team**. Enter a collection path like `Banking / Accounts`, documentation and an optional change comment. Review every field for secrets before publishing. **Save** alone keeps a direct-URL request private.
4. Select a shared request and click **Save team version** after editing. The sidebar refreshes every 15 seconds while active. **Refresh** updates it immediately without replacing your draft.

| Header | Example value |
| --- | --- |
| Authorization | `Bearer {{accessToken}}` |
| X-Client-ID | `{{clientId}}` |
| X-API-Key | `{{apiKey}}` |

`{{password}}` is also available as a complete header value. Credentials are resolved on the server only for the selected environment’s origin. Changing the base URL requires updating personal credentials. A literal request URL stays fixed when you switch environments.

## Access and history

The original owner is the administrator. Existing members keep editor access. New members start as viewers. Under **Team & keys → Members & access**, the owner can change roles, grant production access, disable accounts and cancel unused invitations. A role change revokes existing sessions. Outstanding requests may still complete. Upgrading invalidates old invitation codes.

| Capability | Viewer | Editor | Owner |
| --- | --- | --- | --- |
| Read history, send approved requests and manage private data | Yes | Yes | Yes |
| Publish, edit, archive and restore | No | Yes | Yes |
| Execute production requests | Explicit grant | Explicit grant | Yes |
| Manage access, environments, security log and redaction | No | No | Yes |

A viewer can send write requests. Restrict each user's API permissions at the destination. Production requires selecting **Production** and the matching grant. Use a separate origin for production.

- **Versions** compares snapshots. Restore creates a new version. Stale saves open a comparison with the newest draft.
- **Activity → Changes** includes archived requests. **Executions** records the user, time, request label, version, method, environment, status and duration. It excludes request and response payloads. **Recent** is session-only.
- **Security log** shows the latest 100 events. The log is local and has no automatic retention policy. Usernames, environment URLs, execution labels and other metadata remain readable in SQLite.
- If a secret is published, revoke it at the provider immediately. The owner can use **Versions → Redact entire history** to replace all snapshots and comments for that request. This cannot erase existing copies, backups, execution labels or open drafts.

## Storage and recovery

Personal requests and credentials use password-derived keys. Shared snapshots and comments use a separate 32-byte key created at `~/.api-exchange/workspace.sqlite.key` on first local start. The first upgrade encrypts existing shared versions. Protect the database, key and backups with OS permissions. Keep the key in a separate restricted backup location. **Losing the key prevents the workspace from reopening.**

Run `npm run backup -- /absolute/private/backup-directory` to create a timestamped SQLite copy and check its integrity. Schedule it with your OS if needed. It does not copy the key. To recover, stop Node, preserve the old files, restore the database as `workspace.sqlite` and supply its matching key. Verify sign-in, a private request and shared history in isolation before reconnecting users. Review roles and revoke pending invites after a restore.

## Hosting a private pilot

`npm start` is local HTTP on loopback. Paste any HTTP or HTTPS URL into the editor without configuring an environment. Anyone signed in can send requests to services reachable from this computer, including internal services. Use hosted mode for shared deployments. A local cookie lacks the Secure flag. Keep the local server off public networks.

For hosted mode, use one dedicated service account on a trusted machine. Initialize the owner locally before connecting the gateway. Then stop the local process. Configure these settings in the service environment and run `npm run hosted` under the same account.

| Setting | Example |
| --- | --- |
| `PORT` | `3010` |
| `PUBLIC_ORIGIN` | `https://exchange.example.org` |
| `WORKSPACE_KEY_FILE` | Absolute path to the existing 32-byte key |
| `API_TARGETS` | `[{"environment":"QA","origin":"https://qa.example.org","ip":"192.0.2.10"}]` |

The example addresses are placeholders. Each target needs a unique HTTPS DNS origin, exact environment name and trusted IPv4 address. Use `[]` for public websites only. This now permits outbound public traffic. Set matching base URLs in **Team & keys**. Node connects to the configured address and verifies TLS against the hostname. Update pins when addresses change.

Hosted mode checks all returned IP addresses and connects to a selected public address without a second lookup. Private, special-use, local-interface and pinned addresses are excluded from public routing. Internal APIs and configured Production destinations require matching entries in both API_TARGETS and **Team & keys**. Register every Production origin. The app cannot infer which public websites your organization treats as production.

- Put an HTTPS gateway on the same host, preserve the public Host and Origin, and forward to `127.0.0.1:PORT`. Node does not terminate TLS. Restrict gateway access to your team with corporate MFA and network controls. The application still requires its own login.
- Disable sensitive header and payload logging at the gateway. Enforce request and login limits there. Use network egress controls to block management endpoints, internal networks and organization-specific routes except for approved APIs. Never approve infrastructure management endpoints.
- Sessions use HttpOnly, SameSite=Strict cookies with Secure in hosted mode. A separate CSRF value is stored per tab. Sessions expire after 30 minutes idle or eight hours total. Keep one Node process per database.
- This is a private pilot. Arrange independent review, monitored backups and off-host audit retention before handling production data.

## Code guide

| File | Responsibility |
| --- | --- |
| [server.js](server.js) | HTTP routes, session checks and dispatch |
| [api.js](api.js) | Workspace rendering, request preparation, outbound HTTP and response formatting |
| [security.js](security.js) | Accounts, sessions, encryption and private requests |
| [access.js](access.js) | Shared encryption, role management and audit events |
| [destination.js](destination.js) | Hosted address checks and connection selection |
| [config.js](config.js) | Hosted configuration validation |
| [backup.js](backup.js) | SQLite backup and integrity check |
| [team.js](team.js) | Collections, versions, environments, personal placeholders and activity |
| [public/ui.js](public/ui.js) | Editor, team dialogs and browser interactions |
| [views](views/) and [stylesheet](public/style.css) | HTML and themes |

Run `npm test` for the [offline tests](test/). Requests time out after 15 seconds. Request envelopes and response previews are each limited to 1 MiB. Redirects are displayed directly. Responses are UTF-8 text. Use **Raw** for precise large numbers.
