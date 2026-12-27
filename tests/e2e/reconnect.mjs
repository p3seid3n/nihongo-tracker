// Run against a production preview built with the local mock (same setup as cloud.mjs).
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { launch, settingsPage, shot } from "./lib.mjs";
import { startMock } from "./mock-supabase.mjs";

const mock = await startMock(54321);
const { browser, ctx, page, errors } = await launch({ serviceWorkers: "allow" });
const remote = (key) => [...mock.rows.values()].find((row) => row.key === key)?.data;
try {
  await page.goto(process.env.CLOUD_BASE || "http://127.0.0.1:4174");
  await page.waitForFunction(() => navigator.serviceWorker.controller != null);
  for (const step of ["Get started", "Continue", "Continue", "Continue", "Start learning"]) await page.click("text=" + step);
  await page.waitForSelector(".plan-hero");
  await settingsPage(page, "account");
  await page.click("text=Sign in or create account");
  await page.click("text=I'm new here");
  await page.fill("#em", "offline@example.com");
  await page.fill("#pw", "test account only");
  await page.click("button[type=submit]");
  await page.click("text=Combine both");
  await page.waitForSelector("text=Up to date");
  await ctx.setOffline(true);
  await page.reload();
  await page.waitForSelector(".plan-hero");
  assert.ok(await page.evaluate(async () => {
    const strokes = await fetch("/strokes/68.json");
    const font = await fetch("/fonts/textbook.css");
    return strokes.ok && !!(await strokes.json()) && font.ok && (await font.text()).includes("@font-face");
  }));
  await page.click("text=/Study \\d+ cards/");
  await page.click("button.show-btn");
  await page.click("button.grade.g3");
  await page.click("[aria-label='Close session']");
  await page.waitForSelector(".plan-hero");
  await page.evaluate(async () => {
    const s = window.__ntStore;
    s.addDeck({ id: "demo", name: "Demo", kind: "vocab" }, { "demo.0": { f: "猫", r: "ねこ", m: "cat", o: 0 } });
    s.markKnown("demo", 1);
    await s.flush();
  });
  await page.click("nav >> text=Grammar");
  await page.waitForTimeout(650);
  await shot(page, "mix-home");
  await page.click(".mix-banner");
  await page.fill(".mix-input", "neko");
  await page.waitForTimeout(650);
  await shot(page, "mix-input");
  await page.click(".ex-frame .sticky-actions button");
  await page.waitForSelector(".result-sheet.ok");
  await page.click(".result-sheet >> text=Continue");
  await page.waitForSelector("text=Practice complete");
  await page.evaluate(() => window.__ntStore.flush());
  await page.reload();
  await page.waitForSelector(".plan-hero");
  assert.equal(await page.evaluate(() => window.__ntStore.lessons["practice.mix"].tries), 1);
  assert.equal(remote("content:demo"), undefined);
  await ctx.setOffline(false);
  for (let i = 0; i < 100 && !remote("lessons")?.["practice.mix"]; i++) await delay(100);
  await page.waitForFunction(() => Object.keys(window.__ntStore.meta.dirty).length === 0);
  assert.equal(remote("lessons")["practice.mix"].tries, 1);
  assert.equal(remote("content:demo")["demo.0"].f, "猫");
  const log = [...mock.rows.values()].filter((r) => r.key.startsWith("log:")).flatMap((r) => r.data);
  assert.equal(log.length, 2);
  assert.deepEqual(errors.filter((s) => s.startsWith("pageerror")), []);
  console.log("Offline review, writing data, font, typed practice, reload and automatic reconnect passed");
} finally {
  await browser.close();
  mock.close();
}
