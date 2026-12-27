import React, { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Store, idbBackend } from "./lib/store.js";
import { SyncController } from "./lib/syncController.js";
import { supabase, cloudConfigured } from "./lib/supabase.js";
import { supabaseRemote } from "./lib/sync.js";
import { withAutoSetup } from "./lib/cloudSetup.js";
import { getSession, onAuthChange, signOut } from "./lib/auth.js";
import { knownKanjiSet } from "./lib/personal.js";
import { setHaptics, setHapticStrength, tick, toggleOn, toggleOff, onIOS, canHaptic } from "./lib/haptics.js";
import { setAudioPrefs, unlockAudio } from "./lib/audio.js";
import { lockScroll } from "./lib/scrollLock.js";
import { startLiquidGlass, stopLiquidGlass } from "./lib/liquidGlass.js";
import { setSoundPrefs, unlockSound, renderPeak } from "./lib/sound.js";
import { FxLayer, DojoWatcher } from "./ui/Dojo.jsx";
import { applyKanjiFont } from "./lib/fonts.js";
import { AppCtx, PauseCtx, ConfirmSheet, Toasts, useToasts, Banner, scrollToTop } from "./ui/common.jsx";
import { Icon } from "./ui/icons.jsx";
import { Auth } from "./ui/Auth.jsx";
import { Onboarding } from "./ui/Onboarding.jsx";
import { Home } from "./ui/Home.jsx";
import { Study } from "./ui/Study.jsx";
import { Learn, LessonPlayer, PracticePlayer } from "./ui/Learn.jsx";
import { Practice } from "./ui/Practice.jsx";
import { ImportWizard } from "./ui/ImportWizard.jsx";
import { AnkiExport } from "./ui/AnkiExport.jsx";
import { WritingPlayer } from "./ui/Writing.jsx";
import { Reader } from "./ui/Reader.jsx";
import { Output } from "./ui/Output.jsx";
import PitchPractice from "./ui/PitchPractice.jsx";
import { Stats } from "./ui/Stats.jsx";
import { Settings } from "./ui/Settings.jsx";

// what bends light in the glass design, and how strongly (bezel: width of the curved rim in px, strength: how far
// light is shifted there in px, pre/post: ordinary CSS filters around the refraction)
const GLASS_RULES = [
  { sel: ".nav-inner", opts: { bezel: 22, strength: 18, pre: "blur(2px)", post: "saturate(1.5) brightness(1.06)" } },
  { sel: ".toast", opts: { bezel: 14, strength: 10, pre: "blur(6px)" } },
  { sel: ".sheet", opts: { bezel: 26, strength: 16, pre: "blur(10px)", post: "saturate(1.4)" } },
  { sel: ".result-sheet", opts: { bezel: 24, strength: 16, pre: "blur(5px)", post: "saturate(1.5)" } },
  { sel: ".study-top .icon-btn", opts: { bezel: 14, strength: 9, post: "saturate(1.4) brightness(1.08)" } },
  { sel: ".glass", opts: { bezel: 20, strength: 14, pre: "blur(2px)" } },
];

const TABS = [
  { id: "home", label: "Today", icon: "home" },
  { id: "learn", label: "Grammar", icon: "learn" },
  { id: "practice", label: "Practice", icon: "play" },
  { id: "stats", label: "Stats", icon: "stats" },
  { id: "settings", label: "Settings", icon: "settings" },
];

// The tab content stays mounted while a full-screen view is open (see PauseCtx).
const Tabs = memo(function Tabs({ tab }) {
  return (
    <>
      {tab === "home" && <Home />}
      {tab === "learn" && <Learn />}
      {tab === "practice" && <Practice />}
      {tab === "stats" && <Stats />}
      {tab === "settings" && <Settings />}
    </>
  );
});

function createRuntime() {
  const store = new Store(idbBackend());
  const sessionRef = { current: null };
  const remote = cloudConfigured ? withAutoSetup(supabaseRemote(supabase)) : null;
  const sync = new SyncController(store, () => (remote && sessionRef.current ? remote : null));
  return { store, sync, sessionRef };
}

function Splash({ text }) {
  return (
    <div className="welcome" style={{ alignItems: "center", textAlign: "center" }}>
      <div className="brand-kanji" lang="ja">言</div>
      {text && <p className="dim">{text}</p>}
    </div>
  );
}

async function resetCaches() {
  try {
    const regs = await navigator.serviceWorker.getRegistrations();
    await Promise.all(regs.map((r) => r.unregister()));
    const keys = await caches.keys();
    await Promise.all(keys.map((k) => caches.delete(k)));
  } catch { /* ignore */ }
  location.reload();
}

