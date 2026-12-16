/**
 * 多方股票数据源适配器引擎（零外部依赖，兼容 Node 22 与 Cloudflare Workers/Pages Functions）。
 * 内置：东方财富 (eastmoney)、腾讯财经 (tencent)、新浪财经 (sina)、Yahoo Finance (yahoo) 与自定义代理。
 */
import {
  normalizeSymbol,
  toEastmoneySecid,
  toTencentCode,
  toSinaCode,
  toYahooSymbol,
  fromEastmoneySecid,
  PROVIDER_CATALOG
} from './symbols.mjs';

const DEFAULT_TIMEOUT_MS = 2800;

function toNum(v, fallback = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function round2(v) {
  return Math.round(toNum(v) * 100) / 100;
}

function decodeGbk(buffer) {
  try {
    return new TextDecoder('gbk').decode(buffer);
  } catch {
    return new TextDecoder('utf-8').decode(buffer);
  }
}

export function buildProviderOrder(primary = 'eastmoney', failover = true) {
  const all = PROVIDER_CATALOG.map((p) => p.id);
  const head = all.includes(primary) ? primary : 'eastmoney';
  if (!failover) return [head];
  return [head, ...all.filter((id) => id !== head)];
}

/* ==================== 1. 东方财富 (Eastmoney) ==================== */
async function fetchQuotesEastmoney(symbols, customBaseUrl) {
  const secids = symbols.map(toEastmoneySecid);
  const base = customBaseUrl ? customBaseUrl.replace(/\/$/, '') : 'https://push2.eastmoney.com';
  const url = `${base}/api/qt/ulist.np/get?fltt=2&fields=f12,f13,f14,f2,f3,f4,f5,f6,f15,f16,f17,f18&secids=${encodeURIComponent(secids.join(','))}`;
  const res = await fetch(url, {
    headers: { 'User-Agent': 'Mozilla/5.0' },
    signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS)
  });
  if (!res.ok) throw new Error(`Eastmoney HTTP ${res.status}`);
  const json = await res.json();
  const diff = json?.data?.diff || [];
  const map = new Map();
  for (const item of diff) {
    if (!item || item.f2 === '-' || item.f2 == null) continue;
    const secid = `${item.f13}.${item.f12}`;
    const symbol = fromEastmoneySecid(secid);
    const price = toNum(item.f2);
    const prevClose = toNum(item.f18);
    const change = toNum(item.f4, round2(price - prevClose));
    const changePct = toNum(item.f3, prevClose ? round2(((price - prevClose) / prevClose) * 100) : 0);
    map.set(symbol, {
      symbol,
      code: item.f12,
      name: item.f14 || symbol,
      price,
      prevClose,
      open: toNum(item.f17, price),
      high: toNum(item.f15, price),
      low: toNum(item.f16, price),
      change,
      changePct,
      volume: toNum(item.f5),
      amount: toNum(item.f6),
      source: 'eastmoney',
      updatedAt: new Date().toISOString()
    });
  }
  return map;
}

async function fetchKlineEastmoney(symbol, days = 60) {
  const secid = toEastmoneySecid(symbol);
  const url = `https://push2his.eastmoney.com/api/qt/stock/kline/get?secid=${encodeURIComponent(secid)}&fields1=f1,f2,f3,f4,f5,f6&fields2=f51,f52,f53,f54,f55,f56,f57,f58&klt=101&fqt=1&end=20500101&lmt=${Math.min(Math.max(days, 5), 250)}`;
  const res = await fetch(url, {
    headers: { 'User-Agent': 'Mozilla/5.0' },
    signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS)
  });
  if (!res.ok) throw new Error(`Eastmoney Kline HTTP ${res.status}`);
  const json = await res.json();
  const klines = json?.data?.klines || [];
  if (!klines.length) throw new Error('Eastmoney Kline empty');
  return {
    symbol: normalizeSymbol(symbol),
    name: json?.data?.name || symbol,
    source: 'eastmoney',
    bars: klines.map((line) => {
      const [date, open, close, high, low, volume, amount, amplitude] = line.split(',');
      return {
        date,
        open: toNum(open),
        close: toNum(close),
        high: toNum(high),
        low: toNum(low),
        volume: toNum(volume),
        amount: toNum(amount),
        amplitude: toNum(amplitude)
      };
    })
  };
}

