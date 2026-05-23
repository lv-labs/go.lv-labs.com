# go.lv-labs.com

Cloudflare Worker for personal short links on `go.lv-labs.com`.

## What this does

- `GET /<slug>` redirects to the stored long URL
- `POST /api/links` creates a short link
- `GET /api/links` lists saved links
- `GET /api/health` returns a simple health response

The API routes are protected with a bearer token stored as the `ADMIN_TOKEN` Worker secret.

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

## CircuitJS integration idea

Once this Worker is deployed, `circuitjs` can call `POST /api/links` with the long share URL and then use the returned `shortUrl`.

For browser-side use, avoid embedding the admin token in public frontend code. A better next step is either:

- a second, narrower endpoint with stricter validation for CircuitJS only
- or a small authenticated admin UI that creates the short links for you
