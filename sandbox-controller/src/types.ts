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
  mode: string;
  warmPods?: number;
}

/** Payload sent to the worker pod's /execute endpoint */
export interface WorkerExecuteRequest {
  code: string;
  files?: Record<string, string>; // filename -> base64-encoded content
}

export interface PodInfo {
  name: string;
  ip: string;
  createdAt: number;
}
