import path from "node:path";
import { fileURLToPath } from "node:url";
import { existsSync } from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import {
  StdioClientTransport,
  type StdioServerParameters,
} from "@modelcontextprotocol/sdk/client/stdio.js";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));

type McpTool = {
  name: string;
  description?: string;
  inputSchema: unknown;
};

export class McpClientManager {
  private client: Client | null = null;
  private transport: StdioClientTransport | null = null;

  async connect(): Promise<Client> {
    if (this.client) return this.client;
    const pythonInVenv = path.join(
      ROOT,
      ".venv",
      process.platform === "win32" ? "Scripts" : "bin",
      process.platform === "win32" ? "python.exe" : "python",
    );
    const pythonExecutable = process.env.GUILHERME_AI_PYTHON
      ?? (existsSync(pythonInVenv) ? pythonInVenv : "python");
    const transportParameters: StdioServerParameters & { windowsHide: boolean } = {
      command: pythonExecutable,
      args: ["-m", "guilherme_ai.mcp_server"],
      cwd: ROOT,
      env: Object.fromEntries(
        Object.entries({ ...process.env }).filter((entry): entry is [string, string] =>
          typeof entry[1] === "string"
        ),
      ),
      stderr: "pipe",
      windowsHide: process.platform === "win32",
    };
    this.transport = new StdioClientTransport(transportParameters);
    this.client = new Client({ name: "neno-backend", version: "1.0.0" });
    await this.client.connect(this.transport);
    return this.client;
  }

  async listTools(): Promise<McpTool[]> {
    const client = await this.connect();
    const result = await client.listTools();
    return result.tools.map((tool) => ({
      name: tool.name,
      description: tool.description,
      inputSchema: tool.inputSchema,
    }));
  }

  async callTool(name: string, args: Record<string, unknown>): Promise<unknown> {
    const client = await this.connect();
    const result = await Promise.race([
      client.callTool({ name, arguments: args }, undefined, { timeout: 15_000 }),
      new Promise<never>((_, reject) => {
        setTimeout(() => reject(new Error("A ferramenta MCP excedeu o tempo limite.")), 15_000);
      }),
    ]);
    const content = (result as unknown as {
      content?: Array<{ type?: unknown; text?: unknown }>;
    }).content;
    const text = (content ?? [])
      .filter((item): item is { type: "text"; text: string } =>
        item.type === "text" && typeof item.text === "string"
      )
      .map((item) => item.text)
      .join("\n");
    if (!text) throw new Error("A ferramenta MCP não retornou conteúdo textual.");
    if (text.length > 100_000) throw new Error("A resposta da ferramenta MCP excedeu o limite.");
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  }

  async close(): Promise<void> {
    if (this.client) await this.client.close();
    this.client = null;
    this.transport = null;
  }
}
