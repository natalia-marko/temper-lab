const $ = (id) => document.getElementById(id);

function day(iso) {
  return new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-GB", {
    day: "numeric", month: "short", year: "numeric", timeZone: "UTC",
  });
}

function shortDay(iso) {
  return new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-GB", {
    day: "numeric", month: "short", timeZone: "UTC",
  });
}

function weekdayDay(iso) {
  return new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-GB", {
    weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC",
  }).replace(",", "");
}

function weekdayShort(iso) {
  return new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-GB", {
    weekday: "short", day: "numeric", month: "short", timeZone: "UTC",
  }).replace(",", "");
}

function weekdayLong(iso) {
  return new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", timeZone: "UTC" });
}

function percent(value, digits = 1) {
  if (!Number.isFinite(value)) return "—";
  return `${value > 0 ? "+" : ""}${(value * 100).toFixed(digits)}%`;
}

function dollars(value) {
  return Number.isFinite(value) ? `$${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : "—";
}

function wholeDollars(value) {
  return Number.isFinite(value) ? `$${Math.round(value).toLocaleString("en-US")}` : "—";
}

function levelPercent(value) {
  return Number.isFinite(value) ? `${(value * 100).toFixed(1)}%` : "—";
}

// A share as a whole percent: 0.4229 -> "42%".
function whole(value) {
  return Number.isFinite(value) ? `${Math.round(value * 100)}%` : "—";
}

// VIX and VXN are annualised; one standard deviation over about a month is the index / sqrt(12).
function monthRange(close) {
  return Number.isFinite(close) && close > 0 ? Math.round(close / Math.sqrt(12)) : null;
}

function appendText(parent, tag, value, className) {
  const element = document.createElement(tag);
  element.textContent = value;
  if (className) element.className = className;
  parent.appendChild(element);
  return element;
}

function indexAverageStatus(details, symbol) {
  const dates = details?.dates || [];
  const closes = details?.index_closes?.[symbol];
  const averages = details?.index_sma_200?.[symbol];
  if (!Array.isArray(closes) || !Array.isArray(averages) || closes.length !== dates.length || averages.length !== dates.length || !dates.length) {
    return null;
  }
  const last = dates.length - 1;
  const close = closes[last], average = averages[last];
  if (!Number.isFinite(close) || !Number.isFinite(average) || close <= 0 || average <= 0) return null;
  const gap = close / average - 1;
  if (close === average) {
    return { close, average, gap: 0, side: "at", since: null, crossed: false, complete: false, sessions: 1 };
  }
  const above = close > average;
  const side = above ? "above" : "below";
  let streakStart = last, crossed = false, complete = true;
  for (let i = last - 1; i >= 0; i -= 1) {
    const c = closes[i], a = averages[i];
    if (!Number.isFinite(c) || !Number.isFinite(a) || c <= 0 || a <= 0) {
      complete = false;
      break;
    }
    if ((c > a) === above && c !== a) {
      streakStart = i;
    } else {
      crossed = true;
      break;
    }
  }
  return {
    close, average, gap, side,
    since: crossed ? dates[streakStart] : null,
    crossed, complete: !crossed && complete,
    sessions: last - streakStart + 1,
  };
}

function formatIndexAverage(status) {
  if (!status) return "";
  if (status.side === "at") return "at its 200-day avg";
  const base = `${(Math.abs(status.gap) * 100).toFixed(1)}% ${status.side} 200-day avg`;
  if (status.crossed && status.since) return `${base} · ${status.side} since ${day(status.since)}`;
  if (status.complete) return `${base} · ${status.side} all ${status.sessions} sessions`;
  return base;
}

// index: which fund the weather strip shows (QQQ by default; SPY on request).
// view: what the market map highlights (the Shortlist by default).
const moodState = { mood: null, period: 63, index: 'qqq', view: 'shortlist', observer: null };
const WINDOW_LABEL = { 63: '3 months', 252: '12 months' };
const RETURN_BANDS = [
  { label: 'Below −40%', max: -0.4 }, { label: '−40% to −20%', max: -0.2 },
  { label: '−20% to −10%', max: -0.1 }, { label: '−10% to 0%', max: 0 },
  { label: '0% to +10%', max: 0.1 }, { label: '+10% to +20%', max: 0.2 },
  { label: '+20% to +40%', max: 0.4 }, { label: '+40% or more', max: Infinity },
];

function median(values) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  if (!sorted.length) return null;
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function marketBreakdown(details, period, onLists = false) {
  const rows = (details?.stock_returns || []).filter(row =>
    (!onLists || row.on_lists === true)
    && Number.isFinite(row.return_63) && Number.isFinite(row.return_252));
  const values = rows.map(row => row[`return_${period}`]);
  const bins = RETURN_BANDS.map(band => ({ label: band.label, count: 0 }));
  const bySector = new Map();
  for (const row of rows) {
    const value = row[`return_${period}`];
    const index = RETURN_BANDS.findIndex(band => value < band.max);
    bins[index].count += 1;
    const key = row.sector || sectorFor(row.industry);  // exported company sector (List check's rule); older files map the industry
    if (!bySector.has(key)) bySector.set(key, []);
    bySector.get(key).push(value);
  }
  const sectors = Array.from(bySector, ([key, returns]) => ({
    key, label: sectorLabel(key), median: median(returns), count: returns.length,
    up: returns.filter(value => value > 0).length / returns.length,
  })).sort((a, b) => b.median - a.median || a.label.localeCompare(b.label));
  return { bins, sectors, count: rows.length, median: median(values),
    up: rows.length ? values.filter(value => value > 0).length / rows.length : null };
}

function listBreadthOf(mood) {
  if (mood?.list_breadth) return mood.list_breadth;
  const rows = (mood?.market_details?.stock_returns || []).filter((row) => row.on_lists
    && Number.isFinite(row.return_63) && Number.isFinite(row.return_252));
  if (!rows.length) return null;
  const values63 = rows.map((row) => row.return_63);
  const values252 = rows.map((row) => row.return_252);
  return {
    n_63: rows.length,
    up_63: values63.filter((value) => value > 0).length / rows.length,
    median_63: median(values63),
    n_252: rows.length,
    up_252: values252.filter((value) => value > 0).length / rows.length,
    median_252: median(values252),
  };
}

function tapeHeadline(mood, period) {
  const spy = mood.indices?.SPY?.[`return_${period}`];
  const qqq = mood.indices?.QQQ?.[`return_${period}`];
  const up = mood.breadth?.[`up_${period}`];
  const middle = mood.breadth?.[`median_${period}`];
  // The market only: how list names compare is on List check, with its selection caveat.
  if (![spy, qqq, up, middle].every(Number.isFinite)) return 'The Friday market snapshot';
  if (up === 0.5) return 'Half of eligible stocks rose.';
  if (spy > 0 && qqq > 0 && up < 0.5) return 'Indices rose. Most eligible stocks did not.';
  if (spy < 0 && qqq < 0 && up > 0.5) return 'Indices fell. Most eligible stocks rose.';
  if (spy > 0 && qqq > 0 && middle < Math.min(spy, qqq)) return 'Indices rose faster than the median stock.';
  if (spy > 0 && qqq > 0) return 'Indices and most eligible stocks rose.';
  if (spy < 0 && qqq < 0) return 'Indices fell. Fewer than half of eligible stocks rose.';
  return 'The two indices moved in different directions.';
}

function svgElement(parent, tag, attributes, text) {
  const element = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attributes || {})) element.setAttribute(key, value);
  if (text != null) element.textContent = text;
  parent.appendChild(element);
  return element;
}

// Dollar gridlines at the finest round step (1, 2, 2.5 or 5 × 10^k) that gives at most `most`
// lines between `lo` and `hi`, with as few decimals as the step needs ($5 -> 0, $2.5 -> 1).
function priceTicks(lo, hi, most = 6) {
  const span = Math.max(hi - lo, 1e-9);
  for (let unit = 10 ** Math.floor(Math.log10(span / 10)); ; unit *= 10) {
    for (const multiple of [1, 2, 2.5, 5]) {
      const step = multiple * unit;
      const first = Math.ceil(lo / step - 1e-9), last = Math.floor(hi / step + 1e-9);
      if (last - first + 1 > most) continue;
      const ticks = [];
      for (let index = first; index <= last; index += 1) ticks.push(Number((index * step).toPrecision(12)));
      const digits = [0, 1, 2].find(d => Math.abs(step * 10 ** d - Math.round(step * 10 ** d)) < 1e-6) ?? 2;
      return { ticks, digits };
    }
  }
}

function axisDollars(value, digits) {
  return `$${value.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}

// Each Cboe volatility index paired with its index fund.
const VOL_INDICES = [
  { key: 'vix', name: 'VIX', fund: 'SPY', series: 'spy', title: 'S&P 500' },
  { key: 'vxn', name: 'VXN', fund: 'QQQ', series: 'qqq', title: 'Nasdaq-100' },
];
const FAN_LOOKBACK = 63;

function fanBand(last, close, steps = 21) {
  // One standard deviation from option prices: close / 100 × √(t / 252). At 21 sessions
  // that is close / √12, the range the written-down check tests; the shape before it is assumed.
  if (!(last > 0) || !(close > 0)) return null;
  const s = close / 100;
  return Array.from({ length: steps + 1 }, (_, t) => ({
    t, lo: last * (1 - s * Math.sqrt(t / 252)), hi: last * (1 + s * Math.sqrt(t / 252)),
  }));
}

function fanView(mood, spec, period = FAN_LOOKBACK) {
  const block = mood?.[spec.key], details = mood?.market_details;
  if (block?.range_check?.passed !== true) return null;
  const closes = details?.index_closes?.[spec.fund], dates = details?.dates;
  if (!Array.isArray(closes) || !Array.isArray(dates) || closes.length !== dates.length || closes.length < period + 1) return null;
  const start = closes.length - period - 1, past = closes.slice(start), last = past.at(-1);
  const band = Number.isFinite(last) ? fanBand(last, block.close) : null;
  if (!band) return null;
  const ahead = Array.isArray(mood.sessions_ahead) && mood.sessions_ahead.length === band.length - 1 ? mood.sessions_ahead : null;
  return { dates: dates.slice(start), closes: past, last, band, ahead };
}

function rangeLine(mood, spec) {
  const view = fanView(mood, spec, 1), block = mood?.[spec.key];
  if (!view) return '';
  const end = view.band.at(-1), when = view.ahead ? `by ${shortDay(view.ahead.at(-1))}` : 'over ~1 month';
  return `30d ${spec.name} cone: ±${monthRange(block.close)}% (${wholeDollars(end.lo)}–${wholeDollars(end.hi)} ${when})`;
}

function rangeMethod(mood) {
  return VOL_INDICES.map(({ key, name, fund }) => {
    const check = mood?.[key]?.range_check;
    if (!mood?.[key]) return '';
    if (!check) return `${fund} with ${name}: not checked yet (its fund history before 2020 is not loaded), so no line.`;
    const share = value => `${Math.round(value * 100)}%`;
    return `${fund} with ${name}: inside ${share(check.share_inside)} of ${check.months} month-ends`
      + ` (${check.first.slice(0, 7)} to ${check.last.slice(0, 7)}; fell further ${share(check.fell_beyond)}, rose further ${share(check.rose_beyond)})`
      + (check.passed ? '.' : ', below the rule, so no line.');
  }).filter(Boolean).join(' ');
}

function volGaugeSummary(block) {
  if (!block || !Number.isFinite(block.close)) return null;
  const valid = (block.series?.closes || []).filter(Number.isFinite);
  const ref = block.reference || null;
  const min1y = valid.length ? Math.min(...valid) : block.close;
  const max1y = valid.length ? Math.max(...valid) : block.close;
  const med = Number.isFinite(ref?.median) ? ref.median : null;
  const p90 = Number.isFinite(ref?.p90) ? ref.p90 : null;
  const lo = Math.min(min1y, med != null ? med * 0.85 : min1y, block.close);
  const hi = Math.max(max1y, p90 != null ? p90 * 1.1 : max1y, block.close);
  const span = Math.max(hi - lo, 1e-6);
  const pos = value => Math.max(2, Math.min(98, ((value - lo) / span) * 100));
  const aboveTop10 = p90 != null && block.close >= p90;
  const aboveMedian = med != null && block.close >= med;
  const yearHigh = valid.length > 1 && block.close >= max1y - 1e-6;
  let badge = '', tone = 'low';
  if (aboveTop10) {
    badge = yearHigh ? 'Above 3-yr top 10% · 1-yr high' : 'Above 3-yr top 10%';
    tone = 'high';
  } else if (aboveMedian) {
    badge = 'Above 3-yr median';
    tone = 'mid';
  } else if (med != null) {
    badge = 'Below 3-yr median';
    tone = 'low';
  }
  return {
    close: block.close, changeWeek: block.change_points_week, asOf: block.as_of,
    min1y, max1y, median: med, p90, aboveTop10, aboveMedian, yearHigh, badge, tone, pos,
  };
}

// Where a volatility close sits against its own 3-year lines: 'top' (at or above the 90th
// percentile), 'above' (at or above the median) or 'below'. Both lines are needed.
function volState(block) {
  const close = block?.close, ref = block?.reference;
  if (!Number.isFinite(close) || !Number.isFinite(ref?.median) || !Number.isFinite(ref?.p90)) return null;
  if (close >= ref.p90) return 'top';
  return close >= ref.median ? 'above' : 'below';
}
const VOL_PHRASE = { top: 'in its 3-year top 10%', above: 'above its 3-year median', below: 'below its 3-year median' };

// Eligible stocks with both return windows: the population of the map and every return figure.
function completeRows(details) {
  return (details?.stock_returns || []).filter(row => Number.isFinite(row.return_63) && Number.isFinite(row.return_252));
}

// The header sentence: both windows named, then trend and volatility. Facts only.
function headSummary(mood) {
  const b = mood?.breadth || {}, rows = completeRows(mood?.market_details);
  const sentences = [];
  if (Number.isFinite(b.up_252) && rows.length) {
    const fell = rows.filter(row => row.return_63 < 0).length / rows.length;
    const yearUp = b.up_252 >= 0.5;
    const year = `${whole(b.up_252)} of stocks are up on the year`;
    if (fell > 0.5) sentences.push(`${year}${yearUp ? ', but' : ', and'} ${whole(fell)} fell this quarter.`);
    else if (Number.isFinite(b.up_63)) sentences.push(`${year}${yearUp ? ', and' : ', but'} ${whole(b.up_63)} rose this quarter.`);
  }
  const details = mood?.market_details, q = indexAverageStatus(details, 'QQQ'), s = indexAverageStatus(details, 'SPY');
  let trend = '';
  if (q && s) {
    trend = q.side === s.side ? `Both indices sit ${q.side} their 200-day average`
      : `QQQ sits ${q.side} its 200-day average, SPY ${s.side}`;
  }
  const vxn = volState(mood?.vxn), vix = volState(mood?.vix);
  const vol = vxn && vix ? (vxn === vix ? [['volatility', vxn]] : [['VXN', vxn], ['VIX', vix]])
    : vxn ? [['VXN', vxn]] : vix ? [['VIX', vix]] : [];
  if (trend && vol.length) sentences.push(`${trend}, with ${vol.map(([name, state]) => `${name} ${VOL_PHRASE[state]}`).join(' and ')}.`);
  else if (trend) sentences.push(`${trend}.`);
  else if (vol.length) {
    const text = vol.map(([name, state]) => `${name} is ${VOL_PHRASE[state]}`).join(' and ');
    sentences.push(`${text[0].toUpperCase()}${text.slice(1)}.`);
  }
  return sentences.join(' ');
}

// ---- The four readings ----------------------------------------------------------------

function meter(segments, marks, fill) {
  const bar = document.createElement('div');
  bar.className = 'mm-meter';
  for (const seg of segments) {
    const part = appendText(bar, 'span', '', `mm-seg ${seg.cls}`);
    part.style.left = `${seg.from.toFixed(1)}%`;
    part.style.width = `${Math.max(0, seg.to - seg.from).toFixed(1)}%`;
  }
  if (fill) {
    const part = appendText(bar, 'span', '', `mm-fill ${fill.cls}`);
    part.style.width = `${Math.max(0, Math.min(100, fill.width)).toFixed(1)}%`;
  }
  for (const mark of marks) {
    const tick = appendText(bar, 'span', '', `mm-mark ${mark.cls}`);
    tick.style.left = `${Math.max(0, Math.min(100, mark.at)).toFixed(1)}%`;
    if (mark.title) tick.setAttribute('title', mark.title);
  }
  return bar;
}

function fillCard(target, card) {
  if (!target) return;
  target.replaceChildren();
  appendText(target, 'p', card.k, 'mm-k');
  appendText(target, 'p', card.title, 'mm-title');
  if (card.num != null) {
    const row = appendText(target, 'div', '', 'mm-big');
    appendText(row, 'span', card.num, `mm-num${card.numClass ? ` ${card.numClass}` : ''}`);
    const unit = appendText(row, 'span', '', 'mm-unit');
    for (const line of card.unit || []) appendText(unit, 'span', line);
  }
  if (card.bar) target.appendChild(card.bar);
  if (card.scale) {
    const scale = appendText(target, 'div', '', 'mm-scale');
    for (const text of card.scale) appendText(scale, 'span', text);
  }
  if (card.note) appendText(target, 'p', card.note, 'mm-note');
}

function sinceText(status) {
  if (status.since) return `${status.side} since ${shortDay(status.since)}`;
  return status.complete ? `${status.side} all ${status.sessions} sessions` : status.side;
}

function renderTrend(mood) {
  const details = mood?.market_details, q = indexAverageStatus(details, 'QQQ'), s = indexAverageStatus(details, 'SPY');
  const k = '1 · Trend';
  if (!q) return fillCard($('mm-trend'), { k, title: 'No 200-day reading', note: 'QQQ daily history is unavailable in this snapshot.' });
  const title = s && s.side === q.side ? `Both ${q.side} the 200-day` : `QQQ ${q.side}, SPY ${s ? s.side : 'unread'}`;
  const scale = Math.max(0.1, Math.ceil(Math.max(Math.abs(q.gap), s ? Math.abs(s.gap) : 0) * 20) / 20);
  const at = gap => 50 + Math.max(-1, Math.min(1, gap / scale)) * 50;
  const marks = [{ at: 50, cls: 'zero' }];
  if (s) marks.push({ at: at(s.gap), cls: 'pin second', title: `SPY ${percent(s.gap)} vs its 200-day average` });
  marks.push({ at: at(q.gap), cls: 'pin', title: `QQQ ${percent(q.gap)} vs its 200-day average` });
  fillCard($('mm-trend'), {
    k, title, num: percent(q.gap), numClass: q.gap < 0 ? 'negative' : 'positive', unit: ['QQQ vs its', '200-day average'],
    bar: meter([{ from: 0, to: 50, cls: 'below' }, { from: 50, to: 100, cls: 'above' }], marks),
    note: `Dark: QQQ, ${sinceText(q)}${s ? ` · grey: SPY ${percent(s.gap)}, ${sinceText(s)}` : ''} · ends ±${Math.round(scale * 100)}%`,
  });
}

function renderVolCard(mood) {
  const k = '2 · Volatility', block = mood?.vxn, state = volState(block), info = volGaugeSummary(block);
  if (!state || !info) return fillCard($('mm-vol'), { k, title: 'No VXN reading', note: 'VXN and its 3-year lines are unavailable in this snapshot.' });
  const title = { top: 'In its 3-year top 10%', above: 'Above its 3-year median', below: 'Below its 3-year median' }[state];
  const med = info.pos(info.median), top = info.pos(info.p90);
  const vixState = volState(mood?.vix);
  const vix = vixState ? ` · VIX ${mood.vix.close.toFixed(1)}, ${vixState === state ? 'also ' : ''}${VOL_PHRASE[vixState]}` : '';
  fillCard($('mm-vol'), {
    k, title, num: info.close.toFixed(1), numClass: state === 'top' ? 'negative' : '', unit: ['VXN, the', 'Nasdaq-100 VIX'],
    bar: meter([{ from: 0, to: med, cls: 'calm' }, { from: med, to: top, cls: 'mid' }, { from: top, to: 100, cls: 'high' }],
      [{ at: top, cls: 'line', title: `3-year top 10% from ${info.p90.toFixed(1)}` },
        { at: info.pos(info.close), cls: 'pin', title: `VXN ${info.close.toFixed(2)}` }]),
    note: `Median ${info.median.toFixed(1)} · top 10% from ${info.p90.toFixed(1)}${vix}`,
  });
}

function renderParticipation(mood, period) {
  const label = WINDOW_LABEL[period], k = `3 · Participation · ${label}`;
  const b = mood?.breadth || {}, up = b[`up_${period}`], n = b[`n_${period}`];
  if (!Number.isFinite(up)) return fillCard($('mm-part'), { k, title: 'No breadth reading', note: 'Stock returns are unavailable in this snapshot.' });
  const lists = listBreadthOf(mood), listUp = lists?.[`up_${period}`], listN = lists?.[`n_${period}`];
  fillCard($('mm-part'), {
    k, title: up < 0.5 ? 'Fewer than half rose' : up === 0.5 ? 'Half rose' : 'More than half rose',
    num: whole(up), numClass: up < 0.5 ? 'negative' : 'positive',
    unit: [`of ${Number.isFinite(n) ? n.toLocaleString() : '—'} stocks`, `over ${label}`],
    bar: meter([], [{ at: 50, cls: 'zero', title: 'Half the stocks' }], { width: up * 100, cls: up < 0.5 ? 'down' : 'up' }),
    note: Number.isFinite(listUp) ? `Your ${listN.toLocaleString()} list names: ${whole(listUp)} · flat counts as not rising` : 'Flat counts as not rising',
  });
}

function renderNextMonth(mood) {
  const k = '4 · Next month', spec = VOL_INDICES.find(row => row.key === 'vxn'), block = mood?.vxn;
  const view = fanView(mood, spec, 1);
  if (!view) {
    const check = block?.range_check;
    return fillCard($('mm-next'), { k, title: 'No range shown', note: check
      ? `The written-down check is below its rule (inside ${whole(check.share_inside)} of ${check.months} month-ends), so no range.`
      : 'VXN is not checked yet, so no range.' });
  }
  const end = view.band.at(-1), check = block.range_check;
  fillCard($('mm-next'), {
    k, title: `Options price ±${monthRange(block.close)}%`,
    num: `${wholeDollars(end.lo)}–${Math.round(end.hi).toLocaleString('en-US')}`, numClass: 'positive',
    unit: [`QQQ ${view.ahead ? `by ${shortDay(view.ahead.at(-1))}` : 'over ~1 month'}`, `test passed · ${whole(check.share_inside)}`],
    bar: meter([{ from: 0, to: 100, cls: 'range' }], [{ at: 50, cls: 'pin', title: `QQQ ${dollars(view.last)}` }]),
    scale: [wholeDollars(end.lo), `QQQ ${wholeDollars(view.last)}`, wholeDollars(end.hi)],
  });
}

// ---- Market map -----------------------------------------------------------------------

const MAP_INK = { up: '#1e6547', down: '#c98a2e', off: '#d3dcd6' };
const QUADRANTS = [
  ['leading', 'Leading'], ['fading', 'Fading'], ['rebounding', 'Rebounding'], ['lagging', 'Lagging'],
];

function mapRows(mood, shortlist) {
  return completeRows(mood?.market_details).map(row => ({
    symbol: row.symbol, x: row.return_252, y: row.return_63, sector: row.sector || sectorFor(row.industry),
    lists: row.on_lists === true, short: Boolean(shortlist && shortlist.has(row.symbol)),
  }));
}

// Up = a return above zero, as everywhere on the page; flat counts as not up.
function quadrantOf(row) {
  return row.x > 0 ? (row.y > 0 ? 'leading' : 'fading') : (row.y > 0 ? 'rebounding' : 'lagging');
}

function quadrantCounts(rows) {
  const counts = { leading: 0, fading: 0, rebounding: 0, lagging: 0 };
  for (const row of rows) counts[quadrantOf(row)] += 1;
  return counts;
}

// The frame: the 2nd to 98th percentile of the returns, rounded out to 25%, always holding zero.
function axisRange(values, step = 0.25) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!sorted.length) return [-step, step];
  const at = p => sorted[Math.round(p * (sorted.length - 1))];
  const lo = Math.floor(Math.min(at(0.02), 0) / step + 1e-9) * step;
  const hi = Math.ceil(Math.max(at(0.98), 0) / step - 1e-9) * step;
  return [lo < 0 ? lo : -step, hi > 0 ? hi : step];
}

