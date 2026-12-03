#!/usr/bin/env python3
"""BTC 뉴스 탭 자료 수집기.

깃허브 Actions가 주기적으로 실행해 news.json 하나를 만든다. 앱(news.js)은 이 파일만 읽는다.
표준 라이브러리만 쓴다. 주문·계정 기능은 없다.

  헤드라인 : 영어 매체 RSS → 키워드로 추림 → 한국어로 번역 (MyMemory 무료 번역, 열쇠 없음)
  일정     : 연준 회의(연준), PCE·GDP 발표일(BEA), 이번 주 미국 주요 지표(Forex Factory)
  수급     : 미국 현물 ETF 일별 순유입(Farside Investors), 공포·탐욕 지수(alternative.me)

한 곳이 실패하면 그 부분만 이전 결과를 그대로 두고, 실패 내용은 errors에 적는다.
펀딩비는 여기서 받지 않는다 (바이낸스가 미국 서버의 요청을 막으므로 앱이 폰에서 직접 받는다).
"""
import argparse
import hashlib
import html
import json
import re
import sys
import time
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime

UTC = timezone.utc
UA = {'User-Agent': 'Mozilla/5.0 (compatible; btc-news-collector/1.0)', 'Accept': '*/*'}

FEEDS = [
    ('CoinDesk', 'https://www.coindesk.com/arc/outboundfeeds/rss/'),
    ('Cointelegraph', 'https://cointelegraph.com/rss/tag/bitcoin'),
    ('The Block', 'https://www.theblock.co/rss.xml'),
    ('Decrypt', 'https://decrypt.co/feed'),
    ('Bitcoin Magazine', 'https://bitcoinmagazine.com/feed'),
    ('CryptoSlate', 'https://cryptoslate.com/feed/'),
    ('Federal Reserve', 'https://www.federalreserve.gov/feeds/press_monetary.xml'),
]
FED_CAL = 'https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm'
BEA_CAL = 'https://apps.bea.gov/API/signup/release_dates.json'
FF_WEEK = 'https://nfs.faireconomy.media/ff_calendar_thisweek.json'
ETF_URL = 'https://farside.co.uk/btc/'
FNG_URL = 'https://api.alternative.me/fng/?limit=8'
MYMEMORY = 'https://api.mymemory.translated.net/get?'

WINDOW_H, WINDOW_MAX_H, MIN_ITEMS, MAX_ITEMS = 48, 96, 8, 30
MAX_TRANSLATE = 20          # 한 번 실행에서 새로 번역할 제목 수 (무료 한도: 하루 5,000자)


def fetch(url, timeout=25):
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=timeout) as r:
        return r.read()


def iso(dt):
    return dt.astimezone(UTC).strftime('%Y-%m-%dT%H:%M:%SZ')


def clean(s):
    return re.sub(r'\s+', ' ', html.unescape(s or '')).strip()


# ── 헤드라인 고르기 ─────────────────────────────────────────────
def rx(p):
    return re.compile(r'\b(?:' + p + r')\b', re.I)


BTC = rx(r'bitcoin|btc')
CRYPTO = rx(r'crypto|cryptocurrenc\w+|digital assets?')
# 앞에서부터 먼저 맞는 것이 분류가 된다
CATS = [
    ('risk', rx(r'hack(?:s|ed|ers?|ing)?|exploit(?:s|ed)?|stolen|theft|heist|drained|bankrupt\w*|insolven\w*|chapter 11|'
                r'(?:halts?|pauses?|freezes?|suspends?) withdrawals?|de-?peg\w*|collapse[sd]?|liquidations?|liquidated')),
    ('policy', rx(r'sec|cftc|congress|senate|house|lawmakers?|bill|act|regulat\w*|trump|treasury department|executive order|'
                  r'strategic (?:bitcoin )?reserve|tax\w*|ban(?:s|ned)?|court|lawsuit|sues?|sued|licen[sc]e|mica|south korea|'
                  r'china|japan|irs|doj')),
    ('flow', rx(r'etfs?|inflows?|outflows?|blackrock|ibit|fidelity|grayscale|treasury (?:firms?|compan(?:y|ies))|'
                r'(?:micro)?strategy|saylor|metaplanet|mt\.? ?gox|buys?|bought|acquires?|purchases?|sells?|sold|holdings|'
                r'reserves?|whales?|miners?')),
    ('macro', rx(r'fed|fomc|powell|federal reserve|rate (?:hike|cut)s?|interest rates?|inflation|cpi|pce|jobs report|payrolls?|'
                 r'unemployment|yields?|dollar|recession|tariffs?|war|strikes?|oil|stocks|nasdaq|nvidia|gdp')),
    ('market', rx(r'drop(?:s|ped)?|slip(?:s|ped)?|falls?|fell|plunge[sd]?|tumble[sd]?|sinks?|sank|slides?|slid|crash(?:es|ed)?|'
                  r'surge[sd]?|rall(?:y|ies|ied)|jump(?:s|ed)?|soar(?:s|ed)?|climb(?:s|ed)?|rebound(?:s|ed)?|recover(?:s|ed)?|'
                  r'record|all-time high|below|above|stalls?')),
]
MACRO_STRONG = rx(r'fed|fomc|federal reserve|powell|rate (?:hike|cut)s?|interest rates?|inflation|cpi|pce|payrolls|jobs report|'
                  r'tariffs?|recession')
