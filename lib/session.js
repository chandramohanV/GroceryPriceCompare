// HTTP side of accounts, shared by functions/api/account/ and functions/api/auth/: JSON bodies,
// cookies, redirects and the signed-in user of a request.
import { SESSION_COOKIE, SESSION_SECONDS, sessionUser } from "./accounts.js";
import { reply } from "./password.js";

const MAX_BODY_BYTES = 80 * 1024;

/** The request's JSON body as { ok, body } or { ok: false, response } to send back. */
export async function readJson(request) {
  // Requiring JSON also blocks cross-site form posts (they can't send this content type).
  if (!(request.headers.get("Content-Type") || "").startsWith("application/json")) {
    return { ok: false, response: reply(415, "Send JSON.") };
  }
  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) return { ok: false, response: reply(413, "Too much data.") };
  try {
    return { ok: true, body: JSON.parse(text) };
  } catch (_) {
    return { ok: false, response: reply(400, "That is not valid JSON.") };
  }
}

export function cookie(request, name) {
  const cookies = (request.headers.get("Cookie") || "").split(";").map((c) => c.trim());
  const match = cookies.find((c) => c.startsWith(`${name}=`));
  return match ? match.slice(name.length + 1) : null;
}

export const sessionToken = (request) => cookie(request, SESSION_COOKIE);

export const currentUser = (request, kv) => sessionUser(kv, sessionToken(request));

/**
 * Sets a cookie on a response, or clears it when value is null.
 * HttpOnly keeps scripts from reading it; SameSite=Lax keeps other sites from using it, while
 * still sending it when Google's sign-in page sends the person back.
 */
export function withCookie(response, name, value, { maxAge, path = "/" }) {
  const age = value ? maxAge : 0;
  response.headers.append("Set-Cookie",
    `${name}=${value || ""}; Path=${path}; Max-Age=${age}; HttpOnly; Secure; SameSite=Lax`);
  return response;
}

export const withSessionCookie = (response, token) =>
  withCookie(response, SESSION_COOKIE, token, { maxAge: SESSION_SECONDS });

/** A redirect whose headers can still take cookies (Response.redirect's can't). */
export const redirect = (location) => new Response(null, { status: 302, headers: { Location: location } });

/** The HTTP answer for a result from lib/: 200 { message: "Done" }, or its status and message. */
export const respond = (result) =>
  json(result.ok ? 200 : result.status, { message: result.ok ? "Done" : result.message });

export function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}
