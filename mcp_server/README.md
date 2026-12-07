# Goal to Do MCP サーバー

Claude（claude.ai の Web・スマホ・デスクトップ・プロジェクト）から Goal to Do の目的・目標・タスクを読み書きするための、リモート MCP サーバー。設計は [DES-002](../docs/design/DES-002.md) を参照。

- Cloud Run（`goal-to-do-dev`）で動かし、claude.ai のカスタムコネクタとして登録する
- Claude からは API キー（`X-API-Key: <キー>` ヘッダー）で呼ぶ。`Authorization` ヘッダーは使えない（Cloud Run の前段が Google のトークンとして検証し、コンテナに届く前に 401 を返すため）
- サーバーはカスタムトークンで利用者としてログインし、セキュリティルールが効く形で Firestore を読み書きする
- 操作ルールは `lib/domain/` の移植（`src/domain/`）。ルールを変えるときは両方を変える

## 開発

Node は TypeScript の型を取り除いてそのまま実行するので、ビルドの手順はない（`tsc` は型チェックだけに使う）。

```sh
npm --prefix mcp_server ci              # 初回のみ
npm --prefix mcp_server run typecheck   # 型チェック
npm --prefix mcp_server test            # 単体テスト（操作ルールとツール）
firebase emulators:exec --only auth,firestore --project demo-goal-to-do "mise exec -- npm --prefix mcp_server run test:emulator"   # Emulator での結合テスト
```

結合テストは、Auth Emulator と Firestore Emulator（`firestore.rules` を読み込む）に対してツールを呼び、ルールに拒否されずに読み書きできることを確かめる。`mise exec --` を付ける理由は、ルールのテストと同じ（[README](../README.md) の「セキュリティルールのテスト」を参照）。

## 環境変数

| 名前 | 内容 |
|------|------|
| `API_KEY` | Claude が送る API キー。43文字以上。Secret Manager から渡す |
| `API_KEY_<名前>` | 追加の API キー（任意、例: `API_KEY_PHONE`）。`API_KEY` と同じ条件。`API_KEY` とどれか1つに一致すれば通す。名前は英大文字・数字・`_` |
| `FIREBASE_UID` | データを読み書きする利用者の UID（Firebase コンソールの Authentication > Users の「ユーザー UID」） |
| `FIREBASE_PROJECT_ID` | `goal-to-do-dev` |
| `FIREBASE_WEB_API_KEY` | Web アプリの API キー（[lib/firebase_options_dev.dart](../lib/firebase_options_dev.dart) の `apiKey`。秘密ではない） |
| `TIME_ZONE` | 「今日」を決めるタイムゾーン。既定は `Asia/Tokyo` |
| `PORT` | 待ち受けるポート。Cloud Run が設定する。既定は `8080` |

## 初回の準備（開発用プロジェクト）

1〜2 はコンソールで、3 以降はシェル（Git Bash など）で行う。Windows では gcloud の前に `export CLOUDSDK_PYTHON="$(mise where python)/python.exe"` を実行しておく（[CLAUDE.md](../CLAUDE.md) を参照）。

1. **Blaze プランに切り替える**: Firebase コンソール > 左下の「アップグレード」から、`goal-to-do-dev` を Blaze にする
2. **予算アラートを設定する**: Google Cloud コンソール > お支払い > 予算とアラートで、`goal-to-do-dev` に月100円などの少額の予算を作る（アラートが届くだけで、課金は止まらない）
3. **変数を決める**（以降のコマンドで使う）

   ```sh
   PROJECT=goal-to-do-dev
   REGION=asia-northeast1
   SA=goal-to-do-mcp@${PROJECT}.iam.gserviceaccount.com
   ```

4. **API を有効にする**

   ```sh
   gcloud services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com \
     secretmanager.googleapis.com iamcredentials.googleapis.com --project "$PROJECT"
   ```

5. **サービスアカウントを作る**: 自分自身のトークン作成者（カスタムトークンの署名用）だけを与える。Firestore の権限は与えない

   ```sh
   gcloud iam service-accounts create goal-to-do-mcp --display-name "Goal to Do MCP server" --project "$PROJECT"
   gcloud iam service-accounts add-iam-policy-binding "$SA" \
     --member "serviceAccount:$SA" --role roles/iam.serviceAccountTokenCreator --project "$PROJECT"
   ```

6. **API キーを作り、Secret Manager に入れる**: キーはファイルに書き出し、コネクタに登録したら消す

   ```sh
   mise exec -- node -e "process.stdout.write(require('crypto').randomBytes(32).toString('base64url'))" > mcp-api-key.txt
   gcloud secrets create goal-to-do-mcp-api-key --data-file mcp-api-key.txt --project "$PROJECT"
   gcloud secrets add-iam-policy-binding goal-to-do-mcp-api-key \
     --member "serviceAccount:$SA" --role roles/secretmanager.secretAccessor --project "$PROJECT"
   ```

## デプロイ

