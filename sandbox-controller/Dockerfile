# Controller image for K8s mode — Node.js only, no Python needed
FROM node:20-slim AS builder

WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm install
COPY tsconfig.json ./
COPY src/ ./src/
RUN npm run build

FROM node:20-slim

WORKDIR /app
COPY --from=builder /app/dist ./dist/
COPY --from=builder /app/package.json ./
COPY --from=builder /app/node_modules ./node_modules/

ENV PORT=8080
ENV EXECUTION_MODE=k8s

EXPOSE 8080

CMD ["node", "dist/server.js"]
