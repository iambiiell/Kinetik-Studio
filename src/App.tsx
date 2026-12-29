import { useCallback, useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, FolderPlus, Info, Loader2, X } from 'lucide-react';
import { AuthScreen } from './components/auth/AuthScreen';
import { CharacterLibrary } from './components/characters/CharacterLibrary';
import { ExportPanel } from './components/export/ExportPanel';
import { Sidebar } from './components/layout/Sidebar';
import { TopHeader } from './components/layout/TopHeader';
import { CreateProjectModal } from './components/projects/CreateProjectModal';
import { ProjectsDashboard } from './components/projects/ProjectsDashboard';
import { RenderQueuePanel } from './components/queue/RenderQueuePanel';
import { SceneStudio } from './components/studio/SceneStudio';
import { useStudioStore } from './hooks/useStudioStore';
import { authService, type AuthUser } from './services/authService';
import type { WorkspaceView } from './types/studio';

export default function App() {
  const [authUser, setAuthUser] = useState<AuthUser | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const [activeView, setActiveView] = useState<WorkspaceView>('estudio');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [createModalOpen, setCreateModalOpen] = useState(false);

  const handleUnauthorized = useCallback(() => {
    setAuthUser(null);
    setAuthNotice('Sua sessão expirou. Entre novamente para continuar.');
  }, []);

  const store = useStudioStore({
    currentUserId: authUser?.id ?? null,
    onUnauthorized: handleUnauthorized,
  });

  useEffect(() => {
    let active = true;
    void authService.me().then((res) => {
      if (!active) return;
      if (res.ok && res.data?.user) {
        setAuthUser(res.data.user);
        setAuthNotice(null);
      } else {
        setAuthUser(null);
        if (res.unconfigured) {
          setAuthNotice(res.error || 'Banco de dados não configurado no servidor.');
        }
      }
      setAuthLoading(false);
    });
    return () => {
      active = false;
    };
  }, []);

  const handleAuthenticated = useCallback((user: AuthUser) => {
    setAuthNotice(null);
    setAuthUser(user);
    setActiveView('estudio');
  }, []);

  const handleLogout = useCallback(async () => {
    await authService.logout();
    store.resetSessionState();
    setAuthUser(null);
    setAuthNotice(null);
    setMobileMenuOpen(false);
  }, [store]);

  // Ao abrir Personagens ou Estúdio autenticado, garante via GET/POST /api/projects um project_id UUID válido no Aiven
  useEffect(() => {
    if (
      authUser &&
      (activeView === 'personagens' || activeView === 'estudio') &&
      store.syncStatus === 'conectado'
    ) {
      void store.ensureActiveProjectPersisted();
    }
  }, [activeView, authUser, store.ensureActiveProjectPersisted, store.syncStatus]);

  const handleOpenProject = (projectId: string) => {
    store.setActiveProjectId(projectId);
    setActiveView('estudio');
  };

  const handlePrimaryHeaderAction = () => {
    if (activeView === 'projetos') {
      setCreateModalOpen(true);
    } else if (store.activeProject) {
      setActiveView('exportar');
    } else {
      setCreateModalOpen(true);
    }
  };

  const renderEmptyProjectFallback = () => (
    <div className="mx-auto max-w-lg rounded-xl border border-[#1F2E47] bg-[#0F1726] p-10 text-center mt-10">
      <FolderPlus className="h-8 w-8 text-amber-400 mx-auto mb-3" strokeWidth={1.6} />
      <h2 className="font-display text-lg font-semibold text-slate-100">
        Nenhum projeto selecionado
      </h2>
      <p className="mt-1.5 text-sm text-slate-400">
        Crie um novo projeto ou selecione um existente no painel para editar cenas e exportar em
        MP4.
      </p>
      <div className="mt-5 flex items-center justify-center gap-2.5">
        <button
          type="button"
          onClick={() => setCreateModalOpen(true)}
          className="rounded-lg bg-amber-500 px-4 py-2 text-xs font-semibold text-[#090E18] hover:bg-amber-400 transition-colors"
        >
          Criar projeto
        </button>
        <button
          type="button"
          onClick={() => setActiveView('projetos')}
          className="rounded-lg border border-[#243757] px-4 py-2 text-xs font-medium text-slate-200 hover:bg-[#16233A] transition-colors"
        >
          Ver projetos
        </button>
      </div>
    </div>
  );

  if (authLoading) {
    return (
      <div className="min-h-screen w-full bg-[#090E18] text-[#E6ECF5] flex flex-col items-center justify-center gap-3">
        <Loader2 className="h-6 w-6 text-amber-400 animate-spin" />
        <p className="text-xs text-slate-400">Verificando sessão...</p>
      </div>
    );
  }

  if (!authUser) {
    return (
      <AuthScreen
        onAuthenticated={handleAuthenticated}
        initialNotice={authNotice}
      />
    );
  }

  return (
    <div className="flex min-h-screen bg-[#090E18] text-[#E6ECF5]">
      <Sidebar
        activeView={activeView}
        onSelectView={setActiveView}
        projects={store.state.projects}
        activeProject={store.activeProject}
        onSelectProject={store.setActiveProjectId}
        activeJobsCount={store.activeJobsCount}
        charactersCount={store.state.characters.length}
        syncStatus={store.syncStatus}
        syncHttpStatus={store.syncHttpStatus}
        syncMessage={store.syncMessage}
        pendingSyncCount={store.pendingSyncCount}
        onRetrySync={store.retrySync}
        onRetryPending={store.retryPendingSync}
        onResetDemo={store.resetDemoData}
        currentUser={authUser}
        onLogout={handleLogout}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
      />

      <div className="flex flex-1 flex-col min-w-0">
        <TopHeader
          activeView={activeView}
          activeProject={store.activeProject}
          onOpenMobileMenu={() => setMobileMenuOpen(true)}
          onPrimaryAction={handlePrimaryHeaderAction}
        />

        <main className="flex-1 px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
          {activeView === 'projetos' && (
            <ProjectsDashboard
              projects={store.state.projects}
              activeProjectId={store.activeProject?.id ?? null}
              onOpenProject={handleOpenProject}
              onDuplicateProject={store.duplicateProject}
              onDeleteProject={store.deleteProject}
              onOpenCreateModal={() => setCreateModalOpen(true)}
            />
          )}

          {activeView === 'personagens' && (
            <CharacterLibrary
              characters={store.state.characters}
              onCreateCharacter={store.createCharacter}
              onUpdateCharacter={store.updateCharacter}
              onDeleteCharacter={store.deleteCharacter}
              onNotify={store.notify}
              isRestoringDemo={store.isRestoringDemo}
              pendingSyncIds={store.pendingSyncIds}
              onResendCharacter={store.resendCharacterSync}
            />
          )}

          {activeView === 'estudio' &&
            (store.activeProject ? (
              <SceneStudio
                project={store.activeProject}
                characters={store.state.characters}
                onAddScene={store.addScene}
                onUpdateScene={store.updateScene}
                onDuplicateScene={store.duplicateScene}
                onDeleteScene={store.deleteScene}
                onReorderScenes={store.reorderScenes}
                onRenderScene={store.enqueueSceneRender}
                onRenderAllScenes={store.enqueueAllProjectScenes}
                onGoToQueue={() => setActiveView('fila')}
                onNotify={store.notify}
              />
            ) : (
              renderEmptyProjectFallback()
            ))}

          {activeView === 'fila' && (
            <RenderQueuePanel
              jobs={store.jobs}
              activeProject={store.activeProject}
              simulateFailureMode={store.state.simulateFailureMode}
              providerSettings={store.state.providerSettings}
              onSetSimulateFailureMode={store.setSimulateFailureMode}
              onSetProviderAdapter={store.setProviderAdapter}
              onCancelJob={store.cancelJob}
              onRetryJob={store.retryJob}
              onClearFinished={store.clearFinishedJobs}
              onRenderAllProject={store.enqueueAllProjectScenes}
            />
          )}

          {activeView === 'exportar' &&
            (store.activeProject ? (
              <ExportPanel
                project={store.activeProject}
                onUpdateExportSettings={store.updateExportSettings}
                onNotify={store.notify}
              />
            ) : (
              renderEmptyProjectFallback()
            ))}
        </main>
      </div>

      <CreateProjectModal
        open={createModalOpen}
        onClose={() => setCreateModalOpen(false)}
        onCreate={(payload) => {
          store.createProject(payload);
          setActiveView('estudio');
        }}
      />

      {/* Notificações sutis */}
      {store.toasts.length > 0 && (
        <div
          className="fixed bottom-5 right-5 z-50 flex flex-col gap-2 max-w-sm w-full pointer-events-none px-4 sm:px-0"
          aria-live="polite"
        >
          {store.toasts.map((toast) => (
            <div
              key={toast.id}
              className={`pointer-events-auto flex items-start gap-2.5 rounded-lg border px-3.5 py-2.5 text-xs shadow-lg bg-[#0F1726] ${
                toast.tone === 'error'
                  ? 'border-rose-500/50 text-rose-200'
                  : toast.tone === 'success'
                    ? 'border-amber-500/40 text-slate-100'
                    : 'border-[#253756] text-slate-200'
              }`}
            >
              {toast.tone === 'error' ? (
                <AlertCircle className="h-4 w-4 text-rose-400 shrink-0 mt-0.5" />
              ) : toast.tone === 'success' ? (
                <CheckCircle2 className="h-4 w-4 text-amber-400 shrink-0 mt-0.5" />
              ) : (
                <Info className="h-4 w-4 text-blue-400 shrink-0 mt-0.5" />
              )}
              <span className="flex-1 leading-snug">{toast.message}</span>
              <button
                type="button"
                onClick={() => store.dismissToast(toast.id)}
                aria-label="Fechar aviso"
                className="text-slate-500 hover:text-slate-200 shrink-0"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
