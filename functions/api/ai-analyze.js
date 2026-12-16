/**
 * AI 智能分析接口：
 * 1. 基于行情与 K 线计算 MA5/MA20/MA60、RSI(14)、支撑位与压力位（零密钥即可用）。
 * 2. 若配置了开源/自定义大模型（DeepSeek / 通义千问 Qwen / SiliconFlow / OpenAI 兼容接口），
 *    在边缘侧代理调用大模型生成深度投研解读，避免浏览器跨域问题。
 */

function round2(v) {
  return Math.round(Number(v || 0) * 100) / 100;
}

function calcRSI(bars, period = 14) {
  if (!bars || bars.length <= period) return null;
  let gains = 0;
  let losses = 0;
  const start = bars.length - period;
  for (let i = start; i < bars.length; i += 1) {
    const diff = bars[i].close - bars[i - 1].close;
    if (diff >= 0) gains += diff;
    else losses += Math.abs(diff);
  }
  if (losses === 0) return 100;
  const rs = gains / losses;
  return round2(100 - 100 / (1 + rs));
}

function calcMA(bars, period) {
  if (!bars || bars.length < period) return null;
  const slice = bars.slice(-period);
  return round2(slice.reduce((s, b) => s + Number(b.close || 0), 0) / period);
}

export function computeTechnicalSummary(quote = {}, bars = []) {
  const ma5 = calcMA(bars, 5);
  const ma10 = calcMA(bars, 10);
  const ma20 = calcMA(bars, 20);
  const rsi14 = calcRSI(bars, 14);
  const recent20 = bars.slice(-20);
  const support20 = recent20.length ? round2(Math.min(...recent20.map((b) => b.low))) : null;
  const resistance20 = recent20.length ? round2(Math.max(...recent20.map((b) => b.high))) : null;
  const price = Number(quote.price || bars[bars.length - 1]?.close || 0);

  let trendLabel = '震荡整理';
  if (ma5 && ma20) {
    if (price > ma5 && ma5 > ma20) trendLabel = '多头趋势（站上 MA5 与 MA20）';
    else if (price < ma5 && price > ma20) trendLabel = '回踩蓄势（跌破 MA5，MA20 仍有支撑）';
    else if (price > ma5 && price < ma20) trendLabel = '超跌反抽（收复 MA5，上方承压 MA20）';
    else trendLabel = '弱势回调（位于 MA5 与 MA20 下方）';
  }

  let rsiNote = '中性区间';
  if (rsi14 !== null) {
    if (rsi14 >= 70) rsiNote = `RSI=${rsi14}（偏高/短线超买区，注意追高风险）`;
    else if (rsi14 <= 30) rsiNote = `RSI=${rsi14}（超卖区，关注止跌企稳信号）`;
    else rsiNote = `RSI=${rsi14}（健康中性区间）`;
  }

  const quantReport = [
    `### 📊 ${quote.name || quote.symbol} (${quote.symbol || ''}) 技术面定量诊断`,
    `- **当前表现**：最新价 **${price || '--'}**，涨跌幅 **${quote.changePct ?? '--'}%**，今日振幅区间 ${quote.low ?? '--'} ~ ${quote.high ?? '--'}`,
    `- **均线结构**：${trendLabel}（MA5: ${ma5 ?? '--'} / MA10: ${ma10 ?? '--'} / MA20: ${ma20 ?? '--'}）`,
    `- **动量指标**：${rsiNote}`,
    `- **近 20 日关键位**：参考支撑位 **${support20 ?? '--'}**，参考压力位 **${resistance20 ?? '--'}**`,
    '',
    '### 💡 策略观察建议',
    price && ma20 && price >= ma20
      ? '- 当前运行在 20 日均线上方，可沿 MA5/MA20 观察承接力度，避免情绪化追涨。'
      : '- 当前位于 20 日均线下方，宜控制仓位并等待放量阳线或连续不创新低的右侧企稳信号。',
    '- ⚠️ 以上为基于公开行情与技术指标的客观分析，仅供参考，不构成投资建议。'
  ].join('\n');

  return {
    indicators: { ma5, ma10, ma20, rsi14, support20, resistance20, trendLabel },
    quantReport
  };
}

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
  });
}

