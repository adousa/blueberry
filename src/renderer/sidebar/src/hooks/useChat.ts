import { useContext } from "react";
import type { ChatContextType } from "../types/chat";
import { ChatContext } from "../contexts/chatContextValue";

export const useChat = (): ChatContextType => {
  const context = useContext(ChatContext);
  if (!context) {
    throw new Error("useChat must be used within a ChatProvider");
  }
  return context;
};
