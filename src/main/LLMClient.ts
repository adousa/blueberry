import { WebContents } from "electron";
import {
  streamText,
  tool,
  jsonSchema,
  stepCountIs,
  type LanguageModel,
  type CoreMessage,
  type StreamTextResult,
  type ToolSet,
} from "ai";
import { openai } from "@ai-sdk/openai";
import { anthropic } from "@ai-sdk/anthropic";
import * as dotenv from "dotenv";
import { join } from "path";
import type { Window } from "./Window";
import type { PythonSandbox, ExecutionResult } from "./sandbox/PythonSandbox";

// Load environment variables from .env file
dotenv.config({ path: join(__dirname, "../../.env") });

interface ChatRequest {
  message: string;
  messageId: string;
}

interface StreamChunk {
  content: string;
  isComplete: boolean;
}

type LLMProvider = "openai" | "anthropic";

const DEFAULT_MODELS: Record<LLMProvider, string> = {
  openai: "gpt-5-mini-2025-08-07",
  anthropic: "claude-3-5-sonnet-20241022",
};

const MAX_CONTEXT_LENGTH = 4000;
const DEFAULT_TEMPERATURE = 0.7;

export class LLMClient {
  private readonly webContents: WebContents;
  private window: Window | null = null;
  private sandbox: PythonSandbox | null = null;
  private readonly provider: LLMProvider;
  private readonly modelName: string;
  private readonly model: LanguageModel | null;
  private messages: CoreMessage[] = [];

  constructor(webContents: WebContents) {
    this.webContents = webContents;
    this.provider = this.getProvider();
    this.modelName = this.getModelName();
    this.model = this.initializeModel();

    this.logInitializationStatus();
  }

  // Set the window reference after construction to avoid circular dependencies
  setWindow(window: Window): void {
    this.window = window;
  }

  setSandbox(sandbox: PythonSandbox): void {
    this.sandbox = sandbox;
  }

  private getProvider(): LLMProvider {
    const provider = process.env.LLM_PROVIDER?.toLowerCase();
    if (provider === "anthropic") return "anthropic";
    return "openai"; // Default to OpenAI
  }

  private getModelName(): string {
    return process.env.LLM_MODEL || DEFAULT_MODELS[this.provider];
  }

  private initializeModel(): LanguageModel | null {
    const apiKey = this.getApiKey();
    if (!apiKey) return null;

    switch (this.provider) {
      case "anthropic":
        return anthropic(this.modelName);
      case "openai":
        return openai(this.modelName);
      default:
        return null;
    }
  }

  private getApiKey(): string | undefined {
    switch (this.provider) {
      case "anthropic":
        return process.env.ANTHROPIC_API_KEY;
      case "openai":
        return process.env.OPENAI_API_KEY;
      default:
        return undefined;
    }
  }

  private logInitializationStatus(): void {
    if (this.model) {
      console.log(
        `✅ LLM Client initialized with ${this.provider} provider using model: ${this.modelName}`
      );
    } else {
      const keyName =
        this.provider === "anthropic" ? "ANTHROPIC_API_KEY" : "OPENAI_API_KEY";
      console.error(
        `❌ LLM Client initialization failed: ${keyName} not found in environment variables.\n` +
        `Please add your API key to the .env file in the project root.`
      );
    }
  }

  private getTools() {
    if (!this.sandbox || !this.sandbox.pythonAvailable) return undefined;

    const sandbox = this.sandbox;

    return {
      execute_python: tool({
        description:
          "Execute Python code in a sandboxed environment. " +
          "Variables persist between calls. " +
          "Use for data analysis, calculations, and file processing.",
        inputSchema: jsonSchema<{ code: string }>({
          type: "object" as const,
          properties: {
            code: {
              type: "string" as const,
              description: "Python code to execute",
            },
          },
          required: ["code"],
        }),
        execute: async ({ code }): Promise<ExecutionResult> => {
          console.log("[llm-tool] execute_python:", code.slice(0, 120));
          const result = await sandbox.execute(code);
          console.log(
            `[llm-tool] result: stdout=${result.stdout.length}c, stderr=${result.stderr.length}c, ` +
            `error=${result.error ? "yes" : "no"}, ${result.executionTimeMs}ms`
          );
          return result;
        },
      }),
    };
  }

