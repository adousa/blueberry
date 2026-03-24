import type { FastifyRequest, FastifyReply } from "fastify";

const PROXY_TIMEOUT_MS = 60_000;

/**
 * Forward an HTTP request to a backend and stream the response back.
 * Expects the request body to NOT be parsed by Fastify (use addContentTypeParser to pass through).
 */
export async function proxyRequest(
  backendUrl: string,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<void> {
  const targetUrl = `${backendUrl}${request.url}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROXY_TIMEOUT_MS);

  try {
    // Build headers, excluding hop-by-hop headers
    const headers: Record<string, string> = {};
    for (const [key, value] of Object.entries(request.headers)) {
      if (
        value &&
        !["host", "connection", "transfer-encoding"].includes(
          key.toLowerCase(),
        )
      ) {
        headers[key] = Array.isArray(value) ? value.join(", ") : value;
      }
    }

    // Forward raw body for non-GET requests
    let body: BodyInit | undefined;
    if (request.method !== "GET" && request.method !== "HEAD") {
      // request.body is the raw Buffer set by our content type parser
      if (request.body && Buffer.isBuffer(request.body)) {
        body = new Uint8Array(request.body);
      }
    }

    const response = await fetch(targetUrl, {
      method: request.method,
      headers,
      body,
      signal: controller.signal,
      // @ts-expect-error -- Node fetch supports duplex for streaming
      duplex: body ? "half" : undefined,
    });

    // Forward status and content-type
    reply.code(response.status);
    const contentType = response.headers.get("content-type");
    if (contentType) {
      reply.header("content-type", contentType);
    }

    // Forward response body
    const responseBody = await response.text();
    reply.send(responseBody);
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      reply.code(504).send({ error: "Backend timeout" });
    } else {
      reply.code(502).send({
        error: `Backend error: ${err instanceof Error ? err.message : String(err)}`,
      });
    }
  } finally {
    clearTimeout(timer);
  }
}
