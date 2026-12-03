/* 자산 탭: 업비트(원화 마켓)와 바이낸스(USDT 마켓)의 종목을 저장하고, 열 때마다 시세를 받아 평가액과 손익을 보여 준다.
   입력한 종목·수량·매수금액은 이 기기의 저장소(localStorage)에만 둔다. 계정 연동이나 주문 기능은 없다. */
(function () {
'use strict';
const $ = id => document.getElementById(id);
const KEY = 'cyclec-assets-v1', PKEY = 'cyclec-prices-v1', MKEY = 'cyclec-markets-v1', TKEY = 'cyclec-tab-v1';
const UPBIT = 'https://api.upbit.com', BINANCE = ['https://api.binance.com', 'https://data-api.binance.vision'];
const EX_NAME = { upbit: '업비트', binance: '바이낸스' }, UNIT = { upbit: '₩', binance: '$' };
const load = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } };
const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* 저장소를 못 쓰면 이번 실행에서만 유지 */ } };

let items = load(KEY, []);                                   // [{ex, market, name, ticker, qty, cost}] cost: 업비트는 원, 바이낸스는 USDT
let prices = load(PKEY, { at: 0, usdt: null, map: {} });     // map['upbit:KRW-BTC'] = {p: 현재가, chg: 전일 대비}
let markets = load(MKEY, null);                              // 검색용 종목 목록 (하루에 한 번 갱신)
let ex = 'upbit', picked = null, confirmDelete = null, busy = false;

/* ── 표시 형식 ─────────────────────────────────── */
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function money(v, unit) {
  const a = Math.abs(v), d = a >= 10000 ? 0 : a >= 100 ? (unit === '$' ? 2 : 0) : a >= 1 ? 2 : a >= 0.01 ? 4 : 8;
  return (v < 0 ? '-' : '') + unit + a.toLocaleString('en-US', { maximumFractionDigits: d });
}
const signed = (v, unit) => (v > 0 ? '+' : '') + money(v, unit);
const pct = v => (v >= 0 ? '+' : '') + (v * 100).toFixed(1) + '%';
const qtyFmt = v => v.toLocaleString('en-US', { maximumFractionDigits: 8 });
const tone = v => v > 0 ? 'up' : v < 0 ? 'down' : '';
const parseNum = s => { const t = String(s).replace(/[,\s₩$원]/g, ''); if (t === '') return null; const v = Number(t); return isFinite(v) ? v : NaN; };
const idOf = it => it.ex + ':' + it.market;

