// Researcher-only (?mode=0) Preset B + IB01.L Rebalancer Action Cockpit.
// Public mode (mode=1) performs ZERO network fetches.
// Personal brief / portfolio JSON, order ticks, and manual fallback prices stay strictly in browser localStorage.
(() => {
  'use strict';

  const STORAGE_KEY = 'temper-rebalancer-book-v1';
  const PRICES_KEY = 'temper-rebalancer-prices-v1';
  const TICKS_KEY = 'temper-rebalancer-ticks-v1';
  const RESERVE_ETFS = new Set(['SGOV', 'GLD', 'IB01.L', 'IGLN.L', 'SHY', 'BIL']);
  const SIM_PRESETS = [
    { id: 'hold', label: 'Current (Hold)', targetEq: null },
    { id: 'bear', label: 'Bear Brake (20%)', targetEq: 0.20 },
    { id: 'choppy', label: 'Choppy Bull (55%)', targetEq: 0.55 },
    { id: 'bull', label: 'Full Bull (100%)', targetEq: 1.00 },
  ];

  function isResearcherMode() {
    const root = typeof document !== 'undefined' ? document.documentElement : null;
    return Boolean(root && root.dataset && root.dataset.siteMode === '0');
  }

  function el(tag, attrs, text) {
    const node = document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (k === 'class') node.className = v;
        else if (v !== null && v !== undefined) node.setAttribute(k, String(v));
      }
    }
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function fmtUsd(val) {
    if (!Number.isFinite(val)) return '—';
    return '$' + Math.round(val).toLocaleString('en-US');
  }

  function fmtSignedUsd(val) {
    if (!Number.isFinite(val)) return '—';
    const r = Math.round(val);
    return (r > 0 ? '+$' : r < 0 ? '-$' : '$') + Math.abs(r).toLocaleString('en-US');
  }

  function fmtPct(val, digits = 1) {
    if (!Number.isFinite(val)) return '—';
    const sign = val > 0 ? '+' : '';
    return sign + (val * 100).toFixed(digits) + '%';
  }

  function parseInputJson(rawText) {
    const parsed = JSON.parse(rawText);
    if (!parsed || typeof parsed !== 'object') {
      throw new Error('Expected a JSON object.');
    }
    if (parsed.schema === 'preset-b-brief-v1' && Array.isArray(parsed.holdings)) {
      return { kind: 'brief', data: parsed };
    }
    if (typeof parsed.holdings === 'object' && parsed.holdings !== null) {
      const holdings = {};
      for (const [k, v] of Object.entries(parsed.holdings)) {
        const sym = String(k).trim().toUpperCase();
        const sh = Number(v);
        if (sym && Number.isFinite(sh) && sh > 0) holdings[sym] = sh;
      }
      return {
        kind: 'portfolio',
        data: {
          as_of: parsed.as_of ? String(parsed.as_of) : '',
          last_trade_date: parsed.last_trade_date ? String(parsed.last_trade_date) : '',
          cash_usd: Number.isFinite(Number(parsed.cash_usd)) ? Number(parsed.cash_usd) : 0,
          prev_equity_budget: Number.isFinite(Number(parsed.prev_equity_budget)) ? Number(parsed.prev_equity_budget) : 1.0,
          holdings,
        },
      };
    }
    throw new Error('Expected rebalancer_brief.json or my_portfolio.json (with "holdings").');
  }

  function parsePortfolioJson(rawText) {
    const res = parseInputJson(rawText);
    if (res.kind !== 'portfolio') throw new Error('Expected portfolio JSON with "holdings" object.');
    return res.data;
  }

  function loadManualPrices() {
    try {
      const raw = localStorage.getItem(PRICES_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch (_) {
      return {};
    }
  }

  function saveManualPrice(sym, price) {
    const map = loadManualPrices();
    if (Number.isFinite(price) && price > 0) map[sym] = price;
    else delete map[sym];
    try { localStorage.setItem(PRICES_KEY, JSON.stringify(map)); } catch (_) {}
    return map;
  }

  function loadTicksMap() {
    try {
      const raw = localStorage.getItem(TICKS_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch (_) {
      return {};
    }
  }

  function saveTicksMap(map) {
    try { localStorage.setItem(TICKS_KEY, JSON.stringify(map)); } catch (_) {}
  }

  function summarizeBookAgainstSnapshot(book, desk, manualPrices = {}, targetEq = null, extraPrices = null) {
    const companies = (desk && desk.companies) || {};
    const extraMap = (extraPrices && extraPrices.prices) || {};
    const g4Results = (desk && desk.setups && desk.setups.growth && desk.setups.growth.results) || [];
    const g4Rank = new Map();
    for (const item of g4Results) {
      if (item && item.symbol) g4Rank.set(String(item.symbol).toUpperCase(), Number(item.rank));
    }

    const rows = [];
    const missing = [];
    let eqTotal = 0;
    let resEtfTotal = 0;
    let g4Count = 0;
    let growthCount = 0;

    for (const [sym, shares] of Object.entries(book.holdings)) {
      const isRes = RESERVE_ETFS.has(sym);
      const comp = companies[sym];
      const deskPrice = comp && Number.isFinite(Number(comp.price)) ? Number(comp.price) : null;
      const extRec = extraMap[sym];
      const extPrice = extRec && Number.isFinite(Number(extRec.price)) ? Number(extRec.price) : null;
      const manPrice = Number.isFinite(Number(manualPrices[sym])) && Number(manualPrices[sym]) > 0 ? Number(manualPrices[sym]) : null;
      const price = deskPrice !== null ? deskPrice : (extPrice !== null ? extPrice : manPrice);
      const isManual = deskPrice === null && extPrice === null;
      const val = price !== null ? shares * price : null;
      if (price === null) missing.push(sym);
      if (isRes) {
        if (val !== null) resEtfTotal += val;
      } else {
        growthCount += 1;
        if (val !== null) eqTotal += val;
        if (g4Rank.has(sym)) g4Count += 1;
      }
      rows.push({
        symbol: sym,
        sleeve: isRes ? 'Reserve ETF' : 'Growth',
        isReserve: isRes,
        isManual,
        shares,
        price,
        value: val,
        rank: g4Rank.has(sym) ? g4Rank.get(sym) : null,
        sector: (comp && comp.sector) || (comp && comp.industry) || (extPrice !== null ? (isRes ? 'Reserve ETF' : 'Extra Yahoo') : '—'),
      });
    }

    const reserveTotal = book.cash_usd + resEtfTotal;
    const nav = eqTotal + reserveTotal;
    const eqFrac = nav > 0 ? eqTotal / nav : 0;

    const simTrades = [];
    let postEq = eqTotal;
    for (const r of rows) {
      r.weightPct = nav > 0 && r.value !== null ? (r.value / nav) * 100 : null;
      r.capRoomPct = !r.isReserve && r.weightPct !== null ? 25.0 - r.weightPct : null;
      r.action = 'HOLD';
      r.keepSh = Math.round(r.shares);
      r.keepUsd = r.value;
      if (targetEq !== null && !r.isReserve && r.price !== null && r.value !== null && eqTotal > 0 && nav > 0) {
        const tgtVal = r.value * (targetEq / Math.max(eqFrac, 1e-6));
        const delta = tgtVal - r.value;
        if (Math.abs(delta) >= nav * 0.005) {
          const side = delta > 0 ? 'BUY' : 'SELL';
          const sh = side === 'SELL' ? Math.min(Math.round(r.shares), Math.round(Math.abs(delta) / r.price)) : Math.round(Math.abs(delta) / r.price);
          if (sh > 0) {
            const actualDelta = (side === 'BUY' ? 1 : -1) * sh * r.price;
            r.action = side + ' ' + sh;
            r.keepSh = side === 'SELL' ? Math.max(0, Math.round(r.shares) - sh) : Math.round(r.shares) + sh;
            r.keepUsd = r.keepSh * r.price;
            const fee = (r.symbol === 'SPCX' ? 0 : 1.0) + Math.abs(actualDelta) * 0.001;
            simTrades.push({
              side,
              ticker: r.symbol,
              delta_usd: actualDelta,
              trade_sh: sh,
              keep_sh: r.keepSh,
              keep_usd: r.keepUsd,
              cur_wt_pct: r.weightPct,
              tgt_wt_pct: (r.keepUsd / nav) * 100,
              etoro_fee_usd: fee,
              est_tax: side === 'SELL' ? 'Load brief for 23% FIFO' : '$0 (buy)',
            });
          }
        }
      }
    }
    if (targetEq !== null) {
      postEq = rows.filter(r => !r.isReserve && r.keepUsd !== null).reduce((acc, r) => acc + r.keepUsd, 0);
    }
    simTrades.sort((a, b) => Math.abs(b.delta_usd) - Math.abs(a.delta_usd));
    rows.sort((a, b) => (b.value || 0) - (a.value || 0));

    return {
      nav,
      eqTotal,
      reserveTotal,
      postReserve: Math.max(0, nav - postEq),
      cashUsd: book.cash_usd,
      eqPct: nav > 0 ? (eqTotal / nav) * 100 : 0,
      resPct: nav > 0 ? (reserveTotal / nav) * 100 : 100,
      growthCount,
      g4Count,
      rows,
      missing,
      simTrades,
    };
  }

  function makeKpiCard(label, val, sub, tone) {
    const card = el('div', { class: 'rb-kpi' + (tone ? ' ' + tone : '') });
    card.appendChild(el('div', { class: 'rb-kpi-label' }, label));
    card.appendChild(el('div', { class: 'rb-kpi-val' }, val));
    if (sub) card.appendChild(el('div', { class: 'rb-kpi-sub' }, sub));
    return card;
  }

  function wireTabGroup(buttons, panels, onSelect) {
    function activate(idx, moveFocus) {
      buttons.forEach((btn, i) => {
        const active = i === idx;
        btn.setAttribute('aria-selected', String(active));
        btn.setAttribute('tabindex', active ? '0' : '-1');
        if (panels[i]) panels[i].hidden = !active;
      });
      if (moveFocus && buttons[idx]) buttons[idx].focus();
      if (onSelect) onSelect(idx);
    }

    buttons.forEach((btn, idx) => {
      btn.addEventListener('click', () => activate(idx, false));
      btn.addEventListener('keydown', ev => {
        if (ev.key === 'ArrowRight') {
          ev.preventDefault();
          activate((idx + 1) % buttons.length, true);
        } else if (ev.key === 'ArrowLeft') {
          ev.preventDefault();
          activate((idx - 1 + buttons.length) % buttons.length, true);
        } else if (ev.key === 'Home') {
          ev.preventDefault();
          activate(0, true);
        } else if (ev.key === 'End') {
          ev.preventDefault();
          activate(buttons.length - 1, true);
        }
      });
    });
    return activate;
  }

  function buildRegimeCards(mood, desk) {
    const asOf = (desk && desk.as_of) || (mood && mood.as_of) || '—';
    const g4List = (desk && desk.setups && desk.setups.growth && desk.setups.growth.results) || [];
    const qqq = (mood && mood.indices && mood.indices.QQQ) || {};
    const vix = (mood && mood.vix) || {};
    const br = (mood && mood.breadth) || {};

    const qClose = Number.isFinite(Number(qqq.close)) ? '$' + Number(qqq.close).toFixed(2) : '—';
    const qRet3m = Number.isFinite(Number(qqq.return_63)) ? fmtPct(Number(qqq.return_63)) : '—';
    const qRet12m = Number.isFinite(Number(qqq.return_252)) ? fmtPct(Number(qqq.return_252)) : '—';
    const vixClose = Number.isFinite(Number(vix.close)) ? Number(vix.close).toFixed(1) : '—';
    const br63 = Number.isFinite(Number(br.up_63)) ? (Number(br.up_63) * 100).toFixed(0) + '%' : '—';
    const br252 = Number.isFinite(Number(br.up_252)) ? (Number(br.up_252) * 100).toFixed(0) + '%' : '—';

    const qTone = Number(qqq.return_63) < -0.05 ? 'is-bear' : (Number(qqq.return_63) > 0.02 ? 'is-good' : '');
    const vTone = Number(vix.close) >= 22 ? 'is-bear' : (Number(vix.close) <= 16 ? 'is-good' : 'is-warn');

    return [
      makeKpiCard('QQQ Snapshot', qClose, '3m ' + qRet3m + ' · 12m ' + qRet12m, qTone),
      makeKpiCard('VIX Fear Index', vixClose, 'As of ' + asOf, vTone),
      makeKpiCard('Universe Breadth', br63, '63d up · 252d: ' + br252, Number(br.up_63) < 0.35 ? 'is-bear' : ''),
      makeKpiCard('growth-v4 Screen', String(g4List.length), 'Live conviction universe', 'is-good'),
    ];
  }

  function renderRegimeAndFeed(mood, desk, extraPrices) {
    const chip = document.getElementById('rb-week-chip');
    const asideWeek = document.getElementById('aside-week');
    const g4Badge = document.getElementById('rb-g4-badge');
    const asOf = (desk && desk.as_of) || (mood && mood.as_of) || '—';
    if (chip) chip.textContent = 'Snapshot: ' + asOf;
    if (asideWeek) asideWeek.textContent = asOf;

    const g4List = (desk && desk.setups && desk.setups.growth && desk.setups.growth.results) || [];
    if (g4Badge) g4Badge.textContent = 'growth-v4: ' + g4List.length + ' passing';

    const playGrid = document.getElementById('rb-regime-cards');
    if (playGrid) playGrid.replaceChildren(...buildRegimeCards(mood, desk));

    const emptyGrid = document.getElementById('rb-empty-regime');
    if (emptyGrid) emptyGrid.replaceChildren(...buildRegimeCards(mood, desk));

    const feedBox = document.getElementById('rb-extra-feed');
    if (feedBox && extraPrices && extraPrices.prices) {
      const entries = Object.entries(extraPrices.prices);
      if (entries.length) {
        const frag = document.createDocumentFragment();
        frag.appendChild(el('span', null, 'Extra-ticker close feed (' + (extraPrices.as_of || '—') + '):'));
        for (const [sym, rec] of entries) {
          if (!rec || !Number.isFinite(Number(rec.price))) continue;
          const chipNode = el('span', { class: 'rb-feed-chip' });
          chipNode.appendChild(el('strong', null, sym));
          chipNode.appendChild(document.createTextNode('$' + Number(rec.price).toFixed(2)));
          frag.appendChild(chipNode);
        }
        feedBox.replaceChildren(frag);
        feedBox.hidden = false;
      }
    }
  }

  function renderMixCard(curEqPct, postEqPct, navUsd, reserveTicket) {
    const card = document.getElementById('rb-mix-card');
    if (!card) return;
    const cEq = Math.max(0, Math.min(100, curEqPct));
    const cRes = Math.max(0, 100 - cEq);
    const pEq = Math.max(0, Math.min(100, postEqPct));
    const pRes = Math.max(0, 100 - pEq);

    function makeRow(title, rightText, segs) {
      const row = el('div', { class: 'rb-mix-row' });
      const head = el('div', { class: 'rb-mix-head' });
      head.appendChild(el('strong', null, title));
      head.appendChild(el('span', null, rightText));
      const track = el('div', { class: 'rb-mix-track' });
      for (const s of segs) {
        if (s.pct <= 0.3) continue;
        const seg = el('div', { class: 'rb-seg ' + s.cls, style: 'width:' + s.pct.toFixed(1) + '%' }, s.pct >= 11 ? s.label : '');
        seg.setAttribute('title', s.title);
        track.appendChild(seg);
      }
      row.appendChild(head);
      row.appendChild(track);
      return row;
    }

    const headTitle = el('div', { class: 'rb-viz-title' });
    headTitle.appendChild(el('h2', { class: 'rb-viz-heading' }, 'Allocation & Reserve Ticket'));
    headTitle.appendChild(el('span', { class: 'rb-viz-sub' }, fmtUsd(navUsd) + ' total'));

    const r1 = makeRow(
      'Current Book',
      cEq.toFixed(0) + '% Stocks · ' + cRes.toFixed(0) + '% Reserve',
      [
        { pct: cEq, cls: 'rb-seg-eq', label: cEq.toFixed(0) + '% Eq', title: 'Current Stocks: ' + cEq.toFixed(1) + '%' },
        { pct: cRes, cls: 'rb-seg-cash', label: cRes.toFixed(0) + '% Res', title: 'Current Reserve: ' + cRes.toFixed(1) + '%' },
      ]
    );
    const r2 = makeRow(
      'After Trades (100% IB01.L)',
      pEq.toFixed(0) + '% Stocks · ' + pRes.toFixed(0) + '% IB01.L',
      [
        { pct: pEq, cls: 'rb-seg-eq', label: pEq.toFixed(0) + '% Kept', title: 'Kept Stocks: ' + fmtUsd(navUsd * pEq / 100) },
        { pct: pRes, cls: 'rb-seg-tbill', label: pRes.toFixed(0) + '% IB01.L', title: 'IB01.L UCITS USD T-Bills: ' + fmtUsd(navUsd * pRes / 100) },
      ]
    );

    const children = [headTitle, r1, r2];
    if (reserveTicket && reserveTicket.primary) {
      const box = el('div', { class: 'rb-reserve-ticket' });
      box.appendChild(el('strong', null, reserveTicket.primary));
      if (reserveTicket.secondary) box.appendChild(el('small', null, reserveTicket.secondary));
      children.push(box);
    }
    card.replaceChildren(...children);
  }

  function renderTriggerMeters(opts) {
    const card = document.getElementById('rb-meters-card');
    if (!card) return;
    if (opts && opts.hidden) {
      card.hidden = true;
      card.replaceChildren();
      return;
    }
    card.hidden = false;

    const isDefensive = Boolean(opts.isDefensive);
    const hasQ = Number.isFinite(opts.qqqGapPct);
    const hasV = Number.isFinite(opts.bookVolPct);
    const qMet = hasQ && opts.qqqGapPct >= 0;
    const vMet = hasV && opts.bookVolPct <= 36;
    const metCount = (qMet ? 1 : 0) + (vMet ? 1 : 0);

    const headTitle = el('div', { class: 'rb-viz-title' });
    const headingText = isDefensive ? 'When Do We Buy Back? (2 Conditions)' : 'Market Safety Gates (2 Checks)';
    const defaultSub = (hasQ && hasV)
      ? (isDefensive
        ? (metCount === 2 ? '2 of 2 met — Ready' : metCount + ' of 2 met')
        : (metCount === 2 ? 'All clear — 2 of 2 healthy' : metCount + ' of 2 healthy'))
      : (opts.subtitle || 'Preset B gates');
    headTitle.appendChild(el('h2', { class: 'rb-viz-heading' }, headingText));
    headTitle.appendChild(el('span', { class: 'rb-viz-sub' }, defaultSub));

    function makeMeter(label, valueText, statusText, fillPct, tone, ticks, leftFoot, midFoot, rightFoot) {
      const m = el('div', { class: 'rb-meter' });
      const mh = el('div', { class: 'rb-meter-head' });
      mh.appendChild(el('strong', null, label));
      const valWrap = el('span', { class: 'rb-meter-val' });
      valWrap.appendChild(el('span', null, valueText));
      if (statusText) valWrap.appendChild(el('span', { class: 'rb-meter-status ' + tone }, statusText));
      mh.appendChild(valWrap);
      const tr = el('div', { class: 'rb-meter-track' });
      tr.appendChild(el('div', { class: 'rb-meter-fill ' + tone, style: 'width:' + Math.max(2, Math.min(100, fillPct)).toFixed(1) + '%' }));
      for (const tk of ticks) {
        tr.appendChild(el('div', { class: 'rb-meter-tick', style: 'left:' + tk.pos + '%', title: tk.title }));
      }
      const ft = el('div', { class: 'rb-meter-foot' });
      ft.appendChild(el('span', null, leftFoot));
      if (midFoot) ft.appendChild(el('span', { class: 'rb-meter-foot-mid', style: 'left:' + midFoot.pos + '%' }, midFoot.text));
      ft.appendChild(el('span', null, rightFoot));
      m.appendChild(mh);
      m.appendChild(tr);
      m.appendChild(ft);
      return m;
    }

    const items = [];
    if (hasQ) {
      const qPct = ((opts.qqqGapPct + 15) / 30) * 100;
      const qTone = qMet ? 'is-good' : 'is-bear';
      const qStatus = qMet ? (isDefensive ? 'Met' : 'OK') : (isDefensive ? 'Wait' : 'Below');
      items.push(makeMeter(
        '1. Market Trend (QQQ vs 200-day avg · need ≥ 0% for 5d)',
        (opts.qqqGapPct >= 0 ? '+' : '') + opts.qqqGapPct.toFixed(1) + '% ($' + opts.qqqClose.toFixed(2) + ' vs $' + opts.qqqMa200.toFixed(2) + ')',
        qStatus, qPct, qTone, [{ pos: 50, title: '200-day average (0%)' }],
        '-15%', { pos: 50, text: '0% Breakout' }, '+15%'
      ));
    }
    if (hasV) {
      const vTone = vMet ? 'is-good' : (opts.bookVolPct <= 50 ? 'is-warn' : 'is-bear');
      const vStatus = vMet ? (isDefensive ? 'Met' : 'OK') : (isDefensive ? 'Wait' : 'High');
      items.push(makeMeter(
        '2. Portfolio Volatility (need ≤ 36% to re-enter)',
        opts.bookVolPct.toFixed(1) + '%',
        vStatus, Math.min(100, opts.bookVolPct), vTone,
        [{ pos: 36, title: '36% volatility ceiling' }],
        '0% Calm', { pos: 36, text: '36% Ceiling' }, '100%'
      ));
    }
    if (!items.length) {
      items.push(el('p', { class: 'rb-note' }, 'Load rebalancer_brief.json to see live market trend and volatility gauges.'));
    }
    if (Number.isFinite(opts.breadth50Pct)) {
      items.push(el('p', { class: 'rb-meter-context' }, 'Portfolio breadth (info only): ' + opts.breadth50Pct.toFixed(0) + '% of your stocks are above their 50-day average.'));
    }
    card.replaceChildren(headTitle, ...items);
  }

  function renderWeightsChart(items, summaryText) {
    const card = document.getElementById('rb-weights-card');
    if (!card) return;
    const priced = (items || []).filter(it => Number.isFinite(it.curWt) && (it.curWt > 0 || it.postWt > 0));
    if (!priced.length) {
      card.replaceChildren(el('p', { class: 'rb-note' }, 'No priced positions to chart.'));
      return;
    }
    const scaleMax = Math.max(26, ...priced.map(it => Math.max(it.curWt, it.postWt, it.capPct || 0))) + 1;

    const head = el('div', { class: 'rb-viz-title' });
    head.appendChild(el('h2', { class: 'rb-viz-heading' }, 'Current (Grey) vs. Kept (Green) & Cap (Red Dash)'));
    const subParts = [];
    if (summaryText) subParts.push(summaryText);
    subParts.push('Green dot = growth-v4');
    head.appendChild(el('span', { class: 'rb-viz-sub' }, subParts.join(' · ')));

    const chart = el('div', { class: 'rb-wchart' });
    for (const it of priced) {
      const row = el('div', { class: 'rb-wrow' });
      const lbl = el('div', { class: 'rb-wlabel' });
      if (it.inG4) lbl.appendChild(el('span', { class: 'rb-g4-dot', title: 'Passes growth-v4' }));
      lbl.appendChild(el('a', { href: './ticker.html?t=' + encodeURIComponent(it.ticker) }, it.ticker));
      row.appendChild(lbl);

      const track = el('div', { class: 'rb-wtrack' });
      track.appendChild(el('div', { class: 'rb-wbar-cur', style: 'width:' + ((it.curWt / scaleMax) * 100).toFixed(2) + '%', title: 'Current: ' + it.curWt.toFixed(1) + '%' }));
      const isBuy = it.postWt > it.curWt + 0.05;
      track.appendChild(el('div', { class: 'rb-wbar-post' + (isBuy ? ' is-buy' : ''), style: 'width:' + ((it.postWt / scaleMax) * 100).toFixed(2) + '%', title: 'After Trades: ' + it.postWt.toFixed(1) + '%' }));
      if (Number.isFinite(it.capPct) && it.capPct > 0) {
        track.appendChild(el('div', { class: 'rb-wcap', style: 'left:' + ((it.capPct / scaleMax) * 100).toFixed(2) + '%', title: 'Hard Cap: ' + it.capPct.toFixed(0) + '%' }));
      }
      row.appendChild(track);
      row.appendChild(el('div', { class: 'rb-wnum' }, it.curWt.toFixed(1) + '% → ' + it.postWt.toFixed(1) + '%'));
      chart.appendChild(row);
    }
    card.replaceChildren(head, chart);
  }

  function renderT3Inline(tickers) {
    const box = document.getElementById('rb-t3-inline');
    if (!box) return;
    if (!tickers || !tickers.length) {
      box.hidden = true;
      box.replaceChildren();
      return;
    }
    const frag = document.createDocumentFragment();
    frag.appendChild(el('strong', null, 'Weak Trend Watch (' + tickers.length + ', review only):'));
    for (const tk of tickers) {
      frag.appendChild(el('a', { class: 'rb-t3-chip', href: './ticker.html?t=' + encodeURIComponent(tk) }, tk));
    }
    box.replaceChildren(frag);
    box.hidden = false;
  }

  function renderOrdersTable(trades, batchKey, isSimulator = false) {
    const sec = document.getElementById('rb-orders-section');
    const simNote = document.getElementById('rb-sim-orders-note');
    const emptyBox = document.getElementById('rb-orders-empty');
    const tbody = document.getElementById('rb-orders-body');
    const totalsEl = document.getElementById('rb-orders-totals');
    const resetBtn = document.getElementById('rb-reset-ticks');
    if (!sec || !tbody) return;

    sec.classList.toggle('is-sim-table', Boolean(isSimulator));
    if (simNote) simNote.hidden = !isSimulator;

    if (!trades || !trades.length) {
      sec.hidden = true;
      if (emptyBox) emptyBox.hidden = false;
      return;
    }
    sec.hidden = false;
    if (emptyBox) emptyBox.hidden = true;

    const allTicks = isSimulator ? {} : loadTicksMap();
    const ticked = new Set(Array.isArray(allTicks[batchKey]) ? allTicks[batchKey] : []);

    let totSell = 0;
    let totBuy = 0;
    let totFees = 0;

    function updateTotalsText() {
      if (!totalsEl) return;
      const parts = [];
      if (totSell > 0) parts.push('Sell ' + fmtUsd(totSell));
      if (totBuy > 0) parts.push('Buy ' + fmtUsd(totBuy));
      parts.push('Est. eToro fees $' + totFees.toFixed(1));
      if (!isSimulator) parts.push(ticked.size + '/' + trades.length + ' done');
      const prefix = isSimulator ? 'Simulated (' : 'Totals (';
      totalsEl.textContent = prefix + trades.length + ' orders): ' + parts.join(' · ');
      if (resetBtn) resetBtn.hidden = isSimulator || ticked.size === 0;
    }

    const frag = document.createDocumentFragment();
    for (const t of trades) {
      const orderKey = t.side + ':' + t.ticker;
      const isDone = !isSimulator && ticked.has(orderKey);
      const tr = el('tr', isDone ? { class: 'is-done' } : null);
      const isSell = t.side === 'SELL';
      if (isSell) totSell += Math.abs(Number(t.delta_usd) || 0);
      else totBuy += Math.abs(Number(t.delta_usd) || 0);
      totFees += Number(t.etoro_fee_usd) || 0;

      const tdChk = el('td', { class: 'rb-chk-col rb-col-done', 'data-label': 'Done' });
      const chk = el('input', {
        type: 'checkbox',
        class: 'rb-done-chk',
        'aria-label': 'Mark ' + t.side + ' ' + t.ticker + ' executed',
      });
      chk.checked = isDone;
      chk.addEventListener('change', () => {
        if (chk.checked) {
          ticked.add(orderKey);
          tr.classList.add('is-done');
        } else {
          ticked.delete(orderKey);
          tr.classList.remove('is-done');
        }
        allTicks[batchKey] = Array.from(ticked);
        saveTicksMap(allTicks);
        updateTotalsText();
      });
      tdChk.appendChild(chk);
      tr.appendChild(tdChk);

      tr.appendChild(el('th', { scope: 'row', class: isSell ? 'rb-side-sell' : 'rb-side-buy' }, t.side));

      const tdTk = el('td', { 'data-label': 'Ticker' });
      tdTk.appendChild(el('a', { href: './ticker.html?t=' + encodeURIComponent(t.ticker) }, t.ticker));
      tr.appendChild(tdTk);

      tr.appendChild(el('td', { class: 'num', 'data-label': 'USD' }, fmtSignedUsd(Number(t.delta_usd))));
      tr.appendChild(el('td', { class: 'num', 'data-label': 'Trade Sh' }, Number(t.trade_sh).toLocaleString('en-US')));
      tr.appendChild(el('td', { class: 'num rb-keep-cell', 'data-label': 'You Keep' }, Number(t.keep_sh).toLocaleString('en-US') + ' sh (' + fmtUsd(Number(t.keep_usd)) + ')'));
      tr.appendChild(el('td', { class: 'num', 'data-label': 'Weight' }, Number(t.cur_wt_pct).toFixed(1) + '% → ' + Number(t.tgt_wt_pct).toFixed(1) + '%'));
      tr.appendChild(el('td', { class: 'num', 'data-label': 'eToro Fee' }, '$' + (Number(t.etoro_fee_usd) || 0).toFixed(2)));
      const cleanTax = String(t.est_tax || '—').replace('($-', '(-$');
      const taxTxt = t.basis && t.basis !== '—' ? (cleanTax + ' · basis ' + t.basis) : cleanTax;
      tr.appendChild(el('td', { class: 'rb-col-tax', 'data-label': 'Est. 23% Tax (+/-)' }, taxTxt));
      frag.appendChild(tr);
    }
    tbody.replaceChildren(frag);
    updateTotalsText();

    if (resetBtn) {
      resetBtn.onclick = () => {
        ticked.clear();
        delete allTicks[batchKey];
        saveTicksMap(allTicks);
        Array.from(tbody.querySelectorAll('tr')).forEach(row => {
          row.classList.remove('is-done');
          const box = row.querySelector('input[type="checkbox"]');
          if (box) box.checked = false;
        });
        updateTotalsText();
      };
    }
  }

  function updateSubTabLabels(orderCount, holdingCount, activateSubTab, autoSelect, isSimulator = false) {
    const oBtn = document.getElementById('rb-sub-orders');
    const hBtn = document.getElementById('rb-sub-holdings');
    if (oBtn) oBtn.textContent = 'Orders (' + orderCount + ')';
    if (hBtn) hBtn.textContent = 'Holdings & Caps (' + holdingCount + ')';
    if (autoSelect && activateSubTab) {
      // Sub-tab order: 0 = Weight Chart, 1 = Orders, 2 = Holdings & Caps
      // Live TRADE brief opens Orders directly; HOLD brief or Simulator opens Weight Chart.
      activateSubTab(!isSimulator && orderCount > 0 ? 1 : 0, false);
    }
  }

  function formatReservePlanTicket(planLines) {
    if (!planLines || !planLines.length) return null;
    const rawPrimary = String(planLines[0] || '');
    const corePrimary = rawPrimary
      .replace(/^Primary\s*\([^)]*\):\s*/i, 'Buy ')
      .replace(/\s*[—–-]\s*USD 0[–-]1yr Treasuries.*$/i, ' · $0 eToro fee');
    const rawSec = String(planLines[1] || '');
    const coreSec = rawSec
      ? rawSec.replace(/^US Twin\s*\([^)]*\):\s*/i, 'US twin: ').replace(/\s*[—–-]\s*0[–-]3m US T-Bills.*$/i, '')
      : '';
    return { primary: corePrimary, secondary: coreSec };
  }

  function syncHeaderDate(briefAsOf, snapshotAsOf) {
    const chip = document.getElementById('rb-week-chip');
    const note = document.getElementById('rb-status-note');
    if (briefAsOf) {
      if (chip) chip.textContent = 'Brief: ' + briefAsOf;
      if (note) {
        if (snapshotAsOf && snapshotAsOf !== briefAsOf) {
          note.textContent = 'growth-v4 desk: ' + snapshotAsOf;
          note.hidden = false;
        } else {
          note.hidden = true;
        }
      }
    } else {
      if (chip) chip.textContent = 'Snapshot: ' + (snapshotAsOf || '—');
      if (note) note.hidden = true;
    }
  }

  function renderFullBrief(brief, extraPrices, activateSubTab, autoSelectSub, snapshotAsOf) {
    const emptyEl = document.getElementById('rb-empty-state');
    const out = document.getElementById('rb-book-output');
    const hero = document.getElementById('rb-hero');
    const banner = document.getElementById('rb-action-banner');
    const simBar = document.getElementById('rb-sim-bar');
    const kpiBox = document.getElementById('rb-book-kpis');
    const holdingsTable = document.getElementById('rb-holdings-table');
    const tbody = document.getElementById('rb-holdings-body');
    const missingNote = document.getElementById('rb-missing-note');
    const clearBtn = document.getElementById('rb-clear-book');
    if (!out || !kpiBox || !tbody) return;

    syncHeaderDate(brief.as_of, snapshotAsOf);
    if (emptyEl) emptyEl.hidden = true;
    out.hidden = false;
    if (clearBtn) clearBtn.hidden = false;
    if (simBar) simBar.hidden = true;
    if (missingNote) missingNote.hidden = true;

    const isTrade = brief.status === 'TRADE';
    if (hero) hero.className = 'rb-hero' + (isTrade ? ' is-trade' : '');

    if (banner) {
      const head = el('div', { class: 'rb-action-head' });
      head.appendChild(el('span', { class: 'rb-status-pill' + (isTrade ? ' is-trade' : '') }, brief.status));
      head.appendChild(el('strong', null, brief.market_mood + ' · ' + Math.round(brief.new_equity_budget * 100) + '% Stocks / ' + Math.round((1 - brief.new_equity_budget) * 100) + '% IB01.L'));
      head.appendChild(el('span', { class: 'rb-tag rb-tag-muted' }, 'Brief ' + brief.as_of));

      const linesWrap = el('div', { class: 'rb-action-lines' });
      const whyLine = (brief.market_state_lines || []).find(l => l.startsWith('Why'));
      if (whyLine) {
        const cleaned = whyLine
          .replace(/^[^:]+:\s*/, '')
          .replace(/\s*\(keeping\s+~?\$[^)]+\)\.?$/i, '.');
        linesWrap.appendChild(el('div', null, cleaned));
      } else if (brief.reason) {
        linesWrap.appendChild(el('div', null, brief.reason));
      }
      banner.replaceChildren(head, linesWrap);
    }

    const qGap = (Number.isFinite(Number(brief.qqq_close)) && Number.isFinite(Number(brief.qqq_ma200)) && Number(brief.qqq_ma200) > 0)
      ? ((Number(brief.qqq_close) / Number(brief.qqq_ma200)) - 1) * 100
      : NaN;
    const trades = brief.trades || [];
    const holdings = brief.holdings || [];
    let totSell = 0;
    let totBuy = 0;
    let totFees = 0;
    for (const t of trades) {
      if (t.side === 'SELL') totSell += Math.abs(Number(t.delta_usd) || 0);
      else if (t.side === 'BUY') totBuy += Math.abs(Number(t.delta_usd) || 0);
      totFees += Number(t.etoro_fee_usd) || 0;
    }
    const actionVal = !trades.length
      ? 'HOLD'
      : (totSell > 0 && totBuy > 0
        ? 'Sell ' + fmtUsd(totSell) + ' / Buy ' + fmtUsd(totBuy)
        : (totSell > 0 ? 'Sell ' + fmtUsd(totSell) : 'Buy ' + fmtUsd(totBuy)));
    const actionSub = trades.length ? (trades.length + ' orders in Orders tab') : 'No trades needed';
    const eqTone = isTrade ? 'is-bear' : 'is-good';
    kpiBox.replaceChildren(
      makeKpiCard('Portfolio Value', fmtUsd(brief.nav_usd), holdings.length + ' names · ' + brief.equity_pct.toFixed(0) + '% Stocks'),
      makeKpiCard('Target Mix', Math.round(brief.new_equity_budget * 100) + '% Stocks', Number(brief.post_reserve_usd || 0) >= 100 ? fmtUsd(brief.post_reserve_usd) + ' in IB01.L' : 'Fully invested', eqTone),
      makeKpiCard('Action Needed', actionVal, actionSub, trades.length ? (totSell > totBuy ? 'is-bear' : 'is-good') : 'is-good'),
      makeKpiCard('Est. eToro Fees', trades.length ? ('$' + Math.round(totFees).toLocaleString('en-US')) : '$0', trades.length ? '+ 23% FIFO tax in Orders' : 'No trading costs')
    );

    const vizGrid = document.getElementById('rb-viz-grid');
    if (vizGrid) vizGrid.hidden = false;
    const postEqPct = Math.max(0, 100 - Number(brief.post_reserve_pct || 0));
    const planLines = brief.reserve_plan_lines || [];
    const ticket = planLines.length
      ? formatReservePlanTicket(planLines)
      : buildReserveTicket(Number(brief.post_reserve_usd || 0), extraPrices);
    renderMixCard(Number(brief.equity_pct || 0), postEqPct, Number(brief.nav_usd || 0), ticket);

    renderTriggerMeters({
      hidden: false,
      isDefensive: Boolean(brief.qqq_bear || Number(brief.new_equity_budget) < 0.99 || Number(brief.equity_vol_pct) > 36),
      subtitle: 'As of ' + brief.as_of,
      qqqGapPct: qGap,
      qqqClose: Number(brief.qqq_close),
      qqqMa200: Number(brief.qqq_ma200),
      breadth50Pct: Number(brief.breadth_50_pct),
      bookVolPct: Number(brief.equity_vol_pct),
    });

    renderOrdersTable(trades, 'brief-' + (brief.as_of || 'latest'), false);
    renderT3Inline(brief.t3_watch || []);
    const weightSummary = postEqPct.toFixed(0) + '% Kept Stocks · ' + Math.max(0, 100 - postEqPct).toFixed(0) + '% IB01.L';
    renderWeightsChart(holdings.map(h => ({
      ticker: h.ticker,
      curWt: Number(h.cur_wt_pct),
      postWt: Number(h.post_wt_pct),
      capPct: Number(h.cap_pct),
      inG4: Boolean(h.in_g4),
    })), weightSummary);
    updateSubTabLabels(trades.length, holdings.length, activateSubTab, autoSelectSub, false);

    const hasMixedSleeves = holdings.some(h => h.sleeve === 'Reserve ETF');
    if (holdingsTable) holdingsTable.classList.toggle('rb-hide-sleeve', !hasMixedSleeves);

    const frag = document.createDocumentFragment();
    for (const h of holdings) {
      const tr = el('tr');
      const th = el('th', { scope: 'row' });
      th.appendChild(el('a', { href: './ticker.html?t=' + encodeURIComponent(h.ticker) }, h.ticker));
      tr.appendChild(th);

      const tdSleeve = el('td', { class: 'rb-col-sleeve', 'data-label': 'Sleeve' });
      tdSleeve.appendChild(el('span', { class: 'rb-tag ' + (h.sleeve === 'Reserve ETF' ? 'rb-tag-res' : 'rb-tag-muted') }, h.sleeve));
      tr.appendChild(tdSleeve);

      const tdAct = el('td', { 'data-label': 'Action' });
      const actCls = h.action.startsWith('SELL') ? 'rb-side-sell' : (h.action.startsWith('BUY') ? 'rb-side-buy' : 'rb-tag rb-tag-muted');
      tdAct.appendChild(el('span', { class: actCls }, h.action === 'HOLD' ? 'HOLD' : (h.action + ' → ' + h.keep_sh + ' sh')));
      tr.appendChild(tdAct);

      tr.appendChild(el('td', { class: 'num', 'data-label': 'Shares' }, Number(h.shares).toLocaleString('en-US')));
      tr.appendChild(el('td', { class: 'num', 'data-label': 'Price ($)' }, '$' + Number(h.close_usd).toFixed(2)));
      tr.appendChild(el('td', { class: 'num', 'data-label': 'Value ($)' }, fmtUsd(Number(h.value_usd))));
      tr.appendChild(el('td', { class: 'num', 'data-label': 'Weight' }, Number(h.cur_wt_pct).toFixed(1) + '% → ' + Number(h.post_wt_pct).toFixed(1) + '%'));

      const tdRoom = el('td', { class: 'num', 'data-label': 'Cap Room' });
      const roomVal = Number(h.headroom_pct);
      const capLabel = ' (' + Number(h.cap_pct).toFixed(0) + '%)';
      if (roomVal < 0) tdRoom.appendChild(el('span', { class: 'rb-tag rb-tag-warn' }, roomVal.toFixed(1) + '%' + capLabel));
      else tdRoom.textContent = '+' + roomVal.toFixed(1) + '%' + capLabel;
      tr.appendChild(tdRoom);

      const tdG4 = el('td', { 'data-label': 'growth-v4' });
      tdG4.appendChild(el('span', { class: 'rb-tag ' + (h.in_g4 ? 'rb-tag-g4' : 'rb-tag-muted') }, h.g4_status));
      tr.appendChild(tdG4);

      const tdStat = el('td', { 'data-label': 'Status' });
      const isT3 = h.advisory && h.advisory !== 'OK';
      tdStat.appendChild(el('span', { class: 'rb-tag ' + (isT3 ? 'rb-tag-warn' : 'rb-tag-muted') }, isT3 ? 'Weak Trend' : 'OK'));
      tr.appendChild(tdStat);

      frag.appendChild(tr);
    }
    tbody.replaceChildren(frag);
  }

  function buildReserveTicket(resAmt, extraPrices) {
    if (!Number.isFinite(resAmt) || resAmt <= 0) return null;
    const extP = (extraPrices && extraPrices.prices) || {};
    const ib01Px = extP['IB01.L'] && Number(extP['IB01.L'].price) > 0 ? Number(extP['IB01.L'].price) : null;
    const sgovPx = extP.SGOV && Number(extP.SGOV.price) > 0 ? Number(extP.SGOV.price) : null;
    const ib01Sh = ib01Px ? ' (~' + Math.round(resAmt / ib01Px).toLocaleString('en-US') + ' sh @ $' + ib01Px.toFixed(2) + ')' : '';
    const sgovSh = sgovPx ? ' (~' + Math.round(resAmt / sgovPx).toLocaleString('en-US') + ' sh @ $' + sgovPx.toFixed(2) + ')' : '';
    return {
      primary: 'Reserve Ticket (100% UCITS T-Bills): ' + fmtUsd(resAmt) + ' IB01.L' + ib01Sh + ' · $0 eToro fee',
      secondary: 'US Twin: ' + fmtUsd(resAmt) + ' SGOV' + sgovSh + ' · zero gold volatility',
    };
  }

  function renderPortfolioSimulator(book, desk, extraPrices, simPresetId, onSelectPreset, onManualPriceChange, activateSubTab, autoSelectSub, snapshotAsOf) {
    const emptyEl = document.getElementById('rb-empty-state');
    const out = document.getElementById('rb-book-output');
    const hero = document.getElementById('rb-hero');
    const banner = document.getElementById('rb-action-banner');
    const simBar = document.getElementById('rb-sim-bar');
    const simBtns = document.getElementById('rb-sim-buttons');
    const kpiBox = document.getElementById('rb-book-kpis');
    const holdingsTable = document.getElementById('rb-holdings-table');
    const tbody = document.getElementById('rb-holdings-body');
    const missingNote = document.getElementById('rb-missing-note');
    const clearBtn = document.getElementById('rb-clear-book');
    if (!out || !kpiBox || !tbody) return;

    syncHeaderDate(null, snapshotAsOf);
    const preset = SIM_PRESETS.find(p => p.id === simPresetId) || SIM_PRESETS[1];
    const manualPrices = loadManualPrices();
    const sum = summarizeBookAgainstSnapshot(book, desk, manualPrices, preset.targetEq, extraPrices);

    if (emptyEl) emptyEl.hidden = true;
    out.hidden = false;
    if (clearBtn) clearBtn.hidden = false;
    renderT3Inline([]);

    if (hero) hero.className = 'rb-hero is-sim';
    if (banner) {
      const head = el('div', { class: 'rb-action-head' });
      head.appendChild(el('span', { class: 'rb-status-pill is-sim' }, 'WHAT-IF SIMULATOR'));
      head.appendChild(el('strong', null, 'my_portfolio.json · ' + preset.label));
      const hint = el('div', { class: 'rb-action-lines' });
      hint.appendChild(el('div', null, 'Preview only (simple proportional trims). Load rebalancer_brief.json from your email for real tax-first orders, 23% FIFO tax, and live buy-back gauges.'));
      banner.replaceChildren(head, hint);
    }

    if (simBar && simBtns) {
      simBar.hidden = false;
      const bFrag = document.createDocumentFragment();
      for (const p of SIM_PRESETS) {
        const b = el('button', { class: 'rb-sim-btn', type: 'button', 'aria-pressed': String(p.id === preset.id) }, p.label);
        b.addEventListener('click', () => onSelectPreset(p.id));
        bFrag.appendChild(b);
      }
      simBtns.replaceChildren(bFrag);
    }

    kpiBox.replaceChildren(
      makeKpiCard('Priced Book', fmtUsd(sum.nav), 'Last trade: ' + (book.last_trade_date || '—')),
      makeKpiCard('Current Mix', sum.eqPct.toFixed(0) + '% Eq', fmtUsd(sum.reserveTotal) + ' reserve'),
      makeKpiCard('Simulated IB01.L', fmtUsd(sum.postReserve), preset.targetEq !== null ? 'At ' + Math.round(preset.targetEq * 100) + '% Eq' : 'No trade simulated'),
      makeKpiCard('growth-v4 Pass', sum.g4Count + ' / ' + sum.growthCount, 'Positive-only tilt', 'is-good')
    );

    const vizGrid = document.getElementById('rb-viz-grid');
    if (vizGrid) vizGrid.hidden = false;
    const postEqPct = sum.nav > 0 ? Math.max(0, (1 - sum.postReserve / sum.nav) * 100) : 0;
    const simTicket = sum.postReserve >= 100
      ? buildReserveTicket(sum.postReserve, extraPrices)
      : { primary: 'No defensive reserve needed at 100% Stocks.', secondary: '' };
    renderMixCard(sum.eqPct, postEqPct, sum.nav, simTicket);
    renderTriggerMeters({ hidden: true });
    const simWeightSummary = postEqPct.toFixed(0) + '% Stocks · ' + Math.max(0, 100 - postEqPct).toFixed(0) + '% IB01.L';
    renderWeightsChart(sum.rows.filter(r => !r.isReserve && r.weightPct !== null).map(r => ({
      ticker: r.symbol,
      curWt: r.weightPct,
      postWt: sum.nav > 0 && r.keepUsd !== null ? (r.keepUsd / sum.nav) * 100 : r.weightPct,
      capPct: 25.0,
      inG4: r.rank !== null,
    })), simWeightSummary);

    renderOrdersTable(sum.simTrades, 'sim-' + preset.id, true);
    updateSubTabLabels(sum.simTrades.length, sum.rows.length, activateSubTab, autoSelectSub, true);

    const hasMixedSleeves = sum.rows.some(r => r.isReserve);
    if (holdingsTable) holdingsTable.classList.toggle('rb-hide-sleeve', !hasMixedSleeves);

    const frag = document.createDocumentFragment();
    for (const r of sum.rows) {
      const tr = el('tr');
      const th = el('th', { scope: 'row' });
      th.appendChild(el('a', { href: './ticker.html?t=' + encodeURIComponent(r.symbol) }, r.symbol));
      tr.appendChild(th);

      const tdSleeve = el('td', { class: 'rb-col-sleeve', 'data-label': 'Sleeve' });
      tdSleeve.appendChild(el('span', { class: 'rb-tag ' + (r.isReserve ? 'rb-tag-res' : 'rb-tag-muted') }, r.sleeve));
      tr.appendChild(tdSleeve);

      const tdAct = el('td', { 'data-label': 'Action' });
      const actCls = r.action.startsWith('SELL') ? 'rb-side-sell' : (r.action.startsWith('BUY') ? 'rb-side-buy' : 'rb-tag rb-tag-muted');
      tdAct.appendChild(el('span', { class: actCls }, r.action === 'HOLD' ? 'HOLD' : (r.action + ' → ' + r.keepSh + ' sh')));
      tr.appendChild(tdAct);

      tr.appendChild(el('td', { class: 'num', 'data-label': 'Shares' }, r.shares.toLocaleString('en-US')));

      const tdPx = el('td', { class: 'num', 'data-label': 'Price ($)' });
      if (r.isManual) {
        const inp = el('input', {
          class: 'rb-price-input',
          type: 'number',
          step: '0.01',
          min: '0',
          placeholder: 'USD',
          'aria-label': 'Manual USD price for ' + r.symbol,
          value: r.price !== null ? String(r.price) : '',
        });
        inp.addEventListener('change', () => onManualPriceChange(r.symbol, Number(inp.value)));
        tdPx.appendChild(inp);
      } else {
        tdPx.textContent = '$' + r.price.toFixed(2);
      }
      tr.appendChild(tdPx);

      tr.appendChild(el('td', { class: 'num', 'data-label': 'Value ($)' }, r.value !== null ? fmtUsd(r.value) : '—'));
      tr.appendChild(el('td', { class: 'num', 'data-label': 'Weight' }, r.weightPct !== null ? r.weightPct.toFixed(1) + '%' : '—'));

      const tdRoom = el('td', { class: 'num', 'data-label': 'Cap Room' });
      if (r.capRoomPct !== null) {
        if (r.capRoomPct < 0) tdRoom.appendChild(el('span', { class: 'rb-tag rb-tag-warn' }, r.capRoomPct.toFixed(1) + '%'));
        else tdRoom.textContent = '+' + r.capRoomPct.toFixed(1) + '%';
      } else {
        tdRoom.textContent = '—';
      }
      tr.appendChild(tdRoom);

      const tdG4 = el('td', { 'data-label': 'growth-v4' });
      if (r.rank !== null) tdG4.appendChild(el('span', { class: 'rb-tag rb-tag-g4' }, '#' + r.rank));
      else tdG4.appendChild(el('span', { class: 'rb-tag rb-tag-muted' }, r.isReserve ? 'Reserve' : '—'));
      tr.appendChild(tdG4);

      tr.appendChild(el('td', { 'data-label': 'Status' }, r.sector));
      frag.appendChild(tr);
    }
    tbody.replaceChildren(frag);

    if (missingNote) {
      if (sum.missing.length) {
        missingNote.textContent = 'Type a USD price above (saved in browser only) or load rebalancer_brief.json to auto-price: ' + sum.missing.join(', ');
        missingNote.hidden = false;
      } else {
        missingNote.hidden = true;
      }
    }
  }

  function loadStoredPayload() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      return raw ? parseInputJson(raw) : null;
    } catch (_) {
      return null;
    }
  }

  function saveStoredPayload(rawText) {
    const parsed = parseInputJson(rawText);
    try { localStorage.setItem(STORAGE_KEY, rawText); } catch (_) {}
    return parsed;
  }

  function sortBenchTable(table, sortKey, dir) {
    if (!table || !table.tBodies || !table.tBodies[0]) return;
    const tbody = table.tBodies[0];
    const rows = Array.from(tbody.querySelectorAll('tr'));
    const mult = dir === 'asc' ? 1 : -1;
    const readVal = (row, key) => {
      if (key === 'name') {
        const th = row.querySelector('th');
        return (th ? th.textContent : '').trim().toLowerCase();
      }
      const raw = row.getAttribute('data-' + key);
      const n = Number(raw);
      return Number.isFinite(n) ? n : -Infinity;
    };
    rows.sort((a, b) => {
      const av = readVal(a, sortKey);
      const bv = readVal(b, sortKey);
      if (av !== bv) {
        if (typeof av === 'string') return av.localeCompare(bv) * mult;
        return (av - bv) * mult;
      }
      const endDiff = readVal(b, 'end') - readVal(a, 'end');
      if (endDiff !== 0) return endDiff;
      return readVal(b, 'cagr') - readVal(a, 'cagr');
    });
    rows.forEach(r => tbody.appendChild(r));
    Array.from(table.querySelectorAll('thead th[data-sort-key]')).forEach(th => {
      if (th.getAttribute('data-sort-key') === sortKey) {
        th.setAttribute('aria-sort', dir === 'asc' ? 'ascending' : 'descending');
      } else {
        th.removeAttribute('aria-sort');
      }
    });
  }

  function wireBenchTableSort() {
    const table = document.getElementById('rb-bench-table');
    if (!table) return;
    let activeKey = 'end';
    let activeDir = 'desc';
    sortBenchTable(table, activeKey, activeDir);
    Array.from(table.querySelectorAll('thead th[data-sort-key]')).forEach(th => {
      const btn = th.querySelector('button');
      if (!btn) return;
      btn.addEventListener('click', () => {
        const key = th.getAttribute('data-sort-key');
        const defaultDir = th.getAttribute('data-default-dir') || 'asc';
        if (key === activeKey) {
          activeDir = activeDir === 'desc' ? 'asc' : 'desc';
        } else {
          activeKey = key;
          activeDir = defaultDir;
        }
        sortBenchTable(table, activeKey, activeDir);
      });
    });
  }

  function wireInfoPopover() {
    const btn = document.getElementById('rb-info-btn');
    const pop = document.getElementById('rb-info-popover');
    const close = document.getElementById('rb-info-close');
    if (!btn || !pop) return;
    const hasCommands = typeof HTMLButtonElement !== 'undefined' && 'commandForElement' in HTMLButtonElement.prototype;
    const hasPopover = typeof HTMLElement !== 'undefined' && Object.hasOwn(HTMLElement.prototype, 'popover');
    const returnFocus = () => { if (typeof btn.focus === 'function') btn.focus(); };
    let closeClicked = false;
    if (close) {
      close.addEventListener('click', () => {
        closeClicked = true;
        if (!hasCommands) setOpen(false);
      });
    }
    if (hasPopover) {
      pop.addEventListener('toggle', e => {
        if (!hasCommands) btn.setAttribute('aria-expanded', String(e.newState === 'open'));
        if (e.newState === 'closed' && closeClicked) {
          closeClicked = false;
          returnFocus();
        }
      });
    }
    if (hasCommands) return;
    function setOpen(open) {
      if (hasPopover) {
        if (open) pop.showPopover();
        else pop.hidePopover();
      } else {
        pop.classList.toggle('rb-open', open);
        btn.setAttribute('aria-expanded', String(open));
        if (!open && closeClicked) {
          closeClicked = false;
          returnFocus();
        }
      }
    }
    btn.setAttribute('aria-expanded', 'false');
    btn.addEventListener('click', () => {
      const isOpen = hasPopover ? pop.matches(':popover-open') : pop.classList.contains('rb-open');
      setOpen(!isOpen);
    });
    if (!hasPopover) {
      document.addEventListener('keydown', e => {
        if (e.key === 'Escape' && pop.classList.contains('rb-open')) {
          closeClicked = true;
          setOpen(false);
        }
      });
      document.addEventListener('click', e => {
        if (pop.classList.contains('rb-open') && !pop.contains(e.target) && !btn.contains(e.target)) {
          setOpen(false);
        }
      });
    }
  }

  function start() {
    if (!isResearcherMode()) return;

    wireInfoPopover();

    // 1. Main 2-tab switcher (Action Desk | Playbook & Backtest)
    const tabDesk = document.getElementById('rb-tab-desk');
    const tabPlay = document.getElementById('rb-tab-playbook');
    const panelDesk = document.getElementById('rb-panel-desk');
    const panelPlay = document.getElementById('rb-panel-playbook');
    if (tabDesk && tabPlay && panelDesk && panelPlay) {
      wireTabGroup([tabDesk, tabPlay], [panelDesk, panelPlay]);
    }

    // 2. Action Desk sub-tab switcher (Weight Chart | Orders | Holdings & Caps)
    const subWeights = document.getElementById('rb-sub-weights');
    const subOrders = document.getElementById('rb-sub-orders');
    const subHoldings = document.getElementById('rb-sub-holdings');
    const viewWeights = document.getElementById('rb-view-weights');
    const viewOrders = document.getElementById('rb-view-orders');
    const viewHoldings = document.getElementById('rb-view-holdings');
    const activateSubTab = (subWeights && subOrders && subHoldings)
      ? wireTabGroup([subWeights, subOrders, subHoldings], [viewWeights, viewOrders, viewHoldings])
      : null;

    wireBenchTableSort();

    let cachedDesk = null;
    let cachedExtra = null;
    let cachedSnapshotAsOf = null;
    let currentPayload = null;
    let simPresetId = 'bear';
    const msg = document.getElementById('rb-book-msg');
    const setMsg = text => { if (msg) msg.textContent = text; };

    function renderCurrent(autoSelectSub) {
      const emptyEl = document.getElementById('rb-empty-state');
      const out = document.getElementById('rb-book-output');
      const clearBtn = document.getElementById('rb-clear-book');
      if (!currentPayload) {
        syncHeaderDate(null, cachedSnapshotAsOf);
        if (out) out.hidden = true;
        if (clearBtn) clearBtn.hidden = true;
        if (emptyEl) emptyEl.hidden = false;
        return;
      }
      if (currentPayload.kind === 'brief') {
        renderFullBrief(currentPayload.data, cachedExtra, activateSubTab, autoSelectSub, cachedSnapshotAsOf);
      } else {
        renderPortfolioSimulator(
          currentPayload.data,
          cachedDesk,
          cachedExtra,
          simPresetId,
          nextId => { simPresetId = nextId; renderCurrent(false); },
          (sym, price) => { saveManualPrice(sym, price); renderCurrent(false); },
          activateSubTab,
          autoSelectSub,
          cachedSnapshotAsOf
        );
      }
    }

    Promise.all([
      fetch('./market-mood.json').then(r => (r.ok ? r.json() : null)).catch(() => null),
      fetch('./desk.json').then(r => (r.ok ? r.json() : null)).catch(() => null),
      fetch('./rebalancer-prices.json').then(r => (r.ok ? r.json() : null)).catch(() => null),
    ]).then(([mood, desk, extra]) => {
      cachedDesk = desk;
      cachedExtra = extra;
      cachedSnapshotAsOf = (desk && desk.as_of) || (mood && mood.as_of) || null;
      renderRegimeAndFeed(mood, desk, extra);
      const saved = loadStoredPayload();
      if (saved) {
        currentPayload = saved;
        renderCurrent(true);
        setMsg(saved.kind === 'brief'
          ? 'Loaded brief (' + saved.data.as_of + ' · ' + (saved.data.holdings || []).length + ' holdings)'
          : 'Loaded portfolio (' + Object.keys(saved.data.holdings).length + ' positions)');
      }
    });

    const fileInput = document.getElementById('rb-file-input');
    if (fileInput) {
      fileInput.addEventListener('change', event => {
        const file = event.target && event.target.files && event.target.files[0];
        if (!file) return;
        file.text().then(text => {
          currentPayload = saveStoredPayload(text);
          renderCurrent(true);
          setMsg('Loaded ' + file.name + ' (' + currentPayload.kind + ')');
        }).catch(err => setMsg('Invalid JSON: ' + err.message));
      });
    }

    const pasteToggle = document.getElementById('rb-paste-toggle');
    const pastePanel = document.getElementById('rb-paste-panel');
    const pasteArea = document.getElementById('rb-paste-area');
    const pasteApply = document.getElementById('rb-paste-apply');
    if (pasteToggle && pastePanel) {
      pasteToggle.addEventListener('click', () => {
        const open = pastePanel.hidden;
        pastePanel.hidden = !open;
        pasteToggle.setAttribute('aria-expanded', String(open));
      });
    }
    if (pasteApply && pasteArea) {
      pasteApply.addEventListener('click', () => {
        try {
          currentPayload = saveStoredPayload(pasteArea.value);
          renderCurrent(true);
          if (pastePanel) pastePanel.hidden = true;
          if (pasteToggle) pasteToggle.setAttribute('aria-expanded', 'false');
          setMsg('Saved pasted ' + currentPayload.kind + ' locally');
        } catch (err) {
          setMsg('Invalid JSON: ' + err.message);
        }
      });
    }

    const clearBtn = document.getElementById('rb-clear-book');
    if (clearBtn) {
      clearBtn.addEventListener('click', () => {
        try { localStorage.removeItem(STORAGE_KEY); } catch (_) {}
        currentPayload = null;
        renderCurrent(false);
        setMsg('Load rebalancer_brief.json (live report) or my_portfolio.json (simulator)');
      });
    }
  }

  if (typeof window !== 'undefined') {
    window.TLRebalancer = { parseInputJson, parsePortfolioJson, summarizeBookAgainstSnapshot };
  }
  start();
})();
