/**
 * 大A与全球指数开盘收盘分析看板前端控制器
 */

const SETTINGS_KEY = 'stock_radar_settings_v1';
const WATCHLIST_KEY = 'stock_radar_watchlist_v1';
const THEME_KEY = 'stock_radar_theme_v1';

const DEFAULT_SETTINGS = {
  primarySource: 'eastmoney',
  failover: true,
  customBaseUrl: '',
  refreshInterval: 0,
  feishuWebhook: '',
  feishuSecret: '',
  colorScheme: 'cn',
  aiPreset: 'builtin',
  aiBaseUrl: '',
  aiModel: '',
  aiApiKey: ''
};

const AI_PRESETS = {
  builtin: { baseUrl: '', model: '' },
  siliconflow: { baseUrl: 'https://api.siliconflow.cn/v1', model: 'Qwen/Qwen2.5-7B-Instruct' },
  deepseek: { baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat' },
  qwen: { baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen-plus' },
  custom: { baseUrl: '', model: '' }
};

const DEFAULT_WATCHLIST = [
  { symbol: 'sh513500', name: '标普500ETF', costPrice: null },
  { symbol: 'sh513130', name: '恒生科技ETF', costPrice: null },
  { symbol: 'sh600519', name: '贵州茅台', costPrice: null },
  { symbol: 'sz300750', name: '宁德时代', costPrice: null },
  { symbol: 'sz002594', name: '比亚迪', costPrice: null },
  { symbol: 'sh688981', name: '中芯国际', costPrice: null }
];

const SOURCE_LABELS = {
  eastmoney: '东方财富',
  tencent: '腾讯财经',
  sina: '新浪财经',
  yahoo: 'Yahoo Finance'
};

const state = {
  settings: loadSettings(),
  watchlist: loadWatchlist(),
  indexData: null,
  dayData: null,
  currentDate: '',
  sessionView: 'latest', // latest | open | close
  selectedOverviewSymbol: 'sh000001',
  selectedOverviewName: '上证指数',
  overviewDays: 60,
  selectedWatchSymbol: 'sh513500',
  selectedWatchName: '标普500ETF',
  watchDays: 60,
  liveQuotes: {},
  loadedKlines: {},
  aiTarget: { symbol: 'sh000001', name: '上证指数' },
  refreshTimer: null
};

function loadSettings() {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    return raw ? { ...DEFAULT_SETTINGS, ...JSON.parse(raw) } : { ...DEFAULT_SETTINGS };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

function saveSettings(next) {
  state.settings = { ...DEFAULT_SETTINGS, ...next };
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(state.settings));
}

function loadWatchlist() {
  try {
    const raw = localStorage.getItem(WATCHLIST_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    return Array.isArray(parsed) && parsed.length ? parsed : [...DEFAULT_WATCHLIST];
  } catch {
    return [...DEFAULT_WATCHLIST];
  }
}

function saveWatchlist(list) {
  state.watchlist = list;
  localStorage.setItem(WATCHLIST_KEY, JSON.stringify(list));
}

function escapeHtml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmtNum(v, digits = 2) {
  if (v === null || v === undefined || Number.isNaN(Number(v))) return '--';
  return Number(v).toFixed(digits);
}

function fmtPct(v) {
  if (v === null || v === undefined || Number.isNaN(Number(v))) return '--';
  const n = Number(v);
  return `${n > 0 ? '+' : ''}${n.toFixed(2)}%`;
}

function dirClass(v) {
  const n = Number(v || 0);
  if (n > 0) return 'is-up';
  if (n < 0) return 'is-down';
  return '';
}

function badgeClass(v) {
  const n = Number(v || 0);
  if (n > 0) return 'bg-up';
  if (n < 0) return 'bg-down';
  return 'bg-flat';
}

function applyThemeAndColors() {
  const savedTheme = localStorage.getItem(THEME_KEY) || 'light';
  document.documentElement.setAttribute('data-theme', savedTheme);
  document.documentElement.setAttribute('data-color-scheme', state.settings.colorScheme || 'cn');
  const btn = document.getElementById('btn-theme');
  if (btn) btn.textContent = savedTheme === 'dark' ? '浅色模式' : '深色模式';
}

/* ==================== 数据加载 ==================== */
async function fetchJson(url) {
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

const CACHE_LATEST_KEY = 'stock_radar_cached_latest_v1';

async function loadInitialData() {
  // 1. 先尝试从 localStorage 毫秒级首屏渲染，再后台拉取最新数据
  try {
    const cached = localStorage.getItem(CACHE_LATEST_KEY);
    if (cached) {
      const latestData = JSON.parse(cached);
      state.currentDate = latestData.date;
      state.dayData = {
        date: state.currentDate,
        latest: latestData,
        openSnapshot: latestData.sessionMode === 'open' ? latestData : null,
        closeSnapshot: latestData.sessionMode === 'close' ? latestData : null
      };
      renderOverview();
    }
  } catch {
    // ignore cache parse error
  }

  try {
    const [indexData, latestData] = await Promise.all([
      fetchJson('./data/index.json'),
      fetchJson('./data/latest.json')
    ]);
    try {
      localStorage.setItem(CACHE_LATEST_KEY, JSON.stringify(latestData));
    } catch {
      // ignore quota
    }
    state.indexData = indexData;
    state.currentDate = indexData.latestDate || latestData.date;
    state.dayData = {
      date: state.currentDate,
      latest: latestData,
      openSnapshot: latestData.sessionMode === 'open' ? latestData : null,
      closeSnapshot: latestData.sessionMode === 'close' ? latestData : null
    };

    renderDateStrip();
    renderOverview();
    renderArchiveTable();
    renderSourcesHealth(latestData.providerHealth || []);
    loadOverviewChart(state.selectedOverviewSymbol, state.selectedOverviewName, state.overviewDays);
    refreshLiveMarket();
    loadWatchChart(state.selectedWatchSymbol, state.selectedWatchName, state.watchDays);
  } catch (err) {
    document.getElementById('sync-status-pill').textContent = `加载失败: ${err.message}`;
  }
}

async function selectDate(dateStr) {
  state.currentDate = dateStr;
  renderDateStrip();
  try {
    const day = await fetchJson(`./data/daily/${dateStr}.json`);
    state.dayData = day;
    renderOverview();
  } catch (err) {
    document.getElementById('sync-status-pill').textContent = `读取 ${dateStr} 失败`;
  }
}

function getActiveSnapshot() {
  if (!state.dayData) return null;
  if (state.sessionView === 'open' && state.dayData.openSnapshot) return state.dayData.openSnapshot;
  if (state.sessionView === 'close' && state.dayData.closeSnapshot) return state.dayData.closeSnapshot;
  return state.dayData.latest || state.dayData.closeSnapshot || state.dayData.openSnapshot;
}

function updateSessionToggleAvailability() {
  const openBtn = document.querySelector('#session-toggle [data-session="open"]');
  const closeBtn = document.querySelector('#session-toggle [data-session="close"]');
  if (openBtn) {
    const hasOpen = Boolean(state.dayData?.openSnapshot);
    openBtn.disabled = !hasOpen;
    openBtn.style.opacity = hasOpen ? '1' : '0.45';
    openBtn.title = hasOpen ? '查看当日早盘开盘快照' : '该交易日暂无早盘开盘归档';
  }
  if (closeBtn) {
    const hasClose = Boolean(state.dayData?.closeSnapshot);
    closeBtn.disabled = !hasClose;
    closeBtn.style.opacity = hasClose ? '1' : '0.45';
    closeBtn.title = hasClose ? '查看当日全天收盘快照' : '15:05 收盘后自动生成收盘归档';
  }
}

/* ==================== 实时行情刷新 ==================== */
async function refreshLiveMarket() {
  const pill = document.getElementById('sync-status-pill');
  const snap = getActiveSnapshot();
  if (!snap) return;

  const symbols = [
    ...(snap.aShareIndices || []).map((i) => i.symbol),
    ...(snap.globalIndices || []).map((i) => i.symbol),
    ...state.watchlist.map((w) => w.symbol)
  ];
  const uniqueSymbols = [...new Set(symbols)];
  if (!uniqueSymbols.length) return;

  pill.textContent = '实时刷新中...';
  try {
    const params = new URLSearchParams({
      symbols: uniqueSymbols.join(','),
      source: state.settings.primarySource,
      failover: String(state.settings.failover)
    });
    if (state.settings.customBaseUrl) params.set('customUrl', state.settings.customBaseUrl);
    const data = await fetchJson(`/api/quote?${params.toString()}`);
    if (data.quotes) {
      Object.assign(state.liveQuotes, data.quotes);
      const usedProviders = [...new Set(Object.values(data.quotes).map((q) => SOURCE_LABELS[q.source] || q.source))];
      document.getElementById('active-source-badge').textContent = `实时源: ${usedProviders.join(' + ') || SOURCE_LABELS[state.settings.primarySource]}`;
      pill.textContent = `实时已更新 · ${new Date().toLocaleTimeString('zh-CN', { hour12: false })}`;
      renderOverview(true);
      renderWatchlist();
    }
  } catch (err) {
    pill.textContent = `实时刷新降级（静态快照）`;
  }
}

/* ==================== 渲染 Overview ==================== */
function renderDateStrip() {
  const strip = document.getElementById('date-strip');
  const dates = state.indexData?.dates || [];
  if (!dates.length) {
    strip.innerHTML = '<span class="meta-pill">暂无历史日期</span>';
    return;
  }
  strip.innerHTML = dates
    .slice(0, 7)
    .map(
      (d) => `<button class="filter-chip ${d.date === state.currentDate ? 'active' : ''}" data-date="${escapeHtml(d.date)}" type="button">${escapeHtml(d.date.slice(5))}</button>`
    )
    .join('');

  strip.querySelectorAll('[data-date]').forEach((btn) => {
    btn.addEventListener('click', () => selectDate(btn.dataset.date));
  });
}

function mergeLive(item) {
  const live = state.liveQuotes[item.symbol];
  return live ? { ...item, ...live } : item;
}

function renderOverview(isLive = false) {
  updateSessionToggleAvailability();
  const snap = getActiveSnapshot();
  if (!snap) return;

  const analysis = snap.analysis || {};
  const aShares = (snap.aShareIndices || []).map(mergeLive);
  const globals = (snap.globalIndices || []).map(mergeLive);

  if (!isLive) {
    document.getElementById('sync-status-pill').textContent = `快照: ${snap.capturedAtCst || state.currentDate}`;
    document.getElementById('active-source-badge').textContent = `采集主源: ${SOURCE_LABELS[snap.primarySource] || snap.primarySource}`;
  }

  const sh = aShares[0] || {};
  const sz = aShares[1] || {};
  const cyb = aShares[2] || {};

  // 实时行情刷新后同步重算核心摘要指标
  const liveTotalYuan = Number(sh.amount || 0) + Number(sz.amount || 0);
  const totalAmountTrillion = liveTotalYuan > 0 ? (liveTotalYuan / 1e12).toFixed(2) : analysis.totalAmountTrillion;
  const totalAmountYi = liveTotalYuan > 0 ? Math.round(liveTotalYuan / 1e8) : analysis.totalAmountYi;
  const corePcts = [sh.changePct, sz.changePct, cyb.changePct].filter((v) => typeof v === 'number');
  const avgCorePct = corePcts.length === 3 ? corePcts.reduce((a, b) => a + b, 0) / 3 : analysis.avgCorePct;
  const openGapPct = sh.prevClose && sh.open ? ((sh.open - sh.prevClose) / sh.prevClose) * 100 : null;
  const openGapLabel =
    openGapPct !== null
      ? `${openGapPct >= 0.3 ? '高开' : openGapPct <= -0.3 ? '低开' : '微幅'} ${openGapPct >= 0 ? '+' : ''}${openGapPct.toFixed(2)}%`
      : analysis.openGapLabel;
  const sessionTitle = isLive ? '实时盘面' : analysis.sessionLabel || '市场状态';

  document.getElementById('market-summary-grid').innerHTML = `
    <div class="stat-card">
      <div class="stat-label">${escapeHtml(sessionTitle)} · 情绪诊断</div>
      <div class="stat-value ${dirClass(avgCorePct)}">${escapeHtml(analysis.mood || '震荡')}</div>
      <div class="stat-sub">核心三指均值 ${fmtPct(avgCorePct)}</div>
    </div>
    <div class="stat-card">
      <div class="stat-label">上证指数 · 开盘表现</div>
      <div class="stat-value ${dirClass(sh.changePct)}">${fmtNum(sh.price)} <span style="font-size:14px;">${fmtPct(sh.changePct)}</span></div>
      <div class="stat-sub">开盘缺口：${escapeHtml(openGapLabel || '--')}</div>
    </div>
    <div class="stat-card">
      <div class="stat-label">沪深两市成交额</div>
      <div class="stat-value">${totalAmountTrillion ? `${totalAmountTrillion} 万亿` : '--'}</div>
      <div class="stat-sub">${totalAmountYi ? `约 ${totalAmountYi} 亿元` : '等待量能数据'}</div>
    </div>
    <div class="stat-card">
      <div class="stat-label">创业板指 · 成长风向</div>
      <div class="stat-value ${dirClass(cyb.changePct)}">${fmtNum(cyb.price)}</div>
      <div class="stat-sub">涨跌幅 ${fmtPct(cyb.changePct)}</div>
    </div>
  `;

  const renderCards = (items) =>
    items
      .map(
        (item) => `
      <div class="index-card ${item.symbol === state.selectedOverviewSymbol ? 'selected' : ''}" data-symbol="${escapeHtml(item.symbol)}" data-name="${escapeHtml(item.name)}">
        <div class="index-top">
          <span class="index-name">${escapeHtml(item.name)}</span>
          <span class="index-code">${escapeHtml(item.symbol)}</span>
        </div>
        <div class="index-price ${dirClass(item.changePct)}">${fmtNum(item.price)}</div>
        <span class="index-change ${badgeClass(item.changePct)}">${fmtPct(item.changePct)}</span>
        <div class="index-foot">
          <span>开 ${fmtNum(item.open)}</span>
          <span>${fmtNum(item.low)} ~ ${fmtNum(item.high)}</span>
        </div>
      </div>`
      )
      .join('');

  document.getElementById('ashare-grid').innerHTML = renderCards(aShares);
  document.getElementById('global-grid').innerHTML = renderCards(globals);

  document.querySelectorAll('.index-card').forEach((card) => {
    card.addEventListener('click', () => {
      state.selectedOverviewSymbol = card.dataset.symbol;
      state.selectedOverviewName = card.dataset.name;
      renderOverview(isLive);
      loadOverviewChart(state.selectedOverviewSymbol, state.selectedOverviewName, state.overviewDays);
    });
  });

  // 渲染企稳信号与 AI 策略建议
  const aiInsight = snap.aiInsight || null;
  const signalsHtml = (analysis.signals || [])
    .map(
      (s) => `
    <div class="signal-item ${escapeHtml(s.type || 'info')}">
      <div class="signal-title">${escapeHtml(s.title)}</div>
      <div class="signal-detail">${escapeHtml(s.detail)}</div>
    </div>`
    )
    .join('');

  const aiStrategyHtml = aiInsight?.strategyList?.length
    ? `
    <div class="signal-item info" style="margin-top:8px;">
      <div class="signal-title">🤖 策略应对建议 <span class="index-code">(${escapeHtml(aiInsight.modelUsed || '量化规则')})</span></div>
      ${aiInsight.summary ? `<div class="signal-detail" style="margin-bottom:6px;">${escapeHtml(aiInsight.summary)}</div>` : ''}
      ${aiInsight.strategyList
        .map((st) => `<div class="signal-detail">• <b>${escapeHtml(st.name)}</b>（${escapeHtml(st.status)}）：${escapeHtml(st.advice)}</div>`)
        .join('')}
    </div>`
    : '';

  const principlesList = aiInsight?.principles?.length ? aiInsight.principles : analysis.principles || [];
  const principlesHtml = principlesList.map((p) => `<li>${escapeHtml(p)}</li>`).join('');
  document.getElementById('signals-body').innerHTML = `
    ${signalsHtml || '<p class="section-hint">暂无异常信号</p>'}
    ${aiStrategyHtml}
    <div class="principles-box">
      <strong>💡 操作原则与观察要点</strong>
      <ul>${principlesHtml}</ul>
    </div>
    <p class="disclaimer-text">⚠️ ${escapeHtml(analysis.disclaimer || '')}</p>
  `;
}

/* ==================== SVG 趋势图（含 MA5/MA20 & 悬停提示） ==================== */
async function loadOverviewChart(symbol, name, days) {
  document.getElementById('overview-chart-title').textContent = `📈 指数趋势图 · ${name}`;
  const container = document.getElementById('overview-chart-container');
  const metaBar = document.getElementById('overview-chart-meta');
  await renderChartInto(container, metaBar, symbol, days);
}

async function loadWatchChart(symbol, name, days) {
  document.getElementById('watch-chart-title').textContent = `📊 个股趋势分析 · ${name} (${symbol})`;
  const container = document.getElementById('watch-chart-container');
  const metaBar = document.getElementById('watch-chart-meta');
  await renderChartInto(container, metaBar, symbol, days);
}

async function renderChartInto(container, metaBar, symbol, days) {
  metaBar.innerHTML = '';
  try {
    // 优先使用静态快照中已预置的 60 日 K 线（0ms 渲染），仅在需要更长周期或快照缺失时请求实时接口
    const snap = getActiveSnapshot();
    const cachedKline = snap?.klines?.[symbol];
    let kline = cachedKline && cachedKline.bars?.length >= days ? cachedKline : null;

    if (!kline) {
      container.innerHTML = '<div class="skeleton skeleton-box"></div>';
      try {
        const params = new URLSearchParams({
          symbol,
          days: String(days),
          source: state.settings.primarySource,
          failover: String(state.settings.failover)
        });
        kline = await fetchJson(`/api/kline?${params.toString()}`);
      } catch {
        kline = cachedKline;
      }
    }

    if (!kline?.bars?.length) {
      container.innerHTML = '<p class="section-hint" style="padding:20px;">暂无该标的 K 线数据</p>';
      return;
    }

    state.loadedKlines[symbol] = kline;
    const bars = kline.bars.slice(-days);
    drawSvgChart(container, bars);

    const closes = bars.map((b) => b.close);
    const ma5 = closes.length >= 5 ? (closes.slice(-5).reduce((a, b) => a + b, 0) / 5).toFixed(2) : '--';
    const ma20 = closes.length >= 20 ? (closes.slice(-20).reduce((a, b) => a + b, 0) / 20).toFixed(2) : '--';
    const highMax = Math.max(...bars.map((b) => b.high)).toFixed(2);
    const lowMin = Math.min(...bars.map((b) => b.low)).toFixed(2);
    metaBar.innerHTML = `
      <span>来源: ${escapeHtml(SOURCE_LABELS[kline.source] || kline.source)}</span>
      <span>区间最高: <b>${highMax}</b></span>
      <span>区间最低: <b>${lowMin}</b></span>
      <span>MA5: <b>${ma5}</b></span>
      <span>MA20: <b>${ma20}</b></span>
    `;
  } catch (err) {
    container.innerHTML = `<p class="section-hint" style="padding:20px;">K线加载失败: ${escapeHtml(err.message)}</p>`;
  }
}

function drawSvgChart(container, bars) {
  const width = 680;
  const height = 270;
  const padL = 52;
  const padR = 16;
  const padT = 18;
  const padB = 28;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const minP = Math.min(...bars.map((b) => b.low));
  const maxP = Math.max(...bars.map((b) => b.high));
  const span = maxP - minP || 1;
  const yOf = (p) => padT + ((maxP - p) / span) * plotH;
  const xOf = (idx) => padL + (idx / Math.max(bars.length - 1, 1)) * plotW;

  // 计算 MA5 与 MA20 折线
  const maLine = (period, color) => {
    const pts = [];
    for (let i = 0; i < bars.length; i += 1) {
      if (i + 1 < period) continue;
      const avg = bars.slice(i + 1 - period, i + 1).reduce((s, b) => s + b.close, 0) / period;
      pts.push(`${xOf(i).toFixed(1)},${yOf(avg).toFixed(1)}`);
    }
    return pts.length > 1 ? `<polyline fill="none" stroke="${color}" stroke-width="1.5" points="${pts.join(' ')}" />` : '';
  };

  // 收盘价面积曲线 + 蜡烛实体
  const barW = Math.max(2, Math.min(8, plotW / bars.length - 2));
  const candles = bars
    .map((b, i) => {
      const x = xOf(i);
      const isUp = b.close >= b.open;
      const color = isUp ? 'var(--up)' : 'var(--down)';
      const top = yOf(Math.max(b.open, b.close));
      const bot = yOf(Math.min(b.open, b.close));
      const rectH = Math.max(1.5, bot - top);
      return `
        <line x1="${x}" y1="${yOf(b.high)}" x2="${x}" y2="${yOf(b.low)}" stroke="${color}" stroke-width="1.1" />
        <rect x="${x - barW / 2}" y="${top}" width="${barW}" height="${rectH}" fill="${color}" rx="1" />
      `;
    })
    .join('');

  // Y 轴刻度
  const yTicks = [0, 0.5, 1].map((t) => {
    const val = maxP - t * span;
    const y = padT + t * plotH;
    return `
      <line x1="${padL}" y1="${y}" x2="${width - padR}" y2="${y}" stroke="var(--border)" stroke-dasharray="3,3" />
      <text x="${padL - 6}" y="${y + 4}" text-anchor="end" font-size="10.5" fill="var(--text-muted)">${val.toFixed(2)}</text>
    `;
  });

  const firstDate = bars[0].date;
  const midDate = bars[Math.floor(bars.length / 2)].date;
  const lastDate = bars[bars.length - 1].date;

  container.innerHTML = `
    <svg class="chart-svg" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none">
      ${yTicks.join('')}
      ${maLine(20, '#f59e0b')}
      ${maLine(5, '#3b82f6')}
      ${candles}
      <text x="${padL}" y="${height - 6}" font-size="10.5" fill="var(--text-muted)">${firstDate}</text>
      <text x="${padL + plotW / 2}" y="${height - 6}" text-anchor="middle" font-size="10.5" fill="var(--text-muted)">${midDate}</text>
      <text x="${width - padR}" y="${height - 6}" text-anchor="end" font-size="10.5" fill="var(--text-muted)">${lastDate}</text>
    </svg>
    <div class="chart-tooltip hidden" id="chart-hover-tip"></div>
  `;

  const svg = container.querySelector('svg');
  const tip = container.querySelector('.chart-tooltip');
  svg.addEventListener('mousemove', (e) => {
    const rect = svg.getBoundingClientRect();
    const relX = ((e.clientX - rect.left) / rect.width) * width;
    const idx = Math.max(0, Math.min(bars.length - 1, Math.round(((relX - padL) / plotW) * (bars.length - 1))));
    const b = bars[idx];
    if (!b) return;
    tip.classList.remove('hidden');
    tip.innerHTML = `<b>${b.date}</b> · 开 ${fmtNum(b.open)} 高 ${fmtNum(b.high)} 低 ${fmtNum(b.low)} 收 <b>${fmtNum(b.close)}</b>`;
  });
  svg.addEventListener('mouseleave', () => tip.classList.add('hidden'));
}

/* ==================== 搜索与自选股 ==================== */
async function handleStockSearch() {
  const input = document.getElementById('stock-search-input');
  const box = document.getElementById('stock-search-results');
  const q = input.value.trim();
  if (!q) {
    box.classList.add('hidden');
    return;
  }
  box.classList.remove('hidden');
  box.innerHTML = '<div style="padding:12px;" class="section-hint">正在跨数据源检索标的...</div>';
  try {
    const params = new URLSearchParams({
      q,
      source: state.settings.primarySource,
      failover: String(state.settings.failover)
    });
    const res = await fetchJson(`/api/search?${params.toString()}`);
    const items = res.items || [];
    if (!items.length) {
      box.innerHTML = '<div style="padding:12px;" class="section-hint">未找到匹配标的，请尝试股票代码（如 600519）或简称。</div>';
      return;
    }
    box.innerHTML = items
      .map((item) => {
        const exists = state.watchlist.some((w) => w.symbol === item.symbol);
        return `
        <div class="search-result-row">
          <div>
            <strong>${escapeHtml(item.name)}</strong>
            <span class="index-code">${escapeHtml(item.symbol)} · ${escapeHtml(item.marketType || '')}</span>
          </div>
          <button class="btn btn-sm ${exists ? 'btn-ghost' : 'btn-primary'}" data-add-sym="${escapeHtml(item.symbol)}" data-add-name="${escapeHtml(item.name)}" type="button" ${exists ? 'disabled' : ''}>
            ${exists ? '已关注' : '+ 添加关注'}
          </button>
        </div>`;
      })
      .join('');

    box.querySelectorAll('[data-add-sym]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const sym = btn.dataset.addSym;
        const name = btn.dataset.addName;
        if (!state.watchlist.some((w) => w.symbol === sym)) {
          saveWatchlist([{ symbol: sym, name, costPrice: null }, ...state.watchlist]);
          btn.textContent = '已关注';
          btn.disabled = true;
          state.selectedWatchSymbol = sym;
          state.selectedWatchName = name;
          await refreshWatchlistQuotes();
          loadWatchChart(sym, name, state.watchDays);
        }
      });
    });
  } catch (err) {
    box.innerHTML = `<div style="padding:12px;" class="section-hint">搜索出错: ${escapeHtml(err.message)}</div>`;
  }
}

async function refreshWatchlistQuotes() {
  const symbols = state.watchlist.map((w) => w.symbol);
  if (!symbols.length) {
    renderWatchlist();
    return;
  }
  try {
    const params = new URLSearchParams({
      symbols: symbols.join(','),
      source: state.settings.primarySource,
      failover: String(state.settings.failover)
    });
    const res = await fetchJson(`/api/quote?${params.toString()}`);
    if (res.quotes) Object.assign(state.liveQuotes, res.quotes);
  } catch {
    // fallback to static watchlist
  }
  renderWatchlist();
}

function renderWatchlist() {
  const container = document.getElementById('watchlist-items');
  if (!state.watchlist.length) {
    container.innerHTML = '<p class="section-hint">暂无关注个股，请在上方搜索添加。</p>';
    return;
  }

  const staticMap = {};
  for (const w of state.dayData?.latest?.watchlist || []) staticMap[w.symbol] = w;

  container.innerHTML = state.watchlist
    .map((item) => {
      const q = state.liveQuotes[item.symbol] || staticMap[item.symbol] || {};
      const price = q.price;
      const pct = q.changePct;
      const costDiff = item.costPrice && price ? ((price - item.costPrice) / item.costPrice) * 100 : null;
      return `
      <div class="watch-row ${item.symbol === state.selectedWatchSymbol ? 'selected' : ''}" data-watch-sym="${escapeHtml(item.symbol)}" data-watch-name="${escapeHtml(q.name || item.name)}">
        <div class="watch-row-left">
          <strong>${escapeHtml(q.name || item.name)}</strong>
          <span class="index-code">${escapeHtml(item.symbol)}${costDiff !== null ? ` · 持仓盈亏 ${fmtPct(costDiff)}` : ''}</span>
        </div>
        <div class="watch-row-right">
          <div style="text-align:right;">
            <div class="${dirClass(pct)}" style="font-weight:700;">${fmtNum(price)}</div>
            <span class="index-change ${badgeClass(pct)}">${fmtPct(pct)}</span>
          </div>
          <button class="btn btn-sm btn-ghost" data-remove-sym="${escapeHtml(item.symbol)}" title="移除" type="button">✕</button>
        </div>
      </div>`;
    })
    .join('');

  container.querySelectorAll('.watch-row').forEach((row) => {
    row.addEventListener('click', (e) => {
      if (e.target.closest('[data-remove-sym]')) return;
      state.selectedWatchSymbol = row.dataset.watchSym;
      state.selectedWatchName = row.dataset.watchName;
      renderWatchlist();
      loadWatchChart(state.selectedWatchSymbol, state.selectedWatchName, state.watchDays);
    });
  });

  container.querySelectorAll('[data-remove-sym]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const sym = btn.dataset.removeSym;
      saveWatchlist(state.watchlist.filter((w) => w.symbol !== sym));
      renderWatchlist();
    });
  });
}

