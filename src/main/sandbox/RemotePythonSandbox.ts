import type {
  ExecutionResult,
  ISandbox,
  SandboxProgressStage,
} from "../../common/types";

type ProgressListener = (stage: SandboxProgressStage, detail?: string) => void;

const REQUEST_TIMEOUT_MS = 60_000;

export class RemotePythonSandbox implements ISandbox {
  private baseUrl: string;
  private sessionId: string | null = null;
  private progressListeners: ProgressListener[] = [];
  private _isReady = false;

  private constructor(baseUrl: string) {
    this.baseUrl = baseUrl.replace(/\/+$/, "");
  }

  /**
   * Create a RemotePythonSandbox and establish a session with the service.
   * Throws if the service is unreachable.
   */
  static async create(baseUrl: string): Promise<RemotePythonSandbox> {
    const sandbox = new RemotePythonSandbox(baseUrl);
    sandbox.emitProgress("connecting", "Connecting to sandbox service...");

    try {
      // Health check first
      const healthRes = await fetchWithTimeout(`${sandbox.baseUrl}/health`, {
        method: "GET",
      });
      if (!healthRes.ok) {
        throw new Error(`Health check failed: ${healthRes.status}`);
      }

      // Create session
      const res = await fetchWithTimeout(`${sandbox.baseUrl}/sessions`, {
        method: "POST",
      });
      if (!res.ok) {
        throw new Error(`Failed to create session: ${res.status}`);
      }

      const data = (await res.json()) as { sessionId: string };
      sandbox.sessionId = data.sessionId;
      sandbox._isReady = true;
      sandbox.emitProgress("ready");
      console.log(
        "[remote-sandbox] Connected, session:",
        sandbox.sessionId,
      );
      return sandbox;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      sandbox.emitProgress("error", `Failed to connect: ${msg}`);
      throw err;
    }
  }

  async execute(code: string): Promise<ExecutionResult> {
    if (!this.sessionId) {
      return {
        stdout: "",
        stderr: "",
        error: "Sandbox session not initialized",
        executionTimeMs: 0,
      };
    }

    try {
      const res = await fetchWithTimeout(
        `${this.baseUrl}/sessions/${this.sessionId}/execute`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ code }),
        },
      );

      if (!res.ok) {
        const text = await res.text();
        return {
          stdout: "",
          stderr: "",
          error: `Sandbox service error (${res.status}): ${text}`,
          executionTimeMs: 0,
        };
      }

      return (await res.json()) as ExecutionResult;
    } catch (err) {
      return {
        stdout: "",
        stderr: "",
        error: `Network error: ${err instanceof Error ? err.message : String(err)}`,
        executionTimeMs: 0,
      };
    }
  }

  async addFile(name: string, data: Buffer): Promise<void> {
    if (!this.sessionId) return;

    const formData = new FormData();
    const blob = new Blob([new Uint8Array(data)]);
    formData.append("file", blob, name);

    const res = await fetchWithTimeout(
      `${this.baseUrl}/sessions/${this.sessionId}/files`,
      {
        method: "POST",
        body: formData,
      },
    );

    if (!res.ok) {
      const text = await res.text();
      console.error("[remote-sandbox] File upload failed:", text);
    }
  }

  async listFiles(): Promise<string[]> {
    if (!this.sessionId) return [];

    try {
      const res = await fetchWithTimeout(
        `${this.baseUrl}/sessions/${this.sessionId}/files`,
        { method: "GET" },
      );

      if (!res.ok) return [];

      const data = (await res.json()) as { files: string[] };
      return data.files;
    } catch {
      return [];
    }
  }

  async reset(): Promise<void> {
    if (this.sessionId) {
      // Delete current session
      try {
        await fetchWithTimeout(
          `${this.baseUrl}/sessions/${this.sessionId}`,
          { method: "DELETE" },
        );
      } catch {
        /* best-effort */
      }
    }

    // Create a new session
    try {
      const res = await fetchWithTimeout(`${this.baseUrl}/sessions`, {
        method: "POST",
      });

      if (res.ok) {
        const data = (await res.json()) as { sessionId: string };
        this.sessionId = data.sessionId;
        console.log("[remote-sandbox] Reset, new session:", this.sessionId);
      }
    } catch (err) {
      console.error("[remote-sandbox] Failed to create new session:", err);
    }
  }

  async destroy(): Promise<void> {
    if (!this.sessionId) return;

    try {
      await fetchWithTimeout(
        `${this.baseUrl}/sessions/${this.sessionId}`,
        { method: "DELETE" },
      );
    } catch {
      /* best-effort */
    }

    this.sessionId = null;
    this._isReady = false;
  }

  get isReady(): boolean {
    return this._isReady;
  }

  get pythonAvailable(): boolean {
    return this._isReady;
  }

  onProgress(listener: ProgressListener): void {
    this.progressListeners.push(listener);
  }

  private emitProgress(stage: SandboxProgressStage, detail?: string): void {
    for (const listener of this.progressListeners) {
      listener(stage, detail);
    }
  }
}

async function fetchWithTimeout(
  url: string,
  init?: RequestInit,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}
