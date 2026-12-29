<a id="top"></a>

<!-- ========================= HERO / BRANDING ========================= -->
<div align="center">

<img src="./docs/cloud-dynasty-banner.svg" alt="InventoryPulse AI — Cloud Dynasty: Beyond Boundaries, Beyond Time." width="100%" />

<h1>InventoryPulse AI</h1>

<p>
<strong>Continuous Shadow AI discovery, deterministic risk intelligence, and an audit-ready AI system register — crafted under the Cloud Dynasty Architecture.</strong>
</p>

<p>
<em>Beyond Boundaries, Beyond Time. · Built on Vision, United by Purpose, Defined by Infinity.</em>
</p>

<p>
<a href="./docs/INTEGRATIONS.md">Documentation</a> ·
<a href="https://github.com/Vedrathod21/inventorypulse-ai/discussions">Discussions</a> ·
<a href="https://github.com/Vedrathod21/inventorypulse-ai/issues">Report an Issue</a> ·
<a href="./CHANGELOG.md">Changelog</a>
</p>

<p>
<img src="https://img.shields.io/github/stars/Vedrathod21/inventorypulse-ai?style=for-the-badge&logo=github&color=C8A96B&labelColor=080F1D&label=STARS" alt="GitHub stars" />
<img src="https://img.shields.io/github/forks/Vedrathod21/inventorypulse-ai?style=for-the-badge&logo=github&color=315D91&labelColor=080F1D&label=FORKS" alt="GitHub forks" />
<img src="https://img.shields.io/github/issues/Vedrathod21/inventorypulse-ai?style=for-the-badge&logo=github&color=6550A0&labelColor=080F1D&label=ISSUES" alt="Open issues" />
<img src="https://img.shields.io/badge/version-2.6.0-C8A96B?style=for-the-badge&labelColor=080F1D" alt="Version 2.6.0" />
</p>

<p>
<img src="https://img.shields.io/badge/status-active-315D91?style=flat-square&labelColor=030509" alt="Project status: active" />
<img src="https://img.shields.io/badge/node-%3E%3D22-D9E0E8?style=flat-square&labelColor=030509" alt="Node.js 22+" />
<img src="https://img.shields.io/badge/persistence-SQLite%20WAL%20%2B%20PostgreSQL-6550A0?style=flat-square&labelColor=030509" alt="Persistence: SQLite WAL and PostgreSQL" />
<img src="https://img.shields.io/badge/tests-44%2F44%20passing-C8A96B?style=flat-square&labelColor=030509" alt="44 of 44 tests passing" />
</p>

<p>
Discover unapproved AI across codebases, SaaS catalogs, GitHub repositories, Slack/Notion workspaces, and API gateway logs — then classify, govern, monitor, and export audit-ready compliance evidence from one sovereign register.
</p>

</div>

---

## Navigation