`<UID>` は利用者の UID、`<WEB_API_KEY>` は `lib/firebase_options_dev.dart` の `apiKey` に置き換える。`--source` で `mcp_server/` を Cloud Build に送り、[Dockerfile](Dockerfile) からコンテナを作る。

```sh
gcloud run deploy goal-to-do-mcp --source mcp_server --region "$REGION" --project "$PROJECT" \
  --service-account "$SA" --allow-unauthenticated \
  --min-instances 0 --max-instances 1 \
  --set-env-vars "FIREBASE_PROJECT_ID=$PROJECT,FIREBASE_WEB_API_KEY=<WEB_API_KEY>,FIREBASE_UID=<UID>,TIME_ZONE=Asia/Tokyo" \
  --set-secrets "API_KEY=goal-to-do-mcp-api-key:latest"
```

- 初回は Artifact Registry のリポジトリ（`cloud-run-source-deploy`）を作るか聞かれるので、`Y` で答える
- `--allow-unauthenticated` は、claude.ai から呼べるようにするため。API キーがなければサーバーが `401` を返す
- 終わると URL（`https://goal-to-do-mcp-….run.app`）が表示される。キーなしで呼んで `401`（本文が `{"error":"invalid_api_key"}`）になれば動いている: `curl -i -X POST <URL>/mcp`
- 2回目以降は、環境変数とシークレットを指定しなくてよい（前回の値が残る）。`--set-secrets` を付けると、追加したキー（`API_KEY_<名前>`）が外れるので付けない

  ```sh
  gcloud run deploy goal-to-do-mcp --source mcp_server --region "$REGION" --project "$PROJECT"
  ```

## Claude への登録

1. claude.ai の「設定 > コネクタ」で「カスタムコネクタを追加」を選ぶ
2. 名前に `Goal to Do`、URL に `<デプロイで表示された URL>/mcp` を入れる
3. 認証（サインイン）の方法で **API キー** を選び、`mcp-api-key.txt` の中身を貼り、送り方（ヘッダー名）を `x-api-key` にする。API キーの選択肢がなければ「詳細設定」の「リクエストヘッダー」に、名前 `x-api-key`、値にキーをそのまま入れて追加する。`authorization` は選ばない（Cloud Run の前段で 401 になる）
4. 追加したら `mcp-api-key.txt` を消す（キーは Secret Manager と claude.ai に残る）
5. 会話で「今日のタスクを見せて」などと頼み、ツールが呼ばれることを確かめる。スマホのアプリとプロジェクトにも、同じアカウントで追加したコネクタが出る

参考: [カスタムコネクタの追加（Claude）](https://claude.com/docs/connectors/custom/add-unlisted)

## キーを取り替える

```sh
mise exec -- node -e "process.stdout.write(require('crypto').randomBytes(32).toString('base64url'))" > mcp-api-key.txt
gcloud secrets versions add goal-to-do-mcp-api-key --data-file mcp-api-key.txt --project "$PROJECT"
gcloud run services update goal-to-do-mcp --region "$REGION" --project "$PROJECT" \
  --update-secrets "API_KEY=goal-to-do-mcp-api-key:latest"
```

そのあと claude.ai のコネクタのキーを貼り替え、`mcp-api-key.txt` を消す。追加したキーを取り替えるときは、シークレットの名前と環境変数の名前をそのキーのものにする。

## キーを追加する

今のキーを残したまま、別の用途（別のアカウントのコネクタ、手元からの動作確認など）のキーを発行する。用途ごとにシークレットと環境変数（`API_KEY_<名前>`）を分けるので、あとで1本だけ取り替えたり無効にしたりできる。`<name>` と `<NAME>` は用途を表す名前（例: `phone` と `PHONE`）に置き換える。

```sh
mise exec -- node -e "process.stdout.write(require('crypto').randomBytes(32).toString('base64url'))" > mcp-api-key.txt
gcloud secrets create goal-to-do-mcp-api-key-<name> --data-file mcp-api-key.txt --project "$PROJECT"
gcloud secrets add-iam-policy-binding goal-to-do-mcp-api-key-<name> \
  --member "serviceAccount:$SA" --role roles/secretmanager.secretAccessor --project "$PROJECT"
gcloud run services update goal-to-do-mcp --region "$REGION" --project "$PROJECT" \
  --update-secrets "API_KEY_<NAME>=goal-to-do-mcp-api-key-<name>:latest"
```

そのあとキーを使う側（コネクタなど）に登録し、`mcp-api-key.txt` を消す。

## キーを無効にする

追加したキーを無効にするときは、環境変数を外してからシークレットを消す。`API_KEY` は外せない（キーが1つもないとサーバーが起動しない）ので、取り替える。

```sh
gcloud run services update goal-to-do-mcp --region "$REGION" --project "$PROJECT" \
  --remove-secrets "API_KEY_<NAME>"
gcloud secrets delete goal-to-do-mcp-api-key-<name> --project "$PROJECT"
```
