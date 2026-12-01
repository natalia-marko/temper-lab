"use strict";
// Insights: who bought and sold each company's shares, from SEC Form 4, 5, and 13D/13G.
// Reads ownership-signals.json only. Every value from the data is set with
// textContent; nothing is parsed as HTML. Links go to sec.gov or this site only.

const SCHEMA = "ownership-signals-1";
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const INSIDER = new Set(["CEO", "CFO", "Officer", "Director"]);
const EXEC = new Set(["CEO", "CFO", "Officer"]);
const ROLE_ORDER = ["CEO", "CFO", "Officer", "Director", "10% owner", "Other"];
const ROLE_WORD = { Officer: "officer", Director: "director", "10% owner": "10% owner", Other: "other filer" };
const ROUTINE_LABEL = { grant: "award", exercise: "exercise", tax_withholding: "tax withholding", gift: "gift", other: "other row" };
const MONEY_LABEL = {
  buy: "bought", buy_plan: "bought under a 10b5-1 plan", buy_private: "bought privately or in an offering",
  sell_no_plan: "sold without a 10b5-1 plan", sell_plan: "sold under a 10b5-1 plan", sell_tax: "sold to cover tax",
  sell_private: "sold privately", transfer: "moved between related holders",
};
const KEYS = {
  buy: ["buy", "buy_plan"], discretionary: ["sell_no_plan"], planned: ["sell_plan", "sell_tax"],
  holder: ["buy", "buy_plan", "sell_no_plan", "sell_plan"], other: ["transfer", "buy_private", "sell_private"],
};
const VIEWS = [
  { key: "all", label: "All", head: "Amount", vsHead: "vs paid", sort: "signal",
    note: "Form 4 buying and selling by insiders and big holders, most informative first." },
  { key: "buy", label: "Buys", head: "Bought", vsHead: "vs paid", sort: "evidence",
    note: "Officers and directors buying their company's shares (Form 4), most checks met first." },
  { key: "sell", label: "Sells", head: "Sold", vsHead: "vs sold", sort: "amount",
    note: "Officers and directors selling (Form 4): sales without a 10b5-1 plan first, then plan or tax sales." },
  { key: "holders", label: "Funds & 10%", head: "Traded", vsHead: "vs trade", sort: "amount",
    note: "Shares bought or sold by funds and 10% owners (Form 4), in dollars. A different motive from executives." },
  { key: "stakes", label: "5%+ Stakes", head: "Stake", vsHead: "Event", sort: "signal",
    note: "Who reports owning 5% or more (Schedule 13D/13G): new stakes, changes and exits, in percent. Reports, not trades." },
];
const HISTORY_KEYS = ["buy", "buy_plan", "sell_no_plan", "sell_plan"];
const OTHER = { key: "other", label: "Not counted", head: "Moved", vsHead: "—", sort: "amount" };
const SORTS = { signal: "Signal type", evidence: "Checks 3 → 0", vspaid: "Most below paid", amount: "Amount", newest: "Newest filing" };
// "Signal type" lists the most informative kind first: insider buys (clusters, then single
// buys), sales without a plan, big holders, then planned or routine sales. A fixed order, not a score.
const SIGNAL_RANK = { "Group buy, incl. officer": 0, "Group buy, directors": 1, "Officer buy": 2, "Director buy": 3,
  "Sale, no plan": 4, "Fund/10% owner buy": 5, "Fund/10% owner sale": 5, "Plan or tax sale": 6,
  "Automatic dividend reinvestment": 6,
  // 5%+ stakes tab only.
  "New stake, active (13D)": 0, "Switched to active (13D)": 0, "Stake change (13D)": 1,
  "New stake, passive (13G)": 2, "Stake change (13G)": 3, "Below 5%": 4 };
const PAGE = 50;
const state = {
  view: "all", sort: "signal", lens: null, eligible: true, lists: false, watch: false, watched: [],
  fresh: false, query: "", shown: PAGE, data: null, selected: null, currentList: [],
};
const $ = (id) => document.getElementById(id);

// ---------- formatting ----------
function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}
function fmtList(item) {
  return String(item || "").replace(/^Strength\b/, "Hot tape");
}
function fmtLists(items) {
  return (items || []).map(fmtList);
}
function money(value) {
  const v = Number(value) || 0;
  if (v >= 1e9) return `$${(v / 1e9).toFixed(1)}B`;
  if (v >= 999500) return `$${(v / 1e6).toFixed(1)}M`;
  if (v >= 1000) return `$${Math.round(v / 1e3)}K`;
  return `$${Math.round(v)}`;
}
function price(value) {
  return value === null || value === undefined ? "" : `$${Number(value).toFixed(2)}`;
}
function pct(value, digits = 1) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return "";
  const v = Number(value) * 100;
  return `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(digits)}%`;
}
function capPct(value, cap) {
  const v = Number(value) || 0, c = Number(cap) || 0;
  if (v <= 0 || c <= 0) return "";
  const p = (v / c) * 100;
  return p < 0.01 ? "<0.01%" : `${p.toFixed(2)}%`;
}
function move1m(ctx) {
  if (!ctx) return null;
  if (ctx.move_1m !== null && ctx.move_1m !== undefined && Number.isFinite(Number(ctx.move_1m))) return Number(ctx.move_1m);
  const c = ctx.chart;
  if (Array.isArray(c) && c.length >= 22 && c[c.length - 22] && c[c.length - 1]) {
    return c[c.length - 1] / c[c.length - 22] - 1;
  }
  return null;
}
function day(iso) {
  const [, month, date] = String(iso || "").split("-");
  return month ? `${Number(date)} ${MONTHS[Number(month) - 1]}` : "";
}
function longDay(iso) {
  const [year] = String(iso || "").split("-");
  return year ? `${day(iso)} ${year}` : "";
}
function span(first, last) {
  if (!first) return "";
  if (first === last || !last) return day(first);
  const [, m1] = first.split("-");
  const [, m2, d2] = last.split("-");
  return m1 === m2 ? `${Number(first.split("-")[2])}–${Number(d2)} ${MONTHS[Number(m2) - 1]}` : `${day(first)}–${day(last)}`;
}
function addDays(iso, n) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
function daysBetween(a, b) {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 864e5);
}
function secUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname === "www.sec.gov" ? url.href : null;
  } catch { return null; }
}
function sum(m, keys) {
  return keys.reduce((total, key) => total + ((m || {})[key] || 0), 0);
}
function plural(n, word, many) {
  return `${n} ${n === 1 ? word : (many || `${word}s`)}`;
}

// ---------- facts per company ----------
function insiderMoney(c) { return (c.money_by || {}).insider || {}; }
function holderMoney(c) { return (c.money_by || {}).holder || {}; }
function peopleWith(company, keys, insiders) {
  return (company.people || []).filter((p) => keys.some((k) => (p.money || {})[k])
    && (insiders === null || INSIDER.has(p.role) === insiders));
}
function reinvestedAmount(company, sig) {
  if (!sig.keys) return 0;
  return peopleWith(company, sig.keys, sig.insiders).reduce((n, p) => n + sum(p.automatic_reinvestment, sig.keys), 0);
}
function buyEvidence(p) { return p.buy_evidence_usd ?? sum(p.money, KEYS.buy); }
// The kind of event a row shows in a view. Facts only: role, plan, several buyers.
function signal(company, view) {
  if (view === "stakes") return stakeSignal(company);
  const ins = insiderMoney(company);
  const buys = sum(ins, KEYS.buy), discretionary = sum(ins, KEYS.discretionary), planned = sum(ins, KEYS.planned);
  const held = sum(holderMoney(company), KEYS.holder);
  const pick = view === "all" ? (buys ? "buy" : discretionary ? "discretionary" : held ? "holder" : planned ? "planned" : "other")
    : view === "buy" ? "buy" : view === "sell" ? (discretionary ? "discretionary" : "planned")
      : view === "holders" ? "holder" : "other";
  if (pick === "buy") {
    const buyers = peopleWith(company, KEYS.buy, true);
    if (buyers.length && buyers.every((p) => !buyEvidence(p))) {
      return { kind: "buy", side: "routine", keys: KEYS.buy, insiders: true, text: "Automatic dividend reinvestment" };
    }
    const exec = buyers.some((p) => EXEC.has(p.role) && buyEvidence(p));
    const several = ((company.flags || {}).buyers_within_10_sessions || 0) >= 2;
    return { kind: "buy", side: "buy", keys: KEYS.buy, insiders: true,
      text: several ? (exec ? "Group buy, incl. officer" : "Group buy, directors") : (exec ? "Officer buy" : "Director buy") };
  }
  if (pick === "discretionary") return { kind: "discretionary", side: "sell", keys: KEYS.discretionary, insiders: true, text: "Sale, no plan" };
  if (pick === "planned") return { kind: "planned", side: "routine", keys: KEYS.planned, insiders: true, text: "Plan or tax sale" };
  if (pick === "holder") {
    const h = holderMoney(company);
    const buying = sum(h, KEYS.buy) >= sum(h, ["sell_no_plan", "sell_plan"]);
    return { kind: "holder", side: "holder", keys: KEYS.holder, insiders: false, text: buying ? "Fund/10% owner buy" : "Fund/10% owner sale" };
  }
  const m = company.money || {};
  return { kind: "other", side: "routine", keys: KEYS.other, insiders: null,
    text: m.transfer ? "Transfer" : (m.buy_private || m.sell_private) ? "Private trade" : "Routine filings" };
}
function signalRank(sig) {
  return SIGNAL_RANK[sig.text] ?? 7;
}

// ---------- 5%+ stakes (Schedule 13D/13G) ----------
const RULE_WORD = { b: "institution, Rule 13d-1(b)", c: "passive investor, Rule 13d-1(c)", d: "exempt holder, Rule 13d-1(d)" };
const TYPE_WORD = { BD: "broker-dealer", BK: "bank", IC: "insurance company", IV: "investment company", IA: "investment adviser",
  EP: "benefit plan or endowment", HC: "parent holding company", SA: "savings association", CP: "church plan",
  CO: "corporation", PN: "partnership", IN: "individual", FI: "non-U.S. institution", OO: "other" };
