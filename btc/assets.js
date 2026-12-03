/* 자산 탭: 업비트(원화 마켓), 바이낸스 현물(USDT 마켓), 바이낸스 COIN-M 선물의 종목을 저장하고
   열 때마다 시세를 받아 평가액과 손익을 달러 기준으로 정리한다.
   입력한 내용은 이 기기의 저장소(localStorage)에만 둔다. 계정 연동이나 주문 기능은 없다.

   환산     : 1 USDT = 1달러로 본다. 원화는 업비트의 테더(KRW-USDT) 가격으로 나눠 달러로 바꾼다.
   COIN-M   : 코인으로 정산하는 선물. 손익(코인) = 방향 × 계약 수 × 계약 단위(달러) × (1/진입가 − 1/현재가)
              합계에는 이 '추가로 벌거나 잃은 코인'을 현재가로 환산한 금액만 넣는다.
              증거금으로 들고 있는 코인 자체는 현물 종목으로 따로 추가한다 (그래야 가격 변동분이 두 번 잡히지 않는다).
              현재가는 바이낸스의 시장 평균가(mark price)를 쓴다. */
(function () {
'use strict';
const $ = id => document.getElementById(id);
const KEY = 'cyclec-assets-v1', PKEY = 'cyclec-prices-v1', MKEY = 'cyclec-markets-v2', TKEY = 'cyclec-tab-v1', BKEY = 'cyclec-base-v1';
const UPBIT = 'https://api.upbit.com', BINANCE = ['https://api.binance.com', 'https://data-api.binance.vision'], DAPI = 'https://dapi.binance.com';
const EX_NAME = { upbit: '업비트', binance: '바이낸스', coinm: 'COIN-M' }, UNIT = { upbit: '₩', binance: '$', coinm: '$' };
const load = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } };
const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* 저장소를 못 쓰면 이번 실행에서만 유지 */ } };

let items = load(KEY, []);       // 현물: {uid, ex, market, name, ticker, qty, cost}  COIN-M: {uid, ex:'coinm', market, name, ticker, side, qty(계약 수), entry, size}
                                 // 현물은 종목마다 하나, COIN-M은 같은 계약에 포지션을 여러 개 둘 수 있다 (uid로 구분)
let prices = load(PKEY, { at: 0, usdt: null, map: {} });     // map['upbit:KRW-BTC'] = {p: 현재가, chg: 전일 대비}
let markets = load(MKEY, null);                              // 검색용 종목 목록 (하루에 한 번 갱신)
let base = load(BKEY, 'USD') === 'KRW' ? 'KRW' : 'USD';      // 합계를 보여 줄 통화
let ex = 'upbit', picked = null, editing = null, side = 1, confirmDelete = null, busy = false;   // editing: 수정 중인 종목 (없으면 새로 추가)

/* ── 표시 형식 ─────────────────────────────────── */
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function money(v, unit) {
  const a = Math.abs(v), d = a >= 10000 ? 0 : a >= 100 ? (unit === '$' ? 2 : 0) : a >= 1 ? 2 : a >= 0.01 ? 4 : 8;
  return (v < 0 ? '-' : '') + unit + a.toLocaleString('en-US', { minimumFractionDigits: unit === '$' && d === 2 ? 2 : 0, maximumFractionDigits: d });
}
const signed = (v, unit) => (v > 0 ? '+' : '') + money(v, unit);
const pct = v => (v >= 0 ? '+' : '') + (v * 100).toFixed(1) + '%';
const qtyFmt = v => v.toLocaleString('en-US', { maximumFractionDigits: 8 });
const coinFmt = (v, t) => (v > 0 ? '+' : '') + v.toLocaleString('en-US', { maximumFractionDigits: Math.abs(v) >= 100 ? 2 : 6 }) + ' ' + t;
const tone = v => v > 0 ? 'up' : v < 0 ? 'down' : '';
const parseNum = s => { const t = String(s).replace(/[,\s₩$원]/g, ''); if (t === '') return null; const v = Number(t); return isFinite(v) ? v : NaN; };
const idOf = it => it.ex + ':' + it.market;                  // 시세를 찾는 열쇠. 같은 계약의 포지션 여러 개가 함께 쓴다
const newUid = () => 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
if (items.some(i => !i.uid)) { for (const i of items) if (!i.uid) i.uid = newUid(); save(KEY, items); }   // 예전에 저장한 종목에 고유 번호를 붙인다
const baseUnit = () => base === 'USD' ? '$' : '₩';
const toBase = usd => usd == null ? null : base === 'USD' ? usd : (prices.usdt ? usd * prices.usdt : null);

