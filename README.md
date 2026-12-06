# Goal to Do (Flutter)

目的・目標・タスクを紐付けて管理する Web アプリ。要件は [docs/spec/REQ-001.md](docs/spec/REQ-001.md) を参照。

## 開発環境

Flutter・Firebase CLI・Java（Firestore Emulator 用）・Node（セキュリティルールのテスト用）のバージョンは [mise](https://mise.jdx.dev/) で管理し、[mise.toml](mise.toml) で固定している。

```sh
mise trust     # 初回のみ
mise install
flutter --version
firebase --version
```

FlutterFire CLI は mise で管理できないため、Dart のグローバルパッケージとして入れる。

```sh
dart pub global activate flutterfire_cli
```

## Firebase

開発用（`goal-to-do-dev`）と本番用（未作成）のプロジェクトの構成・現状・今後の手順は [docs/environments.md](docs/environments.md) を参照。

設定ファイルの再生成:

```sh
flutterfire configure --project goal-to-do-dev --platforms web --out lib/firebase_options_dev.dart
```

### ローカル開発（Emulator Suite）

```sh
firebase emulators:start                                          # Auth / Firestore / Hosting / UI(http://127.0.0.1:4000)
flutter run -d edge --dart-define=USE_FIREBASE_EMULATOR=true      # Emulator に接続して起動
```

Emulator の Auth は起動のたびに空になる。ログインに使うユーザーは Emulator UI（Authentication タブの「Add user」）で作る。

### セキュリティルールのテスト

[rules_test/](rules_test/) に、Firestore Emulator 上で動かすセキュリティルールのテストがある。

```sh
npm --prefix rules_test ci   # 初回のみ
firebase emulators:exec --only firestore --project demo-goal-to-do "mise exec -- npm --prefix rules_test test"
```

- Firebase CLI（mise で入れたスタンドアロン版）は、`emulators:exec` の中で自前の古い Node を PATH の先頭に置く。テストは Node 24 以上が要るので、`mise exec --` を付けて mise の Node で実行する
- プロジェクト ID を `demo-` で始めると、Emulator だけを使い、実際のプロジェクトには接続しない

### デプロイ

```sh
firebase deploy --only auth,firestore --project dev   # 認証プロバイダとセキュリティルール
flutter build web && firebase deploy --only hosting --project dev
```

- スタンドアロン版の Firebase CLI は、展開したモジュールを `~/.cache/firebase/tools` に置き、バージョンをまたいで共有する。別のバージョンの CLI（他のプロジェクトの `firebase mcp` など）が動いていると展開し直せず、`firebase-tools setup failed.` になる。その場合は、同じバージョンの npm 版を mise の Node で使う（`mise exec -- npx firebase-tools@<mise.toml のバージョン> deploy ...`）

## Claude から使う（MCP サーバー）

Claude との会話から目的・目標・タスクを読み書きするための MCP サーバーを [mcp_server/](mcp_server/) に置いている。開発・デプロイ・Claude への登録の手順は [mcp_server/README.md](mcp_server/README.md)、設計は [DES-002](docs/design/DES-002.md) を参照。

## よく使うコマンド

```sh
flutter pub get                # 依存関係の取得
flutter run -d edge            # Edge で起動（動作検証は Edge で行う）
flutter run -d web-server      # ブラウザを起動せずに開発サーバーだけ立てる
dart run build_runner build    # freezed・Riverpod のコード生成（生成物はコミットしないので、取得後に必ず実行する）
dart run build_runner watch    # 変更を監視して生成し続ける
dart analyze                   # 静的解析（riverpod_lint を含む）
dart format .                  # フォーマット
flutter test                   # テスト
flutter build web              # リリースビルド（出力先: build/web）
```

## CI（GitHub Actions）

main への PR で、変更したファイルに応じて次のワークフローが走る（どれも手動実行もできる）。ツールのバージョンは [jdx/mise-action](https://github.com/jdx/mise-action) で [mise.toml](mise.toml) から入れる。

| ワークフロー | 対象の変更 | 内容 |
|------------|-----------|------|
| [PR CI](.github/workflows/pr-ci.yml) | `lib/`・`test/`・`web/`・`pubspec.*`・`analysis_options.yaml`・`mise.toml` | `pubspec.lock` が mise.toml の Flutter で作ったものと一致するかの確認、`dart format` の確認、コード生成、`dart analyze`、`flutter test`、`flutter build web` |
| [Firestore Rules Test](.github/workflows/rules-test.yml) | `firestore.rules`・`firebase.json`・`rules_test/`・`mise.toml` | Firestore Emulator 上でセキュリティルールのテスト |
| [MCP Server](.github/workflows/mcp-server.yml) | `mcp_server/`・`firestore.rules`・`firebase.json`・`mise.toml` | MCP サーバーの型チェック、単体テスト、Emulator での結合テスト、コンテナのビルド |

main へのマージ（push）では [Deploy Dev](.github/workflows/deploy-dev.yml) が、アプリ・Firestore のルール・インデックスを開発用の goal-to-do-dev へデプロイする。GCP 側の準備は [docs/environments.md](docs/environments.md) の4章を参照。

依存の更新は Dependabot が PR を出す（[.github/dependabot.yml](.github/dependabot.yml)。GitHub Actions と pub は毎週月曜、rules_test と mcp_server の npm は毎週火曜）。Dependabot は最新の Flutter で `pubspec.lock` を作るので、mise.toml の Flutter が古いと PR CI の `pubspec.lock` の確認で失敗する。その場合は mise.toml の Flutter を上げる。

## ライセンス

Copyright (c) 2026 tksrmz. All rights reserved.

このリポジトリは閲覧のために公開している。オープンソースではなく、利用・複製・改変・再配布は許可していない。詳しくは [LICENSE](LICENSE) を参照。