function axisTicks([lo, hi]) {
  const step = hi - lo > 1.5 ? 0.5 : 0.25, ticks = [];
  for (let value = Math.ceil(lo / step - 1e-9) * step; value <= hi + 1e-9; value += step) ticks.push(Number(value.toFixed(6)));
  return ticks;
}

// The Shortlist view's frame follows its names each week (Natalia, 6 Dec 2026): for each return it
// covers the Shortlist's 2nd–98th percentile, the two funds and the median stock, rounded out to 25%,
// and is never smaller than −20% to +60%. Other stocks outside it are not drawn; the few names beyond
// it sit on the edge as arrows. Your lists and All stocks keep the percentile frame above.
const SHORTLIST_MIN_FRAME = [-0.2, 0.6];

function shortlistRange(values, anchors = []) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const at = p => sorted[Math.round(p * (sorted.length - 1))];
  const fixed = anchors.filter(Number.isFinite);
  const lo = Math.min(at(0.02), ...fixed), hi = Math.max(at(0.98), ...fixed);
  return [lo < SHORTLIST_MIN_FRAME[0] ? Math.floor(lo * 4 + 1e-9) / 4 : SHORTLIST_MIN_FRAME[0],
    hi > SHORTLIST_MIN_FRAME[1] ? Math.ceil(hi * 4 - 1e-9) / 4 : SHORTLIST_MIN_FRAME[1]];
}

