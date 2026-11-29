FROM node:22-bookworm-slim AS build
WORKDIR /app
# Build tools in case better-sqlite3 has to compile from source.
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ ca-certificates && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build && npm prune --omit=dev

FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 DATA_DIR=/data
COPY --from=build /app ./
EXPOSE 3000
CMD ["sh", "-c", "mkdir -p ${DATA_DIR:-/data} && exec node_modules/.bin/next start -H 0.0.0.0 -p ${PORT:-3000}"]
