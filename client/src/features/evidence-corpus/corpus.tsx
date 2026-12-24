/* Evidence corpus browser: DynaMed-style topic pages over the
 * seeded record store, source (guideline/paper) pages, diagnostic
 * score calculators, and typed views (schedules, programmes,
 * matrices, conversions). Sits inside Evidence as the Topics tab;
 * live search / inbox / documents are untouched. */
import "./corpus.css";
import { useEffect, useMemo, useState } from "react";
import { api, type ApiResponse } from "../../api";
import { Button, Chip, TextField } from "../../ui/primitives";
import {
  bandForTotal,
  keyPoints,
  scenarioLabel,
  scenarioView,
  topicLabel,
  typedRows,
  type CorpusRecord,
  type CorpusSource,
  type ScoreBand,
} from "./corpus-model";

type Index = ApiResponse<typeof api, "corpusIndex">;
type TopicData = ApiResponse<typeof api, "corpusTopic">;
type Score = ApiResponse<typeof api, "corpusScores">["scores"][number];

type View =
  | { kind: "index" }
  | { kind: "topic"; topic: string }
  | { kind: "source"; sourceId: string }
  | { kind: "sources" }
  | { kind: "scores" }
  | { kind: "score"; score: Score };

function useAsync<T>(load: () => Promise<T>, deps: unknown[]): {
  data: T | null;
  error: string | null;
  retry: () => void;
} {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);
  useEffect(() => {
    let live = true;
    setData(null);
    setError(null);
    load()
      .then((d) => live && setData(d))
      .catch((e) => live && setError(e instanceof Error ? e.message : "Failed to load."));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, nonce]);
  return { data, error, retry: () => setNonce((n) => n + 1) };
}

function Badges({ record }: { record: CorpusRecord }) {
  const p = record.payload;
  const strength = typeof p.strength_norm === "string" ? p.strength_norm : null;
  const certainty = typeof p.certainty_norm === "string" ? p.certainty_norm : null;
  return (
    <span className="corpus-badges">
      <span className={`corpus-badge${record.hierarchy === 0 ? " corpus-badge--hk" : ""}`}>
        {record.jurisdiction ?? "—"}
        {record.year ? ` · ${record.year}` : ""}
      </span>
      {strength && strength !== "not-graded" && (
        <span className="corpus-badge">{strength}</span>
      )}
      {certainty && certainty !== "not-stated" && (
        <span className="corpus-badge">certainty {certainty}</span>
      )}
      {record.type !== "recommendation" && (
        <span className="corpus-badge">{record.type.replace(/_/g, " ")}</span>
      )}
    </span>
  );
}