// A cropped frame also names its lower edge, so the reader sees where it starts.
function frameTicks(range, cropped) {
  const ticks = axisTicks(range);
  return cropped && ticks[0] > range[0] ? [range[0], ...ticks] : ticks;
}

function roundPercent(value) {
  return `${value > 0 ? '+' : value < 0 ? '−' : ''}${Math.abs(Math.round(value * 100))}%`;
}

// One line under the map, from the two published files: where the Shortlist sits, its largest
// sector, and its trend rules. Counts only.
function shortlistNote(rows, check) {
  const names = rows.filter(row => row.short);
  if (!names.length || !check) return '';
  const counts = quadrantCounts(names);
  let first = `${counts.leading} of ${names.length} leading, ${counts.fading} fading`;
  if (counts.rebounding) first += `, ${counts.rebounding} rebounding`;
  if (counts.lagging) first += `, ${counts.lagging} lagging`;
  const fading = names.filter(row => quadrantOf(row) === 'fading');
  if (fading.length >= 2) {
    const bySector = new Map();
    for (const row of fading) bySector.set(row.sector, (bySector.get(row.sector) || 0) + 1);
    const [key, count] = [...bySector].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0])))[0];
    if (count * 2 > fading.length) first += `, and ${count} of the ${fading.length} are ${sectorLabel(key).toLowerCase()}`;
  }
  const sentences = [`${first}.`];
  const largest = check.sectors?.concentration?.shortlist?.largest, size = check.groups?.shortlist?.count;
  const eligible = check.sectors?.counts?.eligible, total = check.groups?.eligible?.count;
  if (largest && size) {
    const share = largest.count / size, base = eligible && total ? (eligible[largest.sector] || 0) / total : 0;
    sentences.push(`${sectorLabel(largest.sector)} is ${whole(share)} of the Shortlist${base > 0 ? `, ${(share / base).toFixed(1)}× its share of all eligible stocks` : ''}.`);
  }
  const trend = check.trend;
  if (trend?.available && trend.counts?.shortlist && trend.signal_date && size) {
    sentences.push(`${trend.counts.shortlist.up} of ${size} up on all 3 trend rules (${shortDay(trend.signal_date)} close).`);
  }
  return sentences.join(' ');
}

let textCanvas = null;
function textWidth(text, size, weight = 600) {
  if (textCanvas === null) {
    const canvas = typeof document.createElement === 'function' ? document.createElement('canvas') : null;
    textCanvas = canvas && typeof canvas.getContext === 'function' ? canvas.getContext('2d') : false;
  }
  if (!textCanvas) return text.length * size * 0.64;
  textCanvas.font = `${weight} ${size}px Inter, "Helvetica Neue", Arial, sans-serif`;
  return textCanvas.measureText(text).width;
}

