// Cloudflare Pages Function at /api/list: the signed-in person's shared list (items, members,
// invitations). With ?stamp=<stamp from an earlier answer> it answers { unchanged: true } when
// nothing changed, so open pages can check every few seconds with one cheap query.
import { listStamp, listState } from "../../../lib/lists.js";
import { json } from "../../../lib/session.js";

export async function onRequestGet({ request, env, data }) {
  const since = new URL(request.url).searchParams.get("stamp");
  if (since && since === (await listStamp(env.LISTS, data.username))) return json(200, { unchanged: true });
  return json(200, await listState(env.LISTS, env.USERS, data.username));
}
