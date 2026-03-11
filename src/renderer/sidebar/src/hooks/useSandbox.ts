import { useState, useCallback } from "react";

interface UseSandboxReturn {
  sandboxFiles: string[];
  sandboxStage: string | null;
  sandboxDetail: string | undefined;
  setSandboxStage: (stage: string) => void;
  setSandboxDetail: (detail?: string) => void;
  refreshSandboxFiles: () => Promise<void>;
  uploadFiles: (files: File[]) => Promise<void>;
  clearSandbox: () => Promise<void>;
}

export function useSandbox(): UseSandboxReturn {
  const [sandboxFiles, setSandboxFiles] = useState<string[]>([]);
  const [sandboxStage, setSandboxStage] = useState<string | null>(null);
  const [sandboxDetail, setSandboxDetail] = useState<string | undefined>(
    undefined,
  );

  const refreshSandboxFiles = useCallback(async () => {
    try {
      const files = await window.sidebarAPI.listSandboxFiles();
      setSandboxFiles(files || []);
    } catch {
      // sandbox might not be available
    }
  }, []);

  const uploadFiles = useCallback(
    async (files: File[]) => {
      const MAX_FILE_SIZE = 50 * 1024 * 1024; // 50 MB
      for (const file of files) {
        if (file.size > MAX_FILE_SIZE) {
          console.warn(`Skipping "${file.name}": exceeds 50 MB limit`);
          continue;
        }
        const buffer = await file.arrayBuffer();
        await window.sidebarAPI.uploadFile(file.name, new Uint8Array(buffer));
      }
      await refreshSandboxFiles();
    },
    [refreshSandboxFiles],
  );

  const clearSandbox = useCallback(async () => {
    await window.sidebarAPI.clearSandbox();
    setSandboxFiles([]);
  }, []);

  return {
    sandboxFiles,
    sandboxStage,
    sandboxDetail,
    setSandboxStage,
    setSandboxDetail,
    refreshSandboxFiles,
    uploadFiles,
    clearSandbox,
  };
}
