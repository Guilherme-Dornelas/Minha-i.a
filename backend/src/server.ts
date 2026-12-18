import "dotenv/config";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express, { type NextFunction, type Request, type Response } from "express";
import {
  HttpError,
  optionalBoolean,
  requireInteger,
  validateDocumentUpload,
  validateImageUpload,
  validateSpreadsheetUpload,
  validateVoiceDuration,
} from "./validation.js";
import { GmailService, type GmailTokenStore } from "./gmail.js";
import { resolveChatProvider } from "./chatProvider.js";
import {
  createGeminiContentStream,
  GeminiApiError,
  GeminiConfigurationError,
} from "./gemini.js";
import { McpClientManager } from "./mcpClient.js";

type WorkerResponse<T> = { ok: true; result: T } | { ok: false; error: string; status: number };
type WebSource = {
  title: string;
  url: string;
  description: string;
  domain?: string;
  publishedAt?: string;
  favicon?: string;
  sourceId?: string;
};
type GmailIntent = {
  action: string;
  query: string;
  messageId: string;
  maxResults: number;
};
type PendingAgentConfirmation = {
  tool: string;
  arguments: Record<string, unknown>;
  allowFilesystem: boolean;
  allowFilesystemWrite: boolean;
  allowFilesystemDelete: boolean;
  createdAt: number;
};

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const OLLAMA_HOST = (process.env.OLLAMA_HOST ?? "http://127.0.0.1:11434").replace(/\/+$/, "");
const CHAT_MODEL = process.env.GUILHERME_AI_MODEL ?? "guilherme-ai";
const EMBED_MODEL = process.env.GUILHERME_AI_EMBED_MODEL ?? "nomic-embed-text";
const PORT = Number(process.env.GUILHERME_AI_PORT ?? 8000);
const MODEL_KEEP_ALIVE = process.env.GUILHERME_AI_MODEL_KEEP_ALIVE ?? "2m";
const MAX_MODEL_CONTEXT_TOKENS = Number(process.env.GUILHERME_AI_MAX_CONTEXT_TOKENS ?? 4096);
const pendingAgentConfirmations = new Map<number, PendingAgentConfirmation>();
const activeResearchJobs = new Map<string, ChildProcessWithoutNullStreams>();
const pythonInVenv = path.join(
  ROOT,
  ".venv",
  process.platform === "win32" ? "Scripts" : "bin",
  process.platform === "win32" ? "python.exe" : "python",
);
const pythonExecutable = process.env.GUILHERME_AI_PYTHON
  ?? (existsSync(pythonInVenv) ? pythonInVenv : "python");

const app = express();
const mcpClient = new McpClientManager();
app.disable("x-powered-by");
app.use(express.json({ limit: "28mb" }));

app.use((request, response, next) => {
  const origin = request.get("origin");
  if (origin) {
    const allowed = new Set([
      `http://127.0.0.1:${PORT}`,
      `http://localhost:${PORT}`,
      "http://127.0.0.1:5173",
      "http://localhost:5173",
    ]);
    if (!allowed.has(origin)) {
      response.status(403).json({ error: "Origem não autorizada." });
      return;
    }
  }
  next();
});

function worker<T>(payload: Record<string, unknown>): Promise<T> {
  return new Promise((resolve, reject) => {
    const workerEnvironment = { ...process.env };
    delete workerEnvironment.GEMINI_API_KEY;
    const child = spawn(pythonExecutable, ["-m", "guilherme_ai.web_worker"], {
      cwd: ROOT,
      env: workerEnvironment,
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
      stderr += chunk;
    });
    child.once("error", reject);
    child.once("close", (code) => {
      if (code !== 0) {
        reject(new Error(stderr.trim() || `O worker Python terminou com código ${code}.`));
        return;
      }
      let response: WorkerResponse<T>;
      try {
        response = JSON.parse(stdout) as WorkerResponse<T>;
      } catch {
        reject(new Error(stderr.trim() || "O worker Python retornou uma resposta inválida."));
        return;
      }
      if (response.ok) {
        resolve(response.result);
      } else {
        reject(new HttpError(response.error, response.status));
      }
    });
    child.stdin.end(`${JSON.stringify(payload)}\n`);
  });
}

function streamResearchWorker(
  payload: Record<string, unknown>,
  onEvent: (event: Record<string, unknown>) => void,
): { process: ChildProcessWithoutNullStreams; result: Promise<unknown> } {
  const workerEnvironment = { ...process.env };
  delete workerEnvironment.GEMINI_API_KEY;
  const child = spawn(pythonExecutable, ["-m", "guilherme_ai.web_worker"], {
    cwd: ROOT, env: workerEnvironment, windowsHide: true, stdio: ["pipe", "pipe", "pipe"],
  });
  let buffer = "";
  let stderr = "";
  let settled = false;
  let resolveResult!: (value: unknown) => void;
  let rejectResult!: (error: Error) => void;
  const result = new Promise<unknown>((resolve, reject) => {
    resolveResult = resolve; rejectResult = reject;
  });
  child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
    buffer += chunk;
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      if (!line.trim()) continue;
      try {
        const message = JSON.parse(line) as Record<string, unknown>;
        if (message.type === "event" && message.event && typeof message.event === "object") {
          onEvent(message.event as Record<string, unknown>);
        } else if (message.type === "result") {
          settled = true; resolveResult(message.result);
        } else if (message.type === "error") {
          settled = true; rejectResult(new Error(String(message.error ?? "Falha na pesquisa.")));
        }
      } catch (error) {
        settled = true; rejectResult(error instanceof Error ? error : new Error("Resposta inválida do worker."));
      }
    }
  });
  child.stderr.setEncoding("utf8").on("data", (chunk: string) => { stderr += chunk; });
  child.once("error", (error) => { if (!settled) { settled = true; rejectResult(error); } });
  child.once("close", (code) => {
    if (!settled) {
      settled = true;
      if (code === 0 && buffer.trim()) {
        try {
          const message = JSON.parse(buffer) as Record<string, unknown>;
          if (message.type === "result") resolveResult(message.result);
          else rejectResult(new Error("O worker encerrou sem resultado."));
        } catch { rejectResult(new Error(stderr.trim() || "Resposta inválida do worker.")); }
      } else rejectResult(new Error(stderr.trim() || `O worker encerrou com código ${code}.`));
    }
  });
  child.stdin.end(`${JSON.stringify(payload)}\n`);
  return { process: child, result };
}

const gmailTokenStore: GmailTokenStore = {
  async load() {
    const result = await worker<{ encryptedPayload: string | null }>({
      action: "gmail_credentials_load",
    });
    return result.encryptedPayload;
  },
  async save(encryptedPayload) {
    await worker({ action: "gmail_credentials_store", encryptedPayload });
  },
  async clear() {
    await worker({ action: "gmail_credentials_delete" });
  },
};
const gmailService = new GmailService(gmailTokenStore);

function asyncRoute(
  handler: (request: Request, response: Response, next: NextFunction) => Promise<void>,
) {
  return (request: Request, response: Response, next: NextFunction) => {
    void handler(request, response, next).catch(next);
  };
}

app.post("/api/voice/wakeword/listen", asyncRoute(async (_request, response) => {
  response.json(await worker({ action: "voice_wakeword_listen" }));
}));

app.get("/api/voice/speakers", asyncRoute(async (_request, response) => {
  response.json(await worker({ action: "speaker_profiles" }));
}));

app.post("/api/voice/speakers/enroll", asyncRoute(async (request, response) => {
  const body = requestRecord(request.body);
  if (typeof body.label !== "string" || !body.label.trim() || body.label.length > 80) {
    throw new HttpError("Informe um nome de perfil vocal válido.", 400);
  }
  response.status(201).json(await worker({ action: "speaker_enroll", label: body.label }));
}));

app.post("/api/voice/speakers/identify", asyncRoute(async (_request, response) => {
  response.json(await worker({ action: "speaker_identify" }));
}));

