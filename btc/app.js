/* BTC 사이클 C 앱: 바이낸스 공개 API에서 일봉을 받아 model.js로 계산하고 화면에 그린다. 주문 기능은 없다. */
(function () {
'use strict';
const CM = window.CycleModel, DAY = CM.DAY, START = Date.UTC(2020, 0, 1);
const HOSTS = ['https://api.binance.com', 'https://data-api.binance.vision'];   // 첫 주소가 안 되면 다음 주소로
const CACHE_KEY = 'cyclec-bars-v1';
const FONT = 'system-ui,"Malgun Gothic",sans-serif';
const $ = id => document.getElementById(id);
let R = null, live = null, N = 0, M = 0, lastFetch = 0;

const dateOf = i => new Date(R.day0 + i * DAY);
const p2 = n => String(n).padStart(2, '0');
const ymd = i => { const d = dateOf(i); return d.getUTCFullYear() + '-' + p2(d.getUTCMonth() + 1) + '-' + p2(d.getUTCDate()); };
const mdK = i => { const d = dateOf(i); return (d.getUTCMonth() + 1) + '월 ' + d.getUTCDate() + '일'; };
const ymdK = i => { const d = dateOf(i); return d.getUTCFullYear() + '년 ' + (d.getUTCMonth() + 1) + '월 ' + d.getUTCDate() + '일'; };
const md = i => { const d = dateOf(i); return (d.getUTCMonth() + 1) + '/' + d.getUTCDate(); };
const usd = v => '$' + Math.round(v).toLocaleString('en-US');
const pct = v => (v >= 0 ? '+' : '') + (v * 100).toFixed(1) + '%';

/* ── 데이터 ───────────────────────────────────── */
async function getJSON(path) {
  let err = new Error('연결 실패');
  for (const h of HOSTS) {
    try { const r = await fetch(h + path, { cache: 'no-store' }); if (r.ok) return await r.json(); err = new Error('HTTP ' + r.status); }
    catch (e) { err = e; }
  }
  throw err;
}
function readCache() {
  try {
    const c = JSON.parse(localStorage.getItem(CACHE_KEY));
    if (c && c.t0 === START && Array.isArray(c.o) && c.o.length === c.c.length && c.c.length > 60)
      return c.c.map((x, i) => ({ t: START + i * DAY, o: c.o[i], c: x }));
  } catch (e) { /* 저장소를 못 쓰는 환경이면 매번 새로 받는다 */ }
  return [];
}
function writeCache(bars) {
  try { localStorage.setItem(CACHE_KEY, JSON.stringify({ t0: START, o: bars.map(b => b.o), c: bars.map(b => b.c) })); } catch (e) { /* 무시 */ }
}
async function loadBars() {
  const bars = readCache();                                    // 마감된 봉은 바뀌지 않으므로 새 봉만 받는다
  const now = (await getJSON('/api/v3/time')).serverTime;
  let cursor = bars.length ? bars[bars.length - 1].t + DAY : START, liveBar = null;
  for (let guard = 0; guard < 12; guard++) {
    const rows = await getJSON('/api/v3/klines?symbol=BTCUSDT&interval=1d&startTime=' + cursor + '&limit=1000');
    if (!rows.length) break;
    for (const r of rows) { const bar = { t: r[0], o: +r[1], c: +r[4] }; if (r[6] < now) bars.push(bar); else liveBar = bar; }
    if (rows.length < 1000) break;
    cursor = rows[rows.length - 1][0] + DAY;
  }
  writeCache(bars);
  return { bars, liveBar };
}
function notice(text) { $('notice').textContent = text; $('notice').hidden = !text; }
async function refresh() {
  $('refreshBtn').disabled = true; $('refreshBtn').textContent = '받는 중';
  try {
    const got = await loadBars();
    R = CM.compute(got.bars, got.liveBar); live = got.liveBar ? got.liveBar.c : null; lastFetch = Date.now(); notice('');
  } catch (e) {
    const bars = readCache();
    if (bars.length > 60) { R = CM.compute(bars, null); live = null; notice('연결할 수 없어 저장된 데이터를 보여 줍니다.'); }
    else notice('데이터를 받지 못했습니다. 연결을 확인하고 새로 고침을 눌러 주세요.');
  }
  $('refreshBtn').disabled = false; $('refreshBtn').textContent = '새로 고침';
  if (R) { N = R.n; M = R.total; MINI = -14; MAXI = M - 1 + 8; if (firstDraw) { v0 = MINI; v1 = MAXI; firstDraw = false; } clampView(); render(); }
}

/* ── 위쪽 요약 ─────────────────────────────────── */
function render() {
  const price = live != null ? live : R.close[N - 1], thr = R.thr[N], mode = R.phaseNow, holding = R.holdNext;
  const nv = CM.LOOKBACKS.length, votes = R.votes[N - 1], nextClose = mdK(N + 1) + ' 09:00';
  const t = new Date();
  $('asof').textContent = '마지막 마감 ' + mdK(N) + ' 09:00' + (live != null ? ' · ' + p2(t.getHours()) + ':' + p2(t.getMinutes()) + ' 갱신' : '');
  $('price').textContent = usd(price);
  const st = $('state'); st.classList.toggle('ok', holding);
  const showThr = (label, note) => {
    $('heroLabel').textContent = label; $('hero').textContent = usd(thr); $('hero').classList.remove('small'); $('heroNote').textContent = note;
    $('gapLabel').textContent = price > thr ? '기준가보다 위' : '기준가까지'; $('gap').textContent = pct(price > thr ? price / thr - 1 : thr / price - 1);
  };
  const showHold = note => {
    $('heroLabel').textContent = '지금 할 일'; $('hero').textContent = '보유 유지'; $('hero').classList.add('small'); $('heroNote').textContent = note;
    $('gapLabel').textContent = '찬성'; $('gap').textContent = votes + '/' + nv + '표';
  };
  if (mode === CM.BEAR) {
    st.textContent = (holding ? '보유 중' : '현금') + ' · 하락장 추세추종';
    if (holding) showThr('매도 기준가', '다음 마감(' + nextClose + ') 종가가 이 값 이하이면 매도');
    else showThr('매수 기준가', '다음 마감(' + nextClose + ') 종가가 이 값을 넘으면 매수 (깨지면 다시 매도)');
  } else if (mode === CM.BULL) {
    st.textContent = '보유 중 · 상승장';
    showHold(R.nextChange ? ymdK(R.nextChange.i) + '부터 하락장 규칙으로 바뀝니다' : '다음 달력 전환까지 매매 없음');
  } else if (R.locked) {
    st.textContent = '보유 중 · 회복기';
    showHold('다음 반감기 뒤 18개월까지 매매 없음');
  } else {
    st.textContent = '현금 대기 · 찬성 ' + votes + '/' + nv + '표';
    showThr('매수 기준가', '다음 마감(' + nextClose + ') 종가가 이 값을 넘으면 매수 신호');
  }
  const pd = R.pending, bn = $('banner');
  bn.hidden = !pd;
  if (pd) bn.textContent = mdK(N) + ' 09:00 마감에서 ' + (pd.t === 'buy' ? '매수' : '매도') + ' 신호가 확정됐습니다' + (pd.p ? ' (오늘 시가 ' + usd(pd.p) + ')' : '') + '. ' + pd.why;

  $('refs').innerHTML = CM.LOOKBACKS.map(k => {
    const ref = R.close[N - k], over = price > ref;
    return '<div class="ref"><span><i class="mk ' + (over ? 'yes' : 'no') + '"></i>' + k + '일 전 · ' + md(N - k) + '</span><span class="num">' + usd(ref) +
      '</span><span class="num">' + pct(price / ref - 1) + '</span></div>';
  }).join('');
  $('phaseNow').textContent = mode + ' · 반감기 후 ' + Math.floor(R.monthsNow) + '개월';
  $('nextChange').textContent = R.nextChange ? ymdK(R.nextChange.i) + ' (' + R.nextChange.to + ')' : '다음 반감기 ' + CM.NEXT_HALVING_TEXT;
  $('stale').hidden = !R.halvingStale;
  renderTrades(); syncButtons(); draw();
}

/* ── 매매 기록 ─────────────────────────────────── */
let showAll = false;
function renderTrades() {
  const rows = []; let lastBuy = null;
  for (const t of R.trades) {
    let extra = '';
    if (t.t === 'buy') lastBuy = t.p; else if (lastBuy) extra = ' · 수익률 ' + pct(t.p / lastBuy - 1);
    rows.push('<div class="item"><span class="tag ' + t.t + '">' + (t.t === 'buy' ? '매수' : '매도') + '</span><span class="num">' + ymd(t.i) +
      '</span><span class="num">' + usd(t.p) + '</span><span class="why">' + t.why + extra + '</span></div>');
  }
  rows.reverse();
  $('trades').innerHTML = (showAll ? rows : rows.slice(0, 6)).join('');
  $('tradeCount').textContent = '모두 ' + R.trades.length + '건';
  $('moreBtn').textContent = showAll ? '접기' : '전체 보기';
}
$('moreBtn').addEventListener('click', () => { showAll = !showAll; renderTrades(); });

/* ── 그래프 ───────────────────────────────────── */
const cv = $('chart'), ctx = cv.getContext('2d'), tip = $('tip');
const PAD = { l: 6, r: 56, t: 22, b: 22 };
let W = 0, H = 0, MINI = -14, MAXI = 1, v0 = 0, v1 = 1, logScale = true, hover = -1, firstDraw = true;
const css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
const kfmt = v => v >= 1000 ? '$' + (v / 1000).toFixed(v % 1000 === 0 ? 0 : 1) + 'k' : '$' + v;
const geom = () => { const L = PAD.l, Rr = W - PAD.r, T = PAD.t, B = H - PAD.b; return { L, R: Rr, T, B, PW: Rr - L, PH: B - T, span: v1 - v0 }; };

function yTicks(lo, hi) {
  if (logScale && hi / lo > 3) {
    const out = [];
    for (let k = 2; k <= 7; k++) for (const m of [1, 2, 3, 5, 7]) { const v = m * Math.pow(10, k); if (v >= lo && v <= hi) out.push(v); }
    return out.length > 6 ? out.filter(v => /^[125]/.test(String(v))) : out;
  }
  const raw = (hi - lo) / 4, mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].find(s => s * mag >= raw) * mag, out = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) out.push(v);
  return out;
}

