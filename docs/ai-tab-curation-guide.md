# AI でタブを整理するためのガイド

このページは、ChatGPT / Claude / Gemini などの AI アシスタントに「今開いているタブを整理したい」と伝え、**Regex Tab Keeper 用の設定ファイル（config.json）を作ってもらう**ための手順です。設定ファイルは拡張機能の画面から読み込めます。JSON を手で書く必要はありません。

> 前提: 拡張機能のバージョン 2.0 以降。設定ファイルの形式は `docs/config.schema.json` で定義しています。

## 全体の流れ

1. AI にタブの一覧を渡す
2. AI が「残す URL の正規表現」を config.json として返す
3. 拡張機能の画面で「設定ファイル連携」から config.json を選ぶ
4. 差分（何が変わるか）を確認して適用する
5. プレビューで対象タブを確認してから実行する

## 1. AI に渡すもの

AI には次の 2 つを渡します。

- **タブの一覧**（タイトルと URL）
- **残したいタブの条件**（例:「仕事で使うタブだけ残す」「調査中のタブを残す」）

タブの一覧は、拡張機能の「対象タブを確認」にある **「タブ一覧をコピー」** で取得できます。コピーされる形式は次のとおりです。

```text
# Regex Tab Keeper tab list (2026-11-01T09:00:00.000Z)
# 6 tabs
https://mail.google.com/mail/u/0/	受信トレイ
https://github.com/	GitHub
https://developer.mozilla.org/	MDN Web Docs
https://news.ycombinator.com/	Hacker News
https://example.com/	Example Domain
https://example.com/	Example Domain
```

1 行が 1 タブで、`URL<TAB>タイトル` の順です。先頭の `#` 行はメタ情報です。このテキストをそのまま AI に貼り付けてください。

## 2. AI への依頼文（コピー用）

次のプロンプトをそのまま使えます。タブ一覧は `---` の位置に貼り付けます。

```text
あなたはブラウザのタブ整理を手伝うアシスタントです。
次のタブ一覧から「残すタブ」を決め、Regex Tab Keeper 用の設定ファイルを JSON で出力してください。

条件:
- 残したいタブ: 仕事で使っているタブ（メール、カレンダー、GitHub、社内ドキュメント）
- 閉じてよいタブ: 調査で開いた記事、SNS、ニュース
- 判定は URL の正規表現で行う（タブのタイトルは使わない）
- 正規表現は JavaScript の RegExp として有効であること
- ホスト名の . は \. とエスケープする
- 各ルールは URL の先頭に一致させる（^ で始める）
- 出力は次のスキーマに従い、JSON だけを出力する（説明文は付けない）
- 設定に含めない項目は書かない（既定値が使われる）

スキーマ:
{
  "format": "regex-tab-keeper",
  "version": 2,
  "settings": {
    "enabled": true,
    "mode": "keep-matching" | "close-matching" | "dedupe-url",
    "windowScope": "all" | "current",
    "protectPinned": true,
    "ruleSets": [
      { "id": "短い英数字のID", "name": "ルールセット名", "rules": [
        { "pattern": "^https://example\\.com/", "flags": "", "enabled": true }
      ] }
    ],
    "activeRuleSetId": "使うルールセットの id"
  }
}

タブ一覧:
---
（ここに「タブ一覧をコピー」で取得したテキストを貼る）
```

AI はたとえば次のような JSON を返します。

```json
{
  "format": "regex-tab-keeper",
  "version": 2,
  "settings": {
    "enabled": true,
    "mode": "keep-matching",
    "windowScope": "all",
    "protectPinned": true,
    "ruleSets": [
      {
        "id": "work",
        "name": "仕事",
        "rules": [
          { "pattern": "^https://(mail|calendar|docs)\\.google\\.com/", "flags": "", "enabled": true },
          { "pattern": "^https://github\\.com/", "flags": "", "enabled": true }
        ]
      },
      {
        "id": "research",
        "name": "調べもの",
        "rules": [
          { "pattern": "^https://(developer\\.mozilla\\.org|stackoverflow\\.com)/", "flags": "", "enabled": true }
        ]
      }
    ],
    "activeRuleSetId": "work"
  }
}
```

