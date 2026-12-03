/* 뉴스 탭: BTC 가격에 영향을 줄 만한 소식을 세 묶음으로 보여 준다.
   ① 수급과 심리  ② 예정된 일정  ③ 걸러낸 헤드라인 (영어 원문 제목 그대로)

   자료는 깃허브 Actions가 모아 둔 news.json 하나에서 읽는다 (collector/collect.py가 만든다).
   펀딩비만 바이낸스에서 직접 받는다. 받은 자료는 이 기기에 저장해 두어 연결이 없어도 마지막 내용을 보여 준다.
   이 탭은 참고용이다. 신호 탭의 룰은 뉴스와 무관하게 계산된다. */
(function () {
'use strict';
const $ = id => document.getElementById(id);
if (!$('tabNews')) return;                          // 화면 파일이 예전 것이면 아무것도 하지 않는다
const SOURCES = [                                   // 같은 파일을 두 길로 받는다. 첫 주소가 안 되는 통신망이면 둘째로 넘어간다
  { url: 'https://raw.githubusercontent.com/msiism99/msiism99/news-data/news.json' },
  { url: 'https://api.github.com/repos/msiism99/msiism99/contents/news.json?ref=news-data', headers: { Accept: 'application/vnd.github.raw+json' } },
];
const FUNDING = 'https://fapi.binance.com/fapi/v1/premiumIndex?symbol=BTCUSDT';
const NKEY = 'cyclec-news-v1', OKEY = 'cyclec-newsopt-v1';
const FRESH_MS = 5 * 60000, STALE_H = 6;
const CAT = { macro: '거시', policy: '규제·정책', flow: 'ETF·기관', risk: '사고', market: '시장' };
const FNG = { 'Extreme Fear': '극단적 공포', 'Fear': '공포', 'Neutral': '중립', 'Greed': '탐욕', 'Extreme Greed': '극단적 탐욕' };
const load = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } };
const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* 저장소를 못 쓰면 이번 실행에서만 유지 */ } };
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let store = load(NKEY, { data: null, got: 0, funding: null });   // data: news.json 내용, got: 받은 시각
let opt = load(OKEY, { cat: 'all' });
let busy = false, failed = false, why = '';                      // why: 받지 못한 이유 (주소별)

/* ── 표시 형식 ─────────────────────────────────── */
const DAY = 86400000, KST = 9 * 3600000;
const kstDay = ms => Math.floor((ms + KST) / DAY);
const fmtDate = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'long', day: 'numeric', weekday: 'short' });
const fmtTime = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hour12: false });
const tone = v => v > 0 ? 'up' : v < 0 ? 'down' : '';
function ago(ms) {
  const m = Math.max(0, Math.round((Date.now() - ms) / 60000));
  return m < 1 ? '방금' : m < 60 ? m + '분 전' : m < 1440 ? Math.floor(m / 60) + '시간 전' : Math.floor(m / 1440) + '일 전';
}
function usdM(v) {                                  // 백만 달러 단위 → 억 달러·만 달러
  const a = Math.abs(v), s = v > 0 ? '+' : v < 0 ? '-' : '';
  if (a >= 100) return s + (a / 100).toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: a >= 1000 ? 1 : 2 }) + '억 달러';
  return a === 0 ? '0' : s + Math.round(a * 100).toLocaleString('en-US') + '만 달러';
}
const md = d => { const p = d.split('-'); return Number(p[1]) + '월 ' + Number(p[2]) + '일'; };

