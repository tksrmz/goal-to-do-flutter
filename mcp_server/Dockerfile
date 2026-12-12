# Cloud Run 用のコンテナ（DES-002 7章）。Node のバージョンは mise.toml の node と合わせる。
# Node は TypeScript の型を取り除いてそのまま実行するので、ビルドの手順はない。
FROM node:26.15.0-slim

ENV NODE_ENV=production
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY src ./src

USER node
CMD ["node", "src/main.ts"]
