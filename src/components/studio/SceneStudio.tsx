import { useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Clapperboard,
  Copy,
  Film,
  GripVertical,
  Layers,
  Mic,
  Play,
  Plus,
  Trash2,
} from 'lucide-react';
import {
  computeProjectDuration,
  formatDurationReadable,
  formatTimecode,
} from '../../data/demoData';
import { getOrCreateDemoAudioUrl } from '../../services/audio/sampleAudio';
import type {
  Character,
  RenderTarget,
  Scene,
  SceneTransition,
  ShotFraming,
  VideoProject,
} from '../../types/studio';
import { FRAMING_LABELS, TRANSITION_LABELS } from '../../types/studio';
import { SafeImage } from '../common/SafeImage';
import { StatusLabel } from '../common/StatusLabel';
import { UnifiedPlayer } from './UnifiedPlayer';

interface SceneStudioProps {
  project: VideoProject;
  characters: Character[];
  onAddScene: (projectId: string) => Scene;
  onUpdateScene: (projectId: string, sceneId: string, patch: Partial<Scene>) => void;
  onDuplicateScene: (projectId: string, sceneId: string) => void;
  onDeleteScene: (projectId: string, sceneId: string) => void;
  onReorderScenes: (projectId: string, orderedSceneIds: string[]) => void;
  onRenderScene: (projectId: string, sceneId: string, target: RenderTarget) => void;
  onRenderAllScenes: (projectId: string) => void;
  onGoToQueue: () => void;
}

