# API Exchange

A local HTTP client with a browser workspace and a Node.js request runner. Requires Node.js 22.13 or newer with node:sqlite. No packages or build step required.

## Start

Run `npm start` (or `node server.js`) and visit http://127.0.0.1:3010. Set PORT to change the port. Use the printed address. The server listens on IPv4 loopback only. Run `npm test` for the offline tests.

## First launch

Create one local account before using the app. Choose a unique passphrase (12–256 characters) and keep it in a password manager. There is no password recovery. Use the same computer and OS account each time. No cloud storage is involved.

Choose Import browser requests to move older localStorage requests from the same browser and origin into SQLite. This is optional. Clear browser site data after verifying the import if you also want to remove old history and site settings.

## Live requests

Select a request under Live APIs and click Send to try GitHub or the New York Fed. No API key is needed for these examples. For another service, choose New request and enter its full HTTPS URL. The browser posts to /exchange on this machine. Node contacts the destination using fetch. Only the local status example runs automatically.

## Try it

1. The workspace opens with a live request to its own Service status endpoint. Change code to 404 or 503 under Params and press Send.
2. Select Echo JSON, edit the body, and send it. Compare Pretty, Raw and Headers.
3. Click New request for another endpoint. Choose GET, POST, PUT, PATCH, DELETE, HEAD or OPTIONS. Auth supports a bearer token and an optional X-Client-ID header. Only enable token storage when needed. For a different client ID convention, enter it under Headers or Params instead.
4. Save reusable requests to My requests. Use the keyboard icon for shortcuts.

## Data and limits

This is a single-user developer tool. Keep it on your own machine. The Node process can contact local and remote HTTP(S) services reachable from your computer. Only send to intended endpoints. Requests can change real data. Cancel stops waiting and cannot undo actions an API already took.

The SQLite file is ~/.api-exchange/workspace.sqlite, outside the project. Stop the server before backing it up. The username, salt, record IDs and update times are visible. Individual request records use AES-256-GCM with a password-derived key (scrypt). The password is never stored. The database file itself is not wholly encrypted.

Save stores the URL including query, method, enabled headers, applicable body, client ID and optionally the Auth bearer token. Manually entered Authorization headers are always included if enabled. Treat the unlocked browser as sensitive. URLs and response data can be visible onscreen. Use HTTPS for remote services.

Session keys stay in Node memory. The browser keeps a random session token in sessionStorage. Sign out when finished. Sessions expire after 30 minutes without a workspace API call or on server restart. Unsaved changes are lost when locked. History summaries stay in memory in Node for this session only. No saved response bodies.

Redirects are displayed directly. The timeout is 15 seconds. The request envelope is limited to 1 MiB and response previews to 1 MiB of decoded bytes. Responses are shown as UTF-8 text. Pretty uses JavaScript JSON parsing, so inspect Raw for precise large numbers. No binary uploads or cookie jar.

## Reading the code

- server.js starts Node's HTTP server, serves three public files and provides the local demo endpoints.
- views/ contains the login page and workspace HTML. Node sends the workspace after sign-in.
- workspace.js builds the library, validates drafts, prepares headers and formats responses.
- public/ui.js handles forms, tabs, keyboard shortcuts, clipboard and browser sessions. Browser code and data returned to the editor are visible in developer tools.
- public/style.css defines the themes and layout.
- vault.js manages the account, sessions and encrypted SQLite records.
- exchange.js validates the request and uses Node's built-in fetch to call the API.
- test/exchange.test.js runs isolated local servers with Node's built-in test runner.

The Node server is required. GitHub Pages alone cannot run the request handler.