/* ── 계산 (달러 기준) ──────────────────────────── */
function evaluate(it) {
  const pr = prices.map[idOf(it)], rate = prices.usdt, r = { it: it, pr: pr, valueUSD: null, costUSD: null, pnlUSD: null };
  if (it.ex === 'coinm') {
    r.notional = it.qty * it.size;
    if (pr) {
      r.pnlCoin = it.side * it.qty * it.size * (1 / it.entry - 1 / pr.p);   // 선물로 추가로 벌거나 잃은 코인
      r.valueUSD = r.pnlCoin * pr.p;                                        // 그 코인을 지금 가격으로 환산
      r.pnlUSD = r.valueUSD;
    }
  } else {
    const fx = it.ex === 'upbit' ? (rate ? 1 / rate : null) : 1;
    r.value = pr ? pr.p * it.qty : null;                       // 그 시장의 통화 (원 또는 USDT)
    r.valueUSD = r.value != null && fx ? r.value * fx : null;
    r.costUSD = it.cost != null && fx ? it.cost * fx : null;
    r.pnlUSD = r.valueUSD != null && r.costUSD != null ? r.valueUSD - r.costUSD : null;
  }
  return r;
}

/* ── 네트워크 ─────────────────────────────────── */
async function getJSON(urls) {
  let err = new Error('연결 실패');
  for (const u of urls) {
    try { const r = await fetch(u, { cache: 'no-store' }); if (r.ok) return await r.json(); err = new Error('HTTP ' + r.status); }
    catch (e) { err = e; }
  }
  throw err;
}
function contractName(s) {
  if (s.contractType === 'PERPETUAL') return s.pair + ' 무기한';
  const d = new Date(s.deliveryDate);
  return s.pair + ' ' + (d.getUTCMonth() + 1) + '월 ' + d.getUTCDate() + '일 만기';
}
async function loadMarkets() {
  if (markets && Date.now() - markets.at < 86400000) return;
  const [u, b, c] = await Promise.all([
    getJSON([UPBIT + '/v1/market/all?isDetails=false']).catch(() => null),
    getJSON(BINANCE.map(h => h + '/api/v3/ticker/price')).catch(() => null),
    getJSON([DAPI + '/dapi/v1/exchangeInfo']).catch(() => null)]);
  const m = { at: Date.now(), upbit: markets ? markets.upbit : [], binance: markets ? markets.binance : [], coinm: markets ? markets.coinm : [] };
  if (u) m.upbit = u.filter(x => x.market.indexOf('KRW-') === 0).map(x => ({ m: x.market, k: x.korean_name, e: x.english_name }));
  if (b) m.binance = b.filter(x => /USDT$/.test(x.symbol)).map(x => x.symbol);
  if (c) m.coinm = c.symbols.filter(s => s.contractStatus === 'TRADING').map(s => ({ m: s.symbol, b: s.baseAsset, n: contractName(s), size: s.contractSize, perp: s.contractType === 'PERPETUAL' }));
  if (u || b || c) { markets = m; save(MKEY, m); }
}
const upbitTicker = list => getJSON([UPBIT + '/v1/ticker?markets=' + list.join(',')]);
const binanceTicker = list => getJSON(BINANCE.map(h => h + '/api/v3/ticker/24hr?symbols=' + encodeURIComponent(JSON.stringify(list))));
/* 묶어서 받다가 실패하면(상장 폐지된 종목이 섞인 경우 등) 하나씩 받아 되는 것만 반영한다 */
async function fetchEach(list, fn, apply) {
  if (!list.length) return true;
  try { (await fn(list)).forEach(apply); return true; }
  catch (e) {
    if (list.length === 1) return false;
    let ok = true;
    for (const one of list) { try { (await fn([one])).forEach(apply); } catch (e2) { ok = false; } }
    return ok;
  }
}
async function fetchCoinM(want, map) {
  if (!want.length) return true;
  try {
    const [mark, day] = await Promise.all([getJSON([DAPI + '/dapi/v1/premiumIndex']), getJSON([DAPI + '/dapi/v1/ticker/24hr']).catch(() => [])]);
    const chg = {}; for (const t of day) chg[t.symbol] = +t.priceChangePercent / 100;
    for (const t of mark) if (want.indexOf(t.symbol) >= 0) map['coinm:' + t.symbol] = { p: +t.markPrice, chg: chg[t.symbol] != null ? chg[t.symbol] : null };
    return true;
  } catch (e) { return false; }
}
async function refreshPrices() {
  if (busy) return;
  busy = true; $('aRefresh').disabled = true; $('aRefresh').textContent = '받는 중';
  const map = Object.assign({}, prices.map); let usdt = prices.usdt;
  const of = v => Array.from(new Set(items.filter(i => i.ex === v).map(i => i.market)));
  const okU = await fetchEach(of('upbit').concat(of('upbit').indexOf('KRW-USDT') < 0 ? ['KRW-USDT'] : []), upbitTicker,
    t => { map['upbit:' + t.market] = { p: t.trade_price, chg: t.signed_change_rate }; if (t.market === 'KRW-USDT') usdt = t.trade_price; });
  const okB = await fetchEach(of('binance'), binanceTicker, t => { map['binance:' + t.symbol] = { p: +t.lastPrice, chg: +t.priceChangePercent / 100 }; });
  const okC = await fetchCoinM(of('coinm'), map);
  if (okU || okB || okC) { prices = { at: Date.now(), usdt: usdt, map: map }; save(PKEY, prices); }
  const allOk = okU && okB && okC, n = $('aNotice');
  n.hidden = allOk;
  if (!allOk) n.textContent = prices.at ? '일부 시세를 받지 못해 마지막으로 받은 값을 보여 줍니다.' : '시세를 받지 못했습니다. 연결을 확인하고 새로 고침을 눌러 주세요.';
  busy = false; $('aRefresh').disabled = false; $('aRefresh').textContent = '새로 고침';
  render();
}

