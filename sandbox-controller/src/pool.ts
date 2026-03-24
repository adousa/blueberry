import { randomUUID } from "node:crypto";
import { K8sClient } from "./k8s.js";
import { config } from "./config.js";
import type { PodInfo } from "./types.js";

/**
 * Maintains a pool of pre-warmed worker pods ready to accept execution requests.
 * Pods are one-shot: once acquired and used, they self-terminate and are replaced.
 */
export class WarmPoolManager {
  private warmPods: PodInfo[] = [];
  private pendingCount = 0;
  private replenishTimer: ReturnType<typeof setInterval> | null = null;
  private readonly k8s: K8sClient;
  private shuttingDown = false;

  constructor(k8s: K8sClient) {
    this.k8s = k8s;
  }

  /**
   * Initialize the pool: clean up stale pods from previous runs, then start replenishing.
   */
  async start(): Promise<void> {
    console.log(
      `[pool] Starting warm pool (target=${config.k8s.poolTargetSize}, max=${config.k8s.poolMaxSize})`,
    );

    // Clean up any leftover pods from a previous controller instance
    await this.k8s.cleanupAllPods();

    // Start the replenishment loop
    this.replenishTimer = setInterval(
      () => void this.replenish(),
      config.k8s.replenishIntervalMs,
    );

    // Do an initial fill
    await this.replenish();
  }

  /**
   * Acquire a ready pod from the pool.
   * If the pool is empty, creates a pod on-demand (higher latency).
   */
  async acquire(): Promise<PodInfo> {
    if (this.warmPods.length > 0) {
      const pod = this.warmPods.shift()!;
      console.log(
        `[pool] Acquired warm pod=${pod.name} (remaining=${this.warmPods.length})`,
      );
      return pod;
    }

    // Pool exhausted — create on demand
    console.warn("[pool] Pool empty, creating pod on-demand");
    return this.createPod();
  }

  /**
   * Release a pod after use. The pod is one-shot and self-terminates,
   * but we delete it from K8s to ensure cleanup.
   */
  release(pod: PodInfo): void {
    console.log(`[pool] Releasing pod=${pod.name} (scheduling deletion)`);
    this.k8s.deletePod(pod.name).catch((err) => {
      console.error(`[pool] Failed to delete pod=${pod.name}:`, err);
    });
  }

  /**
   * Current number of ready pods in the pool.
   */
  get size(): number {
    return this.warmPods.length;
  }

  /**
   * Shut down the pool: stop replenishment and delete all warm pods.
   */
  async shutdown(): Promise<void> {
    this.shuttingDown = true;
    if (this.replenishTimer) {
      clearInterval(this.replenishTimer);
      this.replenishTimer = null;
    }

    console.log(`[pool] Shutting down, cleaning up ${this.warmPods.length} warm pods`);
    await this.k8s.cleanupAllPods();
    this.warmPods = [];
  }

  /**
   * Fill the pool up to the target size.
   */
  private async replenish(): Promise<void> {
    if (this.shuttingDown) return;

    const deficit =
      config.k8s.poolTargetSize - this.warmPods.length - this.pendingCount;

    if (deficit <= 0) return;

    // Don't exceed max pool size (warm + pending)
    const totalActive = this.warmPods.length + this.pendingCount;
    const canCreate = Math.min(deficit, config.k8s.poolMaxSize - totalActive);

    if (canCreate <= 0) return;

    const promises: Promise<void>[] = [];
    for (let i = 0; i < canCreate; i++) {
      promises.push(this.createAndEnpool());
    }

    await Promise.allSettled(promises);
  }

  private async createAndEnpool(): Promise<void> {
    this.pendingCount++;
    try {
      const pod = await this.createPod();
      if (!this.shuttingDown) {
        this.warmPods.push(pod);
        console.log(`[pool] Pod ${pod.name} added to warm pool (size=${this.warmPods.length})`);
      } else {
        // Controller is shutting down, delete the pod we just created
        await this.k8s.deletePod(pod.name).catch(() => {});
      }
    } catch (err) {
      console.error("[pool] Failed to create warm pod:", err);
    } finally {
      this.pendingCount--;
    }
  }

  private async createPod(): Promise<PodInfo> {
    const podName = `sandbox-worker-${randomUUID().slice(0, 8)}`;
    return this.k8s.createWorkerPod(podName);
  }
}
