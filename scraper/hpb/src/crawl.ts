#!/usr/bin/env bun
/**
 * Hot Pepper Beauty esthetic-salon crawler.
 *
 * Usage:
 *   bun run scraper/hpb/src/crawl.ts --area 東京 [--db hpb.sqlite] [--limit 10]
 *   bun run scraper/hpb/src/crawl.ts --all              # every area (days!)
 *   bun run scraper/hpb/src/crawl.ts --list-areas       # show discovered areas
 *
 * Requires network access to beauty.hotpepper.jp — run locally, not in a
 * sandboxed environment. See scraper/hpb/README.md before running.
 */

import { parseArgs } from 'node:util';
import {
  ESTHE_TOP,
  parseAreaLinks,
  parseNextPageUrl,
  parseSalonLinks,
  preferDeepestAreas,
  salonListUrl,
  salonSubPage,
} from './discover';
import { openDb, enqueue, nextPending, markStatus, upsertSalon, replaceMenus, stateCounts } from './db';
import { Fetcher } from './fetcher';
import { parseSalon, salonIdFromUrl } from './parse-salon';
import { parseMenus } from './parse-menu';
import { parseRobots, isAllowed, type RobotsRules } from './robots';
import type { MenuItem } from './types';

const { values: flags } = parseArgs({
  args: Bun.argv.slice(2),
  options: {
    area: { type: 'string' },
    all: { type: 'boolean', default: false },
    db: { type: 'string', default: 'hpb.sqlite' },
    limit: { type: 'string' },
    delay: { type: 'string', default: '2500' },
    'list-areas': { type: 'boolean', default: false },
    help: { type: 'boolean', default: false },
  },
});

if (flags.help || (!flags.area && !flags.all && !flags['list-areas'])) {
  console.log(`Hot Pepper Beauty esthe scraper

  --area <文字列>   エリア名 or コードの部分一致 (例: --area 東京, --area svcSA)
  --all             全エリア (数万件・数日規模。まず --area でパイロット推奨)
  --list-areas      エリア一覧を表示して終了
  --db <path>       SQLite 出力先 (default: hpb.sqlite)
  --limit <N>       この実行で処理するサロン数の上限 (試験用)
  --delay <ms>      リクエスト間隔 (default: 2500。これ未満は非推奨)

  実行を中断しても、同じ --db で再実行すれば続きから再開します。`);
  process.exit(0);
}

const delayMs = Number.parseInt(flags.delay!, 10);
if (!Number.isFinite(delayMs) || delayMs < 1000) {
  console.error('refusing to run with --delay < 1000ms — be polite to the site.');
  process.exit(1);
}

const db = openDb(flags.db!);
const fetcher = new Fetcher({ delayMs });
let interrupted = false;
process.on('SIGINT', () => {
  if (interrupted) process.exit(130);
  interrupted = true;
  console.error('\nSIGINT — finishing current salon then stopping. (再実行で続きから再開できます)');
});

// ── robots.txt ────────────────────────────────────────────────────────────
let robots: RobotsRules = { allow: [], disallow: [] };
try {
  const r = await fetcher.fetchText('https://beauty.hotpepper.jp/robots.txt');
  robots = parseRobots(r.text);
  console.log(`robots.txt: ${robots.disallow.length} disallow rules loaded`);
} catch (err) {
  console.error(`robots.txt fetch failed (${err}) — proceeding with no rules; ` + 'crawl responsibly.');
}
const robotsBlocked = (url: string) => !isAllowed(robots, new URL(url).pathname);
let robotsSkipped = 0;

// ── discovery: esthe top → areas → listing pages ──────────────────────────
console.log(`fetching ${ESTHE_TOP} to discover areas…`);
const top = await fetcher.fetchPage(ESTHE_TOP);
const areas = await parseAreaLinks(top.html);
if (areas.length === 0) {
  console.error(
    'No area links found on the esthe top page. The site structure has likely ' +
      'changed — save the page HTML as a fixture and update AREA_LINK_RE in discover.ts.'
  );
  process.exit(1);
}

if (flags['list-areas']) {
  for (const a of areas) console.log(`${a.code}\t${a.label}\t${a.url}`);
  process.exit(0);
}

const selected = preferDeepestAreas(
  flags.all ? areas : areas.filter((a) => a.label.includes(flags.area!) || a.code.includes(flags.area!))
);
if (selected.length === 0) {
  console.error(`--area "${flags.area}" matched no areas. Use --list-areas to see options.`);
  process.exit(1);
}
console.log(`selected ${selected.length}/${areas.length} areas: ${selected.map((a) => a.label || a.code).join(', ')}`);