/* ── 화면 ─────────────────────────────────────── */
function render() {
  const rate = prices.usdt, bu = baseUnit();
  const rows = items.map(evaluate).sort((a, b) => (b.valueUSD == null ? -Infinity : b.valueUSD) - (a.valueUSD == null ? -Infinity : a.valueUSD));
  let total = 0, known = 0, cost = 0, pnl = 0, pnlBase = 0; const byEx = {}, byCoin = {};
  for (const r of rows) {
    if (r.it.ex === 'coinm') {                                   // 같은 코인의 선물 포지션을 묶어 합계를 낸다
      const s = byCoin[r.it.ticker] || (byCoin[r.it.ticker] = { n: 0, coin: 0, usd: 0, missing: false });
      s.n++; if (r.pnlCoin != null) { s.coin += r.pnlCoin; s.usd += r.pnlUSD; } else s.missing = true;
    }
    if (r.valueUSD != null) { total += r.valueUSD; known++; byEx[r.it.ex] = (byEx[r.it.ex] || 0) + r.valueUSD; }
    if (r.costUSD != null) cost += r.costUSD;
    if (r.pnlUSD != null) { pnl += r.pnlUSD; if (r.costUSD) pnlBase += r.costUSD; }      // 선물 손익은 원금 없이 손익에만 더한다
  }
  const show = usd => { const v = toBase(usd); return v == null ? '-' : money(v, bu); };
  $('aTotal').textContent = known ? show(total) : '-';
  $('aCost').textContent = cost ? show(cost) : '-';
  const pe = $('aPnl'), hasPnl = rows.some(r => r.pnlUSD != null);
  pe.className = 'num ' + (hasPnl ? tone(pnl) : '');
  pe.textContent = hasPnl && toBase(pnl) != null ? signed(toBase(pnl), bu) + (pnlBase ? ' (' + pct(pnl / pnlBase) + ')' : '') : '-';
  for (const b of $('aBase').children) b.setAttribute('aria-pressed', b.dataset.base === base ? 'true' : 'false');
  $('aBreak').innerHTML = Object.keys(byEx).length > 1 ? ['upbit', 'binance', 'coinm'].filter(k => byEx[k] != null).map(k =>
    '<div class="ref two"><span class="sub"><span class="ex ' + k + '">' + EX_NAME[k] + '</span>' + (k === 'coinm' ? '선물 손익' : total > 0 ? (byEx[k] / total * 100).toFixed(1) + '%' : '') + '</span><span class="num">' + show(byEx[k]) + '</span></div>').join('') : '';
  $('aBreak').innerHTML += Object.keys(byCoin).filter(t => byCoin[t].n > 1).map(t => {            // 포지션이 둘 이상인 코인만
    const s = byCoin[t], usd = toBase(s.usd);
    return '<div class="ref two"><span class="sub"><span class="ex coinm">COIN-M</span>' + esc(t) + ' 포지션 ' + s.n + '개 합계</span><div class="num right ' + tone(s.coin) + '">' +
      (s.missing ? '-' : coinFmt(s.coin, esc(t)) + (usd != null ? '<div class="cap num ' + tone(s.coin) + '">' + signed(usd, bu) + '</div>' : '')) + '</div></div>';
  }).join('');
  $('aRate').textContent = rate ? '1 USDT = 1달러로 계산 · 원화는 1 USDT = ' + money(rate, '₩') + ' (업비트)로 환산' : '';
  const t = new Date(prices.at);
  $('aAsof').textContent = !items.length ? '저장된 종목 없음' : prices.at ? (t.getMonth() + 1) + '월 ' + t.getDate() + '일 ' + String(t.getHours()).padStart(2, '0') + ':' + String(t.getMinutes()).padStart(2, '0') + ' 시세' : '시세를 받는 중';
  $('aCount').textContent = items.length ? items.length + '개' : '';
  if (!rows.length) { $('aList').innerHTML = '<div class="empty">첫 종목을 추가해 보세요. 위에서 거래소를 고르고 티커나 이름을 입력하면 됩니다.</div>'; return; }
  const cell = (label, main, subs, cls, right) => '<div' + (right ? ' class="right"' : '') + '><span class="cap">' + label + '</span><div class="num ' + (cls || '') + '">' + main + '</div>' +
    (subs || []).filter(Boolean).map(s => '<div class="cap num ' + (cls || '') + '">' + s + '</div>').join('') + '</div>';
  $('aList').innerHTML = rows.map(r => {
    const it = r.it, u = UNIT[it.ex], id = it.uid, weight = total > 0 && r.valueUSD != null && it.ex !== 'coinm' ? '비중 ' + (r.valueUSD / total * 100).toFixed(1) + '%' : null;
    const native = (v, unit) => v != null && unit !== bu ? money(v, unit) : null;       // 합계 통화와 다를 때만 원래 통화를 덧붙인다
    let head, grid;
    if (it.ex === 'coinm') {
      head = '<span class="ex coinm">COIN-M</span><b>' + esc(it.name) + '</b> <span class="side ' + (it.side > 0 ? 'up' : 'down') + '">' + (it.side > 0 ? '롱' : '숏') + '</span>';
      const tn = r.pnlCoin != null ? tone(r.pnlCoin) : '';
      grid = cell('계약 수', qtyFmt(it.qty), ['명목 ' + money(r.notional, '$')]) +
        cell('평균 진입가', money(it.entry, '$'), [], '', true) +
        cell('손익 (' + esc(it.ticker) + ')', r.pnlCoin != null ? coinFmt(r.pnlCoin, esc(it.ticker)) : '-', [], tn) +
        cell(base === 'USD' ? '달러 환산' : '원화 환산', r.pnlUSD != null && toBase(r.pnlUSD) != null ? signed(toBase(r.pnlUSD), bu) : '-', [], tn, true);
    } else {
      head = '<span class="ex ' + it.ex + '">' + EX_NAME[it.ex] + '</span><b>' + esc(it.name) + '</b> <span class="cap">' + esc(it.name === it.ticker ? it.market : it.ticker) + '</span>';
      const avg = it.cost != null && it.qty ? it.cost / it.qty : null;
      grid = cell('보유 수량', qtyFmt(it.qty), [weight]) +
        cell('평가액', show(r.valueUSD), [native(r.value, u)], '', true) +
        cell('매수금액', it.cost != null ? show(r.costUSD) : '미입력', [native(it.cost, u), avg != null ? '평균 ' + money(avg, u) : null]) +
        cell('손익', r.pnlUSD != null ? signed(toBase(r.pnlUSD), bu) : '-', [r.pnlUSD != null && r.costUSD ? pct(r.pnlUSD / r.costUSD) : null], r.pnlUSD != null ? tone(r.pnlUSD) : '', true);
    }
    return '<div class="hold" data-id="' + esc(id) + '"><div class="row"><div>' + head + '</div>' +
      '<div class="num right"><b>' + (r.pr ? money(r.pr.p, u) : '-') + '</b>' + (r.pr && r.pr.chg != null ? ' <span class="chg ' + tone(r.pr.chg) + '">' + pct(r.pr.chg) + '</span>' : '') + '</div></div>' +
      '<div class="grid2">' + grid + '</div><div class="row end"><button class="link" data-act="edit">수정</button><button class="link" data-act="del">' + (confirmDelete === id ? '삭제 확인' : '삭제') + '</button></div></div>';
  }).join('');
}