// One chain per holder: its filings in the window, oldest first.
function stakeChains(company) {
  const chains = new Map();
  for (const s of [...(company.stakes || [])].sort((a, b) => String(a.day).localeCompare(String(b.day)))) {
    if (!chains.has(s.lead)) chains.set(s.lead, []);
    chains.get(s.lead).push(s);
  }
  return [...chains.entries()].map(([lead, filings]) => {
    const first = filings[0], last = filings[filings.length - 1];
    const fresh = filings.find((f) => f.amendment === null || f.amendment === undefined);
    const label = last.exit ? "Below 5%"
      : new Set(filings.map((f) => f.kind)).size > 1 && last.kind === "13D" ? "Switched to active (13D)"
        : fresh ? (fresh.kind === "13D" ? "New stake, active (13D)" : "New stake, passive (13G)") : `Stake change (${last.kind})`;
    return { lead, label, first, last, filings };
  });
}
function mainChain(company) {
  return stakeChains(company).sort((a, b) => signalRank({ text: a.label }) - signalRank({ text: b.label })
    || String(b.last.day).localeCompare(String(a.last.day)))[0] || null;
}
function stakeSignal(company) {
  const chain = mainChain(company);
  return { kind: "stake", side: "holder", keys: [], insiders: false, chain,
    text: chain ? chain.label : "5%+ stake", filed: chain ? chain.first.day : null };
}
function pctText(value) {
  return value === null || value === undefined ? "" : `${Number(value).toFixed(1)}%`;
}
function count(value) {
  const n = Number(value) || 0;
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `${Math.round(n / 1e3)}K`;
  return String(Math.round(n));
}
function holderType(stake, name) {
  const h = (stake.holders || []).find((x) => x.name === name) || (stake.holders || [])[0];
  return h ? (TYPE_WORD[h.type] || "") : "";
}
function stakeKindText(stake) {
  if (stake.kind === "13D") return "13D: not filed as passive";
  const rules = (stake.rules || []).map((r) => RULE_WORD[r]).filter(Boolean);
  return `13G: ${rules.join("; ") || "passive"}`;
}
function amount(company, sig) {
  if (sig.kind === "stake") return sig.chain ? Number(sig.chain.last.pct) || 0 : 0;
  if (sig.kind === "holder") return sum(holderMoney(company), sig.keys);
  if (sig.kind === "other") return sum(company.money, sig.keys);
  return sum(insiderMoney(company), sig.keys);
}
function inView(company, view) {
  const ins = insiderMoney(company);
  const buy = sum(ins, KEYS.buy) > 0;
  const sell = sum(ins, [...KEYS.discretionary, ...KEYS.planned]) > 0;
  const holder = sum(holderMoney(company), KEYS.holder) > 0;
  if (view === "buy") return buy;
  if (view === "sell") return sell;
  if (view === "holders") return holder;
  if (view === "stakes") return (company.stakes || []).length > 0;
  if (view === "all") return buy || sell || holder;
  return (company.filings || []).length > 0 && !(buy || sell || holder);
}
// Buys rank by how many of three facts hold, then by amount. No hidden score.
function evidence(company) {
  const f = company.flags || {};
  return (f.buyers_within_10_sessions >= 2 ? 1 : 0) + (f.ceo_or_cfo_bought ? 1 : 0) + (f.holding_up_5pct_on_50k ? 1 : 0);
}
// The day a row is dated by: the newest 13D/13G on the stakes tab, else the newest Form 4.
function rowDay(company, view) {
  return String((view === "stakes" ? ((company.stakes || [])[0] || {}).day : company.latest_filing_day) || "");
}
function isNew(company, until, view) {
  const d = daysBetween(rowDay(company, view), until);
  return Number.isFinite(d) && d <= 6;
}
function vsPaid(company, sig) {
  const ctx = company.prices || {};
  if (ctx.split_after_trades || !ctx.close || !ctx.paid) return null;
  const keys = (sig.keys || []).filter((k) => ctx.paid[k]);
  if (!keys.length) return null;
  const p = ctx.paid[keys[0]];
  if (!p || !p.avg) return null;
  return { diff: ctx.close.value / p.avg - 1, avg: p.avg, close: ctx.close.value, isBuy: keys[0].startsWith("buy") };
}
function who(people) {
  const counts = {};
  for (const p of people) counts[p.role] = (counts[p.role] || 0) + 1;
  if (people.length === 1) return people[0].role === "Other" ? "Insider" : people[0].role;
  return ROLE_ORDER.filter((r) => counts[r]).map((r) => (r === "CEO" || r === "CFO")
    ? (counts[r] === 1 ? r : `${counts[r]} ${r}s`)
    : r === "10% owner" && counts[r] === 1 ? "a 10% owner" : plural(counts[r], ROLE_WORD[r])).join(" + ");
}
function holdingChange(person) {
  const h = person && person.holding;
  if (!h) return null;
  if (h.status === "new_position") return { text: "new holding", value: null };
  const value = (h.side === "sale" ? -1 : 1) * Math.abs(Number(h.change_pct)) / 100;
  return { text: `holding ${pct(value)}`, value };
}
function medianHolding(people) {
  const values = people.map(holdingChange).filter((h) => h && h.value !== null).map((h) => h.value).sort((a, b) => a - b);
  if (!values.length) return null;
  const mid = Math.floor(values.length / 2);
  return values.length % 2 ? values[mid] : (values[mid - 1] + values[mid]) / 2;
}
function tradeSpan(people, keys) {
  const firsts = [], lasts = [];
  for (const p of people) {
    const spans = (keys || []).map((k) => (p.key_days || {})[k]).filter(Boolean);
    if (spans.length) for (const [a, b] of spans) { firsts.push(a); lasts.push(b); }
    else { if (p.first_trade) firsts.push(p.first_trade); if (p.last_trade) lasts.push(p.last_trade); }
  }
  return { first: firsts.sort()[0], last: lasts.sort().slice(-1)[0] };
}
function monthsAgo(iso, until) {
  const d = daysBetween(iso, until);
  if (!Number.isFinite(d) || d < 0) return "";
  const m = Math.round(d / 30.44);
  return m < 1 ? "this month" : `${plural(m, "month")} ago`;
}
function planText(company, sig) {
  const m = sig.kind === "holder" ? holderMoney(company) : insiderMoney(company);
  if (sig.kind === "buy") return m.buy_plan && !m.buy ? "under a 10b5-1 plan" : m.buy_plan ? "partly under a 10b5-1 plan" : "no 10b5-1 plan";
  return "";
}

// ---------- Trimmed Focus Lenses (2–4 per tab) ----------
const hasFirstBuy = (c) => peopleWith(c, KEYS.buy, true).some((p) => !(p.history && p.history.last_buy));
const isBelowPaid = (c) => { const vp = vsPaid(c, { keys: KEYS.buy }); return Boolean(vp && vp.diff <= -0.02 && sum(insiderMoney(c), KEYS.buy) >= 50000); };
const isActive13D = (c) => (c.stakes || []).some((s) => s.kind === "13D");
const isNew13DOrMentions = (c) => (c.stakes || []).some((s) => s.kind === "13D" && (s.amendment === null || s.amendment === undefined || (s.mentions || []).length > 0));

const LENSES = {
  all: [
    { key: "checks3", label: "3/3 buy checks", test: (c) => inView(c, "buy") && evidence(c) === 3 },
    { key: "sell_clusters", label: "Officer sell clusters", warn: true, test: (c) => ((c.flags || {}).officers_sold_without_plan || 0) >= 2 },
    { key: "light_short", label: "Lightly shorted", test: (c) => (c.short || {}).rank === "lightly" },
    { key: "heavy_short", label: "Heavily shorted", warn: true, test: (c) => (c.short || {}).rank === "heavily" },
  ],
  buy: [
    { key: "checks3", label: "3/3 checks", test: (c) => evidence(c) === 3 },
    { key: "below_paid", label: "Below insider price", test: isBelowPaid },
    { key: "first_buy", label: "First buy since 2023", test: hasFirstBuy },
    { key: "light_short", label: "Lightly shorted", test: (c) => (c.short || {}).rank === "lightly" },
  ],
  sell: [
    { key: "no_plan", label: "No-plan only", warn: true, test: (c) => sum(insiderMoney(c), KEYS.discretionary) > 0 },
    { key: "sell_clusters", label: "Officer clusters (2+)", warn: true, test: (c) => ((c.flags || {}).officers_sold_without_plan || 0) >= 2 },
    { key: "heavy_short", label: "Heavily shorted", warn: true, test: (c) => (c.short || {}).rank === "heavily" },
  ],
  holders: [
    { key: "h_buy", label: "Buys", test: (c) => sum(holderMoney(c), KEYS.buy) >= sum(holderMoney(c), ["sell_no_plan", "sell_plan"]) },
    { key: "h_sell", label: "Sells", warn: true, test: (c) => sum(holderMoney(c), ["sell_no_plan", "sell_plan"]) > sum(holderMoney(c), KEYS.buy) },
  ],
  stakes: [
    { key: "active_13d", label: "Active 13D", test: isActive13D },
    { key: "new_13d", label: "New 13D / Item 4", test: isNew13DOrMentions },
    { key: "exits", label: "Exited <5%", warn: true, test: (c) => (c.stakes || []).some((s) => s.exit) },
  ],
};

