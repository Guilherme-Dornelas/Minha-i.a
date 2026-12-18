import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { Activity, LoaderCircle, Mic, MicOff, Radio, Volume2, VolumeX, ShieldCheck, UserRound } from "lucide-react";

type VoiceOption = { id: string; name: string; languages: string[] };
type VoicePhase = "idle" | "listening" | "thinking" | "preparing" | "speaking" | "error";
type VoicePayload = { text: string };
type VoiceList = { voices: VoiceOption[]; jarvisVoiceId: string | null };
type SpeechPayload = { audioBase64: string; mimeType: string; voiceId: string };
type AudioNodes = {
  element: HTMLAudioElement;
  source: MediaElementAudioSourceNode;
  analyser: AnalyserNode | null;
};

type Props = {
  busy: boolean;
  onListen: () => Promise<VoicePayload>;
  onReply: (question: string) => Promise<string | undefined>;
  onSynthesize: (text: string, voiceId: string) => Promise<SpeechPayload>;
};

const phaseLabels: Record<VoicePhase, string> = {
  idle: "Pronto para conversar",
  listening: "Ouvindo você",
  thinking: "Processando sua pergunta",
  preparing: "Preparando a voz",
  speaking: "Neno está falando",
  error: "Não foi possível concluir",
};

function audioObjectUrl(base64: string, mimeType: string): string {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return URL.createObjectURL(new Blob([bytes], { type: mimeType }));
}

function clearAudioVisualization(consoleElement: HTMLDivElement | null, waveElement: HTMLDivElement | null) {
  consoleElement?.style.setProperty("--orb-scale", "1");
  consoleElement?.style.setProperty("--ring-scale", "1");
  consoleElement?.style.setProperty("--ring-opacity", "0.35");
  waveElement?.querySelectorAll("i").forEach((bar) => {
    bar.style.setProperty("--bar-scale", "0.7");
    bar.style.setProperty("--bar-opacity", "0.55");
  });
}

