import * as React from "react";
import {
  createContext,
  useContext,
  useEffect,
  useState,
  useCallback,
} from "react";

export interface ToolCall {
  toolCallId: string;
  toolName: string;
  input: any;
}

export interface ExecutionResult {
  stdout: string;
  stderr: string;
  error: string | null;
  executionTimeMs: number;
}

export interface ToolExecution {
  call: ToolCall;
  result?: ExecutionResult;
}

export interface Message {
  id: string;
  role: "user" | "assistant" | "tool";
  content: string;
  timestamp: number;
  isStreaming?: boolean;
  toolExecutions?: ToolExecution[];
}

interface ChatContextType {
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

const ChatContext = createContext<ChatContextType | null>(null);

export const useChat = () => {
  const context = useContext(ChatContext);
  if (!context) {
    throw new Error("useChat must be used within a ChatProvider");
  }
  return context;
};

function convertCoreMessages(coreMessages: any[]): Message[] {
  if (!Array.isArray(coreMessages)) return [];

  const messages: Message[] = [];
  const toolExecutionsByAssistant = new Map<number, ToolExecution[]>();

  for (let i = 0; i < coreMessages.length; i++) {
    const msg = coreMessages[i];
    if (!msg || !msg.role) continue;

    if (msg.role === "system") continue;

    if (msg.role === "user") {
      let text = "";
      if (typeof msg.content === "string") {
        text = msg.content;
      } else if (Array.isArray(msg.content)) {
        const textPart = msg.content.find((p: any) => p.type === "text");
        text = textPart?.text || "";
      }
      messages.push({
        id: `msg-${i}`,
        role: "user",
        content: text,
        timestamp: Date.now(),
      });
    } else if (msg.role === "assistant") {
      let text = "";
      const toolCalls: ToolCall[] = [];

      if (typeof msg.content === "string") {
        text = msg.content;
      } else if (Array.isArray(msg.content)) {
        for (const part of msg.content) {
          if (part.type === "text") {
            text += part.text || "";
          } else if (part.type === "tool-call") {
            toolCalls.push({
              toolCallId: part.toolCallId,
              toolName: part.toolName,
              input: part.input || part.args,
            });
          }
        }
      }

      const executions: ToolExecution[] = toolCalls.map((tc) => ({ call: tc }));
      const assistantIdx = messages.length;

      if (executions.length > 0) {
        toolExecutionsByAssistant.set(assistantIdx, executions);
      }

      messages.push({
        id: `msg-${i}`,
        role: "assistant",
        content: text,
        timestamp: Date.now(),
        toolExecutions: executions.length > 0 ? executions : undefined,
      });
    } else if (msg.role === "tool") {
      const results = Array.isArray(msg.content) ? msg.content : [msg.content];
      for (const result of results) {
        if (!result) continue;
        const toolCallId = result.toolCallId;
        if (!toolCallId) continue;

        toolExecutionsByAssistant.forEach((execs) => {
          const match = execs.find((e) => e.call.toolCallId === toolCallId);
          if (match && !match.result) {
            const output = result.output || result.result;
            if (output && typeof output === "object") {
              match.result = {
                stdout: output.stdout || "",
                stderr: output.stderr || "",
                error: output.error || null,
                executionTimeMs: output.executionTimeMs || 0,
              };
            }
          }
        });
      }
    }
  }

  return messages;
}

export const ChatProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const [messages, setMessages] = useState<Message[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [sandboxFiles, setSandboxFiles] = useState<string[]>([]);
  const [sandboxStage, setSandboxStage] = useState<string | null>(null);
  const [sandboxDetail, setSandboxDetail] = useState<string | undefined>(
    undefined,
  );

  useEffect(() => {
    const loadMessages = async () => {
      try {
        const storedMessages = await window.sidebarAPI.getMessages();
        if (storedMessages && storedMessages.length > 0) {
          setMessages(convertCoreMessages(storedMessages));
        }
      } catch (error) {
        console.error("Failed to load messages:", error);
      }
    };
    loadMessages();
  }, []);

  const refreshSandboxFiles = useCallback(async () => {
    try {
      const files = await window.sidebarAPI.listSandboxFiles();
      setSandboxFiles(files || []);
    } catch {
      // sandbox might not be available
    }
  }, []);

  const uploadFiles = useCallback(
    async (files: File[]) => {
      const MAX_FILE_SIZE = 50 * 1024 * 1024; // 50 MB
      for (const file of files) {
        if (file.size > MAX_FILE_SIZE) {
          console.warn(`Skipping "${file.name}": exceeds 50 MB limit`);
          continue;
        }
        const buffer = await file.arrayBuffer();
        await window.sidebarAPI.uploadFile(file.name, new Uint8Array(buffer));
      }
      await refreshSandboxFiles();
    },
    [refreshSandboxFiles],
  );

  const sendMessage = useCallback(async (content: string) => {
    setIsLoading(true);

    try {
      const messageId = Date.now().toString();
      await window.sidebarAPI.sendChatMessage({
        message: content,
        messageId: messageId,
      });
    } catch (error) {
      console.error("Failed to send message:", error);
    } finally {
      setIsLoading(false);
    }
  }, []);

  const clearChat = useCallback(async () => {
    try {
      await window.sidebarAPI.clearChat();
      await window.sidebarAPI.clearSandbox();
      setMessages([]);
      setSandboxFiles([]);
    } catch (error) {
      console.error("Failed to clear chat:", error);
    }
  }, []);

  const getPageContent = useCallback(async () => {
    try {
      return await window.sidebarAPI.getPageContent();
    } catch (error) {
      console.error("Failed to get page content:", error);
      return null;
    }
  }, []);

  const getPageText = useCallback(async () => {
    try {
      return await window.sidebarAPI.getPageText();
    } catch (error) {
      console.error("Failed to get page text:", error);
      return null;
    }
  }, []);

  const getCurrentUrl = useCallback(async () => {
    try {
      return await window.sidebarAPI.getCurrentUrl();
    } catch (error) {
      console.error("Failed to get current URL:", error);
      return null;
    }
  }, []);

  useEffect(() => {
    const handleChatResponse = (data: {
      messageId: string;
      content: string;
      isComplete: boolean;
    }) => {
      if (data.isComplete) {
        setIsLoading(false);
        refreshSandboxFiles();
      }
    };

    const handleMessagesUpdated = (updatedMessages: any[]) => {
      setMessages(convertCoreMessages(updatedMessages));
    };

    const handleSandboxProgress = (stage: string, detail?: string) => {
      setSandboxStage(stage);
      setSandboxDetail(detail);
    };

    const handleToolCall = (data: {
      toolCallId: string;
      toolName: string;
      input: any;
    }) => {
      setMessages((prev) => {
        const updated = [...prev];
        const lastMsg = updated[updated.length - 1];

        const execution: ToolExecution = {
          call: {
            toolCallId: data.toolCallId,
            toolName: data.toolName,
            input: data.input,
          },
        };

        if (lastMsg && lastMsg.role === "assistant") {
          lastMsg.toolExecutions = [
            ...(lastMsg.toolExecutions || []),
            execution,
          ];
        } else {
          updated.push({
            id: `msg-tool-${Date.now()}`,
            role: "assistant",
            content: "",
            timestamp: Date.now(),
            toolExecutions: [execution],
          });
        }

        return updated;
      });
    };

    const handleToolResult = (data: {
      toolCallId: string;
      toolName: string;
      output: any;
    }) => {
      setMessages((prev) =>
        prev.map((msg) => {
          if (!msg.toolExecutions) return msg;

          const match = msg.toolExecutions.find(
            (e) => e.call.toolCallId === data.toolCallId,
          );
          if (!match) return msg;

          match.result = {
            stdout: data.output?.stdout || "",
            stderr: data.output?.stderr || "",
            error: data.output?.error || null,
            executionTimeMs: data.output?.executionTimeMs || 0,
          };

          return { ...msg, toolExecutions: [...msg.toolExecutions] };
        }),
      );
    };

    window.sidebarAPI.onChatResponse(handleChatResponse);
    window.sidebarAPI.onMessagesUpdated(handleMessagesUpdated);
    window.sidebarAPI.onSandboxProgress(handleSandboxProgress);

    window.sidebarAPI.onToolCall(handleToolCall);
    window.sidebarAPI.onToolResult(handleToolResult);

    return () => {
      window.sidebarAPI.removeChatResponseListener();
      window.sidebarAPI.removeMessagesUpdatedListener();
      window.sidebarAPI.removeSandboxProgressListener();
      window.sidebarAPI.removeToolCallListener();
      window.sidebarAPI.removeToolResultListener();
    };
  }, [refreshSandboxFiles]);

  const value: ChatContextType = {
    messages,
    isLoading,
    sandboxFiles,
    sandboxStage,
    sandboxDetail,
    sendMessage,
    clearChat,
    uploadFiles,
    getPageContent,
    getPageText,
    getCurrentUrl,
  };

  return <ChatContext.Provider value={value}>{children}</ChatContext.Provider>;
};
