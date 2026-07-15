# gfinance-proxy

Headless-Chrome rendering proxy for Google Finance quote pages. Google Finance is a
client-rendered SPA, so a plain CORS proxy can't scrape it — this uses real Puppeteer
to load the page, let the JavaScript run, and read the resulting DOM.

**Not tested against a live Google Finance page before deploy** — build environment had
no internet access to google.com. Deploy it, hit `/quote/AAPL:NASDAQ`, and check `raw_text`
in the response if any field comes back `null`. Paste me that output and I'll tighten the
label-matching.

## Deploy to Render (matches your existing FX Terminal deployment pattern)

1. Push this folder to a GitHub repo (or a subfolder of an existing one).
2. On Render: **New → Web Service** → connect the repo.
3. Settings:
   - **Environment**: Node
   - **Build Command**: `npm install`
   - **Start Command**: `npm start`
   - **Instance type**: Free tier will likely be tight (Puppeteer + Chromium is memory-hungry
     on cold start) — if it crashes or times out on first request, bump to the Starter plan.
4. Render will give you a URL like `https://gfinance-proxy.onrender.com`.

## Using it

```
GET https://gfinance-proxy.onrender.com/quote/GOOGL:NASDAQ
```

Symbol format is `TICKER:EXCHANGE` — same convention Google Finance itself uses
(e.g. `AAPL:NASDAQ`, `VOD:LON`). Crypto pairs use a hyphen instead: `BTC-USD`.

Response shape:

```json
{
  "symbol": "GOOGL:NASDAQ",
  "fetched_at": "2026-07-15T18:00:00.000Z",
  "source": "google.com/finance (unofficial, rendered scrape)",
  "name_guess": "Alphabet Inc Class A",
  "price_guess": "$372.02",
  "percent_change_guess": "+3.48%",
  "stats": {
    "Open": "$357.97",
    "High": "$373.65",
    "Low": "$357.76",
    "Mkt. cap": "4.51T",
    "Avg. vol.": "35.04M",
    "Volume": "15.57M",
    "P/E ratio": "28.37",
    "52-wk high": "$408.61",
    "52-wk low": "$180.48",
    "EPS": "$13.11",
    "Beta": "1.24"
  },
  "raw_text": "...first 4000 chars of the rendered page, for debugging..."
}
```

Then in your finance-tracker HTML app, point fetches at:

```js
const PROXY_BASE = 'https://gfinance-proxy.onrender.com';
const res = await fetch(`${PROXY_BASE}/quote/${encodeURIComponent(symbol)}`);
const data = await res.json();
```

## Known limitations

- Unofficial scrape of a page not built for programmatic access. It can break whenever
  Google changes markup, and technically runs against Google's Terms of Service.
- Free Render instances spin down when idle — first request after inactivity can take
  10-30s while Chromium cold-starts.
- No caching built in. If you're polling frequently (e.g. every few seconds for a live
  terminal), add a short in-memory cache (5-15s TTL) in front of `scrapeQuote()` so you're
  not spinning up a full page render per request.
- `name_guess` / `price_guess` are regex-based best guesses from the top of the rendered
  text — more likely to need adjustment than the labeled `stats` fields.
