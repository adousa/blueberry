# Stage 1: Build the TypeScript service
FROM node:20-slim AS builder

WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm install
COPY tsconfig.json ./
COPY src/ ./src/
RUN npm run build

# Stage 2: Runtime image
FROM ubuntu:24.04

# Install system dependencies
RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 \
    python3-venv \
    python3-pip \
    curl \
    ca-certificates \
    && rm -rf /var/lib/apt/lists/*

# Install Node.js 20
RUN curl -fsSL https://deb.nodesource.com/setup_20.x | bash - \
    && apt-get install -y --no-install-recommends nodejs \
    && rm -rf /var/lib/apt/lists/*

# Create Python venv with data science packages
RUN python3 -m venv /opt/venv \
    && /opt/venv/bin/pip install --no-cache-dir \
    pandas numpy scipy openpyxl xlrd requests

# Create non-root user
RUN useradd -m -u 1001 -s /bin/bash worker

# Create workspace directory
RUN mkdir -p /workspace && chown worker:worker /workspace

# Copy built service
WORKDIR /app
COPY --from=builder /app/dist ./dist/
COPY --from=builder /app/package.json ./
COPY --from=builder /app/node_modules ./node_modules/

ENV PORT=8080
ENV VENV_PATH=/opt/venv
ENV WORKSPACE_DIR=/workspace

USER worker
EXPOSE 8080

CMD ["node", "dist/server.js"]