/* ── 종목 검색과 입력 ─────────────────────────── */
function search(q) {
  q = q.trim().toUpperCase();
  if (!q || !markets) return [];
  const out = [];
  if (ex === 'upbit') {
    for (const x of markets.upbit) {
      const t = x.m.slice(4), kn = x.k.toUpperCase(), en = x.e.toUpperCase();
      const s = (t === q || kn === q || en === q) ? 0 : t.indexOf(q) === 0 ? 1 : (kn.indexOf(q) === 0 || en.indexOf(q) === 0) ? 2
        : (kn.indexOf(q) > 0 || en.indexOf(q) > 0 || t.indexOf(q) > 0) ? 3 : -1;
      if (s >= 0) out.push({ s: s, ex: ex, market: x.m, name: x.k, ticker: t });
    }
  } else if (ex === 'binance') {
    for (const sym of markets.binance) {
      const t = sym.slice(0, -4), s = t === q ? 0 : t.indexOf(q) === 0 ? 1 : t.indexOf(q) > 0 ? 3 : -1;
      if (s >= 0) out.push({ s: s, ex: ex, market: sym, name: t, ticker: t });
    }
  } else {
    for (const x of markets.coinm || []) {
      const s = x.b === q ? (x.perp ? 0 : 1) : x.b.indexOf(q) === 0 ? 2 : x.m.indexOf(q) >= 0 ? 3 : -1;
      if (s >= 0) out.push({ s: s, ex: ex, market: x.m, name: x.n, ticker: x.b, size: x.size });
    }
  }
  return out.sort((a, b) => a.s - b.s || a.name.length - b.name.length || a.ticker.length - b.ticker.length || (a.market < b.market ? -1 : 1)).slice(0, 8);
}
let found = [];
function showSuggest() {
  const q = $('aSearch').value;
  found = search(q);
  $('aSuggest').innerHTML = found.length
    ? found.map((f, i) => '<button class="sug" data-i="' + i + '"><b>' + esc(f.name) + '</b><span class="cap">' + esc(f.market) + '</span></button>').join('')
    : (q.trim() ? '<div class="cap pad">' + (markets ? '맞는 종목이 없습니다. ' + EX_NAME[ex] + '에 있는 티커인지 확인해 주세요.' : '종목 목록을 받는 중입니다.') + '</div>' : '');
}
function syncSide() { for (const b of $('aSide').children) b.setAttribute('aria-pressed', Number(b.dataset.side) === side ? 'true' : 'false'); }
function openForm(p, existing) {
  picked = p; ex = p.ex; syncEx();
  $('aSuggest').innerHTML = ''; $('aSearch').value = '';
  const cm = p.ex === 'coinm', same = items.filter(i => idOf(i) === idOf(p));
  const cur = existing || (cm ? null : same[0]);               // 현물은 저장된 종목을 고치고, COIN-M은 고를 때마다 새 포지션을 만든다
  editing = cur || null;
  $('aPicked').textContent = EX_NAME[p.ex] + ' · ' + p.name + ' (' + p.market + ')' + (cm ? ' · 1계약 = ' + p.size + '달러' : '') +
    (cur ? ' · 저장된 값을 수정합니다' : same.length ? ' · 새 포지션으로 추가합니다 (같은 계약 ' + same.length + '개 저장됨)' : '');
  $('aSideRow').hidden = !cm;
  $('aQtyLabel').textContent = cm ? '계약 수' : '보유 수량'; $('aQty').placeholder = cm ? '600' : '0.5';
  $('aCostLabel').textContent = cm ? '평균 진입가 (달러)' : p.ex === 'upbit' ? '매수금액 (원)' : '매수금액 (USDT)';
  $('aCostIn').placeholder = cm ? '60,000' : p.ex === 'upbit' ? '35,000,000' : '25,000';
  side = cur && cur.side ? cur.side : 1; syncSide();
  $('aQty').value = cur ? String(cur.qty) : '';
  $('aCostIn').value = cur ? (cm ? String(cur.entry) : cur.cost != null ? String(cur.cost) : '') : '';
  $('aErr').hidden = true; $('aForm').hidden = false; $('aQty').focus();
}
function closeForm() { picked = null; editing = null; $('aForm').hidden = true; $('aErr').hidden = true; }
function fail(msg) { $('aErr').textContent = msg; $('aErr').hidden = false; }
function saveForm() {
  if (!picked) return;
  const qty = parseNum($('aQty').value), second = parseNum($('aCostIn').value), cm = picked.ex === 'coinm';
  let next;
  if (cm) {
    if (qty == null) return fail('계약 수를 입력해 주세요.');
    if (isNaN(qty) || qty <= 0) return fail('계약 수는 0보다 큰 숫자로 입력해 주세요.');
    if (second == null) return fail('평균 진입가를 입력해 주세요.');
    if (isNaN(second) || second <= 0) return fail('평균 진입가는 0보다 큰 숫자로 입력해 주세요.');
    next = { ex: 'coinm', market: picked.market, name: picked.name, ticker: picked.ticker, side: side, qty: qty, entry: second, size: picked.size };
  } else {
    if (qty == null) return fail('보유 수량을 입력해 주세요.');
    if (isNaN(qty) || qty <= 0) return fail('보유 수량은 0보다 큰 숫자로 입력해 주세요.');
    if (second != null && (isNaN(second) || second < 0)) return fail('매수금액은 숫자로 입력해 주세요. 비워 두면 손익을 계산하지 않습니다.');
    next = { ex: picked.ex, market: picked.market, name: picked.name, ticker: picked.ticker, qty: qty, cost: second };
  }
  const at = editing ? items.indexOf(editing) : -1;
  if (at >= 0) { next.uid = editing.uid; items[at] = next; } else { next.uid = newUid(); items.push(next); }
  save(KEY, items); closeForm(); render(); refreshPrices();
}
function syncEx() {
  for (const b of $('aEx').children) b.setAttribute('aria-pressed', b.dataset.ex === ex ? 'true' : 'false');
  $('aSearch').placeholder = ex === 'upbit' ? 'BTC, 비트코인' : ex === 'binance' ? 'BTC, ETH' : 'BTC, ETH (선물)';
}

