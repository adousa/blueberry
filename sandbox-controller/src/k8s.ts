import * as k8s from "@kubernetes/client-node";
import { config } from "./config.js";
import type { PodInfo } from "./types.js";

const LABEL_MANAGED_BY = "sandbox-controller";
const LABEL_APP = "sandbox-worker";

export class K8sClient {
  private coreApi: k8s.CoreV1Api;

  constructor() {
    const kc = new k8s.KubeConfig();
    kc.loadFromCluster(); // Uses in-cluster ServiceAccount
    this.coreApi = kc.makeApiClient(k8s.CoreV1Api);
  }

  /**
   * Create a worker pod and wait for it to become ready.
   * Returns the pod's name and IP.
   */
  async createWorkerPod(podName: string): Promise<PodInfo> {
    const { namespace, workerImage, runtimeClassName, resources, imagePullPolicy } = config.k8s;

    const pod: k8s.V1Pod = {
      metadata: {
        name: podName,
        namespace,
        labels: {
          app: LABEL_APP,
          "managed-by": LABEL_MANAGED_BY,
        },
      },
      spec: {
        ...(runtimeClassName ? { runtimeClassName } : {}),
        restartPolicy: "Never",
        automountServiceAccountToken: false,
        terminationGracePeriodSeconds: 5,
        containers: [
          {
            name: "worker",
            image: workerImage,
            imagePullPolicy,
            ports: [{ containerPort: 8080 }],
            resources: {
              limits: {
                memory: resources.limits.memory,
                cpu: resources.limits.cpu,
              },
              requests: {
                memory: resources.requests.memory,
                cpu: resources.requests.cpu,
              },
            },
            readinessProbe: {
              httpGet: {
                path: "/ready",
                port: 8080 as unknown as k8s.IntOrString,
              },
              initialDelaySeconds: 1,
              periodSeconds: 1,
              failureThreshold: 10,
            },
            securityContext: {
              runAsNonRoot: true,
              runAsUser: 1001,
              allowPrivilegeEscalation: false,
            },
            env: [
              { name: "EXECUTION_TIMEOUT_MS", value: String(config.execution.timeoutMs) },
              { name: "MAX_OUTPUT_BYTES", value: String(config.execution.maxOutputBytes) },
            ],
          },
        ],
      },
    };

    await this.coreApi.createNamespacedPod({ namespace, body: pod });
    return this.waitForReady(podName);
  }

  /**
   * Poll until the pod is Ready and has an IP, or timeout.
   */
  private async waitForReady(podName: string): Promise<PodInfo> {
    const { namespace, podReadyTimeoutMs } = config.k8s;
    const deadline = Date.now() + podReadyTimeoutMs;

    while (Date.now() < deadline) {
      const pod = await this.coreApi.readNamespacedPod({
        name: podName,
        namespace,
      });

      const conditions = pod.status?.conditions ?? [];
      const ready = conditions.find(
        (c: k8s.V1PodCondition) => c.type === "Ready" && c.status === "True",
      );

      if (ready && pod.status?.podIP) {
        return {
          name: podName,
          ip: pod.status.podIP,
          createdAt: Date.now(),
        };
      }

      // Check if pod failed
      const phase = pod.status?.phase;
      if (phase === "Failed" || phase === "Succeeded") {
        throw new Error(`Pod ${podName} entered terminal phase: ${phase}`);
      }

      await sleep(500);
    }

    // Timeout — clean up the pod
    await this.deletePod(podName).catch(() => {});
    throw new Error(`Pod ${podName} did not become ready within ${podReadyTimeoutMs}ms`);
  }

  /**
   * Delete a pod (best-effort, ignores 404).
   */
  async deletePod(podName: string): Promise<void> {
    const { namespace } = config.k8s;
    try {
      await this.coreApi.deleteNamespacedPod({
        name: podName,
        namespace,
        body: { gracePeriodSeconds: 0 },
      });
    } catch (err: unknown) {
      const status = (err as { response?: { statusCode?: number } })?.response?.statusCode;
      if (status !== 404) throw err;
    }
  }

  /**
   * List all worker pods managed by this controller.
   * Used for cleanup on startup.
   */
  async listManagedPods(): Promise<string[]> {
    const { namespace } = config.k8s;
    const podList = await this.coreApi.listNamespacedPod({
      namespace,
      labelSelector: `managed-by=${LABEL_MANAGED_BY}`,
    });
    return (podList.items ?? []).map((p: k8s.V1Pod) => p.metadata!.name!);
  }

  /**
   * Delete all managed pods. Called on startup and shutdown.
   */
  async cleanupAllPods(): Promise<void> {
    const pods = await this.listManagedPods();
    console.log(`[k8s] Cleaning up ${pods.length} stale managed pods`);
    await Promise.allSettled(pods.map((name) => this.deletePod(name)));
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
