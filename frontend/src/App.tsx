import { lazy, Suspense, useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent as ReactKeyboardEvent } from "react";
import {
  Activity,
  ArrowUp,
  BookOpen,
  Check,
  ChevronDown,
  CircleHelp,
  Clock3,
  Cloud,
  Code2,
  Computer,
  Copy,
  Download,
  Eye,
  FileText,
  FileSpreadsheet,
  FlaskConical,
  FolderOpen,
  Hash,
  History,
  Inbox,
  LogIn,
  LogOut,
  LoaderCircle,
  Mic,
  Mail,
  Menu,
  Moon,
  Plus,
  Search,
  Send,
  Settings,
  ShieldCheck,
  Sparkles,
  Star,
  Sun,
  Trash2,
  Upload,
  UserRound,
  X,
} from "lucide-react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
const VoiceStudio = lazy(() => import("./VoiceStudio"));
const HudOverlay = lazy(() => import("./HudOverlay"));
const AgentControlCenter = lazy(() => import("./AgentControlCenter"));

type Page = "chat" | "voice" | "library" | "memories" | "notes" | "tools" | "settings" | "email";
type ChatProvider = "ollama" | "gemini";
type ChatMode = "chat" | "agent" | "research";
type WebSource = {
  title: string;
  url: string;
  description: string;
  domain?: string;
  publishedAt?: string;
  favicon?: string;
  sourceId?: string;
};
type GmailStatus = { configured: boolean; connected: boolean; email: string | null };
type GmailMessageSummary = {
  id: string;
  threadId: string;
  from: string;
  to: string;
  subject: string;
  date: string;
  snippet: string;
  unread: boolean;
};
type GmailMessage = GmailMessageSummary & {
  cc: string;
  fromAddress: string;
  body: string;
  messageId: string;
  inReplyTo: string;
  references: string;
};
type GmailDraft = {
  to: string;
  cc: string;
  bcc: string;
  subject: string;
  body: string;
  threadId?: string;
  inReplyTo?: string;
  references?: string;
};
type GmailChatData = {
  error?: string;
  messages?: GmailMessageSummary[];
  originalMessage?: GmailMessage;
  from?: string;
  to?: string;
  subject?: string;
  date?: string;
  body?: string;
};
type GmailPreview = {
  previewId: string;
  to: string;
  cc: string;
  bcc: string;
  subject: string;
  body: string;
};
type Message = {
  id: number | string;
  role: "user" | "assistant";
  content: string;
  provider?: ChatProvider | null;
  sources?: Array<{ source: string; content: string; score: number }>;
  webSources?: WebSource[];
  webSearchError?: string;
  gmailData?: GmailChatData;
  gmailDraft?: GmailDraft;
  loading?: boolean;
};
type Conversation = { id: number; title: string; is_default: number; updated_at: string };
type DocumentItem = { id: number; fonte: string; tipo: string; trechos_atuais: number };
type Memory = { id: number; content: string; created_at: string };
type Note = { id: number; conteudo: string; created_at: string };
type Health = {
  ollamaConnected: boolean;
  chatModel: string;
  embedModel: string;
  chatModelAvailable: boolean;
  embedModelAvailable: boolean;
  ollamaError?: string | null;
};
type SheetReport = {
  filename: string;
  sheets: Array<{
    sheet: string;
    rows: number;
    columns: number;
    columnNames: string[];
    missingByColumn: Record<string, number>;
    duplicateRows: number;
    numericSummary: Record<string, { min: number; max: number; mean: number }>;
    sample: Array<Record<string, unknown>>;
    truncated: boolean;
  }>;
};
type ProjectReport = {
  directory: string;
  filesAnalyzed: number;
  capped: boolean;
  technologies: string[];
  extensions: Record<string, number>;
  recommendations: string[];
  pythonFilesChecked: number;
  pythonFilesSkipped: number;
  pythonSyntaxErrors: Array<{ file: string; line: number | null; message: string }>;
  pythonSyntaxErrorsTruncated: boolean;
  sensitiveFilesSkipped: number;
  contentsSentToModel: boolean;
  codeExecuted: boolean;
};
type DocumentTab = { id: string; title: string; content: string };

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: {
      ...(init?.body ? { "content-type": "application/json" } : {}),
      ...init?.headers,
    },
  });
  if (!response.ok) {
    const failure = await response.json().catch(() => ({})) as { error?: string };
    throw new Error(failure.error || `Falha na solicitação (${response.status}).`);
  }
  if (response.headers.get("content-type")?.includes("text/event-stream") && response.body) {
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let finalResult: T | undefined;
    while (true) {
      const { value, done } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      const blocks = buffer.split("\n\n");
      buffer = blocks.pop() ?? "";
      for (const block of blocks) {
        const eventName = block.match(/^event:\s*(.+)$/m)?.[1]?.trim() ?? "message";
        const dataLine = block.split("\n").find((line) => line.startsWith("data:"));
        if (!dataLine) continue;
        const data = JSON.parse(dataLine.slice(5).trim()) as Record<string, unknown>;
        window.dispatchEvent(new CustomEvent("neno:research-timeline", { detail: { type: eventName, data } }));
        if (eventName === "done") finalResult = data as T;
        if (eventName === "error") throw new Error(String(data.error ?? "Falha na pesquisa."));
      }
      if (done) break;
    }
    if (!finalResult) throw new Error("A pesquisa foi encerrada sem relatório final.");
    return finalResult;
  }
  const body = await response.json().catch(() => ({})) as { error?: string } & T;
  return body;
}

