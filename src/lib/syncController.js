// Keeps the store and the cloud in step: syncs on start, when you come back to the app,
// when the network returns, and a few seconds after you change something.
import { syncStore } from "./sync.js";

const navigatorOffline = () => typeof navigator !== "undefined" && navigator.onLine === false;

export class SyncController {
  constructor(store, getRemote) {
    this.store = store;
    this.getRemote = getRemote; // () => remote | null
    this.status = "off"; // off | idle | syncing | ok | offline | error
    this.error = null;
    this.ver = 0;
    this.listeners = new Set();
    this.timer = null;
    this.running = false;
    this.queued = false;
    this.enabled = false;
    this._unsub = null;
    this._onVisible = () => { if (document.visibilityState === "visible") this.schedule(500); };
    this.failures = 0;
    this._onOnline = () => { clearTimeout(this.timer); this.timer = null; this.schedule(300); };
    this._onOffline = () => { clearTimeout(this.timer); this.timer = null; this._set("offline"); };
  }

  subscribe = (fn) => { this.listeners.add(fn); return () => this.listeners.delete(fn); };
  getVer = () => this.ver;
  _set(status, error = null) { this.status = status; this.error = error; this.ver++; this.listeners.forEach((l) => l()); }

  pending() {
    const { dirty, pendingDelete } = this.store.meta;
    return !!(Object.keys(dirty || {}).length || pendingDelete?.length);
  }

  start() {
    if (this.enabled) return;
    this.enabled = true;
    this._set("idle");
    this._unsub = this.store.subscribe(() => {
      if (!this.enabled || this.running || !this.pending()) return;
      if (navigatorOffline()) return this._onOffline();
      if (this.status === "ok") this._set("idle");
      this.schedule(2500);
    });
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", this._onVisible);
      window.addEventListener("online", this._onOnline);
      window.addEventListener("offline", this._onOffline);
    }
    this.schedule(200);
  }

  stop() {
    this.enabled = false;
    clearTimeout(this.timer);
    this.timer = null;
    this.queued = false;
    this.failures = 0;
    this._unsub?.();
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", this._onVisible);
      window.removeEventListener("online", this._onOnline);
      window.removeEventListener("offline", this._onOffline);
    }
    this._set("off");
  }

  schedule(delay = 0) {
    if (!this.enabled || this.timer != null) return; // continuous grading must not postpone sync
    this.timer = setTimeout(() => this.run(), delay);
  }

  async run() {
    if (!this.enabled) return null;
    clearTimeout(this.timer);
    this.timer = null;
    if (this.running) { this.queued = true; return null; }
    const remote = this.getRemote();
    if (!remote) return null;
    if (typeof navigator !== "undefined" && navigator.onLine === false) { this._set("offline"); return null; }
    this.running = true;
    this._set("syncing");
    try {
      await this.store.flush();
      const report = await syncStore(this.store, remote);
      await this.store.flush();
      if (!this.enabled) return null;
      this.failures = 0;
      if (navigatorOffline()) this._set("offline");
      else if (this.pending()) { this._set("idle"); this.queued = true; }
      else this._set("ok");
      return report;
    } catch (e) {
      if (!this.enabled) return null;
      const offline = navigatorOffline();
      if (!offline && !e?.setup && ![400, 401, 403].includes(e?.status)) this.schedule(Math.min(60000, 2000 * 2 ** this.failures++));
      this._set(offline ? "offline" : "error", e);
      return null;
    } finally {
      this.running = false;
      if (this.queued) { this.queued = false; this.schedule(1000); }
    }
  }
}
