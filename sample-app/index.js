'use strict';

const express = require('express');
const client  = require('prom-client');

const app      = express();
const register = new client.Registry();

// Attach a default label to every metric this process emits.
register.setDefaultLabels({ app: 'sample-app' });

// Built-in process/Node.js metrics (heap, GC, event-loop lag, etc.).
client.collectDefaultMetrics({ register });

// ── Custom metrics ────────────────────────────────────────────────────────────

const httpRequestsTotal = new client.Counter({
  name: 'http_requests_total',
  help: 'Total number of HTTP requests received',
  labelNames: ['method', 'route', 'status_code'],
  registers: [register],
});

const httpRequestDurationSeconds = new client.Histogram({
  name: 'http_request_duration_seconds',
  help: 'HTTP request latency in seconds',
  labelNames: ['method', 'route', 'status_code'],
  // Buckets cover sub-millisecond to 5-second responses.
  buckets: [0.001, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
  registers: [register],
});

// ── Instrumentation middleware ────────────────────────────────────────────────

app.use((req, res, next) => {
  if (req.path === '/metrics') return next(); // don't instrument the scrape endpoint itself

  const stopTimer = httpRequestDurationSeconds.startTimer({
    method: req.method,
    route: req.path,
  });

  res.on('finish', () => {
    const labels = { method: req.method, route: req.path, status_code: res.statusCode };
    httpRequestsTotal.inc(labels);
    stopTimer({ status_code: res.statusCode });
  });

  next();
});

// ── Routes ────────────────────────────────────────────────────────────────────

app.get('/', (req, res) => {
  res.json({
    service: 'sample-app',
    message: 'Instrumented Express service — try /hello, /slow, /error',
    endpoints: {
      '/':       'this response',
      '/hello':  'random greeting (fast, ~0ms)',
      '/slow':   'variable latency (50–500ms) — good for histogram demos',
      '/error':  'always returns 500 — good for error-rate demos',
      '/metrics': 'Prometheus scrape endpoint',
    },
  });
});

app.get('/hello', (req, res) => {
  const names = ['Alice', 'Bob', 'Charlie', 'Diana', 'Eve'];
  const name  = names[Math.floor(Math.random() * names.length)];
  res.json({ message: `Hello, ${name}!`, timestamp: new Date().toISOString() });
});

// Variable-latency endpoint — useful for demonstrating histogram quantiles.
app.get('/slow', async (req, res) => {
  const delayMs = 50 + Math.random() * 450; // 50–500ms
  await new Promise(r => setTimeout(r, delayMs));
  res.json({ message: 'Slow response', delay_ms: Math.round(delayMs) });
});

// Always errors — useful for demonstrating the HighErrorRate alert rule.
app.get('/error', (req, res) => {
  res.status(500).json({ error: 'Simulated 500 — intentional for alerting demos' });
});

// ── Prometheus scrape endpoint ────────────────────────────────────────────────

app.get('/metrics', async (req, res) => {
  res.set('Content-Type', register.contentType);
  res.end(await register.metrics());
});

// ── Start ─────────────────────────────────────────────────────────────────────

const PORT = process.env.PORT || 8080;
app.listen(PORT, () => {
  console.log(`sample-app listening on :${PORT}`);
  console.log(`Metrics available at http://localhost:${PORT}/metrics`);
});
