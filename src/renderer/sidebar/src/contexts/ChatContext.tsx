import * as React from "react";
import { useEffect, useState, useCallback } from "react";

import type { Message, ChatContextType } from "../types/chat";
import { convertCoreMessages } from "../utils/convertCoreMessages";
import { useSandbox } from "../hooks/useSandbox";
import { usePageContent } from "../hooks/usePageContent";
import { useChatEvents } from "../hooks/useChatEvents";
import { ChatContext } from "./chatContextValue";

export type {
  ToolCall,
  ExecutionResult,
  ToolExecution,
  Message,
} from "../types/chat";

export const ChatProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const [messages, setMessages] = useState<Message[]>([]);
  const [isLoading, setIsLoading] = useState(false);

  const {
    sandboxFiles,
    sandboxStage,
    sandboxDetail,
    setSandboxStage,
    setSandboxDetail,
    refreshSandboxFiles,
    uploadFiles,
    clearSandbox,
  } = useSandbox();

  const { getPageContent, getPageText, getCurrentUrl } = usePageContent();

  useChatEvents({
    setMessages,
    setIsLoading,
    setSandboxStage,
    setSandboxDetail,
    refreshSandboxFiles,
  });

  useEffect(() => {
    const loadMessages = async (): Promise<void> => {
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

  const sendMessage = useCallback(async (content: string) => {
    setIsLoading(true);
    try {
      await window.sidebarAPI.sendChatMessage({
        message: content,
        messageId: Date.now().toString(),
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
      await clearSandbox();
      setMessages([]);
    } catch (error) {
      console.error("Failed to clear chat:", error);
    }
  }, [clearSandbox]);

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
