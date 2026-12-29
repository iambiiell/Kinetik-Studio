import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Database,
  Download,
  FileCode2,
  FileText,
  Music2,
  Play,
  Subtitles,
  Upload,
} from 'lucide-react';
import { computeProjectDuration, formatDurationReadable } from '../../data/demoData';
import {
  buildExportManifest,
  buildFfmpegCommand,
  buildSrtContent,
  downloadTextFile,
} from '../../services/exporter/exporter';
import { POSTGRES_SCHEMA_SQL } from '../../services/storage/storageAdapter';
import type {
  ExportSettings,
  FrameRate,
  QualityPreset,
  ResolutionPreset,
  VideoProject,
} from '../../types/studio';
import { QUALITY_PRESETS } from '../../types/studio';
import { UnifiedPlayer } from '../studio/UnifiedPlayer';

interface ExportPanelProps {
  project: VideoProject;
  onUpdateExportSettings: (projectId: string, patch: Partial<ExportSettings>) => void;
  onNotify: (message: string, tone?: 'info' | 'success' | 'error') => void;
}

const RESOLUTIONS_BY_FORMAT: Record<VideoProject['format'], ResolutionPreset[]> = {
  '16:9': ['1920x1080', '1280x720', '3840x2160'],
  '9:16': ['1080x1920', '720x1280'],
  '1:1': ['1080x1080', '1280x720'],
};

const FPS_OPTIONS: FrameRate[] = [24, 30, 60];

