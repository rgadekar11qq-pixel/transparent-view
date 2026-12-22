// Vercel Serverless Function: Live NSE OHLCV proxy via Yahoo Finance
// GET /api/market?symbol=RELIANCE&range=3mo&interval=1d

const ALLOWED_RANGES = new Set(['5d', '1mo', '3mo', '6mo', '1y']);
const ALLOWED_INTERVALS = new Set(['15m', '1h', '1d']);

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 's-maxage=45, stale-while-revalidate=90');

  const rawSymbol = String(req.query.symbol || 'RELIANCE').trim().toUpperCase().replace(/\.NS$/i, '');
  if (!/^[A-Z0-9&-]{1,20}$/.test(rawSymbol)) {
    return res.status(400).json({ error: 'Invalid NSE symbol' });
  }

  const range = ALLOWED_RANGES.has(req.query.range) ? req.query.range : '3mo';
  const interval = ALLOWED_INTERVALS.has(req.query.interval) ? req.query.interval : '1d';
  const yfSymbol = `${rawSymbol}.NS`;
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yfSymbol)}?range=${range}&interval=${interval}`;

  try {
    const resp = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
      }
    });
    if (!resp.ok) {
      return res.status(resp.status).json({ error: `Upstream HTTP ${resp.status}` });
    }
    const data = await resp.json();
    const result = data && data.chart && data.chart.result && data.chart.result[0];
    if (!result || !result.timestamp || !result.indicators || !result.indicators.quote) {
      return res.status(404).json({ error: 'No chart data returned for symbol' });
    }

    const meta = result.meta || {};
    const q = result.indicators.quote[0] || {};
    const ts = result.timestamp || [];
    const seen = new Set();
    const candles = [];

    for (let i = 0; i < ts.length; i++) {
      const o = q.open && q.open[i];
      const h = q.high && q.high[i];
      const l = q.low && q.low[i];
      const c = q.close && q.close[i];
      const v = (q.volume && q.volume[i]) || 0;
      if (o == null || h == null || l == null || c == null) continue;

      let timeVal;
      if (interval === '1d') {
        const d = new Date(ts[i] * 1000);
        timeVal = d.toISOString().slice(0, 10);
      } else {
        timeVal = ts[i];
      }
      if (seen.has(timeVal)) continue;
      seen.add(timeVal);

      candles.push({
        time: timeVal,
        open: Number(o.toFixed(2)),
        high: Number(h.toFixed(2)),
        low: Number(l.toFixed(2)),
        close: Number(c.toFixed(2)),
        volume: Math.round(v)
      });
    }

    const lastClose = candles.length ? candles[candles.length - 1].close : meta.regularMarketPrice;
    const price = Number((meta.regularMarketPrice ?? lastClose ?? 0).toFixed(2));
    const prevClose = Number((meta.chartPreviousClose ?? meta.previousClose ?? lastClose ?? price).toFixed(2));
    const dayPrev = candles.length >= 2 ? candles[candles.length - 2].close : prevClose;
    const refClose = interval === '1d' ? dayPrev : prevClose;
    const change = Number((price - refClose).toFixed(2));
    const changePct = refClose ? Number(((change / refClose) * 100).toFixed(2)) : 0;

    return res.status(200).json({
      symbol: rawSymbol,
      yfSymbol,
      price,
      previousClose: refClose,
      change,
      changePct,
      currency: meta.currency || 'INR',
      range,
      interval,
      marketTime: meta.regularMarketTime || null,
      candles
    });
  } catch (err) {
    return res.status(502).json({ error: String(err.message || err) });
  }
};