/* ==================== 数据源健康度 & 历史归档 ==================== */
async function probeLiveSources() {
  const grid = document.getElementById('sources-health-grid');
  grid.innerHTML = '<div class="skeleton skeleton-box"></div>';
  try {
    const res = await fetchJson('/api/health');
    renderSourcesHealth(res.providers || []);
  } catch (err) {
    grid.innerHTML = `<p class="section-hint">探测失败: ${escapeHtml(err.message)}</p>`;
  }
}

function renderSourcesHealth(providers) {
  const grid = document.getElementById('sources-health-grid');
  if (!providers.length) {
    grid.innerHTML = '<p class="section-hint">点击上方按钮探测各数据源实时延迟与状态</p>';
    return;
  }
  grid.innerHTML = providers
    .map(
      (p) => `
    <div class="source-card">
      <div style="display:flex;justify-content:space-between;align-items:center;">
        <strong>${escapeHtml(p.name)}</strong>
        <span class="index-change ${p.status === 'healthy' ? 'bg-down' : 'bg-up'}">${p.status === 'healthy' ? '正常' : '异常'} · ${p.latencyMs}ms</span>
      </div>
      <p class="section-hint" style="margin:6px 0;">${escapeHtml(p.description)}</p>
      <div class="index-code">上证采样: ${p.samplePrice ?? '--'}</div>
    </div>`
    )
    .join('');
}

