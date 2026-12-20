import crypto from 'node:crypto';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { CONFIG } from '../config.js';
import type { XClassChallengeKind, XClassTone } from '../types.js';

export interface XClassChallengeRow {
  id: string;
  kind: XClassChallengeKind;
  category: string;
  tone: XClassTone;
  family: string;
  prompt: string;
  celebrity_name: string | null;
  celebrity_card_id: string | null;
}

export interface SelectChallengeOptions {
  kind: XClassChallengeKind;
  tones?: readonly XClassTone[];
  categories?: readonly string[];
  seenIds?: ReadonlySet<string> | readonly string[];
  recentIds?: ReadonlySet<string> | readonly string[];
  recentFamilies?: ReadonlySet<string> | readonly string[];
  recentCelebrities?: ReadonlySet<string> | readonly string[];
}

/**
 * Read-only SQLite wrapper for the 950-prompt XClass catalog (CW-006).
 * Preserves the frozen 200-card deck untouched and validates celebrity IDs against it.
 */
export class XClassDatabase {
  private db: DatabaseSync;

  constructor(dbPath: string = CONFIG.xclassSqlitePath) {
    if (!fs.existsSync(dbPath)) {
      throw new Error(`XClass catalog database not found at ${dbPath}`);
    }
    this.db = new DatabaseSync(dbPath, { readOnly: true });
  }

  public selectChallenge(opts: SelectChallengeOptions): XClassChallengeRow | null {
    const clauses: string[] = ['active = 1', 'kind = ?'];
    const args: Array<string> = [opts.kind];

    if (opts.tones && opts.tones.length > 0) {
      clauses.push(`tone IN (${opts.tones.map(() => '?').join(',')})`);
      args.push(...opts.tones);
    }
    if (opts.categories && opts.categories.length > 0) {
      clauses.push(`category IN (${opts.categories.map(() => '?').join(',')})`);
      args.push(...opts.categories);
    }

    const sql = `SELECT id, kind, category, tone, family, prompt, celebrity_name, celebrity_card_id
      FROM challenge WHERE ${clauses.join(' AND ')}`;
    const allRows = this.db.prepare(sql).all(...args) as unknown as XClassChallengeRow[];

    const blocked = new Set<string>();
    if (opts.seenIds) for (const id of opts.seenIds) blocked.add(id);
    if (opts.recentIds) for (const id of opts.recentIds) blocked.add(id);

    const candidates = allRows.filter((r) => !blocked.has(r.id));
    if (candidates.length === 0) return null;

    const recentFams = opts.recentFamilies ? new Set(opts.recentFamilies) : new Set<string>();
    const recentCelebs = opts.recentCelebrities ? new Set(opts.recentCelebrities) : new Set<string>();

    const scored = candidates.map((row) => ({
      row,
      cost:
        (recentFams.has(row.family) ? 2 : 0) +
        (row.celebrity_card_id && recentCelebs.has(row.celebrity_card_id) ? 1 : 0),
    }));
    const minCost = Math.min(...scored.map((s) => s.cost));
    const bestPool = scored.filter((s) => s.cost === minCost).map((s) => s.row);

    const idx = crypto.randomInt(0, bestPool.length);
    return bestPool[idx] ?? null;
  }

  public getStats(): {
    total: number;
    truth: number;
    dare: number;
    families: number;
    celebrityLinked: number;
    version: string;
  } {
    const count = (where = '') => {
      const r = this.db
        .prepare(`SELECT COUNT(*) AS cnt FROM challenge ${where}`)
        .get() as { cnt: number };
      return Number(r.cnt);
    };
    const fam = this.db
      .prepare(`SELECT COUNT(DISTINCT family) AS cnt FROM challenge`)
      .get() as { cnt: number };
    const ver = this.db
      .prepare(`SELECT value FROM catalog_meta WHERE key = 'version'`)
      .get() as { value: string } | undefined;
    return {
      total: count(),
      truth: count(`WHERE kind = 'truth'`),
      dare: count(`WHERE kind = 'dare'`),
      families: Number(fam.cnt),
      celebrityLinked: count(`WHERE celebrity_card_id IS NOT NULL`),
      version: ver?.value ?? 'xclass-v1',
    };
  }

  public getCategories(): Record<XClassChallengeKind, string[]> {
    const rows = this.db
      .prepare(`SELECT DISTINCT kind, category FROM challenge ORDER BY kind, category`)
      .all() as Array<{ kind: XClassChallengeKind; category: string }>;
    const out: Record<XClassChallengeKind, string[]> = { truth: [], dare: [] };
    for (const r of rows) out[r.kind].push(r.category);
    return out;
  }

  public close(): void {
    this.db.close();
  }
}
