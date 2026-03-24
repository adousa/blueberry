export interface ExecutionResult {
  stdout: string;
  stderr: string;
  error: string | null;
  executionTimeMs: number;
}

export interface ExecuteRequest {
  code: string;
  files?: Record<string, string>; // filename -> base64-encoded content
}