function renderArchiveTable() {
  const wrap = document.getElementById('archive-table-wrap');
  const dates = state.indexData?.dates || [];
  if (!dates.length) {
    wrap.innerHTML = '<p class="section-hint">暂无历史归档记录</p>';
    return;
  }
  wrap.innerHTML = `
    <table class="data-table">
      <thead>
        <tr>
          <th>交易日期</th>
          <th>开盘快照</th>
          <th>收盘快照</th>
          <th>上证指数</th>
          <th>涨跌幅</th>
          <th>市场情绪</th>
        </tr>
      </thead>
      <tbody>
        ${dates
          .map(
            (d) => `
          <tr>
            <td><strong>${escapeHtml(d.date)}</strong></td>
            <td>${d.hasOpen ? '✅ 已采集' : '—'}</td>
            <td>${d.hasClose ? '✅ 已采集' : '—'}</td>
            <td>${fmtNum(d.shPrice)}</td>
            <td class="${dirClass(d.shPct)}">${fmtPct(d.shPct)}</td>
            <td>${escapeHtml(d.mood || '—')}</td>
          </tr>`
          )
          .join('')}
      </tbody>
    </table>
  `;
}

/* ==================== 飞书推送 & 设置面板 ==================== */
async function pushFeishuCard(isTest = false) {
  const webhookUrl = document.getElementById('cfg-feishu-webhook')?.value.trim() || state.settings.feishuWebhook;
  const secret = document.getElementById('cfg-feishu-secret')?.value.trim() || state.settings.feishuSecret;
  const statusEl = document.getElementById('feishu-test-status');

  if (!webhookUrl) {
    openSettingsModal();
    if (statusEl) statusEl.textContent = '请先填写飞书群机器人 Webhook URL';
    return;
  }

  let payload = null;
  if (!isTest) {
    const snap = getActiveSnapshot();
    const aShares = (snap?.aShareIndices || []).map(mergeLive);
    const globals = (snap?.globalIndices || []).map(mergeLive);
    const analysis = snap?.analysis || {};
    const lines = [
      `**市场情绪**：${analysis.mood || '--'}（核心三指均值 ${fmtPct(analysis.avgCorePct)}）`,
      `**两市成交额**：${analysis.totalAmountTrillion || '--'} 万亿 | **开盘缺口**：${analysis.openGapLabel || '--'}`,
      '',
      '**🇨🇳 大A核心指数**',
      ...aShares.slice(0, 5).map((i) => `• ${i.name}: **${fmtNum(i.price)}** (${fmtPct(i.changePct)})`),
      '',
      '**🌐 全球常见指数**',
      ...globals.map((i) => `• ${i.name}: **${fmtNum(i.price)}** (${fmtPct(i.changePct)})`),
      '',
      '**🚨 企稳与监控信号**',
      ...(analysis.signals || []).map((s) => `• ${s.title}`),
      '',
      `⚠️ ${analysis.disclaimer || '以上分析仅供参考，不构成投资建议。'}`
    ];

    payload = {
      msg_type: 'interactive',
      card: {
        header: {
          title: { tag: 'plain_text', content: `📊 ${state.currentDate} ${analysis.sessionLabel || '行情复盘'}` },
          template: analysis.moodLevel === 'bullish' ? 'red' : analysis.moodLevel === 'bearish' ? 'green' : 'blue'
        },
        elements: [
          { tag: 'markdown', content: lines.join('\n') },
          {
            tag: 'action',
            actions: [
              {
                tag: 'button',
                text: { tag: 'plain_text', content: '查看在线看板与K线趋势' },
                url: window.location.origin,
                type: 'primary'
              }
            ]
          }
        ]
      }
    };
  }

  if (statusEl) statusEl.textContent = '发送中...';
  try {
    const res = await fetch('/api/feishu-test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ webhookUrl, secret, payload })
    });
    const data = await res.json();
    if (!res.ok || !data.ok) throw new Error(data.error || JSON.stringify(data.feishu));
    if (statusEl) statusEl.textContent = '✅ 已成功推送到飞书群！';
    if (!isTest) alert('已成功将当前行情复盘卡片推送到飞书群！');
  } catch (err) {
    if (statusEl) statusEl.textContent = `❌ 推送失败: ${err.message}`;
    if (!isTest) alert(`飞书推送失败: ${err.message}`);
  }
}

