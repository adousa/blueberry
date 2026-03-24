import { spawn } from "node:child_process";
import {
  mkdirSync,
  rmSync,
  writeFileSync,
  readdirSync,
  unlinkSync,
} from "node:fs";
import { join, basename } from "node:path";
import { randomUUID } from "node:crypto";
import { getSpawnConfig } from "./sandbox.js";
import type { ExecutionResult } from "./types.js";

const EXECUTION_TIMEOUT_MS = 30_000;
const MAX_OUTPUT = 50_000;
const SESSIONS_ROOT = process.env.SESSIONS_ROOT || "/tmp/sandbox-sessions";

export class Session {
  readonly id: string;
  readonly workspaceDir: string;
  lastAccessedAt: number;

  constructor(id?: string) {
    this.id = id || randomUUID();
    this.workspaceDir = join(SESSIONS_ROOT, this.id, "workspace");
    mkdirSync(this.workspaceDir, { recursive: true });
    this.lastAccessedAt = Date.now();
    console.log(`[session] created session=${this.id} workspace=${this.workspaceDir}`);
  }

  async execute(code: string): Promise<ExecutionResult> {
    this.lastAccessedAt = Date.now();

    const scriptId = randomUUID();
    const scriptName = `__exec_${scriptId}.py`;
    const scriptHostPath = join(this.workspaceDir, scriptName);
    writeFileSync(scriptHostPath, code);

    const codePreview = code.length > 120 ? code.slice(0, 120) + "..." : code;
    console.log(
      `[exec] session=${this.id} exec=${scriptId} code=${JSON.stringify(codePreview)}`,
    );

    const config = getSpawnConfig(scriptName, this.workspaceDir);

    const startTime = Date.now();

    return new Promise<ExecutionResult>((resolve) => {
      const child = spawn(config.command, config.args, {
        cwd: this.workspaceDir,
        env: config.env,
        stdio: ["pipe", "pipe", "pipe"],
      });

      console.log(
        `[exec] session=${this.id} exec=${scriptId} pid=${child.pid ?? "unknown"} cmd=${config.command}`,
      );

      let stdout = "";
      let stderr = "";
      let killed = false;
      let killReason = "";

      const timer = setTimeout(() => {
        killed = true;
        killReason = "timeout";
        child.kill("SIGKILL");
        console.warn(
          `[exec] session=${this.id} exec=${scriptId} KILLED reason=timeout after=${EXECUTION_TIMEOUT_MS}ms`,
        );
      }, EXECUTION_TIMEOUT_MS);

      child.stdout!.on("data", (chunk: Buffer) => {
        stdout += chunk.toString();
        if (stdout.length > MAX_OUTPUT) {
          stdout = stdout.slice(0, MAX_OUTPUT);
          killed = true;
          killReason = "output_cap";
          child.kill("SIGKILL");
          console.warn(
            `[exec] session=${this.id} exec=${scriptId} KILLED reason=output_cap limit=${MAX_OUTPUT}`,
          );
        }
      });

      child.stderr!.on("data", (chunk: Buffer) => {
        stderr += chunk.toString();
        if (stderr.length > MAX_OUTPUT) {
          stderr = stderr.slice(0, MAX_OUTPUT);
        }
      });

      child.on("close", (exitCode, signal) => {
        clearTimeout(timer);
        try {
          unlinkSync(scriptHostPath);
        } catch {
          /* best-effort cleanup */
        }

        const executionTimeMs = Date.now() - startTime;

        console.log(
          `[exec] session=${this.id} exec=${scriptId} ` +
          `exitCode=${exitCode} signal=${signal ?? "none"} time=${executionTimeMs}ms ` +
          `stdout=${stdout.length}b stderr=${stderr.length}b ` +
          `killed=${killed ? killReason : "no"}`,
        );

        if (killed) {
          resolve({
            stdout: stdout.slice(0, MAX_OUTPUT),
            stderr: stderr.slice(0, MAX_OUTPUT),
            error: `Execution timed out after ${EXECUTION_TIMEOUT_MS / 1000}s`,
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
          unlinkSync(scriptHostPath);
        } catch {
          /* best-effort cleanup */
        }

        const executionTimeMs = Date.now() - startTime;
        console.error(
          `[exec] session=${this.id} exec=${scriptId} SPAWN_ERROR error=${err.message} time=${executionTimeMs}ms`,
        );

        resolve({
          stdout: "",
          stderr: "",
          error: `Failed to start Python: ${err.message}`,
          executionTimeMs,
        });
      });

      child.stdin!.end();
    });
  }

  addFile(name: string, data: Buffer): string {
    this.lastAccessedAt = Date.now();
    const safeName = basename(name).replace(/[^a-zA-Z0-9._-]/g, "_");
    writeFileSync(join(this.workspaceDir, safeName), data);
    console.log(
      `[session] session=${this.id} file_upload name=${safeName} size=${data.length}b`,
    );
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
    console.log(`[session] session=${this.id} destroyed`);
    try {
      rmSync(join(SESSIONS_ROOT, this.id), { recursive: true, force: true });
    } catch {
      /* best-effort */
    }
  }
}
