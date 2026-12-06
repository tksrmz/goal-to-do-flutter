# 環境構成（Firebase）

- 最終更新: 2026-12-06（4章を追加）

開発用と本番用で Firebase プロジェクトを分ける。各プロジェクトの現状と、本番用を作るときの手順をまとめる。コマンドの使い方は [README](../README.md) を参照。

## 1. プロジェクト一覧

| 環境 | プロジェクト ID | 状態 | `.firebaserc` のエイリアス | Flutter の設定ファイル |
|------|----------------|------|--------------------------|----------------------|
| 開発 | `goal-to-do-dev` | 作成済み | `dev`（`default` も同じ） | [lib/firebase_options_dev.dart](../lib/firebase_options_dev.dart) |
| 本番 | `goal-to-do-prod` | 未作成（公開時に作る） | - | - |

`lib/firebase_options_*.dart` の値は秘密情報ではない（Web アプリのバンドルにそのまま含まれる）ので、リポジトリにコミットする。

## 2. 開発用（goal-to-do-dev）の現状

| 項目 | 状態 | 設定の場所 |
|------|------|-----------|
| Web アプリ | 登録済み（`1:540815118968:web:e829311b321ef5f392d38d`） | FlutterFire CLI |
| Firestore | `(default)` データベースを `asia-northeast1`（東京）に作成済み | Firebase CLI |
| Firestore のセキュリティルール・インデックスの除外 | 設計書のルール（DES-001 5.2）とインデックスの除外をデプロイ済み（2026-11-08、`feat/mvp` の `e690fe6`）。未ログインの読み取りが拒否されることを確認済み | [firestore.rules](../firestore.rules)（`firebase deploy --only firestore`） |
| 認証プロバイダ | メールアドレス＋パスワードが有効 | [firebase.json](../firebase.json) の `auth`（`firebase deploy --only auth`） |
| ユーザーによるアカウント作成 | 無効（NFR-003）。`accounts:signUp` が `ADMIN_ONLY_OPERATION` で拒否されることを確認済み | コンソール（Authentication > Settings > User actions） |
| ログイン確認用のアカウント | 作成済み | コンソール（Authentication > Users） |
| Hosting | デプロイ済み（2026-12-06、`main` の `c247aeb`）。<https://goal-to-do-dev.web.app>。main へのマージで Firestore のルール・インデックスと合わせて自動デプロイする（4章） | `firebase deploy --only hosting`、[Deploy Dev](../.github/workflows/deploy-dev.yml) |
| プラン | Identity Platform へのアップグレードなし（`subtype: FIREBASE_AUTH`） | - |
| MCP サーバー（Claude から使う） | 未デプロイ。Blaze プランへの切り替えが必要（[DES-002](design/DES-002.md)） | [mcp_server/README.md](../mcp_server/README.md)（Cloud Run の `goal-to-do-mcp`） |

## 3. 本番用（goal-to-do-prod）を作るときの手順

開発用と同じ構成にする。コンソールでしか設定できない項目（★）があるので、漏れのないようにこの順で進める。

1. プロジェクトを作る: `firebase projects:create goal-to-do-prod`
2. Firestore を作る: Firestore API を有効にし、`firebase firestore:databases:create "(default)" --location asia-northeast1 --project goal-to-do-prod`
3. Web アプリを登録し、設定ファイルを作る: `flutterfire configure --project goal-to-do-prod --platforms web --out lib/firebase_options_prod.dart`
4. `.firebaserc` にエイリアス `prod` を追加する
5. 認証プロバイダとセキュリティルールを反映する: `firebase deploy --only auth,firestore --project prod`
6. ★ ユーザーによるアカウント作成を無効にする（Authentication > Settings > User actions の「Enable create (sign-up)」）
7. ★ 利用するアカウントを作る（Authentication > Users）
8. アプリをビルドしてデプロイする: `flutter build web` → `firebase deploy --only hosting --project prod`

### 本番用を作る前に決めること

