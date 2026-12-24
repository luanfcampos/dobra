FROM node:26.15.1-bookworm-slim@sha256:91800df00693b328158b9ed5ed77eb28d63afdba500fed37789eed57dc17e214
WORKDIR /app
COPY package.json pnpm-lock.yaml .npmrc ./
RUN npx --yes pnpm@9.15.2 install --prod --frozen-lockfile
COPY src ./src
COPY scripts ./scripts
COPY migrations ./migrations
USER node
CMD ["node", "--experimental-strip-types", "src/main.ts"]