// Labels beside their points: every candidate spot around a point is scored for overlap with
// other labels, points and fixed text, for sitting nearer another point than its own, and for
// distance; then each label in turn moves to its cheapest spot until nothing improves.
// True when any Shortlist label (from index `from` onward) touches another label, another point or
// a corner name. Marks before `from` (QQQ, SPY, Median stock) stay on the plot either way, so a
// clash between two marks alone must not drop the Shortlist labels.
function labelsClash(items, boxes, obstacles, from = 0) {
  const hit = (a, b) => Math.min(a.x + a.w, b.x + b.w) > Math.max(a.x, b.x) + 0.5 && Math.min(a.y + a.h, b.y + b.h) > Math.max(a.y, b.y) + 0.5;
  return boxes.some((a, i) => i >= from && (
    boxes.some((c, j) => j !== i && hit(a, c))
    || items.some((it, j) => j !== i && hit(a, { x: it.ax - it.r, y: it.ay - it.r, w: it.r * 2, h: it.r * 2 }))
    || obstacles.some(o => hit(a, o))
  ));
}

function placeLabels(items, obstacles, bounds) {
  const overlap = (a, b, pad = 0) => Math.max(0, Math.min(a.x + a.w + pad, b.x + b.w + pad) - Math.max(a.x - pad, b.x - pad))
    * Math.max(0, Math.min(a.y + a.h + pad, b.y + b.h + pad) - Math.max(a.y - pad, b.y - pad));
  const gap = (px, py, b) => Math.hypot(Math.max(b.x - px, 0, px - b.x - b.w), Math.max(b.y - py, 0, py - b.y - b.h));
  const dots = items.map(it => ({ x: it.ax - it.r - 1.5, y: it.ay - it.r - 1.5, w: it.r * 2 + 3, h: it.r * 2 + 3 }));
  const rings = [4, 11, 20, 32, 46, 64, 86, 112];
  const options = items.map((it, i) => {
    const list = [];
    for (const dr of rings) {
      const radius = it.r + dr;
      for (let degrees = 0; degrees < 360; degrees += 22.5) {
        const a = degrees * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
        const px = it.ax + radius * c, py = it.ay - radius * s;
        const box = {
          x: c > 0.35 ? px : c < -0.35 ? px - it.w : px - it.w / 2,
          y: Math.abs(s) < 0.45 ? py - it.h / 2 : s > 0 ? py - it.h : py,
          w: it.w, h: it.h,
        };
        if (box.x < bounds.x0 || box.y < bounds.y0 || box.x + box.w > bounds.x1 || box.y + box.h > bounds.y1) continue;
        const own = gap(it.ax, it.ay, box);
        let cost = own * 3.5 + (own > 14 ? 45 : 0);
        for (const o of obstacles) {
          const ov = overlap(box, o, 1);
          if (ov > 0) cost += 25000 + ov * 400;
        }
        dots.forEach((dot, j) => {
          const ov = overlap(box, dot, 1);
          if (ov > 0) cost += 25000 + ov * 400;
          if (j !== i && gap(items[j].ax, items[j].ay, box) < own + 2) cost += 280;
        });
        list.push({ box, cost, own });
      }
    }
    if (!list.length) {
      const x = Math.min(Math.max(it.ax + it.r + 3, bounds.x0), bounds.x1 - it.w);
      const y = Math.min(Math.max(it.ay - it.h / 2, bounds.y0), bounds.y1 - it.h);
      list.push({ box: { x, y, w: it.w, h: it.h }, cost: 0, own: gap(it.ax, it.ay, { x, y, w: it.w, h: it.h }) });
    }
    return list;
  });
  const choice = items.map(() => -1);
  const pairCost = (a, b) => {
    const ov = overlap(a, b, 1);
    return ov > 0 ? 25000 + ov * 400 : 0;
  };
  const costOf = (i, k) => options[i][k].cost + choice.reduce((sum, c, j) =>
    (j === i || c < 0 ? sum : sum + pairCost(options[i][k].box, options[j][c].box)), 0);
  const crowd = items.map((it, i) => items.filter(other => Math.abs(other.ax - it.ax) < 70 && Math.abs(other.ay - it.ay) < 40).length * 1000 - i);
  const order = items.map((_, i) => i).sort((a, b) => crowd[b] - crowd[a]);
  for (let pass = 0; pass < 8; pass += 1) {
    let moved = false;
    for (const i of order) {
      let best = choice[i], bestCost = best < 0 ? Infinity : costOf(i, best);
      options[i].forEach((_, k) => { const c = costOf(i, k); if (c < bestCost - 1e-9) { best = k; bestCost = c; } });
      if (best !== choice[i]) { choice[i] = best; moved = true; }
    }
    if (!moved) break;
  }
  return items.map((it, i) => {
    const pick = options[i][choice[i]];
    const nearer = items.some((other, j) => j !== i && gap(other.ax, other.ay, pick.box) < pick.own + 3);
    return { ...pick.box, far: pick.own > 9 || nearer };
  });
}

function nearestPoint(box, x, y) {
  return [Math.min(Math.max(x, box.x), box.x + box.w), Math.min(Math.max(y, box.y), box.y + box.h)];
}

