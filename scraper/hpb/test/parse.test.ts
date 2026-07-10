import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { parseSalon, salonIdFromUrl } from '../src/parse-salon';
import { parseMenus } from '../src/parse-menu';
import { parsePriceYen, parseDurationMin, cleanText, stripTags } from '../src/html';

const FIXTURES = join(import.meta.dir, 'fixtures');
const fixture = (name: string) => Bun.file(join(FIXTURES, name)).text();

const SALON_URL = 'https://beauty.hotpepper.jp/kr/slnH000123456/';

describe('parseSalon', () => {
  test('extracts profile fields from the salon data table', async () => {
    const profile = await parseSalon(await fixture('salon-detail.html'), SALON_URL);
    expect(profile).not.toBeNull();
    expect(profile!.id).toBe('slnH000123456');
    expect(profile!.name).toBe('リラクゼーションサロン 花みずき 銀座本店');
    expect(profile!.address).toBe('東京都中央区銀座5-6-7 花みずきビル3F');
    expect(profile!.access).toContain('銀座駅A1出口より徒歩3分');
    expect(profile!.businessHours).toContain('11:00~21:00');
    expect(profile!.closedDays).toContain('火曜日');
    expect(profile!.paymentMethods).toContain('VISA');
    expect(profile!.staffCount).toContain('4人');
  });

  test('keeps atmosphere-style rows in features', async () => {
    const profile = await parseSalon(await fixture('salon-detail.html'), SALON_URL);
    expect(profile!.features['雰囲気']).toContain('アジアンリゾート');
    expect(profile!.features['こだわり条件']).toContain('完全個室');
    // mapped labels must NOT be duplicated into features
    expect(profile!.features['住所']).toBeUndefined();
  });

  test('takes catch copy and description from meta tags', async () => {
    const profile = await parseSalon(await fixture('salon-detail.html'), SALON_URL);
    expect(profile!.description).toContain('銀座駅徒歩3分');
    expect(profile!.catchCopy).toBe('隠れ家のような落ち着いた空間で極上のひとときを');
  });

  test('returns null for a page with no recognizable structure', async () => {
    const profile = await parseSalon('<html><body><p>アクセスが集中しています</p></body></html>', SALON_URL);
    expect(profile).toBeNull();
  });

  test('salonIdFromUrl', () => {
    expect(salonIdFromUrl('https://beauty.hotpepper.jp/kr/slnH000123456/')).toBe('slnH000123456');
    expect(salonIdFromUrl('/kr/slnH000123456/coupon/')).toBe('slnH000123456');
    expect(salonIdFromUrl('https://beauty.hotpepper.jp/esthe/')).toBeNull();
  });
});

describe('parseMenus', () => {
  test('extracts menu rows with normalized prices and durations', async () => {
    const items = parseMenus(await fixture('salon-menu.html'), 'slnH000123456', 'menu');
    expect(items.length).toBe(4);

    const aroma = items.find((i) => i.title.includes('全身アロマ'))!;
    expect(aroma.priceYen).toBe(8800);
    expect(aroma.priceRaw).toContain('8,800');
    expect(aroma.durationMin).toBe(60);
    expect(aroma.kind).toBe('menu');

    const lymph = items.find((i) => i.title.includes('リンパドレナージュ'))!;
    expect(lymph.priceYen).toBe(12100);
    expect(lymph.durationMin).toBe(90);

    const option = items.find((i) => i.title.includes('ヘッドスパ'))!;
    expect(option.priceYen).toBe(2200);
  });

  test('skips table header rows', async () => {
    const items = parseMenus(await fixture('salon-menu.html'), 'slnH000123456', 'menu');
    expect(items.some((i) => i.title === 'メニュー名')).toBe(false);
  });

  test('coupon: uses the discounted (lowest) price and keeps the note', async () => {
    const items = parseMenus(await fixture('salon-coupon.html'), 'slnH000123456', 'coupon');
    expect(items.length).toBe(2);

    const first = items.find((i) => i.title.includes('新規限定'))!;
    expect(first.priceYen).toBe(6600); // not the 通常 11,000
    expect(first.priceRaw).toContain('11,000');
    expect(first.description).toContain('初回のお客様限定');
    expect(first.kind).toBe('coupon');

    const weekday = items.find((i) => i.title.includes('平日昼割'))!;
    expect(weekday.priceYen).toBe(9900);
    expect(weekday.durationMin).toBe(90);
  });

  test('returns empty array for a page with no prices', () => {
    expect(parseMenus('<html><body><p>準備中</p></body></html>', 'x', 'menu')).toEqual([]);
  });
});

describe('text helpers', () => {
  test('parsePriceYen', () => {
    expect(parsePriceYen('¥5,500(税込)')).toBe(5500);
    expect(parsePriceYen('5,500円~')).toBe(5500);
    expect(parsePriceYen('&yen;8,800')).toBe(8800);
    expect(parsePriceYen('通常¥11,000→¥6,600')).toBe(6600);
    expect(parsePriceYen('要問合せ')).toBeNull();
    expect(parsePriceYen('60分')).toBeNull();
  });

  test('parseDurationMin', () => {
    expect(parseDurationMin('全身60分コース')).toBe(60);
    expect(parseDurationMin('120分ロングコース')).toBe(120);
    expect(parseDurationMin('5分')).toBeNull(); // requires 2-3 digits
    expect(parseDurationMin('アロマ')).toBeNull();
  });

  test('cleanText / stripTags', () => {
    expect(cleanText('  a\n\n b&nbsp;c ')).toBe('a b c');
    expect(stripTags('<p>全身<br>アロマ</p>')).toBe('全身 アロマ');
  });
});
