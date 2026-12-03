/* 사이클 C 모델: 일봉 배열 → 매수 기준가, 상태, 매매 타점.
   화면(DOM)을 쓰지 않는 순수 계산이다. 백테스트의 consensus_model.py · cycle_model.py와 같은 결과가 나와야 하며,
   app_test/selftest.html이 이를 검사한다.

   규칙
     추세추종 : 종가가 14·20·30·45·60일 전 종가보다 모두 높으면(만장일치) 보유, 아니면 현금
     상승장   : 반감기 ~ 18개월. 전량 보유
     하락장   : 그 뒤 12개월. 추세추종
     회복기   : 그 뒤 ~ 다음 반감기. 만장일치가 처음 뜨는 날까지 추세추종, 그날부터 계속 보유
   판정은 일봉 마감(UTC 00:00 = 한국 09:00)에 하고 다음 봉 시가에 체결한다고 본다. */
(function (root) {
  'use strict';
  var LOOKBACKS = [14, 20, 30, 45, 60];
  var HALVINGS = ['2012-11-28', '2016-07-09', '2020-05-11', '2024-04-20'];   // 새 반감기가 오면 날짜를 추가한다
  var NEXT_HALVING_TEXT = '2028년 4월 무렵 (예상)';
  var BULL_MONTHS = 18, BEAR_MONTHS = 12, FUTURE_DAYS = 14;
  var DAY = 86400000, DAYS_PER_MONTH = 365.25 / 12;
  var BULL = '상승장', BEAR = '하락장', RECOVERY = '회복기';
  var H = HALVINGS.map(function (h) { return Date.parse(h + 'T00:00:00Z'); });

  function monthsSinceHalving(t) {
    var k = -1;
    for (var j = 0; j < H.length; j++) if (H[j] <= t) k = j;
    if (k < 0) throw new Error('첫 반감기 이전 날짜입니다');
    return Math.round((t - H[k]) / DAY) / DAYS_PER_MONTH;
  }
  function phaseOf(t) {
    var m = monthsSinceHalving(t);
    return m < BULL_MONTHS ? BULL : m < BULL_MONTHS + BEAR_MONTHS ? BEAR : RECOVERY;
  }

  /* bars: [{t: 봉 시작 시각(ms, UTC 자정), o: 시가, c: 종가}] 마감된 일봉만, 날짜가 연속돼야 한다.
     liveBar: 아직 마감되지 않은 오늘 봉 (없어도 된다). 방금 확정된 매매의 체결가(오늘 시가)에 쓴다. */
  function compute(bars, liveBar) {
    var n = bars.length, i, k, j;
    if (n < 61) throw new Error('일봉이 부족합니다');
    var day0 = bars[0].t;
    for (i = 0; i < n; i++) if (bars[i].t !== day0 + i * DAY) throw new Error('일봉 날짜가 연속되지 않습니다');
    var close = bars.map(function (b) { return b.c; }), open = bars.map(function (b) { return b.o; });
    var total = n + FUTURE_DAYS, nv = LOOKBACKS.length;

    var votes = new Array(n), una = new Array(n);
    for (i = 0; i < n; i++) {
      var v = 0;
      for (k = 0; k < nv; k++) { j = i - LOOKBACKS[k]; if (j >= 0 && close[i] > close[j]) v++; }
      votes[i] = v; una[i] = v === nv;
    }
    /* 매수 기준가: 그날 종가가 넘어야 만장일치가 되는 값. 가장 짧은 기준일이 14일이라 앞으로 14일은 이미 정해져 있다 */
    var thr = new Array(total);
    for (i = 0; i < total; i++) {
      var mx = -Infinity, ok = true;
      for (k = 0; k < nv; k++) { j = i - LOOKBACKS[k]; if (j < 0 || j >= n) { ok = false; break; } if (close[j] > mx) mx = close[j]; }
      thr[i] = ok ? mx : null;
    }
    var phase = new Array(total);
    for (i = 0; i < total; i++) phase[i] = phaseOf(day0 + i * DAY);

    /* 사이클 C. pos[i] = i일 마감에 정한 '다음 날' 보유 여부 (1 또는 0) */
    var pos = new Array(n), events = new Array(n), locked = true;      // 데이터 첫날이 회복기면 보유 상태로 시작한다고 본다
    for (i = 0; i < n; i++) {
      events[i] = null;
      if (phase[i] === BEAR) {
        if (i === 0 || phase[i - 1] !== BEAR) events[i] = 'calendar';
        locked = false; pos[i] = una[i] ? 1 : 0;
      } else if (phase[i] === BULL) {
        locked = true; pos[i] = 1;
      } else {
        if (!locked && una[i]) { locked = true; events[i] = 'reentry'; }
        pos[i] = locked ? 1 : 0;
      }
    }
    var held = new Array(n);
    for (i = 0; i < n; i++) held[i] = i > 0 && pos[i - 1] === 1;

    var trades = [], prev = 0, afterCalendar = false, pending = null;
    for (i = 0; i < n; i++) {
      if (events[i] === 'calendar') afterCalendar = true;
      if (pos[i] === prev) continue;
      var buy = pos[i] > prev, why, major = false;
      if (i === 0) { why = '시작 (보유 상태로 가정)'; major = true; }
      else if (buy && events[i] === 'reentry') { why = '재진입 신호: 보유 확정'; major = true; }
      else if (buy) why = '만장일치 (하락장 추세추종)';
      else if (afterCalendar) { why = '하락장 전환 뒤 첫 매도'; major = true; afterCalendar = false; }
      else why = '만장일치 깨짐';
      var tr = { i: i + 1, t: buy ? 'buy' : 'sell', why: why, major: major };
      if (i + 1 < n) { tr.p = open[i + 1]; trades.push(tr); }
      else { tr.p = liveBar ? liveBar.o : null; tr.fresh = true; pending = tr; if (liveBar) trades.push(tr); }   // 방금 마감에서 확정된 매매
      prev = pos[i];
    }

    var segments = [], s = 0;
    for (i = 1; i <= total; i++) if (i === total || phase[i] !== phase[s]) { segments.push([phase[s], s, i - 1]); s = i; }
    var halvingIdx = [];
    for (j = 0; j < H.length; j++) if (H[j] >= day0 && H[j] <= day0 + (total - 1) * DAY) halvingIdx.push(Math.round((H[j] - day0) / DAY));

    /* 다음 달력 전환: 오늘 봉(n) 기준으로 구간이 바뀌는 첫날 */
    var nextChange = null;
    for (i = n + 1; i < n + 1500; i++) {
      var ph = i < total ? phase[i] : phaseOf(day0 + i * DAY);
      if (ph !== phase[n]) { nextChange = { i: i, to: ph }; break; }
    }
    var tNow = day0 + n * DAY;
    return {
      n: n, total: total, day0: day0, close: close, open: open, votes: votes, thr: thr, phase: phase, pos: pos, held: held,
      trades: trades, pending: pending, segments: segments, halvingIdx: halvingIdx, nextChange: nextChange,
      holdNext: pos[n - 1] === 1, locked: locked, phaseNow: phase[n], monthsNow: monthsSinceHalving(tNow),
      halvingStale: monthsSinceHalving(tNow) > 49
    };
  }

  root.CycleModel = {
    compute: compute, phaseOf: phaseOf, monthsSinceHalving: monthsSinceHalving,
    LOOKBACKS: LOOKBACKS, HALVINGS: HALVINGS, NEXT_HALVING_TEXT: NEXT_HALVING_TEXT,
    BULL: BULL, BEAR: BEAR, RECOVERY: RECOVERY, BULL_MONTHS: BULL_MONTHS, BEAR_MONTHS: BEAR_MONTHS, DAY: DAY
  };
})(typeof window !== 'undefined' ? window : globalThis);