app.delete("/api/voice/speakers/:label", asyncRoute(async (request, response) => {
  response.json(await worker({ action: "speaker_delete", label: routeString(request.params.label, "Perfil vocal") }));
}));

app.get("/api/voice/voices", asyncRoute(async (_request, response) => {
  response.json(await worker({ action: "voice_voices" }));
}));

app.post("/api/voice/listen", asyncRoute(async (request, response) => {
  const durationSeconds = validateVoiceDuration(request.body?.durationSeconds ?? 7);
  response.json(await worker({ action: "voice_listen", durationSeconds }));
}));

app.post("/api/voice/synthesize", asyncRoute(async (request, response) => {
  const text = request.body?.text;
  const voiceId = request.body?.voiceId ?? "jarvis";
  if (typeof text !== "string" || !text.trim() || text.length > 8_000) {
    throw new HttpError("O texto para síntese deve ter entre 1 e 8.000 caracteres.", 400);
  }
  if (typeof voiceId !== "string" || voiceId.length > 1_024) {
    throw new HttpError("Identificador da voz inválido.", 400);
  }
  response.json(await worker({ action: "voice_synthesize", text, voiceId }));
}));

function escapeMarkdownLinkText(value: string): string {
  return value.replace(/[\\[\]]/g, "\\$&");
}

function appendWebReferences(answer: string, sources: WebSource[]): string {
  if (sources.length === 0) return answer;
  const references = sources.map((source, index) => {
    const url = encodeURI(source.url).replace(/[()]/g, (character) => (
      character === "(" ? "%28" : "%29"
    ));
    return `[W${index + 1}] [${escapeMarkdownLinkText(source.title)}](${url})`;
  });
  return `${answer}\n\nFontes pesquisadas:\n${references.join("\n")}`;
}

function requireSameOrigin(request: Request): void {
  const origin = request.get("origin");
  const allowed = new Set([
    `http://127.0.0.1:${PORT}`,
    `http://localhost:${PORT}`,
    "http://127.0.0.1:5173",
    "http://localhost:5173",
  ]);
  if (!origin || !allowed.has(origin)) {
    throw new HttpError("A solicitação Gmail precisa vir da interface local.", 403);
  }
}

function requestRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new HttpError("O corpo da solicitação é inválido.", 400);
  }
  return value as Record<string, unknown>;
}

function routeString(value: string | string[] | undefined, name: string): string {
  if (typeof value !== "string") throw new HttpError(`${name} inválido.`, 400);
  return value;
}

function optionalStringList(value: unknown, name: string): string | string[] | undefined {
  if (value === undefined) return undefined;
  if (typeof value === "string") return value;
  if (Array.isArray(value) && value.every((item) => typeof item === "string")) {
    return value;
  }
  throw new HttpError(`O campo ${name} deve ser texto ou uma lista de textos.`, 400);
}

function optionalHeader(value: unknown, name: string): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string") throw new HttpError(`O campo ${name} deve ser texto.`, 400);
  return value;
}

async function createOllamaContentStream(
  messages: Array<{ role: string; content: string; [key: string]: unknown }>,
  signal: AbortSignal,
  attachments: Array<{ mimeType: string; data: string }> = [],
  visionModel?: string,
  chatModel?: string,
): Promise<AsyncIterable<string>> {
  const modelMessages = attachments.length
    ? messages.map((message, index) => index === messages.length - 1
      ? { ...message, images: attachments.map((attachment) => attachment.data) }
      : message)
    : messages;
  const ollamaResponse = await fetch(`${OLLAMA_HOST}/api/chat`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      model: attachments.length ? (visionModel ?? chatModel ?? CHAT_MODEL) : (chatModel ?? CHAT_MODEL),
      messages: modelMessages,
      stream: true,
      keep_alive: MODEL_KEEP_ALIVE,
      options: {
        temperature: 0.3,
        num_ctx: Number.isInteger(MAX_MODEL_CONTEXT_TOKENS)
          && MAX_MODEL_CONTEXT_TOKENS > 0
          ? MAX_MODEL_CONTEXT_TOKENS
          : 4096,
      },
    }),
    signal,
  });
  if (!ollamaResponse.ok || !ollamaResponse.body) {
    const detail = await ollamaResponse.text();
    throw new HttpError(
      `O Ollama recusou a conversa (${ollamaResponse.status}): ${detail.slice(0, 500)}`,
      502,
    );
  }

  const reader = ollamaResponse.body.getReader();
  return (async function* () {
    const decoder = new TextDecoder();
    let buffer = "";
    const parseLine = (line: string): string => {
      if (!line.trim()) return "";
      const chunk = JSON.parse(line) as {
        message?: { content?: string };
        error?: string;
      };
      if (chunk.error) throw new Error(chunk.error);
      return chunk.message?.content ?? "";
    };

    while (true) {
      const { value, done } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        const text = parseLine(line);
        if (text) yield text;
      }
      if (done) break;
    }
    if (buffer.trim()) {
      const text = parseLine(buffer);
      if (text) yield text;
    }
  })();
}

async function loadGmailMessage(messageId: string): Promise<Record<string, unknown>> {
  const raw = await gmailService.readMessage(messageId);
  return worker<Record<string, unknown>>({
    action: "gmail_parse_message",
    message: raw,
  });
}

async function runGmailIntent(
  intent: GmailIntent,
  question: string,
): Promise<{ action: string; data: unknown; draft?: Record<string, string> } | null> {
  if (intent.action === "none") return null;
  if (!["status", "list", "search", "read", "compose", "reply", "send"].includes(intent.action)) {
    throw new HttpError("O classificador retornou uma ação Gmail inválida.", 502);
  }

  try {
    if (intent.action === "status") {
      return { action: intent.action, data: await gmailService.status() };
    }
    if (intent.action === "list" || intent.action === "search") {
      return {
        action: intent.action,
        data: await gmailService.listMessages(intent.query || "in:inbox", intent.maxResults),
      };
    }
    if (intent.action === "read") {
      let messageId = intent.messageId;
      if (!messageId) {
        const result = await gmailService.listMessages(intent.query || "in:inbox", 1);
        messageId = result.messages[0]?.id ?? "";
      }
      if (!messageId) {
        return { action: intent.action, data: { error: "Nenhuma mensagem corresponde à pesquisa." } };
      }
      return { action: intent.action, data: await loadGmailMessage(messageId) };
    }
    if (intent.action === "reply") {
      let messageId = intent.messageId;
      if (!messageId) {
        const result = await gmailService.listMessages(intent.query || "in:inbox", 1);
        messageId = result.messages[0]?.id ?? "";
      }
      if (!messageId) {
        return { action: intent.action, data: { error: "Nenhuma mensagem corresponde à pesquisa." } };
      }
      const originalMessage = await loadGmailMessage(messageId);
      const fromAddress = originalMessage.fromAddress;
      if (typeof fromAddress !== "string" || !fromAddress.includes("@")) {
        return {
          action: intent.action,
          data: { error: "Não foi possível identificar o endereço do remetente para responder." },
        };
      }
      const generatedDraft = await worker<Record<string, string>>({
        action: "gmail_compose",
        prompt: question,
        originalMessage,
      });
      const originalSubject = typeof originalMessage.subject === "string"
        ? originalMessage.subject
        : "";
      const subject = originalSubject
        ? (/^re:/i.test(originalSubject) ? originalSubject : `Re: ${originalSubject}`)
        : generatedDraft.subject;
      const references = [
        originalMessage.references,
        originalMessage.messageId,
      ].filter((value): value is string => typeof value === "string" && value.length > 0).join(" ");
      const draft: Record<string, string> = {
        ...generatedDraft,
        to: fromAddress,
        subject,
      };
      if (typeof originalMessage.threadId === "string") draft.threadId = originalMessage.threadId;
      if (typeof originalMessage.messageId === "string") draft.inReplyTo = originalMessage.messageId;
      if (references) draft.references = references;
      return { action: intent.action, data: { originalMessage }, draft };
    }

    const draft = await worker<Record<string, string>>({
      action: "gmail_compose",
      prompt: question,
    });
    return { action: intent.action, data: { preparedForReview: true }, draft };
  } catch (error) {
    if (
      error instanceof HttpError
      && [401, 403, 404, 503].includes(error.status)
    ) {
      return { action: intent.action, data: { error: error.message } };
    }
    throw error;
  }
}