  async sendChatMessage(request: ChatRequest): Promise<void> {
    try {
      // Get screenshot from active tab if available
      let screenshot: string | null = null;
      if (this.window) {
        const activeTab = this.window.activeTab;
        if (activeTab) {
          try {
            const image = await activeTab.screenshot();
            screenshot = image.toDataURL();
          } catch (error) {
            console.error("Failed to capture screenshot:", error);
          }
        }
      }

      // Build user message content with screenshot first, then text
      const userContent: any[] = [];

      // Add screenshot as the first part if available
      if (screenshot) {
        userContent.push({ type: "image", image: screenshot });
      }

      userContent.push({ type: "text", text: request.message });

      const userMessage: CoreMessage = {
        role: "user",
        content: userContent.length === 1 ? request.message : userContent,
      };

      this.messages.push(userMessage);

      // Send updated messages to renderer
      this.sendMessagesToRenderer();

      if (!this.model) {
        this.sendErrorMessage(
          request.messageId,
          "LLM service is not configured. Please add your API key to the .env file."
        );
        return;
      }

      const messages = await this.prepareMessagesWithContext(request);
      await this.streamResponse(messages, request.messageId);
    } catch (error) {
      console.error("Error in LLM request:", error);
      this.handleStreamError(error, request.messageId);
    }
  }

  clearMessages(): void {
    this.messages = [];
    this.sendMessagesToRenderer();
  }

  getMessages(): CoreMessage[] {
    return this.messages;
  }

  private sendMessagesToRenderer(): void {
    try {
      const serializable = JSON.parse(JSON.stringify(this.messages));
      this.webContents.send("chat-messages-updated", serializable);
    } catch {
      this.webContents.send("chat-messages-updated", this.messages);
    }
  }

  private async prepareMessagesWithContext(
    _request: ChatRequest
  ): Promise<CoreMessage[]> {
    let pageUrl: string | null = null;
    let pageText: string | null = null;

    if (this.window) {
      const activeTab = this.window.activeTab;
      if (activeTab) {
        pageUrl = activeTab.url;
        try {
          pageText = await activeTab.getTabText();
        } catch (error) {
          console.error("Failed to get page text:", error);
        }
      }
    }

    const systemPrompt = this.buildSystemPrompt(pageUrl, pageText);
    const sandboxFiles = this.sandbox?.listFiles() ?? [];
    console.log(
      `[llm] System prompt built. Sandbox files: [${sandboxFiles.join(", ")}], pythonAvailable: ${this.sandbox?.pythonAvailable}`
    );

    const systemMessage: CoreMessage = {
      role: "system",
      content: systemPrompt,
    };

    return [systemMessage, ...this.messages];
  }

  private buildSystemPrompt(
    url: string | null,
    pageText: string | null
  ): string {
    const parts: string[] = [
      "You are a helpful AI assistant integrated into a web browser.",
      "You can analyze and discuss web pages with the user.",
      "The user's messages may include screenshots of the current page as the first image.",
    ];

    if (this.sandbox?.pythonAvailable) {
      const files = this.sandbox.listFiles();

      parts.push(
        "\n## Python Code Execution",
        "You have a sandboxed Python environment with these packages: pandas, numpy, scipy, openpyxl, xlrd, requests.",
        "Use the execute_python tool for data analysis, calculations, and file processing.",
        "Variables persist between calls within the same session.",
        "Always use print() to output results -- there is no auto-display."
      );

      if (files.length > 0) {
        parts.push(
          `\n## User's Uploaded Files`,
          `The user has uploaded these files: ${files.join(", ")}`,
          "IMPORTANT: When the user refers to 'the file', 'the attachment', 'uploaded file', or 'the data', they mean these files.",
          "These files are in the current working directory. Access them by filename (e.g., pd.read_excel('sample_excel_file.xlsx')).",
          "Always use execute_python to read and process these files. Do NOT ask the user to re-upload or provide data manually."
        );
      }
    }

    if (url) {
      parts.push(`\nCurrent page URL: ${url}`);
    }

    if (pageText) {
      const truncatedText = this.truncateText(pageText, MAX_CONTEXT_LENGTH);
      parts.push(`\nPage content (text):\n${truncatedText}`);
    }

    parts.push(
      "\nPlease provide helpful, accurate, and contextual responses about the current webpage.",
      "If the user asks about specific content, refer to the page content and/or screenshot provided."
    );

    return parts.join("\n");
  }

