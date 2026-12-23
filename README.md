# API Exchange

A local HTTP client with a browser workspace and a Node.js request runner. Requires Node.js 22 or newer. No packages, build step or account required.

## Start

Run `npm start` (or `node server.js`) and visit http://127.0.0.1:3010. Set PORT to change the port. Use the printed address. The server listens on IPv4 loopback only. Run `npm test` for the offline tests.

## Try it

1. The workspace opens with a live request to its own Service status endpoint. Change code to 404 or 503 under Params and press Send.
2. Select Echo JSON, edit the body, and send it. Compare Pretty, Raw and Headers.
3. Click New request for another endpoint. Choose GET, POST, PUT, PATCH, DELETE, HEAD or OPTIONS. Use Auth for a temporary bearer token.
4. Save reusable requests to My requests. Use the keyboard icon for shortcuts.

## Data and limits

This is a single-user developer tool. Keep it on your own machine. The Node process can contact local and remote HTTP(S) services reachable from your computer. Only send to intended endpoints. Requests can change real data. Cancel stops waiting and cannot undo actions an API already took.

Saved names, URLs, enabled headers and bodies are plain text in localStorage. Remove secrets before saving. The Auth field is never saved. A header-name check catches common sensitive headers but cannot detect every secret. History stores up to 40 method/status/origin summaries. Selecting one starts a draft at that origin. Response bodies stay in the open page.

Redirects are displayed directly. The timeout is 15 seconds. The request envelope is limited to 1 MiB and response previews to 1 MiB of decoded bytes. Responses are shown as UTF-8 text. Pretty uses JavaScript JSON parsing, so inspect Raw for precise large numbers. No binary uploads or cookie jar.

## Reading the code

- server.js starts Node's HTTP server, serves three public files and provides the local demo endpoints.
- public/index.html and public/style.css define the interface.
- public/app.js builds requests and displays responses. It posts the draft to /exchange on the same origin.
- exchange.js validates the request and uses Node's built-in fetch to call the API.
- test/exchange.test.js runs isolated local servers with Node's built-in test runner.

The Node server is required. GitHub Pages alone cannot run the request handler.