function renderMap() {
  const mood = moodState.mood, target = $('mm-map-chart');
  if (!mood || !target) return;
  target.replaceChildren();
  const readout = $('mm-map-readout'); readout.textContent = '';
  const check = globalThis.TLListCheck?.current || null;
  const shortlist = Array.isArray(check?.shortlist) ? new Set(check.shortlist) : null;
  const rows = mapRows(mood, shortlist), view = moodState.view;
  $('mm-map-count').textContent = rows.length.toLocaleString();
  $('mm-short-n').textContent = shortlist ? shortlist.size.toLocaleString() : '—';
  $('mm-lists-n').textContent = rows.filter(row => row.lists).length.toLocaleString();
  document.querySelectorAll('[data-view]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.view === view)));
  const names = $('mm-map-names'), note = $('mm-short-note');
  names.replaceChildren(); names.hidden = true;
  const noteText = view === 'shortlist' ? shortlistNote(rows, check) : '';
  note.textContent = noteText; note.hidden = !noteText;
  if (!rows.length) {
    appendText(target, 'p', 'Stock return observations are unavailable in this snapshot.', 'chart-empty');
    $('mm-map-caption').textContent = '';
    return;
  }
  // The two funds and the median stock: drawn as diamonds, and always inside the Shortlist's frame.
  const b = mood.breadth || {};
  const anchors = [[mood.indices?.QQQ?.return_252, mood.indices?.QQQ?.return_63],
    [mood.indices?.SPY?.return_252, mood.indices?.SPY?.return_63], [b.median_252, b.median_63]]
    .filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y));
  const cropped = view === 'shortlist' && rows.some(row => row.short);
  const named = cropped ? rows.filter(row => row.short) : [];
  const xr = cropped ? shortlistRange(named.map(row => row.x), anchors.map(([x]) => x)) : axisRange(rows.map(row => row.x));
  const yr = cropped ? shortlistRange(named.map(row => row.y), anchors.map(([, y]) => y)) : axisRange(rows.map(row => row.y));
  const W = Math.max(280, target.getBoundingClientRect().width || 640);
  const H = Math.round(Math.min(560, Math.max(280, W * 0.62)));
  const m = { l: 42, r: 10, t: 8, b: 24 };
  const sx = v => m.l + (Math.min(Math.max(v, xr[0]), xr[1]) - xr[0]) / (xr[1] - xr[0]) * (W - m.l - m.r);
  const sy = v => m.t + (yr[1] - Math.min(Math.max(v, yr[0]), yr[1])) / (yr[1] - yr[0]) * (H - m.t - m.b);
  const beyond = row => row.x < xr[0] || row.x > xr[1] || row.y < yr[0] || row.y > yr[1];
  const counts = quadrantCounts(rows);
  const svg = svgElement(target, 'svg', {
    viewBox: `0 0 ${W} ${H}`, role: 'img',
    'aria-label': `Scatter of ${rows.length.toLocaleString()} eligible stocks${cropped ? ', cropped to the Shortlist' : ''}, 12-month return across and 3-month return up: `
      + QUADRANTS.map(([key, label]) => `${label.toLowerCase()} ${counts[key]}`).join(', ') + '.',
  });
  for (const tick of frameTicks(xr, cropped)) {
    svgElement(svg, 'line', { x1: sx(tick), x2: sx(tick), y1: m.t, y2: H - m.b, class: tick === 0 ? 'chart-zero' : 'chart-grid' });
    svgElement(svg, 'text', { x: sx(tick), y: H - 6, 'text-anchor': 'middle' }, tick === 0 ? '0' : roundPercent(tick));
  }
  for (const tick of frameTicks(yr, cropped)) {
    svgElement(svg, 'line', { x1: m.l, x2: W - m.r, y1: sy(tick), y2: sy(tick), class: tick === 0 ? 'chart-zero' : 'chart-grid' });
    svgElement(svg, 'text', { x: m.l - 6, y: sy(tick) + 4, 'text-anchor': 'end' }, tick === 0 ? '0' : roundPercent(tick));
  }
  const on = row => view === 'all' || (view === 'lists' && row.lists) || (view === 'shortlist' && row.short);
  const big = row => view === 'shortlist' && row.short;
  const ordered = rows.slice().sort((a, b) => Number(on(a)) - Number(on(b)));
  for (const row of ordered) {
    if (big(row) || (cropped && beyond(row))) continue;
    const lit = on(row);
    const dot = svgElement(svg, 'circle', { cx: sx(row.x).toFixed(1), cy: sy(row.y).toFixed(1), r: 2.4,
      fill: lit ? (row.y > 0 ? MAP_INK.up : MAP_INK.down) : MAP_INK.off, 'fill-opacity': lit ? (view === 'all' ? 0.5 : 0.85) : 0.6 });
    if (lit && view !== 'all') svgElement(dot, 'title', {}, `${row.symbol} · 12m ${percent(row.x)} · 3m ${percent(row.y)}`);
  }
  // Fixed text the labels must avoid: the corner names.
  const corners = [], narrow = W < 560;
  const corner = (text, x, y, anchor, cls) => {
    corners.push({ x, y, 'text-anchor': anchor, class: `mm-corner ${cls}${narrow ? ' small' : ''}`, text });
    const w = textWidth(text, narrow ? 11 : 13, 700);
    return { x: anchor === 'end' ? x - w : x, y: y - 13, w, h: 17 };
  };
  const counted = (key, label) => {
    const share = rows.length ? Math.round(counts[key] / rows.length * 100) : 0;
    return narrow ? `${label} ${counts[key].toLocaleString()}` : `${label} · ${counts[key].toLocaleString()} (${share}%)`;
  };
  const shortRows = rows.filter(big);
  const obstacles = [];
  if (cropped) {
    // The cropped frame cuts most stocks out, so its corners count Shortlist names; Leading sits
    // just right of the zero line, and a corner with no names is left unnamed.
    const own = quadrantCounts(shortRows);
    if (own.leading) obstacles.push(corner(`Leading · ${own.leading}`, sx(0) + 8, m.t + 18, 'start', 'up'));
    if (own.fading) obstacles.push(corner(`Fading · ${own.fading}`, W - m.r - 8, H - m.b - 8, 'end', 'down'));
    if (own.rebounding) obstacles.push(corner(`Rebounding · ${own.rebounding}`, m.l + 8, m.t + 36, 'start', ''));
    if (own.lagging) obstacles.push(corner(`Lagging · ${own.lagging}`, m.l + 8, H - m.b - 26, 'start', ''));
  } else {
    obstacles.push(
      corner(counted('rebounding', 'Rebounding'), m.l + 8, m.t + 18, 'start', ''),
      corner(counted('leading', 'Leading'), W - m.r - 8, m.t + 18, 'end', 'up'),
      corner(counted('lagging', 'Lagging'), m.l + 8, H - m.b - 8, 'start', ''),
      corner(counted('fading', 'Fading'), W - m.r - 8, H - m.b - 8, 'end', 'down'),
    );
  }
  // The two funds and the median stock, each as a diamond with its name.
  const marks = [['QQQ', mood.indices?.QQQ?.return_252, mood.indices?.QQQ?.return_63, 'Nasdaq-100 ETF'],
    ['SPY', mood.indices?.SPY?.return_252, mood.indices?.SPY?.return_63, 'S&P 500 ETF'],
    [W < 560 ? 'Median' : 'Median stock', b.median_252, b.median_63, 'Middle eligible stock']].filter(([, x, y]) => Number.isFinite(x) && Number.isFinite(y));
  const items = marks.map(([text, x, y]) => ({ text, ax: sx(x), ay: sy(y), r: 6, w: textWidth(text, 12, 650) + 4, h: 15, kind: 'mark' }));
  let labelled = view === 'shortlist' && W >= 400;
  if (labelled) {
    // Ticker pills sit directly on the plot beside their dots; details appear on hover/focus.
    for (const row of shortRows) {
      items.push({ text: row.symbol, ax: sx(row.x), ay: sy(row.y), r: 5, w: textWidth(row.symbol, 10.5, 650) + 10, h: 17,
        kind: 'pill', up: row.y > 0, row });
    }
  }
  const bounds = { x0: m.l + 1, y0: m.t + 1, x1: W - m.r - 1, y1: H - m.b - 1 };
  let boxes = placeLabels(items, obstacles, bounds);
  // Safety net only if labels still clash on an unusually tight screen.
  if (labelled && labelsClash(items, boxes, obstacles, marks.length)) {
    labelled = false;
    items.splice(marks.length);
    boxes = placeLabels(items, obstacles, bounds);
  }
  const leaders = new Map();
  items.forEach((it, i) => {
    if (!boxes[i].far) return;
    const [qx, qy] = nearestPoint(boxes[i], it.ax, it.ay);
    const line = svgElement(svg, 'line', { x1: it.ax.toFixed(1), y1: it.ay.toFixed(1), x2: qx.toFixed(1), y2: qy.toFixed(1),
      class: `mm-leader ${it.kind === 'pill' ? (it.up ? 'up' : 'down') : ''}` });
    if (it.row) leaders.set(it.row, line);
  });
  for (const [text, x, y] of marks) {
    const cx = sx(x), cy = sy(y);
    svgElement(svg, 'rect', { x: (cx - 5).toFixed(1), y: (cy - 5).toFixed(1), width: 10, height: 10,
      transform: `rotate(45 ${cx.toFixed(1)} ${cy.toFixed(1)})`, class: 'mm-diamond' });
  }
  // Corner names sit behind interactive dots/pills, with a white halo so leader lines pass cleanly.
  for (const { text, ...attributes } of corners) svgElement(svg, 'text', attributes, text);
  const hit = svgElement(svg, 'rect', { x: m.l, y: m.t, width: W - m.l - m.r, height: H - m.t - m.b, fill: 'transparent', class: 'chart-hit' });
  const shortDots = new Map();
  for (const row of shortRows) {
    const cx = sx(row.x).toFixed(1), cy = sy(row.y).toFixed(1), fill = row.y > 0 ? MAP_INK.up : MAP_INK.down;
    // Beyond the frame: an arrow on the edge pointing the way it lies.
    const turn = row.x > xr[1] ? 90 : row.x < xr[0] ? -90 : row.y > yr[1] ? 0 : row.y < yr[0] ? 180 : null;
    const dot = turn === null
      ? svgElement(svg, 'circle', { cx, cy, r: 5, fill, class: 'mm-short-dot', 'pointer-events': 'none' })
      : svgElement(svg, 'path', { d: `M${cx} ${cy - 6}L${+cx + 5.5} ${+cy + 4}L${cx - 5.5} ${+cy + 4}Z`,
        transform: `rotate(${turn} ${cx} ${cy})`, fill, class: 'mm-short-dot', 'pointer-events': 'none' });
    shortDots.set(row, dot);
  }
  const pills = [];
  items.forEach((it, i) => {
    const box = boxes[i];
    if (it.kind === 'pill') {
      const group = svgElement(svg, 'g', { class: 'mm-pill-group', tabindex: '0', role: 'button', 'aria-label': `${it.text} details` });
      const rect = svgElement(group, 'rect', { x: box.x.toFixed(1), y: box.y.toFixed(1), width: box.w.toFixed(1), height: box.h, rx: 8.5,
        class: `mm-pill ${it.up ? 'up' : 'down'}` });
      svgElement(group, 'text', { x: (box.x + box.w / 2).toFixed(1), y: (box.y + 12).toFixed(1), 'text-anchor': 'middle',
        class: `mm-pill-text ${it.up ? 'up' : 'down'}` }, it.text);
      pills.push({ row: it.row, box, rect, group });
    } else {
      svgElement(svg, 'text', { x: (box.x + 2).toFixed(1), y: (box.y + 11.5).toFixed(1), class: 'mm-mark-text', 'pointer-events': 'none' }, it.text);
    }
  });
  if (view === 'shortlist' && shortRows.length && !labelled) {
    for (const key of ['leading', 'fading', 'rebounding', 'lagging']) {
      const group = shortRows.filter(row => quadrantOf(row) === key);
      if (!group.length) continue;
      const line = appendText(names, 'p', '', 'mm-names-row');
      appendText(line, 'span', `${QUADRANTS.find(([k]) => k === key)[1]} · ${group.length}`, 'mm-names-k');
      for (const row of group.sort((a, c) => a.symbol.localeCompare(c.symbol))) appendText(line, 'span', row.symbol, `mm-chip ${row.y > 0 ? 'up' : 'down'}`);
    }
    names.hidden = false;
  }
  // Hover, tap, or keyboard focus: show a floating detail card right beside the pointed dot/label.
  const lit = rows.filter(on);
  const benchItems = marks.map(([label, x, y, sub]) => ({ symbol: label, x, y, bench: true, sub }));
  const hoverRing = svgElement(svg, 'circle', { r: 8, class: 'mm-hover-ring', visibility: 'hidden', 'pointer-events': 'none' });
  const popId = 'mm-map-popover';
  const pop = appendText(target, 'div', '', 'mm-popover');
  pop.id = popId;
  pop.setAttribute('role', 'tooltip');
  pop.hidden = true;
  const popHead = appendText(pop, 'div', '', 'mm-pop-head');
  const popSym = appendText(popHead, 'strong', '', 'mm-pop-sym');
  const popQuad = appendText(popHead, 'span', '', 'mm-pop-quad');
  const popMeta = appendText(pop, 'div', '', 'mm-pop-meta');
  const popGrid = appendText(pop, 'div', '', 'mm-pop-metrics');
  const m12 = appendText(popGrid, 'div', ''), m3 = appendText(popGrid, 'div', '');
  appendText(m12, 'span', '12-month'); const pop12 = appendText(m12, 'strong', '');
  appendText(m3, 'span', '3-month'); const pop3 = appendText(m3, 'strong', '');
  const popNote = appendText(pop, 'div', '', 'mm-pop-note');
  popNote.hidden = true;

  let activeItem = null;
  const positionPop = (ax, ay, box) => {
    const pad = 10, estW = 206, estH = 104;
    const anchorTop = box ? box.y : ay - 7;
    const anchorBottom = box ? box.y + box.h : ay + 7;
    const anchorCenter = box ? box.x + box.w / 2 : ax;
    const placeAbove = anchorTop - estH - pad >= 0;
    const leftPx = Math.min(Math.max(anchorCenter - estW / 2, 4), Math.max(4, W - estW - 4));
    const topPx = placeAbove ? anchorTop - estH - pad : Math.min(H - estH - 4, anchorBottom + pad);
    pop.style.left = `${(leftPx / W * 100).toFixed(2)}%`;
    pop.style.top = `${(Math.max(4, topPx) / H * 100).toFixed(2)}%`;
    pop.dataset.place = placeAbove ? 'above' : 'below';
  };
  const show = item => {
    activeItem = item || null;
    const pill = item && !item.bench ? pills.find(p => p.row === item) : null;
    target.classList.toggle('has-hot', Boolean(pill));
    for (const p of pills) {
      const isHot = p === pill;
      p.rect.classList.toggle('hot', isHot);
      p.group.classList.toggle('hot', isHot);
    }
    for (const [r, line] of leaders) line.classList.toggle('hot', r === item);
    for (const [r, dot] of shortDots) dot.classList.toggle('hot', r === item);
    readout.textContent = '';
    if (!item) {
      hoverRing.setAttribute('visibility', 'hidden');
      pop.hidden = true;
      return;
    }
    const ax = sx(item.x), ay = sy(item.y);
    hoverRing.setAttribute('cx', ax.toFixed(1));
    hoverRing.setAttribute('cy', ay.toFixed(1));
    hoverRing.setAttribute('visibility', 'visible');
    popSym.textContent = item.symbol;
    if (item.bench) {
      popQuad.textContent = 'Benchmark';
      popQuad.className = 'mm-pop-quad bench';
      popMeta.textContent = item.sub;
      popNote.hidden = true;
    } else {
      const qKey = quadrantOf(item);
      const qLabel = QUADRANTS.find(([k]) => k === qKey)[1];
      popQuad.textContent = qLabel;
      popQuad.className = `mm-pop-quad ${item.y > 0 ? 'up' : 'down'}`;
      const tags = [sectorLabel(item.sector)];
      if (item.short) tags.push('Shortlist');
      else if (item.lists) tags.push('On lists');
      popMeta.textContent = tags.join(' · ');
      const isOut = beyond(item);
      popNote.textContent = isOut ? 'Beyond frame (arrow on edge)' : '';
      popNote.hidden = !isOut;
    }
    pop12.textContent = percent(item.x);
    pop12.className = item.x > 0 ? 'positive' : item.x < 0 ? 'negative' : '';
    pop3.textContent = percent(item.y);
    pop3.className = item.y > 0 ? 'positive' : item.y < 0 ? 'negative' : '';
    positionPop(ax, ay, pill ? pill.box : null);
    pop.hidden = false;
  };
  const inspect = event => {
    const rect = svg.getBoundingClientRect(), scale = W / Math.max(1, rect.width);
    const px = (event.clientX - rect.left) * scale, py = (event.clientY - rect.top) * scale;
    const named = pills.find(({ box }) => px >= box.x - 2 && px <= box.x + box.w + 2 && py >= box.y - 2 && py <= box.y + box.h + 2);
    if (named) { show(named.row); return; }
    let best = null, dist = 16;
    for (const row of lit) {
      const d = Math.hypot(sx(row.x) - px, sy(row.y) - py);
      if (d < dist) { dist = d; best = row; }
    }
    for (const bm of benchItems) {
      const d = Math.hypot(sx(bm.x) - px, sy(bm.y) - py);
      if (d < dist) { dist = d; best = bm; }
    }
    show(best);
  };
  for (const p of pills) {
    p.group.addEventListener('focus', () => { p.group.setAttribute('aria-describedby', popId); show(p.row); });
    p.group.addEventListener('blur', () => { if (activeItem === p.row) show(null); });
    p.group.addEventListener('keydown', event => { if (event.key === 'Escape') show(null); });
    p.group.addEventListener('pointerenter', () => show(p.row));
    p.group.addEventListener('pointerdown', event => { event.stopPropagation(); show(p.row); });
  }
  hit.addEventListener('pointermove', inspect);
  hit.addEventListener('pointerdown', inspect);
  svg.addEventListener('pointerleave', () => show(null));
  svg.addEventListener('keydown', event => { if (event.key === 'Escape') show(null); });
  const outside = rows.filter(beyond).length, shortOut = shortRows.filter(beyond).length;
  $('mm-map-caption').textContent = (cropped
    ? `Frame fitted to the Shortlist; other stocks outside it are not drawn${shortOut ? `, and ${shortOut} name${shortOut === 1 ? '' : 's'} beyond it sit${shortOut === 1 ? 's' : ''} on its edge as ${shortOut === 1 ? 'an arrow' : 'arrows'}` : ''}. Point at a dot or label for full details. `
    : `${outside.toLocaleString()} stock${outside === 1 ? '' : 's'} beyond the frame sit on its edge. Point at any dot for full details. `)
    + 'Green: rose over 3 months · amber: fell or flat. Returns to the Friday close; each stock counted once. '
    + (Number.isFinite(mood.price_history_count) && Number.isFinite(mood.universe_count)
      ? `Returns cover ${mood.price_history_count.toLocaleString()} of ${mood.universe_count.toLocaleString()} eligible stocks: those with both return windows.` : '');
}

