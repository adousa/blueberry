import type { Message, ToolCall, ToolExecution } from "../types/chat";

export interface CoreMessage {
  role?: string;
  content?: string | ContentPart[];
}

interface ContentPart {
  type: string;
  text?: string;
  toolCallId?: string;
  toolName?: string;
  input?: unknown;
  args?: unknown;
  output?: Record<string, unknown>;
  result?: Record<string, unknown>;
}

export function convertCoreMessages(coreMessages: CoreMessage[]): Message[] {
  if (!Array.isArray(coreMessages)) return [];

  const messages: Message[] = [];
  const toolExecutionsByAssistant = new Map<number, ToolExecution[]>();

  for (let i = 0; i < coreMessages.length; i++) {
    const msg = coreMessages[i];
    if (!msg || !msg.role) continue;
    if (msg.role === "system") continue;

    if (msg.role === "user") {
      messages.push({
        id: `msg-${i}`,
        role: "user",
        content: extractUserText(msg),
        timestamp: Date.now(),
      });
    } else if (msg.role === "assistant") {
      const { text, toolCalls } = extractAssistantContent(msg);
      const executions: ToolExecution[] = toolCalls.map((tc) => ({ call: tc }));

      if (executions.length > 0) {
        toolExecutionsByAssistant.set(messages.length, executions);
      }

      messages.push({
        id: `msg-${i}`,
        role: "assistant",
        content: text,
        timestamp: Date.now(),
        toolExecutions: executions.length > 0 ? executions : undefined,
      });
    } else if (msg.role === "tool") {
      applyToolResults(msg, toolExecutionsByAssistant);
    }
  }

  return messages;
}

function extractUserText(msg: CoreMessage): string {
  if (typeof msg.content === "string") return msg.content;
  if (Array.isArray(msg.content)) {
    const textPart = msg.content.find((p) => p.type === "text");
    return textPart?.text || "";
  }
  return "";
}

function extractAssistantContent(msg: CoreMessage): {
  text: string;
  toolCalls: ToolCall[];
} {
  if (typeof msg.content === "string") {
    return { text: msg.content, toolCalls: [] };
  }

  let text = "";
  const toolCalls: ToolCall[] = [];

  if (Array.isArray(msg.content)) {
    for (const part of msg.content) {
      if (part.type === "text") {
        text += part.text || "";
      } else if (part.type === "tool-call") {
        toolCalls.push({
          toolCallId: part.toolCallId || "",
          toolName: part.toolName || "",
          input: part.input || part.args,
        });
      }
    }
  }

  return { text, toolCalls };
}

function applyToolResults(
  msg: CoreMessage,
  toolExecutionsByAssistant: Map<number, ToolExecution[]>,
): void {
  const content = msg.content;
  const results: ContentPart[] = Array.isArray(content) ? content : [];

  for (const result of results) {
    if (!result?.toolCallId) continue;

    toolExecutionsByAssistant.forEach((execs) => {
      const match = execs.find(
        (e) => e.call.toolCallId === result.toolCallId && !e.result,
      );
      if (!match) return;

      const output = result.output || result.result;
      if (output) {
        match.result = output;
      }
    });
  }
}
