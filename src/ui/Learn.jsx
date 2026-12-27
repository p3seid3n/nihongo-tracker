import React, { useEffect, useMemo, useState } from "react";
import { Icon } from "./icons.jsx";
import { Furi, Sentence } from "./Furi.jsx";
import { Rich, ExerciseRunner } from "./Exercises.jsx";
import { useApp, useNow, PageHead, plural, Sheet } from "./common.jsx";
import { InkWord, Hanko } from "./Ink.jsx";
import { Samurai, SessionXp, dojoFor } from "./Dojo.jsx";
import * as fx from "../lib/fx.js";
import { UNITS, LESSONS, LESSON_BY_ID, SOURCE, taeKimUrl } from "../content/lessons.js";
import { LessonTable } from "./LessonTable.jsx";
import { buildLessonExercises, buildReviewExercises, lessonExamples } from "../lib/exercises.js";
import { buildSentenceSession } from "../lib/sentenceEx.js";
import { mulberry32, shuffle } from "../content/generators.js";
import { learnedPool, mixedRound } from "../lib/mixed.js";
import { makeWeight } from "../lib/personal.js";
import { currentRetrievability } from "../lib/fsrs.js";
import { dayStart, fmtSpan } from "../lib/time.js";
import * as hap from "../lib/haptics.js";
import { loadResume, saveResume, clearResume } from "../lib/resume.js";

let allEnglish = null;
function makeCtx(store) {
  const rng = mulberry32((Math.random() * 2 ** 31) | 0);
  if (!allEnglish) allEnglish = LESSONS.flatMap((l) => lessonExamples(l).map((e) => e[1]));
  return { rng, weight: makeWeight(store), extraEngs: shuffle(rng, allEnglish).slice(0, 40) };
}

const isDue = (rec, now) => !!rec && !!rec.done && !!rec.due && dayStart(rec.due) <= dayStart(now);

