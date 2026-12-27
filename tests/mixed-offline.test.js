import { it, expect, vi, afterEach } from "vitest";
import { Store, memoryBackend } from "../src/lib/store.js";
import { memoryRemote } from "../src/lib/sync.js";
import { SyncController } from "../src/lib/syncController.js";
import { recentRecall, weakSpots, buildSession } from "../src/lib/queue.js";
import { dayStart, monthKey, DAY } from "../src/lib/time.js";
import { mixedRound, learnedPool } from "../src/lib/mixed.js";
import { LESSONS } from "../src/content/lessons.js";
import { mulberry32 } from "../src/content/generators.js";
import { REVIEW } from "../src/lib/fsrs.js";

async function fixture() {
  const store = new Store(memoryBackend(), { autosave: false });
  await store.load();
  const content = {};
  for (let i = 0; i < 28; i++) content["d." + i] = { f: "語" + i, r: "ご", m: "word " + i, o: i };
  store.addDeck({ id: "d", kind: "vocab" }, content);
  store.markKnown("d", 27);
  store.toggleSuspend("d.1");
  return store;
}

it("rotates through every completed topic and all learned, active words without moving card due dates", async () => {
  const s = await fixture();
  s.markLessonsDone(LESSONS.map((l) => l.id));
  const before = JSON.stringify(s.prog);
  const words = new Set(), topics = new Set(), kinds = new Set();
  const ctx = { rng: mulberry32(7), weight: () => 1 };
  for (let i = 0; i < Math.ceil(Math.max(LESSONS.length, 26) / 5); i++) {
    const { list, cursor } = mixedRound(s, ctx);
    expect(new Set(list.map((x) => x.id)).size).toBe(10);
    for (const x of list) {
      kinds.add(x.kind);
      if (x.card) words.add(x.card.id);
      else topics.add(x.lessonId);
    }
    s.markPractice("practice", "mix", { cursor });
  }
  expect(words).toEqual(new Set(learnedPool(s).words.map((w) => w.id)));
  expect(words.size).toBe(26);
  expect(words.has("d.1")).toBe(false);
  expect(topics).toEqual(new Set(LESSONS.map((l) => l.id)));
  expect(kinds).toEqual(new Set(["build", "choose", "recall"]));
  expect(JSON.stringify(s.prog)).toBe(before);
});

it("counts each miss once and includes short months", async () => {
  const s = await fixture();
  const now = new Date(2026, 2, 1, 12).getTime();
  s.prog.d["d.0"].due = now + DAY;
  const miss = [now - DAY, "d.0", 1, 100, REVIEW];
  s.log[monthKey(miss[0])] = [miss];
  expect(recentRecall(s, now).n).toBe(1);
  expect(weakSpots(s, now - DAY)).toEqual([]);
  s.log[monthKey(miss[0])].push([miss[0] - 100, ...miss.slice(1)]);
  expect(weakSpots(s, now)).toEqual(["d.0"]);
});

it("keeps a recall learning step even if the due recognition sibling is buried", async () => {
  const s = await fixture();
  const now = Date.now();
  s.prog.d["d.0"].due = dayStart(now);
  s.reviewCard("d.0~p", 3, 20, now - DAY);
  s.reviewCard("d.0~p", 1, 20, now);
  const session = buildSession(s, now);
  expect(session.learning).toContain("d.0~p");
  expect(session.main).not.toContain("d.0");
});

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it("resumes after reconnect and retries a failed upload and edits during a push", async () => {
  vi.useFakeTimers();
  const s = await fixture();
  const remote = memoryRemote();
  const controller = new SyncController(s, () => remote);
  vi.stubGlobal("navigator", { onLine: false });
  controller.start();
  await vi.advanceTimersByTimeAsync(250);
  expect(controller.status).toBe("offline");
  navigator.onLine = true;
  const list = remote.list;
  remote.list = vi.fn().mockRejectedValueOnce(new Error("timeout")).mockImplementation(list);
  const put = remote.put.bind(remote);
  let changed = false;
  remote.put = async (...args) => {
    const result = await put(...args);
    if (!changed && args[0] === "prog:d") {
      changed = true;
      s.reviewCard("d.0", 3);
    }
    return result;
  };
  controller._onOnline();
  await vi.advanceTimersByTimeAsync(300);
  expect(controller.status).toBe("error");
  await vi.advanceTimersByTimeAsync(2000);
  expect(controller.status).toBe("idle");
  await vi.advanceTimersByTimeAsync(1000);
  expect(controller.status).toBe("ok");
  expect(remote.rows.get("prog:d").data["d.0"]).toEqual(s.rec("d.0"));
  expect(controller.pending()).toBe(false);
  controller.stop();
});

it("honors a zero review cap and keeps deferred reviews out of weak spots", async () => {
  const s = await fixture();
  const now = Date.now();
  s.updateSettings({ maxReviews: 0 });
  s.prog.d["d.0"].due = now;
  s.log[monthKey(now)] = [1, 2].map((n) => [now - n, "d.0", 1, 10, REVIEW]);
  expect(buildSession(s, now).main).not.toContain("d.0");
  expect(weakSpots(s, now)).not.toContain("d.0");
});