function renderSimpleMarkdown(md = '') {
  const escaped = escapeHtml(md);
  return escaped
    .replace(/^### (.+)$/gm, '<h3>$1</h3>')
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/^- (.+)$/gm, '<li>$1</li>')
    .replace(/(<li>.*<\/li>\n?)+/g, (m) => `<ul>${m}</ul>`)
    .replace(/\n{2,}/g, '<br/>')
    .replace(/\n/g, '<br/>');
}

function findQuoteForSymbol(symbol) {
  if (state.liveQuotes[symbol]) return state.liveQuotes[symbol];
  const snap = getActiveSnapshot();
  const all = [
    ...(snap?.aShareIndices || []),
    ...(snap?.globalIndices || []),
    ...(snap?.watchlist || [])
  ];
  return all.find((x) => x.symbol === symbol) || { symbol, name: state.aiTarget.name };
}

async function runAiDiagnosis(symbol, name, question = '') {
  state.aiTarget = { symbol, name };
  const modal = document.getElementById('ai-modal');
  const titleEl = document.getElementById('ai-modal-title');
  const stripEl = document.getElementById('ai-indicators-strip');
  const bodyEl = document.getElementById('ai-report-body');
  const badgeEl = document.getElementById('ai-model-badge');

  titleEl.textContent = `🤖 AI 趋势诊断 · ${name} (${symbol})`;
  stripEl.innerHTML = '';
  bodyEl.innerHTML = '<div class="skeleton skeleton-line"></div><div class="skeleton skeleton-line"></div><div class="skeleton skeleton-box"></div>';
  badgeEl.textContent = '分析中...';
  modal.classList.remove('hidden');

  try {
    let kline = state.loadedKlines[symbol] || getActiveSnapshot()?.klines?.[symbol];
    if (!kline?.bars?.length) {
      const params = new URLSearchParams({
        symbol,
        days: '60',
        source: state.settings.primarySource,
        failover: String(state.settings.failover)
      });
      kline = await fetchJson(`/api/kline?${params.toString()}`);
      state.loadedKlines[symbol] = kline;
    }

    const quote = findQuoteForSymbol(symbol);
    const res = await fetch('/api/ai-analyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        quote,
        bars: (kline?.bars || []).slice(-60),
        question,
        aiConfig: {
          baseUrl: state.settings.aiBaseUrl,
          model: state.settings.aiModel,
          apiKey: state.settings.aiApiKey
        }
      })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);

    const ind = data.indicators || {};
    stripEl.innerHTML = [
      `MA5: <b>${ind.ma5 ?? '--'}</b>`,
      `MA20: <b>${ind.ma20 ?? '--'}</b>`,
      `RSI(14): <b>${ind.rsi14 ?? '--'}</b>`,
      `20日支撑: <b>${ind.support20 ?? '--'}</b>`,
      `20日压力: <b>${ind.resistance20 ?? '--'}</b>`
    ]
      .map((t) => `<span class="ai-ind-pill">${t}</span>`)
      .join('');

    badgeEl.textContent = `引擎: ${data.modelUsed || '内置量化'}`;
    bodyEl.innerHTML = renderSimpleMarkdown(data.analysis || '');
  } catch (err) {
    badgeEl.textContent = '分析失败';
    bodyEl.innerHTML = `<p class="section-hint">AI 诊断出错: ${escapeHtml(err.message)}</p>`;
  }
}

