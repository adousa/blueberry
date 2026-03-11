import { ElectronAPI } from "@electron-toolkit/preload";
import type {
  ChatRequest,
  ChatResponse,
  TabInfo,
  ToolCall,
  ToolResult,
} from "../common/types";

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
  onToolCall: (callback: (data: ToolCall) => void) => void;
  onToolResult: (callback: (data: ToolResult) => void) => void;
  removeToolCallListener: () => void;
  removeToolResultListener: () => void;
}

declare global {
  interface Window {
    electron: ElectronAPI;
    sidebarAPI: SidebarAPI;
  }
}
