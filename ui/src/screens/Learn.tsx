import { useAtomValue } from 'jotai';
import { useMemo, useState } from 'react';
import type { MemoryEdit } from '../../../packages/jobshop-client/rpc.js';
import { ago } from '../lib/model.ts';
import { build, isFresh, matches, metricRows, sections, summarize, type Stage } from '../lib/learn.ts';
import { improvementsAtom, nowAtom } from '../state/live.ts';

// Rows shown per section before "more": dense data stays scannable.
const PAGE = 10;

function when(value?: string) {
  return value && !value.startsWith('0001') ? new Date(value).toLocaleString() : 'not recorded';
}
// A gate result with no steps in its window still has a window.
function measured(edit: MemoryEdit) {
  return !!edit.after && !edit.after.from.startsWith('0001');
}
function span(m?: { from: string; to: string }) {
  return m && !m.from.startsWith('0001') ? `${when(m.from)} to ${when(m.to)}` : '';
}

export function Learn() {
  const data = useAtomValue(improvementsAtom);
  const now = useAtomValue(nowAtom);
  const learnings = useMemo(() => data?.learnings || [], [data]);
  const edits = useMemo(() => data?.edits || [], [data]);
  const [filter, setFilter] = useState('');
  const [only, setOnly] = useState<Stage | ''>('');
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  const [shown, setShown] = useState<Record<string, number>>({});

  const units = useMemo(() => build(learnings, edits), [learnings, edits]);
  const summary = useMemo(() => summarize(units, learnings, edits, now), [units, learnings, edits, now]);
  const visible = useMemo(() => units.filter((u) => matches(u, filter)), [units, filter]);
  const groups = useMemo(
    () =>
      sections
        .map((s) => ({ ...s, items: visible.filter((u) => u.stage === s.stage) }))
        .filter((g) => g.items.length && (!only || g.stage === only)),
    [visible, only],
  );
  const counts = useMemo(
    () => sections.map((s) => ({ ...s, n: visible.filter((u) => u.stage === s.stage).length })).filter((s) => s.n > 0),
    [visible],
  );
  const notHelped = useMemo(() => units.filter((u) => u.stage === 'not-helped').length, [units]);

  // A search or a chosen chip opens what it found; otherwise recent and
  // unresolved sections are open and history is closed.
  const isOpen = (stage: string, dflt: boolean) => (stage in toggled ? toggled[stage] : !!filter || !!only || dflt);

  return (
    <>
      <div className="tag">
        <span className="mono">/learn</span>
        <input
          className="w-[220px] max-w-full bg-transparent border-0 max-[599px]:flex-1 max-[599px]:min-w-0"
          aria-label="Filter learn"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder="problem, fix, pr, ticket or pool"
        />
        <button
          onClick={() => {
            setFilter('');
            setOnly('');
            setToggled({});
          }}
        >
          clear
        </button>
        <span className="push-right muted">
          {visible.length}
          {visible.length !== units.length ? ' of ' + units.length : ''}
        </span>
      </div>
      <div className="section-body">
        {!units.length ? (
          <p className="muted">
            Nothing recorded yet. Learnings appear after a failed or corrected step, and memory edits after the
            curator's change merges.
          </p>
        ) : (
          <>
            <p className="mt-0 mb-3u" aria-label="Summary">
              {summary.items} items
              <span className="muted">
                {' '}
                · {summary.learnings} learnings, {summary.edits} memory edits · {summary.fresh} new in 7 days
              </span>
              {notHelped > 0 && <b> · {notHelped} not helped</b>}
            </p>
            <div className="step-strip mono mb-3u" role="group" aria-label="Stage">
              {counts.map((s) => (
                <button
                  key={s.stage}
                  className={only === s.stage ? 'chosen' : undefined}
                  aria-pressed={only === s.stage}
                  title={s.hint}
                  onClick={() => {
                    setOnly(only === s.stage ? '' : s.stage);
                    setToggled({});
                  }}
                >
                  {s.title} {s.n}
                </button>
              ))}
            </div>
            {!groups.length && <p className="muted">Nothing matches the filter.</p>}
            {groups.map((g) => {
              const open = isOpen(g.stage, g.open);
              const limit = shown[g.stage] || PAGE;
              return (
                <section aria-label={g.title} key={g.stage}>
                  <h2 className="flex flex-wrap items-baseline gap-x-4u mt-4u mb-2u border-b border-rule">
                    <button
                      className="font-bold px-0 min-h-ctl max-[599px]:min-h-[40px]"
                      aria-expanded={open}
                      onClick={() => setToggled({ ...toggled, [g.stage]: !open })}
                    >
                      <span aria-hidden="true">{open ? '▾' : '▸'}</span> {g.title}{' '}
                      <span className="muted mono">{g.items.length}</span>
                    </button>{' '}
                    <span className="muted text-small font-normal">{g.hint}</span>
                  </h2>
                  {open && (
                    <>
                      <div className="rows">
                        {g.items.slice(0, limit).map((u) => (
                          <LearnRow key={u.key} u={u} now={now} />
                        ))}
                      </div>
                      {g.items.length > limit && (
                        <button
                          className="mt-2u min-h-ctl max-[599px]:min-h-[40px]"
                          onClick={() => setShown({ ...shown, [g.stage]: limit + PAGE })}
                        >
                          more ({g.items.length - limit})
                        </button>
                      )}
                    </>
                  )}
                </section>
              );
            })}
          </>
        )}
      </div>
    </>
  );
}

