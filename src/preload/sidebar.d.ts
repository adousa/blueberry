import { ElectronAPI } from "@electron-toolkit/preload";

interface ChatRequest {
  message: string;
  context?: {
    url: string | null;
    content: string | null;
    text: string | null;
  };
  messageId: string;
}

interface ChatResponse {
  messageId: string;
  content: string;
  isComplete: boolean;
}

interface TabInfo {
  id: string;
  title: string;
  url: string;
  isActive: boolean;
}

interface ToolCallEvent {
  toolCallId: string;
  toolName: string;
  input: any;
}

interface ToolResultEvent {
  toolCallId: string;
  toolName: string;
  output: any;
}

interface SidebarAPI {
  // Chat functionality
  sendChatMessage: (request: Partial<ChatRequest>) => Promise<void>;
  clearChat: () => Promise<boolean>;
  getMessages: () => Promise<any[]>;
  onChatResponse: (callback: (data: ChatResponse) => void) => void;
  onMessagesUpdated: (callback: (messages: any[]) => void) => void;
  removeChatResponseListener: () => void;
  removeMessagesUpdatedListener: () => void;

  // Page content access
  getPageContent: () => Promise<string | null>;
  getPageText: () => Promise<string | null>;
  getCurrentUrl: () => Promise<string | null>;

  // Tab information
  getActiveTabInfo: () => Promise<TabInfo | null>;

  // Sandbox file management
  uploadFile: (name: string, data: Uint8Array) => Promise<string>;
  listSandboxFiles: () => Promise<string[]>;
  clearSandbox: () => Promise<boolean>;

  // Sandbox progress
  onSandboxProgress: (
    callback: (stage: string, detail?: string) => void
  ) => void;
  removeSandboxProgressListener: () => void;

  // Sandbox tool events
  onToolCall: (callback: (data: ToolCallEvent) => void) => void;
  onToolResult: (callback: (data: ToolResultEvent) => void) => void;
  removeToolCallListener: () => void;
  removeToolResultListener: () => void;
}

declare global {
  interface Window {
    electron: ElectronAPI;
    sidebarAPI: SidebarAPI;
  }
}
