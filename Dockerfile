# Bun installs the dependencies, Node runs the app
FROM oven/bun:1.5.0-alpine AS bun

FROM node:26.15.1-alpine AS base
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
WORKDIR /app

# Local development, used by docker-compose.yml
FROM base AS development
RUN apk update && apk upgrade && \
    apk add --no-cache bash git openssh
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile
COPY . .
EXPOSE 3003
CMD ["bun", "run", "dev"]

FROM base AS build
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --ignore-scripts
COPY . .
RUN bun run build

FROM base AS dependencies
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production --ignore-scripts

# Production, the last stage: the one DigitalOcean builds
FROM node:26.15.1-alpine
ENV NODE_ENV=production PORT=8080
WORKDIR /app
COPY --from=dependencies /app/node_modules node_modules
COPY --from=build /app/build build
USER node
EXPOSE 8080
CMD ["node", "build/src/index.js"]