REGULATOR = rx(r'sec|cftc|congress|senate|house|white house|trump|treasury|executive order|irs|doj|market structure|'
               r'clarity act|strategic reserve|tax\w*|south korea|china')
VENUE = rx(r'binance|coinbase|kraken|okx|bybit|bitfinex|upbit|bithumb|gemini|tether|usdt|usdc|circle|exchange')
# 전망·해설·인터뷰는 뺀다 (가격과 관계가 약하고 양이 많다)
SKIP_START = re.compile(r"^(?:how|why|what|who|when|where|is|are|can|will|should|here'?s|opinion|podcast|watch|interview)\b", re.I)
SKIP_ANY = rx(r"could|might|would|predicts?|predictions?|forecasts?|price targets?|outlook|expects?|eyes|what if|go long|"
              r"analysts? says?|explained|guide|sponsored|price analysis|podcast|opinion|newsletter|sees? (?:bitcoin|btc)")
MAY = re.compile(r"\b(\w+)?\s*\bmay\b\s*(\w+)?", re.I)
MONTH_BEFORE = {'in', 'of', 'since', 'by', 'until', 'through', 'from', 'early', 'late', 'mid', 'last', 'this', 'next'}
FED_KEEP = re.compile(r'FOMC statement|economic projections|Minutes of the Federal Open Market Committee', re.I)


def says_may(title):
    """조동사 may(전망)만 잡고, 5월(May)은 넘긴다."""
    for m in MAY.finditer(title):
        before, after = (m.group(1) or '').lower(), m.group(2) or ''
        if before in MONTH_BEFORE or after[:1].isdigit():
            continue
        return True
    return False


def classify(title, src):
    """BTC 가격과 관계가 있을 만한 제목이면 분류를, 아니면 None을 돌려준다."""
    if src == 'Federal Reserve':
        return 'macro' if FED_KEEP.search(title) else None
    if title.endswith('?') or SKIP_START.search(title) or SKIP_ANY.search(title) or says_may(title):
        return None
    cats = [c for c, r in CATS if r.search(title)]
    if not cats:
        return None
    if BTC.search(title):
        return cats[0]
    if MACRO_STRONG.search(title):
        return 'macro'
    if 'policy' in cats and CRYPTO.search(title) and REGULATOR.search(title):
        return 'policy'
    if 'risk' in cats and VENUE.search(title):
        return 'risk'
    return None


STOP = set('a an the of to in on for as at by and or is are with from its it s amid after over into than that this be has have'.split())


def tokens(s):
    return {w for w in re.findall(r'[a-z0-9$%.]+', s.lower()) if w not in STOP and len(w) > 1}


def read_feed(name, url):
    root = ET.fromstring(fetch(url).lstrip(b'\xef\xbb\xbf').strip())
    out = []
    for it in root.iter('item'):
        title, link = clean(it.findtext('title')), (it.findtext('link') or '').strip()
        try:
            t = parsedate_to_datetime((it.findtext('pubDate') or '').strip().rstrip(':'))
        except (TypeError, ValueError):
            continue
        if t.tzinfo is None:
            t = t.replace(tzinfo=UTC)
        link = re.sub(r'[?&]utm_[^&#]*', '', link)          # 추적용 꼬리표는 뗀다
        link = re.sub(r'^([^?#]*)&', r'\1?', link)
        if title and re.match(r'https?://', link):
            out.append({'id': hashlib.sha1(link.encode('utf-8')).hexdigest()[:12], 'src': name, 't': iso(t), 'en': title, 'url': link})
    return out


