import { AlertTriangle, ListChecks, Play, RotateCw, Trash2, XCircle } from 'lucide-react';
import { ADAPTER_CATALOG } from '../../services/providers';
import type { RenderJob, StudioDatabaseState, VideoProject } from '../../types/studio';
import { StatusLabel } from '../common/StatusLabel';

interface RenderQueuePanelProps {
  jobs: RenderJob[];
  activeProject: VideoProject | null;
  simulateFailureMode: boolean;
  providerSettings: StudioDatabaseState['providerSettings'];
  onSetSimulateFailureMode: (enabled: boolean) => void;
  onSetProviderAdapter: (
    kind: keyof StudioDatabaseState['providerSettings'],
    value: string
  ) => void;
  onCancelJob: (jobId: string) => void;
  onRetryJob: (job: RenderJob) => void;
  onClearFinished: () => void;
  onRenderAllProject: (projectId: string) => void;
}

const TARGET_LABELS: Record<RenderJob['target'], string> = {
  audio: 'Apenas áudio',
  video: 'Apenas vídeo',
  completa: 'Cena completa',
};

export function RenderQueuePanel({
  jobs,
  activeProject,
  simulateFailureMode,
  providerSettings,
  onSetSimulateFailureMode,
  onSetProviderAdapter,
  onCancelJob,
  onRetryJob,
  onClearFinished,
  onRenderAllProject,
}: RenderQueuePanelProps) {
  const runningCount = jobs.filter((j) => j.status === 'gerando').length;
  const failedCount = jobs.filter((j) => j.status === 'erro').length;
  const doneCount = jobs.filter((j) => j.status === 'pronto').length;

  return (
    <div className="mx-auto max-w-[1280px] space-y-8">
      <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between border-b border-[#1A273D] pb-5">
        <div>
          <h2 className="font-display text-2xl font-semibold tracking-tight text-slate-100">
            Fila de renderização e provedores
          </h2>
          <p className="mt-1 text-sm text-slate-400">
            Acompanhe o progresso por cena, cancele jobs ativos ou tente novamente em caso de falha.
            Os adapters abaixo usam mocks locais prontos para conectar APIs reais.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {activeProject && (
            <button
              type="button"
              onClick={() => onRenderAllProject(activeProject.id)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-500 transition-colors whitespace-nowrap"
            >
              <Play className="h-3.5 w-3.5" />
              <span>Enfileirar projeto ativo</span>
            </button>
          )}
          <button
            type="button"
            onClick={onClearFinished}
            disabled={jobs.every((j) => j.status === 'gerando')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#243757] px-3.5 py-2 text-xs font-medium text-slate-300 hover:bg-[#16233A] disabled:opacity-40 transition-colors whitespace-nowrap"
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span>Limpar concluídos</span>
          </button>
        </div>
      </div>

      {/* Resumo e chave de teste de falha */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between rounded-xl border border-[#1F2E47] bg-[#0F1726] p-4">
        <div className="flex items-center gap-6 text-xs tabular-nums">
          <div>
            <span className="text-slate-500">Em execução</span>
            <div className="font-display text-lg font-semibold text-amber-400">{runningCount}</div>
          </div>
          <div className="h-7 w-px bg-[#1F2E47]" aria-hidden="true" />
          <div>
            <span className="text-slate-500">Concluídos</span>
            <div className="font-display text-lg font-semibold text-blue-400">{doneCount}</div>
          </div>
          <div className="h-7 w-px bg-[#1F2E47]" aria-hidden="true" />
          <div>
            <span className="text-slate-500">Com erro</span>
            <div className="font-display text-lg font-semibold text-rose-400">{failedCount}</div>
          </div>
        </div>

        <label className="flex items-center gap-2.5 text-xs text-slate-300 cursor-pointer">
          <input
            type="checkbox"
            checked={simulateFailureMode}
            onChange={(e) => onSetSimulateFailureMode(e.target.checked)}
            className="h-4 w-4 accent-amber-500 rounded"
          />
          <span className="inline-flex items-center gap-1.5">
            <AlertTriangle className="h-3.5 w-3.5 text-amber-400" />
            <span>Simular falha nos mocks (testar retry)</span>
          </span>
        </label>
      </div>

      {/* Lista de jobs */}
      <section className="rounded-xl border border-[#1F2E47] bg-[#0F1726] overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[#1A273D] flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-100">Processamento recente</h3>
          <span className="text-xs text-slate-500 tabular-nums">{jobs.length} registros</span>
        </div>

        {jobs.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-14 px-6 text-center">
            <ListChecks className="h-7 w-7 text-slate-500 mb-2.5" strokeWidth={1.6} />
            <p className="text-sm font-medium text-slate-200">A fila está vazia</p>
            <p className="mt-1 text-xs text-slate-400 max-w-sm">
              Acione “Gerar áudio”, “Gerar vídeo” ou “Cena completa” no Estúdio para acompanhar o
              processamento aqui.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-[#172338]">
            {jobs.map((job) => (
              <div key={job.id} className="p-4 sm:px-5 space-y-2.5">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-sm">
                      <span className="font-mono text-xs text-slate-500 tabular-nums">
                        #{String(job.sceneOrder + 1).padStart(2, '0')}
                      </span>
                      <span className="font-semibold text-slate-100 truncate">
                        {job.sceneTitle}
                      </span>
                      <span className="text-xs text-slate-500">· {TARGET_LABELS[job.target]}</span>
                    </div>
                    <div className="mt-0.5 text-xs text-slate-400 truncate">
                      {job.projectTitle} · {job.providerName}
                    </div>
                  </div>

                  <div className="flex items-center gap-3 shrink-0">
                    <StatusLabel status={job.status} />
                    <span className="font-mono text-xs text-slate-300 tabular-nums w-10 text-right">
                      {job.progress}%
                    </span>
                    {job.status === 'gerando' && (
                      <button
                        type="button"
                        onClick={() => onCancelJob(job.id)}
                        className="inline-flex items-center gap-1 rounded-md border border-[#2B3F60] px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:border-rose-500/60 hover:text-rose-300 transition-colors"
                      >
                        <XCircle className="h-3.5 w-3.5" />
                        <span>Cancelar</span>
                      </button>
                    )}
                    {job.status === 'erro' && (
                      <button
                        type="button"
                        onClick={() => onRetryJob(job)}
                        className="inline-flex items-center gap-1 rounded-md bg-amber-500 px-2.5 py-1 text-[11px] font-semibold text-[#090E18] hover:bg-amber-400 transition-colors"
                      >
                        <RotateCw className="h-3 w-3" />
                        <span>Tentar novamente</span>
                      </button>
                    )}
                  </div>
                </div>

                <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#192740]">
                  <div
                    className={`h-full transition-all duration-200 ${
                      job.status === 'erro'
                        ? 'bg-rose-500'
                        : job.status === 'pronto'
                          ? 'bg-blue-500'
                          : 'bg-amber-500'
                    }`}
                    style={{ width: `${job.progress}%` }}
                  />
                </div>

                <div className="text-xs text-slate-400">
                  {job.error ? (
                    <span className="text-rose-400">{job.error}</span>
                  ) : (
                    <span>{job.stageLabel}</span>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Arquitetura plugável de provedores */}
      <section className="space-y-4">
        <div>
          <h3 className="font-display text-lg font-semibold text-slate-100">
            Arquitetura de provedores (padrão Adapter)
          </h3>
          <p className="mt-1 text-xs text-slate-400">
            Localizada em <span className="font-mono text-slate-300">src/services/providers/</span>.
            Troque os mocks por rotas de servidor mantendo exatamente o mesmo contrato TypeScript.
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          {(
            [
              {
                title: 'ttsProvider',
                subtitle: 'Clonagem de voz e síntese',
                key: 'ttsAdapter' as const,
                items: ADAPTER_CATALOG.tts,
              },
              {
                title: 'videoProvider',
                subtitle: 'Image-to-Video / Ref-to-Video',
                key: 'videoAdapter' as const,
                items: ADAPTER_CATALOG.video,
              },
              {
                title: 'lipSyncProvider',
                subtitle: 'Sincronização labial opcional',
                key: 'lipSyncAdapter' as const,
                items: ADAPTER_CATALOG.lipSync,
              },
            ] as const
          ).map((group) => (
            <div
              key={group.title}
              className="rounded-xl border border-[#1F2E47] bg-[#0F1726] p-5 space-y-4"
            >
              <div>
                <h4 className="font-mono text-sm font-semibold text-amber-400">{group.title}</h4>
                <p className="text-xs text-slate-400 mt-0.5">{group.subtitle}</p>
              </div>

              <div className="space-y-2">
                {group.items.map((adapter) => {
                  const selected = providerSettings[group.key] === adapter.id;
                  return (
                    <button
                      key={adapter.id}
                      type="button"
                      onClick={() => onSetProviderAdapter(group.key, adapter.id)}
                      className={`w-full rounded-lg border px-3 py-2.5 text-left transition-colors ${
                        selected
                          ? 'border-blue-500 bg-blue-500/10'
                          : 'border-[#1E2E47] bg-[#090E18] hover:border-[#2E466E]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-medium text-slate-100 truncate">{adapter.label}</span>
                        <span
                          className={`text-[10px] shrink-0 ${
                            selected ? 'text-amber-400' : 'text-slate-500'
                          }`}
                        >
                          {selected ? 'Selecionado' : adapter.status}
                        </span>
                      </div>
                      <div className="mt-1 font-mono text-[11px] text-slate-500 truncate">
                        {adapter.endpointHint}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
