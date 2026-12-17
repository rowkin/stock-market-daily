/**
 * 飞书群机器人定时推送脚本：
 * 读取 data/latest.json，构造富文本交互卡片（含大A/全球指数、两市成交额、企稳信号与关注ETF），
 * 支持飞书自定义机器人签名校验（FEISHU_WEBHOOK_SECRET）。
 */
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const LATEST_PATH = path.resolve(__dirname, '../data/latest.json');

function signFeishu(timestamp, secret) {
  const stringToSign = `${timestamp}\n${secret}`;
  return crypto.createHmac('sha256', stringToSign).digest('base64');
}

function fmtNum(v) {
  return v === null || v === undefined ? '--' : Number(v).toFixed(2);
}

function fmtPct(v) {
  if (v === null || v === undefined) return '--';
  const n = Number(v);
  return `${n > 0 ? '+' : ''}${n.toFixed(2)}%`;
}

export function buildFeishuCard(latest, dashboardUrl = 'https://stock-market-daily.rowkin.xyz') {
  const analysis = latest.analysis || {};
  const aiInsight = latest.aiInsight || null;
  const aShares = latest.aShareIndices || [];
  const globals = latest.globalIndices || [];
  const watchlist = latest.watchlist || [];

  const headerColor =
    analysis.moodLevel === 'bullish' ? 'red' : analysis.moodLevel === 'bearish' ? 'green' : 'blue';

  const strategyLines = aiInsight?.strategyList?.length
    ? [
        '',
        `**💡 应对策略建议**（${aiInsight.modelUsed || '智能分析'}）`,
        ...(aiInsight.summary ? [`> ${aiInsight.summary}`] : []),
        ...aiInsight.strategyList.map((s) => `• **${s.name}**｜${s.status} → ${s.advice}`)
      ]
    : [
        '',
        '**⭐ 重点关注标的**',
        ...watchlist.slice(0, 4).map((w) => `• ${w.name}：${fmtNum(w.price)}（${fmtPct(w.changePct)}）`)
      ];

  const signalItems = aiInsight?.signals?.length
    ? aiInsight.signals
    : (analysis.signals || []).map((s) => s.title);

  const sections = [
    `**市场情绪**：${analysis.mood || '--'}（核心三指均值 ${fmtPct(analysis.avgCorePct)}）`,
    `**两市成交额**：${analysis.totalAmountTrillion || '--'} 万亿 | **上证开盘**：${analysis.openGapLabel || '--'}`,
    '',
    '**🇨🇳 大A 核心指数**',
    ...aShares.slice(0, 5).map((i) => `• ${i.name}：${fmtNum(i.price)}（${fmtPct(i.changePct)}）`),
    '',
    '**🌐 全球常见指数**',
    ...globals.map((i) => `• ${i.name}：${fmtNum(i.price)}（${fmtPct(i.changePct)}）`),
    ...strategyLines,
    '',
    '**🚨 需要监控的企稳信号**',
    ...signalItems.map((title) => `• ${title}`),
    '',
    `⚠️ ${analysis.disclaimer || '以上分析仅供参考，不构成投资建议。市场有风险，投资需谨慎。'}`
  ];

  return {
    msg_type: 'interactive',
    card: {
      header: {
        title: {
          tag: 'plain_text',
          content: `📊 ${latest.date} ${analysis.sessionLabel || '市场开盘收盘复盘'}`
        },
        template: headerColor
      },
      elements: [
        {
          tag: 'markdown',
          content: sections.join('\n')
        },
        {
          tag: 'action',
          actions: [
            {
              tag: 'button',
              text: { tag: 'plain_text', content: '打开在线看板 · 查看K线与自选股' },
              url: dashboardUrl,
              type: 'primary'
            }
          ]
        }
      ]
    }
  };
}

async function main() {
  const webhookUrl = (process.env.FEISHU_WEBHOOK_URL || process.env.NOTIFY_WEBHOOK_URL || '').trim();
  if (!webhookUrl) {
    console.log('[notify] 未配置 FEISHU_WEBHOOK_URL，跳过飞书群推送。');
    return;
  }

  const latest = JSON.parse(await fs.readFile(LATEST_PATH, 'utf8'));
  const dashboardUrl = process.env.DASHBOARD_URL || 'https://stock-market-daily.rowkin.xyz';
  const payload = buildFeishuCard(latest, dashboardUrl);

  const secret = (process.env.FEISHU_WEBHOOK_SECRET || '').trim();
  if (secret) {
    const timestamp = String(Math.floor(Date.now() / 1000));
    payload.timestamp = timestamp;
    payload.sign = signFeishu(timestamp, secret);
  }

  const res = await fetch(webhookUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(10000)
  });

  const data = await res.json();
  if (!res.ok || (data.code && data.code !== 0) || (data.StatusCode && data.StatusCode !== 0)) {
    throw new Error(`飞书推送失败: ${JSON.stringify(data)}`);
  }

  console.log(`[notify] 已成功推送 ${latest.date} (${latest.sessionMode}) 卡片至飞书群！`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error('[notify] Error:', err);
    process.exit(1);
  });
}
