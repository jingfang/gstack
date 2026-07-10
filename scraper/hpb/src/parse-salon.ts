/**
 * Parse a Hot Pepper Beauty salon detail page (e.g. /kr/slnH000123456/)
 * into a SalonProfile. Pure function: HTML in → object out.
 *
 * Strategy: HPB salon pages carry a server-rendered "サロンデータ" table of
 * <th>label</th><td>value</td> rows. We pair every th with the td that
 * follows it and map known Japanese labels onto typed fields; everything
 * else (雰囲気・こだわり・設備…) is kept verbatim in `features`.
 */

import { collect } from './html';
import type { SalonProfile } from './types';

/** Label substring → typed field. First match wins. */
const LABEL_MAP: Array<[RegExp, keyof SalonProfile]> = [
  [/住所/, 'address'],
  [/アクセス|道案内/, 'access'],
  [/営業時間/, 'businessHours'],
  [/定休日/, 'closedDays'],
  [/支払い?方法/, 'paymentMethods'],
  [/スタッフ数/, 'staffCount'],
];

/** Selectors tried in order for the salon display name. */
const NAME_SELECTORS = ['p.detailTitle a', '.slnName', 'h1 a', 'h1'];

export function salonIdFromUrl(url: string): string | null {
  const m = url.match(/\/(sln[A-Z][0-9]+)\/?/);
  return m ? m[1] : null;
}

export async function parseSalon(html: string, url: string): Promise<SalonProfile | null> {
  const id = salonIdFromUrl(url);
  if (!id) return null;

  const nodes = await collect(html, [
    { selector: 'th' },
    { selector: 'td' },
    ...NAME_SELECTORS.map((selector) => ({ selector })),
    { selector: 'title' },
    { selector: 'meta[name="description"]', attrs: ['content'] },
    { selector: 'meta[property="og:description"]', attrs: ['content'] },
  ]);

  // Pair each th with the next td in document order.
  const pairs: Array<[string, string]> = [];
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    if (n.selector !== 'th' || !n.text) continue;
    const td = nodes.slice(i + 1).find((m) => m.selector === 'td' || m.selector === 'th');
    if (td && td.selector === 'td' && td.text) pairs.push([n.text, td.text]);
  }

  const profile: SalonProfile = {
    id,
    url,
    name: '',
    catchCopy: null,
    description: null,
    address: null,
    access: null,
    businessHours: null,
    closedDays: null,
    paymentMethods: null,
    staffCount: null,
    features: {},
    areaCode: null,
  };

  for (const [label, value] of pairs) {
    const mapped = LABEL_MAP.find(([re]) => re.test(label));
    if (mapped) {
      const key = mapped[1];
      if (profile[key] == null) (profile as Record<string, unknown>)[key] = value;
    } else {
      if (!(label in profile.features)) profile.features[label] = value;
    }
  }

  // Name: first matching name selector with text; fall back to <title>
  // stripped of the site suffix (e.g. "サロン名|ホットペッパービューティー").
  for (const sel of NAME_SELECTORS) {
    const hit = nodes.find((n) => n.selector === sel && n.text);
    if (hit) {
      profile.name = hit.text;
      break;
    }
  }
  if (!profile.name) {
    const title = nodes.find((n) => n.selector === 'title' && n.text);
    if (title) profile.name = title.text.split(/[|｜【]/)[0].trim();
  }

  const og = nodes.find((n) => n.selector === 'meta[property="og:description"]' && n.attrs.content);
  const meta = nodes.find((n) => n.selector === 'meta[name="description"]' && n.attrs.content);
  profile.description = (og?.attrs.content ?? meta?.attrs.content ?? null)?.trim() || null;
  // HPB meta descriptions usually open with the catch copy before the first "。"
  if (profile.description) profile.catchCopy = profile.description.split(/[。｜|]/)[0].trim() || null;

  // A profile with no name AND no table pairs means the page structure
  // changed (or we got a block/interstitial page) — signal failure loudly.
  if (!profile.name && pairs.length === 0) return null;
  return profile;
}