function documentTitle(content: string): string {
  const heading = content.match(/^\s{0,3}#{1,2}\s+(.+)$/m)?.[1];
  const firstLine = content.split("\n").find((line) => line.trim()) ?? "";
  const title = (heading ?? firstLine)
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[`*_#]/g, "")
    .trim();
  return title.slice(0, 36) || "Resposta da IA";
}

function App() {
  const [page, setPage] = useState<Page>("chat");
  const [collapsed, setCollapsed] = useState(false);
  const [theme, setTheme] = useState<"dark" | "light">(
    () => localStorage.getItem("guilherme-ai-theme") === "dark" ? "dark" : "light",
  );
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [conversationId, setConversationId] = useState<number | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [messageRatings, setMessageRatings] = useState<Record<string, number>>({});
  const [documentTabs, setDocumentTabs] = useState<DocumentTab[]>([]);
  const [activeDocumentTabId, setActiveDocumentTabId] = useState<string | null>(null);
  const [question, setQuestion] = useState("");
  const [useLibrary, setUseLibrary] = useState(true);
  const [provider, setProvider] = useState<ChatProvider>("ollama");
  const [selectedModel, setSelectedModel] = useState("");
  const [installedModels, setInstalledModels] = useState<string[]>([]);
  const [useSearch, setUseSearch] = useState(false);
  const [chatMode, setChatMode] = useState<ChatMode>("chat");
  const [allowFilesystem, setAllowFilesystem] = useState(false);
  const [allowFilesystemWrite, setAllowFilesystemWrite] = useState(false);
  const [allowFilesystemDelete, setAllowFilesystemDelete] = useState(false);
  const [agentSessionId, setAgentSessionId] = useState<number | null>(null);
  const [agentConfirmationPending, setAgentConfirmationPending] = useState(false);
  const [hudOpen, setHudOpen] = useState(false);
  const [researchTimeline, setResearchTimeline] = useState<Array<{ type: string; status: string; message: string; query?: string; url?: string }>>([]);
  const [researchJobId, setResearchJobId] = useState<string | null>(null);
  const [allowPrivateContext, setAllowPrivateContext] = useState(false);
  const [ocrScans, setOcrScans] = useState(false);
  const [health, setHealth] = useState<Health | null>(null);
  const [documents, setDocuments] = useState<DocumentItem[]>([]);
  const [memories, setMemories] = useState<Memory[]>([]);
  const [notes, setNotes] = useState<Note[]>([]);
  const [memoryText, setMemoryText] = useState("");
  const [noteText, setNoteText] = useState("");
  useEffect(() => {
    const handleResearchEvent = (event: Event) => {
      const detail = (event as CustomEvent<{ type: string; data: Record<string, unknown> }>).detail;
      if (detail.type === "started" && typeof detail.data.jobId === "string") {
        setResearchJobId(detail.data.jobId);
        setResearchTimeline([]);
      } else if (detail.type === "timeline") {
        const item = detail.data as { type?: string; status?: string; message?: string; query?: string; url?: string };
        setResearchTimeline((current) => [...current, {
          type: item.type ?? "event", status: item.status ?? "info",
          message: item.message ?? "", ...(item.query ? { query: item.query } : {}),
          ...(item.url ? { url: item.url } : {}),
        }].slice(-60));
      } else if (detail.type === "done" || detail.type === "error") {
        setResearchJobId(null);
      }
    };
    window.addEventListener("neno:research-timeline", handleResearchEvent);
    return () => window.removeEventListener("neno:research-timeline", handleResearchEvent);
  }, []);
  const [toolInput, setToolInput] = useState("2 * (3 + 4)");
  const [toolResult, setToolResult] = useState("");
  const [spreadsheetReport, setSpreadsheetReport] = useState<SheetReport | null>(null);
  const [spreadsheetName, setSpreadsheetName] = useState("relatorio.xlsx");
  const [spreadsheetJson, setSpreadsheetJson] = useState(
    JSON.stringify({
      sheets: [{
        name: "Dados",
        columns: ["Item", "Quantidade"],
        rows: [["Exemplo", 1]],
      }],
    }, null, 2),
  );
  const [projectDirectory, setProjectDirectory] = useState("");
  const [projectReport, setProjectReport] = useState<ProjectReport | null>(null);
  const [gmailStatus, setGmailStatus] = useState<GmailStatus | null>(null);
  const [gmailMessages, setGmailMessages] = useState<GmailMessageSummary[]>([]);
  const [gmailNextPageToken, setGmailNextPageToken] = useState<string | null>(null);
  const [selectedGmailMessage, setSelectedGmailMessage] = useState<GmailMessage | null>(null);
  const [gmailQuery, setGmailQuery] = useState("in:inbox");
  const [gmailTo, setGmailTo] = useState("");
  const [gmailCc, setGmailCc] = useState("");
  const [gmailBcc, setGmailBcc] = useState("");
  const [gmailSubject, setGmailSubject] = useState("");
  const [gmailBody, setGmailBody] = useState("");
  const [gmailThreadId, setGmailThreadId] = useState("");
  const [gmailInReplyTo, setGmailInReplyTo] = useState("");
  const [gmailReferences, setGmailReferences] = useState("");
  const [gmailPreview, setGmailPreview] = useState<GmailPreview | null>(null);
  const [gmailBusy, setGmailBusy] = useState(false);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [imageAttachments, setImageAttachments] = useState<Array<{
    filename: string;
    mimeType: string;
    contentBase64: string;
  }>>([]);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [mobileSidebar, setMobileSidebar] = useState(false);
  const [conversationSearch, setConversationSearch] = useState("");
  const [sourceMenuOpen, setSourceMenuOpen] = useState(false);
  const [sourcePanelOpen, setSourcePanelOpen] = useState(true);
  const [selectedSourceUrl, setSelectedSourceUrl] = useState("");
  const [voiceBusy, setVoiceBusy] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const conversationSearchInput = useRef<HTMLInputElement>(null);
  const spreadsheetInput = useRef<HTMLInputElement>(null);
  const imageInput = useRef<HTMLInputElement>(null);
  const messageEnd = useRef<HTMLDivElement>(null);
  const composer = useRef<HTMLTextAreaElement>(null);

  const activeDocumentTab = documentTabs.find((tab) => tab.id === activeDocumentTabId) ?? null;
  const openDocumentTab = (message: Message) => {
    const id = String(message.id);
    const tab = { id, title: documentTitle(message.content), content: message.content };
    setDocumentTabs((current) => current.some((item) => item.id === id)
      ? current.map((item) => item.id === id ? tab : item)
      : [...current, tab]);
    setActiveDocumentTabId(id);
  };
  const closeDocumentTab = (id: string) => {
    const remaining = documentTabs.filter((tab) => tab.id !== id);
    setDocumentTabs(remaining);
    if (activeDocumentTabId === id) {
      setActiveDocumentTabId(remaining[remaining.length - 1]?.id ?? null);
    }
  };
  const closeDocumentTabs = () => {
    setDocumentTabs([]);
    setActiveDocumentTabId(null);
  };
  const handleDocumentTabKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    const currentIndex = documentTabs.findIndex((tab) => tab.id === activeDocumentTabId);
    let nextIndex = currentIndex;
    if (event.key === "ArrowRight") nextIndex = (currentIndex + 1) % documentTabs.length;
    else if (event.key === "ArrowLeft") nextIndex = (currentIndex - 1 + documentTabs.length) % documentTabs.length;
    else if (event.key === "Home") nextIndex = 0;
    else if (event.key === "End") nextIndex = documentTabs.length - 1;
    else return;
    event.preventDefault();
    const nextTab = documentTabs[nextIndex];
    setActiveDocumentTabId(nextTab.id);
    requestAnimationFrame(() => document.getElementById(`document-tab-${nextTab.id}`)?.focus());
  };

  const latestWebSources = [...messages]
    .reverse()
    .find((message) => message.role === "assistant" && message.webSources?.length)?.webSources ?? [];

  const listenInChat = async () => {
    if (voiceBusy || busy) return;
    setVoiceBusy(true);
    setError("");
    try {
      const result = await api<{ text: string }>("/api/voice/listen", {
        method: "POST",
        body: JSON.stringify({ durationSeconds: 7 }),
      });
      const transcript = result.text.trim();
      if (!transcript) {
        setNotice("Não foi possível identificar fala. Tente novamente.");
        return;
      }
      setQuestion(transcript);
      await sendMessage(transcript);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Não foi possível usar o microfone.");
    } finally {
      setVoiceBusy(false);
    }
  };

  const speakMessage = async (message: Message) => {
    if (!message.content) return;
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }
    setVoiceBusy(true);
    try {
      const result = await api<{ audioBase64: string; mimeType: string }>("/api/voice/synthesize", {
        method: "POST",
        body: JSON.stringify({ text: message.content.slice(0, 8000), voiceId: "jarvis" }),
      });
      const audio = new Audio(`data:${result.mimeType};base64,${result.audioBase64}`);
      audioRef.current = audio;
      audio.addEventListener("ended", () => {
        audioRef.current = null;
        setVoiceBusy(false);
      });
      await audio.play();
    } catch (cause) {
      setVoiceBusy(false);
      setError(cause instanceof Error ? cause.message : "Não foi possível reproduzir a resposta.");
    }
  };

  const stopSpeaking = () => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }
    setVoiceBusy(false);
  };

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("guilherme-ai-theme", theme);
  }, [theme]);

  useEffect(() => {
    const handleShortcut = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        conversationSearchInput.current?.focus();
      }
    };
    window.addEventListener("keydown", handleShortcut);
    return () => window.removeEventListener("keydown", handleShortcut);
  }, []);

  useEffect(() => {
    void api<{
      installedModels: string[];
      chatModel: string;
    }>("/api/models")
      .then((result) => {
        setInstalledModels(result.installedModels);
        setSelectedModel((current) => current || result.chatModel);
      })
      .catch(() => {
        setInstalledModels([]);
      });
  }, []);

  const refreshHealth = useCallback(async () => {
    try {
      setHealth(await api<Health>("/api/health"));
    } catch {
      setHealth({
        ollamaConnected: false,
        chatModel: "guilherme-ai",
        embedModel: "nomic-embed-text",
        chatModelAvailable: false,
        embedModelAvailable: false,
      });
    }
  }, []);

  const refreshConversations = useCallback(async () => {
    const data = await api<Conversation[]>("/api/conversations");
    setConversations(data);
    return data;
  }, []);

  const selectConversation = useCallback(async (id: number, showChat = true) => {
    setConversationId(id);
    if (showChat) setPage("chat");
    setError("");
    const data = await api<Array<Omit<Message, "sources">>>(`/api/conversations/${id}/messages`);
    setMessages(data.map((message) => ({ ...message, role: message.role as Message["role"] })));
  }, []);

  useEffect(() => {
    void refreshHealth();
    const timer = window.setInterval(() => void refreshHealth(), 30000);
    void refreshConversations()
      .then(async (items) => {
        const selected = items[0] ?? await api<Conversation>("/api/conversations", { method: "POST" });
        if (selected) await selectConversation(selected.id, false);
      })
      .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : "Não foi possível iniciar."));
    return () => window.clearInterval(timer);
  }, [refreshConversations, refreshHealth, selectConversation]);

  useEffect(() => {
    messageEnd.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages]);

  useEffect(() => {
    const handleHudShortcut = (event: KeyboardEvent) => {
      if (event.ctrlKey && event.shiftKey && event.key.toLowerCase() === "h") {
        event.preventDefault();
        setHudOpen((current) => !current);
      }
    };
    window.addEventListener("keydown", handleHudShortcut);
    return () => window.removeEventListener("keydown", handleHudShortcut);
  }, []);

  const loadGmailMessages = useCallback(async (
    query: string,
    pageToken?: string,
    append = false,
  ) => {
    const parameters = new URLSearchParams({ q: query, limit: "10" });
    if (pageToken) parameters.set("pageToken", pageToken);
    const result = await api<{
      messages: GmailMessageSummary[];
      nextPageToken: string | null;
      resultSizeEstimate: number;
    }>(`/api/gmail/messages?${parameters.toString()}`);
    setGmailMessages((current) => append ? [...current, ...result.messages] : result.messages);
    setGmailNextPageToken(result.nextPageToken);
  }, []);

  const refreshGmail = useCallback(async () => {
    const status = await api<GmailStatus>("/api/gmail/status");
    setGmailStatus(status);
    if (status.connected) await loadGmailMessages(gmailQuery);
    else {
      setGmailMessages([]);
      setGmailNextPageToken(null);
      setSelectedGmailMessage(null);
    }
  }, [gmailQuery, loadGmailMessages]);

  const refreshPageData = useCallback(async (target: Page) => {
    try {
      if (target === "library") setDocuments(await api<DocumentItem[]>("/api/documents"));
      if (target === "memories") setMemories(await api<Memory[]>("/api/memories"));
      if (target === "notes") setNotes(await api<Note[]>("/api/notes"));
      if (target === "email") await refreshGmail();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Falha ao carregar os dados.");
    }
  }, [refreshGmail]);

  const navigate = (target: Page) => {
    setPage(target);
    setError("");
    setNotice("");
    setMobileSidebar(false);
    void refreshPageData(target);
  };

  const newConversation = async () => {
    try {
      const created = await api<Conversation>("/api/conversations", { method: "POST" });
      setConversationId(created.id);
      setMessages([]);
      setPage("chat");
      setError("");
      setNotice("");
      await refreshConversations();
      setMobileSidebar(false);
      composer.current?.focus();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Não foi possível criar a conversa.");
    }
  };

  const respondAgentConfirmation = async (confirmed: boolean) => {
    if (!agentSessionId) return;
    try {
      const result = await api<{ status: string }>(`/api/agents/${agentSessionId}/confirm`, {
        method: "POST",
        body: JSON.stringify({ confirmed }),
      });
      setAgentConfirmationPending(false);
      setNotice(confirmed
        ? result.status === "completed" ? "Ação confirmada e executada." : "Ação confirmada."
        : "Ação recusada.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Não foi possível registrar a confirmação.");
    }
  };

  const cancelAgent = async () => {
    if (!agentSessionId) return;
    try {
      await api<{ status: string }>(`/api/agents/${agentSessionId}/cancel`, { method: "POST" });
      setNotice("Cancelamento solicitado.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Não foi possível cancelar o agente.");
    }
  };

  const sendAgentMessage = async (value: string): Promise<string | undefined> => {
    const trimmed = value.trim();
    if (!trimmed || busy || !conversationId) return;
    setError("");
    setNotice("");
    setQuestion("");
    setBusy(true);
    const userMessage: Message = {
      id: `agent-user-${Date.now()}`,
      role: "user",
      content: trimmed,
    };
    const assistantId = `agent-assistant-${Date.now()}`;
    setMessages((current) => [
      ...current,
      userMessage,
      { id: assistantId, role: "assistant", content: "", loading: true, provider: "ollama" },
    ]);
    try {
      const response = await fetch("/api/agents/run", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          question: trimmed,
          conversationId,
          provider: "ollama",
          model: selectedModel || undefined,
          preset: "chat",
          allowNetwork: false,
          requireConfirmation: true,
          allowFilesystem,
          allowFilesystemWrite,
          allowFilesystemDelete,
        }),
      });
      if (!response.ok || !response.body) {
        const body = await response.json().catch(() => ({})) as { error?: string };
        throw new Error(body.error || "Não foi possível iniciar o agente.");
      }
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let eventName = "message";
      let finalAnswer = "";
      let completed = false;
      const processEvent = (raw: string) => {
        let data = "";
        for (const line of raw.split("\n")) {
          if (line.startsWith("event:")) eventName = line.slice(6).trim();
          if (line.startsWith("data:")) data += line.slice(5).trim();
        }
        if (!data) return;
        const event = JSON.parse(data) as {
          sessionId?: number;
          answer?: string;
          status?: string;
          error?: string;
          message?: string;
          tool?: string;
          argumentsSummary?: string;
        };
        if (eventName === "confirmation_required") {
          setAgentSessionId(event.sessionId ?? null);
          setAgentConfirmationPending(true);
          const details = [event.tool, event.argumentsSummary].filter(Boolean).join(" — ");
          setNotice(details
            ? `${event.message || "Uma ação requer confirmação."} ${details}`
            : event.message || "Uma ação requer confirmação.");
        }
        if (eventName === "done") {
          completed = true;
          setAgentSessionId(event.sessionId ?? null);
          setAgentConfirmationPending(event.status === "waiting_confirmation");
          finalAnswer = event.answer || "";
          setMessages((current) => current.map((message) => message.id === assistantId
            ? {
              ...message,
              content: finalAnswer,
              provider: "ollama",
              loading: false,
            }
            : message));
        }
        if (eventName === "error") {
          throw new Error(event.error || "Falha ao executar o agente.");
        }
        eventName = "message";
      };
      while (true) {
        const { value: chunk, done } = await reader.read();
        buffer += decoder.decode(chunk, { stream: !done });
        const events = buffer.split("\n\n");
        buffer = events.pop() ?? "";
        for (const event of events) processEvent(event);
        if (done) break;
      }
      if (buffer.trim()) processEvent(buffer);
      if (!completed) throw new Error("A execução do agente terminou sem resultado.");
      return finalAnswer || undefined;
    } catch (cause) {
      setMessages((current) => current.filter((message) => message.id !== assistantId));
      setError(cause instanceof Error ? cause.message : "Falha ao executar o agente.");
      return undefined;
    } finally {
      setBusy(false);
    }
  };

  const sendDeepResearch = async (value: string): Promise<string | undefined> => {
    const trimmed = value.trim();
    if (!trimmed || busy || !conversationId) return;
    setError("");
    setNotice("");
    setQuestion("");
    setBusy(true);
    const userMessage: Message = { id: `research-user-${Date.now()}`, role: "user", content: trimmed };
    const assistantId = `research-assistant-${Date.now()}`;
    setMessages((current) => [
      ...current,
      userMessage,
      { id: assistantId, role: "assistant", content: "", loading: true },
    ]);
    try {
      const result = await api<{
        reportId: number;
        report: {
          perguntaOriginal: string;
          objetivo: string;
          metodologia: { consultas: string[]; provedor: string | null; fallback: boolean; paginasLidas: number };
          resumoExecutivo: string;
          desenvolvimento: string;
          evidencias: string[] | string;
          divergencias: string[] | string;
          limitacoes: string;
          conclusoes: string[] | string;
          fontes: Array<{ titulo: string; url: string; data: string }>;
        };
        sources: WebSource[];
        timeline: Array<{ type: string; status: string; message: string }>;
      }>("/api/research/deep", {
        method: "POST",
        body: JSON.stringify({
          question: trimmed,
          conversationId,
          limits: { queries: 6, sources: 8, pages: 5, timeoutSeconds: 120 },
        }),
      });
      const asList = (value: string[] | string): string =>
        Array.isArray(value) ? value.map((item) => `- ${item}`).join("\n") : value;
      const sources = result.report.fontes.map((source, index) =>
        `[${index + 1}] [${source.titulo}](${source.url})${source.data ? ` — ${source.data}` : ""}`
      ).join("\n");
      const answer = [
        `# Relatório de Deep Research`,
        `## Pergunta original`,
        result.report.perguntaOriginal,
        `## Objetivo`,
        result.report.objetivo,
        `## Resumo executivo`,
        result.report.resumoExecutivo,
        `## Desenvolvimento`,
        result.report.desenvolvimento || "Nenhuma síntese adicional foi fornecida.",
        `## Evidências`,
        asList(result.report.evidencias),
        `## Divergências`,
        asList(result.report.divergencias),
        `## Limitações`,
        result.report.limitacoes,
        `## Conclusões`,
        asList(result.report.conclusoes),
        `## Metodologia`,
        `- Consultas: ${result.report.metodologia.consultas.join("; ")}`,
        `- Provedor: ${result.report.metodologia.provedor ?? "não disponível"}`,
        `- Fallback: ${result.report.metodologia.fallback ? "sim" : "não"}`,
        `- Páginas lidas: ${result.report.metodologia.paginasLidas}`,
        `## Fontes`,
        sources || "Nenhuma fonte rastreável foi obtida.",
      ].join("\n\n");
      setMessages((current) => current.map((message) =>
        message.id === assistantId
          ? {
              ...message,
              content: answer,
              loading: false,
              webSources: result.sources,
            }
          : message
      ));
      setNotice(`Deep Research concluída com ${result.sources.length} fontes.`);
      return answer;
    } catch (cause) {
      setMessages((current) => current.filter((message) => message.id !== assistantId));
      setError(cause instanceof Error ? cause.message : "Falha ao executar Deep Research.");
      return undefined;
    } finally {
      setBusy(false);
    }
  };

  const sendMessage = async (
    value: string,
    gmailMessageId?: string,
    options: { forceChat?: boolean; includePrivateContext?: boolean; includeAttachments?: boolean } = {},
  ): Promise<string | undefined> => {
    const trimmed = value.trim() || (imageAttachments.length ? "Analise esta imagem." : "");
    if (!trimmed || busy || !conversationId) return;
    const normalizedHudCommand = trimmed
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLocaleLowerCase("pt-BR")
      .replace(/[.,!?;:]/g, "")
      .replace(/\s+/g, " ")
      .trim();

    const openHudCommands = new Set([
      "abrir hud", "ativar hud", "mostrar hud", "iniciar hud",
      "abrir interface hud", "ativar interface hud", "mostrar interface hud",
      "neno abrir hud", "neno abra hud", "neno abra a hud", "neno abrir a hud",
      "neno abra a interface hud", "abrir painel jarvis", "abrir interface jarvis",
      "modo hud", "!hud",
    ]);

    const closeHudCommands = new Set([
      "fechar hud", "ocultar hud", "desativar hud", "fechar interface hud",
      "neno fechar hud", "neno feche a hud", "!hud fechar",
    ]);

    const hudAction = openHudCommands.has(normalizedHudCommand)
      ? "open"
      : closeHudCommands.has(normalizedHudCommand) ? "close" : null;

    if (hudAction) {
      const response = hudAction === "open"
        ? "HUD ativada. O painel está pronto; use Esc ou o botão Fechar para retornar ao chat."
        : "HUD fechada. Voltamos à conversa.";
      setHudOpen(hudAction === "open");
      setError("");
      setNotice(hudAction === "open" ? "HUD ativada pelo chat." : "HUD fechada pelo chat.");
      setQuestion("");
      setMessages((current) => [
        ...current,
        { id: `hud-user-${Date.now()}`, role: "user", content: trimmed },
        { id: `hud-assistant-${Date.now() + 1}`, role: "assistant", content: response },
      ]);
      return response;
    }

    if (chatMode === "research") {
      return sendDeepResearch(trimmed);
    }

    if (chatMode === "agent" && !options.forceChat) {
      return sendAgentMessage(trimmed);
    }
    if (provider === "gemini" && gmailMessageId && !allowPrivateContext) {
      setError("Para usar conteúdo do Gmail com Gemini, autorize o envio de contexto privado.");
      return;
    }
    const sharePrivateContext = provider === "ollama"
      || (options.includePrivateContext ?? allowPrivateContext);
    const attachments = options.includeAttachments === false ? [] : imageAttachments;
    setError("");
    setNotice("");
    setQuestion("");
    if (options.includeAttachments !== false) setImageAttachments([]);
    setBusy(true);
    if (provider === "gemini") setAllowPrivateContext(false);
    const userMessage: Message = { id: `user-${Date.now()}`, role: "user", content: trimmed };
    const assistantId = `assistant-${Date.now()}`;
    setMessages((current) => [
      ...current,
      userMessage,
      { id: assistantId, role: "assistant", content: "", loading: true },
    ]);

    try {
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          question: trimmed,
          conversationId,
          useLibrary,
          provider,
          allowPrivateContext: sharePrivateContext,
          attachments,
          searchRequested: useSearch,
          model: provider === "ollama" && selectedModel ? selectedModel : undefined,
          ...(gmailMessageId ? { gmailMessageId } : {}),
        }),
      });
      if (!response.ok || !response.body) {
        const body = await response.json().catch(() => ({})) as { error?: string };
        throw new Error(body.error || "Não foi possível iniciar a resposta.");
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let eventName = "message";
      let completed = false;
      let finalAnswer = "";
      const processEvent = (raw: string) => {
        let data = "";
        for (const line of raw.split("\n")) {
          if (line.startsWith("event:")) eventName = line.slice(6).trim();
          if (line.startsWith("data:")) data += line.slice(5).trim();
        }
        if (!data) return;
        const event = JSON.parse(data) as {
          token?: string;
          answer?: string;
          sources?: Message["sources"];
          webSources?: WebSource[];
          gmailData?: GmailChatData;
          gmailDraft?: GmailDraft;
          error?: string;
          provider?: ChatProvider;
        };
        if (eventName === "error") throw new Error(event.error || "Falha ao gerar a resposta.");
        if (eventName === "done") {
          completed = true;
          finalAnswer = event.answer ?? "";
          if (event.webSearchError) setNotice(event.webSearchError);
          setMessages((current) => current.map((message) => message.id === assistantId
            ? {
              ...message,
              content: event.answer ?? message.content,
              provider: event.provider,
              sources: event.sources,
              webSources: event.webSources,
              gmailData: event.gmailData,
              gmailDraft: event.gmailDraft,
              loading: false,
            }
            : message));
          return;
        }
        if (event.token) {
          setMessages((current) => current.map((message) => message.id === assistantId
            ? { ...message, content: message.content + event.token, loading: false }
            : message));
        }
        eventName = "message";
      };

      while (true) {
        const { value: chunk, done } = await reader.read();
        buffer += decoder.decode(chunk, { stream: !done });
        const events = buffer.split("\n\n");
        buffer = events.pop() ?? "";
        for (const event of events) processEvent(event);
        if (done) break;
      }
      if (buffer.trim()) processEvent(buffer);
      if (!completed) throw new Error("A conexão terminou antes da resposta ser salva.");
      await refreshConversations();
      return finalAnswer || undefined;
    } catch (cause) {
      setMessages((current) => current.filter((message) => message.id !== assistantId));
      setError(cause instanceof Error ? cause.message : "Falha ao conversar com o modelo.");
      return undefined;
    } finally {
      setBusy(false);
    }
  };

  const searchGmail = async (event: FormEvent) => {
    event.preventDefault();
    setError("");
    setGmailBusy(true);
    setSelectedGmailMessage(null);
    setGmailNextPageToken(null);
    try {
      await loadGmailMessages(gmailQuery.trim() || "in:inbox");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Não foi possível pesquisar o Gmail.");
    } finally {
      setGmailBusy(false);
    }
  };

  const loadMoreGmail = async () => {
    if (!gmailNextPageToken) return;
    setError("");
    setGmailBusy(true);
    try {
      await loadGmailMessages(gmailQuery, gmailNextPageToken, true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Não foi possível carregar mais mensagens.");
    } finally {
      setGmailBusy(false);
    }
  };

  const openGmailMessage = async (messageId: string) => {
    setError("");
    setGmailBusy(true);
    try {
      setSelectedGmailMessage(await api<GmailMessage>(`/api/gmail/messages/${encodeURIComponent(messageId)}`));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Não foi possível abrir a mensagem.");
    } finally {
      setGmailBusy(false);
    }
  };

  const disconnectGmail = async () => {
    if (!window.confirm("Desconectar a conta e remover as credenciais locais?")) return;
    setError("");
    setGmailBusy(true);
    try {
      const result = await api<{ remoteRevoked: boolean }>("/api/gmail/disconnect", {
        method: "POST",
        body: JSON.stringify({}),
      });
      setGmailStatus({ configured: gmailStatus?.configured ?? false, connected: false, email: null });
      setGmailMessages([]);
      setSelectedGmailMessage(null);
      setGmailPreview(null);
      setNotice(result.remoteRevoked
        ? "Conta desconectada, credenciais locais removidas e acesso Google revogado."
        : "Credenciais locais removidas; não foi possível confirmar a revogação no Google.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Não foi possível desconectar o Gmail.");
    } finally {
      setGmailBusy(false);
    }
  };

  const createGmailPreview = async (event: FormEvent) => {
    event.preventDefault();
    setError("");
    setGmailBusy(true);
    try {
      const preview = await api<GmailPreview>("/api/gmail/send/preview", {
        method: "POST",
        body: JSON.stringify({
          to: gmailTo,
          cc: gmailCc,
          bcc: gmailBcc,
          subject: gmailSubject,
          body: gmailBody,
          ...(gmailThreadId ? { threadId: gmailThreadId } : {}),
          ...(gmailInReplyTo ? { inReplyTo: gmailInReplyTo } : {}),
          ...(gmailReferences ? { references: gmailReferences } : {}),
        }),
      });
      setGmailPreview(preview);
      setNotice("Confira os destinatários e o conteúdo antes de confirmar o envio.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Não foi possível preparar a prévia.");
    } finally {
      setGmailBusy(false);
    }
  };

  const confirmGmailSend = async () => {
    if (!gmailPreview) return;
    setError("");
    setGmailBusy(true);
    try {
      const sent = await api<{ id: string }>("/api/gmail/send/" + encodeURIComponent(gmailPreview.previewId) + "/confirm", {
        method: "POST",
        body: JSON.stringify({ confirmed: true }),
      });
      setGmailPreview(null);
      setGmailTo("");
      setGmailCc("");
      setGmailBcc("");
      setGmailSubject("");
      setGmailBody("");
      setGmailThreadId("");
      setGmailInReplyTo("");
      setGmailReferences("");
      setNotice(`E-mail enviado. Identificador: ${sent.id}`);
      try {
        await loadGmailMessages(gmailQuery);
      } catch {
        setNotice(`E-mail enviado. Identificador: ${sent.id}. Não foi possível atualizar a lista.`);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Não foi possível enviar o e-mail.");
    } finally {
      setGmailBusy(false);
    }
  };

  const useGmailDraft = (draft: GmailDraft) => {
    setGmailTo(draft.to);
    setGmailCc(draft.cc);
    setGmailBcc(draft.bcc);
    setGmailSubject(draft.subject);
    setGmailBody(draft.body);
    setGmailThreadId(draft.threadId ?? "");
    setGmailInReplyTo(draft.inReplyTo ?? "");
    setGmailReferences(draft.references ?? "");
    setGmailPreview(null);
    navigate("email");
    setNotice("Rascunho carregado para revisão. O envio exige uma confirmação separada.");
  };

  const replyToSelectedGmailMessage = () => {
    if (!selectedGmailMessage) return;
    setPage("chat");
    void sendMessage("Prepare uma resposta para esta mensagem do Gmail.", selectedGmailMessage.id);
  };

  const submitMessage = (event: FormEvent) => {
    event.preventDefault();
    void sendMessage(question);
  };

  const uploadFile = async (file?: File) => {
    if (!file) return;
    setError("");
    setNotice("");
    if (file.size > 20 * 1024 * 1024) {
      setError("O arquivo excede o limite de 20 MB.");
      return;
    }
    if (!/\.(txt|pdf)$/i.test(file.name)) {
      setError("Envie um arquivo TXT ou PDF.");
      return;
    }
    setUploading(true);
    try {
      const contentBase64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error("Não foi possível ler o arquivo."));
        reader.onload = () => {
          const result = String(reader.result);
          resolve(result.slice(result.indexOf(",") + 1));
        };
        reader.readAsDataURL(file);
      });
      await api("/api/documents/upload", {
        method: "POST",
        body: JSON.stringify({ filename: file.name, contentBase64 }),
      });
      const result = await api<{ status: string }>("/api/documents/index", {
        method: "POST",
        body: JSON.stringify({
          filename: file.name,
          enableOcr: ocrScans && file.name.toLowerCase().endsWith(".pdf"),
        }),
      });
      setNotice(result.status === "indexed" ? `${file.name} enviado e indexado.` : `${file.name}: ${result.status}.`);
      await refreshPageData("library");
      setPage("library");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Falha ao enviar o arquivo.");
    } finally {
      setUploading(false);
      if (fileInput.current) fileInput.current.value = "";
    }
  };

  const addRecord = async (kind: "memories" | "notes") => {
    const content = kind === "memories" ? memoryText : noteText;
    if (!content.trim()) return;
    try {
      await api(`/api/${kind}`, { method: "POST", body: JSON.stringify({ content }) });
      if (kind === "memories") {
        setMemoryText("");
        setMemories(await api<Memory[]>("/api/memories"));
      } else {
        setNoteText("");
        setNotes(await api<Note[]>("/api/notes"));
      }
      setNotice(kind === "memories" ? "Memória salva." : "Nota salva.");
      setError("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Não foi possível salvar.");
    }
  };

  const removeRecord = async (kind: "memories" | "notes", id: number) => {
    if (!window.confirm("Confirma a exclusão deste item?")) return;
    try {
      await api(`/api/${kind}/${id}`, { method: "DELETE" });
      if (kind === "memories") setMemories(await api<Memory[]>("/api/memories"));
      else setNotes(await api<Note[]>("/api/notes"));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Não foi possível excluir.");
    }
  };

  const runTool = async (name: "calculator" | "datetime") => {
    setError("");
    setToolResult("");
    try {
      const result = await api<{ result: string | number }>("/api/tools/execute", {
        method: "POST",
        body: JSON.stringify({ name, input: toolInput }),
      });
      setToolResult(String(result.result));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Não foi possível executar a ferramenta.");
    }
  };

  const analyzeSpreadsheet = async (file?: File) => {
    if (!file) return;
    setError("");
    setNotice("");
    setSpreadsheetReport(null);
    if (file.size > 20 * 1024 * 1024 || !/\.(csv|xlsx)$/i.test(file.name)) {
      setError("Envie um arquivo CSV ou XLSX de até 20 MB.");
      return;
    }
    setUploading(true);
    try {
      const contentBase64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error("Não foi possível ler a planilha."));
        reader.onload = () => resolve(String(reader.result).split(",", 2)[1] ?? "");
        reader.readAsDataURL(file);
      });
      await api("/api/spreadsheets/upload", {
        method: "POST",
        body: JSON.stringify({ filename: file.name, contentBase64 }),
      });
      const result = await api<SheetReport>("/api/spreadsheets/analyze", {
        method: "POST",
        body: JSON.stringify({ filename: file.name }),
      });
      setSpreadsheetReport(result);
      setNotice(`${file.name} analisado localmente.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Não foi possível analisar a planilha.");
    } finally {
      setUploading(false);
      if (spreadsheetInput.current) spreadsheetInput.current.value = "";
    }
  };

  const createWorkbook = async (event: FormEvent) => {
    event.preventDefault();
    setError("");
    setNotice("");
    try {
      const data = JSON.parse(spreadsheetJson) as {
        sheets?: unknown;
        columns?: unknown;
        rows?: unknown;
      };
      let payload: Record<string, unknown>;
      if (Array.isArray(data.sheets)) {
        payload = { sheets: data.sheets };
      } else if (Array.isArray(data.columns) && Array.isArray(data.rows)) {
        payload = { columns: data.columns, rows: data.rows };
      } else {
        throw new Error("O JSON precisa ter sheets ou as listas columns e rows.");
      }
      const result = await api<{ filename: string; sheets: string[]; charts: number }>("/api/spreadsheets/create", {
        method: "POST",
        body: JSON.stringify({ filename: spreadsheetName, ...payload }),
      });
      setNotice(
        `${result.filename} criado com ${result.sheets.length} aba(s) e `
        + `${result.charts} gráfico(s). Baixe-o abaixo.`,
      );
      setSpreadsheetReport({
        filename: result.filename,
        sheets: [],
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Não foi possível criar a planilha.");
    }
  };

  const analyzeProject = async (event: FormEvent) => {
    event.preventDefault();
    setError("");
    setNotice("");
    setProjectReport(null);
    try {
      const result = await api<ProjectReport>("/api/projects/analyze", {
        method: "POST",
        body: JSON.stringify({ directory: projectDirectory }),
      });
      setProjectReport(result);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Não foi possível analisar o projeto.");
    }
  };

  const deleteConversation = async (event: React.MouseEvent, item: Conversation) => {
    event.stopPropagation();
    if (item.is_default || !window.confirm(`Excluir a conversa "${item.title}"?`)) return;
    try {
      await api(`/api/conversations/${item.id}`, { method: "DELETE" });
      const remaining = await refreshConversations();
      if (conversationId === item.id && remaining[0]) await selectConversation(remaining[0].id);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Não foi possível excluir a conversa.");
    }
  };

  const copyText = async (content: string) => {
    try {
      await navigator.clipboard.writeText(content);
      setNotice("Resposta copiada.");
    } catch {
      setError("Não foi possível copiar. Verifique a permissão da área de transferência.");
    }
  };

  const title = page === "chat"
    ? conversations.find((item) => item.id === conversationId)?.title ?? "Nova conversa"
    : ({
      library: "Biblioteca",
      voice: "Conversa por voz",
      memories: "Memórias",
      notes: "Notas",
      tools: "Ferramentas",
      settings: "Configurações",
      email: "E-mail",
    } as Record<Exclude<Page, "chat">, string>)[page];
  const filteredConversations = conversations.filter((item) => (
    item.title.toLocaleLowerCase("pt-BR").includes(conversationSearch.toLocaleLowerCase("pt-BR"))
  ));

  return (
    <div className={`app-shell ${collapsed ? "sidebar-collapsed" : ""} ${mobileSidebar ? "mobile-sidebar-open" : ""}`}>
      {mobileSidebar && <button className="mobile-backdrop" onClick={() => setMobileSidebar(false)} aria-label="Fechar menu" />}
      <aside className="sidebar">
        <div className="brand-row">
          <div className="brand-mark"><Sparkles size={18} /></div>
          {!collapsed && <span className="brand-name"><b>Neno</b></span>}
          <button className="icon-button sidebar-toggle" onClick={() => setCollapsed(!collapsed)} aria-label="Recolher menu">
            {collapsed ? <Menu size={18} /> : <ChevronDown className="rotate-side" size={17} />}
          </button>
        </div>

        {!collapsed && (
          <label className="conversation-search">
            <Search size={15} />
            <input
              ref={conversationSearchInput}
              value={conversationSearch}
              onChange={(event) => setConversationSearch(event.target.value)}
              placeholder="Buscar conversas"
              aria-label="Buscar conversas"
            />
            <kbd>⌘ K</kbd>
          </label>
        )}

        <button className="new-chat-button" onClick={() => void newConversation()} title="Nova conversa">
          <Plus size={17} /> {!collapsed && <span>Nova conversa</span>}
        </button>

        <div className="nav-list">
          <button className={`nav-item ${page === "library" ? "active" : ""}`} onClick={() => navigate("library")} title="Biblioteca">
            <BookOpen size={17} /><span>{!collapsed && "Biblioteca"}</span>
          </button>

          {!collapsed && <div className="sidebar-section-heading"><span>MEU NENO</span></div>}
          <button className={`nav-item ${page === "tools" ? "active" : ""}`} onClick={() => navigate("tools")} title="Habilidades e ferramentas">
            <Sparkles size={17} /><span>{!collapsed && "Habilidades & Ferramentas"}</span>
          </button>
          <button className={`nav-item ${page === "memories" || page === "notes" ? "active" : ""}`} onClick={() => navigate("memories")} title="Memórias e notas">
            <Hash size={17} /><span>{!collapsed && "Memórias & Notas"}</span>
          </button>
          <button className={`nav-item ${page === "email" ? "active" : ""}`} onClick={() => navigate("email")} title="Gmail">
            <Mail size={17} /><span>{!collapsed && "Gmail"}</span>
          </button>

          {!collapsed && <div className="sidebar-section-heading"><span>EXPLORAR</span></div>}
          <button className="nav-item" onClick={() => navigate("tools")} title="Análise de projetos">
            <FolderOpen size={17} /><span>{!collapsed && "Análise de Projetos"}</span>
          </button>
          <button className="nav-item" onClick={() => navigate("tools")} title="Planilhas XLSX e CSV">
            <FileSpreadsheet size={17} /><span>{!collapsed && "Planilhas XLSX/CSV"}</span>
          </button>
          <button
            className={`nav-item ${page === "chat" && useSearch ? "active" : ""}`}
            onClick={() => { setUseSearch(true); navigate("chat"); composer.current?.focus(); }}
            title="Pesquisa Web"
          >
            <Search size={17} /><span>{!collapsed && "Pesquisa Web (SearXNG)"}</span>
          </button>
          <button
            className={`nav-item ${page === "chat" && chatMode === "agent" ? "active" : ""}`}
            onClick={() => { setChatMode("agent"); navigate("chat"); composer.current?.focus(); }}
            title="Modo Agente"
          >
            <Activity size={17} /><span>{!collapsed && "Modo Agente"}</span>
          </button>
          <button className={`nav-item ${page === "voice" ? "active" : ""}`} onClick={() => navigate("voice")} title="Conversa por voz">
            <Mic size={17} /><span>{!collapsed && "Conversa por voz"}</span>
          </button>
        </div>

        {!collapsed && (
          <>
            <div className="history-heading"><History size={14} /><span>Recentes</span></div>
            <div className="conversation-list">
              {filteredConversations.map((item) => (
                <button key={item.id} className={`conversation-item ${conversationId === item.id ? "selected" : ""}`} onClick={() => void selectConversation(item.id)}>
                  <span className="conversation-title">{item.title}</span>
                  {!item.is_default && <span className="conversation-delete" onClick={(event) => void deleteConversation(event, item)} role="button" aria-label="Excluir conversa"><X size={13} /></span>}
                </button>
              ))}
              {filteredConversations.length === 0 && <span className="conversation-empty">Nenhuma conversa encontrada</span>}
            </div>
          </>
        )}

        <div className="sidebar-bottom">
          <button className="nav-item" onClick={() => navigate("settings")} title="Configurações"><Settings size={17} /><span>{!collapsed && "Configurações"}</span></button>
          <div className="profile-row">
            <div className="avatar"><span>GD</span></div>
            {!collapsed && <div className="profile-text"><strong>Guilherme Dornelas</strong><small>Workspace local</small></div>}
            {!collapsed && <button className="icon-button profile-menu" onClick={() => setTheme(theme === "dark" ? "light" : "dark")} aria-label="Alternar tema">{theme === "dark" ? <Sun size={16} /> : <Moon size={16} />}</button>}
          </div>
        </div>
      </aside>

      <main className="main-panel">
        <header className="topbar">
          <div className="topbar-title">
            <button className="icon-button mobile-menu" onClick={() => setMobileSidebar(true)} aria-label="Abrir menu"><Menu size={19} /></button>
            {page === "chat" ? (
              <label className="topbar-provider">
                {provider === "ollama" ? <Computer size={15} /> : <Cloud size={15} />}
                <select
                  value={provider}
                  onChange={(event) => {
                    const nextProvider = event.target.value === "gemini" ? "gemini" : "ollama";
                    setProvider(nextProvider);
                    if (nextProvider === "ollama") setAllowPrivateContext(false);
                  }}
                  aria-label="Provedor de IA"
                >
                  <option value="ollama">Ollama Local · {health?.chatModel === "guilherme-ai" ? "Llama 3.2 3B" : health?.chatModel ?? "Neno"}</option>
                  <option value="gemini">Gemini API · Nuvem</option>
                </select>
                <ChevronDown size={14} />
              </label>
            ) : <span>{title}</span>}
          </div>
          <div className={`topbar-status ${provider === "gemini" ? "cloud-status" : ""}`}>
            <span className={`status-dot ${provider === "gemini" ? "cloud-dot" : health?.ollamaConnected ? "online" : "offline"}`} />
            <span>{provider === "gemini"
              ? "Gemini selecionado · dados na nuvem"
              : health?.ollamaConnected ? "Processamento local e privado" : "Ollama desconectado"}</span>
            <ShieldCheck size={15} className={`shield-icon ${provider === "gemini" ? "cloud-selected" : ""}`} />
          </div>
          {page === "chat" && provider === "ollama" && installedModels.length > 0 && (
            <label className="topbar-model">
              <select value={selectedModel} onChange={(event) => setSelectedModel(event.target.value)} aria-label="Modelo Ollama">
                {installedModels.map((model) => <option key={model} value={model}>{model}</option>)}
              </select>
            </label>
          )}
          <button className="icon-button top-search" onClick={() => navigate("settings")} title="Configurações e privacidade" aria-label="Configurações e privacidade"><Settings size={17} /></button>
        </header>

        <section className={`content-area ${page === "chat" ? "chat-content" : "tool-content"}`}>
          {error && <div className="alert error-alert"><CircleHelp size={17} /><span>{error}</span><button onClick={() => setError("")} aria-label="Fechar aviso"><X size={15} /></button></div>}
          {notice && <div className="alert notice-alert"><Check size={17} /><span>{notice}</span><button onClick={() => setNotice("")} aria-label="Fechar aviso"><X size={15} /></button></div>}

          {page === "chat" && (
            <>
              <div className={`conversation-view ${messages.length ? "has-messages" : "empty-conversation"} ${activeDocumentTab ? "with-document-reader" : ""}`}>
                <div className={`conversation-main ${messages.length ? "" : "empty-main"}`}>
                {messages.length === 0 ? (
                  <div className="welcome-panel">
                    <div className="eyebrow"><span className="status-dot online" /> PRONTO PARA AJUDAR</div>
                    <h1>O que posso fazer<br />por você?</h1>
                    <p>{provider === "gemini"
                      ? "Esta conversa será processada pelo Gemini na nuvem. Contexto privado só será compartilhado com sua autorização."
                      : "Seu assistente pessoal, executando com privacidade neste computador."}</p>
                    <div className="suggestion-grid">
                      <button onClick={() => navigate("tools")}>
                        <Code2 size={17} /><span><b>Analisar projeto</b><small>Revisão estática e segura</small></span><ArrowUp size={15} />
                      </button>
                      <button onClick={() => navigate("tools")}>
                        <FileSpreadsheet size={17} /><span><b>Criar planilha</b><small>XLSX com várias abas</small></span><ArrowUp size={15} />
                      </button>
                      <button onClick={() => { setUseSearch(true); composer.current?.focus(); }}>
                        <Search size={17} /><span><b>Pesquisar na web</b><small>Resultados via SearXNG</small></span><ArrowUp size={15} />
                      </button>
                      <button onClick={() => { setUseLibrary(true); navigate("chat"); composer.current?.focus(); }}>
                        <BookOpen size={17} /><span><b>Ler biblioteca</b><small>Consulte seus documentos</small></span><ArrowUp size={15} />
                      </button>
                      <button onClick={() => navigate("tools")}>
                        <Sparkles size={17} /><span><b>Mais ações</b><small>Explore as ferramentas</small></span><ArrowUp size={15} />
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="message-list">
                    {messages.map((message) => (
                      <article key={message.id} className={`message-row ${message.role}`}>
                        <div className={`message-avatar ${message.role}`}>
                          {message.role === "assistant" ? <Sparkles size={16} /> : <UserRound size={16} />}
                        </div>
                        <div className="message-body">
                          <div className="message-label">
                            {message.role === "assistant" ? "Neno" : "Você"}
                            {message.role === "assistant" && message.provider === "ollama" && (
                              <span className="provider-badge ollama-provider"><Computer size={12} /> Ollama · Local</span>
                            )}
                            {message.role === "assistant" && message.provider === "gemini" && (
                              <span className="provider-badge gemini-provider"><Cloud size={12} /> Gemini · Nuvem</span>
                            )}
                            {message.role === "assistant" && !message.provider && !message.loading && (
                              <span className="provider-badge unknown-provider"><CircleHelp size={12} /> Provedor não registrado</span>
                            )}
                          </div>
                          {message.loading && !message.content
                            ? <div className="thinking"><span /><span /><span /><small>{provider === "gemini" ? "conectando ao Gemini na nuvem" : "pensando localmente"}</small></div>
                            : <div className="markdown-body"><ReactMarkdown remarkPlugins={[remarkGfm]}>{message.content}</ReactMarkdown></div>}
                          {message.role === "assistant" && message.content && (
                            <div className="message-actions">
                              <button onClick={() => void copyText(message.content)} title="Copiar resposta"><Copy size={14} /></button>
                              <button
                                onClick={() => voiceBusy ? stopSpeaking() : void speakMessage(message)}
                                title={voiceBusy ? "Interromper áudio" : "Ouvir resposta"}
                                aria-label={voiceBusy ? "Interromper áudio" : "Ouvir resposta"}
                              >
                                {voiceBusy ? <X size={14} /> : <Activity size={14} />}
                              </button>
                              {!message.loading && <button onClick={() => openDocumentTab(message)} title="Abrir como documento" aria-label="Abrir resposta como documento"><FileText size={14} /></button>}
                              {message.sources && message.sources.length > 0 && <span>{message.sources.length} fonte(s)</span>}
                            </div>
                          )}
                          {message.sources && message.sources.length > 0 && (
                            <details className="sources-card">
                              <summary><BookOpen size={14} /> Fontes consultadas <ChevronDown size={14} /></summary>
                              {message.sources.map((source, index) => (
                                <div key={`${source.source}-${index}`} className="source-item">
                                  <b>[{index + 1}] {source.source}</b><small>similaridade {source.score.toFixed(3)}</small>
                                  <p>{source.content}</p>
                                </div>
                              ))}
                            </details>
                          )}
                          {message.webSources && message.webSources.length > 0 && (
                            <button
                              className="source-panel-trigger"
                              onClick={() => {
                                setSourcePanelOpen(true);
                                setSelectedSourceUrl("");
                              }}
                            >
                              <Search size={14} />
                              Ver {message.webSources.length} fonte{message.webSources.length === 1 ? "" : "s"}
                            </button>
                          )}
                          {message.gmailData?.error && (
                            <div className="gmail-result-card" role="status">{message.gmailData.error}</div>
                          )}
                          {message.gmailData?.messages && message.gmailData.messages.length > 0 && (
                            <div className="gmail-result-card">
                              <strong><Inbox size={14} /> Mensagens encontradas</strong>
                              {message.gmailData.messages.map((item) => (
                                <button
                                  key={item.id}
                                  className="gmail-list-entry"
                                  onClick={() => {
                                    setPage("email");
                                    void openGmailMessage(item.id);
                                  }}
                                >
                                  <span>{item.from}</span>
                                  <b>{item.subject || "(sem assunto)"}</b>
                                  <small>{item.snippet}</small>
                                </button>
                              ))}
                            </div>
                          )}
                          {(message.gmailData?.subject || message.gmailData?.originalMessage) && (
                            <div className="gmail-result-card">
                              <strong><Mail size={14} /> Mensagem consultada</strong>
                              <b>{message.gmailData.originalMessage?.subject ?? message.gmailData.subject}</b>
                              <small>
                                {message.gmailData.originalMessage?.from ?? message.gmailData.from}
                                {" · "}
                                {message.gmailData.originalMessage?.date ?? message.gmailData.date}
                              </small>
                              {(message.gmailData.body || message.gmailData.originalMessage?.body) && (
                                <pre className="gmail-body-preview">
                                  {message.gmailData.originalMessage?.body ?? message.gmailData.body}
                                </pre>
                              )}
                            </div>
                          )}
                          {message.gmailDraft && (
                            <div className="gmail-draft-card">
                              <strong><Mail size={14} /> Rascunho preparado para revisão</strong>
                              <span><b>Para:</b> {message.gmailDraft.to || "adicione um destinatário"}</span>
                              <span><b>Assunto:</b> {message.gmailDraft.subject || "(sem assunto)"}</span>
                              <pre className="gmail-body-preview">{message.gmailDraft.body}</pre>
                              <button className="primary-button" onClick={() => useGmailDraft(message.gmailDraft!)}>
                                Revisar no Gmail
                              </button>
                            </div>
                          )}
                          {message.role === "assistant" && !message.loading && message.content && (
                            <>
                              <div className="message-rating" aria-label="Avalie esta resposta">
                                <span>Como foi este resultado?</span>
                                {[1, 2, 3, 4, 5].map((rating) => (
                                  <button
                                    key={rating}
                                    type="button"
                                    className={rating <= (messageRatings[String(message.id)] ?? 0) ? "rated" : ""}
                                    onClick={() => setMessageRatings((current) => ({ ...current, [String(message.id)]: rating }))}
                                    aria-label={`${rating} de 5 estrelas`}
                                    aria-pressed={(messageRatings[String(message.id)] ?? 0) === rating}
                                  ><Star size={13} fill={rating <= (messageRatings[String(message.id)] ?? 0) ? "currentColor" : "none"} /></button>
                                ))}
                              </div>
                              {messages[messages.length - 1]?.id === message.id && (
                                <div className="continuation-suggestions">
                                  <span>Sugestões para continuar</span>
                                  {[
                                    "Mostre os próximos passos práticos.",
                                    "Resuma esta resposta em pontos principais.",
                                    "Quais são as limitações ou pontos de atenção?",
                                  ].map((suggestion) => (
                                    <button key={suggestion} onClick={() => { setQuestion(suggestion); composer.current?.focus(); }}>
                                      <span>↳</span>{suggestion}
                                    </button>
                                  ))}
                                </div>
                              )}
                            </>
                          )}
                        </div>
                      </article>
                    ))}
                    <div ref={messageEnd} />
                  </div>
                )}
                </div>
                {activeDocumentTab && (
                  <aside className="document-reader-panel" aria-label="Leitor de documentos">
                    <div className="document-reader-header">
                      <div className="document-reader-heading">
                        <FileText size={16} />
                        <div><strong>Leitura</strong><small>{activeDocumentTab.title}</small></div>
                      </div>
                      <button className="icon-button" onClick={closeDocumentTabs} aria-label="Fechar painel de leitura" title="Fechar painel"><X size={16} /></button>
                    </div>
                    <div className="document-tab-list" role="tablist" aria-label="Documentos abertos">
                      {documentTabs.map((tab) => (
                        <div className={`document-tab ${tab.id === activeDocumentTab.id ? "active" : ""}`} key={tab.id} role="presentation">
                          <button id={`document-tab-${tab.id}`} role="tab" aria-selected={tab.id === activeDocumentTab.id} aria-controls="document-reader-panel" tabIndex={tab.id === activeDocumentTab.id ? 0 : -1} onKeyDown={handleDocumentTabKeyDown} onClick={() => setActiveDocumentTabId(tab.id)} title={tab.title}>{tab.title}</button>
                          <button className="document-tab-close" onClick={() => closeDocumentTab(tab.id)} aria-label={`Fechar ${tab.title}`} title="Fechar aba"><X size={12} /></button>
                        </div>
                      ))}
                    </div>
                    <div id="document-reader-panel" role="tabpanel" aria-labelledby={`document-tab-${activeDocumentTab.id}`} className="document-reader-body" tabIndex={0}>
                      <div className="markdown-body document-reader-markdown">
                        <ReactMarkdown remarkPlugins={[remarkGfm]}>{activeDocumentTab.content}</ReactMarkdown>
                      </div>
                    </div>
                  </aside>
                )}
                {!activeDocumentTab && latestWebSources.length > 0 && sourcePanelOpen && (
                  <aside className="source-panel" aria-label="Fontes consultadas">
                    <div className="source-panel-header">
                      <div>
                        <strong>Fontes</strong>
                        <span>{latestWebSources.length} resultado{latestWebSources.length === 1 ? "" : "s"}</span>
                      </div>
                      <button
                        className="icon-button"
                        onClick={() => setSourcePanelOpen(false)}
                        aria-label="Recolher painel de fontes"
                        title="Recolher"
                      >
                        <X size={16} />
                      </button>
                    </div>
                    <div className="source-panel-list">
                      {latestWebSources.map((source, index) => {
                        let domain = source.domain;
                        if (!domain) {
                          try { domain = new URL(source.url).hostname.replace(/^www\./, ""); } catch { domain = ""; }
                        }
                        return (
                          <article
                            key={`${source.url}-${index}`}
                            id={`source-${index + 1}`}
                            className={`source-card ${selectedSourceUrl === source.url ? "selected" : ""}`}
                            onMouseEnter={() => setSelectedSourceUrl(source.url)}
                          >
                            <a
                              href={source.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={() => setSelectedSourceUrl(source.url)}
                            >
                              <span className="source-card-number">{index + 1}</span>
                              <span className="source-card-content">
                                {domain && <small>{domain}</small>}
                                <strong>{source.title}</strong>
                                {source.description && <p>{source.description}</p>}
                                {source.publishedAt && <time>{source.publishedAt}</time>}
                              </span>
                            </a>
                          </article>
                        );
                      })}
                    </div>
                  </aside>
                )}
                {!activeDocumentTab && latestWebSources.length > 0 && !sourcePanelOpen && (
                  <button
                    className="source-panel-reopen"
                    onClick={() => setSourcePanelOpen(true)}
                    title="Mostrar fontes"
                  >
                    <Search size={15} />
                    <span>{latestWebSources.length}</span>
                  </button>
                )}
              </div>

              <div className="composer-wrap">
                <div className="composer-context" aria-label="Contexto da conversa">
                  <span className="context-pill local-context"><span className="status-dot online" /> {provider === "ollama" ? "Local · SQLite" : "Gemini · Nuvem"}</span>
                  <button type="button" className={`context-pill ${useLibrary ? "context-active" : ""}`} onClick={() => setUseLibrary((current) => !current)} aria-pressed={useLibrary}>
                    <BookOpen size={12} /> Biblioteca
                  </button>
                  {useSearch && <button type="button" className="context-pill context-web" onClick={() => setUseSearch(false)} aria-pressed="true"><Search size={12} /> Pesquisa Web <X size={11} /></button>}
                  {chatMode === "agent" && <span className="context-pill context-agent"><Activity size={12} /> Modo Agente</span>}
                </div>
                <form className="composer" onSubmit={submitMessage}>
                  <textarea
                    ref={composer}
                    rows={1}
                    value={question}
                    onChange={(event) => {
                      setQuestion(event.target.value);
                      event.currentTarget.style.height = "auto";
                      event.currentTarget.style.height = `${Math.min(event.currentTarget.scrollHeight,  180)}px`;
                    }}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" && !event.shiftKey) {
                        event.preventDefault();
                        void sendMessage(question);
                      }
                    }}
                    placeholder="Atribua uma tarefa ou digite / para mais opções"
                    maxLength={4000}
                    disabled={busy || !conversationId}
                  />
                  <div className="composer-controls">
                    <div className="composer-left">
                      <div className="composer-add-menu">
                        <button
                          type="button"
                          className="composer-icon"
                          onClick={() => setSourceMenuOpen((current) => !current)}
                          title="Adicionar arquivo ou contexto"
                          aria-label="Adicionar arquivo ou contexto"
                          aria-haspopup="menu"
                          aria-expanded={sourceMenuOpen}
                          disabled={uploading}
                        >
                          {uploading ? <LoaderCircle className="spin" size={17} /> : <Plus size={18} />}
                        </button>
                        {sourceMenuOpen && (
                          <div className="context-menu" role="menu" aria-label="Adicionar contexto">
                            <strong>Adicionar ao contexto</strong>
                            <button role="menuitem" onClick={() => { setSourceMenuOpen(false); fileInput.current?.click(); }}>
                              <Upload size={15} /><span><b>Arquivos locais</b><small>Importar TXT ou PDF</small></span>
                            </button>
                            <button role="menuitem" onClick={() => { setSourceMenuOpen(false); navigate("library"); }}>
                              <BookOpen size={15} /><span><b>Biblioteca</b><small>Gerenciar documentos locais</small></span>
                            </button>
                            <button role="menuitem" onClick={() => { setSourceMenuOpen(false); navigate("tools"); }}>
                              <FolderOpen size={15} /><span><b>Ferramentas</b><small>Projetos e planilhas</small></span>
                            </button>
                            <button role="menuitem" onClick={() => { setSourceMenuOpen(false); navigate("email"); }}>
                              <Mail size={15} /><span><b>Gmail</b><small>Leitura e envio com confirmação</small></span>
                            </button>
                          </div>
                        )}
                      </div>
                      <input ref={fileInput} type="file" accept=".txt,.pdf" hidden onChange={(event) => void uploadFile(event.target.files?.[0])} />
                      <button
                        type="button"
                        className="composer-icon project-shortcut"
                        onClick={() => navigate("tools")}
                        title="Análise estática de projetos"
                      >
                        <FolderOpen size={16} />
                      </button>
                      <button
                        type="button"
                        className={`composer-icon ${useSearch ? "active" : ""}`}
                        onClick={() => setUseSearch((current) => !current)}
                        aria-pressed={useSearch}
                        title={useSearch ? "Desativar pesquisa na web" : "Pesquisar na web"}
                      ><Search size={16} /></button>
                      <span className="composer-divider" />
                      <label className="mode-select provider-select">
                        <Sparkles size={14} />
                        <select
                          value={chatMode}
                          onChange={(event) =>
                            setChatMode(
                              event.target.value === "agent"
                                ? "agent"
                                : event.target.value === "research"
                                  ? "research"
                                  : "chat",
                            )
                          }
                          aria-label="Modo da conversa"
                        >
                          <option value="chat">Chat</option>
                          <option value="agent">Agente</option>
                          <option value="research">Deep Research</option>
                        </select>
                        <ChevronDown size={13} />
                      </label>
                      <span className="composer-divider" />
                      <label className="mode-select">
                        <BookOpen size={14} />
                        <select value={useLibrary ? "library" : "chat"} onChange={(event) => setUseLibrary(event.target.value === "library")} aria-label="Modo de conversa">
                          <option value="library">Biblioteca + chat</option>
                          <option value="chat">Somente chat</option>
                        </select>
                        <ChevronDown size={13} />
                      </label>
                    </div>
                    <div className="composer-right">
                      <button
                        type="button"
                        className={`composer-icon ${voiceBusy ? "active" : ""}`}
                        onClick={() => void listenInChat()}
                        title={voiceBusy ? "Ouvindo..." : "Gravar mensagem por voz"}
                        disabled={busy || voiceBusy}
                      >
                        {voiceBusy ? <LoaderCircle className="spin" size={17} /> : <Mic size={17} />}
                      </button>
                      {chatMode === "agent" && busy && (
                        <button type="button" className="composer-icon" onClick={() => void cancelAgent()} title="Parar agente">
                          <X size={17} />
                        </button>
                      )}
                      <button type="submit" className="send-button" disabled={!question.trim() || busy || !conversationId} aria-label="Enviar mensagem">
                        {busy ? <LoaderCircle className="spin" size={17} /> : <ArrowUp size={18} />}
                      </button>
                    </div>
                  </div>
                </form>
                {chatMode === "agent" && (
                  <div className="agent-permissions" aria-label="Permissões do agente">
                    <label>
                      <input
                        type="checkbox"
                        checked={allowFilesystem}
                        onChange={(event) => {
                          const enabled = event.target.checked;
                          setAllowFilesystem(enabled);
                          if (!enabled) {
                            setAllowFilesystemWrite(false);
                            setAllowFilesystemDelete(false);
                          }
                        }}
                      />
                      Permitir acesso aos arquivos do projeto
                    </label>
                    <label>
                      <input
                        type="checkbox"
                        checked={allowFilesystemWrite}
                        disabled={!allowFilesystem}
                        onChange={(event) => setAllowFilesystemWrite(event.target.checked)}
                      />
                      Permitir escrita (exige confirmação)
                    </label>
                    <label>
                      <input
                        type="checkbox"
                        checked={allowFilesystemDelete}
                        disabled={!allowFilesystem}
                        onChange={(event) => setAllowFilesystemDelete(event.target.checked)}
                      />
                      Permitir mover arquivos para a lixeira (exige confirmação)
                    </label>
                  </div>
                )}
                {chatMode === "agent" && agentConfirmationPending && (
                  <div className="gemini-privacy">
                    <p role="note">Uma ferramenta sensível aguarda sua confirmação explícita.</p>
                    <div style={{ display: "flex", gap: 8 }}>
                      <button type="button" className="primary-button" onClick={() => void respondAgentConfirmation(true)}>Aprovar</button>
                      <button type="button" className="primary-button" onClick={() => void respondAgentConfirmation(false)}>Negar</button>
                    </div>
                  </div>
                )}
                {provider === "gemini" && (
                  <div className="gemini-privacy">
                    <p role="note">A mensagem será processada pela API Gemini na nuvem. A chave permanece no backend.</p>
                    <label>
                      <input
                        type="checkbox"
                        checked={allowPrivateContext}
                        onChange={(event) => setAllowPrivateContext(event.target.checked)}
                      />
                      Autorizar, nesta mensagem, o envio do histórico, memórias, biblioteca e conteúdo Gmail.
                    </label>
                  </div>
                )}
                <div className="composer-footnote">
                  <ShieldCheck size={12} />
                  {provider === "gemini" ? "Provedor selecionado: Gemini (nuvem)" : "Ollama local · suas conversas ficam neste computador"}
                  <span>·</span><span>Shift + Enter para nova linha</span>
                </div>
              </div>
            </>
          )}

          {page === "voice" && (
            <Suspense fallback={<div className="voice-loading">Carregando módulo de voz...</div>}>
              <VoiceStudio
                busy={busy}
                onListen={() => api<{ text: string }>("/api/voice/listen", {
                  method: "POST",
                  body: JSON.stringify({ durationSeconds: 7 }),
                })}
                onReply={(question) => sendMessage(question, undefined, {
                  forceChat: true,
                  includePrivateContext: false,
                  includeAttachments: false,
                })}
                onSynthesize={(text, voiceId) => api<{ audioBase64: string; mimeType: string; voiceId: string }>("/api/voice/synthesize", {
                  method: "POST",
                  body: JSON.stringify({ text, voiceId }),
                })}
              />
            </Suspense>
          )}

          {page === "library" && (
            <div className="management-page">
              <div className="page-heading"><div className="page-icon blue"><BookOpen size={19} /></div><div><h1>Sua biblioteca</h1><p>Adicione documentos para consultar durante as conversas.</p></div></div>
              <div className="upload-card">
                <div className="upload-icon"><Upload size={20} /></div>
                <h2>Importar um documento</h2>
                <p>TXT ou PDF · até 20 MB · processado localmente</p>
                <button className="primary-button" onClick={() => fileInput.current?.click()} disabled={uploading}>
                  {uploading ? <LoaderCircle className="spin" size={16} /> : <Plus size={17} />} Escolher arquivo
                </button>
                <label className="ocr-option">
                  <input
                    type="checkbox"
                    checked={ocrScans}
                    onChange={(event) => setOcrScans(event.target.checked)}
                  />
                  Tentar OCR em PDFs digitalizados (opcional)
                </label>
                <input ref={fileInput} type="file" accept=".txt,.pdf" hidden onChange={(event) => void uploadFile(event.target.files?.[0])} />
              </div>
              <div className="section-title"><h2>Documentos indexados</h2><button className="text-button" onClick={async () => {
                try {
                  await api("/api/documents/reindex", { method: "POST" });
                  setDocuments(await api<DocumentItem[]>("/api/documents"));
                  setNotice("A biblioteca foi reindexada.");
                } catch (cause) {
                  setError(cause instanceof Error ? cause.message : "Falha ao reindexar.");
                }
              }}><History size={14} /> Reindexar</button></div>
              <div className="data-list">
                {documents.length === 0 ? <div className="empty-card">Nenhum documento indexado ainda.</div> : documents.map((document) => (
                  <div className="data-row" key={document.id}>
                    <div className="file-mark"><FileText size={17} /></div><div className="data-main"><strong>{document.fonte}</strong><small>{document.tipo.toUpperCase()} · {document.trechos_atuais} trechos</small></div>
                    <button className="icon-button" title="Remover índice" onClick={async () => {
                      if (!window.confirm("Remover o índice? O arquivo original será mantido.")) return;
                      try {
                        await api(`/api/documents/${document.id}/index`, { method: "DELETE" });
                        setDocuments(await api<DocumentItem[]>("/api/documents"));
                      } catch (cause) { setError(cause instanceof Error ? cause.message : "Falha ao remover índice."); }
                    }}><Trash2 size={15} /></button>
                  </div>
                ))}
              </div>
              <p className="muted-note">O OCR é opcional e local; requer Tesseract instalado e as dependências de requirements-ocr.txt. O texto extraído permanece no banco local.</p>
            </div>
          )}

          {page === "memories" && (
            <div className="management-page">
              <div className="page-heading"><div className="page-icon purple"><Hash size={19} /></div><div><h1>Memórias</h1><p>Informações selecionadas podem ser usadas como contexto nas conversas.</p></div></div>
              <form className="record-form" onSubmit={(event) => { event.preventDefault(); void addRecord("memories"); }}>
                <textarea value={memoryText} onChange={(event) => setMemoryText(event.target.value)} maxLength={500} placeholder="Adicione uma memória (até 500 caracteres)" />
                <button className="primary-button" disabled={!memoryText.trim()}><Plus size={16} /> Salvar memória</button>
              </form>
              <div className="section-title"><h2>Memórias salvas <span className="count-pill">{memories.length}</span></h2></div>
              <div className="data-list">{memories.length === 0 ? <div className="empty-card">Nenhuma memória cadastrada.</div> : memories.map((item) => (
                <div className="data-row" key={item.id}><div className="memory-dot"><Hash size={15} /></div><div className="data-main"><strong>{item.content}</strong><small>Memória {item.id}</small></div><button className="icon-button" onClick={() => void removeRecord("memories", item.id)} aria-label="Excluir memória"><Trash2 size={15} /></button></div>
              ))}</div>
            </div>
          )}

          {page === "notes" && (
            <div className="management-page">
              <div className="page-heading"><div className="page-icon amber"><FileText size={19} /></div><div><h1>Notas</h1><p>Rascunhos locais, separados das memórias da assistente.</p></div></div>
              <form className="record-form" onSubmit={(event) => { event.preventDefault(); void addRecord("notes"); }}>
                <textarea value={noteText} onChange={(event) => setNoteText(event.target.value)} placeholder="Escreva uma nota..." />
                <button className="primary-button" disabled={!noteText.trim()}><Plus size={16} /> Salvar nota</button>
              </form>
              <div className="section-title"><h2>Suas notas <span className="count-pill">{notes.length}</span></h2></div>
              <div className="data-list">{notes.length === 0 ? <div className="empty-card">Nenhuma nota cadastrada.</div> : notes.map((item) => (
                <div className="data-row" key={item.id}><div className="file-mark"><FileText size={16} /></div><div className="data-main"><strong>{item.conteudo}</strong><small>Nota {item.id}</small></div><button className="icon-button" onClick={() => void removeRecord("notes", item.id)} aria-label="Excluir nota"><Trash2 size={15} /></button></div>
              ))}</div>
            </div>
          )}

          {page === "tools" && (
            <div className="management-page">
              <div className="page-heading"><div className="page-icon blue"><FlaskConical size={19} /></div><div><h1>Ferramentas</h1><p>Recursos locais seguros, sem execução arbitrária de código.</p></div></div>
              <div className="tool-card">
                <div className="tool-card-heading"><div className="page-icon blue small"><Hash size={16} /></div><div><h2>Calculadora</h2><p>Operações aritméticas avaliadas com segurança.</p></div></div>
                <div className="tool-run-row"><input value={toolInput} onChange={(event) => setToolInput(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") void runTool("calculator"); }} aria-label="Expressão matemática" /><button className="primary-button" onClick={() => void runTool("calculator")}>Calcular <ArrowUp size={15} /></button></div>
                {toolResult && <div className="tool-result"><Check size={15} /> Resultado: <b>{toolResult}</b></div>}
                <button className="subtle-button" onClick={() => void runTool("datetime")}><Clock3 size={15} /> Consultar data e hora locais</button>
              </div>
                <div className="section-title"><h2>Analisar uma planilha</h2></div>
                <div className="tool-card">
                  <div className="tool-card-heading"><div className="page-icon blue small"><FileSpreadsheet size={16} /></div><div><h2>CSV ou Excel</h2><p>Resumo de abas, colunas, valores ausentes, duplicidades e amostra. Processamento local.</p></div></div>
                  <input ref={spreadsheetInput} type="file" accept=".csv,.xlsx" hidden onChange={(event) => void analyzeSpreadsheet(event.target.files?.[0])} />
                  <button className="primary-button" onClick={() => spreadsheetInput.current?.click()} disabled={uploading}>
                    {uploading ? <LoaderCircle className="spin" size={16} /> : <Upload size={15} />} Escolher CSV/XLSX (até 20 MB)
                  </button>
                  {spreadsheetReport && (
                    <div className="analysis-report">
                      <div className="report-heading"><strong>{spreadsheetReport.filename}</strong><a className="text-button" href={`/api/spreadsheets/files/${encodeURIComponent(spreadsheetReport.filename)}`}><Download size={14} /> Baixar XLSX</a></div>
                      {spreadsheetReport.sheets.map((sheet) => (
                        <div className="sheet-summary" key={sheet.sheet}>
                          <h3>{sheet.sheet}</h3>
                          <p>{sheet.rows.toLocaleString("pt-BR")} linhas · {sheet.columns} colunas · {sheet.duplicateRows} duplicadas</p>
                          {sheet.truncated && <small className="muted-note">A análise foi limitada a 100 mil linhas.</small>}
                          {Object.keys(sheet.missingByColumn).length > 0 && <p>Valores ausentes: {Object.entries(sheet.missingByColumn).map(([column, count]) => `${column} (${count})`).join(", ")}</p>}
                          <div className="column-tags">{sheet.columnNames.map((column) => <span key={column}>{column}</span>)}</div>
                          {sheet.sample.length > 0 && <div className="sample-table-wrap"><table><thead><tr>{Object.keys(sheet.sample[0]).map((column) => <th key={column}>{column}</th>)}</tr></thead><tbody>{sheet.sample.map((row, index) => <tr key={index}>{Object.keys(row).map((column) => <td key={column}>{String(row[column] ?? "—")}</td>)}</tr>)}</tbody></table></div>}
                          {Object.keys(sheet.numericSummary).length > 0 && <details className="numeric-details"><summary>Resumo numérico</summary>{Object.entries(sheet.numericSummary).map(([column, values]) => <p key={column}><b>{column}</b>: min {values.min ?? "—"} · média {values.mean ?? "—"} · max {values.max ?? "—"}</p>)}</details>}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="section-title"><h2>Criar uma planilha</h2></div>
                <form className="tool-card create-sheet-form" onSubmit={(event) => void createWorkbook(event)}>
                  <label>Nome do arquivo<input value={spreadsheetName} onChange={(event) => setSpreadsheetName(event.target.value)} maxLength={150} /></label>
                  <label>Dados JSON (abas, colunas e linhas)<textarea value={spreadsheetJson} onChange={(event) => setSpreadsheetJson(event.target.value)} spellCheck={false} /></label>
                  <small className="muted-note">Use {"{ \"sheets\": [{ \"name\": \"Vendas\", \"columns\": [\"Item\", \"Valor\"], \"rows\": [[\"A\", 10]] }] }"}. Também aceita o formato antigo columns/rows. Gera gráficos quando encontra categorias e valores numéricos. Arquivos existentes nunca são sobrescritos.</small>
                  <button className="primary-button" type="submit"><Plus size={15} /> Criar XLSX</button>
                </form>

                <div className="section-title"><h2>Analisar um projeto</h2></div>
                <div className="tool-card">
                  <div className="tool-card-heading"><div className="page-icon purple small"><FolderOpen size={16} /></div><div><h2>Análise estática local</h2><p>Inventaria arquivos e verifica a sintaxe Python sem executar o código. Não envia conteúdo ao modelo.</p></div></div>
                  <form className="project-form" onSubmit={(event) => void analyzeProject(event)}>
                    <input value={projectDirectory} onChange={(event) => setProjectDirectory(event.target.value)} placeholder={"C:\\Users\\...\\MeuProjeto"} aria-label="Caminho da pasta do projeto" />
                    <button className="primary-button" type="submit" disabled={!projectDirectory.trim()}><Search size={15} /> Analisar</button>
                  </form>
                  {projectReport && (
                    <div className="analysis-report">
                      <div className="report-heading"><strong>{projectReport.directory}</strong><span>{projectReport.filesAnalyzed.toLocaleString("pt-BR")} arquivos identificados</span></div>
                      {projectReport.capped && <p className="muted-note">Análise limitada a 2.000 arquivos.</p>}
                      <p>Tecnologias identificadas: {projectReport.technologies.join(", ") || "não detectadas pelos manifestos"}</p>
                      <div className="column-tags">{Object.entries(projectReport.extensions).map(([extension, count]) => <span key={extension}>{extension}: {count}</span>)}</div>
                      {projectReport.recommendations.length > 0 && <ul className="recommendations">{projectReport.recommendations.map((item) => <li key={item}>{item}</li>)}</ul>}
                      <p>Sintaxe Python: {projectReport.pythonFilesChecked} arquivo(s) verificado(s), {projectReport.pythonSyntaxErrors.length} problema(s) exibido(s).</p>
                      {projectReport.pythonFilesSkipped > 0 && <p className="muted-note">{projectReport.pythonFilesSkipped} arquivo(s) não verificado(s) para manter o limite local de recursos.</p>}
                      {projectReport.pythonSyntaxErrorsTruncated && <p className="muted-note">A lista foi limitada a 100 problemas.</p>}
                      {projectReport.pythonSyntaxErrors.length > 0 && <ul className="recommendations">{projectReport.pythonSyntaxErrors.map((item) => <li key={`${item.file}:${item.line}`}><b>{item.file}{item.line ? `:${item.line}` : ""}</b>: {item.message}</li>)}</ul>}
                      <small className="muted-note">{projectReport.sensitiveFilesSkipped} arquivo(s) com nome sensível ignorado(s). Conteúdo enviado ao modelo: não. Código executado: não.</small>
                    </div>
                  )}
                </div>

                <Suspense fallback={<div className="empty-card">Carregando controles de agentes…</div>}>
                  <AgentControlCenter />
                </Suspense>

                <div className="section-title"><h2>Integrações externas</h2></div>
                <div className="settings-card">
                  <div className="settings-row">
                    <div><strong>Pesquisa na internet</strong><small>Busca automática de informações atuais pelo SearXNG local.</small></div>
                    <span className="setting-status"><Search size={14} /> Configurada</span>
                  </div>
                  <small className="muted-note">Os resultados externos podem estar incompletos ou desatualizados; a IA mostra os links usados.</small>
                </div>
            </div>
          )}

          {page === "settings" && (
            <div className="management-page">
              <div className="page-heading"><div className="page-icon purple"><Settings size={19} /></div><div><h1>Configurações</h1><p>Estado da execução e preferências locais.</p></div></div>
              <div className="settings-card">
                <div className="settings-row"><div><strong>Modo de execução</strong><small>Aplicação e dados neste computador</small></div><span className="setting-status"><ShieldCheck size={14} /> Local</span></div>
                <div className="settings-row"><div><strong>Ollama</strong><small>{health?.ollamaConnected ? "Conectado em 127.0.0.1:11434" : "Não foi possível conectar ao serviço local"}</small></div><span className={`connection-pill ${health?.ollamaConnected ? "connected" : "disconnected"}`}><i />{health?.ollamaConnected ? "Conectado" : "Desconectado"}</span></div>
                <div className="settings-row"><div><strong>Modelo de conversa</strong><small>Um único modelo de chat, contexto limitado a 4.096 tokens</small></div><code>{health?.chatModel === "guilherme-ai" ? "Neno" : health?.chatModel ?? "Neno"}</code></div>
                <div className="settings-row"><div><strong>Embeddings</strong><small>Usados sob demanda quando há documentos indexados</small></div><code>{health?.embedModel ?? "nomic-embed-text"}</code></div>
                <div className="settings-row"><div><strong>Interface</strong><small>Alternar entre tema escuro e claro</small></div><button className="subtle-button" onClick={() => setTheme(theme === "dark" ? "light" : "dark")}>{theme === "dark" ? <Sun size={15} /> : <Moon size={15} />} Tema {theme === "dark" ? "claro" : "escuro"}</button></div>
              </div>
              <p className="muted-note">A memória do modelo é gerenciada pelo Ollama. A aplicação solicita um contexto moderado e mantém somente um modelo de chat configurado.</p>
            </div>
          )}

          {page === "email" && (
            <div className="management-page">
              <div className="page-heading"><div className="page-icon amber"><Mail size={19} /></div><div><h1>Gmail</h1><p>Pesquise e leia mensagens; rascunhos só são enviados depois da sua confirmação.</p></div></div>
              {!gmailStatus ? (
                <div className="empty-card">Carregando o estado da integração Gmail…</div>
              ) : !gmailStatus.configured ? (
                <div className="pending-card">
                  <div className="pending-icon"><ShieldCheck size={21} /></div>
                  <div>
                    <h2>Configure a autorização Google</h2>
                    <p>
                      Defina GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REDIRECT_URI,
                      GMAIL_ALLOWED_EMAIL e GMAIL_TOKEN_ENCRYPTION_KEY no arquivo .env. O callback local deve ser
                      http://127.0.0.1:8000/api/gmail/oauth/callback.
                    </p>
                    <span className="scope-chip">Escopos: gmail.readonly e gmail.send</span>
                  </div>
                </div>
              ) : !gmailStatus.connected ? (
                <div className="pending-card">
                  <div className="pending-icon"><ShieldCheck size={21} /></div>
                  <div>
                    <h2>Conecte sua conta</h2>
                    <p>O Google pedirá sua autorização. Os tokens serão criptografados antes de serem salvos localmente.</p>
                    <button className="primary-button" onClick={() => window.location.assign("/api/gmail/oauth/start")}>
                      <LogIn size={14} /> Conectar Gmail
                    </button>
                    <span className="scope-chip">Leitura e envio com confirmação explícita</span>
                  </div>
                </div>
              ) : (
                <>
                  <div className="settings-card gmail-account-card">
                    <div className="settings-row">
                      <div><strong>Conta conectada</strong><small>{gmailStatus.email}</small></div>
                      <button className="subtle-button" disabled={gmailBusy} onClick={() => void disconnectGmail()}>
                        <LogOut size={14} /> Desconectar
                      </button>
                    </div>
                  </div>

                  <div className="gmail-workspace">
                    <section className="tool-card">
                      <div className="tool-card-heading"><div className="page-icon small amber"><Inbox size={16} /></div><div><h2>Caixa de entrada</h2><p>Use filtros da pesquisa Gmail, por exemplo: from:alguem@example.com newer_than:7d</p></div></div>
                      <form className="project-form gmail-search-form" onSubmit={(event) => void searchGmail(event)}>
                        <input aria-label="Filtro de pesquisa Gmail" value={gmailQuery} onChange={(event) => setGmailQuery(event.target.value)} />
                        <button className="primary-button" type="submit" disabled={gmailBusy}>
                          {gmailBusy ? <LoaderCircle className="spin" size={14} /> : <Search size={14} />}
                          Pesquisar
                        </button>
                      </form>
                      <div className="gmail-message-list">
                        {gmailMessages.length === 0
                          ? <div className="empty-card">Nenhuma mensagem encontrada.</div>
                          : gmailMessages.map((item) => (
                            <button
                              key={item.id}
                              className={`gmail-message-row ${selectedGmailMessage?.id === item.id ? "selected" : ""}`}
                              onClick={() => void openGmailMessage(item.id)}
                              disabled={gmailBusy}
                            >
                              <span className="gmail-message-from">{item.unread ? "● " : ""}{item.from || "(remetente desconhecido)"}</span>
                              <b>{item.subject || "(sem assunto)"}</b>
                              <small>{item.snippet}</small>
                              <time>{item.date}</time>
                            </button>
                          ))}
                      </div>
                      {gmailNextPageToken && (
                        <button
                          className="text-button"
                          disabled={gmailBusy}
                          onClick={() => void loadMoreGmail()}
                        >
                          Carregar mais mensagens
                        </button>
                      )}
                      {selectedGmailMessage && (
                        <article className="gmail-detail">
                          <div className="gmail-detail-heading">
                            <div><h3>{selectedGmailMessage.subject || "(sem assunto)"}</h3><small>De: {selectedGmailMessage.from}</small></div>
                            <button className="text-button" onClick={replyToSelectedGmailMessage}>Preparar resposta com IA</button>
                          </div>
                          <small>Para: {selectedGmailMessage.to} · {selectedGmailMessage.date}</small>
                          <pre className="gmail-body-preview">{selectedGmailMessage.body || selectedGmailMessage.snippet}</pre>
                        </article>
                      )}
                    </section>

                    <section className="tool-card">
                      <div className="tool-card-heading"><div className="page-icon small blue"><Send size={16} /></div><div><h2>Compor e-mail</h2><p>Revise todos os campos; o envio não é feito ao gerar a prévia.</p></div></div>
                      <form className="create-sheet-form gmail-compose-form" onSubmit={(event) => void createGmailPreview(event)}>
                        <label>Para<input value={gmailTo} onChange={(event) => { setGmailTo(event.target.value); setGmailPreview(null); }} placeholder="destinatario@example.com" /></label>
                        <label>CC<input value={gmailCc} onChange={(event) => { setGmailCc(event.target.value); setGmailPreview(null); }} /></label>
                        <label>CCO<input value={gmailBcc} onChange={(event) => { setGmailBcc(event.target.value); setGmailPreview(null); }} /></label>
                        <label>Assunto<input value={gmailSubject} onChange={(event) => { setGmailSubject(event.target.value); setGmailPreview(null); }} /></label>
                        <label>Mensagem<textarea value={gmailBody} onChange={(event) => { setGmailBody(event.target.value); setGmailPreview(null); }} /></label>
                        <button className="primary-button" type="submit" disabled={gmailBusy}>
                          <Eye size={14} /> Preparar prévia
                        </button>
                      </form>
                      {gmailPreview && (
                        <div className="gmail-send-preview">
                          <strong>Prévia — nenhum e-mail foi enviado</strong>
                          <p><b>Para:</b> {gmailPreview.to}</p>
                          {gmailPreview.cc && <p><b>CC:</b> {gmailPreview.cc}</p>}
                          {gmailPreview.bcc && <p><b>CCO:</b> {gmailPreview.bcc}</p>}
                          <p><b>Assunto:</b> {gmailPreview.subject}</p>
                          <pre className="gmail-body-preview">{gmailPreview.body}</pre>
                          <button className="primary-button gmail-confirm-send" disabled={gmailBusy} onClick={() => void confirmGmailSend()}>
                            <Send size={14} /> Confirmar e enviar agora
                          </button>
                        </div>
                      )}
                    </section>
                  </div>
                </>
              )}
            </div>
          )}
        </section>
      </main>
      <Suspense fallback={null}>
        <HudOverlay
          isOpen={hudOpen}
          onClose={() => setHudOpen(false)}
          onOpenVoice={() => {
            setHudOpen(false);
            navigate("voice");
          }}
          phase={voiceBusy ? "listening" : busy ? "thinking" : "ready"}
          provider={provider}
          model={provider === "ollama"
            ? selectedModel || health?.chatModel || "Ollama"
            : "Gemini Developer API"}
          connected={provider === "ollama" && Boolean(health?.ollamaConnected)}
          researchTimeline={researchTimeline}
          researchActive={Boolean(researchJobId)}
          onCancelResearch={() => {
            if (!researchJobId) return;
            void api(`/api/research/deep/${researchJobId}`, { method: "DELETE" })
              .then(() => setNotice("Pesquisa cancelada."))
              .catch((cause) => setError(cause instanceof Error ? cause.message : "Não foi possível cancelar a pesquisa."));
          }}
        />
      </Suspense>
    </div>
  );
}

export default App;