function TypedTable({ typed }: { typed: Record<string, unknown> }) {
  const rows = typedRows(typed);
  if (!rows.length) return null;
  return (
    <dl className="corpus-typed">
      {rows.map(([k, v]) => (
        <div key={k}>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

export function RecordCard({
  record,
  source,
  dimmed,
  conflict,
  onOpenSource,
}: {
  record: CorpusRecord;
  source?: CorpusSource;
  dimmed?: boolean;
  conflict?: boolean;
  onOpenSource?: (sourceId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const p = record.payload;
  const typed = (p.typed ?? null) as Record<string, unknown> | null;
  return (
    <article className={`corpus-record${dimmed ? " corpus-record--dimmed" : ""}`}>
      <p className="corpus-claim">{record.claim}</p>
      <div className="corpus-record-meta">
        <Badges record={record} />
        {conflict && <span className="corpus-conflict-flag">differs across sources</span>}
        {dimmed && <span className="corpus-dimmed-note">overridden in this scenario</span>}
        <button
          type="button"
          className="corpus-why"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          Why · source
        </button>
      </div>
      {open && (
        <div className="corpus-detail">
          {typeof p.rationale_tldr === "string" && p.rationale_tldr && (
            <p><strong>Why:</strong> {p.rationale_tldr}</p>
          )}
          {typeof p.population_label === "string" && (
            <p><strong>Population:</strong> {p.population_label}</p>
          )}
          {typed && <TypedTable typed={typed} />}
          {typeof p.quote === "string" && (
            <blockquote>
              “{p.quote}”
              {typeof p.quote_locator === "string" && (
                <cite>{p.quote_locator}</cite>
              )}
            </blockquote>
          )}
          {source && (
            <p className="corpus-source-line">
              {onOpenSource ? (
                <button type="button" className="corpus-source-link"
                  onClick={() => onOpenSource(source.id)}>
                  {source.title}
                </button>
              ) : (
                source.title
              )}
              {source.url && (
                <>
                  {" · "}
                  <a href={source.url} target="_blank" rel="noreferrer">original</a>
                </>
              )}
              {typeof p.provenance_tier === "string" && (
                <span className="corpus-tier"> · {p.provenance_tier}</span>
              )}
            </p>
          )}
        </div>
      )}
    </article>
  );
}

function TypedSection({
  title,
  records,
  sources,
  onOpenSource,
}: {
  title: string;
  records: CorpusRecord[];
  sources: Map<string, CorpusSource>;
  onOpenSource: (id: string) => void;
}) {
  if (!records.length) return null;
  const sorted = [...records].sort((a, b) => {
    const ta = (a.payload.typed ?? {}) as Record<string, unknown>;
    const tb = (b.payload.typed ?? {}) as Record<string, unknown>;
    const ageA = typeof ta.age_min_months === "number" ? ta.age_min_months : 9999;
    const ageB = typeof tb.age_min_months === "number" ? tb.age_min_months : 9999;
    return ageA - ageB || a.hierarchy - b.hierarchy || b.rank - a.rank;
  });
  return (
    <section className="corpus-section">
      <h3>{title}</h3>
      {sorted.map((r) => (
        <RecordCard key={r.id} record={r} source={sources.get(r.sourceId)}
          onOpenSource={onOpenSource} />
      ))}
    </section>
  );
}

const TYPED_TITLES: Record<string, string> = {
  schedule: "Schedule",
  programme: "Screening programme",
  matrix_cell: "Matrix",
  dose_conversion: "Dose conversions",
  trigger_set: "Triggers / red flags",
  ordinal: "Scales",
  risk_table: "Absolute risks",
  menu: "Options (preference-sensitive)",
  abstention: "No guidance found",
};

function TopicPage({
  topic,
  onBack,
  onOpenSource,
}: {
  topic: string;
  onBack: () => void;
  onOpenSource: (id: string) => void;
}) {
  const { data, error, retry } = useAsync<TopicData>(
    () => api.corpusTopic({ topic }),
    [topic],
  );
  const [scenario, setScenario] = useState("general");
  const sources = useMemo(
    () => new Map((data?.sources ?? []).map((s) => [s.id, s])),
    [data],
  );
  if (error) return <LoadError error={error} retry={retry} onBack={onBack} />;
  if (!data) return <p className="state-msg" role="status">Loading…</p>;
  if (!data.records.length)
    return (
      <div className="corpus-page">
        <BackButton onBack={onBack} />
        <p className="state-msg">No records for {topicLabel(topic)} yet.</p>
      </div>
    );

  const scenarios = [...new Set(data.records.map((r) => r.scenario))].sort(
    (a, b) => (a === "general" ? -1 : b === "general" ? 1 : a.localeCompare(b)),
  );
  const active = scenarios.includes(scenario) ? scenario : "general";
  const view = scenarioView(data.records, active);
  const points = keyPoints(data.records, active);
  const conflictIds = new Set(data.conflicts.flatMap((c) => c.recordIds));
  const visibleRecs = [...view.scenarioRecords, ...view.generalRecords];
  const recommendations = visibleRecs.filter((r) => r.type === "recommendation");
  const byAction = new Map<string, CorpusRecord[]>();
  for (const r of recommendations) {
    const list = byAction.get(r.action ?? "other") ?? [];
    list.push(r);
    byAction.set(r.action ?? "other", list);
  }
  const typedTypes = Object.keys(TYPED_TITLES).filter((t) =>
    visibleRecs.some((r) => r.type === t),
  );
  const topicConflicts = data.conflicts.filter((c) =>
    c.recordIds.some((id) => visibleRecs.some((r) => r.id === id)),
  );

  return (
    <div className="corpus-page">
      <BackButton onBack={onBack} />
      <h2 className="corpus-title">{topicLabel(topic)}</h2>
      <p className="corpus-subtitle">
        {data.records.length} records · {data.sources.length} sources · HK first
      </p>
      {scenarios.length > 1 && (
        <div className="corpus-chips" role="group" aria-label="Scenario">
          {scenarios.map((s) => (
            <Chip key={s} small type="button" aria-pressed={active === s}
              className={active === s ? "corpus-chip--active" : undefined}
              onClick={() => setScenario(s)}>
              {scenarioLabel(s)}
            </Chip>
          ))}
        </div>
      )}
      {view.abstain ? (
        <p className="corpus-abstain" role="note">
          No {scenarioLabel(active).toLowerCase()} records in the corpus — do
          not assume the general recommendations apply here.
        </p>
      ) : (
        points.length > 0 && (
          <section className="corpus-keypoints" aria-label="Key points">
            <h3>Key points</h3>
            <ul>
              {points.map((r) => (
                <li key={r.id}>
                  {r.claim} <Badges record={r} />
                </li>
              ))}
            </ul>
          </section>
        )
      )}
      {topicConflicts.length > 0 && (
        <p className="corpus-conflict" role="note">
          Sources disagree on {topicConflicts.length}{" "}
          {topicConflicts.length === 1 ? "key" : "keys"} in this view —
          flagged below, never averaged.
        </p>
      )}
      {[...byAction.entries()].map(([action, recs]) => (
        <section key={action} className="corpus-section">
          <h3>{scenarioLabel(action)}</h3>
          {recs.map((r) => (
            <RecordCard key={r.id} record={r} source={sources.get(r.sourceId)}
              dimmed={view.overriddenIds.has(r.id)}
              conflict={conflictIds.has(r.id)}
              onOpenSource={onOpenSource} />
          ))}
        </section>
      ))}
      {typedTypes.map((t) => (
        <TypedSection key={t} title={TYPED_TITLES[t]!}
          records={visibleRecs.filter((r) => r.type === t)}
          sources={sources} onOpenSource={onOpenSource} />
      ))}
      <section className="corpus-section">
        <h3>References</h3>
        <ul className="corpus-refs">
          {data.sources.map((s) => (
            <li key={s.id}>
              <button type="button" className="corpus-source-link"
                onClick={() => onOpenSource(s.id)}>
                {s.title}
              </button>
              <span className="corpus-tier">
                {" "}· {s.jurisdiction ?? ""}{s.year ? ` ${s.year}` : ""}
              </span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

function SourcePage({
  sourceId,
  onBack,
  onOpenTopic,
}: {
  sourceId: string;
  onBack: () => void;
  onOpenTopic: (topic: string) => void;
}) {
  const { data, error, retry } = useAsync(
    () => api.corpusSource({ sourceId }),
    [sourceId],
  );
  if (error) return <LoadError error={error} retry={retry} onBack={onBack} />;
  if (!data) return <p className="state-msg" role="status">Loading…</p>;
  if (!data.source)
    return (
      <div className="corpus-page">
        <BackButton onBack={onBack} />
        <p className="state-msg">Source not found.</p>
      </div>
    );
  const byTopic = new Map<string, CorpusRecord[]>();
  for (const r of data.records) {
    const list = byTopic.get(r.topic) ?? [];
    list.push(r);
    byTopic.set(r.topic, list);
  }
  return (
    <div className="corpus-page">
      <BackButton onBack={onBack} />
      <h2 className="corpus-title">{data.source.title}</h2>
      <p className="corpus-subtitle">
        {data.source.jurisdiction ?? ""}
        {data.source.year ? ` · ${data.source.year}` : ""} ·{" "}
        {data.records.length} records
        {data.source.url && (
          <>
            {" · "}
            <a href={data.source.url} target="_blank" rel="noreferrer">original</a>
          </>
        )}
      </p>
      {data.source.note && <p className="corpus-note">{data.source.note}</p>}
      {[...byTopic.entries()].map(([topic, recs]) => (
        <section key={topic} className="corpus-section">
          <h3>
            <button type="button" className="corpus-source-link"
              onClick={() => onOpenTopic(topic)}>
              {topicLabel(topic)}
            </button>
          </h3>
          {recs.map((r) => (
            <RecordCard key={r.id} record={r} source={data.source ?? undefined} />
          ))}
        </section>
      ))}
    </div>
  );
}

function ScoreCalculator({ score, onBack }: { score: Score; onBack: () => void }) {
  const p = score.payload as {
    purpose?: string;
    population?: string;
    jurisdiction?: string;
    caveats?: string[];
    hk_applicability?: string;
    automatable?: boolean | number;
    items?: {
      label: string;
      kind?: string;
      options?: { label: string; points: number }[];
      points?: number;
    }[];
    bands?: ScoreBand[];
    source?: { title?: string; year?: number; url?: string };
    quote?: string;
  };
  const items = p.items ?? [];
  const [picked, setPicked] = useState<Record<number, number>>({});
  const total = Object.values(picked).reduce((a, b) => a + b, 0);
  const answered = Object.keys(picked).length;
  const band = answered ? bandForTotal(p.bands ?? [], total) : null;
  return (
    <div className="corpus-page">
      <BackButton onBack={onBack} />
      <h2 className="corpus-title">{score.name}</h2>
      {p.purpose && <p className="corpus-note">{p.purpose}</p>}
      <p className="corpus-subtitle">
        {[p.population, p.jurisdiction].filter(Boolean).join(" · ")}
      </p>
      {items.map((item, i) => (
        <fieldset key={i} className="corpus-score-item">
          <legend>{item.label}</legend>
          <div className="corpus-chips">
            {(item.options ?? [
              { label: "Yes", points: item.points ?? 1 },
              { label: "No", points: 0 },
            ]).map((opt) => (
              <Chip key={opt.label} small type="button"
                aria-pressed={picked[i] === opt.points && answered > 0 && i in picked}
                className={i in picked && picked[i] === opt.points ? "corpus-chip--active" : undefined}
                onClick={() => setPicked({ ...picked, [i]: opt.points })}>
                {opt.label} ({opt.points > 0 ? `+${opt.points}` : opt.points})
              </Chip>
            ))}
          </div>
        </fieldset>
      ))}
      <div className="corpus-score-total" role="status">
        <strong>Total {total}</strong>
        <span> · {answered}/{items.length} answered</span>
        {band && (
          <p>
            <strong>{band.label}</strong>
            {band.action ? ` — ${band.action}` : ""}
            {band.accuracy?.note ? ` (${band.accuracy.note})` : ""}
          </p>
        )}
      </div>
      {(p.bands ?? []).length > 0 && (
        <section className="corpus-section">
          <h3>Bands</h3>
          <ul className="corpus-refs">
            {(p.bands ?? []).map((b, i) => (
              <li key={i}>
                {b.min}–{b.max}: {b.label}
                {b.action ? ` — ${b.action}` : ""}
              </li>
            ))}
          </ul>
        </section>
      )}
      {p.hk_applicability && (
        <p className="corpus-note"><strong>HK:</strong> {p.hk_applicability}</p>
      )}
      {(p.caveats ?? []).map((c) => (
        <p key={c} className="corpus-note">{c}</p>
      ))}
      {p.source?.title && (
        <p className="corpus-subtitle">
          {p.source.title}
          {p.source.url && (
            <>
              {" · "}
              <a href={p.source.url} target="_blank" rel="noreferrer">original</a>
            </>
          )}
        </p>
      )}
    </div>
  );
}

function BackButton({ onBack }: { onBack: () => void }) {
  return (
    <button type="button" className="corpus-back" onClick={onBack}>
      ← Back
    </button>
  );
}

function LoadError({
  error,
  retry,
  onBack,
}: {
  error: string;
  retry: () => void;
  onBack?: () => void;
}) {
  return (
    <div className="corpus-page">
      {onBack && <BackButton onBack={onBack} />}
      <p className="state-msg" role="alert">{error}</p>
      <Button type="button" onClick={retry}>Retry</Button>
    </div>
  );
}

function initialView(): View {
  const hash = window.location.hash.replace(/^#/, "");
  const params = new URLSearchParams(hash);
  const topic = params.get("topic");
  if (topic) return { kind: "topic", topic };
  if (params.has("scores")) return { kind: "scores" };
  if (params.has("sources")) return { kind: "sources" };
  return { kind: "index" };
}

export function CorpusBrowser() {
  const [view, setView] = useState<View>(initialView);
  const [query, setQuery] = useState("");
  const index = useAsync<Index>(() => api.corpusIndex({}), []);
  const search = useAsync(
    () =>
      query.trim().length >= 2
        ? api.corpusSearch({ query: query.trim() })
        : Promise.resolve(null),
    [query],
  );

  if (view.kind === "topic")
    return (
      <TopicPage topic={view.topic}
        onBack={() => setView({ kind: "index" })}
        onOpenSource={(sourceId) => setView({ kind: "source", sourceId })} />
    );
  if (view.kind === "source")
    return (
      <SourcePage sourceId={view.sourceId}
        onBack={() => setView({ kind: "index" })}
        onOpenTopic={(topic) => setView({ kind: "topic", topic })} />
    );
  if (view.kind === "score")
    return (
      <ScoreCalculator score={view.score}
        onBack={() => setView({ kind: "scores" })} />
    );
  if (view.kind === "scores") return <ScoresIndex onBack={() => setView({ kind: "index" })}
    onOpen={(score) => setView({ kind: "score", score })} />;
  if (view.kind === "sources") return <SourcesIndex onBack={() => setView({ kind: "index" })}
    onOpen={(sourceId) => setView({ kind: "source", sourceId })} />;

  if (index.error) return <LoadError error={index.error} retry={index.retry} />;
  if (!index.data) return <p className="state-msg" role="status">Loading…</p>;
  const data = index.data;
  if (data.recordCount === 0)
    return (
      <div className="corpus-page">
        <p className="state-msg">
          Evidence corpus not seeded yet. Run{" "}
          <code>npm run seed:evidence</code> after deploying.
        </p>
      </div>
    );
  const searchSources = new Map(
    (search.data?.sources ?? []).map((s) => [s.id, s]),
  );
  return (
    <div className="corpus-page">
      <p className="corpus-subtitle">
        {data.recordCount.toLocaleString()} records · {data.sourceCount} sources
        {data.version ? ` · corpus ${data.version}` : ""}
      </p>
      <div className="corpus-chips">
        <Chip small type="button" onClick={() => setView({ kind: "scores" })}>
          Scores &amp; calculators ({data.scoreCount})
        </Chip>
        <Chip small type="button" onClick={() => setView({ kind: "sources" })}>
          Sources
        </Chip>
        <Chip small type="button"
          onClick={() => setView({ kind: "topic", topic: "dose_conversion" })}>
          Dose conversions
        </Chip>
        <Chip small type="button"
          onClick={() => setView({ kind: "topic", topic: "immunisation" })}>
          Immunisation schedule
        </Chip>
      </div>
      <TextField
        type="search"
        aria-label="Search evidence records"
        placeholder="Search records… (e.g. BP target CKD)"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      {search.data && (
        <section className="corpus-section" aria-label="Search results">
          <h3>{search.data.records.length} results</h3>
          {search.data.records.map((r) => (
            <RecordCard key={r.id} record={r}
              source={searchSources.get(r.sourceId)}
              onOpenSource={(sourceId) => setView({ kind: "source", sourceId })} />
          ))}
        </section>
      )}
      {!search.data && (
        <ul className="corpus-topics">
          {data.topics.map((t) => (
            <li key={t.topic}>
              <button type="button" className="corpus-topic-row"
                onClick={() => setView({ kind: "topic", topic: t.topic })}>
                <span>{topicLabel(t.topic)}</span>
                <span className="corpus-topic-meta">
                  {t.records}
                  {t.hkRecords > 0 ? ` · HK ${t.hkRecords}` : ""}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function ScoresIndex({
  onBack,
  onOpen,
}: {
  onBack: () => void;
  onOpen: (score: Score) => void;
}) {
  const { data, error, retry } = useAsync(() => api.corpusScores({}), []);
  if (error) return <LoadError error={error} retry={retry} onBack={onBack} />;
  if (!data) return <p className="state-msg" role="status">Loading…</p>;
  return (
    <div className="corpus-page">
      <BackButton onBack={onBack} />
      <h2 className="corpus-title">Scores &amp; calculators</h2>
      <ul className="corpus-topics">
        {data.scores.map((s) => (
          <li key={s.id}>
            <button type="button" className="corpus-topic-row"
              onClick={() => onOpen(s)}>
              <span>{s.name}</span>
              <span className="corpus-topic-meta">{s.topic ?? ""}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function SourcesIndex({
  onBack,
  onOpen,
}: {
  onBack: () => void;
  onOpen: (sourceId: string) => void;
}) {
  const { data, error, retry } = useAsync(() => api.corpusSources({}), []);
  if (error) return <LoadError error={error} retry={retry} onBack={onBack} />;
  if (!data) return <p className="state-msg" role="status">Loading…</p>;
  return (
    <div className="corpus-page">
      <BackButton onBack={onBack} />
      <h2 className="corpus-title">Sources</h2>
      <p className="corpus-subtitle">HK &gt; Global &gt; UK/US &gt; AUS &gt; EU</p>
      <ul className="corpus-topics">
        {data.sources.map((s) => (
          <li key={s.id}>
            <button type="button" className="corpus-topic-row"
              onClick={() => onOpen(s.id)}>
              <span>{s.title}</span>
              <span className="corpus-topic-meta">
                {s.jurisdiction ?? ""}{s.year ? ` ${s.year}` : ""} · {s.records}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