// Full filing sentence (used in the detail summary card and verified by unit tests).
function headline(company, sig) {
  if (sig.kind === "stake") {
    const c = sig.chain;
    if (!c) return "";
    const others = (c.last.holders || []).length > 1 ? ` (+${plural(c.last.holders.length - 1, "co-filer")})` : "";
    const from = c.filings.length > 1 && c.first.pct !== c.last.pct ? `, from ${pctText(c.first.pct)} on ${day(c.first.day)}` : "";
    return `${c.lead}${others} reported ${pctText(c.last.pct)}${from}`;
  }
  const people = peopleWith(company, sig.keys, sig.insiders);
  const value = money(amount(company, sig));
  const n = people.length;
  const lead = people[0];
  const { first, last } = tradeSpan(people, sig.keys);
  const when = first && last && first !== last ? `, ${span(first, last)}` : first ? ` on ${day(first)}` : "";
  const hold = lead ? holdingChange(lead) : null;
  if (sig.kind === "buy") {
    if (n >= 2) return `${n} insiders bought ${value}${when}`;
    return `${lead ? lead.role : "Insider"} bought ${value}${hold ? ` (${hold.text})` : ""}`;
  }
  if (sig.kind === "discretionary") {
    if (n >= 2) return `${n} insiders sold ${value} without a 10b5-1 plan`;
    return `${lead ? lead.role : "Insider"} sold ${value} without a 10b5-1 plan${hold ? ` (${hold.text})` : ""}`;
  }
  if (sig.kind === "planned") {
    const ins = insiderMoney(company);
    const how = ins.sell_plan ? "under a 10b5-1 plan" : "to cover tax";
    return `${n >= 2 ? `${n} insiders` : lead ? lead.role : "Insider"} sold ${value} ${how}`;
  }
  if (sig.kind === "holder") {
    const h = holderMoney(company);
    const verb = sum(h, KEYS.buy) >= sum(h, ["sell_no_plan", "sell_plan"]) ? "bought" : "sold";
    return `${lead ? lead.names[0] : "A 10% owner"} ${verb} ${value}${hold ? ` (${hold.text})` : ""}`;
  }
  return company.headline;
}
function explanation(company, sig) {
  if (sig.kind === "stake") {
    const c = sig.chain;
    if (!c) return "";
    const parts = [holderType(c.last, c.lead), stakeKindText(c.last)];
    const said = [...c.filings].reverse().find((f) => (f.mentions || []).length);
    if (said) parts.push(`Item 4 mentions ${said.mentions.join(", ")}`);
    if (c.last.event) parts.push(`event ${day(c.last.event)}`);
    if (c.last.amendment) parts.push(`amendment ${c.last.amendment}`);
    if (/prefer/i.test(c.last.class || "")) parts.push(`class: ${c.last.class}`);
    const more = stakeChains(company).length - 1;
    if (more > 0) parts.push(`${plural(more, "other holder")} filed too`);
    return parts.filter(Boolean).join(" · ");
  }
  const people = peopleWith(company, sig.keys, sig.insiders);
  const until = state.data ? state.data.window.until : "";
  const ins = insiderMoney(company);
  const parts = [];
  if (people.length > 1 || sig.kind === "planned") parts.push(who(people) || "");
  if (sig.kind === "buy") {
    const median = medianHolding(people);
    if (people.length > 1 && median !== null) parts.push(`median holding ${pct(median)}`);
    parts.push(...historyFacts(company, sig, people));
    parts.push(planText(company, sig));
    if (ins.sell_no_plan) parts.push(`insiders also sold ${money(ins.sell_no_plan)} without a plan`);
  } else if (sig.kind === "discretionary") {
    const median = medianHolding(people);
    if (people.length > 1 && median !== null) parts.push(`median holding ${pct(median)}`);
    parts.push(...historyFacts(company, sig, people));
    if (ins.sell_plan) parts.push(`also ${money(ins.sell_plan)} under 10b5-1 plans`);
    if (sum(ins, KEYS.buy)) parts.push(`insiders also bought ${money(sum(ins, KEYS.buy))}`);
  } else if (sig.kind === "planned") {
    const adopted = people.flatMap((p) => p.plan_adopted || []).sort();
    if (adopted.length) parts.push(`plan adopted ${monthsAgo(adopted[0], until)} (${adopted[0]})`);
    else if (ins.sell_plan) parts.push("plan adoption date not stated");
    const median = medianHolding(people);
    if (median !== null) parts.push(`${people.length > 1 ? "median " : ""}holding ${pct(median)}`);
  } else if (sig.kind === "holder") {
    const lead = people[0];
    if (lead) parts.push(people.length > 1 ? `${plural(people.length, "10% owner")}` : "10% owner");
    if (lead && (lead.plan_adopted || []).length) parts.push(`10b5-1 plan adopted ${lead.plan_adopted[0]}`);
    if (sum(ins, KEYS.buy)) parts.push(`insiders also bought ${money(sum(ins, KEYS.buy))}`);
  } else {
    const lead = (company.people || [])[0];
    if (lead) parts.push(`${lead.role} ${lead.names[0]}`);
  }
  return parts.filter(Boolean).join(" · ");
}

