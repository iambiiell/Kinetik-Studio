import {
  AlertCircle,
  Clapperboard,
  CloudOff,
  Database,
  Download,
  FolderKanban,
  ListChecks,
  LogOut,
  RefreshCw,
  RotateCcw,
  Users,
  X,
} from 'lucide-react';
import type { ComponentType } from 'react';
import type { SyncStatus } from '../../services/aivenSync';
import type { AuthUser } from '../../services/authService';
import type { VideoProject, WorkspaceView } from '../../types/studio';
import { computeProjectDuration, formatDurationReadable } from '../../data/demoData';

interface SidebarProps {
  activeView: WorkspaceView;
  onSelectView: (view: WorkspaceView) => void;
  projects: VideoProject[];
  activeProject: VideoProject | null;
  onSelectProject: (projectId: string) => void;
  activeJobsCount: number;
  charactersCount: number;
  syncStatus: SyncStatus;
  syncHttpStatus: number | null;
  syncMessage: string;
  pendingSyncCount: number;
  onRetrySync: () => void;
  onRetryPending?: () => void;
  onResetDemo: () => void;
  currentUser?: AuthUser | null;
  onLogout?: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

const NAV_ITEMS: {
  id: WorkspaceView;
  label: string;
  icon: ComponentType<{ className?: string; strokeWidth?: number }>;
}[] = [
  { id: 'projetos', label: 'Projetos', icon: FolderKanban },
  { id: 'personagens', label: 'Personagens', icon: Users },
  { id: 'estudio', label: 'Estúdio e Timeline', icon: Clapperboard },
  { id: 'fila', label: 'Fila de Render', icon: ListChecks },
  { id: 'exportar', label: 'Exportar MP4', icon: Download },
];

export function Sidebar({
  activeView,
  onSelectView,
  projects,
  activeProject,
  onSelectProject,
  activeJobsCount,
  charactersCount,
  syncStatus,
  syncHttpStatus,
  syncMessage,
  pendingSyncCount,
  onRetrySync,
  onRetryPending,
  onResetDemo,
  currentUser,
  onLogout,
  mobileOpen,
  onCloseMobile,
}: SidebarProps) {
  const activeDuration = activeProject ? computeProjectDuration(activeProject.scenes) : 0;

  const syncMeta =
    syncStatus === 'conectado'
      ? {
          label: 'Conectado ao Aiven',
          icon: Database,
          iconClass: 'text-emerald-400',
          textClass: 'text-emerald-300',
        }
      : syncStatus === 'sincronizando'
        ? {
            label: 'Sincronizando...',
            icon: RefreshCw,
            iconClass: 'text-blue-400 animate-spin',
            textClass: 'text-slate-200',
          }
        : syncStatus === 'erro'
          ? {
              label:
                syncHttpStatus && syncHttpStatus > 0
                  ? `Erro de sincronização (HTTP ${syncHttpStatus})`
                  : 'Erro de sincronização',
              icon: AlertCircle,
              iconClass: 'text-rose-400',
              textClass: 'text-rose-300',
            }
          : {
              label:
                syncHttpStatus && syncHttpStatus > 0
                  ? `Modo local (HTTP ${syncHttpStatus})`
                  : 'Modo local',
              icon: CloudOff,
              iconClass: 'text-amber-400',
              textClass: 'text-amber-300',
            };
  const SyncIcon = syncMeta.icon;

  const content = (
    <aside className="flex h-full w-64 flex-col bg-[#0C1320] border-r border-[#1A273D] select-none">
      {/* Brand wordmark */}
      <div className="flex h-16 items-center justify-between px-5 border-b border-[#1A273D] shrink-0">
        <button
          type="button"
          onClick={() => {
            onSelectView('estudio');
            onCloseMobile();
          }}
          className="flex items-center gap-2.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 rounded-md"
        >
          <span className="flex h-7 w-7 items-center justify-center rounded-md bg-amber-500 text-[#090E18] font-display font-bold text-sm tracking-tight shrink-0">
            K
          </span>
          <span className="font-display text-base font-semibold tracking-tight text-slate-100 whitespace-nowrap">
            Kinetik Studio
          </span>
        </button>

        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="Fechar menu"
          className="lg:hidden p-1.5 text-slate-400 hover:text-slate-100 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Navegação principal */}
      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1" aria-label="Navegação principal">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = activeView === item.id;
          const count =
            item.id === 'projetos'
              ? projects.length
              : item.id === 'personagens'
                ? charactersCount
                : item.id === 'estudio'
                  ? activeProject?.scenes.length ?? 0
                  : item.id === 'fila'
                    ? activeJobsCount
                    : null;

          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                onSelectView(item.id);
                onCloseMobile();
              }}
              className={`group flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 ${
                isActive
                  ? 'bg-[#16233A] text-amber-400'
                  : 'text-slate-300 hover:bg-[#121D31] hover:text-white'
              }`}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <Icon
                  className={`h-4 w-4 shrink-0 ${isActive ? 'text-amber-400' : 'text-slate-400 group-hover:text-slate-200'}`}
                  strokeWidth={1.8}
                />
                <span className="truncate whitespace-nowrap">{item.label}</span>
              </span>
              {count !== null && count > 0 && (
                <span
                  className={`font-mono text-[11px] tabular-nums ${
                    item.id === 'fila' && activeJobsCount > 0
                      ? 'text-amber-400'
                      : 'text-slate-500'
                  }`}
                >
                  {count}
                </span>
              )}
            </button>
          );
        })}

        {/* Seletor rápido de projeto */}
        {projects.length > 0 && (
          <div className="pt-6 px-3">
            <label
              htmlFor="sidebar-project-select"
              className="block text-[11px] font-medium text-slate-500 mb-2"
            >
              Projeto ativo
            </label>
            <select
              id="sidebar-project-select"
              value={activeProject?.id ?? ''}
              onChange={(e) => onSelectProject(e.target.value)}
              className="w-full rounded-lg border border-[#21314C] bg-[#090E18] px-2.5 py-2 text-xs text-slate-200 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
            >
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title}
                </option>
              ))}
            </select>
            {activeProject && (
              <div className="mt-2 flex items-center gap-1.5 text-[11px] text-slate-400 tabular-nums">
                <span>{activeProject.format}</span>
                <span aria-hidden="true">·</span>
                <span>{activeProject.scenes.length} cenas</span>
                <span aria-hidden="true">·</span>
                <span>{formatDurationReadable(activeDuration)}</span>
              </div>
            )}
          </div>
        )}
      </nav>

      {/* Sincronização Aiven & Restauração */}
      <div className="border-t border-[#1A273D] px-4 py-3.5 space-y-2.5 shrink-0">
        <button
          type="button"
          onClick={onRetrySync}
          disabled={syncStatus === 'sincronizando'}
          title={syncMessage}
          className="group flex w-full items-start gap-2 rounded-lg p-1.5 -mx-1.5 text-left text-[11px] text-slate-400 hover:bg-[#121D31] transition-colors disabled:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
        >
          <SyncIcon className={`h-3.5 w-3.5 mt-0.5 shrink-0 ${syncMeta.iconClass}`} strokeWidth={1.8} />
          <div className="min-w-0 flex-1">
            <div className={`font-medium truncate ${syncMeta.textClass}`}>{syncMeta.label}</div>
            <div className="text-slate-500 line-clamp-2 break-words">{syncMessage}</div>
            {pendingSyncCount > 0 && (
              <div className="mt-1 flex items-center gap-2 text-[10px] font-medium text-amber-400">
                <span>Pendente de sync ({pendingSyncCount})</span>
              </div>
            )}
          </div>
          {syncStatus !== 'sincronizando' && (
            <RefreshCw className="h-3 w-3 mt-1 shrink-0 text-slate-600 group-hover:text-slate-300 transition-colors" />
          )}
        </button>

        {pendingSyncCount > 0 && onRetryPending && (
          <button
            type="button"
            disabled={syncStatus === 'sincronizando'}
            onClick={onRetryPending}
            className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-[11px] font-medium text-amber-300 hover:bg-amber-500/20 disabled:opacity-50 transition-colors whitespace-nowrap"
          >
            <RefreshCw className={`h-3 w-3 ${syncStatus === 'sincronizando' ? 'animate-spin' : ''}`} />
            <span>Reenviar pendentes ({pendingSyncCount})</span>
          </button>
        )}

        <button
          type="button"
          onClick={onResetDemo}
          className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-[#21314C] px-3 py-1.5 text-[11px] font-medium text-slate-300 hover:bg-[#141F33] hover:text-white transition-colors whitespace-nowrap"
        >
          <RotateCcw className="h-3 w-3" />
          <span>Restaurar exemplo</span>
        </button>

        {currentUser && (
          <div className="pt-2.5 border-t border-[#1A273D] flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-xs font-medium text-slate-200 truncate">
                {currentUser.name || 'Conta'}
              </div>
              <div className="text-[10px] text-slate-500 truncate">{currentUser.email}</div>
            </div>
            {onLogout && (
              <button
                type="button"
                onClick={onLogout}
                title="Sair da conta"
                className="flex items-center gap-1 rounded-md border border-[#243757] px-2 py-1 text-[11px] font-medium text-slate-300 hover:border-rose-500/40 hover:bg-rose-500/10 hover:text-rose-200 transition-colors shrink-0"
              >
                <LogOut className="h-3 w-3" />
                <span>Sair</span>
              </button>
            )}
          </div>
        )}
      </div>
    </aside>
  );

  return (
    <>
      <div className="hidden lg:block h-screen sticky top-0 shrink-0">{content}</div>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-black/65 backdrop-blur-[2px]"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <div className="relative z-10 h-full">{content}</div>
        </div>
      )}
    </>
  );
}
