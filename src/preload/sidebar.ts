import { contextBridge } from "electron";
import { electronAPI } from "@electron-toolkit/preload";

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

const sidebarAPI = {
  // Chat functionality
  sendChatMessage: (request: Partial<ChatRequest>) =>
    electronAPI.ipcRenderer.invoke("sidebar-chat-message", request),

  clearChat: () => electronAPI.ipcRenderer.invoke("sidebar-clear-chat"),

  getMessages: () => electronAPI.ipcRenderer.invoke("sidebar-get-messages"),

  onChatResponse: (callback: (data: ChatResponse) => void) => {
    electronAPI.ipcRenderer.on("chat-response", (_, data) => callback(data));
  },

  onMessagesUpdated: (callback: (messages: any[]) => void) => {
    electronAPI.ipcRenderer.on("chat-messages-updated", (_, messages) =>
      callback(messages)
    );
  },

  removeChatResponseListener: () => {
    electronAPI.ipcRenderer.removeAllListeners("chat-response");
  },

  removeMessagesUpdatedListener: () => {
    electronAPI.ipcRenderer.removeAllListeners("chat-messages-updated");
  },

  // Page content access
  getPageContent: () => electronAPI.ipcRenderer.invoke("get-page-content"),
  getPageText: () => electronAPI.ipcRenderer.invoke("get-page-text"),
  getCurrentUrl: () => electronAPI.ipcRenderer.invoke("get-current-url"),

  // Tab information
  getActiveTabInfo: () =>
    electronAPI.ipcRenderer.invoke("get-active-tab-info"),

  // Sandbox file management
  uploadFile: (name: string, data: Uint8Array) =>
    electronAPI.ipcRenderer.invoke("sandbox-upload-file", name, data),

  listSandboxFiles: () =>
    electronAPI.ipcRenderer.invoke("sandbox-list-files"),

  clearSandbox: () => electronAPI.ipcRenderer.invoke("sandbox-clear"),

  // Sandbox progress
  onSandboxProgress: (
    callback: (stage: string, detail?: string) => void
  ) => {
    electronAPI.ipcRenderer.on(
      "sandbox-progress",
      (_, stage, detail) => callback(stage, detail)
    );
  },

  removeSandboxProgressListener: () => {
    electronAPI.ipcRenderer.removeAllListeners("sandbox-progress");
  },

  // Sandbox tool events
  onToolCall: (
    callback: (data: {
      toolCallId: string;
      toolName: string;
      input: any;
    }) => void
  ) => {
    electronAPI.ipcRenderer.on("sandbox-tool-call", (_, data) =>
      callback(data)
    );
  },

  onToolResult: (
    callback: (data: {
      toolCallId: string;
      toolName: string;
      output: any;
    }) => void
  ) => {
    electronAPI.ipcRenderer.on("sandbox-tool-result", (_, data) =>
      callback(data)
    );
  },

  removeToolCallListener: () => {
    electronAPI.ipcRenderer.removeAllListeners("sandbox-tool-call");
  },

  removeToolResultListener: () => {
    electronAPI.ipcRenderer.removeAllListeners("sandbox-tool-result");
  },
};

if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld("electron", electronAPI);
    contextBridge.exposeInMainWorld("sidebarAPI", sidebarAPI);
  } catch (error) {
    console.error(error);
  }
} else {
  // @ts-ignore (define in dts)
  window.electron = electronAPI;
  // @ts-ignore (define in dts)
  window.sidebarAPI = sidebarAPI;
}
