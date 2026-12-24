import {
  mcpOptionsResponse,
  unauthorizedMcpResponse,
  verifyMcpBearer,
  withMcpCors,
} from "@/lib/mcp/auth";
import { mcpHandler } from "@/lib/mcp/server";

export const dynamic = "force-dynamic";

async function handleMcpRequest(req: Request): Promise<Response> {
  const auth = await verifyMcpBearer(req);
  if (!auth) {
    return unauthorizedMcpResponse();
  }

  const response = await mcpHandler.fetch(req, {
    authInfo: {
      token: auth.token,
      clientId: auth.userId,
      scopes: [],
    },
  });

  return withMcpCors(response);
}

export {
  handleMcpRequest as GET,
  handleMcpRequest as POST,
  handleMcpRequest as DELETE,
  mcpOptionsResponse as OPTIONS,
};
