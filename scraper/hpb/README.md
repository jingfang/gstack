# Hot Pepper Beauty エステサロン スクレイパー

ホットペッパービューティー(beauty.hotpepper.jp)のエステサロンについて、
プロフィール(住所・アクセス・営業時間・雰囲気などのサロンデータ)と
メニュー・クーポン(名称・価格・施術時間)を収集し、SQLite に保存する
クローラーです。gstack の `browse` CLI(常駐ヘッドレス Chromium)を
フェッチャーとして再利用しています。

## ⚠️ 実行前に必ず読むこと

- **利用規約**: ホットペッパービューティーの利用規約は自動取得を制限して
  いる可能性があります。取得したデータは私的な分析・研究の範囲に留め、
  再配布・商用利用しないでください。**実行はあなた自身の判断と責任で
  行ってください。**
- **robots.txt**: クローラーは起動時に robots.txt を取得し、Disallow に
  該当する URL を自動でスキップします。
- **レート**: 既定は 1 リクエストあたり 2.5 秒 + ジッタです。
  `--delay` で伸ばすことはできますが、1000ms 未満は拒否されます。
  **既定より短くしないでください。**
- **規模感**: 全国のエステサロンは数万件 × サロンあたり 3 ページ
  (詳細・メニュー・クーポン)です。丁寧なペースでは全件取得に数日
  かかります。まず 1 エリアでパイロットしてください。
- **実行場所**: ネットワーク制限のあるサンドボックス(Claude Code リモート
  環境など)からは beauty.hotpepper.jp に接続できません。ローカルマシンで
  実行してください。データセンター IP はボット対策に弾かれやすいため、
  実ブラウザ(browse CLI)+ 家庭用回線での実行を前提にしています。

## セットアップ

```bash
bun install          # リポジトリ直下で(初回のみ)
bun run build        # browse バイナリをビルド(初回のみ、なくても bun run で動く)
```

## 使い方

```bash
# 1. エリア一覧を確認
bun run scraper/hpb/src/crawl.ts --list-areas

# 2. まず 10 件だけ試験クロール(パイロット)
bun run scraper/hpb/src/crawl.ts --area 東京 --limit 10 --db hpb.sqlite

# 3. データを確認
sqlite3 hpb.sqlite 'SELECT name, address FROM salons LIMIT 5;'
sqlite3 hpb.sqlite 'SELECT title, price_yen FROM menus LIMIT 10;'

# 4. 問題なければ --limit を外して本番実行(中断しても再実行で続きから再開)
bun run scraper/hpb/src/crawl.ts --area 東京 --db hpb.sqlite

# 5. CSV に書き出し
bun run scraper/hpb/src/export-csv.ts --db hpb.sqlite --out .
```

全国を取る場合は `--area` の代わりに `--all` を指定します(数日規模)。
Ctrl-C でいつでも中断でき、同じ `--db` で再実行すると `crawl_state`
テーブルの未取得 URL から再開します。

## データスキーマ

- **salons** — 1 サロン 1 行。`address` / `access` / `business_hours` /
  `closed_days` / `payment_methods` / `staff_count` は型付きカラム。
  雰囲気・こだわり条件・設備などサロンデータ表のその他の行は
  `features_json` に JSON で入ります。キャッチコピーと紹介文は
  `catch_copy` / `description`。
- **menus** — 1 メニュー(またはクーポン)1 行。`kind` が `menu` / `coupon`。
  `price_yen` は正規化済みの整数円(クーポンの「通常¥11,000→¥6,600」は
  割引後の 6,600)。原文は `price_raw` に保持。
- **crawl_state** — URL フロンティア + レジューム状態。

## サイト構造が変わったら(フィクスチャ更新手順)

このスクレイパーのパーサは純関数(HTML in → object out)で、
`test/fixtures/` の保存済み HTML に対してテストされています。
初期フィクスチャは実サイトの HTML 構造を近似した手書きのものです。
**最初のローカル実行時に、実ページの HTML でフィクスチャを差し替えて
ください:**

```bash
# browse で実ページの HTML を保存(セッションは使い回される)
bun run dev goto https://beauty.hotpepper.jp/esthe/
bun run dev html > scraper/hpb/test/fixtures/esthe-top.html

bun run dev goto '<エリアの salon 一覧 URL>'
bun run dev html > scraper/hpb/test/fixtures/salon-list.html

bun run dev goto '<サロン詳細 URL>'
bun run dev html > scraper/hpb/test/fixtures/salon-detail.html
# 同様に menu / coupon ページも保存

bun test scraper/hpb/test/   # 動かなくなったパーサを修正
```

クロール中に以下のメッセージが出たら構造変更のサインです:

- `No area links found` → `discover.ts` の `AREA_LINK_RE` を確認
- `0 salon links on a listing page` → `discover.ts` の `SALON_LINK_RE` を確認
- `Three consecutive salon pages failed to parse` → `parse-salon.ts` の
  テーブルパース(またはブロックページを掴まされている)を確認

## テスト

```bash
bun test scraper/hpb/test/   # ネットワーク不要、フィクスチャベース
```

## 構成

```
scraper/hpb/
├── src/
│   ├── crawl.ts        # メイン CLI(発見 → 一覧走査 → サロン取得)
│   ├── discover.ts     # エリア/サロン URL 抽出 + ページネーション
│   ├── parse-salon.ts  # サロン詳細 → プロフィール(純関数)
│   ├── parse-menu.ts   # メニュー/クーポン → 項目リスト(純関数)
│   ├── fetcher.ts      # browse CLI ラッパー + レート制御 + リトライ
│   ├── robots.ts       # robots.txt パーサ
│   ├── db.ts           # SQLite スキーマ + フロンティア
│   ├── export-csv.ts   # CSV 書き出し
│   ├── html.ts         # HTMLRewriter ベースの抽出ヘルパー
│   └── types.ts
├── test/
│   ├── fixtures/       # 保存済み HTML(実サイトの HTML で差し替え推奨)
│   └── *.test.ts
└── README.md
```
