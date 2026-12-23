# API Exchange

A shared HTTP client for a small, trusted team. Everyone edits the same collections. Each person has a private request library and their own credentials. The app uses Node.js, SQLite and plain browser JavaScript with no npm dependencies.

## Start

1. Use Node.js 22.13 or newer. If upgrading, stop Node and back up `~/.api-exchange/workspace.sqlite` first.
2. Run `npm start`. Open [the workspace](http://127.0.0.1:3010) or use the address printed if you set `PORT`.
3. The first account owns the workspace. Choose a password of 12–256 characters and keep it safe. There is no recovery. Existing owners can sign in as before. Their old requests stay private.

Try **Service status** locally. Set the `code` parameter to `503` and click **Send**. Try **Echo JSON** to compare the request body with the response.

## Invite a teammate

Run one Node process on one trusted machine. Everyone needs the same instance. The owner opens **Team & keys → Invite teammate** and privately shares the single-use code, valid for 24 hours. The recipient opens **Joining a team?**, enters the code, chooses a new username and password, then signs in.

The app listens only on IPv4 loopback. For a private pilot, teammates with authorized SSH forwarding access can run this on their own computer, replacing the example destination.

```sh
ssh -N -L 127.0.0.1:3010:127.0.0.1:3010 user@team-host
```

Use the same port at both ends. Open the local address above while the tunnel is active. Use separate OS accounts with restricted forwarding access. Keep the database and host account private. Do not expose this development server directly to the internet.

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

Once a teammate joins, outbound requests are limited to configured HTTPS origins, the built-in GitHub and New York Fed origins, and local demo endpoints. Only approve trusted origins. Check the destination before sending. Canceling cannot reverse changes already made by the API.

## History and privacy

- **Versions** shows authors, times, comments and snapshots. Compare any two versions. Restore appends a new version. A stale save opens a comparison with the latest version so you can review the draft before retrying.
- **Activity → Changes** includes archived requests. Open one to restore it. All members can read and edit all team requests. Shared definitions and comments remain in SQLite as plain text. Common credential fields are checked, but arbitrary pasted secrets can still be published.
- **Activity → Executions** persists user, time, request label, source version, method, selected environment, status and duration. Personal names are hidden. Edited drafts can differ from their source version. Request and response payloads are excluded. **Recent** is a separate, temporary per-session list.
- Personal requests and credential sets use AES-256-GCM with per-user password-derived keys. The browser holds a session token in `sessionStorage`. Sign out when finished. Sessions expire after 30 minutes of inactivity or a server restart.
- This is a trusted-team prototype. There is no member revocation UI, SSO, automatic history pruning or independent security review. Restrict access to the host and outbound network before handling sensitive data.

## Code guide

| File | Responsibility |
| --- | --- |
| [server.js](server.js) | HTTP routes, session checks, demos and dispatch |
| [api.js](api.js) | Workspace rendering, request preparation, Node fetch and response formatting |
| [security.js](security.js) | Accounts, sessions, encryption and private requests |
| [team.js](team.js) | Collections, versions, environments, personal placeholders and activity |
| [public/ui.js](public/ui.js) | Editor, team dialogs and browser interactions |
| [views](views/) and [stylesheet](public/style.css) | HTML and themes |

Run `npm test` for the [offline tests](test/). Requests time out after 15 seconds. Request envelopes and response previews are each limited to 1 MiB. Redirects are displayed directly. Responses are UTF-8 text. Use **Raw** for precise large numbers.
