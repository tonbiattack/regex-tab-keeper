# Regex Tab Keeper 実装解説

## 目的

Regex Tab Keeper は、URL の正規表現でタブの残す・閉じるを決める Chrome 拡張機能です。3つのモード（保持・逆マッチ・重複URL整理）と、すべて／現在のウィンドウの対象範囲を持ちます。

タブを閉じる操作は元に戻せない場合があるため、画面の操作性だけに頼らず、バックグラウンド処理でも実行条件を検証しています。プレビュー時点の設定と対象タブ集合をフィンガープリントで記録し、実行時に一致しなければ削除しません。

## 構成

|ファイル|責務|
|---|---|
|`manifest.json`|Manifest V3、ポップアップ、サービスワーカー、`storage` と `tabs` の権限、キーボードショートカットを宣言します。|
|`icons/`|ツールバーと拡張機能管理画面で使うPNGアイコンを格納します。|
|`core.js`|ルールの検証・正規化、正規表現による照合、3モードのタブ分類、ルールセット、設定のインポート・エクスポート、タブ一覧・履歴の整形、フィンガープリントを担当します。|
|`background.js`|タブ取得、プレビュー生成、設定・タブ集合の照合後の削除、復元、履歴、タブ一覧、ショートカット起動を担当します。|
|`popup.js`|設定編集、保存、プレビュー表示、確認ダイアログ、正規表現テスター、設定ファイル連携、履歴、復元、エクスポートを担当します。|
|`tools/validate-config.js`|設定ファイルを検証する CLI です。|
|`schema/config.schema.json`|設定ファイルの JSON Schema です。|
|`test/`|Node.js の標準テストで、コア処理、バックグラウンド処理、マニフェストを検証します。|

`popup.html` は `core.js` を先に読み込むため、ポップアップとサービスワーカーは同じルール処理を共有できます。サービスワーカーでは `importScripts("core.js")` で同じファイルを読み込みます。

## 設定モデル

設定は `chrome.storage.local` に次のキーで保存します（`DEFAULT_SETTINGS`）。

|キー|既定値|意味|
|---|---|---|
|`enabled`|`true`|拡張機能全体の有効・無効|
|`mode`|`"keep-matching"`|`keep-matching` / `close-matching` / `dedupe-url`|
|`windowScope`|`"all"`|`all` / `current`|
|`protectPinned`|`true`|ピン留めタブを閉じない|
|`historyEnabled`|`true`|実行履歴を保存する|
|`historySaveTabUrls`|`false`|履歴に閉じたタブの URL を残す|
|`activeRuleSetId`|`"default-rule-set"`|使用中ルールセット|
|`rules`|`DEFAULT_SITE_RULES`（13件）|使用中ルールセットのルールのミラー|
|`ruleSets`|`[]`|名前付きルールセット（最大20件）。空なら既定ルールセットを生成|

ルールは `{ id, pattern, flags, enabled }` です。`core.js` の `validateRuleInput` は、空文字、500文字を超えるパターン、不正または重複したフラグ、JavaScript の `RegExp` としてコンパイルできない値を拒否します。保存済みの壊れたルールは通常読み込み時に除外します。一方、JSON インポートとファイル連携は `strict` モードで扱うため、不正なルールを含むファイル全体を拒否します。

`normalizeSettings` は `ruleSets` があれば使用中ルールセットのルールから `rules` ミラーを導出します。旧バージョン（ルールセット導入前）のストレージを読んだ場合は `rules` から既定ルールセットを生成し、初回読み込み時に保存し直します。

`applyDefaults` は保存値に `DEFAULT_SETTINGS` を補ってから正規化します。ストレージが空の初回起動でも `DEFAULT_SITE_RULES` の初期ルールが有効になります。保存値に `rules: []` が明示されている場合は、利用者が削除した結果として尊重し、既定値で上書きしません。ポップアップとサービスワーカーの両方がこの関数を使います。

ルール照合時は `matchesAnyRule` と `testUrlAgainstRules` が各正規表現の `lastIndex` をゼロに戻します。これにより、`g` または `y` フラグ付きの正規表現でも、前のタブの照合状態が次のタブに影響しません。

## タブ分類

`classifyTabs(tabs, rules, { mode, protectPinned })` が判定の中心です。

