# InventoryPulse AI

**Cloud Dynasty** · Beyond Boundaries. Beyond Time.

Continuous **Shadow AI** discovery + **audit-ready AI system register**.

Organizations cannot keep an accurate, always-current AI inventory (including embedded AI in SaaS and internal workflows). Manual registers go stale and block EU AI Act readiness, procurement responses, and governance approvals. InventoryPulse AI closes that gap.

## Features

- **Multi-source discovery**: code scan, SaaS embedded AI, API telemetry
- **Continuous pulse**: run discovery on demand or on a schedule
- **Canonical AI system register** with risk, ownership, EU AI Act category
- **Shadow AI flagging** and remediation workflow (audit → register → classify)
- **Audit-ready export** (JSON) for compliance and procurement
- **CLI + FastAPI** surfaces

## Quick start

```bash
# Install
pip install -r requirements.txt

# Run tests
pytest -q

# Live demo (discovery + snapshot + export)
python demo/run_demo.py

# CLI pulse
python -m src.cli --db inventorypulse.db pulse

# API server
uvicorn src.api:app --reload --port 8080
```

API docs: http://localhost:8080/docs

## Brand

Designed under **Cloud Dynasty** architecture — Eternal Luxury × Celestial Futurism × Architectural Minimalism × Digital Sovereignty.

Tagline: *Beyond Boundaries. Beyond Time.*

## License

Proprietary · Cloud Dynasty