// Concise, non-repetitive copy for table rows (avoids duplicating the Amount & Holding column).
function rowHeadline(company, sig) {
  if (sig.kind === "stake") {
    const c = sig.chain;
    if (!c) return "";
    const others = (c.last.holders || []).length > 1 ? ` (+${c.last.holders.length - 1})` : "";
    const from = c.filings.length > 1 && c.first.pct !== c.last.pct ? ` (from ${pctText(c.first.pct)})` : "";
    return `${c.lead}${others}${from}`;
  }
  const people = peopleWith(company, sig.keys, sig.insiders);
  const lead = people[0];
  const { first, last } = tradeSpan(people, sig.keys);
  const when = first && last && first !== last ? ` · ${span(first, last)}` : first ? ` · ${day(first)}` : "";
  if (sig.kind === "buy") {
    return people.length >= 2 ? `${who(people)}${when}` : `${lead ? `${lead.role} ${lead.names[0]}` : "Insider"}${when}`;
  }
  if (sig.kind === "discretionary") {
    return people.length >= 2 ? `${who(people)} · no 10b5-1 plan${when}` : `${lead ? `${lead.role} ${lead.names[0]}` : "Insider"} · no 10b5-1 plan`;
  }
  if (sig.kind === "planned") {
    const ins = insiderMoney(company);
    const how = ins.sell_plan ? "10b5-1 plan" : "tax cover";
    return `${people.length >= 2 ? who(people) : lead ? `${lead.role} ${lead.names[0]}` : "Insider"} · ${how}`;
  }
  if (sig.kind === "holder") return lead ? lead.names[0] : "10% owner";
  return company.headline || sig.text;
}
function historyShort(company, sig, people) {
  const data = state.data || {};
  const h = data.history;
  if (!h || !people.length || (sig.kind !== "buy" && sig.kind !== "discretionary")) return [];
  const buy = sig.kind === "buy";
  const since = `first ${buy ? "buy" : "sale"} since ${monthYear(h.filed_from)}`;
  const none = people.filter((p) => !(p.history && p.history[buy ? "last_buy" : "last_sell"]));
  const out = [];
  if (people.length === 1) {
    const x = people[0].history;
    if (none.length) out.push(since);
    else if (buy) out.push(`last bought ${monthYear(x.last_buy)}`);
    if (x && x.label) out.push(x.label === "routine" ? "routine month" : "opportunistic");
  } else if (none.length) out.push(`${since} (${none.length}/${people.length})`);
  return out;
}
function rowDetailLine(company, sig) {
  if (sig.kind === "stake") {
    const c = sig.chain;
    if (!c) return "";
    const parts = [holderType(c.last, c.lead), stakeKindText(c.last)];
    const said = [...c.filings].reverse().find((f) => (f.mentions || []).length);
    if (said) parts.push(`Item 4: ${said.mentions.join(", ")}`);
    const more = stakeChains(company).length - 1;
    if (more > 0) parts.push(`+${plural(more, "other holder")}`);
    return parts.filter(Boolean).join(" · ");
  }
  const people = peopleWith(company, sig.keys, sig.insiders);
  const until = state.data ? state.data.window.until : "";
  const ins = insiderMoney(company);
  const parts = [];
  if (sig.kind === "buy") {
    parts.push(...historyShort(company, sig, people));
    if (ins.buy_plan && !ins.buy) parts.push("10b5-1 plan");
    else if (ins.buy_plan) parts.push("partly 10b5-1");
    if (ins.sell_no_plan) parts.push(`also ${money(ins.sell_no_plan)} no-plan sell`);
  } else if (sig.kind === "discretionary") {
    parts.push(...historyShort(company, sig, people));
    if (ins.sell_plan) parts.push(`+${money(ins.sell_plan)} under 10b5-1`);
    if (sum(ins, KEYS.buy)) parts.push(`also ${money(sum(ins, KEYS.buy))} bought`);
  } else if (sig.kind === "planned") {
    const adopted = people.flatMap((p) => p.plan_adopted || []).sort();
    if (adopted.length) parts.push(`adopted ${monthsAgo(adopted[0], until)} (${adopted[0]})`);
    else if (ins.sell_plan) parts.push("adoption date not stated");
  } else if (sig.kind === "holder") {
    if (people.length > 1) parts.push(plural(people.length, "10% owner"));
    if (sum(ins, KEYS.buy)) parts.push(`insiders also bought ${money(sum(ins, KEYS.buy))}`);
  }
  return parts.filter(Boolean).join(" · ");
}
function rowTags(company, sig) {
  const f = company.flags || {};
  const out = [];
  const reinvested = reinvestedAmount(company, sig);
  if (reinvested) out.push([`DRIP ${money(reinvested)}`, "muted"]);
  if (sig.kind === "discretionary" && f.officers_sold_without_plan >= 2) out.push([`${f.officers_sold_without_plan} officers, no plan`, "warn"]);
  if (sig.kind === "stake" && sig.chain) {
    const said = [...sig.chain.filings].reverse().find((x) => (x.mentions || []).length);
    if (said) out.push([`Item 4: ${said.mentions[0]}`, ""]);
  }
  if (company.short && company.short.rank) {
    out.push([`${company.short.rank} shorted (${Number(company.short.days_to_cover).toFixed(1)}d)`, company.short.rank === "lightly" ? "" : "warn"]);
  }
  if (f.rows_to_check) out.push([`${plural(f.rows_to_check, "row")} to check`, "muted"]);
  return out;
}
function reasons(company, sig) {
  const f = company.flags || {};
  const out = [];
  if (sig.kind === "buy") {
    const dots = [f.buyers_within_10_sessions >= 2, f.ceo_or_cfo_bought, f.holding_up_5pct_on_50k].map((on) => (on ? "●" : "○")).join("");
    out.push([`Checks ${dots}`, ""]);
  }
  const reinvested = reinvestedAmount(company, sig);
  if (reinvested) out.push([`Automatic dividend reinvestment: ${money(reinvested)}`, "muted"]);
  if (sig.kind === "discretionary" && f.officers_sold_without_plan >= 2) out.push([`${f.officers_sold_without_plan} officers, no plan`, "warn"]);
  if (company.short && company.short.rank) out.push([`${company.short.rank} shorted`, "muted"]);
  if (f.rows_to_check) out.push([`${plural(f.rows_to_check, "row")} to check`, "muted"]);
  return out;
}
function shortLine(company, data) {
  const s = company.short;
  const when = (data.short_interest || {}).date;
  if (!s || !when) return "";
  const parts = [`${Number(s.days_to_cover).toFixed(1)} days to cover`];
  if (s.change_pct !== null && s.change_pct !== undefined) parts.push(`${pct(s.change_pct / 100, 0)} shares short since the previous report`);
  if (s.rank) parts.push(`${s.rank} shorted: ${s.rank === "lightly" ? "bottom" : "top"} 10% of eligible stocks of similar size`);
  return `Short interest (FINRA, ${longDay(when)}): ${parts.join(" · ")}.`;
}
function monthYear(iso) {
  const [y, m] = String(iso || "").split("-");
  return m ? `${MONTHS[Number(m) - 1]} ${y}` : "";
}
function historyFacts(company, sig, people) {
  const data = state.data || {};
  const h = data.history;
  if (!h || !people.length || (sig.kind !== "buy" && sig.kind !== "discretionary")) return [];
  const buy = sig.kind === "buy";
  const gap = data.window && daysBetween(h.filed_until, data.window.since) > 1 ? ` (data to ${monthYear(h.filed_until)})` : "";
  const since = `first ${buy ? "buy" : "sale"} since ${monthYear(h.filed_from)}`;
  const none = people.filter((p) => !(p.history && p.history[buy ? "last_buy" : "last_sell"]));
  const out = [];
  if (people.length === 1) {
    const x = people[0].history;
    if (none.length) out.push(since + gap);
    else if (buy) out.push(`last bought ${monthYear(x.last_buy)}`);
    if (x && x.label) out.push(x.label === "routine" ? "trades in the same month every year" : "no yearly trading pattern");
  } else if (none.length) out.push(`${since} for ${none.length} of ${people.length}${gap}`);
  return out;
}
function signCls(text) {
  const t = String(text || "").trim();
  return t.startsWith("+") ? "pos" : t.startsWith("−") ? "neg" : "";
}
function withSigns(cls, text) {
  const p = el("p", cls);
  let last = 0;
  for (const m of String(text).matchAll(/[+−]\d[\d.,]*%/g)) {
    p.append(text.slice(last, m.index), el("span", signCls(m[0]), m[0]));
    last = m.index + m[0].length;
  }
  p.append(text.slice(last));
  return p;
}
function keyMetric(company, sig) {
  if (sig.kind === "stake") {
    const c = sig.chain;
    return c ? [c.last.shares ? `${count(c.last.shares)} shares` : "", c.filings.length > 1 ? plural(c.filings.length, "filing") : ""].filter(Boolean) : [];
  }
  const people = peopleWith(company, sig.keys, sig.insiders);
  const lines = [];
  if (people.length > 1) {
    const median = medianHolding(people);
    if (median !== null) lines.push(`${pct(median)} median`);
  } else if (people[0]) {
    const h = holdingChange(people[0]);
    if (h) lines.push(h.value === null ? h.text : `${pct(h.value)} holding`);
  }
  if (people.length) lines.push(plural(people.length, sig.insiders === false ? "holder" : "insider"));
  return lines;
}
function companySymbols(company) {
  const list = Array.isArray(company.symbols) && company.symbols.length ? company.symbols : [company.symbol];
  return list.map((s) => String(s || "").toUpperCase()).filter(Boolean);
}
function matches(company, query) {
  if (!query) return true;
  return [...companySymbols(company), company.name, ...(company.people || []).flatMap((p) => p.names),
    ...(company.stakes || []).flatMap((s) => (s.holders || []).map((h) => h.name))]
    .some((text) => String(text || "").toLowerCase().includes(query));
}
function exactTicker(company, query) {
  const q = String(query || "").trim().toUpperCase();
  return Boolean(q) && companySymbols(company).includes(q);
}
function base(companies, filters) {
  return companies.filter((c) => exactTicker(c, filters.query)
    || ((!filters.eligible || c.eligible) && (!filters.lists || (c.lists || []).length)
      && (!filters.watch || (filters.watched || []).includes(String(c.symbol || "").toUpperCase()))));
}
function checkedRow(data, ticker) {
  const checked = data && data.checked;
  if (!checked || !Array.isArray(checked.rows)) return null;
  const f = Object.fromEntries((checked.fields || []).map((name, i) => [name, i]));
  const hit = checked.rows.find((r) => (r[f.symbols] || []).some((s) => String(s).toUpperCase() === ticker));
  return hit ? { symbol: hit[f.symbol], name: hit[f.name], eligible: hit[f.eligible], insider: hit[f.last_insider], stake: hit[f.last_stake],
    insiderVia: f.insider_via === undefined ? null : hit[f.insider_via], stakeVia: f.stake_via === undefined ? null : hit[f.stake_via] } : null;
}
function matchNote(data, filters, list) {
  const q = String(filters.query || "").trim().toUpperCase();
  if (!q || !/^[A-Z0-9][A-Z0-9.-]{0,9}$/.test(q)) return null;
  const row = checkedRow(data, q);
  const company = data.companies.find((c) => companySymbols(c).includes(q))
    || (row ? data.companies.find((c) => String(c.symbol || "").toUpperCase() === String(row.symbol || "").toUpperCase()) : null);
  if (company) {
    const alias = q !== String(company.symbol || "").toUpperCase() ? `${q} shares SEC filings with ${company.symbol}. ` : "";
    if (list.includes(company)) {
      if (!company.eligible && filters.eligible) {
        return { text: `${alias}${company.symbol} is outside the eligible set (not among this week's ${Number(data.universe?.eligible || 0).toLocaleString("en-US")} Research stocks), shown because you searched its ticker.` };
      }
      return alias ? { text: alias.trim() } : null;
    }
    const why = [];
    if (!inView(company, filters.view)) why.push(`it has nothing under ${(VIEWS.find((v) => v.key === filters.view) || OTHER).label}`);
    if (filters.lens) why.push("an active focus filter hides it");
    if (filters.fresh && !isNew(company, data.window.until, filters.view)) why.push("\"New this week\" is ticked");
    return { text: `${alias}${company.symbol} has filings in this window but is hidden here: ${why.join("; ") || "a filter excludes it"}.`, company };
  }
  if (!data.checked) return null;
  if (row) {
    const via = (name) => (name ? `, under the predecessor ${name}` : "");
    const insider = row.insider ? `${longDay(row.insider)}${via(row.insiderVia)}` : "none in at least 12 months";
    const stake = row.stake ? `${longDay(row.stake)}${via(row.stakeVia)}` : "none in at least 12 months";
    return { text: `${row.symbol} · ${row.name}: checked through ${longDay(data.checked.through)} — no insider or 5%+ filings in the last ${data.window.sessions} trading days. `
      + `Last insider filing (Form 3/4/5): ${insider}. Last 5%+ report (13D/13G): ${stake}.${row.eligible ? "" : " Outside the eligible set."}` };
  }
  return list.length ? null : { text: `${q} is not in our universe (US-listed companies in the security mapping), so it was not checked.` };
}
function fresh(company, view, filters) {
  return !filters.fresh || isNew(company, state.data ? state.data.window.until : filters.until, view);
}
function visible(companies, filters) {
  const view = filters.view;
  const query = String(filters.query || "").trim().toLowerCase();
  const activeLens = filters.lens ? (LENSES[view] || []).find((l) => l.key === filters.lens) : null;
  const rows = base(companies, filters).filter((c) => inView(c, view) && fresh(c, view, filters) && matches(c, query)
    && (!activeLens || exactTicker(c, filters.query) || activeLens.test(c)));
  const sort = filters.sort || "amount";
  const value = (c) => amount(c, signal(c, view));
  const group = (c) => (view === "sell" && signal(c, view).kind === "planned" ? 1 : 0);
  const rank = (c) => signalRank(signal(c, view));
  const paidDiff = (c) => { const vp = vsPaid(c, signal(c, view)); return vp ? vp.diff : 999; };
  const hit = (c) => {
    if (!query) return 0;
    const syms = companySymbols(c).map((s) => s.toLowerCase());
    return syms.includes(query) ? 0 : syms.some((s) => s.startsWith(query)) ? 1 : 2;
  };
  return rows.sort((a, b) => hit(a) - hit(b) || group(a) - group(b)
    || (sort === "signal" ? rank(a) - rank(b) : 0)
    || (sort === "evidence" ? evidence(b) - evidence(a) : 0)
    || (sort === "vspaid" ? paidDiff(a) - paidDiff(b) : 0)
    || (sort === "newest" || sort === "signal" ? rowDay(b, view).localeCompare(rowDay(a, view)) : 0)
    || value(b) - value(a)
    || rowDay(b, view).localeCompare(rowDay(a, view))
    || String(a.symbol).localeCompare(String(b.symbol)));
}
function viewCounts(companies, filters) {
  const query = String(filters.query || "").trim().toLowerCase();
  const shown = base(companies, filters).filter((c) => matches(c, query));
  return Object.fromEntries([...VIEWS, OTHER].map((v) => [v.key, shown.filter((c) => inView(c, v.key) && fresh(c, v.key, filters)).length]));
}
function notCounted(data, filters) {
  const shown = base(data.companies, { ...filters, lists: false, watch: false, fresh: false }).filter((c) => inView(c, "other"));
  const transfers = shown.filter((c) => (c.money || {}).transfer > 0);
  const priv = shown.filter((c) => (c.money || {}).buy_private || (c.money || {}).sell_private);
  const routine = shown.filter((c) => !sum(c.money, KEYS.other));
  const rows = (data.counts || {}).rows || {};
  const n = (value) => Number(value || 0).toLocaleString();
  const parts = [];
  if (transfers.length) parts.push(`${plural(transfers.length, "company", "companies")} with transfers between related holders (${money(transfers.reduce((s, c) => s + c.money.transfer, 0))} — ${transfers.slice(0, 4).map((c) => c.symbol).join(", ")}${transfers.length > 4 ? ", …" : ""})`);
  if (priv.length) parts.push(`${plural(priv.length, "company", "companies")} with private trades only`);
  if (routine.length) parts.push(`${plural(routine.length, "company", "companies")} with only awards, exercises, gifts or tax withholding`);
  if (rows.review) parts.push(`${n(rows.review)} rows held back to check`);
  if (rows.outside_window) parts.push(`${n(rows.outside_window)} late reports of trades before the window`);
  return parts;
}