export default function App() {
  const rt = useRef(null);
  if (!rt.current) rt.current = createRuntime();
  const { store, sync, sessionRef } = rt.current;
  useSyncExternalStore(store.subscribe, store.getVersion);

  const [phase, setPhase] = useState("loading"); // loading | ready | fatal
  const [fatal, setFatal] = useState(null);
  const [session, setSession] = useState(null);
  const [recovery, setRecovery] = useState(false);
  const [tab, setTab] = useState("home");
  const [overlay, setOverlay] = useState(null);
  const [ownerPrompt, setOwnerPrompt] = useState(null);
  const [pulling, setPulling] = useState(false);
  const [confirmState, setConfirmState] = useState(null);
  const [known, setKnown] = useState(() => new Set());
  const [leaving, setLeaving] = useState(null); // overlay that is animating out (stays mounted, so it exits as you saw it)
  const leaveTimer = useRef(0);
  const overlayRef = useRef(null);
  const keyRef = useRef(0);
  const { items: toastItems, toast, dismiss } = useToasts();

  // ---- boot
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        await store.load();
        setHaptics(store.settings.haptics);
        // Let returning learners study immediately while auth refreshes in the background.
        // onAuthChange delivers INITIAL_SESSION even if the token refresh is slow.
        const s = store.settings.onboarded ? null : await getSession();
        sessionRef.current = s;
        if (!alive) return;
        setSession(s);
        setPhase("ready");
        window.__ntBooted = true;
        window.__ntStore = store;
        window.__ntSound = renderPeak; // for tests: render a sound offline and report its peak
        window.dispatchEvent(new Event("nt-booted"));
        try { navigator.storage?.persist?.(); } catch { /* ignore */ }
      } catch (e) {
        console.error("boot failed", e);
        if (alive) { setFatal(e); setPhase("fatal"); }
      }
    })();
    return () => { alive = false; };
  }, [store, sessionRef]);

  // ---- history-backed overlays
  // Closing keeps the same overlay mounted with an exit animation, instead of rebuilding it for the animation.
  const dismissOverlay = useCallback(() => {
    const cur = overlayRef.current;
    overlayRef.current = null;
    setOverlay(null);
    if (!cur) return;
    setLeaving(cur);
    clearTimeout(leaveTimer.current);
    leaveTimer.current = setTimeout(() => setLeaving((l) => (l === cur ? null : l)), 200);
  }, []);
  useEffect(() => {
    if (window.history.state && window.history.state.nt) window.history.replaceState(null, "");
    const onPop = () => dismissOverlay();
    window.addEventListener("popstate", onPop);
    return () => { window.removeEventListener("popstate", onPop); clearTimeout(leaveTimer.current); };
  }, [dismissOverlay]);
  const open = useCallback((o) => {
    const had = !!overlayRef.current;
    clearTimeout(leaveTimer.current); setLeaving(null);
    overlayRef.current = { ...o, key: ++keyRef.current };
    if (!had) window.history.pushState({ nt: 1 }, "");
    setOverlay(overlayRef.current);
  }, []);
  const close = useCallback(() => {
    if (!overlayRef.current) return;
    if (window.history.state && window.history.state.nt) window.history.back();
    else dismissOverlay();
  }, [dismissOverlay]);
  // the dock: tabs slide in from the side you moved towards, and the pill flows to its new place like a drop
  const tabIdx = Math.max(0, TABS.findIndex((t) => t.id === tab));
  const prevIdx = useRef(tabIdx);
  const [tabDir, setTabDir] = useState("");
  const pillRef = useRef(null);
  useLayoutEffect(() => {
    const from = prevIdx.current;
    prevIdx.current = tabIdx;
    if (from === tabIdx) return;
    setTabDir(tabIdx > from ? "r" : "l");
    const pill = pillRef.current;
    const reduced = document.documentElement.dataset.motion === "reduced" || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (!pill || reduced || !pill.animate) return;
    const vertical = window.matchMedia?.("(min-width: 900px)").matches;
    const at = (i, sx = 1, sy = 1) => (vertical ? `translateY(${i * 100}%) scale(${sy}, ${sx})` : `translateX(${i * 100}%) scale(${sx}, ${sy})`);
    const far = Math.abs(tabIdx - from);
    const stretch = 1 + Math.min(0.42, 0.16 + far * 0.08);
    pill.animate([
      { transform: at(from) },
      { transform: at(from + (tabIdx - from) * 0.42, stretch, 1 - (stretch - 1) * 0.45), offset: 0.38 },
      { transform: at(tabIdx, 0.94, 1.05), offset: 0.78 },
      { transform: at(tabIdx) },
    ], { duration: 420 + far * 40, easing: "cubic-bezier(0.3, 0.7, 0.2, 1)" });
  }, [tabIdx]);
  const glassLight = useCallback((e) => {
    const el = e.currentTarget;
    if (e.type === "pointerleave") { el.style.removeProperty("--mx"); return; }
    const r = el.getBoundingClientRect();
    el.style.setProperty("--mx", `${Math.round(((e.clientX - r.left) / r.width) * 100)}%`);
  }, []);

  const go = useCallback((t) => { setTab(t); scrollToTop(); }, []);
  useEffect(() => {
    document.body.style.overflow = overlay ? "hidden" : "";
  }, [overlay]);

  // ---- auth
  useEffect(() => {
    if (phase !== "ready") return undefined;
    const off = onAuthChange((event, s) => {
      if (event === "PASSWORD_RECOVERY") setRecovery(true);
      sessionRef.current = s;
      setSession((prev) => (prev?.user?.id === s?.user?.id && prev?.access_token === s?.access_token ? prev : s));
    });
    return off;
  }, [phase, sessionRef]);

  const uid = session?.user?.id || null;
  useEffect(() => {
    if (phase !== "ready") return;
    if (!uid) { sync.stop(); return; }
    const owner = store.meta.owner;
    const hasLocal = store.settings.onboarded || store.deckList().length > 0;
    if (owner === uid) { sync.start(); return; }
    if (!owner && !hasLocal) {
      store.setOwner(uid);
      setPulling(true);
      sync.start();
      sync.run().finally(() => setPulling(false));
      return;
    }
    setOwnerPrompt({ uid, mode: owner ? "other" : "merge" });
  }, [uid, phase, store, sync]);

  const resolveOwner = async (choice) => {
    const p = ownerPrompt;
    setOwnerPrompt(null);
    if (!p) return;
    if (choice === "cancel") { try { await signOut(); } catch { /* ignore */ } return; }
    if (choice === "replace") {
      setPulling(true);
      try { await store.resetAll(); } catch (e) { console.error(e); }
      store.setOwner(p.uid);
      sync.start();
      await sync.run();
      setPulling(false);
      return;
    }
    store.setOwner(p.uid);
    sync.start();
  };

  // ---- known kanji (drives furigana)
  useEffect(() => {
    if (phase !== "ready") return undefined;
    let t = null;
    const compute = () => {
      const next = knownKanjiSet(store);
      setKnown((prev) => (prev.size === next.size && [...next].every((k) => prev.has(k)) ? prev : next));
    };
    compute();
    const unsub = store.subscribe(() => { clearTimeout(t); t = setTimeout(compute, 1200); });
    return () => { clearTimeout(t); unsub(); };
  }, [phase, store]);

  // ---- persistence safety
  useEffect(() => {
    const flush = () => { store.flush(); };
    const vis = () => { if (document.visibilityState === "hidden") flush(); };
    document.addEventListener("visibilitychange", vis);
    window.addEventListener("pagehide", flush);
    return () => { document.removeEventListener("visibilitychange", vis); window.removeEventListener("pagehide", flush); };
  }, [store]);

  // ---- appearance
  const themeSetting = store.settings.theme;
  useEffect(() => {
    document.documentElement.dataset.theme = themeSetting || "dark";
    try { localStorage.setItem("nt-theme", themeSetting || "dark"); } catch { /* the opening animation falls back to dark */ }
    const apply = () => {
      const light = themeSetting === "light" || (themeSetting === "system" && window.matchMedia("(prefers-color-scheme: light)").matches);
      const color = light ? "#fbf7f3" : "#151413";
      window.__ntThemeColor = color; // the opening animation keeps the paper colour until it has finished
      if (!window.__ntSplashActive) document.querySelector('meta[name="theme-color"]')?.setAttribute("content", color);
    };
    apply();
    const mq = window.matchMedia("(prefers-color-scheme: light)");
    mq.addEventListener?.("change", apply);
    return () => mq.removeEventListener?.("change", apply);
  }, [themeSetting]);
  useEffect(() => { setHaptics(store.settings.haptics); }, [store.settings.haptics, store]);
  useEffect(() => { setHapticStrength(store.settings.hapticStrength || "normal"); }, [store.settings.hapticStrength]);
  useEffect(() => { setAudioPrefs({ autoplay: store.settings.autoplay, rate: store.settings.speechRate, voiceURI: store.settings.voiceURI }); }, [store.settings.autoplay, store.settings.speechRate, store.settings.voiceURI, store]);
  useEffect(() => {
    // the first tap unlocks audio and speech on iPhone so auto-play can work later
    const once = () => { unlockAudio(); document.removeEventListener("pointerdown", once, true); document.removeEventListener("click", once, true); };
    document.addEventListener("pointerdown", once, true);
    document.addEventListener("click", once, true);
    return () => { document.removeEventListener("pointerdown", once, true); document.removeEventListener("click", once, true); };
  }, []);
  const motionSetting = store.settings.motion;
  useEffect(() => {
    document.documentElement.dataset.motion = motionSetting === "reduced" ? "reduced" : "full";
    try { localStorage.setItem("nt-motion", motionSetting === "reduced" ? "reduced" : "full"); } catch { /* ignore */ }
  }, [motionSetting]);
  const surface = store.settings.surface === "glass" ? "glass" : "material";
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.surface = surface;
    if (surface === "glass") root.dataset.lg = startLiquidGlass(GLASS_RULES) ? "on" : "off";
    else { stopLiquidGlass(); delete root.dataset.lg; }
  }, [surface, phase]);
  const { sound: soundOn = true, music: musicOn = false, volume = 0.8 } = store.settings;
  useEffect(() => { setSoundPrefs({ sfx: soundOn !== false, music: !!musicOn, volume: volume ?? 0.8 }); }, [soundOn, musicOn, volume]);
  useEffect(() => {
    // browsers start audio suspended until a tap
    const evs = ["pointerup", "click", "keydown"];
    const off = () => evs.forEach((e) => document.removeEventListener(e, once, true));
    function once() { if (unlockSound()) off(); }
    evs.forEach((e) => document.addEventListener(e, once, true));
    return off;
  }, []);
  const kanjiFontSetting = store.settings.kanjiFont;
  useEffect(() => { applyKanjiFont(kanjiFontSetting || "mincho"); }, [kanjiFontSetting]);

  // a light tick under the finger for any control (anything with its own haptic opts out via data-haptic="none")
  useEffect(() => {
    if (!canHaptic) return undefined;
    const sel = 'button, [role="switch"], [role="tab"], a[href], summary, label.pick, .tilebtn';
    const h = (e) => {
      const el = e.target instanceof Element ? e.target.closest(sel) : null;
      if (!el || el.disabled || el.getAttribute("aria-disabled") === "true" || el.closest('[data-haptic="none"]')) return;
      // a switch rises when it turns on and falls when it turns off; the state is read before the tap changes it
      if (el.getAttribute("role") === "switch") { el.getAttribute("aria-checked") === "true" ? toggleOff() : toggleOn(); return; }
      tick();
    };
    // iPhone only plays the system tick from a completed tap; Android is quicker on press.
    const type = onIOS ? "click" : "pointerdown";
    document.addEventListener(type, h, true);
    return () => document.removeEventListener(type, h, true);
  }, []);

  // ---- update notice
  useEffect(() => {
    const onUpdate = () => toast("A new version is ready.", { ms: 0, action: { label: "Reload", run: () => window.location.reload() } });
    window.addEventListener("nt-update-ready", onUpdate);
    return () => window.removeEventListener("nt-update-ready", onUpdate);
  }, [toast]);

  const confirm = useCallback((options) => new Promise((resolve) => setConfirmState({ options, resolve })), []);

  const ctx = useMemo(() => ({
    store, sync, session, cloud: cloudConfigured, known, open, close, go, toast, confirm, resetCaches,
  }), [store, sync, session, known, open, close, go, toast, confirm]);

  // the page behind a full-screen view never scrolls
  useEffect(() => (overlay || leaving ? lockScroll() : undefined), [!!(overlay || leaving)]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- render
  if (phase === "loading") return <Splash />;
  if (phase === "fatal") {
    return (
      <div className="screen"><div className="welcome">
        <h1>Couldn't open local storage</h1>
        <p className="dim">The browser blocked access to its storage (private browsing or a full disk can cause this). Try a normal window, or free up space.</p>
        <pre className="card small" style={{ whiteSpace: "pre-wrap" }}>{String(fatal?.message || fatal)}</pre>
        <button className="btn btn-primary btn-lg" onClick={() => window.location.reload()}>Try again</button>
        <button className="btn btn-soft" onClick={resetCaches}>Reload with a fresh copy</button>
      </div></div>
    );
  }

  let body;
  if (recovery) {
    body = <div className="screen"><Auth recovery onDone={() => { setRecovery(false); toast("Password updated."); }} /></div>;
  } else if (pulling) {
    body = <Splash text="Loading your data…" />;
  } else if (!store.settings.onboarded) {
    body = <div className="screen"><Onboarding store={store} onFinish={() => { setTab("home"); scrollToTop(); }} onSignIn={() => open({ type: "auth" })} /></div>;
  } else {
    body = (
      <div className="app" inert={overlay ? "" : undefined} aria-hidden={overlay ? "true" : undefined}>
        <div className="app-scroll" data-dir={tabDir}>
          {store.saveError && <div style={{ position: "sticky", top: 0, zIndex: 40, padding: 8 }}><Banner kind="err" icon="warn">Can't save to this device (storage full or blocked). Export a backup from Settings.</Banner></div>}
          <PauseCtx.Provider value={!!overlay}><Tabs tab={tab} /></PauseCtx.Provider>
        </div>
        <nav className="nav" aria-label="Main">
            <div className="nav-inner" style={{ "--i": Math.max(0, TABS.findIndex((t) => t.id === tab)) }} onPointerMove={glassLight} onPointerLeave={glassLight}>
              <span className="nav-pill" aria-hidden="true" ref={pillRef} />
              {TABS.map((t) => (
                <button key={t.id} className="nav-item" aria-current={tab === t.id ? "page" : undefined} onClick={() => go(t.id)}>
                  <Icon name={t.icon} />
                  <span>{t.label}</span>
                </button>
              ))}
            </div>
          </nav>
      </div>
    );
  }

  return (
    <AppCtx.Provider value={ctx}>
      {body}
      {(overlay || leaving) && !recovery && (
        <div className={`overlay-wrap ${overlay ? "" : "out"}`} key={(overlay || leaving).key} inert={overlay ? undefined : ""}>
          <OverlayView o={overlay || leaving} close={close} open={open} />
        </div>
      )}
      {ownerPrompt && <OwnerSheet prompt={ownerPrompt} onChoose={resolveOwner} email={session?.user?.email} />}
      {confirmState && <ConfirmSheet options={confirmState.options} onResolve={(v) => { confirmState.resolve(v); setConfirmState(null); }} />}
      <Toasts items={toastItems} dismiss={dismiss} />
      {phase === "ready" && store.settings.onboarded && <DojoWatcher busy={!!overlay} />}
      <FxLayer />
    </AppCtx.Provider>
  );
}

function OverlayView({ o, close, open }) {
  switch (o.type) {
    case "study": return <Study key={o.key} opts={o.opts || {}} onClose={close} onOpen={open} />;
    case "lesson": return <LessonPlayer key={o.key} id={o.id} onClose={close} onOpen={open} />;
    case "mix": return <PracticePlayer key={o.key} mode="mix" onClose={close} />;
    case "review": return <PracticePlayer key={o.key} mode="review" onClose={close} />;
    case "sentences": return <PracticePlayer key={o.key} mode="sentences" onClose={close} />;
    case "testout": return <PracticePlayer key={o.key} mode="testout" unitId={o.unit} onClose={close} />;
    case "reader": return <Reader key={o.key} onClose={close} startId={o.id || null} />;
    case "output": return <Output key={o.key} onClose={close} />;
    case "pitch": return <PitchPractice key={o.key} onClose={close} />;
    case "write": return <WritingPlayer key={o.key} items={o.items || []} onClose={close} />;
    case "import": return <ImportWizard key={o.key} onClose={close} onOpen={(n) => open(n)} />;
    case "ankiExport": return <AnkiExport key={o.key} onClose={close} />;
    case "auth": return <div className="fullscreen" key={o.key}><Auth onDone={close} onSkip={close} skipLabel="Not now" /></div>;
    default: return null;
  }
}

function OwnerSheet({ prompt, onChoose, email }) {
  const merge = prompt.mode === "merge";
  return (
    <div className="scrim" style={{ zIndex: 90 }}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label="Account data">
        <div className="sheet-grab" />
        <h2>{merge ? "Combine with your account?" : "This device has another account's data"}</h2>
        <div className="stack" style={{ marginTop: 12 }}>
          <p className="dim">
            {merge
              ? `You signed in as ${email || "your account"}. This device already has study data. You can combine it with your account (nothing is lost), or replace it with what is saved in your account.`
              : `The data on this device belongs to a different account. To protect both accounts, replace it with the data from ${email || "this account"}, or cancel and sign out.`}
          </p>
          {merge && <button className="btn btn-primary btn-block" onClick={() => onChoose("merge")}>Combine both</button>}
          <button className={`btn btn-block ${merge ? "btn-soft" : "btn-primary"}`} onClick={() => onChoose("replace")}>Replace with account data</button>
          <button className="btn btn-ghost btn-block" onClick={() => onChoose("cancel")}>Cancel and sign out</button>
        </div>
      </div>
    </div>
  );
}
