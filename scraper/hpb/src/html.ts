/**
 * Minimal HTML extraction helpers built on Bun's HTMLRewriter.
 *
 * The parsers in this scraper are pure functions (HTML in → objects out) so
 * they can be tested against saved fixtures with no network access.
 */

export interface Matched {
  selector: string;
  /** Document-order index across ALL matched selectors */
  index: number;
  text: string;
  attrs: Record<string, string>;
}

export interface CollectSpec {
  selector: string;
  /** Attribute names to capture from matched elements */
  attrs?: string[];
}

/**
 * Stream `html` through HTMLRewriter and return every element matching any
 * of the given selectors, in document order, with its (subtree) text content
 * and requested attributes.
 *
 * Note: if two elements matching the SAME selector are nested, text chunks
 * are attributed to the innermost one. None of the selectors we use here
 * (th, td, a, title, meta…) nest in practice on Hot Pepper Beauty pages.
 */
export async function collect(html: string, specs: CollectSpec[]): Promise<Matched[]> {
  const out: Matched[] = [];
  const rewriter = new HTMLRewriter();

  for (const spec of specs) {
    // Per-selector pointer to the most recently opened element, so text
    // chunks (which arrive after the element callback) land on the right node.
    let current: Matched | null = null;
    rewriter.on(spec.selector, {
      element(el) {
        const node: Matched = { selector: spec.selector, index: out.length, text: '', attrs: {} };
        for (const name of spec.attrs ?? []) {
          const v = el.getAttribute(name);
          if (v != null) node.attrs[name] = v;
        }
        out.push(node);
        current = node;
      },
      text(t) {
        if (current) current.text += t.text;
      },
    });
  }

  await rewriter.transform(new Response(html)).text();

  for (const node of out) node.text = cleanText(node.text);
  return out;
}

/** First matched element's text, or null. */
export async function textOf(html: string, selector: string): Promise<string | null> {
  const nodes = await collect(html, [{ selector }]);
  const first = nodes.find((n) => n.text.length > 0);
  return first ? first.text : null;
}

/** Decode common entities and collapse whitespace. */
export function cleanText(raw: string): string {
  return decodeEntities(raw).replace(/\s+/g, ' ').trim();
}

export function decodeEntities(s: string): string {
  return s
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&#x27;/gi, "'")
    .replace(/&yen;/g, '¥');
}

/** Strip all tags from an HTML fragment and clean the remaining text. */
export function stripTags(fragment: string): string {
  return cleanText(fragment.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<[^>]*>/g, ' '));
}

/**
 * Extract a normalized integer yen amount from text like "¥5,500(税込)",
 * "5,500円~", "5500円". When multiple prices appear (e.g. coupon text
 * "通常¥11,000→¥6,600"), returns the LOWEST — the effective coupon price.
 */
export function parsePriceYen(raw: string): number | null {
  const text = decodeEntities(raw);
  const prices: number[] = [];
  for (const m of text.matchAll(/(?:¥|￥)\s*([0-9][0-9,]*)|([0-9][0-9,]*)\s*円/g)) {
    const digits = (m[1] ?? m[2] ?? '').replace(/,/g, '');
    const n = Number.parseInt(digits, 10);
    if (Number.isFinite(n)) prices.push(n);
  }
  return prices.length > 0 ? Math.min(...prices) : null;
}

/** True if the text contains something that looks like a yen price. */
export function hasPrice(raw: string): boolean {
  return parsePriceYen(raw) != null;
}

/** Extract a duration in minutes from text like "全身60分コース" or "90分". */
export function parseDurationMin(raw: string): number | null {
  const m = decodeEntities(raw).match(/([0-9]{2,3})\s*分/);
  if (!m) return null;
  const n = Number.parseInt(m[1], 10);
  return Number.isFinite(n) && n > 0 && n <= 600 ? n : null;
}
