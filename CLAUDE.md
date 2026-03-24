# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

Blueberry Browser is an Electron + React desktop browser with an AI-powered sidebar that can analyze data, execute Python code in a sandbox, and discuss web pages. It uses the Vercel AI SDK with OpenAI/Anthropic models.

## Commands

```bash
pnpm install          # Install dependencies
pnpm dev              # Run app in development mode
pnpm build            # Type check + build
pnpm lint             # Run ESLint
pnpm format           # Run Prettier
pnpm typecheck        # Run all type checks (node + web)
pnpm typecheck:node   # Type check main + preload (tsconfig.node.json)
pnpm typecheck:web    # Type check renderer (tsconfig.web.json)
pnpm build:mac        # Build for macOS distribution
pnpm build:win        # Build for Windows distribution
pnpm build:linux      # Build for Linux distribution
```

## Architecture

Three-process Electron app with two separate React renderer apps:

```
Main Process (Node.js)
├── index.ts           → App entry, creates PythonSandbox singleton
├── Window.ts          → BrowserWindow + manages TopBar/SideBar/Tab views
├── Tab.ts             → WebContentsView wrapper for browser tabs
├── TopBar.ts          → Navigation bar view
├── SideBar.ts         → AI chat sidebar view, instantiates LLMClient
├── LLMClient.ts       → Vercel AI SDK streaming, defines execute_python tool
├── EventManager.ts    → All IPC handler registrations
└── sandbox/
    └── RemotePythonSandbox.ts → HTTP client to the sandbox-controller service

Renderer (two independent React apps, each with own Vite config entry)
├── topbar/            → Tab bar, address bar, navigation buttons
└── sidebar/           → AI chat UI, file uploads, code execution blocks

Preload (IPC bridges, one per renderer)
├── topbar.ts          → Exposes tab/navigation APIs
└── sidebar.ts         → Exposes chat, sandbox, file upload APIs
```

### Key Communication Flow

Renderer → Preload → Main Process (IPC invoke/on):
- Tab ops: `create-tab`, `close-tab`, `switch-tab`, `navigate-to`, `go-back`, `go-forward`, `reload`
- Chat: `sidebar-chat-message`, `sidebar-clear-chat`, `sidebar-get-messages`
- Sandbox: `sandbox-upload-file`, `sandbox-list-files`, `sandbox-clear`
- Main pushes events to renderer: `chat-response`, `sandbox-progress`, `sandbox-tool-call`, `sandbox-tool-result`

### Shared Code

- `src/common/types.ts` — Types shared between main and renderer (ExecutionResult, ToolCall, ToolResult, ChatRequest)
- `src/renderer/common/` — Shared React components, hooks, and utilities across both renderer apps

### Path Aliases (tsconfig.web.json / electron.vite.config.ts)

- `@renderer/*` → `src/renderer/src/*`
- `@common/*` → `src/renderer/common/*`

## Environment

Requires a `.env` file with `OPENAI_API_KEY` or `ANTHROPIC_API_KEY`. See `.env.example`.

## Tech Stack

- **Package manager:** pnpm
- **Build:** electron-vite (Electron 37 + Vite 7)
- **Language:** TypeScript 5.8
- **UI:** React 19, Tailwind CSS 3.4
- **AI:** Vercel AI SDK v5 (`ai`, `@ai-sdk/openai`, `@ai-sdk/anthropic`)
- **Distribution:** electron-builder

## Python Sandbox (Remote Containerized)

The LLM's `execute_python` tool runs user code via a remote sandbox service:

### Architecture

```
Electron App → HTTP → sandbox-controller (K8s Deployment)
                        ├── Session state + files in memory
                        ├── Warm Pod Pool Manager
                        └── K8s API → ephemeral gVisor worker pods
                              └── sandbox-worker (one-shot: execute → exit)
```

### Components

- **`sandbox-controller/`** — Fastify API server that manages sessions and dispatches executions
  - `EXECUTION_MODE=k8s`: creates ephemeral gVisor pods per execution via warm pool
  - `EXECUTION_MODE=local`: spawns Python directly (for Docker Compose local dev)
- **`sandbox-worker/`** — Minimal one-shot container (Python + Node.js). Accepts a single `/execute` request, runs the code, returns results, exits.
- **`k8s/`** — Kubernetes manifests: namespace, RuntimeClass (gVisor), RBAC, NetworkPolicy, controller Deployment+Service

### Isolation Model (K8s mode)

- Each code execution runs in its own ephemeral pod with `runtimeClassName: gvisor`
- gVisor provides kernel-level syscall isolation (user-space kernel)
- NetworkPolicy denies all egress from worker pods (no network for user code)
- Worker pods: `runAsNonRoot`, `allowPrivilegeEscalation: false`
- Resource limits: 512Mi memory, 1 CPU per execution
- Warm pod pool (default 3) for near-zero latency; replenished automatically

### Local Development

```bash
docker compose up     # Runs sandbox-controller with EXECUTION_MODE=local
```

### Configuration

Key env vars for the controller: `EXECUTION_MODE`, `K8S_NAMESPACE`, `WORKER_IMAGE`, `RUNTIME_CLASS_NAME`, `POOL_TARGET_SIZE`, `POOL_MAX_SIZE`, `EXECUTION_TIMEOUT_MS`, `SESSION_TIMEOUT_MS`
