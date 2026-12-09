import type { ReactNode } from 'react';
import { Icon, LogoMark } from '../ui/Icon';

/** The two-panel staff entrance from the approved prototype: brand statement left, form right. */
export function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="signin" data-app="staff">
      <div className="brand">
        <div className="logo">
          <LogoMark />
          <span>
            Chordially <span className="ctx">Staff</span>
          </span>
        </div>
        <svg className="curve" viewBox="0 0 400 300" fill="none" aria-hidden="true">
          <path
            d="M30 20C90 330 310 330 370 20"
            stroke="currentColor"
            strokeWidth="16"
            strokeLinecap="round"
          />
          <path d="M92 150H308" stroke="currentColor" strokeWidth="8" strokeLinecap="round" />
        </svg>
        <div className="stack">
          <h2 className="display" style={{ maxWidth: '14ch' }}>
            Content people can trust.
          </h2>
          <p className="lead t2" style={{ maxWidth: '26rem' }}>
            Every change is reviewed by a second person and recorded in an audit log that cannot be
            edited.
          </p>
        </div>
      </div>
      <main className="panel" id="main">
        <div className="box">{children}</div>
      </main>
    </div>
  );
}

export function FormError({ id, children }: { id: string; children: ReactNode }) {
  return (
    <div className="field invalid" role="alert">
      <span className="error-text" id={id}>
        <Icon name="alert" size="sm" />
        {children}
      </span>
    </div>
  );
}
