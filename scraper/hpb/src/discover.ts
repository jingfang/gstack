/**
 * URL discovery: esthe top page → area pages → salon list pages → salon URLs.
 * All parsers here are pure (HTML in → URLs out) and fixture-testable.
 *
 * URL shapes on beauty.hotpepper.jp (verify against the live site on first
 * local run — see README):
 *   esthe top        /esthe/
 *   area list        /esthe/svcSA/  (+ /macAA/, /smcAAA/ subdivisions)
 *   salon list page  .../salon/  paginated as .../salon/PN2.html
 *   salon detail     /kr/slnH000123456/   (esthe/relax salons use /kr/)
 */

import { collect } from './html';

export const BASE_URL = 'https://beauty.hotpepper.jp';
export const ESTHE_TOP = `${BASE_URL}/esthe/`;

/** Matches salon detail paths, with or without the /kr/ prefix. */
export const SALON_LINK_RE = /\/(?:kr\/)?sln[A-Z][0-9]+\/?(?:[?#]|$)/;
/** Matches esthe area/listing paths like /esthe/svcSA/ or /esthe/svcSA/macAA/ */
export const AREA_LINK_RE = /^\/esthe\/svc[A-Z0-9]+\/(?:mac[A-Z0-9]+\/)?$/;

export interface AreaLink {
  url: string;
  label: string;
  /** e.g. "svcSA" or "svcSA/macAA" */
  code: string;
}

async function anchors(html: string): Promise<Array<{ href: string; text: string }>> {
  const nodes = await collect(html, [{ selector: 'a', attrs: ['href'] }]);
  return nodes
    .filter((n) => n.attrs.href)
    .map((n) => ({ href: n.attrs.href, text: n.text }));
}

function absolutize(href: string): string {
  if (href.startsWith('http')) return href;
  if (href.startsWith('//')) return `https:${href}`;
  return `${BASE_URL}${href.startsWith('/') ? '' : '/'}${href}`;
}

function pathOf(url: string): string {
  try {
    return new URL(absolutize(url)).pathname;
  } catch {
    return url;
  }
}

/** Extract area links (svc/mac pages) from the esthe top page. */
export async function parseAreaLinks(html: string): Promise<AreaLink[]> {
  const seen = new Map<string, AreaLink>();
  for (const a of await anchors(html)) {
    const path = pathOf(a.href);
    if (!AREA_LINK_RE.test(path)) continue;
    const code = path.replace(/^\/esthe\//, '').replace(/\/$/, '');
    if (!seen.has(code)) {
      seen.set(code, { url: absolutize(a.href), label: a.text, code });
    }
  }
  return [...seen.values()];
}

/**
 * Drop region-level links (svcSA) when prefecture-level links (svcSA/macAA)
 * exist under the same region — crawling both would walk the same salons
 * twice through two different listing hierarchies.
 */
export function preferDeepestAreas(areas: AreaLink[]): AreaLink[] {
  const svcWithMac = new Set(
    areas.filter((a) => a.code.includes('/')).map((a) => a.code.split('/')[0])
  );
  return areas.filter((a) => a.code.includes('/') || !svcWithMac.has(a.code));
}

/** Turn an area page URL into its salon-list URL. */
export function salonListUrl(areaUrl: string): string {
  return areaUrl.endsWith('/') ? `${areaUrl}salon/` : `${areaUrl}/salon/`;
}

/** Extract unique salon detail URLs from a salon list page. */
export async function parseSalonLinks(html: string): Promise<string[]> {
  const seen = new Set<string>();
  for (const a of await anchors(html)) {
    const path = pathOf(a.href);
    if (!SALON_LINK_RE.test(path)) continue;
    // Normalize to the canonical salon top page: strip query/hash and any
    // sub-page suffix after the salon ID.
    const m = path.match(/^(.*?\/(?:kr\/)?sln[A-Z][0-9]+\/)/);
    if (m) seen.add(absolutize(m[1]));
  }
  return [...seen.values()];
}

/**
 * Find the next pagination URL on a salon list page, or null on the last
 * page. Prefers an explicit 次へ/次の link; falls back to computing PN{n+1}
 * when a link to the following page number exists anywhere on the page.
 */
export async function parseNextPageUrl(html: string, currentUrl: string): Promise<string | null> {
  const current = pageNumberOf(currentUrl);
  const candidates = await anchors(html);

  for (const a of candidates) {
    if (/次[への]/.test(a.text) && a.href && !a.href.startsWith('javascript')) {
      const next = absolutize(a.href);
      // Guard against self-links (some pages render 次へ pointing at itself).
      if (pageNumberOf(next) > current) return next;
    }
  }
  for (const a of candidates) {
    const n = pageNumberOf(a.href);
    if (n === current + 1) return absolutize(a.href);
  }
  return null;
}

/** PN page number of a URL (PN3.html → 3); page 1 has no PN suffix. */
export function pageNumberOf(url: string): number {
  const m = url.match(/PN(\d+)\.html/);
  return m ? Number.parseInt(m[1], 10) : 1;
}

/** URL for a salon's sub-page (menu/coupon tab). */
export function salonSubPage(salonUrl: string, sub: 'menu' | 'coupon'): string {
  const base = salonUrl.endsWith('/') ? salonUrl : `${salonUrl}/`;
  return `${base}${sub}/`;
}