function appendGmailToolResult(
  messages: Array<{ role: string; content: string; [key: string]: unknown }>,
  result: { action: string; data: unknown; draft?: Record<string, string> },
): void {
  let data = result.data;
  if (data && typeof data === "object" && !Array.isArray(data)) {
    const record = data as Record<string, unknown>;
    if (result.action === "read" && typeof record.body === "string") {
      data = {
        ...record,
        body: record.body.slice(0, 12_000),
        bodyTruncated: record.body.length > 12_000,
      };
    } else if (
      result.action === "reply"
      && record.originalMessage
      && typeof record.originalMessage === "object"
      && !Array.isArray(record.originalMessage)
    ) {
      const originalMessage = record.originalMessage as Record<string, unknown>;
      const body = originalMessage.body;
      data = {
        ...record,
        originalMessage: {
          ...originalMessage,
          ...(typeof body === "string"
            ? { body: body.slice(0, 12_000), bodyTruncated: body.length > 12_000 }
            : {}),
        },
      };
    }
  }
  messages.push({
    role: "assistant",
    content: "",
    tool_calls: [{
      function: {
        name: "gmail_operation",
        arguments: { action: result.action },
      },
    }],
  });
  messages.push({
    role: "tool",
    content: JSON.stringify({
      action: result.action,
      data,
      ...(result.draft ? { draft: result.draft } : {}),
    }),
  });
}

app.get("/api/health", asyncRoute(async (_request, response) => {
  let models: string[] = [];
  let ollamaConnected = false;
  let ollamaError: string | null = null;
  try {
    const tags = await fetch(`${OLLAMA_HOST}/api/tags`, { signal: AbortSignal.timeout(5000) });
    if (tags.ok) {
      const body = await tags.json() as { models?: Array<{ name?: string }> };
      models = (body.models ?? []).flatMap((model) => model.name ? [model.name] : []);
      ollamaConnected = true;
    } else {
      ollamaError = `Ollama respondeu com HTTP ${tags.status}.`;
    }
  } catch (error) {
    ollamaConnected = false;
    ollamaError = error instanceof Error ? error.message : "Falha ao consultar o Ollama.";
  }
  response.json({
    app: "Neno",
    localOnly: true,
    ollamaConnected,
    chatModel: CHAT_MODEL,
    embedModel: EMBED_MODEL,
    chatModelAvailable: models.some((name) => name.split(":")[0] === CHAT_MODEL.split(":")[0]),
    embedModelAvailable: models.some((name) => name.split(":")[0] === EMBED_MODEL.split(":")[0]),
    ollamaError,
  });
}));

app.get("/api/gmail/status", asyncRoute(async (_request, response) => {
  response.json(await gmailService.status());
}));

app.get("/api/gmail/oauth/start", asyncRoute(async (_request, response) => {
  response.redirect(gmailService.startOAuth());
}));

app.get("/api/gmail/oauth/callback", asyncRoute(async (request, response) => {
  const { code, state, error } = request.query;
  if (typeof error === "string") {
    throw new HttpError("A autorização Gmail foi recusada no Google.", 400);
  }
  if (typeof code !== "string" || typeof state !== "string") {
    throw new HttpError("O retorno OAuth Gmail está incompleto.", 400);
  }
  await gmailService.finishOAuth(code, state);
  const appUrl = process.env.NODE_ENV === "production"
    ? `http://127.0.0.1:${PORT}`
    : "http://127.0.0.1:5173";
  response.redirect(`${appUrl}/?gmail=connected`);
}));

app.post("/api/gmail/disconnect", asyncRoute(async (request, response) => {
  requireSameOrigin(request);
  response.json(await gmailService.disconnect());
}));

app.get("/api/gmail/messages", asyncRoute(async (request, response) => {
  const queryValue = request.query.q;
  const limitValue = request.query.limit;
  const pageTokenValue = request.query.pageToken;
  if (queryValue !== undefined && typeof queryValue !== "string") {
    throw new HttpError("O filtro Gmail é inválido.", 400);
  }
  if (limitValue !== undefined && typeof limitValue !== "string") {
    throw new HttpError("A quantidade de e-mails é inválida.", 400);
  }
  const query = typeof queryValue === "string" ? queryValue : "in:inbox";
  const limit = limitValue === undefined
    ? 10
    : typeof limitValue === "string" && /^\d+$/.test(limitValue)
      ? Number(limitValue)
      : Number.NaN;
  const pageToken = typeof pageTokenValue === "string" ? pageTokenValue : undefined;
  if (pageTokenValue !== undefined && pageToken === undefined) {
    throw new HttpError("O token de paginação Gmail é inválido.", 400);
  }
  response.json(await gmailService.listMessages(query, limit, pageToken));
}));

app.get("/api/gmail/messages/:id", asyncRoute(async (request, response) => {
  response.json(await loadGmailMessage(routeString(request.params.id, "Mensagem")));
}));

app.post("/api/gmail/send/preview", asyncRoute(async (request, response) => {
  requireSameOrigin(request);
  const body = requestRecord(request.body);
  if (typeof body.subject !== "string" || typeof body.body !== "string") {
    throw new HttpError("Informe o assunto e o corpo do e-mail.", 400);
  }
  const threadId = optionalHeader(body.threadId, "threadId");
  const inReplyTo = optionalHeader(body.inReplyTo, "inReplyTo");
  const references = optionalHeader(body.references, "references");
  const preview = gmailService.createSendPreview({
    to: optionalStringList(body.to, "Para") ?? "",
    cc: optionalStringList(body.cc, "CC"),
    bcc: optionalStringList(body.bcc, "CCO"),
    subject: body.subject,
    body: body.body,
    ...(threadId !== undefined ? { threadId } : {}),
    ...(inReplyTo !== undefined ? { inReplyTo } : {}),
    ...(references !== undefined ? { references } : {}),
  });
  response.status(201).json(preview);
}));

app.post("/api/gmail/send/:previewId/confirm", asyncRoute(async (request, response) => {
  requireSameOrigin(request);
  const body = requestRecord(request.body);
  response.json(await gmailService.confirmSend(
    routeString(request.params.previewId, "Prévia"),
    body.confirmed === true,
  ));
}));

app.get("/api/conversations", asyncRoute(async (_request, response) => {
  response.json(await worker({ action: "conversations" }));
}));

app.post("/api/conversations", asyncRoute(async (_request, response) => {
  response.status(201).json(await worker({ action: "create_conversation" }));
}));

app.get("/api/conversations/:id/messages", asyncRoute(async (request, response) => {
  response.json(await worker({
    action: "messages",
    conversationId: requireInteger(request.params.id, "Conversa"),
  }));
}));

app.get("/api/agents", asyncRoute(async (request, response) => {
  const rawLimit = request.query.limit;
  let limit = 100;
  if (rawLimit !== undefined) {
    if (typeof rawLimit !== "string" || !/^[1-9]\d*$/.test(rawLimit)) {
      throw new HttpError("Limite de sessões inválido.", 400);
    }
    limit = Number(rawLimit);
    if (!Number.isInteger(limit) || limit > 500) {
      throw new HttpError("Limite de sessões inválido.", 400);
    }
  }
  response.json(await worker({ action: "agent_sessions", limit }));
}));

app.get("/api/agents/:id", asyncRoute(async (request, response) => {
  response.json(await worker({
    action: "agent_session",
    id: requireInteger(request.params.id, "Sessão"),
  }));
}));

app.get("/api/agents/:id/steps", asyncRoute(async (request, response) => {
  response.json(await worker({
    action: "agent_steps",
    id: requireInteger(request.params.id, "Sessão"),
  }));
}));

