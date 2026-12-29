"""
InventoryPulse AI — Test Suite
Verified unit + integration tests
"""

from __future__ import annotations

import json
import tempfile
from pathlib import Path

import pytest

from src.discovery import (
    APITelemetryDiscovery,
    CodeScanDiscovery,
    SaaSScanDiscovery,
    ShadowAIDetector,
)
from src.models import AISystem, RiskLevel, SystemStatus
from src.repository import InventoryRepository
from src.service import InventoryPulseService


@pytest.fixture
def tmp_db(tmp_path: Path) -> str:
    return str(tmp_path / "test_inventory.db")


@pytest.fixture
def service(tmp_db: str) -> InventoryPulseService:
    return InventoryPulseService(InventoryRepository(tmp_db))


def test_register_and_get(service: InventoryPulseService):
    sys = AISystem(
        name="Test LLM Gateway",
        owner="Platform",
        risk_level=RiskLevel.LIMITED,
        models_used=["gpt-4o"],
    )
    saved = service.register(sys)
    assert saved.id
    fetched = service.get(saved.id)
    assert fetched is not None
    assert fetched.name == "Test LLM Gateway"
    assert fetched.owner == "Platform"


def test_duplicate_name_merges(service: InventoryPulseService):
    a = AISystem(name="Shared Bot", is_shadow=True, evidence=["scan1"])
    b = AISystem(name="Shared Bot", owner="Ops", evidence=["scan2"], models_used=["claude"])
    service.register(a)
    service.register(b)
    systems = service.list_systems()
    assert len(systems) == 1
    assert systems[0].owner == "Ops"
    assert "scan1" in systems[0].evidence
    assert "scan2" in systems[0].evidence
    assert "claude" in systems[0].models_used


def test_code_scan_discovers_shadow():
    result = CodeScanDiscovery().scan()
    assert result.source.value == "code_scan"
    assert len(result.systems_found) >= 1
    assert any(s.is_shadow for s in result.systems_found)


def test_saas_scan_finds_embedded():
    result = SaaSScanDiscovery().scan()
    assert any(s.is_embedded for s in result.systems_found)
    assert any(s.vendor for s in result.systems_found)


def test_api_telemetry():
    result = APITelemetryDiscovery().scan()
    assert len(result.systems_found) >= 1


def test_continuous_pulse(service: InventoryPulseService):
    report = service.run_continuous_pulse()
    assert report.new_shadow_systems >= 1
    assert report.inventory_health in ("healthy", "attention_required", "gaps_present")
    snap = service.snapshot()
    assert snap.total_systems >= 1
    assert snap.shadow_count >= 1


def test_mark_audited_clears_shadow_flag(service: InventoryPulseService):
    sys = AISystem(name="Shadow Tool", is_shadow=True, status=SystemStatus.SHADOW)
    saved = service.register(sys)
    audited = service.mark_audited(saved.id)
    assert audited is not None
    assert audited.last_audited is not None
    assert audited.is_shadow is False
    assert audited.status == SystemStatus.UNDER_REVIEW


def test_risk_update(service: InventoryPulseService):
    sys = service.register(AISystem(name="Risk Target", risk_level=RiskLevel.UNKNOWN))
    updated = service.update_risk(sys.id, RiskLevel.HIGH, category="high-risk")
    assert updated is not None
    assert updated.risk_level == RiskLevel.HIGH
    assert updated.eu_ai_act_category == "high-risk"


def test_audit_export_structure(service: InventoryPulseService):
    service.register(
        AISystem(
            name="Export Me",
            owner="Compliance",
            risk_level=RiskLevel.LIMITED,
            is_shadow=False,
        )
    )
    data = service.export_audit_json()
    assert data["brand"].startswith("Cloud Dynasty")
    assert "summary" in data
    assert "systems" in data
    assert data["summary"]["total_systems"] >= 1
    # Ensure JSON serializable
    json.dumps(data, default=str)


def test_audit_ready_false_with_gaps(service: InventoryPulseService):
    service.register(AISystem(name="No Owner", is_shadow=True, risk_level=RiskLevel.UNKNOWN))
    snap = service.snapshot()
    assert snap.audit_ready is False
    assert len(snap.gaps) >= 1


def test_audit_ready_true_when_clean(service: InventoryPulseService):
    service.register(
        AISystem(
            name="Clean System",
            owner="Legal",
            risk_level=RiskLevel.MINIMAL,
            is_shadow=False,
            status=SystemStatus.APPROVED,
        )
    )
    snap = service.snapshot()
    assert snap.audit_ready is True


def test_detector_orchestration():
    det = ShadowAIDetector()
    results = det.run_pulse()
    assert len(results) == 3
    sources = {r.source for r in results}
    assert len(sources) == 3


def test_list_shadow_only(service: InventoryPulseService):
    service.register(AISystem(name="Visible", is_shadow=False, owner="A"))
    service.register(AISystem(name="Hidden AI", is_shadow=True))
    shadows = service.list_systems(shadow_only=True)
    assert len(shadows) == 1
    assert shadows[0].name == "Hidden AI"


def test_name_validation():
    with pytest.raises(ValueError):
        AISystem(name="   ")


def test_repository_delete(tmp_db: str):
    repo = InventoryRepository(tmp_db)
    sys = AISystem(name="Temp")
    repo.upsert(sys)
    assert repo.count() == 1
    assert repo.delete(sys.id) is True
    assert repo.count() == 0
    assert repo.delete("nonexistent") is False