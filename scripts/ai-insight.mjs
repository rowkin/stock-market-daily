/**
 * 定时流水线 AI 投研推理脚本：
 * 在 crawl.mjs 之后执行，基于精简后的指数、量能、均线与关注标的生成结构化策略建议，
 * 写回 data/latest.json 与 data/daily/YYYY-MM-DD.json 的 aiInsight 字段。
 * 默认对接 SiliconFlow 免费开源模型 (Qwen/Qwen2.5-7B-Instruct)，支持任意 OpenAI 兼容接口；
 * 内置休市重复数据去重与超时/无密钥自动降级，确保主流程永不中断。
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(__dirname, '../data');
const LATEST_PATH = path.join(DATA_DIR, 'latest.json');

export function buildSnapshotFingerprint(latest) {
  const sh = latest?.aShareIndices?.[0] || {};
  const sz = latest?.aShareIndices?.[1] || {};
  const totalYi = latest?.analysis?.totalAmountYi ?? 0;
  return `${latest?.date || ''}|${latest?.sessionMode || ''}|${sh.price ?? ''}|${sz.price ?? ''}|${totalYi}`;
}

export function buildCompactPromptPayload(latest) {
  const analysis = latest.analysis || {};
  return {
    date: latest.date,
    session: analysis.sessionLabel || latest.sessionMode,
    mood: analysis.mood,
    avgCorePct: analysis.avgCorePct,
    openGapLabel: analysis.openGapLabel,
    totalAmountTrillion: analysis.totalAmountTrillion,
    aShareIndices: (latest.aShareIndices || []).map((i) => ({
      name: i.name,
      price: i.price,
      changePct: i.changePct
    })),
    globalIndices: (latest.globalIndices || []).map((i) => ({
      name: i.name,
      price: i.price,
      changePct: i.changePct
    })),
    watchlist: (latest.watchlist || []).map((w) => ({
      name: w.name,
      price: w.price,
      changePct: w.changePct
    })),
    shTrend: analysis.shanghai?.trend || {},
    ruleSignals: (analysis.signals || []).map((s) => s.title)
  };
}

export function extractJsonObject(rawText = '') {
  const trimmed = String(rawText).trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) {
    throw new Error('AI 返回内容不包含有效 JSON 对象');
  }
  return JSON.parse(candidate.slice(start, end + 1));
}

export function buildFallbackInsight(latest, reason = '未配置 AI_API_KEY') {
  const analysis = latest.analysis || {};
  return {
    mode: 'quant-fallback',
    modelUsed: `内置量化规则引擎（${reason}）`,
    fingerprint: buildSnapshotFingerprint(latest),
    generatedAt: new Date().toISOString(),
    summary: `${analysis.sessionLabel || '盘面'}情绪：${analysis.mood || '震荡分化'}，核心三指均值 ${analysis.avgCorePct ?? '--'}%，两市成交 ${analysis.totalAmountTrillion ?? '--'} 万亿。`,
    strategyList: (latest.watchlist || []).slice(0, 4).map((w) => ({
      name: w.name,
      status: `${w.price ?? '--'} (${w.changePct > 0 ? '+' : ''}${w.changePct ?? '--'}%)`,
      advice: (w.changePct || 0) <= -1 ? '缩量回调，观察企稳信号勿盲目割肉' : '按计划持有观察，避免情绪追高'
    })),
    signals: (analysis.signals || []).map((s) => s.title),
    principles: analysis.principles || []
  };
}

async function generateAiInsight(latest) {
  const apiKey = (process.env.AI_API_KEY || '').trim();
  if (!apiKey) {
    return buildFallbackInsight(latest, '未配置 AI_API_KEY');
  }

  const baseUrl = (process.env.AI_BASE_URL || 'https://api.siliconflow.cn/v1').trim().replace(/\/$/, '');
  const model = (process.env.AI_MODEL || 'Qwen/Qwen2.5-7B-Instruct').trim();
  const compact = buildCompactPromptPayload(latest);
  const fingerprint = buildSnapshotFingerprint(latest);

  // 休市/重复数据去重：若指纹与上次已成功生成的 LLM 推理一致，直接复用
  if (latest.aiInsight?.mode === 'llm' && latest.aiInsight?.fingerprint === fingerprint) {
    console.log('[ai-insight] 行情指纹未变化（休市或重复触发），复用已有 AI 推理结果，节省 Token。');
    return latest.aiInsight;
  }

  const systemPrompt = [
    '你是严谨的 A股与全球指数投研分析助手。请严格依据输入 JSON 中的真实数字，输出一个纯 JSON 对象（不要有多余解释文字），包含以下字段：',
    '- summary: 字符串，60字以内概括今日开/收盘结构与量能特征；',
    '- strategyList: 数组（3~4条，针对输入中的 watchlist 重点ETF/个股），每项含 { "name": "标的名称", "status": "涨跌简述", "advice": "15字以内客观应对建议" }；',
    '- signals: 字符串数组（2~4条需要监控的企稳或风控信号）；',
    '- principles: 字符串数组（2~3条理性操作原则）。',
    '严禁编造输入数据之外的点位数字，严禁承诺收益。'
  ].join('\n');

  try {
    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: JSON.stringify(compact) }
        ],
        temperature: 0.3,
        max_tokens: 700
      }),
      signal: AbortSignal.timeout(30000)
    });

    if (!res.ok) {
      const errText = await res.text();
      console.warn(`[ai-insight] 模型请求失败 HTTP ${res.status}: ${errText.slice(0, 120)}`);
      return buildFallbackInsight(latest, `HTTP ${res.status}`);
    }

    const data = await res.json();
    const content = data?.choices?.[0]?.message?.content || '';
    const parsed = extractJsonObject(content);

    return {
      mode: 'llm',
      modelUsed: model,
      fingerprint,
      generatedAt: new Date().toISOString(),
      summary: String(parsed.summary || '').trim() || buildFallbackInsight(latest).summary,
      strategyList: Array.isArray(parsed.strategyList) ? parsed.strategyList.slice(0, 5) : [],
      signals: Array.isArray(parsed.signals) ? parsed.signals.slice(0, 5) : [],
      principles: Array.isArray(parsed.principles) ? parsed.principles.slice(0, 4) : []
    };
  } catch (err) {
    console.warn(`[ai-insight] 推理异常已自动降级: ${err.message}`);
    return buildFallbackInsight(latest, err.message);
  }
}

async function main() {
  const latest = JSON.parse(await fs.readFile(LATEST_PATH, 'utf8'));
  const aiInsight = await generateAiInsight(latest);

  latest.aiInsight = aiInsight;
  await fs.writeFile(LATEST_PATH, JSON.stringify(latest, null, 2));

  const dailyFile = path.join(DATA_DIR, 'daily', `${latest.date}.json`);
  try {
    const dayRecord = JSON.parse(await fs.readFile(dailyFile, 'utf8'));
    if (dayRecord.latest) dayRecord.latest.aiInsight = aiInsight;
    if (latest.sessionMode === 'open' && dayRecord.openSnapshot) {
      dayRecord.openSnapshot.aiInsight = aiInsight;
    } else if (latest.sessionMode === 'close' && dayRecord.closeSnapshot) {
      dayRecord.closeSnapshot.aiInsight = aiInsight;
    }
    await fs.writeFile(dailyFile, JSON.stringify(dayRecord, null, 2));
  } catch {
    // ignore if daily file missing
  }

  console.log(`[ai-insight] 完成 (${aiInsight.mode} · ${aiInsight.modelUsed})`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error('[ai-insight] Error:', err);
    process.exit(1);
  });
}