app.post("/api/agents/run", asyncRoute(async (request, response) => {
  const body = requestRecord(request.body);
  const question = body.question;
  if (typeof question !== "string" || !question.trim() || question.length > 4000) {
    throw new HttpError("A pergunta do agente deve ter entre 1 e 4.000 caracteres.", 400);
  }
  const conversationId = body.conversationId;
  if (
    conversationId !== undefined
    && (typeof conversationId !== "number"
      || !Number.isInteger(conversationId)
      || conversationId < 1)
  ) {
    throw new HttpError("Conversa inválida.", 400);
  }
  const provider = body.provider === undefined ? "ollama" : body.provider;
  if (provider !== "ollama") {
    throw new HttpError("O agente Ollama é o único provedor disponível nesta fase.", 400);
  }
  const allowFilesystem = optionalBoolean(body.allowFilesystem, "allowFilesystem", false);
  const allowFilesystemWrite = optionalBoolean(
    body.allowFilesystemWrite,
    "allowFilesystemWrite",
    false,
  );
  const allowFilesystemDelete = optionalBoolean(
    body.allowFilesystemDelete,
    "allowFilesystemDelete",
    false,
  );
  if ((allowFilesystemWrite || allowFilesystemDelete) && !allowFilesystem) {
    throw new HttpError(
      "A escrita ou exclusão exige allowFilesystem habilitado.",
      400,
    );
  }
  const allowNetwork = body.allowNetwork === true;
  const requireConfirmation = body.requireConfirmation !== false;
  if (body.model !== undefined) {
    if (typeof body.model !== "string" || body.model.length > 200) {
      throw new HttpError("Modelo selecionado inválido.", 400);
    }
    const tags = await fetch(`${OLLAMA_HOST}/api/tags`, { signal: AbortSignal.timeout(2_000) });
    if (!tags.ok) throw new HttpError("Não foi possível validar os modelos instalados.", 503);
    const tagsBody = await tags.json() as { models?: Array<{ name?: string }> };
    const installed = (tagsBody.models ?? []).flatMap((item) => item.name ? [item.name] : []);
    if (!installed.includes(body.model)) {
      throw new HttpError("O modelo selecionado não está instalado no Ollama.", 400);
    }
  }

  response.status(200);
  response.setHeader("content-type", "text/event-stream; charset=utf-8");
  response.setHeader("cache-control", "no-cache, no-transform");
  response.setHeader("connection", "keep-alive");
  response.flushHeaders();
  response.write(`event: started\ndata: ${JSON.stringify({ provider: "ollama" })}\n\n`);

  try {
    const result = await worker<{
      sessionId: number;
      answer: string;
      status: string;
      error: string;
      steps: Array<{ step: number; action: string; tool: string; summary: string; confirmed: boolean | null }>;
      pendingConfirmation?: {
        action: string;
        tool: string;
        arguments: Record<string, unknown>;
      };
    }>({
      action: "agent_run",
      question,
      conversationId,
      provider,
      model: typeof body.model === "string" ? body.model : undefined,
      preset: typeof body.preset === "string" ? body.preset : "chat",
      allowedTools: Array.isArray(body.allowedTools) ? body.allowedTools : undefined,
      maxSteps: typeof body.maxSteps === "number" ? body.maxSteps : undefined,
      timeoutSeconds: typeof body.timeoutSeconds === "number" ? body.timeoutSeconds : undefined,
      allowNetwork,
      requireConfirmation,
      allowFilesystem,
      allowFilesystemWrite,
      allowFilesystemDelete,
    });
    for (const step of result.steps) {
      response.write(`event: step\ndata: ${JSON.stringify(step)}\n\n`);
    }
    if (result.status === "waiting_confirmation") {
      const pendingConfirmation = result.pendingConfirmation;
      if (
        pendingConfirmation
        && ["filesystem_read", "filesystem_write", "filesystem_delete"].includes(pendingConfirmation.tool)
      ) {
        const expiration = Date.now() - 5 * 60 * 1000;
        for (const [pendingId, pendingAction] of pendingAgentConfirmations) {
          if (pendingAction.createdAt < expiration) pendingAgentConfirmations.delete(pendingId);
        }
        pendingAgentConfirmations.set(result.sessionId, {
          tool: pendingConfirmation.tool,
          arguments: pendingConfirmation.arguments,
          allowFilesystem,
          allowFilesystemWrite,
          allowFilesystemDelete,
          createdAt: Date.now(),
        });
      }
      response.write(`event: confirmation_required\ndata: ${JSON.stringify({
        sessionId: result.sessionId,
        message: "Uma ação sensível requer confirmação.",
        tool: pendingConfirmation?.tool,
        argumentsSummary: result.steps[result.steps.length - 1]?.summary ?? "",
      })}\n\n`);
    }
    const publicResult = { ...result };
    delete publicResult.pendingConfirmation;
    response.write(`event: done\ndata: ${JSON.stringify(publicResult)}\n\n`);
  } catch (error) {
    response.write(`event: error\ndata: ${JSON.stringify({
      error: error instanceof Error ? error.message : "Falha ao executar o agente.",
    })}\n\n`);
  } finally {
    response.end();
  }
}));

app.post("/api/agents/:id/cancel", asyncRoute(async (request, response) => {
  const id = requireInteger(request.params.id, "Sessão");
  pendingAgentConfirmations.delete(id);
  response.json(await worker({
    action: "agent_status",
    id,
    status: "cancelled",
  }));
}));

app.post("/api/agents/:id/confirm", asyncRoute(async (request, response) => {
  const body = requestRecord(request.body);
  if (typeof body.confirmed !== "boolean") {
    throw new HttpError("Informe uma confirmação explícita.", 400);
  }
  const id = requireInteger(request.params.id, "Sessão");
  const session = await worker<{ status: string }>({
    action: "agent_session",
    id,
  });
  if (session.status !== "waiting_confirmation") {
    throw new HttpError("A sessão não aguarda confirmação.", 409);
  }
  if (!body.confirmed) {
    pendingAgentConfirmations.delete(id);
    response.json(await worker({
      action: "agent_status",
      id,
      status: "cancelled",
    }));
    return;
  }
  const pending = pendingAgentConfirmations.get(id);
  if (!pending) {
    throw new HttpError("A ação pendente expirou ou não está mais disponível.", 409);
  }
  pendingAgentConfirmations.delete(id);
  const result = await worker({
    action: "agent_confirm_action",
    id,
    confirmed: true,
    tool: pending.tool,
    arguments: pending.arguments,
    allowFilesystem: pending.allowFilesystem,
    allowFilesystemWrite: pending.allowFilesystemWrite,
    allowFilesystemDelete: pending.allowFilesystemDelete,
  });
  response.json(result);
}));

app.post("/api/agents/:id/pause", asyncRoute(async (request, response) => {
  const id = requireInteger(request.params.id, "Sessão");
  const session = await worker<{ status: string }>({
    action: "agent_session",
    id,
  });
  if (session.status !== "running") {
    throw new HttpError("A sessão não está em execução.", 409);
  }
  response.json(await worker({
    action: "agent_status",
    id,
    status: "paused",
  }));
}));

app.post("/api/agents/:id/resume", asyncRoute(async (request, response) => {
  const id = requireInteger(request.params.id, "Sessão");
  const session = await worker<{ status: string }>({
    action: "agent_session",
    id,
  });
  if (session.status !== "paused") {
    throw new HttpError("A sessão não está pausada.", 409);
  }
  response.json(await worker({
    action: "agent_status",
    id,
    status: "running",
  }));
}));

app.get("/api/agents/:id/audit", asyncRoute(async (request, response) => {
  response.json(await worker({
    action: "agent_audit",
    id: requireInteger(request.params.id, "Sessão"),
  }));
}));

app.get("/api/tasks", asyncRoute(async (_request, response) => {
  response.json(await worker({ action: "tasks_list" }));
}));

