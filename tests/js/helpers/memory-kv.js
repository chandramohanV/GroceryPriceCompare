// Test helper: an in-memory stand-in for a Cloudflare KV namespace that remembers each key's TTL.
export function memoryKv() {
  const values = new Map();
  const ttls = new Map();
  return {
    values, ttls,
    async get(key) { return values.has(key) ? values.get(key) : null; },
    async put(key, value, options = {}) { values.set(key, value); ttls.set(key, options.expirationTtl); },
    async delete(key) { values.delete(key); ttls.delete(key); },
  };
}
