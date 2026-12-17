import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeSymbol, toEastmoneySecid, toTencentCode, toSinaCode, toYahooSymbol } from '../scripts/symbols.mjs';
import { calcMA, analyzeTrendBars, analyzeMarketSnapshot } from '../scripts/analyzer.mjs';
import { buildProviderOrder } from '../scripts/providers.mjs';
import { buildFeishuCard } from '../scripts/notify-feishu.mjs';
import { computeTechnicalSummary } from '../functions/api/ai-analyze.js';
import { buildSnapshotFingerprint, extractJsonObject, buildFallbackInsight } from '../scripts/ai-insight.mjs';

test('symbol normalization and multi-source mapping', () => {
  assert.equal(normalizeSymbol('600519'), 'sh600519');
  assert.equal(normalizeSymbol('300750'), 'sz300750');
  assert.equal(normalizeSymbol('899050'), 'bj899050');
  assert.equal(toEastmoneySecid('sh000001'), '1.000001');
  assert.equal(toEastmoneySecid('sz399001'), '0.399001');
  assert.equal(toTencentCode('usIXIC'), 'usIXIC');
  assert.equal(toSinaCode('usINX'), 'gb_$inx');
  assert.equal(toYahooSymbol('sh000001'), '000001.SS');
});

test('provider failover ordering respects primary source', () => {
  assert.deepEqual(buildProviderOrder('tencent', true), ['tencent', 'eastmoney', 'sina', 'yahoo']);
  assert.deepEqual(buildProviderOrder('sina', false), ['sina']);
});

test('trend bar analysis calculates MA5 and non-new-low days', () => {
  const bars = [
    { date: '2026-12-10', open: 3600, close: 3590, high: 3610, low: 3580 },
    { date: '2026-12-11', open: 3590, close: 3585, high: 3600, low: 3560 },
    { date: '2026-12-12', open: 3585, close: 3605, high: 3615, low: 3570 },
    { date: '2026-12-13', open: 3605, close: 3620, high: 3630, low: 3595 },
    { date: '2026-12-14', open: 3620, close: 3630, high: 3640, low: 3610 }
  ];
  assert.equal(calcMA(bars, 5), 3606);
  const trend = analyzeTrendBars(bars);
  assert.equal(trend.nonNewLowDays, 3);
  assert.equal(trend.consecutiveUpDays, 3);
});

test('market snapshot analyzer generates turnover and stabilization signals', () => {
  const analysis = analyzeMarketSnapshot({
    quotes: {
      sh000001: { price: 3627.56, prevClose: 3632.59, open: 3615.52, changePct: -0.14, amount: 6.49e11 },
      sz399001: { price: 11800, prevClose: 11850, open: 11790, changePct: -0.42, amount: 7.51e11 },
      sz399006: { price: 2400, prevClose: 2420, open: 2395, changePct: -0.83, amount: 3e11 },
      sh000300: { price: 4100, prevClose: 4110, open: 4095, changePct: -0.24 }
    },
    klinesBySymbol: {},
    sessionMode: 'close'
  });

  assert.equal(analysis.totalAmountTrillion, 1.4);
  assert.ok(analysis.signals.some((s) => s.title.includes('1.5 万亿以下')));
});

test('feishu card builder produces valid interactive card payload', () => {
  const card = buildFeishuCard({
    date: '2026-12-15',
    sessionMode: 'close',
    analysis: { sessionLabel: '全天收盘复盘', mood: '震荡分化', avgCorePct: -0.4, totalAmountTrillion: 1.4, openGapLabel: '低开 -0.47%', signals: [] },
    aShareIndices: [{ name: '上证指数', price: 3627.56, changePct: -0.14 }],
    globalIndices: [{ name: '标普500', price: 6984.58, changePct: -1.15 }],
    watchlist: [{ name: '标普500ETF', price: 2.54, changePct: -0.12 }]
  });
  assert.equal(card.msg_type, 'interactive');
  assert.ok(card.card.header.title.content.includes('2026-12-15'));
});

test('AI technical summary computes MA5/MA20/RSI and support/resistance', () => {
  const bars = Array.from({ length: 20 }, (_, i) => ({
    date: `2026-12-${String(i + 1).padStart(2, '0')}`,
    open: 3600 + i,
    close: 3605 + i * 2,
    high: 3615 + i * 2,
    low: 3595 + i
  }));
  const res = computeTechnicalSummary({ symbol: 'sh000001', name: '上证指数', price: 3643, changePct: 0.5 }, bars);
  assert.ok(res.indicators.ma5 > res.indicators.ma20);
  assert.ok(res.indicators.rsi14 > 50);
  assert.ok(res.quantReport.includes('上证指数'));
});

test('ai-insight fingerprint dedup, JSON extraction, and fallback', () => {
  const sample = {
    date: '2026-12-17',
    sessionMode: 'close',
    aShareIndices: [{ price: 3622 }, { price: 10800 }],
    watchlist: [{ name: '标普500ETF', price: 2.51, changePct: -1.14 }],
    analysis: { sessionLabel: '全天收盘复盘', mood: '震荡分化', avgCorePct: 0.1, totalAmountTrillion: 1.4, totalAmountYi: 14000, signals: [], principles: [] }
  };
  assert.equal(buildSnapshotFingerprint(sample), '2026-12-17|close|3622|10800|14000');
  const parsed = extractJsonObject('```json\n{"summary":"ok","strategyList":[]}\n```');
  assert.equal(parsed.summary, 'ok');
  const fb = buildFallbackInsight(sample, 'test');
  assert.equal(fb.mode, 'quant-fallback');
  assert.equal(fb.strategyList.length, 1);
});
