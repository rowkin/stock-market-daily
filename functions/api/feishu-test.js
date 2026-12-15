/**
 * 飞书机器人 Webhook 代理与加签测试接口：解决浏览器端直连飞书 Webhook 的跨域问题。
 */

async function signFeishuWebhook(timestamp, secret) {
  const stringToSign = `${timestamp}\n${secret}`;
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(stringToSign),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const signature = await crypto.subtle.sign('HMAC', key, new Uint8Array(0));
  const bytes = new Uint8Array(signature);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' }
  });
}

export async function onRequestPost({ request }) {
  try {
    const body = await request.json();
    const webhookUrl = String(body?.webhookUrl || '').trim();
    const secret = String(body?.secret || '').trim();
    const payload = body?.payload;

    if (!webhookUrl || !/^https:\/\/(open\.(feishu|larksuite)\.cn|www\.feishu\.cn)\//.test(webhookUrl)) {
      return jsonResponse({ error: '请输入合法的飞书/Lark Webhook URL（https://open.feishu.cn/...）' }, 400);
    }

    const finalPayload = payload || {
      msg_type: 'interactive',
      card: {
        header: {
          title: { tag: 'plain_text', content: '📊 大A与全球指数看板 · 飞书机器人连通测试' },
          template: 'blue'
        },
        elements: [
          {
            tag: 'markdown',
            content: '✅ **飞书群机器人绑定成功！**\n\n- 支持开盘（09:40）/ 收盘（15:05）定时采集推送\n- 支持多数据源（东方财富 / 腾讯 / 新浪 / Yahoo）自动切换\n- ⚠️ 以上分析仅供参考，不构成投资建议'
          }
        ]
      }
    };

    if (secret) {
      const timestamp = String(Math.floor(Date.now() / 1000));
      finalPayload.timestamp = timestamp;
      finalPayload.sign = await signFeishuWebhook(timestamp, secret);
    }

    const res = await fetch(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(finalPayload),
      signal: AbortSignal.timeout(8000)
    });

    const text = await res.text();
    let parsed = {};
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = { raw: text };
    }

    if (!res.ok || (parsed.code && parsed.code !== 0) || (parsed.StatusCode && parsed.StatusCode !== 0)) {
      return jsonResponse({ ok: false, status: res.status, feishu: parsed }, 400);
    }

    return jsonResponse({ ok: true, feishu: parsed });
  } catch (err) {
    return jsonResponse({ ok: false, error: err.message }, 500);
  }
}
