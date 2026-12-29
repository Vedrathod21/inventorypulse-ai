"""
InventoryPulse AI — Persistence Layer (SQLite)
"""

from __future__ import annotations

import json
import sqlite3
from contextlib import contextmanager
from datetime import datetime
from pathlib import Path
from typing import Iterator, List, Optional

from .models import (
    AISystem,
    DiscoverySource,
    RiskLevel,
    SystemStatus,
    utcnow,
)


class InventoryRepository:
    def __init__(self, db_path: str = "inventorypulse.db"):
        self.db_path = Path(db_path)
        self._init_schema()

    @contextmanager
    def _conn(self) -> Iterator[sqlite3.Connection]:
        conn = sqlite3.connect(str(self.db_path))
        conn.row_factory = sqlite3.Row
        try:
            yield conn
            conn.commit()
        finally:
            conn.close()

    def _init_schema(self) -> None:
        with self._conn() as conn:
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS ai_systems (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    description TEXT,
                    owner TEXT,
                    department TEXT,
                    vendor TEXT,
                    version TEXT,
                    risk_level TEXT NOT NULL,
                    status TEXT NOT NULL,
                    discovery_source TEXT NOT NULL,
                    is_shadow INTEGER NOT NULL DEFAULT 0,
                    is_embedded INTEGER NOT NULL DEFAULT 0,
                    eu_ai_act_category TEXT,
                    purpose TEXT,
                    data_categories TEXT,
                    endpoints TEXT,
                    models_used TEXT,
                    last_seen TEXT NOT NULL,
                    first_discovered TEXT NOT NULL,
                    last_audited TEXT,
                    evidence TEXT,
                    tags TEXT,
                    metadata TEXT,
                    compliance_notes TEXT
                )
                """
            )
            conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_systems_name ON ai_systems(name)"
            )
            conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_systems_shadow ON ai_systems(is_shadow)"
            )

    def _row_to_system(self, row: sqlite3.Row) -> AISystem:
        return AISystem(
            id=row["id"],
            name=row["name"],
            description=row["description"],
            owner=row["owner"],
            department=row["department"],
            vendor=row["vendor"],
            version=row["version"],
            risk_level=RiskLevel(row["risk_level"]),
            status=SystemStatus(row["status"]),
            discovery_source=DiscoverySource(row["discovery_source"]),
            is_shadow=bool(row["is_shadow"]),
            is_embedded=bool(row["is_embedded"]),
            eu_ai_act_category=row["eu_ai_act_category"],
            purpose=row["purpose"],
            data_categories=json.loads(row["data_categories"] or "[]"),
            endpoints=json.loads(row["endpoints"] or "[]"),
            models_used=json.loads(row["models_used"] or "[]"),
            last_seen=datetime.fromisoformat(row["last_seen"]),
            first_discovered=datetime.fromisoformat(row["first_discovered"]),
            last_audited=(
                datetime.fromisoformat(row["last_audited"])
                if row["last_audited"]
                else None
            ),
            evidence=json.loads(row["evidence"] or "[]"),
            tags=json.loads(row["tags"] or "[]"),
            metadata=json.loads(row["metadata"] or "{}"),
            compliance_notes=row["compliance_notes"],
        )

    def upsert(self, system: AISystem) -> AISystem:
        with self._conn() as conn:
            existing = conn.execute(
                "SELECT id FROM ai_systems WHERE id = ?", (system.id,)
            ).fetchone()
            payload = (
                system.id,
                system.name,
                system.description,
                system.owner,
                system.department,
                system.vendor,
                system.version,
                system.risk_level.value,
                system.status.value,
                system.discovery_source.value,
                int(system.is_shadow),
                int(system.is_embedded),
                system.eu_ai_act_category,
                system.purpose,
                json.dumps(system.data_categories),
                json.dumps(system.endpoints),
                json.dumps(system.models_used),
                system.last_seen.isoformat(),
                system.first_discovered.isoformat(),
                system.last_audited.isoformat() if system.last_audited else None,
                json.dumps(system.evidence),
                json.dumps(system.tags),
                json.dumps(system.metadata),
                system.compliance_notes,
            )
            if existing:
                conn.execute(
                    """
                    UPDATE ai_systems SET
                        name=?, description=?, owner=?, department=?, vendor=?,
                        version=?, risk_level=?, status=?, discovery_source=?,
                        is_shadow=?, is_embedded=?, eu_ai_act_category=?, purpose=?,
                        data_categories=?, endpoints=?, models_used=?, last_seen=?,
                        first_discovered=?, last_audited=?, evidence=?, tags=?,
                        metadata=?, compliance_notes=?
                    WHERE id=?
                    """,
                    payload[1:] + (system.id,),
                )
            else:
                conn.execute(
                    """
                    INSERT INTO ai_systems (
                        id, name, description, owner, department, vendor, version,
                        risk_level, status, discovery_source, is_shadow, is_embedded,
                        eu_ai_act_category, purpose, data_categories, endpoints,
                        models_used, last_seen, first_discovered, last_audited,
                        evidence, tags, metadata, compliance_notes
                    ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
                    """,
                    payload,
                )
        return system

    def get(self, system_id: str) -> Optional[AISystem]:
        with self._conn() as conn:
            row = conn.execute(
                "SELECT * FROM ai_systems WHERE id = ?", (system_id,)
            ).fetchone()
            return self._row_to_system(row) if row else None

    def find_by_name(self, name: str) -> Optional[AISystem]:
        with self._conn() as conn:
            row = conn.execute(
                "SELECT * FROM ai_systems WHERE lower(name) = lower(?)", (name,)
            ).fetchone()
            return self._row_to_system(row) if row else None

    def list_all(self) -> List[AISystem]:
        with self._conn() as conn:
            rows = conn.execute(
                "SELECT * FROM ai_systems ORDER BY last_seen DESC"
            ).fetchall()
            return [self._row_to_system(r) for r in rows]

    def list_shadow(self) -> List[AISystem]:
        with self._conn() as conn:
            rows = conn.execute(
                "SELECT * FROM ai_systems WHERE is_shadow = 1 ORDER BY last_seen DESC"
            ).fetchall()
            return [self._row_to_system(r) for r in rows]

    def delete(self, system_id: str) -> bool:
        with self._conn() as conn:
            cur = conn.execute("DELETE FROM ai_systems WHERE id = ?", (system_id,))
            return cur.rowcount > 0

    def count(self) -> int:
        with self._conn() as conn:
            return conn.execute("SELECT COUNT(*) FROM ai_systems").fetchone()[0]