|モード|残すタブ|閉じるタブ|
|---|---|---|
|`keep-matching`|いずれかの有効ルールに一致|一致しない|
|`close-matching`|一致しない|一致する（ピン留めは除外）|
|`dedupe-url`|URLごとに1枚（ピン留め > アクティブ > インデックス順で代表を選ぶ）|完全一致する残り|

`dedupe-url` はクエリやフラグメントが違えば別 URL として扱います。`keep-matching` / `close-matching` で有効ルールが0件の場合、`classifyTabs` は `activeRuleCount: 0` を返し、呼び出し側（`background.js`）が削除を拒否します。

## プレビューから削除まで

1. ポップアップが `getPreview` メッセージを送ります（`mode` / `windowScope` / `windowId` を含む）。
2. サービスワーカーが設定を読み、`chrome.tabs.query({})` でアクセス可能なタブを取得します。`windowScope: "current"` の場合は取得後に `windowId` で絞り込みます。
3. `classifyTabs` が各タブを「残す」「閉じる」に分類し、判定理由（`matched` / `not-matching` / `duplicate` / `pinned` / `invalid-url` など）を付けます。あわせて `preview.tabsFingerprint` と `preview.settingsFingerprint` を返します。
4. 利用者が件数と URL を確認し、確認ダイアログで了承すると、ポップアップが `closeNonMatchingTabs` に `expectedSettingsFingerprint` と `expectedTabsFingerprint` を添えて送ります。
5. サービスワーカーはタブ一覧と設定を再取得し、フィンガープリントを比較します。設定が変わっていた、または対象タブ集合が増減していた場合は、削除せずにエラーを返します（`code: "stale-preview"`）。
6. 拡張機能が無効、または保持・逆マッチで有効ルールが0件なら削除を拒否します。
7. 最新の分類結果から数値のタブ ID だけを取り出し、`chrome.tabs.remove` に渡します。閉じたタブは復元用と履歴に記録します。

フィンガープリントは `fingerprintSettings` と `fingerprintValue` で作ります。設定は有効・無効、モード、対象範囲、ピン留め保護、使用中ルールを対象にし、タブ集合はタブ ID・URL・ピン留め・アクティブ・ウィンドウ ID を安定した文字列にしたものを使います。プレビュー後に無関係なタブが開閉されても、対象タブ集合が同じなら削除できます。

## 対象範囲

`windowScope: "current"` では、ポップアップが `chrome.windows.getCurrent` で取得したウィンドウ ID を送ります。バックグラウンドはそのウィンドウのタブだけを分類・削除します。`windowId` を取得できなかった場合は、安全側に倒して削除を拒否します（`code: "no-window"`）。

## 設定ファイル連携

- **エクスポート**: `createExportPayload` が version 2 の JSON を生成します。`settings` にはモード・対象範囲・ピン留め保護・履歴設定・ルールセット・使用中ルールを含みます。
- **インポート**: `parseImportedSettings` が version 1（旧形式）と version 2 を受け付けます。`settings` を省略したフラット形式も読みます。1MB 超、別形式、不正な正規表現、範囲外の値は拒否します。
- **ファイル連携**: ポップアップの「設定ファイルを選択」は File System Access API の `showOpenFilePicker` を使い、`FileSystemFileHandle` を IndexedDB に保存します。プレビュー時に `handle.getFile()` で内容を読み、前回適用したときのフィンガープリントと比較します。ファイルが変わっていれば `parseImportedSettings` を通して設定に反映します。反映した設定は `chrome.storage.local` にも保存するため、サービスワーカーは同じ設定を読みます。
- 画面での変更は、次にファイルが変更されるまで保持されます。ファイル → 拡張機能の一方向です。
- File System Access API が無い環境、または権限が拒否された場合は、従来の `<input type="file">` によるインポートにフォールバックします。

## 復元・履歴・タブ一覧

- **復元**: 閉じたタブの `{ url, title, pinned, windowId, index }` を最大200件、`lastClosedBatch` キーに保存します。`restoreLastClosedTabs` は元のウィンドウが存在すればそこへ、無ければ現在のウィンドウへ `chrome.tabs.create` で開き直します。
- **履歴**: 実行結果を最大50件、`history` キーに保存します。`historyEnabled` が false のときは記録しません。`historySaveTabUrls` が true のときだけ閉じたタブの URL を含めます。
- **タブ一覧**: `buildTabListExport` が対象範囲・項目・URL 変換（クエリとフラグメントの除去、ドメインのみ）を適用した version 1 の JSON を生成します。

