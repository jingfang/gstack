import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import {
  parseAreaLinks,
  parseNextPageUrl,
  parseSalonLinks,
  preferDeepestAreas,
  pageNumberOf,
  salonListUrl,
  salonSubPage,
} from '../src/discover';

const FIXTURES = join(import.meta.dir, 'fixtures');
const fixture = (name: string) => Bun.file(join(FIXTURES, name)).text();

describe('parseAreaLinks', () => {
  test('finds svc and svc/mac links, ignores other genres', async () => {
    const areas = await parseAreaLinks(await fixture('esthe-top.html'));
    const codes = areas.map((a) => a.code).sort();
    expect(codes).toEqual([
      'svcSA', 'svcSA/macAA', 'svcSA/macAB', 'svcSA/macAD',
      'svcSB', 'svcSB/macBA', 'svcSB/macBB', 'svcSD',
    ]);
    const tokyo = areas.find((a) => a.code === 'svcSA/macAA')!;
    expect(tokyo.label).toBe('東京');
    expect(tokyo.url).toBe('https://beauty.hotpepper.jp/esthe/svcSA/macAA/');
    // absolute URLs are handled too
    expect(areas.find((a) => a.code === 'svcSD')!.url).toBe('https://beauty.hotpepper.jp/esthe/svcSD/');
  });
});

describe('preferDeepestAreas', () => {
  test('drops region-level entries when prefecture-level ones exist', async () => {
    const areas = await parseAreaLinks(await fixture('esthe-top.html'));
    const deepest = preferDeepestAreas(areas).map((a) => a.code).sort();
    expect(deepest).toEqual([
      'svcSA/macAA', 'svcSA/macAB', 'svcSA/macAD',
      'svcSB/macBA', 'svcSB/macBB',
      'svcSD', // no mac links under svcSD on the page → keep the region
    ]);
  });
});

describe('parseSalonLinks', () => {
  test('extracts unique canonical salon URLs', async () => {
    const links = await parseSalonLinks(await fixture('salon-list.html'));
    expect(links.sort()).toEqual([
      'https://beauty.hotpepper.jp/kr/slnH000123456/',
      'https://beauty.hotpepper.jp/kr/slnH000234567/',
      'https://beauty.hotpepper.jp/kr/slnH000345678/',
    ]);
  });
});

describe('pagination', () => {
  test('follows the 次へ link', async () => {
    const next = await parseNextPageUrl(
      await fixture('salon-list.html'),
      'https://beauty.hotpepper.jp/esthe/svcSA/macAA/salon/'
    );
    expect(next).toBe('https://beauty.hotpepper.jp/esthe/svcSA/macAA/salon/PN2.html');
  });

  test('returns null on the last page', async () => {
    const html = '<html><body><div class="pagination"><a href="/esthe/svcSA/macAA/salon/PN2.html">前へ</a><span>3</span></div></body></html>';
    const next = await parseNextPageUrl(html, 'https://beauty.hotpepper.jp/esthe/svcSA/macAA/salon/PN3.html');
    expect(next).toBeNull();
  });

  test('pageNumberOf', () => {
    expect(pageNumberOf('https://x/salon/')).toBe(1);
    expect(pageNumberOf('https://x/salon/PN7.html')).toBe(7);
  });
});

describe('url builders', () => {
  test('salonListUrl / salonSubPage', () => {
    expect(salonListUrl('https://beauty.hotpepper.jp/esthe/svcSA/macAA/')).toBe(
      'https://beauty.hotpepper.jp/esthe/svcSA/macAA/salon/'
    );
    expect(salonSubPage('https://beauty.hotpepper.jp/kr/slnH000123456/', 'coupon')).toBe(
      'https://beauty.hotpepper.jp/kr/slnH000123456/coupon/'
    );
  });
});
