import type { Router } from "./router.js";

const HEALTH_CHECK_TIMEOUT_MS = 2_000;

interface HealthResponse {
  status: string;
  activeSessions: number;
}

/**
 * Start a periodic health check loop that pings each backend.
 */
export function startHealthCheckLoop(
  router: Router,
  intervalMs: number = 10_000,
): NodeJS.Timeout {
  const check = async (): Promise<void> => {
    for (const backend of router.getBackends()) {
      try {
        const controller = new AbortController();
        const timer = setTimeout(
          () => controller.abort(),
          HEALTH_CHECK_TIMEOUT_MS,
        );

        const res = await fetch(`${backend.url}/health`, {
          signal: controller.signal,
        });
        clearTimeout(timer);

        if (res.ok) {
          const data = (await res.json()) as HealthResponse;
          router.updateBackendHealth(backend.url, true, data.activeSessions);
        } else {
          router.updateBackendHealth(backend.url, false, 0);
        }
      } catch {
        router.updateBackendHealth(backend.url, false, 0);
      }
    }
  };

  // Run immediately, then on interval
  check();
  return setInterval(check, intervalMs);
}
