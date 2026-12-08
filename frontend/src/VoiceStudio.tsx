import { useEffect, useRef, useState, type CSSProperties } from "react";
import { Activity, LoaderCircle, Mic, MicOff, Radio, Volume2, VolumeX } from "lucide-react";

type VoiceOption = { id: string; name: string; languages: string[] };
type VoicePhase = "idle" | "listening" | "thinking" | "preparing" | "speaking" | "error";
type VoicePayload = { text: string };
type VoiceList = { voices: VoiceOption[]; jarvisVoiceId: string | null };
type SpeechPayload = { audioBase64: string; mimeType: string; voiceId: string };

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
  speaking: "Jarvis está falando",
  error: "Não foi possível concluir",
};

function audioObjectUrl(base64: string, mimeType: string): string {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return URL.createObjectURL(new Blob([bytes], { type: mimeType }));
}

export default function VoiceStudio({ busy, onListen, onReply, onSynthesize }: Props) {
  const [phase, setPhase] = useState<VoicePhase>("idle");
  const [transcript, setTranscript] = useState("");
  const [answer, setAnswer] = useState("");
  const [error, setError] = useState("");
  const [voices, setVoices] = useState<VoiceOption[]>([]);
  const [selectedVoice, setSelectedVoice] = useState(() => localStorage.getItem("guilherme-ai-voice-id") || "jarvis");
  const [audioUrl, setAudioUrl] = useState("");
  const audioRef = useRef<HTMLAudioElement>(null);
  const audioUrlRef = useRef<string | null>(null);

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
    };
  }, []);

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
        <div><h1 id="voice-title">Conversa por voz</h1><p>Abra o módulo quando quiser falar com a Guilherme AI.</p></div>
      </div>

      <div className={`voice-console phase-${phase}`}>
        <div className="voice-console-top"><span><span className="voice-live-dot" /> MÓDULO LOCAL</span><span>{phaseLabels[phase]}</span></div>
        <div className="voice-orb-wrap" aria-live="polite">
          <div className="voice-orb-rings"><span /><span /><span /></div>
          <div className="voice-orb"><div className="voice-orb-core"><Activity size={28} /></div></div>
          <div className="voice-wave" aria-hidden="true">{Array.from({ length: 27 }, (_, index) => <i key={index} style={{ "--bar": index } as CSSProperties} />)}</div>
        </div>
        <div className="voice-status-line"><span className="voice-status-indicator" />{phaseLabels[phase]}</div>
        <div className="voice-controls">
          <button className="voice-main-button" onClick={() => void startTurn()} disabled={busy || active && phase !== "speaking"} aria-label={phase === "speaking" ? "Interromper resposta" : "Iniciar conversa por voz"}>
            {phase === "listening" ? <MicOff size={19} /> : phase === "speaking" ? <VolumeX size={19} /> : phase === "thinking" || phase === "preparing" ? <LoaderCircle className="spin" size={19} /> : <Mic size={19} />}
            <span>{phase === "speaking" ? "Interromper fala" : phase === "listening" ? "Capturando voz…" : active ? "Aguarde…" : "Falar com Jarvis"}</span>
          </button>
          <label className="voice-select-wrap"><Volume2 size={15} /><span>Voz</span>
            <select value={selectedVoice} onChange={(event) => handleVoiceChange(event.target.value)} disabled={active} aria-label="Voz da assistente">
              <option value="jarvis">Jarvis · perfil automático</option>
              {voices.map((voice) => <option key={voice.id} value={voice.id}>{voice.name}{voice.languages.length ? ` · ${voice.languages[0]}` : ""}</option>)}
            </select>
          </label>
        </div>
        <p className="voice-privacy-note">A captura, a transcrição com Vosk e a síntese com vozes instaladas são locais. A resposta usa o provedor selecionado; com Gemini, a pergunta vai à nuvem sem histórico privado, biblioteca, memórias ou anexos pendentes. Cada captura dura até 7 segundos.</p>
      </div>

      {(transcript || answer || error) && (
        <div className="voice-turn-card" aria-live="polite">
          {transcript && <div><small>VOCÊ</small><p>{transcript}</p></div>}
          {answer && <div><small>JARVIS</small><p>{answer}</p></div>}
          {error && <div className="voice-error" role="alert">{error}</div>}
        </div>
      )}
      {audioUrl && <audio ref={audioRef} src={audioUrl} controls className="voice-audio-player" onPlay={() => setPhase("speaking")} onEnded={handleAudioEnded} onPause={() => { if (phase === "speaking") setPhase("idle"); }} />}
    </section>
  );
}