export function ExportPanel({
  project,
  onUpdateExportSettings,
  onNotify,
}: ExportPanelProps) {
  const orderedScenes = useMemo(
    () => [...project.scenes].sort((a, b) => a.order - b.order),
    [project.scenes]
  );
  const [selectedSceneId, setSelectedSceneId] = useState<string | null>(
    orderedScenes[0]?.id ?? null
  );
  const [activeTab, setActiveTab] = useState<'ffmpeg' | 'srt' | 'postgres'>('ffmpeg');
  const [copied, setCopied] = useState(false);
  const [exportProgress, setExportProgress] = useState<number | null>(null);
  const [exportDone, setExportDone] = useState(false);

  useEffect(() => {
    if (!orderedScenes.some((s) => s.id === selectedSceneId)) {
      setSelectedSceneId(orderedScenes[0]?.id ?? null);
    }
  }, [orderedScenes, selectedSceneId]);

  const settings = project.exportSettings;
  const totalDuration = useMemo(() => computeProjectDuration(orderedScenes), [orderedScenes]);
  const estimatedMb = useMemo(() => {
    // Estimativa aproximada: (Mbps * segundos) / 8 + áudio AAC ~192kbps
    return Math.max(0.5, (settings.bitrateMbps * totalDuration) / 8 + (0.192 * totalDuration) / 8);
  }, [settings.bitrateMbps, totalDuration]);

  const srtContent = useMemo(
    () => settings.customSrtContent || buildSrtContent(project),
    [project, settings.customSrtContent]
  );
  const ffmpegScript = useMemo(() => buildFfmpegCommand(project), [project]);

  const codePreview =
    activeTab === 'ffmpeg' ? ffmpegScript : activeTab === 'srt' ? srtContent : POSTGRES_SCHEMA_SQL;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(codePreview);
      setCopied(true);
      onNotify('Conteúdo copiado para a área de transferência.', 'success');
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      onNotify('Não foi possível copiar automaticamente.', 'error');
    }
  };

  const handleMusicUpload = (file: File | undefined) => {
    if (!file) return;
    const url = URL.createObjectURL(file);
    onUpdateExportSettings(project.id, {
      soundtrack: {
        ...settings.soundtrack,
        enabled: true,
        fileName: file.name,
        audioUrl: url,
      },
    });
    onNotify(`Trilha sonora "${file.name}" anexada.`, 'success');
  };

  const handleSrtUpload = (file: File | undefined) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const content = typeof reader.result === 'string' ? reader.result : '';
      onUpdateExportSettings(project.id, {
        includeSubtitles: true,
        customSrtFileName: file.name,
        customSrtContent: content,
      });
      onNotify(`Legenda "${file.name}" carregada.`, 'success');
    };
    reader.readAsText(file, 'utf-8');
  };

  const handleSimulateExport = () => {
    setExportDone(false);
    setExportProgress(5);
    const steps = [22, 48, 74, 92, 100];
    steps.forEach((pct, i) => {
      window.setTimeout(() => {
        setExportProgress(pct);
        if (pct === 100) {
          setExportDone(true);
          onNotify('Pacote de exportação MP4/FFmpeg pronto para download.', 'success');
        }
      }, (i + 1) * 420);
    });
  };

  const slug =
    project.title
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_|_$/g, '') || 'kinetik_projeto';

  return (
    <div className="mx-auto max-w-[1320px] space-y-8">
      <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between border-b border-[#1A273D] pb-5">
        <div>
          <h2 className="font-display text-2xl font-semibold tracking-tight text-slate-100">
            Exportação final em MP4
          </h2>
          <p className="mt-1 text-sm text-slate-400">
            Configure resolução, taxa de quadros, mixagem de trilha e legendas. O script FFmpeg
            concatena todas as cenas normalizadas em H.264/AAC com <span className="font-mono text-slate-300">+faststart</span>.
          </p>
        </div>

        <div className="flex items-center gap-6 text-xs tabular-nums shrink-0">
          <div>
            <div className="text-slate-500">Duração total</div>
            <div className="font-display text-lg font-semibold text-slate-100">
              {formatDurationReadable(totalDuration)}
            </div>
          </div>
          <div className="h-7 w-px bg-[#1F2E47]" aria-hidden="true" />
          <div>
            <div className="text-slate-500">Tamanho estimado</div>
            <div className="font-display text-lg font-semibold text-amber-400">
              {estimatedMb.toFixed(1)} MB
            </div>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Coluna de configurações */}
        <div className="xl:col-span-5 space-y-5">
          <div className="rounded-xl border border-[#1F2E47] bg-[#0F1726] p-5 space-y-5">
            <h3 className="text-sm font-semibold text-slate-100">Parâmetros de codificação</h3>

            <div className="grid grid-cols-2 gap-3.5">
              <div>
                <label htmlFor="exp-res" className="block text-xs font-medium text-slate-300 mb-1.5">
                  Resolução ({project.format})
                </label>
                <select
                  id="exp-res"
                  value={settings.resolution}
                  onChange={(e) =>
                    onUpdateExportSettings(project.id, {
                      resolution: e.target.value as ResolutionPreset,
                    })
                  }
                  className="w-full rounded-lg border border-[#22334F] bg-[#090E18] px-3 py-2 font-mono text-xs text-slate-100 focus:border-amber-500 focus:outline-none focus:ring-1 focus:ring-amber-500"
                >
                  {RESOLUTIONS_BY_FORMAT[project.format].map((res) => (
                    <option key={res} value={res}>
                      {res}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <span className="block text-xs font-medium text-slate-300 mb-1.5">FPS</span>
                <div className="grid grid-cols-3 gap-1 rounded-lg bg-[#090E18] p-1 border border-[#22334F]">
                  {FPS_OPTIONS.map((fps) => (
                    <button
                      key={fps}
                      type="button"
                      onClick={() => onUpdateExportSettings(project.id, { fps })}
                      className={`rounded-md py-1.5 font-mono text-xs font-medium transition-colors tabular-nums ${
                        settings.fps === fps
                          ? 'bg-[#1D2D4A] text-amber-400'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {fps}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div>
              <label htmlFor="exp-quality" className="block text-xs font-medium text-slate-300 mb-1.5">
                Qualidade e bitrate
              </label>
              <select
                id="exp-quality"
                value={settings.quality}
                onChange={(e) => {
                  const q = e.target.value as QualityPreset;
                  onUpdateExportSettings(project.id, {
                    quality: q,
                    bitrateMbps: QUALITY_PRESETS[q].defaultBitrateMbps,
                  });
                }}
                className="w-full rounded-lg border border-[#22334F] bg-[#090E18] px-3 py-2 text-xs text-slate-100 focus:border-amber-500 focus:outline-none focus:ring-1 focus:ring-amber-500"
              >
                {(Object.keys(QUALITY_PRESETS) as QualityPreset[]).map((q) => (
                  <option key={q} value={q}>
                    {QUALITY_PRESETS[q].label} — CRF {QUALITY_PRESETS[q].crf}
                  </option>
                ))}
              </select>
              <p className="mt-1.5 text-[11px] text-slate-500">
                {QUALITY_PRESETS[settings.quality].description}
              </p>
            </div>

            <div>
              <div className="flex items-center justify-between text-xs mb-1.5">
                <span className="font-medium text-slate-300">Bitrate alvo (vídeo)</span>
                <span className="font-mono text-amber-400 tabular-nums">
                  {settings.bitrateMbps} Mbps
                </span>
              </div>
              <input
                type="range"
                min={3}
                max={35}
                step={1}
                value={settings.bitrateMbps}
                onChange={(e) =>
                  onUpdateExportSettings(project.id, { bitrateMbps: Number(e.target.value) })
                }
                className="w-full accent-amber-500"
              />
            </div>

            <label className="flex items-center justify-between text-xs text-slate-300 pt-1 cursor-pointer">
              <span>Otimizar para web (-movflags +faststart)</span>
              <input
                type="checkbox"
                checked={settings.fastStart}
                onChange={(e) =>
                  onUpdateExportSettings(project.id, { fastStart: e.target.checked })
                }
                className="h-4 w-4 accent-amber-500 rounded"
              />
            </label>
          </div>

          {/* Trilha sonora de fundo */}
          <div className="rounded-xl border border-[#1F2E47] bg-[#0F1726] p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-100 flex items-center gap-2">
                <Music2 className="h-4 w-4 text-blue-400" />
                <span>Mixagem de trilha sonora</span>
              </h3>
              <input
                type="checkbox"
                aria-label="Ativar trilha sonora de fundo"
                checked={settings.soundtrack.enabled}
                onChange={(e) =>
                  onUpdateExportSettings(project.id, {
                    soundtrack: { ...settings.soundtrack, enabled: e.target.checked },
                  })
                }
                className="h-4 w-4 accent-amber-500 rounded"
              />
            </div>

            <div className={settings.soundtrack.enabled ? 'space-y-3' : 'space-y-3 opacity-50'}>
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-mono text-slate-300 truncate">
                  {settings.soundtrack.fileName || 'Nenhuma trilha anexada'}
                </span>
                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#243757] px-2.5 py-1.5 text-[11px] font-medium text-slate-200 hover:border-amber-500/70 transition-colors whitespace-nowrap shrink-0">
                  <Upload className="h-3 w-3" />
                  <span>Anexar áudio</span>
                  <input
                    type="file"
                    accept="audio/*,.wav,.mp3"
                    className="sr-only"
                    onChange={(e) => {
                      handleMusicUpload(e.target.files?.[0]);
                      e.target.value = '';
                    }}
                  />
                </label>
              </div>

              <div>
                <div className="flex items-center justify-between text-xs mb-1">
                  <span className="text-slate-400">Volume da trilha</span>
                  <span className="font-mono text-slate-200 tabular-nums">
                    {settings.soundtrack.volume}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={settings.soundtrack.volume}
                  onChange={(e) =>
                    onUpdateExportSettings(project.id, {
                      soundtrack: {
                        ...settings.soundtrack,
                        volume: Number(e.target.value),
                      },
                    })
                  }
                  className="w-full accent-blue-500"
                />
              </div>

              <label className="flex items-center justify-between text-xs text-slate-300 cursor-pointer">
                <span>Ducking automático sob a voz (sidechain)</span>
                <input
                  type="checkbox"
                  checked={settings.soundtrack.duckingUnderVoice}
                  onChange={(e) =>
                    onUpdateExportSettings(project.id, {
                      soundtrack: {
                        ...settings.soundtrack,
                        duckingUnderVoice: e.target.checked,
                      },
                    })
                  }
                  className="h-4 w-4 accent-blue-500 rounded"
                />
              </label>
            </div>
          </div>

          {/* Legenda .srt */}
          <div className="rounded-xl border border-[#1F2E47] bg-[#0F1726] p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-100 flex items-center gap-2">
                <Subtitles className="h-4 w-4 text-amber-400" />
                <span>Legendas (.srt)</span>
              </h3>
              <input
                type="checkbox"
                aria-label="Incluir legendas SRT"
                checked={settings.includeSubtitles}
                onChange={(e) =>
                  onUpdateExportSettings(project.id, { includeSubtitles: e.target.checked })
                }
                className="h-4 w-4 accent-amber-500 rounded"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  onUpdateExportSettings(project.id, { subtitleMode: 'sidecar_srt' })
                }
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                  settings.subtitleMode === 'sidecar_srt'
                    ? 'bg-[#1D2D4A] text-amber-400'
                    : 'bg-[#090E18] text-slate-400 hover:text-slate-200'
                }`}
              >
                Arquivo separado (.srt)
              </button>
              <button
                type="button"
                onClick={() => onUpdateExportSettings(project.id, { subtitleMode: 'burn_in' })}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                  settings.subtitleMode === 'burn_in'
                    ? 'bg-[#1D2D4A] text-amber-400'
                    : 'bg-[#090E18] text-slate-400 hover:text-slate-200'
                }`}
              >
                Embutir no vídeo
              </button>
            </div>

            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="text-slate-400 truncate">
                {settings.customSrtFileName
                  ? `Arquivo anexado: ${settings.customSrtFileName}`
                  : 'Gerada automaticamente das falas das cenas'}
              </span>
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#243757] px-2.5 py-1.5 text-[11px] font-medium text-slate-200 hover:border-amber-500/70 transition-colors whitespace-nowrap shrink-0">
                <Upload className="h-3 w-3" />
                <span>Anexar .srt</span>
                <input
                  type="file"
                  accept=".srt,text/plain"
                  className="sr-only"
                  onChange={(e) => {
                    handleSrtUpload(e.target.files?.[0]);
                    e.target.value = '';
                  }}
                />
              </label>
            </div>
          </div>

          {/* Botões de ação final */}
          <div className="rounded-xl border border-[#1F2E47] bg-[#0F1726] p-5 space-y-3">
            <button
              type="button"
              onClick={handleSimulateExport}
              disabled={orderedScenes.length === 0 || (exportProgress !== null && exportProgress < 100)}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-amber-500 px-4 py-2.5 text-xs font-semibold text-[#090E18] hover:bg-amber-400 disabled:opacity-50 transition-colors"
            >
              <Play className="h-4 w-4" />
              <span>Preparar exportação MP4</span>
            </button>

            {exportProgress !== null && (
              <div className="space-y-1.5 pt-1">
                <div className="flex items-center justify-between text-xs tabular-nums">
                  <span className={exportDone ? 'text-blue-400 font-medium' : 'text-slate-300'}>
                    {exportDone
                      ? 'Pipeline concluído — pronto para renderizar com FFmpeg'
                      : 'Normalizando cenas e gerando manifesto...'}
                  </span>
                  <span className="font-mono text-slate-300">{exportProgress}%</span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#1B2942]">
                  <div
                    className={`h-full transition-all duration-300 ${
                      exportDone ? 'bg-blue-500' : 'bg-amber-500'
                    }`}
                    style={{ width: `${exportProgress}%` }}
                  />
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1">
              <button
                type="button"
                onClick={() => downloadTextFile(`${slug}_export.sh`, ffmpegScript, 'text/x-shellscript')}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#243757] bg-[#0B121F] px-3 py-2 text-[11px] font-medium text-slate-200 hover:border-blue-500 transition-colors whitespace-nowrap"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Script .sh</span>
              </button>
              <button
                type="button"
                onClick={() => downloadTextFile(`${slug}.srt`, srtContent, 'text/plain;charset=utf-8')}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#243757] bg-[#0B121F] px-3 py-2 text-[11px] font-medium text-slate-200 hover:border-blue-500 transition-colors whitespace-nowrap"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Legenda .srt</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  downloadTextFile(
                    `${slug}_manifest.json`,
                    JSON.stringify(buildExportManifest(project), null, 2),
                    'application/json'
                  )
                }
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#243757] bg-[#0B121F] px-3 py-2 text-[11px] font-medium text-slate-200 hover:border-blue-500 transition-colors whitespace-nowrap"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Manifesto JSON</span>
              </button>
            </div>
          </div>
        </div>

        {/* Coluna direita: Player simulado + Visualizador de Script FFmpeg / SRT / SQL */}
        <div className="xl:col-span-7 space-y-5">
          <UnifiedPlayer
            project={project}
            scenes={orderedScenes}
            selectedSceneId={selectedSceneId}
            onSelectScene={setSelectedSceneId}
            showSubtitlesDefault={settings.includeSubtitles}
            compact
          />

          <div className="rounded-xl border border-[#1F2E47] bg-[#0F1726] overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-[#1A273D]">
              <div className="flex items-center gap-1" role="tablist">
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'ffmpeg'}
                  onClick={() => setActiveTab('ffmpeg')}
                  className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                    activeTab === 'ffmpeg'
                      ? 'bg-[#1D2D4A] text-amber-400'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <FileCode2 className="h-3.5 w-3.5" />
                  <span>FFmpeg (.sh)</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'srt'}
                  onClick={() => setActiveTab('srt')}
                  className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                    activeTab === 'srt'
                      ? 'bg-[#1D2D4A] text-amber-400'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <FileText className="h-3.5 w-3.5" />
                  <span>Legenda (.srt)</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'postgres'}
                  onClick={() => setActiveTab('postgres')}
                  className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                    activeTab === 'postgres'
                      ? 'bg-[#1D2D4A] text-amber-400'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Database className="h-3.5 w-3.5" />
                  <span>Schema PostgreSQL</span>
                </button>
              </div>

              <button
                type="button"
                onClick={handleCopy}
                className="inline-flex items-center gap-1.5 rounded-md border border-[#243757] px-2.5 py-1.5 text-[11px] font-medium text-slate-200 hover:border-amber-500/70 transition-colors whitespace-nowrap"
              >
                {copied ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-amber-400" />
                    <span>Copiado</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    <span>Copiar</span>
                  </>
                )}
              </button>
            </div>

            <pre className="max-h-[380px] overflow-auto bg-[#070C15] p-4 font-mono text-[11.5px] leading-relaxed text-slate-300">
              <code>{codePreview}</code>
            </pre>
          </div>
        </div>
      </div>
    </div>
  );
}
