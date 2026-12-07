// Ticker page: everything saved about one ticker, each fact with its date.
// Reads only files the weekly and Tue/Fri jobs already publish (desk.json,
// fscore.json, earnings-calendar.json, ownership-signals.json) plus
// ticker-volume.json (weekly: volume facts and the 12-month / 3-month price chart), price-implies.json (weekly:
// dated revenue, cash returned and base rates) and ticker-funds.json (13F, quarterly).
// Nothing is computed here beyond lookups, formatting, changes along the saved price line, sums of the
// dollar amounts shown, two ratios of figures from one Research record (price / earnings, EV / operating income),
// the "What the price implies" reverse-valuation arithmetic on the reader's assumptions,
// and the decision tape (revision up?) from already-published facts.
// Facts, not a buy or sell call. Values are set as text; links go to sec.gov or this site.
"use strict";
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const FILES = { desk: "./desk.json", shared: "./ticker-shared.json", earnings: "./earnings-calendar.json",
  own: "./ownership-signals.json" };
// Price closes, fund holders, quiet facts, F-score and price-implies come as one small file per
// ticker plus ticker-shared.json (tools/build_ticker_shards.py, 3 Nov 2026): the same facts, a
// fraction of the download. The keys each dataset fills per ticker:
const SHARD_KEYS = { volume: ["rows", "closes"], funds: ["rows", "manager_names"], quiet: ["companies"],
  fscore: ["companies"], implies: ["companies"] };
const LISTS = [["composite", "Shortlist"], ["strength", "Strength"], ["growth", "Growth"], ["undervalued", "Cheap"]];
const MONEY_LABEL = {
  buy: "bought", buy_plan: "bought under a 10b5-1 plan", buy_private: "bought privately or in an offering",
  sell_no_plan: "sold without a 10b5-1 plan", sell_plan: "sold under a 10b5-1 plan", sell_tax: "sold to cover tax",
  sell_private: "sold privately", transfer: "moved between related holders",
};
// Short names for the summary line and the legend.
const MONEY_SHORT = {
  buy: "bought", buy_plan: "bought under a plan", buy_private: "bought privately", sell_no_plan: "no plan",
  sell_plan: "10b5-1 plan", sell_tax: "tax", sell_private: "sold privately", transfer: "transfers",
};
const BUY_KEYS = ["buy", "buy_plan"];
const SELL_KEYS = ["sell_no_plan", "sell_plan"];
// Drawn as bars and chart marks, in this order; the other kinds are listed in text only.
// [key, legend label, colour class, chart row label]
const TRADE_KINDS = [["buy", "Bought", "k-buy", "Buy"], ["buy_plan", "Bought under a plan", "k-buyplan", "Plan buy"],
  ["sell_no_plan", "Sold, no plan", "k-noplan", "No plan"], ["sell_plan", "Sold under a plan", "k-plan", "Plan"],
  ["sell_tax", "Sold for tax", "k-tax", "Tax"]];
const KIND_COLOR = { "k-report": "#27332e", "k-stake": "#526e5b", "k-buy": "#0f7a49", "k-buyplan": "#52ad7c",
  "k-noplan": "#7a3f05", "k-plan": "#c98a2e", "k-tax": "#2f78c0" };
const INSIDER_ROLES = new Set(["CEO", "CFO", "Officer", "Director"]);
const EXEC_ROLES = new Set(["CEO", "CFO", "Officer"]);
const ROLE_ORDER = ["CEO", "CFO", "Officer", "Director", "10% owner", "Other"];
const ROLE_WORD = { Officer: "officer", Director: "director", "10% owner": "10% owner", Other: "other filer" };
const INS_KEYS = {
  buy: ["buy", "buy_plan"], discretionary: ["sell_no_plan"],
  planned: ["sell_plan", "sell_tax"], holder: ["buy", "buy_plan", "sell_no_plan", "sell_plan"],
};
const STAKE_RANK = { "New stake, active (13D)": 0, "Switched to active (13D)": 0, "Stake change (13D)": 1,
  "New stake, passive (13G)": 2, "Stake change (13G)": 3, "Below 5%": 4 };
// Average reported prices per kind, as on Insights.
const PAID_LABEL = [["buy", "bought"], ["buy_plan", "bought under a plan"], ["sell_no_plan", "sold without a plan"], ["sell_plan", "sold under a plan"]];
const FSCORE_CHECKS = [
  ["roa_positive", "Net income positive"], ["cfo_positive", "Operating cash flow positive"],
  ["roa_up", "Return on assets up on the year before"], ["cfo_above_income", "Operating cash flow above net income"],
  ["leverage_not_up", "Long-term debt / assets not up"], ["current_ratio_up", "Current ratio up"],
  ["no_new_shares", "No more shares outstanding than a year before"], ["gross_margin_up", "Gross margin up"],
  ["turnover_up", "Asset turnover (revenue / assets) up"],
];
const VOLUME_FIELDS = ["normal_volume", "volume_x_5", "volume_x_21", "up_share_5", "up_share_21", "return_5", "return_21"];
const CHART_PERIODS = [[252, "12 months"], [63, "3 months"]];
const state = { data: {}, missing: [], period: 252, shards: new Map(), ticket: 0 };
const $ = (id) => document.getElementById(id);