| 事項 | 現時点の扱い |
|------|------------|
| ビルド時に開発用・本番用の設定ファイルを切り替える方法（`--dart-define` で選ぶなど） | 未決。現在の `lib/main.dart` は開発用の設定ファイルを直接読み込んでいる |
| 本番用のデプロイを誰がどう実行するか（手動 / CI） | 未決 |

## 4. 開発用への自動デプロイ（GitHub Actions）

main に変更が入ると、[Deploy Dev](../.github/workflows/deploy-dev.yml) が Flutter Web をビルドし、`firebase deploy --only hosting,firestore` で goal-to-do-dev へ出す。対象のファイル（`lib/`・`web/`・`pubspec.*`・`firebase.json`・`firestore.*`・`mise.toml` など）が変わったときだけ走る。Actions のタブから手動でも実行できる（main のみ）。

- 認証プロバイダ（`firebase deploy --only auth`）と MCP サーバー（Cloud Run）は対象外。これまでどおり手動で出す
- GCP へは Workload Identity Federation で認証する。サービスアカウントの鍵は作らない
- 使えるのは `tksrmz/goal-to-do-flutter` の `refs/heads/main` で動くワークフローだけ（プロバイダの属性条件で絞る）

### GCP 側の準備（初回だけ）

プロジェクトのオーナーが実行する。プロジェクト番号は `540815118968`。

```sh
PROJECT=goal-to-do-dev
PROJECT_NUMBER=540815118968
SA=github-deploy@$PROJECT.iam.gserviceaccount.com

# 1. 必要な API を有効にする
gcloud services enable iamcredentials.googleapis.com sts.googleapis.com --project "$PROJECT"

# 2. Workload Identity プールとプロバイダを作る
gcloud iam workload-identity-pools create github --location global \
  --display-name "GitHub Actions" --project "$PROJECT"
gcloud iam workload-identity-pools providers create-oidc goal-to-do-flutter --location global \
  --workload-identity-pool github --display-name "goal-to-do-flutter" \
  --issuer-uri "https://token.actions.githubusercontent.com" \
  --attribute-mapping "google.subject=assertion.sub,attribute.repository=assertion.repository,attribute.ref=assertion.ref" \
  --attribute-condition "assertion.repository_owner_id == '38581613' && assertion.repository == 'tksrmz/goal-to-do-flutter' && assertion.ref == 'refs/heads/main'" \
  --project "$PROJECT"

# 3. デプロイ用のサービスアカウントを作り、デプロイに要る役割だけを与える
gcloud iam service-accounts create github-deploy --display-name "GitHub Actions deploy" --project "$PROJECT"
for role in firebasehosting.admin firebaserules.admin datastore.indexAdmin firebase.viewer serviceusage.serviceUsageConsumer; do
  gcloud projects add-iam-policy-binding "$PROJECT" --member "serviceAccount:$SA" --role "roles/$role" --condition None
done

# 4. このリポジトリのワークフローだけが、サービスアカウントとして動けるようにする
gcloud iam service-accounts add-iam-policy-binding "$SA" --project "$PROJECT" \
  --role roles/iam.workloadIdentityUser \
  --member "principalSet://iam.googleapis.com/projects/$PROJECT_NUMBER/locations/global/workloadIdentityPools/github/attribute.repository/tksrmz/goal-to-do-flutter"
```

| 役割 | 使い道 |
|------|-------|
| `roles/firebasehosting.admin` | Hosting へのデプロイ |
| `roles/firebaserules.admin` | Firestore のセキュリティルールのデプロイ |
| `roles/datastore.indexAdmin` | Firestore のインデックス（`firestore.indexes.json`）のデプロイ |
| `roles/firebase.viewer` | Firebase CLI がプロジェクトの情報を読む |
| `roles/serviceusage.serviceUsageConsumer` | Firebase CLI が API の有効状態を確かめる |

プール・プロバイダ・サービスアカウントの名前は [deploy-dev.yml](../.github/workflows/deploy-dev.yml) の `env` に書いてある。変えるときは両方を合わせる。GitHub 側の設定（シークレットなど）は要らない。

