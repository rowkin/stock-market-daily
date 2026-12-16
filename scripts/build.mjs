/**
 * 静态站点构建脚本：打包 public/ 与 data/ 至 dist/，并生成 RSS 订阅源 dist/feed.xml。
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
const DATA_DIR = path.join(ROOT_DIR, 'data');
const DIST_DIR = path.join(ROOT_DIR, 'dist');

function escapeXml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

async function copyDir(src, dest) {
  await fs.mkdir(dest, { recursive: true });
  const entries = await fs.readdir(src, { withFileTypes: true });
  for (const entry of entries) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      await copyDir(srcPath, destPath);
    } else {
      await fs.copyFile(srcPath, destPath);
    }
  }
}

async function generateRssFeed() {
  try {
    const index = JSON.parse(await fs.readFile(path.join(DATA_DIR, 'index.json'), 'utf8'));
    const dashboardUrl = process.env.DASHBOARD_URL || 'https://stock-market-daily.rowkin.xyz';
    const items = [];

    for (const d of (index.dates || []).slice(0, 15)) {
      try {
        const day = JSON.parse(await fs.readFile(path.join(DATA_DIR, 'daily', `${d.date}.json`), 'utf8'));
        const snap = day.latest;
        if (!snap) continue;
        const sh = snap.aShareIndices?.[0];
        const summary = `${snap.analysis?.sessionLabel || ''} · 情绪：${snap.analysis?.mood || ''} · 上证：${sh?.price ?? '--'} (${sh?.changePct ?? '--'}%) · 两市成交：${snap.analysis?.totalAmountTrillion ?? '--'}万亿`;
        items.push(`
    <item>
      <title>${escapeXml(`[${d.date}] ${snap.analysis?.sessionLabel || '市场复盘'}：上证 ${sh?.changePct >= 0 ? '+' : ''}${sh?.changePct ?? '--'}%`)}</title>
      <link>${escapeXml(`${dashboardUrl}/?date=${d.date}`)}</link>
      <guid isPermaLink="false">${escapeXml(`${d.date}-${snap.sessionMode}`)}</guid>
      <pubDate>${new Date(snap.capturedAt || d.date).toUTCString()}</pubDate>
      <description>${escapeXml(summary)}</description>
    </item>`);
      } catch {
        // ignore missing
      }
    }

    const rss = `<?xml version="1.0" encoding="UTF-8" ?>
<rss version="2.0">
  <channel>
    <title>大A与全球指数 · 开盘收盘分析看板</title>
    <link>${escapeXml(dashboardUrl)}</link>
    <description>每日自动采集大A核心指数、全球常见指数与关注个股趋势，提供企稳信号诊断与飞书群推送。</description>
    <language>zh-cn</language>
    <lastBuildDate>${new Date().toUTCString()}</lastBuildDate>
    ${items.join('\n')}
  </channel>
</rss>`;

    await fs.writeFile(path.join(DIST_DIR, 'feed.xml'), rss.trim() + '\n');
  } catch (err) {
    console.warn('[build] 生成 feed.xml 跳过:', err.message);
  }
}

async function injectCacheBusting() {
  const version = Date.now().toString(36);
  const indexPath = path.join(DIST_DIR, 'index.html');
  let html = await fs.readFile(indexPath, 'utf8');
  html = html
    .replace('./styles.css', `./styles.css?v=${version}`)
    .replace('./app.js', `./app.js?v=${version}`);
  await fs.writeFile(indexPath, html);
}

async function main() {
  await fs.rm(DIST_DIR, { recursive: true, force: true });
  await copyDir(PUBLIC_DIR, DIST_DIR);
  await copyDir(DATA_DIR, path.join(DIST_DIR, 'data'));
  await injectCacheBusting();
  await generateRssFeed();
  console.log('[build] 构建完成 -> dist/');
}

main().catch((err) => {
  console.error('[build] 构建失败:', err);
  process.exit(1);
});
