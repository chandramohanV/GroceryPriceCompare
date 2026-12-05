// Cloudflare Pages Function at /api/list/members. POST { username } invites someone to the list
// (owner only). DELETE { username } removes a member or cancels an invitation (owner), or leaves
// the list when it names yourself.
import { readJson, respond } from "../../../lib/http.js";
import { invite, removeFromList } from "../../../lib/lists/lists.js";

export async function onRequestPost({ request, env, data }) {
  const input = await readJson(request);
  if (!input.ok) return input.response;
  return respond(await invite(env.LISTS, env.USERS, data.username, input.body?.username));
}

export async function onRequestDelete({ request, env, data }) {
  const input = await readJson(request);
  if (!input.ok) return input.response;
  return respond(await removeFromList(env.LISTS, env.USERS, data.username, input.body?.username));
}
