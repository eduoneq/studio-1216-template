/**
 * SQLite 방언 SQL 을 Postgres 가 실행할 수 있게 자리표시자만 바꿉니다.
 * 식별자·문법은 호출하는 SQL 이 양쪽에서 통하게 작성되어 있다고 가정합니다.
 */

export function bindSql(sql: string, args: unknown[]): { text: string; params: unknown[] } {
  if (args.length === 1 && isParamObject(args[0])) {
    return bindNamed(sql, args[0] as Record<string, unknown>);
  }
  return bindPositional(sql, args);
}

function isParamObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value) && !Buffer.isBuffer(value);
}

/** `?` → `$1` (문자열·식별자 인용 안은 건너뜀) */
export function bindPositional(sql: string, args: unknown[]): { text: string; params: unknown[] } {
  let out = "";
  let quote: "'" | '"' | null = null;
  let n = 0;
  for (let i = 0; i < sql.length; i += 1) {
    const c = sql[i]!;
    if (quote) {
      out += c;
      if (c === quote) {
        if (sql[i + 1] === quote) {
          out += sql[i + 1];
          i += 1;
        } else quote = null;
      }
      continue;
    }
    if (c === "'" || c === '"') {
      quote = c;
      out += c;
      continue;
    }
    if (c === "?") {
      n += 1;
      out += `$${n}`;
      continue;
    }
    out += c;
  }
  return { text: out, params: args.map(nullify) };
}

/** `@name` → `$n` (같은 이름은 같은 번호). better-sqlite3 의 이름 있는 바인딩과 같습니다. */
export function bindNamed(sql: string, obj: Record<string, unknown>): { text: string; params: unknown[] } {
  const order: string[] = [];
  const index = new Map<string, number>();
  let out = "";
  let quote: "'" | '"' | null = null;
  for (let i = 0; i < sql.length; i += 1) {
    const c = sql[i]!;
    if (quote) {
      out += c;
      if (c === quote) {
        if (sql[i + 1] === quote) {
          out += sql[i + 1];
          i += 1;
        } else quote = null;
      }
      continue;
    }
    if (c === "'" || c === '"') {
      quote = c;
      out += c;
      continue;
    }
    if (c === "@") {
      const m = /^@([A-Za-z_][\w]*)/.exec(sql.slice(i));
      if (m) {
        const name = m[1]!;
        let at = index.get(name);
        if (!at) {
          order.push(name);
          at = order.length;
          index.set(name, at);
        }
        out += `$${at}`;
        i += m[0].length - 1;
        continue;
      }
    }
    out += c;
  }
  return { text: out, params: order.map((name) => nullify(obj[name])) };
}

function nullify(value: unknown): unknown {
  return value === undefined ? null : value;
}

/** `AS failedMedia` 처럼 Postgres 가 소문자로 접는 별칭을 원래 표기로 되돌립니다. */
export function aliasCaseMap(sql: string): Map<string, string> {
  const map = new Map<string, string>();
  const re = /\bAS\s+(?:"([^"]+)"|([A-Za-z_][\w$]*))/gi;
  for (const m of sql.matchAll(re)) {
    const name = m[1] ?? m[2];
    if (name) map.set(name.toLowerCase(), name);
  }
  return map;
}

export function rowObject(fields: string[], values: unknown[], aliases: Map<string, string>): Record<string, unknown> {
  const obj: Record<string, unknown> = {};
  fields.forEach((field, i) => {
    const key = aliases.get(field.toLowerCase()) ?? field;
    obj[key] = values[i];
  });
  return obj;
}
