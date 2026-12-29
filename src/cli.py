#!/usr/bin/env python3
"""
InventoryPulse AI CLI
Cloud Dynasty · Beyond Boundaries. Beyond Time.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

# Allow running as script
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from src.models import AISystem, RiskLevel, SystemStatus
from src.repository import InventoryRepository
from src.service import InventoryPulseService


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="InventoryPulse AI — Shadow AI Discovery & Audit-Ready Register"
    )
    parser.add_argument(
        "--db",
        default="inventorypulse.db",
        help="SQLite database path",
    )
    sub = parser.add_subparsers(dest="cmd", required=True)

    sub.add_parser("pulse", help="Run continuous discovery pulse")
    sub.add_parser("snapshot", help="Show inventory snapshot")
    sub.add_parser("list", help="List all systems")
    sub.add_parser("shadow", help="List shadow AI systems only")
    sub.add_parser("export", help="Export audit-ready JSON")

    reg = sub.add_parser("register", help="Manually register an AI system")
    reg.add_argument("--name", required=True)
    reg.add_argument("--owner", default=None)
    reg.add_argument("--vendor", default=None)
    reg.add_argument("--risk", default="unknown")
    reg.add_argument("--shadow", action="store_true")

    audit = sub.add_parser("audit", help="Mark system as audited")
    audit.add_argument("system_id")

    args = parser.parse_args(argv)
    svc = InventoryPulseService(InventoryRepository(args.db))

    if args.cmd == "pulse":
        report = svc.run_continuous_pulse()
        print(json.dumps(report.model_dump(mode="json"), indent=2, default=str))
        print(
            f"\n[InventoryPulse] health={report.inventory_health} "
            f"new_shadow={report.new_shadow_systems} updated={report.updated_systems}"
        )
        return 0

    if args.cmd == "snapshot":
        snap = svc.snapshot()
        print(json.dumps(snap.model_dump(mode="json"), indent=2, default=str))
        return 0

    if args.cmd == "list":
        for s in svc.list_systems():
            print(
                f"{s.id[:8]}  {s.status.value:12}  shadow={s.is_shadow}  "
                f"risk={s.risk_level.value:12}  {s.name}"
            )
        return 0

    if args.cmd == "shadow":
        for s in svc.list_systems(shadow_only=True):
            print(f"{s.id[:8]}  {s.name}  vendor={s.vendor}  models={s.models_used}")
        return 0

    if args.cmd == "export":
        data = svc.export_audit_json()
        print(json.dumps(data, indent=2, default=str))
        return 0

    if args.cmd == "register":
        system = AISystem(
            name=args.name,
            owner=args.owner,
            vendor=args.vendor,
            risk_level=RiskLevel(args.risk),
            is_shadow=args.shadow,
            status=SystemStatus.SHADOW if args.shadow else SystemStatus.REGISTERED,
        )
        saved = svc.register(system)
        print(json.dumps(saved.to_audit_dict(), indent=2, default=str))
        return 0

    if args.cmd == "audit":
        s = svc.mark_audited(args.system_id)
        if not s:
            print("System not found", file=sys.stderr)
            return 1
        print(json.dumps(s.to_audit_dict(), indent=2, default=str))
        return 0

    return 1


if __name__ == "__main__":
    raise SystemExit(main())