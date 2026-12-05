// Test helper: a Cloudflare D1 stand-in backed by Node's built-in SQLite, with the real migrations applied.
import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

const MIGRATIONS = new URL("../../../migrations/", import.meta.url);
const READS = /^\s*(SELECT|WITH)\b/i;

export function memoryD1() {
  const sqlite = new DatabaseSync(":memory:");
  for (const file of readdirSync(MIGRATIONS).filter((name) => name.endsWith(".sql")).sort()) {
    sqlite.exec(readFileSync(new URL(file, MIGRATIONS), "utf8"));
  }

  // D1 returns plain objects and { results, meta: { changes } } for every statement.
  function bound(sql, params) {
    const execute = () => {
      const statement = sqlite.prepare(sql);
      if (READS.test(sql)) return { results: statement.all(...params).map((row) => ({ ...row })), meta: { changes: 0 } };
      return { results: [], meta: { changes: Number(statement.run(...params).changes) } };
    };
    return {
      execute,
      bind: (...args) => bound(sql, args),
      first: async () => execute().results[0] ?? null,
      all: async () => execute(),
      run: async () => execute(),
    };
  }

  return {
    sqlite,
    prepare: (sql) => bound(sql, []),
    // Like D1, a batch runs as one transaction: all statements or none.
    async batch(statements) {
      sqlite.exec("BEGIN");
      try {
        const results = statements.map((statement) => statement.execute());
        sqlite.exec("COMMIT");
        return results;
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
    },
  };
}
