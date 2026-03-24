import Fastify from "fastify";
import { Router } from "./router.js";
import { proxyRequest } from "./proxy.js";
import { startHealthCheckLoop } from "./health.js";

const PORT = parseInt(process.env.PORT || "8080", 10);
const HOST = process.env.HOST || "0.0.0.0";
const BACKENDS = (process.env.BACKENDS || "http://localhost:8081")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);
const HEALTH_CHECK_INTERVAL_MS = parseInt(
  process.env.HEALTH_CHECK_INTERVAL_MS || "10000",
  10,
);

const router = new Router(BACKENDS);
const app = Fastify({ logger: true });

// Don't parse request bodies — capture them as raw Buffers for proxying
app.removeAllContentTypeParsers();
app.addContentTypeParser("*", function (_request, payload, done) {
  const chunks: Buffer[] = [];
  payload.on("data", (chunk: Buffer) => chunks.push(chunk));
  payload.on("end", () => done(null, Buffer.concat(chunks)));
  payload.on("error", done);
});

// --- Health ---

app.get("/health", async () => {
  return {
    status: "ok",
    backends: router.getBackends(),
    totalSessions: router.getTotalSessions(),
  };
});

// --- Create session (routed to least-loaded backend) ---

app.post("/sessions", async (request, reply) => {
  let backend;
  try {
    backend = router.selectBackend();
  } catch {
    reply.code(503);
    return { error: "No healthy backends available" };
  }

  try {
    const res = await fetch(`${backend.url}/sessions`, {
      method: "POST",
    });

    if (!res.ok) {
      const text = await res.text();
      reply.code(res.status);
      return { error: text };
    }

    const data = (await res.json()) as { sessionId: string };
    router.assignSession(data.sessionId, backend.url);
    app.log.info(
      `Session ${data.sessionId} assigned to ${backend.url}`,
    );

    reply.code(201);
    return data;
  } catch (err) {
    reply.code(502);
    return {
      error: `Backend error: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
});

// --- Delete session ---

app.delete("/sessions/:id", async (request, reply) => {
  const { id } = request.params as { id: string };
  const backendUrl = router.getBackendForSession(id);
  if (!backendUrl) {
    reply.code(404);
    return { error: "Session not found" };
  }

  await proxyRequest(backendUrl, request, reply);
  router.removeSession(id);
});

// --- All other session routes (execute, files) ---

app.all("/sessions/:id/*", async (request, reply) => {
  const { id } = request.params as { id: string };
  const backendUrl = router.getBackendForSession(id);
  if (!backendUrl) {
    reply.code(404);
    return { error: "Session not found" };
  }

  await proxyRequest(backendUrl, request, reply);
});

// --- Health check loop ---

const healthInterval = startHealthCheckLoop(router, HEALTH_CHECK_INTERVAL_MS);

// --- Shutdown ---

async function shutdown(): Promise<void> {
  clearInterval(healthInterval);
  await app.close();
  process.exit(0);
}

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);

// --- Start ---

try {
  await app.listen({ port: PORT, host: HOST });
  app.log.info(`Gateway listening on ${HOST}:${PORT}`);
  app.log.info(`Backends: ${BACKENDS.join(", ")}`);
} catch (err) {
  app.log.error(err);
  process.exit(1);
}
