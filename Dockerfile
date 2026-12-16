FROM oven/bun:1.4.5
WORKDIR /app
COPY package.json bun.lock ./
COPY packages ./packages
COPY apps ./apps
COPY tsconfig.json ./
RUN bun install --frozen-lockfile
COPY bench ./bench
COPY test ./test
WORKDIR /app/apps/server
CMD ["bun","--preload","./src/otel.ts","./src/index.ts"]
