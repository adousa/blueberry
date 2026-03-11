export type {
  ExecutionResult,
  ToolCall,
  ToolResult,
} from "../../../../common/types";

import type { ToolCall } from "../../../../common/types";

export interface ToolExecution {
  call: ToolCall;
  result?: Record<string, unknown>;
}

export interface Message {
  id: string;
  role: "user" | "assistant" | "tool";
  content: string;
  timestamp: number;
  isStreaming?: boolean;
  toolExecutions?: ToolExecution[];
}

export interface ChatContextType {
  messages: Message[];
  isLoading: boolean;
  sandboxFiles: string[];
  sandboxStage: string | null;
  sandboxDetail: string | undefined;

  sendMessage: (content: string) => Promise<void>;
  clearChat: () => void;
  uploadFiles: (files: File[]) => Promise<void>;

  getPageContent: () => Promise<string | null>;
  getPageText: () => Promise<string | null>;
  getCurrentUrl: () => Promise<string | null>;
}