// ---------- formatting ----------
function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}
const num = (v) => v !== null && v !== undefined && v !== "" && Number.isFinite(Number(v));
function money(value) {
  if (!num(value)) return "n/a";
  const v = Number(value);
  if (v < 0) return `−${money(-v)}`;
  if (v >= 1e12) return `$${(v / 1e12).toFixed(1)}T`;
  if (v >= 1e9) return `$${(v / 1e9).toFixed(1)}B`;
  if (v >= 999500) return `$${(v / 1e6).toFixed(1)}M`;
  if (v >= 1000) return `$${Math.round(v / 1e3)}K`;
  return `$${Math.round(v)}`;
}
function count(value) {
  if (!num(value)) return "n/a";
  const n = Number(value);
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `${Math.round(n / 1e3)}K`;
  return String(Math.round(n));
}
function pct(value, digits = 1) {
  if (!num(value)) return "n/a";
  const v = Number(value) * 100;
  return `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(digits)}%`;
}
const level = (value) => (num(value) ? `${Number(value) < 0 ? "−" : ""}${Math.abs(Number(value) * 100).toFixed(1)}%` : "n/a");
const share = (value) => (num(value) ? `${Math.round(Number(value) * 100)}%` : "n/a");
const points = (value) => (num(value) ? `${Number(value) > 0 ? "+" : Number(value) < 0 ? "−" : ""}${Math.abs(Number(value) * 100).toFixed(1)} pts` : "n/a");
const times = (value) => (num(value) ? `${Number(value).toFixed(Number(value) < 10 ? 1 : 0)}×` : "n/a");
const whole = (value) => Number(value).toLocaleString("en-US");
// Share prices on the analyst target range: always two decimals, like the header close.
const dollars = (value) => (num(value) ? `$${Number(value).toFixed(2)}` : "n/a");
function day(iso) {
  const [, m, d] = String(iso || "").slice(0, 10).split("-");
  return m && d ? `${Number(d)} ${MONTHS[Number(m) - 1]}` : "";
}
function longDay(iso) {
  const [y] = String(iso || "").split("-");
  return day(iso) ? `${day(iso)} ${y}` : "";
}
function monthYear(iso) {
  const [y, m] = String(iso || "").split("-");
  return m ? `${MONTHS[Number(m) - 1]} ${y}` : "";
}
function span(first, last) {
  if (!first) return "";
  return !last || first === last ? day(first) : `${day(first)}–${day(last)}`;
}
function daysBetween(a, b) {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 864e5);
}
function localToday() {
  const t = new Date();
  return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}-${String(t.getDate()).padStart(2, "0")}`;
}
function secUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname === "www.sec.gov" ? url.href : null;
  } catch { return null; }
}
// Tickers are stored with a dot for share classes (BRK.B); BRK-B and brk/b find it too.
function norm(query) {
  return String(query || "").trim().toUpperCase().replace(/[-/]/g, ".").replace(/[^A-Z0-9.]/g, "");
}
const sum = (values) => values.reduce((a, b) => a + (num(b) ? Number(b) : 0), 0);

// ---------- lookups (pure: data in, facts out) ----------
function checkedRow(own, symbol) {
  const checked = own && own.checked;
  if (!checked || !Array.isArray(checked.rows)) return null;
  const f = Object.fromEntries((checked.fields || []).map((name, i) => [name, i]));
  const hit = checked.rows.find((r) => (r[f.symbols] || []).some((s) => String(s).toUpperCase() === symbol));
  if (!hit) return null;
  const get = (name) => (f[name] === undefined ? null : hit[f[name]]);
  return { symbol: get("symbol"), name: get("name"), eligible: get("eligible"), insider: get("last_insider"),
    stake: get("last_stake"), short_shares: get("short_shares"), change_pct: get("short_change_pct"),
    days_to_cover: get("days_to_cover"), rank: get("short_rank") };
}
function listsOf(desk, symbol) {
  return movesOf(desk, symbol).map((m) => m.label);
}
// Each published list the stock is on, with its rank against last week's list.
function movesOf(desk, symbol) {
  const out = [];
  for (const [key, label] of LISTS) {
    const hit = (((desk.setups || {})[key] || {}).results || []).find((r) => r.symbol === symbol);
    if (!hit) continue;
    const screen = ((desk.trajectory || {}).screens || {})[key] || {};
    const row = screen.comparable ? (screen.rows || {})[symbol] : null;
    const before = row ? row.previous_rank : null;
    let note = "";
    if (row && row.change === "entered") note = "new on the list this week";
    else if (num(before)) note = before === hit.rank ? "same rank as last week" : `${before > hit.rank ? "up" : "down"} from #${before} last week`;
    out.push({ label: `${label} #${hit.rank}`, note });
  }
  return out;
}
function historyNote(own, person) {
  const h = own.history;
  const x = person.history;
  if (!h || !x) return "";
  const m = person.money || {};
  const gap = own.window && daysBetween(h.filed_until, own.window.since) > 1 ? ` (saved history to ${monthYear(h.filed_until)})` : "";
  const out = [];
  if (BUY_KEYS.some((k) => m[k])) out.push(x.last_buy ? `last bought ${monthYear(x.last_buy)}` : `first buy since ${monthYear(h.filed_from)}${gap}`);
  if (SELL_KEYS.some((k) => m[k])) out.push(x.last_sell ? `last sold ${monthYear(x.last_sell)}` : `first sale since ${monthYear(h.filed_from)}${gap}`);
  if (x.label) out.push(x.label === "routine" ? "trades in the same month every year" : "no yearly trading pattern");
  return out.join(" · ");
}
// Plan adoption dates as filed: ISO dates when there are any; free text from a footnote
// ("Febuary 11, 2026") only when nothing else was parsed, so one date is not shown twice.
function planDates(list) {
  const all = (list || []).map((d) => String(d || "").trim()).filter(Boolean);
  const iso = all.filter((d) => /^\d{4}-\d{2}-\d{2}/.test(d)).map(longDay).filter(Boolean);
  return [...new Set(iso.length ? iso : all)];
}
// "Last filing" dates from the checked list are not used: an issuer's SEC feed also lists filings it
// made as a holder of other companies (UBER's own 13D/A of 17 Sep 2026 is about another issuer).
function insidersOf(own, company) {
  const people = ((company && company.people) || [])
    .filter((p) => Object.values(p.money || {}).some((v) => v))
    .map((p) => {
      const h = p.holding;
      const title = (p.titles || []).find((t) => t && t !== "See Remarks");
      const plans = planDates(p.plan_adopted);
      return {
        name: (p.names || []).join(", "), role: title ? `${p.role} · ${title}` : p.role,
        money: { ...(p.money || {}) },
        actions: Object.keys(MONEY_LABEL).filter((k) => (p.money || {})[k]).map((k) => `${MONEY_LABEL[k]} ${money(p.money[k])}`),
        dates: span(p.first_trade, p.last_trade),
        holding: !h ? "" : h.status === "new_position" ? "new holding"
          : `holding ${pct((h.side === "sale" ? -1 : 1) * Math.abs(Number(h.change_pct)) / 100)}`,
        plan: plans.length ? `plan adopted ${plans.join(", ")}` : "",
        history: historyNote(own, p),
      };
    });
  const totals = {};
  for (const p of people) for (const [k, v] of Object.entries(p.money)) if (num(v) && v) totals[k] = (totals[k] || 0) + Number(v);
  const routine = Object.values((company && company.routine) || {}).reduce((a, b) => a + b, 0);
  const prices = (company && company.prices) || {};
  return { window: own.window || {}, headline: company ? company.headline : "", people, routine, totals,
    toCheck: (company && company.flags && company.flags.rows_to_check) || 0,
    trade_days: prices.trade_days || {}, filed_days: prices.filed_days || {}, paid: prices.paid || {}, close: prices.close || null,
    split_after: Boolean(prices.split_after_trades) };
}
function sumKeys(m, keys) {
  return keys.reduce((s, k) => s + Number((m && m[k]) || 0), 0);
}
function sumPeopleMoney(company, insider) {
  const out = {};
  for (const p of (company && company.people) || []) {
    if (INSIDER_ROLES.has(p.role) !== insider) continue;
    for (const [k, v] of Object.entries(p.money || {})) out[k] = (out[k] || 0) + (Number(v) || 0);
  }
  return out;
}
function medianVal(values) {
  const s = values.filter(num).map(Number).sort((a, b) => a - b);
  if (!s.length) return null;
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
function roleSummary(people) {
  const counts = {};
  for (const p of people) counts[p.role] = (counts[p.role] || 0) + 1;
  return ROLE_ORDER.filter((r) => counts[r]).map((r) => {
    const n = counts[r];
    if (r === "CEO" || r === "CFO") return n === 1 ? r : `${n} ${r}s`;
    const w = ROLE_WORD[r] || "insider";
    return `${n} ${w}${n === 1 ? "" : "s"}`;
  }).join(", ");
}
function holdingSummary(people) {
  const changes = people.map((p) => p.holding).filter((h) => h && h.status !== "new_position" && num(h.change_pct))
    .map((h) => (h.side === "sale" ? -1 : 1) * Math.abs(Number(h.change_pct)));
  const newCount = people.filter((p) => p.holding && p.holding.status === "new_position").length;
  if (!changes.length) return newCount ? { text: "new holding", detail: `${newCount} new holding${newCount === 1 ? "" : "s"}` } : { text: "", detail: "" };
  const med = medianVal(changes);
  const s = pct(med / 100, 1);
  return people.length === 1 ? { text: `${s} holding`, detail: `holding ${s}` } : { text: `${s} median`, detail: `median holding ${s}` };
}
function historySummary(own, people, kind) {
  const h = own && own.history;
  if (!h || !people.length || (kind !== "buy" && kind !== "discretionary")) return "";
  const isBuy = kind === "buy";
  const field = isBuy ? "last_buy" : "last_sell";
  const since = `first ${isBuy ? "buy" : "sale"} since ${monthYear(h.filed_from)}`;
  const gap = own.window && daysBetween(h.filed_until, own.window.since) > 1 ? ` (data to ${monthYear(h.filed_until)})` : "";
  const none = people.filter((p) => !(p.history && p.history[field]));
  const out = [];
  if (people.length === 1) {
    const x = people[0].history;
    if (none.length) out.push(since + gap);
    else if (isBuy && x && x.last_buy) out.push(`last bought ${monthYear(x.last_buy)}`);
    else if (!isBuy && x && x.last_sell) out.push(`last sold ${monthYear(x.last_sell)}`);
    if (x && x.label) out.push(x.label === "routine" ? "trades in the same month every year" : "no yearly trading pattern");
  } else if (none.length) {
    out.push(`${since} for ${none.length} of ${people.length}${gap}`);
  }
  return out.join(" · ");
}
function insightsOf(own, company) {
  if (!own || !company) return null;
  const insM = (company.money_by && company.money_by.insider) || sumPeopleMoney(company, true);
  const holdM = (company.money_by && company.money_by.holder) || sumPeopleMoney(company, false);
  const buys = sumKeys(insM, INS_KEYS.buy);
  const disc = sumKeys(insM, INS_KEYS.discretionary);
  const plan = sumKeys(insM, INS_KEYS.planned);
  const held = sumKeys(holdM, INS_KEYS.holder);
  const kind = buys > 0 ? "buy" : disc > 0 ? "discretionary" : held > 0 ? "holder" : plan > 0 ? "planned" : (company.stakes || []).length ? "stake" : null;
  if (!kind) return null;
  if (kind === "stake") {
    const stakes = [...(company.stakes || [])].sort((a, b) => (STAKE_RANK[a.event] ?? 9) - (STAKE_RANK[b.event] ?? 9) || Number(b.pct || 0) - Number(a.pct || 0));
    const top = stakes[0];
    if (!top) return null;
    const lead = top.lead || ((top.holders || [])[0] || {}).name || "Outside holder";
    const pctStr = num(top.pct) ? `${Number(top.pct).toFixed(1)}%` : "";
    const verb = top.exit ? `dropped below 5%${pctStr ? ` (now ${pctStr})` : ""}`
      : top.event === "Switched to active (13D)" ? `switched from passive 13G to active 13D${pctStr ? ` at ${pctStr}` : ""}`
      : `reported ${pctStr || "a stake"} on Form ${top.form}`;
    const purpose = top.kind === "13D" && top.purpose ? String(top.purpose).slice(0, 140) + (String(top.purpose).length > 140 ? "…" : "") : "";
    const filed = stakes.map((s) => s.day).filter(Boolean).sort().pop() || company.latest_filing_day || company.last_filed || "";
    const isNew = Boolean(filed && own.window && own.window.until && daysBetween(filed, own.window.until) <= 6);
    return { kind, signal: top.event || `Schedule ${top.kind}`, side: "holder", headline: `${lead} ${verb}`,
      explanation: [stakes.length > 1 ? `${stakes.length} Schedule 13 filings in period` : `Schedule ${top.kind}`, purpose].filter(Boolean).join(" · "),
      amount: pctStr || top.form, sub: `Schedule ${top.kind}`, filed, is_new: isNew, checks: "" };
  }
  const keys = INS_KEYS[kind] || [];
  const people = (company.people || []).filter((p) => INSIDER_ROLES.has(p.role) === (kind !== "holder") && keys.some((k) => Number((p.money || {})[k]) > 0));
  const total = people.reduce((s, p) => s + sumKeys(p.money, keys), 0);
  const first = people.map((p) => p.first_trade).filter(Boolean).sort()[0] || "";
  const last = people.map((p) => p.last_trade).filter(Boolean).sort().pop() || "";
  const filed = company.latest_filing_day || ((company.prices && company.prices.filed_days) ? keys.flatMap((k) => company.prices.filed_days[k] || []) : []).sort().pop() || last || company.last_filed || "";
  const isNew = Boolean(filed && own.window && own.window.until && daysBetween(filed, own.window.until) <= 6);
  const hold = holdingSummary(people);
  let signal = "Plan or tax sale", side = "routine";
  if (kind === "buy") {
    const dripOnly = !(Number(insM.buy) > 0) && Number(insM.buy_plan) > 0;
    const hasExec = people.some((p) => EXEC_ROLES.has(p.role));
    signal = dripOnly ? "Automatic dividend reinvestment" : people.length >= 2 ? (hasExec ? "Group buy, incl. officer" : "Group buy, directors") : (hasExec ? "Officer buy" : "Director buy");
    side = dripOnly ? "routine" : "buy";
  } else if (kind === "discretionary") {
    signal = "Sale, no plan"; side = "sell";
  } else if (kind === "holder") {
    const hb = sumKeys(holdM, ["buy", "buy_plan"]), hs = sumKeys(holdM, ["sell_no_plan", "sell_plan"]);
    signal = hb >= hs ? "Fund/10% owner buy" : "Fund/10% owner sale"; side = "holder";
  }
  const who = people.length === 1 ? `${(people[0].names || [])[0] || "1 insider"} (${people[0].role})`
    : `${people.length} ${kind === "holder" ? (people.length === 1 ? "large holder" : "large holders") : "insiders"}`;
  let headline = `${who} sold ${money(total)} under a plan or for tax`;
  if (kind === "buy") {
    const b = Number(insM.buy || 0), bp = Number(insM.buy_plan || 0);
    headline = b > 0 && bp > 0 ? `${who} bought ${money(b)} open-market (+${money(bp)} DRIP)` : b > 0 ? `${who} bought ${money(b)} in the open market` : `${who} reinvested ${money(bp)} via dividend plan`;
  } else if (kind === "discretionary") {
    headline = `${who} sold ${money(total)} without a 10b5-1 plan`;
  } else if (kind === "holder") {
    const hb = sumKeys(holdM, ["buy", "buy_plan"]), hs = sumKeys(holdM, ["sell_no_plan", "sell_plan"]);
    headline = hb > 0 && hs > 0 ? `${who}: bought ${money(hb)}, sold ${money(hs)}` : hb > 0 ? `${who} bought ${money(hb)} in the open market` : `${who} sold ${money(hs)}`;
  }
  const roles = people.length === 1 ? ((people[0].titles || []).find((t) => t && t !== "See Remarks") || ROLE_WORD[people[0].role] || "") : roleSummary(people);
  const hist = (kind === "buy" || kind === "discretionary") ? historySummary(own, people, kind) : "";
  let other = "";
  if (kind === "buy" && disc + plan > 0) other = `also ${money(disc + plan)} sold`;
  else if (kind === "discretionary" && plan > 0) other = `also ${money(plan)} under 10b5-1 plans`;
  else if (kind === "holder" && buys + disc + plan > 0) other = `company officers/directors: ${[buys ? `${money(buys)} bought` : "", disc + plan ? `${money(disc + plan)} sold` : ""].filter(Boolean).join(", ")}`;
  let checks = "";
  if (kind === "buy" && !(Number(insM.buy) === 0 && Number(insM.buy_plan) > 0)) {
    const c1 = people.length >= 2 || people.some((p) => EXEC_ROLES.has(p.role));
    const c2 = total >= 100000;
    const c3 = disc === 0;
    checks = `Checks ${[c1, c2, c3].map((ok) => (ok ? "●" : "○")).join("")}`;
  }
  return {
    kind, signal, side, headline,
    explanation: [roles, hold.detail, hist, other].filter(Boolean).join(" · "),
    amount: money(total),
    sub: [hold.text, `${people.length} ${kind === "holder" ? (people.length === 1 ? "holder" : "holders") : (people.length === 1 ? "insider" : "insiders")}`].filter(Boolean).join(" · "),
    dates: span(first, last), filed, is_new: isNew, checks,
  };
}
function stakesOf(own, company) {
  const rows = ((company && company.stakes) || []).map((s) => ({
    form: s.form, kind: s.kind, holder: s.lead || ((s.holders || [])[0] || {}).name || "", pct: s.pct, shares: s.shares,
    event: s.event, day: s.day, exit: Boolean(s.exit), url: secUrl(s.url),
    purpose: s.kind === "13D" && s.purpose ? String(s.purpose).slice(0, 320) + (String(s.purpose).length > 320 ? "…" : "") : "",
  }));
  return { window: own.window || {}, rows };
}
function shortOf(own, company, checked) {
  const date = (own.short_interest || {}).date;
  const s = checked && num(checked.days_to_cover) ? checked : company && company.short;
  return date && s ? { date, short_shares: s.short_shares, change_pct: s.change_pct, days_to_cover: s.days_to_cover, rank: s.rank || null } : null;
}
function volumeOf(volume, symbol) {
  const row = volume && volume.rows && volume.rows[symbol];
  if (!row) return null;
  const fields = volume.fields || VOLUME_FIELDS;
  return { as_of: volume.as_of, ...Object.fromEntries(fields.map((f, i) => [f, row[i]])) };
}
// The price line from ticker-volume.json (252 sessions = 12 months, last 63 = 3 months):
// the stock and QQQ on one date axis, null on a day without a bar.
function priceOf(volume, symbol, sessions = state.period) {
  const chart = volume && volume.chart;
  const fullStock = volume && volume.closes && volume.closes[symbol];
  const fullDays = chart && chart.days;
  if (!Array.isArray(fullDays) || fullDays.length < 2 || !Array.isArray(fullStock) || fullStock.length !== fullDays.length) return null;
  const ok = (v) => num(v) && Number(v) > 0;
  const fullFirst = fullStock.findIndex(ok);
  if (fullFirst < 0) return null;
  const canSwitch = fullDays.length > 64 && fullFirst < fullDays.length - 64;
  const period = canSwitch && sessions !== 63 ? 252 : 63;
  const cut = fullDays.length > period + 1 ? fullDays.length - (period + 1) : 0;
  const days = cut ? fullDays.slice(cut) : fullDays;
  const stock = cut ? fullStock.slice(cut) : fullStock;
  const first = stock.findIndex(ok);
  const last = stock.length - 1 - [...stock].reverse().findIndex(ok);
  if (first < 0 || last <= first) return null;
  const fullQqq = Array.isArray(chart.qqq) && chart.qqq.length === fullDays.length ? chart.qqq : null;
  const qqq = fullQqq ? (cut ? fullQqq.slice(cut) : fullQqq) : null;
  const change = (series) => (series && ok(series[first]) && ok(series[last]) ? series[last] / series[first] - 1 : null);
  const label = period === 252 ? "12 months" : "3 months";
  return { as_of: volume.as_of, period, label, can_switch: canSwitch, days, stock, qqq, first, last,
    first_day: days[first], last_day: days[last], close: stock[last], change: change(stock), qqq_change: change(qqq) };
}
function fundsOf(funds, symbol) {
  const row = funds && funds.rows && funds.rows[symbol];
  if (!funds || !funds.rows) return null;
  const base = { quarter: funds.quarter, previous: funds.previous, deadline: funds.deadline,
    filings_through: funds.filings_through, continuing: (funds.managers || {}).continuing };
  if (!row) return { ...base, linked: false };
  const f = Object.fromEntries((funds.fields || []).map((name, i) => [name, row[i]]));
  const names = funds.manager_names || {};
  const people = (list) => (list || []).map(([cik, before, after, value]) => ({ name: names[cik] || `CIK ${cik}`, before, after, value }));
  return { ...base, linked: true, ...f, top_added: people(f.top_added), top_cut: people(f.top_cut) };
}
// As on Research: an fscore.json for another snapshot date is not shown.
function fscoreOf(data, symbol) {
  const f = data.fscore && data.fscore.companies && data.fscore.companies[symbol];
  return f && data.desk && data.fscore.as_of === data.desk.as_of ? { ...f, as_of: data.fscore.as_of } : null;
}
// "What the price implies". Same freshness rule as quiet facts: inputs from another desk snapshot are not shown.
function impliesOf(data, symbol) {
  const p = data.implies;
  if (!p || p.schema !== "price-implies-1" || !data.desk || p.as_of !== data.desk.as_of ||
      p.desk_run_id !== data.desk.run_id || !data.deskSha256 || p.desk_sha256 !== data.deskSha256) return null;
  const c = p.companies && p.companies[symbol];
  if (!c) return null;
  return { ...c, sectorStats: (p.sectors || {})[c.sector] || null, defaults: p.defaults || {},
    bands: (p.base_rates && p.base_rates.bands) || [], baseWindow: p.base_rates && p.base_rates.window };
}
// Reverse valuation. Value needed in N years = market value × ((1 + return wanted) / (1 + cash returned a year))^N:
// cash paid out counts toward the return, so less value growth is needed. Earnings = value / exit P/E;
// revenue = earnings / net margin; implied growth = (revenue needed / revenue today)^(1/N) − 1.
function impliedPath({ marketCap, revenue, margin, exitPe, cashYield, requiredReturn, years }) {
  if (![marketCap, revenue, margin, exitPe, cashYield, requiredReturn, years].every(num)) return null;
  if (marketCap <= 0 || revenue <= 0 || margin <= 0 || exitPe <= 0 || years <= 0 || cashYield < 0 || requiredReturn <= -1) return null;
  const value = marketCap * Math.pow((1 + requiredReturn) / (1 + cashYield), years);
  const earnings = value / exitPe;
  const needed = earnings / margin;
  return { value, earnings, revenue: needed, growth: Math.pow(needed / revenue, 1 / years) - 1 };
}
// What the price needs from revenue, in words: "grow 12.0% a year" or "fall no more than 5.0% a year".
function needWords(growth) {
  return growth >= 0 ? `grow ${growth > 1 ? "over 100%" : level(growth)} a year` : `fall no more than ${level(-growth)} a year`;
}
// One line when the latest TTM net margin is far from the company's own median (price-implies.json
// margin_5y.far_from_median): a margin at a cyclical peak makes the price look as if it needs
// shrinking revenue. atMedian = impliedPath at the median margin with the reader's other
// assumptions, or null to leave the second sentence out.
function marginCycleText(hist, atMedian) {
  if (!hist || hist.far_from_median !== true) return "";
  const first = `Its net margin for the twelve months to ${longDay(hist.to)} is ${level(hist.latest)}; its median since ${monthYear(hist.from)} is ${level(hist.median)}.`;
  if (!(hist.median > 0)) return `${first} At a median that is zero or a loss, the price cannot be read as revenue growth.`;
  return atMedian ? `${first} At the median, the price needs revenue to ${needWords(atMedian.growth)}.` : first;
}
// Share of companies in the same revenue-size band whose last three years grew at least this fast.
function baseRate(bands, revenue, growth) {
  if (!bands || !bands.length || !num(revenue) || !num(growth)) return null;
  const band = bands.find((b) => revenue <= b.max_revenue) || bands[bands.length - 1];
  const list = band.growth || [];
  if (!list.length) return null;
  let lo = 0, hi = list.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (list[mid] < growth) lo = mid + 1; else hi = mid; }
  return { share: (list.length - lo) / list.length, n: list.length, min: band.min_revenue, max: band.max_revenue };
}
// Starting assumptions: the company's own dated numbers where they exist, the sector's otherwise.
function impliesDefaults(c) {
  const i = c.implies, f = (c.research && c.research.factors) || {}, s = i.sectorStats || {};
  const own = num(f.net_margin) && Number(f.net_margin) > 0 ? Number(f.net_margin) : null;
  const cash = i.cash_returned;
  const effBuybacks = cash
    ? (num(cash.buybacks_net_sbc) ? Number(cash.buybacks_net_sbc) : (num(cash.buybacks) ? Number(cash.buybacks) : 0))
    : 0;
  const paid = cash ? (num(cash.dividends) ? Number(cash.dividends) : 0) + effBuybacks : 0;
  const cap = c.research && Number(c.research.market_cap);
  const pe = c.research && c.research.valuation && c.research.valuation.pe;
  return {
    // The company's own margin only: a borrowed sector margin turns a loss-maker's price into a fake growth rate.
    margin: own,
    exitPe: num(s.pe_median) ? Number(s.pe_median) : num(pe) ? Number(pe) : null,
    peFrom: num(s.pe_median) ? "sector" : "today",
    cashYield: cap > 0 ? Math.min(0.2, Math.max(0, paid / cap)) : 0,
    requiredReturn: num(i.defaults.required_return) ? Number(i.defaults.required_return) : 0.08,
    years: num(i.defaults.years) ? Number(i.defaults.years) : 3,
  };
}
function addYears(iso, n) {
  const d = new Date(`${String(iso).slice(0, 10)}T00:00:00Z`);
  d.setUTCFullYear(d.getUTCFullYear() + n);
  return d.toISOString().slice(0, 10);
}
function quietFactsOf(data, symbol) {
  const q = data.quiet;
  return q && q.schema === "quiet-facts-1" && data.desk && data.desk.run_id &&
    q.as_of === data.desk.as_of && q.desk_run_id === data.desk.run_id &&
    data.deskSha256 && q.desk_sha256 === data.deskSha256
    ? q.companies?.[symbol] || null : null;
}
// Two ratios of figures from the same Research record. Not shown for a loss: a negative multiple reads as cheap.
function valuationOf(research) {
  const f = research.factors || {};
  const income = num(f.ttm_net_income) ? Number(f.ttm_net_income) : null;
  const yieldEv = num(f.operating_earnings_yield_ev) ? Number(f.operating_earnings_yield_ev) : null;
  return {
    pe: num(research.market_cap) && income > 0 ? Number(research.market_cap) / income : null,
    ev_oi: yieldEv > 0 ? 1 / yieldEv : null, oi_ev: yieldEv,
    net_income: income, ev: num(f.enterprise_value) ? Number(f.enterprise_value) : null,
    net_debt: num(f.net_debt) ? Number(f.net_debt) : null,
  };
}
// SEC filing days on the chart's date axis: when the market could know. A filing on a day without a
// session is drawn on the next session; filings after the last close are counted, not drawn.
function filingMarks(c) {
  const p = c.price;
  if (!p) return null;
  const last = p.days[p.days.length - 1];
  const snap = (d) => p.days.find((x) => x >= d) || null;
  const marks = (list) => [...new Set((list || []).map((d) => String(d || "").slice(0, 10))
    .filter((d) => d >= p.days[0] && d <= last).map(snap).filter(Boolean))].sort();
  const filed = (c.insiders && c.insiders.filed_days) || {};
  const form4 = Object.fromEntries(TRADE_KINDS.map(([k]) => [k, marks(filed[k])]).filter(([, days]) => days.length));
  const stakeDays = ((c.stakes && c.stakes.rows) || []).map((r) => r.day);
  const reportDays = [c.research && c.research.revenue_filed, c.research && c.research.quality_filed, c.fscore && c.fscore.filed];
  const later = new Set([...TRADE_KINDS.flatMap(([k]) => filed[k] || []), ...stakeDays]
    .map((d) => String(d || "").slice(0, 10)).filter((d) => d > last)).size;
  return { reports: marks(reportDays), stakes: marks(stakeDays), form4, later };
}
function card(data, query, sessions = state.period) {
  const symbol = norm(query);
  if (!symbol) return null;
  const own = data.own || null;
  const checked = checkedRow(own, symbol);
  const desk = (data.desk && data.desk.companies && data.desk.companies[symbol]) || null;
  const volume = volumeOf(data.volume, symbol);
  const price = priceOf(data.volume, symbol, sessions);
  if (!checked && !desk && !volume && !price) return { symbol, found: false };
  const company = checked ? (own.companies || []).find((c) => c.symbol === checked.symbol) || null : null;
  const calendar = data.earnings || null;
  const research = desk ? { as_of: data.desk.as_of, price: desk.price, price_date: desk.price_date, market_cap: desk.market_cap,
    lists: listsOf(data.desk, symbol), moves: movesOf(data.desk, symbol), factors: desk.factors || {}, analyst: desk.analyst || {},
    revenue_period_end: desk.revenue_period_end, revenue_filed: desk.revenue_filed, quality_filed: desk.quality_filed } : null;
  if (research) research.valuation = valuationOf(research);
  const tape = (typeof TLTape !== "undefined" && TLTape)
    ? TLTape.tape(symbol, {
      factors: desk ? desk.factors : null,
      analystRetrievedAt: desk && desk.analyst && desk.analyst.retrieved_at,
      asOf: data.desk && data.desk.as_of,
    })
    : null;
  return {
    symbol, found: true,
    name: (desk && desk.name) || (checked && checked.name) || (company && company.name) || "",
    industry: (desk && desk.industry) || (company && company.industry) || "",
    eligible: Boolean(desk), filer: checked ? checked.symbol : null, cik: company ? company.cik : null,
    research, tape,
    insights: own ? insightsOf(own, company) : null,
    insiders: own ? insidersOf(own, company) : null,
    stakes: own ? stakesOf(own, company) : null,
    short: own ? shortOf(own, company, checked) : null,
    volume, price,
    funds: fundsOf(data.funds, symbol),
    fscore: fscoreOf(data, symbol),
    quiet: quietFactsOf(data, symbol),
    implies: impliesOf(data, symbol),
    earnings: calendar ? { window: calendar.window || {}, next: (calendar.companies || {})[symbol] || null } : null,
    potential: (desk && desk.potential) || null,
  };
}
function untilText(iso, today) {
  const n = daysBetween(today, iso);
  return n > 1 ? `in ${n} days` : n === 1 ? "tomorrow" : n === 0 ? "today" : "";
}
// The summary strip: one dated line per section that has data, in page order. At most six: short
// interest, which keeps its own box under the chart, is left out first.
function glance(c) {
  const out = [];
  const p = c.price;
  if (p && num(p.change)) {
    const span = p.first_day.slice(0, 4) === p.last_day.slice(0, 4)
      ? `${day(p.first_day)} – ${day(p.last_day)}`
      : `${longDay(p.first_day)} – ${longDay(p.last_day)}`;
    out.push({ key: "price", title: `Price · ${p.label || "3 months"}`, value: pct(p.change), target: "tk-price",
      context: [p.qqq_change !== null ? `QQQ ${pct(p.qqq_change)}` : "", span].filter(Boolean).join(" · ") });
  }
  const r = c.research;
  if (r) {
    const f = r.factors;
    out.push({ key: "business", title: "Business", target: "tk-business",
      value: num(f.revenue_yoy) ? `${pct(f.revenue_yoy)} revenue` : "Revenue n/a",
      context: [r.revenue_period_end ? `year on year, quarter to ${day(r.revenue_period_end)}` : "year on year",
        num(f.operating_margin) ? `${level(f.operating_margin)} operating margin` : "",
        c.fscore && c.fscore.scored ? `F-Score ${c.fscore.passed}/9${c.fscore.computed < 9 ? "*" : ""}` : ""].filter(Boolean).join(" · ") });
    const up = num(f.up_last_30_days) ? Number(f.up_last_30_days) : null;
    const down = num(f.down_last_30_days) ? Number(f.down_last_30_days) : null;
    if (up !== null || down !== null) {
      out.push({ key: "expectations", title: r.analyst.retrieved_at ? `EPS estimates · ${day(r.analyst.retrieved_at)}` : "EPS estimates",
        target: "tk-business", value: `${up ?? 0} up · ${down ?? 0} down`,
        context: ["changes in 30 days, current fiscal year", num(f.analyst_total) && num(f.strong_buy_count)
          ? `${f.strong_buy_count} of ${f.analyst_total} ratings strong buy` : ""].filter(Boolean).join(" · ") });
    }
    const v = r.valuation;
    out.push({ key: "valuation", title: `Valuation · ${day(r.price_date)}`, target: "tk-business",
      value: v.pe !== null ? `${times(v.pe)} earnings` : v.net_income !== null && v.net_income <= 0 ? "Net loss" : "P/E n/a",
      context: [v.ev_oi !== null ? `${times(v.ev_oi)} EV / operating income` : v.oi_ev !== null ? "operating loss" : "",
        v.net_debt === null ? "" : v.net_debt >= 0 ? `net debt ${money(v.net_debt)}` : `net cash ${money(-v.net_debt)}`].filter(Boolean).join(" · ") });
  }
  const i = c.insiders;
  if (i) {
    const t = i.totals;
    const bought = sum([t.buy, t.buy_plan, t.buy_private]);
    const sold = sum([t.sell_no_plan, t.sell_plan, t.sell_tax, t.sell_private]);
    out.push({ key: "insiders", title: `Insiders · ${i.window.sessions || 21} sessions`, target: "tk-owners",
      value: bought && sold ? `Bought ${money(bought)} · sold ${money(sold)}` : sold ? `Sold ${money(sold)}` : bought ? `Bought ${money(bought)}`
        : i.people.length ? "Transfers only" : "No buys or sales",
      context: i.people.length ? Object.keys(MONEY_LABEL).filter((k) => t[k]).map((k) => `${MONEY_SHORT[k]} ${money(t[k])}`).join(" · ")
        : `Form 4, filed ${day(i.window.since)} – ${day(i.window.until)}` });
  }
  const f = c.funds;
  if (f && f.linked && num(f.holders_now)) {
    const diff = num(f.holders_prev) ? Number(f.holders_now) - Number(f.holders_prev) : null;
    out.push({ key: "funds", title: `Funds (13F) · ${day(f.quarter)}`, target: "tk-owners",
      value: `${whole(f.holders_now)} managers`,
      context: [diff !== null ? `${diff > 0 ? "+" : diff < 0 ? "−" : "±"}${whole(Math.abs(diff))} since ${day(f.previous)}` : "",
        num(f.shares_prev) && f.shares_prev > 0 ? `shares held ${pct(f.shares_now / f.shares_prev - 1)}` : ""].filter(Boolean).join(" · ") });
  }
  const s = c.short;
  if (s) {
    out.push({ key: "short", title: `Short interest · ${day(s.date)}`, target: "tk-price",
      value: num(s.days_to_cover) ? `${Number(s.days_to_cover).toFixed(1)} days to cover` : `${count(s.short_shares)} short`,
      context: [`${count(s.short_shares)} shares short`, num(s.change_pct) ? `${pct(s.change_pct / 100)} since the previous report` : ""].filter(Boolean).join(" · ") });
  }
  return out.length > 6 ? out.filter((item) => item.key !== "short") : out;
}

