import { useEffect, useState, type CSSProperties } from "react";
import {
  Activity,
  AudioLines,
  Clock3,
  Command,
  Mic,
  ShieldCheck,
  Sparkles,
  X,
} from "lucide-react";
import "./hud.css";

export type HudPhase = "ready" | "thinking" | "listening";
export type HudProvider = "ollama" | "gemini";

type HudOverlayProps = {
  isOpen: boolean;
  onClose: () => void;
  onOpenVoice: () => void;
  phase: HudPhase;
  provider: HudProvider;
  model: string;
  connected: boolean;
  researchTimeline: Array<{ type: string; status: string; message: string; query?: string; url?: string }>;
  researchActive: boolean;
  onCancelResearch: () => void;
};

const phaseCopy: Record<HudPhase, { label: string; detail: string }> = {
  ready: { label: "SISTEMA PRONTO", detail: "Aguardando uma instrução." },
  thinking: { label: "PROCESSANDO", detail: "O Neno está trabalhando na solicitação." },
  listening: { label: "CAPTURANDO ÁUDIO", detail: "O módulo de voz está em execução." },
};

export default function HudOverlay({
  isOpen,
  onClose,
  onOpenVoice,
  phase,
  provider,
  model,
  connected,
  researchTimeline,
  researchActive,
  onCancelResearch,
}: HudOverlayProps) {
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const interval = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(interval);
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleEscape);
    return () => window.removeEventListener("keydown", handleEscape);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const phaseInfo = phaseCopy[phase];
  const time = now.toLocaleTimeString("pt-BR", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const date = now.toLocaleDateString("pt-BR", {
    weekday: "long",
    day: "2-digit",
    month: "long",
    year: "numeric",
  });
  const connectionLabel = provider === "ollama"
    ? connected ? "CONECTADO" : "DESCONECTADO"
    : "SELECIONADO";

  return (
    <div className="neno-hud-backdrop">
      <section
        className={`neno-hud-panel neno-hud-${phase}`}
        role="dialog"
        aria-modal="true"
        aria-label="Interface HUD do Neno"
      >
        <header className="neno-hud-header">
          <div className="neno-hud-brand">
            <div className="neno-hud-brand-mark"><Sparkles size={18} /></div>
            <div>
              <strong>NENO <span>/ HUD</span></strong>
              <small>PERSONAL INTELLIGENCE INTERFACE</small>
            </div>
          </div>
          <div className="neno-hud-live">
            <span className="neno-hud-live-dot" />
            <span>{phaseInfo.label}</span>
          </div>
          <button className="neno-hud-close" onClick={onClose} aria-label="Fechar HUD" title="Fechar HUD (Esc)">
            <X size={18} />
            <span>FECHAR</span>
          </button>
        </header>

        <div className="neno-hud-grid">
          <aside className="neno-hud-column neno-hud-left">
            <div className="neno-hud-card">
              <div className="neno-hud-card-kicker"><ShieldCheck size={13} /> NÚCLEO DE EXECUÇÃO</div>
              <div className="neno-hud-metric">{provider === "ollama" ? "LOCAL FIRST" : "CLOUD ROUTE"}</div>
              <p>{provider === "ollama"
                ? "As conversas usam o provedor local selecionado."
                : "O provedor em nuvem está selecionado para novas respostas."}</p>
            </div>

            <div className="neno-hud-card">
              <div className="neno-hud-card-kicker"><Activity size={13} /> CONEXÃO DO MODELO</div>
              <div className={`neno-hud-connection ${connected ? "is-online" : provider === "gemini" ? "is-selected" : "is-offline"}`}>
                <span />
                {connectionLabel}
              </div>
              <p className="neno-hud-model" title={model}>{model}</p>
            </div>

            <div className="neno-hud-card neno-hud-clock-card">
              <div className="neno-hud-card-kicker"><Clock3 size={13} /> HORÁRIO LOCAL</div>
              <div className="neno-hud-clock">{time}</div>
              <p className="neno-hud-date">{date}</p>
            </div>
          </aside>

          <main className="neno-hud-center">
            <div className={`neno-hud-orb-wrap neno-hud-orb-${phase}`} aria-hidden="true">
              <div className="neno-hud-orbit neno-hud-orbit-one" />
              <div className="neno-hud-orbit neno-hud-orbit-two" />
              <div className="neno-hud-orbit neno-hud-orbit-three" />
              <div className="neno-hud-orb-halo" />
              <div className="neno-hud-orb-core"><Sparkles size={35} strokeWidth={1.25} /></div>
              <div className="neno-hud-orb-cross neno-hud-cross-x" />
              <div className="neno-hud-orb-cross neno-hud-cross-y" />
            </div>
            <div className="neno-hud-center-label">
              <span>ASSISTENTE PESSOAL</span>
              <h1>NENO</h1>
              <p aria-live="polite">{phaseInfo.detail}</p>
            </div>
            <div className="neno-hud-wave" aria-hidden="true">
              {Array.from({ length: 31 }, (_, index) => (
                <i key={index} style={{ "--bar-index": index } as CSSProperties} />
              ))}
            </div>
            <div className="neno-hud-center-caption">INTELIGÊNCIA LOCAL · CONTROLE SOB SUA AUTORIZAÇÃO</div>
          </main>

          <aside className="neno-hud-column neno-hud-right">
            <div className="neno-hud-card">
              <div className="neno-hud-card-kicker"><AudioLines size={13} /> CANAL DE VOZ</div>
              <div className="neno-hud-metric">VOSK + PIPER</div>
              <p>Transcrição e síntese locais quando os componentes opcionais estão instalados.</p>
              <button className="neno-hud-action" onClick={onOpenVoice}>
                <Mic size={14} /> ABRIR CONVERSA POR VOZ
              </button>
            </div>

            <div className="neno-hud-card">
              <div className="neno-hud-card-kicker"><Command size={13} /> COMANDOS DO CHAT</div>
              <div className="neno-hud-command-list">
                <span>“Neno, abrir HUD”</span>
                <span>“Neno, fechar HUD”</span>
                <span>Ctrl + Shift + H</span>
              </div>
            </div>

            <div className="neno-hud-card">
              <div className="neno-hud-card-kicker"><Activity size={13} /> DEEP RESEARCH · TIMELINE</div>
              <div className="neno-hud-metric">{researchActive ? "PESQUISA EM EXECUÇÃO" : researchTimeline.length ? "ÚLTIMA PESQUISA" : "AGUARDANDO PESQUISA"}</div>
              <div className="neno-hud-command-list" aria-live="polite">
                {researchTimeline.length === 0
                  ? <span>Nenhum evento de pesquisa recebido.</span>
                  : researchTimeline.slice(-5).map((item, index) => (
                    <span key={`${item.type}-${index}`} title={item.query ?? item.url ?? item.message}>
                      [{item.status.toUpperCase()}] {item.message || item.type}
                    </span>
                  ))}
              </div>
              {researchActive && (
                <button className="neno-hud-action" onClick={onCancelResearch}>
                  <X size={14} /> CANCELAR PESQUISA
                </button>
              )}
            </div>

            <div className="neno-hud-card neno-hud-privacy-card">
              <div className="neno-hud-card-kicker"><ShieldCheck size={13} /> PRIVACIDADE</div>
              <p>A HUD é uma camada visual. Ela não ativa o microfone continuamente nem executa ações no computador por conta própria.</p>
            </div>
          </aside>
        </div>

        <footer className="neno-hud-footer">
          <div><span className="neno-hud-footer-dot" /> INTERFACE ATIVA <span className="neno-hud-footer-separator">/</span> CONTROLES MANUAIS</div>
          <div className="neno-hud-footer-right">
            <span>ESC PARA FECHAR</span>
            <span>BUILD LOCAL</span>
          </div>
        </footer>
      </section>
    </div>
  );
}
