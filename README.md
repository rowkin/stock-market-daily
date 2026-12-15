# 大A与全球指数 · 开盘收盘分析看板 (`stock-market-daily`)

参考 `ai-model-daily` 架构设计，面向个人与投研团队的 **股票开盘/收盘分析看板**，托管于 GitHub 并部署至 Cloudflare Pages（含 Pages Functions 实时行情与飞书代理接口）。

## 核心能力

1. **开盘 / 收盘双时段分析**：
   - 关注大A核心指数（上证、深证、创业板、科创50、沪深300、中证500、北证50）与全球常见指数（恒生、恒生科技、标普500、纳斯达克、道琼斯）。
   - 自动计算沪深两市总成交额（1.5 万亿分水岭诊断）、开盘高/低开缺口、MA5/MA20 均线位置与「连续多日不再创新低」企稳信号。
2. **搜索添加关注个股与交互趋势图**：
   - 支持按代码、中文简称或拼音首字母实时搜索 A股 / ETF / 港股 / 美股，一键加入自选列表（本地持久化）。
   - 内置交互式 SVG K线 + MA5/MA20 趋势图（20日 / 60日 / 120日切换 + 悬停 OHLC 详情）。
3. **内置多方数据源 + 设置面板可配**：
   - 内置 **东方财富 (Eastmoney)**、**腾讯财经 (Tencent)**、**新浪财经 (Sina)**、**Yahoo Finance** 四大数据源与自定义代理 URL。
   - 支持在看板右上角 **⚙️ 数据源与飞书设置** 中自由切换主源、开启自动故障容灾切换、设置自动刷新频率，并实时探测各源延迟。
4. **绑定飞书群机器人定时推送**：
   - GitHub Actions 在每个交易日 **09:40（开盘简报）** 与 **15:05（收盘复盘）** 自动采集数据、生成归档、构建部署并推送飞书交互卡片。
   - 支持在设置面板中直接填写飞书 Webhook URL（及可选加签 Secret）并一键发送测试/复盘卡片。

## 本地运行与部署

```bash
npm run crawl    # 采集最新大A与全球指数快照及 K 线
npm test         # 运行单元测试
npm run build    # 构建静态站点至 dist/
npm run dev      # 启动 Cloudflare Pages + Functions 本地调试
npm run deploy   # 部署至 Cloudflare Pages
```

## GitHub Secrets 配置（用于定时推送与自动部署）

在 GitHub 仓库 `Settings → Secrets and variables → Actions` 中添加：
- `FEISHU_WEBHOOK_URL`：飞书群自定义机器人 Webhook 地址
- `FEISHU_WEBHOOK_SECRET`：（可选）飞书机器人安全设置中的签名密钥
- `CLOUDFLARE_API_TOKEN` & `CLOUDFLARE_ACCOUNT_ID`：（可选）用于 GitHub Actions 自动部署 Cloudflare Pages
