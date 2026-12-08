// Researcher-only (?mode=0) Preset B+ Rebalancer Action Cockpit.
// Public mode (mode=1) performs ZERO network fetches.
// Personal brief / portfolio JSON and manual fallback prices stay strictly in browser localStorage.
(() => {
  'use strict';

  const STORAGE_KEY = 'temper-rebalancer-book-v1';
  const PRICES_KEY = 'temper-rebalancer-prices-v1';
  const RESERVE_ETFS = new Set(['SGOV', 'GLD', 'IB01.L', 'IGLN.L', 'SHY', 'BIL']);
  const SIM_PRESETS = [
    { id: 'hold', label: 'Current (Hold)', targetEq: null },
    { id: 'bear', label: 'Bear Brake (19%)', targetEq: 0.19 },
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
    // 1. Full Preset B+ brief exported by financial-intelligence (rebalancer_brief.json)
    if (parsed.schema === 'preset-b-brief-v1' && Array.isArray(parsed.holdings)) {
      return { kind: 'brief', data: parsed };
    }
    // 2. Raw portfolio JSON (my_portfolio.json)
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

  // Keep backwards-compatible helper name for tests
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

    // Optional browser-side target-mix action simulation when using raw my_portfolio.json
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

  function renderRegime(mood, desk) {
    const chip = document.getElementById('rb-week-chip');
    const asideWeek = document.getElementById('aside-week');
    const g4Badge = document.getElementById('rb-g4-badge');
    const grid = document.getElementById('rb-regime-cards');
    if (!grid) return;

    const asOf = (desk && desk.as_of) || (mood && mood.as_of) || '—';
    if (chip) chip.textContent = 'Snapshot: ' + asOf;
    if (asideWeek) asideWeek.textContent = asOf;

    const g4List = (desk && desk.setups && desk.setups.growth && desk.setups.growth.results) || [];
    if (g4Badge) g4Badge.textContent = 'growth-v4: ' + g4List.length + ' passing';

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

    grid.replaceChildren(
      makeKpiCard('QQQ Snapshot Close', qClose, '3m ' + qRet3m + ' · 12m ' + qRet12m, qTone),
      makeKpiCard('VIX Fear Index', vixClose, 'As of ' + asOf, vTone),
      makeKpiCard('Universe Breadth (63d)', br63, '252d positive: ' + br252, Number(br.up_63) < 0.35 ? 'is-bear' : ''),
      makeKpiCard('growth-v4 Screen', String(g4List.length), 'Live conviction universe', 'is-good')
    );
  }

  function renderOrdersTable(trades) {
    const sec = document.getElementById('rb-orders-section');
    const tbody = document.getElementById('rb-orders-body');
    const totalsEl = document.getElementById('rb-orders-totals');
    if (!sec || !tbody) return;
    if (!trades || !trades.length) {
      sec.hidden = true;
      return;
    }
    sec.hidden = false;
    const frag = document.createDocumentFragment();
    let totSell = 0;
    let totBuy = 0;
    let totFees = 0;

    for (const t of trades) {
      const tr = el('tr');
      const isSell = t.side === 'SELL';
      if (isSell) totSell += Math.abs(Number(t.delta_usd) || 0);
      else totBuy += Math.abs(Number(t.delta_usd) || 0);
      totFees += Number(t.etoro_fee_usd) || 0;

      const th = el('th', { scope: 'row', class: isSell ? 'rb-side-sell' : 'rb-side-buy' }, t.side);
      tr.appendChild(th);

      const tdTk = el('td', { 'data-label': 'Ticker' });
      tdTk.appendChild(el('a', { href: './ticker.html?t=' + encodeURIComponent(t.ticker) }, t.ticker));
      tr.appendChild(tdTk);

      tr.appendChild(el('td', { class: 'num', 'data-label': 'USD' }, fmtSignedUsd(Number(t.delta_usd))));
      tr.appendChild(el('td', { class: 'num', 'data-label': 'Trade Sh' }, Number(t.trade_sh).toLocaleString('en-US')));
      tr.appendChild(el('td', { class: 'num rb-keep-cell', 'data-label': 'You Keep' }, Number(t.keep_sh).toLocaleString('en-US') + ' sh (' + fmtUsd(Number(t.keep_usd)) + ')'));
      tr.appendChild(el('td', { class: 'num', 'data-label': 'Weight' }, Number(t.cur_wt_pct).toFixed(1) + '% → ' + Number(t.tgt_wt_pct).toFixed(1) + '%'));
      tr.appendChild(el('td', { class: 'num', 'data-label': 'eToro Fee' }, '$' + (Number(t.etoro_fee_usd) || 0).toFixed(2)));
      const taxTxt = t.basis && t.basis !== '—' ? (t.est_tax + ' (' + t.basis + ')') : (t.est_tax || '—');
      tr.appendChild(el('td', { 'data-label': 'Est. 23% Tax (+/-)' }, taxTxt));
      frag.appendChild(tr);
    }
    tbody.replaceChildren(frag);
    if (totalsEl) {
      const parts = [];
      if (totSell > 0) parts.push('Sell ' + fmtUsd(totSell));
      if (totBuy > 0) parts.push('Buy ' + fmtUsd(totBuy));
      parts.push('Est. eToro fees $' + totFees.toFixed(1));
      totalsEl.textContent = 'Totals (' + trades.length + ' orders): ' + parts.join(' · ');
    }
  }

  function renderReserveBox(title, lines) {
    const resBox = document.getElementById('rb-reserve-box');
    if (!resBox) return;
    if (!lines || !lines.length) {
      resBox.hidden = true;
      return;
    }
    const ul = el('ul');
    for (const line of lines) ul.appendChild(el('li', null, line));
    resBox.replaceChildren(el('strong', null, title), ul);
    resBox.hidden = false;
  }

  function renderT3Box(tickers) {
    const box = document.getElementById('rb-t3-box');
    if (!box) return;
    if (!tickers || !tickers.length) {
      box.hidden = true;
      return;
    }
    const row = el('div', { class: 'rb-t3-links' });
    for (const tk of tickers) {
      row.appendChild(el('a', { class: 'rb-t3-chip', href: './ticker.html?t=' + encodeURIComponent(tk) }, tk));
    }
    box.replaceChildren(
      el('strong', null, 'Advisory T3 Watch (broken trend, not in growth-v4 — human review, not auto-sold):'),
      row
    );
    box.hidden = false;
  }

  function renderMixCard(curEqPct, postEqPct, navUsd) {
    const card = document.getElementById('rb-mix-card');
    if (!card) return;
    const cEq = Math.max(0, Math.min(100, curEqPct));
    const cRes = Math.max(0, 100 - cEq);
    const pEq = Math.max(0, Math.min(100, postEqPct));
    const pRes = Math.max(0, 100 - pEq);
    const pTbill = pRes * 0.5;
    const pGold = pRes * 0.5;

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
    headTitle.appendChild(el('span', null, 'Before vs. After Mix (What You Keep)'));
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
      'After Trades (50/50 Reserve)',
      pEq.toFixed(0) + '% Stocks · ' + pTbill.toFixed(0) + '% SGOV · ' + pGold.toFixed(0) + '% GLD',
      [
        { pct: pEq, cls: 'rb-seg-eq', label: pEq.toFixed(0) + '% Kept', title: 'Kept Stocks: ' + fmtUsd(navUsd * pEq / 100) },
        { pct: pTbill, cls: 'rb-seg-tbill', label: pTbill.toFixed(0) + '% SGOV', title: 'T-Bills (SGOV/IB01): ' + fmtUsd(navUsd * pTbill / 100) },
        { pct: pGold, cls: 'rb-seg-gold', label: pGold.toFixed(0) + '% GLD', title: 'Gold (GLD/IGLN): ' + fmtUsd(navUsd * pGold / 100) },
      ]
    );

    const legend = el('div', { class: 'rb-legend' });
    for (const [cls, txt] of [['rb-seg-eq', 'Kept Stocks'], ['rb-seg-tbill', 'SGOV / IB01 T-Bills'], ['rb-seg-gold', 'GLD / IGLN Gold']]) {
      const it = el('span', { class: 'rb-legend-item' });
      it.appendChild(el('span', { class: 'rb-swatch ' + cls }));
      it.appendChild(document.createTextNode(txt));
      legend.appendChild(it);
    }

    card.replaceChildren(headTitle, r1, r2, legend);
  }

  function renderTriggerMeters(opts) {
    const card = document.getElementById('rb-meters-card');
    if (!card) return;
    const headTitle = el('div', { class: 'rb-viz-title' });
    headTitle.appendChild(el('span', null, 'Buy-Back & Risk Trigger Meters'));
    headTitle.appendChild(el('span', { class: 'rb-viz-sub' }, opts.subtitle || 'Live Preset B+ gates'));

    function makeMeter(label, valueText, fillPct, tone, ticks, leftFoot, rightFoot) {
      const m = el('div', { class: 'rb-meter' });
      const mh = el('div', { class: 'rb-meter-head' });
      mh.appendChild(el('strong', null, label));
      mh.appendChild(el('span', null, valueText));
      const tr = el('div', { class: 'rb-meter-track' });
      tr.appendChild(el('div', { class: 'rb-meter-fill ' + tone, style: 'width:' + Math.max(2, Math.min(100, fillPct)).toFixed(1) + '%' }));
      for (const tk of ticks) {
        tr.appendChild(el('div', { class: 'rb-meter-tick', style: 'left:' + tk.pos + '%', title: tk.title }));
      }
      const ft = el('div', { class: 'rb-meter-foot' });
      ft.appendChild(el('span', null, leftFoot));
      ft.appendChild(el('span', null, rightFoot));
      m.appendChild(mh);
      m.appendChild(tr);
      m.appendChild(ft);
      return m;
    }

    const meters = [];
    if (Number.isFinite(opts.qqqGapPct)) {
      // Map -15%..+15% gap onto 0%..100% track (50% = 200d MA line)
      const qPct = ((opts.qqqGapPct + 15) / 30) * 100;
      const qTone = opts.qqqGapPct >= 0 ? 'is-good' : 'is-bear';
      meters.push(makeMeter(
        'QQQ vs 200d MA',
        (opts.qqqGapPct >= 0 ? '+' : '') + opts.qqqGapPct.toFixed(1) + '% ($' + opts.qqqClose.toFixed(2) + ' vs $' + opts.qqqMa200.toFixed(2) + ')',
        qPct, qTone, [{ pos: 50, title: '200d MA Breakout (0%)' }],
        '-15%', '200d MA (0%) · +15%'
      ));
    }
    if (Number.isFinite(opts.breadth50Pct)) {
      const bTone = opts.breadth50Pct <= 20 ? 'is-bear' : (opts.breadth50Pct >= 60 ? 'is-good' : 'is-warn');
      meters.push(makeMeter(
        'Book Breadth50 (> 50d MA)',
        opts.breadth50Pct.toFixed(0) + '%',
        opts.breadth50Pct, bTone,
        [{ pos: 20, title: 'Bear Gate <= 20%' }, { pos: 60, title: 'V-Bottom Thrust >= 60%' }],
        'Bear <= 20%', 'Thrust >= 60%'
      ));
    }
    if (Number.isFinite(opts.bookVolPct)) {
      const vTone = opts.bookVolPct <= 36 ? 'is-good' : (opts.bookVolPct <= 50 ? 'is-warn' : 'is-bear');
      meters.push(makeMeter(
        'Book Vol (30d EWMA)',
        opts.bookVolPct.toFixed(1) + '% vs <= 36% ceiling',
        Math.min(100, opts.bookVolPct), vTone,
        [{ pos: 36, title: 'Bull Vol Ceiling 36%' }],
        '0% (Calm)', 'Ceiling 36% · 100%'
      ));
    }
    if (!meters.length) {
      meters.push(el('p', { class: 'rb-note' }, 'Load rebalancer_brief.json for live QQQ 200d MA, Breadth50, and 30d EWMA Book Vol trigger gauges.'));
    }
    card.replaceChildren(headTitle, ...meters);
  }

  function renderWeightsChart(items) {
    const card = document.getElementById('rb-weights-card');
    if (!card) return;
    const priced = (items || []).filter(it => Number.isFinite(it.curWt) && (it.curWt > 0 || it.postWt > 0));
    if (!priced.length) {
      card.hidden = true;
      return;
    }
    card.hidden = false;
    const scaleMax = Math.max(26, ...priced.map(it => Math.max(it.curWt, it.postWt, it.capPct || 0))) + 1;

    const head = el('div', { class: 'rb-viz-title' });
    head.appendChild(el('span', null, 'Position Weights: Current (Grey) vs. Kept After Trades (Green) & Hard Cap (Red Dash)'));
    const leg = el('span', { class: 'rb-viz-sub' }, 'Green dot = Temper Lab growth-v4 passer');
    head.appendChild(leg);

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

  function renderFullBrief(brief) {
    const out = document.getElementById('rb-book-output');
    const banner = document.getElementById('rb-action-banner');
    const simBar = document.getElementById('rb-sim-bar');
    const kpiBox = document.getElementById('rb-book-kpis');
    const tbody = document.getElementById('rb-holdings-body');
    const missingNote = document.getElementById('rb-missing-note');
    const clearBtn = document.getElementById('rb-clear-book');
    if (!out || !kpiBox || !tbody) return;

    out.hidden = false;
    if (clearBtn) clearBtn.hidden = false;
    if (simBar) simBar.hidden = true;
    if (missingNote) missingNote.hidden = true;

    if (banner) {
      const isTrade = brief.status === 'TRADE';
      banner.className = 'rb-action-banner' + (isTrade ? ' is-trade' : '');
      const head = el('div', { class: 'rb-action-head' });
      head.appendChild(el('span', { class: 'rb-status-pill' + (isTrade ? ' is-trade' : '') }, brief.status));
      head.appendChild(el('strong', null, brief.market_mood + ' · Live Preset B+ Brief (' + brief.as_of + ')'));
      head.appendChild(el('span', { class: 'rb-tag rb-tag-muted' }, 'Target: ' + Math.round(brief.new_equity_budget * 100) + '% Eq / ' + Math.round((1 - brief.new_equity_budget) * 100) + '% Reserve'));

      const linesWrap = el('div', { class: 'rb-action-lines' });
      for (const raw of (brief.market_state_lines || [])) {
        if (raw.startsWith('Mood')) continue;
        linesWrap.appendChild(el('div', null, raw));
      }
      banner.replaceChildren(head, linesWrap);
      banner.hidden = false;
    }

    const eqTone = brief.status === 'TRADE' ? 'is-bear' : 'is-good';
    kpiBox.replaceChildren(
      makeKpiCard('Total Book (20/20)', fmtUsd(brief.nav_usd), brief.equity_pct.toFixed(0) + '% Eq · ' + brief.cash_pct.toFixed(0) + '% Reserve'),
      makeKpiCard('Target Mix', Math.round(brief.new_equity_budget * 100) + '% Eq', Math.round((1 - brief.new_equity_budget) * 100) + '% Reserve (' + fmtUsd(brief.post_reserve_usd) + ')', eqTone),
      makeKpiCard('Breadth50 (> 50d MA)', Number(brief.breadth_50_pct).toFixed(0) + '%', 'Gate <= 20% bear / >= 60% bull', brief.breadth_50_pct <= 20 ? 'is-bear' : (brief.breadth_50_pct >= 60 ? 'is-good' : '')),
      makeKpiCard('Book Vol (30d EWMA)', Number(brief.equity_vol_pct).toFixed(1) + '%', 'Bull ceiling 36%', brief.equity_vol_pct > 36 ? 'is-bear' : 'is-good')
    );

    const vizGrid = document.getElementById('rb-viz-grid');
    if (vizGrid) vizGrid.hidden = false;
    const postEqPct = Math.max(0, 100 - Number(brief.post_reserve_pct || 0));
    renderMixCard(Number(brief.equity_pct || 0), postEqPct, Number(brief.nav_usd || 0));
    const qGap = (Number.isFinite(Number(brief.qqq_close)) && Number.isFinite(Number(brief.qqq_ma200)) && Number(brief.qqq_ma200) > 0)
      ? ((Number(brief.qqq_close) / Number(brief.qqq_ma200)) - 1) * 100
      : NaN;
    renderTriggerMeters({
      subtitle: 'As of ' + brief.as_of,
      qqqGapPct: qGap,
      qqqClose: Number(brief.qqq_close),
      qqqMa200: Number(brief.qqq_ma200),
      breadth50Pct: Number(brief.breadth_50_pct),
      bookVolPct: Number(brief.equity_vol_pct),
    });
    renderWeightsChart((brief.holdings || []).map(h => ({
      ticker: h.ticker,
      curWt: Number(h.cur_wt_pct),
      postWt: Number(h.post_wt_pct),
      capPct: Number(h.cap_pct),
      inG4: Boolean(h.in_g4),
    })));

    renderOrdersTable(brief.trades || []);
    renderReserveBox(
      'Defensive Reserve Plan (' + fmtUsd(brief.post_reserve_usd) + ' · ' + Number(brief.post_reserve_pct).toFixed(0) + '% of book — Park Instead of 0% Cash):',
      brief.reserve_plan_lines || []
    );
    renderT3Box(brief.t3_watch || []);

    const frag = document.createDocumentFragment();
    for (const h of (brief.holdings || [])) {
      const tr = el('tr');
      const th = el('th', { scope: 'row' });
      th.appendChild(el('a', { href: './ticker.html?t=' + encodeURIComponent(h.ticker) }, h.ticker));
      tr.appendChild(th);

      const tdSleeve = el('td', { 'data-label': 'Sleeve' });
      tdSleeve.appendChild(el('span', { class: 'rb-tag ' + (h.sleeve === 'Reserve ETF' ? 'rb-tag-res' : 'rb-tag-muted') }, h.sleeve));
      tr.appendChild(tdSleeve);

      const tdAct = el('td', { 'data-label': 'Action' });
      const actCls = h.action.startsWith('SELL') ? 'rb-side-sell' : (h.action.startsWith('BUY') ? 'rb-side-buy' : 'rb-tag rb-tag-muted');
      tdAct.appendChild(el('span', { class: actCls }, h.action + ' → ' + h.keep_sh + ' sh'));
      tr.appendChild(tdAct);

      tr.appendChild(el('td', { class: 'num', 'data-label': 'Shares' }, Number(h.shares).toLocaleString('en-US')));
      tr.appendChild(el('td', { class: 'num', 'data-label': 'Price ($)' }, '$' + Number(h.close_usd).toFixed(2)));
      tr.appendChild(el('td', { class: 'num', 'data-label': 'Value ($)' }, fmtUsd(Number(h.value_usd))));
      tr.appendChild(el('td', { class: 'num', 'data-label': 'Weight' }, Number(h.cur_wt_pct).toFixed(1) + '% → ' + Number(h.post_wt_pct).toFixed(1) + '%'));

      const tdRoom = el('td', { class: 'num', 'data-label': 'Cap Room' });
      const roomVal = Number(h.headroom_pct);
      if (roomVal < 0) tdRoom.appendChild(el('span', { class: 'rb-tag rb-tag-warn' }, roomVal.toFixed(1) + '%'));
      else tdRoom.textContent = '+' + roomVal.toFixed(1) + '% (' + Number(h.cap_pct).toFixed(0) + '%)';
      tr.appendChild(tdRoom);

      const tdG4 = el('td', { 'data-label': 'growth-v4' });
      tdG4.appendChild(el('span', { class: 'rb-tag ' + (h.in_g4 ? 'rb-tag-g4' : 'rb-tag-muted') }, h.g4_status));
      tr.appendChild(tdG4);

      const tdStat = el('td', { 'data-label': 'Status' });
      const isT3 = h.advisory && h.advisory !== 'OK';
      tdStat.appendChild(el('span', { class: 'rb-tag ' + (isT3 ? 'rb-tag-warn' : 'rb-tag-muted') }, isT3 ? 'T3 Watch' : 'OK'));
      tr.appendChild(tdStat);

      frag.appendChild(tr);
    }
    tbody.replaceChildren(frag);
  }

  function renderPortfolioSimulator(book, desk, extraPrices, simPresetId, onSelectPreset, onManualPriceChange) {
    const out = document.getElementById('rb-book-output');
    const banner = document.getElementById('rb-action-banner');
    const simBar = document.getElementById('rb-sim-bar');
    const simBtns = document.getElementById('rb-sim-buttons');
    const kpiBox = document.getElementById('rb-book-kpis');
    const tbody = document.getElementById('rb-holdings-body');
    const missingNote = document.getElementById('rb-missing-note');
    const clearBtn = document.getElementById('rb-clear-book');
    if (!out || !kpiBox || !tbody) return;

    const preset = SIM_PRESETS.find(p => p.id === simPresetId) || SIM_PRESETS[1];
    const manualPrices = loadManualPrices();
    const sum = summarizeBookAgainstSnapshot(book, desk, manualPrices, preset.targetEq, extraPrices);

    out.hidden = false;
    if (clearBtn) clearBtn.hidden = false;
    renderT3Box([]);

    if (banner) {
      banner.className = 'rb-action-banner is-sim';
      const head = el('div', { class: 'rb-action-head' });
      head.appendChild(el('span', { class: 'rb-status-pill is-sim' }, 'SIMULATOR'));
      head.appendChild(el('strong', null, 'Raw my_portfolio.json loaded — Previewing: ' + preset.label));
      const hint = el('div', { class: 'rb-action-lines' });
      hint.appendChild(el('div', null, 'Tip: Load rebalancer_brief.json from your private financial-intelligence repo for exact live Yahoo 20/20 prices, Breadth50, 30d EWMA vol, and 23% FIFO tax estimates.'));
      banner.replaceChildren(head, hint);
      banner.hidden = false;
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
      makeKpiCard('Priced Book Value', fmtUsd(sum.nav), 'Last trade: ' + (book.last_trade_date || '—')),
      makeKpiCard('Current Mix', sum.eqPct.toFixed(1) + '% Eq', sum.resPct.toFixed(1) + '% Reserve (' + fmtUsd(sum.reserveTotal) + ')'),
      makeKpiCard('Simulated Reserve', fmtUsd(sum.postReserve), preset.targetEq !== null ? 'At ' + Math.round(preset.targetEq * 100) + '% Target Eq' : 'No trade simulated'),
      makeKpiCard('growth-v4 Passers', sum.g4Count + ' / ' + sum.growthCount, 'Positive-only conviction tilt', 'is-good')
    );

    const vizGrid = document.getElementById('rb-viz-grid');
    if (vizGrid) vizGrid.hidden = false;
    const postEqPct = sum.nav > 0 ? Math.max(0, (1 - sum.postReserve / sum.nav) * 100) : 0;
    renderMixCard(sum.eqPct, postEqPct, sum.nav);
    renderTriggerMeters({ subtitle: 'Simulator (' + preset.label + ')' });
    renderWeightsChart(sum.rows.filter(r => !r.isReserve && r.weightPct !== null).map(r => ({
      ticker: r.symbol,
      curWt: r.weightPct,
      postWt: sum.nav > 0 && r.keepUsd !== null ? (r.keepUsd / sum.nav) * 100 : r.weightPct,
      capPct: 25.0,
      inG4: r.rank !== null,
    })));

    renderOrdersTable(sum.simTrades);

    const resAmt = sum.postReserve >= sum.nav * 0.10 ? sum.postReserve : sum.nav * 0.81;
    const half = resAmt * 0.5;
    const extP = (extraPrices && extraPrices.prices) || {};
    const sgovPx = extP.SGOV && Number(extP.SGOV.price) > 0 ? Number(extP.SGOV.price) : null;
    const gldPx = extP.GLD && Number(extP.GLD.price) > 0 ? Number(extP.GLD.price) : null;
    const sgov50 = sgovPx ? ' (~' + Math.round(half / sgovPx) + ' sh)' : '';
    const gld50 = gldPx ? ' (~' + Math.round(half / gldPx) + ' sh)' : '';
    const sgov100 = sgovPx ? ' (~' + Math.round(resAmt / sgovPx) + ' sh)' : '';
    renderReserveBox('Defensive Reserve Plan (' + fmtUsd(resAmt) + ' — Park Instead of 0% Cash):', [
      'Balanced (50/50 T-Bills + Gold, -26.4% MDD / 1.51 Calmar): ' + fmtUsd(half) + ' SGOV/IB01' + sgov50 + ' + ' + fmtUsd(half) + ' GLD/IGLN' + gld50 + ' ($0 eToro ETF fee)',
      'Ultra-Safe (100% T-Bills, -23.8% MDD / 1.57 Calmar): ' + fmtUsd(resAmt) + ' SGOV or UCITS IB01.L' + sgov100,
    ]);

    const frag = document.createDocumentFragment();
    for (const r of sum.rows) {
      const tr = el('tr');
      const th = el('th', { scope: 'row' });
      th.appendChild(el('a', { href: './ticker.html?t=' + encodeURIComponent(r.symbol) }, r.symbol));
      tr.appendChild(th);

      const tdSleeve = el('td', { 'data-label': 'Sleeve' });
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
        missingNote.textContent = 'Type a USD price above (saved in your browser only) or load rebalancer_brief.json to auto-price: ' + sum.missing.join(', ');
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
      // Tie-breaker: 5y End ($) desc, then CAGR desc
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

  function start() {
    if (!isResearcherMode()) return;
    wireBenchTableSort();

    let cachedDesk = null;
    let cachedExtra = null;
    let currentPayload = null;
    let simPresetId = 'bear';
    const msg = document.getElementById('rb-book-msg');
    const setMsg = text => { if (msg) msg.textContent = text; };

    function renderCurrent() {
      const out = document.getElementById('rb-book-output');
      const clearBtn = document.getElementById('rb-clear-book');
      if (!currentPayload) {
        if (out) out.hidden = true;
        if (clearBtn) clearBtn.hidden = true;
        return;
      }
      if (currentPayload.kind === 'brief') {
        renderFullBrief(currentPayload.data);
      } else {
        renderPortfolioSimulator(
          currentPayload.data,
          cachedDesk,
          cachedExtra,
          simPresetId,
          nextId => { simPresetId = nextId; renderCurrent(); },
          (sym, price) => { saveManualPrice(sym, price); renderCurrent(); }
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
      renderRegime(mood, desk);
      const saved = loadStoredPayload();
      if (saved) {
        currentPayload = saved;
        renderCurrent();
        setMsg(saved.kind === 'brief'
          ? 'Loaded saved Preset B+ brief (' + saved.data.as_of + ' · ' + (saved.data.holdings || []).length + ' holdings).'
          : 'Loaded saved portfolio (' + Object.keys(saved.data.holdings).length + ' positions).');
      }
    });

    const fileInput = document.getElementById('rb-file-input');
    if (fileInput) {
      fileInput.addEventListener('change', event => {
        const file = event.target && event.target.files && event.target.files[0];
        if (!file) return;
        file.text().then(text => {
          currentPayload = saveStoredPayload(text);
          renderCurrent();
          setMsg('Loaded ' + file.name + ' locally (' + currentPayload.kind + ').');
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
          renderCurrent();
          if (pastePanel) pastePanel.hidden = true;
          if (pasteToggle) pasteToggle.setAttribute('aria-expanded', 'false');
          setMsg('Saved pasted ' + currentPayload.kind + ' in browser localStorage.');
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
        renderCurrent();
        setMsg('Cleared browser data.');
      });
    }
  }

  if (typeof window !== 'undefined') {
    window.TLRebalancer = { parseInputJson, parsePortfolioJson, summarizeBookAgainstSnapshot };
  }
  start();
})();
