import { sql, audit, lock, type Query, type Row } from "../database/index.ts";
import { check, id, seal, open, hash, env } from "../config/index.ts";
import {
  matches,
  transform,
  decode,
  read,
} from "../transformation-engine/index.ts";
export async function limit(q: Query, key: string, n: number, period = 60000) {
  const slot = Math.floor(Date.now() / period);
  const [r] = await q(
    sql`insert into limits_api values(${key + ":" + slot},1,${(slot + 1) * period}) on conflict(id) do update set n=limits_api.n+1 returning n`,
  );
  check(r.n <= n, 429, "Rate limit reached");
}
export async function enqueue(
  q: Query,
  event: Row,
  route: any,
  due: number,
  parent: string | null = null,
  override?: any,
) {
  const [d] = await q(
    sql`select * from destinations where id=${route.dest} and project=${event.project}`,
  );
  check(d, 404, "Unknown destination");
  const body = open(event.body),
    raw = Buffer.from(body.raw, "base64");
  const input = override === undefined ? decode(raw, body.type) : override;
  const changed = route.steps?.length || override !== undefined;
  const output = changed ? transform(input, route.steps || []) : input;
  const xml = route.steps?.at(-1)?.op === "xml";
  const payload = changed
    ? {
        type: xml ? "application/xml" : "application/json",
        raw: Buffer.from(xml ? output : JSON.stringify(output)).toString(
          "base64",
        ),
      }
    : body;
  const job = id();
  await q(
    sql`insert into jobs(id,project,event,dest,created,status,due,priority,body,config,parent) values(${job},${event.project},${event.id},${d.id},${Date.now()},'pending',${due},${JSON.parse(d.config).priority},${seal(payload)},${JSON.stringify(route)},${parent})`,
  );
  return job;
}
export async function accept(
  q: Query,
  s: Row,
  b: Buffer,
  info: any,
  when = Date.now(),
) {
  const c = JSON.parse(s.config),
    now = Date.now(),
    data = decode(b, info.type);
  const [plan] = await q(
    sql`select plans.*,orgs.id as org from projects join orgs on projects.org=orgs.id join plans on orgs.plan=plans.name where projects.id=${s.project} and orgs.suspended=0 ${lock}`,
  );
  check(plan && s.enabled, 403, "Source unavailable");
  await limit(q, s.id, c.rpm);
  const kind = String(
    info.kind || data?.type || data?.event || "webhook",
  ).slice(0, 150);
  const token =
    (c.identifier && read(data, c.identifier)) ||
    (c.provider === "stripe" && data?.id) ||
    info.token ||
    (c.hashBody && hash(b));
  const event = {
    id: id(),
    project: s.project,
    body: seal({ raw: b.toString("base64"), type: info.type }),
  };
  if (token) {
    const key = hash(s.id + ":" + String(token));
    await q(sql`delete from dedup where id=${key} and expires<=${now}`);
    const [dup] = await q(sql`select event from dedup where id=${key}`);
    if (dup) {
      await q(
        sql`update events set duplicates=duplicates+1 where id=${dup.event}`,
      );
      return { id: dup.event, duplicate: true };
    }
  }
  await limit(
    q,
    plan.org + new Date().toISOString().slice(0, 7),
    plan.volume,
    3153600000000,
  );
  const [count] = await q(
    sql`select count(*) n from jobs where project=${s.project} and status in ('pending','retry','active','paused')`,
  );
  check(+count.n < 10000, 503, "Queue capacity reached");
  await q(
    sql`insert into events(id,project,source,created,kind,info,body,bytes) values(${event.id},${s.project},${s.id},${now},${kind},${JSON.stringify(info)},${event.body},${b.length})`,
  );
  if (token)
    await q(
      sql`insert into dedup values(${hash(s.id + ":" + String(token))},${event.id},${now + c.dedup * 1000})`,
    );
  const rules = (
    await q(
      sql`select config from routes where source=${s.id} and project=${s.project} and enabled=1 order by created`,
    )
  )
    .map((r) => JSON.parse(r.config))
    .filter((r) =>
      matches(r.filter, {
        ...info,
        kind,
        payload: data,
        source: s.id,
        env: s.env,
        timestamp: new Date().toISOString(),
      }),
    );
  let weight = Math.random() * rules.reduce((a, r) => a + (r.weight || 0), 0);
  const winner = rules.find((r) => r.weight && (weight -= r.weight) < 0);
  const jobs = [];
  for (const rule of rules)
    if (!rule.weight || winner === rule)
      jobs.push(await enqueue(q, event, rule, when + rule.delay));
  await audit(q, s.project, "Received", event.id, s.id);
  return { id: event.id, jobs };
}