function openSettingsModal() {
  document.getElementById('cfg-primary-source').value = state.settings.primarySource;
  document.getElementById('cfg-refresh-interval').value = String(state.settings.refreshInterval);
  document.getElementById('cfg-failover').checked = Boolean(state.settings.failover);
  document.getElementById('cfg-custom-url').value = state.settings.customBaseUrl || '';
  document.getElementById('cfg-feishu-webhook').value = state.settings.feishuWebhook || '';
  document.getElementById('cfg-feishu-secret').value = state.settings.feishuSecret || '';
  document.getElementById('cfg-color-scheme').value = state.settings.colorScheme || 'cn';
  document.getElementById('cfg-ai-preset').value = state.settings.aiPreset || 'builtin';
  document.getElementById('cfg-ai-base-url').value = state.settings.aiBaseUrl || '';
  document.getElementById('cfg-ai-model').value = state.settings.aiModel || '';
  document.getElementById('cfg-ai-api-key').value = state.settings.aiApiKey || '';
  document.getElementById('feishu-test-status').textContent = '';
  document.getElementById('ai-test-status').textContent = '';
  document.getElementById('backup-status').textContent = '';
  document.getElementById('settings-modal').classList.remove('hidden');
}

function closeSettingsModal() {
  document.getElementById('settings-modal').classList.add('hidden');
}

