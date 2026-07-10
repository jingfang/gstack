#!/usr/bin/env bun
/**
 * Export the scraped SQLite database to salons.csv + menus.csv.
 *
 * Usage: bun run scraper/hpb/src/export-csv.ts [--db hpb.sqlite] [--out .]
 */

import { parseArgs } from 'node:util';
import { join } from 'node:path';
import { Database } from 'bun:sqlite';

const { values: flags } = parseArgs({
  args: Bun.argv.slice(2),
  options: {
    db: { type: 'string', default: 'hpb.sqlite' },
    out: { type: 'string', default: '.' },
  },
});

export function csvEscape(value: unknown): string {
  if (value == null) return '';
  const s = String(value);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(rows: Array<Record<string, unknown>>, columns: string[]): string {
  const lines = [columns.join(',')];
  for (const row of rows) lines.push(columns.map((c) => csvEscape(row[c])).join(','));
  return lines.join('\n') + '\n';
}

if (import.meta.main) {
  if (!(await Bun.file(flags.db!).exists())) {
    console.error(`db not found: ${flags.db} — run crawl.ts first (or pass --db <path>)`);
    process.exit(1);
  }
  const db = new Database(flags.db!, { readonly: true });

  const salonCols = [
    'id', 'name', 'address', 'access', 'business_hours', 'closed_days',
    'payment_methods', 'staff_count', 'catch_copy', 'description',
    'features_json', 'area_code', 'url', 'scraped_at',
  ];
  const salons = db.query(`SELECT ${salonCols.join(', ')} FROM salons ORDER BY id`).all() as Array<Record<string, unknown>>;

  const menuCols = ['salon_id', 'kind', 'title', 'price_yen', 'price_raw', 'duration_min', 'description', 'scraped_at'];
  const menus = db.query(`SELECT ${menuCols.join(', ')} FROM menus ORDER BY salon_id, kind, title`).all() as Array<Record<string, unknown>>;

  const salonsPath = join(flags.out!, 'salons.csv');
  const menusPath = join(flags.out!, 'menus.csv');
  await Bun.write(salonsPath, toCsv(salons, salonCols));
  await Bun.write(menusPath, toCsv(menus, menuCols));
  console.log(`${salonsPath}: ${salons.length} salons`);
  console.log(`${menusPath}: ${menus.length} menu items`);
}