// List check calls this once its file (with the Shortlist) has loaded.
function renderMoodMap() {
  if (moodState.mood && !$('tape-panel').hidden) renderMap();
}

// ---- Leadership -----------------------------------------------------------------------

function renderLeadership(mood, period) {
  const target = $('mm-lead');
  if (!target) return;
  target.replaceChildren();
  const label = WINDOW_LABEL[period];
  appendText(target, 'p', `Leadership · ${label}`, 'mm-k').id = 'mm-lead-k';
  const breakdown = marketBreakdown(mood?.market_details, period);
  const ranked = breakdown.sectors.filter(row => row.key !== 'unclassified');
  const unclassified = breakdown.sectors.find(row => row.key === 'unclassified');
  if (!ranked.length) {
    appendText(target, 'p', 'Sector observations are unavailable.', 'chart-empty');
    return;
  }
  appendText(target, 'p', `${ranked[0].label} leads, ${ranked.at(-1).label.toLowerCase()} lags`, 'mm-lead-title');
  const scale = Math.max(0.05, Math.ceil(Math.max(...ranked.map(row => Math.abs(row.median))) * 20 - 1e-9) / 20);
  const list = appendText(target, 'div', '', 'mm-lead-rows');
  list.setAttribute('role', 'list');
  for (const row of ranked) {
    const item = appendText(list, 'div', '', 'mm-lead-row');
    item.setAttribute('role', 'listitem');
    const description = `${row.label}: median stock ${percent(row.median)}, ${Math.round(row.up * 100)}% rose, ${row.count} stocks`;
    item.setAttribute('aria-label', description);
    item.setAttribute('title', description);
    appendText(item, 'span', row.label, 'mm-lead-name');
    const track = appendText(item, 'span', '', 'mm-lead-track');
    appendText(track, 'span', '', 'mm-lead-zero');
    const width = Math.min(1, Math.abs(row.median) / scale) * 50;
    const bar = appendText(track, 'span', '', `mm-lead-bar${row.median < 0 ? ' negative' : ''}`);
    bar.style.width = `${width.toFixed(1)}%`;
    bar.style.left = `${(row.median < 0 ? 50 - width : 50).toFixed(1)}%`;
    appendText(item, 'strong', percent(row.median), row.median < 0 ? 'negative' : 'positive');
  }
  appendText(target, 'p', `Median stock return by sector over ${label}; bar ends ±${Math.round(scale * 100)}%.`
    + (unclassified ? ` ${unclassified.count} stock${unclassified.count === 1 ? '' : 's'} with no industry match left out.` : ''), 'mm-note');
}

// ---- Weather strip ----------------------------------------------------------------------

function stripLine(mood, spec) {
  const details = mood?.market_details, closes = details?.index_closes?.[spec.fund];
  const last = Array.isArray(closes) && closes.length ? closes.at(-1) : null;
  const status = indexAverageStatus(details, spec.fund), view = fanView(mood, spec, 1), block = mood?.[spec.key];
  let first = `${spec.fund} ${wholeDollars(last)}`;
  if (status) {
    first += status.side === 'at' ? ', at its 200-day average'
      : `, ${(Math.abs(status.gap) * 100).toFixed(1)}% ${status.side} its 200-day${status.since ? ` since ${shortDay(status.since)}` : ''}`;
  }
  if (view) {
    const end = view.band.at(-1), check = block.range_check;
    return `${first} · next month ±${monthRange(block.close)}% (${wholeDollars(end.lo)}–${wholeDollars(end.hi)}), inside in ${whole(check.share_inside)} of ${check.months} months`;
  }
  return `${first} · no one-month range: ${block?.range_check ? `${spec.name}'s check is below its rule` : `${spec.name} is not checked yet`}`;
}