// ---------- list ----------
function renderLenses(data) {
  const host = $("os-lenses");
  if (!host) return;
  const defs = LENSES[state.view] || [];
  if (!defs.length) { host.hidden = true; return; }
  host.hidden = false;
  const baseForLens = base(data.companies, state).filter((c) => inView(c, state.view) && fresh(c, state.view, state) && matches(c, state.query.trim().toLowerCase()));
  const nodes = [el("span", "os-lens-label", "Focus")];
  for (const def of defs) {
    const cnt = baseForLens.filter(def.test).length;
    const btn = el("button", `os-lens${def.warn ? " warn-lens" : ""}`);
    btn.type = "button";
    const on = state.lens === def.key;
    btn.setAttribute("aria-pressed", String(on));
    btn.append(def.label, el("span", "lcnt", String(cnt)));
    btn.addEventListener("click", () => {
      state.lens = on ? null : def.key;
      if (state.lens === "below_paid" && state.view === "buy") state.sort = "vspaid";
      state.shown = PAGE;
      render();
    });
    nodes.push(btn);
  }
  if (state.lens) {
    const clear = el("button", "os-lens-clear", "Clear");
    clear.type = "button";
    clear.addEventListener("click", () => { state.lens = null; state.shown = PAGE; render(); });
    nodes.push(clear);
  }
  host.replaceChildren(...nodes);
}

function row(company, view, until) {
  const sig = signal(company, view);
  const button = el("button", sig.side === "routine" ? "os-row quiet" : "os-row");
  button.type = "button";
  button.dataset.symbol = company.symbol;
  button.addEventListener("click", () => openDetail(company, view, button));

  const co = el("span", "os-co");
  const tk = el("span", "os-tk");
  tk.append(el("strong", "", company.symbol));
  if ((company.lists || []).length) tk.append(el("span", "os-chip", fmtLists(company.lists).join(" · ")));
  if (state.eligible && !company.eligible) tk.append(el("span", "os-chip muted", "outside"));
  co.append(tk, el("span", "os-name", company.name));
  const close = (company.prices || {}).close;
  const meta = [close ? price(close.value) : company.price ? price(company.price) : "", company.market_cap ? money(company.market_cap) : ""]
    .filter(Boolean).join(" · ");
  co.append(el("span", "os-meta", meta || (company.eligible ? "" : "outside eligible set")));

  const sigCol = el("span", "os-sig-col");
  sigCol.append(el("span", `os-signal ${sig.side}`, sig.text));
  if (sig.kind === "buy") {
    const f = company.flags || {};
    const dots = [f.buyers_within_10_sessions >= 2, f.ceo_or_cfo_bought, f.holding_up_5pct_on_50k].map((on) => (on ? "●" : "○")).join("");
    sigCol.append(el("span", `os-checks${evidence(company) === 0 ? " zero" : ""}`, `Checks ${dots}`));
  }

  const why = el("span", "os-what");
  why.append(el("span", "os-headline", rowHeadline(company, sig)));
  const line = rowDetailLine(company, sig);
  if (line) why.append(el("span", "os-detail-line", line));
  const labels = rowTags(company, sig);
  if (labels.length) {
    const box = el("span", "os-tags");
    for (const [text, cls] of labels) box.append(el("span", `os-tag ${cls}`.trim(), text));
    why.append(box);
  }

  const vsCol = el("span", "os-vs");
  if (sig.kind === "stake") {
    const ev = sig.chain && sig.chain.last.event;
    vsCol.append(el("span", "os-vs-main", ev ? day(ev) : "—"));
    if (sig.chain && sig.chain.last.amendment) vsCol.append(el("span", "os-vs-sub", `Amend #${sig.chain.last.amendment}`));
  } else {
    const vp = vsPaid(company, sig);
    if (vp) {
      const belowBuy = vp.isBuy && vp.diff <= -0.02;
      vsCol.append(el("span", `os-vs-main${belowBuy ? " below" : ""}`, pct(vp.diff)));
      vsCol.append(el("span", belowBuy ? "os-vs-pill" : "os-vs-sub", belowBuy ? `below ${price(vp.avg)}` : `avg ${price(vp.avg)}`));
    } else {
      vsCol.append(el("span", "os-vs-sub", "—"));
    }
  }

  const metric = el("span", "os-metric");
  const value = amount(company, sig);
  metric.append(el("span", "os-amount num", sig.kind === "stake" ? pctText(sig.chain && sig.chain.last.pct) : value ? money(value) : "—"));
  for (const text of keyMetric(company, sig)) metric.append(el("span", `os-sub num ${signCls(text)}`.trim(), text));

  const filed = el("span", "os-filed", day(rowDay(company, view)));
  if (isNew(company, until, view)) filed.append(el("span", "os-new", "NEW"));

  button.append(co, sigCol, why, vsCol, metric, filed);
  return button;
}
function starred(company, button) {
  if (!globalThis.TLWatch) return button;
  const wrap = el("div", "os-row-wrap");
  wrap.append(globalThis.TLWatch.button(company.symbol, company.name), button);
  return wrap;
}
function updateTableNote(viewKey) {
  const note = $("os-vs-note");
  if (!note) return;
  if (viewKey === "other") { note.hidden = true; return; }
  note.hidden = false;
  if (viewKey === "stakes") {
    note.replaceChildren(
      el("strong", "", "Event:"),
      " Date the 5%+ threshold or stake change occurred (SEC filings can follow up to 10 days later). A 13D means the holder does not claim to be passive, not necessarily an activist campaign."
    );
    return;
  }
  const label = viewKey === "buy" ? "vs paid:" : viewKey === "sell" ? "vs sold:" : viewKey === "holders" ? "vs trade:" : "vs paid / vs sold:";
  note.replaceChildren(
    el("strong", "", label),
    " Latest close compared with insiders’ average trade price in this window (omitted if a split occurred after the trade). Context on where the stock trades now, not a buy signal."
  );
}
function render() {
  const data = state.data;
  state.watched = globalThis.TLWatch ? globalThis.TLWatch.list().map((x) => x.symbol) : [];
  $("os-watch-count").textContent = state.watched.length.toLocaleString();
  const view = state.view === "other" ? OTHER : VIEWS.find((v) => v.key === state.view);
  const list = visible(data.companies, state);
  state.currentList = list;
  const counts = viewCounts(data.companies, state);
  $("os-amount-head").textContent = view.head;
  $("os-vs-head").textContent = view.vsHead;
  renderLenses(data);
  $("os-rows").replaceChildren(...list.slice(0, state.shown).map((c) => starred(c, row(c, view.key, data.window.until))));
  const note = matchNote(data, state, list);
  $("os-match-note").hidden = !note;
  if (note) {
    const parts = [note.text];
    if (note.company) {
      const open = el("button", "os-link", `Open ${note.company.symbol}`);
      open.type = "button";
      open.addEventListener("click", () => openDetail(note.company, state.view === "other" ? "other" : "all", open));
      parts.push(" ", open);
    }
    $("os-match-note").replaceChildren(...parts);
  }
  if (!list.length && !note) $("os-rows").append(el("p", "empty", state.query.trim()
    ? `No ownership filings match "${state.query.trim()}" in the last ${data.window.sessions} trading days`
      + (state.eligible ? " among eligible stocks. Untick \"Eligible\" to search every company." : ".")
    : "No company matches these filters."));
  $("os-fresh-label").textContent = `New (${span(addDays(data.window.until, -6), data.window.until)})`;
  $("os-count").textContent = `${list.length.toLocaleString()} companies · ${SORTS[state.sort].toLowerCase()}`
    + (state.sort === "signal" ? ", then newest" : "");
  $("os-more").hidden = list.length <= state.shown;
  $("os-more").textContent = `Show ${Math.min(PAGE, list.length - state.shown)} more`;
  for (const button of $("os-tabs").querySelectorAll("button")) {
    const on = button.dataset.view === state.view;
    button.setAttribute("aria-selected", String(on));
    button.querySelector(".cnt").textContent = (counts[button.dataset.view] || 0).toLocaleString();
  }
  $("os-other-banner").hidden = state.view !== "other";
  $("os-tab-note").textContent = view.note || "";
  $("os-tab-note").hidden = !view.note;
  $("os-sort").value = state.sort;
  $("os-sort").querySelector('option[value="evidence"]').disabled = state.view !== "buy";
  $("os-sort").querySelector('option[value="vspaid"]').disabled = state.view === "stakes" || state.view === "other";
  for (const b of document.querySelectorAll(".os-sorter")) {
    const on = b.dataset.sort === state.sort;
    b.classList.toggle("on", on);
    b.setAttribute("aria-pressed", String(on));
    if (b.dataset.sort === "evidence") {
      b.disabled = state.view !== "buy";
      if (b.disabled) b.removeAttribute("title"); else b.title = "Sort by buy checks met, 3 to 0";
    }
    if (b.dataset.sort === "vspaid") {
      b.disabled = state.view === "stakes" || state.view === "other";
      if (b.disabled) b.removeAttribute("title"); else b.title = "Sort by latest close vs insiders' average price";
    }
  }
  updateTableNote(view.key);
  const scope = state.eligible ? data.universe.eligible : data.universe.issuers;
  $("os-data").textContent = `Through ${day(data.window.until)} · ${Number(scope).toLocaleString()} stocks`;
  const parts = notCounted(data, state);
  const otherTotal = base(data.companies, { ...state, lists: false, watch: false, fresh: false }).filter((c) => inView(c, "other")).length;
  $("os-excluded-summary").textContent = `Not counted above: ${otherTotal.toLocaleString()} companies (transfers, private trades, grants/exercises)`;
  $("os-excluded-list").replaceChildren(...parts.map((text) => el("li", "", text)));
  $("os-excluded").hidden = !parts.length;
  markSelected();
}
function markSelected() {
  const open = $("os-detail").open;
  for (const r of $("os-rows").querySelectorAll(".os-row")) {
    const on = open && r.dataset.symbol === state.selected;
    r.classList.toggle("on", on);
    if (on) r.setAttribute("aria-current", "true"); else r.removeAttribute("aria-current");
  }
}
function setView(key) {
  state.view = key;
  state.lens = null;
  state.sort = (key === "other" ? OTHER : VIEWS.find((v) => v.key === key)).sort;
  state.shown = PAGE;
  render();
}

