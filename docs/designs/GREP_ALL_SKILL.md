# /grep-all: マルチフォーマット横断検索スキル

## 課題

フォルダ内に markdown, text, Excel, PDF, Word, PowerPoint など様々な形式のファイルが
混在している場合、横断的に文字列検索する手段がない。Claude Code の Grep ツールはテキスト
ファイルにしか対応していない。毎回 `unzip -p | sed | grep` のようなパイプラインを手書き
するのは面倒で、形式ごとの抽出方法を覚えている必要がある。

## 解決策

`/grep-all` スキルとして、検索語とフォルダを指定するだけで全形式を best-effort で
検索し、マッチ位置と前後100文字のコンテキストを返す。

## 設計方針

- **純粋なプロンプトスキル**（SKILL.md.tmpl のみ）。ヘルパースクリプトや npm パッケージは不要
- Claude Code の既存ツール（Grep, Bash, Glob, Read）だけで動作
- **Ctrl+F 相当の速度**を目指す。遅い Read tool での PDF 読み込みは使わない

## ファイル形式別の検索戦略

| 形式 | 手段 | 速度/ファイル | 仕組み |
|------|------|--------------|--------|
| テキスト系 (.md, .txt, .csv, .json, .yaml, コード) | Grep ツール (ripgrep) | <1ms | ネイティブ。最速パス |
| PDF | `pdftotext FILE - \| grep` | ~50-100ms | テキスト抽出可能な PDF のみ対象。スキャン画像 PDF はスキップ |
| DOCX | `unzip -p FILE word/document.xml \| sed \| grep` | ~100-300ms | OOXML は ZIP。XML タグ除去でテキスト抽出 |
| XLSX | `unzip -p FILE xl/sharedStrings.xml \| sed \| grep` | ~100-300ms | 共有文字列テーブルから抽出（計算値・数式は対象外） |
| PPTX | `unzip -p FILE ppt/slides/slide*.xml \| sed \| grep` | ~100-300ms | スライド XML から抽出 |
| 不明バイナリ | `strings FILE \| grep` | ~50ms | 最終手段。false positive あり |

## スキルのフロー

### Phase 1: インベントリ + ツールチェック

1回の Bash で対象フォルダのファイル分布とツール可用性を同時確認:

```bash
echo "=== File types ==="
find "$DIR" -type f -not -path '*/.git/*' | sed 's/.*\.//' | sort | uniq -c | sort -rn | head -20
echo "=== Tools ==="
command -v pdftotext >/dev/null && echo "pdftotext: YES" || echo "pdftotext: NO"
command -v unzip >/dev/null && echo "unzip: YES" || echo "unzip: NO"
```

- 500+ ファイルの場合はユーザーに絞り込みを提案

### Phase 2: テキストファイル検索

Grep ツール1回で完了。`output_mode: "content"`, `-C 2` でコンテキスト付き。

### Phase 3: バイナリ/Office 形式検索

全バイナリ形式を **1回の Bash 呼び出し**で並列処理（`xargs -P4`）:

```bash
TERM="検索語"; DIR="対象ディレクトリ"

# PDF
find "$DIR" -iname "*.pdf" -print0 | xargs -0 -P4 -I{} sh -c '
  text=$(pdftotext "$1" - 2>/dev/null) || exit 0
  echo "$text" | grep -in "$2" | head -5 | while read line; do
    echo "PDF|$1|$line"
  done
' _ {} "$TERM"

# DOCX
find "$DIR" -iname "*.docx" -print0 | xargs -0 -P4 -I{} sh -c '
  text=$(unzip -p "$1" word/document.xml 2>/dev/null | sed "s/<[^>]*>//g; s/&amp;/\&/g; s/&lt;/</g; s/&gt;/>/g") || exit 0
  echo "$text" | grep -in "$2" | head -5 | while read line; do
    echo "DOCX|$1|$line"
  done
' _ {} "$TERM"

# XLSX
find "$DIR" -iname "*.xlsx" -print0 | xargs -0 -P4 -I{} sh -c '
  text=$(unzip -p "$1" xl/sharedStrings.xml 2>/dev/null | sed "s/<[^>]*>//g; s/&amp;/\&/g") || exit 0
  echo "$text" | grep -in "$2" | head -5 | while read line; do
    echo "XLSX|$1|$line"
  done
' _ {} "$TERM"

# PPTX
find "$DIR" -iname "*.pptx" -print0 | xargs -0 -P4 -I{} sh -c '
  text=$(unzip -p "$1" ppt/slides/slide*.xml 2>/dev/null | sed "s/<[^>]*>//g; s/&amp;/\&/g") || exit 0
  echo "$text" | grep -in "$2" | head -5 | while read line; do
    echo "PPTX|$1|$line"
  done
' _ {} "$TERM"
```

### Phase 4: 結果表示

テーブル形式でまとめ表示:

| # | 形式 | ファイル | コンテキスト |
|---|------|----------|-------------|
| 1 | TXT | path/to/file.md:42 | ...前後の文字列で **マッチ** をハイライト... |
| 2 | PDF | path/to/report.pdf | ...抽出テキストの該当部分... |
| 3 | XLSX | path/to/data.xlsx | ...共有文字列から抽出... |

- 基本は全結果をまとめて表示（バッチモード）
- ユーザーが特定ファイルを深掘りしたい場合は Read で開いて詳細表示（対話モード）

## エッジケース

| ケース | 対応 |
|--------|------|
| `pdftotext` 未インストール | PDF スキップ + `brew install poppler` / `apt install poppler-utils` を案内 |
| パスワード保護ファイル | スキップ + 報告 |
| 50MB 超のファイル | スキップ + 報告 |
| スキャン画像のみの PDF | `pdftotext` が空文字を返す → 自動スキップ |
| XML エンティティ (`&amp;` 等) | sed でデコード（コマンドに組み込み済み） |

## 実装

### 変更対象

| ファイル | 操作 |
|----------|------|
| `grep-all/SKILL.md.tmpl` | 新規作成 |
| `SKILL.md.tmpl` (ルート) | ルーティングルール1行追加 |

### SKILL.md.tmpl フロントマター

```yaml
---
name: grep-all
preamble-tier: 2
version: 1.0.0
description: |
  Search for a string across all files in a folder, handling multiple formats
  (text, PDF, Excel, Word, PowerPoint) best-effort. Returns matches with ~100
  chars of surrounding context. Use when asked to "search all files",
  "grep across documents", "find in PDFs/Excel", or "search this folder". (gstack)
allowed-tools:
  - Bash
  - Read
  - Grep
  - Glob
  - AskUserQuestion
---
```

- 新しいリゾルバーや bin/ スクリプトは不要
- `bun run gen:skill-docs` で SKILL.md 自動生成

## 検証方法

1. `bun run gen:skill-docs` で SKILL.md 生成が成功すること
2. `bun test` で既存テストが通ること
3. 混在フォーマットのテストフォルダで手動テスト
