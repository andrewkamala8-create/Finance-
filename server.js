// gfinance-proxy
//
// Google Finance's quote pages are a client-rendered SPA (google.com/finance/beta/quote/...).
// A plain CORS proxy can't get real data from it because it only relays the raw HTTP
// response — the actual numbers get filled in afterward by JavaScript. This service uses
// real headless Chrome (Puppeteer) to load the page, let the JS run, and then read the
// rendered DOM.
//
// IMPORTANT — this was NOT tested against a live Google Finance response before deploy.
// The sandbox this was built in cannot reach google.com. The label-matching extraction
// below is a best-effort first pass based on Google Finance's known label text ("Open",
// "High", "Mkt. cap", etc.). Every response includes `raw_text` so you can see exactly
// what Chrome rendered and fix the parsing if a field comes back null.
//
// This is unofficial scraping of a page not designed for programmatic access — expect it
// to occasionally break when Google changes markup, and don't hammer it with high request
// volume (add caching in front of this if you plan to poll frequently).

import express from 'express';
import cors from 'cors';
import puppeteer from 'puppeteer';

const app = express();
app.use(cors());

const PORT = process.env.PORT || 3000;
const NAV_TIMEOUT_MS = 25000;

let browserPromise = null;

function getBrowser() {
  if (!browserPromise) {
    browserPromise = puppeteer.launch({
      headless: true,
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--disable-gpu'
      ]
    });
  }
  return browserPromise;
}

// Known Google Finance stat-grid labels (Overview tab). Add/remove as you discover
// what the live markup actually contains.
const LABELS = [
  'Open', 'High', 'Low', 'Mkt. cap', 'Avg. vol.', 'Volume',
  'Dividend', 'Quarterly dividend', 'Ex-dividend date', 'P/E ratio',
  '52-wk high', '52-wk low', 'EPS', 'Beta', 'Shares outstanding', 'No. of employees'
];

async function scrapeQuote(symbol) {
  const browser = await getBrowser();
  const page = await browser.newPage();

  try {
    await page.setUserAgent(
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
      '(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'
    );
    await page.setViewport({ width: 1280, height: 1600 });

    const url = `https://www.google.com/finance/quote/${encodeURIComponent(symbol)}`;
    await page.goto(url, { waitUntil: 'networkidle2', timeout: NAV_TIMEOUT_MS });

    // Give the SPA a moment to finish populating past the initial network-idle point.
    await page.waitForFunction(
      () => document.body && document.body.innerText.length > 400,
      { timeout: NAV_TIMEOUT_MS }
    );
    await new Promise((r) => setTimeout(r, 1500));

    const result = await page.evaluate((labels) => {
      const bodyText = document.body.innerText;

      // Strategy: for each known label, find the smallest element whose text is an
      // EXACT match, then check nearby siblings for the value. Google's stat grid
      // renders label/value as adjacent leaf nodes, but which side the value falls on
      // varies, so we check both next and previous siblings, plus the parent's siblings.
      function findValueFor(label) {
        const all = Array.from(document.querySelectorAll('body *'));
        const labelEl = all.find(
          (el) => el.children.length === 0 && el.textContent.trim() === label
        );
        if (!labelEl) return null;

        const candidates = [
          labelEl.nextElementSibling,
          labelEl.previousElementSibling,
          labelEl.parentElement && labelEl.parentElement.nextElementSibling,
          labelEl.parentElement && labelEl.parentElement.previousElementSibling
        ].filter(Boolean);

        for (const c of candidates) {
          const t = c.textContent.trim();
          if (t && t !== label && t.length < 40) return t;
        }
        return null;
      }

      const data = {};
      for (const label of labels) {
        data[label] = findValueFor(label);
      }

      // Price + % change: look for a dollar-amount pattern and a signed-percent
      // pattern near the top of the page text.
      const priceMatch = bodyText.match(/\$[\d,]+\.\d{2}/);
      const pctMatch = bodyText.match(/[+\-][\d,]+\.\d{2}%/);
      const nameMatch = bodyText.match(/^([\s\S]{0,80}?)\n\$[\d,]+\.\d{2}/m);

      return {
        name_guess: nameMatch ? nameMatch[1].split('\n').filter(Boolean).pop() : null,
        price_guess: priceMatch ? priceMatch[0] : null,
        percent_change_guess: pctMatch ? pctMatch[0] : null,
        stats: data,
        raw_text: bodyText.slice(0, 4000)
      };
    }, LABELS);

    return result;
  } finally {
    await page.close();
  }
}

app.get('/', (_req, res) => {
  res.send('gfinance-proxy is running. Try GET /quote/GOOGL:NASDAQ');
});

app.get('/quote/:symbol', async (req, res) => {
  const symbol = req.params.symbol;
  try {
    const data = await scrapeQuote(symbol);
    res.json({
      symbol,
      fetched_at: new Date().toISOString(),
      source: 'google.com/finance (unofficial, rendered scrape)',
      ...data
    });
  } catch (err) {
    res.status(502).json({
      symbol,
      error: err.message,
      hint: 'Symbol format is TICKER:EXCHANGE, e.g. AAPL:NASDAQ, or SYMBOL-USD for crypto.'
    });
  }
});

app.listen(PORT, () => {
  console.log(`gfinance-proxy listening on port ${PORT}`);
});
