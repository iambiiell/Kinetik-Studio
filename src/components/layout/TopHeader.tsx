import { Download, Menu, Plus } from 'lucide-react';
import type { VideoProject, WorkspaceView } from '../../types/studio';
import { FORMAT_META } from '../../types/studio';
import { computeProjectDuration, formatTimecode } from '../../data/demoData';

interface TopHeaderProps {
  activeView: WorkspaceView;
  activeProject: VideoProject | null;
  onOpenMobileMenu: () => void;
  onPrimaryAction: () => void;
}

const VIEW_LABELS: Record<WorkspaceView, string> = {
  projetos: 'Projetos',
  personagens: 'Biblioteca de Personagens',
  estudio: 'Estúdio e Timeline',
  fila: 'Fila de Renderização',
  exportar: 'Exportação MP4',
};

export function TopHeader({
  activeView,
  activeProject,
  onOpenMobileMenu,
  onPrimaryAction,
}: TopHeaderProps) {
  const durationSec = activeProject ? computeProjectDuration(activeProject.scenes) : 0;
  const formatMeta = activeProject ? FORMAT_META[activeProject.format] : null;

  const isCreateMode = activeView === 'projetos';

  return (
    <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-6 border-b border-[#1A273D] bg-[#090E18]/95 backdrop-blur-sm px-4 sm:px-6 lg:px-8">
      <div className="flex items-center gap-3 min-w-0">
        <button
          type="button"
          onClick={onOpenMobileMenu}
          aria-label="Abrir menu"
          className="lg:hidden p-2 -ml-2 text-slate-300 hover:text-white rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 shrink-0"
        >
          <Menu className="h-5 w-5" />
        </button>

        <div className="flex items-center gap-2 min-w-0 text-sm">
          <span className="font-medium text-slate-400 whitespace-nowrap shrink-0">
            {VIEW_LABELS[activeView]}
          </span>
          {activeProject && activeView !== 'projetos' && (
            <>
              <span className="text-slate-600" aria-hidden="true">
                /
              </span>
              <h1 className="font-display font-semibold text-slate-100 truncate">
                {activeProject.title}
              </h1>
            </>
          )}
        </div>

        {activeProject && formatMeta && activeView !== 'projetos' && (
          <div className="hidden md:flex items-center gap-2 pl-4 ml-2 border-l border-[#1F2E47] text-xs text-slate-400 tabular-nums whitespace-nowrap shrink-0">
            <span>{activeProject.format}</span>
            <span aria-hidden="true">·</span>
            <span>{formatMeta.dimensions}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono text-slate-200">{formatTimecode(durationSec)}</span>
          </div>
        )}
      </div>

      <button
        type="button"
        onClick={onPrimaryAction}
        className="inline-flex items-center gap-2 rounded-lg bg-amber-500 px-4 py-2 text-xs font-semibold text-[#090E18] hover:bg-amber-400 transition-colors duration-150 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300"
      >
        {isCreateMode ? (
          <>
            <Plus className="h-4 w-4" strokeWidth={2.2} />
            <span>Novo projeto</span>
          </>
        ) : (
          <>
            <Download className="h-4 w-4" strokeWidth={2.2} />
            <span>Exportar MP4</span>
          </>
        )}
      </button>
    </header>
  );
}