for (const area of selected) {
  enqueue(db, salonListUrl(area.url), 'listing', area.code);
}

// ── walk listing pages, enqueue salons ────────────────────────────────────
while (!interrupted) {
  const batch = nextPending(db, 'listing', 1);
  if (batch.length === 0) break;
  const { url, area_code } = batch[0];

  if (robotsBlocked(url)) {
    markStatus(db, url, 'robots_blocked');
    robotsSkipped++;
    continue;
  }
  try {
    const page = await fetcher.fetchPage(url);
    const salons = await parseSalonLinks(page.html);
    let added = 0;
    for (const s of salons) if (enqueue(db, s, 'salon', area_code)) added++;
    const next = await parseNextPageUrl(page.html, url);
    if (next) enqueue(db, next, 'listing', area_code);
    markStatus(db, url, salons.length > 0 ? 'done' : 'parse_error');
    console.log(`[list] ${url} → ${salons.length} salons (${added} new)${next ? '' : ' [last page]'}`);
    if (salons.length === 0) {
      console.error(
        '  0 salon links on a listing page — selectors may be stale. ' +
          'Save this page as a fixture and check SALON_LINK_RE in discover.ts.'
      );
    }
  } catch (err) {
    markStatus(db, url, 'error', String(err));
    console.error(`[list] ${url} FAILED: ${err}`);
  }
}

// ── crawl salons: detail + menu + coupon ──────────────────────────────────
const limit = flags.limit ? Number.parseInt(flags.limit, 10) : Infinity;
let processed = 0;
let consecutiveParseFailures = 0;

while (!interrupted && processed < limit) {
  const batch = nextPending(db, 'salon', 1);
  if (batch.length === 0) break;
  const { url, area_code } = batch[0];

  if (robotsBlocked(url)) {
    markStatus(db, url, 'robots_blocked');
    robotsSkipped++;
    continue;
  }
  try {
    const detail = await fetcher.fetchPage(url);
    const profile = await parseSalon(detail.html, url);
    if (!profile) {
      markStatus(db, url, 'parse_error');
      consecutiveParseFailures++;
      console.error(`[salon] ${url} parse failed (${consecutiveParseFailures} in a row)`);
      if (consecutiveParseFailures >= 3) {
        console.error(
          'Three consecutive salon pages failed to parse — the page structure has ' +
            'likely changed (or the crawler is being served a block page). Stopping. ' +
            'Save one of these pages as test/fixtures/salon-detail.html and update parse-salon.ts.'
        );
        break;
      }
      continue;
    }
    consecutiveParseFailures = 0;
    profile.areaCode = area_code;

    const items: MenuItem[] = [];
    const salonId = salonIdFromUrl(url)!;
    for (const kind of ['menu', 'coupon'] as const) {
      const subUrl = salonSubPage(url, kind);
      if (robotsBlocked(subUrl)) {
        robotsSkipped++;
        continue;
      }
      try {
        const page = await fetcher.fetchPage(subUrl);
        items.push(...parseMenus(page.html, salonId, kind));
      } catch (err) {
        console.error(`  [${kind}] ${subUrl} FAILED: ${err}`);
      }
    }

    upsertSalon(db, profile);
    replaceMenus(db, salonId, items);
    markStatus(db, url, 'done');
    processed++;

    const counts = stateCounts(db, 'salon');
    console.log(
      `[salon ${counts.done ?? 0}/${Object.values(counts).reduce((a, b) => a + b, 0)}] ` +
        `${profile.name} — ${items.length} menu items (${url})`
    );
  } catch (err) {
    markStatus(db, url, 'error', String(err));
    console.error(`[salon] ${url} FAILED: ${err}`);
  }
}

// ── summary ───────────────────────────────────────────────────────────────
const salonCounts = stateCounts(db, 'salon');
const listCounts = stateCounts(db, 'listing');
console.log('\n── summary ──');
console.log(`listing pages: ${JSON.stringify(listCounts)}`);
console.log(`salons:        ${JSON.stringify(salonCounts)}`);
if (robotsSkipped > 0) console.log(`robots.txt blocked: ${robotsSkipped} URLs skipped`);
console.log(`db: ${flags.db}`);
if ((salonCounts.pending ?? 0) > 0) {
  console.log(`再開するには同じコマンドをもう一度実行してください (${salonCounts.pending} 件残り)。`);
}
console.log('CSV エクスポート: bun run scraper/hpb/src/export-csv.ts --db ' + flags.db);
