import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Pause,
  Play,
  SkipBack,
  SkipForward,
  Subtitles,
} from 'lucide-react';
import { formatTimecode } from '../../data/demoData';
import type { Scene, VideoProject } from '../../types/studio';
import { FRAMING_LABELS, TRANSITION_LABELS } from '../../types/studio';
import { SafeImage } from '../common/SafeImage';

interface UnifiedPlayerProps {
  project: VideoProject;
  scenes: Scene[];
  selectedSceneId: string | null;
  onSelectScene: (sceneId: string) => void;
  showSubtitlesDefault?: boolean;
  compact?: boolean;
}

export function UnifiedPlayer({
  project,
  scenes,
  selectedSceneId,
  onSelectScene,
  showSubtitlesDefault = true,
  compact = false,
}: UnifiedPlayerProps) {
  const [isPlaying, setIsPlaying] = useState(false);
  const [playheadSec, setPlayheadSec] = useState(0);
  const [showSubtitles, setShowSubtitles] = useState(showSubtitlesDefault);
  const rafRef = useRef<number | null>(null);
  const lastTsRef = useRef<number | null>(null);

  const timelineSegments = useMemo(() => {
    let cursor = 0;
    return scenes.map((scene) => {
      const start = cursor;
      const end = cursor + scene.durationSec;
      cursor = end;
      return { scene, start, end };
    });
  }, [scenes]);

  const totalDuration = useMemo(
    () => timelineSegments[timelineSegments.length - 1]?.end ?? 0,
    [timelineSegments]
  );

  // Mantém o playhead dentro dos limites quando cenas mudam
  useEffect(() => {
    if (playheadSec > totalDuration) {
      setPlayheadSec(0);
      setIsPlaying(false);
    }
  }, [totalDuration, playheadSec]);

  // Quando usuário clica em uma cena fora da reprodução, posiciona o playhead no início dela
  useEffect(() => {
    if (isPlaying || !selectedSceneId) return;
    const seg = timelineSegments.find((s) => s.scene.id === selectedSceneId);
    if (seg && (playheadSec < seg.start || playheadSec >= seg.end)) {
      setPlayheadSec(seg.start);
    }
  }, [selectedSceneId, isPlaying, timelineSegments, playheadSec]);

  // Loop suave de reprodução usando requestAnimationFrame
  useEffect(() => {
    if (!isPlaying || totalDuration <= 0) {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      lastTsRef.current = null;
      return;
    }

    const step = (ts: number) => {
      if (lastTsRef.current === null) {
        lastTsRef.current = ts;
      }
      const deltaSec = (ts - lastTsRef.current) / 1000;
      lastTsRef.current = ts;

      setPlayheadSec((prev) => {
        const next = prev + deltaSec;
        if (next >= totalDuration) {
          setIsPlaying(false);
          return 0;
        }
        return next;
      });
      rafRef.current = requestAnimationFrame(step);
    };

    rafRef.current = requestAnimationFrame(step);
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, [isPlaying, totalDuration]);

  const activeSegment = useMemo(() => {
    if (timelineSegments.length === 0) return null;
    return (
      timelineSegments.find((seg) => playheadSec >= seg.start && playheadSec < seg.end) ??
      timelineSegments[timelineSegments.length - 1]
    );
  }, [timelineSegments, playheadSec]);

  // Sincroniza cena ativa quando o playhead cruza fronteiras durante a reprodução
  useEffect(() => {
    if (!isPlaying || !activeSegment) return;
    if (activeSegment.scene.id !== selectedSceneId) {
      onSelectScene(activeSegment.scene.id);
    }
  }, [isPlaying, activeSegment, selectedSceneId, onSelectScene]);

  const activeScene = activeSegment?.scene ?? null;
  const sceneElapsed = activeSegment ? Math.max(0, playheadSec - activeSegment.start) : 0;

  // Calcula opacidade suave em cenas com transição fade
  const fadeOpacity = useMemo(() => {
    if (!activeScene || activeScene.transition !== 'fade') return 1;
    const dur = activeScene.durationSec;
    if (sceneElapsed < 0.35) return Math.max(0.18, sceneElapsed / 0.35);
    if (dur - sceneElapsed < 0.35) return Math.max(0.18, (dur - sceneElapsed) / 0.35);
    return 1;
  }, [activeScene, sceneElapsed]);

  const motionClass =
    !isPlaying || !activeScene
      ? ''
      : activeScene.framing === 'close_up'
        ? 'preview-motion-closeup'
        : activeScene.framing === 'plano_medio'
          ? 'preview-motion-medium'
          : 'preview-motion-wide';

  const frameConstraintClass =
    project.format === '9:16'
      ? 'aspect-[9/16] max-h-[380px] mx-auto'
      : project.format === '1:1'
        ? 'aspect-square max-h-[380px] mx-auto'
        : compact
          ? 'aspect-video max-h-[340px] mx-auto'
          : 'aspect-video w-full';

  const handleStepScene = (dir: -1 | 1) => {
    if (timelineSegments.length === 0) return;
    const curIdx = activeSegment
      ? timelineSegments.findIndex((s) => s.scene.id === activeSegment.scene.id)
      : 0;
    const nextIdx = Math.max(0, Math.min(timelineSegments.length - 1, curIdx + dir));
    const target = timelineSegments[nextIdx];
    setPlayheadSec(target.start);
    onSelectScene(target.scene.id);
  };

  const progressPct = totalDuration > 0 ? Math.min(100, (playheadSec / totalDuration) * 100) : 0;

  return (
    <div className="flex flex-col rounded-xl border border-[#1F2E47] bg-[#0B111E] overflow-hidden">
      {/* Monitor de pré-visualização */}
      <div className="relative bg-[#05080F] px-3 py-3 sm:px-4 sm:py-4 flex items-center justify-center">
        <div
          className={`relative overflow-hidden rounded-lg bg-[#090E18] border border-[#1C2A40] ${frameConstraintClass}`}
        >
          {activeScene ? (
            <>
              <div
                key={`${activeScene.id}-${isPlaying ? 'play' : 'pause'}`}
                className={`h-full w-full ${motionClass}`}
                style={{ opacity: fadeOpacity, transition: 'opacity 140ms linear' }}
              >
                <SafeImage
                  src={activeScene.assets.videoThumbnailUrl}
                  alt={activeScene.title}
                  fallbackLabel={activeScene.title}
                  className="h-full w-full object-cover"
                />
              </div>

              {/* Scrim de contraste medido */}
              <div className="pointer-events-none absolute inset-x-0 bottom-0 h-2/5 bg-gradient-to-t from-black/85 via-black/40 to-transparent" />

              {/* Metadado superior discreto */}
              <div className="pointer-events-none absolute top-3 left-3 right-3 flex items-center justify-between text-[11px] text-slate-200/90 tabular-nums drop-shadow">
                <span className="truncate font-medium">
                  Cena {activeScene.order + 1}: {activeScene.title}
                </span>
                <span className="hidden sm:inline shrink-0 ml-2 text-slate-300/80">
                  {FRAMING_LABELS[activeScene.framing]} · {TRANSITION_LABELS[activeScene.transition]}
                </span>
              </div>

              {/* Legenda SRT simulada */}
              {showSubtitles && activeScene.dialogue.trim() && (
                <div className="pointer-events-none absolute bottom-4 left-4 right-4 flex justify-center">
                  <p className="max-w-[90%] rounded bg-black/70 px-3 py-1.5 text-center text-xs sm:text-sm font-medium text-slate-100 leading-snug">
                    {activeScene.dialogue}
                  </p>
                </div>
              )}
            </>
          ) : (
            <div className="flex h-full min-h-[200px] items-center justify-center text-xs text-slate-500">
              Adicione cenas para visualizar a timeline unificada.
            </div>
          )}
        </div>
      </div>

      {/* Controles de transporte */}
      <div className="border-t border-[#1A273D] bg-[#0E1624] px-4 py-3 space-y-2.5">
        <div className="flex items-center gap-3">
          <span className="font-mono text-xs text-amber-400 tabular-nums w-12">
            {formatTimecode(playheadSec)}
          </span>

          <input
            type="range"
            min={0}
            max={Math.max(0.1, totalDuration)}
            step={0.1}
            value={Math.min(playheadSec, totalDuration)}
            onChange={(e) => {
              const val = Number(e.target.value);
              setPlayheadSec(val);
              const seg = timelineSegments.find((s) => val >= s.start && val < s.end);
              if (seg && seg.scene.id !== selectedSceneId) {
                onSelectScene(seg.scene.id);
              }
            }}
            aria-label="Posição da linha do tempo"
            className="flex-1 h-1.5 cursor-pointer accent-amber-500 bg-[#1E2E47] rounded-full"
          />

          <span className="font-mono text-xs text-slate-400 tabular-nums w-12 text-right">
            {formatTimecode(totalDuration)}
          </span>
        </div>

        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => handleStepScene(-1)}
              aria-label="Cena anterior"
              disabled={scenes.length === 0}
              className="p-2 rounded-lg text-slate-300 hover:bg-[#192740] hover:text-white disabled:opacity-40 transition-colors"
            >
              <SkipBack className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={() => setIsPlaying((prev) => !prev)}
              disabled={totalDuration <= 0}
              aria-label={isPlaying ? 'Pausar pré-visualização' : 'Reproduzir pré-visualização'}
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-amber-500 text-[#090E18] hover:bg-amber-400 disabled:opacity-40 transition-colors"
            >
              {isPlaying ? (
                <Pause className="h-4 w-4" fill="currentColor" />
              ) : (
                <Play className="h-4 w-4 ml-0.5" fill="currentColor" />
              )}
            </button>

            <button
              type="button"
              onClick={() => handleStepScene(1)}
              aria-label="Próxima cena"
              disabled={scenes.length === 0}
              className="p-2 rounded-lg text-slate-300 hover:bg-[#192740] hover:text-white disabled:opacity-40 transition-colors"
            >
              <SkipForward className="h-4 w-4" />
            </button>
          </div>

          <div className="flex items-center gap-3 text-xs text-slate-400">
            <span className="hidden sm:inline tabular-nums">
              {project.format} · {Math.round(progressPct)}%
            </span>
            <button
              type="button"
              onClick={() => setShowSubtitles((prev) => !prev)}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                showSubtitles
                  ? 'bg-[#1D2D4A] text-amber-400'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-[#152236]'
              }`}
            >
              <Subtitles className="h-3.5 w-3.5" />
              <span>Legendas</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
