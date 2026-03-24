import { app, BrowserWindow } from "electron";
import { electronApp } from "@electron-toolkit/utils";
import * as dotenv from "dotenv";
import { join } from "path";
import { Window } from "./Window";
import { AppMenu } from "./Menu";
import { EventManager } from "./EventManager";
import { RemotePythonSandbox } from "./sandbox/RemotePythonSandbox";
import type { ISandbox } from "../common/types";

dotenv.config({ path: join(__dirname, "../../.env") });

let mainWindow: Window | null = null;
let eventManager: EventManager | null = null;
let menu: AppMenu | null = null;
let sandbox: ISandbox | null = null;

const DEFAULT_SANDBOX_URL = "http://localhost:8080";

async function createSandbox(): Promise<ISandbox | null> {
  const serviceUrl = process.env.SANDBOX_SERVICE_URL || DEFAULT_SANDBOX_URL;
  console.log("[sandbox] Connecting to sandbox service at", serviceUrl);
  try {
    return await RemotePythonSandbox.create(serviceUrl);
  } catch (err) {
    console.error("[sandbox] Failed to connect:", err);
    console.error("[sandbox] Code execution will be unavailable. Run 'pnpm sandbox:up' to start the service.");
    return null;
  }
}

const createWindow = (sb: ISandbox | null): Window => {
  const window = new Window(sb ?? undefined);
  menu = new AppMenu(window);
  eventManager = new EventManager(window, sb ?? undefined);
  return window;
};

app.whenReady().then(async () => {
  electronApp.setAppUserModelId("com.electron");

  sandbox = await createSandbox();
  mainWindow = createWindow(sandbox);

  app.on("activate", async () => {
    // On macOS it's common to re-create a window in the app when the
    // dock icon is clicked and there are no other windows open.
    if (BrowserWindow.getAllWindows().length === 0) {
      if (!sandbox) {
        sandbox = await createSandbox();
      }
      mainWindow = createWindow(sandbox);
    }
  });
});

app.on("window-all-closed", () => {
  if (eventManager) {
    eventManager.cleanup();
    eventManager = null;
  }

  if (sandbox) {
    sandbox.destroy();
    sandbox = null;
  }

  if (mainWindow) {
    mainWindow = null;
  }
  if (menu) {
    menu = null;
  }

  if (process.platform !== "darwin") {
    app.quit();
  }
});
