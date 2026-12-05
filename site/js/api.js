// JSON requests to this site's own API, shared by state.js and shared-list.js. Throws an Error
// carrying the server's message (or the HTTP status) when a request fails.
"use strict";

window.apiCall = async function apiCall(url, options = {}) {
  const resp = await fetch(url, {
    ...options,
    headers: options.body ? { "Content-Type": "application/json" } : {},
    credentials: "same-origin",
  });
  const body = await resp.json().catch(() => ({}));
  if (!resp.ok) throw new Error(body.message || `The server answered HTTP ${resp.status}.`);
  return body;
};
