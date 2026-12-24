import {
  Client,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import {
  DELETE as mcpDelete,
  GET as mcpGet,
  POST as mcpPost,
} from "@/app/mcp/route";

export interface McpClientConnection {
  client: Client;
  transport: StreamableHTTPClientTransport;
  close: () => Promise<void>;
}

export async function createRemoteMcpClient(options: {
  url: string;
  token: string;
  clientName?: string;
}): Promise<McpClientConnection> {
  const client = new Client({
    name: options.clientName ?? "twiggy-mcp-client",
    version: "1.0.0",
  });

  const transport = new StreamableHTTPClientTransport(new URL(options.url), {
    requestInit: {
      headers: {
        Authorization: `Bearer ${options.token}`,
      },
    },
  });

  await client.connect(transport);

  return {
    client,
    transport,
    close: async () => {
      await client.close();
    },
  };
}

// Loopback client that executes the full MCP Streamable HTTP wire protocol
// directly against src/app/mcp/route.ts without an external network hop.
export async function createInProcessMcpClient(
  token: string,
  clientName = "twiggy-genie-loopback"
): Promise<McpClientConnection> {
  const client = new Client({
    name: clientName,
    version: "1.0.0",
  });

  const loopbackFetch = async (
    input: string | URL,
    init?: RequestInit
  ): Promise<Response> => {
    const req = new Request(input.toString(), init);
    const method = req.method.toUpperCase();
    if (method === "POST") return mcpPost(req);
    if (method === "GET") return mcpGet(req);
    if (method === "DELETE") return mcpDelete(req);
    return new Response("Method Not Allowed", { status: 405 });
  };

  const transport = new StreamableHTTPClientTransport(
    new URL("http://localhost/mcp"),
    {
      fetch: loopbackFetch,
      requestInit: {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      },
    }
  );

  await client.connect(transport);

  return {
    client,
    transport,
    close: async () => {
      await client.close();
    },
  };
}

export function parseToolResult<T = Record<string, unknown>>(result: {
  structuredContent?: Record<string, unknown>;
  content?: Array<{ type: string; text?: string }>;
  isError?: boolean;
}): T {
  if (result.structuredContent && !result.isError) {
    return result.structuredContent as T;
  }
  const textBlock = result.content?.find(
    (block) => block.type === "text" && typeof block.text === "string"
  );
  if (!textBlock?.text) {
    throw new Error("MCP tool result contained no text or structuredContent");
  }
  return JSON.parse(textBlock.text) as T;
}