function draw() {
  if (!W || !R) return;
  const c = { ink: css('--ink'), ink2: css('--ink2'), muted: css('--muted'), line: css('--line'), axis: css('--axis'), price: css('--price'),
    thr: css('--thr'), buy: css('--buy'), sell: css('--sell'), hold: css('--hold'), surf: css('--surface'), bull: css('--bull'), bear: css('--bear'), rec: css('--rec') };
  const { L, R: RX, T, B, PW, PH, span } = geom();
  const X = i => L + (i - v0) / span * PW;
  const a = Math.max(0, Math.floor(v0)), b = Math.min(M - 1, Math.ceil(v1));
  const priceNow = live != null ? live : R.close[N - 1];
  let lo = Infinity, hi = -Infinity;
  for (let i = a; i <= b; i++) {
    if (i < N) { const x = R.close[i]; if (x < lo) lo = x; if (x > hi) hi = x; }
    const t = R.thr[i]; if (t != null) { if (t < lo) lo = t; if (t > hi) hi = t; }
  }
  if (live != null && N >= a && N <= b) { if (live < lo) lo = live; if (live > hi) hi = live; }
  if (!isFinite(lo)) { lo = 1; hi = 2; }
  const f = logScale ? Math.log : (x => x), finv = logScale ? Math.exp : (x => x);
  let flo = f(lo), fhi = f(hi); const padv = (fhi - flo) * 0.09 || 1; flo -= padv * 1.3; fhi += padv * 1.5;
  const Y = v => B - (f(v) - flo) / (fhi - flo) * PH;
  ctx.clearRect(0, 0, W, H);
  ctx.font = '11px ' + FONT;

  for (const [name, s, e] of R.segments) {                        /* 달력 구간 띠 */
    const xa = Math.max(L, X(s - 0.5)), xb = Math.min(RX, X(e + 0.5)); if (xb <= xa) continue;
    ctx.fillStyle = name === CM.BULL ? c.bull : name === CM.BEAR ? c.bear : c.rec;
    ctx.fillRect(xa, 2, Math.max(1, xb - xa - 1), 14);
    if (xb - xa > 44) { ctx.fillStyle = c.ink2; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(name, (xa + xb) / 2, 9.5); }
  }
  ctx.fillStyle = c.hold;                                         /* 보유 구간 */
  for (let i = a, s = -1; i <= Math.min(b, N - 1) + 1; i++) {
    const h = i <= Math.min(b, N - 1) && R.held[i];
    if (h && s < 0) s = i;
    if (!h && s >= 0) { const xa = Math.max(L, X(s - 0.5)), xb = Math.min(RX, X(i - 0.5)); if (xb > xa) ctx.fillRect(xa, T, xb - xa, PH); s = -1; }
  }
  ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.lineWidth = 1;   /* 가로 눈금 */
  for (const v of yTicks(finv(flo), finv(fhi))) {
    const y = Math.round(Y(v)) + 0.5; if (y < T + 4 || y > B - 2) continue;
    ctx.strokeStyle = c.line; ctx.beginPath(); ctx.moveTo(L, y); ctx.lineTo(RX, y); ctx.stroke();
    ctx.fillStyle = c.muted; ctx.fillText(kfmt(v), RX + 6, y);
  }
  ctx.textAlign = 'center'; ctx.textBaseline = 'top'; ctx.fillStyle = c.muted;   /* 날짜 눈금 */
  const mode = span > 900 ? 'y' : span > 120 ? 'm' : 'd';
  const mstep = Math.max(1, Math.ceil(span / 30.4 / 6)), dstep = Math.max(1, Math.ceil(span / 6));
  let lastX = -1e9;
  for (let i = Math.max(0, Math.ceil(v0)); i <= Math.floor(v1); i++) {
    const d = dateOf(i); let lab = null;
    if (mode === 'y') { if (d.getUTCMonth() === 0 && d.getUTCDate() === 1) lab = String(d.getUTCFullYear()); }
    else if (mode === 'm') { if (d.getUTCDate() === 1 && d.getUTCMonth() % mstep === 0) lab = d.getUTCMonth() === 0 ? d.getUTCFullYear() + '년' : (d.getUTCMonth() + 1) + '월'; }
    else if (i % dstep === 0) lab = md(i);
    if (!lab) continue;
    const x = X(i); if (x - lastX < 38 || x < L + 12 || x > RX - 8) continue;
    ctx.fillText(lab, x, B + 5); lastX = x;
  }

  ctx.save(); ctx.beginPath(); ctx.rect(L, T - 2, PW, PH + 4); ctx.clip();
  ctx.setLineDash([3, 3]); ctx.strokeStyle = c.axis; ctx.textAlign = 'left'; ctx.textBaseline = 'bottom';   /* 반감기 */
  for (const hx of R.halvingIdx) { const x = X(hx); if (x < L || x > RX) continue; ctx.beginPath(); ctx.moveTo(x, T); ctx.lineTo(x, B); ctx.stroke(); ctx.fillStyle = c.muted; ctx.fillText('반감기', x + 4, B - 3); }
  const path = (arr, from, to) => { ctx.beginPath(); let on = false; for (let i = from; i <= to; i++) { const v = arr[i]; if (v == null) { on = false; continue; } const x = X(i), y = Y(v); if (on) ctx.lineTo(x, y); else { ctx.moveTo(x, y); on = true; } } ctx.stroke(); };
  ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  ctx.strokeStyle = c.thr; ctx.lineWidth = span > 700 ? 1.3 : 2;                 /* 매수 기준가 */
  ctx.setLineDash([5, 4]); path(R.thr, a, Math.min(b, N - 1));
  ctx.setLineDash([2, 4]); path(R.thr, Math.max(a, N - 1), b);
  ctx.setLineDash([]); ctx.strokeStyle = c.price; ctx.lineWidth = span > 700 ? 1.5 : 2; path(R.close, a, Math.min(b, N - 1));   /* 종가 */
  if (live != null && N - 1 >= a && N <= b) { ctx.setLineDash([2, 3]); ctx.beginPath(); ctx.moveTo(X(N - 1), Y(R.close[N - 1])); ctx.lineTo(X(N), Y(live)); ctx.stroke(); ctx.setLineDash([]); }

  const vis = R.trades.filter(t => t.p != null && t.i >= v0 - 1 && t.i <= v1 + 1).sort((p, q) => (p.major ? 1 : 0) - (q.major ? 1 : 0));   /* 매매 타점 */
  const dense = vis.length > 14, boxes = [], size = t => (t.major || !dense) ? 7 : 4;
  for (const t of vis) {
    const x = X(t.i), y = Y(t.p), s = size(t), up = t.t === 'buy', y0 = up ? y + 5 : y - 5, y1 = up ? y0 + s * 1.7 : y0 - s * 1.7;
    ctx.beginPath(); ctx.moveTo(x, y0); ctx.lineTo(x - s, y1); ctx.lineTo(x + s, y1); ctx.closePath();
    ctx.lineWidth = 2.5; ctx.strokeStyle = c.surf; ctx.stroke(); ctx.fillStyle = up ? c.buy : c.sell; ctx.fill();
  }
  ctx.font = '600 11px ' + FONT; ctx.textAlign = 'center';
  for (const t of vis.slice().reverse()) {
    if (!(t.major || !dense)) continue;
    const up = t.t === 'buy', s = size(t), text = (up ? '매수 ' : '매도 ') + Math.round(t.p).toLocaleString('en-US'), w = ctx.measureText(text).width;
    const x = Math.min(RX - w / 2 - 2, Math.max(L + w / 2 + 2, X(t.i))), y = up ? Y(t.p) + 5 + s * 1.7 + 4 : Y(t.p) - 5 - s * 1.7 - 4;
    const box = [x - w / 2 - 2, up ? y : y - 13, x + w / 2 + 2, up ? y + 13 : y];
    if (box[1] < T || box[3] > B) continue;
    if (boxes.some(o => box[0] < o[2] && box[2] > o[0] && box[1] < o[3] && box[3] > o[1])) continue;
    boxes.push(box);
    ctx.textBaseline = up ? 'top' : 'bottom'; ctx.lineWidth = 3; ctx.strokeStyle = c.surf; ctx.strokeText(text, x, y); ctx.fillStyle = c.ink; ctx.fillText(text, x, y);
  }
  ctx.font = '11px ' + FONT;
  const endI = live != null ? N : N - 1;                           /* 현재가 점 */
  if (endI >= v0 && endI <= v1) { ctx.beginPath(); ctx.arc(X(endI), Y(priceNow), 4, 0, 7); ctx.fillStyle = c.price; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = c.surf; ctx.stroke(); }
  if (hover >= a && hover <= b) {                                 /* 십자선 */
    const x = X(hover); ctx.strokeStyle = c.axis; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(x, T); ctx.lineTo(x, B); ctx.stroke();
    const dot = (v, col) => { if (v == null) return; ctx.beginPath(); ctx.arc(x, Y(v), 3.5, 0, 7); ctx.fillStyle = col; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = c.surf; ctx.stroke(); };
    dot(R.thr[hover], c.thr); if (hover < N) dot(R.close[hover], c.price);
  }
  ctx.restore();

  if (v1 >= N - 1 && v0 <= N - 1) {                               /* 오른쪽 현재 값 꼬리표 */
    const tags = [[R.thr[N], c.thr], [priceNow, c.price]].filter(t => t[0] != null).map(t => [Math.min(B - 9, Math.max(T + 9, Y(t[0]))), t[0], t[1]]);
    if (tags.length === 2 && Math.abs(tags[0][0] - tags[1][0]) < 18) tags[0][0] = tags[1][0] + (tags[0][1] >= tags[1][1] ? -18 : 18);
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (const [y, v, col] of tags) {
      ctx.fillStyle = c.surf; ctx.strokeStyle = col; ctx.lineWidth = 1.5; ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(RX + 3, y - 8.5, PAD.r - 6, 17, 5); else ctx.rect(RX + 3, y - 8.5, PAD.r - 6, 17);
      ctx.fill(); ctx.stroke(); ctx.fillStyle = c.ink; ctx.fillText(kfmt(Math.round(v / 100) * 100), RX + 3 + (PAD.r - 6) / 2, y + 0.5);
    }
  }
}

