import { useEffect, useState } from 'react';
import { StatusBar } from './components/StatusBar';
import { AppProvider, useApp } from './state';
import type { Deps } from './state';
import { harnessEnabled } from './lib/harness';
import { ExamPrep } from './views/ExamPrep';
import { Harness } from './views/Harness';
import { Home } from './views/Home';
import { Learn } from './views/Learn';
import { Practise } from './views/Practise';

function useHash() {
  const [hash, setHash] = useState(window.location.hash || '#/');
  useEffect(() => {
    const on = () => {
      setHash(window.location.hash || '#/');
      window.scrollTo(0, 0);
    };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return hash;
}

function Shell() {
  const { status, error } = useApp();
  const hash = useHash();
  const [, mode, arg] = hash.split('/');
  return (
    <div className="app">
      <header className="top">
        <h1>
          <a href="#/" style={{ textDecoration: 'none', color: 'inherit' }}>
            Chordially
          </a>
        </h1>
      </header>
      <nav className="tabs" aria-label="Main">
        <a href="#/" aria-current={!mode ? 'page' : undefined}>
          Home
        </a>
        <a href="#/exam" aria-current={mode === 'exam' ? 'page' : undefined}>
          Exam prep
        </a>
      </nav>
      <main>
        {status === 'loading' && <p role="status">Loading…</p>}
        {status === 'error' && <p role="alert">Could not start: {error}</p>}
        {status === 'ready' && (
          <>
            <StatusBar />
            {mode === 'learn' && arg ? (
              <Learn objectiveId={arg} />
            ) : mode === 'practise' && arg ? (
              <Practise objectiveId={arg} />
            ) : mode === 'exam' ? (
              <ExamPrep />
            ) : mode === 'harness' && harnessEnabled() ? (
              <Harness />
            ) : (
              <Home />
            )}
          </>
        )}
      </main>
    </div>
  );
}

export function App({ deps }: { deps?: Deps }) {
  return (
    <AppProvider {...(deps ? { deps } : {})}>
      <Shell />
    </AppProvider>
  );
}