/* ── 그리기 ────────────────────────────────────── */
function renderEtf(etf) {
  if (!etf || !etf.rows || !etf.rows.length) {
    $('nEtf').textContent = '-'; $('nEtf').className = 'hero small num'; $('nEtfDay').textContent = ''; $('nEtfBars').innerHTML = '';
    $('nEtfNote').textContent = 'ETF 자료를 받지 못했습니다.'; return;
  }
  const rows = etf.rows, done = rows.filter(r => !r.part), main = done.length ? done[done.length - 1] : rows[rows.length - 1];
  const last5 = done.slice(-5), sum5 = last5.reduce((s, r) => s + r.v, 0);
  let streak = 0;
  for (let i = done.length - 1; i >= 0 && done[i].v !== 0 && Math.sign(done[i].v) === Math.sign(main.v); i--) streak++;
  $('nEtfDay').textContent = md(main.d) + ' 하루';
  $('nEtf').textContent = usdM(main.v); $('nEtf').className = 'hero small num ' + tone(main.v);
  const notes = ['최근 ' + last5.length + '거래일 합계 ' + usdM(sum5)];
  if (streak >= 2) notes.push(streak + (streak === done.length ? '일 이상' : '일') + ' 연속 ' + (main.v > 0 ? '순유입' : '순유출'));
  const pending = rows[rows.length - 1];
  if (pending.part && pending !== main) notes.push(md(pending.d) + '은 집계 중');
  $('nEtfNote').textContent = notes.join(' · ');

  const max = Math.max.apply(null, rows.map(r => Math.abs(r.v))) || 1, W = 12, H = 44;
  const hasUp = rows.some(r => r.v > 0), hasDown = rows.some(r => r.v < 0);
  const base = hasUp && hasDown ? H / 2 : hasUp ? H - 2 : 2, span = hasUp && hasDown ? H / 2 - 2 : H - 4;
  let bars = '';
  rows.forEach((r, i) => {
    const h = Math.max(1, Math.abs(r.v) / max * span), y = r.v >= 0 ? base - h : base;
    bars += '<rect x="' + (i * W + 2) + '" y="' + y.toFixed(1) + '" width="' + (W - 4) + '" height="' + h.toFixed(1) + '" rx="1.5" style="fill:var(' +
      (r.v >= 0 ? '--buy' : '--sell') + ')"' + (r.part ? ' opacity=".35"' : '') + '/>';
  });
  $('nEtfBars').innerHTML = '<svg class="bars" viewBox="0 0 ' + rows.length * W + ' ' + H + '" preserveAspectRatio="none" role="img" aria-label="최근 ' + rows.length +
    '거래일의 ETF 순유입 막대"><line x1="0" x2="' + rows.length * W + '" y1="' + base + '" y2="' + base + '" style="stroke:var(--axis)" stroke-width=".5"/>' + bars + '</svg>' +
    '<div class="row cap"><span>' + md(rows[0].d) + '</span><span>' + md(rows[rows.length - 1].d) + '</span></div>';
}

function renderTiles(d) {
  const f = d && d.fng;
  $('nFng').textContent = f ? f.v + ' / 100' : '-';
  $('nFngNote').textContent = f ? (FNG[f.label] || f.label) + (f.week != null ? ' · 일주일 전 ' + f.week : '') : '받지 못함';
  const fu = store.funding;
  if (fu && isFinite(fu.r)) {
    $('nFund').textContent = (fu.r > 0 ? '+' : '') + (fu.r * 100).toFixed(4) + '%'; $('nFund').className = 'num ' + tone(fu.r);
    $('nFundNote').textContent = '8시간 기준 · ' + (fu.r > 0 ? '롱이 숏에 지급' : fu.r < 0 ? '숏이 롱에 지급' : '중립');
  } else { $('nFund').textContent = '-'; $('nFund').className = 'num'; $('nFundNote').textContent = '받지 못함'; }
}

function renderCal(cal) {
  const now = Date.now(), groups = [];
  for (const e of cal || []) {
    const t = Date.parse(e.t); if (!isFinite(t) || t < now - 3 * 3600000) continue;
    const g = groups.length && groups[groups.length - 1].t === t ? groups[groups.length - 1] : (groups.push({ t: t, list: [] }), groups[groups.length - 1]);
    g.list.push(e);
  }
  if (!groups.length) { $('nCal').innerHTML = '<div class="empty">받은 일정이 없습니다.</div>'; return; }
  $('nCal').innerHTML = groups.slice(0, 8).map(g => {
    const dd = kstDay(g.t) - kstDay(now), label = g.t < now ? '지남' : dd === 0 ? '오늘' : dd === 1 ? '내일' : 'D-' + dd;
    return '<div class="ev"><span class="dd' + (dd <= 1 ? ' soon' : '') + '">' + label + '</span><div><div class="cap num">' + esc(fmtDate.format(g.t)) + ' ' + esc(fmtTime.format(g.t)) + '</div>' +
      g.list.map(e => '<div class="what"><span>' + esc(e.ko || e.en) + '</span>' +
        (e.fc || e.prev ? '<span class="cap num">' + esc([e.fc ? '예상 ' + e.fc : '', e.prev ? '이전 ' + e.prev : ''].filter(Boolean).join(' · ')) + '</span>' : '') + '</div>').join('') +
      '</div></div>';
  }).join('');
}