  private truncateText(text: string, maxLength: number): string {
    if (text.length <= maxLength) return text;
    return text.substring(0, maxLength) + "...";
  }

  private async streamResponse(
    messages: CoreMessage[],
    messageId: string
  ): Promise<void> {
    if (!this.model) {
      throw new Error("Model not initialized");
    }

    const tools = this.getTools();

    const result = streamText({
      model: this.model,
      messages,
      temperature: DEFAULT_TEMPERATURE,
      maxRetries: 3,
      ...(tools
        ? {
          tools,
          stopWhen: stepCountIs(5),
        }
        : {}),
    });

    await this.processFullStream(result, messageId);
  }

  private async processFullStream<TOOLS extends ToolSet>(
    result: StreamTextResult<TOOLS, never>,
    messageId: string
  ): Promise<void> {
    let accumulatedText = "";
    const messageIndex = this.messages.length;

    this.messages.push({ role: "assistant", content: "" });

    for await (const part of result.fullStream) {
      switch (part.type) {
        case "text-delta": {
          accumulatedText += part.text;
          this.messages[messageIndex] = {
            role: "assistant",
            content: accumulatedText,
          };
          this.sendMessagesToRenderer();
          this.sendStreamChunk(messageId, {
            content: part.text,
            isComplete: false,
          });
          break;
        }

        case "tool-call": {
          console.log(
            `[llm] tool-call: ${part.toolName}`,
            JSON.stringify(part.input).slice(0, 100)
          );
          this.webContents.send("sandbox-tool-call", {
            toolCallId: part.toolCallId,
            toolName: part.toolName,
            input: part.input,
          });
          break;
        }

        case "tool-result": {
          console.log(`[llm] tool-result for: ${part.toolName}`);
          this.webContents.send("sandbox-tool-result", {
            toolCallId: part.toolCallId,
            toolName: part.toolName,
            output: part.output,
          });
          break;
        }
      }
    }

    const finalMessages = await result.response;
    this.messages.splice(messageIndex, 1);
    for (const msg of finalMessages.messages) {
      this.messages.push(msg as CoreMessage);
    }
    this.sendMessagesToRenderer();

    this.sendStreamChunk(messageId, {
      content: accumulatedText,
      isComplete: true,
    });
  }

  private handleStreamError(error: unknown, messageId: string): void {
    console.error("Error streaming from LLM:", error);
    const errorMessage = this.getErrorMessage(error);
    this.sendErrorMessage(messageId, errorMessage);
  }

  private getErrorMessage(error: unknown): string {
    if (!(error instanceof Error)) {
      return "An unexpected error occurred. Please try again.";
    }

    const message = error.message.toLowerCase();

    if (message.includes("401") || message.includes("unauthorized")) {
      return "Authentication error: Please check your API key in the .env file.";
    }

    if (message.includes("429") || message.includes("rate limit")) {
      return "Rate limit exceeded. Please try again in a few moments.";
    }

    if (
      message.includes("network") ||
      message.includes("fetch") ||
      message.includes("econnrefused")
    ) {
      return "Network error: Please check your internet connection.";
    }

    if (message.includes("timeout")) {
      return "Request timeout: The service took too long to respond. Please try again.";
    }

    return "Sorry, I encountered an error while processing your request. Please try again.";
  }

  private sendErrorMessage(messageId: string, errorMessage: string): void {
    this.sendStreamChunk(messageId, {
      content: errorMessage,
      isComplete: true,
    });
  }

  private sendStreamChunk(messageId: string, chunk: StreamChunk): void {
    this.webContents.send("chat-response", {
      messageId,
      content: chunk.content,
      isComplete: chunk.isComplete,
    });
  }
}