// ---------- rendering ----------
const SVG = "http://www.w3.org/2000/svg";
function svg(tag, attrs, parent, text) {
  const node = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs || {})) node.setAttribute(k, v);
  if (text !== undefined) node.textContent = text;
  if (parent) parent.append(node);
  return node;
}
function section(title, when, ...children) {
  const box = el("section", "tk-box");
  const head = el("div", "tk-head");
  head.append(el("h3", "", title));
  if (when) head.append(el("small", "", when));
  box.append(head, ...children.filter(Boolean));
  return box;
}
function facts(rows) {
  const dl = el("dl", "tk-facts");
  for (const [label, value, note] of rows) {
    const dd = el("dd", "", value);
    if (note) dd.append(el("small", "", note));
    dl.append(el("dt", "", label), dd);
  }
  return dl;
}
const note = (text) => el("p", "tk-note", text);
const commentary = (text) => { const p = note(text); if (p.setAttribute) p.setAttribute("data-note", ""); return p; };
function link(text, href, external) {
  const a = el("a", "tk-link", text);
  a.href = href;
  if (external) { a.target = "_blank"; a.rel = "noopener noreferrer"; }
  return a;
}
function missing(file) {
  return state.missing.includes(file) ? note(`${file} could not be loaded.`) : null;
}
function band(id, title, when, className, ...columns) {
  const head = el("div", "tk-band-head");
  head.id = id;
  head.append(el("h2", "", title));
  if (when) head.append(el("small", "", when));
  const grid = el("div", `tk-band ${className}`);
  grid.append(...columns.filter(Boolean));
  return [head, grid];
}
// Detail that stays one click away; the summary line says what is inside.
function more(summary, ...children) {
  const box = el("details", "tk-more");
  box.append(el("summary", "", summary), ...children.filter(Boolean));
  return box;
}
function stack(...boxes) {
  const list = boxes.filter(Boolean);
  if (!list.length) return null;
  const s = el("div", "tk-stack");
  s.append(...list);
  return s;
}
// A bar with a reference mark: `value` and `mark` on a 0..`max` scale.
function meter(value, max, mark, cls) {
  const m = el("div", `tk-meter${cls ? ` ${cls}` : ""}`);
  const fill = el("i");
  fill.style.width = `${Math.max(0, Math.min(1, Number(value) / max)) * 100}%`;
  m.append(fill);
  if (mark !== null && mark !== undefined) {
    const ref = el("span", "tk-ref");
    ref.style.left = `${(mark / max) * 100}%`;
    m.append(ref);
  }
  return m;
}
function sparkline(p) {
  const W = 120, H = 34, P = 3;
  const s = svg("svg", { class: "tk-spark", viewBox: `0 0 ${W} ${H}`, "aria-hidden": "true" });
  const known = p.stock.filter((v) => num(v) && v > 0);
  const lo = Math.min(...known), hi = Math.max(...known);
  const x = (i) => P + (i / (p.stock.length - 1)) * (W - 2 * P);
  const y = (v) => P + (1 - (v - lo) / (hi - lo || 1)) * (H - 2 * P);
  let d = "";
  p.stock.forEach((v, i) => { if (num(v) && v > 0) d += `${d && num(p.stock[i - 1]) ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`; });
  svg("path", { d, class: "tk-ln stock", "stroke-width": 1.5 }, s);
  svg("circle", { cx: x(p.last), cy: y(p.stock[p.last]), r: 3, class: "tk-dot stock" }, s);
  return s;
}