// ---------- drawer & chart ----------
const PRICE_STEPS = [0.1, 0.2, 0.25, 0.5, 1, 2, 2.5, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 2500, 5000, 10000, 20000, 50000];
const axisPrice = (v, step) => `$${Number(v).toLocaleString("en-US", step < 1 ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : { maximumFractionDigits: 0 })}`;
function priced(values) {
  const ok = (v) => Number(v) > 0;
  const list = Array.isArray(values) ? values : [];
  const first = list.findIndex(ok);
  if (first < 0) return null;
  let last = list.length - 1;
  while (!ok(list[last])) last -= 1;
  return { first, last };
}
function chart(company, data, sig) {
  const ctx = company.prices || {};
  const days = (data.chart || {}).days || [];
  const box = el("div", "os-section os-chart");
  const head = el("div", "os-chart-head");
  head.append(el("h3", "", "Price performance vs QQQ"), el("span", "", "solid line = first filing · dashed = trade dates"));
  box.append(head);
  const run = days.length ? priced(ctx.chart) : null;
  if (!run || run.last <= run.first) {
    box.append(el("p", "os-detail-line", "No reliable 3-month price series for this stock (missing days or a split mix-up in the price data)."));
    return box;
  }
  const { first, last } = run;
  const ok = (v) => Number(v) > 0;
  const S = ctx.chart.map((v, i) => (i >= first && ok(v) ? Number(v) : null));
  const qqq = (data.chart || {}).qqq;
  const q0 = Array.isArray(qqq) && ok(qqq[first]) ? Number(qqq[first]) : null;
  const Q = q0 ? qqq.map((v, i) => (i >= first && ok(v) ? Number(v) : null)) : null;
  const qLast = Q ? priced(Q).last : -1;
  const s0 = S[first];
  const live = (values) => values.filter((v) => v !== null);
  const changes = [...live(S).map((v) => v / s0 - 1), ...(Q ? live(Q).map((v) => v / q0 - 1) : []), 0];
  let lo = Math.min(...changes), hi = Math.max(...changes);
  const pad = (hi - lo || 0.1) * 0.06;
  lo -= pad; hi += pad;
  const W = 480, H = 170, L = 44, R = Q ? 44 : 8, T = 10, B = 22;
  const x = (i) => L + (i / (days.length - 1)) * (W - L - R);
  const yr = (r) => T + (1 - (r - lo) / (hi - lo)) * (H - T - B);
  const ys = (v) => yr(v / s0 - 1);
  const yq = (v) => yr(v / q0 - 1);
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", `${company.symbol} ${price(s0)} to ${price(S[last])} (${pct(S[last] / s0 - 1)}) from ${day(days[first])} to ${day(days[last])}`
    + (Q ? `; QQQ ${price(q0)} to ${price(Q[qLast])} (${pct(Q[qLast] / q0 - 1)})` : ""));
  const line = (x1, y1, x2, y2, cls) => {
    const l = document.createElementNS(NS, "line");
    l.setAttribute("x1", x1); l.setAttribute("x2", x2); l.setAttribute("y1", y1); l.setAttribute("y2", y2);
    l.setAttribute("class", cls);
    svg.append(l);
  };
  const text = (value, tx, ty, anchor, cls) => {
    const t = document.createElementNS(NS, "text");
    t.setAttribute("x", tx); t.setAttribute("y", ty); t.setAttribute("text-anchor", anchor); t.setAttribute("class", cls);
    t.textContent = value;
    svg.append(t);
  };
  const sStep = PRICE_STEPS.find((st) => (s0 * (hi - lo)) / st <= 5) || 100000;
  for (let t = Math.ceil((s0 * (1 + lo)) / sStep - 1e-9) * sStep; t <= s0 * (1 + hi) + 1e-9; t += sStep) {
    if (t <= 0) continue;
    line(L, ys(t), W - R, ys(t), "os-grid");
    text(axisPrice(t, sStep), L - 4, ys(t) + 3.5, "end", "os-tick");
  }
  line(L, yr(0), W - R, yr(0), "os-zero");
  if (Q) {
    const perDollar = (H - T - B) / (q0 * (hi - lo));
    const qStep = PRICE_STEPS.find((st) => st * perDollar >= 18) || 100000;
    const ql = Math.min(...live(Q)), qh = Math.max(...live(Q));
    for (let t = Math.ceil(ql / qStep - 1e-9) * qStep; t <= qh + 1e-9; t += qStep) {
      if (t > 0) text(axisPrice(t, qStep), W - R + 4, yq(t) + 3.5, "start", "os-tick qq");
    }
  }
  for (const [key, list] of Object.entries(ctx.trade_days || {})) {
    if (!sig.keys.includes(key)) continue;
    for (const d of list) {
      const i = days.indexOf(d);
      if (i >= 0) line(x(i), T, x(i), H - B, `os-mark ${key.startsWith("buy") ? "buy" : "sell"}`);
    }
  }
  const filed = sig.filed || firstFiled(ctx, sig.keys);
  const fi = filed ? days.findIndex((d) => d >= filed) : -1;
  if (fi >= 0) {
    line(x(fi), T, x(fi), H - B, "os-filing");
    text("Filed", Math.min(x(fi) + 3, W - R - 26), T + 9, "start", "os-tick strong");
  }
  const path = (values, yf, cls) => {
    let d = "";
    values.forEach((v, i) => { if (v !== null) d += `${d && values[i - 1] !== null ? "L" : "M"}${x(i).toFixed(1)},${yf(v).toFixed(1)}`; });
    const p = document.createElementNS(NS, "path");
    p.setAttribute("d", d);
    p.setAttribute("class", cls);
    svg.append(p);
  };
  if (Q) path(Q, yq, "os-line qqq");
  path(S, ys, "os-line stock");
  text(day(days[0]), x(0), H - 6, "start", "os-tick");
  days.forEach((d, i) => { if (i > 4 && i < days.length - 6 && d.slice(5, 7) !== days[i - 1].slice(5, 7)) text(MONTHS[Number(d.slice(5, 7)) - 1], x(i), H - 6, "middle", "os-tick"); });
  text(day(days[days.length - 1]), x(days.length - 1), H - 6, "end", "os-tick");
  box.append(svg);
  const legend = el("p", "os-legend");
  const item = (cls, name, from, to) => {
    const change = pct(to / from - 1);
    const s = el("span", cls, `${name} ${price(from)} → ${price(to)} `);
    s.append(el("b", signCls(change), change));
    return s;
  };
  legend.append(item("stock", company.symbol, s0, S[last]));
  if (Q) legend.append(item("qqq", "QQQ", q0, Q[qLast]));
  box.append(legend);
  box.append(el("p", "os-detail-line", Q
    ? `Both lines share one scale of change from ${day(days[first])}, on adjusted closes; ${company.symbol} left, QQQ right.`
    : `Adjusted closes in dollars from ${day(days[first])}.`));
  const since = sinceFiling(company, data, sig.keys, sig.filed);
  if (since) box.append(withSigns("os-detail-line os-tabular", since));
  return box;
}
function firstFiled(ctx, keys) {
  const filed = (ctx || {}).filed_days || {};
  return keys.flatMap((k) => filed[k] || []).sort()[0] || null;
}
function sinceFiling(company, data, keys, filedDay) {
  const ctx = company.prices || {};
  const days = (data.chart || {}).days || [];
  const filed = filedDay || firstFiled(ctx, keys);
  if (!filed || !ctx.chart || !days.length) return "";
  const i = days.findIndex((d) => d >= filed);
  const last = (priced(ctx.chart) || { last: -1 }).last;
  if (i < 0 || i >= last || !ctx.chart[i] || !ctx.chart[last]) return filed ? `Filed ${day(filed)}: no full trading day since the filing yet.` : "";
  const stock = ctx.chart[last] / ctx.chart[i] - 1;
  const qqq = (data.chart.qqq || [])[i] && data.chart.qqq[last] ? data.chart.qqq[last] / data.chart.qqq[i] - 1 : null;
  return `Since the first filing (${day(filed)}, ${plural(last - i, "trading day")}): ${company.symbol} ${pct(stock)}${qqq === null ? "" : ` vs QQQ ${pct(qqq)}`}.`;
}
function priceLine(company, sig) {
  const ctx = company.prices || {};
  const keys = sig.keys.filter((k) => (ctx.paid || {})[k]);
  if (!keys.length) return "";
  const p = ctx.paid[keys[0]];
  const verb = keys[0].startsWith("buy") ? "paid" : "sold at";
  let text = `Insiders ${verb} ${price(p.avg)} on average`;
  if (p.low !== p.high) text += ` (${price(p.low)}–${price(p.high)})`;
  if (ctx.split_after_trades) return `${text}. A stock split was recorded during or after these trades, so these prices do not compare with today's.`;
  if (ctx.close) text += ` · ${price(ctx.close.value)} on ${day(ctx.close.day)} (${pct(ctx.close.value / p.avg - 1)})`;
  return text;
}
function checks(company, sig) {
  const f = company.flags || {};
  const people = peopleWith(company, sig.keys, sig.insiders);
  if (sig.kind !== "buy") return [];
  const ceo = people.find((p) => (p.role === "CEO" || p.role === "CFO") && buyEvidence(p));
  const stake = people.find((p) => p.holding && buyEvidence(p) >= 50000 && (p.holding.status === "new_position" || (p.holding.side === "purchase" && p.holding.change_pct >= 5)));
  return [
    [f.buyers_within_10_sessions >= 2, f.buyers_within_10_sessions >= 2 ? `Several insiders: ${f.buyers_within_10_sessions} bought within 10 sessions.` : "Several insiders within 10 sessions: no."],
    [Boolean(f.ceo_or_cfo_bought), ceo ? `CEO or CFO: ${ceo.role} ${ceo.names[0]} bought ${money(buyEvidence(ceo))} excluding automatic reinvestment.` : "CEO or CFO bought (excluding automatic reinvestment): no."],
    [Boolean(f.holding_up_5pct_on_50k), f.holding_up_5pct_on_50k && reinvestedAmount(company, sig) ? "A holding up 5% or new, on $50K+: yes, excluding automatic reinvestment." : f.holding_up_5pct_on_50k && stake ? `Holding +5% or new: ${stake.role} ${stake.names[0]}, ${holdingChange(stake).text}.` : "A holding up 5% or new, on $50K+: no."],
  ];
}
function peopleTable(list, columns) {
  const table = el("table", "os-people");
  const head = el("tr");
  for (const [label, cls] of columns) head.append(el("th", cls || "", label));
  table.append(head);
  for (const person of list) {
    const tr = el("tr");
    for (const [, cls, cell] of columns) {
      const value = cell(person);
      const td = el("td", [cls, value instanceof Node ? "" : signCls(value)].filter(Boolean).join(" "));
      if (value instanceof Node) td.append(value); else td.textContent = value;
      tr.append(td);
    }
    table.append(tr);
  }
  return table;
}
function nameCell(person) {
  const box = el("span", "");
  box.append(el("span", "", person.names.join(", ")));
  if ((person.titles || [])[0]) box.append(el("small", "", person.titles[0]));
  return box;
}
function overview(company, data, sig) {
  const parts = [];
  const people = peopleWith(company, sig.keys, sig.insiders);
  const card = el("div", `os-card${sig.side === "sell" ? " sell-card" : ""}`);
  const top = el("div", "os-card-top");
  top.append(el("span", `os-signal ${sig.side}`, sig.text));
  if (sig.kind === "buy") top.append(el("span", "os-evidence", `Checks ${evidence(company)} / 3`));
  card.append(top, el("p", "os-d-head", headline(company, sig)));
  const line = explanation(company, sig);
  if (line) card.append(el("p", "os-detail-line", line));
  const tiles = el("div", "os-tiles");
  const tile = (value, label) => { const t = el("div", "os-tile"); t.append(el("b", signCls(value), value), el("span", "", label)); tiles.append(t); };
  const value = amount(company, sig);
  const baseLabel = sig.kind === "buy" ? "total bought" : sig.kind === "other" ? "moved" : sig.kind === "holder" ? "traded" : "total sold";
  const shareOfCap = sig.kind !== "other" ? capPct(value, company.market_cap) : "";
  if (value) tile(money(value), shareOfCap ? `${baseLabel} · ${shareOfCap} of cap` : baseLabel);
  const vp = vsPaid(company, sig);
  if (vp) tile(pct(vp.diff), `vs avg ${price(vp.avg)}`);
  else if (people.length) tile(String(people.length), people.length === 1 ? (sig.insiders === false ? "holder" : "insider") : (sig.insiders === false ? "holders" : "insiders"));
  const median = people.length > 1 ? medianHolding(people) : null;
  const lead = people.find((p) => p.holding);
  if (median !== null) tile(pct(median), "median holding change");
  else if (lead) tile(holdingChange(lead).text.replace("holding ", ""), `holding · ${lead.role} ${lead.names[0]}`);
  const { first, last } = tradeSpan(people, sig.keys);
  if (first) tile(first === last ? day(first) : span(first, last), "trade dates");
  if (tiles.childNodes.length) card.append(tiles);
  parts.push(card);
  const why = checks(company, sig);
  if (why.length) {
    const section = el("div", "os-section");
    section.append(el("h3", "", "Buy checks"));
    for (const [on, text] of why) {
      const item = el("div", "os-check");
      item.append(el("span", `os-pip${on ? " on" : ""}`), el("span", "", text));
      section.append(item);
    }
    parts.push(section);
  }
  parts.push(chart(company, data, sig));
  const paidLine = priceLine(company, sig);
  if (paidLine) parts.push(withSigns("os-detail-line os-tabular", paidLine));
  const shortText = shortLine(company, data);
  if (shortText) parts.push(el("p", "os-detail-line os-tabular", shortText));
  if (people.length) {
    const section = el("div", "os-section");
    section.append(el("h3", "", sig.insiders === false ? "Holders involved" : "Insiders involved"));
    section.append(peopleTable(people, [
      ["Role", "", (p) => p.role], ["Name", "", nameCell],
      [sig.kind === "buy" ? "Bought" : sig.kind === "holder" ? "Traded" : "Sold", "num", (p) => money(sum(p.money, sig.keys))],
      ["Holding", "num", (p) => { const h = holdingChange(p); return h ? h.text.replace("holding ", "") : "—"; }],
    ]));
    parts.push(section);
  }
  if ((company.stakes || []).length) parts.push(stakesSection(company));
  const lists = el("div", "os-section");
  lists.append(el("h3", "", "Screener membership"));
  const chips = el("div", "os-d-chips");
  if ((company.lists || []).length) for (const item of fmtLists(company.lists)) chips.append(el("span", "os-chip", item));
  else chips.append(el("span", "os-detail-line", company.eligible ? "Not on this week's Hot tape, Growth or Cheap lists." : "Outside the eligible universe."));
  lists.append(chips);
  parts.push(lists);
  const limits = el("div", "os-section os-limits");
  limits.append(el("h3", "", "What we can't tell yet"));
  limits.append(el("p", "", "Codes P and S do not prove an open-market trade; a trade is called private only when its footnote says so."));
  limits.append(el("p", "", data.history
    ? `History covers buys and sales filed ${longDay(data.history.filed_from)} – ${longDay(data.history.filed_until)} (3Y History tab); later filings are not in the SEC's quarterly data yet.`
    : `Whether this is unusual for these people: this page holds the last ${data.window.sessions} trading days only, not their history.`));
  if ((company.flags || {}).rows_to_check) limits.append(el("p", "", `${plural(company.flags.rows_to_check, "row")} held back to check, not in the totals.`));
  parts.push(limits);
  return parts;
}
function stakesSection(company) {
  const box = el("div", "os-section os-filings");
  box.append(el("h3", "", "13D/13G filed in the window"));
  for (const s of company.stakes || []) {
    const text = `${day(s.day)} · ${String(s.form).replace("SCHEDULE ", "")}${s.amendment ? ` No. ${s.amendment}` : ""} · ${s.lead} ${pctText(s.pct)}${s.exit ? " (5% or less)" : ""}`;
    const url = secUrl(s.url);
    if (!url) { box.append(el("p", "os-detail-line", text)); continue; }
    const a = el("a", "", `${text} ↗`);
    a.href = url; a.target = "_blank"; a.rel = "noopener noreferrer";
    box.append(a);
  }
  return box;
}
function stakeOverview(company, data, sig) {
  const c = sig.chain;
  const parts = [];
  const card = el("div", "os-card");
  const top = el("div", "os-card-top");
  top.append(el("span", `os-signal ${sig.side}`, sig.text));
  card.append(top, el("p", "os-d-head", headline(company, sig)));
  const line = explanation(company, sig);
  if (line) card.append(el("p", "os-detail-line", line));
  if (c) {
    const tiles = el("div", "os-tiles");
    const tile = (value, label) => { const t = el("div", "os-tile"); t.append(el("b", signCls(value), value), el("span", "", label)); tiles.append(t); };
    tile(pctText(c.last.pct), "of the class");
    if (c.last.shares) tile(count(c.last.shares), "shares");
    if (c.last.event) tile(day(c.last.event), "event date");
    tile(day(c.last.day), "filed");
    card.append(tiles);
  }
  parts.push(card);
  if (c) {
    const said = [...c.filings].reverse().find((f) => f.purpose);
    if (said) {
      const section = el("div", "os-section");
      section.append(el("h3", "", `Stated purpose (13D Item 4, filed ${day(said.day)}, as written)`));
      section.append(el("p", "os-purpose", said.purpose));
      parts.push(section);
    }
    const section = el("div", "os-section");
    section.append(el("h3", "", "Holders in the latest filing"));
    section.append(peopleTable(c.last.holders || [], [
      ["Holder", "", (h) => h.name], ["Type", "", (h) => TYPE_WORD[h.type] || h.type || ""],
      ["Stake", "num", (h) => pctText(h.pct)], ["Shares", "num", (h) => (h.shares ? count(h.shares) : "—")],
    ]));
    parts.push(section);
  }
  parts.push(chart(company, data, sig));
  const shortText = shortLine(company, data);
  if (shortText) parts.push(el("p", "os-detail-line os-tabular", shortText));
  parts.push(stakesSection(company));
  const limits = el("div", "os-section os-limits");
  limits.append(el("h3", "", "What we can't tell yet"));
  limits.append(el("p", "", "The stake is as of the event date in the filing, not today. Holders amend only for material changes. Members of a group each report what they may be deemed to own, so the largest figure is shown, never the sum."));
  limits.append(el("p", "", "A 13D is filed by holders who do not claim to be passive; on its own it does not mean an activist campaign. The purpose text is the holder's own words."));
  parts.push(limits);
  return parts;
}
function historyTab(company, data) {
  const h = data.history;
  const box = el("div", "os-section");
  box.append(el("p", "os-detail-line", `Open-market buys and sales (codes P and S) in SEC filings from ${longDay(h.filed_from)} to ${longDay(h.filed_until)}, before each person's first trade in this window. Later filings are not in the SEC's quarterly data yet.`));
  const people = (company.people || []).filter((p) => HISTORY_KEYS.some((k) => (p.money || {})[k]));
  if (!people.length) box.append(el("p", "os-detail-line", "Nobody here bought or sold in the window."));
  for (const p of people) {
    const x = p.history;
    const item = el("div", "os-section");
    item.append(el("h3", "", `${p.role} · ${p.names[0]}`));
    box.append(item);
    if (!x) { item.append(el("p", "os-detail-line", "No buys or sales in this period.")); continue; }
    item.append(el("p", "os-detail-line", x.label === "routine"
      ? `Routine trader: ${x.reason} (${(x.months || []).map((m) => MONTHS[m - 1]).join(", ")}).`
      : x.label === "opportunistic" ? `Opportunistic trader: ${x.reason}.` : `Not labelled routine or opportunistic: ${x.reason}.`));
    item.append(el("p", "os-detail-line", [x.last_buy ? `last buy ${longDay(x.last_buy)}` : "no buy",
      x.last_sell ? `last sale ${longDay(x.last_sell)}` : "no sale", `${plural(x.buys, "buy")}, ${plural(x.sells, "sale")}`].join(" · ")));
    item.append(peopleTable(x.trades || [], [
      ["Traded", "", (t) => longDay(t[0])], ["", "", (t) => (t[1] === "P" ? "bought" : "sold")],
      ["Shares", "num", (t) => Number(t[2] || 0).toLocaleString()], ["Price", "num", (t) => price(t[3])],
      ["Value", "num", (t) => (t[2] && t[3] ? money(t[2] * t[3]) : "—")],
    ]));
  }
  return [box];
}
function filingsTab(company) {
  const box = el("div", "os-section os-filings");
  box.append(el("p", "os-detail-line", `${plural((company.filings || []).length, "filing")} in the window, newest first.`));
  for (const filing of company.filings || []) {
    const url = secUrl(filing.url);
    if (!url) continue;
    const a = el("a", "", `${day(filing.day)} · ${filing.accession} ↗`);
    a.href = url; a.target = "_blank"; a.rel = "noopener noreferrer";
    box.append(a);
  }
  return [box];
}
function insidersTab(company) {
  const activity = (p) => {
    const items = Object.entries(p.money || {}).map(([k, v]) => `${MONEY_LABEL[k] || k} ${money(v)}`);
    for (const [k, n] of Object.entries(p.routine || {})) items.push(plural(n, ROUTINE_LABEL[k] || k));
    return items.join("; ");
  };
  const section = el("div", "os-section");
  section.append(peopleTable(company.people || [], [
    ["Role", "", (p) => p.role], ["Name", "", nameCell], ["Activity", "", activity],
    ["Traded", "", (p) => span(p.first_trade, p.last_trade)],
    ["Holding", "", (p) => { const h = holdingChange(p); return h ? h.text.replace("holding ", "") : "—"; }],
    ["Plan adopted", "", (p) => (p.plan_adopted || []).join(", ") || "—"],
  ]));
  return [section];
}
function updateStepButtons() {
  const prev = $("os-prev"), next = $("os-next"), pos = $("os-step-pos");
  if (!prev || !next || !pos) return;
  const idx = state.currentList.findIndex((c) => c.symbol === state.selected);
  prev.disabled = idx <= 0;
  next.disabled = idx < 0 || idx >= state.currentList.length - 1;
  pos.textContent = idx >= 0 ? `${idx + 1} / ${state.currentList.length}` : "";
}
function stepSelection(delta) {
  if (!state.currentList.length) return;
  let idx = state.currentList.findIndex((c) => c.symbol === state.selected);
  idx = idx < 0 ? 0 : Math.max(0, Math.min(state.currentList.length - 1, idx + delta));
  const target = state.currentList[idx];
  if (!target) return;
  if (idx >= state.shown) { state.shown = idx + 10; render(); }
  openDetail(target, state.view);
  const rowEl = $("os-rows").querySelector(`.os-row[data-symbol="${CSS.escape(target.symbol)}"]`);
  if (rowEl) rowEl.scrollIntoView({ block: "nearest" });
}
function openDetail(company, view) {
  const data = state.data;
  state.selected = company.symbol;
  const sig = signal(company, view);
  const body = $("os-detail-body");
  const top = el("div", "os-d-top");
  const titleLine = el("div", "os-d-title-line");
  if (globalThis.TLWatch) titleLine.append(globalThis.TLWatch.button(company.symbol, company.name));
  const title = el("h2", "", company.symbol);
  title.id = "os-detail-title";
  titleLine.append(title, el("span", "os-d-name", company.name));
  const ctx = company.prices || {};
  const m1 = move1m(ctx);
  const facts = withSigns("os-d-facts", [ctx.close ? `${price(ctx.close.value)} close ${day(ctx.close.day)}` : "",
    m1 !== null ? `1M ${pct(m1)}` : "",
    ctx.move_3m !== null && ctx.move_3m !== undefined ? `3M ${pct(ctx.move_3m)}` : "",
    company.market_cap ? money(company.market_cap) : "",
    company.industry || ""].filter(Boolean).join(" · "));
  const chips = el("div", "os-d-chips");
  for (const item of fmtLists(company.lists)) chips.append(el("span", "os-chip", item));
  if (!company.eligible) chips.append(el("span", "os-chip muted", "outside eligible set"));
  if (isNew(company, data.window.until, view)) chips.append(el("span", "os-new", "NEW THIS WEEK"));
  top.append(titleLine, facts, chips);
  const tabs = el("div", "os-d-tabs");
  tabs.setAttribute("role", "tablist");
  const pane = el("div", "os-d-pane");
  const panes = { overview: () => (sig.kind === "stake" ? stakeOverview(company, data, sig) : overview(company, data, sig)) };
  const labels = { overview: "Overview" };
  if (data.history) { panes.history = () => historyTab(company, data); labels.history = "3Y History"; }
  panes.insiders = () => insidersTab(company);
  labels.insiders = `People (${(company.people || []).length})`;
  panes.filings = () => filingsTab(company);
  labels.filings = `SEC (${(company.filings || []).length})`;
  const show = (key) => {
    pane.replaceChildren(...panes[key]());
    for (const b of tabs.children) {
      b.setAttribute("aria-selected", String(b.dataset.key === key));
    }
  };
  for (const key of Object.keys(panes)) {
    const b = el("button", "", labels[key]);
    b.type = "button";
    b.dataset.key = key;
    b.setAttribute("role", "tab");
    b.addEventListener("click", () => show(key));
    tabs.append(b);
  }
  const links = el("div", "os-d-links");
  if (company.eligible) {
    const r = el("a", "os-button primary", `Open ${company.symbol} in Research Lab →`);
    r.href = `./?q=${encodeURIComponent(company.symbol)}`;
    links.append(r);
  }
  const t = el("a", "os-button", `${company.symbol} ticker →`);
  t.href = `./ticker.html?t=${encodeURIComponent(company.symbol)}`;
  links.append(t);
  const all = secUrl(`https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=${encodeURIComponent(company.cik)}&type=4&dateb=&owner=include&count=40`);
  if (all) { const a = el("a", "os-button", "SEC Form 4 ↗"); a.href = all; a.target = "_blank"; a.rel = "noopener noreferrer"; links.append(a); }
  body.replaceChildren(top, tabs, pane, links);
  show("overview");
  const dialog = $("os-detail");
  updateStepButtons();
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = 0;
  markSelected();
}

