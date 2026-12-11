# go.lv-labs.com

Cloudflare Worker for personal short links on `go.lv-labs.com`.

## What this does

- `GET /<slug>` redirects to the stored long URL
- `POST /api/links` creates a short link
- `GET /api/links` lists saved links
- `POST /api/circuitjs` creates short links only for approved CircuitJS share URLs
- `POST /api/wires` creates short links for Wires snapshot URLs
- `GET /api/health` returns a simple health response

The `/api/links` routes are protected with a bearer token stored as the `ADMIN_TOKEN` Worker secret.

`POST /api/circuitjs` is intentionally narrower and does not use the admin token from the browser. It accepts only allowed origins and only valid CircuitJS share URLs.

## Project structure

```text
.
├── src/index.js
├── wrangler.jsonc
└── package.json
```

## Local setup

1. Install dependencies:

   ```sh
   npm install
   ```

2. Create a KV namespace:

   ```sh
   npx wrangler kv namespace create LINKS
   npx wrangler kv namespace create LINKS --preview
   ```

3. Copy the returned namespace IDs into `wrangler.jsonc`.

4. Set an admin token secret:

   ```sh
   npx wrangler secret put ADMIN_TOKEN
   ```

5. Run locally:

   ```sh
   npm run dev
   ```

## Deploy

```sh
npm run deploy
```

After deploy, attach the Worker to `go.lv-labs.com` in Cloudflare and create a proxied DNS record for that hostname if Cloudflare does not add it automatically.

## API examples

Create a link:

```sh
curl -X POST https://go.lv-labs.com/api/links \
  -H "content-type: application/json" \
  -H "authorization: Bearer YOUR_ADMIN_TOKEN" \
  -d '{"slug":"demo","url":"https://lv-labs.com"}'
```

Create a link with an auto-generated slug:

```sh
curl -X POST https://go.lv-labs.com/api/links \
  -H "content-type: application/json" \
  -H "authorization: Bearer YOUR_ADMIN_TOKEN" \
  -d '{"url":"https://example.com/really/long/path"}'
```

List links:

```sh
curl https://go.lv-labs.com/api/links \
  -H "authorization: Bearer YOUR_ADMIN_TOKEN"
```

Create a CircuitJS share link from the browser-facing endpoint:

```sh
curl -X POST https://go.lv-labs.com/api/circuitjs \
  -H "origin: https://circuit.lv-labs.com" \
  -H "content-type: application/x-www-form-urlencoded" \
  --data-urlencode "url=https://circuit.lv-labs.com/circuitjs.html?ctz=EXAMPLE"
```

## Optional environment variables

- `CIRCUITJS_ALLOWED_ORIGINS` comma-separated list of browser origins allowed to call `/api/circuitjs`
- `CIRCUITJS_ALLOWED_HOSTS` comma-separated list of share URL hosts accepted by `/api/circuitjs`
- `CIRCUITJS_ALLOWED_PATHS` comma-separated list of share URL paths accepted by `/api/circuitjs`
- `CIRCUITJS_LINK_NOTE` note attached to stored CircuitJS links

Defaults are set for `https://circuit.lv-labs.com` and the paths `/`, `/index.html`, and `/circuitjs.html`.

## CircuitJS integration idea

`circuitjs` should call `POST /api/circuitjs` from the browser and use the plain-text short URL returned by that endpoint.

## Wires integration

`POST https://go.lv-labs.com/api/wires` accepts requests from
`https://wires.lv-labs.com`, with a JSON or form-encoded `url` field. It returns
HTTP 201 with the short URL as plain text. No admin token is needed.

The target must use HTTPS on `wires.lv-labs.com`, an editor path (`/`,
`/index.html`, `/editor`, `/editor/`, or `/editor.html`), and a nonempty
`#circuit=v1.<base64url>` snapshot fragment. The fragment is stored intact and
preserved by the redirect. Validation checks the URL format, not the compressed
circuit contents. Origin checks restrict browser callers; they are not authentication.

Deploy this Worker with `npm ci` followed by `npm run deploy`. It reuses the
existing `LINKS` KV namespace and `go.lv-labs.com` hostname; no additional DNS,
KV namespace, or Worker secret is required.

Then update Wires' Save to link action to pass its generated snapshot URL to
this endpoint and display the response:

```js
const longUrl = await circuitLink(editor.document);
const response = await fetch("https://go.lv-labs.com/api/wires", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ url: longUrl }),
});
if (!response.ok) throw new Error("Could not shorten circuit link");
setShareLink(await response.text());
```

Send the **entire URL in the request body**, including its `#circuit=…` fragment.
Fragments on the fetch endpoint itself are never sent to the server.
Localhost and preview origins are not enabled by this endpoint.
