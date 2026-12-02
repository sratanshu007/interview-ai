import { useEffect } from 'react';
import { ConsentDialog, Sidebar, TitleBar, Toasts } from './components/Chrome';
import { LivePanel } from './components/LivePanel';
import { Announcer } from './components/Status';
import { Button } from './components/ui';
import { controller, useApp } from './core/controller';
import { CodingView } from './views/CodingView';
import { HistoryView } from './views/HistoryView';
import { ModelsView } from './views/ModelsView';
import { ResumeView } from './views/ResumeView';
import { SettingsView } from './views/SettingsView';

function useShortcuts() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'l') {
        e.preventDefault();
        void controller.toggleListening();
      } else if (mod && e.key.toLowerCase() === 'e') {
        e.preventDefault();
        const mode = controller.getState().win.mode;
        void controller.setWindowMode(mode === 'compact' ? 'expanded' : 'compact');
      } else if (e.key === 'Escape' && !controller.getState().consentOpen) {
        controller.cancelAll();
      } else if (mod && ['1', '2', '3'].includes(e.key)) {
        e.preventDefault();
        void controller.updateSettings({ answer: { format: (['short', 'normal', 'detailed'] as const)[Number(e.key) - 1] } });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}

function Body() {
  const win = useApp((s) => s.win);
  const view = useApp((s) => s.view);
  if (win.mode === 'compact') return <LivePanel layout="compact" />;
  return (
    <div className="flex min-h-0 flex-1">
      <Sidebar />
      <main className="min-h-0 min-w-0 flex-1 overflow-y-auto" id="main">
        {view === 'live' && <div className="flex h-full min-h-0 flex-col"><LivePanel layout="wide" /></div>}
        {view === 'coding' && <CodingView />}
        {view === 'history' && <HistoryView />}
        {view === 'resume' && <ResumeView />}
        {view === 'models' && <ModelsView />}
        {view === 'settings' && <SettingsView />}
      </main>
    </div>
  );
}

export function App() {
  const ready = useApp((s) => s.ready);
  const error = useApp((s) => s.bootError);
  useShortcuts();

  if (error)
    return (
      <div className="grid h-full place-items-center p-6 text-center">
        <div role="alert" className="max-w-md">
          <h1 className="mb-2 text-lg font-semibold text-danger">InterviewAI could not start</h1>
          <p className="selectable mb-4 text-sm text-muted">{error}</p>
          <Button variant="primary" onClick={() => location.reload()}>
            Retry
          </Button>
        </div>
      </div>
    );

  return (
    <div className="flex h-full flex-col bg-bg text-fg">
      <TitleBar />
      {ready ? (
        <Body />
      ) : (
        <div className="grid flex-1 place-items-center text-sm text-muted" role="status">
          Starting…
        </div>
      )}
      <ConsentDialog />
      <Toasts />
      <Announcer />
    </div>
  );
}
