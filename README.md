# Infrastructure Monitoring Stack

A self-contained, locally-runnable monitoring stack with metrics collection, alerting, and a live demo instrumented application. Runs entirely in Docker — no cloud account required.

---

## Architecture

```
┌──────────────────────────────────────────────────────────────────────┐
│                          Docker Network                               │
│                                                                       │
│  ┌─────────────┐  scrapes   ┌──────────────────────────────────────┐ │
│  │  Prometheus │◄───────────┤  node-exporter  :9100                │ │
│  │  :9090      │            │  (host CPU/mem/disk/network)          │ │
│  │             │◄───────────┤  sample-app     :8080                │ │
│  │             │◄───────────┤  alertmanager   :9093                │ │
│  │             │◄───────────┤  prometheus     :9090 (self)         │ │
│  └──────┬──────┘            └──────────────────────────────────────┘ │
│         │ evaluates                                                    │
│         │ alert rules ──────► alertmanager :9093                      │
│         │                          │                                  │
│         │ queries                  └──► Slack / webhook (optional)    │
│  ┌──────▼──────┐                                                      │
│  │   Grafana   │                                                      │
│  │   :3000     │                                                      │
│  └─────────────┘                                                      │
│                                                                       │
│  [demo profile only]                                                  │
│  ┌─────────────┐                                                      │
│  │   stress    │  spikes CPU → triggers HighCPUUsage alert           │
│  └─────────────┘                                                      │
└──────────────────────────────────────────────────────────────────────┘
```

### Components

| Service | Image | Port | Role |
|---|---|---|---|
| **Prometheus** | `prom/prometheus:v2.51.0` | 9090 | Scrapes all targets every 15s, evaluates alert rules, forwards firing alerts to Alertmanager. 15-day retention. |
| **Alertmanager** | `prom/alertmanager:v0.27.0` | 9093 | Deduplicates, groups, and routes alerts. Default: null receiver (UI only). Optional: Slack via webhook. |
| **Grafana** | `grafana/grafana:10.4.2` | 3000 | Auto-provisioned with two dashboards: system metrics and sample-app request metrics. |
| **node-exporter** | `prom/node-exporter:v1.7.0` | 9100 | Exports host CPU, memory, disk, network, and load metrics. |
| **sample-app** | `./sample-app` (built locally) | 8080 | Instrumented Node.js/Express service with a custom request counter and latency histogram via prom-client. |
| **stress** *(demo only)* | `polinux/stress` | — | Spikes CPU to demonstrate alert firing. Opt-in via `--profile demo`. |

---

## Quick Start

### Prerequisites

