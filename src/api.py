"""
InventoryPulse AI — FastAPI Application
Cloud Dynasty · Beyond Boundaries. Beyond Time.
"""

from __future__ import annotations

from typing import List, Optional

from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

from .models import AISystem, RiskLevel, SystemStatus
from .service import InventoryPulseService

app = FastAPI(
    title="InventoryPulse AI",
    description="Continuous Shadow AI Discovery + Audit-Ready AI System Register · Cloud Dynasty",
    version="1.0.0",
    docs_url="/docs",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

# In-process service (demo). Production would inject DB path / config.
_service = InventoryPulseService(repo=None)


class RegisterRequest(BaseModel):
    name: str
    description: Optional[str] = None
    owner: Optional[str] = None
    department: Optional[str] = None
    vendor: Optional[str] = None
    purpose: Optional[str] = None
    risk_level: RiskLevel = RiskLevel.UNKNOWN
    is_shadow: bool = False
    is_embedded: bool = False
    models_used: List[str] = []
    tags: List[str] = []


@app.get("/health")
def health():
    return {
        "status": "ok",
        "product": "InventoryPulse AI",
        "brand": "Cloud Dynasty",
        "tagline": "Beyond Boundaries. Beyond Time.",
    }


@app.post("/systems", response_model=AISystem)
def register_system(body: RegisterRequest):
    system = AISystem(
        name=body.name,
        description=body.description,
        owner=body.owner,
        department=body.department,
        vendor=body.vendor,
        purpose=body.purpose,
        risk_level=body.risk_level,
        is_shadow=body.is_shadow,
        is_embedded=body.is_embedded,
        models_used=body.models_used,
        tags=body.tags,
        status=SystemStatus.REGISTERED if not body.is_shadow else SystemStatus.SHADOW,
    )
    return _service.register(system)


@app.get("/systems", response_model=List[AISystem])
def list_systems(
    shadow_only: bool = Query(False),
    status: Optional[SystemStatus] = Query(None),
):
    return _service.list_systems(shadow_only=shadow_only, status=status)


@app.get("/systems/{system_id}", response_model=AISystem)
def get_system(system_id: str):
    system = _service.get(system_id)
    if not system:
        raise HTTPException(404, "System not found")
    return system


@app.post("/systems/{system_id}/audit", response_model=AISystem)
def audit_system(system_id: str):
    system = _service.mark_audited(system_id)
    if not system:
        raise HTTPException(404, "System not found")
    return system


@app.patch("/systems/{system_id}/risk", response_model=AISystem)
def set_risk(system_id: str, risk: RiskLevel, category: Optional[str] = None):
    system = _service.update_risk(system_id, risk, category)
    if not system:
        raise HTTPException(404, "System not found")
    return system


@app.post("/pulse")
def run_pulse(
    include_code: bool = True,
    include_saas: bool = True,
    include_api: bool = True,
):
    report = _service.run_continuous_pulse(
        include_code=include_code,
        include_saas=include_saas,
        include_api=include_api,
    )
    return report.model_dump(mode="json")


@app.get("/snapshot")
def inventory_snapshot():
    return _service.snapshot().model_dump(mode="json")


@app.get("/audit/export")
def audit_export():
    return _service.export_audit_json()


def get_service() -> InventoryPulseService:
    return _service


def reset_service(db_path: str = ":memory:") -> InventoryPulseService:
    """Test helper — use in-memory or temp DB."""
    global _service
    from .repository import InventoryRepository

    _service = InventoryPulseService(InventoryRepository(db_path))
    return _service