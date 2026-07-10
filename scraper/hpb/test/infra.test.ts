import { describe, expect, test } from 'bun:test';
import { parseRobots, isAllowed } from '../src/robots';
import { openDb, enqueue, nextPending, markStatus, upsertSalon, replaceMenus, stateCounts } from '../src/db';
import { csvEscape, toCsv } from '../src/export-csv';
import type { SalonProfile } from '../src/types';

describe('robots', () => {
  const txt = `
# comment
User-agent: Evilbot
Disallow: /

User-agent: *
Disallow: /CSP/
Disallow: /*?vos=
Allow: /CSP/public/
`;

  test('applies only the matching user-agent group', () => {
    const rules = parseRobots(txt);
    expect(rules.disallow).toEqual(['/CSP/', '/*?vos=']);
    expect(rules.allow).toEqual(['/CSP/public/']);
  });

  test('longest match wins, allow beats disallow on tie-or-longer', () => {
    const rules = parseRobots(txt);
    expect(isAllowed(rules, '/kr/slnH000123456/')).toBe(true);
    expect(isAllowed(rules, '/CSP/kr/reserve/')).toBe(false);
    expect(isAllowed(rules, '/CSP/public/page/')).toBe(true);
    expect(isAllowed(rules, '/esthe/salon/?vos=abc')).toBe(false); // wildcard
  });

  test('specific user-agent group', () => {
    const rules = parseRobots(txt, 'Evilbot/1.0');
    expect(isAllowed(rules, '/anything')).toBe(false);
  });
});

describe('db', () => {
  const sampleSalon = (id: string): SalonProfile => ({
    id,
    url: `https://beauty.hotpepper.jp/kr/${id}/`,
    name: 'テストサロン',
    catchCopy: 'キャッチ',
    description: '説明',
    address: '東京都',
    access: null,
    businessHours: null,
    closedDays: null,
    paymentMethods: null,
    staffCount: null,
    features: { 雰囲気: '静か' },
    areaCode: 'svcSA/macAA',
  });

  test('frontier: enqueue dedupes, nextPending/markStatus drive resume', () => {
    const db = openDb(':memory:');
    expect(enqueue(db, 'https://x/a/', 'salon', 'svcSA')).toBe(true);
    expect(enqueue(db, 'https://x/a/', 'salon', 'svcSA')).toBe(false); // dupe
    enqueue(db, 'https://x/b/', 'salon', 'svcSA');

    expect(nextPending(db, 'salon', 10).map((r) => r.url)).toEqual(['https://x/a/', 'https://x/b/']);
    markStatus(db, 'https://x/a/', 'done');
    expect(nextPending(db, 'salon', 10).map((r) => r.url)).toEqual(['https://x/b/']);
    expect(stateCounts(db, 'salon')).toEqual({ done: 1, pending: 1 });
  });

  test('upsertSalon overwrites, replaceMenus replaces', () => {
    const db = openDb(':memory:');
    upsertSalon(db, sampleSalon('slnH000000001'));
    upsertSalon(db, { ...sampleSalon('slnH000000001'), name: '改名サロン' });
    const rows = db.query('SELECT name, features_json FROM salons').all() as Array<{ name: string; features_json: string }>;
    expect(rows.length).toBe(1);
    expect(rows[0].name).toBe('改名サロン');
    expect(JSON.parse(rows[0].features_json)['雰囲気']).toBe('静か');

    const menu = {
      salonId: 'slnH000000001',
      kind: 'menu' as const,
      title: 'コース',
      priceYen: 5000,
      priceRaw: '5,000円',
      durationMin: 60,
      description: null,
    };
    replaceMenus(db, 'slnH000000001', [menu, { ...menu, title: 'コース2' }]);
    replaceMenus(db, 'slnH000000001', [menu]);
    const n = db.query('SELECT COUNT(*) AS n FROM menus').get() as { n: number };
    expect(n.n).toBe(1);
  });
});

describe('csv', () => {
  test('escapes quotes, commas, newlines', () => {
    expect(csvEscape('plain')).toBe('plain');
    expect(csvEscape('a,b')).toBe('"a,b"');
    expect(csvEscape('say "hi"')).toBe('"say ""hi"""');
    expect(csvEscape('line1\nline2')).toBe('"line1\nline2"');
    expect(csvEscape(null)).toBe('');
  });

  test('toCsv renders header + rows in column order', () => {
    const csv = toCsv([{ a: 1, b: 'x,y' }], ['a', 'b']);
    expect(csv).toBe('a,b\n1,"x,y"\n');
  });
});