- [Introduction — Who I Am](#-introduction--who-i-am)
- [What You Build](#-what-you-build)
- [What Is This Project?](#-what-is-this-project)
- [Problem Statement](#-problem-statement)
- [Features](#-features)
- [Tech Stack](#-tech-stack)
- [Installation](#-installation)
- [How to Use](#-how-to-use)
- [Project Architecture](#-project-architecture)
- [Engineering Experiments & Benchmarks](#-engineering-experiments--benchmarks)
- [Why Use This Project?](#-why-use-this-project)
- [Roadmap](#-roadmap)
- [FAQ](#-frequently-asked-questions-faq)
- [Contributing](#-contributing)
- [Issues and Feedback](#-issues-and-feedback)
- [License](#-license)
- [Support](#-support)
- [Author & Credits](#-author--credits)

---

## Introduction — Who I Am

Hello! I'm **Rathod Ved Manishkumar**, an independent technology enthusiast passionate about innovation, programming, artificial intelligence, and building useful digital solutions. I enjoy exploring emerging technologies, learning new concepts, experimenting with ideas, and developing projects that can solve real-world problems.

My mission is to explore the possibilities of technology and contribute to the open-source community by building meaningful, practical, and innovative projects.

### Areas of Interest

- Artificial Intelligence (AI), Generative AI, and Large Language Models (LLMs)
- Agentic AI, AI agents, and intelligent systems
- Software development, automation, and productivity
- Open-source technology and developer tools
- Research, innovation, and emerging technologies
- Human emotional systems

### What I Do

- Explore modern technologies and AI innovations.
- Build and experiment with software projects.
- Research AI-powered tools and applications.
- Explore automation and intelligent systems.
- Learn through practical implementation.
- Share knowledge and contribute to open-source projects.

### My Technology Perspective

I am particularly interested in understanding how AI, intelligent agents, automation, and modern software technologies can work together to create useful solutions.

### Open-Source Vision

I believe open-source technology makes innovation accessible to everyone. My vision is to build, improve, and share projects that developers, learners, and technology enthusiasts can explore and benefit from.

### Collaboration

I welcome opportunities to connect with developers, researchers, innovators, and open-source enthusiasts. I am always interested in learning, exchanging ideas, and exploring meaningful collaborations.

### Personal Philosophy

- Keep learning.
- Think creatively.
- Build practically.
- Experiment continuously.
- Share knowledge.
- Innovate responsibly.
- Quality over quantity.
- Faith over time.
- Trust beyond time.
- Beyond boundaries. Beyond time.

*Exploring Technology. Building Ideas. Creating Possibilities.*

---

## What You Build

- **Core domain:** AI Governance, Continuous Shadow AI Discovery, and Compliance Engineering
- **Primary capability:** Automated discovery and canonical inventory of internal AI builds, embedded SaaS AI features, and outbound AI API endpoints — paired with risk scoring, policy enforcement, vendor/incident tracking, and audit exports
- **Target audience:** Security teams, AI governance committees, engineering leaders, auditors, and procurement teams
- **Main outcome:** Transition from fragmented spreadsheets and blind Shadow AI usage to a traceable, SHA-256-verified AI System Register ready for regulatory reviews
- **Project type:** Full-stack TypeScript Web Application + REST API (`OpenAPI 3.0.3`)

---

## What Is This Project?

**InventoryPulse AI** is a self-hosted, full-stack AI inventory and governance platform built with **Node.js 22**, **Express**, **TypeScript**, and **SQLite WAL** (with an optional transactional **PostgreSQL** sync bridge). It runs out of the box with zero external database setup required and exposes both a dual-realm web console (**Cloud Dynasty Midnight Realm** & **Eternal Ivory Light Realm**) and an OpenAPI-documented REST API.

### At a Glance

| Item | Details |
| :--- | :--- |
| **Project** | InventoryPulse AI |
| **Brand Architecture** | Cloud Dynasty — *Beyond Boundaries. Beyond Time.* |
| **Category** | Shadow AI Discovery & AI Governance Register |
| **Main purpose** | Continuous discovery, risk scoring, policy monitoring, and audit-ready reporting for enterprise AI systems |
| **Audience** | Security, Compliance, AI Governance, Engineering, and Procurement teams |
| **Current version** | `2.6.0` |
| **Status** | Active |
| **License** | No `LICENSE` file currently present in repository (see [License](#-license)) |
| **API Documentation** | `GET /docs` (interactive UI) · `GET /openapi.json` (OpenAPI 3.0.3 spec) |

---

## Problem Statement

Organizations adopting generative and embedded AI face recurring operational blind spots:

1. **Unmonitored Shadow AI:** Engineering teams integrate LLM SDKs or call external endpoints directly without registering systems in a central inventory.
2. **Hidden Embedded SaaS AI:** Approved vendors quietly enable generative AI features inside existing contracts without DPA review or model-training opt-out verification.
3. **Fragmented Governance Evidence:** Risk classifications, review decisions, policies, incidents, and supporting links live across disconnected spreadsheets and tickets.
4. **Brittle Audit Preparation:** Producing verifiable, formula-safe exports and tracing who changed a system's risk tier or status becomes slow and error-prone.

### Our Approach

InventoryPulse AI combines **honest, clearly labeled discovery connectors** (separating live scanners from simulated demo adapters), **deterministic rule-based risk intelligence** (kept strictly separate from human-approved risk levels), **6-framework compliance mapping**, **immutable audit logging**, and **durable SQLite WAL persistence** with optional **PostgreSQL** synchronization and portable `.sql` dumps.

---

## Features

| Feature | Description |
| :--- | :--- |
| **Multi-Source Discovery Pulse** | `POST /pulse?mode=live` orchestrates local code scans, GitHub REST scans, SaaS catalog exports, Slack/Notion API discovery, and API gateway log analysis, reporting explicit per-stream readiness (`ran_live`, `unconfigured`, `skipped`, `error`). Simulated demo adapters (`mode=demo`) remain clearly labeled. |
| **Canonical AI System Register** | Deduplicates discovered systems by name, supports natural-language query parsing (`GET /systems/query`), server-side pagination/sorting, bulk remediation (`POST /systems/bulk`), and full change history (`GET /systems/:id/history`). |
| **Deterministic Risk Intelligence** | Computes transparent, rule-based risk scores (0–100) and prioritization cues without conflating automated scores with human-approved EU AI Act risk classifications. |
| **6-Framework Compliance Mapping** | Evaluates live inventory gaps across **EU AI Act**, **ISO/IEC 42001**, **NIST AI RMF**, **GDPR**, **SOC 2**, and **ISO/IEC 27001**, paired with persistent assessment questionnaires. |
| **Policies, Scheduler & Alerts** | Seeds 6 governance policies (`POL-001`–`POL-006`), evaluates live violations, schedules background discovery scans (`5–10,080` min), and tracks alerts with acknowledgment and auto-resolution. |
| **Governance Intelligence & Graph** | Provides a weighted Governance Maturity Index, deterministic live-data Q&A (`POST /intelligence/ask` — zero speculative LLM output), and an interactive SVG relationship graph connecting systems, vendors, models, departments, and incidents. |
| **Audit-Ready Exports & Provenance** | Generates formula-safe CSVs, JSON packs, deterministic executive summaries, and 7-sheet Excel workbooks (`.xlsx` via `exceljs`) — each stamped with `X-Export-SHA256` checksums and recorded in `export_history`. |
| **Online Backups & PostgreSQL Bridge** | Streams consistent SQLite hot snapshots (`VACUUM INTO`), generates portable 15-table PostgreSQL `.sql` dumps, and transactionally syncs SQLite → PostgreSQL when `DATABASE_URL` is configured (returning honest `503` when unset). |
| **Optional RBAC & Security Controls** | Supports salted `scrypt` password hashing, SHA-256 session token digests, 4-role RBAC (`admin`, `governor`, `auditor`, `viewer`), secret-redacting structured logs, path-containment guards, and sliding-window rate limiters. |
| **Cloud Dynasty Dual-Realm UI** | Styled with the **Celestial Sovereignty** palette (`#030509` Infinite Black, `#080F1D` Midnight Navy, `#C8A96B` Dynasty Gold, `#AAB7C8` Platinum) plus a live toggle to the **Light Realm** (`#F4F3EF` Eternal Ivory), custom animated emblem, Seven Pillars navigation index, and monumental footer. |

---

## Tech Stack

| Layer | Technology | Purpose |
| :--- | :--- | :--- |
| **Runtime** | Node.js `v22+` (`node:sqlite`, `node:crypto`, `node:fs`) | Built-in WAL-mode SQLite engine, `scrypt` password hashing, and SHA-256 export digests |
| **Language** | TypeScript `^5.7.2` (`tsx` for dev/tests) | Strict type-safe backend, connectors, policy engine, and test suite |
| **Backend** | Express `^4.21.2`, `cors` | REST API, static asset delivery, security headers, and rate limiting |
| **Frontend** | Semantic HTML5, CSS3 Custom Properties, Vanilla JS | Zero-bundler dual-realm workspace (`Midnight Realm` / `Light Realm`) and interactive SVG graph |
| **Database** | SQLite WAL (built-in) · PostgreSQL (`pg ^8.23.1`) | Zero-setup durable local persistence + optional transactional PostgreSQL sync |
| **Reporting** | `exceljs ^4.4.0` | Multi-sheet formula-safe `.xlsx` audit workbook generation |
| **Infrastructure** | Docker (`Dockerfile`, `docker-compose.yml`) | Multi-stage production container with optional PostgreSQL Compose profile |
| **Testing** | Custom TypeScript test runner (`tests/inventorypulse.test.ts`) | 44 end-to-end unit, persistence, security, connector, and HTTP route checks |

### Verified Technologies

<p align="left">
<img src="https://skillicons.dev/icons?i=ts,nodejs,express,postgres,sqlite,html,css,js,docker,github&theme=dark" alt="Technologies used: TypeScript, Node.js, Express, PostgreSQL, SQLite, HTML, CSS, JavaScript, Docker, GitHub" />
</p>

<sub>Verified against `package.json`, `tsconfig.json`, `Dockerfile`, and `src/`.</sub>

---

## Installation

### Prerequisites

- **Node.js** `22.x` or newer (required for built-in `node:sqlite`)
- **npm** (bundled with Node.js)
- Optional: **Docker** & **Docker Compose** for containerized deployment
- Optional: **PostgreSQL 16+** if enabling the runtime sync bridge via `DATABASE_URL`

### Clone the Repository

```bash
git clone https://github.com/Vedrathod21/inventorypulse-ai.git
cd inventorypulse-ai
```

### Install Dependencies

```bash
npm install
```

### Configure Environment

Copy `.env.example` and configure only what you need (all variables are optional for local open preview):

```bash
cp .env.example .env
```

Key variables documented in `.env.example`:

| Variable | Default / Behavior |
| :--- | :--- |
| `PORT` / `HOST` | `3000` / `0.0.0.0` |
| `DB_PATH` | `./data/inventorypulse.db` |
| `SEED_DEMO` | `true` (seeds demo register on empty DB when not `"false"`) |
| `ENABLE_AUTH` | `false` (open preview); set `true` to enforce RBAC sign-in & first-run admin setup |
| `ADMIN_PASSCODE` | Optional server-side admin override when `ENABLE_AUTH=true` |
| `DATABASE_URL` | Optional PostgreSQL connection string for `/db/postgres/verify` & `/db/postgres/sync` |
| `DATABASE_SSL` / `PGSSLMODE` / `PGSSL_REJECT_UNAUTHORIZED` | Optional PostgreSQL TLS configuration |
| `CODE_SCAN_ROOT` | Override root directory scanned by `code_local_live` |
| `SAAS_CATALOG_PATH` / `TELEMETRY_LOG_PATH` | Optional workspace-contained paths for automated live pulses |
| `LIVE_SCHEDULER` | Set `true` to run scheduled background scans in live connector mode |
| `GITHUB_TOKEN` / `GITHUB_REPO` / `GITHUB_BRANCH` | Optional credentials for private/default GitHub scanning |
| `SLACK_BOT_TOKEN` / `NOTION_TOKEN` | Optional tokens for live Slack & Notion workspace discovery |

> Never commit `.env` files, secrets, tokens, or credentials to version control.

---

## How to Use

### Quick Start

```bash
npm run dev
```

Open `http://localhost:3000` in your browser. Interactive OpenAPI documentation is available at `http://localhost:3000/docs`.

### Docker Deployment

```bash
# Default persistent SQLite runtime (./data:/app/data)
docker compose up --build -d

# Optional standalone PostgreSQL database profile
docker compose --profile postgres up -d
```

### Build, Lint & Test

```bash
npm run lint    # TypeScript type-check (tsc --noEmit)
npm run build   # Compile backend to dist/
npm test        # Run all 44 unit & HTTP integration tests
```

### Key API Endpoints

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/health` | Service status, persistence engine, applied migration count, and auth mode |
| `GET` | `/systems/query` | Filtered, sorted, and paginated AI system register |
| `POST` | `/systems` | Register a new AI system |
| `POST` | `/pulse?mode=live` | Run live multi-source discovery pulse (`mode=demo` for simulated adapters) |
| `GET` | `/connectors/diagnostics` | Secret-safe readiness check across SQLite, PostgreSQL, and connectors |
| `GET` | `/intelligence/maturity` | Live weighted Governance Maturity Index (0–100) |
| `GET` | `/intelligence/graph` | AI ecosystem relationship graph (systems, vendors, models, departments, incidents) |
| `GET` | `/audit/export.xlsx` | Download 7-sheet formula-safe Excel audit workbook with `X-Export-SHA256` |
| `GET` | `/db/sqlite/backup/download` | Download consistent online SQLite `VACUUM INTO` snapshot (`.db`) |
| `GET` | `/db/postgres/dump.sql` | Download portable 15-table PostgreSQL DDL + upsert `.sql` dump |

Example request:

```bash
curl -sS "http://127.0.0.1:3000/health"
```

---

## Project Architecture

InventoryPulse AI follows a modular, layered client-server architecture with clear separation between discovery adapters, domain logic, persistence, reporting, and the dual-realm web console.

### Architecture Layers

| Layer | Responsibility | Key Modules |
| :--- | :--- | :--- |
| **Input & Connectors** | Validates REST payloads and collects live/simulated AI discovery signals | `server.ts`, `src/connectors/*` (`localCode`, `github`, `saasCatalog`, `apiTelemetry`, `livePulse`) |
| **Domain & Intelligence** | Deduplicates inventory, scores risk, evaluates compliance & policies, computes maturity graph | `src/models.ts`, `src/service.ts`, `src/riskEngine.ts`, `src/enterprise.ts`, `src/policies.ts`, `src/intelligence.ts`, `src/scheduler.ts` |
| **Persistence & Security** | Manages transactional SQLite WAL migrations, optional PostgreSQL sync, RBAC, and redacted logging | `src/db/database.ts`, `src/db/postgres.ts`, `src/repository.ts`, `src/auth.ts`, `src/logger.ts` |
| **Output & Presentation** | Streams CSV/JSON/XLSX/SQL exports, serves OpenAPI docs, renders the Cloud Dynasty web workspace | `src/reports.ts`, `src/openapi.ts`, `public/index.html`, `public/styles.css`, `public/app.js`, `public/docs.html` |

### System Workflow

```mermaid
flowchart TD
    A["Input & Discovery Connectors<br/>Local Code · GitHub · SaaS · Slack/Notion · Telemetry"] --> B["Normalization & Auth Gate<br/>Validation · Rate Limiting · Optional RBAC"]
    B --> C["Core Governance Engine<br/>Deduplication · Risk Engine · Policies · 6 Frameworks"]
    C --> D["Persistence & Provenance<br/>SQLite WAL (6 Migrations) · Optional PostgreSQL Sync"]
    D --> E["Output & Cloud Dynasty UI<br/>Midnight / Light Realm · XLSX · CSV · JSON · SQL Dump"]
    E -. "Audit Feedback & Scheduled Scans" .-> A

    style A fill:#080F1D,stroke:#315D91,color:#F4F3EF
    style B fill:#0E1629,stroke:#6550A0,color:#F4F3EF
    style C fill:#101827,stroke:#C8A96B,color:#F4F3EF
    style D fill:#080F1D,stroke:#AAB7C8,color:#F4F3EF
    style E fill:#030509,stroke:#C8A96B,color:#D9E0E8
```

### Repository Structure

```text
inventorypulse-ai/
├── db/
│   └── migrations/postgres/
│       └── 001_schema.sql
├── demo/
│   └── audit_export.json
├── docs/
│   ├── ARCHITECTURE_AUDIT.md
│   ├── CD_UAMMPIEO_V25_EVOLUTION_REPORT.md
│   ├── INFINITY_DYNASTY_REPORT.md
│   ├── INTEGRATIONS.md
│   ├── InventoryPulse_AI_CloudDynasty_Product_Spec.docx
│   ├── InventoryPulse_AI_CloudDynasty_Product_Spec.pdf
│   ├── MASTER_DELIVERY_REPORT.md
│   └── cloud-dynasty-banner.svg
├── public/
│   ├── app.js
│   ├── docs.html
│   ├── index.html
│   └── styles.css
├── src/
│   ├── connectors/
│   │   ├── apiTelemetry.ts
│   │   ├── github.ts
│   │   ├── livePulse.ts
│   │   ├── localCode.ts
│   │   └── saasCatalog.ts
│   ├── db/
│   │   ├── database.ts
│   │   └── postgres.ts
│   ├── auth.ts
│   ├── discovery.ts
│   ├── enterprise.ts
│   ├── intelligence.ts
│   ├── logger.ts
│   ├── models.ts
│   ├── openapi.ts
│   ├── policies.ts
│   ├── reports.ts
│   ├── repository.ts
│   ├── riskEngine.ts
│   ├── scheduler.ts
│   └── service.ts
├── tests/
│   └── inventorypulse.test.ts
├── .env.example
├── CHANGELOG.md
├── Dockerfile
├── docker-compose.yml
├── futureroadmap.md
├── metadata.json
├── package.json
├── README.md
├── SECURITY.md
├── server.ts
└── tsconfig.json
```

---

## Engineering Experiments & Benchmarks

| Verification | Environment | Metric | Observed Result |
| :--- | :--- | :--- | :--- |
| Automated Test Suite (`npm test`) | Node.js `v22.24.0`, `tsx`, in-memory & temp SQLite | Pass rate across unit, DB, RBAC, connector & HTTP tests | **44 / 44 passed** |
| TypeScript Static Check (`npm run lint`) | TypeScript `5.7.2` (`tsc --noEmit`) | Type errors | **0 errors** |
| Production Compile (`npm run build`) | TypeScript `5.7.2` (`tsc`) | Compilation status | **Succeeded** |
| Live Health Smoke Check (`GET /health`) | Local Express server (`0.0.0.0:3000`, SQLite WAL) | HTTP status & schema migrations applied | **HTTP 200 · 6 migrations applied** |

**Reproducibility:** Run `npm test && npm run lint && npm run build` on Node.js 22+. Latency and high-scale PostgreSQL throughput benchmarks have not been published yet; only directly measured checks are listed above.

---

## Why Use This Project?

- **Zero-friction start:** Runs locally on Node.js 22's native `node:sqlite` with no external database container required to evaluate every workflow.
- **Honest integration boundaries:** Unconfigured live connectors return explicit `503` responses or `unconfigured` stream statuses instead of faking external scan data.
- **Audit-grade outputs:** Every JSON, CSV, XLSX, SQLite backup, and PostgreSQL dump carries a SHA-256 checksum recorded in provenance history.
- **Cohesive brand & UX:** Combines enterprise table density and accessibility (`prefers-reduced-motion`, WCAG-aware contrast) with the timeless **Cloud Dynasty** Midnight & Light Realm aesthetic.

---

## Roadmap

- [x] Durable SQLite WAL persistence with 6 automatic versioned migrations (`001`–`006`)
- [x] Live multi-source pulse (`POST /pulse?mode=live`), local code scanner, GitHub REST scanner, SaaS catalog analyzer, Slack/Notion API discovery, and API gateway log parser
- [x] Deterministic risk engine, 6-framework compliance mapping, policy engine, scheduler, alerts, maturity index, and relationship graph
- [x] Multi-sheet `.xlsx` audit workbook, executive report, online SQLite `VACUUM INTO` backup, and portable 15-table PostgreSQL `.sql` dump
- [x] Full Cloud Dynasty Architecture visual system (Midnight Realm & Eternal Ivory Light Realm)
- [ ] Activate parked first-run **Claim Workspace Admin** setup screen by default for production deployments (tracked in [`futureroadmap.md`](futureroadmap.md))
- [ ] Add automated CI workflow (`.github/workflows`) running lint, build, and test suite on pull requests
- [ ] Add load/scale benchmarks for large AI registers and multi-table PostgreSQL sync
- [ ] Expand automated SaaS SSO connectors (Okta, Microsoft Entra ID)

*Roadmap items represent planned intentions rather than delivery commitments.*

---

## Frequently Asked Questions (FAQ)

**What is InventoryPulse AI?**  
It is a continuous Shadow AI discovery platform and audit-ready AI system register built for security, compliance, and governance teams.

**Is this project free?**  
Please check the repository's licensing status before commercial redistribution — no `LICENSE` file is currently committed in the root directory. Hosting and optional third-party API credentials (such as PostgreSQL, GitHub, Slack, or Notion) remain the operator's responsibility.

**How do I install and run it?**  
Install Node.js 22+, run `npm install`, then `npm run dev`, and visit `http://localhost:3000`. See [Installation](#-installation) for full details.

**Does it work without external API keys or PostgreSQL?**  
Yes. Local workspace code scanning, uploaded SaaS/telemetry export analysis, governance workflows, compliance mapping, Excel/CSV/JSON exports, and SQLite WAL persistence all run locally with zero external keys.

**Is authentication enabled by default?**  
No. `ENABLE_AUTH` defaults to `false` for frictionless local evaluation. Set `ENABLE_AUTH=true` (and review [`SECURITY.md`](SECURITY.md)) before exposing an instance externally.

**Does it call an LLM for Governance Insights Q&A?**  
No. `POST /intelligence/ask` uses deterministic live queries over current database records — no external generative LLM calls are made.

---

## Contributing

Contributions, suggestions, documentation improvements, and bug reports are welcome:

1. Check existing issues and discussions first.
2. Fork the repository and create a focused branch (`feat/...` or `fix/...`).
3. Make clean, minimal changes and add or update tests in `tests/inventorypulse.test.ts`.
4. Verify everything passes locally: `npm run lint && npm run build && npm test`.
5. Open a pull request with a clear summary of what changed and how it was tested.

---

## Issues and Feedback

Found a defect or have a feature proposal?

- Search existing [GitHub Issues](https://github.com/Vedrathod21/inventorypulse-ai/issues) before creating a new one.
- Include reproduction steps, expected vs. actual behavior, Node.js version, and sanitized logs.
- Never post credentials, access tokens, `.env` values, or personal data in public issues.
- For security vulnerabilities, follow [`SECURITY.md`](SECURITY.md) rather than filing a public issue.

---

## License

No `LICENSE` file is currently present in this repository. Do not assume open-source reuse or redistribution permissions until a formal license file is added by the repository owner.

---

## Support

If InventoryPulse AI helps your team or sparks ideas:

- Star the repository on GitHub.
- Fork it and experiment with your own connectors or compliance policies.
- Report reproducible issues and edge cases.
- Share constructive feedback with the community.

<div align="center">

**BUILD · EXPERIMENT · ITERATE · SHARE**

<sub>InventoryPulse AI · Cloud Dynasty — Beyond Boundaries. Beyond Time.</sub>

<p>
<a href="#top">Back to top</a>
</p>

</div>

---

## Author & Credits

**Rathod Ved Manishkumar**  
Independent technology enthusiast exploring AI, software development, automation, and open-source innovation.

- **GitHub:** [https://github.com/Vedrathod21](https://github.com/Vedrathod21)
- **LinkedIn:** [https://www.linkedin.com/in/ved-rathod-583b6b37a/](https://www.linkedin.com/in/ved-rathod-583b6b37a/)
- **Email:** [vedrathod2003@gmail.com](mailto:vedrathod2003@gmail.com)
- **Blog:** [https://vedrathod2003.blogspot.com](https://vedrathod2003.blogspot.com)
- **Instagram:** [https://www.instagram.com/vx_dyncarch_21/](https://www.instagram.com/vx_dyncarch_21/)

### Acknowledgements

Built with open-source tooling including Node.js (`node:sqlite`), Express, TypeScript, `pg` (`node-postgres`), `exceljs`, `cors`, and Google Fonts (`Cormorant Garamond`, `Instrument Serif`, `Manrope`, `Space Grotesk`, `IBM Plex Mono`). Additional internal architecture specs and reports live inside [`docs/`](./docs).

<!--
  Repository Discoverability Metadata (non-stuffed)
  Primary keyword: InventoryPulse AI
  Secondary keywords: Shadow AI discovery, AI system register, AI governance platform
  Technology keywords: TypeScript, Node.js 22, Express, SQLite WAL, PostgreSQL
  Use-case keywords: EU AI Act readiness, ISO 42001 compliance, audit-ready AI inventory
-->
