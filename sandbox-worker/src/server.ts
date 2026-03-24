import Fastify from "fastify";
import { mkdirSync } from "node:fs";
import { execute, writeFiles } from "./executor.js";
import type { ExecuteRequest } from "./types.js";

const PORT = parseInt(process.env.PORT || "8080", 10);
const HOST = process.env.HOST || "0.0.0.0";
const WORKSPACE_DIR = process.env.WORKSPACE_DIR || "/workspace";

// Ensure workspace exists
mkdirSync(WORKSPACE_DIR, { recursive: true });

const app = Fastify({ logger: true });

// Readiness probe — used by the controller to know the pod is ready for work
app.get("/ready", async () => {
  return { status: "ready" };
});

// Single-shot execution endpoint
app.post("/execute", async (request, reply) => {
  const { code, files } = request.body as ExecuteRequest;

  if (!code || typeof code !== "string") {
    reply.code(400);
    return { error: "Missing 'code' in request body" };
  }

  // Write session files to workspace if provided
  if (files && typeof files === "object") {
    writeFiles(WORKSPACE_DIR, files);
  }

  const result = await execute(code, WORKSPACE_DIR);

  // Schedule shutdown after responding — this pod is one-shot
  setImmediate(() => {
    app.log.info("Execution complete, shutting down worker pod");
    process.exit(0);
  });

  return result;
});

// Start server
try {
  await app.listen({ port: PORT, host: HOST });
  app.log.info(`Sandbox worker listening on ${HOST}:${PORT}`);
} catch (err) {
  app.log.error(err);
  process.exit(1);
}
