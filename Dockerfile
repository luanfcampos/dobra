FROM node:22.12.0-bookworm-slim@sha256:35531c52ce27b6575d69755c73e65d4468dba93a25644eed56dc12879cae9213
WORKDIR /app
COPY package.json pnpm-lock.yaml .npmrc ./
RUN npx --yes pnpm@9.15.2 install --prod --frozen-lockfile
COPY src ./src
COPY scripts ./scripts
COPY migrations ./migrations
USER node
CMD ["node", "--experimental-strip-types", "src/main.ts"]