def collect_news(now, prev, errors):
    found = {}
    for name, url in FEEDS:
        try:
            for it in read_feed(name, url):
                cat = classify(it['en'], name)
                if cat:
                    it['cat'] = cat
                    found[it['id']] = it
        except Exception as e:                      # 한 매체가 막혀도 나머지는 계속
            errors['feed:' + name] = str(e)[:120]
    for it in prev.get('news', []):                 # 이전 결과: 번역을 이어 쓰고, 피드에서 빠진 기사도 유지
        cur = found.get(it.get('id'))
        if cur is None:
            found[it['id']] = it
        elif it.get('ko'):
            cur['ko'], cur['tr'] = it['ko'], it.get('tr', '')

    def within(hours):
        lo = iso(now - timedelta(hours=hours))
        return [x for x in found.values() if lo <= x['t'] <= iso(now + timedelta(minutes=10))]

    items = within(WINDOW_H)
    if len(items) < MIN_ITEMS:
        items = within(WINDOW_MAX_H)
    items.sort(key=lambda x: x['t'])                # 오래된 것부터 보면서 같은 소식의 뒤늦은 기사를 버린다
    kept = []
    for it in items:
        tk = tokens(it['en'])
        if any(len(tk & k) / max(1, len(tk | k)) >= 0.55 for k in (tokens(x['en']) for x in kept)):
            continue
        kept.append(it)
    kept.sort(key=lambda x: x['t'], reverse=True)
    return kept[:MAX_ITEMS]


# ── 번역 ───────────────────────────────────────────────────────
def mymemory(text):
    j = json.loads(fetch(MYMEMORY + urllib.parse.urlencode({'q': text, 'langpair': 'en|ko'})))
    out = clean((j.get('responseData') or {}).get('translatedText'))
    if j.get('responseStatus') != 200 or j.get('quotaFinished') or 'MYMEMORY WARNING' in out.upper():
        raise RuntimeError('한도 초과 또는 거절: ' + str(j.get('responseStatus')))
    if not re.search(r'[가-힣]', out):
        raise ValueError('한국어 결과가 아님')
    return re.sub(r'스팟(?= ?(?:비트코인|이더리움|ETF))', '현물', out)


def translate(items, limit):
    """번역이 없는 제목을 최신 순으로 limit개까지 번역한다. 실패하면 영어 제목을 그대로 둔다."""
    stat = {'engine': 'mymemory', 'ok': 0, 'fail': 0, 'left': 0, 'err': ''}
    todo = [x for x in items if not x.get('ko')]
    for it in todo[:limit]:
        try:
            it['ko'], it['tr'] = mymemory(it['en']), 'mymemory'
            stat['ok'] += 1
        except ValueError as e:                     # 이 제목만 실패
            stat['fail'] += 1
            stat['err'] = str(e)[:120]
        except Exception as e:                      # 한도·연결 문제: 더 부르지 않는다
            stat['fail'] += 1
            stat['err'] = str(e)[:120]
            break
        time.sleep(0.4)
    stat['left'] = sum(1 for x in items if not x.get('ko'))
    return stat


# ── 수급 ───────────────────────────────────────────────────────
def number(s):
    s = s.replace(',', '').strip()
    neg = s.startswith('(') and s.endswith(')')
    try:
        return -float(s[1:-1]) if neg else float(s)
    except ValueError:
        return None


def read_etf():
    page = fetch(ETF_URL).decode('utf-8', 'replace')
    rows = []
    for tr in re.findall(r'<tr[^>]*>(.*?)</tr>', page, re.S):
        cells = [clean(re.sub(r'<[^>]+>', '', c)) for c in re.findall(r'<t[dh][^>]*>(.*?)</t[dh]>', tr, re.S)]
        if len(cells) < 3:
            continue
        try:
            day = datetime.strptime(cells[0], '%d %b %Y')
        except ValueError:
            continue
        total = number(cells[-1])
        if total is not None:                       # part: 아직 발표하지 않은 운용사가 있는 날
            rows.append({'d': day.strftime('%Y-%m-%d'), 'v': total, 'part': any(c == '-' for c in cells[1:-1])})
    if not rows:
        raise RuntimeError('표에서 날짜 행을 찾지 못함')
    return {'rows': rows[-10:], 'src': 'Farside Investors'}