function setupAutoRefresh() {
  if (state.refreshTimer) clearInterval(state.refreshTimer);
  const ms = Number(state.settings.refreshInterval || 0);
  if (ms > 0) {
    state.refreshTimer = setInterval(() => {
      refreshLiveMarket();
    }, ms);
  }
}

/* ==================== 事件绑定 ==================== */
function bindEvents() {
  // Tab 切换
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
      document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('active'));
      btn.classList.add('active');
      document.getElementById(`tab-${btn.dataset.tab}`).classList.add('active');
    });
  });

  // 开盘/收盘视图切换
  document.querySelectorAll('#session-toggle [data-session]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#session-toggle [data-session]').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      state.sessionView = btn.dataset.session;
      renderOverview();
    });
  });

  // 趋势周期切换
  document.querySelectorAll('#overview-range-chips [data-days]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#overview-range-chips [data-days]').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      state.overviewDays = Number(btn.dataset.days);
      loadOverviewChart(state.selectedOverviewSymbol, state.selectedOverviewName, state.overviewDays);
    });
  });

  document.querySelectorAll('#watch-range-chips [data-days]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#watch-range-chips [data-days]').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      state.watchDays = Number(btn.dataset.days);
      loadWatchChart(state.selectedWatchSymbol, state.selectedWatchName, state.watchDays);
    });
  });

  // 顶部操作
  document.getElementById('btn-refresh-live').addEventListener('click', refreshLiveMarket);
  document.getElementById('btn-open-settings').addEventListener('click', openSettingsModal);
  document.getElementById('btn-close-settings').addEventListener('click', closeSettingsModal);
  document.getElementById('btn-push-feishu-now').addEventListener('click', () => pushFeishuCard(false));
  document.getElementById('btn-test-feishu').addEventListener('click', () => pushFeishuCard(true));
  document.getElementById('btn-probe-sources').addEventListener('click', probeLiveSources);

  document.getElementById('btn-theme').addEventListener('click', () => {
    const cur = document.documentElement.getAttribute('data-theme') || 'light';
    const next = cur === 'dark' ? 'light' : 'dark';
    localStorage.setItem(THEME_KEY, next);
    applyThemeAndColors();
  });

  // 搜索个股（支持清空自动收起、Escape 收起、点击外部收起）
  const searchInput = document.getElementById('stock-search-input');
  const searchResultsBox = document.getElementById('stock-search-results');
  const hideSearchResults = () => {
    searchResultsBox.classList.add('hidden');
    searchResultsBox.innerHTML = '';
  };

  document.getElementById('btn-stock-search').addEventListener('click', handleStockSearch);
  searchInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') handleStockSearch();
    if (e.key === 'Escape') hideSearchResults();
  });
  searchInput.addEventListener('input', () => {
    if (!searchInput.value.trim()) hideSearchResults();
  });
  searchInput.addEventListener('search', () => {
    if (!searchInput.value.trim()) hideSearchResults();
  });
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.search-anchor')) {
      searchResultsBox.classList.add('hidden');
    }
  });
  document.getElementById('btn-reset-watchlist').addEventListener('click', () => {
    saveWatchlist([...DEFAULT_WATCHLIST]);
    refreshWatchlistQuotes();
  });

  // AI 一键诊断弹窗绑定
  document.getElementById('btn-ai-overview').addEventListener('click', () => {
    runAiDiagnosis(state.selectedOverviewSymbol, state.selectedOverviewName);
  });
  document.getElementById('btn-ai-watch').addEventListener('click', () => {
    runAiDiagnosis(state.selectedWatchSymbol, state.selectedWatchName);
  });
  document.getElementById('btn-close-ai').addEventListener('click', () => {
    document.getElementById('ai-modal').classList.add('hidden');
  });
  document.getElementById('btn-ai-done').addEventListener('click', () => {
    document.getElementById('ai-modal').classList.add('hidden');
  });
  document.getElementById('btn-ai-open-settings').addEventListener('click', () => {
    document.getElementById('ai-modal').classList.add('hidden');
    openSettingsModal();
  });
  document.getElementById('btn-ai-rerun').addEventListener('click', () => {
    const q = document.getElementById('ai-followup-input').value.trim();
    runAiDiagnosis(state.aiTarget.symbol, state.aiTarget.name, q);
  });

  // AI 模型预设联动
  document.getElementById('cfg-ai-preset').addEventListener('change', (e) => {
    const preset = AI_PRESETS[e.target.value];
    if (!preset) return;
    document.getElementById('cfg-ai-base-url').value = preset.baseUrl;
    document.getElementById('cfg-ai-model').value = preset.model;
  });

  // AI 模型自检
  document.getElementById('btn-test-ai').addEventListener('click', async () => {
    const statusEl = document.getElementById('ai-test-status');
    statusEl.textContent = '自检中...';
    try {
      const res = await fetch('/api/ai-analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'test',
          aiConfig: {
            baseUrl: document.getElementById('cfg-ai-base-url').value.trim(),
            model: document.getElementById('cfg-ai-model').value.trim(),
            apiKey: document.getElementById('cfg-ai-api-key').value.trim()
          }
        })
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);
      statusEl.textContent = `✅ ${data.message}`;
    } catch (err) {
      statusEl.textContent = `❌ 自检失败: ${err.message}`;
    }
  });

  // 导出/导入配置 JSON
  document.getElementById('btn-export-config').addEventListener('click', () => {
    const statusEl = document.getElementById('backup-status');
    const payload = {
      exportedAt: new Date().toISOString(),
      settings: state.settings,
      watchlist: state.watchlist
    };
    const jsonStr = JSON.stringify(payload, null, 2);
    const blob = new Blob([jsonStr], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `stock-market-daily-config-${new Date().toISOString().slice(0, 10)}.json`;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      a.remove();
      URL.revokeObjectURL(url);
    }, 1500);
    if (statusEl) statusEl.textContent = '✅ 已触发下载备份文件';
  });

  document.getElementById('input-import-config').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      if (parsed.settings) saveSettings(parsed.settings);
      if (Array.isArray(parsed.watchlist) && parsed.watchlist.length) saveWatchlist(parsed.watchlist);
      applyThemeAndColors();
      openSettingsModal();
      refreshWatchlistQuotes();
      alert('配置与自选股导入成功！');
    } catch (err) {
      alert(`导入失败: ${err.message}`);
    }
    e.target.value = '';
  });

  // 保存/重置设置
  document.getElementById('btn-save-settings').addEventListener('click', () => {
    saveSettings({
      primarySource: document.getElementById('cfg-primary-source').value,
      refreshInterval: Number(document.getElementById('cfg-refresh-interval').value),
      failover: document.getElementById('cfg-failover').checked,
      customBaseUrl: document.getElementById('cfg-custom-url').value.trim(),
      feishuWebhook: document.getElementById('cfg-feishu-webhook').value.trim(),
      feishuSecret: document.getElementById('cfg-feishu-secret').value.trim(),
      colorScheme: document.getElementById('cfg-color-scheme').value,
      aiPreset: document.getElementById('cfg-ai-preset').value,
      aiBaseUrl: document.getElementById('cfg-ai-base-url').value.trim(),
      aiModel: document.getElementById('cfg-ai-model').value.trim(),
      aiApiKey: document.getElementById('cfg-ai-api-key').value.trim()
    });
    applyThemeAndColors();
    setupAutoRefresh();
    closeSettingsModal();
    refreshLiveMarket();
  });

  document.getElementById('btn-reset-settings').addEventListener('click', () => {
    saveSettings(DEFAULT_SETTINGS);
    openSettingsModal();
    applyThemeAndColors();
    setupAutoRefresh();
  });
}

applyThemeAndColors();
bindEvents();
setupAutoRefresh();
loadInitialData();
