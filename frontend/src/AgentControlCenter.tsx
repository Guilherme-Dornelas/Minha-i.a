import { useCallback, useEffect, useState } from "react";
import { BookOpen, CalendarClock, Cpu, Globe, Play, RefreshCw, ShieldAlert, ShieldCheck, Wrench } from "lucide-react";

type Skill = { id: number; name: string; version: string; description: string; status: string };
type Task = { id: number; name: string; prompt: string; status: string; max_runs: number; run_count: number };
type Schedule = { id: number; task_id: number; interval_seconds: number | null; cron_expression: string | null; status: string; next_run_at: string | null };
type Agent = { id: number; name: string; role: string; status: string };
type McpTool = { name: string; description?: string; inputSchema: unknown };
type Policies = { agentAutonomyEnabled: boolean; schedulerEnabled: boolean; emergencyStop: boolean };
type ModelInventory = { connected: boolean; models: Array<{ name: string; size_bytes: number; parameter_size: string; quantization: string }>; memoryBudgetBytes: number; discoveryMs?: number; error?: string; automaticDownloads: boolean; routes?: Record<string, string> };
type ModelBenchmark = { model: string; completed: number; total: number; averageLatencyMs: number | null; cases: Array<{ category: string; status: string; latencyMs: number; tokensPerSecond?: number | null; error?: string }>; note: string };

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
  const [modelInventory, setModelInventory] = useState<ModelInventory | null>(null);
  const [benchmarkModel, setBenchmarkModel] = useState("");
  const [benchmark, setBenchmark] = useState<ModelBenchmark | null>(null);
  const [modelBusy, setModelBusy] = useState(false);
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

  const refresh = useCallback(async () => {
    const results = await Promise.all([
      request<Skill[]>("/api/skills"), request<Task[]>("/api/tasks"),
      request<Schedule[]>("/api/schedules"), request<Agent[]>("/api/multiagents"),
      request<Policies>("/api/system/policies"),
      request<{ entries: number; maxEntries: number }>("/api/browser/cache"),
    ]);
    setSkills(results[0]); setTasks(results[1]); setSchedules(results[2]);
    setAgents(results[3]); setPolicies(results[4]); setCache(results[5]);
    try {
      const inventory = await request<ModelInventory>("/api/models/inventory");
      setModelInventory(inventory);
      setBenchmarkModel((current) => current && inventory.models.some((model) => model.name === current) ? current : inventory.models[0]?.name ?? "");
    } catch { setModelInventory(null); }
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
      <h3><Cpu size={16} /> Inteligência e modelos locais</h3>
      <div className="settings-row">
        <div><strong>{modelInventory?.connected ? "Ollama conectado" : "Ollama indisponível"}</strong><small>{modelInventory?.models.length ?? 0} modelo(s) instalado(s) · limite estimado: {modelInventory ? (modelInventory.memoryBudgetBytes / 1024 ** 3).toFixed(1) : "—"} GB</small></div>
        <button className="subtle-button" disabled={busy || modelBusy} onClick={() => void refresh()}><RefreshCw size={14} /> Atualizar</button>
      </div>
      {modelInventory?.models.map((model) => <div className="settings-row" key={model.name}>
        <div><strong>{model.name}</strong><small>{model.parameter_size || "Parâmetros não informados"} · {model.quantization || "quantização não informada"} · {(model.size_bytes / 1024 ** 3).toFixed(2)} GB em disco</small></div>
      </div>)}
      {modelInventory?.routes && <div className="neno-control-output">{Object.entries(modelInventory.routes).map(([task, model]) => <div key={task}><strong>{task}:</strong> {model}</div>)}</div>}
      {modelInventory?.error && <p className="neno-control-error">{modelInventory.error}</p>}
      <form className="neno-control-form neno-control-inline-form" onSubmit={async (event) => {
        event.preventDefault(); setModelBusy(true); setError(""); setBenchmark(null);
        try { setBenchmark(await request<ModelBenchmark>("/api/models/benchmark", { method: "POST", body: json({ model: benchmarkModel }) })); }
        catch (cause) { setError(cause instanceof Error ? cause.message : "Falha na avaliação do modelo."); }
        finally { setModelBusy(false); }
      }}>
        <select value={benchmarkModel} onChange={(event) => setBenchmarkModel(event.target.value)} disabled={modelBusy || !modelInventory?.models.length} required>
          {modelInventory?.models.map((model) => <option key={model.name} value={model.name}>{model.name}</option>)}
        </select>
        <button className="primary-button" disabled={modelBusy || !benchmarkModel}>{modelBusy ? "Avaliando…" : "Executar benchmark"}</button>
      </form>
      {benchmark && <div className="neno-control-output">
        <strong>{benchmark.model} · {benchmark.completed}/{benchmark.total} testes concluídos</strong>
        <p>Latência média: {benchmark.averageLatencyMs === null ? "—" : `${benchmark.averageLatencyMs.toFixed(0)} ms`}</p>
        {benchmark.cases.map((test) => <div key={test.category}>{test.category}: {test.status} · {test.latencyMs.toFixed(0)} ms{test.tokensPerSecond ? ` · ${test.tokensPerSecond.toFixed(1)} tokens/s` : ""}{test.error ? ` · ${test.error}` : ""}</div>)}
        <small>{benchmark.note}</small>
      </div>}
      <small className="muted-note">O benchmark só executa quando solicitado e utiliza modelos instalados. O tamanho em disco não garante RAM disponível. Nenhum modelo é baixado automaticamente.</small>
    </div>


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
