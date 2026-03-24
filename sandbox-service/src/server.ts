import Fastify from "fastify";
import multipart from "@fastify/multipart";
import { Session } from "./session.js";
import { assertGVisorRuntime } from "./sandbox.js";
import type {
  ExecuteRequest,
  HealthResponse,
  CreateSessionResponse,
  ListFilesResponse,
} from "./types.js";

// Refuse to start if not running under gVisor
assertGVisorRuntime();

const PORT = parseInt(process.env.PORT || "8080", 10);
const HOST = process.env.HOST || "0.0.0.0";
const SESSION_TIMEOUT_MS = parseInt(
  process.env.SESSION_TIMEOUT_MS || "1800000",
  10,
); // 30 minutes

const sessions = new Map<string, Session>();

const app = Fastify({ logger: true });

await app.register(multipart, {
  limits: {
    fileSize: 50 * 1024 * 1024, // 50MB
  },
});

// --- Health ---

app.get("/health", async (): Promise<HealthResponse> => {
  return { status: "ok", activeSessions: sessions.size };
});

// --- Sessions ---

app.post("/sessions", async (_request, reply): Promise<CreateSessionResponse> => {
  const session = new Session();
  sessions.set(session.id, session);
  app.log.info(`Session created: ${session.id}`);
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

  const result = await session.execute(code);
  return result;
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

app.get("/sessions/:id/files", async (request, reply): Promise<ListFilesResponse | { error: string }> => {
  const { id } = request.params as { id: string };
  const session = sessions.get(id);
  if (!session) {
    reply.code(404);
    return { error: "Session not found" };
  }

  return { files: session.listFiles() };
});

// --- Idle session reaper ---

const reaperInterval = setInterval(() => {
  const now = Date.now();
  for (const [id, session] of sessions) {
    if (now - session.lastAccessedAt > SESSION_TIMEOUT_MS) {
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
  await app.close();
  process.exit(0);
}

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);

// --- Start ---

try {
  await app.listen({ port: PORT, host: HOST });
  app.log.info(`Sandbox service listening on ${HOST}:${PORT}`);
} catch (err) {
  app.log.error(err);
  process.exit(1);
}
