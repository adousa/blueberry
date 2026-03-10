import { spawn, type ChildProcess } from "child_process";
import {
  mkdirSync,
  rmSync,
  writeFileSync,
  readdirSync,
  realpathSync,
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
  | "starting"
  | "ready"
  | "error";
type ProgressListener = (stage: ProgressStage, detail?: string) => void;

interface PendingRequest {
  resolve: (result: ExecutionResult) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

const EXECUTION_TIMEOUT_MS = 30_000;

const RUNNER_PY = `
import sys, json, io, traceback

real_stdout = sys.stdout
real_stderr = sys.stderr
namespace = {"__builtins__": __builtins__}
MAX_OUTPUT = 50000

for line in sys.stdin:
    line = line.strip()
    if not line:
        continue
    try:
        cmd = json.loads(line)
    except json.JSONDecodeError:
        continue

    if cmd.get("type") == "execute":
        req_id = cmd.get("id", "")
        code = cmd.get("code", "")

        captured_out = io.StringIO()
        captured_err = io.StringIO()
        sys.stdout = captured_out
        sys.stderr = captured_err

        error = None
        try:
            exec(compile(code, "<sandbox>", "exec"), namespace)
        except SystemExit:
            pass
        except Exception:
            error = traceback.format_exc()
        finally:
            sys.stdout = real_stdout
            sys.stderr = real_stderr

        result = json.dumps({
            "type": "result",
            "id": req_id,
            "stdout": captured_out.getvalue()[:MAX_OUTPUT],
            "stderr": captured_err.getvalue()[:MAX_OUTPUT],
            "error": error,
        })
        real_stdout.write(result + "\\n")
        real_stdout.flush()

    elif cmd.get("type") == "ping":
        real_stdout.write(json.dumps({"type": "pong"}) + "\\n")
        real_stdout.flush()
`.trimStart();

export class PythonSandbox {
  private child: ChildProcess | null = null;
  private sandboxDir: string;
  private sessionId: string;
  private pending = new Map<string, PendingRequest>();
  private progressListeners: ProgressListener[] = [];
  private venvPython: string | null = null;
  private systemPythonFound = false;
  private stdoutBuffer = "";
  private ready = false;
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
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error("[sandbox] Failed to set up venv:", msg);
      this.emitProgress("error", `Failed to set up Python environment: ${msg}`);
    }
  }

  private async ensureProcess(): Promise<void> {
    await this.initPromise;

    if (this.child && !this.child.killed) return;
    if (!this.venvPython) return;

    const runnerPath = join(this.sandboxDir, "__runner__.py");
    writeFileSync(runnerPath, RUNNER_PY);

    const config = getSpawnConfig(this.venvPython, runnerPath, this.sandboxDir);

    this.emitProgress("starting");
    console.log(
      `[sandbox] Spawning (sandboxed=${config.sandboxed}): ${config.command} ${config.args.slice(0, 3).join(" ")} ...`
    );

    this.child = spawn(config.command, config.args, {
      cwd: this.sandboxDir,
      env: config.env,
      stdio: ["pipe", "pipe", "pipe"],
    });

    this.stdoutBuffer = "";

    this.child.stdout!.on("data", (chunk: Buffer) => {
      this.stdoutBuffer += chunk.toString();
      this.processStdoutBuffer();
    });

    this.child.stderr!.on("data", (chunk: Buffer) => {
      const text = chunk.toString();
      if (text.trim()) {
        console.log("[sandbox-stderr]", text.trimEnd());
      }
    });

    this.child.on("exit", (code, signal) => {
      console.log(
        `[sandbox] Python process exited: code=${code}, signal=${signal}`
      );
      this.child = null;
      this.ready = false;
      this.pending.forEach((req, id) => {
        clearTimeout(req.timer);
        req.reject(
          new Error(`Python process exited unexpectedly (code ${code})`)
        );
        this.pending.delete(id);
      });
    });

    this.child.on("error", (err) => {
      console.error("[sandbox] Failed to spawn Python:", err.message);
      this.emitProgress("error", err.message);
    });

    this.ready = true;
    this.emitProgress("ready");
  }

  private processStdoutBuffer(): void {
    const lines = this.stdoutBuffer.split("\n");
    this.stdoutBuffer = lines.pop() || "";

    for (const line of lines) {
      if (!line.trim()) continue;
      try {
        const msg = JSON.parse(line);
        if (msg.type === "result" && msg.id) {
          const req = this.pending.get(msg.id);
          if (req) {
            clearTimeout(req.timer);
            this.pending.delete(msg.id);
            req.resolve({
              stdout: msg.stdout || "",
              stderr: msg.stderr || "",
              error: msg.error || null,
              executionTimeMs: 0,
            });
          }
        }
      } catch {
        console.log("[sandbox-stdout]", line);
      }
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

    await this.ensureProcess();
    if (!this.child || !this.child.stdin) {
      return {
        stdout: "",
        stderr: "",
        error: "Failed to start Python process.",
        executionTimeMs: 0,
      };
    }

    const id = randomUUID();
    const startTime = Date.now();

    return new Promise<ExecutionResult>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        if (this.child) {
          this.child.kill("SIGKILL");
          this.child = null;
          this.ready = false;
        }
        resolve({
          stdout: "",
          stderr: "",
          error: `Execution timed out after ${EXECUTION_TIMEOUT_MS / 1000}s`,
          executionTimeMs: Date.now() - startTime,
        });
      }, EXECUTION_TIMEOUT_MS);

      this.pending.set(id, {
        resolve: (result) => {
          resolve({ ...result, executionTimeMs: Date.now() - startTime });
        },
        reject,
        timer,
      });

      const cmd = JSON.stringify({ type: "execute", id, code }) + "\n";
      this.child!.stdin!.write(cmd);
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
        (f) => !f.startsWith("__") && f !== "__runner__.py"
      );
    } catch {
      return [];
    }
  }

  async reset(): Promise<void> {
    if (this.child) {
      this.child.kill("SIGKILL");
      this.child = null;
      this.ready = false;
    }
    this.pending.forEach((req) => clearTimeout(req.timer));
    this.pending.clear();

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
    if (this.child) {
      this.child.kill("SIGKILL");
      this.child = null;
    }
    this.pending.forEach((req) => clearTimeout(req.timer));
    this.pending.clear();
    try {
      rmSync(this.sandboxDir, { recursive: true, force: true });
    } catch {
      // best-effort
    }
  }

  get isReady(): boolean {
    return this.ready && this.venvPython !== null;
  }

  get pythonAvailable(): boolean {
    return this.systemPythonFound;
  }
}
