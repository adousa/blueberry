import Fastify from "fastify";
import multipart from "@fastify/multipart";
import { config } from "./config.js";
import { K8sSession } from "./session.js";
import { LocalSession } from "./local-executor.js";
import { WarmPoolManager } from "./pool.js";
import { K8sClient } from "./k8s.js";
import type {
  ExecuteRequest,
  HealthResponse,
  CreateSessionResponse,
  ListFilesResponse,
} from "./types.js";

type Session = K8sSession | LocalSession;

const sessions = new Map<string, Session>();
let pool: WarmPoolManager | null = null;

const app = Fastify({ logger: true });

await app.register(multipart, {
  limits: { fileSize: config.session.maxFilePayloadBytes },
});

// --- Health ---

app.get("/health", async (): Promise<HealthResponse> => {
  return {
    status: "ok",
    activeSessions: sessions.size,
    mode: config.mode,
    warmPods: pool?.size,
  };
});

// --- Sessions ---

app.post("/sessions", async (_request, reply): Promise<CreateSessionResponse> => {
  const session =
    config.mode === "k8s" ? new K8sSession() : new LocalSession();
  sessions.set(session.id, session);
  app.log.info(`Session created: ${session.id} (mode=${config.mode})`);
  reply.code(201);
  return { sessionId: session.id };
});

app.delete("/sessions/:id", async (request, reply) => {
  const { id } = request.params as { id: string };
  const session = sessions.get(id);
  if (!session) {
    reply.code(404);
    return { error: "Session not found" };
  }
  session.destroy();
  sessions.delete(id);
  app.log.info(`Session destroyed: ${id}`);
  return { ok: true };
});

// --- Execute ---

app.post("/sessions/:id/execute", async (request, reply) => {
  const { id } = request.params as { id: string };
  const session = sessions.get(id);
  if (!session) {
    reply.code(404);
    return { error: "Session not found" };
  }

  const { code } = request.body as ExecuteRequest;
  if (!code || typeof code !== "string") {
    reply.code(400);
    return { error: "Missing 'code' in request body" };
  }

  if (session instanceof K8sSession) {
    if (!pool) {
      reply.code(503);
      return { error: "Warm pool not initialized" };
    }
    return session.execute(code, pool);
  }

  // Local mode
  return (session as LocalSession).execute(code);
});

// --- Files ---

app.post("/sessions/:id/files", async (request, reply) => {
  const { id } = request.params as { id: string };
  const session = sessions.get(id);
  if (!session) {
    reply.code(404);
    return { error: "Session not found" };
  }

  const data = await request.file();
  if (!data) {
    reply.code(400);
    return { error: "No file uploaded" };
  }

  const buffer = await data.toBuffer();
  const name = session.addFile(data.filename, buffer);
  return { name };
});

app.get(
  "/sessions/:id/files",
  async (request, reply): Promise<ListFilesResponse | { error: string }> => {
    const { id } = request.params as { id: string };
    const session = sessions.get(id);
    if (!session) {
      reply.code(404);
      return { error: "Session not found" };
    }

    return { files: session.listFiles() };
  },
);

// --- Idle session reaper ---

const reaperInterval = setInterval(() => {
  const now = Date.now();
  for (const [id, session] of sessions) {
    if (now - session.lastAccessedAt > config.session.timeoutMs) {
      app.log.info(`Reaping idle session: ${id}`);
      session.destroy();
      sessions.delete(id);
    }
  }
}, 60_000);

// --- Shutdown ---

async function shutdown(): Promise<void> {
  clearInterval(reaperInterval);

  for (const [id, session] of sessions) {
    session.destroy();
    sessions.delete(id);
  }

  if (pool) {
    await pool.shutdown();
  }

  await app.close();
  process.exit(0);
}

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);

// --- Start ---

try {
  // Initialize warm pool in K8s mode
  if (config.mode === "k8s") {
    const k8sClient = new K8sClient();
    pool = new WarmPoolManager(k8sClient);
    await pool.start();
    app.log.info("Warm pool initialized");
  } else {
    app.log.info("Running in local execution mode (no K8s)");
  }

  await app.listen({ port: config.server.port, host: config.server.host });
  app.log.info(
    `Sandbox controller listening on ${config.server.host}:${config.server.port} (mode=${config.mode})`,
  );
} catch (err) {
  app.log.error(err);
  process.exit(1);
}
