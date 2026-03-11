import { useEffect } from "react";
import type {
  ToolCall,
  ToolResult,
  ChatResponse,
} from "../../../../common/types";
import type { Message, ToolExecution } from "../types/chat";
import {
  convertCoreMessages,
  type CoreMessage,
} from "../utils/convertCoreMessages";

interface UseChatEventsParams {
  setMessages: React.Dispatch<React.SetStateAction<Message[]>>;
  setIsLoading: React.Dispatch<React.SetStateAction<boolean>>;
  setSandboxStage: (stage: string) => void;
  setSandboxDetail: (detail?: string) => void;
  refreshSandboxFiles: () => Promise<void>;
}

export function useChatEvents({
  setMessages,
  setIsLoading,
  setSandboxStage,
  setSandboxDetail,
  refreshSandboxFiles,
}: UseChatEventsParams): void {
  useEffect(() => {
    const handleChatResponse = (data: ChatResponse): void => {
      if (data.isComplete) {
        setIsLoading(false);
        refreshSandboxFiles();
      }
    };

    const handleMessagesUpdated = (updatedMessages: CoreMessage[]): void => {
      setMessages(convertCoreMessages(updatedMessages));
    };

    const handleSandboxProgress = (stage: string, detail?: string): void => {
      setSandboxStage(stage);
      setSandboxDetail(detail);
    };

    const handleToolCall = (data: ToolCall): void => {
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

    const handleToolResult = (data: ToolResult): void => {
      setMessages((prev) =>
        prev.map((msg) => {
          if (!msg.toolExecutions) return msg;

          const match = msg.toolExecutions.find(
            (e) => e.call.toolCallId === data.toolCallId,
          );
          if (!match) return msg;

          match.result =
            data.output && typeof data.output === "object"
              ? (data.output as Record<string, unknown>)
              : {};

          return { ...msg, toolExecutions: [...msg.toolExecutions] };
        }),
      );
    };

    window.sidebarAPI.onChatResponse(handleChatResponse);
    window.sidebarAPI.onMessagesUpdated(handleMessagesUpdated);
    window.sidebarAPI.onSandboxProgress(handleSandboxProgress);
    window.sidebarAPI.onToolCall(handleToolCall);
    window.sidebarAPI.onToolResult(handleToolResult);

    return (): void => {
      window.sidebarAPI.removeChatResponseListener();
      window.sidebarAPI.removeMessagesUpdatedListener();
      window.sidebarAPI.removeSandboxProgressListener();
      window.sidebarAPI.removeToolCallListener();
      window.sidebarAPI.removeToolResultListener();
    };
  }, [
    setMessages,
    setIsLoading,
    setSandboxStage,
    setSandboxDetail,
    refreshSandboxFiles,
  ]);
}
