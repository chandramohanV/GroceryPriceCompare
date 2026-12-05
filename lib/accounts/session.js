// The session cookie and the signed-in person of a request, for the Pages Functions in functions/api/.
import { cookie, withCookie } from "../http.js";
import { SESSION_COOKIE, SESSION_SECONDS, sessionUser } from "./accounts.js";

export const sessionToken = (request) => cookie(request, SESSION_COOKIE);

export const currentUser = (request, kv) => sessionUser(kv, sessionToken(request));

export const withSessionCookie = (response, token) =>
  withCookie(response, SESSION_COOKIE, token, { maxAge: SESSION_SECONDS });