// ---------------------------------------------------------------------------
// The path
export function Learn() {
  const { store, open, go } = useApp();
  const now = useNow(60000);
  const [unitSheet, setUnitSheet] = useState(null);
  const done = LESSONS.filter((l) => store.lessons[l.id]?.done).length;
  const due = LESSONS.filter((l) => isDue(store.lessons[l.id], now));
  const version = store.getVersion();
  const words = useMemo(() => learnedPool(store).words.length, [store, version]);
  const next = LESSONS.find((l) => !store.lessons[l.id]?.done);

  return (
    <div className="page">
      <PageHead title="Grammar" right={<span className="chip">{done} / {LESSONS.length}</span>} />
      <div className="row-wrap">
        <button className="btn btn-tonal" disabled={!done} onClick={() => open({ type: "review" })}><Icon name="refresh" /> Review{due.length ? ` (${due.length} due)` : ""}</button>
        <button className="btn btn-soft" onClick={() => go("practice")}><Icon name="play" /> More practice</button>
      </div>

      {(words > 0 || done > 0) && (
        <button className="mix-banner" onClick={() => open({ type: "mix" })}>
          <span className="mix-seal" lang="ja">練</span>
          <span className="grow"><strong>Daily mix</strong>
            <small>{[words && plural(words, "word"), done && plural(done, "topic")].filter(Boolean).join(" · ")} in rotation</small>
          </span>
          <span className="mix-play"><Icon name="play" /></span>
        </button>
      )}

      <div className="path">
        {UNITS.map((u) => {
          const ls = LESSONS.filter((l) => l.unit === u.id);
          const d = ls.filter((l) => store.lessons[l.id]?.done).length;
          return (
            <section key={u.id}>
              <div className="unit-head">
                <div className="spread">
                  <div><h2>{u.title}</h2><div className="meta">{u.blurb}</div></div>
                  <button className="icon-btn" aria-label={`Options for ${u.title}`} onClick={() => setUnitSheet(u)}><Icon name="list" /></button>
                </div>
                <div className="bar"><i style={{ width: `${(d / ls.length) * 100}%` }} /></div>
                <div className="tiny faint">{d} of {ls.length} lessons · Tae Kim ch. {u.ref.replace(/^Chapters? /, "")}</div>
              </div>
              <div className="nodes">
                {ls.map((l) => {
                  const rec = store.lessons[l.id];
                  const isDone = !!rec?.done;
                  const isNext = next && next.id === l.id;
                  const R = isDone ? currentRetrievability(rec, now) : 0;
                  const dueNow = isDue(rec, now);
                  return (
                    <button key={l.id} className={`node ${isDone ? "done" : isNext ? "available" : ""}`} onClick={() => open({ type: "lesson", id: l.id })}>
                      <span className="node-dot">
                        {isDone && <svg className="ring-svg" viewBox="0 0 70 70"><circle cx="35" cy="35" r="31" stroke="var(--s4)" /><circle cx="35" cy="35" r="31" stroke="var(--sage)" strokeDasharray={2 * Math.PI * 31} strokeDashoffset={2 * Math.PI * 31 * (1 - Math.max(0.05, R || 0.05))} /></svg>}
                        {isDone ? <Icon name="check" size={26} /> : isNext ? <Icon name="play" size={24} /> : <span>{l.index + 1}</span>}
                      </span>
                      <span className="grow">
                        <div className="t">{l.title}</div>
                        <div className="s"><span lang="ja">{l.jp}</span> · {isDone ? (dueNow ? "Review due" : `Recall ${Math.round(R * 100)}%`) : l.blurb}</div>
                      </span>
                      {dueNow && <span className="chip chip-primary">Due</span>}
                    </button>
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>

      <p className="tiny faint">Lesson order follows <a href={SOURCE.url} target="_blank" rel="noreferrer">{SOURCE.name}</a> ({SOURCE.license}). Explanations and practice sentences are written for this app.</p>

      {unitSheet && <UnitSheet unit={unitSheet} onClose={() => setUnitSheet(null)} />}
    </div>
  );
}

function UnitSheet({ unit, onClose }) {
  const { store, open, confirm, toast } = useApp();
  const ls = LESSONS.filter((l) => l.unit === unit.id);
  const pending = ls.filter((l) => !store.lessons[l.id]?.done);
  return (
    <Sheet title={unit.title} onClose={onClose}>
      <p className="dim">{unit.blurb}</p>
      <button className="btn btn-tonal btn-block" disabled={!pending.length} onClick={() => { onClose(); open({ type: "testout", unit: unit.id }); }}>
        <Icon name="target" /> Test out of this unit
      </button>
      <p className="hint">Answer a mixed set. Score 80% or more and all {pending.length} remaining lessons count as known.</p>
      <button className="btn btn-soft btn-block" disabled={!pending.length} onClick={async () => {
        const ok = await confirm({ title: "Mark unit as known?", body: `${plural(pending.length, "lesson")} will count as learned. They return for a quick refresher over the next days.`, confirm: "Mark as known" });
        if (ok) { store.markLessonsDone(pending.map((l) => l.id)); toast("Marked as known"); onClose(); }
      }}>I already know this unit</button>
    </Sheet>
  );
}

// ---------------------------------------------------------------------------
// Lesson player
export function LessonPlayer({ id, onClose, onOpen }) {
  const { store, toast } = useApp();
  const lesson = LESSON_BY_ID[id];
  const key = `lesson:${id}`;
  // carry on where you left this lesson: the page you were reading, or the exercise you were on
  const [saved] = useState(() => loadResume(key));
  const [stage, setStage] = useState(() => (saved && saved.stage === "practice" && saved.exs ? "practice" : "learn"));
  const [page, setPage] = useState(() => (saved && saved.stage === "learn" ? saved.page || 0 : 0));
  const [dir, setDir] = useState("fwd");
  const [exs, setExs] = useState(() => (saved && saved.stage === "practice" ? saved.exs : null));
  const [runState, setRunState] = useState(() => (saved && saved.stage === "practice" ? saved.run || null : null));
  const [runKey, setRunKey] = useState(0);
  const [err, setErr] = useState("");
  const [result, setResult] = useState(null);
  const [startXp] = useState(() => { try { return dojoFor(store).xp; } catch { return 0; } });
  useEffect(() => { if (saved && (saved.stage === "practice" || saved.page > 0)) toast("Picked up where you left off"); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (stage === "learn") saveResume(key, { stage: "learn", page }); }, [stage, page]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!lesson) return <Shell onClose={onClose}><div className="lesson-body"><p>This lesson doesn't exist any more.</p><button className="btn btn-primary" onClick={onClose}>Back</button></div></Shell>;

  const startPractice = () => {
    try {
      const list = buildLessonExercises(lesson, makeCtx(store));
      if (!list.length) throw new Error("no exercises");
      setExs(list); setRunState(null); setRunKey((k) => k + 1); setStage("practice"); setErr("");
      saveResume(key, { stage: "practice", exs: list, run: null });
    } catch (e) {
      console.error(e);
      setErr("Couldn't build practice for this lesson. Try again.");
    }
  };

  const finish = (r) => {
    const acc = r.total ? r.correct / r.total : 0;
    const first = !store.lessons[id]?.done;
    const rec = store.recordLesson(id, acc, { first });
    store.logLesson(id, acc, r.ms);
    clearResume(key);
    setResult({ acc, rec, passed: acc >= 0.6, r });
    setStage("result");
    if (acc >= 0.6) fx.finish({ big: true }); else hap.lesson();
  };

  if (stage === "practice") {
    return (
      <Shell>
        <ExerciseRunner key={runKey} exercises={exs} resume={runState} onFinish={finish} onClose={onClose} title={lesson.title}
          onProgress={(run) => saveResume(key, { stage: "practice", exs, run })}
          onRestart={startPractice} />
      </Shell>
    );
  }

  if (stage === "result") {
    const idx = LESSONS.findIndex((l) => l.id === id);
    const nextL = LESSONS[idx + 1];
    return (
      <Shell onClose={onClose}>
        <div className="lesson-body" style={{ alignItems: "center", textAlign: "center", paddingTop: 40 }}>
          {store.settings.mascot !== false && <Samurai mood={result.passed ? "cheer" : "sad"} size={80} />}
          <div className="big jp ink-host" lang="ja" style={{ fontSize: "3.4rem", color: result.passed ? "var(--primary)" : "var(--rose)" }}><InkWord>{result.acc >= 1 ? "完璧" : result.passed ? "合格" : "もう一度"}</InkWord>{result.passed && <Hanko className="hanko-corner" size={30} delay={230} />}</div>
          <h1>{result.passed ? "Lesson complete" : "Almost there"}</h1>
          <SessionXp startXp={startXp} />
          <div className="stat-row">
            <div className="stat"><b>{Math.round(result.acc * 100)}%</b><span>correct first try</span></div>
            <div className="stat"><b>{result.r.correct}/{result.r.total}</b><span>exercises</span></div>
            <div className="stat"><b>{fmtSpan(Math.max(0, result.rec.due - Date.now()))}</b><span>until refresher</span></div>
          </div>
          {!result.passed && <p className="dim">Read the lesson once more, then try again. You need 60% to move on.</p>}
          <div className="stack" style={{ width: "100%", marginTop: "auto" }}>
            {result.passed && nextL && <button className="btn btn-primary btn-lg btn-block" onClick={() => onOpen({ type: "lesson", id: nextL.id })}>Next: {nextL.title}</button>}
            <button className={`btn btn-block ${result.passed && nextL ? "btn-soft" : "btn-primary btn-lg"}`} onClick={startPractice}>Practice again</button>
            {!result.passed && <button className="btn btn-soft btn-block" onClick={() => { setStage("learn"); setPage(0); setDir("back"); }}>Read the lesson again</button>}
            <button className="btn btn-ghost btn-block" onClick={onClose}>Done</button>
          </div>
        </div>
      </Shell>
    );
  }

  const pages = lesson.pages || [];
  const source = store.settings.explain === "taekim" ? "taekim" : "kotoba";
  const p = pages[page];
  const last = page >= pages.length - 1;
  const goPage = (n) => { setDir(n > page ? "fwd" : "back"); setPage(n); };
  const setSource = (v) => { if (v !== source) { store.updateSettings({ explain: v }); setDir("fwd"); setPage(0); hap.tap(); } };
  return (
    <Shell onClose={onClose}>
      <div className="lesson-top">
        <button className="icon-btn" onClick={onClose} aria-label="Close lesson"><Icon name="close" /></button>
        <div className="grow"><div className="dots">{(source === "taekim" ? [0] : pages).map((_, i) => <i key={i} className={i === page ? "on" : i < page ? "past" : ""} />)}</div></div>
        <button className="btn btn-ghost btn-sm" onClick={startPractice}>Skip to practice</button>
      </div>
      <div className="lesson-body" key={`${source}:${page}`} data-dir={dir}>
        {page === 0 && (<div className="stack" style={{ gap: 4 }}><span className="chip chip-primary" style={{ alignSelf: "flex-start" }}>Tae Kim §{lesson.ref}</span><h1>{lesson.title}</h1><div className="dim jp" lang="ja" style={{ fontSize: "1.1rem" }}>{lesson.jp}</div></div>)}
        {page === 0 && (
          <div className="src-toggle" role="tablist" aria-label="Explanation">
            <button role="tab" aria-selected={source === "kotoba"} className={source === "kotoba" ? "on" : ""} onClick={() => setSource("kotoba")}>Kotoba</button>
            <button role="tab" aria-selected={source === "taekim"} className={source === "taekim" ? "on" : ""} onClick={() => setSource("taekim")}>Tae Kim</button>
          </div>
        )}
        {source === "taekim" ? (
          <TaeKimPanel lesson={lesson} />
        ) : p && (
          <>
            <h2>{p.h}</h2>
            <div className="prose">{(p.p || []).map((t, i) => <p key={i}><Rich text={t} /></p>)}</div>
            {(p.tables || []).map((t, i) => <LessonTable key={i} t={t} />)}
            {(p.ex || []).map((e, i) => (
              <div className="ex-card" key={i}>
                <Sentence jp={e[0]} />
                <span className="en">{e[1]}</span>
                {e[2] && <span className="note"><Rich text={e[2]} /></span>}
              </div>
            ))}
          </>
        )}
        {err && <p className="error-text">{err}</p>}
      </div>
      <div className="lesson-foot">
        <div className="row">
          {page > 0 && source === "kotoba" && <button className="btn btn-soft" onClick={() => goPage(page - 1)}>Back</button>}
          <button className="btn btn-primary btn-lg grow" onClick={() => (last || source === "taekim" ? startPractice() : goPage(page + 1))}>{last || source === "taekim" ? "Start practice" : "Continue"}</button>
        </div>
      </div>
    </Shell>
  );
}

/** Tae Kim's own explanation lives on his site: we link to the exact section instead of copying his text. */
function TaeKimPanel({ lesson }) {
  const topics = (lesson.pages || []).map((pg) => pg.h);
  return (
    <>
      <div className="prose">
        <p>This lesson follows <strong>section {lesson.ref}</strong> of {SOURCE.name}. His explanation is on his website, so open it there and come back for the practice.</p>
      </div>
      <a className="btn btn-tonal btn-block" href={taeKimUrl(lesson.id)} target="_blank" rel="noreferrer noopener"><Icon name="book" /> Read it on guidetojapanese.org</a>
      <div className="ex-card">
        <b>Topics in this lesson</b>
        <ul className="plain-list">{topics.map((h, i) => <li key={i}>{h}</li>)}</ul>
      </div>
      <p className="hint">Needs an internet connection. Tae Kim's text is licensed {SOURCE.license}. Switch back to “Kotoba” for the explanation written for this app, with tables and examples that match the practice.</p>
    </>
  );
}

function Shell({ children }) {
  return <div className="fullscreen"><div className="study">{children}</div></div>;
}

// ---------------------------------------------------------------------------
// Mixed practice: grammar review, test-out and sentence reading
export function PracticePlayer({ mode, unitId, onClose }) {
  const { store, toast } = useApp();
  const key = `practice:${mode === "mix" ? "mix:" + store.meta.deviceId : mode}${unitId ? ":" + unitId : ""}`;
  const [saved] = useState(() => loadResume(key));
  useEffect(() => { if (saved) toast("Picked up where you left off"); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const [restarts, setRestarts] = useState(0);
  const [state, setState] = useState(() => (saved && saved.list && saved.list.length ? { list: saved.list, cursor: saved.cursor, lessons: saved.lessons ? saved.lessons.map((lid) => LESSON_BY_ID[lid]).filter(Boolean) : undefined, run: saved.run } : build()));
  function build() {
    const ctx = makeCtx(store);
    try {
      if (mode === "mix") return mixedRound(store, ctx);
      if (mode === "sentences") return { list: buildSentenceSession(store, ctx.rng, { n: 10 }).list };
      if (mode === "testout") {
        const ls = LESSONS.filter((l) => l.unit === unitId);
        return { list: buildReviewExercises(ls, ctx, 10), lessons: ls };
      }
      const doneLs = LESSONS.filter((l) => store.lessons[l.id]?.done);
      const dueLs = doneLs.filter((l) => isDue(store.lessons[l.id], Date.now()));
      const src = [...shuffle(ctx.rng, dueLs), ...shuffle(ctx.rng, doneLs.filter((l) => !dueLs.includes(l)))].slice(0, 8);
      return { list: buildReviewExercises(src, ctx, 8) };
    } catch (e) { console.error(e); return { list: [] }; }
  }
  const restart = () => { clearResume(key); setState(build()); setRestarts((n) => n + 1); };
  const [result, setResult] = useState(null);
  const [startXp, setStartXp] = useState(() => { try { return dojoFor(store).xp; } catch { return 0; } });

  const finish = (r) => {
    const acc = r.total ? r.correct / r.total : 0;
    let note = "";
    let passed = true;
    if (mode === "mix") {
      store.markPractice("practice", "mix", { ms: r.ms, cursor: state.cursor, accuracy: acc });
      note = "Your next mix continues through the rotation. Card due dates stay the same.";
    } else if (mode === "review") {
      for (const [lid, b] of Object.entries(r.byLesson)) if (LESSON_BY_ID[lid]) store.recordLesson(lid, b.correct / b.total);
    } else if (mode === "testout") {
      passed = acc >= 0.8;
      if (passed) {
        const ids = state.lessons.filter((l) => !store.lessons[l.id]?.done).map((l) => l.id);
        store.markLessonsDone(ids);
        note = `${plural(ids.length, "lesson")} marked as known.`;
      } else note = "You need 80% to skip this unit. The lessons are waiting for you.";
    }
    if (mode !== "mix") store.logLesson(mode, acc, r.ms);
    clearResume(key);
    setResult({ acc, passed, note, r });
    if (passed) fx.finish({ big: mode !== "sentences" }); else hap.done();
  };

  if (!state.list.length) {
    return (
      <Shell>
        <div className="lesson-body" style={{ alignItems: "center", textAlign: "center", paddingTop: 60 }}>
          <h1>Nothing to practise yet</h1>
          <p className="dim">{mode === "sentences" ? "Study a few vocabulary cards that have example sentences first." : "Complete a lesson first."}</p>
          <button className="btn btn-primary btn-lg" onClick={onClose}>Back</button>
        </div>
      </Shell>
    );
  }
  if (result) {
    return (
      <Shell>
        <div className="lesson-body" style={{ alignItems: "center", textAlign: "center", paddingTop: 40 }}>
          {store.settings.mascot !== false && <Samurai mood={result.passed ? "cheer" : "sad"} size={80} />}
          <div className="big jp ink-host" lang="ja" style={{ fontSize: "3.4rem", color: result.passed ? "var(--primary)" : "var(--rose)" }}><InkWord>{result.passed ? "完了" : "残念"}</InkWord>{result.passed && <Hanko className="hanko-corner" size={30} delay={230} />}</div>
          <h1>{mode === "testout" ? (result.passed ? "Unit skipped" : "Not this time") : "Practice complete"}</h1>
          <SessionXp startXp={startXp} />
          <div className="stat-row">
            <div className="stat"><b>{Math.round(result.acc * 100)}%</b><span>correct first try</span></div>
            <div className="stat"><b>{result.r.correct}/{result.r.total}</b><span>exercises</span></div>
            <div className="stat"><b>{Math.max(1, Math.round(result.r.ms / 60000))}</b><span>min</span></div>
          </div>
          {result.note && <p className="dim">{result.note}</p>}
          {mode === "mix" && <button className="btn btn-tonal btn-lg btn-block" onClick={() => { setStartXp(dojoFor(store).xp); restart(); setResult(null); }}>Next mix</button>}
          <button className="btn btn-primary btn-lg btn-block" style={{ marginTop: "auto" }} onClick={onClose}>Done</button>
        </div>
      </Shell>
    );
  }
  return (
    <Shell>
      <ExerciseRunner key={restarts} exercises={state.list} resume={restarts ? null : state.run} onFinish={finish} onClose={onClose} title={mode === "mix" ? "Daily mix" : mode === "sentences" ? "Sentences" : mode === "testout" ? "Test out" : "Review"}
        onProgress={(run) => saveResume(key, { list: state.list, cursor: state.cursor, lessons: state.lessons ? state.lessons.map((l) => l.id) : undefined, run })}
        onRestart={restart} />
    </Shell>
  );
}
