import { readFileSync } from "node:fs";

const VENV_PATH = process.env.VENV_PATH || "/opt/venv";
const SKIP_GVISOR_CHECK = process.env.SKIP_GVISOR_CHECK === "true";

export interface SpawnConfig {
  command: string;
  args: string[];
  env: Record<string, string>;
}

/**
 * Detect whether the process is running inside a gVisor sandbox
 * by checking /proc/version for the gVisor kernel signature.
 */
export function isRunningUnderGVisor(): boolean {
  try {
    const version = readFileSync("/proc/version", "utf-8");
    return version.includes("gVisor");
  } catch {
    return false;
  }
}

/**
 * Assert that gVisor is active. Call at startup — refuses to proceed
 * if code would run without kernel-level isolation.
 */
export function assertGVisorRuntime(): void {
  if (SKIP_GVISOR_CHECK) {
    console.warn(
      "[security] SKIP_GVISOR_CHECK is set — running WITHOUT gVisor isolation. " +
      "Do NOT use this in production.",
    );
    return;
  }

  if (!isRunningUnderGVisor()) {
    console.error(
      "[security] FATAL: gVisor runtime not detected. " +
      "This service must run under gVisor (runsc) for kernel isolation. " +
      "Set SKIP_GVISOR_CHECK=true for local development only.",
    );
    process.exit(1);
  }

  console.log("[security] gVisor runtime detected — kernel isolation active.");
}

/**
 * Build the spawn configuration for Python execution.
 *
 * Isolation is provided by gVisor (runsc) at the container level —
 * syscall interception, filesystem boundaries, and network isolation
 * are all handled by the container runtime. Inside the container we
 * run Python directly with restricted env and `-I` (isolated mode).
 *
 * @param scriptName - The script filename (e.g. `__exec_<uuid>.py`)
 * @param workspaceDir - The host path to the session workspace directory
 */
export function getSpawnConfig(
  scriptName: string,
  workspaceDir: string,
): SpawnConfig {
  const pythonBin = `${VENV_PATH}/bin/python3`;
  const scriptPath = `${workspaceDir}/${scriptName}`;

  return {
    command: pythonBin,
    args: ["-I", "-u", scriptPath],
    env: {
      HOME: workspaceDir,
      PYTHONDONTWRITEBYTECODE: "1",
      PYTHONUNBUFFERED: "1",
      PATH: `${VENV_PATH}/bin:/usr/bin:/bin`,
    },
  };
}