app.post("/api/tasks", asyncRoute(async (request, response) => {
  const body = requestRecord(request.body);
  response.status(201).json(await worker({
    action: "task_create",
    name: body.name,
    prompt: body.prompt,
    preset: body.preset,
    maxRuns: body.maxRuns,
    timeoutSeconds: body.timeoutSeconds,
    policy: body.policy,
  }));
}));

app.patch("/api/tasks/:id", asyncRoute(async (request, response) => {
  const body = requestRecord(request.body);
  if (body.status !== "active" && body.status !== "paused") {
    throw new HttpError("Status da tarefa inválido.", 400);
  }
  response.json(await worker({
    action: "task_status",
    id: requireInteger(request.params.id, "Tarefa"),
    status: body.status,
  }));
}));

app.delete("/api/tasks/:id", asyncRoute(async (request, response) => {
  response.json(await worker({
    action: "task_delete",
    id: requireInteger(request.params.id, "Tarefa"),
  }));
}));

app.get("/api/schedules", asyncRoute(async (_request, response) => {
  response.json(await worker({ action: "schedules_list" }));
}));

app.post("/api/schedules", asyncRoute(async (request, response) => {
  const body = requestRecord(request.body);
  response.status(201).json(await worker({
    action: "schedule_create",
    taskId: body.taskId,
    intervalSeconds: body.intervalSeconds,
    cronExpression: body.cronExpression,
    timezone: body.timezone,
  }));
}));

app.patch("/api/schedules/:id", asyncRoute(async (request, response) => {
  const body = requestRecord(request.body);
  if (body.status !== "active" && body.status !== "paused") {
    throw new HttpError("Status da agenda inválido.", 400);
  }
  response.json(await worker({
    action: "schedule_status",
    id: requireInteger(request.params.id, "Agenda"),
    status: body.status,
  }));
}));

app.post("/api/schedules/:id/run", asyncRoute(async (request, response) => {
  response.json(await worker({
    action: "schedule_run",
    id: requireInteger(request.params.id, "Agenda"),
  }));
}));

app.post("/api/schedules/:id/pause", asyncRoute(async (request, response) => {
  response.json(await worker({
    action: "schedule_status",
    id: requireInteger(request.params.id, "Agenda"),
    status: "paused",
  }));
}));

app.post("/api/schedules/:id/resume", asyncRoute(async (request, response) => {
  response.json(await worker({
    action: "schedule_status",
    id: requireInteger(request.params.id, "Agenda"),
    status: "active",
  }));
}));

app.delete("/api/schedules/:id", asyncRoute(async (request, response) => {
  response.json(await worker({
    action: "schedule_delete",
    id: requireInteger(request.params.id, "Agenda"),
  }));
}));

app.get("/api/skills", asyncRoute(async (_request, response) => {
  response.json(await worker({ action: "skills_list" }));
}));

app.post("/api/skills/install", asyncRoute(async (request, response) => {
  const body = requestRecord(request.body);
  response.status(201).json(await worker({
    action: "skill_install",
    manifest: body.manifest,
    origin: body.origin,
    checksum: body.checksum,
  }));
}));

app.post("/api/skills/:id/enable", asyncRoute(async (request, response) => {
  response.json(await worker({
    action: "skill_status",
    id: requireInteger(request.params.id, "Skill"),
    status: "enabled",
  }));
}));

app.post("/api/skills/:id/disable", asyncRoute(async (request, response) => {
  response.json(await worker({
    action: "skill_status",
    id: requireInteger(request.params.id, "Skill"),
    status: "disabled",
  }));
}));

app.delete("/api/skills/:id", asyncRoute(async (request, response) => {
  response.json(await worker({
    action: "skill_delete",
    id: requireInteger(request.params.id, "Skill"),
  }));
}));

app.post("/api/memory/extract", asyncRoute(async (request, response) => {
  const body = requestRecord(request.body);
  if (typeof body.text !== "string" || body.text.length > 8000) throw new HttpError("Texto inválido.", 400);
  response.json(await worker({ action: "memory_extract", text: body.text }));
}));

app.post("/api/memory/retrieve", asyncRoute(async (request, response) => {
  const body = requestRecord(request.body);
  if (typeof body.query !== "string" || !body.query.trim() || body.query.length > 1000) throw new HttpError("Consulta inválida.", 400);
  response.json(await worker({ action: "memory_retrieve_ranked", query: body.query, limit: body.limit ?? 8 }));
}));

app.post("/api/memory/remember-confirmed", asyncRoute(async (request, response) => {
  const body = requestRecord(request.body);
  if (typeof body.content !== "string" || typeof body.category !== "string") throw new HttpError("Memória inválida.", 400);
  response.status(201).json(await worker({ action: "memory_remember_confirmed", content: body.content, category: body.category }));
}));

app.get("/api/memory", asyncRoute(async (_request, response) => {
  response.json(await worker({ action: "memory_list" }));
}));

app.post("/api/memory", asyncRoute(async (request, response) => {
  const body = requestRecord(request.body);
  response.status(201).json(await worker({
    action: "memory_add",
    content: body.content,
    category: body.category,
    source: body.source,
    confidence: body.confidence,
    expiresAt: body.expiresAt,
  }));
}));

app.delete("/api/memory/:id", asyncRoute(async (request, response) => {
  response.json(await worker({
    action: "memory_delete",
    id: requireInteger(request.params.id, "Memória"),
  }));
}));

app.post("/api/memory/cleanup", asyncRoute(async (_request, response) => {
  response.json(await worker({ action: "memory_cleanup" }));
}));

app.get("/api/system/policies", asyncRoute(async (_request, response) => {
  response.json(await worker({ action: "system_policies" }));
}));

app.patch("/api/system/policies", asyncRoute(async (request, response) => {
  const body = requestRecord(request.body);
  response.json(await worker({
    action: "system_policies_update",
    policies: body,
  }));
}));

app.get("/api/multiagents", asyncRoute(async (_request, response) => {
  response.json(await worker({ action: "multiagents_list" }));
}));

app.post("/api/multiagents", asyncRoute(async (request, response) => {
  const body = requestRecord(request.body);
  response.status(201).json(await worker({
    action: "multiagent_create",
    name: body.name,
    role: body.role,
    preset: body.preset,
    config: body.config,
  }));
}));

app.patch("/api/multiagents/:id", asyncRoute(async (request, response) => {
  const body = requestRecord(request.body);
  if (body.status !== "active" && body.status !== "paused") {
    throw new HttpError("Status do agente inválido.", 400);
  }
  response.json(await worker({
    action: "multiagent_status", id: requireInteger(request.params.id, "Agente"),
    status: body.status,
  }));
}));

app.get("/api/windows/capabilities", asyncRoute(async (_request, response) => {
  response.json(await worker({ action: "windows_capabilities" }));
}));

app.get("/api/windows", asyncRoute(async (_request, response) => {
  response.json(await worker({ action: "windows_list" }));
}));

app.post("/api/windows/launch", asyncRoute(async (request, response) => {
  const body = requestRecord(request.body);
  if (typeof body.app !== "string" || body.app.length > 100) throw new HttpError("Aplicativo inválido.", 400);
  response.json(await worker({ action: "windows_launch", app: body.app, confirmed: body.confirmed === true }));
}));

app.post("/api/windows/focus", asyncRoute(async (request, response) => {
  const body = requestRecord(request.body);
  if (typeof body.titleContains !== "string" || body.titleContains.length > 100) throw new HttpError("Título inválido.", 400);
  response.json(await worker({ action: "windows_focus", titleContains: body.titleContains, confirmed: body.confirmed === true }));
}));

app.post("/api/multiagents/orchestrate", asyncRoute(async (request, response) => {
  const body = requestRecord(request.body);
  if (typeof body.question !== "string" || !body.question.trim() || body.question.length > 4000) {
    throw new HttpError("Informe uma pergunta de até 4.000 caracteres.", 400);
  }
  response.json(await worker({ action: "multiagent_orchestrate", question: body.question }));
}));

