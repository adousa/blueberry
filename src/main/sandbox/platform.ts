import { execFileSync, execFile } from "child_process";
import { existsSync, realpathSync } from "fs";
import { join } from "path";
import { platform } from "os";
import { app } from "electron";

export interface SpawnConfig {
  command: string;
  args: string[];
  env: Record<string, string>;
  sandboxed: boolean;
}

const CORE_PACKAGES = [
  "pandas",
  "openpyxl",
  "xlrd",
  "numpy",
  "scipy",
  "requests",
];

export function findPython(): string | null {
  for (const cmd of ["python3", "python"]) {
    try {
      const version = execFileSync(cmd, ["--version"], {
        encoding: "utf-8",
        timeout: 5000,
      }).trim();
      const match = version.match(/Python (\d+)\.(\d+)/);
      if (match && parseInt(match[1]) >= 3 && parseInt(match[2]) >= 8) {
        return cmd;
      }
    } catch {
      continue;
    }
  }
  return null;
}

function getVenvDir(): string {
  return join(app.getPath("userData"), "sandbox-venv");
}

function getVenvPython(venvDir: string): string {
  return platform() === "win32"
    ? join(venvDir, "Scripts", "python.exe")
    : join(venvDir, "bin", "python3");
}

function getVenvPip(venvDir: string): string {
  return platform() === "win32"
    ? join(venvDir, "Scripts", "pip.exe")
    : join(venvDir, "bin", "pip3");
}

function isVenvReady(venvDir: string): boolean {
  const pythonBin = getVenvPython(venvDir);
  if (!existsSync(pythonBin)) return false;

  try {
    const result = execFileSync(
      pythonBin,
      ["-c", "import pandas, openpyxl; print('ok')"],
      { encoding: "utf-8", timeout: 10000 }
    ).trim();
    return result === "ok";
  } catch {
    return false;
  }
}

type VenvProgressFn = (stage: string, detail?: string) => void;

/**
 * Ensures a virtual environment with core data-science packages exists.
 * Creates and installs on first run; reuses on subsequent launches.
 * Returns the path to the venv's Python binary.
 */
export async function ensureVenv(
  systemPython: string,
  onProgress?: VenvProgressFn
): Promise<string> {
  const venvDir = getVenvDir();
  const venvPython = getVenvPython(venvDir);

  if (isVenvReady(venvDir)) {
    console.log("[sandbox] Venv already set up at", venvDir);
    return venvPython;
  }

  onProgress?.("creating-venv", "Creating isolated Python environment...");
  console.log("[sandbox] Creating venv at", venvDir);

  await execAsync(systemPython, ["-m", "venv", "--clear", venvDir]);

  onProgress?.("installing-packages", "Installing data analysis packages...");
  console.log("[sandbox] Installing packages:", CORE_PACKAGES.join(", "));

  const pip = getVenvPip(venvDir);
  await execAsync(pip, [
    "install",
    "--disable-pip-version-check",
    "--no-input",
    ...CORE_PACKAGES,
  ]);

  console.log("[sandbox] Venv setup complete");
  return venvPython;
}

function execAsync(cmd: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      cmd,
      args,
      { encoding: "utf-8", timeout: 300_000, maxBuffer: 10 * 1024 * 1024 },
      (err, stdout, stderr) => {
        if (err) {
          console.error("[sandbox] exec error:", stderr || err.message);
          reject(err);
        } else {
          resolve(stdout);
        }
      }
    );
  });
}

function resolvePythonHome(pythonCmd: string): string | null {
  try {
    return execFileSync(
      pythonCmd,
      ["-c", "import sys; print(sys.prefix)"],
      { encoding: "utf-8", timeout: 5000 }
    ).trim();
  } catch {
    return null;
  }
}

function getStrippedEnv(sandboxDir: string): Record<string, string> {
  const env: Record<string, string> = {
    // TODO: try to restrict and not pass all paths to the sandboxed process
    PATH: process.env.PATH || "/usr/bin:/usr/local/bin",
    HOME: sandboxDir,
    TMPDIR: sandboxDir,
    // Prevent Python from writing .pyc bytecode cache files to disk
    PYTHONDONTWRITEBYTECODE: "1",
    // Disable output buffering so print() results stream to the app in real-time
    PYTHONUNBUFFERED: "1",
  };
  if (platform() === "win32") {
    env.SYSTEMROOT = process.env.SYSTEMROOT || "C:\\Windows";
    env.PATHEXT = ".COM;.EXE;.BAT;.CMD;.PY";
  }
  return env;
}

function buildMacOSSandboxProfile(
  projectDir: string,
  pythonCmd: string
): string {
  const readPaths = new Set<string>([
    "/usr",
    "/Library/Frameworks",
    "/Library/Apple",
    "/opt",
    "/private/var/folders",
    "/private/tmp",
    "/private/etc/ssl",
    "/private/etc/apache2",
    "/dev",
    "/System",
    "/bin",
    "/sbin",
    projectDir,
  ]);

  // Include the app's venv directory for reading
  const venvDir = getVenvDir();
  if (existsSync(venvDir)) {
    try {
      readPaths.add(realpathSync(venvDir));
    } catch {
      readPaths.add(venvDir);
    }
  }

  // Resolve the real Python binary so its Cellar/Framework path is readable
  try {
    const realPath = realpathSync(pythonCmd);
    const parts = realPath.split("/");
    if (parts.length > 2) {
      readPaths.add("/" + parts[1] + "/" + parts[2]);
    }
  } catch {
    // best-effort
  }

  // Add Python's sys.prefix (where stdlib + dylibs live)
  const pyHome = resolvePythonHome(pythonCmd);
  if (pyHome) {
    try {
      readPaths.add(realpathSync(pyHome));
    } catch {
      readPaths.add(pyHome);
    }
  }

  const subpathEntries = Array.from(readPaths)
    .map((p) => `  (subpath "${p}")`)
    .join("\n");

  return `(version 1)
(deny default)

(allow process-exec)
(allow process-fork)

(allow sysctl-read)
(allow signal (target self))

(allow mach-lookup
  (global-name "com.apple.system.logger")
  (global-name "com.apple.system.notification_center")
  (global-name "com.apple.CoreServices.coreservicesd")
  (global-name "com.apple.SecurityServer")
)

(allow file-ioctl (literal "/dev/tty"))
(allow file-read-metadata)
(allow file-read-xattr)

(allow file-read-data
  (literal "/")
${subpathEntries}
)

(allow file-map-executable
${subpathEntries}
)

(allow file-write*
  (subpath "${projectDir}")
  (subpath "/dev")
)
`;
}

export function getSpawnConfig(
  pythonCmd: string,
  scriptPath: string,
  sandboxDir: string
): SpawnConfig {
  const env = getStrippedEnv(sandboxDir);

  if (platform() === "darwin") {
    try {
      execFileSync("which", ["sandbox-exec"], { encoding: "utf-8" });
      const profile = buildMacOSSandboxProfile(sandboxDir, pythonCmd);
      return {
        command: "sandbox-exec",
        args: ["-p", profile, pythonCmd, "-I", "-u", scriptPath],
        env,
        sandboxed: true,
      };
    } catch {
      // sandbox-exec not available, fall through
    }
  }
  // TODO: add support for Windows and linux
  return {
    command: pythonCmd,
    args: ["-I", "-u", scriptPath],
    env,
    sandboxed: false,
  };
}
