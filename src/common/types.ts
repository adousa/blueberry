/** Result of executing code in the Python sandbox. */
export interface ExecutionResult {
  stdout: string;
  stderr: string;
  error: string | null;
  executionTimeMs: number;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- tool IO is arbitrary JSON from the LLM
type AnyJson = any;

/** A tool invocation issued by the LLM. */
export interface ToolCall {
  toolCallId: string;
  toolName: string;
  input: AnyJson;
}

/** A tool invocation result returned to the LLM. */
export interface ToolResult {
  toolCallId: string;
  toolName: string;
  output: AnyJson;
}

/** IPC request to send a chat message. */
export interface ChatRequest {
  message: string;
  context?: {
    url: string | null;
    content: string | null;
    text: string | null;
  };
  messageId: string;
}

/** IPC response for a streamed chat chunk. */
export interface ChatResponse {
  messageId: string;
  content: string;
  isComplete: boolean;
}

/** Minimal info about a browser tab. */
export interface TabInfo {
  id: string;
  title: string;
  url: string;
  isActive: boolean;
}
