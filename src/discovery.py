"""
InventoryPulse AI — Shadow AI Discovery Engines
Simulated continuous scanners for SaaS, code, API telemetry.
"""

from __future__ import annotations

from datetime import datetime, timezone
from typing import List

from .models import (
    AISystem,
    DiscoveryResult,
    DiscoverySource,
    RiskLevel,
    SystemStatus,
    utcnow,
)


def _ts() -> str:
    return datetime.now(timezone.utc).isoformat()


class CodeScanDiscovery:
    """Scans repository patterns for LLM / AI SDK usage (simulated)."""

    def scan(self, repo_signals: List[dict] | None = None) -> DiscoveryResult:
        # Demo signals representing common shadow AI patterns in code
        default_signals = [
            {
                "name": "Internal RAG Chatbot (unregistered)",
                "path": "services/support/rag_bot.py",
                "models": ["gpt-4o-mini", "text-embedding-3-small"],
                "owner": None,
                "is_shadow": True,
                "evidence": ["openai import", "vector store calls"],
            },
            {
                "name": "HR Resume Ranker",
                "path": "apps/hr/ranking.py",
                "models": ["claude-3-haiku"],
                "owner": "hr-platform",
                "is_shadow": True,
                "evidence": ["anthropic SDK", "candidate scoring"],
            },
        ]
        signals = repo_signals if repo_signals is not None else default_signals
        systems: List[AISystem] = []
        for s in signals:
            systems.append(
                AISystem(
                    name=s["name"],
                    description=f"Detected in code path: {s.get('path', 'unknown')}",
                    owner=s.get("owner"),
                    models_used=s.get("models", []),
                    discovery_source=DiscoverySource.CODE_SCAN,
                    is_shadow=s.get("is_shadow", True),
                    status=SystemStatus.SHADOW,
                    risk_level=RiskLevel.LIMITED,
                    evidence=s.get("evidence", []) + [f"scanned_at:{_ts()}"],
                    tags=["code-scan", "shadow-ai"],
                    eu_ai_act_category="limited" if s.get("is_shadow") else None,
                )
            )
        return DiscoveryResult(
            source=DiscoverySource.CODE_SCAN,
            systems_found=systems,
            notes=f"Scanned {len(signals)} code signals",
            confidence=0.85,
        )


class SaaSScanDiscovery:
    """Detects AI features embedded in SaaS vendors (simulated)."""

    def scan(self, vendor_signals: List[dict] | None = None) -> DiscoveryResult:
        default_signals = [
            {
                "name": "Salesforce Einstein Summaries",
                "vendor": "Salesforce",
                "is_embedded": True,
                "is_shadow": True,
                "purpose": "Email & case summarization",
                "data_categories": ["customer_communication", "crm_data"],
            },
            {
                "name": "Notion AI Workspace",
                "vendor": "Notion",
                "is_embedded": True,
                "is_shadow": True,
                "purpose": "Document generation and Q&A",
                "data_categories": ["internal_docs", "knowledge_base"],
            },
            {
                "name": "GitHub Copilot Org",
                "vendor": "GitHub / Microsoft",
                "is_embedded": True,
                "is_shadow": False,
                "purpose": "Code completion",
                "data_categories": ["source_code"],
                "owner": "Engineering",
            },
        ]
        signals = vendor_signals if vendor_signals is not None else default_signals
        systems: List[AISystem] = []
        for s in signals:
            systems.append(
                AISystem(
                    name=s["name"],
                    vendor=s.get("vendor"),
                    purpose=s.get("purpose"),
                    owner=s.get("owner"),
                    data_categories=s.get("data_categories", []),
                    discovery_source=DiscoverySource.SAAS_SCAN,
                    is_shadow=s.get("is_shadow", True),
                    is_embedded=s.get("is_embedded", True),
                    status=SystemStatus.SHADOW if s.get("is_shadow") else SystemStatus.DISCOVERED,
                    risk_level=RiskLevel.LIMITED,
                    evidence=[f"saas_scan:{_ts()}", f"vendor:{s.get('vendor')}"],
                    tags=["saas", "embedded-ai"],
                    eu_ai_act_category="limited",
                )
            )
        return DiscoveryResult(
            source=DiscoverySource.SAAS_SCAN,
            systems_found=systems,
            notes=f"Scanned {len(signals)} SaaS AI features",
            confidence=0.9,
        )


class APITelemetryDiscovery:
    """Infers AI usage from outbound API patterns (simulated)."""

    def scan(self, telemetry: List[dict] | None = None) -> DiscoveryResult:
        default = [
            {
                "name": "Unknown OpenAI Proxy",
                "endpoints": ["api.openai.com/v1/chat/completions"],
                "models": ["gpt-4o"],
                "is_shadow": True,
            },
            {
                "name": "Internal Embedding Service",
                "endpoints": ["embeddings.internal.corp/v1"],
                "models": ["text-embedding-3-large"],
                "is_shadow": False,
                "owner": "Platform",
            },
        ]
        signals = telemetry if telemetry is not None else default
        systems: List[AISystem] = []
        for s in signals:
            systems.append(
                AISystem(
                    name=s["name"],
                    endpoints=s.get("endpoints", []),
                    models_used=s.get("models", []),
                    owner=s.get("owner"),
                    discovery_source=DiscoverySource.API_TELEMETRY,
                    is_shadow=s.get("is_shadow", True),
                    status=SystemStatus.SHADOW if s.get("is_shadow") else SystemStatus.DISCOVERED,
                    risk_level=RiskLevel.UNKNOWN,
                    evidence=[f"telemetry:{_ts()}"] + s.get("endpoints", []),
                    tags=["api-telemetry"],
                )
            )
        return DiscoveryResult(
            source=DiscoverySource.API_TELEMETRY,
            systems_found=systems,
            notes="API destination + model header analysis",
            confidence=0.75,
        )


class ShadowAIDetector:
    """Orchestrates multi-source continuous discovery."""

    def __init__(self) -> None:
        self.code = CodeScanDiscovery()
        self.saas = SaaSScanDiscovery()
        self.api = APITelemetryDiscovery()

    def run_pulse(
        self,
        include_code: bool = True,
        include_saas: bool = True,
        include_api: bool = True,
    ) -> List[DiscoveryResult]:
        results: List[DiscoveryResult] = []
        if include_code:
            results.append(self.code.scan())
        if include_saas:
            results.append(self.saas.scan())
        if include_api:
            results.append(self.api.scan())
        return results