def read_fng():
    d = json.loads(fetch(FNG_URL))['data']
    return {'v': int(d[0]['value']), 'label': d[0]['value_classification'],
            't': iso(datetime.fromtimestamp(int(d[0]['timestamp']), UTC)),
            'week': int(d[7]['value']) if len(d) > 7 else None}


# ── 일정 ───────────────────────────────────────────────────────
def et_to_utc(y, mo, d, hh, mm=0):
    """미국 동부 시각 → UTC. 서머타임은 3월 둘째 일요일 02:00부터 11월 첫째 일요일 02:00까지."""
    def sunday(month, nth):
        first = datetime(y, month, 1)
        return datetime(y, month, 1 + (6 - first.weekday()) % 7 + 7 * (nth - 1), 2)
    local = datetime(y, mo, d, hh, mm)
    dst = sunday(3, 2) <= local < sunday(11, 1)
    return (local + timedelta(hours=4 if dst else 5)).replace(tzinfo=UTC)


MONTH = {m: i for i, m in enumerate('jan feb mar apr may jun jul aug sep oct nov dec'.split(), 1)}


def read_fomc(now):
    """연준 회의 일정표에서 올해 이후의 회의를 읽는다. 결정 발표는 둘째 날 14:00(동부)."""
    page = fetch(FED_CAL).decode('utf-8', 'replace')
    parts = re.split(r'>(\d{4}) FOMC Meetings<', page)
    out = []
    for k in range(1, len(parts) - 1, 2):
        year = int(parts[k])
        if year < now.year:
            continue
        for row in re.split(r'<div class="[^"]*\brow fomc-meeting"', parts[k + 1])[1:]:
            m = re.search(r'fomc-meeting__month[^>]*>\s*<strong>([^<]+)</strong>', row)
            d = re.search(r'fomc-meeting__date[^>]*>([^<]+)<', row)
            if not m or not d or re.search(r'unscheduled|notation|cancel', d.group(1), re.I):
                continue
            days, mon = re.findall(r'\d+', d.group(1)), MONTH.get(m.group(1).split('/')[-1].strip()[:3].lower())
            if not days or not mon:
                continue
            note = re.search(r'fomc-meeting__minutes[^>]*>\s*<p>([^<]+)</p>', row)
            strategy = bool(note and 'strategy' in note.group(1).lower())
            sep = '*' in d.group(1)
            out.append({'t': iso(et_to_utc(year, mon, int(days[-1]), 14)), 'kind': 'fomc',
                        'ko': '연준 통화정책 전략 회의' if strategy else 'FOMC 금리 결정' + (' · 경제전망' if sep else ''),
                        'en': clean(note.group(1)) if strategy else 'FOMC rate decision'})
    if not out:
        raise RuntimeError('회의 일정을 찾지 못함')
    return out


def read_bea(now):
    j = json.loads(fetch(BEA_CAL))
    out = []
    for key, ko, n in (('Personal Income and Outlays', 'PCE 물가 (개인소득·지출)', 2), ('Gross Domestic Product', 'GDP', 1)):
        dates = sorted({datetime.fromisoformat(d) for d in (j.get(key) or {}).get('release_dates', [])})
        for t in [t for t in dates if t > now][:n]:
            out.append({'t': iso(t), 'kind': 'data', 'ko': ko, 'en': key})
    return out


FF_KO = {
    'Non-Farm Employment Change': '비농업 고용', 'Unemployment Rate': '실업률', 'Average Hourly Earnings m/m': '시간당 평균임금 (전월 대비)',
    'CPI m/m': 'CPI (전월 대비)', 'CPI y/y': 'CPI (전년 대비)', 'Core CPI m/m': '근원 CPI (전월 대비)',
    'Core PCE Price Index m/m': '근원 PCE 물가 (전월 대비)', 'PPI m/m': 'PPI (전월 대비)', 'Core PPI m/m': '근원 PPI (전월 대비)',
    'Federal Funds Rate': '연준 기준금리 결정', 'FOMC Statement': 'FOMC 성명', 'FOMC Press Conference': 'FOMC 기자회견',
    'FOMC Economic Projections': 'FOMC 경제전망', 'FOMC Meeting Minutes': 'FOMC 의사록',
    'Advance GDP q/q': 'GDP 속보치', 'Prelim GDP q/q': 'GDP 잠정치', 'Final GDP q/q': 'GDP 확정치',
    'Retail Sales m/m': '소매판매 (전월 대비)', 'Core Retail Sales m/m': '근원 소매판매 (전월 대비)',
    'ISM Manufacturing PMI': 'ISM 제조업 PMI', 'ISM Services PMI': 'ISM 서비스업 PMI', 'JOLTS Job Openings': '구인 건수 (JOLTS)',
    'Unemployment Claims': '신규 실업수당 청구', 'ADP Non-Farm Employment Change': 'ADP 민간 고용',
    'Prelim UoM Consumer Sentiment': '미시간대 소비자심리 (잠정)', 'CB Consumer Confidence': '소비자신뢰지수',
    'Employment Cost Index q/q': '고용비용지수', 'Flash Manufacturing PMI': '제조업 PMI (속보)', 'Flash Services PMI': '서비스업 PMI (속보)',
}


