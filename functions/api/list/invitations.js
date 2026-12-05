// Cloudflare Pages Function at /api/list/invitations: joins or declines an invitation to someone's list.
// Body: { listId, accept: true | false }. Joining brings your own items along.
import { readJson, respond } from "../../../lib/http.js";
import { answerInvitation } from "../../../lib/lists/lists.js";

export async function onRequestPost({ request, env, data }) {
  const input = await readJson(request);
  if (!input.ok) return input.response;
  return respond(await answerInvitation(env.LISTS, env.USERS, data.username, input.body ?? {}));
}