// The address a recipient can open. A local preview still links to the public page.
function cardLink(symbol, coarse) {
  return { url: `https://temper-lab.com/ticker.html?t=${encodeURIComponent(symbol)}`, share: Boolean(coarse) };
}
function reportText(cardOrSymbol) {
  const c = typeof cardOrSymbol === "string" ? { symbol: cardOrSymbol } : cardOrSymbol || {};
  const url = cardLink(c.symbol || "", false).url;
  const close = c.research && num(c.research.price)
    ? `$${Number(c.research.price).toFixed(2)} (${longDay(c.research.price_date)} close)`
    : c.price && num(c.price.close) ? `$${Number(c.price.close).toFixed(2)} (${longDay(c.price.last_day)} close)` : "";
  const head = [`${c.symbol || ""}${c.name ? ` — ${c.name}` : ""}`, close].filter(Boolean).join(" · ");
  const meta = [
    c.industry,
    c.research && num(c.research.market_cap) ? `market value ${money(c.research.market_cap)}` : "",
    ...((c.research && c.research.moves) || []).map((m) => (m.note ? `${m.label} (${m.note})` : m.label)),
    c.earnings && c.earnings.next ? `Next results ${longDay(c.earnings.next.date)}${c.earnings.next.timing ? ` (${c.earnings.next.timing})` : ""}` : "",
  ].filter(Boolean).join(" · ");
  const lines = [head, meta];
  if (c.tape) {
    lines.push(`Revision: ${c.tape.revision.label}${c.tape.revision.detail ? ` (${c.tape.revision.detail})` : ""}`);
  }
  lines.push(...glance(c).map((g) => `${g.title}: ${g.value}${g.context ? ` (${g.context})` : ""}`));
  if (c.insights) {
    lines.push(`Insights: ${c.insights.is_new ? "NEW · " : ""}${c.insights.signal} — ${c.insights.headline}${c.insights.explanation ? ` (${c.insights.explanation})` : ""}`);
  }
  if (c.insiders && c.insiders.headline) lines.push(`Insiders: ${c.insiders.headline}`);
  lines.push(`Temper Lab · facts with their dates, not a buy or sell call · ${url}`);
  return lines.filter(Boolean).join("\n");
}
function drawReport(canvas, c) {
  const ctx = canvas && typeof canvas.getContext === "function" ? canvas.getContext("2d") : null;
  if (!ctx) return false;
  const W = 920, H = 720, S = 2;
  canvas.width = W * S;
  canvas.height = H * S;
  ctx.scale(S, S);
  const font = (weight, size) => `${weight} ${size}px "Inter", -apple-system, BlinkMacSystemFont, "Helvetica Neue", Arial, sans-serif`;
  const rrect = (x, y, w, h, r, fill, stroke) => {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = 1; ctx.stroke(); }
  };
  const clipText = (str, maxW) => {
    const s = String(str || "");
    if (!maxW || ctx.measureText(s).width <= maxW) return s;
    let out = s;
    while (out.length > 1 && ctx.measureText(`${out}…`).width > maxW) out = out.slice(0, -1);
    return `${out}…`;
  };
  const txt = (str, x, y, f, color, align = "left", maxW = 0) => {
    ctx.font = f;
    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.fillText(maxW ? clipText(str, maxW) : String(str || ""), x, y);
  };
  const wrapLines = (str, f, maxW, maxLines) => {
    ctx.font = f;
    const words = String(str || "").split(/\s+/).filter(Boolean);
    const out = [];
    let cur = "";
    for (let i = 0; i < words.length; i++) {
      const w = words[i];
      const next = cur ? `${cur} ${w}` : w;
      if (ctx.measureText(next).width <= maxW || !cur) {
        cur = next;
      } else if (out.length + 1 >= maxLines) {
        out.push(clipText(`${cur} ${words.slice(i).join(" ")}`, maxW));
        return out;
      } else {
        out.push(cur);
        cur = w;
      }
    }
    if (cur) out.push(clipText(cur, maxW));
    return out;
  };
  const hline = (x1, x2, y, color = "#eef1ee", dashed = false) => {
    ctx.beginPath();
    ctx.setLineDash(dashed ? [4, 3] : []);
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    ctx.moveTo(x1, y);
    ctx.lineTo(x2, y);
    ctx.stroke();
    ctx.setLineDash([]);
  };

  ctx.fillStyle = "#f6f7f4";
  ctx.fillRect(0, 0, W, H);

  // Header: brand, symbol, company, close price, and chips.
  rrect(28, 20, 22, 22, 5, "#2d4c38");
  txt("t", 39, 36, font(700, 14), "#f0e6bf", "center");
  txt("temper lab · ticker report", 58, 35, font(600, 12), "#5d7263");
  const snapDate = (c.research && c.research.as_of) || (c.price && c.price.as_of) || "";
  if (snapDate) txt(`Snapshot ${longDay(snapDate)}`, 892, 35, font(500, 11.5), "#7b8c81", "right");

  txt(c.symbol || "", 28, 66, font(700, 26), "#27332e");
  const symW = ctx.measureText(c.symbol || "").width;
  if (c.name) txt(c.name, 28 + symW + 10, 65, font(500, 15), "#5d7263", "left", 560 - symW);
  const sub = [c.industry, c.research && num(c.research.market_cap) ? `market value ${money(c.research.market_cap)}` : ""].filter(Boolean).join(" · ");
  txt(sub || "US stock", 28, 84, font(500, 12), "#3d5346", "left", 620);

  const closeVal = c.research && num(c.research.price) ? c.research.price : c.price && num(c.price.close) ? c.price.close : null;
  const closeDay = (c.research && c.research.price_date) || (c.price && c.price.last_day) || "";
  if (closeVal !== null) {
    txt(`$${Number(closeVal).toFixed(2)}`, 892, 66, font(700, 25), "#27332e", "right");
    if (closeDay) txt(`${longDay(closeDay)} close`, 892, 84, font(500, 11.5), "#5d7263", "right");
  }

  const chips = [];
  if (c.earnings && c.earnings.next) {
    chips.push({ text: [`Next results ${longDay(c.earnings.next.date)}`, c.earnings.next.timing].filter(Boolean).join(" · "),
      bg: "#fff8ec", bd: "#ecd3a8", fg: "#7a4a06" });
  } else if (c.eligible && c.earnings && c.earnings.window && c.earnings.window.to) {
    chips.push({ text: `No results date to ${longDay(c.earnings.window.to)}`, bg: "#ffffff", bd: "#dbe3de", fg: "#5d7263" });
  }
  for (const m of (c.research && c.research.moves) || []) {
    chips.push({ text: m.note ? `${m.label} · ${m.note}` : m.label, bg: "#eef5ed", bd: "#d0dfd2", fg: "#245e42" });
  }
  if (c.insights) {
    const ins = c.insights;
    const style = ins.side === "buy" ? { bg: "#eef5ed", bd: "#b8d4be", fg: "#1e6547" }
      : ins.side === "sell" ? { bg: "#fbf3e6", bd: "#ecd3a8", fg: "#7a4a06" }
      : { bg: "#f1f3f1", bd: "#dbe3de", fg: "#4c5d53" };
    chips.push({ text: `${ins.is_new ? "NEW · " : ""}${ins.signal}${ins.amount ? ` · ${ins.amount}` : ""}${ins.filed ? ` (${day(ins.filed)})` : ""}`, ...style });
  }
  let cx = 28;
  for (const ch of chips.slice(0, 6)) {
    ctx.font = font(600, 11);
    const label = clipText(ch.text, 270);
    const pw = Math.ceil(ctx.measureText(label).width) + 18;
    if (cx + pw > 892) break;
    rrect(cx, 94, pw, 22, 6, ch.bg, ch.bd);
    txt(label, cx + 9, 109, font(600, 11), ch.fg);
    cx += pw + 6;
  }

  // Summary strip (glance).
  const items = glance(c);
  const gy = 126, gh = 104;
  rrect(28, gy, 864, gh, 10, "#ffffff", "#dbe3de");
  if (items.length) {
    const cols = items.length <= 3 ? items.length : 3;
    const rows = items.length <= 3 ? 1 : 2;
    const cw = 864 / cols, ch = gh / rows;
    items.slice(0, 6).forEach((item, idx) => {
      const col = idx % cols, row = Math.floor(idx / cols);
      const x = 28 + col * cw, y = gy + row * ch;
      if (col > 0) { ctx.beginPath(); ctx.strokeStyle = "#eef1ee"; ctx.moveTo(x, y + 6); ctx.lineTo(x, y + ch - 6); ctx.stroke(); }
      if (row > 0) hline(x + 8, x + cw - 8, y, "#eef1ee");
      txt(String(item.title || "").toUpperCase(), x + 12, y + 16, font(600, 9.5), "#7b8c81", "left", cw - 24);
      txt(item.value || "n/a", x + 12, y + 34, font(700, 15.5), "#27332e", "left", cw - 24);
      txt(item.context || "", x + 12, y + 47, font(400, 10.5), "#5d7263", "left", cw - 24);
    });
  } else {
    txt("No summary figures available for this ticker.", 44, gy + 56, font(400, 12), "#5d7263");
  }

  // Left column: Price vs QQQ chart (with SEC filing tracks) + Volume & Short interest.
  const by = 242, bh = 310, lx = 28, lw = 516;
  rrect(lx, by, lw, bh, 10, "#ffffff", "#dbe3de");
  const p = c.price;
  txt(`Price vs QQQ${p ? `, ${p.label || "3 months"}` : ""}`, lx + 14, by + 20, font(700, 13.5), "#27332e");
  if (p) {
    txt(`daily closes, ${longDay(p.first_day)} – ${longDay(p.last_day)}`, lx + lw - 14, by + 20, font(400, 10.5), "#7b8c81", "right");
    const marks = filingMarks(c);
    const trackRows = [
      ...(marks.reports.length ? [["Report", "k-report", marks.reports]] : []),
      ...(marks.stakes.length ? [["13D/G", "k-stake", marks.stakes]] : []),
      ...TRADE_KINDS.filter(([k]) => marks.form4[k]).map(([k, , cls, rowLabel]) => [rowLabel, cls, marks.form4[k]]),
    ];
    const paidParts = c.insiders ? PAID_LABEL.filter(([k]) => c.insiders.paid && c.insiders.paid[k] && num(c.insiders.paid[k].avg)).map(([k, label]) => {
      const pp = c.insiders.paid[k];
      return `${MONEY_SHORT[k] || label} $${Number(pp.avg).toFixed(2)}${pp.low !== pp.high ? ` ($${Number(pp.low).toFixed(2)}–$${Number(pp.high).toFixed(2)})` : ""}`;
    }) : [];
    const paidLine = paidParts.length ? `Avg insider price: ${paidParts.join(" · ")}` : "";

    // Legend row under chart header.
    let kx = lx + 14;
    const ky = by + 35;
    hline(kx, kx + 10, ky - 3, "#27332e", false);
    txt(c.symbol || "", kx + 14, ky, font(500, 9.5), "#3d5346");
    kx += 18 + Math.ceil(ctx.measureText(c.symbol || "").width) + 8;
    hline(kx, kx + 10, ky - 3, "#9fb0a5", true);
    txt("QQQ", kx + 14, ky, font(500, 9.5), "#5d7263");
    kx += 46;
    for (const [label, cls] of trackRows) {
      rrect(kx, ky - 6.5, 7, 7, 2, KIND_COLOR[cls] || "#5d7263");
      txt(label, kx + 10, ky, font(500, 9.5), "#5d7263");
      kx += 14 + Math.ceil(ctx.measureText(label).width) + 8;
    }

    const cl = lx + 48, cr = lx + lw - 86, ct = by + 48;
    const cb = by + Math.min(272, 288 - trackRows.length * 14 - (paidLine ? 20 : 0));
    const n = p.days.length;
    const rebase = (series, i0) => (series ? series.map((v, k) => (k >= i0 && num(v) && v > 0 && num(series[i0]) ? v / series[i0] - 1 : null)) : null);
    const a = rebase(p.stock, p.first);
    const q = rebase(p.qqq, p.first);
    const all = [...a, ...(q || [])].filter((v) => v !== null);
    const range = Math.max(...all, 0) - Math.min(...all, 0);
    const step = [0.02, 0.05, 0.1, 0.2, 0.25, 0.5, 1, 2, 5, 10].find((s) => range / s <= 5) || 20;
    const lo = Math.min(0, Math.floor(Math.min(...all) / step) * step);
    const hi = Math.max(0, Math.ceil(Math.max(...all) / step) * step);
    const px = (i) => cl + (i / (n - 1)) * (cr - cl);
    const py = (v) => ct + (1 - (v - lo) / (hi - lo || 1)) * (cb - ct);
    for (let t = Math.ceil(lo / step - 1e-9) * step; t <= hi + 1e-9; t += step) {
      const v = Math.abs(t) < 1e-9 ? 0 : t;
      hline(cl, cr, py(v), v === 0 ? "#dbe3de" : "#eef1ee");
      txt(v === 0 ? "0%" : pct(v, 0), cl - 6, py(v) + 3.5, font(400, 9.5), "#7b8c81", "right");
    }
    for (const d of marks.reports) {
      const at = p.days.indexOf(d);
      if (at < 0) continue;
      ctx.beginPath();
      ctx.setLineDash([2, 3]);
      ctx.strokeStyle = "#c5d0c9";
      ctx.lineWidth = 1;
      ctx.moveTo(px(at), ct);
      ctx.lineTo(px(at), cb);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    let start = null;
    ctx.fillStyle = "rgba(39, 51, 46, 0.055)";
    a.forEach((v, k) => {
      if (v !== null) {
        if (start === null) { ctx.beginPath(); ctx.moveTo(px(k), py(v)); start = k; }
        else ctx.lineTo(px(k), py(v));
        if (a[k + 1] === null || k === a.length - 1) {
          ctx.lineTo(px(k), py(0));
          ctx.lineTo(px(start), py(0));
          ctx.closePath();
          ctx.fill();
          start = null;
        }
      }
    });
    const strokeSeries = (vals, color, width, dash) => {
      ctx.beginPath();
      ctx.setLineDash(dash);
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      vals.forEach((v, k) => {
        if (v === null) return;
        if (k === 0 || vals[k - 1] === null) ctx.moveTo(px(k), py(v));
        else ctx.lineTo(px(k), py(v));
      });
      ctx.stroke();
      ctx.setLineDash([]);
    };
    if (q) strokeSeries(q, "#9fb0a5", 1.5, [4, 3]);
    strokeSeries(a, "#27332e", 2, []);
    let ya = py(a[p.last]);
    let yq = q && q[p.last] !== null ? py(q[p.last]) : null;
    if (yq !== null && Math.abs(ya - yq) < 12) { const m = (ya + yq) / 2; [ya, yq] = ya <= yq ? [m - 6, m + 6] : [m + 6, m - 6]; }
    if (yq !== null) {
      ctx.beginPath(); ctx.arc(px(p.last), py(q[p.last]), 3, 0, Math.PI * 2); ctx.fillStyle = "#9fb0a5"; ctx.fill();
      txt(`QQQ ${pct(q[p.last])}`, cr + 6, yq + 3.5, font(500, 9.5), "#7b8c81", "left", 78);
    }
    ctx.beginPath(); ctx.arc(px(p.last), py(a[p.last]), 3.5, 0, Math.PI * 2); ctx.fillStyle = "#27332e"; ctx.fill();
    txt(`${c.symbol} ${pct(a[p.last])}`, cr + 6, ya + 3.5, font(700, 9.5), "#27332e", "left", 78);
    txt(day(p.first_day), cl, cb + 13, font(400, 9.5), "#7b8c81", "left");
    const edge = Math.max(5, Math.ceil(n * 0.08));
    p.days.forEach((d, k) => {
      if (k > edge && k < n - edge && d.slice(5, 7) !== p.days[k - 1].slice(5, 7)) {
        txt(MONTHS[Number(d.slice(5, 7)) - 1], px(k), cb + 13, font(400, 9.5), "#7b8c81", "center");
      }
    });
    txt(day(p.last_day), cr, cb + 13, font(400, 9.5), "#7b8c81", "right");
    trackRows.forEach(([label, cls, list], idx) => {
      const ty = cb + 26 + idx * 14;
      txt(label, cl - 6, ty + 3, font(500, 9), "#5d7263", "right");
      hline(cl, cr, ty, "#eef1ee");
      for (const d of list) {
        const at = p.days.indexOf(d);
        if (at >= 0) rrect(px(at) - 2.25, ty - 4.5, 4.5, 9, 2, KIND_COLOR[cls] || "#5d7263");
      }
    });
    if (paidLine) {
      hline(lx + 14, lx + lw - 14, by + bh - 22, "#eef1ee");
      txt(paidLine, lx + 14, by + bh - 8, font(400, 9.5), "#5d7263", "left", lw - 28);
    }
  } else {
    txt("No reliable price line for this ticker this week.", lx + 14, by + 56, font(400, 11.5), "#5d7263");
  }

  // Volume & Short interest boxes below chart.
  const vy = 562, vh = 122, vw = 252;
  rrect(lx, vy, vw, vh, 10, "#ffffff", "#dbe3de");
  txt("Volume", lx + 14, vy + 20, font(700, 13), "#27332e");
  const v = c.volume;
  if (v) {
    txt(`normal ${count(v.normal_volume)}/d`, lx + vw - 14, vy + 20, font(400, 10), "#7b8c81", "right");
    txt("5 sessions", lx + 14, vy + 46, font(500, 11), "#5d7263");
    txt(`${num(v.volume_x_5) ? `${Number(v.volume_x_5).toFixed(2)}×` : "n/a"} · ${pct(v.return_5)}`, lx + vw - 14, vy + 46, font(600, 11), "#27332e", "right");
    txt(`${share(v.up_share_5)} volume on up days`, lx + 14, vy + 61, font(400, 10), "#7b8c81");
    txt("21 sessions", lx + 14, vy + 86, font(500, 11), "#5d7263");
    txt(`${num(v.volume_x_21) ? `${Number(v.volume_x_21).toFixed(2)}×` : "n/a"} · ${pct(v.return_21)}`, lx + vw - 14, vy + 86, font(600, 11), "#27332e", "right");
    txt(`${share(v.up_share_21)} volume on up days`, lx + 14, vy + 101, font(400, 10), "#7b8c81");
  } else {
    txt("No full 84-session volume history.", lx + 14, vy + 48, font(400, 11), "#5d7263");
  }

  const sx = lx + vw + 12;
  rrect(sx, vy, vw, vh, 10, "#ffffff", "#dbe3de");
  txt("Short interest", sx + 14, vy + 20, font(700, 13), "#27332e");
  const s = c.short;
  if (s) {
    txt(`FINRA ${day(s.date)}`, sx + vw - 14, vy + 20, font(400, 10), "#7b8c81", "right");
    txt("Days to cover", sx + 14, vy + 46, font(500, 11), "#5d7263");
    txt(num(s.days_to_cover) ? `${Number(s.days_to_cover).toFixed(1)} days` : "n/a", sx + vw - 14, vy + 46, font(700, 11.5), "#27332e", "right");
    txt("Shares short", sx + 14, vy + 72, font(500, 11), "#5d7263");
    txt(`${count(s.short_shares)}${num(s.change_pct) ? ` (${pct(s.change_pct / 100)})` : ""}`, sx + vw - 14, vy + 72, font(600, 11), "#27332e", "right");
    if (s.rank) {
      txt("vs peers", sx + 14, vy + 98, font(500, 11), "#5d7263");
      txt(`${s.rank} shorted`, sx + vw - 14, vy + 98, font(600, 11), "#27332e", "right");
    }
  } else {
    txt("No FINRA figure for this ticker.", sx + 14, vy + 48, font(400, 11), "#5d7263");
  }

  // Right column: The business & analysts + Who owns and trades it.
  const rx = 556, rw = 336;
  rrect(rx, by, rw, 224, 10, "#ffffff", "#dbe3de");
  txt("The business & analysts", rx + 14, by + 20, font(700, 13.5), "#27332e");
  if (c.research) {
    const r = c.research, f = r.factors || {}, val = r.valuation || {};
    const fs = c.fscore && c.fscore.scored ? `${c.fscore.passed}/9${c.fscore.computed < 9 ? "*" : ""}` : "n/a";
    const up = num(f.up_last_30_days) ? Number(f.up_last_30_days) : null;
    const down = num(f.down_last_30_days) ? Number(f.down_last_30_days) : null;
    const rows = [
      ["Revenue YoY", `${pct(f.revenue_yoy)}${num(f.acceleration) ? ` (${points(f.acceleration)})` : ""}`],
      ["Operating / net margin", `${level(f.operating_margin)} / ${level(f.net_margin)}`],
      ["ROE · Cash conv.", `${level(f.roe)} · ${num(f.cash_conversion) ? `${Number(f.cash_conversion).toFixed(2)}×` : "n/a"}`],
      ["P/E · EV / OI", `${val.pe !== null ? times(val.pe) : val.net_income !== null && val.net_income <= 0 ? "loss" : "n/a"} · ${val.ev_oi !== null ? times(val.ev_oi) : val.oi_ev !== null ? "loss" : "n/a"}`],
      ["Liabilities / assets", level(f.leverage)],
      ["Trend 63d · 252d", `${pct(f.momentum_63)} · ${pct(f.momentum_252)}`],
      ["F-Score · Strong buy", `${fs} · ${num(f.analyst_total) ? `${f.strong_buy_count ?? "n/a"}/${f.analyst_total}` : "n/a"}`],
      ["EPS 30d · Targets", `${up !== null || down !== null ? `${up ?? 0}↑ ${down ?? 0}↓` : "n/a"}${num(f.target_low) && num(f.target_high) ? ` · ${dollars(f.target_low)}–${dollars(f.target_high)}` : ""}`],
    ];
    rows.forEach(([k, vStr], idx) => {
      const ry = by + 42 + idx * 22.5;
      if (idx > 0) hline(rx + 14, rx + rw - 14, ry - 14, "#eef1ee");
      txt(k, rx + 14, ry, font(400, 11), "#5d7263");
      txt(vStr, rx + rw - 14, ry, font(600, 11), "#27332e", "right", 190);
    });
  } else {
    txt("Outside the Research universe", rx + 14, by + 50, font(600, 11.5), "#3d5346");
    txt("Not one of this week's liquid stocks ($1B+ cap,", rx + 14, by + 70, font(400, 11), "#5d7263");
    txt("$10M+ daily trading, price ≥ $5).", rx + 14, by + 86, font(400, 11), "#5d7263");
  }

  const oy = 476, oh = 208;
  rrect(rx, oy, rw, oh, 10, "#ffffff", "#dbe3de");
  txt("Who owns and trades it", rx + 14, oy + 20, font(700, 13.5), "#27332e");
  const ins = c.insiders;
  if (c.insights) {
    const sig = c.insights;
    if (sig.filed) {
      const filedStr = `filed ${day(sig.filed)}`;
      const rxRight = sig.is_new ? rx + rw - 48 : rx + rw - 14;
      txt(filedStr, rxRight, oy + 20, font(400, 10), "#7b8c81", "right");
      if (sig.is_new) {
        rrect(rx + rw - 44, oy + 9, 30, 14, 7, "#27332e");
        txt("NEW", rx + rw - 29, oy + 19, font(700, 8.5), "#ffffff", "center");
      }
    }
    const sigColor = sig.side === "buy" ? "#1e6547" : sig.side === "sell" ? "#9a5b0c" : "#5d7263";
    ctx.beginPath(); ctx.arc(rx + 18, oy + 36.5, 3.5, 0, Math.PI * 2); ctx.fillStyle = sigColor; ctx.fill();
    txt(`${sig.signal}${sig.amount ? ` · ${sig.amount}` : ""}`, rx + 26, oy + 40, font(700, 11.5), sigColor, "left", 160);
    if (sig.sub) txt(sig.sub, rx + rw - 14, oy + 40, font(500, 10), "#5d7263", "right", 155);
    txt(sig.headline || "", rx + 14, oy + 57, font(600, 11), "#27332e", "left", rw - 28);
    const why = [sig.explanation, sig.checks].filter(Boolean).join(" · ");
    const expLines = wrapLines(why, font(400, 10), rw - 28, 2);
    expLines.forEach((ln, idx) => txt(ln, rx + 14, oy + 72 + idx * 13, font(400, 10), "#5d7263"));
  } else {
    txt("Insiders (Form 4)", rx + 14, oy + 44, font(600, 10.5), "#7b8c81");
    txt(ins && ins.headline ? ins.headline : "No open-market buys or sales in window", rx + 14, oy + 62, font(500, 11), "#27332e", "left", rw - 28);
  }
  hline(rx + 14, rx + rw - 14, oy + 96, "#eef1ee");
  const stakes = (c.stakes && c.stakes.rows) || [];
  txt("5%+ holders (13D/13G)", rx + 14, oy + 112, font(600, 10.5), "#7b8c81");
  txt(stakes.length ? `${stakes[0].holder} · ${stakes[0].form} · ${num(stakes[0].pct) ? `${Number(stakes[0].pct).toFixed(1)}%` : "n/a"}` : "None filed in window",
    rx + 14, oy + 128, font(500, 11), "#27332e", "left", rw - 28);
  hline(rx + 14, rx + rw - 14, oy + 140, "#eef1ee");
  const fd = c.funds;
  txt(`Funds (13F${fd && fd.quarter ? ` · ${day(fd.quarter)}` : ""})`, rx + 14, oy + 156, font(600, 10.5), "#7b8c81");
  const fdLine = fd && fd.linked && num(fd.holders_now)
    ? `${whole(fd.holders_now)} managers${num(fd.new) ? ` · +${whole(fd.new)} new, +${whole(fd.added)} added, −${whole(fd.cut)} cut, −${whole(fd.exited)} out` : ""}`
    : "Not linked in this quarter's 13F";
  txt(fdLine, rx + 14, oy + 172, font(500, 11), "#27332e", "left", rw - 28);
  if (fd && fd.linked && num(fd.shares_now)) {
    const chg = num(fd.shares_prev) && fd.shares_prev > 0 ? ` (${pct(fd.shares_now / fd.shares_prev - 1)} vs ${day(fd.previous)})` : "";
    txt(`Shares held: ${count(fd.shares_now)}${chg}${num(fd.value_now) ? ` · ${money(fd.value_now)}` : ""}`, rx + 14, oy + 188, font(400, 10), "#5d7263", "left", rw - 28);
  }

  // Footer.
  txt("Facts with their dates, not a buy or sell call.", 28, 704, font(400, 11), "#5d7263");
  txt(`temper-lab.com/ticker.html?t=${encodeURIComponent(c.symbol || "")}`, 892, 704, font(600, 11), "#1e6547", "right");
  return true;
}
function reportPng(cardOrSymbol) {
  const c = typeof cardOrSymbol === "string" ? { symbol: cardOrSymbol } : cardOrSymbol || {};
  return new Promise((resolve, reject) => {
    const canvas = document.createElement("canvas");
    if (!drawReport(canvas, c) || typeof canvas.toBlob !== "function") {
      reject(new Error("report image unavailable"));
      return;
    }
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("png encoding failed"))), "image/png");
  });
}
function copyText(text) {
  const fallback = () => {
    const field = document.createElement("textarea");
    field.value = text;
    field.setAttribute("readonly", "");
    field.style.position = "fixed";
    field.style.left = "-9999px";
    document.body.append(field);
    field.select();
    const ok = document.execCommand("copy");
    field.remove();
    return ok ? Promise.resolve() : Promise.reject(new Error("copy failed"));
  };
  if (navigator.clipboard && window.isSecureContext && navigator.clipboard.writeText) {
    return navigator.clipboard.writeText(text).catch(fallback);
  }
  return fallback();
}
function copyCard(cardOrSymbol) {
  const c = typeof cardOrSymbol === "string" ? { symbol: cardOrSymbol } : cardOrSymbol || {};
  const text = reportText(c);
  if (navigator.clipboard && window.isSecureContext && navigator.clipboard.write && typeof ClipboardItem === "function") {
    const canvas = document.createElement("canvas");
    if (drawReport(canvas, c) && typeof canvas.toBlob === "function") {
      const png = new Promise((resolve, reject) => {
        canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("png encoding failed"))), "image/png");
      });
      const writeBlob = () => png.then((blob) => navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]));
      try {
        // Call clipboard.write synchronously in the click gesture (required by Safari) with image/png only
        // so Cmd+V into Telegram, Slack, iMessage, Cursor, or Notes pastes the image card rather than plain text.
        return navigator.clipboard.write([new ClipboardItem({ "image/png": png })]).catch(writeBlob).catch(() => copyText(text));
      } catch {
        return writeBlob().catch(() => copyText(text));
      }
    }
  }
  return copyText(text);
}
// Phone: the system share sheet (with the PNG report when supported). A computer copies the report image + text.
function sendCard(cardOrSymbol, coarse) {
  const c = typeof cardOrSymbol === "string" ? { symbol: cardOrSymbol } : cardOrSymbol || {};
  const link = cardLink(c.symbol, coarse);
  const text = reportText(c);
  if (link.share && navigator.share) {
    return reportPng(c).then((blob) => {
      const file = typeof File === "function" && blob ? new File([blob], `${c.symbol}-temper-lab.png`, { type: "image/png" }) : null;
      const payload = file && (!navigator.canShare || navigator.canShare({ files: [file] }))
        ? { title: `${c.symbol} — Temper Lab`, text, url: link.url, files: [file] }
        : { title: `${c.symbol} — Temper Lab`, text, url: link.url };
      return navigator.share(payload);
    }, () => navigator.share({ title: `${c.symbol} — Temper Lab`, text, url: link.url })).then(() => "shared").catch((error) => {
      if (error && error.name === "AbortError") return "dismissed";
      return copyCard(c).then(() => "copied");
    });
  }
  return copyCard(c).then(() => "copied");
}
function shareButton(c) {
  const button = el("button", "tk-link", "Copy report");
  button.type = "button";
  button.addEventListener("click", () => {
    const coarse = window.matchMedia ? window.matchMedia("(pointer: coarse)").matches : false;
    sendCard(c, coarse).then((result) => {
      if (result !== "copied") return;
      button.textContent = "Report copied";
      setTimeout(() => { button.textContent = "Copy report"; }, 2000);
    }).catch(() => {
      button.textContent = "Copy failed";
      setTimeout(() => { button.textContent = "Copy report"; }, 2000);
    });
  });
  return button;
}
function headerBox(c) {
  const box = el("section", "tk-title");
  const left = el("div");
  const top = el("div", "tk-name");
  if (globalThis.TLWatch) top.append(globalThis.TLWatch.button(c.symbol, c.name));
  top.append(el("h1", "", c.symbol), el("span", "", c.name));
  left.append(top);
  const line = [c.industry];
  if (c.research && num(c.research.market_cap)) line.push(`market value ${money(c.research.market_cap)}`);
  left.append(el("p", "tk-sub", line.filter(Boolean).join(" · ")));
  const chips = el("div", "tk-chips");
  const next = c.earnings && c.earnings.next;
  if (next) {
    const when = untilText(next.date, localToday());
    chips.append(el("span", "tk-chip event", [`Next results ${longDay(next.date)}`, next.timing, when,
      next.unsure ? "dates differ between sources" : ""].filter(Boolean).join(" · ")));
  } else if (c.eligible && c.earnings) {
    chips.append(el("span", "tk-chip quiet", `No results date to ${longDay(c.earnings.window.to)}`));
  }
  if (c.research) {
    for (const m of c.research.moves) chips.append(el("span", "tk-chip", m.note ? `${m.label} · ${m.note}` : m.label));
  }
  if (c.eligible) chips.append(link(`Open ${c.symbol} in Research Lab →`, `./?q=${encodeURIComponent(c.symbol)}`));
  const sec = secUrl(`https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=${encodeURIComponent(c.cik || c.filer || c.symbol)}&owner=include&count=40`);
  if (sec) chips.append(link("SEC filings ↗", sec, true));
  chips.append(shareButton(c));
  left.append(chips);
  left.append(note(c.eligible
    ? `In Research, week of ${longDay(c.research.as_of)}${c.research.lists.length ? "" : "; not on a published list"}.`
    : "Outside the Research universe (not one of this week's liquid stocks): price, SEC filings, short interest and volume only."));
  box.append(left);
  if (c.research && num(c.research.price)) {
    const price = el("div", "tk-price");
    price.append(el("b", "", `$${Number(c.research.price).toFixed(2)}`), el("span", "", `${longDay(c.research.price_date)} close`));
    box.append(price);
  }
  return box;
}
function tapeBox(c) {
  const t = c.tape;
  if (!t) return null;
  const box = el("section", "tk-glance tk-tape");
  box.setAttribute("aria-label", `${c.symbol} decision tape`);
  const inner = el("div", "tk-glance-in");
  const rev = el("a", `tk-cell tk-tape-${t.revision.state}`);
  rev.href = "#tk-business";
  rev.append(el("span", "tk-k", "Revision"), el("span", "tk-v", t.revision.label), el("span", "tk-c", t.revision.detail));
  inner.append(rev);
  box.append(inner, el("small", "tk-tape-note", "A dated fact for a name you might hold. Not a score, not a buy or sell call."));
  return box;
}
function glanceBox(c) {
  const items = glance(c);
  if (!items.length) return null;
  const box = el("section", "tk-glance");
  box.setAttribute("aria-label", `${c.symbol} at a glance`);
  const cols = items.length <= 4 ? items.length : 3;
  box.style.setProperty("--cols", String(cols));
  box.style.setProperty("--cols-mid", String(Math.min(cols, 2)));
  const inner = el("div", "tk-glance-in");
  for (const item of items) {
    const a = el("a", "tk-cell");
    a.href = `#${item.target}`;
    a.append(el("span", "tk-k", item.title));
    const v = el("span", "tk-v", item.value);
    if (item.key === "price") v.append(sparkline(c.price));
    a.append(v, el("span", "tk-c", item.context));
    inner.append(a);
  }
  box.append(inner);
  return box;
}

