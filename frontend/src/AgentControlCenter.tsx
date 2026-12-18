import { useCallback, useEffect, useState } from "react";
import { BookOpen, CalendarClock, Cpu, Globe, Play, ShieldAlert, ShieldCheck, Wrench, Monitor, Brain } from "lucide-react";

type Skill = { id: number; name: string; version: string; description: string; status: string };
type Task = { id: number; name: string; prompt: string; status: string; max_runs: number; run_count: number };
type Schedule = { id: number; task_id: number; interval_seconds: number | null; cron_expression: string | null; status: string; next_run_at: string | null };
type Agent = { id: number; name: string; role: string; status: string };
type McpTool = { name: string; description?: string; inputSchema: unknown };
type Policies = { agentAutonomyEnabled: boolean; schedulerEnabled: boolean; emergencyStop: boolean };

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: { ...(init?.body ? { "content-type": "application/json" } : {}), ...init?.headers },
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || `Falha HTTP ${response.status}`);
  return body as T;
}
const json = (value: unknown) => JSON.stringify(value);

export default function AgentControlCenter() {
  const [skills, setSkills] = useState<Skill[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [schedules, setSchedules] = useState<Schedule[]>([]);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [mcpTools, setMcpTools] = useState<McpTool[]>([]);
  const [policies, setPolicies] = useState<Policies | null>(null);
  const [cache, setCache] = useState<{ entries: number; maxEntries: number } | null>(null);
  const [taskName, setTaskName] = useState("");
  const [taskPrompt, setTaskPrompt] = useState("");
  const [scheduleTask, setScheduleTask] = useState("");
  const [interval, setInterval] = useState("3600");
  const [agentName, setAgentName] = useState("");
  const [agentRole, setAgentRole] = useState("");
  const [question, setQuestion] = useState("");
  const [theologyPassage, setTheologyPassage] = useState("");
  const [theologyQuestion, setTheologyQuestion] = useState("");
  const [theologyAnswer, setTheologyAnswer] = useState("");
  const [analysis, setAnalysis] = useState("");
  const [browserUrl, setBrowserUrl] = useState("");
  const [browserText, setBrowserText] = useState("");
  const [mcpName, setMcpName] = useState("");
  const [mcpArgs, setMcpArgs] = useState("{}");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [windowsInfo, setWindowsInfo] = useState<{ available: boolean; backend: string; allowedApps: string[]; requiresConfirmation: boolean } | null>(null);
  const [windowsList, setWindowsList] = useState<Array<{ title: string; processId: number; visible: boolean }>>([]);
  const [selectedApp, setSelectedApp] = useState("notepad.exe");
  const [memoryText, setMemoryText] = useState("");
  const [memorySuggestions, setMemorySuggestions] = useState<Array<{ category: string; content: string; confidence: number; requiresConfirmation: boolean }>>([]);
  const [memoryQuery, setMemoryQuery] = useState("");
  const [memoryResults, setMemoryResults] = useState<Array<{ id: number; category: string; content: string; confidence: number; score: number }>>([]);


  const refresh = useCallback(async () => {
    const results = await Promise.all([
      request<Skill[]>("/api/skills"), request<Task[]>("/api/tasks"),
      request<Schedule[]>("/api/schedules"), request<Agent[]>("/api/multiagents"),
      request<Policies>("/api/system/policies"),
      request<{ entries: number; maxEntries: number }>("/api/browser/cache"),
    ]);
    setSkills(results[0]); setTasks(results[1]); setSchedules(results[2]);
    setAgents(results[3]); setPolicies(results[4]); setCache(results[5]);
    try { setWindowsInfo(await request<{ available: boolean; backend: string; allowedApps: string[]; requiresConfirmation: boolean }>("/api/windows/capabilities")); } catch { setWindowsInfo(null); }
    try { setWindowsList(await request<Array<{ title: string; processId: number; visible: boolean }>>("/api/windows")); } catch { setWindowsList([]); }
    try { setMcpTools(await request<McpTool[]>("/api/mcp/tools")); }
    catch { setMcpTools([]); }
  }, []);

  useEffect(() => { void refresh().catch((cause) => setError(cause instanceof Error ? cause.message : "Falha ao carregar controles.")); }, [refresh]);

  const run = async (work: () => Promise<unknown>, success: string) => {
    setBusy(true); setError(""); setMessage("");
    try { await work(); await refresh(); setMessage(success); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "A operação falhou."); }
    finally { setBusy(false); }
  };
  const updatePolicy = (value: Partial<Policies>) => run(
    () => request("/api/system/policies", { method: "PATCH", body: json(value) }),
    "Política atualizada.",
  );

  return <section className="neno-agent-center">
    <div className="section-title"><h2><ShieldCheck size={17} /> Controle de agentes e automações</h2></div>
    {message && <p className="neno-control-success" role="status">{message}</p>}
    {error && <p className="neno-control-error" role="alert">{error}</p>}

    <div className="settings-card neno-control-card">
      <h3><ShieldAlert size={16} /> Segurança e autonomia</h3>
      <div className="neno-control-actions">
        <label><input type="checkbox" checked={Boolean(policies?.agentAutonomyEnabled)} onChange={(e) => void updatePolicy({ agentAutonomyEnabled: e.target.checked })} /> Permitir autonomia do agente (exige também AGENT_AUTONOMY_ENABLED=true no .env)</label>
        <label><input type="checkbox" checked={Boolean(policies?.schedulerEnabled)} onChange={(e) => void updatePolicy({ schedulerEnabled: e.target.checked })} /> Habilitar agendador</label>
        <button className="subtle-button" disabled={busy || policies?.emergencyStop} onClick={() => void updatePolicy({ emergencyStop: true })}><ShieldAlert size={14} /> Parada de emergência</button>
        {policies?.emergencyStop && <button className="subtle-button" disabled={busy} onClick={() => void updatePolicy({ emergencyStop: false })}>Desativar parada (manual)</button>}
      </div>
      <small className="muted-note">O agendador executa somente tarefas com permissões locais de leitura, respeita limites de execução e permanece desligado por padrão.</small>
    </div>

    <div className="settings-card neno-control-card">
      <h3><Monitor size={16} /> Controle do Windows</h3>
      <p className="muted-note">{windowsInfo?.available ? "Automação nativa disponível." : "Disponível somente no Windows com pywinauto instalado."} Ações restritas a aplicativos permitidos e confirmação explícita; sem execução arbitrária de comandos.</p>
      <div className="neno-control-inline">
        <select value={selectedApp} onChange={(event) => setSelectedApp(event.target.value)}>{(windowsInfo?.allowedApps ?? ["notepad.exe", "calc.exe", "explorer.exe"]).map((app) => <option key={app} value={app}>{app}</option>)}</select>
        <button className="subtle-button" disabled={busy || !windowsInfo?.available} onClick={() => {
          if (window.confirm(`Confirma abrir ${selectedApp}?`)) void run(
            () => request("/api/windows/launch", { method: "POST", body: json({ app: selectedApp, confirmed: true }) }),
            "Aplicativo iniciado.",
          );
        }}><Play size={14} /> Abrir aplicativo</button>
        <button className="subtle-button" disabled={busy || !windowsInfo?.available} onClick={() => void run(async () => setWindowsList(await request("/api/windows")), "Janelas atualizadas.")}>Listar janelas</button>
      </div>
      {windowsList.map((item) => <div className="settings-row" key={item.processId + item.title}><div><strong>{item.title}</strong><small>PID {item.processId} · {item.visible ? "visível" : "oculta"}</small></div></div>)}
    </div>

    <div className="settings-card neno-control-card">
      <h3><Brain size={16} /> Memória inteligente</h3>
      <p className="muted-note">Sugestões de fatos e preferências explícitos. Nada é salvo sem sua confirmação.</p>
      <form className="neno-control-form" onSubmit={async (event) => {
        event.preventDefault(); setBusy(true); setError(""); setMemorySuggestions([]);
        try { setMemorySuggestions(await request<Array<{ category: string; content: string; confidence: number; requiresConfirmation: boolean }>>("/api/memory/extract", { method: "POST", body: json({ text: memoryText }) })); }
        catch (cause) { setError(cause instanceof Error ? cause.message : "Falha na extração."); }
        finally { setBusy(false); }
      }}>
        <textarea value={memoryText} onChange={(event) => setMemoryText(event.target.value)} placeholder="Cole uma frase com um fato ou preferência para avaliar." maxLength={8000} />
        <button className="primary-button" disabled={busy || !memoryText.trim()}>Identificar memórias explícitas</button>
      </form>
      {memorySuggestions.map((item, index) => <div className="settings-row" key={index}>
        <div><strong>{item.category}</strong><small>{item.content}</small></div>
        <button className="subtle-button" disabled={busy} onClick={() => void run(() => request("/api/memory/remember-confirmed", { method: "POST", body: json({ content: item.content, category: item.category }) }), "Memória salva após confirmação.")}>Salvar</button>
      </div>)}
      <form className="neno-control-form neno-control-inline-form" onSubmit={async (event) => {
        event.preventDefault(); setBusy(true);
        try { setMemoryResults(await request<Array<{ id: number; category: string; content: string; confidence: number; score: number }>>("/api/memory/retrieve", { method: "POST", body: json({ query: memoryQuery, limit: 8 }) })); }
        catch (cause) { setError(cause instanceof Error ? cause.message : "Falha na busca de memória."); }
        finally { setBusy(false); }
      }}>
        <input value={memoryQuery} onChange={(event) => setMemoryQuery(event.target.value)} placeholder="Pesquisar memórias relevantes" required />
        <button className="primary-button" disabled={busy || !memoryQuery.trim()}>Pesquisar</button>
      </form>
      {memoryResults.map((item) => <div className="settings-row" key={item.id}><div><strong>{item.category} · relevância {Math.round(item.score * 100)}%</strong><small>{item.content}</small></div></div>)}
    </div>

    <div className="settings-card neno-control-card">
      <h3><BookOpen size={16} /> Skills instaladas</h3>
      {skills.length === 0 ? <p>Nenhuma skill instalada.</p> : skills.map((skill) => <div className="settings-row" key={skill.id}>
        <div><strong>{skill.name} · v{skill.version}</strong><small>{skill.description}</small></div>
        <button className="subtle-button" disabled={busy || skill.status === "quarantined"} onClick={() => void run(
          () => request(`/api/skills/${skill.id}/${skill.status === "enabled" ? "disable" : "enable"}`, { method: "POST" }),
          skill.status === "enabled" ? "Skill desativada." : "Skill ativada.",
        )}>{skill.status === "enabled" ? "Desativar" : "Ativar"}</button>
      </div>)}
      <small className="muted-note">A skill teológica é local e não executa código externo. A ativação permite usar o módulo de estudo bíblico.</small>
    </div>

    <div className="settings-card neno-control-card">
      <h3><BookOpen size={16} /> Estudo Teológico</h3>
      <p className="muted-note">Estudo exegético assistido localmente. Ative a skill acima antes de iniciar.</p>
      <form className="neno-control-form" onSubmit={async (e) => { e.preventDefault(); setBusy(true); setError(""); setTheologyAnswer(""); try {
        const result = await request<{ answer: string; status: string; error?: string }>("/api/theology/study", {
          method: "POST", body: json({ passage: theologyPassage, question: theologyQuestion }),
        });
        setTheologyAnswer(result.answer || result.error || result.status);
      } catch (cause) { setError(cause instanceof Error ? cause.message : "Falha no estudo teológico."); } finally { setBusy(false); } }}>
        <input value={theologyPassage} onChange={(e) => setTheologyPassage(e.target.value)} placeholder="Passagem (ex.: Isaías 6:1–5)" required maxLength={500} />
        <textarea value={theologyQuestion} onChange={(e) => setTheologyQuestion(e.target.value)} placeholder="O que deseja investigar? (opcional)" maxLength={2000} />
        <button className="primary-button" disabled={busy || !skills.some((skill) => skill.name === "estudo-teologico" && skill.status === "enabled")}><BookOpen size={14} /> Estudar passagem</button>
      </form>
      {theologyAnswer && <pre className="neno-control-output">{theologyAnswer}</pre>}
    </div>

    <div className="settings-card neno-control-card">
      <h3><CalendarClock size={16} /> Tarefas e agendamentos</h3>
      <form className="neno-control-form" onSubmit={(e) => { e.preventDefault(); void run(
        () => request("/api/tasks", { method: "POST", body: json({ name: taskName, prompt: taskPrompt, maxRuns: 10, timeoutSeconds: 300 }) }),
        "Tarefa criada como pausada.",
      ).then(() => { setTaskName(""); setTaskPrompt(""); }); }}>
        <input value={taskName} onChange={(e) => setTaskName(e.target.value)} placeholder="Nome da tarefa" required maxLength={100} />
        <textarea value={taskPrompt} onChange={(e) => setTaskPrompt(e.target.value)} placeholder="Instrução da tarefa" required maxLength={4000} />
        <button className="primary-button" disabled={busy}>Criar tarefa</button>
      </form>
      {tasks.map((task) => <div className="settings-row" key={task.id}>
        <div><strong>{task.name}</strong><small>{task.status} · {task.run_count}/{task.max_runs} execuções</small></div>
        <div className="neno-control-inline">
          <button className="subtle-button" disabled={busy} onClick={() => void run(() => request(`/api/tasks/${task.id}`, { method: "PATCH", body: json({ status: task.status === "active" ? "paused" : "active" }) }), "Estado da tarefa atualizado.")}>{task.status === "active" ? "Pausar" : "Ativar"}</button>
          <button className="subtle-button" disabled={busy} onClick={() => void run(() => request(`/api/tasks/${task.id}`, { method: "DELETE" }), "Tarefa excluída.")}>Excluir</button>
        </div>
      </div>)}
      <form className="neno-control-form neno-control-inline-form" onSubmit={(e) => { e.preventDefault(); void run(
        () => request("/api/schedules", { method: "POST", body: json({ taskId: Number(scheduleTask), intervalSeconds: Number(interval), timezone: "America/Sao_Paulo" }) }),
        "Agendamento criado pausado.",
      ); }}>
        <select value={scheduleTask} onChange={(e) => setScheduleTask(e.target.value)} required><option value="">Escolha uma tarefa</option>{tasks.map((task) => <option key={task.id} value={task.id}>{task.name}</option>)}</select>
        <input type="number" min="60" max="604800" value={interval} onChange={(e) => setInterval(e.target.value)} aria-label="Intervalo em segundos" />
        <button className="primary-button" disabled={busy || !scheduleTask}>Agendar (segundos)</button>
      </form>
      {schedules.map((schedule) => <div className="settings-row" key={schedule.id}>
        <div><strong>Agenda #{schedule.id} · tarefa #{schedule.task_id}</strong><small>{schedule.interval_seconds ? `A cada ${schedule.interval_seconds}s` : schedule.cron_expression} · {schedule.status}</small></div>
        <div className="neno-control-inline">
          <button className="subtle-button" disabled={busy} onClick={() => void run(() => request(`/api/schedules/${schedule.id}/${schedule.status === "active" ? "pause" : "resume"}`, { method: "POST" }), "Agenda atualizada.")}>{schedule.status === "active" ? "Pausar" : "Retomar"}</button>
          <button className="subtle-button" disabled={busy} onClick={() => void run(() => request(`/api/schedules/${schedule.id}`, { method: "DELETE" }), "Agenda excluída.")}>Excluir</button>
        </div>
      </div>)}
    </div>

    <div className="settings-card neno-control-card">
      <h3><Cpu size={16} /> Equipe multiagente</h3>
      <form className="neno-control-form neno-control-inline-form" onSubmit={(e) => { e.preventDefault(); void run(
        () => request("/api/multiagents", { method: "POST", body: json({ name: agentName, role: agentRole }) }),
        "Agente criado pausado.",
      ).then(() => { setAgentName(""); setAgentRole(""); }); }}>
        <input value={agentName} onChange={(e) => setAgentName(e.target.value)} placeholder="Nome do agente" required />
        <input value={agentRole} onChange={(e) => setAgentRole(e.target.value)} placeholder="Papel (ex.: revisor crítico)" required />
        <button className="primary-button" disabled={busy}>Adicionar</button>
      </form>
      {agents.map((agent) => <div className="settings-row" key={agent.id}>
        <div><strong>{agent.name}</strong><small>{agent.role} · {agent.status}</small></div>
        <button className="subtle-button" disabled={busy} onClick={() => void run(() => request(`/api/multiagents/${agent.id}`, { method: "PATCH", body: json({ status: agent.status === "active" ? "paused" : "active" }) }), "Agente atualizado.")}>{agent.status === "active" ? "Pausar" : "Ativar"}</button>
      </div>)}
      <form className="neno-control-form" onSubmit={async (e) => { e.preventDefault(); setBusy(true); setError(""); setAnalysis(""); try {
        const result = await request<{ combinedAnalysis: string; evaluation: unknown }>("/api/multiagents/orchestrate", { method: "POST", body: json({ question }) });
        setAnalysis(result.combinedAnalysis + "\\n\\nAvaliação: " + JSON.stringify(result.evaluation, null, 2));
      } catch (cause) { setError(cause instanceof Error ? cause.message : "Falha na equipe."); } finally { setBusy(false); } }}>
        <textarea value={question} onChange={(e) => setQuestion(e.target.value)} placeholder="Questão para a equipe de agentes" maxLength={4000} required />
        <button className="primary-button" disabled={busy || !agents.some((agent) => agent.status === "active")}><Play size={14} /> Executar equipe</button>
      </form>
      {analysis && <pre className="neno-control-output">{analysis}</pre>}
    </div>

    <div className="settings-card neno-control-card">
      <h3><Globe size={16} /> Browser Engine</h3>
      <form className="neno-control-form neno-control-inline-form" onSubmit={async (e) => { e.preventDefault(); setBusy(true); setError(""); try {
        const result = await request<{ title: string; url: string; content: string }>("/api/browser/fetch", { method: "POST", body: json({ url: browserUrl }) });
        setBrowserText(`# ${result.title}\\n${result.url}\\n\\n${result.content}`);
      } catch (cause) { setError(cause instanceof Error ? cause.message : "Falha ao ler a página."); } finally { setBusy(false); } }}>
        <input value={browserUrl} onChange={(e) => setBrowserUrl(e.target.value)} placeholder="https://... (HTML, texto ou PDF)" type="url" required />
        <button className="primary-button" disabled={busy}><Globe size={14} /> Ler página</button>
      </form>
      {browserText && <pre className="neno-control-output">{browserText}</pre>}
      <div className="settings-row"><div><strong>Cache local</strong><small>{cache?.entries ?? 0}/{cache?.maxEntries ?? 500} páginas · validade de 6 horas</small></div>
        <button className="subtle-button" disabled={busy} onClick={() => void run(() => request("/api/browser/cache", { method: "DELETE" }), "Cache limpo.")}>Limpar cache</button>
      </div>
      <small className="muted-note">Firecrawl é opcional e só é utilizado se FIRECRAWL_API_KEY estiver configurada; a leitura direta é protegida contra SSRF.</small>
    </div>

    <div className="settings-card neno-control-card">
      <h3><Wrench size={16} /> Ferramentas MCP conectadas</h3>
      {mcpTools.length === 0 ? <p>Nenhuma ferramenta MCP disponível ou servidor não configurado.</p> : mcpTools.map((tool) => <div className="settings-row" key={tool.name}><div><strong>{tool.name}</strong><small>{tool.description}</small></div></div>)}
      <form className="neno-control-form" onSubmit={async (e) => { e.preventDefault(); setBusy(true); setError(""); setMessage(""); try {
        const args = JSON.parse(mcpArgs);
        if (!window.confirm(`Autoriza executar a ferramenta MCP "${mcpName}" com estes argumentos?\\n\\n${JSON.stringify(args, null, 2)}`)) return;
        const result = await request<{ result: unknown }>("/api/mcp/tools/execute", { method: "POST", body: json({ name: mcpName, args, confirm: true }) });
        setMessage("MCP executado: " + JSON.stringify(result.result).slice(0, 1000));
      } catch (cause) { setError(cause instanceof Error ? cause.message : "Falha na execução MCP."); } finally { setBusy(false); } }}>
        <select value={mcpName} onChange={(e) => setMcpName(e.target.value)} required><option value="">Selecione ferramenta</option>{mcpTools.map((tool) => <option key={tool.name} value={tool.name}>{tool.name}</option>)}</select>
        <textarea value={mcpArgs} onChange={(e) => setMcpArgs(e.target.value)} aria-label="Argumentos MCP em JSON" spellCheck={false} />
        <button className="primary-button" disabled={busy || !mcpName}>Executar com confirmação</button>
      </form>
    </div>
  </section>;
}