async function searchEastmoney(query) {
  const url = `https://searchapi.eastmoney.com/api/suggest/get?input=${encodeURIComponent(query)}&type=14&count=12`;
  const res = await fetch(url, {
    headers: { 'User-Agent': 'Mozilla/5.0' },
    signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS)
  });
  if (!res.ok) throw new Error(`Eastmoney Search HTTP ${res.status}`);
  const json = await res.json();
  const rows = json?.QuotationCodeTable?.Data || [];
  return rows
    .filter((r) => r.QuoteID && r.Code)
    .map((r) => ({
      symbol: fromEastmoneySecid(r.QuoteID),
      code: r.Code,
      name: r.Name,
      marketType: r.SecurityTypeName || r.Classify || '股票',
      pinyin: r.PinYin || '',
      source: 'eastmoney'
    }));
}

/* ==================== 2. 腾讯财经 (Tencent) ==================== */
async function fetchQuotesTencent(symbols) {
  const codes = symbols.map(toTencentCode);
  const url = `https://qt.gtimg.cn/q=${encodeURIComponent(codes.join(','))}`;
  const res = await fetch(url, {
    headers: { 'User-Agent': 'Mozilla/5.0' },
    signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS)
  });
  if (!res.ok) throw new Error(`Tencent HTTP ${res.status}`);
  const text = decodeGbk(await res.arrayBuffer());
  const map = new Map();
  const lines = text.split('\n').filter((l) => l.includes('="'));
  for (const line of lines) {
    const match = line.match(/^v_([^=]+)="([^"]*)";?/);
    if (!match) continue;
    const rawCode = match[1];
    const parts = match[2].split('~');
    if (parts.length < 35) continue;
    const symbol = normalizeSymbol(rawCode);
    const price = toNum(parts[3]);
    const prevClose = toNum(parts[4]);
    const open = toNum(parts[5], price);
    const change = toNum(parts[31], round2(price - prevClose));
    const changePct = toNum(parts[32], prevClose ? round2(((price - prevClose) / prevClose) * 100) : 0);
    const high = toNum(parts[33], price);
    const low = toNum(parts[34], price);
    const volume = toNum(parts[36] || parts[6]);
    const amount = toNum(parts[37]) * 10000; // 腾讯成交额字段单位多为万元
    map.set(symbol, {
      symbol,
      code: parts[2] || symbol,
      name: parts[1] || symbol,
      price,
      prevClose,
      open,
      high,
      low,
      change,
      changePct,
      volume,
      amount,
      source: 'tencent',
      updatedAt: new Date().toISOString()
    });
  }
  return map;
}

async function fetchKlineTencent(symbol, days = 60) {
  const txCode = toTencentCode(symbol);
  const url = `https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param=${encodeURIComponent(txCode)},day,,,${Math.min(Math.max(days, 5), 250)},qfq`;
  const res = await fetch(url, {
    headers: { 'User-Agent': 'Mozilla/5.0' },
    signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS)
  });
  if (!res.ok) throw new Error(`Tencent Kline HTTP ${res.status}`);
  const json = await res.json();
  const stockNode = json?.data?.[txCode];
  const rawBars = stockNode?.qfqday || stockNode?.day || [];
  if (!rawBars.length) throw new Error('Tencent Kline empty');
  const qtName = stockNode?.qt?.[txCode]?.[1] || symbol;
  return {
    symbol: normalizeSymbol(symbol),
    name: qtName,
    source: 'tencent',
    bars: rawBars.map((b) => ({
      date: b[0],
      open: toNum(b[1]),
      close: toNum(b[2]),
      high: toNum(b[3]),
      low: toNum(b[4]),
      volume: toNum(b[5]),
      amount: 0,
      amplitude: toNum(b[1]) ? round2(((toNum(b[3]) - toNum(b[4])) / toNum(b[1])) * 100) : 0
    }))
  };
}

