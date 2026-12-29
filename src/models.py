"""
InventoryPulse AI — Domain Models
Cloud Dynasty Architecture
"""

from __future__ import annotations

from datetime import datetime, timezone
from enum import Enum
from typing import Any, Dict, List, Optional
from uuid import uuid4

from pydantic import BaseModel, Field, field_validator


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class RiskLevel(str, Enum):
    MINIMAL = "minimal"
    LIMITED = "limited"
    HIGH = "high"
    UNACCEPTABLE = "unacceptable"
    UNKNOWN = "unknown"


class SystemStatus(str, Enum):
    DISCOVERED = "discovered"
    REGISTERED = "registered"
    UNDER_REVIEW = "under_review"
    APPROVED = "approved"
    RESTRICTED = "restricted"
    RETIRED = "retired"
    SHADOW = "shadow"


class DiscoverySource(str, Enum):
    MANUAL = "manual"
    CODE_SCAN = "code_scan"
    SAAS_SCAN = "saas_scan"
    API_TELEMETRY = "api_telemetry"
    NETWORK = "network"
    VENDOR_QUESTIONNAIRE = "vendor_questionnaire"
    SHADOW_DETECTOR = "shadow_detector"
    CONTINUOUS_PULSE = "continuous_pulse"


class AISystem(BaseModel):
    """Canonical AI system record for audit-ready inventory."""

    id: str = Field(default_factory=lambda: str(uuid4()))
    name: str
    description: Optional[str] = None
    owner: Optional[str] = None
    department: Optional[str] = None
    vendor: Optional[str] = None
    version: Optional[str] = None
    risk_level: RiskLevel = RiskLevel.UNKNOWN
    status: SystemStatus = SystemStatus.DISCOVERED
    discovery_source: DiscoverySource = DiscoverySource.MANUAL
    is_shadow: bool = False
    is_embedded: bool = False
    eu_ai_act_category: Optional[str] = None
    purpose: Optional[str] = None
    data_categories: List[str] = Field(default_factory=list)
    endpoints: List[str] = Field(default_factory=list)
    models_used: List[str] = Field(default_factory=list)
    last_seen: datetime = Field(default_factory=utcnow)
    first_discovered: datetime = Field(default_factory=utcnow)
    last_audited: Optional[datetime] = None
    evidence: List[str] = Field(default_factory=list)
    tags: List[str] = Field(default_factory=list)
    metadata: Dict[str, Any] = Field(default_factory=dict)
    compliance_notes: Optional[str] = None

    @field_validator("name")
    @classmethod
    def name_not_empty(cls, v: str) -> str:
        if not v or not v.strip():
            raise ValueError("name cannot be empty")
        return v.strip()

    def mark_audited(self) -> None:
        self.last_audited = utcnow()
        if self.status == SystemStatus.DISCOVERED:
            self.status = SystemStatus.REGISTERED

    def to_audit_dict(self) -> Dict[str, Any]:
        return {
            "id": self.id,
            "name": self.name,
            "description": self.description,
            "owner": self.owner,
            "department": self.department,
            "vendor": self.vendor,
            "version": self.version,
            "risk_level": self.risk_level.value,
            "status": self.status.value,
            "discovery_source": self.discovery_source.value,
            "is_shadow": self.is_shadow,
            "is_embedded": self.is_embedded,
            "eu_ai_act_category": self.eu_ai_act_category,
            "purpose": self.purpose,
            "data_categories": self.data_categories,
            "endpoints": self.endpoints,
            "models_used": self.models_used,
            "last_seen": self.last_seen.isoformat(),
            "first_discovered": self.first_discovered.isoformat(),
            "last_audited": self.last_audited.isoformat() if self.last_audited else None,
            "evidence": self.evidence,
            "tags": self.tags,
            "compliance_notes": self.compliance_notes,
        }


class DiscoveryResult(BaseModel):
    source: DiscoverySource
    systems_found: List[AISystem] = Field(default_factory=list)
    scanned_at: datetime = Field(default_factory=utcnow)
    notes: Optional[str] = None
    confidence: float = 1.0


class InventorySnapshot(BaseModel):
    generated_at: datetime = Field(default_factory=utcnow)
    total_systems: int = 0
    shadow_count: int = 0
    embedded_count: int = 0
    by_risk: Dict[str, int] = Field(default_factory=dict)
    by_status: Dict[str, int] = Field(default_factory=dict)
    systems: List[AISystem] = Field(default_factory=list)
    audit_ready: bool = False
    gaps: List[str] = Field(default_factory=list)


class PulseReport(BaseModel):
    """Continuous discovery pulse result."""

    pulse_id: str = Field(default_factory=lambda: str(uuid4()))
    run_at: datetime = Field(default_factory=utcnow)
    discoveries: List[DiscoveryResult] = Field(default_factory=list)
    new_shadow_systems: int = 0
    updated_systems: int = 0
    inventory_health: str = "unknown"
    recommendations: List[str] = Field(default_factory=list)