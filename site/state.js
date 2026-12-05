// Each person's preferences (stores, theme, language) and grocery list.
// Signed out, they live in this browser only. Signed in, preferences are saved to the person's
// account (functions/api/account/) and the list is their household's shared list (shared-list.js).
// Loaded in <head> after api.js and shared-list.js, so the chosen theme applies before the page is
// drawn. Other scripts use window.userState.
window.userState = (() => {
  "use strict";

  const LOCAL_KEY = "grocery-user-state";
  const LEGACY_LANG_KEY = "lang"; // where app.js used to keep the language choice
  const API = "/api/account";
  const GOOGLE_FINISH = "/api/auth/google/finish";
  const SAVE_DELAY_MS = 600; // collect quick preference changes into one save
  const THEMES = ["auto", "light", "dark"];
  const call = window.apiCall;
  const sharedList = window.sharedList;

  const listeners = new Set();
  let username = null;
  let data = readLocal();
  let household = null; // { role, members, invited, invitations } of the shared list, when signed in
  let saveTimer = null;

  // ---------- browser storage (can be blocked, e.g. private windows) ----------
  function readLocal() {
    try {
      const saved = JSON.parse(localStorage.getItem(LOCAL_KEY));
      if (saved && Array.isArray(saved.list)) return { prefs: saved.prefs || {}, list: saved.list };
      return { prefs: { lang: localStorage.getItem(LEGACY_LANG_KEY) || undefined }, list: [] };
    } catch (_) {
      return { prefs: {}, list: [] }; /* nothing stored or storage blocked: start empty */
    }
  }

  function writeLocal(value) {
    try { localStorage.setItem(LOCAL_KEY, JSON.stringify(value)); } catch (_) { /* just not remembered */ }
  }

  // ---------- theme ----------
  function applyTheme() {
    const theme = THEMES.includes(data.prefs.theme) ? data.prefs.theme : "auto";
    if (theme === "auto") delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = theme;
  }

  // ---------- server ----------
  const request = (path, options) => call(API + path, options);

  function savePrefs() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      request("/data", { method: "PUT", body: JSON.stringify({ prefs: data.prefs }) })
        .catch((e) => notify({ saveError: e.message }));
    }, SAVE_DELAY_MS);
  }

  // ---------- changes ----------
  function notify(extra = {}) {
    for (const listener of listeners) listener({ username, data, household, ...extra });
  }

  function setPrefs(changes) {
    data = { ...data, prefs: { ...data.prefs, ...changes } };
    applyTheme();
    if (username) savePrefs(); else writeLocal(data);
    notify();
  }

  // Shows the edit right away; signed in, it is also sent to the shared list as a small change.
  function changeList(list, change) {
    data = { ...data, list };
    if (username) sharedList.queueChange(change); else writeLocal(data);
    notify();
  }

  function addItem(item) {
    if (hasItem(item.id)) return;
    const added = { ...item, done: false };
    changeList([...data.list, added], { type: "add", item: added });
  }

  function toggleItem(id) {
    const item = data.list.find((i) => i.id === id);
    if (!item) return;
    const done = !item.done;
    changeList(data.list.map((i) => (i.id === id ? { ...i, done } : i)), { type: "done", id, done });
  }

  const hasItem = (id) => data.list.some((i) => i.id === id);
  const removeItem = (id) => changeList(data.list.filter((i) => i.id !== id), { type: "remove", id });
  const clearDone = () => changeList(data.list.filter((i) => !i.done), { type: "clearDone" });

  // ---------- shared list ----------
  function showSharedList(state) {
    const { items, role, members, invited, invitations } = state;
    data = { ...data, list: items };
    household = { role, members, invited, invitations };
    notify();
  }

  // ---------- accounts ----------
  // The list made before signing in is added to the shared list, so nothing is lost.
  function adoptAccount(name, saved) {
    const local = data;
    username = name;
    writeLocal({ prefs: local.prefs, list: [] });
    data = { prefs: { ...local.prefs, ...saved.prefs }, list: local.list };
    applyTheme();
    if (JSON.stringify(data.prefs) !== JSON.stringify(saved.prefs || {})) savePrefs();
    sharedList.start({ onState: showSharedList, onError: (message) => notify({ saveError: message }) });
    local.list.forEach((item) => sharedList.queueChange({ type: "add", item }));
    notify();
  }

  async function signInWith(signedIn) {
    const { data: saved } = await request("/data");
    adoptAccount(signedIn, saved);
  }

  async function signIn(name, password) {
    const { username: signedIn } = await request("/login", {
      method: "POST", body: JSON.stringify({ username: name, password }) });
    await signInWith(signedIn);
  }

  async function signUp(name, password, invite) {
    const { username: created } = await request("/signup", {
      method: "POST", body: JSON.stringify({ username: name, password, invite }) });
    adoptAccount(created, { prefs: {} });
  }

  // After a first Google sign-in: the Google email and a suggested username for the finish form.
  const googleSignUpInfo = () => call(GOOGLE_FINISH);

  /** Finishes a first Google sign-in: { mode: "create", username, invite } or { mode: "link", username, password }. */
  async function finishGoogle(fields) {
    const { username: signedIn } = await call(GOOGLE_FINISH, { method: "POST", body: JSON.stringify(fields) });
    await signInWith(signedIn);
  }

  async function signOut() {
    clearTimeout(saveTimer);
    sharedList.stop();
    await request("/logout", { method: "POST" }).catch(() => { /* the cookie expires anyway */ });
    username = null;
    household = null;
    data = readLocal();
    applyTheme();
    notify();
  }

  // Restores a signed-in session on page load; without the account API (local server) this is a no-op.
  async function restore() {
    try {
      const { username: name, data: saved } = await request("/data");
      adoptAccount(name, saved);
    } catch (_) {
      notify(); /* signed out, or no account API here */
    }
  }

  applyTheme();

  return {
    get username() { return username; },
    get prefs() { return data.prefs; },
    get list() { return data.list; },
    get household() { return household; },
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    setPrefs, addItem, hasItem, removeItem, toggleItem, clearDone,
    signIn, signUp, signOut, restore, googleSignUpInfo, finishGoogle,
    invite: sharedList.invite,
    removeMember: sharedList.remove,
    answerInvitation: sharedList.answerInvitation,
    THEMES,
  };
})();
