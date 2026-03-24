import { spawn } from "node:child_process";
import {
  mkdirSync,
  writeFileSync,
  unlinkSync,
  readdirSync,
  rmSync,
} from "node:fs";
import { join, basename } from "node:path";
import { randomUUID } from "node:crypto";
import { config } from "./config.js";
import type { ExecutionResult } from "./types.js";

const TIMEOUT_MS = config.execution.timeoutMs;
const MAX_OUTPUT = config.execution.maxOutputBytes;

/**
 * Local session that spawns Python directly in the controller process.
 * Used for Docker Compose / local development (EXECUTION_MODE=local).
 */
export class LocalSession {
  readonly id: string;
  readonly workspaceDir: string;
  lastAccessedAt: number;

  constructor(id?: string) {
    this.id = id || randomUUID();
    this.workspaceDir = join(config.local.sessionsRoot, this.id, "workspace");
    mkdirSync(this.workspaceDir, { recursive: true });
    this.lastAccessedAt = Date.now();
  }

  async execute(code: string): Promise<ExecutionResult> {
    this.lastAccessedAt = Date.now();

    const scriptId = randomUUID();
    const scriptName = `__exec_${scriptId}.py`;
    const scriptPath = join(this.workspaceDir, scriptName);
    const pythonBin = `${config.local.venvPath}/bin/python3`;

    writeFileSync(scriptPath, code);
    const startTime = Date.now();

    return new Promise<ExecutionResult>((resolve) => {
      const child = spawn(pythonBin, ["-I", "-u", scriptPath], {
        cwd: this.workspaceDir,
        env: {
          HOME: this.workspaceDir,
          PYTHONDONTWRITEBYTECODE: "1",
          PYTHONUNBUFFERED: "1",
          PATH: `${config.local.venvPath}/bin:/usr/bin:/bin`,
        },
        stdio: ["pipe", "pipe", "pipe"],
      });

      let stdout = "";
      let stderr = "";
      let killed = false;
      let killReason = "";

      const timer = setTimeout(() => {
        killed = true;
        killReason = "timeout";
        child.kill("SIGKILL");
      }, TIMEOUT_MS);

      child.stdout!.on("data", (chunk: Buffer) => {
        stdout += chunk.toString();
        if (stdout.length > MAX_OUTPUT) {
          stdout = stdout.slice(0, MAX_OUTPUT);
          killed = true;
          killReason = "output_cap";
          child.kill("SIGKILL");
        }
      });

      child.stderr!.on("data", (chunk: Buffer) => {
        stderr += chunk.toString();
        if (stderr.length > MAX_OUTPUT) {
          stderr = stderr.slice(0, MAX_OUTPUT);
        }
      });

      child.on("close", (exitCode) => {
        clearTimeout(timer);
        try {
          unlinkSync(scriptPath);
        } catch {
          /* best-effort */
        }

        const executionTimeMs = Date.now() - startTime;

        if (killed) {
          resolve({
            stdout: stdout.slice(0, MAX_OUTPUT),
            stderr: stderr.slice(0, MAX_OUTPUT),
            error:
              killReason === "timeout"
                ? `Execution timed out after ${TIMEOUT_MS / 1000}s`
                : `Output exceeded ${MAX_OUTPUT} byte limit`,
            executionTimeMs,
          });
          return;
        }

        resolve({
          stdout: stdout.slice(0, MAX_OUTPUT),
          stderr: stderr.slice(0, MAX_OUTPUT),
          error:
            exitCode !== 0
              ? stderr.trim() || `Process exited with code ${exitCode}`
              : null,
          executionTimeMs,
        });
      });

      child.on("error", (err) => {
        clearTimeout(timer);
        try {
          unlinkSync(scriptPath);
        } catch {
          /* best-effort */
        }

        resolve({
          stdout: "",
          stderr: "",
          error: `Failed to start Python: ${err.message}`,
          executionTimeMs: Date.now() - startTime,
        });
      });

      child.stdin!.end();
    });
  }

  addFile(name: string, data: Buffer): string {
    this.lastAccessedAt = Date.now();
    const safeName = basename(name).replace(/[^a-zA-Z0-9._-]/g, "_");
    writeFileSync(join(this.workspaceDir, safeName), data);
    return safeName;
  }

  listFiles(): string[] {
    this.lastAccessedAt = Date.now();
    try {
      return readdirSync(this.workspaceDir).filter(
        (f) => !f.startsWith("__exec_") && f !== "__pycache__",
      );
    } catch {
      return [];
    }
  }

  destroy(): void {
    try {
      rmSync(join(config.local.sessionsRoot, this.id), {
        recursive: true,
        force: true,
      });
    } catch {
      /* best-effort */
    }
  }
}
