/**
 * 定时数据采集脚本：抓取大A指数、全球常见指数与默认关注股实时行情及 K 线，
 * 生成当日开盘/收盘分析快照并归档至 data/daily/YYYY-MM-DD.json。
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { A_SHARE_INDICES, GLOBAL_INDICES, DEFAULT_WATCHLIST } from './symbols.mjs';
import { fetchQuotes, fetchKline, probeProviders } from './providers.mjs';
import { analyzeMarketSnapshot } from './analyzer.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT_DIR, 'data');
const DAILY_DIR = path.join(DATA_DIR, 'daily');

function getBeijingTimeParts() {
  const now = new Date();
  const cst = new Date(now.getTime() + 8 * 3600 * 1000);
  return {
    date: cst.toISOString().slice(0, 10),
    hour: cst.getUTCHours(),
    iso: now.toISOString(),
    cstDisplay: cst.toISOString().replace('T', ' ').slice(0, 19) + ' CST'
  };
}

function resolveSessionMode(cstHour) {
  const envMode = (process.env.SESSION_MODE || 'auto').toLowerCase();
  if (envMode === 'open' || envMode === 'close') return envMode;
  return cstHour < 13 ? 'open' : 'close';
}

async function main() {
  await fs.mkdir(DAILY_DIR, { recursive: true });
  const primarySource = process.env.PRIMARY_DATA_SOURCE || 'eastmoney';
  const timeInfo = getBeijingTimeParts();
  const sessionMode = resolveSessionMode(timeInfo.hour);

  const allSymbols = [
    ...A_SHARE_INDICES.map((i) => i.symbol),
    ...GLOBAL_INDICES.map((i) => i.symbol),
    ...DEFAULT_WATCHLIST.map((w) => w.symbol)
  ];

  console.log(`[crawl] 开始采集 (${timeInfo.cstDisplay}, 模式=${sessionMode}, 主源=${primarySource})...`);
  const [{ quotes, trace, missing }, providerHealth] = await Promise.all([
    fetchQuotes(allSymbols, { primarySource, failover: true }),
    probeProviders()
  ]);

  // 采集核心指数 K 线（用于均线位置与连续企稳信号计算）
  const klineTargets = ['sh000001', 'sz399001', 'sz399006', 'sh000300', 'hkHSTECH', 'usINX'];
  const klinesBySymbol = {};
  await Promise.all(
    klineTargets.map(async (sym) => {
      try {
        klinesBySymbol[sym] = await fetchKline(sym, { days: 60, primarySource, failover: true });
      } catch (err) {
        console.warn(`[crawl] K线获取失败 ${sym}: ${err.message}`);
      }
    })
  );

  const analysis = analyzeMarketSnapshot({ quotes, klinesBySymbol, sessionMode });

  const snapshot = {
    sessionMode,
    capturedAt: timeInfo.iso,
    capturedAtCst: timeInfo.cstDisplay,
    primarySource,
    trace,
    missing,
    analysis,
    aShareIndices: A_SHARE_INDICES.map((meta) => ({
      ...meta,
      ...(quotes[meta.symbol] || { price: null, changePct: null })
    })),
    globalIndices: GLOBAL_INDICES.map((meta) => ({
      ...meta,
      ...(quotes[meta.symbol] || { price: null, changePct: null })
    })),
    watchlist: DEFAULT_WATCHLIST.map((meta) => ({
      ...meta,
      ...(quotes[meta.symbol] || { price: null, changePct: null })
    })),
    klines: klinesBySymbol
  };

  const dailyFile = path.join(DAILY_DIR, `${timeInfo.date}.json`);
  let dayRecord = { date: timeInfo.date, openSnapshot: null, closeSnapshot: null, latest: null };
  try {
    dayRecord = JSON.parse(await fs.readFile(dailyFile, 'utf8'));
  } catch {
    // new daily file
  }

  if (sessionMode === 'open') {
    dayRecord.openSnapshot = snapshot;
  } else {
    dayRecord.closeSnapshot = snapshot;
  }
  dayRecord.latest = snapshot;
  dayRecord.date = timeInfo.date;

  await fs.writeFile(dailyFile, JSON.stringify(dayRecord, null, 2));

  const latestPayload = {
    date: timeInfo.date,
    ...snapshot,
    providerHealth
  };
  await fs.writeFile(path.join(DATA_DIR, 'latest.json'), JSON.stringify(latestPayload, null, 2));

  // 更新 data/index.json
  const files = (await fs.readdir(DAILY_DIR)).filter((f) => f.endsWith('.json')).sort().reverse();
  const dates = [];
  for (const f of files.slice(0, 90)) {
    const dateStr = f.replace('.json', '');
    try {
      const content = JSON.parse(await fs.readFile(path.join(DAILY_DIR, f), 'utf8'));
      const shPrice = content.latest?.aShareIndices?.[0]?.price ?? null;
      const shPct = content.latest?.aShareIndices?.[0]?.changePct ?? null;
      dates.push({
        date: dateStr,
        hasOpen: Boolean(content.openSnapshot),
        hasClose: Boolean(content.closeSnapshot),
        shPrice,
        shPct,
        mood: content.latest?.analysis?.mood || '—'
      });
    } catch {
      dates.push({ date: dateStr, hasOpen: false, hasClose: false });
    }
  }

  await fs.writeFile(
    path.join(DATA_DIR, 'index.json'),
    JSON.stringify(
      {
        latestDate: timeInfo.date,
        updatedAt: timeInfo.iso,
        updatedAtCst: timeInfo.cstDisplay,
        dates
      },
      null,
      2
    )
  );

  console.log(`[crawl] 完成！已写入 ${dailyFile}，成功获取 ${Object.keys(quotes).length}/${allSymbols.length} 个标的。`);
}

main().catch((err) => {
  console.error('[crawl] 采集失败:', err);
  process.exit(1);
});