app.post("/api/multiagents/delegate", asyncRoute(async (request, response) => {
  const body = requestRecord(request.body);
  response.status(201).json(await worker({
    action: "multiagent_delegate",
    parentSessionId: body.parentSessionId,
    targetSessionId: body.targetSessionId,
    senderAgentId: body.senderAgentId,
    receiverAgentId: body.receiverAgentId,
    content: body.content,
    depth: body.depth,
  }));
}));

app.post("/api/system/emergency-stop", asyncRoute(async (_request, response) => {
  response.json(await worker({
    action: "system_policies_update",
    policies: { emergencyStop: true },
  }));
}));

app.get("/api/models", asyncRoute(async (_request, response) => {
  let models: string[] = [];
  let ollamaConnected = false;
  let ollamaError: string | null = null;
  try {
    const tags = await fetch(`${OLLAMA_HOST}/api/tags`, {
      signal: AbortSignal.timeout(5_000),
    });
    if (tags.ok) {
      const body = await tags.json() as { models?: Array<{ name?: string }> };
      models = (body.models ?? []).flatMap((model) => model.name ? [model.name] : []);
      ollamaConnected = true;
    } else {
      ollamaError = `Ollama respondeu com HTTP ${tags.status}.`;
    }
  } catch (error) {
    ollamaError = error instanceof Error ? error.message : "Não foi possível consultar o Ollama.";
  }
  const agentModel = process.env.GUILHERME_AI_AGENT_MODEL ?? CHAT_MODEL;
  response.json({
    engine: "ollama",
    defaultProvider: "ollama",
    ollamaConnected,
    ollamaError,
    chatModel: CHAT_MODEL,
    agentModel,
    embedModel: EMBED_MODEL,
    visionModel: process.env.GUILHERME_AI_VISION_MODEL || null,
    installedModels: models,
    chatModelAvailable: models.some((name) => name.split(":")[0] === CHAT_MODEL.split(":")[0]),
    agentModelAvailable: models.some((name) => name.split(":")[0] === agentModel.split(":")[0]),
    providers: [
      {
        name: "ollama",
        engine: "ollama",
        configured: ollamaConnected,
        local: true,
      },
      {
        name: "gemini",
        engine: "gemini",
        configured: typeof process.env.GEMINI_API_KEY === "string"
          && process.env.GEMINI_API_KEY.trim().length > 0,
        local: false,
      },
    ],
  });
}));

app.get("/api/search/providers", asyncRoute(async (_request, response) => {
  response.json(await worker({
    action: "search_providers",
  }));
}));

app.post("/api/search", asyncRoute(async (request, response) => {
  const query = request.body?.query;
  const provider = request.body?.provider;
  const maxResults = request.body?.maxResults ?? 5;
  if (typeof query !== "string" || !query.trim() || query.length > 500) {
    throw new HttpError("A consulta de pesquisa deve ter entre 1 e 500 caracteres.", 400);
  }
  if (
    typeof maxResults !== "number"
    || !Number.isInteger(maxResults)
    || maxResults < 1
    || maxResults > 10
  ) {
    throw new HttpError("A quantidade de resultados deve estar entre 1 e 10.", 400);
  }
  if (provider !== undefined && typeof provider !== "string") {
    throw new HttpError("Provedor de pesquisa inválido.", 400);
  }
  response.json(await worker({
    action: "search_web",
    query,
    provider,
    maxResults,
  }));
}));

app.post("/api/research/deep", asyncRoute(async (request, response) => {
  const question = request.body?.question;
  const limits = request.body?.limits;
  if (typeof question !== "string" || !question.trim() || question.length > 4000) {
    throw new HttpError("A pergunta deve ter entre 1 e 4.000 caracteres.", 400);
  }
  if (limits !== undefined && (!limits || typeof limits !== "object" || Array.isArray(limits))) {
    throw new HttpError("Limites de Deep Research inválidos.", 400);
  }
  const jobId = randomUUID();
  response.status(200);
  response.setHeader("content-type", "text/event-stream; charset=utf-8");
  response.setHeader("cache-control", "no-cache, no-transform");
  response.setHeader("connection", "keep-alive");
  response.flushHeaders();
  response.write(`event: started\ndata: ${JSON.stringify({ jobId })}\n\n`);
  const { process: child, result } = streamResearchWorker({
    action: "deep_research_stream", jobId, question,
    conversationId: request.body?.conversationId, limits: limits ?? {},
  }, (event) => {
    if (!response.writableEnded) response.write(`event: timeline\ndata: ${JSON.stringify(event)}\n\n`);
  });
  activeResearchJobs.set(jobId, child);
  response.on("close", () => {
    if (!response.writableEnded && child.exitCode === null) child.kill();
  });
  try {
    const report = await result;
    if (!response.writableEnded) response.write(`event: done\ndata: ${JSON.stringify({ jobId, ...((report && typeof report === "object") ? report as object : { report }) })}\n\n`);
  } catch (error) {
    if (!response.writableEnded) response.write(`event: error\ndata: ${JSON.stringify({ jobId, error: error instanceof Error ? error.message : "Falha na pesquisa." })}\n\n`);
  } finally {
    activeResearchJobs.delete(jobId);
    if (!response.writableEnded) response.end();
  }
}));

app.get("/api/research/deep/:jobId/events", asyncRoute(async (request, response) => {
  const jobId = routeString(request.params.jobId, "Pesquisa");
  if (!/^[0-9a-f-]{36}$/i.test(jobId)) throw new HttpError("Identificador da pesquisa inválido.", 400);
  response.json(await worker({ action: "deep_research_events", jobId }));
}));

app.delete("/api/research/deep/:jobId", asyncRoute(async (request, response) => {
  const jobId = routeString(request.params.jobId, "Pesquisa");
  const child = activeResearchJobs.get(jobId);
  if (child && child.exitCode === null) child.kill();
  await worker({
    action: "deep_research_event", jobId,
    event: { type: "cancelled", status: "cancelled", message: "Pesquisa cancelada pelo usuário." },
  });
  response.json({ jobId, cancelled: Boolean(child) });
}));

app.delete("/api/conversations/:id", asyncRoute(async (request, response) => {
  response.json(await worker({
    action: "delete_conversation",
    conversationId: requireInteger(request.params.id, "Conversa"),
  }));
}));