def ff_title(en):
    if en in FF_KO:
        return FF_KO[en]
    if re.match(r'Fed Chair \w+ (Speaks|Testifies)', en):
        return '연준 의장 발언'
    return en


def read_ff():
    out = []
    for e in json.loads(fetch(FF_WEEK)):
        if e.get('country') == 'USD' and e.get('impact') == 'High':
            out.append({'t': iso(datetime.fromisoformat(e['date'])), 'kind': 'data', 'ko': ff_title(e.get('title', '')),
                        'en': e.get('title', ''), 'fc': e.get('forecast', ''), 'prev': e.get('previous', '')})
    return out


def collect_calendar(now, prev, errors):
    """세 곳의 일정을 합친다. 한 곳이 실패하면 이전 결과에서 그 출처의 일정만 가져온다."""
    events = []
    for src, fn in (('ff', read_ff), ('fed', lambda: read_fomc(now)), ('bea', lambda: read_bea(now))):
        try:
            got = fn()
        except Exception as e:
            errors['cal:' + src] = str(e)[:120]
            got = [x for x in prev.get('cal', []) if x.get('from') == src]
        for x in got:
            x['from'] = src
        events += got
    week = [x for x in events if x['from'] == 'ff']

    def covered(x, pattern):                        # 이번 주 지표 목록에 같은 날 같은 일정이 있으면 겹친다
        return any(re.search(pattern, w['en']) and abs((datetime.fromisoformat(w['t'][:-1]) - datetime.fromisoformat(x['t'][:-1])).days) < 1 for w in week)

    out = []
    for x in events:
        if x['from'] == 'fed' and covered(x, r'Federal Funds Rate'):
            continue
        if x['from'] == 'bea' and covered(x, r'PCE' if 'PCE' in x['ko'] else r'GDP'):
            continue
        if iso(now - timedelta(hours=6)) <= x['t'] <= iso(now + timedelta(days=150)):
            out.append(x)
    out.sort(key=lambda x: x['t'])
    fomc = [x for x in out if x['from'] == 'fed'][:3]
    return [x for x in out if x['from'] != 'fed' or x in fomc]


# ── 실행 ───────────────────────────────────────────────────────
def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--prev', help='이전 news.json (번역을 이어 쓰고, 실패한 부분을 채운다)')
    ap.add_argument('--out', required=True)
    ap.add_argument('--max-translate', type=int, default=MAX_TRANSLATE)
    a = ap.parse_args()

    prev = {}
    if a.prev:
        try:
            with open(a.prev, encoding='utf-8') as f:
                prev = json.load(f)
        except (OSError, ValueError):
            prev = {}
    now, errors = datetime.now(UTC), {}

    news = collect_news(now, prev, errors)
    tr = translate(news, a.max_translate)
    cal = collect_calendar(now, prev, errors)
    out = {'v': 1, 'at': iso(now), 'news': news, 'tr': tr, 'cal': cal}
    for key, fn in (('etf', read_etf), ('fng', read_fng)):
        try:
            out[key] = dict(fn(), at=iso(now))
        except Exception as e:
            errors[key] = str(e)[:120]
            if prev.get(key):
                out[key] = prev[key]                # 받은 시각(at)은 예전 그대로 둔다
    out['errors'] = errors

    with open(a.out, 'w', encoding='utf-8') as f:
        json.dump(out, f, ensure_ascii=False, separators=(',', ':'))
    print(f"헤드라인 {len(news)}건 (번역 {tr['ok']}건, 남음 {tr['left']}건), 일정 {len(cal)}건, "
          f"ETF {'있음' if 'etf' in out else '없음'}, 공포탐욕 {'있음' if 'fng' in out else '없음'}, 오류 {len(errors)}건")
    for k, v in errors.items():
        print('  오류', k, v)
    return 0


if __name__ == '__main__':
    sys.exit(main())