- [Docker Desktop](https://www.docker.com/products/docker-desktop/) for Mac (includes Docker Compose v2)

### Start the stack

```bash
docker compose up -d
```

On first run, Docker builds the `sample-app` image (~30s) and pulls the remaining images (~800 MB total). All health checks pass within 60–90 seconds.

### Stop the stack

```bash
docker compose down
```

All data (Prometheus TSDB, Grafana state, Alertmanager data) persists in named Docker volumes. To delete everything:

```bash
docker compose down -v
```

### View logs

```bash
docker compose logs -f                   # all services
docker compose logs -f prometheus        # single service
docker compose logs -f alertmanager
docker compose logs -f sample-app
```

---

## Accessing the Services

| Service | URL | Credentials |
|---|---|---|
| **Grafana** | http://localhost:3000 | `admin` / `admin` |
| **Prometheus** | http://localhost:9090 | none |
| **Alertmanager** | http://localhost:9093 | none |
| **sample-app** | http://localhost:8080 | none |
| **node-exporter** | http://localhost:9100/metrics | none |

### Grafana dashboards

Two dashboards auto-load on startup:

- **Node Exporter — System Metrics** (home dashboard): CPU, memory, disk I/O, network, system load, filesystem usage, process activity
- **Sample App — Request Metrics**: request rate by route, latency percentiles (p50/p95/p99), status code breakdown, Node.js heap memory

### Prometheus alerts

Navigate to **http://localhost:9090/alerts** to see the current state of all alert rules:
- `HighCPUUsage` — warning, fires when CPU > 80% for 2 minutes
- `HighMemoryUsage` — critical, fires when memory > 90% for 2 minutes
- `InstanceDown` — critical, fires when any scrape target goes down for 1 minute
- `HighErrorRate` — warning, fires when sample-app 5xx rate > 5% for 2 minutes

### Alertmanager UI

Navigate to **http://localhost:9093** to see active alerts, silences, and receiver configuration. By default all alerts are received silently (null receiver) — they appear here but are not forwarded.

---

## Demo: Trigger a CPU Alert

This demonstrates the full alerting pipeline: alert rule fires in Prometheus → forwarded to Alertmanager → visible in both UIs.

### Step 1 — Start the stress container

```bash
docker compose --profile demo up -d stress
```

This starts a container running `stress --cpu 4 --timeout 300` (4 CPU workers, 5-minute limit).

### Step 2 — Watch the alert state in Prometheus

Open **http://localhost:9090/alerts** and watch `HighCPUUsage` transition:

```
INACTIVE → PENDING (CPU crossed 80%) → FIRING (sustained for 2 minutes)
```

The transition from PENDING → FIRING takes up to 2 minutes (the `for: 2m` duration in the rule). Reload the page every 30 seconds.

### Step 3 — Confirm in Alertmanager

Open **http://localhost:9093** — once the alert is FIRING in Prometheus it appears here grouped by `alertname` and `severity`.

### Step 4 — Stop the stress test

```bash
docker compose --profile demo down stress
```

Within the next scrape interval (~15s), CPU drops and the alert transitions back to INACTIVE. Alertmanager marks it as resolved.

---

## Demo: Generate Sample App Traffic

Generate a mix of fast, slow, and error requests so the Grafana dashboard has data to display:

```bash
# Run 200 requests across all endpoints (requires curl)
for i in $(seq 1 200); do
  curl -s http://localhost:8080/hello > /dev/null
  curl -s http://localhost:8080/slow  > /dev/null
  curl -s http://localhost:8080/error > /dev/null
done

# Or run continuously in the background (~2 req/sec)
while true; do
  curl -s http://localhost:8080/hello > /dev/null
  curl -s http://localhost:8080/slow  > /dev/null
  sleep 0.5
done &
```

Then open the **Sample App — Request Metrics** dashboard in Grafana. Latency percentiles become meaningful after ~30 seconds of traffic on `/slow`.

To trigger the `HighErrorRate` alert specifically, hammer `/error`:

```bash
for i in $(seq 1 500); do curl -s http://localhost:8080/error > /dev/null; done
```

---

## Slack Alerting Setup (Optional)

Alerts work without Slack — they appear in the Alertmanager UI. To enable Slack forwarding:

1. Create a Slack app at https://api.slack.com/apps → **New App → From Scratch → Incoming Webhooks → Activate → Add New Webhook to Workspace**
2. Copy the webhook URL
3. Open `alertmanager/alertmanager.yml` and:
   - Replace `https://hooks.slack.com/services/REPLACE/WITH/YOUR_WEBHOOK_URL` with your URL
   - Change `receiver: 'null'` (in the `route:` block) to `receiver: 'slack'`
   - Optionally update the `channel:` field
4. Reload Alertmanager without restarting:
   ```bash
   curl -X POST http://localhost:9093/-/reload
   ```

---

## Alert Rules Reference

Rules live in `prometheus/alert.rules.yml`.

| Alert | Condition | Duration | Severity |
|---|---|---|---|
| `HighCPUUsage` | CPU usage > 80% | 2 minutes | warning |
| `HighMemoryUsage` | Memory usage > 90% | 2 minutes | critical |
| `InstanceDown` | Any scrape target unreachable | 1 minute | critical |
| `HighErrorRate` | sample-app 5xx rate > 5% | 2 minutes | warning |

---

## Project Structure

```
.
├── docker-compose.yml                         # All services, volumes, networks
├── .env.example                               # Environment variable reference
│
├── prometheus/
│   ├── prometheus.yml                         # Scrape config, alertmanager endpoint
│   └── alert.rules.yml                        # All Prometheus alerting rules
│
├── alertmanager/
│   └── alertmanager.yml                       # Routing tree, null + Slack receivers
│
├── grafana/
│   ├── provisioning/
│   │   ├── datasources/prometheus.yml         # Auto-registers Prometheus datasource
│   │   └── dashboards/dashboards.yml          # Points Grafana at dashboards folder
│   └── dashboards/
│       ├── node-exporter.json                 # System metrics dashboard
│       └── sample-app.json                    # App request metrics dashboard
│
└── sample-app/
    ├── Dockerfile
    ├── package.json
    └── index.js                               # Express + prom-client instrumentation
```

---

## Configuration Notes

### Prometheus retention
15 days by default. Change `--storage.tsdb.retention.time` in `docker-compose.yml`.

### Scrape interval
15 seconds. Adjust `scrape_interval` and `evaluation_interval` in `prometheus/prometheus.yml`. Note: alert `for:` durations in the rules file are independent and can stay at their current values.

### Grafana credentials
Set via environment variables in `docker-compose.yml` (`GF_SECURITY_ADMIN_USER`, `GF_SECURITY_ADMIN_PASSWORD`). Change before first run, or update via the Grafana UI after login.

### Persistent volumes
Three named volumes keep all state across restarts:
- `prometheus_data` — raw TSDB blocks
- `grafana_data` — dashboards, users, plugins
- `alertmanager_data` — silences and notification log

### macOS note
Docker Desktop runs a Linux VM on macOS. The node-exporter mounts `/proc`, `/sys`, and `/` from that VM, so system metrics reflect the Docker VM environment, not raw Mac hardware. CPU and memory readings are accurate for Docker workloads.

---

## Useful PromQL Queries

Run these at **http://localhost:9090** or in a Grafana Explore panel:

```promql
# Current CPU usage %
100 - (avg(rate(node_cpu_seconds_total{mode="idle"}[5m])) * 100)

# Memory usage %
(1 - (node_memory_MemAvailable_bytes / node_memory_MemTotal_bytes)) * 100

# sample-app request rate per second
sum(rate(http_requests_total{job="sample-app"}[1m]))

# sample-app p95 latency
histogram_quantile(0.95, sum(rate(http_request_duration_seconds_bucket{job="sample-app"}[5m])) by (le))

# sample-app error rate %
sum(rate(http_requests_total{job="sample-app", status_code=~"5.."}[2m]))
/ sum(rate(http_requests_total{job="sample-app"}[2m])) * 100

# Targets currently down
up == 0
```

---

## Design Decisions

**Pull-based metrics collection**
Prometheus scrapes targets on a schedule rather than having services push metrics in. This makes it easy to detect when a target goes silent (the `InstanceDown` alert fires automatically), and keeps instrumentation logic out of service startup paths.

**File-based Grafana provisioning**
Datasources and dashboards are declared in YAML/JSON files under `grafana/provisioning/` rather than configured through the UI. This means the stack is fully reproducible — `docker compose up` on a fresh machine produces an identical Grafana state every time, with no manual click-through required.

**Null receiver as the default Alertmanager route**
Alertmanager is wired up and receiving alerts immediately, but the default route drops them silently. This lets you explore the full alerting pipeline (Prometheus evaluates rules → forwards to Alertmanager → alert appears at `:9093`) without needing a Slack workspace or any external dependency to get started.

**Inhibition rules**
`alertmanager.yml` includes an inhibit rule that suppresses `warning`-severity alerts when a `critical` alert for the same `alertname` and `instance` is already firing. This prevents alert fatigue when a single root cause would otherwise generate both a warning and a critical notification.

**Demo profile isolation**
The stress container is declared under a separate `demo` Compose profile so it can never accidentally start with the main stack. A `docker compose up -d` with no flags is always safe; the CPU spike is always an explicit, opt-in action.

**Histogram over summary for latency**
`http_request_duration_seconds` in the sample app uses a `Histogram` rather than a `Summary`. Histograms are aggregatable across replicas (`histogram_quantile` works on summed buckets), whereas Summary quantiles are computed client-side and cannot be meaningfully combined. The choice matters when you eventually run more than one instance.

**Non-root container for sample-app**
The `Dockerfile` drops to `USER node` before the process starts. This follows the principle of least privilege — the app process has no ability to modify system files or install packages even if it were somehow compromised.

---

## Production Considerations

This stack is intentionally scoped for local use. Before running anything like it in production, these are the gaps to close:

**Authentication and TLS**
Prometheus, Alertmanager, and node-exporter have no authentication or encryption by default. In production, place them behind a reverse proxy (nginx, Traefik, or a cloud load balancer) with TLS termination and HTTP basic auth or OAuth2 proxy.

**Secrets management**
The Grafana admin password and Slack webhook URL are stored in plaintext config files. Production deployments should use Docker secrets, Kubernetes secrets, Vault, or a cloud-native secrets manager. Never commit real credentials to version control.

**Storage and retention**
The 15-day TSDB retention is fine for a laptop. Production systems typically ship metrics to remote long-term storage (Thanos, Cortex, Mimir, or a managed service like Grafana Cloud or Amazon Managed Prometheus) with months or years of retention. The Prometheus `--web.enable-lifecycle` flag also exposes an unauthenticated reload endpoint — restrict access to it.

**High availability**
A single Prometheus instance is a single point of failure. Production setups run Prometheus in pairs with identical scrape configs, or use the Prometheus Operator on Kubernetes which handles HA, rolling updates, and rule management declaratively.

**Alert routing maturity**
The current routing tree has two routes (critical and warning) pointing at the same receiver. A real setup adds on-call escalation (PagerDuty for critical, Slack for warning), time-based routing (silence non-critical alerts outside business hours), and per-team routing by label.

**Resource limits**
None of the containers have CPU or memory limits set. Add `deploy.resources.limits` entries in `docker-compose.yml`, or equivalent Kubernetes requests/limits, to prevent a runaway container from starving others.

**Cardinality control**
The sample app uses `req.path` as a label, which is fine for a handful of known routes. In production, use the route pattern (e.g., `/users/:id` not `/users/12345`) to avoid high-cardinality labels that balloon Prometheus memory usage.

---

## Tech Stack

- [Prometheus](https://prometheus.io/) — time-series metrics database and alerting engine
- [Alertmanager](https://prometheus.io/docs/alerting/latest/alertmanager/) — alert deduplication, grouping, and routing
- [Grafana](https://grafana.com/) — visualization and dashboarding
- [node-exporter](https://github.com/prometheus/node_exporter) — host-level system metrics exporter
- [prom-client](https://github.com/siimon/prom-client) — Prometheus instrumentation library for Node.js
- [Docker Compose](https://docs.docker.com/compose/) — multi-container orchestration
