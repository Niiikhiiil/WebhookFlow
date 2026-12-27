import { RE2JS } from "re2js";
import { XMLBuilder, XMLParser, XMLValidator } from "fast-xml-parser";
import { check } from "../config/index.ts";
export function bounded(v: any, d = 0) {
  check(d < 24, 400, "Too deeply nested");
  if (v && typeof v === "object")
    for (const k of Object.keys(v)) {
      safe(k);
      bounded(v[k], d + 1);
    }
  return v;
}
function safe(k: string) {
  check(!["__proto__", "prototype", "constructor"].includes(k));
}
export function read(v: any, path: string) {
  return path.split(".").reduce((o, k) => {
    safe(k);
    return o != null && Object.hasOwn(o, k) ? o[k] : undefined;
  }, v);
}
export function matches(f: any, data: any, d = 0): boolean {
  if (!f) return true;
  check(d < 10);
  if (f.and || f.or) {
    const items = f.and || f.or;
    check(Array.isArray(items) && items.length <= 30);
    const values = items.map((i) => matches(i, data, d + 1));
    return f.and ? values.every(Boolean) : values.some(Boolean);
  }
  check(typeof f.path === "string");
  const x = read(data, f.path),
    y = f.value;
  switch (f.op) {
    case "eq":
      return x === y;
    case "ne":
      return x !== y;
    case "contains":
    case "excludes":
      return (
        (Array.isArray(x) ? x.includes(y) : String(x).includes(y)) ===
        (f.op === "contains")
      );
    case "starts":
      return String(x).startsWith(y);
    case "ends":
      return String(x).endsWith(y);
    case "gt":
      return x > y;
    case "gte":
      return x >= y;
    case "lt":
      return x < y;
    case "lte":
      return x <= y;
    case "exists":
      return x !== undefined;
    case "missing":
      return x === undefined;
    case "in":
    case "notIn":
      return Array.isArray(y) && y.includes(x) === (f.op === "in");
    case "before":
      return Date.parse(x) < Date.parse(y);
    case "after":
      return Date.parse(x) > Date.parse(y);
    case "regex":
      check(typeof y === "string" && y.length <= 150);
      return RE2JS.compile(y).matcher(String(x).slice(0, 8192)).find();
    default:
      check(false, 400, "Unknown filter");
  }
}
export function decode(b: Buffer, type: string) {
  try {
    if (type.includes("json")) return bounded(JSON.parse(b.toString()));
    if (type.includes("xml")) {
      const s = b.toString();
      check(
        !/<!DOCTYPE|<!ENTITY/i.test(s) && XMLValidator.validate(s) === true,
      );
      return bounded(
        new XMLParser({ processEntities: false, maxNestedTags: 24 }).parse(s),
      );
    }
    if (type.includes("urlencoded"))
      return bounded(Object.fromEntries(new URLSearchParams(b.toString())));
    return type.startsWith("text/")
      ? b.toString()
      : { base64: b.toString("base64") };
  } catch {
    check(false, 400, "Malformed payload");
  }
}
export function transform(input: any, steps: any[]) {
  let obj = structuredClone(bounded(input));
  function write(path: string, value: any, remove = false) {
    const parts = path.split(".");
    check(parts.length <= 20);
    parts.forEach(safe);
    const key = parts.pop()!;
    let ref = obj;
    for (const part of parts) {
      check(ref && typeof ref === "object" && !Array.isArray(ref));
      if (!Object.hasOwn(ref, part)) ref[part] = {};
      ref = ref[part];
    }
    check(ref && typeof ref === "object" && !Array.isArray(ref));
    if (remove) delete ref[key];
    else ref[key] = structuredClone(value);
  }
  for (const s of steps) {
    const x = read(obj, s.from || s.path);
    switch (s.op) {
      case "set":
        write(s.path, s.value);
        break;
      case "default":
        if (x == null) write(s.path, s.value);
        break;
      case "remove":
        write(s.path, null, true);
        break;
      case "rename":
        check(s.from);
        write(s.from, null, true);
        write(s.path, x);
        break;
      case "copy":
        write(s.path, x);
        break;
      case "string":
        write(s.path, String(x));
        break;
      case "number":
        check(Number.isFinite(Number(x)));
        write(s.path, Number(x));
        break;
      case "date":
        write(s.path, new Date(x).toISOString());
        break;
      case "boolean":
        write(s.path, !!x);
        break;
      case "map":
        check(Array.isArray(x) && typeof s.value === "string");
        write(
          s.path,
          x.map((i) => read(i, s.value)),
        );
        break;
      case "flatten": {
        const flat: Record<string, unknown> = Object.create(null);
        function visit(o: any, p: string) {
          if (o && typeof o === "object")
            for (const [k, v] of Object.entries(o))
              visit(v, p ? p + "." + k : k);
          else flat[p] = o;
        }
        visit(obj, "");
        obj = flat;
        break;
      }
      case "xml": {
        function validate(v: any) {
          if (v && typeof v === "object")
            for (const [k, a] of Object.entries(v)) {
              check(Array.isArray(v) || /^[a-zA-Z_]\w*$/.test(k));
              validate(a);
            }
        }
        validate(obj);
        obj = new XMLBuilder().build({ root: obj });
        break;
      }
      default:
        check(false);
    }
    check(Buffer.byteLength(JSON.stringify(obj)) <= 1048576);
    bounded(obj);
  }
  return obj;
}