app.post("/api/chat", asyncRoute(async (request, response) => {
  const {
    question,
    conversationId,
    useLibrary,
    gmailMessageId,
    provider: requestedProvider,
    allowPrivateContext,
    attachments,
    searchRequested,
    model: requestedModel,
  } = requestRecord(request.body);
  const provider = resolveChatProvider(requestedProvider);
  const chatStartedAt = performance.now();
  if (allowPrivateContext !== undefined && typeof allowPrivateContext !== "boolean") {
    throw new HttpError("A autorização de contexto privado é inválida.", 400);
  }
  const privateContextAuthorized = provider === "ollama" || allowPrivateContext === true;
  if (typeof question !== "string" || question.trim().length === 0 || question.length > 4000) {
    throw new HttpError("Digite uma pergunta com até 4.000 caracteres.", 400);
  }
  if (typeof conversationId !== "number" || !Number.isInteger(conversationId) || conversationId < 1) {
    throw new HttpError("Selecione uma conversa válida.", 400);
  }
  const normalizedAttachments: Array<{ filename: string; mimeType: string; data: string }> = [];
  if (attachments !== undefined) {
    if (!Array.isArray(attachments) || attachments.length > 4) {
      throw new HttpError("Envie até 4 imagens por mensagem.", 400);
    }
    for (const attachment of attachments) {
      if (!attachment || typeof attachment !== "object") {
        throw new HttpError("Anexo de imagem inválido.", 400);
      }
      const record = attachment as Record<string, unknown>;
      const uploaded = validateImageUpload(record.filename, record.contentBase64, record.mimeType);
      normalizedAttachments.push({
        filename: uploaded.name,
        mimeType: uploaded.mimeType,
        data: uploaded.content.toString("base64"),
      });
    }
  }
  if (normalizedAttachments.length && provider === "ollama") {
    const visionModel = process.env.GUILHERME_AI_VISION_MODEL?.trim();
    if (!visionModel) {
      throw new HttpError(
        "O Ollama não está configurado para imagens. Selecione Gemini ou configure GUILHERME_AI_VISION_MODEL.",
        400,
      );
    }
  }
  if (
    gmailMessageId !== undefined
    && (typeof gmailMessageId !== "string" || !/^[A-Za-z0-9_-]{1,200}$/.test(gmailMessageId))
  ) {
    throw new HttpError("Identificador de mensagem Gmail inválido.", 400);
  }
  if (provider === "gemini" && !privateContextAuthorized && gmailMessageId !== undefined) {
    throw new HttpError(
      "Autorize o envio de contexto privado para usar uma mensagem Gmail com Gemini.",
      403,
    );
  }
  if (provider === "gemini" && normalizedAttachments.length && !allowPrivateContext) {
    throw new HttpError(
      "Autorize explicitamente o envio das imagens ao selecionar o Gemini.",
      403,
    );
  }
  let chatModel: string | undefined;
  if (requestedModel !== undefined) {
    if (typeof requestedModel !== "string" || requestedModel.length > 200) {
      throw new HttpError("Modelo selecionado inválido.", 400);
    }
    if (provider === "ollama") {
      const tags = await fetch(`${OLLAMA_HOST}/api/tags`, { signal: AbortSignal.timeout(2_000) });
      if (!tags.ok) throw new HttpError("Não foi possível validar os modelos instalados.", 503);
      const body = await tags.json() as { models?: Array<{ name?: string }> };
      const installed = (body.models ?? []).flatMap((item) => item.name ? [item.name] : []);
      if (!installed.includes(requestedModel)) {
        throw new HttpError("O modelo selecionado não está instalado no Ollama.", 400);
      }
      chatModel = requestedModel;
    }
  }
  if (searchRequested !== undefined && typeof searchRequested !== "boolean") {
    throw new HttpError("O modo de pesquisa inválido.", 400);
  }

  const prepared = await worker<{
    conversationId: number;
    question: string;
    messages: Array<{ role: string; content: string; [key: string]: unknown }>;
    sources: Array<{ source: string; content: string; score: number }>;
    webSources: WebSource[];
    webSearchError?: string;
    gmailIntent: GmailIntent;
  }>({
    action: "prepare_chat",
    question,
    conversationId,
    provider,
    useLibrary: privateContextAuthorized && useLibrary !== false,
    includePrivateContext: privateContextAuthorized,
    searchRequested: searchRequested === true,
    ...(typeof gmailMessageId === "string" ? { gmailMessageId } : {}),
  });
  if (
    provider === "gemini"
    && !privateContextAuthorized
    && prepared.gmailIntent.action !== "none"
  ) {
    throw new HttpError(
      "Esta solicitação requer acesso ao Gmail. Ative a autorização de contexto privado para continuar.",
      403,
    );
  }
  const gmailResult = privateContextAuthorized
    ? await runGmailIntent(prepared.gmailIntent, prepared.question)
    : null;
  if (gmailResult) appendGmailToolResult(prepared.messages, gmailResult);

  if (normalizedAttachments.length) {
    const lastUser = [...prepared.messages].reverse().find((message) => message.role === "user");
    if (lastUser) {
      lastUser.attachments = normalizedAttachments.map((attachment) => ({
        mimeType: attachment.mimeType,
        data: attachment.data,
      }));
    }
  }

  const controller = new AbortController();
  response.on("close", () => {
    if (!response.writableEnded) controller.abort();
  });

  try {
    const tokenStream = provider === "gemini"
      ? await createGeminiContentStream(prepared.messages, { signal: controller.signal })
      : await createOllamaContentStream(
        prepared.messages,
        controller.signal,
        normalizedAttachments.map((attachment) => ({
          mimeType: attachment.mimeType,
          data: attachment.data,
        })),
        process.env.GUILHERME_AI_VISION_MODEL?.trim() || undefined,
        chatModel,
      );

    response.status(200);
    response.setHeader("content-type", "text/event-stream; charset=utf-8");
    response.setHeader("cache-control", "no-cache, no-transform");
    response.setHeader("connection", "keep-alive");
    response.flushHeaders();

    let answer = "";
    for await (const token of tokenStream) {
      answer += token;
      response.write(`data: ${JSON.stringify({ token })}\n\n`);
    }
    if (!answer.trim()) throw new Error("O modelo retornou uma resposta vazia.");

    const answerWithWebReferences = appendWebReferences(answer, prepared.webSources);
    if (answerWithWebReferences !== answer) {
      const references = answerWithWebReferences.slice(answer.length);
      answer = answerWithWebReferences;
      response.write(`data: ${JSON.stringify({ token: references })}\n\n`);
    }

    await worker({
      action: "save_chat",
      conversationId: prepared.conversationId,
      question: prepared.question,
      answer,
      provider,
      diagnostic: {
        eventType: "chat_response",
        provider,
        durationMs: Math.round(performance.now() - chatStartedAt),
        success: true,
        details: {
          tools: [
            ...(prepared.sources.length ? ["library"] : []),
            ...(prepared.webSources.length ? ["web_search"] : []),
            ...(gmailResult ? ["gmail"] : []),
          ],
        },
      },
    });
    response.write(`event: done\ndata: ${JSON.stringify({
      conversationId: prepared.conversationId,
      answer,
      provider,
      sources: prepared.sources,
      webSources: prepared.webSources,
      webSearchError: prepared.webSearchError,
      gmailData: gmailResult?.data,
      gmailDraft: gmailResult?.draft,
    })}\n\n`);
    response.end();
  } catch (error) {
    await worker({
      action: "record_diagnostic",
      eventType: "chat_error",
      provider,
      durationMs: Math.round(performance.now() - chatStartedAt),
      success: false,
      details: { type: error instanceof Error ? error.constructor.name : "unknown" },
    }).catch(() => undefined);
    if (response.headersSent) {
      if (!controller.signal.aborted) {
        const message = error instanceof Error ? error.message : "Falha ao gerar a resposta.";
        response.write(`event: error\ndata: ${JSON.stringify({ error: message })}\n\n`);
      }
      response.end();
      return;
    }
    if (error instanceof GeminiConfigurationError) {
      throw new HttpError(error.message, 503);
    }
    if (error instanceof GeminiApiError) {
      throw new HttpError(error.message, 502);
    }
    throw error;
  }
}));

app.get("/api/diagnostics", asyncRoute(async (_request, response) => {
  response.json(await worker({ action: "diagnostics", limit: 200 }));
}));

app.post("/api/diagnostics/clear", asyncRoute(async (_request, response) => {
  response.json(await worker({ action: "clear_diagnostics" }));
}));

app.get("/api/memories", asyncRoute(async (_request, response) => {
  response.json(await worker({ action: "memories" }));
}));

app.post("/api/memories", asyncRoute(async (request, response) => {
  response.status(201).json(await worker({ action: "add_memory", content: request.body.content }));
}));

app.delete("/api/memories/:id", asyncRoute(async (request, response) => {
  response.json(await worker({
    action: "delete_memory",
    id: requireInteger(request.params.id, "Memória"),
  }));
}));

app.get("/api/notes", asyncRoute(async (_request, response) => {
  response.json(await worker({ action: "notes" }));
}));

app.post("/api/notes", asyncRoute(async (request, response) => {
  response.status(201).json(await worker({ action: "add_note", content: request.body.content }));
}));

app.delete("/api/notes/:id", asyncRoute(async (request, response) => {
  response.json(await worker({
    action: "delete_note",
    id: requireInteger(request.params.id, "Nota"),
  }));
}));

app.get("/api/documents", asyncRoute(async (_request, response) => {
  response.json(await worker({ action: "documents" }));
}));