async function searchTencent(query) {
  const url = `https://smartbox.gtimg.cn/s3/?q=${encodeURIComponent(query)}&t=all`;
  const res = await fetch(url, {
    headers: { 'User-Agent': 'Mozilla/5.0' },
    signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS)
  });
  if (!res.ok) throw new Error(`Tencent Search HTTP ${res.status}`);
  const text = await res.text();
  const match = text.match(/v_hint="([^"]*)"/);
  if (!match || !match[1] || match[1] === 'N') return [];
  return match[1]
    .split('^')
    .filter(Boolean)
    .slice(0, 12)
    .map((row) => {
      const [mkt, code, name, pinyin, type] = row.split('~');
      const decodedName = name.replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
      return {
        symbol: normalizeSymbol(`${mkt}${code}`),
        code,
        name: decodedName,
        marketType: `${mkt.toUpperCase()} · ${type || '证券'}`,
        pinyin: pinyin || '',
        source: 'tencent'
      };
    });
}

/* ==================== 3. 新浪财经 (Sina) ==================== */
async function fetchQuotesSina(symbols) {
  const codePairs = symbols.map((s) => ({ symbol: normalizeSymbol(s), sina: toSinaCode(s) }));
  const url = `https://hq.sinajs.cn/list=${codePairs.map((p) => p.sina).join(',')}`;
  const res = await fetch(url, {
    headers: {
      Referer: 'https://finance.sina.com.cn',
      'User-Agent': 'Mozilla/5.0'
    },
    signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS)
  });
  if (!res.ok) throw new Error(`Sina HTTP ${res.status}`);
  const text = decodeGbk(await res.arrayBuffer());
  const map = new Map();
  const lines = text.split('\n').filter((l) => l.includes('="'));
  for (const line of lines) {
    const match = line.match(/^var hq_str_([^=]+)="([^"]*)";?/);
    if (!match || !match[2]) continue;
    const sinaCode = match[1];
    const pair = codePairs.find((p) => p.sina === sinaCode);
    const symbol = pair ? pair.symbol : normalizeSymbol(sinaCode);
    const p = match[2].split(',');

    if (sinaCode.startsWith('gb_')) {
      const price = toNum(p[1]);
      const changePct = toNum(p[2]);
      const prevClose = toNum(p[26], changePct ? round2(price / (1 + changePct / 100)) : price);
      map.set(symbol, {
        symbol,
        code: symbol.slice(2),
        name: p[0] || symbol,
        price,
        prevClose,
        open: toNum(p[5], price),
        high: toNum(p[6], price),
        low: toNum(p[7], price),
        change: round2(price - prevClose),
        changePct,
        volume: toNum(p[10]),
        amount: 0,
        source: 'sina',
        updatedAt: new Date().toISOString()
      });
    } else if (sinaCode.startsWith('rt_hk')) {
      const price = toNum(p[6]);
      const prevClose = toNum(p[3]);
      map.set(symbol, {
        symbol,
        code: symbol.slice(2),
        name: p[1] || p[0] || symbol,
        price,
        prevClose,
        open: toNum(p[2], price),
        high: toNum(p[4], price),
        low: toNum(p[5], price),
        change: toNum(p[7], round2(price - prevClose)),
        changePct: toNum(p[8], prevClose ? round2(((price - prevClose) / prevClose) * 100) : 0),
        volume: toNum(p[12]),
        amount: toNum(p[11]),
        source: 'sina',
        updatedAt: new Date().toISOString()
      });
    } else if (p.length >= 10) {
      const open = toNum(p[1]);
      const prevClose = toNum(p[2]);
      const price = toNum(p[3]);
      map.set(symbol, {
        symbol,
        code: symbol.slice(2),
        name: p[0] || symbol,
        price,
        prevClose,
        open,
        high: toNum(p[4], price),
        low: toNum(p[5], price),
        change: round2(price - prevClose),
        changePct: prevClose ? round2(((price - prevClose) / prevClose) * 100) : 0,
        volume: toNum(p[8]),
        amount: toNum(p[9]),
        source: 'sina',
        updatedAt: new Date().toISOString()
      });
    }
  }
  return map;
}

