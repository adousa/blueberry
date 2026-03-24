import { spawn } from "node:child_process";
import { writeFileSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import type { ExecutionResult } from "./types.js";

const VENV_PATH = process.env.VENV_PATH || "/opt/venv";
const EXECUTION_TIMEOUT_MS = parseInt(
  process.env.EXECUTION_TIMEOUT_MS || "30000",
  10,
);
const MAX_OUTPUT = parseInt(process.env.MAX_OUTPUT_BYTES || "50000", 10);

/**
 * Write session files to the workspace directory.
 * Files are received as base64-encoded strings.
 */
export function writeFiles(
  workspaceDir: string,
  files: Record<string, string>,
): void {
  for (const [name, base64Data] of Object.entries(files)) {
    const safeName = name.replace(/[^a-zA-Z0-9._-]/g, "_");
    writeFileSync(join(workspaceDir, safeName), Buffer.from(base64Data, "base64"));
  }
}

/**
 * Execute a Python script in the workspace directory.
 * Spawns Python with -I (isolated mode) and restricted env.
 */
export function execute(
  code: string,
  workspaceDir: string,
): Promise<ExecutionResult> {
  const scriptId = randomUUID();
  const scriptName = `__exec_${scriptId}.py`;
  const scriptPath = join(workspaceDir, scriptName);
  const pythonBin = `${VENV_PATH}/bin/python3`;

  writeFileSync(scriptPath, code);

  const startTime = Date.now();

  return new Promise<ExecutionResult>((resolve) => {
    const child = spawn(pythonBin, ["-I", "-u", scriptPath], {
      cwd: workspaceDir,
      env: {
        HOME: workspaceDir,
        PYTHONDONTWRITEBYTECODE: "1",
        PYTHONUNBUFFERED: "1",
        PATH: `${VENV_PATH}/bin:/usr/bin:/bin`,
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
    }, EXECUTION_TIMEOUT_MS);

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
        /* best-effort cleanup */
      }

      const executionTimeMs = Date.now() - startTime;

      if (killed) {
        resolve({
          stdout: stdout.slice(0, MAX_OUTPUT),
          stderr: stderr.slice(0, MAX_OUTPUT),
          error:
            killReason === "timeout"
              ? `Execution timed out after ${EXECUTION_TIMEOUT_MS / 1000}s`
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
        /* best-effort cleanup */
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