## キーボードショートカット

`manifest.json` の `commands` に `open-preview`（`Ctrl+Shift+K` / `Command+Shift+K`）を定義しています。`chrome.commands.onCommand` で `open-preview` を受けると、`chrome.action.openPopup()` を試し、使えない環境では `chrome.tabs.create({ url: "popup.html" })` でポップアップをタブとして開きます。

## URL の扱い

通常は Chrome の `tab.url` を使います。読み込み中などで URL がまだ確定していない場合は `tab.pendingUrl` を代わりに使います。どちらも取得できないタブは `invalid-url` として扱い、保持モードでは閉じる候補、逆マッチでは残す側になります。

拡張機能からアクセスできるタブだけが対象です。シークレットモードのタブは、Chrome 側でこの拡張機能のシークレットモード実行を許可している場合にのみ、Chrome の権限モデルに従って扱われます。

## テストと継続的インテグレーション

依存パッケージを使わず、Node.js 20 以上で次を実行します。

```bash
npm ci
npm run check
```

`npm run check` は `core.js`、`background.js`、`popup.js`、`tools/validate-config.js` の構文検査と `node --test` を実行します。テストは 26 件で、次を確認します。

- コア: 正規表現の検証、ルール正規化、3モードの分類、ピン留め保護、ルールセット操作、v1/v2 の設定移行、タブ一覧の項目・変換、履歴の整形、`validateConfigPayload` のエラー／警告。
- バックグラウンド: 全ウィンドウのプレビュー、`current` 範囲の絞り込み、ウィンドウ ID 不明時の拒否、有効ルール0件での拒否、設定・タブ集合フィンガープリント不一致時の拒否、重複整理、復元（元ウィンドウ消失時のフォールバックを含む）、履歴の記録・消去、タブ一覧の範囲・項目。
- マニフェスト: Manifest V3 として読み込めること、アイコンの実寸。

設定ファイルの CLI 検証は次で実行できます。

```bash
npm run validate-config -- config.example.json
```

### `npm run check` を使わずに実行する

テストだけを実行する場合は、プロジェクトのルートディレクトリで次を実行します。`node --test` は Node.js 組み込みのテストランナーを直接起動するため、npm のスクリプトを経由しません。

```bash
node --test
```

特定のテストファイルだけを実行する場合は、ファイルを指定します。

```bash
node --test test/core.test.js
node --test test/background.test.js
node --test test/manifest.test.js
```

構文検査も個別に行う場合は、`node --check` を使います。これはテストを実行せず、JavaScript の構文だけを検査します。

```bash
node --check core.js
node --check background.js
node --check popup.js
node --check tools/validate-config.js
```

### テストで使用しているライブラリの判別方法

このプロジェクトのテストは、外部のテストライブラリを使わず、Node.js 標準の次の機能で書かれています。

|機能|用途|確認方法|
|---|---|---|
|`node:test`|テストケースの登録と実行|`test/*.test.js` の `require("node:test")` を確認します。|
|`node:assert/strict`|期待結果の検証|`test/*.test.js` の `require("node:assert/strict")` を確認します。|
|Node.js の標準モジュール|ファイル操作、パス操作、モック用の処理|`require("node:fs")`、`require("node:path")` などを確認します。|

使用ライブラリを判別するときは、次の順番で確認します。

1. `package.json` の `dependencies`、`devDependencies`、`scripts` を確認します。このプロジェクトでは依存関係がなく、`test` スクリプトが `node --test` を実行します。
2. テストファイルの `require` または `import` を確認します。`node:test` と `node:assert/strict` は、パッケージ名ではなく Node.js の組み込みモジュールを示します。
3. `describe`、`it`、`expect` などの API がどのモジュールから提供されているかを確認します。このプロジェクトでは `test()` は `node:test` から、検証は `node:assert/strict` から提供されています。
4. 実際の実行方法を確認します。`node --test` を直接使っている場合は、Jest や Mocha などの外部テストランナーは使用していません。

GitHub Actions は pull request と `main` への push で同じ検証を実行します。
