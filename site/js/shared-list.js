// The signed-in person's shared list on the server (functions/api/list/): loads it, sends edits as
// small changes, and checks for other people's edits every few seconds while the page is visible.
// state.js shows edits right away and calls start() on sign-in and stop() on sign-out.
window.sharedList = (() => {
  "use strict";

  const API = "/api/list";
  const SEND_DELAY_MS = 400; // collect quick edits (ticking several items) into one request
  const POLL_MS = 5000;
  const call = window.apiCall;

  let latest = null; // the server's last full answer
  let queue = [];
  let sending = false;
  let sendTimer = null;
  let pollTimer = null;
  let handlers = null; // { onState(state), onError(message) } while signed in

  const isBusy = () => sending || queue.length > 0;

  // An answer that arrives while edits are queued or on their way is older than what the page
  // shows, so it is dropped; a fresh load follows once they are saved.
  function accept(state) {
    if (!handlers || isBusy()) return;
    latest = state;
    handlers.onState(state);
  }

  async function load() {
    try {
      accept(await call(API));
    } catch (e) {
      handlers?.onError(e.message);
    }
  }

  async function poll() {
    if (!handlers || !latest || document.hidden || isBusy()) return;
    try {
      const answer = await call(`${API}?stamp=${encodeURIComponent(latest.stamp)}`);
      if (!answer.unchanged) accept(answer);
    } catch (_) {
      /* offline for a moment: the next check tries again */
    }
  }

  async function send() {
    if (sending || !queue.length || !handlers) return;
    sending = true;
    const changes = queue.splice(0);
    try {
      await call(`${API}/changes`, { method: "POST", body: JSON.stringify({ changes }) });
    } catch (e) {
      handlers?.onError(e.message);
    } finally {
      sending = false;
    }
    if (queue.length) send();
    else load(); // the server's list, with everyone's edits and without any refused change
  }

  function queueChange(change) {
    queue.push(change);
    clearTimeout(sendTimer);
    sendTimer = setTimeout(send, SEND_DELAY_MS);
  }

  function onVisible() {
    if (!document.hidden) poll();
  }

  function start(nextHandlers) {
    handlers = nextHandlers;
    load();
    clearInterval(pollTimer);
    pollTimer = setInterval(poll, POLL_MS);
    document.addEventListener("visibilitychange", onVisible);
  }

  function stop() {
    handlers = null;
    latest = null;
    queue = [];
    clearTimeout(sendTimer);
    clearInterval(pollTimer);
    document.removeEventListener("visibilitychange", onVisible);
  }

  // Sharing: each refreshes the list afterwards; errors go to the caller (the account dialog).
  async function act(path, method, body) {
    await call(`${API}/${path}`, { method, body: JSON.stringify(body) });
    await load();
  }

  return {
    start, stop, queueChange,
    invite: (username) => act("members", "POST", { username }),
    remove: (username) => act("members", "DELETE", { username }),
    answerInvitation: (listId, accept) => act("invitations", "POST", { listId, accept }),
  };
})();
