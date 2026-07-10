/**
 * SQLite persistence via bun:sqlite (no extra dependency).
 *
 * Tables:
 *   salons      — one row per salon, upserted on re-crawl
 *   menus       — replaced wholesale per salon on each successful crawl
 *   crawl_state — URL frontier + resume state ('pending' → 'done'/'error')
 */

import { Database } from 'bun:sqlite';
import type { MenuItem, SalonProfile } from './types';

export type UrlKind = 'listing' | 'salon';
export type UrlStatus = 'pending' | 'done' | 'error' | 'parse_error' | 'robots_blocked';

export function openDb(path: string): Database {
  const db = new Database(path, { create: true });
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec(`
    CREATE TABLE IF NOT EXISTS salons (
      id TEXT PRIMARY KEY,
      url TEXT NOT NULL,
      name TEXT NOT NULL,
      catch_copy TEXT,
      description TEXT,
      address TEXT,
      access TEXT,
      business_hours TEXT,
      closed_days TEXT,
      payment_methods TEXT,
      staff_count TEXT,
      features_json TEXT NOT NULL DEFAULT '{}',
      area_code TEXT,
      scraped_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS menus (
      salon_id TEXT NOT NULL REFERENCES salons(id),
      kind TEXT NOT NULL CHECK (kind IN ('menu','coupon')),
      title TEXT NOT NULL,
      price_yen INTEGER,
      price_raw TEXT NOT NULL,
      duration_min INTEGER,
      description TEXT,
      scraped_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_menus_salon ON menus(salon_id);
    CREATE TABLE IF NOT EXISTS crawl_state (
      url TEXT PRIMARY KEY,
      kind TEXT NOT NULL CHECK (kind IN ('listing','salon')),
      status TEXT NOT NULL DEFAULT 'pending',
      area_code TEXT,
      error TEXT,
      fetched_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_state_pending ON crawl_state(kind, status);
  `);
  return db;
}

export function upsertSalon(db: Database, s: SalonProfile): void {
  db.query(`
    INSERT INTO salons (id, url, name, catch_copy, description, address, access,
      business_hours, closed_days, payment_methods, staff_count, features_json,
      area_code, scraped_at)
    VALUES ($id, $url, $name, $catchCopy, $description, $address, $access,
      $businessHours, $closedDays, $paymentMethods, $staffCount, $featuresJson,
      $areaCode, $scrapedAt)
    ON CONFLICT(id) DO UPDATE SET
      url=excluded.url, name=excluded.name, catch_copy=excluded.catch_copy,
      description=excluded.description, address=excluded.address,
      access=excluded.access, business_hours=excluded.business_hours,
      closed_days=excluded.closed_days, payment_methods=excluded.payment_methods,
      staff_count=excluded.staff_count, features_json=excluded.features_json,
      area_code=COALESCE(excluded.area_code, salons.area_code),
      scraped_at=excluded.scraped_at
  `).run({
    $id: s.id,
    $url: s.url,
    $name: s.name,
    $catchCopy: s.catchCopy,
    $description: s.description,
    $address: s.address,
    $access: s.access,
    $businessHours: s.businessHours,
    $closedDays: s.closedDays,
    $paymentMethods: s.paymentMethods,
    $staffCount: s.staffCount,
    $featuresJson: JSON.stringify(s.features),
    $areaCode: s.areaCode,
    $scrapedAt: new Date().toISOString(),
  });
}

export function replaceMenus(db: Database, salonId: string, items: MenuItem[]): void {
  const now = new Date().toISOString();
  const insert = db.query(`
    INSERT INTO menus (salon_id, kind, title, price_yen, price_raw, duration_min, description, scraped_at)
    VALUES ($salonId, $kind, $title, $priceYen, $priceRaw, $durationMin, $description, $scrapedAt)
  `);
  const tx = db.transaction(() => {
    db.query('DELETE FROM menus WHERE salon_id = $salonId').run({ $salonId: salonId });
    for (const m of items) {
      insert.run({
        $salonId: m.salonId,
        $kind: m.kind,
        $title: m.title,
        $priceYen: m.priceYen,
        $priceRaw: m.priceRaw,
        $durationMin: m.durationMin,
        $description: m.description,
        $scrapedAt: now,
      });
    }
  });
  tx();
}

/** Add a URL to the frontier if it isn't there yet. Returns true if new. */
export function enqueue(db: Database, url: string, kind: UrlKind, areaCode: string | null): boolean {
  const res = db
    .query('INSERT OR IGNORE INTO crawl_state (url, kind, area_code) VALUES ($url, $kind, $areaCode)')
    .run({ $url: url, $kind: kind, $areaCode: areaCode });
  return res.changes > 0;
}

export function nextPending(db: Database, kind: UrlKind, limit: number): Array<{ url: string; area_code: string | null }> {
  return db
    .query('SELECT url, area_code FROM crawl_state WHERE kind = $kind AND status = $status ORDER BY url LIMIT $limit')
    .all({ $kind: kind, $status: 'pending', $limit: limit }) as Array<{ url: string; area_code: string | null }>;
}

export function markStatus(db: Database, url: string, status: UrlStatus, error?: string): void {
  db.query('UPDATE crawl_state SET status = $status, error = $error, fetched_at = $at WHERE url = $url').run({
    $url: url,
    $status: status,
    $error: error ?? null,
    $at: new Date().toISOString(),
  });
}

export function stateCounts(db: Database, kind: UrlKind): Record<string, number> {
  const rows = db
    .query('SELECT status, COUNT(*) AS n FROM crawl_state WHERE kind = $kind GROUP BY status')
    .all({ $kind: kind }) as Array<{ status: string; n: number }>;
  return Object.fromEntries(rows.map((r) => [r.status, r.n]));
}
