import { basename } from "node:path";
import { randomUUID } from "node:crypto";
import { WarmPoolManager } from "./pool.js";
import { config } from "./config.js";
import type { ExecutionResult, WorkerExecuteRequest } from "./types.js";

/**
 * K8s-mode session. Stores files in memory and dispatches each execution
 * to an ephemeral worker pod via the warm pool.
 */
export class K8sSession {
  readonly id: string;
  private files: Map<string, Buffer> = new Map();
  lastAccessedAt: number;

  constructor(id?: string) {
    this.id = id || randomUUID();
    this.lastAccessedAt = Date.now();
    console.log(`[session] Created K8s session=${this.id}`);
  }

  async execute(code: string, pool: WarmPoolManager): Promise<ExecutionResult> {
    this.lastAccessedAt = Date.now();

    const codePreview = code.length > 120 ? code.slice(0, 120) + "..." : code;
    console.log(`[exec] session=${this.id} code=${JSON.stringify(codePreview)}`);

    // Acquire a warm pod
    const pod = await pool.acquire();
    console.log(`[exec] session=${this.id} pod=${pod.name} ip=${pod.ip}`);

    try {
      // Build payload with session files
      const filesPayload: Record<string, string> = {};
      for (const [name, data] of this.files) {
        filesPayload[name] = data.toString("base64");
      }

      const payload: WorkerExecuteRequest = {
        code,
        files: Object.keys(filesPayload).length > 0 ? filesPayload : undefined,
      };

      // Send execution request to the worker pod
      const controller = new AbortController();
      const timer = setTimeout(
        () => controller.abort(),
        config.execution.workerRequestTimeoutMs,
      );

      const startTime = Date.now();

      try {
        const res = await fetch(`http://${pod.ip}:8080/execute`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
          signal: controller.signal,
        });

        if (!res.ok) {
          const text = await res.text();
          return {
            stdout: "",
            stderr: "",
            error: `Worker error (${res.status}): ${text}`,
            executionTimeMs: Date.now() - startTime,
          };
        }

        return (await res.json()) as ExecutionResult;
      } finally {
        clearTimeout(timer);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error(`[exec] session=${this.id} pod=${pod.name} error: ${msg}`);
      return {
        stdout: "",
        stderr: "",
        error: `Execution failed: ${msg}`,
        executionTimeMs: 0,
      };
    } finally {
      // Pod is one-shot — release it for deletion
      pool.release(pod);
    }
  }

  addFile(name: string, data: Buffer): string {
    this.lastAccessedAt = Date.now();
    const safeName = basename(name).replace(/[^a-zA-Z0-9._-]/g, "_");
    this.files.set(safeName, data);
    console.log(
      `[session] session=${this.id} file_upload name=${safeName} size=${data.length}b`,
    );
    return safeName;
  }

  listFiles(): string[] {
    this.lastAccessedAt = Date.now();
    return Array.from(this.files.keys());
  }

  destroy(): void {
    console.log(`[session] session=${this.id} destroyed (${this.files.size} files freed)`);
    this.files.clear();
  }
}
