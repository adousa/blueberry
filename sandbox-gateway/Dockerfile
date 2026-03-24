# Stage 1: Build TypeScript
FROM node:20-slim AS builder

WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm install
COPY tsconfig.json ./
COPY src/ ./src/
RUN npm run build

# Stage 2: Runtime
FROM node:20-slim

WORKDIR /app
COPY --from=builder /app/dist ./dist/
COPY --from=builder /app/package.json ./
COPY --from=builder /app/node_modules ./node_modules/

ENV PORT=8080
EXPOSE 8080

CMD ["node", "dist/server.js"]
