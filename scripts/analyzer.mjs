/**
 * 大A与全球指数开盘/收盘分析引擎：
 * 计算两市成交额、高开/低开缺口、MA5/MA10/MA20 均线位置、连续创新低状态与企稳信号。
 */

function round2(v) {
  return Math.round(Number(v || 0) * 100) / 100;
}

export function calcMA(bars, period) {
  if (!Array.isArray(bars) || bars.length < period) return null;
  const slice = bars.slice(-period);
  const sum = slice.reduce((acc, b) => acc + Number(b.close || 0), 0);
  return round2(sum / period);
}

export function analyzeTrendBars(bars = []) {
  if (!bars.length) {
    return {
      ma5: null,
      ma10: null,
      ma20: null,
      ma60: null,
      nonNewLowDays: 0,
      consecutiveUpDays: 0,
      consecutiveDownDays: 0,
      positionSummary: '暂无足够K线数据'
    };
  }

  const ma5 = calcMA(bars, 5);
  const ma10 = calcMA(bars, 10);
  const ma20 = calcMA(bars, 20);
  const ma60 = calcMA(bars, 60);
  const latest = bars[bars.length - 1];

  // 计算连续不再创新低的天数（对比前一日最低价）
  let nonNewLowDays = 0;
  for (let i = bars.length - 1; i >= 1; i -= 1) {
    if (bars[i].low >= bars[i - 1].low) {
      nonNewLowDays += 1;
    } else {
      break;
    }
  }

  let consecutiveUpDays = 0;
  for (let i = bars.length - 1; i >= 1; i -= 1) {
    if (bars[i].close > bars[i - 1].close) consecutiveUpDays += 1;
    else break;
  }

  let consecutiveDownDays = 0;
  for (let i = bars.length - 1; i >= 1; i -= 1) {
    if (bars[i].close < bars[i - 1].close) consecutiveDownDays += 1;
    else break;
  }

  const price = latest.close;
  let positionSummary = '震荡整理';
  if (ma5 && ma20) {
    if (price > ma5 && ma5 > ma20) positionSummary = '多头排列（站上 MA5 与 MA20）';
    else if (price < ma5 && price > ma20) positionSummary = '回踩蓄势（跌破 MA5 仍在 MA20 上方）';
    else if (price > ma5 && price < ma20) positionSummary = '反抽修复（收复 MA5，上方承压 MA20）';
    else positionSummary = '弱势寻底（位于 MA5 与 MA20 下方）';
  }

  return {
    ma5,
    ma10,
    ma20,
    ma60,
    nonNewLowDays,
    consecutiveUpDays,
    consecutiveDownDays,
    positionSummary
  };
}