// Chart end labels: cents below $1,000, whole dollars from there, so a long price fits beside the chart.
const endPrice = (v) => `$${Number(v).toLocaleString("en-US", Number(v) >= 999.995
  ? { maximumFractionDigits: 0 } : { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const PRICE_STEPS = [0.1, 0.2, 0.25, 0.5, 1, 2, 2.5, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 2500, 5000, 10000, 20000, 25000, 50000];
const axisPrice = (v, step) => `$${Number(v).toLocaleString("en-US", step < 1 ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : { maximumFractionDigits: 0 })}`;
// Price vs QQQ in dollars (4 Nov 2026): the stock's price on the left axis, QQQ's on the right, on one
// scale of change. Both lines start level at the stock's first close and the same percentage is the same
// height for both, so the gap between them is the difference in return; every number shown is a price.
function priceBox(c) {
  const p = c.price;
  if (!p) return section("Price vs QQQ", "", missing("ticker-volume.json") || note("No reliable price line for this ticker this week (fewer than half the days, or a split mix-up in the price data)."));
  const W = 720, L = 54, R = 96, T = 26, PB = 196;
  const n = p.days.length;
  const ok = (v) => num(v) && Number(v) > 0;
  const S = p.stock.map((v, k) => (k >= p.first && ok(v) ? Number(v) : null));
  const Q = p.qqq ? p.qqq.map((v, k) => (k >= p.first && ok(v) ? Number(v) : null)) : null;
  const s0 = S[p.first], q0 = Q ? Q[p.first] : null;
  const hasQ = Q !== null && ok(q0);
  const live = (arr) => arr.filter((v) => v !== null);
  // One scale of change for both lines: 0 is each line's first close.
  const changes = [...live(S).map((v) => v / s0 - 1), ...(hasQ ? live(Q).map((v) => v / q0 - 1) : []), 0];
  let lo = Math.min(...changes), hi = Math.max(...changes);
  const pad = (hi - lo || 0.1) * 0.06;
  lo -= pad; hi += pad;
  const x = (i) => L + (i / (n - 1)) * (W - L - R);
  const yr = (r) => T + (1 - (r - lo) / (hi - lo)) * (PB - T);
  const ys = (v) => yr(v / s0 - 1);
  const yq = (v) => yr(v / q0 - 1);
  const i = c.insiders;
  const lastDay = p.days[n - 1];
  const marks = filingMarks(c);
  // One row per kind of filing: the company's own reports, 13D/13G stakes, then Form 4 by kind.
  const rows = [
    ...(marks.reports.length ? [["Report", "k-report", marks.reports, "Report filed with the SEC", "report filed"]] : []),
    ...(marks.stakes.length ? [["13D/G", "k-stake", marks.stakes, "13D/13G filed", "13D/13G filed"]] : []),
    ...TRADE_KINDS.filter(([k]) => marks.form4[k]).map(([k, label, cls, rowLabel]) =>
      [rowLabel, cls, marks.form4[k], `Form 4: ${label.toLowerCase()}`, `Form 4 filed: ${label.toLowerCase()}`]),
  ];
  const H = PB + 26 + rows.length * 18 + (rows.length ? 8 : 0);
  const chart = svg("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", tabindex: "0",
    "aria-label": `${c.symbol} ${dollars(s0)} to ${dollars(S[p.last])}, ${pct(p.change)}, from ${longDay(p.first_day)} to ${longDay(p.last_day)}${hasQ && Q[p.last] !== null ? `; QQQ ${dollars(q0)} to ${dollars(Q[p.last])}, ${pct(p.qqq_change)}` : ""}. Left and right arrow keys read each day.` });
  // Left axis: the stock's dollars, at most five round steps.
  const sStep = PRICE_STEPS.find((st) => (s0 * (hi - lo)) / st <= 5) || 100000;
  for (let t = Math.ceil((s0 * (1 + lo)) / sStep - 1e-9) * sStep; t <= s0 * (1 + hi) + 1e-9; t += sStep) {
    if (t <= 0) continue;
    svg("line", { x1: L, x2: W - R, y1: ys(t), y2: ys(t), class: "tk-grid" }, chart);
    svg("text", { x: L - 6, y: ys(t) + 3.5, "text-anchor": "end", class: "tk-tick" }, chart, axisPrice(t, sStep));
  }
  // The start level, where both lines begin.
  svg("line", { x1: L, x2: W - R, y1: yr(0), y2: yr(0), class: "tk-zero" }, chart);
  const path = (vals, yf) => {
    let d = "";
    vals.forEach((v, k) => { if (v !== null) d += `${d && vals[k - 1] !== null ? "L" : "M"}${x(k).toFixed(1)},${yf(v).toFixed(1)}`; });
    return d;
  };
  const area = (vals, yf) => {
    let d = "", start = null;
    vals.forEach((v, k) => {
      if (v !== null) {
        d += `${start === null ? "M" : "L"}${x(k).toFixed(1)},${yf(v).toFixed(1)}`;
        if (start === null) start = k;
        if (vals[k + 1] === null || k === vals.length - 1) {
          d += `L${x(k).toFixed(1)},${yr(0).toFixed(1)}L${x(start).toFixed(1)},${yr(0).toFixed(1)}Z`;
          start = null;
        }
      }
    });
    return d;
  };
  svg("path", { d: area(S, ys), class: "tk-area" }, chart);
  if (hasQ) svg("path", { d: path(Q, yq), class: "tk-ln qqq" }, chart);
  svg("path", { d: path(S, ys), class: "tk-ln stock" }, chart);
  // End labels with the last close, pushed apart when the two lines finish close together.
  let ya = ys(S[p.last]);
  let yb = hasQ && Q[p.last] !== null ? yq(Q[p.last]) : null;
  if (yb !== null && Math.abs(ya - yb) < 14) { const m = (ya + yb) / 2; [ya, yb] = ya <= yb ? [m - 7, m + 7] : [m + 7, m - 7]; }
  if (yb !== null) svg("circle", { cx: x(p.last), cy: yq(Q[p.last]), r: 3.5, class: "tk-dot qqq" }, chart);
  svg("circle", { cx: x(p.last), cy: ys(S[p.last]), r: 4.5, class: "tk-dot stock" }, chart);
  svg("text", { x: x(n - 1) + 9, y: ya + 4, class: "tk-tick strong" }, chart, `${c.symbol} ${endPrice(S[p.last])}`);
  if (yb !== null) svg("text", { x: x(n - 1) + 9, y: yb + 4, class: "tk-tick" }, chart, `QQQ ${endPrice(Q[p.last])}`);
  // Right axis: QQQ's dollars, only prices it traded at in the window, at least 26 units apart (the
    // phone's larger text), and not on an end label.
  if (hasQ) {
    const perDollar = (PB - T) / (q0 * (hi - lo));
    const qStep = PRICE_STEPS.find((st) => st * perDollar >= 26) || 100000;
    const ql = Math.min(...live(Q)), qh = Math.max(...live(Q));
    for (let t = Math.ceil(ql / qStep - 1e-9) * qStep; t <= qh + 1e-9; t += qStep) {
      const r = t / q0 - 1;
      if (t <= 0 || r < lo || r > hi || Math.abs(yr(r) - ya) < 13 || (yb !== null && Math.abs(yr(r) - yb) < 13)) continue;
      svg("text", { x: x(n - 1) + 9, y: yr(r) + 3.5, class: "tk-tick qq" }, chart, axisPrice(t, qStep));
    }
  }
  const next = c.earnings && c.earnings.next;
  if (next && next.date > lastDay) svg("text", { x: W - R, y: T - 12, "text-anchor": "end", class: "tk-tick event" }, chart, `Next results ${day(next.date)} →`);
  const edge = Math.max(5, Math.ceil(n * 0.075));
  // A month name within 82 units of the first or last date would overlap it in the phone's larger text
  // (an end date is ~61 units there): "tight" names are hidden on phones only (ticker.css).
  const TIGHT = 82;
  svg("text", { x: x(0), y: PB + 16, class: "tk-tick" }, chart, day(p.days[0]));
  p.days.forEach((d, k) => {
    if (k > edge && k < n - edge && d.slice(5, 7) !== p.days[k - 1].slice(5, 7)) {
      const tight = x(k) - x(0) < TIGHT || x(n - 1) - x(k) < TIGHT;
      svg("text", { x: x(k), y: PB + 16, "text-anchor": "middle", class: tight ? "tk-tick tight" : "tk-tick" }, chart, MONTHS[Number(d.slice(5, 7)) - 1]);
    }
  });
  svg("text", { x: x(n - 1), y: PB + 16, "text-anchor": "end", class: "tk-tick" }, chart, day(lastDay));
  // Filing days on the same date axis; the company's own reports also get a line through the price.
  for (const d of marks.reports) svg("line", { x1: x(p.days.indexOf(d)), x2: x(p.days.indexOf(d)), y1: T, y2: PB, class: "tk-report-line" }, chart);
  rows.forEach(([rowLabel, cls, days], r) => {
    const ty = PB + 40 + r * 18;
    svg("line", { x1: L, x2: W - R, y1: ty, y2: ty, class: "tk-track" }, chart);
    svg("text", { x: L - 6, y: ty + 3.5, "text-anchor": "end", class: "tk-tick" }, chart, rowLabel);
    for (const d of days) {
      const at = p.days.indexOf(d);
      if (at >= 0) svg("rect", { x: x(at) - 2.5, y: ty - 6, width: 5, height: 12, rx: 2, class: cls }, chart);
    }
  });
  // Hover and keyboard readout: both closes in dollars, with the change since the first close.
  const cross = svg("line", { y1: T, y2: H - 4, class: "tk-cross", visibility: "hidden" }, chart);
  const da = svg("circle", { r: 4.5, class: "tk-dot stock", visibility: "hidden" }, chart);
  const dq = svg("circle", { r: 3.5, class: "tk-dot qqq", visibility: "hidden" }, chart);
  const wrap = el("div", "tk-chart");
  const tip = el("div", "tk-tip");
  tip.hidden = true;
  let cur = p.last;
  const show = (k) => {
    cur = Math.max(0, Math.min(n - 1, k));
    const on = S[cur] !== null;
    cross.setAttribute("visibility", "visible");
    cross.setAttribute("x1", x(cur)); cross.setAttribute("x2", x(cur));
    da.setAttribute("visibility", on ? "visible" : "hidden");
    if (on) { da.setAttribute("cx", x(cur)); da.setAttribute("cy", ys(S[cur])); }
    const qon = hasQ && Q[cur] !== null;
    dq.setAttribute("visibility", qon ? "visible" : "hidden");
    if (qon) { dq.setAttribute("cx", x(cur)); dq.setAttribute("cy", yq(Q[cur])); }
    const filedHere = rows.filter(([, , days]) => days.includes(p.days[cur])).map((row) => row[4]);
    tip.replaceChildren(el("b", "", longDay(p.days[cur])),
      el("div", "", on ? `${c.symbol} ${dollars(S[cur])} · ${pct(S[cur] / s0 - 1)}` : `${c.symbol}: no trade this day`));
    if (qon) tip.append(el("div", "", `QQQ ${dollars(Q[cur])} · ${pct(Q[cur] / q0 - 1)}`));
    for (const text of filedHere) tip.append(el("div", "tk-tip-trade", text));
    tip.hidden = false;
    const px = (x(cur) / W) * wrap.clientWidth;
    const w = tip.offsetWidth;
    tip.style.left = `${Math.max(0, Math.min(wrap.clientWidth - w, px > wrap.clientWidth / 2 ? px - w - 12 : px + 12))}px`;
  };
  const hide = () => { for (const node of [cross, da, dq]) node.setAttribute("visibility", "hidden"); tip.hidden = true; };
  chart.addEventListener("pointermove", (e) => {
    const box = chart.getBoundingClientRect();
    show(Math.round((((e.clientX - box.left) / box.width) * W - L) / (W - L - R) * (n - 1)));
  });
  chart.addEventListener("pointerleave", hide);
  chart.addEventListener("blur", hide);
  chart.addEventListener("keydown", (e) => {
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") { e.preventDefault(); show(cur + (e.key === "ArrowRight" ? 1 : -1)); }
    if (e.key === "Escape") hide();
  });
  wrap.append(chart, tip);
  const legend = el("div", "tk-legend");
  const item = (cls, text) => { const s = el("span"); s.append(el("i", cls), text); return s; };
  legend.append(item("tk-sw-line", c.symbol));
  if (hasQ) legend.append(item("tk-sw-line qqq", "QQQ"));
  for (const [, cls, , label] of rows) legend.append(item(`tk-sw ${cls}`, label));
  // Under the chart only what this ticker needs; how to read the chart is in "About the data".
  const notes = [];
  if (hasQ) notes.push(`Both lines share one scale of change since the start; the axes label it in dollars, ${c.symbol} left, QQQ right.`);
  if (marks.later) notes.push(`${marks.later} filing day${marks.later === 1 ? "" : "s"} after ${day(lastDay)} ${marks.later === 1 ? "is" : "are"} not on the chart yet.`);
  if (i) {
    const paid = PAID_LABEL.filter(([k]) => i.paid[k] && num(i.paid[k].avg)).map(([k, label]) => {
      const pp = i.paid[k];
      return `${label} at $${Number(pp.avg).toFixed(2)}${pp.low !== pp.high ? ` ($${Number(pp.low).toFixed(2)}–$${Number(pp.high).toFixed(2)})` : ""}`;
    });
    if (paid.length) {
      notes.push(`Average insider price: ${paid.join("; ")}.${i.split_after
        ? " A stock split came during or after these trades, so these prices do not compare with the chart." : ""}`);
    }
  }
  const returns = el("dl", "tk-returns");
  const row = (name, close0, close1, change) => {
    const dd = el("dd", "");
    if (num(close0) && num(close1) && num(change)) {
      dd.append(el("span", "", `${dollars(close0)} → ${dollars(close1)}`), el("b", "", pct(change)));
    } else dd.textContent = "n/a";
    returns.append(el("dt", "", name), dd);
  };
  row(c.symbol, p.stock[p.first], p.stock[p.last], p.change);
  row("QQQ", p.qqq && p.qqq[p.first], p.qqq && p.qqq[p.last], p.qqq_change);
  const box = section(`Price vs QQQ, ${p.label || "3 months"}`, `daily closes, ${longDay(p.first_day)} – ${longDay(p.last_day)}`, returns, legend, wrap,
    notes.length ? note(notes.join(" ")) : null);
  if (p.can_switch) {
    const periods = el("div", "tk-periods");
    periods.setAttribute("role", "group");
    periods.setAttribute("aria-label", "Chart window");
    for (const [sessions, text] of CHART_PERIODS) {
      const active = p.period === sessions;
      const btn = el("button", `tk-period${active ? " on" : ""}`, text);
      btn.type = "button";
      btn.setAttribute("aria-pressed", String(active));
      btn.addEventListener("click", () => {
        if (state.period === sessions) return;
        state.period = sessions;
        render();
      });
      periods.append(btn);
    }
    box.children[0].append(periods);
  }
  return box;
}
function volumeBox(c) {
  const v = c.volume;
  if (!v) return section("Volume", "", missing("ticker-volume.json") || note("No volume facts for this ticker (no full 84-session history to the freeze Friday)."));
  const row = (label, x, up, ret) => {
    const r = el("div", "tk-mrow");
    const top = el("div", "tk-mtop");
    top.append(el("span", "", label), el("b", "", `${num(x) ? `${Number(x).toFixed(2)}× normal` : "n/a"} · price ${pct(ret)}`));
    r.append(...[top, num(x) ? meter(x, 2, 1) : null, el("small", "", `${share(up)} of volume on up days`)].filter(Boolean));
    return r;
  };
  const scale = el("div", "tk-scale");
  scale.append(el("span", "", "0×"), el("span", "", "1× normal"), el("span", "", "2×"));
  return section("Volume", `to ${longDay(v.as_of)} · normal ${count(v.normal_volume)} shares a day`,
    row("Last week (5 sessions)", v.volume_x_5, v.up_share_5, v.return_5),
    row("Last month (21 sessions)", v.volume_x_21, v.up_share_21, v.return_21), scale);
}
function insightsBox(c) {
  if (!c.insiders) return null;
  const ins = c.insights;
  if (!ins) {
    const w = c.insiders.window || {};
    const when = w.since && w.until
      ? `filed ${w.since.slice(0, 4) === w.until.slice(0, 4) ? day(w.since) : longDay(w.since)} – ${longDay(w.until)}`
      : "";
    const routine = c.insiders.routine
      ? ` (${c.insiders.routine} routine award/exercise row${c.insiders.routine === 1 ? "" : "s"} not counted)`
      : "";
    return section("Insights", when,
      note(`No open-market buys, sales, or 5%+ filings in these ${w.sessions || 21} sessions${routine}.`));
  }
  const top = el("div", "tk-ins-top");
  top.append(el("span", `tk-sig ${ins.side || ""}`, ins.signal));
  if (ins.amount) {
    const amt = el("span", "tk-ins-amt", ins.amount);
    if (ins.sub) amt.append(el("small", "", ` · ${ins.sub}`));
    top.append(amt);
  }
  const why = [ins.explanation, ins.checks].filter(Boolean).join(" · ");
  const box = section("Insights", ins.filed ? `filed ${longDay(ins.filed)}` : "",
    top,
    ins.headline ? el("p", "tk-lead", ins.headline) : null,
    why ? el("p", "tk-note", why) : null);
  if (ins.is_new && box.children[0]) {
    const target = box.children[0].children[1] || box.children[0];
    target.append(el("span", "tk-new", "NEW"));
  }
  return box;
}
function shortBox(c) {
  const s = c.short;
  if (!c.insiders) return null;
  if (!s) return section("Short interest", "", note("No FINRA figure for this ticker."));
  return section("Short interest", `FINRA, settlement ${longDay(s.date)}`, facts([
    ["Shares short", count(s.short_shares), num(s.change_pct) ? `${pct(s.change_pct / 100)} since the previous report` : ""],
    ["Days to cover", num(s.days_to_cover) ? Number(s.days_to_cover).toFixed(1) : "n/a", "shares short / average daily volume"],
    ...(s.rank ? [["Among similar-size stocks", `${s.rank} shorted`, s.rank === "lightly" ? "bottom 10%" : "top 10%"]] : []),
  ]));
}
function financialsBox(c) {
  const r = c.research;
  const f = r.factors;
  const v = r.valuation;
  const table = el("table", "tk-fin");
  const body = el("tbody");
  const group = (title, when) => {
    const tr = el("tr");
    const th = el("th", "", title);
    th.colSpan = 3;
    if (when) th.append(el("small", "", when));
    tr.append(th);
    body.append(tr);
  };
  const line = (label, value, extra) => {
    const tr = el("tr");
    tr.append(el("td", "", label), el("td", "tk-fv", value), el("td", "tk-fn", extra || ""));
    body.append(tr);
  };
  group("Growth", r.revenue_period_end ? `quarter to ${longDay(r.revenue_period_end)}, filed ${longDay(r.revenue_filed) || "n/a"}` : "");
  line("Revenue, year on year", pct(f.revenue_yoy));
  line("Change in that growth", points(f.acceleration), "against the quarter before");
  group("Profitability", `trailing 12 months, filed ${longDay(r.quality_filed) || "n/a"}`);
  line("Operating margin", level(f.operating_margin));
  const m5 = c.implies && c.implies.margin_5y && c.implies.margin_5y.far_from_median === true ? c.implies.margin_5y : null;
  const marginNote = [
    v.net_income !== null ? `net income ${v.net_income < 0 ? "−" : ""}${money(Math.abs(v.net_income))}` : "",
    m5 ? `${m5.median <= 0 || m5.latest >= m5.median ? "peak vs" : "below"} 5Y median ${level(m5.median)}` : "",
  ].filter(Boolean).join(" · ");
  line("Net margin", level(f.net_margin), marginNote);
  line("Cash conversion", num(f.cash_conversion) ? `${Number(f.cash_conversion).toFixed(2)}×` : "n/a", "operating cash flow / net income");
  line("Return on equity", level(f.roe));
  group("Valuation", `at the ${longDay(r.price_date)} close`);
  line("Price / earnings", v.pe !== null ? times(v.pe) : v.net_income !== null && v.net_income <= 0 ? "net loss" : "n/a", "market value / net income");
  line("EV / operating income", v.ev_oi !== null ? times(v.ev_oi) : v.oi_ev !== null ? "operating loss" : "n/a", `OI / EV on Research: ${level(v.oi_ev)}`);
  line("Enterprise value", money(v.ev), v.net_debt === null ? "" : v.net_debt >= 0 ? `net debt ${money(v.net_debt)}` : `net cash ${money(-v.net_debt)}`);
  group("Balance sheet");
  line("Liabilities / assets", level(f.leverage));
  group("Price trend & risk", `to ${longDay(r.price_date)}`);
  line("63 sessions", pct(f.momentum_63));
  line("252 sessions", pct(f.momentum_252));
  line("6 months, minus QQQ", points(f.relative_strength_6m), "the stock's 6-month return minus QQQ's");
  if (num(f.below_high_252)) line("Below 52-week high", pct(f.below_high_252), "last close vs 253-session high");
  if (num(f.volatility_252)) line("252-day volatility", level(f.volatility_252), "annualized std of daily returns");
  if (num(f.max_drawdown_252)) line("1-year max drawdown", pct(f.max_drawdown_252), "worst peak-to-trough drop over 253 sessions");
  table.append(body);
  return section("Financials", `Research snapshot, week of ${longDay(r.as_of)}`, table);
}
function profitabilitySummary(rows) {
  const available = rows.filter(r => num(r.profit_assets)).sort((a, b) => a.profit_assets - b.profit_assets);
  if (available.length < 2) return null;
  const mid = Math.floor(available.length / 2);
  const median = (available[mid].profit_assets + available[Math.floor((available.length - 1) / 2)].profit_assets) / 2;
  const weakest = available[0].profit_assets;
  return { median, weakest, count: available.length, dates: available.filter(r => r.profit_assets === weakest).map(r => r.end) };
}

function businessHistoryBox(c) {
  const h = c.quiet?.business_history;
  const title = "Five-year business history";
  if (!h?.rows?.length) return section(title, "", note(h?.reason || "Comparable annual readings are unavailable for this snapshot."));
  const rows = h.rows;
  const box = section(title, "Trailing 12 months at comparable fiscal dates");
  const percent = v => num(v) ? pct(v, 2).replace(/^\+/, "") : "—";
  const summary = profitabilitySummary(rows);
  if (summary) {
    box.append(facts([
      ["Median operating profit/assets", percent(summary.median), `${summary.count} of 5 annual readings available`],
      ["Weakest operating profit/assets", percent(summary.weakest), summary.dates.map(longDay).join(", ")],
    ]));
  } else {
    box.append(note(h.profit_excluded ? "The asset-based profitability measure is excluded for this industry." :
      "At least two profitability readings are needed to compare years."));
  }
  const wrap = el("div", "tk-history-scroll");
  const table = el("table", "tk-history");
  table.setAttribute("aria-label", "Annual operating profitability, operating cash flow and sales");
  const head = el("thead"), labels = el("tr");
  for (const label of ["Period end", "Operating profit / assets", "Operating cash flow", "Sales"]) {
    const th = el("th", "", label); th.scope = "col"; labels.append(th);
  }
  head.append(labels);
  const body = el("tbody");
  for (const row of rows) {
    const tr = el("tr");
    const period = el("th", "", row.end ? longDay(row.end) : `Around ${longDay(row.target)}`);
    period.scope = "row";
    if (row.filed) period.append(el("small", "", `Filed ${longDay(row.filed)}`));
    const profit = el("td", summary?.dates.includes(row.end) ? "tk-history-low" : "", percent(row.profit_assets));
    tr.append(period, profit, el("td", "", num(row.operating_cash) ? money(row.operating_cash) : "—"),
      el("td", "", num(row.sales) ? money(row.sales) : "—"));
    body.append(tr);
  }
  table.append(head, body); wrap.append(table);
  box.append(wrap, note("Operating profit is divided by period-end assets. Dashes mark unavailable figures. The weakest reading covers only the years shown."));
  return box;
}

function quietFactsBox(c) {
  const q = c.quiet;
  const title = "What changed vs the same quarter last year";
  if (!q) return section(title, "", note("No verified comparison for this weekly snapshot."));
  const box = section(title, q.period_end ? `${longDay(q.previous_end) || "n/a"} → ${longDay(q.period_end)}` : "",
    commentary("Reported facts, no directional judgement. Cash vs profit uses the labelled year-to-date or full-year period."));
  const inputLabels = {
    AccountsReceivableNetCurrent: "Net receivables (current)", AccountsReceivableNet: "Net receivables",
    InventoryNet: "Inventory", GrossProfit: "Gross profit", CostOfRevenue: "Cost of revenue",
    CostOfGoodsAndServicesSold: "Cost of goods and services sold", NetIncomeLoss: "Net income",
    NetCashProvidedByUsedInOperatingActivities: "Operating cash flow", CommonStockSharesOutstanding: "Shares outstanding",
    ContractWithCustomerLiability: "Contract liabilities (total)", ContractWithCustomerLiabilityCurrent: "Contract liabilities (current)",
    RevenueFromContractWithCustomerExcludingAssessedTax: "Revenue (excluding assessed tax)",
    RevenueFromContractWithCustomerIncludingAssessedTax: "Revenue (including assessed tax)", Revenues: "Revenue", SalesRevenueNet: "Net sales",
  };
  const format = (v, unit, change = false) => {
    if (!num(v)) return "n/a";
    const prefix = Number(v) < 0 ? "−" : change && Number(v) > 0 ? "+" : "";
    const n = Math.abs(Number(v));
    if (unit === "USD") return prefix + money(n);
    if (unit === "shares") return prefix + count(n);
    return `${prefix}${n.toFixed(1)}${unit === "percent" ? (change ? " pp" : "%") : " days"}`;
  };
  if (q.reason) box.append(note(q.reason));
  const rows = q.rows || [];
  for (const r of rows.filter((x) => x.status === "available")) {
    const detail = el("details", "tk-quiet-row");
    const summary = el("summary");
    summary.append(el("span", "tk-quiet-label", r.label + (r.key === "cash_profit" && r.basis ? ` · ${r.basis}` : "")));
    summary.append(el("span", "tk-quiet-value", `${format(r.previous.value, r.unit)} → ${format(r.current.value, r.unit)} (${format(r.change, r.unit, true)})`));
    detail.append(summary, note(`${r.basis}. ${r.explanation}`));
    for (const [key, label] of [["previous", "Last year"], ["current", "Current"]]) {
      const inputs = r[key].inputs || [];
      const group = el("div", "tk-quiet-source");
      group.append(el("strong", "", label));
      for (const input of inputs) {
        const exact = num(input.val) ? `${Number(input.val).toLocaleString("en-US", { maximumFractionDigits: 6 })} ${input.unit}` : "n/a";
        const line = el("p", "tk-note", `${inputLabels[input.tag] || input.tag}: ${exact} · ${input.start ? `${longDay(input.start)} – ` : "as of "}${longDay(input.end)} · `);
        line.title = input.tag;
        const url = secUrl(input.url);
        if (url) line.append(link(`${input.form}, filed ${longDay(input.filed)} ↗`, url, true));
        else line.append(el("span", "", "Filing link unavailable"));
        group.append(line);
      }
      detail.append(group);
    }
    box.append(detail);
  }
  // Unavailable rows: one line naming them, each reason one click away (3 Nov 2026 audit).
  const missing = rows.filter((x) => x.status !== "available");
  if (missing.length) {
    const detail = el("details", "tk-quiet-row tk-quiet-missing");
    const summary = el("summary");
    summary.append(el("span", "tk-quiet-label", `Not available: ${missing.map((r) => r.label).join(", ")}`));
    detail.append(summary, ...missing.map((r) => note(`${r.label}: ${r.reason}`)));
    box.append(detail);
  }
  box.append(commentary("Comparatives may include revisions. Missing is not zero. Splits, acquisitions and accounting changes can affect comparisons; check the filings."));
  return box;
}
// Revenue as reported (solid) and the path the price needs (dashed), on one date axis.
function impliesChart(history, needed, symbol) {
  const W = 720, L = 58, R = 104, T = 16, B = 172;
  const points = [...history.map(([d, filed, v]) => ({ d, filed, v, kind: "reported" })), ...needed.map(([d, v]) => ({ d, v, kind: "needed" }))];
  const t = (d) => Date.parse(`${d}T00:00:00Z`);
  const t0 = t(points[0].d), t1 = t(points[points.length - 1].d);
  const max = Math.max(...points.map((p) => p.v));
  const step = [1, 2, 2.5, 5].map((m) => m * 10 ** Math.floor(Math.log10(max || 1))).find((s) => max / s <= 4) || 10 ** Math.ceil(Math.log10(max || 1));
  const hi = Math.ceil(max / step) * step;
  const x = (d) => L + ((t(d) - t0) / (t1 - t0 || 1)) * (W - L - R);
  const y = (v) => T + (1 - v / (hi || 1)) * (B - T);
  const chart = svg("svg", { viewBox: `0 0 ${W} ${B + 24}`, role: "img", tabindex: "0",
    "aria-label": `${symbol} trailing twelve-month revenue ${money(history[history.length - 1][2])} to ${longDay(history[history.length - 1][0])}; ` +
      `the price needs ${money(needed[needed.length - 1][1])} by ${longDay(needed[needed.length - 1][0])}. Left and right arrow keys read each point.` });
  for (let v = 0; v <= hi + 1e-6; v += step) {
    svg("line", { x1: L, x2: W - R, y1: y(v), y2: y(v), class: v === 0 ? "tk-zero" : "tk-grid" }, chart);
    svg("text", { x: L - 6, y: y(v) + 3.5, "text-anchor": "end", class: "tk-tick" }, chart, v === 0 ? "$0" : money(v).replace(/\.0(?=[KMBT])/, ""));
  }
  const years = [...new Set(points.map((p) => p.d.slice(0, 4)))];
  years.forEach((yr) => {
    const d = `${yr}-01-01`;
    if (t(d) > t0 && t(d) < t1) svg("text", { x: x(d), y: B + 16, "text-anchor": "middle", class: "tk-tick" }, chart, yr);
  });
  const line = (list) => list.map((p, k) => `${k ? "L" : "M"}${x(p.d).toFixed(1)},${y(p.v).toFixed(1)}`).join("");
  const rep = points.filter((p) => p.kind === "reported");
  const need = [rep[rep.length - 1], ...points.filter((p) => p.kind === "needed")];
  svg("line", { x1: x(rep[rep.length - 1].d), x2: x(rep[rep.length - 1].d), y1: T, y2: B, class: "tk-report-line" }, chart);
  svg("path", { d: line(rep), class: "tk-ln stock" }, chart);
  svg("path", { d: line(need), class: "tk-ln need" }, chart);
  const last = rep[rep.length - 1], end = need[need.length - 1];
  svg("circle", { cx: x(last.d), cy: y(last.v), r: 4.5, class: "tk-dot stock" }, chart);
  svg("circle", { cx: x(end.d), cy: y(end.v), r: 4.5, class: "tk-dot need" }, chart);
  let yl = y(last.v) + 4, ye = y(end.v) + 4;
  if (Math.abs(yl - ye) < 14) { const m = (yl + ye) / 2; [yl, ye] = yl <= ye ? [m - 7, m + 7] : [m + 7, m - 7]; }
  svg("text", { x: W - R + 9, y: ye, class: "tk-tick strong" }, chart, money(end.v));  // the legend names the dashed line
  if (x(end.d) - x(last.d) > 60) svg("text", { x: x(last.d) - 8, y: yl - 10, "text-anchor": "end", class: "tk-tick strong" }, chart, `Now ${money(last.v)}`);
  // Hover and keyboard readout over every point of both lines.
  const cross = svg("line", { y1: T, y2: B, class: "tk-cross", visibility: "hidden" }, chart);
  const dot = svg("circle", { r: 4.5, class: "tk-dot stock", visibility: "hidden" }, chart);
  const wrap = el("div", "tk-chart");
  const tip = el("div", "tk-tip");
  tip.hidden = true;
  let cur = rep.length - 1;
  const all = [...rep, ...need.slice(1)];
  const show = (k) => {
    cur = Math.max(0, Math.min(all.length - 1, k));
    const p = all[cur];
    cross.setAttribute("visibility", "visible");
    cross.setAttribute("x1", x(p.d)); cross.setAttribute("x2", x(p.d));
    dot.setAttribute("visibility", "visible");
    dot.setAttribute("cx", x(p.d)); dot.setAttribute("cy", y(p.v));
    dot.setAttribute("class", `tk-dot ${p.kind === "needed" ? "need" : "stock"}`);
    tip.replaceChildren(el("b", "", money(p.v)), el("span", "", p.kind === "needed" ? `Needed by ${longDay(p.d)}` : `TTM revenue to ${longDay(p.d)}, filed ${longDay(p.filed)}`));
    tip.hidden = false;
    const left = (x(p.d) / W) * 100;
    tip.style.left = left > 60 ? "" : `${left + 2}%`;
    tip.style.right = left > 60 ? `${100 - left + 2}%` : "";
  };
  const hide = () => { cross.setAttribute("visibility", "hidden"); dot.setAttribute("visibility", "hidden"); tip.hidden = true; };
  chart.addEventListener("pointermove", (e) => {
    const box = chart.getBoundingClientRect();
    const px = ((e.clientX - box.left) / box.width) * W;
    let best = 0;
    all.forEach((p, k) => { if (Math.abs(x(p.d) - px) < Math.abs(x(all[best].d) - px)) best = k; });
    show(best);
  });
  chart.addEventListener("pointerleave", hide);
  chart.addEventListener("blur", hide);
  chart.addEventListener("keydown", (e) => {
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") { e.preventDefault(); show(cur + (e.key === "ArrowRight" ? 1 : -1)); }
  });
  const legend = el("div", "tk-implies-legend");
  for (const [cls, text] of [["stock", "Reported TTM revenue"], ["need", "Revenue the price needs"]]) {
    const item = el("span", "");
    item.append(el("i", `tk-key ${cls}`), document.createTextNode(text));
    legend.append(item);
  }
  wrap.append(legend, chart, tip);
  return wrap;
}
function impliesBoxes(c) {
  const title = "Not shown for this company";
  const i = c.implies;
  if (!i) return [section("Inputs missing", "", missing("price-implies.json") || note("No inputs for this weekly snapshot."))];
  if (i.excluded) return [section(title, "", note(i.excluded))];
  const r = c.research;
  const history = i.history;
  const revenue = history[history.length - 1][2];
  const start = impliesDefaults(c);
  if (start.margin === null) return [section(title, "", note(
    "No net profit over the last twelve months, so the price cannot be read as a revenue growth rate."))];
  if (start.exitPe === null) return [section(title, "", note("No P/E for the company or its sector."))];
  const a = { ...start };
  const sector = (i.sectorStats && i.sectorStats.label) || "Sector";
  const left = section("Revenue: reported and needed", `TTM revenue to ${longDay(history[history.length - 1][0])} · price at the ${longDay(r.price_date)} close`);
  const head = el("p", "tk-implies-head");
  const sub = note("");
  const cycle = note("");
  const hist = i.margin_5y && num(i.margin_5y.median) ? i.margin_5y : null;
  const chartSlot = el("div", "");
  const rows = el("div", "tk-implies-rows");
  left.append(head, sub, cycle, chartSlot, rows,
    commentary("Arithmetic on dated filings and your assumptions: not a fair value, a forecast or advice. History covers today's listed companies only."));
  const right = section("Your assumptions", "Move any of them");
  const controls = el("div", "tk-implies-controls");
  const math = el("div", "tk-implies-math");
  const pe = r.valuation && r.valuation.pe;
  const cash = i.cash_returned;
  const sliders = [
    ["exitPe", "P/E at the end", 5, 80, 0.5, (v) => times(v),
      start.peFrom === "sector" ? `${sector} median ${times(start.exitPe)}${num(pe) ? ` · today ${times(pe)}` : ""}` : `today ${times(pe)} · no ${sector} median`],
    ["margin", "Net margin", 0.01, 0.7, 0.005, (v) => level(v),
      `today ${level(start.margin)} (TTM)${hist ? ` · its median ${level(hist.median)} since ${monthYear(hist.from)}` : ""}${num(i.sectorStats && i.sectorStats.net_margin_median) ? ` · ${sector} median ${level(i.sectorStats.net_margin_median)}` : ""}`],
    ["cashYield", "Cash returned a year", 0, 0.1, 0.001, (v) => level(v),
      cash ? `${num(cash.buybacks) && num(cash.buybacks_net_sbc) ? "dividends + buybacks net of SBC" : "dividends + buybacks"}, fiscal year to ${longDay(cash.fy_end)}: ${level(start.cashYield)} of market value` : "none reported in the last 10-K"],
    ["requiredReturn", "Return you want a year", 0.04, 0.15, 0.005, (v) => level(v), "your choice; 8% is a common long-run equity figure"],
  ];
  const yearsBox = el("div", "tk-implies-years");
  yearsBox.append(el("span", "tk-implies-label", "Years"));
  const yearButtons = [3, 5].map((n) => {
    const b = el("button", "tk-chip-btn", `${n}`);
    b.type = "button";
    b.addEventListener("click", () => { a.years = n; update(); });
    yearsBox.append(b);
    return [n, b];
  });
  controls.append(yearsBox);
  const inputs = sliders.map(([key, label, min, max, stepSize, fmt, hint]) => {
    const row = el("label", "tk-implies-slider");
    const top = el("span", "tk-implies-label", label);
    const val = el("strong", "", fmt(a[key]));
    top.append(val);
    const input = el("input");
    Object.assign(input, { type: "range", min, max, step: stepSize, value: Math.min(max, Math.max(min, a[key])) });
    input.addEventListener("input", () => { a[key] = Number(input.value); update(); });
    row.append(top, input, el("small", "", hint));
    controls.append(row);
    return [key, input, val, fmt];
  });
  const reset = el("button", "tk-chip-btn", "Reset to the company's numbers");
  reset.type = "button";
  reset.addEventListener("click", () => {
    Object.assign(a, start);
    inputs.forEach(([key, input]) => { input.value = a[key]; });
    update();
  });
  const details = el("details", "tk-more");
  details.append(el("summary", "", "Show the arithmetic"), math);
  const useMedian = hist && hist.median > 0 ? el("button", "tk-chip-btn", "Use its median margin") : null;
  if (useMedian) {
    useMedian.type = "button";
    useMedian.addEventListener("click", () => {
      a.margin = hist.median;
      inputs.forEach(([key, input]) => { if (key === "margin") input.value = a.margin; });
      update();
    });
  }
  right.append(...[controls, reset, useMedian, details].filter(Boolean));
  function update() {
    inputs.forEach(([key, , val, fmt]) => { val.textContent = fmt(a[key]); });
    yearButtons.forEach(([n, b]) => b.classList.toggle("on", n === a.years));
    const p = impliedPath({ marketCap: Number(r.market_cap), revenue, margin: a.margin, exitPe: a.exitPe,
      cashYield: a.cashYield, requiredReturn: a.requiredReturn, years: a.years });
    if (!p) {
      head.textContent = "Not computable with these inputs.";
      sub.textContent = ""; cycle.textContent = ""; chartSlot.replaceChildren(); rows.replaceChildren(); math.replaceChildren();
      return;
    }
    const atMedian = hist && hist.median > 0 && a.margin !== hist.median
      ? impliedPath({ marketCap: Number(r.market_cap), revenue, margin: hist.median, exitPe: a.exitPe,
        cashYield: a.cashYield, requiredReturn: a.requiredReturn, years: a.years })
      : null;
    cycle.textContent = marginCycleText(hist, atMedian);
    const endDay = addYears(history[history.length - 1][0], a.years);
    head.replaceChildren(document.createTextNode(`At ${dollars(r.price)}, ${c.name || c.symbol} needs revenue to `),
      el("strong", "", needWords(p.growth)),
      document.createTextNode(` for ${a.years} years.`));
    sub.textContent = `If its P/E ends at ${times(a.exitPe)}, it earns a ${level(a.margin)} net margin, returns ${level(a.cashYield)} a year in cash and you want ${level(a.requiredReturn)} a year.`;
    const needed = Array.from({ length: a.years }, (_, k) => [addYears(history[history.length - 1][0], k + 1), revenue * Math.pow(1 + p.growth, k + 1)]);
    chartSlot.replaceChildren(impliesChart(history, needed, c.symbol));
    const g = i.growth_3y, s = i.sectorStats || {};
    const base = baseRate(i.bands, revenue, p.growth);
    const row = (label, value, hint) => {
      const line = el("div", "tk-implies-row");
      line.append(el("span", "", label), el("strong", "", value));
      if (hint) line.append(el("small", "", hint));
      return line;
    };
    rows.replaceChildren(
      row("Needed", `${level(p.growth)} a year`, `to ${money(p.revenue)} by ${monthYear(endDay)}`),
      row("Its own last 3 years", g ? `${level(g.value)} a year` : "n/a", g ? `${monthYear(g.from)} → ${monthYear(g.to)}` : "no comparable report three years earlier"),
      row(`${sector} median, last 3 years`, num(s.growth_3y_median) ? `${level(s.growth_3y_median)} a year` : "n/a", num(s.growth_3y_count) ? `${s.growth_3y_count} companies` : ""),
      row("Companies its size that grew this fast", base ? share(base.share) : "n/a",
        base ? `of ${base.n} with revenue ${money(base.min)}–${money(base.max)}, over their own last 3 years` : ""));
    const lines = [
      `Market value today ${money(r.market_cap)} × ((1 + ${level(a.requiredReturn)}) / (1 + ${level(a.cashYield)}))^${a.years} = ${money(p.value)} needed by ${monthYear(endDay)}`,
      `÷ P/E ${times(a.exitPe)} = ${money(p.earnings)} of yearly net income`,
      `÷ net margin ${level(a.margin)} = ${money(p.revenue)} of revenue`,
      `from ${money(revenue)} TTM revenue: (${money(p.revenue)} / ${money(revenue)})^(1/${a.years}) − 1 = ${level(p.growth)} a year`,
      "Cash returned counts toward your return, so it lowers the value the market cap must reach. Share-count changes, debt and taxes are not modelled.",
    ];
    math.replaceChildren(...lines.map((t) => el("p", "tk-note", t)));
    const latest = history[history.length - 1];
    math.append(el("p", "tk-note", `Revenue: trailing twelve months to ${longDay(latest[0])}, as first filed ${longDay(latest[1])} (SEC filings).`));
    if (cash) {
      const parts = [`dividends ${num(cash.dividends) ? money(cash.dividends) : "n/a"}`];
      if (num(cash.buybacks) && num(cash.sbc) && num(cash.buybacks_net_sbc)) {
        parts.push(`buybacks ${money(cash.buybacks)} − SBC ${money(cash.sbc)} = ${money(cash.buybacks_net_sbc)} net`);
      } else {
        parts.push(`buybacks ${num(cash.buybacks) ? money(cash.buybacks) : "n/a"}`);
      }
      const line = el("p", "tk-note", `Cash returned: ${parts.join(" + ")}, fiscal year to ${longDay(cash.fy_end)} · `);
      const url = secUrl(cash.url);
      if (url) line.append(link(`10-K, filed ${longDay(cash.filed)} ↗`, url, true));
      else line.append(el("span", "", "Filing link unavailable"));
      math.append(line);
    }
  }
  update();
  return [left, right];
}
function fscoreBox(c) {
  const f = c.fscore;
  if (!f) return section("F-Score", "", missing("fscore.json") || note("No F-Score for this week's snapshot."));
  const cells = el("div", "tk-fs");
  cells.setAttribute("role", "img");
  cells.setAttribute("aria-label", f.scored ? `${f.passed} of 9 checks passed` : "not scored");
  const check = (k, label) => {
    const v = f.checks[k];
    return el("li", v === true ? "yes" : v === false ? "no" : "na", `${v === true ? "✓" : v === false ? "✗" : "–"} ${label}`);
  };
  for (const [k] of FSCORE_CHECKS) {
    const v = f.checks[k];
    cells.append(el("i", v === true ? "yes" : v === false ? "no" : "na"));
  }
  // Failed and missing checks stay in view; all nine, in order, are one click away.
  const open = FSCORE_CHECKS.filter(([k]) => f.checks[k] !== true);
  const list = el("ul", "tk-checks");
  list.append(...open.map(([k, label]) => check(k, label)));
  const all = el("ul", "tk-checks");
  all.append(...FSCORE_CHECKS.map(([k, label]) => check(k, label)));
  const score = f.scored ? `${f.passed}/9${f.computed < 9 ? "*" : ""}` : "not scored";
  return section(`F-Score ${score}`, `10-K for the year to ${longDay(f.fy_end)}, filed ${longDay(f.filed)}`, cells,
    open.length ? list : note("All nine checks passed."), more("All nine checks", all),
    f.computed < 9 ? note(`${f.computed} of 9 could be computed; * = a missing check counts as not passed.`) : null);
}
// Yahoo-style low→high range, Temper colours. Close is the freeze Friday price,
// never Yahoo's live "current". Average prefers mean, else median.
function priceTargetsRange(f, close, when) {
  const low = num(f.target_low) ? Number(f.target_low) : null;
  const high = num(f.target_high) ? Number(f.target_high) : null;
  if (low === null || high === null || high < low) return null;
  when = when || f.targets_retrieved_at || null;
  const mean = num(f.target_mean) ? Number(f.target_mean) : null;
  const median = num(f.target_median) ? Number(f.target_median) : null;
  const avg = mean !== null ? mean : median;
  const avgLabel = mean !== null ? "Average" : median !== null ? "Median" : null;
  const closePx = num(close) ? Number(close) : null;
  const points = [low, high];
  if (avg !== null) points.push(avg);
  if (closePx !== null) points.push(closePx);
  const lo = Math.min(...points);
  const hi = Math.max(...points);
  const span = hi - lo || 1;
  const pct = (v) => `${((v - lo) / span) * 100}%`;

  const wrap = el("div", "tk-mrow tk-targets");
  const head = el("div", "tk-mtop");
  head.append(el("span", "", "Price targets"));
  if (avg !== null && avgLabel && closePx !== null) {
    const gap = (avg - closePx) / closePx;
    head.append(el("b", "", `${gap >= 0 ? "+" : "−"}${Math.abs(gap * 100).toFixed(0)}% ${avgLabel.toLowerCase()} vs close`));
  }
  wrap.append(head);

  const chart = el("div", "tk-trange");
  chart.setAttribute("role", "img");
  const parts = [`low ${dollars(low)}`, `high ${dollars(high)}`];
  if (avg !== null) parts.push(`${avgLabel.toLowerCase()} ${dollars(avg)}`);
  if (closePx !== null) parts.push(`close ${dollars(closePx)}`);
  chart.setAttribute("aria-label", parts.join(", "));

  if (avg !== null && avgLabel) {
    const call = el("div", "tk-tcall up");
    call.style.left = pct(avg);
    call.append(el("b", "", dollars(avg)), el("span", "", avgLabel));
    chart.append(call);
  }
  const track = el("div", "tk-ttrack");
  track.append(el("i", "end", null), el("i", "end right", null));
  if (avg !== null) {
    const mark = el("i", "mark avg");
    mark.style.left = pct(avg);
    track.append(mark);
  }
  if (closePx !== null) {
    const mark = el("i", "mark close");
    mark.style.left = pct(closePx);
    track.append(mark);
  }
  chart.append(track);
  if (closePx !== null) {
    const band = el("div", "tk-tband");
    const call = el("div", "tk-tcall down");
    call.style.left = pct(closePx);
    call.append(el("b", "", dollars(closePx)), el("span", "", "Close"));
    band.append(call);
    chart.append(band);
  }
  const ends = el("div", "tk-tends");
  const left = el("div");
  left.append(el("b", "", dollars(low)), el("span", "", "Low"));
  const right = el("div");
  right.append(el("b", "", dollars(high)), el("span", "", "High"));
  ends.append(left, right);
  chart.append(ends);
  wrap.append(chart);
  const note = when
    ? `Yahoo targets, retrieved ${longDay(when)} · close is the freeze Friday price, not a live quote`
    : "Yahoo targets · close is the freeze Friday price, not a live quote";
  wrap.append(el("small", "", note));
  return wrap;
}
function analystsBox(c) {
  const f = c.research.factors;
  const a = c.research.analyst;
  const up = num(f.up_last_30_days) ? Number(f.up_last_30_days) : null;
  const down = num(f.down_last_30_days) ? Number(f.down_last_30_days) : null;
  const rev = el("div", "tk-mrow");
  const top = el("div", "tk-mtop");
  top.append(el("span", "", "EPS estimates, last 30 days"), el("b", "", up === null && down === null ? "n/a" : `${up ?? 0} up · ${down ?? 0} down`));
  rev.append(top);
  if ((up || 0) + (down || 0) > 0) {
    const split = el("div", "tk-split");
    split.setAttribute("role", "img");
    split.setAttribute("aria-label", `${up ?? 0} up, ${down ?? 0} down`);
    if (up) { const i = el("i", "up"); i.style.flex = String(up); split.append(i); }
    if (down) { const i = el("i", "down"); i.style.flex = String(down); split.append(i); }
    rev.append(split);
  }
  rev.append(el("small", "", "current fiscal year"));
  const sb = el("div", "tk-mrow");
  const sbTop = el("div", "tk-mtop");
  sbTop.append(el("span", "", "Strong buy"), el("b", "", num(f.analyst_total)
    ? `${num(f.strong_buy_count) ? f.strong_buy_count : "n/a"} of ${f.analyst_total} ratings${num(f.strong_buy) ? ` (${share(f.strong_buy)})` : ""}` : "n/a"));
  sb.append(...[sbTop, num(f.strong_buy) ? meter(f.strong_buy, 1, null, "soft") : null].filter(Boolean));
  const targets = priceTargetsRange(f, c.research.price, f.targets_retrieved_at || null);
  return section("Analysts", a.retrieved_at ? `Yahoo, retrieved ${longDay(a.retrieved_at)}` : "", rev, sb, targets);
}
function insidersBox(c) {
  const i = c.insiders;
  if (!i) return section("Insider trades", "", missing("ownership-signals.json"));
  const when = `Form 4, filed ${longDay(i.window.since)} – ${longDay(i.window.until)}`;
  if (!i.people.length) {
    return section("Insider trades", when, note(`No insider buys or sales of ${c.symbol} filed in these ${i.window.sessions || 21} sessions.`
      + (i.routine ? ` ${i.routine} routine rows (awards, exercises, tax withholding) are not counted.` : "")));
  }
  const legend = el("div", "tk-legend");
  for (const k of Object.keys(MONEY_LABEL).filter((kk) => i.totals[kk])) {
    const kind = TRADE_KINDS.find(([kk]) => kk === k);
    const s = el("span");
    if (kind) s.append(el("i", `tk-sw ${kind[2]}`));
    s.append(`${MONEY_SHORT[k][0].toUpperCase()}${MONEY_SHORT[k].slice(1)} ${money(i.totals[k])}`);
    legend.append(s);
  }
  const barTotal = (p) => sum(TRADE_KINDS.map(([k]) => p.money[k]));
  const max = Math.max(...i.people.map(barTotal), 1);
  const list = el("div", "tk-ins");
  for (const p of i.people) {
    const row = el("div", "tk-ins-row");
    const who = el("div", "tk-who");
    const name = el("div");
    name.append(el("strong", "", p.name), el("span", "", p.role));
    who.append(name, el("b", "", money(sum(Object.values(p.money)))));
    row.append(who);
    if (barTotal(p) > 0) {
      const bar = el("div", "tk-stackbar");
      bar.style.width = `${(barTotal(p) / max) * 100}%`;
      for (const [k, label, cls] of TRADE_KINDS) {
        if (!(num(p.money[k]) && p.money[k] > 0)) continue;
        const seg = el("i", cls);
        seg.style.flex = String(p.money[k]);
        seg.title = `${label}: ${money(p.money[k])}`;
        bar.append(seg);
      }
      row.append(bar);
    }
    row.append(el("small", "", [p.dates && `traded ${p.dates}`, p.holding].filter(Boolean).join(" · ")));
    list.append(row);
  }
  const detail = el("div", "tk-ins-detail");
  for (const p of i.people) {
    const row = el("div");
    row.append(el("strong", "", p.name), el("div", "", p.actions.join("; ")));
    const extra = [p.plan, p.history].filter(Boolean).join(" · ");
    if (extra) row.append(el("small", "", extra));
    detail.append(row);
  }
  return section("Insider trades", when, el("p", "tk-lead", i.headline), legend, list,
    more(`Each person: amounts by kind, 10b5-1 plan dates, trading history`, detail),
    i.routine ? note(`${i.routine} routine rows (awards, exercises, tax withholding) are not counted.`) : null,
    i.toCheck ? note(`${i.toCheck} rows are still to be checked and are left out of the amounts.`) : null);
}
function stakesBox(c) {
  const s = c.stakes;
  if (!s) return section("5%+ holders", "", missing("ownership-signals.json"));
  const when = `Schedule 13D/13G, filed ${longDay(s.window.since)} – ${longDay(s.window.until)}`;
  if (!s.rows.length) {
    const slim = el("div", "tk-slim");
    slim.append(el("b", "", "5%+ holders (13D / 13G)"), el("span", "", `None filed about ${c.symbol} from ${longDay(s.window.since)} to ${longDay(s.window.until)}.`));
    return slim;
  }
  const list = el("ul", "tk-people");
  for (const r of s.rows) {
    const li = el("li");
    li.append(el("strong", "", r.holder), el("span", "tk-role", `${r.form} · filed ${longDay(r.day)}`));
    li.append(el("div", "", r.exit ? `now 5% or less (${num(r.pct) ? `${Number(r.pct).toFixed(1)}%` : "n/a"})`
      : `${num(r.pct) ? `${Number(r.pct).toFixed(1)}%` : "n/a"} of the class · ${count(r.shares)} shares${r.event ? ` · as of ${longDay(r.event)}` : ""}`));
    if (r.purpose) li.append(el("small", "", `Stated purpose: ${r.purpose}`));
    if (r.url) li.append(link("Filing ↗", r.url, true));
    list.append(li);
  }
  return section("5%+ holders", when, list);
}
function fundsBox(c) {
  const f = c.funds;
  if (!f) return section("Funds (13F)", "", missing("ticker-funds.json") || note("Not built yet."));
  const through = f.filings_through ? ` · EDGAR filings through ${longDay(f.filings_through)}` : "";
  const when = `quarter to ${longDay(f.quarter)}, filing deadline ${longDay(f.deadline)}${through}`;
  if (!f.linked) return section("Funds (13F)", when, note(`${c.symbol} is not linked to a security in this quarter's 13F filings.`));
  const changed = num(f.shares_prev) && f.shares_prev > 0 ? `${pct(f.shares_now / f.shares_prev - 1)} vs ${day(f.previous)}${f.split_adjusted ? " (split-adjusted)" : ""}` : "";
  const parts = [facts([
    ["Managers holding", num(f.holders_prev) ? `${whole(f.holders_prev)} → ${whole(f.holders_now)}` : whole(f.holders_now),
      `${num(f.holders_prev) ? `${day(f.previous)} → ${day(f.quarter)} · ` : ""}of ${whole(f.continuing || 0)} that filed both quarters`],
    ["Shares held", count(f.shares_now), [changed, `${money(f.value_now)} at the quarter-end price the filers report`].filter(Boolean).join(" · ")],
  ])];
  if (num(f.new)) {
    const out = sum([f.cut, f.exited]), inn = sum([f.new, f.added]), side = Math.max(out, inn, 1);
    const flow = el("div", "tk-flow");
    flow.setAttribute("role", "img");
    flow.setAttribute("aria-label", `${f.exited} sold out, ${f.cut} cut, ${f.new} new, ${f.added} added`);
    const l = el("div", "l"), r = el("div", "r");
    const seg = (value, cls) => { const s = el("i", cls); s.style.width = `${(Number(value || 0) / side) * 100}%`; s.title = String(value); return s; };
    l.append(seg(f.exited, "exited"), seg(f.cut, "cut"));
    r.append(seg(f.new, "new"), seg(f.added, "added"));
    flow.append(l, r);
    const key = el("div", "tk-flow-key");
    key.append(el("div", "", `${whole(f.exited)} sold out · ${whole(f.cut)} cut`), el("div", "", `${whole(f.new)} new · ${whole(f.added)} added`));
    const box = el("div");
    box.append(flow, key);
    parts.push(box);
  }
  const lists = [["Largest increases", f.top_added || [], "up"], ["Largest decreases", f.top_cut || [], "down"]].filter(([, people]) => people.length);
  if (lists.length) {
    const scale = Math.max(...lists.flatMap(([, people]) => people.flatMap((p) => [Number(p.before) || 0, Number(p.after) || 0])), 1);
    const at = (v) => `${((Number(v) || 0) / scale) * 100}%`;
    const box = el("div", "tk-db");
    for (const [title, people, cls] of lists) {
      box.append(el("h4", "", title));
      for (const p of people) {
        const row = el("div", `tk-db-row ${cls}`);
        const name = el("span", "tk-db-name", p.name);
        if (num(p.value) && p.after) name.append(el("small", "", ` · ${money(p.value)}`));
        const bar = el("div", "tk-db-bar");
        const segment = el("i", "seg");
        segment.style.left = at(Math.min(p.before || 0, p.after || 0));
        segment.style.width = at(Math.abs((p.after || 0) - (p.before || 0)));
        const before = el("i", "before");
        before.style.left = at(p.before);
        const after = el("i", "after");
        after.style.left = at(p.after);
        bar.append(segment, before, after);
        row.title = `${p.name}: ${p.before ? `${count(p.before)} shares` : "no shares"} on ${longDay(f.previous)}, ${p.after ? count(p.after) : "none (sold out)"} on ${longDay(f.quarter)}`;
        row.append(name, bar, el("span", "tk-db-val", `${p.before ? count(p.before) : "none"} → ${p.after ? count(p.after) : "none"}`));
        box.append(row);
      }
    }
    box.append(note(`One scale for both lists, 0 to ${count(scale)} shares. ○ ${day(f.previous)} · ● ${day(f.quarter)}.`));
    parts.push(more(`Largest increases and decreases by manager, ${day(f.previous)} → ${day(f.quarter)}`, box));
  }
  if (f.left_out) parts.push(note(`${f.left_out} manager${f.left_out === 1 ? "" : "s"} left out: the reported value did not match the shares.`));
  return section("Funds (13F)", when, ...parts);
}
function aboutBox(c) {
  const box = el("details", "tk-about");
  box.append(el("summary", "", "About the data"));
  const ul = el("ul");
  const lines = [
    "Price: adjusted daily closes to the freeze Friday, the same day as the Research snapshot. No line when fewer than half the days have a close or a one-day move is beyond 3× (a split mix-up in the price data).",
    "Price chart: both lines share one scale of change since the first close, so the gap between them is the difference in return; the left axis labels it in the stock's dollars, the right axis in QQQ's. Marks are SEC filing days, when the market could know; a Form 4 is due within two business days of the trade. Hover, or focus the chart and use the arrow keys, to read each day.",
    "Valuation: price / earnings is market value over trailing net income; EV / operating income is the inverse of OI / EV on Research. Neither is shown for a loss.",
    "Insider trades include officers, directors and 10% owners. A 10b5-1 plan is a trading plan set in advance.",
    "13D: an active holder, filed within 5 business days. 13G: a passive holder or institution, filed within 5 business days to 45 days after the quarter.",
    "13F: managers with $100M+ report long positions within 45 days of each quarter end; no short positions. One manager can combine many funds and client accounts, so a change can be flows, not a decision. SEC publishes these data sets every three months; managers whose table in them is incomplete are left out.",
    "Volume: normal is the average of the 63 sessions before the last 21. Up-day share is volume on days the price rose, out of volume on days it rose or fell; above 50% means on-balance volume (OBV) rose.",
    "F-Score: Piotroski's nine financial-health checks. Context, not a signal.",
    "Decision tape: Revision is Yahoo 30-day EPS estimate changes for the current fiscal year from the weekly freeze. A fact, not a score.",
  ];
  ul.append(...lines.map((t) => el("li", "", t)));
  box.append(ul);
  return box;
}
// Each dataset as the page used it whole: its own metadata plus this ticker's entries. A ticker
// file from another build is ignored, so a stale file never mixes with the current metadata.
function withShard(shared, shard) {
  if (!shared || shared.schema !== "ticker-shards-1") return {};
  const parts = shard && shard.schema === "ticker-shards-1" && shard.build_id === shared.build_id ? shard.data || {} : {};
  return Object.fromEntries(Object.entries(shared.data || {}).filter(([name]) => SHARD_KEYS[name]).map(([name, meta]) =>
    [name, { ...meta, ...Object.fromEntries(SHARD_KEYS[name].map((key) => [key, (parts[name] || {})[key] || {}])) }]));
}
// Draws at once when the ticker's file is already here (or not needed); otherwise fetches it
// first. A newer request wins: an older fetch that lands late does not redraw.
function render() {
  const ticket = ++state.ticket;
  const symbol = norm($("tk-query").value);
  if (!symbol || !state.data.shared || state.shards.has(symbol)) return draw(state.shards.get(symbol) || null);
  fetch(`./ticker/${encodeURIComponent(symbol)}.json`, { cache: "no-cache" })
    .then((r) => (r.ok ? r.json() : null)).catch(() => null)
    .then((shard) => {
      state.shards.set(symbol, shard);
      if (ticket === state.ticket) draw(shard);
    });
}
function draw(shard) {
  const query = $("tk-query").value;
  const out = $("tk-out");
  const c = card({ ...state.data, ...withShard(state.data.shared, shard) }, query);
  if (document.body) {
    if (document.body.classList) {
      document.body.classList.add("ticker-page");
      document.body.classList.toggle("tk-empty", !c);
    } else {
      document.body.className = c ? "ticker-page" : "ticker-page tk-empty";
    }
  }
  if (!c) {
    document.title = "Temper Lab — Ticker";
    out.replaceChildren(starters());
    return;
  }
  if (!c.found) {
    out.replaceChildren(note(`${c.symbol} is not in the saved data (${(state.data.own?.checked?.rows || []).length.toLocaleString("en-US")} SEC filers checked).`));
    return;
  }
  document.title = `Temper Lab — ${c.symbol}`;
  const research = c.research
    ? band("tk-business", "The business", `Research snapshot, week of ${longDay(c.research.as_of)}`, "biz",
      stack(financialsBox(c), quietFactsBox(c), businessHistoryBox(c)), stack(fscoreBox(c), analystsBox(c)))
    : [];
  out.replaceChildren(headerBox(c), ...[tapeBox(c), glanceBox(c)].filter(Boolean),
    ...band("tk-price", "Price and trading", "", "wide", priceBox(c), stack(volumeBox(c), insightsBox(c), shortBox(c))),
    ...research,
    ...(c.research ? band("tk-implies", "What the price implies", "Arithmetic on dated filings, not a forecast",
      "wide", ...impliesBoxes(c)) : []),
    ...band("tk-owners", "Who owns and trades it", "SEC Form 4, 13D/13G and 13F filings", "own",
      stack(insidersBox(c), stakesBox(c)), fundsBox(c)),
    ...(c.potential ? band("tk-early", "Early-stage research file", `Week of ${longDay(c.potential.as_of || c.research?.as_of)}`, "early", earlyStageBox(c)) : []),
    aboutBox(c), commentary("Facts with their dates, not a buy or sell call."));
}
function launchRow(symbol, nameText, metaText, metaCls, rank) {
  const li = el("li");
  const a = el("a", "tk-lp-row");
  a.href = `./ticker.html?t=${encodeURIComponent(symbol)}`;
  a.addEventListener("click", (e) => {
    if (!e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
      e.preventDefault();
      go(symbol);
    }
  });
  const sym = el("span", "tk-lp-sym");
  if (rank !== undefined && rank !== null) sym.append(el("span", "tk-lp-rank", `#${rank}`), el("span", "", symbol));
  else sym.textContent = symbol;
  a.append(sym, el("span", "tk-lp-name", nameText || ""), el("span", `tk-lp-meta ${metaCls}`, metaText || ""));
  li.append(a);
  return li;
}
function launchCard(title, sub, rows, footText, footHref) {
  const sec = el("section", "tk-lp-card");
  const head = el("div", "tk-lp-head");
  head.append(el("h2", "", title), sub ? el("small", "", sub) : null);
  const ul = el("ul", "tk-lp-list");
  ul.append(...rows);
  const foot = el("a", "tk-lp-foot", footText);
  foot.href = footHref;
  sec.append(head, ul, foot);
  return sec;
}
function starters() {
  const box = el("div", "tk-start");
  const desk = state.data.desk || {};
  const own = state.data.own || {};
  const earn = state.data.earnings || {};
  const chip = (symbol) => {
    const b = el("button", "tk-chip-btn", symbol);
    b.type = "button";
    b.addEventListener("click", () => go(symbol));
    return b;
  };

  // Prominent search hero
  const hero = el("section", "tk-hero");
  const hHead = el("div", "tk-hero-head");
  const checkedN = (own.checked && Array.isArray(own.checked.rows)) ? own.checked.rows.length : Object.keys(desk.companies || {}).length;
  const subParts = [checkedN ? `${checkedN.toLocaleString("en-US")} US filers` : "", desk.as_of ? `snapshot ${longDay(desk.as_of)}` : ""].filter(Boolean);
  hHead.append(el("h1", "", "Ticker lookup"), subParts.length ? el("span", "tk-hero-sub", subParts.join(" · ")) : null);

  const form = el("form", "tk-hero-form");
  form.setAttribute("role", "search");
  const inp = el("input");
  inp.setAttribute("list", "tk-symbols");
  inp.setAttribute("autocomplete", "off");
  inp.setAttribute("spellcheck", "false");
  inp.setAttribute("aria-label", "Ticker");
  inp.setAttribute("placeholder", "Ticker, e.g. ANF, MU, NVDA");
  const btn = el("button", "", "Open dossier");
  btn.type = "submit";
  form.append(inp, btn);
  form.addEventListener("submit", (e) => { e.preventDefault(); go(inp.value); });

  const names = globalThis.TLWatch ? globalThis.TLWatch.list().map((i) => i.symbol).sort() : [];
  hero.append(hHead, el("p", "tk-hero-hint", names.length ? "Type a ticker, or pick one from your watchlist:" : "Type a ticker, e.g. UBER."), form);
  box.append(hero);

  // Watchlist quick bar (when user has saved names)
  if (names.length) {
    const wbar = el("section", "tk-watch-bar");
    wbar.append(el("strong", "", `Watchlist (${names.length})`), ...names.map(chip));
    box.append(wbar);
  }

  // 3-column live launchpad cards from already-loaded data
  const cards = [];
  const shortlistAll = ((desk.setups || {}).composite || {}).results || [];
  if (shortlistAll.length) {
    const rows = shortlistAll.slice(0, 8).map((r) => {
      const co = (desk.companies || {})[r.symbol] || {};
      const px = num(co.price) ? dollars(co.price) : "";
      return launchRow(r.symbol, r.name || co.name || "", px, "price", r.rank);
    });
    cards.push(launchCard("Top Shortlist", desk.as_of ? `Week of ${day(desk.as_of)}` : "", rows, `All ${shortlistAll.length} Shortlist names →`, "./"));
  }

  const buys = (own.companies || [])
    .map((co) => {
      const insM = (co.money_by && co.money_by.insider) || sumPeopleMoney(co, true);
      const buyAmt = Number((insM && insM.buy) || 0);
      return { symbol: co.symbol, name: co.name, buyAmt, filed: co.latest_filing_day || "", eligible: co.eligible };
    })
    .filter((x) => x.eligible !== false && x.buyAmt >= 100000)
    .sort((a, b) => String(b.filed).localeCompare(String(a.filed)) || b.buyAmt - a.buyAmt)
    .slice(0, 8);
  if (buys.length) {
    const rows = buys.map((b) => launchRow(b.symbol, b.name, [money(b.buyAmt), day(b.filed)].filter(Boolean).join(" · "), "buy"));
    cards.push(launchCard("Fresh insider buys", own.window && own.window.until ? `To ${day(own.window.until)}` : "", rows, "All SEC Insights →", "./insights.html"));
  }

  const upcoming = Object.entries(earn.companies || {})
    .map(([sym, info]) => ({ symbol: sym, name: info.name || ((desk.companies || {})[sym] || {}).name || "", date: info.date, timing: info.timing, cap: Number(info.market_cap || 0) }))
    .filter((x) => x.date)
    .sort((a, b) => a.date.localeCompare(b.date) || b.cap - a.cap)
    .slice(0, 8);
  if (upcoming.length) {
    const rows = upcoming.map((e) => {
      const t = e.timing === "before open" ? "BMO" : e.timing === "after close" ? "AMC" : "";
      return launchRow(e.symbol, e.name, [day(e.date), t].filter(Boolean).join(" · "), "earn");
    });
    const wSub = earn.window && earn.window.from && earn.window.to ? `${day(earn.window.from)}–${day(earn.window.to)}` : "";
    cards.push(launchCard("Reporting next", wSub, rows, "Full earnings calendar →", "./market-mood.html"));
  }

  if (cards.length) {
    const grid = el("div", "tk-lp-grid");
    grid.append(...cards);
    box.append(grid);
  }

  // Early-stage research files moved here from Research (Oct 2026): unranked,
  // kept in researcher mode (?mode=0) via data-note.
  const tracked = trackedEarlyStage(desk);
  if (tracked.length) {
    const byStatus = new Map();
    for (const row of tracked) byStatus.set(row.status, [...(byStatus.get(row.status) || []), row.symbol]);
    const counts = [...byStatus].map(([status, list]) => `${list.length} ${status}`).join(" · ");
    const list = el("div", "tk-early-list");
    for (const [status, symbols] of byStatus) {
      list.append(el("h3", "", `${status[0].toUpperCase()}${status.slice(1)} (${symbols.length})`), ...symbols.map(chip));
    }
    const early = more(`Early-stage names with a research file: ${counts}. No rank, no score.`, list);
    early.className = "tk-early-box";
    if (early.setAttribute) early.setAttribute("data-note", "");
    box.append(early);
  }
  return box;
}
function trackedEarlyStage(desk) {
  return Object.entries((desk && desk.companies) || {})
    .filter(([, company]) => company && company.potential && company.potential.status)
    .map(([symbol, company]) => ({ symbol, status: String(company.potential.status) }))
    .sort((a, b) => a.status.localeCompare(b.status) || a.symbol.localeCompare(b.symbol));
}
// The early-stage research file (moved from the Research page's Potential view):
// funding, dilution, sourced reviews and milestones for a tracked company that
// is usually loss-making. Context only; no rank, score or predictive claim.
function earlyStageBox(c) {
  const p = c.potential;
  const f = p.funding || {};
  const box = el("div", "tk-box tk-early");
  box.append(el("p", "tk-note", `Status: ${p.status || "unknown"}. ${p.validation || "Experimental research context; no predictive validation claimed."}`));
  const facts = el("dl", "tk-facts");
  const fact = (label, value) => facts.append(el("dt", "", label), el("dd", "", value));
  const runway = num(f.runway_months) ? `${Number(f.runway_months).toFixed(1)} months` : f.complete === false ? "Not computed: inputs incomplete" : "Not applicable";
  fact("Revenue, last 12 months", money(p.ttm_revenue));
  fact("Operating cash flow, last 12 months", money(p.ttm_operating_cash_flow));
  fact("Cash only (an incomplete funding measure)", money(p.cash_only));
  if (num(f.available_funds)) fact("Cash + short-term investments, less restrictions and near-term debt", money(f.available_funds));
  if (num(f.monthly_burn)) fact("Monthly operating burn + cash capex", money(f.monthly_burn));
  fact("Months of funding at a constant burn", runway);
  if (num(f.long_term_investments)) fact("Long-term investments (left out of the months)", money(f.long_term_investments));
  if (f.period_end) fact("Funding figures to", longDay(f.period_end));
  fact("Shares outstanding vs a year before", p.shares && num(p.shares.change)
    ? `${pct(p.shares.change)} (${longDay(p.shares.from)} → ${longDay(p.shares.to)})` : "Unknown: needs comparable counts and no split between them");
  const review = p.review || null;
  fact("Sourced review of debt, dilution and going concern", review
    ? [review.debt_review, review.dilution_review, review.going_concern_review].filter(Boolean).join(" · ") || "Recorded without detail"
    : "Not reviewed yet");
  fact("Growth graduation", p.growth_promotion && p.growth_promotion.confirmed
    ? "Passed the Growth gates two quarters running" : "Not confirmed for two quarters running");
  box.append(facts);
  if (review && review.notes) box.append(el("p", "tk-note", review.notes));
  if (review && /^https:\/\//.test(review.source_url || "")) {
    const line = el("p", "tk-note");
    const link = el("a", "", "Review source");
    link.href = review.source_url;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    line.append(link, el("span", "", review.source_date ? ` · ${longDay(review.source_date)}` : ""));
    box.append(line);
  }
  const milestones = (review && review.milestones) || [];
  if (milestones.length) {
    const ul = el("ul", "tk-list");
    for (const m of milestones) {
      const li = el("li", "", `${m.target_date || "No date"} · ${m.state || ""} · ${m.description || ""}${m.date_basis ? ` (${m.date_basis})` : ""}`);
      if (/^https:\/\//.test(m.source_url || "")) {
        const link = el("a", "", " Source");
        link.href = m.source_url;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        li.append(link);
      }
      ul.append(li);
    }
    box.append(el("h3", "", "Milestones"), ul);
  }
  const reasons = p.reasons || [];
  box.append(el("h3", "", "Evidence still needed"));
  const need = el("ul", "tk-list");
  need.append(...(reasons.length ? reasons : ["No rule flagged; still experimental."]).map((r) => el("li", "", r)));
  box.append(need);
  const history = p.history || [];
  if (history.length) {
    const ul = el("ul", "tk-list");
    ul.append(...history.map((h) => el("li", "", `${day(h.period_end)} · revenue ${money(h.revenue)} · ${num(h.revenue_yoy) ? `${pct(h.revenue_yoy)} year on year` : "no comparison"} · gross margin ${level(h.gross_margin)} · filed ${day(h.filed)}`)));
    box.append(more(`Revenue by quarter (${history.length})`, ul));
  }
  box.append(el("p", "tk-note", [f.basis, f.commitments_note].filter(Boolean).join(" ")));
  return box;
}
function go(query) {
  $("tk-query").value = norm(query);
  const url = new URL(location.href);
  if (norm(query)) url.searchParams.set("t", norm(query)); else url.searchParams.delete("t");
  history.replaceState(null, "", url);
  render();
}
function setup() {
  const symbols = new Set(Object.keys(state.data.desk?.companies || {}));
  const own = state.data.own;
  if (own && own.checked) {
    const i = own.checked.fields.indexOf("symbols");
    for (const r of own.checked.rows) for (const s of r[i] || []) symbols.add(s);
  }
  $("tk-symbols").replaceChildren(...[...symbols].sort().map((s) => { const o = el("option"); o.value = s; return o; }));
  $("tk-form").addEventListener("submit", (e) => { e.preventDefault(); go($("tk-query").value); });
  if (globalThis.TLWatch) globalThis.TLWatch.onChange(() => { if (!norm($("tk-query").value)) render(); });
  const built = [state.data.desk && `Research ${longDay(state.data.desk.as_of)}`, own && `Insights to ${longDay(own.window?.until)}`].filter(Boolean);
  $("tk-built").textContent = built.join(" · ");
  $("tk-status").hidden = true;
  $("tk-query").value = norm(new URLSearchParams(location.search).get("t"));
  render();
}
function start() {
  if (typeof location === "object" && location.protocol === "http:" && /(^|\.)temper-lab\.com$/i.test(location.hostname || "") && typeof location.replace === "function") {
    location.replace(`https://${location.host}${location.pathname || ""}${location.search || ""}${location.hash || ""}`);
    return;
  }
  const names = Object.keys(FILES);
  Promise.allSettled(names.map((k) => fetch(FILES[k], { cache: "no-cache" }).then(async (r) => {
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const raw = await r.text();
    if (k === "desk" && globalThis.crypto?.subtle) {
      const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(raw));
      state.data.deskSha256 = Array.from(new Uint8Array(digest), (v) => v.toString(16).padStart(2, "0")).join("");
    }
    return JSON.parse(raw);
  }))).then((results) => {
    results.forEach((r, i) => {
      if (r.status === "fulfilled") state.data[names[i]] = r.value;
      else state.missing.push(FILES[names[i]].slice(2));
    });
    if (state.data.own && state.data.own.schema !== "ownership-signals-1") { state.missing.push("ownership-signals.json"); delete state.data.own; }
    if (state.data.shared && state.data.shared.schema !== "ticker-shards-1") { state.missing.push("ticker-shared.json"); delete state.data.shared; }
    if (!state.data.desk && !state.data.own) throw new Error("no data");
    setup();
  }).catch((error) => {
    console.error("Ticker page could not load:", error);
    const status = $("tk-status");
    status.textContent = "The ticker data could not be loaded. Try again later.";
    status.classList.add("error");
  });
}
start();
