export const config = {
  /** "k8s" for Kubernetes pod-per-execution, "local" for direct Python spawn */
  mode: (process.env.EXECUTION_MODE || "k8s") as "k8s" | "local",

  k8s: {
    namespace: process.env.K8S_NAMESPACE || "blueberry-sandbox",
    workerImage: process.env.WORKER_IMAGE || "blueberry-sandbox-worker:latest",
    runtimeClassName: process.env.RUNTIME_CLASS_NAME ?? "gvisor",
    imagePullPolicy: (process.env.WORKER_IMAGE_PULL_POLICY || "IfNotPresent") as "Always" | "Never" | "IfNotPresent",
    poolTargetSize: parseInt(process.env.POOL_TARGET_SIZE || "3", 10),
    poolMaxSize: parseInt(process.env.POOL_MAX_SIZE || "10", 10),
    replenishIntervalMs: parseInt(process.env.POOL_REPLENISH_INTERVAL_MS || "2000", 10),
    /** Max time to wait for a pod to become ready */
    podReadyTimeoutMs: parseInt(process.env.POD_READY_TIMEOUT_MS || "15000", 10),
    /** Worker pod resource limits */
    resources: {
      limits: {
        memory: process.env.WORKER_MEMORY_LIMIT || "512Mi",
        cpu: process.env.WORKER_CPU_LIMIT || "1",
      },
      requests: {
        memory: process.env.WORKER_MEMORY_REQUEST || "256Mi",
        cpu: process.env.WORKER_CPU_REQUEST || "250m",
      },
    },
  },

  local: {
    venvPath: process.env.VENV_PATH || "/opt/venv",
    sessionsRoot: process.env.SESSIONS_ROOT || "/tmp/sandbox-sessions",
  },

  execution: {
    timeoutMs: parseInt(process.env.EXECUTION_TIMEOUT_MS || "30000", 10),
    maxOutputBytes: parseInt(process.env.MAX_OUTPUT_BYTES || "50000", 10),
    /** Max time to wait for a worker pod to respond (includes pod acquisition + execution) */
    workerRequestTimeoutMs: parseInt(process.env.WORKER_REQUEST_TIMEOUT_MS || "60000", 10),
  },

  session: {
    timeoutMs: parseInt(process.env.SESSION_TIMEOUT_MS || "1800000", 10),
    maxFilePayloadBytes: parseInt(
      process.env.MAX_FILE_PAYLOAD_BYTES || String(50 * 1024 * 1024),
      10,
    ),
  },

  server: {
    port: parseInt(process.env.PORT || "8080", 10),
    host: process.env.HOST || "0.0.0.0",
  },
};