export async function onRequestPost({ request }) {
  try {
    const body = await request.json();
    const action = body?.action || 'analyze';
    const aiConfig = body?.aiConfig || {};
    const apiKey = String(aiConfig.apiKey || '').trim();
    const baseUrl = String(aiConfig.baseUrl || '').trim().replace(/\/$/, '');
    const model = String(aiConfig.model || '').trim();

    if (action === 'test') {
      if (!apiKey || !baseUrl || !model) {
        return jsonResponse({
          ok: true,
          mode: 'quant-builtin',
          message: '内置免费技术面量化引擎已就绪（无需 API Key）'
        });
      }
      const started = Date.now();
      const testRes = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`
        },
        body: JSON.stringify({
          model,
          messages: [{ role: 'user', content: 'ping' }],
          max_tokens: 12,
          temperature: 0
        }),
        signal: AbortSignal.timeout(12000)
      });
      const latencyMs = Date.now() - started;
      if (!testRes.ok) {
        const errText = await testRes.text();
        return jsonResponse({
          ok: false,
          latencyMs,
          error: `HTTP ${testRes.status}: ${errText.slice(0, 160)}`
        }, 400);
      }
      const testJson = await testRes.json();
      const reply = testJson?.choices?.[0]?.message?.content || 'ok';
      return jsonResponse({
        ok: true,
        mode: 'llm',
        model,
        latencyMs,
        message: `连通成功 (${model} · ${latencyMs}ms · 响应: ${reply.slice(0, 30)})`
      });
    }

    const quote = body?.quote || {};
    const bars = Array.isArray(body?.bars) ? body.bars : [];
    const question = String(body?.question || '').trim();

    const tech = computeTechnicalSummary(quote, bars);

    // 若未配置外部大模型 Key，直接返回零配置内置量化诊断
    if (!apiKey || !baseUrl || !model) {
      return jsonResponse({
        mode: 'quant-builtin',
        modelUsed: '内置技术面量化引擎（零配置）',
        indicators: tech.indicators,
        analysis: tech.quantReport
      });
    }

    const recentBarsText = bars
      .slice(-10)
      .map((b) => `${b.date}: 开${b.open} 高${b.high} 低${b.low} 收${b.close}`)
      .join('\n');

    const systemPrompt =
      '你是一名客观严谨的 A股与全球指数投研分析助手。请结合提供的实时行情、MA均线、RSI与近10日K线，用简洁清晰的简体中文给出：1) 盘面/趋势定性；2) 关键支撑与压力位分析；3) 风险点与观察信号。严禁承诺收益，结尾附简短风险提示。';

    const userPrompt = [
      `分析标的：${quote.name || quote.symbol} (${quote.symbol})`,
      `实时报价：最新 ${quote.price}，涨跌幅 ${quote.changePct}%，开盘 ${quote.open}，最高 ${quote.high}，最低 ${quote.low}`,
      `技术指标：MA5=${tech.indicators.ma5}，MA10=${tech.indicators.ma10}，MA20=${tech.indicators.ma20}，RSI(14)=${tech.indicators.rsi14}，20日支撑=${tech.indicators.support20}，20日压力=${tech.indicators.resistance20}`,
      `近10日K线：\n${recentBarsText}`,
      question ? `用户追加问题：${question}` : '请给出今日开盘/收盘结构与后续关注要点。'
    ].join('\n\n');

    const llmRes = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt }
        ],
        temperature: 0.4,
        max_tokens: 900
      }),
      signal: AbortSignal.timeout(25000)
    });

    if (!llmRes.ok) {
      const errText = await llmRes.text();
      return jsonResponse({
        mode: 'quant-fallback',
        modelUsed: `内置量化引擎（外部模型调用失败 HTTP ${llmRes.status}）`,
        errorDetail: errText.slice(0, 200),
        indicators: tech.indicators,
        analysis: tech.quantReport
      });
    }

    const llmJson = await llmRes.json();
    const content = llmJson?.choices?.[0]?.message?.content?.trim();
    if (!content) {
      return jsonResponse({
        mode: 'quant-fallback',
        modelUsed: '内置量化引擎（模型返回为空）',
        indicators: tech.indicators,
        analysis: tech.quantReport
      });
    }

    return jsonResponse({
      mode: 'llm',
      modelUsed: model,
      indicators: tech.indicators,
      analysis: content
    });
  } catch (err) {
    return jsonResponse({ error: err.message }, 500);
  }
}