export default function VoiceStudio({ busy, onListen, onReply, onSynthesize }: Props) {
  const [phase, setPhase] = useState<VoicePhase>("idle");
  const [transcript, setTranscript] = useState("");
  const [answer, setAnswer] = useState("");
  const [error, setError] = useState("");
  const [voices, setVoices] = useState<VoiceOption[]>([]);
  const [selectedVoice, setSelectedVoice] = useState(() => localStorage.getItem("guilherme-ai-voice-id") || "jarvis");
  const [audioUrl, setAudioUrl] = useState("");
  const [audioReactive, setAudioReactive] = useState(false);
  const [wakeEnabled, setWakeEnabled] = useState(false);
  const [wakeStatus, setWakeStatus] = useState("Palavra de ativação desligada");
  const [speakerLabel, setSpeakerLabel] = useState("Guilherme");
  const [speakerStatus, setSpeakerStatus] = useState("");
  const audioRef = useRef<HTMLAudioElement>(null);
  const audioUrlRef = useRef<string | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const audioNodesRef = useRef<AudioNodes | null>(null);
  const voiceConsoleRef = useRef<HTMLDivElement>(null);
  const voiceWaveRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let active = true;
    void fetch("/api/voice/voices")
      .then(async (response) => {
        const body = await response.json() as VoiceList & { error?: string };
        if (!response.ok) throw new Error(body.error || "Não foi possível carregar as vozes locais.");
        if (!active) return;
        setVoices(body.voices);
        if (!localStorage.getItem("guilherme-ai-voice-id")) setSelectedVoice("jarvis");
      })
      .catch((cause: unknown) => {
        if (active) setError(cause instanceof Error ? cause.message : "Não foi possível carregar as vozes locais.");
      });
    return () => {
      active = false;
      audioRef.current?.pause();
      if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current);
      audioNodesRef.current?.source.disconnect();
      audioNodesRef.current?.analyser?.disconnect();
      audioNodesRef.current = null;
      if (audioContextRef.current && audioContextRef.current.state !== "closed") {
        void audioContextRef.current.close();
      }
    };
  }, []);

  useLayoutEffect(() => {
    const player = audioRef.current;
    const context = audioContextRef.current;
    if (!audioUrl || !player || !context) {
      setAudioReactive(false);
      clearAudioVisualization(voiceConsoleRef.current, voiceWaveRef.current);
      return;
    }

    let nodes = audioNodesRef.current;
    let createdSource: MediaElementAudioSourceNode | null = null;
    try {
      if (!nodes || nodes.element !== player) {
        if (nodes) {
          nodes.source.disconnect();
          nodes.analyser?.disconnect();
          audioNodesRef.current = null;
        }
        const source = context.createMediaElementSource(player);
        createdSource = source;
        const analyser = context.createAnalyser();
        analyser.fftSize = 256;
        analyser.smoothingTimeConstant = 0.72;
        analyser.connect(context.destination);
        source.connect(analyser);
        nodes = { element: player, source, analyser };
        audioNodesRef.current = nodes;
        createdSource = null;
      }
    } catch {
      setAudioReactive(false);
      if (createdSource) {
        audioNodesRef.current = { element: player, source: createdSource, analyser: null };
        try { createdSource.connect(context.destination); } catch { /* Keep CSS animation as fallback. */ }
      }
      return;
    }

    if (!nodes?.analyser) {
      setAudioReactive(false);
      return;
    }
    setAudioReactive(true);
    const analyser = nodes.analyser;
    const sample = new Uint8Array(analyser.fftSize);
    let frame = 0;
    let disposed = false;
    const reset = () => clearAudioVisualization(voiceConsoleRef.current, voiceWaveRef.current);
    const renderLevel = () => {
      if (disposed || player.paused || player.ended) {
        frame = 0;
        reset();
        return;
      }
      analyser.getByteTimeDomainData(sample);
      let energy = 0;
      for (const value of sample) energy += (value - 128) ** 2;
      const level = Math.min(1, Math.sqrt(energy / sample.length) / 38);
      const consoleElement = voiceConsoleRef.current;
      consoleElement?.style.setProperty("--orb-scale", (1 + level * 0.055).toFixed(3));
      consoleElement?.style.setProperty("--ring-scale", (1 + level * 0.12).toFixed(3));
      consoleElement?.style.setProperty("--ring-opacity", (0.22 + level * 0.55).toFixed(3));
      const bars = voiceWaveRef.current?.querySelectorAll("i");
      bars?.forEach((bar, index) => {
        const variation = 0.35 + 0.65 * Math.abs(Math.sin((index + 1) * 0.68));
        const pulse = 0.55 + 0.45 * Math.abs(Math.sin((index + 1) * 0.21 + performance.now() / 95));
        const barLevel = level * variation * pulse;
        bar.style.setProperty("--bar-scale", (0.55 + barLevel * 3.2).toFixed(2));
        bar.style.setProperty("--bar-opacity", (0.35 + barLevel * 0.65).toFixed(2));
      });
      frame = requestAnimationFrame(renderLevel);
    };
    const handlePlay = () => {
      if (context.state === "suspended") void context.resume().catch(() => undefined);
      if (!frame) frame = requestAnimationFrame(renderLevel);
    };
    const handlePause = () => {
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      reset();
    };

    player.addEventListener("play", handlePlay);
    player.addEventListener("pause", handlePause);
    if (!player.paused) handlePlay();

    return () => {
      disposed = true;
      player.removeEventListener("play", handlePlay);
      player.removeEventListener("pause", handlePause);
      if (frame) cancelAnimationFrame(frame);
      reset();
    };
  }, [audioUrl]);

  const activateAudioContext = () => {
    if (typeof window === "undefined" || typeof window.AudioContext === "undefined") return;
    try {
      if (!audioContextRef.current || audioContextRef.current.state === "closed") {
        audioContextRef.current = new AudioContext({ latencyHint: "interactive" });
      }
      if (audioContextRef.current.state === "suspended") {
        void audioContextRef.current.resume().catch(() => undefined);
      }
    } catch {
      audioContextRef.current = null;
    }
  };

  const stopSpeaking = () => {
    audioRef.current?.pause();
    if (audioRef.current) audioRef.current.currentTime = 0;
    setPhase("idle");
  };

  const startTurn = async () => {
    if (phase === "speaking") {
      stopSpeaking();
      return;
    }
    if (busy || !["idle", "error"].includes(phase)) return;
    activateAudioContext();
    setError("");
    setTranscript("");
    setAnswer("");
    setAudioUrl("");
    if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current);
    audioUrlRef.current = null;
    setPhase("listening");
    try {
      const captured = await onListen();
      setTranscript(captured.text);
      setPhase("thinking");
      const response = await onReply(captured.text);
      if (!response?.trim()) {
        setPhase("idle");
        return;
      }
      setAnswer(response);
      setPhase("preparing");
      const speech = await onSynthesize(response, selectedVoice);
      if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current);
      const url = audioObjectUrl(speech.audioBase64, speech.mimeType);
      audioUrlRef.current = url;
      setAudioUrl(url);
      setPhase("speaking");
      requestAnimationFrame(() => {
        const player = audioRef.current;
        if (!player) return;
        player.src = url;
        player.play().catch(() => {
          setPhase("idle");
          setError("A reprodução automática foi bloqueada. Use o controle de áudio abaixo para ouvir.");
        });
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Falha na conversa por voz.");
      setPhase("error");
    }
  };

  useEffect(() => {
    if (!wakeEnabled || busy || phase !== "idle") return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      if (cancelled) return;
      try {
        const response = await fetch("/api/voice/wakeword/listen", { method: "POST" });
        const result = await response.json() as { text?: string; activated?: boolean; error?: string };
        if (!response.ok) throw new Error(result.error || "Falha no reconhecimento da palavra de ativação.");
        if (cancelled) return;
        if (result.activated) {
          setWakeStatus("Palavra de ativação reconhecida");
          setWakeEnabled(false);
          window.setTimeout(() => { void startTurn(); }, 150);
          return;
        }
        setWakeStatus(result.text ? `Ouvindo… (${result.text})` : "Aguardando “Neno”…");
      } catch (cause) {
        if (!cancelled) setWakeStatus(cause instanceof Error ? cause.message : "Falha na escuta local.");
      }
      if (!cancelled) timer = setTimeout(() => void poll(), 250);
    };
    void poll();
    return () => { cancelled = true; if (timer) clearTimeout(timer); };
  }, [wakeEnabled, busy, phase]);

  const enrollSpeaker = async () => {
    setSpeakerStatus("Gravando amostra local de cinco segundos…");
    try {
      const response = await fetch("/api/voice/speakers/enroll", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ label: speakerLabel }) });
      const result = await response.json() as { status?: string; samples?: number; error?: string };
      if (!response.ok) throw new Error(result.error || "Falha no cadastro vocal.");
      setSpeakerStatus(`Perfil ${speakerLabel} cadastrado · ${result.samples} amostra(s).`);
    } catch (cause) { setSpeakerStatus(cause instanceof Error ? cause.message : "Falha no cadastro vocal."); }
  };

  const identifySpeaker = async () => {
    setSpeakerStatus("Analisando amostra vocal local…");
    try {
      const response = await fetch("/api/voice/speakers/identify", { method: "POST" });
      const result = await response.json() as { identified?: boolean; label?: string | null; score?: number; warning?: string; error?: string };
      if (!response.ok) throw new Error(result.error || "Falha na identificação vocal.");
      setSpeakerStatus(result.identified ? `Correspondência: ${result.label} · confiança aproximada ${Math.round((result.score || 0) * 100)}%.` : "Nenhum perfil reconhecido com confiança suficiente.");
    } catch (cause) { setSpeakerStatus(cause instanceof Error ? cause.message : "Falha na identificação vocal."); }
  };

  const handleAudioEnded = () => setPhase("idle");
  const handleVoiceChange = (value: string) => {
    setSelectedVoice(value);
    localStorage.setItem("guilherme-ai-voice-id", value);
  };

  const active = ["listening", "thinking", "preparing", "speaking"].includes(phase);

  return (
    <section className="voice-studio management-page" aria-labelledby="voice-title">
      <div className="page-heading">
        <div className="page-icon blue"><Radio size={19} /></div>
        <div><h1 id="voice-title">Conversa por voz</h1><p>Abra o módulo quando quiser falar com o Neno.</p></div>
      </div>

      <div ref={voiceConsoleRef} className={`voice-console phase-${phase}${audioReactive ? " audio-reactive" : ""}`}>
        <div className="voice-console-top"><span><span className="voice-live-dot" /> MÓDULO LOCAL</span><span>{phaseLabels[phase]}</span></div>
        <div className="voice-orb-wrap" aria-live="polite">
          <div className="voice-orb-rings"><span /><span /><span /></div>
          <div className="voice-orb"><div className="voice-orb-core"><Activity size={28} /></div></div>
          <div ref={voiceWaveRef} className="voice-wave" aria-hidden="true">{Array.from({ length: 27 }, (_, index) => <i key={index} style={{ "--bar": index } as CSSProperties} />)}</div>
        </div>
        <div className="voice-status-line"><span className="voice-status-indicator" />{phaseLabels[phase]}</div>
        <div className="voice-controls">
          <button className="voice-main-button" onClick={() => void startTurn()} disabled={busy || active && phase !== "speaking"} aria-label={phase === "speaking" ? "Interromper resposta" : "Iniciar conversa por voz"}>
            {phase === "listening" ? <MicOff size={19} /> : phase === "speaking" ? <VolumeX size={19} /> : phase === "thinking" || phase === "preparing" ? <LoaderCircle className="spin" size={19} /> : <Mic size={19} />}
            <span>{phase === "speaking" ? "Interromper fala" : phase === "listening" ? "Capturando voz…" : active ? "Aguarde…" : "Falar com Neno"}</span>
          </button>
          <button className="subtle-button" onClick={() => { setWakeEnabled((value) => !value); setWakeStatus(wakeEnabled ? "Palavra de ativação desligada" : "Aguardando “Neno”…"); }} disabled={busy || active}>{wakeEnabled ? "Desativar “Neno”" : "Ativar “Neno”"}</button>
          <label className="voice-select-wrap"><Volume2 size={15} /><span>Voz</span>
            <select value={selectedVoice} onChange={(event) => handleVoiceChange(event.target.value)} disabled={active} aria-label="Voz da assistente">
              <option value="jarvis">Neno · perfil principal</option>
              {voices.map((voice) => <option key={voice.id} value={voice.id}>{voice.name}{voice.languages.length ? ` · ${voice.languages[0]}` : ""}</option>)}
            </select>
          </label>
        </div>
        <div className="voice-turn-card">
        <div><small>IDENTIFICAÇÃO VOCAL LOCAL (OPCIONAL)</small>
          <div className="voice-controls">
            <input value={speakerLabel} onChange={(event) => setSpeakerLabel(event.target.value)} maxLength={80} aria-label="Nome do perfil vocal" />
            <button className="subtle-button" onClick={() => void enrollSpeaker()} disabled={!speakerLabel.trim() || busy || active}><UserRound size={14} /> Cadastrar voz (5s)</button>
            <button className="subtle-button" onClick={() => void identifySpeaker()} disabled={busy || active}><ShieldCheck size={14} /> Identificar (5s)</button>
          </div>
          {speakerStatus && <p>{speakerStatus}</p>}
          <small>Identificação probabilística, não é autenticação e não deve autorizar ações sensíveis.</small>
        </div>
      </div>
      <p className="voice-privacy-note">A captura e a transcrição com Vosk são locais. A palavra de ativação funciona enquanto esta tela permanece aberta; não é um serviço de escuta global do Windows. A síntese usa Piper Cadu quando runtime e modelo estão instalados e, caso contrário, pyttsx3. A resposta usa o provedor selecionado; com Gemini, a pergunta vai à nuvem sem histórico privado, biblioteca, memórias ou anexos pendentes. Cada captura dura até 7 segundos.</p>
      </div>

      {wakeEnabled && <p className="voice-privacy-note" role="status">{wakeStatus}</p>}
      {(transcript || answer || error) && (
        <div className="voice-turn-card" aria-live="polite">
          {transcript && <div><small>VOCÊ</small><p>{transcript}</p></div>}
          {answer && <div><small>NENO</small><p>{answer}</p></div>}
          {error && <div className="voice-error" role="alert">{error}</div>}
        </div>
      )}
      {audioUrl && <audio ref={audioRef} src={audioUrl} controls className="voice-audio-player" onPlay={() => setPhase("speaking")} onEnded={handleAudioEnded} onPause={() => { if (phase === "speaking") setPhase("idle"); }} />}
    </section>
  );
}