export function SceneStudio({
  project,
  characters,
  onAddScene,
  onUpdateScene,
  onDuplicateScene,
  onDeleteScene,
  onReorderScenes,
  onRenderScene,
  onRenderAllScenes,
  onGoToQueue,
}: SceneStudioProps) {
  const orderedScenes = useMemo(
    () => [...project.scenes].sort((a, b) => a.order - b.order),
    [project.scenes]
  );

  const [selectedSceneId, setSelectedSceneId] = useState<string | null>(
    orderedScenes[0]?.id ?? null
  );
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);

  useEffect(() => {
    if (!selectedSceneId && orderedScenes.length > 0) {
      setSelectedSceneId(orderedScenes[0].id);
    } else if (selectedSceneId && !orderedScenes.some((s) => s.id === selectedSceneId)) {
      setSelectedSceneId(orderedScenes[0]?.id ?? null);
    }
  }, [orderedScenes, selectedSceneId]);

  const selectedScene = useMemo(
    () => orderedScenes.find((s) => s.id === selectedSceneId) ?? null,
    [orderedScenes, selectedSceneId]
  );

  const totalDuration = useMemo(() => computeProjectDuration(orderedScenes), [orderedScenes]);

  const sceneAudioUrl = useMemo(() => {
    if (!selectedScene) return '';
    if (selectedScene.assets.audioUrl) return selectedScene.assets.audioUrl;
    if (selectedScene.assets.audioStatus === 'pronto') {
      const lead = selectedScene.characterIds[0];
      return getOrCreateDemoAudioUrl(
        `scene-audio-demo-${selectedScene.id}`,
        lead === 'char-rafael' ? 196 : 262,
        4
      );
    }
    return '';
  }, [selectedScene]);

  const moveSceneByOffset = (sceneId: string, offset: -1 | 1) => {
    const ids = orderedScenes.map((s) => s.id);
    const idx = ids.indexOf(sceneId);
    const targetIdx = idx + offset;
    if (idx === -1 || targetIdx < 0 || targetIdx >= ids.length) return;
    const next = [...ids];
    const [moved] = next.splice(idx, 1);
    next.splice(targetIdx, 0, moved);
    onReorderScenes(project.id, next);
  };

  const handleDropOnScene = (targetId: string) => {
    if (!draggedId || draggedId === targetId) {
      setDraggedId(null);
      setDragOverId(null);
      return;
    }
    const ids = orderedScenes.map((s) => s.id);
    const fromIdx = ids.indexOf(draggedId);
    const toIdx = ids.indexOf(targetId);
    if (fromIdx === -1 || toIdx === -1) return;
    const next = [...ids];
    const [moved] = next.splice(fromIdx, 1);
    next.splice(toIdx, 0, moved);
    onReorderScenes(project.id, next);
    setDraggedId(null);
    setDragOverId(null);
  };

  const toggleCharacterOnScene = (characterId: string) => {
    if (!selectedScene) return;
    const has = selectedScene.characterIds.includes(characterId);
    const nextIds = has
      ? selectedScene.characterIds.filter((id) => id !== characterId)
      : [...selectedScene.characterIds, characterId];
    onUpdateScene(project.id, selectedScene.id, { characterIds: nextIds });
  };

  const handleAddScene = () => {
    const created = onAddScene(project.id);
    setSelectedSceneId(created.id);
  };

  // Calcula os tempos acumulados para exibir na régua da timeline
  let runningTime = 0;

  return (
    <div className="mx-auto max-w-[1380px] space-y-6">
      {/* Toolbar contextual do estúdio */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between border-b border-[#1A273D] pb-4">
        <div className="min-w-0">
          <h2 className="font-display text-xl font-semibold text-slate-100 truncate">
            {project.title}
          </h2>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-400 tabular-nums">
            <span>{orderedScenes.length} cenas encadeáveis</span>
            <span aria-hidden="true">·</span>
            <span>Total: {formatDurationReadable(totalDuration)}</span>
            <span aria-hidden="true">·</span>
            <span>Sem limite fixo de duração</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={handleAddScene}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#243757] bg-[#121D31] px-3.5 py-2 text-xs font-medium text-slate-100 hover:border-blue-500 hover:bg-[#172640] transition-colors whitespace-nowrap"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Nova cena</span>
          </button>

          <button
            type="button"
            onClick={() => {
              onRenderAllScenes(project.id);
              onGoToQueue();
            }}
            disabled={orderedScenes.length === 0}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-500 disabled:opacity-40 transition-colors whitespace-nowrap"
          >
            <Play className="h-3.5 w-3.5" />
            <span>Gerar todas na fila</span>
          </button>
        </div>
      </div>

      {/* Área principal: Player Unificado + Editor da Cena Selecionada */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Coluna Esquerda: Player + Timeline Visual */}
        <div className="xl:col-span-7 space-y-5">
          <UnifiedPlayer
            project={project}
            scenes={orderedScenes}
            selectedSceneId={selectedSceneId}
            onSelectScene={setSelectedSceneId}
          />

          {/* Faixa visual da timeline com drag-and-drop */}
          <div className="rounded-xl border border-[#1F2E47] bg-[#0F1726] p-4 space-y-3">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-slate-200">Linha do tempo por cenas</span>
              <span className="font-mono text-slate-400 tabular-nums">
                Arraste os blocos para reordenar · {formatTimecode(totalDuration)}
              </span>
            </div>

            {orderedScenes.length === 0 ? (
              <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-[#243757] py-10 text-center">
                <Clapperboard className="h-6 w-6 text-slate-500 mb-2" />
                <p className="text-xs text-slate-400">
                  Nenhuma cena na timeline. Clique em “Nova cena” para começar.
                </p>
              </div>
            ) : (
              <div className="flex items-stretch gap-2 overflow-x-auto pb-2">
                {orderedScenes.map((scene, idx) => {
                  const startSec = runningTime;
                  runningTime += scene.durationSec;
                  const isSelected = scene.id === selectedSceneId;
                  const isOver = dragOverId === scene.id && draggedId !== scene.id;
                  const widthPx = Math.max(132, Math.min(260, scene.durationSec * 16));

                  return (
                    <div
                      key={scene.id}
                      draggable
                      onDragStart={() => setDraggedId(scene.id)}
                      onDragOver={(e) => {
                        e.preventDefault();
                        setDragOverId(scene.id);
                      }}
                      onDragLeave={() => setDragOverId(null)}
                      onDrop={() => handleDropOnScene(scene.id)}
                      onDragEnd={() => {
                        setDraggedId(null);
                        setDragOverId(null);
                      }}
                      onClick={() => setSelectedSceneId(scene.id)}
                      style={{ minWidth: `${widthPx}px` }}
                      className={`group relative flex flex-col justify-between rounded-lg border p-2.5 cursor-pointer transition-colors shrink-0 ${
                        isSelected
                          ? 'border-amber-500 bg-[#16233A]'
                          : isOver
                            ? 'border-blue-400 bg-blue-500/15'
                            : 'border-[#21314C] bg-[#0B121F] hover:border-blue-500/60'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 text-[11px] mb-2">
                        <span className="inline-flex items-center gap-1 font-mono text-slate-400 tabular-nums">
                          <GripVertical className="h-3 w-3 text-slate-600 cursor-grab" />
                          {formatTimecode(startSec)}
                        </span>
                        <span className="font-mono text-amber-400/90 tabular-nums">
                          {scene.durationSec}s
                        </span>
                      </div>

                      <div className="relative h-14 w-full overflow-hidden rounded bg-[#090E18] mb-2">
                        <SafeImage
                          src={scene.assets.videoThumbnailUrl}
                          alt={scene.title}
                          fallbackLabel={`Cena ${idx + 1}`}
                          className="h-full w-full object-cover"
                        />
                      </div>

                      <div className="text-xs font-medium text-slate-100 truncate">
                        {idx + 1}. {scene.title}
                      </div>

                      <div className="mt-1 flex items-center justify-between gap-1">
                        <StatusLabel status={scene.assets.overallStatus} compact />
                        <span className="text-[10px] text-slate-500 truncate">
                          {scene.transition === 'fade' ? 'Fade' : 'Corte'}
                        </span>
                      </div>
                    </div>
                  );
                })}

                <button
                  type="button"
                  onClick={handleAddScene}
                  className="flex min-w-[84px] flex-col items-center justify-center rounded-lg border border-dashed border-[#283B5C] bg-[#0B121F]/60 px-3 text-slate-400 hover:border-amber-500/70 hover:text-amber-400 transition-colors shrink-0"
                >
                  <Plus className="h-5 w-5 mb-1" />
                  <span className="text-[11px] font-medium whitespace-nowrap">Adicionar</span>
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Coluna Direita: Inspetor / Editor da Cena */}
        <div className="xl:col-span-5">
          {selectedScene ? (
            <div className="rounded-xl border border-[#1F2E47] bg-[#0F1726] p-5 space-y-5">
              {/* Cabeçalho da cena */}
              <div className="flex items-start justify-between gap-3 border-b border-[#1A273D] pb-4">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 text-xs text-slate-400 mb-1.5">
                    <span className="font-mono tabular-nums">
                      Cena {String(selectedScene.order + 1).padStart(2, '0')}
                    </span>
                    <span aria-hidden="true">·</span>
                    <StatusLabel status={selectedScene.assets.overallStatus} compact />
                  </div>
                  <input
                    type="text"
                    value={selectedScene.title}
                    onChange={(e) =>
                      onUpdateScene(project.id, selectedScene.id, { title: e.target.value })
                    }
                    aria-label="Título da cena"
                    className="w-full bg-transparent font-display text-lg font-semibold text-slate-100 focus:outline-none focus:ring-1 focus:ring-amber-500 rounded px-1 -ml-1"
                  />
                </div>

                <div className="flex items-center gap-0.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => moveSceneByOffset(selectedScene.id, -1)}
                    disabled={selectedScene.order === 0}
                    title="Mover cena para cima"
                    aria-label="Mover cena para cima"
                    className="p-1.5 text-slate-400 hover:text-white disabled:opacity-30 rounded-md hover:bg-[#182740]"
                  >
                    <ArrowUp className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => moveSceneByOffset(selectedScene.id, 1)}
                    disabled={selectedScene.order === orderedScenes.length - 1}
                    title="Mover cena para baixo"
                    aria-label="Mover cena para baixo"
                    className="p-1.5 text-slate-400 hover:text-white disabled:opacity-30 rounded-md hover:bg-[#182740]"
                  >
                    <ArrowDown className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onDuplicateScene(project.id, selectedScene.id)}
                    title="Duplicar cena"
                    aria-label="Duplicar cena"
                    className="p-1.5 text-slate-400 hover:text-white rounded-md hover:bg-[#182740]"
                  >
                    <Copy className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteScene(project.id, selectedScene.id)}
                    title="Excluir cena"
                    aria-label="Excluir cena"
                    className="p-1.5 text-slate-400 hover:text-rose-400 rounded-md hover:bg-[#182740]"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              {/* Seleção de personagens da biblioteca */}
              <div>
                <span className="block text-xs font-medium text-slate-300 mb-2">
                  Personagens na cena
                </span>
                {characters.length === 0 ? (
                  <p className="text-xs text-slate-500">
                    Cadastre personagens na Biblioteca para vinculá-los a esta tomada.
                  </p>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {characters.map((char) => {
                      const active = selectedScene.characterIds.includes(char.id);
                      return (
                        <button
                          key={char.id}
                          type="button"
                          onClick={() => toggleCharacterOnScene(char.id)}
                          className={`inline-flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                            active
                              ? 'border-amber-500 bg-amber-500/10 text-amber-300'
                              : 'border-[#233552] bg-[#0B121F] text-slate-400 hover:text-slate-200 hover:border-blue-500/50'
                          }`}
                        >
                          <SafeImage
                            src={char.images[0]?.url}
                            alt={char.name}
                            fallbackLabel={char.name.slice(0, 1)}
                            className="h-5 w-5 rounded object-cover object-top"
                          />
                          <span className="whitespace-nowrap">{char.name}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Texto da fala / narração */}
              <div>
                <label htmlFor="scene-dialogue" className="block text-xs font-medium text-slate-300 mb-1.5">
                  Fala / narração (enviada ao ttsProvider)
                </label>
                <textarea
                  id="scene-dialogue"
                  rows={3}
                  value={selectedScene.dialogue}
                  onChange={(e) =>
                    onUpdateScene(project.id, selectedScene.id, { dialogue: e.target.value })
                  }
                  placeholder="Digite o texto falado nesta cena para clonagem de voz e legenda automática..."
                  className="w-full rounded-lg border border-[#22334F] bg-[#090E18] px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-amber-500 focus:outline-none focus:ring-1 focus:ring-amber-500 resize-none"
                />
              </div>

              {/* Prompt visual / ação da câmera */}
              <div>
                <label htmlFor="scene-visual-prompt" className="block text-xs font-medium text-slate-300 mb-1.5">
                  Prompt visual e ação de câmera
                </label>
                <textarea
                  id="scene-visual-prompt"
                  rows={3}
                  value={selectedScene.visualPrompt}
                  onChange={(e) =>
                    onUpdateScene(project.id, selectedScene.id, { visualPrompt: e.target.value })
                  }
                  placeholder="Descreva movimento de câmera, ambiente, expressão e iluminação..."
                  className="w-full rounded-lg border border-[#22334F] bg-[#090E18] px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-amber-500 focus:outline-none focus:ring-1 focus:ring-amber-500 resize-none"
                />
              </div>

              {/* Parâmetros técnicos: duração, enquadramento, transição */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label htmlFor="scene-duration" className="block text-xs font-medium text-slate-300 mb-1.5">
                    Duração (5–15s)
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      id="scene-duration"
                      type="number"
                      min={5}
                      max={15}
                      value={selectedScene.durationSec}
                      onChange={(e) => {
                        const raw = Number(e.target.value);
                        const clamped = Math.max(5, Math.min(15, Number.isFinite(raw) ? raw : 5));
                        onUpdateScene(project.id, selectedScene.id, { durationSec: clamped });
                      }}
                      className="w-full rounded-lg border border-[#22334F] bg-[#090E18] px-2.5 py-2 font-mono text-xs text-slate-100 tabular-nums focus:border-amber-500 focus:outline-none focus:ring-1 focus:ring-amber-500"
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="scene-framing" className="block text-xs font-medium text-slate-300 mb-1.5">
                    Enquadramento
                  </label>
                  <select
                    id="scene-framing"
                    value={selectedScene.framing}
                    onChange={(e) =>
                      onUpdateScene(project.id, selectedScene.id, {
                        framing: e.target.value as ShotFraming,
                      })
                    }
                    className="w-full rounded-lg border border-[#22334F] bg-[#090E18] px-2.5 py-2 text-xs text-slate-100 focus:border-amber-500 focus:outline-none focus:ring-1 focus:ring-amber-500"
                  >
                    {(Object.keys(FRAMING_LABELS) as ShotFraming[]).map((k) => (
                      <option key={k} value={k}>
                        {FRAMING_LABELS[k]}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="scene-transition" className="block text-xs font-medium text-slate-300 mb-1.5">
                    Transição
                  </label>
                  <select
                    id="scene-transition"
                    value={selectedScene.transition}
                    onChange={(e) =>
                      onUpdateScene(project.id, selectedScene.id, {
                        transition: e.target.value as SceneTransition,
                      })
                    }
                    className="w-full rounded-lg border border-[#22334F] bg-[#090E18] px-2.5 py-2 text-xs text-slate-100 focus:border-amber-500 focus:outline-none focus:ring-1 focus:ring-amber-500"
                  >
                    {(Object.keys(TRANSITION_LABELS) as SceneTransition[]).map((k) => (
                      <option key={k} value={k}>
                        {TRANSITION_LABELS[k]}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Opção LipSync */}
              <label className="flex items-center justify-between gap-3 rounded-lg border border-[#1E2E47] bg-[#0B121F] px-3.5 py-2.5 cursor-pointer">
                <div>
                  <div className="text-xs font-medium text-slate-200">
                    Sincronização labial opcional (lipSyncProvider)
                  </div>
                  <div className="text-[11px] text-slate-500">
                    Alinha os lábios ao áudio clonado quando gerar cena completa.
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={selectedScene.assets.lipSyncEnabled}
                  onChange={(e) =>
                    onUpdateScene(project.id, selectedScene.id, {
                      assets: { ...selectedScene.assets, lipSyncEnabled: e.target.checked },
                    })
                  }
                  className="h-4 w-4 accent-amber-500 rounded"
                />
              </label>

              {/* Status individual e prévia de áudio da cena */}
              <div className="space-y-2.5 rounded-lg border border-[#1E2E47] bg-[#090E18] p-3.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-400">Áudio da fala</span>
                  <StatusLabel status={selectedScene.assets.audioStatus} compact />
                </div>
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-400">Clipe de vídeo</span>
                  <StatusLabel status={selectedScene.assets.videoStatus} compact />
                </div>
                {selectedScene.assets.overallStatus === 'gerando' && (
                  <div className="pt-1">
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#1C2A42]">
                      <div
                        className="h-full bg-amber-500 transition-all duration-200"
                        style={{ width: `${selectedScene.assets.progress}%` }}
                      />
                    </div>
                  </div>
                )}
                {selectedScene.assets.lastError && (
                  <p className="text-[11px] text-rose-400 pt-1">{selectedScene.assets.lastError}</p>
                )}
                {sceneAudioUrl && (
                  <div className="pt-2">
                    <audio controls src={sceneAudioUrl} className="w-full h-8" preload="metadata" />
                  </div>
                )}
              </div>

              {/* Ações de geração individuais */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <button
                  type="button"
                  disabled={selectedScene.assets.audioStatus === 'gerando'}
                  onClick={() => onRenderScene(project.id, selectedScene.id, 'audio')}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#243757] bg-[#121D31] px-3 py-2 text-xs font-medium text-slate-200 hover:border-blue-500 hover:text-white disabled:opacity-45 transition-colors whitespace-nowrap"
                >
                  <Mic className="h-3.5 w-3.5 text-blue-400" />
                  <span>Gerar áudio</span>
                </button>

                <button
                  type="button"
                  disabled={selectedScene.assets.videoStatus === 'gerando'}
                  onClick={() => onRenderScene(project.id, selectedScene.id, 'video')}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#243757] bg-[#121D31] px-3 py-2 text-xs font-medium text-slate-200 hover:border-blue-500 hover:text-white disabled:opacity-45 transition-colors whitespace-nowrap"
                >
                  <Film className="h-3.5 w-3.5 text-blue-400" />
                  <span>Gerar vídeo</span>
                </button>

                <button
                  type="button"
                  disabled={selectedScene.assets.overallStatus === 'gerando'}
                  onClick={() => onRenderScene(project.id, selectedScene.id, 'completa')}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-amber-500 px-3 py-2 text-xs font-semibold text-[#090E18] hover:bg-amber-400 disabled:opacity-45 transition-colors whitespace-nowrap"
                >
                  <Layers className="h-3.5 w-3.5" />
                  <span>Cena completa</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-col items-center justify-center rounded-xl border border-[#1F2E47] bg-[#0F1726] p-10 text-center">
              <p className="text-sm text-slate-400">
                Selecione uma cena na timeline ou crie uma nova tomada.
              </p>
            </div>
          )}
        </div>
      </div>

      {/* Tabela / lista compacta de todas as cenas para reordenação e gestão em projetos longos */}
      <div className="rounded-xl border border-[#1F2E47] bg-[#0F1726] overflow-hidden">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-[#1A273D]">
          <h3 className="text-sm font-semibold text-slate-100">Roteiro completo por tomadas</h3>
          <span className="text-xs text-slate-400 tabular-nums">
            {orderedScenes.length} {orderedScenes.length === 1 ? 'tomada' : 'tomadas'}
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-[#1A273D] text-slate-500">
                <th className="py-2.5 pl-5 pr-3 font-medium w-16">#</th>
                <th className="py-2.5 px-3 font-medium">Cena</th>
                <th className="py-2.5 px-3 font-medium hidden md:table-cell">Fala / Narração</th>
                <th className="py-2.5 px-3 font-medium text-right w-20">Tempo</th>
                <th className="py-2.5 px-3 font-medium w-28">Status</th>
                <th className="py-2.5 pl-3 pr-5 font-medium text-right w-36">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#172338]">
              {orderedScenes.map((scene, idx) => {
                const isSelected = scene.id === selectedSceneId;
                return (
                  <tr
                    key={scene.id}
                    onClick={() => setSelectedSceneId(scene.id)}
                    className={`cursor-pointer transition-colors ${
                      isSelected ? 'bg-[#16233A]/80' : 'hover:bg-[#131E32]'
                    }`}
                  >
                    <td className="py-3 pl-5 pr-3 font-mono text-slate-400 tabular-nums">
                      {String(idx + 1).padStart(2, '0')}
                    </td>
                    <td className="py-3 px-3">
                      <div className="font-medium text-slate-100">{scene.title}</div>
                      <div className="text-[11px] text-slate-500">
                        {FRAMING_LABELS[scene.framing]} · {TRANSITION_LABELS[scene.transition]}
                      </div>
                    </td>
                    <td className="py-3 px-3 text-slate-400 max-w-md hidden md:table-cell">
                      <p className="truncate">{scene.dialogue || '—'}</p>
                    </td>
                    <td className="py-3 px-3 text-right font-mono text-slate-200 tabular-nums">
                      {scene.durationSec}s
                    </td>
                    <td className="py-3 px-3">
                      <StatusLabel status={scene.assets.overallStatus} compact />
                    </td>
                    <td
                      className="py-3 pl-3 pr-5 text-right whitespace-nowrap"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="inline-flex items-center gap-0.5">
                        <button
                          type="button"
                          onClick={() => moveSceneByOffset(scene.id, -1)}
                          disabled={idx === 0}
                          aria-label={`Subir ${scene.title}`}
                          className="p-1.5 text-slate-400 hover:text-white disabled:opacity-25 rounded"
                        >
                          <ArrowUp className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => moveSceneByOffset(scene.id, 1)}
                          disabled={idx === orderedScenes.length - 1}
                          aria-label={`Descer ${scene.title}`}
                          className="p-1.5 text-slate-400 hover:text-white disabled:opacity-25 rounded"
                        >
                          <ArrowDown className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDuplicateScene(project.id, scene.id)}
                          aria-label={`Duplicar ${scene.title}`}
                          className="p-1.5 text-slate-400 hover:text-white rounded"
                        >
                          <Copy className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteScene(project.id, scene.id)}
                          aria-label={`Excluir ${scene.title}`}
                          className="p-1.5 text-slate-400 hover:text-rose-400 rounded"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
