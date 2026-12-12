import { useMemo } from 'react';
import { Shell } from './components/Shell';
import type { Crumb } from './components/Crumbs';
import { StatusBar } from './components/StatusBar';
import { AppProvider, useApp } from './state';
import type { Deps } from './state';
import { activeExam, activePractice } from './lib/learner';
import { harnessEnabled } from './lib/harness';
import { href } from './lib/route';
import type { Route } from './lib/route';
import { useRoute } from './lib/useRoute';
import { Harness } from './views/Harness';
import { Lesson, NotFound, UnitRoute } from './views/Learn';
import { SubjectHome, SubjectRoute, Subjects } from './views/Subjects';
import { Dashboard } from './views/Dashboard';
import { ExamPrep } from './views/ExamPrep';
import { Practise } from './views/Practise';
import { Account } from './views/Account';
import { Progress } from './views/Progress';

function crumbsFor(route: Route, subject: string, unitTitle?: string): Crumb[] {
  const subjects = { label: 'Subjects', to: href.subjects() };
  switch (route.name) {
    case 'dashboard':
      return [{ label: 'Home' }];
    case 'subjects':
      return [{ label: 'Subjects' }];
    case 'subject':
    case 'learn':
      return [subjects, { label: subject }];
    case 'unit':
      return [subjects, { label: subject, to: href.learn() }, { label: unitTitle ?? 'Unit' }];
    case 'practise':
      return [{ label: 'Home', to: href.dashboard() }, { label: 'Practise' }];
    case 'exam':
      return [{ label: 'Home', to: href.dashboard() }, { label: 'Exam prep' }];
    case 'progress':
      return [{ label: 'Home', to: href.dashboard() }, { label: 'Progress' }];
    case 'account':
      return [{ label: 'Home', to: href.dashboard() }, { label: 'Account' }];
    default:
      return [{ label: 'Home', to: href.dashboard() }];
  }
}

function Screens({ route }: { route: Route }) {
  switch (route.name) {
    case 'dashboard':
      return <Dashboard />;
    case 'subjects':
      return <Subjects />;
    case 'subject':
      return <SubjectRoute subjectId={route.subjectId} />;
    case 'learn':
      return <SubjectHome />;
    case 'unit':
      return <UnitRoute unitId={route.unitId} />;
    case 'lesson':
      return <Lesson key={route.objectiveId} objectiveId={route.objectiveId} />;
    case 'practise':
      return (
        <Practise
          {...(route.objectiveId ? { objectiveId: route.objectiveId } : {})}
          {...(route.resultId ? { resultId: route.resultId } : {})}
        />
      );
    case 'exam':
      return <ExamPrep {...(route.resultId ? { resultId: route.resultId } : {})} />;
    case 'progress':
      return <Progress />;
    case 'account':
      return <Account />;
    case 'harness':
      return harnessEnabled() ? <Harness /> : <Dashboard />;
    default:
      return <NotFound what="That page" back={href.dashboard()} backLabel="Back to Home" />;
  }
}

function Root() {
  const { status, error, pack, learner } = useApp();
  const route = useRoute();
  const focus =
    status === 'ready' &&
    (route.name === 'lesson' ||
      (route.name === 'practise' && !route.resultId && !!activePractice(learner)) ||
      (route.name === 'exam' && !route.resultId && !!activeExam(learner)));
  const crumbs = useMemo(
    () => crumbsFor(route, pack?.unit.subject.name ?? 'Learn', pack?.unit.title),
    [route, pack],
  );
  return (
    <Shell route={route} focus={focus} crumbs={crumbs}>
      {status === 'loading' && (
        <div className="state" role="status" aria-live="polite">
          <span className="spinner" aria-hidden="true" />
          <h3>Loading your lessons…</h3>
        </div>
      )}
      {status === 'error' && (
        <div className="state" role="alert">
          <h3>Could not start</h3>
          <p className="t2">{error}</p>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => window.location.reload()}
          >
            Try again
          </button>
        </div>
      )}
      {status === 'ready' && (
        <>
          {!focus && <StatusBar />}
          <Screens route={route} />
        </>
      )}
    </Shell>
  );
}

export function App({ deps }: { deps?: Deps }) {
  return (
    <AppProvider {...(deps ? { deps } : {})}>
      <Root />
    </AppProvider>
  );
}