function renderStrip() {
  const mood = moodState.mood, target = $('mm-strip-chart'), readout = $('mm-strip-readout');
  if (!mood || !target) return;
  const spec = VOL_INDICES.find(row => row.series === moodState.index) || VOL_INDICES[1];
  target.replaceChildren();
  readout.textContent = '';
  $('mm-strip-line').textContent = stripLine(mood, spec);
  const details = mood.market_details, dates = details?.dates || [], closes = details?.index_closes?.[spec.fund];
  if (!Array.isArray(closes) || closes.length !== dates.length || dates.length < 2 || !closes.some(Number.isFinite)) {
    appendText(target, 'p', `${spec.fund} daily history is unavailable in this snapshot.`, 'chart-empty');
    return;
  }
  const allSmas = details.index_sma_200?.[spec.fund];
  const smas = Array.isArray(allSmas) && allSmas.length === dates.length ? allSmas : null;
  const block = mood[spec.key], cone = fanView(mood, spec, 1);
  const volMap = new Map();
  (block?.series?.dates || []).forEach((date, i) => volMap.set(date, block.series.closes[i]));
  const vols = dates.map(date => volMap.get(date)).map(value => (Number.isFinite(value) ? value : null));
  const p90 = Number.isFinite(block?.reference?.p90) ? block.reference.p90 : null;
  const med = Number.isFinite(block?.reference?.median) ? block.reference.median : null;

  const W = Math.max(300, target.getBoundingClientRect().width || 900);
  const left = 46, labelW = cone ? 46 : 10, coneW = cone ? Math.min(90, W * 0.12) : 0;
  const right = W - labelW, histRight = right - coneW;
  const pTop = 8, pBot = 148, vTop = 172, vBot = 232, H = 256;
  const n = dates.length - 1;
  const x = i => left + (histRight - left) * i / Math.max(1, n);
  const xCone = t => histRight + (right - histRight) * t / Math.max(1, cone ? cone.band.length - 1 : 1);
  const priceValues = closes.filter(Number.isFinite).concat(smas ? smas.filter(Number.isFinite) : [])
    .concat(cone ? [cone.band.at(-1).lo, cone.band.at(-1).hi] : []);
  const lo = Math.min(...priceValues), hi = Math.max(...priceValues), pad = Math.max((hi - lo) * 0.06, 0.5);
  const grid = priceTicks(lo - pad, hi + pad, 5);
  const yMin = Math.min(lo - pad, grid.ticks[0]), yMax = Math.max(hi + pad, grid.ticks.at(-1));
  const y = value => pBot - (value - yMin) / Math.max(yMax - yMin, 1e-6) * (pBot - pTop);
  const volValues = vols.filter(Number.isFinite).concat(p90 != null ? [p90] : [], med != null ? [med] : []);
  const vLo = volValues.length ? Math.min(...volValues) * 0.92 : 0, vHi = volValues.length ? Math.max(...volValues) * 1.05 : 1;
  const vy = value => vBot - (value - vLo) / Math.max(vHi - vLo, 1e-6) * (vBot - vTop);
  const last = closes.at(-1);
  const svg = svgElement(target, 'svg', {
    viewBox: `0 0 ${W} ${H}`, role: 'img',
    'aria-label': `${spec.fund} daily closes for the past year ending at ${dollars(last)}, with its 200-day average`
      + (cone ? `, next month's options-implied range ${wholeDollars(cone.band.at(-1).lo)}–${wholeDollars(cone.band.at(-1).hi)}` : '')
      + `, and ${spec.name}${p90 != null ? ` against its 3-year top-10% line ${p90.toFixed(1)}` : ''}.`,
  });
  // Stress: runs of sessions with the volatility index at or above its top-10% line.
  if (p90 != null) {
    const dayW = (histRight - left) / Math.max(1, n);
    let start = -1;
    vols.concat([null]).forEach((value, i) => {
      const high = Number.isFinite(value) && value >= p90;
      if (high && start < 0) start = i;
      if (!high && start >= 0) {
        const bx = Math.max(left, x(start) - dayW / 2), bw = Math.min(histRight, x(i - 1) + dayW / 2) - bx;
        svgElement(svg, 'rect', { x: bx.toFixed(1), y: pTop, width: Math.max(1.2, bw).toFixed(1), height: vBot - pTop, class: 'stress-band' });
        start = -1;
      }
    });
  }
  for (const tick of grid.ticks) {
    svgElement(svg, 'line', { x1: left, x2: histRight, y1: y(tick).toFixed(1), y2: y(tick).toFixed(1), class: 'chart-grid' });
    svgElement(svg, 'text', { x: left - 6, y: (y(tick) + 4).toFixed(1), 'text-anchor': 'end' }, axisDollars(tick, grid.digits));
  }
  const path = (values, yOf) => {
    let pen = false;
    return values.map((value, i) => {
      if (!Number.isFinite(value)) { pen = false; return ''; }
      const command = pen ? 'L' : 'M'; pen = true;
      return `${command}${x(i).toFixed(1)},${yOf(value).toFixed(1)}`;
    }).join(' ');
  };
  if (cone) {
    const upper = cone.band.map(pt => `${xCone(pt.t).toFixed(1)},${y(pt.hi).toFixed(1)}`);
    const lower = cone.band.map(pt => `${xCone(pt.t).toFixed(1)},${y(pt.lo).toFixed(1)}`).reverse();
    svgElement(svg, 'path', { d: `M${upper.join(' L')} L${lower.join(' L')} Z`, class: 'mm-cone' });
    svgElement(svg, 'line', { x1: histRight, x2: right, y1: y(cone.last).toFixed(1), y2: y(cone.last).toFixed(1), class: 'mm-cone-mid' });
    svgElement(svg, 'text', { x: right + 5, y: (y(cone.band.at(-1).hi) + 4).toFixed(1), class: 'mm-cone-label' }, wholeDollars(cone.band.at(-1).hi));
    svgElement(svg, 'text', { x: right + 5, y: (y(cone.band.at(-1).lo) + 4).toFixed(1), class: 'mm-cone-label' }, wholeDollars(cone.band.at(-1).lo));
  }
  if (smas) svgElement(svg, 'path', { d: path(smas, y), class: 'mm-avg' });
  svgElement(svg, 'path', { d: path(closes, y), class: 'mm-price' });
  if (Number.isFinite(last)) svgElement(svg, 'circle', { cx: histRight, cy: y(last).toFixed(1), r: 3.5, class: 'mm-end' });
  // Volatility beneath, with its two 3-year lines.
  if (vols.some(Number.isFinite)) {
    if (p90 != null) svgElement(svg, 'line', { x1: left, x2: histRight, y1: vy(p90).toFixed(1), y2: vy(p90).toFixed(1), class: 'mm-vol-top' });
    if (med != null) svgElement(svg, 'line', { x1: left, x2: histRight, y1: vy(med).toFixed(1), y2: vy(med).toFixed(1), class: 'mm-vol-med' });
    svgElement(svg, 'path', { d: path(vols, vy), class: 'mm-vol' });
    const wide = W >= 560;
    svgElement(svg, 'text', { x: left + 4, y: vTop - 7, class: 'mm-vol-label' },
      `${spec.name}${p90 != null ? (wide ? ` · amber dashes: 3-year top 10% (${p90.toFixed(1)})` : ` · top 10% ${p90.toFixed(1)}`) : ''}`
      + `${med != null ? (wide ? ` · grey: median (${med.toFixed(1)})` : ` · median ${med.toFixed(1)}`) : ''}`);
  } else {
    svgElement(svg, 'text', { x: left + 4, y: vTop + 14, class: 'mm-vol-label' }, `${spec.name} history is unavailable in this snapshot.`);
  }
  svgElement(svg, 'text', { x: left, y: H - 4, 'text-anchor': 'start' }, day(dates[0]));
  const roomy = W >= 560;
  svgElement(svg, 'text', { x: histRight, y: H - 4, 'text-anchor': cone && roomy ? 'middle' : 'end', class: 'mm-date-now' },
    roomy ? day(dates.at(-1)) : shortDay(dates.at(-1)));
  if (cone?.ahead) svgElement(svg, 'text', { x: roomy ? right : W - 2, y: H - 4, 'text-anchor': roomy ? 'middle' : 'end', class: 'mm-date-ahead' }, shortDay(cone.ahead.at(-1)));
  const guide = svgElement(svg, 'line', { y1: pTop, y2: vBot, class: 'chart-guide' });
  guide.style.display = 'none';
  const hit = svgElement(svg, 'rect', { x: left, y: pTop, width: histRight - left, height: vBot - pTop, fill: 'transparent', class: 'chart-hit' });
  const inspect = event => {
    const bounds = svg.getBoundingClientRect();
    const coord = (event.clientX - bounds.left) / Math.max(1, bounds.width) * W;
    const i = Math.max(0, Math.min(n, Math.round((coord - left) / Math.max(1, histRight - left) * n)));
    guide.style.display = ''; guide.setAttribute('x1', x(i)); guide.setAttribute('x2', x(i));
    const close = closes[i], avg = smas ? smas[i] : null, vol = vols[i];
    readout.textContent = `${day(dates[i])} · ${spec.fund} ${dollars(close)}`
      + (Number.isFinite(close) && Number.isFinite(avg) && avg > 0 ? ` · ${percent(close / avg - 1)} vs 200-day` : '')
      + (Number.isFinite(vol) ? ` · ${spec.name} ${vol.toFixed(2)}` : '');
  };
  hit.addEventListener('pointermove', inspect);
  hit.addEventListener('pointerdown', inspect);
  hit.addEventListener('pointerleave', () => { guide.style.display = 'none'; readout.textContent = ''; });
}

