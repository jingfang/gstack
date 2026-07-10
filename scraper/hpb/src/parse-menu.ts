/**
 * Parse Hot Pepper Beauty menu / coupon pages into MenuItem[].
 * Pure function: HTML in → objects out.
 *
 * HPB renders menus and coupons as server-side tables (and occasionally
 * lists). Rather than depending on exact class names — which change without
 * notice — we segment the page into candidate blocks (<tr>, then <li> as a
 * fallback) and keep every block that contains a yen price. The title is the
 * first cell/line of the block, the price is the first price-looking cell.
 */

import { stripTags, parsePriceYen, parseDurationMin, hasPrice } from './html';
import type { MenuItem } from './types';

/** Rows whose title matches one of these are table headers / chrome, not menus. */
const NOISE_TITLES = /^(メニュー名?|クーポン名?|価格|料金|施術時間|所要時間)$/;

interface Block {
  cells: string[];
}

/** Split HTML into candidate blocks: table rows first, list items as fallback. */
function segment(html: string): Block[] {
  const rows = [...html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)].map((m) => m[1]);
  const source = rows.length > 0 ? rows : [...html.matchAll(/<li[^>]*>([\s\S]*?)<\/li>/gi)].map((m) => m[1]);

  return source.map((inner) => {
    const cellMatches = [...inner.matchAll(/<(?:td|th|dt|dd)[^>]*>([\s\S]*?)<\/(?:td|th|dt|dd)>/gi)];
    const cells = cellMatches.length > 0 ? cellMatches.map((m) => stripTags(m[1])) : [stripTags(inner)];
    return { cells: cells.filter((c) => c.length > 0) };
  });
}

export function parseMenus(html: string, salonId: string, kind: MenuItem['kind']): MenuItem[] {
  const items: MenuItem[] = [];

  for (const block of segment(html)) {
    if (block.cells.length === 0) continue;
    const priceCell = block.cells.find(hasPrice);
    if (priceCell == null) continue;

    // Title: first cell that isn't the price cell; if the price is embedded in
    // the only cell, take the text before the price expression.
    let title: string;
    const nonPrice = block.cells.find((c) => c !== priceCell);
    if (nonPrice != null) {
      title = nonPrice;
    } else {
      title = priceCell.split(/(?:¥|￥|[0-9,]+\s*円)/)[0].trim();
    }
    if (!title || NOISE_TITLES.test(title)) continue;

    const rest = block.cells.filter((c) => c !== priceCell && c !== title);
    items.push({
      salonId,
      kind,
      title,
      priceYen: parsePriceYen(priceCell),
      priceRaw: priceCell,
      durationMin: parseDurationMin(block.cells.join(' ')),
      description: rest.length > 0 ? rest.join(' / ') : null,
    });
  }

  return items;
}