async function searchSina(query) {
  const url = `https://suggest3.sinajs.cn/suggest/type=11,12,13,14,15,31,41&key=${encodeURIComponent(query)}`;
  const res = await fetch(url, {
    headers: { Referer: 'https://finance.sina.com.cn', 'User-Agent': 'Mozilla/5.0' },
    signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS)
  });
  if (!res.ok) throw new Error(`Sina Search HTTP ${res.status}`);
  const text = decodeGbk(await res.arrayBuffer());
  const match = text.match(/="([^"]*)"/);
  if (!match || !match[1]) return [];
  return match[1]
    .split(';')
    .filter(Boolean)
    .slice(0, 12)
    .map((row) => {
      const cols = row.split(',');
      return {
        symbol: normalizeSymbol(cols[3] || cols[2]),
        code: cols[2] || '',
        name: cols[4] || cols[0] || '',
        marketType: cols[1] === '31' ? '港股' : cols[1] === '41' ? '美股' : 'A股',
        pinyin: cols[5] || '',
        source: 'sina'
      };
    });
}

/* ==================== 4. Yahoo Finance ==================== */
async function fetchQuotesYahoo(symbols) {
  const map = new Map();
  await Promise.all(
    symbols.map(async (sym) => {
      try {
        const ySym = toYahooSymbol(sym);
        const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ySym)}?range=2d&interval=1d`;
        const res = await fetch(url, {
          headers: { 'User-Agent': 'Mozilla/5.0' },
          signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS)
        });
        if (!res.ok) return;
        const json = await res.json();
        const meta = json?.chart?.result?.[0]?.meta;
        if (!meta || !meta.regularMarketPrice) return;
        const price = toNum(meta.regularMarketPrice);
        const prevClose = toNum(meta.chartPreviousClose || meta.previousClose, price);
        map.set(normalizeSymbol(sym), {
          symbol: normalizeSymbol(sym),
          code: ySym,
          name: meta.shortName || meta.symbol || sym,
          price,
          prevClose,
          open: toNum(meta.regularMarketDayHigh ? price : price),
          high: toNum(meta.regularMarketDayHigh, price),
          low: toNum(meta.regularMarketDayLow, price),
          change: round2(price - prevClose),
          changePct: prevClose ? round2(((price - prevClose) / prevClose) * 100) : 0,
          volume: toNum(meta.regularMarketVolume),
          amount: 0,
          source: 'yahoo',
          updatedAt: new Date().toISOString()
        });
      } catch {
        // ignore single symbol failure
      }
    })
  );
  return map;
}

async function fetchKlineYahoo(symbol, days = 60) {
  const ySym = toYahooSymbol(symbol);
  const range = days <= 30 ? '1mo' : days <= 90 ? '3mo' : '6mo';
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ySym)}?range=${range}&interval=1d`;
  const res = await fetch(url, {
    headers: { 'User-Agent': 'Mozilla/5.0' },
    signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS)
  });
  if (!res.ok) throw new Error(`Yahoo Kline HTTP ${res.status}`);
  const json = await res.json();
  const result = json?.chart?.result?.[0];
  if (!result?.timestamp?.length) throw new Error('Yahoo Kline empty');
  const quote = result.indicators?.quote?.[0] || {};
  const bars = [];
  for (let i = 0; i < result.timestamp.length; i += 1) {
    const close = toNum(quote.close?.[i]);
    if (!close) continue;
    const open = toNum(quote.open?.[i], close);
    const high = toNum(quote.high?.[i], close);
    const low = toNum(quote.low?.[i], close);
    bars.push({
      date: new Date(result.timestamp[i] * 1000).toISOString().slice(0, 10),
      open: round2(open),
      close: round2(close),
      high: round2(high),
      low: round2(low),
      volume: toNum(quote.volume?.[i]),
      amount: 0,
      amplitude: open ? round2(((high - low) / open) * 100) : 0
    });
  }
  return {
    symbol: normalizeSymbol(symbol),
    name: result.meta?.shortName || symbol,
    source: 'yahoo',
    bars: bars.slice(-days)
  };
}

/* ==================== 统一多源调度入口 ==================== */

const QUOTE_HANDLERS = {
  eastmoney: fetchQuotesEastmoney,
  tencent: fetchQuotesTencent,
  sina: fetchQuotesSina,
  yahoo: fetchQuotesYahoo
};

const KLINE_HANDLERS = {
  eastmoney: fetchKlineEastmoney,
  tencent: fetchKlineTencent,
  yahoo: fetchKlineYahoo
};

const SEARCH_HANDLERS = {
  eastmoney: searchEastmoney,
  tencent: searchTencent,
  sina: searchSina
};

export async function fetchQuotes(symbols, options = {}) {
  const { primarySource = 'eastmoney', failover = true, customBaseUrl = '' } = options;
  const normalized = [...new Set(symbols.map(normalizeSymbol).filter(Boolean))];
  const order = buildProviderOrder(primarySource, failover);
  const merged = new Map();
  const trace = [];
  let missing = [...normalized];

  for (const providerId of order) {
    if (missing.length === 0) break;
    const handler = QUOTE_HANDLERS[providerId];
    if (!handler) continue;
    const started = Date.now();
    try {
      const part = await handler(missing, providerId === primarySource ? customBaseUrl : '');
      for (const [sym, data] of part.entries()) {
        if (!merged.has(sym)) merged.set(sym, data);
      }
      trace.push({ provider: providerId, ok: true, count: part.size, latencyMs: Date.now() - started });
      missing = normalized.filter((s) => !merged.has(s));
    } catch (err) {
      trace.push({ provider: providerId, ok: false, error: err.message, latencyMs: Date.now() - started });
    }
  }

  return {
    quotes: Object.fromEntries(merged.entries()),
    trace,
    missing
  };
}

export async function fetchKline(symbol, options = {}) {
  const { days = 60, primarySource = 'eastmoney', failover = true } = options;
  const order = buildProviderOrder(primarySource, failover).filter((p) => KLINE_HANDLERS[p]);
  const errors = [];
  for (const providerId of order) {
    try {
      const res = await KLINE_HANDLERS[providerId](symbol, days);
      if (res?.bars?.length) return res;
    } catch (err) {
      errors.push(`${providerId}: ${err.message}`);
    }
  }
  throw new Error(`无法获取 ${symbol} 的 K 线数据 (${errors.join('; ')})`);
}

export async function searchStocks(query, options = {}) {
  const { primarySource = 'eastmoney', failover = true } = options;
  const q = String(query || '').trim();
  if (!q) return { items: [], source: primarySource };
  const order = buildProviderOrder(primarySource, failover).filter((p) => SEARCH_HANDLERS[p]);
  const errors = [];
  for (const providerId of order) {
    try {
      const items = await SEARCH_HANDLERS[providerId](q);
      if (items.length > 0) return { items, source: providerId };
    } catch (err) {
      errors.push(`${providerId}: ${err.message}`);
    }
  }
  return { items: [], source: order[0] || primarySource, errors };
}

export async function probeProviders() {
  const testSymbol = ['sh000001'];
  const results = await Promise.all(
    PROVIDER_CATALOG.map(async (meta) => {
      const started = Date.now();
      try {
        const handler = QUOTE_HANDLERS[meta.id];
        const map = await handler(testSymbol);
        const hit = map.get('sh000001');
        return {
          ...meta,
          status: hit ? 'healthy' : 'degraded',
          latencyMs: Date.now() - started,
          samplePrice: hit?.price ?? null
        };
      } catch (err) {
        return {
          ...meta,
          status: 'down',
          latencyMs: Date.now() - started,
          error: err.message
        };
      }
    })
  );
  return results;
}
