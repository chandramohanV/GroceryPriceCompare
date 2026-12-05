// Result values for expected failures, shared by lib/: { ok: true, ...fields } or { ok: false, status, message }.
export const ok = (fields = {}) => ({ ok: true, ...fields });
export const fail = (status, message) => ({ ok: false, status, message });