## 3. 設定ファイルを読み込む

1. 拡張機能の画面を開く（ツールバーのアイコン、または「タブで開く」）
2. 「設定ファイル連携」を開く
3. **「設定ファイルを選ぶ」** を押して、AI が返した JSON を `config.json` として保存したファイルを選ぶ
4. **差分が表示される**ので、内容を確認する
   - 例: `ルールセット「仕事」: 追加 1 件 / 削除 0 件 / 変更 0 件`
5. 問題なければ **「変更内容を適用」** を押す

差分には追加・削除・変更されたルールと、実行モードや保護設定の変更が表示されます。適用前に必ず確認してください。

`config.json` の作り方は、メモ帳などのテキストエディタに JSON を貼り付けて、ファイル名を `config.json`、文字コードを UTF-8 にして保存するだけです。

## 4. 実行前にプレビューで確認する

「対象タブを確認」の **「再読み込み」** を押すと、次の件数が表示されます。

- 対象ウィンドウ数とタブ数
- **残すタブ** と **閉じるタブ** の件数
- 有効なルール数

「閉じるタブ」を開くと、閉じる予定のタブが 1 件ずつ表示されます。問題がなければ **「一致しないタブを閉じる」** を押します。

## 安全のための注意

AI が生成した正規表現は、必ず次の点を確認してください。

- **危険な正規表現**（`(a+)+$` のような過剰なバックトラッキングを起こすもの）は、自動的に実行を止めます。画面に「安全のため実行できません」と表示された場合は、ルールを見直してください。
- **`.*` だけのルール**や `^` の付いていないルールは、意図しないタブまで一致することがあります。URL の先頭に `^https://...` の形で書くのが安全です。
- **ピン留めタブ**は既定で保護されます。設定で解除しない限り閉じられません。
- 実行前に必ずプレビューで「閉じるタブ」を確認してください。
- 閉じたタブは Chrome の履歴（Ctrl+Shift+T）から戻せます。

## 設定ファイルの項目

| 項目 | 意味 | 既定値 |
| --- | --- | --- |
| `enabled` | 拡張機能を有効にするか | `true` |
| `mode` | `keep-matching`（一致するタブを残す）/ `close-matching`（一致するタブを閉じる）/ `dedupe-url`（同じ URL を 1 つにまとめる） | `keep-matching` |
| `windowScope` | `all`（すべてのウィンドウ）/ `current`（現在のウィンドウのみ） | `all` |
| `protectPinned` | ピン留めタブを保護するか | `true` |
| `ruleSets` | ルールセットの配列（`id` / `name` / `rules`） | 空 |
| `activeRuleSetId` | 実行に使うルールセットの `id` | 最初のルールセット |
| `rules` | 旧形式との互換用。アクティブなルールセットのルールを反映 | 空 |

`rules` を直接書く必要はありません。`ruleSets` の `activeRuleSetId` に指定したルールセットが使われます。

## うまくいかないとき

- **「設定ファイルの形式を確認できませんでした」**: JSON として壊れているか、`format` / `version` が違います。AI に「JSON だけを出力して」と再度依頼してください。
- **ルールが 0 件になる**: `ruleSets` の代わりに `rules` だけを書いていないか確認してください。`activeRuleSetId` が `ruleSets` の `id` と一致している必要があります。
- **タブが閉じられない**: ルールの `enabled` が `true` か、`mode` が `keep-matching` か確認してください。ピン留めタブは保護されています。
- **意図したタブまで閉じられる**: プレビューの「閉じるタブ」を確認し、ルールを `^https://` で絞り込んでください。

## 関連ファイル

- [config.json の例](config.example.json)
- [設定ファイルのスキーマ](config.schema.json)
- [設定ファイルを使う AI スキル](../skills/regex-tab-keeper-config/SKILL.md)
