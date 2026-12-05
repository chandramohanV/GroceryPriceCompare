// Cloudflare Pages middleware for /api/list/*: needs the LISTS database and a signed-in person,
// whose username it passes on to the route as data.username. Bindings: LISTS (D1), USERS (KV).
import { reply } from "../../../lib/password.js";
import { currentUser } from "../../../lib/session.js";

export async function onRequest({ request, env, data, next }) {
  if (!env.LISTS) return reply(501, "Shared lists aren't set up (the LISTS database binding is missing).");
  const username = await currentUser(request, env.USERS);
  if (!username) return reply(401, "Not signed in.");
  data.username = username;
  return next();
}
