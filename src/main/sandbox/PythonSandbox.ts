import { spawn } from "child_process";
import {
  mkdirSync,
  rmSync,
  writeFileSync,
  readdirSync,
  realpathSync,
  unlinkSync,
} from "fs";
import { join, basename } from "path";
import { tmpdir } from "os";
import { randomUUID } from "crypto";
import { findPython, ensureVenv, getSpawnConfig } from "./platform";

export interface ExecutionResult {
  stdout: string;
  stderr: string;
  error: string | null;
  executionTimeMs: number;
}

type ProgressStage =
  | "finding-python"
  | "creating-venv"
  | "installing-packages"
  | "ready"
  | "error";
type ProgressListener = (stage: ProgressStage, detail?: string) => void;

const EXECUTION_TIMEOUT_MS = 30_000;
const MAX_OUTPUT = 50_000;

export class PythonSandbox {
  private sandboxDir: string;
  private sessionId: string;
  private progressListeners: ProgressListener[] = [];
  private venvPython: string | null = null;
  private systemPythonFound = false;
  private initPromise: Promise<void>;

  constructor() {
    this.sessionId = randomUUID();
    const rawDir = join(tmpdir(), `blueberry-sandbox-${this.sessionId}`);
    mkdirSync(rawDir, { recursive: true });
    this.sandboxDir = realpathSync(rawDir);

    this.emitProgress("finding-python");
    const systemPython = findPython();
    if (!systemPython) {
      this.emitProgress(
        "error",
        "Python 3.8+ not found. Please install Python."
      );
      console.error("[sandbox] Python 3.8+ not found on PATH.");
      this.initPromise = Promise.resolve();
      return;
    }

    this.systemPythonFound = true;
    this.initPromise = this.setupVenv(systemPython);
  }

  private async setupVenv(systemPython: string): Promise<void> {
    try {
      this.venvPython = await ensureVenv(systemPython, (stage, detail) => {
        this.emitProgress(stage as ProgressStage, detail);
      });
      console.log("[sandbox] Using venv Python:", this.venvPython);
      this.emitProgress("ready");
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error("[sandbox] Failed to set up venv:", msg);
      this.emitProgress("error", `Failed to set up Python environment: ${msg}`);
    }
  }

  private emitProgress(stage: ProgressStage, detail?: string): void {
    for (const listener of this.progressListeners) {
      listener(stage, detail);
    }
  }

  onProgress(listener: ProgressListener): void {
    this.progressListeners.push(listener);
  }

  async execute(code: string): Promise<ExecutionResult> {
    await this.initPromise;

    if (!this.venvPython) {
      return {
        stdout: "",
        stderr: "",
        error:
          "Python environment is not available. Please install Python 3.8+ and restart the app.",
        executionTimeMs: 0,
      };
    }

    const scriptId = randomUUID();
    const scriptPath = join(this.sandboxDir, `__exec_${scriptId}.py`);
    writeFileSync(scriptPath, code);

    const config = getSpawnConfig(this.venvPython, scriptPath, this.sandboxDir);
    const startTime = Date.now();

    return new Promise<ExecutionResult>((resolve) => {
      const child = spawn(config.command, config.args, {
        cwd: this.sandboxDir,
        env: config.env,
        stdio: ["pipe", "pipe", "pipe"],
      });

      let stdout = "";
      let stderr = "";
      let killed = false;

      const timer = setTimeout(() => {
        killed = true;
        child.kill("SIGKILL");
      }, EXECUTION_TIMEOUT_MS);

      child.stdout!.on("data", (chunk: Buffer) => {
        stdout += chunk.toString();
        if (stdout.length > MAX_OUTPUT) {
          stdout = stdout.slice(0, MAX_OUTPUT);
          killed = true;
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

  addFile(name: string, data: Buffer): void {
    const safeName = basename(name).replace(/[^a-zA-Z0-9._-]/g, "_");
    mkdirSync(this.sandboxDir, { recursive: true });
    writeFileSync(join(this.sandboxDir, safeName), data);
  }

  listFiles(): string[] {
    try {
      return readdirSync(this.sandboxDir).filter(
        (f) => !f.startsWith("__exec_") && f !== "__pycache__"
      );
    } catch {
      return [];
    }
  }

  async reset(): Promise<void> {
    try {
      rmSync(this.sandboxDir, { recursive: true, force: true });
    } catch {
      // best-effort
    }

    this.sessionId = randomUUID();
    const rawDir = join(tmpdir(), `blueberry-sandbox-${this.sessionId}`);
    mkdirSync(rawDir, { recursive: true });
    this.sandboxDir = realpathSync(rawDir);
  }

  async destroy(): Promise<void> {
    try {
      rmSync(this.sandboxDir, { recursive: true, force: true });
    } catch {
      // best-effort
    }
  }

  get isReady(): boolean {
    return this.venvPython !== null;
  }

  get pythonAvailable(): boolean {
    return this.systemPythonFound;
  }
}
