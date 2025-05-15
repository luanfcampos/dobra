FROM node:22.24.0-bookworm-slim@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e AS builder
WORKDIR /app
COPY package.json pnpm-lock.yaml .npmrc ./
COPY web ./web
RUN npx --yes pnpm@9.15.2 install --frozen-lockfile
RUN npx --yes pnpm@9.15.2 build

FROM node:22.24.0-bookworm-slim@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e
WORKDIR /app
COPY package.json pnpm-lock.yaml .npmrc ./
RUN npx --yes pnpm@9.15.2 install --prod --frozen-lockfile
COPY src ./src
COPY scripts ./scripts
COPY migrations ./migrations
COPY --from=builder /app/web/dist ./web/dist
USER node
CMD ["node", "--experimental-strip-types", "src/main.ts"]