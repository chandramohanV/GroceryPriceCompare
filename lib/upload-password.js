// Checks the upload password that guards the owner's actions (saving offers, Run now) in functions/api/.

async function sha256(text) {
  return crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
}

// Compares hashes in constant time so the password can't be guessed by timing.
export async function hasUploadPassword(request, env) {
  if (!env.UPLOAD_PASSWORD) return false;
  const given = (request.headers.get("Authorization") || "").replace(/^Bearer /, "");
  const [a, b] = await Promise.all([sha256(given), sha256(env.UPLOAD_PASSWORD)]);
  return crypto.subtle.timingSafeEqual(a, b);
}