$('aEx').addEventListener('click', e => { const v = e.target.dataset && e.target.dataset.ex; if (!v) return; ex = v; syncEx(); closeForm(); showSuggest(); });
$('aSide').addEventListener('click', e => { const v = e.target.dataset && e.target.dataset.side; if (!v) return; side = Number(v); syncSide(); });
$('aBase').addEventListener('click', e => { const v = e.target.dataset && e.target.dataset.base; if (!v) return; base = v; save(BKEY, base); render(); });
$('aSearch').addEventListener('focus', () => { loadMarkets().then(showSuggest); });
$('aSearch').addEventListener('input', () => { $('aErr').hidden = true; if (!markets) loadMarkets().then(showSuggest); showSuggest(); });
$('aSuggest').addEventListener('click', e => { const b = e.target.closest('.sug'); if (b) openForm(found[Number(b.dataset.i)]); });
$('aSave').addEventListener('click', saveForm);
$('aCancel').addEventListener('click', closeForm);
for (const id of ['aQty', 'aCostIn']) $(id).addEventListener('input', () => { $('aErr').hidden = true; });
$('aList').addEventListener('click', e => {
  const act = e.target.dataset && e.target.dataset.act, box = e.target.closest('.hold'); if (!act || !box) return;
  const it = items.find(i => i.uid === box.dataset.id); if (!it) return;
  if (act === 'edit') { confirmDelete = null; openForm({ ex: it.ex, market: it.market, name: it.name, ticker: it.ticker, size: it.size }, it); $('aForm').scrollIntoView({ block: 'center' }); render(); }
  else if (confirmDelete === box.dataset.id) { items = items.filter(i => i !== it); confirmDelete = null; save(KEY, items); render(); }
  else { confirmDelete = box.dataset.id; render(); }
});
$('aRefresh').addEventListener('click', refreshPrices);

/* ── 탭 전환 ───────────────────────────────────── */
const TABS = { signal: 'tabSignal', assets: 'tabAssets', news: 'tabNews' };
function showTab(name) {
  if (!TABS[name]) name = 'signal';
  for (const k in TABS) { const el = $(TABS[k]); if (el) el.hidden = k !== name; }
  for (const b of document.querySelectorAll('.tabbar button')) b.setAttribute('aria-pressed', b.dataset.tab === name ? 'true' : 'false');
  save(TKEY, name); window.scrollTo(0, 0);
  if (name === 'assets') { render(); if (Date.now() - prices.at > 30000) refreshPrices(); }
  document.dispatchEvent(new CustomEvent('tabshow', { detail: name }));   // 뉴스 탭(news.js)이 듣는다
}
document.querySelector('.tabbar').addEventListener('click', e => { const b = e.target.closest('button'); if (b) showTab(b.dataset.tab); });
document.addEventListener('visibilitychange', () => { if (!document.hidden && !$('tabAssets').hidden && Date.now() - prices.at > 30000) refreshPrices(); });
syncEx();
showTab(load(TKEY, 'signal'));
})();
