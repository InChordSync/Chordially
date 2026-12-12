import { Fragment } from 'react';

export interface Crumb {
  label: string;
  to?: string;
}

/** Where the learner is, as links back up the Subject, Unit, Lesson hierarchy. The last item is the current place. */
export function Crumbs({ items, className = '' }: { items: Crumb[]; className?: string }) {
  return (
    <nav className={`crumbs ${className}`.trim()} aria-label="Breadcrumb">
      <ol>
        {items.map((c, i) => {
          const last = i === items.length - 1;
          return (
            <Fragment key={`${i}-${c.label}`}>
              <li>
                {last || !c.to ? (
                  <span aria-current={last ? 'page' : undefined}>{c.label}</span>
                ) : (
                  <a href={c.to}>{c.label}</a>
                )}
              </li>
              {!last && (
                <li className="sep" aria-hidden="true">
                  /
                </li>
              )}
            </Fragment>
          );
        })}
      </ol>
    </nav>
  );
}
