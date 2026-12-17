/* Business strength: the month-end list (share/business-strength.json, tools/build_business_strength.py).
   Ranking within each industry by operating profit / assets; three checks (v1, frozen 27 Nov 2026)
   or six checks (v2, Dec 2026 onward) as Pass / Flag / Unknown; the pass filter only hides rows
   and never changes a rank. Text-only DOM. */
(() => {
  const SCHEMA_V1 = "business-strength-1";
  const SCHEMA_V2 = "business-strength-2";
  const DESKTOP_PAGE = 200;
  const MOBILE_PAGE = 40;
  const pageSize = () => (typeof matchMedia === "function" && matchMedia("(max-width: 760px)").matches ? MOBILE_PAGE : DESKTOP_PAGE);
  const STATUS = ["Pass", "Flag", "Unknown"];
  const CHECKS_V1 = [["profit", "Profit & stability"], ["cash", "Cash"], ["sales", "Sales"]];
  const CHECKS_V2 = [
    ["history", "Never lost"],
    ["profit", "High, steady profit"],
    ["cash", "Turns to cash"],
    ["fcf", "Pays for itself"],
    ["debt", "Low debt"],
    ["sales", "Sales holding up"],
  ];
  const state = {
    data: null, industry: "all", passOnly: false, query: "", limit: pageSize(),
    active: null, lens: "current", hovered: null, lenses: null, labels: new Map(),
  };
  const SVG_NS = "http://www.w3.org/2000/svg";
  const $ = (id) => document.getElementById(id);

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }
  function svgEl(tag, attrs = {}, text) {
    const node = typeof document.createElementNS === "function"
      ? document.createElementNS(SVG_NS, tag)
      : document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v !== undefined && v !== null) node.setAttribute(k, String(v));
    }
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }
  const isV2 = (data) => Boolean(data && data.schema === SCHEMA_V2);
  const checksFor = (data) => (isV2(data) ? CHECKS_V2 : CHECKS_V1);
  const finite = (x) => typeof x === "number" && Number.isFinite(x);
  const pct = (x, digits = 2) => (finite(x) ? `${(100 * x).toFixed(digits)}%` : "—");
  const mult = (x, digits = 1) => (finite(x) ? `${x.toFixed(digits)}×` : "—");
  const millions = (x) => {
    if (!finite(x)) return "—";
    const sign = x < 0 ? "−" : "";
    const abs = Math.abs(x);
    return `${sign}$${abs.toLocaleString("en-US", { maximumFractionDigits: abs < 100 ? 1 : 0 })}m`;
  };
  const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  function dayYear(iso) {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ""));
    return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}` : "—";
  }
  function monthName(ym) {
    const m = /^(\d{4})-(\d{2})$/.exec(String(ym || ""));
    return m ? `${LONG[Number(m[2]) - 1]} ${m[1]}` : "next month";
  }

  function checkFile(data, release) {
    if (!data || (data.schema !== SCHEMA_V1 && data.schema !== SCHEMA_V2) || !Array.isArray(data.rows) || !data.list || !Array.isArray(data.industries)) {
      return "The business strength snapshot is in an unknown format.";
    }
    if (release && (release.run_id !== data.desk_run_id || release.as_of !== data.as_of)) {
      return "Business strength is awaiting the latest Friday refresh.";
    }
    return "";
  }

  /* Rows shown: industry, then the pass filter, then the search. Order: industry rank, then
     profit/assets (so "All industries" starts with each industry's leaders), then ticker. */
  function visibleRows(data, view) {
    const query = String(view.query || "").trim().toLowerCase();
    return data.rows
      .filter((r) => view.industry === "all" || r.industry === view.industry)
      .filter((r) => !view.passOnly || r.all_pass)
      .filter((r) => !query || r.symbol.toLowerCase().startsWith(query) || String(r.company || "").toLowerCase().includes(query))
      .sort((a, b) => a.rank - b.rank || b.profit0 - a.profit0 || a.symbol.localeCompare(b.symbol));
  }

  /* Same-industry companies within 2 percentage points of profit/assets, the full industry (filter ignored). */
  function peersOf(data, row) {
    return data.rows
      .filter((p) => p.industry === row.industry && p.symbol !== row.symbol && Math.abs(p.profit0 - row.profit0) <= 0.02 + 1e-12)
      .sort((a, b) => a.rank - b.rank || a.symbol.localeCompare(b.symbol));
  }

  /* Cross-sectional percentile in [0, 1] strictly within the 6/6 all-pass pool (average rank on ties). */
  function pctMap(rows, key) {
    const vals = rows
      .filter((r) => finite(r[key]))
      .map((r) => [r[key], r.symbol])
      .sort((a, b) => a[0] - b[0] || a[1].localeCompare(b[1]));
    const n = vals.length;
    const out = new Map();
    if (n === 0) return out;
    if (n === 1) { out.set(vals[0][1], 0.5); return out; }
    for (let i = 0; i < n;) {
      let j = i;
      while (j < n && vals[j][0] === vals[i][0]) j += 1;
      const avg = (i + j - 1) / 2 / (n - 1);
      for (let k = i; k < j; k += 1) out.set(vals[k][1], avg);
      i = j;
    }
    return out;
  }

  /* Deterministic top-k selector with optional max per economic peer group (100% price-blind). */
  function pickTopK(rows, scoreFn, k = 10, peerCap = 2) {
    const scored = [];
    for (const r of rows) {
      const score = scoreFn(r);
      if (finite(score)) scored.push({ row: r, score });
    }
    scored.sort((a, b) => b.score - a.score || a.row.symbol.localeCompare(b.row.symbol));
    const out = [];
    const counts = new Map();
    for (const item of scored) {
      const grp = item.row.industry;
      const used = counts.get(grp) || 0;
      if (peerCap && used >= peerCap) continue;
      out.push(item);
      counts.set(grp, used + 1);
      if (out.length >= k) break;
    }
    return out;
  }

  function medianOf(nums) {
    const sorted = nums.filter(finite).sort((a, b) => a - b);
    const n = sorted.length;
    if (!n) return NaN;
    const mid = Math.floor(n / 2);
    return n % 2 ? sorted[mid] : 0.5 * (sorted[mid - 1] + sorted[mid]);
  }

  /* Compute the three 100% price-blind lenses over the all-pass pool:
     - current: default board order (peer rank asc, profit0 desc, no cap)
     - p1: Pure Profit / Assets (absolute profit0, max 2 per peer group)
     - p3: Compounding Machine (50% Pct(profit0) + 50% Pct(3Y sales), max 2 per peer group) */
  function computeLenses(data) {
    const pool = (data?.rows || []).filter((r) => r.all_pass && finite(r.profit0));
    const currentRows = [...pool]
      .sort((a, b) => a.rank - b.rank || b.profit0 - a.profit0 || a.symbol.localeCompare(b.symbol))
      .slice(0, 10)
      .map((row) => ({ row, score: row.profit0 }));
    const p1Rows = pickTopK(pool, (r) => r.profit0, 10, 2);
    const pp = pctMap(pool, "profit0");
    const ps = pctMap(pool, "sales_trend");
    const p3Scores = new Map();
    for (const r of pool) {
      if (pp.has(r.symbol) && ps.has(r.symbol)) {
        p3Scores.set(r.symbol, 0.5 * (pp.get(r.symbol) + ps.get(r.symbol)));
      }
    }
    const p3Rows = pickTopK(pool, (r) => (p3Scores.has(r.symbol) ? p3Scores.get(r.symbol) : NaN), 10, 2);
    const plotPool = pool.filter((r) => finite(r.sales_trend));
    return {
      pool,
      plotPool,
      lists: { current: currentRows, p1: p1Rows, p3: p3Rows },
      sets: {
        current: new Set(currentRows.map((x) => x.row.symbol)),
        p1: new Set(p1Rows.map((x) => x.row.symbol)),
        p3: new Set(p3Rows.map((x) => x.row.symbol)),
      },
      p3Scores,
      medProfit: medianOf(plotPool.map((r) => r.profit0)),
      medSales: medianOf(plotPool.map((r) => r.sales_trend)),
    };
  }

  function badge(status) {
    return el("span", `bs-badge bs-${String(status).toLowerCase()}`, status);
  }

  function tickerLink(row) {
    const a = el("a", "bs-ticker", row.symbol);
    a.href = `./ticker.html?t=${encodeURIComponent(row.symbol)}`;
    return a;
  }

  function industryName(code) {
    return state.labels.get(code) || (isV2(state.data) ? code : `SIC ${code}`);
  }

  function table(heads, rows, className = "") {
    const t = el("table", className ? `bs-table ${className}` : "bs-table");
    const head = el("thead"), tr = el("tr");
    heads.forEach((h) => { const th = el("th", h.className || "", h.label); th.scope = "col"; tr.append(th); });
    head.append(tr);
    const body = el("tbody");
    rows.forEach((cells) => body.append(cells));
    t.append(head, body);
    return t;
  }

  function headsFor(data, compactPass = false) {
    const checkHeads = compactPass
      ? [{ label: "Checks", className: "bs-check-col" }]
      : checksFor(data).map(([, label]) => ({ label, className: "bs-check-col" }));
    return [
      { label: "", className: "bs-star" },
      { label: "Ticker" },
      { label: "Company" },
      { label: "Industry", className: "bs-ind" },
      { label: "Rank", className: "bs-num" },
      { label: "Profit / assets", className: "bs-num" },
      ...checkHeads,
    ];
  }

  function boardRow(row, compactPass = false) {
    const tr = el("tr", row.symbol === state.active ? "on" : "");
    const star = el("td", "bs-star");
    if (globalThis.TLWatch) star.append(Object.assign(globalThis.TLWatch.button(row.symbol, row.company), { className: "tl-star" }));
    const pick = el("button", "bs-pick", row.company || row.symbol);
    pick.type = "button";
    pick.dataset.symbol = row.symbol;
    pick.setAttribute("aria-label", `Show ${row.symbol} details`);
    const company = el("td", "bs-company");
    company.append(pick);
    const ticker = el("td");
    ticker.append(tickerLink(row));
    const cells = [star, ticker, company, el("td", "bs-ind", industryName(row.industry)),
      el("td", "bs-num", `${row.rank} of ${row.peers}`), el("td", "bs-num", pct(row.profit0))];
    const checks = checksFor(state.data);
    if (compactPass) {
      const td = el("td", "bs-check-cell");
      td.append(el("span", "bs-badge bs-pass", `${checks.length}/${checks.length} Pass`));
      cells.push(td);
    } else {
      for (const [key] of checks) { const td = el("td", "bs-check-cell"); td.append(badge(row[key])); cells.push(td); }
    }
    tr.append(...cells);
    return tr;
  }

  function renderBoard() {
    const rows = visibleRows(state.data, state);
    const step = pageSize();
    const shown = rows.slice(0, state.limit);
    const compactPass = Boolean(state.passOnly);
    const v2 = isV2(state.data);
    const scope = state.industry === "all" ? (v2 ? "all peer groups" : "all industries") : industryName(state.industry);
    const groupWord = v2 ? "peer group" : "industry";
    const allWord = v2 ? "all six" : "all three";
    $("bs-count").textContent = rows.length
      ? `${rows.length.toLocaleString("en-US")} ${rows.length === 1 ? "company" : "companies"} in ${scope}${state.passOnly ? ` passing ${allWord}` : ""}. Ranks are within each ${groupWord} and never change with the filter.`
      : "";
    if (!rows.length) {
      $("bs-table").replaceChildren(el("p", "bs-empty", state.passOnly ? `No company here passes ${allWord} checks.` : "No company matches."));
    } else {
      $("bs-table").replaceChildren(
        table(headsFor(state.data, compactPass), shown.map((r) => boardRow(r, compactPass)), compactPass ? "bs-compact-pass" : ""),
      );
    }
    const more = $("bs-more");
    more.hidden = rows.length <= step;
    more.textContent = shown.length < rows.length ? `Show ${Math.min(step, rows.length - shown.length)} more of ${rows.length - shown.length}` : "Show fewer";
  }

  function line(label, value) {
    const p = el("p", "bs-line");
    p.append(el("span", "bs-line-label", label), document.createTextNode(value));
    return p;
  }

  function checkBlock(row, key, title, facts) {
    const box = el("div", "bs-check-box");
    const h = el("h3");
    h.append(document.createTextNode(`${title} `), badge(row[key]));
    box.append(h, ...facts);
    const failed = Object.entries(row.failed?.[key] || {});
    if (failed.length) {
      const ul = el("ul", "bs-failed");
      for (const [code, how] of failed) {
        const words = state.data.checks?.[key]?.[code] || code;
        ul.append(el("li", how === "missing" ? "bs-missing" : "bs-below", `${words}: ${how === "missing" ? "not known" : "not met"}`));
      }
      box.append(ul);
    } else {
      box.append(el("p", "bs-small", "Every condition met."));
    }
    return box;
  }

  function secLink(row) {
    if (!/^\d{10}-\d{2}-\d{6}$/.test(String(row.accession || ""))) return null;
    const a = el("a", "", "SEC filing ↗");
    a.href = `https://www.sec.gov/Archives/edgar/data/${Number(row.cik)}/${row.accession.replaceAll("-", "")}/${row.accession}-index.htm`;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    return a;
  }

  function debtSummary(row) {
    const lines = [
      line("Cash vs interest-bearing debt: ", `${millions(row.cash_balance)} cash · ${millions(row.interest_bearing_debt)} debt`),
    ];
    if (finite(row.net_debt) && row.net_debt <= 0) {
      lines.push(line("Net cash position: ", `${millions(-row.net_debt)} more cash than debt`));
    } else {
      lines.push(line("Operating profit to interest expense: ", finite(row.interest_cover) ? mult(row.interest_cover) : "interest not separately reported"));
      lines.push(line("Net debt to operating profit: ", finite(row.net_debt_to_ebit) ? mult(row.net_debt_to_ebit) : "—"));
    }
    return lines;
  }

  function renderDetail() {
    const box = $("bs-detail");
    const row = state.data.rows.find((r) => r.symbol === state.active);
    if (!row) { box.hidden = true; box.replaceChildren(); return; }
    const head = el("div", "bs-detail-head");
    const title = el("h2");
    title.append(tickerLink(row), document.createTextNode(` · ${row.company}`));
    const v2 = isV2(state.data);
    const groupText = v2
      ? `Rank ${row.rank} of ${row.peers} in ${industryName(row.industry)}${row.subindustry ? ` · ${row.subindustry}` : ""}${row.sic ? ` (SIC ${row.sic})` : ""}`
      : `Rank ${row.rank} of ${row.peers} in ${industryName(row.industry)} (SIC ${row.industry})`;
    const metaParts = [groupText, `statement to ${dayYear(row.period_end)}, filed ${dayYear(row.filed)}`];
    if (v2 && finite(row.gross_margin)) {
      metaParts.push(`gross margin ${pct(row.gross_margin, 1)} (info only)`);
    }
    const meta = el("p", "bs-small", metaParts.join(" · "));
    const link = secLink(row);
    if (link) meta.append(document.createTextNode(" · "), link);
    head.append(title, meta);

    const checks = el("div", "bs-checks");
    if (v2) {
      checks.append(
        checkBlock(row, "history", "1. Never lost money", [
          line("Operating profit, oldest year first: ", [row.oi4, row.oi3, row.oi2, row.oi1, row.oi0].map(millions).join(" → ")),
          line("Positive years in last five: ", `${row.oi_positive_years ?? 0} of ${row.oi_observed_years ?? 0} observed`),
        ]),
        checkBlock(row, "profit", "2. High, steady profit", [
          line("Profit for each dollar it owns, oldest year first: ", [row.profit2, row.profit1, row.profit0].map((x) => pct(x)).join(" → ")),
          line("Latest year compared with the two before: ", pct(row.retention, 0)),
          line("Quarterly swing relative to profit level: ", `${pct(row.sigma_rel, 0)}; peer group median ${pct(row.median_sigma_rel, 0)} (${row.observations ?? 0} quarters)`),
        ]),
        checkBlock(row, "cash", "3. Profit turns into cash", [
          line("Cash brought in by the business, oldest year first: ", [row.cash2, row.cash1, row.cash0].map(millions).join(" → ")),
          line("Reported profit (net income), oldest year first: ", [row.net2, row.net1, row.net0].map(millions).join(" → ")),
          line("Cash brought in for each dollar of profit, three years: ", finite(row.conversion) ? `${row.conversion.toFixed(2)}×` : "not defined"),
        ]),
        checkBlock(row, "fcf", "4. Pays for itself", [
          line("Cash left after equipment spending, oldest year first: ", [row.fcf2, row.fcf1, row.fcf0].map(millions).join(" → ")),
          line("Capital spending, oldest year first: ", [row.capex2, row.capex1, row.capex0].map(millions).join(" → ")),
          line("Three-year free cash flow total: ", millions(row.fcf_sum)),
        ]),
        checkBlock(row, "debt", "5. Low debt", debtSummary(row)),
        checkBlock(row, "sales", "6. Sales holding up", [
          line("Sales, oldest year first: ", [row.sales3, row.sales2, row.sales1, row.sales0].map(millions).join(" → ")),
          line("Growth per year, last three years: ", pct(row.sales_trend, 1)),
          line("Worst single year: ", pct(row.worst, 1)),
        ]),
      );
    } else {
      checks.append(
        checkBlock(row, "profit", "Profit & stability", [
          line("Profit for each dollar it owns, oldest year first: ", [row.profit2, row.profit1, row.profit0].map((x) => pct(x)).join(" → ")),
          line("Latest year compared with the two before: ", pct(row.retention, 0)),
          line("How much quarterly profit swings: ", `${pct(row.sigma)}; typical in its industry ${pct(row.median_sigma)} (${row.observations ?? 0} quarters)`),
        ]),
        checkBlock(row, "cash", "Cash", [
          line("Cash brought in by the business, oldest year first: ", [row.cash2, row.cash1, row.cash0].map(millions).join(" → ")),
          line("Reported profit (net income), oldest year first: ", [row.net2, row.net1, row.net0].map(millions).join(" → ")),
          line("Cash brought in for each dollar of profit, three years: ", finite(row.conversion) ? `${row.conversion.toFixed(2)}×` : "not defined"),
          line("Share of that cash spent on equipment and buildings: ", `${pct(row.capex_share, 0)}${row.capex_note ? ` (${row.capex_note})` : ""}`),
        ]),
        checkBlock(row, "sales", "Sales", [
          line("Sales, oldest year first: ", [row.sales3, row.sales2, row.sales1, row.sales0].map(millions).join(" → ")),
          line("Growth per year, last three years: ", pct(row.sales_trend, 1)),
          line("Worst single year: ", pct(row.worst, 1)),
        ]),
      );
    }

    const peers = peersOf(state.data, row);
    const peerBox = el("div", "bs-peers");
    peerBox.append(el("h3", "", `Same industry, within 2 percentage points of ${row.symbol}`));
    peerBox.append(peers.length ? table(headsFor(state.data, false), peers.map((p) => boardRow(p, false))) : el("p", "bs-small", "No other company in this band."));
    box.replaceChildren(head, checks, peerBox);
    box.hidden = false;
  }

  const isResearcher = () => (
    document.documentElement?.dataset?.siteMode === "0"
    || document.body?.dataset?.siteMode === "0"
  );

  const LENS_META_PUBLIC = {
    current: {
      btn: "Peer leaders",
      short: "Peer leaders",
      title: "Peer leaders · Top 10",
      rule: "Default view",
      desc: "Top 10 in the default board order — #1 earners from each peer group first.",
    },
    p1: {
      btn: "Top earners",
      short: "Top earners",
      title: "Top earners · Top 10",
      rule: "Balanced by sector",
      desc: "Highest profitability across all passing companies, capped across peer groups.",
    },
    p3: {
      btn: "Compounders",
      short: "Compounders",
      title: "Compounders · Top 10",
      rule: "Balanced by sector",
      desc: "Strong profitability paired with steady business expansion, capped across peer groups.",
    },
  };

  const LENS_META_RESEARCHER = {
    current: {
      btn: "Current",
      short: "Current",
      title: "Current · Top 10 all-pass",
      rule: "Peer #1s first",
      desc: "Default board order among 6/6 passers: peer-group rank first, then profit/assets (no group cap).",
    },
    p1: {
      btn: "P1 · Profit/Assets",
      short: "P1",
      title: "P1 · Pure Profit / Assets",
      rule: "Max 2 / peer group",
      desc: "Top 10 by absolute operating profit / assets across all 6/6 passers. 100% price-blind.",
    },
    p3: {
      btn: "P3 · Compounding",
      short: "P3",
      title: "P3 · Compounding Machine",
      rule: "Max 2 / peer group",
      desc: "Top 10 by 50% profit/assets percentile + 50% 3Y sales CAGR percentile inside 6/6 passers. 100% price-blind.",
    },
  };

  const lensMeta = () => (isResearcher() ? LENS_META_RESEARCHER : LENS_META_PUBLIC);

  function signedPct(x, digits = 1) {
    if (!finite(x)) return "—";
    const v = 100 * x;
    return `${v >= 0 ? "+" : "−"}${Math.abs(v).toFixed(digits)}%`;
  }

  function lensTagsFor(symbol, sets, excludeLens = null, researcher = isResearcher()) {
    const in1 = sets.p1.has(symbol);
    const in3 = sets.p3.has(symbol);
    const inC = sets.current.has(symbol);
    const t = researcher
      ? { both: "P1·P3", bothLong: "P1 & P3", p1: "P1", p3: "P3", cur: "Cur", curLong: "Current" }
      : { both: "Both", bothLong: "Top earner & compounder", p1: "Earner", p3: "Comp.", cur: "Leader", curLong: "Peer leader" };
    const tags = [];
    if (excludeLens === "current") {
      if (in1 && in3) tags.push(["bs-tag bs-tag-both", t.both]);
      else if (in1) tags.push(["bs-tag bs-tag-p1", t.p1]);
      else if (in3) tags.push(["bs-tag bs-tag-p3", t.p3]);
    } else if (excludeLens === "p1") {
      if (in3) tags.push(["bs-tag bs-tag-p3", t.p3]);
      if (inC) tags.push(["bs-tag bs-tag-cur", t.cur]);
    } else if (excludeLens === "p3") {
      if (in1) tags.push(["bs-tag bs-tag-p1", t.p1]);
      if (inC) tags.push(["bs-tag bs-tag-cur", t.cur]);
    } else {
      if (inC) tags.push(["bs-tag bs-tag-cur", t.curLong]);
      if (in1 && in3) tags.push(["bs-tag bs-tag-both", t.bothLong]);
      else if (in1) tags.push(["bs-tag bs-tag-p1", researcher ? "P1" : "Top earner"]);
      else if (in3) tags.push(["bs-tag bs-tag-p3", researcher ? "P3" : "Compounder"]);
    }
    return tags;
  }

  function hideMapPopover() {
    const pop = $("bs-map-popover");
    if (pop) pop.hidden = true;
  }

  function showMapPopover(row, cx, cy, W, H) {
    const pop = $("bs-map-popover");
    if (!pop || !state.lenses) return;
    const researcher = isResearcher();
    const top = el("div", "bs-pop-top");
    top.append(el("span", "bs-pop-sym", row.symbol));
    const tags = lensTagsFor(row.symbol, state.lenses.sets, null, researcher);
    if (tags.length) {
      const wrap = el("span", "bs-pop-tags");
      for (const [cls, label] of tags) wrap.append(el("span", cls, label));
      top.append(wrap);
    }
    const co = el("div", "bs-pop-co", `${row.company || row.symbol} · ${industryName(row.industry)} (#${row.rank}/${row.peers})`);
    const grid = el("div", "bs-pop-grid");
    const metric = (lbl, val) => {
      const cell = el("div");
      cell.append(el("span", "", lbl), el("strong", "", val));
      return cell;
    };
    if (researcher) {
      const p3s = state.lenses.p3Scores.get(row.symbol);
      grid.append(
        metric("Profit / assets", pct(row.profit0, 1)),
        metric("3Y sales CAGR", signedPct(row.sales_trend, 1)),
        metric("P3 score", finite(p3s) ? `${(p3s * 100).toFixed(0)} / 100` : "—"),
        metric("Cash / profit", finite(row.conversion) ? `${row.conversion.toFixed(2)}×` : "—"),
      );
    } else {
      grid.append(
        metric("Profit / assets", pct(row.profit0, 1)),
        metric("Filing checks", "6 / 6 Pass"),
      );
    }
    const hint = el("p", "bs-pop-hint", "Click to inspect filing checks below");
    pop.replaceChildren(top, co, grid, hint);
    const xPct = (cx / W) * 100;
    const yPct = (cy / H) * 100;
    const flipX = cx > W * 0.6;
    const flipY = cy > H * 0.62;
    if (pop.style) {
      pop.style.left = `${xPct.toFixed(2)}%`;
      pop.style.top = `${yPct.toFixed(2)}%`;
      pop.style.transform = `translate(${flipX ? "calc(-100% - 12px)" : "12px"}, ${flipY ? "calc(-100% - 10px)" : "-10px"})`;
    }
    pop.hidden = false;
  }

  function p3FrontierPath(plotPool, cutoff, sx, sy) {
    if (!finite(cutoff) || plotPool.length < 4) return "";
    const pSorted = plotPool.map((r) => r.profit0).filter(finite).sort((a, b) => a - b);
    const sSorted = plotPool.map((r) => r.sales_trend).filter(finite).sort((a, b) => a - b);
    const np = pSorted.length;
    const ns = sSorted.length;
    if (np < 2 || ns < 2) return "";
    const quant = (arr, q) => {
      const pos = Math.max(0, Math.min(1, q)) * (arr.length - 1);
      const lo = Math.floor(pos);
      const hi = Math.min(arr.length - 1, Math.ceil(pos));
      return arr[lo] + (arr[hi] - arr[lo]) * (pos - lo);
    };
    const pts = [];
    const steps = 28;
    const qMin = Math.max(0, 2 * cutoff - 1);
    const qMax = Math.min(1, 2 * cutoff);
    for (let i = 0; i <= steps; i += 1) {
      const qp = qMin + (qMax - qMin) * (i / steps);
      const qs = 2 * cutoff - qp;
      if (qs < 0 || qs > 1) continue;
      pts.push(`${sx(quant(pSorted, qp) * 100).toFixed(1)},${sy(quant(sSorted, qs) * 100).toFixed(1)}`);
    }
    return pts.join(" ");
  }

  function renderFrontierMap() {
    const chartBox = $("bs-map-chart");
    const caption = $("bs-map-caption");
    if (!chartBox || !caption || !state.lenses) return;
    const { plotPool, lists, sets, medProfit, medSales } = state.lenses;
    const lens = state.lens;
    const researcher = isResearcher();
    const W = 680;
    const H = 336;
    const ML = researcher ? 46 : 26;
    const MR = 16;
    const MT = 16;
    const MB = researcher ? 36 : 30;
    const PW = W - ML - MR;
    const PH = H - MT - MB;

    const maxP = Math.max(0.5, ...plotPool.map((r) => r.profit0));
    const minS = Math.min(0, ...plotPool.map((r) => r.sales_trend));
    const maxS = Math.max(0.36, ...plotPool.map((r) => r.sales_trend));
    const xMin = 0;
    const xMax = Math.ceil((maxP * 100) / 10) * 10;
    const yMin = Math.floor((minS * 100) / 5) * 5;
    const yMax = Math.ceil((maxS * 100) / 5) * 5 + 2;
    const sx = (v) => ML + ((v - xMin) / (xMax - xMin)) * PW;
    const sy = (v) => MT + PH - ((v - yMin) / (yMax - yMin)) * PH;

    const svg = svgEl("svg", {
      viewBox: `0 0 ${W} ${H}`,
      role: "img",
      "aria-label": researcher
        ? `All-pass frontier scatter plot comparing operating profit per dollar of assets against 3-year sales growth across ${plotPool.length} companies passing all six checks, highlighting Current, P1, and P3 top 10.`
        : `Standout businesses map across ${plotPool.length} companies passing all six filing checks, comparing Peer leaders, Top earners, and Compounders.`,
    });
    svg.append(svgEl("title", {}, researcher
      ? "Operating profit / assets vs. 3-year sales growth across 6/6 all-pass companies"
      : "Standout businesses passing all six filing checks"));

    // Gridlines & ticks
    for (let xv = xMin; xv <= xMax; xv += 10) {
      const px = sx(xv);
      svg.append(svgEl("line", { x1: px.toFixed(1), y1: MT, x2: px.toFixed(1), y2: MT + PH, class: xv === xMin ? "bs-map-axis" : "bs-map-grid" }));
      if (researcher) {
        svg.append(svgEl("text", { x: px.toFixed(1), y: MT + PH + 14, "text-anchor": "middle", class: "bs-map-tick" }, `${xv}%`));
      }
    }
    const yStep = yMax - yMin > 45 ? 10 : 5;
    for (let yv = Math.ceil(yMin / yStep) * yStep; yv <= yMax; yv += yStep) {
      const py = sy(yv);
      svg.append(svgEl("line", { x1: ML, y1: py.toFixed(1), x2: ML + PW, y2: py.toFixed(1), class: yv === 0 ? "bs-map-axis" : "bs-map-grid" }));
      if (researcher && (yv % 10 === 0 || yStep === 10)) {
        svg.append(svgEl("text", { x: ML - 7, y: (py + 3.5).toFixed(1), "text-anchor": "end", class: "bs-map-tick" }, `${yv}%`));
      }
    }

    // Pool median crosshairs (labeled with exact numbers in researcher mode only)
    if (finite(medProfit)) {
      const mx = sx(medProfit * 100);
      svg.append(svgEl("line", { x1: mx.toFixed(1), y1: MT, x2: mx.toFixed(1), y2: MT + PH, class: "bs-map-med" }));
      if (researcher) svg.append(svgEl("text", { x: (mx + 5).toFixed(1), y: MT + 11, class: "bs-map-med-lbl" }, `Med ${(medProfit * 100).toFixed(1)}%`));
    }
    if (finite(medSales)) {
      const my = sy(medSales * 100);
      svg.append(svgEl("line", { x1: ML, y1: my.toFixed(1), x2: ML + PW, y2: my.toFixed(1), class: "bs-map-med" }));
      if (researcher) svg.append(svgEl("text", { x: ML + PW - 4, y: (my - 4).toFixed(1), "text-anchor": "end", class: "bs-map-med-lbl" }, `Med ${(medSales * 100).toFixed(1)}%`));
    }

    // Subtle corner labels
    svg.append(svgEl("text", { x: ML + PW - 4, y: MT + 11, "text-anchor": "end", class: "bs-map-corner" }, researcher ? "High profit + fast sales" : "Strongest profile"));
    svg.append(svgEl("text", { x: ML + PW - 4, y: MT + PH - 6, "text-anchor": "end", class: "bs-map-corner" }, researcher ? "High profit, steady sales" : "Steady high earners"));

    // Lens-specific technical guides (researcher mode only)
    if (researcher && lens === "p1" && lists.p1.length) {
      const floor = lists.p1[lists.p1.length - 1].score;
      const fx = sx(floor * 100);
      svg.append(svgEl("line", { x1: fx.toFixed(1), y1: MT, x2: fx.toFixed(1), y2: MT + PH, class: "bs-map-cut" }));
      svg.append(svgEl("text", { x: (fx + 5).toFixed(1), y: MT + 11, class: "bs-map-med-lbl" }, `P1 #10 (${(floor * 100).toFixed(1)}%)`));
    } else if (researcher && lens === "p3" && lists.p3.length) {
      const cutoff = lists.p3[lists.p3.length - 1].score;
      const pts = p3FrontierPath(plotPool, cutoff, sx, sy);
      if (pts) svg.append(svgEl("polyline", { fill: "none", points: pts, class: "bs-map-diag" }));
    }

    // Partition background vs highlighted dots
    const bg = [];
    const fg = [];
    for (const r of plotPool) {
      const s = r.symbol;
      const inC = sets.current.has(s);
      const in1 = sets.p1.has(s);
      const in3 = sets.p3.has(s);
      if (inC || in1 || in3) fg.push({ r, inC, in1, in3 });
      else bg.push(r);
    }

    const bindDotEvents = (g, r, cx, cy) => {
      g.addEventListener("mouseenter", () => { state.hovered = r.symbol; showMapPopover(r, cx, cy, W, H); syncRowHover(r.symbol); });
      g.addEventListener("mouseleave", () => { state.hovered = null; hideMapPopover(); syncRowHover(null); });
      g.addEventListener("focus", () => { state.hovered = r.symbol; showMapPopover(r, cx, cy, W, H); syncRowHover(r.symbol); });
      g.addEventListener("blur", () => { state.hovered = null; hideMapPopover(); syncRowHover(null); });
      g.addEventListener("click", () => { choose(r.symbol, true); });
      g.addEventListener("keydown", (e) => {
        if (e.key === "Enter") choose(r.symbol, true);
        if (e.key === " ") e.preventDefault();
        if (e.key === "Escape") hideMapPopover();
      });
      g.addEventListener("keyup", (e) => {
        if (e.key === " ") choose(r.symbol, true);
      });
    };

    // 1) Background 6/6 passers
    for (const r of bg) {
      const cx = sx(r.profit0 * 100);
      const cy = sy(r.sales_trend * 100);
      const inInd = state.industry !== "all" && r.industry === state.industry;
      const g = svgEl("g", {
        class: `bs-map-dot-grp ${inInd ? "is-hot" : (lens === "current" ? "is-soft" : "is-dim")}`,
        "data-symbol": r.symbol,
      });
      g.append(svgEl("circle", {
        cx: cx.toFixed(1), cy: cy.toFixed(1), r: inInd ? "4.3" : "3.2",
        fill: inInd ? "#4a735c" : "#a9b7ae",
        stroke: inInd ? "#fff" : "none",
        "stroke-width": inInd ? "1" : "0",
      }));
      if (r.symbol === state.active) {
        g.append(svgEl("circle", { cx: cx.toFixed(1), cy: cy.toFixed(1), r: "8.5", class: "bs-map-active-ring" }));
      }
      bindDotEvents(g, r, cx, cy);
      svg.append(g);
    }

    // 2) Highlighted dots (Current / P1 / P3)
    const activeSet = sets[lens];
    const dotCoords = [];
    for (const item of fg) {
      const { r, inC, in1, in3 } = item;
      const cx = sx(r.profit0 * 100);
      const cy = sy(r.sales_trend * 100);
      const inFocus = lens === "current" ? true : activeSet.has(r.symbol);
      const isActive = r.symbol === state.active;
      const g = svgEl("g", {
        class: `bs-map-dot-grp ${inFocus ? "is-hot" : "is-dim"}`,
        tabindex: "0",
        role: "button",
        "data-symbol": r.symbol,
        "aria-label": researcher
          ? `${r.symbol}, ${industryName(r.industry)}, profit to assets ${pct(r.profit0, 1)}, 3-year sales ${signedPct(r.sales_trend, 1)}`
          : `${r.symbol}, ${industryName(r.industry)}, rank ${r.rank} of ${r.peers}, profit to assets ${pct(r.profit0, 1)}`,
      });
      // Outer ring for active lens members (Current ring in default mode, P1/P3 ring in their modes)
      if ((lens === "current" && inC) || (lens === "p1" && in1) || (lens === "p3" && in3)) {
        g.append(svgEl("circle", {
          cx: cx.toFixed(1), cy: cy.toFixed(1), r: "8.5",
          class: "bs-map-ring",
          stroke: lens === "p1" ? "#2d5f8b" : (lens === "p3" ? "#a86c28" : "#27332e"),
        }));
      }
      // Distinct shape + color for P1 & P3 membership
      if (in1 && in3) {
        g.append(svgEl("circle", { cx: cx.toFixed(1), cy: cy.toFixed(1), r: "5.7", fill: "#1e6547", stroke: "#fff", "stroke-width": "1.4" }));
      } else if (in1) {
        const d = 6.2;
        const pts = `${cx.toFixed(1)},${(cy - d).toFixed(1)} ${(cx + d).toFixed(1)},${cy.toFixed(1)} ${cx.toFixed(1)},${(cy + d).toFixed(1)} ${(cx - d).toFixed(1)},${cy.toFixed(1)}`;
        g.append(svgEl("polygon", { points: pts, fill: "#2d5f8b", stroke: "#fff", "stroke-width": "1.3" }));
      } else if (in3) {
        const s = 9.6;
        g.append(svgEl("rect", { x: (cx - s / 2).toFixed(1), y: (cy - s / 2).toFixed(1), width: s, height: s, rx: "2", fill: "#a86c28", stroke: "#fff", "stroke-width": "1.3" }));
      } else {
        // Current-only peer #1
        g.append(svgEl("circle", { cx: cx.toFixed(1), cy: cy.toFixed(1), r: "4.8", fill: "#eef2ef", stroke: "#27332e", "stroke-width": "1.8" }));
      }
      if (isActive) {
        g.append(svgEl("circle", { cx: cx.toFixed(1), cy: cy.toFixed(1), r: "11.2", class: "bs-map-active-ring" }));
      }
      bindDotEvents(g, r, cx, cy);
      svg.append(g);
      dotCoords.push({ ...item, cx, cy, inFocus });
    }

    // 3) Smart non-overlapping ticker labels
    const toLabel = dotCoords
      .filter((d) => (lens === "current" ? true : activeSet.has(d.r.symbol)))
      .sort((a, b) => Number(activeSet.has(b.r.symbol)) - Number(activeSet.has(a.r.symbol)) || b.r.profit0 - a.r.profit0);
    const placedBoxes = [];
    const candidates = [
      [10, 3.5, "start"], [-10, 3.5, "end"], [0, -11, "middle"], [0, 16, "middle"],
      [10, -9, "start"], [-10, -9, "end"], [10, 14, "start"], [-10, 14, "end"],
      [16, -14, "start"], [-16, -14, "end"], [16, 18, "start"], [-16, 18, "end"],
    ];
    for (const d of toLabel) {
      const w = d.r.symbol.length * 6.4 + 4;
      const h = 11;
      let chosen = null;
      for (const [dx, dy, anchor] of candidates) {
        const lx = d.cx + dx;
        const ly = d.cy + dy;
        const x0 = anchor === "start" ? lx : (anchor === "end" ? lx - w : lx - w / 2);
        const y0 = ly - h + 2;
        if (x0 < ML + 2 || x0 + w > ML + PW - 2 || y0 < MT + 2 || y0 + h > MT + PH - 2) continue;
        const hitBox = placedBoxes.some((b) => !(x0 + w + 2 < b.x0 || x0 > b.x0 + b.w + 2 || y0 + h + 1 < b.y0 || y0 > b.y0 + b.h + 1));
        const hitDot = dotCoords.some((o) => o.r.symbol !== d.r.symbol && o.cx > x0 - 5 && o.cx < x0 + w + 5 && o.cy > y0 - 5 && o.cy < y0 + h + 5);
        if (!hitBox && !hitDot) {
          chosen = { lx, ly, anchor, x0, y0, w, h, dist: Math.hypot(dx, dy) };
          break;
        }
      }
      if (!chosen) {
        const flip = d.cx > ML + PW - 55;
        const lx = d.cx + (flip ? -10 : 10);
        const ly = Math.max(MT + 12, Math.min(MT + PH - 4, d.cy + 3.5));
        const anchor = flip ? "end" : "start";
        const x0 = anchor === "start" ? lx : lx - w;
        chosen = { lx, ly, anchor, x0, y0: ly - h + 2, w, h, dist: 10 };
      }
      placedBoxes.push(chosen);
      if (chosen.dist > 14) {
        svg.append(svgEl("line", { x1: d.cx.toFixed(1), y1: d.cy.toFixed(1), x2: chosen.lx.toFixed(1), y2: (chosen.ly - 3).toFixed(1), class: "bs-map-leader" }));
      }
      const lblCls = d.in1 && d.in3 ? "lbl-both" : (d.in1 ? "lbl-p1" : (d.in3 ? "lbl-p3" : "lbl-cur"));
      svg.append(svgEl("text", {
        x: chosen.lx.toFixed(1), y: chosen.ly.toFixed(1), "text-anchor": chosen.anchor,
        class: `bs-map-lbl ${lblCls}`,
      }, d.r.symbol));
    }

    // Axis labels (exact metrics in researcher mode; calm qualitative direction in public mode)
    svg.append(svgEl("text", {
      x: (ML + PW / 2).toFixed(1), y: H - 6, "text-anchor": "middle", class: "bs-map-axis-lbl",
    }, researcher ? "Operating profit / assets (%)" : "Higher profitability →"));
    svg.append(svgEl("text", {
      x: 13, y: (MT + PH / 2).toFixed(1), "text-anchor": "middle", class: "bs-map-axis-lbl",
      transform: `rotate(-90 13 ${(MT + PH / 2).toFixed(1)})`,
    }, researcher ? "3Y sales CAGR (%)" : "Faster expansion →"));

    chartBox.replaceChildren(svg);
    hideMapPopover();

    // Legend caption (shapes + counts)
    const bothCount = [...sets.p1].filter((s) => sets.p3.has(s)).length;
    const p1Only = sets.p1.size - bothCount;
    const p3Only = sets.p3.size - bothCount;
    const legItem = (swatchCls, text) => {
      const span = el("span", "bs-leg-item");
      span.append(el("span", `bs-leg-swatch ${swatchCls}`), document.createTextNode(text));
      return span;
    };
    const meta = lensMeta();
    const ringLabel = `${meta[lens].short} Top 10 (ring)`;
    if (researcher) {
      caption.replaceChildren(
        legItem("bs-leg-both", `P1 & P3 (${bothCount})`),
        legItem("bs-leg-p1", `P1 only (${p1Only})`),
        legItem("bs-leg-p3", `P3 only (${p3Only})`),
        legItem("bs-leg-cur", ringLabel),
        legItem("bs-leg-bg", `Other 6/6 (${bg.length})`),
      );
    } else {
      caption.replaceChildren(
        legItem("bs-leg-both", `Both (${bothCount})`),
        legItem("bs-leg-p1", `Top earners (${p1Only})`),
        legItem("bs-leg-p3", `Compounders (${p3Only})`),
        legItem("bs-leg-cur", ringLabel),
        legItem("bs-leg-bg", `Other passing (${bg.length})`),
      );
    }
  }

  function syncRowHover(symbol) {
    const list = $("bs-lens-list");
    if (!list || typeof list.querySelectorAll !== "function") return;
    for (const tr of list.querySelectorAll("tbody tr[data-symbol]")) {
      tr.classList.toggle("is-hot", Boolean(symbol && tr.dataset.symbol === symbol));
    }
  }

  function renderLensPanel() {
    if (!state.lenses) return;
    const lens = state.lens;
    const researcher = isResearcher();
    const allMeta = lensMeta();
    const meta = allMeta[lens] || allMeta.current;
    for (const key of ["current", "p1", "p3"]) {
      const btn = $(`bs-lens-${key}`);
      if (btn) {
        btn.setAttribute("aria-pressed", String(key === lens));
        btn.textContent = allMeta[key].btn;
      }
    }
    $("bs-lens-title").textContent = meta.title;
    $("bs-lens-rule").textContent = meta.rule;
    $("bs-lens-desc").textContent = meta.desc;

    const items = state.lenses.lists[lens] || [];
    const sets = state.lenses.sets;
    const showSales = researcher;
    const showScore = researcher && lens === "p3";

    const tbl = el("table", "bs-lens-tbl");
    const thead = el("thead");
    const htr = el("tr");
    const heads = [
      ["#", "bs-lens-rk"],
      ["Ticker", ""],
      ["Peer", ""],
      [researcher ? "Prof/A" : "Profit / assets", "bs-num"],
      ...(showSales ? [["3Y sales", "bs-num"]] : []),
      ...(showScore ? [["Score", "bs-num"]] : []),
    ];
    for (const [label, cls] of heads) {
      const th = el("th", cls, label);
      th.scope = "col";
      htr.append(th);
    }
    thead.append(htr);

    const tbody = el("tbody");
    items.forEach(({ row, score }, idx) => {
      const tr = el("tr", row.symbol === state.active ? "on" : "");
      tr.dataset.symbol = row.symbol;
      const tdSym = el("td");
      const btn = el("button", "bs-lens-btn", row.symbol);
      btn.type = "button";
      btn.dataset.symbol = row.symbol;
      btn.setAttribute("aria-label", `Inspect ${row.symbol} six checks`);
      tdSym.append(btn);
      for (const [cls, label] of lensTagsFor(row.symbol, sets, lens, researcher)) {
        tdSym.append(el("span", cls, label));
      }
      const peerTd = el("td", "bs-lens-peer");
      const peerWrap = el("span", "bs-lens-peer-wrap");
      peerWrap.append(el("span", "bs-lens-peer-name", industryName(row.industry)), el("span", "bs-lens-peer-rk", `#${row.rank}`));
      peerTd.append(peerWrap);
      const cells = [
        el("td", "bs-lens-rk", idx + 1),
        tdSym,
        peerTd,
        el("td", "bs-num", pct(row.profit0, 1)),
      ];
      if (showSales) cells.push(el("td", "bs-num", signedPct(row.sales_trend, 1)));
      if (showScore) cells.push(el("td", "bs-num", (score * 100).toFixed(0)));
      tr.append(...cells);
      tr.addEventListener("click", () => choose(row.symbol, true));
      tr.addEventListener("mouseenter", () => { state.hovered = row.symbol; syncMapHover(row.symbol); });
      tr.addEventListener("mouseleave", () => { state.hovered = null; syncMapHover(null); });
      tbody.append(tr);
    });
    tbl.append(thead, tbody);
    $("bs-lens-list").replaceChildren(tbl);

    // Live descriptive summary footer (plain English in mode 1, full stats in mode 0)
    const curSet = sets[lens];
    const others = ["current", "p1", "p3"].filter((k) => k !== lens);
    if (researcher) {
      const medP = medianOf(items.map((x) => x.row.profit0));
      const medS = medianOf(items.map((x) => x.row.sales_trend));
      const overlap = others.map((k) => `${[...curSet].filter((s) => sets[k].has(s)).length}/${items.length} in ${allMeta[k].short}`).join(" · ");
      $("bs-lens-foot").textContent = `Median Prof/A ${pct(medP, 1)} · 3Y sales ${signedPct(medS, 1)} · Overlap: ${overlap}`;
    } else {
      const overlap = others.map((k) => `${[...curSet].filter((s) => sets[k].has(s)).length} of ${items.length} also in ${allMeta[k].short}`).join(" · ");
      $("bs-lens-foot").textContent = `${overlap}. Click any row for filing checks.`;
    }
  }

  function syncMapHover(symbol) {
    const chart = $("bs-map-chart");
    if (!chart || typeof chart.querySelectorAll !== "function") return;
    for (const g of chart.querySelectorAll(".bs-map-dot-grp[data-symbol]")) {
      const match = Boolean(symbol && g.getAttribute("data-symbol") === symbol);
      if (match) g.setAttribute("data-hover", "1");
      else if (typeof g.removeAttribute === "function") g.removeAttribute("data-hover");
    }
  }

  function renderViz() {
    const section = $("bs-viz");
    if (!section) return;
    if (!isV2(state.data) || !state.lenses || state.lenses.plotPool.length < 2) {
      section.hidden = true;
      return;
    }
    const researcher = isResearcher();
    section.hidden = false;
    $("bs-viz-title").textContent = researcher ? "All-pass frontier · Profit vs. 3Y sales" : "Standout businesses";
    $("bs-viz-sub").textContent = researcher
      ? `${state.lenses.plotPool.length.toLocaleString("en-US")} companies passing all six checks · 0% share price.`
      : `${state.lenses.plotPool.length.toLocaleString("en-US")} companies passing all six checks — filing records only.`;
    renderFrontierMap();
    renderLensPanel();
  }

  function setLens(lens) {
    if (!LENS_META_PUBLIC[lens]) return;
    state.lens = lens;
    renderViz();
  }

  function choose(symbol, scroll) {
    state.active = symbol;
    renderViz();
    renderBoard();
    renderDetail();
    if (scroll) $("bs-detail").scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function syncVersionCopy(data) {
    const v2 = isV2(data);
    const researcher = isResearcher();
    const infoTitle = v2 ? "What Business strength answers" : "What the past shows";
    const groupCount = data.counts?.industries;
    $("bs-lead").textContent = !researcher
      ? "Which are the strongest operating machines in America?"
      : (v2
        ? `Operating profit per dollar of assets within ${groupCount ? `${groupCount} peer groups` : "peer groups"}, plus six filing checks. Profile, not a forecast.`
        : "Operating profit per dollar of assets within each industry, plus three filing checks. Profile, not a forecast.");
    $("bs-info-title").textContent = infoTitle;
    $("bs-info-btn").setAttribute("aria-label", infoTitle);
    $("bs-board-title").textContent = v2 ? "Ranking within each peer group" : "Ranking within each industry";
    $("bs-industry-field-label").textContent = v2 ? "Peer group" : "Industry";
    $("bs-pass-label").textContent = v2 ? "Passes all six" : "Passes all three";
    $("bs-legend-rank").textContent = v2
      ? "Rank: profit for each dollar the company owns, compared with its peer group."
      : "Rank: profit for each dollar the company owns, compared with its industry.";
    $("bs-evidence-v1").hidden = v2;
    $("bs-evidence-v2").hidden = !v2;
    $("bs-rules-v1").hidden = v2;
    $("bs-rules-v2").hidden = !v2;
  }

  function render(data) {
    state.data = data;
    state.labels = new Map(data.industries.map((i) => [i.code, i.label]));
    state.lenses = computeLenses(data);
    const v2 = isV2(data);
    syncVersionCopy(data);
    $("bs-week").textContent = `List of ${dayYear(data.list.as_of)}`;
    $("bs-next").textContent = "Built once a month, at the last weekly freeze.";
    $("aside-week").textContent = dayYear(data.as_of);
    $("bs-allpass").textContent = `(${data.counts.all_pass.toLocaleString("en-US")})`;
    const select = $("bs-industry");
    const groupCount = data.counts.industries.toLocaleString("en-US");
    const allLabel = v2
      ? (data.counts.industries === 1 ? "All peer groups" : `All ${groupCount} peer groups`)
      : (data.counts.industries === 1 ? "All industries" : `All ${groupCount} industries`);
    select.replaceChildren(new Option(`${allLabel} (${data.counts.ranked.toLocaleString("en-US")})`, "all"),
      ...data.industries.map((i) => new Option(v2 ? `${i.label} (${i.count})` : `${i.label} · SIC ${i.code} (${i.count})`, i.code)));
    select.value = state.industry;
    $("bs-status").hidden = true;
    $("bs-content").hidden = false;
    renderViz();
    renderBoard();
    renderDetail();
  }

  function fail(message) {
    $("bs-status").textContent = message;
    $("bs-status").hidden = false;
    $("bs-content").hidden = true;
    $("aside-week").textContent = "Unavailable";
  }

  function wireInfoPopover() {
    const btn = $("bs-info-btn");
    const pop = $("bs-info-popover");
    const close = $("bs-info-close");
    if (!btn || !pop) return;
    const hasCommands = typeof HTMLButtonElement !== "undefined" && "commandForElement" in HTMLButtonElement.prototype;
    const hasPopover = typeof HTMLElement !== "undefined" && Object.hasOwn(HTMLElement.prototype, "popover");
    const returnFocus = () => { if (typeof btn.focus === "function") btn.focus(); };
    let closeClicked = false;
    if (close) close.addEventListener("click", () => { closeClicked = true; if (!hasCommands) setOpen(false); });
    if (hasPopover) {
      pop.addEventListener("toggle", (e) => {
        if (!hasCommands) btn.setAttribute("aria-expanded", String(e.newState === "open"));
        if (e.newState === "closed" && closeClicked) { closeClicked = false; returnFocus(); }
      });
    }
    if (hasCommands) return;
    function setOpen(open) {
      if (hasPopover) {
        if (open) pop.showPopover(); else pop.hidePopover();
      } else {
        pop.classList.toggle("bs-open", open);
        btn.setAttribute("aria-expanded", String(open));
        if (!open && closeClicked) { closeClicked = false; returnFocus(); }
      }
    }
    btn.setAttribute("aria-expanded", "false");
    btn.addEventListener("click", () => {
      const isOpen = hasPopover ? pop.matches(":popover-open") : pop.classList.contains("bs-open");
      setOpen(!isOpen);
    });
    if (!hasPopover) {
      document.addEventListener("keydown", (e) => {
        if (e.key === "Escape" && pop.classList.contains("bs-open")) { closeClicked = true; setOpen(false); }
      });
      document.addEventListener("click", (e) => {
        if (pop.classList.contains("bs-open") && !pop.contains(e.target) && !btn.contains(e.target)) setOpen(false);
      });
    }
  }

  function wire() {
    wireInfoPopover();
    for (const key of ["current", "p1", "p3"]) {
      const btn = $(`bs-lens-${key}`);
      if (btn) btn.addEventListener("click", () => setLens(key));
    }
    $("bs-industry").addEventListener("change", (e) => { state.industry = e.target.value; state.limit = pageSize(); renderViz(); renderBoard(); });
    $("bs-pass").addEventListener("change", (e) => { state.passOnly = e.target.checked; state.limit = pageSize(); renderBoard(); });
    $("bs-query").addEventListener("input", (e) => { state.query = e.target.value; state.limit = pageSize(); renderBoard(); });
    $("bs-more").addEventListener("click", () => {
      const total = visibleRows(state.data, state).length;
      const step = pageSize();
      state.limit = state.limit < total ? state.limit + step : step;
      renderBoard();
    });
    document.addEventListener("click", (e) => {
      const button = e.target.closest && e.target.closest("button.bs-pick[data-symbol]");
      if (button) choose(button.dataset.symbol, true);
    });
  }

  async function start() {
    try {
      const [response, releaseResponse] = await Promise.all([
        fetch("./business-strength.json", { cache: "no-cache" }), fetch("./release.json", { cache: "no-cache" })]);
      if (!response.ok) throw new Error("The business strength snapshot is unavailable.");
      const data = await response.json();
      const release = releaseResponse.ok ? await releaseResponse.json() : null;
      const problem = checkFile(data, release);
      if (problem) throw new Error(problem);
      render(data);
    } catch (error) {
      fail(error instanceof Error ? error.message : "Unable to load business strength.");
    }
  }

  globalThis.TLBusinessStrength = {
    state, STATUS, checkFile, visibleRows, peersOf, pctMap, pickTopK, computeLenses, setLens,
    dayYear, monthName, pct, mult, millions, render, fail,
  };
  if (typeof document !== "undefined" && document.getElementById && document.getElementById("bs-content")) {
    wire();
    void start();
  }
})();
