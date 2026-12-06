/* Business strength: the month-end list (share/business-strength.json, tools/build_business_strength.py).
   Ranking within each industry by operating profit / assets; three checks as Pass / Flag / Unknown;
   "Passes all three" only hides rows and never changes a rank. Text-only DOM. */
(() => {
  const SCHEMA = "business-strength-1";
  const PAGE = 60;
  const STATUS = ["Pass", "Flag", "Unknown"];
  const CHECKS = [["profit", "Profit & stability"], ["cash", "Cash"], ["sales", "Sales"]];
  const state = { data: null, industry: "all", passOnly: false, query: "", limit: PAGE, active: null, labels: new Map() };
  const $ = (id) => document.getElementById(id);

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }
  const finite = (x) => typeof x === "number" && Number.isFinite(x);
  const pct = (x, digits = 2) => (finite(x) ? `${(100 * x).toFixed(digits)}%` : "—");
  const millions = (x) => (finite(x) ? `$${x.toLocaleString("en-US", { maximumFractionDigits: Math.abs(x) < 100 ? 1 : 0 })}m` : "—");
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
    if (!data || data.schema !== SCHEMA || !Array.isArray(data.rows) || !data.list || !Array.isArray(data.industries)) {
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

  function badge(status) {
    return el("span", `bs-badge bs-${String(status).toLowerCase()}`, status);
  }

  function tickerLink(row) {
    const a = el("a", "bs-ticker", row.symbol);
    a.href = `./ticker.html?t=${encodeURIComponent(row.symbol)}`;
    return a;
  }

  function industryName(code) {
    return state.labels.get(code) || `SIC ${code}`;
  }

  function table(heads, rows) {
    const t = el("table", "bs-table");
    const head = el("thead"), tr = el("tr");
    heads.forEach((h) => { const th = el("th", h.className || "", h.label); th.scope = "col"; tr.append(th); });
    head.append(tr);
    const body = el("tbody");
    rows.forEach((cells) => body.append(cells));
    t.append(head, body);
    return t;
  }

  function boardRow(row) {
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
    for (const [key] of CHECKS) { const td = el("td"); td.append(badge(row[key])); cells.push(td); }
    tr.append(...cells);
    return tr;
  }

  const HEADS = [{ label: "", className: "bs-star" }, { label: "Ticker" }, { label: "Company" }, { label: "Industry", className: "bs-ind" },
    { label: "Rank", className: "bs-num" }, { label: "Profit / assets", className: "bs-num" },
    { label: "Profit & stability" }, { label: "Cash" }, { label: "Sales" }];

  function renderBoard() {
    const rows = visibleRows(state.data, state);
    const shown = rows.slice(0, state.limit);
    const scope = state.industry === "all" ? "all industries" : industryName(state.industry);
    $("bs-count").textContent = rows.length
      ? `${rows.length.toLocaleString("en-US")} ${rows.length === 1 ? "company" : "companies"} in ${scope}${state.passOnly ? " passing all three" : ""}. Ranks are within each industry and never change with the filter.`
      : "";
    if (!rows.length) {
      $("bs-table").replaceChildren(el("p", "bs-empty", state.passOnly ? "No company here passes all three checks." : "No company matches."));
    } else {
      $("bs-table").replaceChildren(table(HEADS, shown.map(boardRow)));
    }
    const more = $("bs-more");
    more.hidden = rows.length <= PAGE;
    more.textContent = shown.length < rows.length ? `Show ${Math.min(PAGE, rows.length - shown.length)} more of ${rows.length - shown.length}` : "Show fewer";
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

  function renderDetail() {
    const box = $("bs-detail");
    const row = state.data.rows.find((r) => r.symbol === state.active);
    if (!row) { box.hidden = true; box.replaceChildren(); return; }
    const head = el("div", "bs-detail-head");
    const title = el("h2");
    title.append(tickerLink(row), document.createTextNode(` · ${row.company}`));
    const meta = el("p", "bs-small", `Rank ${row.rank} of ${row.peers} in ${industryName(row.industry)} (SIC ${row.industry}) · statement to ${dayYear(row.period_end)}, filed ${dayYear(row.filed)}`);
    const link = secLink(row);
    if (link) meta.append(document.createTextNode(" · "), link);
    head.append(title, meta);

    const checks = el("div", "bs-checks");
    checks.append(
      checkBlock(row, "profit", "Profit & stability", [
        line("Profit / assets, oldest first: ", [row.profit2, row.profit1, row.profit0].map((x) => pct(x)).join(" → ")),
        line("Kept of the two years before: ", pct(row.retention, 0)),
        line("Quarterly earnings variability: ", `${pct(row.sigma)} over ${row.observations ?? 0} quarters (industry median ${pct(row.median_sigma)})`),
      ]),
      checkBlock(row, "cash", "Cash", [
        line("Operating cash flow, oldest first: ", [row.cash2, row.cash1, row.cash0].map(millions).join(" → ")),
        line("Net income, oldest first: ", [row.net2, row.net1, row.net0].map(millions).join(" → ")),
        line("Three-year cash / net income: ", finite(row.conversion) ? `${row.conversion.toFixed(2)}×` : "not defined"),
        line("Capital spending / latest operating cash: ", `${pct(row.capex_share, 0)}${row.capex_note ? ` (${row.capex_note})` : ""}`),
      ]),
      checkBlock(row, "sales", "Sales", [
        line("Sales, oldest first: ", [row.sales3, row.sales2, row.sales1, row.sales0].map(millions).join(" → ")),
        line("Annualized growth: ", pct(row.sales_trend, 1)),
        line("Worst year: ", pct(row.worst, 1)),
      ]));

    const peers = peersOf(state.data, row);
    const peerBox = el("div", "bs-peers");
    peerBox.append(el("h3", "", `Same industry, within 2 percentage points of ${row.symbol}`));
    peerBox.append(peers.length ? table(HEADS, peers.map(boardRow)) : el("p", "bs-small", "No other company in this band."));
    box.replaceChildren(head, checks, peerBox);
    box.hidden = false;
  }

  function choose(symbol, scroll) {
    state.active = symbol;
    renderBoard();
    renderDetail();
    if (scroll) $("bs-detail").scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function render(data) {
    state.data = data;
    state.labels = new Map(data.industries.map((i) => [i.code, i.label]));
    $("bs-week").textContent = `List of ${dayYear(data.list.as_of)}`;
    $("bs-next").textContent = `Built once a month, at the last weekly freeze.\nNext list: after the last freeze of ${monthName(data.list.next_month)}.`;
    $("aside-week").textContent = dayYear(data.as_of);
    $("bs-ranked").textContent = data.counts.ranked.toLocaleString("en-US");
    $("bs-industries").textContent = data.counts.industries.toLocaleString("en-US");
    $("bs-allpass").textContent = data.counts.all_pass.toLocaleString("en-US");
    const select = $("bs-industry");
    select.replaceChildren(new Option(`All industries (${data.counts.ranked.toLocaleString("en-US")})`, "all"),
      ...data.industries.map((i) => new Option(`${i.label} · SIC ${i.code} (${i.count})`, i.code)));
    select.value = state.industry;
    $("bs-status").hidden = true;
    $("bs-content").hidden = false;
    renderBoard();
    renderDetail();
  }

  function fail(message) {
    $("bs-status").textContent = message;
    $("bs-status").hidden = false;
    $("bs-content").hidden = true;
    $("aside-week").textContent = "Unavailable";
  }

  function wire() {
    $("bs-industry").addEventListener("change", (e) => { state.industry = e.target.value; state.limit = PAGE; renderBoard(); });
    $("bs-pass").addEventListener("change", (e) => { state.passOnly = e.target.checked; state.limit = PAGE; renderBoard(); });
    $("bs-query").addEventListener("input", (e) => { state.query = e.target.value; state.limit = PAGE; renderBoard(); });
    $("bs-more").addEventListener("click", () => {
      const total = visibleRows(state.data, state).length;
      state.limit = state.limit < total ? state.limit + PAGE : PAGE;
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

  globalThis.TLBusinessStrength = { state, STATUS, checkFile, visibleRows, peersOf, dayYear, monthName, pct, millions, render, fail };
  if (typeof document !== "undefined" && document.getElementById && document.getElementById("bs-content")) {
    wire();
    void start();
  }
})();
