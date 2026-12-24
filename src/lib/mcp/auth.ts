import { verifyBearerRequest } from "@/lib/auth/tokens";
import { errorEnvelope } from "@/lib/domain/errors";

export const MCP_CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers":
    "Authorization, Content-Type, Accept, mcp-session-id, mcp-protocol-version, Last-Event-ID",
  "Access-Control-Expose-Headers": "mcp-session-id, mcp-protocol-version",
};

// Strictly Bearer-token auth; session cookies are intentionally ignored on /mcp.
export async function verifyMcpBearer(
  req: Request
): Promise<{ userId: string; token: string } | null> {
  return verifyBearerRequest(req);
}

export function withMcpCors(response: Response): Response {
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(MCP_CORS_HEADERS)) {
    headers.set(key, value);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export function unauthorizedMcpResponse(): Response {
  const body = JSON.stringify(
    errorEnvelope(
      "UNAUTHORIZED",
      "Valid Bearer token required in Authorization header"
    )
  );
  return new Response(body, {
    status: 401,
    headers: {
      "Content-Type": "application/json",
      "WWW-Authenticate": 'Bearer realm="twiggy-mcp"',
      ...MCP_CORS_HEADERS,
    },
  });
}

export function mcpOptionsResponse(): Response {
  return new Response(null, {
    status: 204,
    headers: MCP_CORS_HEADERS,
  });
}