function renderNews(d) {
  const all = (d && d.news) || [], count = {};
  for (const n of all) count[n.cat] = (count[n.cat] || 0) + 1;
  if (opt.cat !== 'all' && !count[opt.cat]) opt.cat = 'all';
  $('nCats').innerHTML = '<button class="pill" data-cat="all" aria-pressed="' + (opt.cat === 'all') + '">전체 ' + all.length + '</button>' +
    Object.keys(CAT).filter(c => count[c]).map(c => '<button class="pill" data-cat="' + c + '" aria-pressed="' + (opt.cat === c) + '">' + CAT[c] + ' ' + count[c] + '</button>').join('');
  const list = all.filter(n => opt.cat === 'all' || n.cat === opt.cat);
  if (!list.length) { $('nList').innerHTML = '<div class="empty">' + (d ? '지금은 걸러진 소식이 없습니다.' : '받은 소식이 없습니다.') + '</div>'; return; }
  $('nList').innerHTML = list.map(n => {
    const url = /^https?:\/\//.test(n.url) ? n.url : '#';
    return '<a class="news" href="' + esc(url) + '" target="_blank" rel="noopener noreferrer"><b lang="en">' + esc(n.en) + '</b>' +
      '<div class="meta"><span class="ct">' + esc(CAT[n.cat] || n.cat) + '</span><span>' + esc(n.src) + ' · ' + ago(Date.parse(n.t)) + '</span></div></a>';
  }).join('');
}

function render() {
  const d = store.data, at = d ? Date.parse(d.at) : 0;
  $('nAsof').textContent = busy ? '자료를 받는 중' : d ? '수집 ' + ago(at) + (failed ? ' · 저장된 자료' : '') : '받은 자료 없음';
  const notes = [];
  if (!d) notes.push(failed ? '뉴스 자료를 받지 못했습니다. 연결을 확인한 뒤 새로 고침을 눌러 주세요.' : '');
  else if (Date.now() - at > STALE_H * 3600000) notes.push('자료 수집이 ' + ago(at).replace(' 전', '') + '째 멈춰 있습니다. 아래 내용은 그때 기준입니다.');
  else if (failed) notes.push('새 자료를 받지 못해 저장된 내용을 보여 줍니다.');
  if (failed && why) notes.push('(' + why + ')');
  const text = notes.filter(Boolean).join(' ');
  $('nNotice').hidden = !text; $('nNotice').textContent = text;
  renderEtf(d && d.etf); renderTiles(d); renderCal(d && d.cal); renderNews(d);
}

/* ── 받아오기 ──────────────────────────────────── */
async function getJson(url, headers) {
  const c = new AbortController(), timer = setTimeout(() => c.abort(), 12000);
  try {
    const r = await fetch(url, { cache: 'no-store', signal: c.signal, headers: headers || {} });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return await r.json();
  } finally { clearTimeout(timer); }
}
function reason(e) {                                // 화면에 적을 짧은 실패 이유
  if (e && e.name === 'AbortError') return '응답 없음';
  const m = String(e && e.message || '');
  return m.indexOf('HTTP ') === 0 ? m : e instanceof SyntaxError ? '내용 오류' : '연결 실패';
}
async function refresh() {
  if (busy) return;
  busy = true; $('nRefresh').disabled = true; render();
  // 펀딩비는 따로 받는다. 늦거나 실패해도 뉴스 표시를 붙잡지 않는다.
  getJson(FUNDING).then(f => {
    const r = Number(f.lastFundingRate);
    if (isFinite(r)) { store.funding = { r: r, at: Date.now() }; save(NKEY, store); renderTiles(store.data); }
  }).catch(() => { /* 이전 값 유지 */ });
  let ok = false; const errs = [];
  for (const s of SOURCES) {
    const host = new URL(s.url).hostname;
    try {
      const d = await getJson(s.url, s.headers);
      if (d && d.v === 1 && d.at) { store.data = d; store.got = Date.now(); ok = true; break; }
      errs.push(host + ' 내용 오류');
    } catch (e) { errs.push(host + ' ' + reason(e)); }
  }
  failed = !ok; why = errs.join(', ');
  if (!ok) store.got = Date.now() - FRESH_MS + 30000;                  // 실패하면 30초 뒤에 다시 받을 수 있게
  save(NKEY, store); busy = false; $('nRefresh').disabled = false; render();
}
const stale = () => Date.now() - store.got > FRESH_MS;

/* ── 이벤트 ────────────────────────────────────── */
$('nRefresh').addEventListener('click', refresh);
$('nCats').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; opt.cat = b.dataset.cat; save(OKEY, opt); renderNews(store.data); });
document.addEventListener('tabshow', e => { if (e.detail === 'news') { render(); if (stale()) refresh(); } });
document.addEventListener('visibilitychange', () => { if (!document.hidden && !$('tabNews').hidden && stale()) refresh(); });
})();
