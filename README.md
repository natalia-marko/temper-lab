# Temper Lab — Public Site (`temper-lab.com`)

Static weekly US stock research desk generated from point-in-time SEC filings and Yahoo Finance market data. Research only, not investment advice.

This directory (`share/` in the private product repo) is mirrored into the public GitHub Pages repository (`natalia-marko/temper-lab`) by `tools/publish_public_site.sh`. Two monolithic shard-source files (`quiet-facts.json`, `ticker-funds.json`) stay locally in `share/` as inputs to `tools/build_ticker_shards.py` and are excluded from the public mirror; the Ticker page fetches per-ticker shards (`ticker/<SYMBOL>.json`) on demand.

## Live Pages (9)

| Page | File | Primary Data | Purpose |
|---|---|---|---|
| **Market mood** | `market-mood.html` | `market-mood.json`, `list-check.json`, `earnings-calendar.json`, `watchlist-insiders.json`, `release.json` | Market Overview (QQQ/SPY, VXN/VIX cones, 200-day SMA, breadth, Shortlist market map), List check, and Upcoming earnings. |
| **Research Lab** | `index.html` | `desk.json`, `fscore.json`, `release.json`, `earnings-calendar.json`, `short-interest.json`, `trend-rules.json`, `list-check.json`, `price-implies.json`, lazy `ticker-volume.json` | Three published lists from the weekly freeze: **Shortlist** (`lake-14`), **Growth** (`growth-v4`), and **Cheap** (`undervalued-2`). Hot tape (`strength`) is an ingredient of Shortlist and has no tab of its own. F-Score is context-only inside the company panel. |
| **Screener tests** | `screener-tests.html` | `screener-tests.json`, `release.json` | Public forward-tracking ledger against QQQ and SPY (6m / 12m), switch rules, and Shortlist historical comparison windows. |
| **Business strength** | `business-strength.html` | `business-strength.json`, `release.json` | Month-end industry-relative profitability rankings across 19 economic peer groups with six SEC-filing checks (v2). |
| **Ticker** | `ticker.html` | `desk.json`, `ticker-shared.json`, `ticker/<SYMBOL>.json`, `earnings-calendar.json`, `ownership-signals.json` | Single-stock sheet: price chart, volume vs normal, F-Score checks, YoY filing facts, 5-year business history, reverse valuation ("What the price implies"), 13F fund holdings, and insider/13D/13G filings. |
| **Analyst ratings** | `analyst-ratings.html` | `analyst-ratings.json`, `release.json` | Yahoo Finance analyst consensus, targets, and EPS revisions for Research-list companies (context only, refreshed weekly). |
| **Insights** | `insights.html` | `ownership-signals.json` | Twice-weekly (Tue/Fri) SEC Form 4/5 & Schedule 13D/13G activity over the last 21 trading sessions, with routine/opportunistic history and Focus lenses. |
| **Watchlist** | `watchlist.html` | `desk.json`, `earnings-calendar.json`, `trend-rules.json`, `ticker-sparks.json`, `watchlist-insiders.json`, `short-interest.json`, lazy `ticker-timing.json` | Browser-local (`localStorage`) watchlist, Timing series, triggers, and Ticker Card inspector. |
| **How Temper Lab works** | `how-it-works.html` | *(Public mode: zero fetches; researcher mode `?mode=0`: `release.json`, `list-check.json`, `short-interest.json`, `earnings-calendar.json`, `ticker-shared.json`, `screener-tests.json`)* | Plain-language cadence, methodology, updates log, and live researcher status. |

## Retired / Removed Pages
- **Conviction**: stopped on 5 Nov 2026 (no return edge).
- **Earnings read by Jev** (`jev-reads.html`): removed on 13 Nov 2026 (no edge after the 3-day market reaction).
- **12-month Outlook** (`outlook.js` / `outlook.json`): removed from homepage and retired from the weekly build on 7 Dec 2026.

## Local Preview & Verification

```bash
./run_site_preview.sh                           # http://127.0.0.1:8765 (read-only)
.venv/bin/python tools/stamp_assets.py          # refresh ?v= SHA-256 hashes in all 9 HTML pages
.venv/bin/python tools/check_release.py         # full release gate (Python + Node tests)
./tools/publish_public_site.sh                  # mirror share/ -> temper-lab-public and push
```
