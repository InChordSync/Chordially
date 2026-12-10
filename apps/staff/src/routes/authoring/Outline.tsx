import { useState } from 'react';
import { KIND_LABEL, sameRef, UNIT_REF } from '../../lib/unit';
import type { EntityRef, UnitSource } from '../../lib/unit';

const ref = (kind: EntityRef['kind'], id: string): EntityRef => ({ kind, id });

/** Every editable part of the unit, in the order an author thinks of them. */
export function allEntities(s: UnitSource): { ref: EntityRef; label: string; group: string }[] {
  return [
    { ref: UNIT_REF, label: s.unit.title, group: 'Unit' },
    ...s.lessons.map((l) => ({ ref: ref('lesson', l.id), label: l.title, group: 'Lessons' })),
    ...s.items.map((i) => ({
      ref: ref('item', i.id),
      label: i.id,
      group: `Questions · ${i.objectiveId}`,
    })),
    ...s.workedExamples.map((w) => ({
      ref: ref('example', w.id),
      label: w.id,
      group: 'Worked examples',
    })),
    ...s.misconceptions.map((m) => ({
      ref: ref('misconception', m.id),
      label: `${m.id} · ${m.label}`,
      group: 'Misconceptions',
    })),
  ];
}

export function Outline({
  source,
  selected,
  onSelect,
}: {
  source: UnitSource;
  selected: EntityRef;
  onSelect: (r: EntityRef) => void;
}) {
  const objectives = source.unit.objectives.map((o) => o.id);
  const [open, setOpen] = useState<Record<string, boolean>>({ Lessons: true, Questions: true });
  const toggle = (k: string) => setOpen((o) => ({ ...o, [k]: !o[k] }));
  const Link = ({ r, children, level = 2 }: { r: EntityRef; children: string; level?: 2 | 3 }) => (
    <button
      type="button"
      className={`tree-link l${level}`}
      aria-current={sameRef(selected, r) ? 'true' : undefined}
      onClick={() => onSelect(r)}
    >
      {children}
    </button>
  );
  const group = (key: string, label: string, n: number, body: React.ReactNode) => (
    <>
      <button
        type="button"
        className="tree-link"
        aria-expanded={!!open[key]}
        onClick={() => toggle(key)}
      >
        {label}
        <span className="n">{n}</span>
      </button>
      {open[key] ? body : null}
    </>
  );
  return (
    <aside className="pane outline" aria-label="Unit outline">
      <div className="pane-head">{source.unit.title}</div>
      <nav className="tree" aria-label="Outline">
        <Link r={UNIT_REF}>{`${KIND_LABEL.unit} details`}</Link>
        {group(
          'Lessons',
          'Lessons',
          source.lessons.length,
          source.lessons.map((l) => (
            <Link key={l.id} r={ref('lesson', l.id)}>
              {l.title}
            </Link>
          )),
        )}
        {group(
          'Questions',
          'Questions',
          source.items.length,
          objectives.map((o) => {
            const items = source.items.filter((i) => i.objectiveId === o);
            return items.length ? (
              <div key={o} className="tree-sub">
                <span className="tree-objective">
                  {o}
                  <span className="n">{items.length}</span>
                </span>
                {items.map((i) => (
                  <Link key={i.id} r={ref('item', i.id)} level={3}>
                    {i.id}
                  </Link>
                ))}
              </div>
            ) : null;
          }),
        )}
        {group(
          'Examples',
          'Worked examples',
          source.workedExamples.length,
          source.workedExamples.map((w) => (
            <Link key={w.id} r={ref('example', w.id)}>
              {w.id}
            </Link>
          )),
        )}
        {group(
          'Misconceptions',
          'Misconceptions',
          source.misconceptions.length,
          source.misconceptions.map((m) => (
            <Link key={m.id} r={ref('misconception', m.id)}>
              {m.id}
            </Link>
          )),
        )}
      </nav>
    </aside>
  );
}
