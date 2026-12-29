import type { AISystem } from "./models.js";

/**
 * In-memory persistence layer replacing SQLite for AI Studio Node.js runtime.
 * Note: Data resets when the container restarts.
 */
export class InventoryRepository {
  private readonly store = new Map<string, AISystem>();

  private clone(system: AISystem): AISystem {
    return {
      ...system,
      data_categories: [...system.data_categories],
      endpoints: [...system.endpoints],
      models_used: [...system.models_used],
      evidence: [...system.evidence],
      tags: [...system.tags],
      metadata: { ...system.metadata },
    };
  }

  upsert(system: AISystem): AISystem {
    const record = this.clone(system);
    this.store.set(record.id, record);
    return this.clone(record);
  }

  get(systemId: string): AISystem | null {
    const found = this.store.get(systemId);
    return found ? this.clone(found) : null;
  }

  findByName(name: string): AISystem | null {
    const needle = name.toLowerCase();
    for (const system of this.store.values()) {
      if (system.name.toLowerCase() === needle) {
        return this.clone(system);
      }
    }
    return null;
  }

  listAll(): AISystem[] {
    return Array.from(this.store.values())
      .sort((a, b) => b.last_seen.localeCompare(a.last_seen))
      .map((s) => this.clone(s));
  }

  listShadow(): AISystem[] {
    return Array.from(this.store.values())
      .filter((s) => s.is_shadow)
      .sort((a, b) => b.last_seen.localeCompare(a.last_seen))
      .map((s) => this.clone(s));
  }

  delete(systemId: string): boolean {
    return this.store.delete(systemId);
  }

  count(): number {
    return this.store.size;
  }
}