// One fund at a time on the strip; the switch keeps its choice through window changes.
function showIndex(series) {
  const chosen = VOL_INDICES.some(spec => spec.series === series) ? series : 'qqq';
  moodState.index = chosen;
  document.querySelectorAll('[data-index]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.index === chosen)));
  if (moodState.mood) renderStrip();
}

function bindIndexSwitch() {
  document.querySelectorAll('[data-index]').forEach(button => {
    if (button.dataset.bound === 'true') return;
    button.addEventListener('click', () => showIndex(button.dataset.index));
    button.dataset.bound = 'true';
  });
}

function renderDistribution(breakdown, lists) {
  const target = $('return-distribution');
  target.replaceChildren();
  const legend = $('distribution-cohorts'); legend.replaceChildren();
  for (const [label, cohort, className] of [['Eligible', breakdown, 'eligible'], ['On lists', lists, 'listed']]) {
    appendText(legend, 'span', `${label} · ${cohort.count.toLocaleString()} stocks`, className);
  }
  if (!breakdown.count) {
    appendText(target, 'p', 'Stock return observations are unavailable in this snapshot.', 'chart-empty');
    $('distribution-caption').textContent = '';
    $('distribution-scale').textContent = '';
    return;
  }
  const share = (cohort, index) => cohort.count ? cohort.bins[index].count / cohort.count : null;
  const maximum = Math.max(0.1, Math.ceil(Math.max(...breakdown.bins.map((_, index) =>
    Math.max(share(breakdown, index), share(lists, index) || 0))) * 10) / 10);
  const scale = $('distribution-scale'); scale.replaceChildren();
  appendText(scale, 'span', '0%'); appendText(scale, 'span', `${(maximum * 100).toFixed(0)}%`);
  breakdown.bins.forEach((band, index) => {
    const row = appendText(target, 'div', '', 'distribution-row');
    appendText(row, 'span', band.label, 'distribution-band');
    const pair = appendText(row, 'div', '', 'distribution-pair');
    for (const [label, cohort, className] of [['Eligible', breakdown, 'eligible'], ['On lists', lists, 'listed']]) {
      const value = share(cohort, index);
      const series = appendText(pair, 'div', '', `distribution-series ${className}`);
      const description = Number.isFinite(value)
        ? `${label}: ${levelPercent(value)} · ${cohort.bins[index].count} of ${cohort.count} stocks`
        : `${label}: unavailable`;
      series.setAttribute('aria-label', description);
      series.setAttribute('title', description);
      const track = appendText(series, 'div', '', 'distribution-track');
      const fill = appendText(track, 'span', '');
      fill.style.width = Number.isFinite(value) ? `${value / maximum * 100}%` : '0%';
      appendText(series, 'strong', levelPercent(value));
    }
  });
  $('distribution-caption').textContent = `${lists.count ? 'Share of each group · same percentage scale for both.' : 'List return observations are unavailable.'} Lower bound included, upper excluded; zero belongs to 0% to +10%.`;
}

function renderComparison(mood, period) {
  const body = $('lc-compare-body'); body.replaceChildren();
  const lists = listBreadthOf(mood);
  for (const [label, stats] of [['Eligible', mood.breadth], ['On lists', lists]]) {
    const row = appendText(body, 'tr', '');
    appendText(row, 'td', label, 'lc-strong');
    appendText(row, 'td', Number.isFinite(stats?.[`n_${period}`]) ? stats[`n_${period}`].toLocaleString() : '—');
    appendText(row, 'td', levelPercent(stats?.[`up_${period}`]));
    const medianVal = stats?.[`median_${period}`];
    appendText(row, 'td', percent(medianVal), Number.isFinite(medianVal) && medianVal < 0 ? 'negative' : '');
  }
  $('lc-compare-note').textContent = Number.isFinite(lists?.[`n_${period}`])
    ? `Window: ${period} sessions. ${lists[`n_${period}`].toLocaleString()} list names have both return windows.`
    : `Window: ${period} sessions.`;
}

// List check: where the Shortlist's largest sector ranks in the market, for the selected window.
function renderSectorRank() {
  const target = $('lc-sector-rank');
  const check = globalThis.TLListCheck?.current;
  const largest = check?.sectors?.concentration?.shortlist?.largest;
  if (!target || !moodState.mood || !largest) { if (target) target.hidden = true; return; }
  const period = moodState.period;
  const ranked = marketBreakdown(moodState.mood.market_details, period).sectors.filter(row => row.key !== 'unclassified');
  const index = ranked.findIndex(row => row.key === largest.sector);
  if (index < 0) { target.hidden = true; return; }
  const row = ranked[index];
  const share = check.groups?.shortlist?.count ? largest.count / check.groups.shortlist.count : null;
  target.textContent = `${row.label}, the Shortlist’s largest sector${Number.isFinite(share) ? ` (${(share * 100).toFixed(0)}%)` : ''}: median stock return ${percent(row.median)} over ${period} sessions, #${index + 1} of ${ranked.length} sectors in the eligible universe.`;
  target.hidden = false;
}

function renderHeader(mood, period) {
  $('clock-friday').textContent = `${weekdayLong(mood.as_of)} close ${day(mood.as_of)}`;
  $('clock-market').textContent = weekdayShort(mood.as_of);
  $('tape-headline').textContent = tapeHeadline(mood, period);
  $('tape-summary').textContent = headSummary(mood);
}

function renderMarketDesk() {
  const mood = moodState.mood, period = moodState.period;
  renderHeader(mood, period);
  renderTrend(mood);
  renderVolCard(mood);
  renderParticipation(mood, period);
  renderNextMonth(mood);
  renderMap();
  renderLeadership(mood, period);
  renderStrip();
  const breakdown = marketBreakdown(mood.market_details, period);
  const listBreakdown = marketBreakdown(mood.market_details, period, true);
  renderDistribution(breakdown, listBreakdown);
  renderComparison(mood, period);
  renderSectorRank();
  document.querySelectorAll('[data-period]').forEach(button => button.setAttribute('aria-pressed', String(Number(button.dataset.period) === period)));
}

function bindMarketDesk() {
  document.querySelectorAll('[data-period]').forEach(button => {
    if (button.dataset.bound === 'true') return;
    button.addEventListener('click', () => { moodState.period = Number(button.dataset.period); renderMarketDesk(); });
    button.dataset.bound = 'true';
  });
  document.querySelectorAll('[data-view]').forEach(button => {
    if (button.dataset.bound === 'true') return;
    button.addEventListener('click', () => { moodState.view = button.dataset.view; renderMap(); });
    button.dataset.bound = 'true';
  });
  const lists = $('desk-open-lists');
  if (lists.dataset.bound !== 'true') {
    lists.addEventListener('click', () => { showMoodPanel('lists'); globalThis.scrollTo?.(0, 0); $('show-lists').focus(); });
    lists.dataset.bound = 'true';
  }
  if (!moodState.observer && typeof ResizeObserver !== 'undefined') {
    let width = 0;
    moodState.observer = new ResizeObserver(entries => {
      const next = Math.round(entries[0]?.contentRect?.width || 0);
      if (!moodState.mood || $('tape-panel').hidden || next === width) return;
      width = next;
      renderMap();
      renderStrip();
    });
    moodState.observer.observe($('tape-panel'));
  }
}

function markTab(id, on) {
  const button = $(id);
  if (!button) return;
  button.classList.toggle("on", on);
  if (typeof button.setAttribute === "function") button.setAttribute("aria-selected", on ? "true" : "false");
}

function showMoodPanel(panel) {
  const lists = panel === "lists";
  $("tape-panel").hidden = lists;
  $("lists-panel").hidden = !lists;
  markTab("show-tape", !lists);
  markTab("show-lists", lists);
  if (!lists && moodState.mood) {
    renderMap();
    renderStrip();
  }
}

function bindMoodPanels() {
  const tape = $("show-tape");
  const lists = $("show-lists");
  if (!tape || tape.dataset.bound === "true") return;
  tape.addEventListener("click", () => showMoodPanel("tape"));
  lists.addEventListener("click", () => showMoodPanel("lists"));
  tape.dataset.bound = "true";
}

function render(mood) {
  moodState.mood = mood;
  $("aside-week").textContent = day(mood.as_of);
  $("range-method").textContent = rangeMethod(mood);
  bindMoodPanels();
  $("mood-status").hidden = true;
  $("mood-content").hidden = false;
  $("mood-controls").hidden = false;
  renderMarketDesk();
  bindMarketDesk();
  bindIndexSwitch();
}

// Insights: the Tue/Fri filing build, read from its small companion file (not the 12 MB ledger).
async function loadInsightsClock() {
  try {
    const response = await fetch("./watchlist-insiders.json", { cache: "no-cache" });
    if (!response.ok) return;
    const data = await response.json();
    if (data?.schema !== "watchlist-insiders-1" || !data.built_at) return;
    $("clock-insights").textContent = weekdayShort(String(data.built_at).slice(0, 10));
    if (data.window?.until) $("clock-insights-wrap").setAttribute("title", `Insider and 5%+ holder filings through ${day(data.window.until)}`);
  } catch (error) {
    // The badge keeps its dash; nothing else depends on this file.
  }
}

async function loadMood() {
  try {
    const [moodResponse, releaseResponse] = await Promise.all([
      fetch("./market-mood.json", { cache: "no-cache" }),
      fetch("./release.json", { cache: "no-cache" }),
    ]);
    if (!moodResponse.ok) throw new Error("The market-mood snapshot is unavailable.");
    const mood = await moodResponse.json();
    if (mood.schema !== "market-mood-1" || !mood.as_of || !mood.run_id) {
      throw new Error("The market-mood snapshot is incomplete.");
    }
    if (releaseResponse.ok) {
      const release = await releaseResponse.json();
      if (release.run_id !== mood.run_id || release.as_of !== mood.as_of) {
        throw new Error("Market mood is awaiting the latest Friday refresh.");
      }
    }
    render(mood);
  } catch (error) {
    $("mood-status").textContent = error instanceof Error ? error.message : "Unable to load the market snapshot.";
  }
  void loadInsightsClock();
}

void loadMood();