function LearnRow({ u, now }: { u: ReturnType<typeof build>[number]; now: number }) {
  return (
    <article className="px-2u pt-2u pb-3u border-b border-rule min-w-0">
      <p className="my-1u wrap-anywhere line-clamp-2">
        {u.problem ? <b>{u.problem}</b> : <b className="muted">problem not recorded</b>}
        {u.more > 0 && <span className="muted"> +{u.more} more</span>}
        {u.duplicates.length > 0 && (
          <span className="muted">
            {' '}
            · {u.duplicates.length} {u.duplicates.length === 1 ? 'duplicate' : 'duplicates'}
          </span>
        )}
      </p>
      <p className="my-1u wrap-anywhere line-clamp-2">
        <span className="muted">{u.fixLabel}</span> {u.fix ? u.fix : <span className="muted">not recorded</span>}
      </p>
      <p className="my-1u wrap-anywhere text-small muted">
        <span className="mono">{u.outcome}</span>
        {u.where && (
          <>
            {' · '}
            {u.where.href ? (
              <a href={u.where.href} target="_blank" rel="noopener noreferrer">
                {u.where.text}
              </a>
            ) : (
              <span className="mono">{u.where.text}</span>
            )}
          </>
        )}
        {' · '}
        <span title={when(u.at)}>{ago(u.at, now)}</span>
        {isFresh(u.at, now) && <span className="mono"> · new</span>}
        {u.kind && <> · {u.kind}</>}
      </p>
      <details className="mt-2u">
        <summary className="min-h-[24px] max-[599px]:min-h-[40px] list-item">details</summary>
        <dl className="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-4u my-2u text-small mono">
          {u.edit && (
            <>
              <dt className="text-muted">memory edit</dt>
              <dd className="m-0 wrap-anywhere">
                #{u.edit.id}, merged {when(u.edit.merged_at)}
              </dd>
              {!!u.edit.pools?.length && (
                <>
                  <dt className="text-muted">pools</dt>
                  <dd className="m-0 wrap-anywhere">{u.edit.pools.join(', ')}</dd>
                </>
              )}
              {u.edit.evaluated_at && !u.edit.evaluated_at.startsWith('0001') && (
                <>
                  <dt className="text-muted">evaluated</dt>
                  <dd className="m-0 wrap-anywhere">{when(u.edit.evaluated_at)}</dd>
                </>
              )}
            </>
          )}
          {u.scope && (
            <>
              <dt className="text-muted">scope</dt>
              <dd className="m-0 wrap-anywhere">{u.scope}</dd>
            </>
          )}
        </dl>
        {u.learnings.map((l) => (
          <div className="border-l-2 border-rule pl-3u my-3u" key={l.id}>
            <p className="my-1u wrap-anywhere">
              <span className="muted">problem #{l.id}</span> {l.summary}
            </p>
            <p className="my-1u wrap-anywhere">
              <span className="muted">fix</span> {l.fix ? l.fix : <span className="muted">not recorded</span>}
            </p>
            <p className="my-1u wrap-anywhere muted mono text-small">
              {l.kind} · {l.source} · {l.status}
              {l.gate && <> · gate {l.gate}</>}
              {l.ticket && (
                <>
                  {' · '}
                  <a href={'?view=trace&ref=' + encodeURIComponent(l.ticket)}>{l.ticket}</a>
                </>
              )}
              {l.session && <> · {l.session}</>} · {when(l.created_at)}
            </p>
          </div>
        ))}
        {u.missing.length > 0 && (
          <p className="my-1u wrap-anywhere muted">
            Also cites {u.missing.map((id) => '#' + id).join(', ')}, not in the loaded list.
          </p>
        )}
        {u.duplicates.length > 0 && (
          <div className="border-l-2 border-rule pl-3u my-3u" aria-label="duplicates">
            <p className="my-1u wrap-anywhere muted">
              {u.duplicates.length} {u.duplicates.length === 1 ? 'duplicate' : 'duplicates'}: the same problem recorded
              again. They take the outcome of the learning above.
            </p>
            {u.duplicates.map((l) => (
              <p className="my-1u wrap-anywhere muted mono text-small" key={l.id}>
                #{l.id} · {l.kind} · {when(l.created_at)}
                {l.ticket && (
                  <>
                    {' · '}
                    <a href={'?view=trace&ref=' + encodeURIComponent(l.ticket)}>{l.ticket}</a>
                  </>
                )}
              </p>
            ))}
          </div>
        )}
        {u.edit && <EditDetails edit={u.edit} />}
      </details>
    </article>
  );
}

function EditDetails({ edit }: { edit: MemoryEdit }) {
  return (
    <>
      <div className="table-scroll">
        <table className="mono rows">
          <thead>
            <tr>
              <th>measure</th>
              <th>before</th>
              <th>after</th>
            </tr>
          </thead>
          <tbody>
            {metricRows.map((row) => (
              <tr key={row.key}>
                <td>{row.label}</td>
                <td>{edit.baseline[row.key]}</td>
                <td>{measured(edit) ? edit.after?.[row.key] : 'not measured'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted mono">
        before {span(edit.baseline)}
        {measured(edit) && <>; after {span(edit.after)}</>}
      </p>
      {edit.before && (
        <details>
          <summary>text the edit replaced</summary>
          <pre>{edit.before.length > 8000 ? edit.before.slice(0, 8000) + '\n[display limited]' : edit.before}</pre>
        </details>
      )}
    </>
  );
}
