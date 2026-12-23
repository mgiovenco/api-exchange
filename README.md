# API Exchange

Build and send HTTP requests from your browser. Node.js contacts the API and saves your requests in a local SQLite database.

## Quick start

Use **Node.js 22.13 or newer**. All dependencies are built into Node.js, so you can skip `npm install`.

1. Run `npm start` from the project directory.
2. Open [API Exchange](http://127.0.0.1:3010) or use the address printed in the terminal if you set `PORT`.
3. Create your local account. Save your password (12–256 characters) in a password manager. **There is no password recovery.**

The server listens only on `127.0.0.1`. Keep it running while you use the app.

## Try a request

- **Service status** runs locally when you sign in. Under **Params**, change `code` to `503` and click **Send** to see an error response.
- **Echo JSON** returns what you send. Edit the **Body**, click **Send**, then compare **Pretty**, **Raw** and **Headers**.
- **Live APIs** includes GitHub and New York Fed examples. Neither needs an API key. External requests run only when you click **Send**.

For your own API, choose **New request**, select a method and enter the full URL. Use **Auth** for a bearer token or client ID. Click **Save** to add it to **My requests**.

Use HTTPS for remote services and check the destination before sending. **Cancel** stops waiting for a response. It cannot undo changes the API already made.

## What gets saved

| Data | Where it goes |
| --- | --- |
| Saved requests | SQLite stores the URL, query parameters, method, enabled headers, applicable body and client ID. |
| Credentials | The **Auth** bearer token is saved only if you opt in. An enabled `Authorization` header is always saved. |
| History | Node keeps summaries in memory for the session. Response bodies are never saved to the library. |

The database lives at `~/.api-exchange/workspace.sqlite` under your home directory. Stop the server before backing it up. Node encrypts each request with AES-256-GCM using a key derived from your password with scrypt. The username, salt, record IDs and timestamps remain visible.

The browser keeps a session token in `sessionStorage`. The encryption key stays in Node memory. Sign out when finished. Restarting Node or going 30 minutes without a workspace API call ends the session and discards unsaved edits.

If you used an older version, choose **Import browser requests** in the same browser at the same address and port. A successful import removes the old browser copies.

## How a request works

1. [public/ui.js](public/ui.js) reads the form and posts it to `/send`.
2. [server.js](server.js) routes the request and calls [security.js](security.js) to check the session.
3. [api.js](api.js) prepares the headers and body, calls the destination with Node’s `fetch()` and formats the response.
4. The browser displays the result using the [HTML views](views/) and [stylesheet](public/style.css).

Run `npm test` to run the [offline tests](test/) for requests, sign-in and encrypted storage.

## Limits

- Requests time out after 15 seconds. Redirects are shown directly.
- The full request sent to Node and the decoded response preview each have a 1 MiB limit.
- Responses display as UTF-8 text. Use **Raw** to check large numbers that **Pretty** may round.
- Binary uploads and cookie storage for destination APIs are unsupported.
