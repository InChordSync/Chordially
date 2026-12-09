import { locateProblem, mathIssues } from '../../lib/unit';
import type { EntityRef, UnitSource } from '../../lib/unit';
import { Icon } from '../../ui/Icon';

export interface ServerProblem {
  message: string;
}

/**
 * Validation for the version as saved (the server's verdict, authoritative) plus notation problems found in the
 * browser for the text being edited. Each problem names where it is and, when known, what to do about it.
 */
export function Checks({
  saved,
  problems,
  edited,
  dirty,
  onGo,
}: {
  /** The source the server validated. */
  saved: UnitSource;
  problems: string[];
  /** The text now in the editor. */
  edited: UnitSource;
  dirty: boolean;
  onGo: (ref: EntityRef) => void;
}) {
  const local = mathIssues(edited);
  const server = problems.map((p) => locateProblem(saved, p));
  const nothing = server.length === 0 && local.length === 0;
  return (
    <div className="field" id="checks">
      <span className="label">Checks</span>
      <ul className="checks" aria-label="Validation results">
        {server.length === 0 ? (
          <li className="p">
            <Icon name="check" />
            <span>
              {dirty
                ? 'The saved version passed every server check. Save to check your changes.'
                : 'Every server check passed.'}
            </span>
          </li>
        ) : null}
        {server.map((p, n) => (
          <li key={`s${n}`} className="w err" data-source="server">
            <Icon name="alert" />
            <span>
              {p.where ? (
                <button
                  type="button"
                  className="link-btn"
                  onClick={() => onGo(p.where as EntityRef)}
                >
                  {p.label}
                </button>
              ) : (
                <b>Whole unit</b>
              )}
              {': '}
              {p.message.replace(/^[^:]+: /, '')}
              {p.hint ? <span className="t3"> {p.hint}</span> : null}
            </span>
          </li>
        ))}
        {local.map((m, n) => (
          <li key={`l${n}`} className="w" data-source="browser">
            <Icon name="alert" />
            <span>
              <button type="button" className="link-btn" onClick={() => onGo(m.where)}>
                {m.label}
              </button>
              {': '}
              {m.message}
            </span>
          </li>
        ))}
      </ul>
      {!nothing && server.length > 0 ? (
        <span className="hint">
          Server checks decide whether a version can be submitted. They re-run each time you save.
        </span>
      ) : null}
    </div>
  );
}