/* ── 네트워크 ─────────────────────────────────── */
async function getJSON(urls) {
  let err = new Error('연결 실패');
  for (const u of urls) {
    try { const r = await fetch(u, { cache: 'no-store' }); if (r.ok) return await r.json(); err = new Error('HTTP ' + r.status); }
    catch (e) { err = e; }
  }
  throw err;
}
async function loadMarkets() {
  if (markets && Date.now() - markets.at < 86400000) return;
  const [u, b] = await Promise.all([
    getJSON([UPBIT + '/v1/market/all?isDetails=false']).catch(() => null),
    getJSON(BINANCE.map(h => h + '/api/v3/ticker/price')).catch(() => null)]);
  const m = { at: Date.now(), upbit: markets ? markets.upbit : [], binance: markets ? markets.binance : [] };
  if (u) m.upbit = u.filter(x => x.market.indexOf('KRW-') === 0).map(x => ({ m: x.market, k: x.korean_name, e: x.english_name }));
  if (b) m.binance = b.filter(x => /USDT$/.test(x.symbol)).map(x => x.symbol);
  if (u || b) { markets = m; save(MKEY, m); }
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
async function refreshPrices() {
  if (busy) return;
  busy = true; $('aRefresh').disabled = true; $('aRefresh').textContent = '받는 중';
  const map = Object.assign({}, prices.map); let usdt = prices.usdt;
  const up = Array.from(new Set(items.filter(i => i.ex === 'upbit').map(i => i.market).concat(['KRW-USDT'])));
  const bn = Array.from(new Set(items.filter(i => i.ex === 'binance').map(i => i.market)));
  const okU = await fetchEach(up, upbitTicker, t => { map['upbit:' + t.market] = { p: t.trade_price, chg: t.signed_change_rate }; if (t.market === 'KRW-USDT') usdt = t.trade_price; });
  const okB = await fetchEach(bn, binanceTicker, t => { map['binance:' + t.symbol] = { p: +t.lastPrice, chg: +t.priceChangePercent / 100 }; });
  const any = Object.keys(map).length > Object.keys(prices.map).length || okU || okB;
  if (okU || okB) { prices = { at: Date.now(), usdt: usdt, map: map }; save(PKEY, prices); }
  const n = $('aNotice');
  n.hidden = okU && okB;
  if (!(okU && okB)) n.textContent = any && prices.at ? '일부 시세를 받지 못해 마지막으로 받은 값을 보여 줍니다.' : '시세를 받지 못했습니다. 연결을 확인하고 새로 고침을 눌러 주세요.';
  busy = false; $('aRefresh').disabled = false; $('aRefresh').textContent = '새로 고침';
  render();
}

/* ── 화면 ─────────────────────────────────────── */
function render() {
  const rate = prices.usdt;
  const rows = items.map(it => {
    const pr = prices.map[idOf(it)], fx = it.ex === 'binance' ? rate : 1;
    const value = pr ? pr.p * it.qty : null;
    return { it: it, pr: pr, value: value, valueK: value != null && fx ? value * fx : null, costK: it.cost != null && fx ? it.cost * fx : null };
  }).sort((a, b) => (b.valueK == null ? -1 : b.valueK) - (a.valueK == null ? -1 : a.valueK));
  let total = 0, known = 0, cost = 0, pnl = 0, pnlBase = 0;
  for (const r of rows) {
    if (r.valueK != null) { total += r.valueK; known++; }
    if (r.costK != null) cost += r.costK;
    if (r.valueK != null && r.costK != null) { pnl += r.valueK - r.costK; pnlBase += r.costK; }
  }
  $('aTotal').textContent = known ? money(total, '₩') : '-';
  $('aCost').textContent = cost ? money(cost, '₩') : '-';
  const pe = $('aPnl'); pe.className = 'num ' + (pnlBase ? tone(pnl) : '');
  pe.textContent = pnlBase ? signed(pnl, '₩') + ' (' + pct(pnl / pnlBase) + ')' : '-';
  $('aRate').textContent = rate ? '바이낸스 종목은 1 USDT = ' + money(rate, '₩') + ' (업비트 테더 가격)으로 환산' : '';
  const t = new Date(prices.at);
  $('aAsof').textContent = !items.length ? '저장된 종목 없음' : prices.at ? (t.getMonth() + 1) + '월 ' + t.getDate() + '일 ' + String(t.getHours()).padStart(2, '0') + ':' + String(t.getMinutes()).padStart(2, '0') + ' 시세' : '시세를 받는 중';
  $('aCount').textContent = items.length ? items.length + '개' : '';
  if (!rows.length) { $('aList').innerHTML = '<div class="empty">첫 종목을 추가해 보세요. 위에서 거래소를 고르고 티커나 이름을 입력하면 됩니다.</div>'; return; }
  $('aList').innerHTML = rows.map(r => {
    const it = r.it, u = UNIT[it.ex], id = idOf(it), bn = it.ex === 'binance';
    const avg = it.cost != null && it.qty ? it.cost / it.qty : null;
    const diff = r.value != null && it.cost != null ? r.value - it.cost : null;
    const won = v => bn && rate && v != null ? '<div class="cap num">' + money(v * rate, '₩') + '</div>' : '';
    return '<div class="hold" data-id="' + esc(id) + '">' +
      '<div class="row"><div><span class="ex ' + it.ex + '">' + EX_NAME[it.ex] + '</span><b>' + esc(it.name) + '</b> <span class="cap">' + esc(it.name === it.ticker ? it.market : it.ticker) + '</span></div>' +
      '<div class="num right"><b>' + (r.pr ? money(r.pr.p, u) : '-') + '</b>' + (r.pr && r.pr.chg != null ? ' <span class="chg ' + tone(r.pr.chg) + '">' + pct(r.pr.chg) + '</span>' : '') + '</div></div>' +
      '<div class="grid2">' +
      '<div><span class="cap">보유 수량</span><div class="num">' + qtyFmt(it.qty) + '</div>' + (total && r.valueK != null ? '<div class="cap num">비중 ' + (r.valueK / total * 100).toFixed(1) + '%</div>' : '') + '</div>' +
      '<div class="right"><span class="cap">평가액</span><div class="num">' + (r.value != null ? money(r.value, u) : '-') + '</div>' + won(r.value) + '</div>' +
      '<div><span class="cap">매수금액</span><div class="num">' + (it.cost != null ? money(it.cost, u) : '미입력') + '</div>' + (avg != null ? '<div class="cap num">평균 ' + money(avg, u) + '</div>' : '') + '</div>' +
      '<div class="right"><span class="cap">손익</span><div class="num ' + (diff != null ? tone(diff) : '') + '">' + (diff != null ? signed(diff, u) : '-') + '</div>' +
      (diff != null && it.cost ? '<div class="cap num ' + tone(diff) + '">' + pct(diff / it.cost) + '</div>' : '') + '</div>' +
      '</div><div class="row end"><button class="link" data-act="edit">수정</button><button class="link" data-act="del">' + (confirmDelete === id ? '삭제 확인' : '삭제') + '</button></div></div>';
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
  } else {
    for (const sym of markets.binance) {
      const t = sym.slice(0, -4), s = t === q ? 0 : t.indexOf(q) === 0 ? 1 : t.indexOf(q) > 0 ? 3 : -1;
      if (s >= 0) out.push({ s: s, ex: ex, market: sym, name: t, ticker: t });
    }
  }
  return out.sort((a, b) => a.s - b.s || a.name.length - b.name.length || a.ticker.length - b.ticker.length || (a.ticker < b.ticker ? -1 : 1)).slice(0, 8);
}
let found = [];
function showSuggest() {
  const q = $('aSearch').value;
  found = search(q);
  $('aSuggest').innerHTML = found.length
    ? found.map((f, i) => '<button class="sug" data-i="' + i + '"><b>' + esc(f.name) + '</b><span class="cap">' + esc(f.market) + '</span></button>').join('')
    : (q.trim() ? '<div class="cap pad">' + (markets ? '맞는 종목이 없습니다. ' + EX_NAME[ex] + '에 상장된 티커인지 확인해 주세요.' : '종목 목록을 받는 중입니다.') + '</div>' : '');
}
function openForm(p, existing) {
  picked = p; ex = p.ex; syncEx();
  $('aSuggest').innerHTML = ''; $('aSearch').value = '';
  const cur = existing || items.find(i => idOf(i) === idOf(p));
  $('aPicked').textContent = EX_NAME[p.ex] + ' · ' + p.name + ' (' + p.market + ')' + (cur ? ' · 저장된 값을 수정합니다' : '');
  $('aCostLabel').textContent = p.ex === 'upbit' ? '매수금액 (원)' : '매수금액 (USDT)';
  $('aCostIn').placeholder = p.ex === 'upbit' ? '35,000,000' : '25,000';
  $('aQty').value = cur ? String(cur.qty) : ''; $('aCostIn').value = cur && cur.cost != null ? String(cur.cost) : '';
  $('aErr').hidden = true; $('aForm').hidden = false; $('aQty').focus();
}
function closeForm() { picked = null; $('aForm').hidden = true; $('aErr').hidden = true; }
function fail(msg) { $('aErr').textContent = msg; $('aErr').hidden = false; }
function saveForm() {
  if (!picked) return;
  const qty = parseNum($('aQty').value), cost = parseNum($('aCostIn').value);
  if (qty == null) return fail('보유 수량을 입력해 주세요.');
  if (isNaN(qty) || qty <= 0) return fail('보유 수량은 0보다 큰 숫자로 입력해 주세요.');
  if (cost != null && (isNaN(cost) || cost < 0)) return fail('매수금액은 숫자로 입력해 주세요. 비워 두면 손익을 계산하지 않습니다.');
  const next = { ex: picked.ex, market: picked.market, name: picked.name, ticker: picked.ticker, qty: qty, cost: cost };
  const at = items.findIndex(i => idOf(i) === idOf(next));
  if (at >= 0) items[at] = next; else items.push(next);
  save(KEY, items); closeForm(); render(); refreshPrices();
}
function syncEx() { for (const b of $('aEx').children) b.setAttribute('aria-pressed', b.dataset.ex === ex ? 'true' : 'false'); $('aSearch').placeholder = ex === 'upbit' ? 'BTC, 비트코인' : 'BTC, ETH'; }

$('aEx').addEventListener('click', e => { const v = e.target.dataset && e.target.dataset.ex; if (!v) return; ex = v; syncEx(); closeForm(); showSuggest(); });
$('aSearch').addEventListener('focus', () => { loadMarkets().then(showSuggest); });
$('aSearch').addEventListener('input', () => { $('aErr').hidden = true; if (!markets) loadMarkets().then(showSuggest); showSuggest(); });
$('aSuggest').addEventListener('click', e => { const b = e.target.closest('.sug'); if (b) openForm(found[Number(b.dataset.i)]); });
$('aSave').addEventListener('click', saveForm);
$('aCancel').addEventListener('click', closeForm);
for (const id of ['aQty', 'aCostIn']) $(id).addEventListener('input', () => { $('aErr').hidden = true; });
$('aList').addEventListener('click', e => {
  const act = e.target.dataset && e.target.dataset.act, box = e.target.closest('.hold'); if (!act || !box) return;
  const it = items.find(i => idOf(i) === box.dataset.id); if (!it) return;
  if (act === 'edit') { confirmDelete = null; openForm({ ex: it.ex, market: it.market, name: it.name, ticker: it.ticker }, it); $('aForm').scrollIntoView({ block: 'center' }); render(); }
  else if (confirmDelete === box.dataset.id) { items = items.filter(i => i !== it); confirmDelete = null; save(KEY, items); render(); }
  else { confirmDelete = box.dataset.id; render(); }
});
$('aRefresh').addEventListener('click', refreshPrices);

/* ── 탭 전환 ───────────────────────────────────── */
function showTab(name) {
  $('tabSignal').hidden = name !== 'signal'; $('tabAssets').hidden = name !== 'assets';
  for (const b of document.querySelectorAll('.tabbar button')) b.setAttribute('aria-pressed', b.dataset.tab === name ? 'true' : 'false');
  save(TKEY, name); window.scrollTo(0, 0);
  if (name === 'assets') { render(); if (Date.now() - prices.at > 30000) refreshPrices(); }
}
document.querySelector('.tabbar').addEventListener('click', e => { const b = e.target.closest('button'); if (b) showTab(b.dataset.tab); });
document.addEventListener('visibilitychange', () => { if (!document.hidden && !$('tabAssets').hidden && Date.now() - prices.at > 30000) refreshPrices(); });
syncEx();
showTab(load(TKEY, 'signal') === 'assets' ? 'assets' : 'signal');
})();
