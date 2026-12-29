import { useMemo, useState } from 'react';
import { ArrowRight, Copy, FolderPlus, Search, Trash2 } from 'lucide-react';
import {
  computeProjectDuration,
  formatDurationReadable,
  formatTimecode,
} from '../../data/demoData';
import type { VideoFormat, VideoProject } from '../../types/studio';
import { FORMAT_META } from '../../types/studio';
import { SafeImage } from '../common/SafeImage';

interface ProjectsDashboardProps {
  projects: VideoProject[];
  activeProjectId: string | null;
  onOpenProject: (projectId: string) => void;
  onDuplicateProject: (projectId: string) => void;
  onDeleteProject: (projectId: string) => void;
  onOpenCreateModal: () => void;
}

type FormatFilter = 'todos' | VideoFormat;

const FILTER_TABS: { id: FormatFilter; label: string }[] = [
  { id: 'todos', label: 'Todos' },
  { id: '16:9', label: 'Horizontal 16:9' },
  { id: '9:16', label: 'Vertical 9:16' },
  { id: '1:1', label: 'Quadrado 1:1' },
];

export function ProjectsDashboard({
  projects,
  activeProjectId,
  onOpenProject,
  onDuplicateProject,
  onDeleteProject,
  onOpenCreateModal,
}: ProjectsDashboardProps) {
  const [search, setSearch] = useState('');
  const [formatFilter, setFormatFilter] = useState<FormatFilter>('todos');
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return projects.filter((p) => {
      if (formatFilter !== 'todos' && p.format !== formatFilter) return false;
      if (!q) return true;
      return (
        p.title.toLowerCase().includes(q) ||
        p.synopsis.toLowerCase().includes(q)
      );
    });
  }, [projects, search, formatFilter]);

  const totalScenesAll = useMemo(
    () => projects.reduce((acc, p) => acc + p.scenes.length, 0),
    [projects]
  );
  const totalDurationAll = useMemo(
    () => projects.reduce((acc, p) => acc + computeProjectDuration(p.scenes), 0),
    [projects]
  );

  return (
    <div className="mx-auto max-w-[1280px] space-y-8">
      {/* Cabeçalho de seção com métricas limpas e sem pills */}
      <div className="flex flex-col gap-6 md:flex-row md:items-end md:justify-between border-b border-[#1A273D] pb-6">
        <div className="max-w-2xl">
          <h2 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight text-slate-100">
            Seus projetos de vídeo
          </h2>
          <p className="mt-2 text-sm text-slate-400 leading-relaxed">
            Cada projeto encadeia cenas de 5s a 15s sem limite fixo de duração total — produza
            cortes curtos verticais ou documentários de mais de uma hora com os mesmos personagens e
            vozes clonadas.
          </p>
        </div>

        <div className="flex items-center gap-6 text-xs text-slate-400 tabular-nums shrink-0">
          <div>
            <div className="text-slate-500">Projetos</div>
            <div className="mt-0.5 font-display text-xl font-semibold text-slate-100">
              {projects.length}
            </div>
          </div>
          <div className="h-8 w-px bg-[#1F2E47]" aria-hidden="true" />
          <div>
            <div className="text-slate-500">Cenas totais</div>
            <div className="mt-0.5 font-display text-xl font-semibold text-slate-100">
              {totalScenesAll}
            </div>
          </div>
          <div className="h-8 w-px bg-[#1F2E47]" aria-hidden="true" />
          <div>
            <div className="text-slate-500">Duração acumulada</div>
            <div className="mt-0.5 font-display text-xl font-semibold text-amber-400">
              {formatTimecode(totalDurationAll)}
            </div>
          </div>
        </div>
      </div>

      {/* Barra de busca e filtro por formato */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative w-full sm:max-w-xs">
          <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-500" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar projeto..."
            className="w-full rounded-lg border border-[#1F2E47] bg-[#0F1726] pl-9 pr-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
          />
        </div>

        <div
          className="flex flex-wrap items-center gap-1 rounded-lg bg-[#0F1726] p-1 border border-[#1A273D]"
          role="tablist"
          aria-label="Filtrar por formato"
        >
          {FILTER_TABS.map((tab) => {
            const active = formatFilter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setFormatFilter(tab.id)}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-[#1D2D4A] text-amber-400'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Grade de projetos */}
      {filtered.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-xl border border-[#1F2E47] bg-[#0F1726] py-16 px-6 text-center">
          <FolderPlus className="h-8 w-8 text-blue-400/80 mb-3" strokeWidth={1.6} />
          <h3 className="font-display text-base font-semibold text-slate-100">
            {projects.length === 0 ? 'Nenhum projeto criado ainda' : 'Nenhum projeto encontrado'}
          </h3>
          <p className="mt-1.5 max-w-sm text-sm text-slate-400">
            {projects.length === 0
              ? 'Crie seu primeiro projeto escolhendo formato vertical, horizontal ou quadrado.'
              : 'Ajuste o termo de busca ou selecione outro filtro de formato.'}
          </p>
          <button
            type="button"
            onClick={onOpenCreateModal}
            className="mt-5 rounded-lg bg-amber-500 px-4 py-2 text-xs font-semibold text-[#090E18] hover:bg-amber-400 transition-colors"
          >
            Criar projeto
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6">
          {filtered.map((project) => {
            const ordered = [...project.scenes].sort((a, b) => a.order - b.order);
            const cover = ordered[0]?.assets.videoThumbnailUrl;
            const totalDuration = computeProjectDuration(ordered);
            const readyCount = ordered.filter((s) => s.assets.overallStatus === 'pronto').length;
            const isSelected = project.id === activeProjectId;
            const fmt = FORMAT_META[project.format];

            return (
              <article
                key={project.id}
                className={`group flex flex-col overflow-hidden rounded-xl border bg-[#0F1726] transition-colors ${
                  isSelected
                    ? 'border-amber-500/60'
                    : 'border-[#1F2E47] hover:border-blue-500/60'
                }`}
              >
                <button
                  type="button"
                  onClick={() => onOpenProject(project.id)}
                  className="relative aspect-video w-full overflow-hidden bg-[#090E18] text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
                >
                  <SafeImage
                    src={cover}
                    alt={`Capa do projeto ${project.title}`}
                    fallbackLabel={project.title}
                    className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                  />
                  <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#090E18]/85 via-transparent to-transparent" />
                  <div className="absolute bottom-3 left-3 right-3 flex items-center justify-between text-xs text-slate-200 tabular-nums">
                    <span className="font-mono">{formatTimecode(totalDuration)}</span>
                    <span>
                      {project.format} · {fmt.dimensions}
                    </span>
                  </div>
                </button>

                <div className="flex flex-1 flex-col p-5">
                  <div className="flex items-center gap-2 text-xs text-slate-400 tabular-nums">
                    <span>{fmt.label}</span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {ordered.length} {ordered.length === 1 ? 'cena' : 'cenas'}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {readyCount}/{ordered.length} prontas
                    </span>
                  </div>

                  <h3 className="mt-2 font-display text-lg font-semibold text-slate-100 leading-snug">
                    {project.title}
                  </h3>

                  <p className="mt-1.5 text-sm text-slate-400 line-clamp-2 flex-1">
                    {project.synopsis || 'Sem sinopse cadastrada.'}
                  </p>

                  <div className="mt-4 text-xs text-slate-500 tabular-nums">
                    Duração calculada: {formatDurationReadable(totalDuration)}
                  </div>

                  <div className="mt-5 flex items-center justify-between gap-2 pt-4 border-t border-[#1A273D]">
                    <button
                      type="button"
                      onClick={() => onOpenProject(project.id)}
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-400 hover:text-amber-300 transition-colors whitespace-nowrap"
                    >
                      <span>Abrir no estúdio</span>
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>

                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => onDuplicateProject(project.id)}
                        title="Duplicar projeto"
                        aria-label={`Duplicar ${project.title}`}
                        className="p-2 text-slate-400 hover:text-slate-100 hover:bg-[#16233A] rounded-md transition-colors"
                      >
                        <Copy className="h-3.5 w-3.5" />
                      </button>

                      {pendingDeleteId === project.id ? (
                        <div className="flex items-center gap-1 pl-1">
                          <button
                            type="button"
                            onClick={() => {
                              onDeleteProject(project.id);
                              setPendingDeleteId(null);
                            }}
                            className="rounded-md bg-rose-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-rose-500 transition-colors"
                          >
                            Confirmar
                          </button>
                          <button
                            type="button"
                            onClick={() => setPendingDeleteId(null)}
                            className="rounded-md px-2 py-1 text-[11px] text-slate-400 hover:text-white"
                          >
                            Não
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setPendingDeleteId(project.id)}
                          title="Excluir projeto"
                          aria-label={`Excluir ${project.title}`}
                          className="p-2 text-slate-400 hover:text-rose-400 hover:bg-[#16233A] rounded-md transition-colors"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
