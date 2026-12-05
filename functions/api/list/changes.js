// Cloudflare Pages Function at /api/list/changes: applies a page's queued edits.
// Body: { changes: [{ type: "add", item } | { type: "done", id, done } | { type: "remove", id } | { type: "clearDone" }] }.
import { readJson, respond } from "../../../lib/http.js";
import { applyChanges } from "../../../lib/lists/lists.js";

export async function onRequestPost({ request, env, data }) {
  const input = await readJson(request);
  if (!input.ok) return input.response;
  return respond(await applyChanges(env.LISTS, env.USERS, data.username, input.body?.changes));
}
