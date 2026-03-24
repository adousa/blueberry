export interface BackendInfo {
  url: string;
  healthy: boolean;
  activeSessions: number;
  lastHealthCheck: number;
}

export class Router {
  private backends: BackendInfo[];
  private sessionMap: Map<string, string> = new Map();

  constructor(backendUrls: string[]) {
    this.backends = backendUrls.map((url) => ({
      url: url.replace(/\/+$/, ""),
      healthy: true, // assume healthy until first check
      activeSessions: 0,
      lastHealthCheck: 0,
    }));
  }

  /**
   * Select the healthy backend with the fewest active sessions.
   */
  selectBackend(): BackendInfo {
    const healthy = this.backends.filter((b) => b.healthy);
    if (healthy.length === 0) {
      throw new Error("No healthy backends available");
    }
    healthy.sort((a, b) => a.activeSessions - b.activeSessions);
    return healthy[0];
  }

  assignSession(sessionId: string, backendUrl: string): void {
    this.sessionMap.set(sessionId, backendUrl);
  }

  getBackendForSession(sessionId: string): string | null {
    return this.sessionMap.get(sessionId) ?? null;
  }

  removeSession(sessionId: string): void {
    this.sessionMap.delete(sessionId);
  }

  updateBackendHealth(
    url: string,
    healthy: boolean,
    activeSessions: number,
  ): void {
    const backend = this.backends.find((b) => b.url === url);
    if (backend) {
      backend.healthy = healthy;
      backend.activeSessions = activeSessions;
      backend.lastHealthCheck = Date.now();
    }
  }

  getBackends(): BackendInfo[] {
    return [...this.backends];
  }

  getTotalSessions(): number {
    return this.sessionMap.size;
  }
}