function clampView() {
  if (v0 < MINI) { v1 += MINI - v0; v0 = MINI; }
  if (v1 > MAXI) { v0 -= v1 - MAXI; v1 = MAXI; }
  v0 = Math.max(MINI, v0);
}
function syncButtons() {
  const span = Math.round(v1 - v0), atEnd = Math.abs(v1 - MAXI) < 0.5;
  for (const btn of $('ranges').children) {
    const s = Number(btn.dataset.span), on = atEnd && (s === 0 ? span >= MAXI - MINI - 1 : Math.abs(span - s) < 2);
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
  }
}
function setTip(px) {
  if (!R) return;
  const { L, PW, span } = geom();
  hover = Math.min(M - 1, Math.max(0, Math.round(v0 + (px - L) / PW * span)));
  const i = hover, lines = ['<b>' + ymd(i) + (i >= N ? ' (예정)' : '') + '</b>'];
  if (i < N) lines.push('종가 ' + usd(R.close[i]));
  if (R.thr[i] != null) lines.push('매수 기준가 ' + usd(R.thr[i]));
  if (i < N) lines.push((R.held[i] ? '보유' : '현금') + ' · ' + R.phase[i]);
  for (const t of R.trades) if (t.i === i && t.p != null) lines.push('<b>' + (t.t === 'buy' ? '매수 ' : '매도 ') + usd(t.p) + '</b><br>' + t.why);
  tip.innerHTML = lines.join('<br>'); tip.hidden = false;
  const x = L + (i - v0) / span * PW, tw = tip.offsetWidth;
  tip.style.left = Math.round(x + 14 + tw > W ? Math.max(0, x - tw - 10) : x + 14) + 'px';
  draw();
}
function zoomAt(px, factor) {
  const { L, PW, span } = geom(), idx = v0 + (px - L) / PW * span, ns = Math.min(MAXI - MINI, Math.max(30, span * factor));
  v0 = idx - (idx - v0) * ns / span; v1 = v0 + ns; clampView(); syncButtons(); draw();
}
const pts = new Map(); let lastDist = 0, moved = false;
cv.addEventListener('pointerdown', e => { cv.setPointerCapture(e.pointerId); pts.set(e.pointerId, e.offsetX); moved = false; lastDist = 0; });
cv.addEventListener('pointermove', e => {
  if (!pts.has(e.pointerId)) { if (e.pointerType === 'mouse') setTip(e.offsetX); return; }
  const prev = pts.get(e.pointerId); pts.set(e.pointerId, e.offsetX);
  if (pts.size === 1) {
    const dx = e.offsetX - prev; if (Math.abs(dx) < 0.5) return;
    moved = true; tip.hidden = true; hover = -1;
    const { PW, span } = geom(), di = -dx / PW * span; v0 += di; v1 += di; clampView(); syncButtons(); draw();
  } else if (pts.size === 2) {
    const [x1, x2] = [...pts.values()], dist = Math.max(8, Math.abs(x1 - x2));
    if (lastDist) zoomAt((x1 + x2) / 2, lastDist / dist);
    lastDist = dist; moved = true;
  }
});
const endPtr = e => { if (!pts.has(e.pointerId)) return; pts.delete(e.pointerId); lastDist = 0; if (!moved && e.type === 'pointerup') setTip(e.offsetX); };
cv.addEventListener('pointerup', endPtr); cv.addEventListener('pointercancel', endPtr);
cv.addEventListener('pointerleave', e => { if (e.pointerType === 'mouse' && !pts.size) { hover = -1; tip.hidden = true; draw(); } });
cv.addEventListener('wheel', e => { e.preventDefault(); zoomAt(e.offsetX, e.deltaY > 0 ? 1.2 : 1 / 1.2); }, { passive: false });
$('ranges').addEventListener('click', e => {
  const s = e.target.dataset && e.target.dataset.span; if (s == null || !R) return;
  v1 = MAXI; v0 = Number(s) === 0 ? MINI : Math.max(MINI, v1 - Number(s)); hover = -1; tip.hidden = true; syncButtons(); draw();
});
$('logBtn').addEventListener('click', () => { logScale = !logScale; $('logBtn').setAttribute('aria-pressed', logScale ? 'true' : 'false'); draw(); });
function resize() {
  const r = cv.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
  W = r.width; H = r.height; cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); draw();
}
new ResizeObserver(resize).observe(cv);
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', draw);

/* ── 새로 고침, 설치 ───────────────────────────── */
$('refreshBtn').addEventListener('click', refresh);
document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - lastFetch > 60000) refresh(); });
let installEvent = null;
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvent = e; $('installBtn').hidden = false; });
$('installBtn').addEventListener('click', async () => { if (!installEvent) return; installEvent.prompt(); await installEvent.userChoice; installEvent = null; $('installBtn').hidden = true; });
window.addEventListener('appinstalled', () => { $('installBtn').hidden = true; });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
resize(); refresh();
})();
