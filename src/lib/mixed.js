// Free practice is separate from scheduled FSRS reviews. Store the last IDs, not
// array offsets, so adding a deck doesn't reset progress through existing words.
import { LESSONS } from "../content/lessons.js";
import { shuffle } from "../content/generators.js";
import { NEW } from "./fsrs.js";
import { buildReviewExercises } from "./exercises.js";
import { plainOf } from "./jp.js";

export const MIX = "practice.mix";

export function learnedPool(store) {
  const words = [];
  for (const d of store.deckList()) {
    if (d.enabled === false || d.kind !== "vocab") continue;
    for (const [id, rec] of Object.entries(store.prog[d.id] || {})) {
      const c = store.content[d.id]?.[id];
      if (!c?.f || !rec || rec.st === NEW || rec.sus) continue;
      const m = String(c.m || "").trim();
      const r = String(c.r || "").trim();
      if (m || r) words.push({ id, f: plainOf(c.f), r, m });
    }
  }
  words.sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  return { words, topics: LESSONS.filter((l) => store.lessons[l.id]?.done) };
}

function take(items, after, count) {
  const start = items.findIndex((x) => x.id === after) + 1;
  return Array.from({ length: Math.min(items.length, count) }, (_, i) => items[(start + i) % items.length]);
}

export function mixedRound(store, ctx) {
  const { words, topics } = learnedPool(store);
  const prev = store.lessons[MIX] || {};
  const selected = take(words, prev.word, topics.length ? 5 : 10);
  const lessons = take(topics, prev.topic, 10 - selected.length);
  const grammar = buildReviewExercises(lessons, ctx, lessons.length ? 10 - selected.length : 0);
  const vocab = selected.map((card, i) => {
    const base = { id: "word:" + card.id, lessonId: MIX, card, recap: { jp: card.f, en: card.m } };
    // Avoid ambiguous choices for homographs. Alternate recognition and typed recall.
    if (card.m && (i + (prev.tries || 0)) % 2 === 0) {
      const wrong = new Set();
      const start = Math.floor(ctx.rng() * words.length);
      for (let j = 0; j < words.length; j++) {
        const other = words[(start + j) % words.length];
        if (other.f !== card.f && other.m && other.m !== card.m) wrong.add(other.m);
        if (wrong.size === 12) break;
      }
      if (wrong.size >= 2) {
        const options = [card.m, ...shuffle(ctx.rng, [...wrong]).slice(0, 3)]
          .map((text, j) => ({ text, correct: !j, id: "a" + j }));
        return { ...base, kind: "choose", instruction: "Choose the meaning", prompt: { word: card.f, wordEn: card.r }, options: shuffle(ctx.rng, options) };
      }
    }
    return { ...base, kind: "recall", instruction: card.m ? "Write the Japanese word" : "Give the reading" };
  });
  const list = [];
  for (let i = 0; i < Math.max(grammar.length, vocab.length); i++) {
    if (vocab[i]) list.push(vocab[i]);
    if (grammar[i]) list.push(grammar[i]);
  }
  return { list, cursor: { word: selected.at(-1)?.id, topic: lessons.at(-1)?.id } };
}