app.post("/api/images/upload", asyncRoute(async (request, response) => {
  const { filename, contentBase64, mimeType } = request.body as {
    filename?: unknown;
    contentBase64?: unknown;
    mimeType?: unknown;
  };
  const uploaded = validateImageUpload(filename, contentBase64, mimeType);
  const directory = path.join(ROOT, "data", "images");
  await mkdir(directory, { recursive: true });
  const destination = path.join(directory, uploaded.name);
  await writeFile(destination, uploaded.content, { flag: "wx" }).catch((error) => {
    if (error instanceof Error && "code" in error && error.code === "EEXIST") {
      throw new HttpError("Já existe uma imagem com esse nome.", 409);
    }
    throw error;
  });
  response.status(201).json({
    filename: uploaded.name,
    mimeType: uploaded.mimeType,
    uploaded: true,
  });
}));

app.post("/api/documents/upload", asyncRoute(async (request, response) => {
  const { filename, contentBase64 } = request.body as {
    filename?: unknown;
    contentBase64?: unknown;
  };
  const { name, content } = validateDocumentUpload(filename, contentBase64);
  const library = path.join(ROOT, "biblioteca");
  await mkdir(library, { recursive: true });
  const destination = path.join(library, name);
  try {
    await writeFile(destination, content, { flag: "wx" });
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "EEXIST") {
      throw new HttpError("Já existe um arquivo com esse nome. Renomeie antes de enviar.", 409);
    }
    throw error;
  }
  response.status(201).json({ filename: name, uploaded: true });
}));

app.post("/api/documents/index", asyncRoute(async (request, response) => {
  response.json(await worker({
    action: "index_document",
    filename: request.body.filename,
    enableOcr: request.body.enableOcr,
  }));
}));

app.post("/api/documents/reindex", asyncRoute(async (_request, response) => {
  response.json(await worker({ action: "reindex_library" }));
}));

app.delete("/api/documents/:id/index", asyncRoute(async (request, response) => {
  response.json(await worker({
    action: "remove_document",
    id: requireInteger(request.params.id, "Documento"),
  }));
}));

app.post("/api/spreadsheets/upload", asyncRoute(async (request, response) => {
  const { name, content } = validateSpreadsheetUpload(
    request.body.filename,
    request.body.contentBase64,
  );
  const directory = path.join(ROOT, "data", "spreadsheets");
  await mkdir(directory, { recursive: true });
  try {
    await writeFile(path.join(directory, name), content, { flag: "wx" });
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "EEXIST") {
      throw new HttpError("Já existe uma planilha com esse nome. Renomeie antes de enviar.", 409);
    }
    throw error;
  }
  response.status(201).json({ filename: name, uploaded: true });
}));

app.post("/api/spreadsheets/analyze", asyncRoute(async (request, response) => {
  response.json(await worker({
    action: "analyze_spreadsheet",
    filename: request.body.filename,
  }));
}));

app.post("/api/spreadsheets/create", asyncRoute(async (request, response) => {
  response.status(201).json(await worker({
    action: "create_spreadsheet",
    filename: request.body.filename,
    columns: request.body.columns,
    rows: request.body.rows,
    sheets: request.body.sheets,
  }));
}));

app.get("/api/spreadsheets/files/:filename", (request, response, next) => {
  const filename = request.params.filename;
  if (!/^[\p{L}\p{N} ._-]+\.xlsx$/iu.test(filename)) {
    response.status(400).json({ error: "Nome de planilha inválido." });
    return;
  }
  const file = path.join(ROOT, "data", "spreadsheets", filename);
  if (!existsSync(file)) {
    response.status(404).json({ error: "Planilha não encontrada." });
    return;
  }
  response.download(file, filename, (error) => {
    if (error) next(error);
  });
});

app.post("/api/projects/analyze", asyncRoute(async (request, response) => {
  response.json(await worker({
    action: "analyze_project",
    directory: request.body.directory,
  }));
}));

app.get("/api/tools", asyncRoute(async (_request, response) => {
  const localTools = await worker<Array<Record<string, unknown>>>({
    action: "agent_tools",
  });
  response.json([
    ...localTools,
    {
      name: "gmail",
      description: "Integração Gmail com leitura e confirmação específica de envio.",
      category: "integration",
      origin: "integration",
      permission: "send",
      requiresConfirmation: true,
      inputSchema: { type: "object" },
      outputSchema: { type: "object" },
      timeoutSeconds: 15,
      maxOutputBytes: 100_000,
      version: "1.0.0",
      offline: false,
      enabled: gmailService.configured,
      aliases: [],
    },
  ]);
}));

app.post("/api/tools/execute", asyncRoute(async (request, response) => {
  response.json(await worker({
    action: "execute_tool",
    name: request.body.name,
    input: request.body.input,
  }));
}));

app.post("/api/browser/fetch", asyncRoute(async (request, response) => {
  const url = request.body?.url;
  if (typeof url !== "string" || !url.trim() || url.length > 2048) {
    throw new HttpError("Informe uma URL HTTP(S) válida.", 400);
  }
  response.json(await worker({ action: "browser_fetch", url }));
}));

app.get("/api/browser/cache", asyncRoute(async (_request, response) => {
  response.json(await worker({ action: "browser_cache_stats" }));
}));

app.delete("/api/browser/cache", asyncRoute(async (_request, response) => {
  response.json(await worker({ action: "browser_cache_clear" }));
}));

app.post("/api/theology/study", asyncRoute(async (request, response) => {
  const body = requestRecord(request.body);
  response.json(await worker({
    action: "theology_study", passage: body.passage, question: body.question ?? "",
  }));
}));

app.get("/api/mcp/tools", asyncRoute(async (_request, response) => {
  response.json(await mcpClient.listTools());
}));

app.post("/api/mcp/tools/execute", asyncRoute(async (request, response) => {
  const body = requestRecord(request.body);
  const name = typeof body.name === "string" ? body.name : "";
  const args = body.args;
  if (!name || !args || typeof args !== "object" || Array.isArray(args)) {
    throw new HttpError("Informe o nome e os argumentos da ferramenta MCP.", 400);
  }
  if (body.confirm !== true) {
    throw new HttpError("A execução MCP exige confirmação explícita para esta chamada.", 403);
  }
  response.json({
    name,
    result: await mcpClient.callTool(name, args as Record<string, unknown>),
  });
}));

const builtFrontend = path.join(ROOT, "frontend", "dist");
if (existsSync(builtFrontend)) {
  app.use(express.static(builtFrontend));
  app.use((request, response, next) => {
    if (request.method !== "GET" || request.path.startsWith("/api/")) {
      next();
      return;
    }
    response.sendFile(path.join(builtFrontend, "index.html"));
  });
}

app.use("/api", (_request, response) => {
  response.status(404).json({ error: "Rota da API não encontrada." });
});

app.use((error: unknown, _request: Request, response: Response, next: NextFunction) => {
  if (response.headersSent) {
    next(error);
    return;
  }
  const status = error instanceof HttpError ? error.status : 500;
  const message = error instanceof Error ? error.message : "Erro interno inesperado.";
  if (status >= 500) console.error(error);
  response.status(status).json({ error: message });
});

app.listen(PORT, "127.0.0.1", () => {
  console.log(`Neno API local em http://127.0.0.1:${PORT}`);
});

// The scheduler is deliberately opt-in: both the environment flag and persisted
// policy must permit it. Each tick is bounded and never overlaps another tick.
let schedulerTickRunning = false;
const schedulerTimer = setInterval(() => {
  if (schedulerTickRunning) return;
  schedulerTickRunning = true;
  void worker({ action: "scheduler_tick" })
    .catch((error) => console.error("Falha no ciclo do agendador:", error))
    .finally(() => { schedulerTickRunning = false; });
}, 30_000);
schedulerTimer.unref();

async function shutdownMcp(): Promise<void> {
  await mcpClient.close();
}

process.once("SIGINT", () => {
  void shutdownMcp().finally(() => process.exit(0));
});
process.once("SIGTERM", () => {
  void shutdownMcp().finally(() => process.exit(0));
});
