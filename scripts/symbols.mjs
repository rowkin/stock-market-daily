/**
 * 标准化指数与默认自选股注册表，以及多数据源（东方财富 / 腾讯 / 新浪 / Yahoo）代码映射工具。
 */

export const A_SHARE_INDICES = [
  { symbol: 'sh000001', name: '上证指数', market: 'CN', group: 'a-share', short: '沪指' },
  { symbol: 'sz399001', name: '深证成指', market: 'CN', group: 'a-share', short: '深成' },
  { symbol: 'sz399006', name: '创业板指', market: 'CN', group: 'a-share', short: '创业板' },
  { symbol: 'sh000688', name: '科创50', market: 'CN', group: 'a-share', short: '科创50' },
  { symbol: 'sh000300', name: '沪深300', market: 'CN', group: 'a-share', short: '沪深300' },
  { symbol: 'sh000905', name: '中证500', market: 'CN', group: 'a-share', short: '中证500' },
  { symbol: 'bj899050', name: '北证50', market: 'CN', group: 'a-share', short: '北证50' }
];

export const GLOBAL_INDICES = [
  { symbol: 'hkHSI', name: '恒生指数', market: 'HK', group: 'global', short: '恒指' },
  { symbol: 'hkHSTECH', name: '恒生科技', market: 'HK', group: 'global', short: '恒科' },
  { symbol: 'usINX', name: '标普500', market: 'US', group: 'global', short: '标普' },
  { symbol: 'usIXIC', name: '纳斯达克', market: 'US', group: 'global', short: '纳指' },
  { symbol: 'usDJI', name: '道琼斯', market: 'US', group: 'global', short: '道指' }
];

export const DEFAULT_WATCHLIST = [
  { symbol: 'sh513500', name: '标普500ETF', market: 'CN', costPrice: null },
  { symbol: 'sh513130', name: '恒生科技ETF', market: 'CN', costPrice: null },
  { symbol: 'sh600519', name: '贵州茅台', market: 'CN', costPrice: null },
  { symbol: 'sz300750', name: '宁德时代', market: 'CN', costPrice: null },
  { symbol: 'sz002594', name: '比亚迪', market: 'CN', costPrice: null },
  { symbol: 'sh688981', name: '中芯国际', market: 'CN', costPrice: null }
];

export const PROVIDER_CATALOG = [
  {
    id: 'eastmoney',
    name: '东方财富 (Eastmoney)',
    description: 'A股/港股/全球指数全量行情，支持两市成交额、前复权 K 线与全市场搜索',
    supports: ['quote', 'kline', 'search']
  },
  {
    id: 'tencent',
    name: '腾讯财经 (Tencent)',
    description: '高可用低延迟批量行情接口，支持 A股/港股/美股行情、K线与 Smartbox 搜索',
    supports: ['quote', 'kline', 'search']
  },
  {
    id: 'sina',
    name: '新浪财经 (Sina)',
    description: '经典老牌实时行情源，支持 A股/港股/美股实时快照与快速联想搜索',
    supports: ['quote', 'search']
  },
  {
    id: 'yahoo',
    name: 'Yahoo Finance',
    description: '全球市场与美港股指数权威备源，适合海外指数与跨市场趋势兜底',
    supports: ['quote', 'kline']
  }
];

const SPECIAL_EM_MAP = {
  hkHSI: '100.HSI',
  hkHSTECH: '124.HSTECH',
  usINX: '100.SPX',
  usIXIC: '100.NDX',
  usDJI: '100.DJIA'
};

const SPECIAL_SINA_MAP = {
  hkHSI: 'rt_hkHSI',
  hkHSTECH: 'rt_hkHSTECH',
  usINX: 'gb_$inx',
  usIXIC: 'gb_ixic',
  usDJI: 'gb_dji'
};

const SPECIAL_YAHOO_MAP = {
  sh000001: '000001.SS',
  sh000300: '000300.SS',
  sh000688: '000688.SS',
  sh000905: '000905.SS',
  sz399001: '399001.SZ',
  sz399006: '399006.SZ',
  hkHSI: '^HSI',
  hkHSTECH: 'HSTECH.HK',
  usINX: '^GSPC',
  usIXIC: '^IXIC',
  usDJI: '^DJI'
};

export function normalizeSymbol(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (/^(sh|sz|bj)\d{6}$/i.test(s)) return s.toLowerCase();
  if (/^(hk|us)[A-Za-z0-9._-]+$/i.test(s)) {
    return s.slice(0, 2).toLowerCase() + s.slice(2).toUpperCase();
  }
  if (/^\d{6}$/.test(s)) {
    if (s.startsWith('6') || s.startsWith('5')) return `sh${s}`;
    if (s.startsWith('8') || s.startsWith('4')) return `bj${s}`;
    return `sz${s}`;
  }
  if (/^\d{5}$/.test(s)) return `hk${s}`;
  if (/^[A-Za-z]{1,6}$/.test(s)) return `us${s.toUpperCase()}`;
  return s;
}

export function toEastmoneySecid(symbol) {
  const norm = normalizeSymbol(symbol);
  if (SPECIAL_EM_MAP[norm]) return SPECIAL_EM_MAP[norm];
  if (norm.startsWith('sh')) return `1.${norm.slice(2)}`;
  if (norm.startsWith('sz') || norm.startsWith('bj')) return `0.${norm.slice(2)}`;
  if (norm.startsWith('hk')) return `116.${norm.slice(2)}`;
  if (norm.startsWith('us')) return `105.${norm.slice(2)}`;
  return norm;
}

export function toTencentCode(symbol) {
  const norm = normalizeSymbol(symbol);
  if (norm.startsWith('us')) {
    const code = norm.slice(2);
    return `us${code}`;
  }
  return norm;
}

export function toSinaCode(symbol) {
  const norm = normalizeSymbol(symbol);
  if (SPECIAL_SINA_MAP[norm]) return SPECIAL_SINA_MAP[norm];
  if (norm.startsWith('hk')) return `rt_hk${norm.slice(2)}`;
  if (norm.startsWith('us')) return `gb_${norm.slice(2).toLowerCase()}`;
  return norm;
}

export function toYahooSymbol(symbol) {
  const norm = normalizeSymbol(symbol);
  if (SPECIAL_YAHOO_MAP[norm]) return SPECIAL_YAHOO_MAP[norm];
  if (norm.startsWith('sh')) return `${norm.slice(2)}.SS`;
  if (norm.startsWith('sz')) return `${norm.slice(2)}.SZ`;
  if (norm.startsWith('hk')) return `${norm.slice(2).replace(/^0+/, '').padStart(4, '0')}.HK`;
  if (norm.startsWith('us')) return norm.slice(2);
  return norm;
}

export function fromEastmoneySecid(secid) {
  for (const [k, v] of Object.entries(SPECIAL_EM_MAP)) {
    if (v === secid) return k;
  }
  const [mkt, code] = String(secid).split('.');
  if (mkt === '1') return `sh${code}`;
  if (mkt === '0') {
    return code.startsWith('8') || code.startsWith('4') ? `bj${code}` : `sz${code}`;
  }
  if (mkt === '116') return `hk${code}`;
  if (mkt === '105' || mkt === '106' || mkt === '107') return `us${code}`;
  return secid;
}
