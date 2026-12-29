#!/usr/bin/env python3
"""
InventoryPulse AI — Live Demo
Cloud Dynasty · Beyond Boundaries. Beyond Time.

Runs discovery pulse, shows snapshot, produces audit export.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from src.models import AISystem, RiskLevel, SystemStatus
from src.repository import InventoryRepository
from src.service import InventoryPulseService


def banner():
    print(
        """
╔══════════════════════════════════════════════════════════════╗
║          INVENTORYPULSE AI  ·  CLOUD DYNASTY                 ║
║     Continuous Shadow AI Discovery + Audit-Ready Register    ║
║           Beyond Boundaries. Beyond Time.                    ║
╚══════════════════════════════════════════════════════════════╝
"""
    )


def main() -> int:
    banner()
    db = Path("/tmp/inventorypulse_demo.db")
    if db.exists():
        db.unlink()
    svc = InventoryPulseService(InventoryRepository(str(db)))

    print("→ Seeding one known registered system…")
    svc.register(
        AISystem(
            name="Official Customer Support Agent",
            owner="CX Platform",
            department="Customer Experience",
            vendor="Internal",
            purpose="Tier-1 support triage",
            risk_level=RiskLevel.LIMITED,
            status=SystemStatus.APPROVED,
            is_shadow=False,
            models_used=["gpt-4o"],
            eu_ai_act_category="limited",
            tags=["approved", "production"],
        )
    )

    print("→ Running continuous Shadow AI discovery pulse…")
    report = svc.run_continuous_pulse()
    print(f"   New systems discovered: {report.new_shadow_systems}")
    print(f"   Updated systems:        {report.updated_systems}")
    print(f"   Inventory health:       {report.inventory_health}")
    if report.recommendations:
        print("   Recommendations:")
        for r in report.recommendations:
            print(f"     • {r}")

    print("\n→ Inventory snapshot")
    snap = svc.snapshot()
    print(f"   Total systems:   {snap.total_systems}")
    print(f"   Shadow AI:       {snap.shadow_count}")
    print(f"   Embedded AI:     {snap.embedded_count}")
    print(f"   Audit-ready:     {snap.audit_ready}")
    print(f"   By risk:         {snap.by_risk}")
    print(f"   By status:       {snap.by_status}")

    print("\n→ Systems in register:")
    for s in snap.systems:
        flag = "SHADOW" if s.is_shadow else "OK"
        print(
            f"   [{flag:6}] {s.name[:42]:42}  risk={s.risk_level.value:10}  "
            f"owner={s.owner or '—'}"
        )

    print("\n→ Demonstrating audit workflow on first shadow system…")
    shadows = svc.list_systems(shadow_only=True)
    if shadows:
        target = shadows[0]
        svc.update_risk(target.id, RiskLevel.LIMITED, category="limited")
        # Assign owner to close gap
        target = svc.get(target.id)
        assert target
        target.owner = "Security / AI Governance"
        target.is_shadow = False
        target.status = SystemStatus.UNDER_REVIEW
        svc.repo.upsert(target)
        svc.mark_audited(target.id)
        print(f"   Audited & registered: {target.name}")

    print("\n→ Final audit export (summary)")
    export = svc.export_audit_json()
    print(json.dumps(export["summary"], indent=2))
    out = ROOT / "demo" / "audit_export.json"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(export, indent=2, default=str))
    print(f"\n   Full export written to: {out}")

    print("\n✓ Demo complete. InventoryPulse AI is operational.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())