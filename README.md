# Blueberry Browser

An Electron-based browser with an AI-powered sidebar that can analyze data, execute Python code, and discuss web pages.

https://github.com/user-attachments/assets/bbf939e2-d87c-4c77-ab7d-828259f6d28d

---

## Overview

Blueberry Browser is built with Electron + React and features an integrated AI chat sidebar. The sidebar connects to OpenAI/Anthropic models and can take screenshots of the active tab, extract page content, and hold conversations about what the user is browsing.

### Python Sandbox (New)


https://github.com/user-attachments/assets/100c4b7c-5ba5-45d1-a017-6a0d6312df56


The headline feature: a **sandboxed Python execution environment** that gives the LLM the ability to write and run real Python code. This transforms the browser from a "chat about pages" tool into a "compute and analyze" tool.

**What it does:**
- Users can upload CSV, Excel, JSON, or any data file directly into the chat (drag-and-drop or file picker)
- The LLM receives an `execute_python` tool with pandas, numpy, scipy, openpyxl, xlrd, and requests pre-installed
- When the user asks a data question, the LLM writes Python code, executes it in a secure sandbox, reads the output, and responds with verified results
- The chat UI shows collapsible code execution blocks with syntax-highlighted code, stdout, stderr, and execution timing

**Why it matters:**
LLMs are unreliable at math, statistics, and data aggregation. By giving the model a code execution tool, answers are computed by real Python rather than hallucinated — the same approach used by ChatGPT's Code Interpreter / Advanced Data Analysis.

---

## Architecture

```
Renderer (React)              Preload (IPC bridge)           Main Process
┌──────────────────┐         ┌───────────────────┐         ┌─────────────────────┐
│ Chat.tsx          │ ──IPC──▶│ sidebar.ts        │ ──IPC──▶│ EventManager.ts     │
│ - File drag/drop  │         │ - uploadFile      │         │ - sandbox-upload    │
│ - Code blocks     │         │ - listSandboxFiles│         │ - sandbox-list      │
│ - Sandbox banner  │         │ - clearSandbox    │         │ - sandbox-clear     │
│                   │         │ - onToolCall      │         │ - sandbox-progress  │
│ ChatContext.tsx    │         │ - onToolResult    │         │                     │
│ - sandbox state   │         │ - onSandboxProgress│        │ LLMClient.ts        │
│ - file uploads    │         └───────────────────┘         │ - execute_python    │
│ - tool events     │                                       │ - fullStream proc.  │
└──────────────────┘                                        │                     │
                                                            │ PythonSandbox.ts    │
                                                            │ - session temp dir  │
                                                            │ - spawn + capture   │
                                                            │                     │
                                                            │ platform.ts         │
                                                            │ - findPython()      │
                                                            │ - ensureVenv()      │
                                                            │ - sandbox-exec      │
                                                            └─────────┬───────────┘
                                                                      │
                                                                      ▼
                                                            ┌─────────────────────┐
                                                            │ Python venv         │
                                                            │ (userData dir)      │
                                                            │ pandas, numpy,      │
                                                            │ scipy, openpyxl,    │
                                                            │ xlrd, requests      │
                                                            └─────────────────────┘
```

### Key Modules

| Module | Path | Purpose |
|--------|------|---------|
| **PythonSandbox** | `src/main/sandbox/PythonSandbox.ts` | Execution engine — manages session temp directories, spawns Python processes, captures output, enforces timeouts |
| **Platform** | `src/main/sandbox/platform.ts` | Cross-platform Python discovery, virtual environment creation, macOS `sandbox-exec` integration |
| **LLMClient** | `src/main/LLMClient.ts` | Vercel AI SDK integration — defines the `execute_python` tool, processes `fullStream` events for tool calls and text |
| **EventManager** | `src/main/EventManager.ts` | IPC handlers for file upload, file listing, sandbox clearing, and progress forwarding |
| **ChatContext** | `src/renderer/sidebar/src/contexts/ChatContext.tsx` | React state management for sandbox files, progress stages, tool call/result events |
| **Chat** | `src/renderer/sidebar/src/components/Chat.tsx` | UI components — file drag-and-drop, code execution blocks, sandbox loading banner, error boundary |

---

## Security

The sandbox is designed with defense-in-depth:

| Layer | Mechanism |
|-------|-----------|
| **Filesystem isolation** | Each session runs in `/tmp/blueberry-sandbox-<uuid>`. Temp scripts are deleted after execution. |
| **Stripped environment** | Only `PATH`, `HOME`, and `TMPDIR` (all pointing to sandbox dir) are passed to the child process. No user environment variables are leaked. |
| **macOS sandbox-exec** | On macOS, code runs inside a deny-default Seatbelt profile. Only system Python paths are readable; only the session directory is writable. |
| **Python -I flag** | Isolated mode ignores `PYTHONPATH` and user site-packages. |
| **Resource limits** | 30-second execution timeout, 50 KB stdout/stderr cap. Processes are SIGKILL'd on exceed. |
| **Filename sanitization** | Uploaded filenames are stripped to `[a-zA-Z0-9._-]` to prevent path traversal. |

---

## Prerequisites

- **Node.js** 18+
- **pnpm** (package manager)
- **Python 3.8+** (for the sandbox feature — detected automatically on PATH). In a future release, the app will bundle [python-build-standalone](https://github.com/indygreg/python-build-standalone) so users won't need Python installed on their system.
- An **OpenAI** or **Anthropic** API key

On first launch, the sandbox automatically creates a virtual environment and installs data analysis packages. This takes ~30 seconds and is cached for subsequent launches.

## Project Setup

### Install dependencies
```bash
pnpm install
```

### Configure API keys

Create a `.env` file in the project root:

```env
OPENAI_API_KEY=sk-...
# or
ANTHROPIC_API_KEY=sk-ant-...
```

### Development
```bash
pnpm dev
```

### Build
```bash
pnpm build
```

---

## Usage

1. Launch the app with `pnpm dev`
2. Press **Cmd+E** (macOS) to toggle the AI sidebar
3. The sandbox initializes in the background — a banner shows progress on first launch
4. **Upload a file** by dragging it onto the chat input or clicking the paperclip icon
5. Ask a question about your data — the LLM will write and execute Python code to answer it

### Example prompts

- *"Here's our sales data. What's the average revenue by region?"*
- *"Clean this CSV — remove duplicates and fill missing values with the column median."*
- *"Run a t-test comparing Group A and Group B. Is the difference significant?"*
- *"Convert this Excel file to CSV with only the name, email, and date columns."*

---

## Project Structure

```
src/
├── main/
│   ├── index.ts              # App entry — creates sandbox singleton
│   ├── Window.ts             # Browser window management
│   ├── SideBar.ts            # Sidebar view + LLM client init
│   ├── LLMClient.ts          # AI model integration + tool definitions
│   ├── EventManager.ts       # IPC event handlers
│   ├── TopBar.ts             # Navigation bar
│   ├── Menu.ts               # App menu
│   └── sandbox/
│       ├── PythonSandbox.ts   # Python execution engine
│       └── platform.ts        # Python discovery + OS sandboxing
├── preload/
│   ├── sidebar.ts             # IPC bridge for sidebar
│   └── sidebar.d.ts           # TypeScript declarations
└── renderer/
    └── sidebar/
        └── src/
            ├── components/
            │   └── Chat.tsx           # Chat UI with file upload + code blocks
            └── contexts/
                └── ChatContext.tsx     # Sandbox state + tool event management
```
