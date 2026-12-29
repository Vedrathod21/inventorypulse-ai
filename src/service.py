"""
InventoryPulse AI — Core Inventory + Pulse Service
"""

from __future__ import annotations

from collections import Counter
from typing import List, Optional

from .discovery import ShadowAIDetector
from .models import (
    AISystem,
    DiscoveryResult,
    DiscoverySource,
    InventorySnapshot,
    PulseReport,
    RiskLevel,
    SystemStatus,
    utcnow,
)
from .repository import InventoryRepository


class InventoryPulseService:
    def __init__(self, repo: Optional[InventoryRepository] = None):
        self.repo = repo or InventoryRepository()
        self.detector = ShadowAIDetector()

    def register(self, system: AISystem) -> AISystem:
        existing = self.repo.find_by_name(system.name)
        if existing:
            # Merge discovery into existing record
            existing.last_seen = utcnow()
            existing.evidence = list(set(existing.evidence + system.evidence))
            if system.is_shadow:
                existing.is_shadow = True
            if system.models_used:
                existing.models_used = list(
                    set(existing.models_used + system.models_used)
                )
            if system.endpoints:
                existing.endpoints = list(set(existing.endpoints + system.endpoints))
            if system.owner and not existing.owner:
                existing.owner = system.owner
            return self.repo.upsert(existing)
        return self.repo.upsert(system)

    def get(self, system_id: str) -> Optional[AISystem]:
        return self.repo.get(system_id)

    def list_systems(
        self, shadow_only: bool = False, status: Optional[SystemStatus] = None
    ) -> List[AISystem]:
        systems = self.repo.list_shadow() if shadow_only else self.repo.list_all()
        if status:
            systems = [s for s in systems if s.status == status]
        return systems

    def mark_audited(self, system_id: str) -> Optional[AISystem]:
        system = self.repo.get(system_id)
        if not system:
            return None
        was_shadow = system.is_shadow
        system.mark_audited()
        if was_shadow:
            system.is_shadow = False
            system.status = SystemStatus.UNDER_REVIEW
        return self.repo.upsert(system)

    def update_risk(
        self, system_id: str, risk: RiskLevel, category: Optional[str] = None
    ) -> Optional[AISystem]:
        system = self.repo.get(system_id)
        if not system:
            return None
        system.risk_level = risk
        if category:
            system.eu_ai_act_category = category
        return self.repo.upsert(system)

    def ingest_discovery(self, result: DiscoveryResult) -> tuple[int, int]:
        new_count = 0
        updated = 0
        for sys in result.systems_found:
            before = self.repo.find_by_name(sys.name)
            self.register(sys)
            if before:
                updated += 1
            else:
                new_count += 1
        return new_count, updated

    def run_continuous_pulse(
        self,
        include_code: bool = True,
        include_saas: bool = True,
        include_api: bool = True,
    ) -> PulseReport:
        discoveries = self.detector.run_pulse(
            include_code=include_code,
            include_saas=include_saas,
            include_api=include_api,
        )
        new_shadow = 0
        updated = 0
        for d in discoveries:
            n, u = self.ingest_discovery(d)
            new_shadow += n
            updated += u

        snapshot = self.snapshot()
        health = "healthy"
        recommendations: List[str] = []
        if snapshot.shadow_count > 0:
            health = "attention_required"
            recommendations.append(
                f"{snapshot.shadow_count} shadow AI system(s) require registration and ownership assignment."
            )
        if any(s.risk_level == RiskLevel.UNKNOWN for s in snapshot.systems):
            recommendations.append(
                "Systems with UNKNOWN risk level need EU AI Act classification."
            )
        if any(s.owner is None for s in snapshot.systems):
            recommendations.append(
                "Assign owners for all systems missing ownership metadata."
            )
        if snapshot.gaps:
            health = "gaps_present"
            recommendations.extend(snapshot.gaps)

        return PulseReport(
            discoveries=discoveries,
            new_shadow_systems=new_shadow,
            updated_systems=updated,
            inventory_health=health,
            recommendations=recommendations,
        )

    def snapshot(self) -> InventorySnapshot:
        systems = self.repo.list_all()
        risk_counter = Counter(s.risk_level.value for s in systems)
        status_counter = Counter(s.status.value for s in systems)
        gaps: List[str] = []
        for s in systems:
            if not s.owner:
                gaps.append(f"Missing owner: {s.name}")
            if s.risk_level == RiskLevel.UNKNOWN:
                gaps.append(f"Unclassified risk: {s.name}")
            if not s.last_audited and s.status != SystemStatus.DISCOVERED:
                gaps.append(f"Never audited: {s.name}")
        audit_ready = (
            len(systems) > 0
            and all(s.owner for s in systems)
            and all(s.risk_level != RiskLevel.UNKNOWN for s in systems)
            and all(not s.is_shadow for s in systems)
        )
        return InventorySnapshot(
            total_systems=len(systems),
            shadow_count=sum(1 for s in systems if s.is_shadow),
            embedded_count=sum(1 for s in systems if s.is_embedded),
            by_risk=dict(risk_counter),
            by_status=dict(status_counter),
            systems=systems,
            audit_ready=audit_ready,
            gaps=gaps[:20],
        )

    def export_audit_json(self) -> dict:
        snap = self.snapshot()
        return {
            "brand": "Cloud Dynasty · InventoryPulse AI",
            "generated_at": snap.generated_at.isoformat(),
            "audit_ready": snap.audit_ready,
            "summary": {
                "total_systems": snap.total_systems,
                "shadow_count": snap.shadow_count,
                "embedded_count": snap.embedded_count,
                "by_risk": snap.by_risk,
                "by_status": snap.by_status,
                "gaps": snap.gaps,
            },
            "systems": [s.to_audit_dict() for s in snap.systems],
        }