// ---------- start ----------
function setup(data) {
  state.data = data;
  const { universe, coverage } = data;
  const read = Number((coverage || {}).xml_read) || 0;
  $("os-built").textContent = `Built ${day(String(data.built_at).slice(0, 10))}`;
  $("os-build").textContent = `Run ${data.run_id} · method ${data.method_version} · lists from freeze ${data.freeze_as_of || "unknown"}`
    + (read ? ` · ${read.toLocaleString()} Form 4/5 filings read for ${Number(universe.issuers).toLocaleString()} issuers` : "");
  $("os-eligible-count").textContent = Number(universe.eligible).toLocaleString();
  const tabBox = $("os-tabs");
  for (const view of VIEWS) {
    const button = el("button", "os-tab", view.label);
    button.type = "button";
    button.setAttribute("role", "tab");
    button.dataset.view = view.key;
    button.setAttribute("aria-selected", String(view.key === state.view));
    button.append(el("span", "cnt num", ""));
    button.addEventListener("click", () => setView(view.key));
    tabBox.append(button);
  }
  const sort = $("os-sort");
  for (const [key, label] of Object.entries(SORTS)) {
    const option = el("option", "", label);
    option.value = key;
    sort.append(option);
  }
  sort.addEventListener("change", (e) => { state.sort = e.target.value; state.shown = PAGE; render(); });
  for (const b of document.querySelectorAll(".os-sorter")) {
    b.addEventListener("click", () => { if (b.disabled) return; state.sort = b.dataset.sort; state.shown = PAGE; render(); });
  }
  $("os-eligible").addEventListener("change", (e) => { state.eligible = e.target.checked; state.shown = PAGE; render(); });
  $("os-lists").addEventListener("change", (e) => { state.lists = e.target.checked; state.shown = PAGE; render(); });
  $("os-watch").addEventListener("change", (e) => { state.watch = e.target.checked; state.shown = PAGE; render(); });
  if (globalThis.TLWatch) {
    globalThis.TLWatch.onChange((items) => {
      $("os-watch-count").textContent = items.length.toLocaleString();
      if (state.watch) render();
    });
  } else $("os-watch").closest("label").hidden = true;
  $("os-fresh").addEventListener("change", (e) => { state.fresh = e.target.checked; state.shown = PAGE; render(); });
  $("os-query").addEventListener("input", (e) => {
    const started = !state.query.trim() && e.target.value.trim();
    state.query = e.target.value;
    state.shown = PAGE;
    if (started && state.view !== "all") setView("all"); else render();
  });
  $("os-more").addEventListener("click", () => { state.shown += PAGE; render(); });
  $("os-show-other").addEventListener("click", () => { setView("other"); $("os-tabs").scrollIntoView({ block: "start" }); });
  $("os-back").addEventListener("click", () => setView("all"));
  const dialog = $("os-detail");
  // Light-dismiss Safari fallback for browsers without closedby="any" support.
  if (!("closedBy" in HTMLDialogElement.prototype)) {
    dialog.addEventListener("click", (event) => {
      if (event.target !== dialog) return;
      const rect = dialog.getBoundingClientRect();
      const inside = rect.top <= event.clientY && event.clientY <= rect.top + rect.height
        && rect.left <= event.clientX && event.clientX <= rect.left + rect.width;
      if (!inside) dialog.close();
    });
  }
  dialog.addEventListener("close", () => markSelected());
  $("os-prev").addEventListener("click", () => stepSelection(-1));
  $("os-next").addEventListener("click", () => stepSelection(1));
  document.addEventListener("keydown", (e) => {
    if (!dialog.open) return;
    const tag = (document.activeElement && document.activeElement.tagName) || "";
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
    if (e.key === "ArrowDown" || e.key === "j") { e.preventDefault(); stepSelection(1); }
    else if (e.key === "ArrowUp" || e.key === "k") { e.preventDefault(); stepSelection(-1); }
  });
  $("os-status").hidden = true;
  render();
}
function start() {
  fetch("./ownership-signals.json", { cache: "no-cache" })
    .then((response) => {
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return response.json();
    })
    .then((data) => {
      if (data.schema !== SCHEMA || !Array.isArray(data.companies)) throw new Error("unexpected data version");
      setup(data);
    })
    .catch((error) => {
      console.error("Insights could not load:", error);
      const status = $("os-status");
      status.textContent = "Insights could not be loaded. Try again later.";
      status.classList.add("error");
    });
}
start();