export function analyzeMarketSnapshot({ quotes, klinesBySymbol = {}, sessionMode = 'close' }) {
  const sh = quotes.sh000001 || {};
  const sz = quotes.sz399001 || {};
  const cyb = quotes.sz399006 || {};
  const hs300 = quotes.sh000300 || {};

  // 两市总成交额（元 -> 万亿元）
  const shAmount = Number(sh.amount || 0);
  const szAmount = Number(sz.amount || 0);
  const totalAmountYuan = shAmount + szAmount;
  const totalAmountTrillion = round2(totalAmountYuan / 1e12);
  const totalAmountYi = Math.round(totalAmountYuan / 1e8);

  // 上证开盘高开/低开分析
  const openGapPct = sh.prevClose ? round2(((sh.open - sh.prevClose) / sh.prevClose) * 100) : 0;
  let openGapLabel = '平开';
  if (openGapPct >= 0.3) openGapLabel = `高开 +${openGapPct}%`;
  else if (openGapPct <= -0.3) openGapLabel = `低开 ${openGapPct}%`;
  else openGapLabel = `微幅${openGapPct >= 0 ? '高开' : '低开'} ${openGapPct >= 0 ? '+' : ''}${openGapPct}%`;

  const shTrend = analyzeTrendBars(klinesBySymbol.sh000001?.bars || []);

  // 市场情绪判定
  const avgCorePct = round2(
    ([sh.changePct, sz.changePct, cyb.changePct].filter((v) => typeof v === 'number').reduce((a, b) => a + b, 0)) / 3
  );

  let mood = '震荡分化';
  let moodLevel = 'neutral';
  if (avgCorePct >= 1.2) {
    mood = '普涨放晴';
    moodLevel = 'bullish';
  } else if (avgCorePct >= 0.25) {
    mood = '温和偏强';
    moodLevel = 'bullish';
  } else if (avgCorePct <= -1.2) {
    mood = '显著承压';
    moodLevel = 'bearish';
  } else if (avgCorePct <= -0.25) {
    mood = '弱势震荡';
    moodLevel = 'bearish';
  }

  // 企稳与监控信号生成
  const signals = [];
  if (totalAmountTrillion > 0) {
    if (totalAmountTrillion < 1.5) {
      signals.push({
        type: 'info',
        title: `两市成交额 ${totalAmountTrillion} 万亿（缩量至 1.5 万亿以下）`,
        detail: '抛压逐步减轻但增量资金尚待观望，重点关注核心宽基放量信号。'
      });
    } else if (totalAmountTrillion >= 2.0) {
      signals.push({
        type: 'bullish',
        title: `两市成交额 ${totalAmountTrillion} 万亿（活跃放量）`,
        detail: '交投活跃度高，主线板块承接力度强，需留意高位分歧节奏。'
      });
    } else {
      signals.push({
        type: 'bullish',
        title: `两市成交额 ${totalAmountTrillion} 万亿（健康换手区间）`,
        detail: '量能维持在 1.5 万亿–2.0 万亿合理区间，结构性机会较多。'
      });
    }
  }

  if (shTrend.nonNewLowDays >= 2) {
    signals.push({
      type: 'bullish',
      title: `上证连续 ${shTrend.nonNewLowDays} 日不再创新低`,
      detail: '短线止跌企稳信号出现，可结合 5 日均线得失观察右侧确认。'
    });
  } else if (shTrend.consecutiveDownDays >= 2) {
    signals.push({
      type: 'warning',
      title: `上证连续 ${shTrend.consecutiveDownDays} 日回调`,
      detail: '避免在情绪最低点恐慌割肉，等待放量阳线或连续不创新低企稳信号。'
    });
  }

  if (shTrend.ma20 && sh.price) {
    const diffMa20 = round2(((sh.price - shTrend.ma20) / shTrend.ma20) * 100);
    signals.push({
      type: diffMa20 >= 0 ? 'bullish' : 'warning',
      title: `沪指相对 MA20 (${shTrend.ma20}) 偏离 ${diffMa20 >= 0 ? '+' : ''}${diffMa20}%`,
      detail: shTrend.positionSummary
    });
  }

  const principles = [
    '不要在恐慌情绪最低点盲目割肉，区分指数系统性回调与基本面恶化。',
    '分批定投 / 网格加仓：优先锚定沪深300、标普500ETF、恒生科技ETF 等宽基指数。',
    '结合两市量能（1.5 万亿分水岭）与连续 2 日不创新低信号确认右侧企稳。'
  ];

  return {
    sessionMode,
    sessionLabel: sessionMode === 'open' ? '早盘开盘简报' : '全天收盘复盘',
    mood,
    moodLevel,
    avgCorePct,
    openGapPct,
    openGapLabel,
    totalAmountYi,
    totalAmountTrillion,
    shanghai: {
      price: sh.price ?? null,
      changePct: sh.changePct ?? null,
      trend: shTrend
    },
    hs300: {
      price: hs300.price ?? null,
      changePct: hs300.changePct ?? null
    },
    signals,
    principles,
    disclaimer: '以上分析基于公开行情数据自动生成，仅供参考，不构成任何投资建议。市场有风险，投资需谨慎。'
  };
}
