/** Result of executing code in the sandbox. Mirrors the Electron app's ExecutionResult. */
export interface ExecutionResult {
  stdout: string;
  stderr: string;
  error: string | null;
  executionTimeMs: number;
}

export interface CreateSessionResponse {
  sessionId: string;
}

export interface ExecuteRequest {
  code: string;
}

export interface ListFilesResponse {
  files: string[];
}

export interface HealthResponse {
  status: string;
  activeSessions: number;
}
