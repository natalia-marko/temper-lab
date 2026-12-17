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
  const state = { data: null, industry: "all", passOnly: false, query: "", limit: pageSize(), active: null, labels: new Map() };
  const $ = (id) => document.getElementById(id);

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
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

  function choose(symbol, scroll) {
    state.active = symbol;
    renderBoard();
    renderDetail();
    if (scroll) $("bs-detail").scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function syncVersionCopy(data) {
    const v2 = isV2(data);
    const infoTitle = v2 ? "Where these checks come from" : "What the past shows";
    const groupCount = data.counts?.industries;
    $("bs-lead").textContent = v2
      ? `Operating profit per dollar of assets within ${groupCount ? `${groupCount} peer groups` : "peer groups"}, plus six filing checks. Profile, not a forecast.`
      : "Operating profit per dollar of assets within each industry, plus three filing checks. Profile, not a forecast.";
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
    const v2 = isV2(data);
    syncVersionCopy(data);
    $("bs-week").textContent = `List of ${dayYear(data.list.as_of)}`;
    $("bs-next").textContent = `Built once a month, at the last weekly freeze. Next list: after the last freeze of ${monthName(data.list.next_month)}.`;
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
    $("bs-industry").addEventListener("change", (e) => { state.industry = e.target.value; state.limit = pageSize(); renderBoard(); });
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

  globalThis.TLBusinessStrength = { state, STATUS, checkFile, visibleRows, peersOf, dayYear, monthName, pct, mult, millions, render, fail };
  if (typeof document !== "undefined" && document.getElementById && document.getElementById("bs-content")) {
    wire();
    void start();
  }
})();
