import { Router } from "express";
import { z } from "zod";
import {
  tx,
  sql,
  query,
  audit,
  lock,
  type Query,
} from "../../packages/database/index.ts";
import {
  check,
  clean,
  open,
  seal,
  hash,
  id,
  env,
  prod,
} from "../../packages/config/index.ts";
import {
  source,
  destination,
  rule,
  name,
} from "../../packages/validation/index.ts";
import { accept, enqueue, limit } from "../../packages/webhook-engine/index.ts";
import {
  decode,
  transform,
  matches,
  bounded,
} from "../../packages/transformation-engine/index.ts";
import { resolveTarget } from "../../packages/delivery-engine/index.ts";
import { session } from "./auth.ts";
import { sign } from "../../packages/signature-engine/index.ts";
export const projects = Router();
const tables = [
  "environments",
  "sources",
  "destinations",
  "routes",
  "events",
  "jobs",
  "attempts",
  "activity",
  "keys_api",
];
async function list(
  q: Query,
  p: string,
  table: string,
  page = 0,
  subject?: string,
) {
  check(tables.includes(table));
  const fields =
    (
      {
        events: "id,source,created,kind,bytes,duplicates",
        jobs: "id,event,dest,status,created,due,tries,parent",
        keys_api: "id,scope,expires,used,hits",
        sources: "id,name,env,enabled,config",
        destinations: "id,name,env,url,enabled,config,failures,until",
      } as Record<string, string>
    )[table] || "*";
  const order = ["jobs", "events", "attempts", "routes"].includes(table)
    ? "created desc"
    : "id desc";
  const where = subject ? sql`and id=${subject}` : sql.empty();
  const rows = await q(
    sql`select ${sql.raw(fields)} from ${sql.identifier(table)} where project=${p} ${where} order by ${sql.raw(order)} limit 100 offset ${page * 100}`,
  );
  return rows.map((r) => ({
    ...r,
    ...(r.config ? { config: JSON.parse(r.config) } : {}),
  }));
}
projects.use("/projects/:p", async (r, res, next) => {
  const p = r.params.p,
    user = res.locals.user;
  if (user) {
    const [m] = await query(
      sql`select role,orgs.id as org from members join projects on members.org=projects.org join orgs on orgs.id=members.org where projects.id=${p} and uid=${user.id} and suspended=0`,
    );
    check(m, 403, "Access denied");
    Object.assign(res.locals, { ...m, actor: user.id, p });
  } else {
    const [k] = await query(
      sql`update keys_api set used=${Date.now()},hits=hits+1 where digest=${hash(r.headers.authorization || "")} and project=${p} and expires>${Date.now()} and exists(select 1 from projects join orgs on projects.org=orgs.id where projects.id=${p} and suspended=0) returning id,scope`,
    );
    check(k, 401, "Invalid key");
    await tx((q) => limit(q, k.id, 300));
    check(
      k.scope === "manage" ||
        (k.scope === "publish" &&
          r.path === "/publish" &&
          r.method === "POST") ||
        (k.scope === "read" && r.method === "GET"),
      403,
    );
    Object.assign(res.locals, { role: "developer", actor: k.id, p });
  }
  next();
});
projects.get("/projects/:p/stream", async (r, res) => {
  check(env.ENABLE_REALTIME === "true" && res.locals.user, 403);
  res.set({
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-store",
    "X-Accel-Buffering": "no",
  });
  res.flushHeaders();
  let last = Number(r.get("Last-Event-ID")) || 0,
    running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const u = await session(r);
      const [row] = u
        ? await query(
            sql`select max(activity.id) as version,count(members.uid) n from members join projects on projects.org=members.org join orgs on orgs.id=members.org left join activity on project=projects.id where uid=${u.id} and projects.id=${res.locals.p} and suspended=0`,
          )
        : [];
      if (!row || !+row.n) {
        res.end();
        return;
      }
      if (row.version > last) {
        last = row.version;
        res.write("id: " + last + "\ndata: " + last + "\n\n");
      } else res.write(": heartbeat\n\n");
    } catch {
      res.end();
    } finally {
      running = false;
    }
  };
  const timer = setInterval(tick, 1500);
  res.on("close", () => clearInterval(timer));
  void tick();
});
projects.get("/projects/:p/state", async (r, res) => {
  const { p, org, role } = res.locals;
  res.json(
    await tx(async (q) => {
      const state: Record<string, any> = {
        role,
        base: env.PUBLIC_WEBHOOK_BASE_URL,
      };
      state.health = (await q(sql`select max(beat) as beat from workers`))[0];
      const [usage] = await q(
        sql`select plans.volume,plans.days,coalesce(limits_api.n,0) used from projects join orgs on orgs.id=projects.org join plans on plans.name=plan left join limits_api on limits_api.id=orgs.id || ${new Date().toISOString().slice(0, 7) + ":0"} where projects.id=${p}`,
      );
      state.usage = usage;
      for (const t of tables)
        if (t !== "keys_api" || ["owner", "admin"].includes(role))
          state[t] = await list(q, p, t);
      if (org && ["owner", "admin"].includes(role))
        state.members = await q(
          sql`select uid,email,role from members join users on users.id=uid where org=${org}`,
        );
      state.metrics = (
        await q(
          sql`select count(*) received,coalesce(sum(bytes),0) bytes,coalesce(sum(duplicates),0) duplicates from events where project=${p}`,
        )
      )[0];
      state.counts = await q(
        sql`select status,count(*) n from jobs where project=${p} group by status`,
      );
      state.latency = (
        await q(
          sql`select count(*) total,avg(duration) average from attempts where project=${p}`,
        )
      )[0];
      state.volume = await q(
        sql`select cast(created / 3600000 as bigint) bucket,count(*) n from events where project=${p} and created>${Date.now() - 86400000} group by 1 order by 1`,
      );
      return state;
    }),
  );
});
projects.get("/projects/:p/analytics", async (r, res) => {
  const p = r.params.p,
    b = z
      .object({
        from: z.coerce.number().int().nonnegative().default(0),
        to: z.coerce.number().int().positive().default(Date.now()),
        source: name.optional(),
        dest: name.optional(),
        status: name.optional(),
        kind: name.optional(),
        env: name.optional(),
        code: z.coerce.number().int().optional(),
      })
      .parse(r.query);
  const filter = sql`e.project=${p} and e.created between ${b.from} and ${b.to}
${b.source ? sql`and e.source=${b.source}` : sql.empty()}
${b.env ? sql`and s.env=${b.env}` : sql.empty()}
${b.kind ? sql`and e.kind=${b.kind}` : sql.empty()}`;
  const join = sql`from events e join sources s on s.id=e.source`;
  const jobs = sql`join jobs j on j.event=e.id`;
  const extra = sql`${b.dest ? sql`and j.dest=${b.dest}` : sql.empty()} ${b.status ? sql`and j.status=${b.status}` : sql.empty()}`;
  res.json(
    await tx(async (q) => {
      const sources = await q(
        sql`select s.name,count(*) received,sum(e.bytes) bytes,sum(e.duplicates) duplicates ${join} where ${filter} group by s.name order by received desc`,
      );
      const destinations = await q(
        sql`select d.name,j.status,count(*) volume,sum(j.tries) attempts ${join} ${jobs} join destinations d on d.id=j.dest where ${filter} ${extra} group by d.name,j.status order by volume desc`,
      );
      const attempts = sql`${join} ${jobs} join attempts a on a.job=j.id where ${filter} ${extra} ${b.code !== undefined ? sql`and a.code=${b.code}` : sql.empty()}`;
      const codes = await q(
        sql`select a.code,count(*) volume,avg(a.duration) average ${attempts} group by a.code order by volume desc`,
      );
      const [latency] = await q(
        sql`with ordered as (select a.duration,row_number() over(order by a.duration) as rn,count(*) over() as total ${attempts}) select min(case when rn*100>=total*50 then duration end) median,min(case when rn*100>=total*95 then duration end) p95,min(case when rn*100>=total*99 then duration end) p99 from ordered`,
      );
      return { sources, destinations, codes, latency };
    }),
  );
});
projects.get("/projects/:p/:table{/:subject}", async (r, res) => {
  const { table, subject, p } = r.params;
  check(
    table !== "keys_api" || ["owner", "admin"].includes(res.locals.role),
    403,
  );
  if (subject && ["jobs", "events"].includes(table)) {
    const [row] = await query(
      sql`select * from ${sql.identifier(table)} where project=${p} and id=${subject}`,
    );
    check(row, 404);
    const { raw, type } = open(row.body);
    row.body = clean(decode(Buffer.from(raw, "base64"), type));
    if (row.info) row.info = JSON.parse(row.info);
    if (table === "jobs")
      row.attempts = await query(
        sql`select * from attempts where project=${p} and job=${subject} order by created`,
      );
    else
      row.deliveries = await query(
        sql`select id,status,dest,tries from jobs where project=${p} and event=${subject}`,
      );
    res.json(row);
    return;
  }
  const rows = await tx((q) =>
    list(
      q,
      p,
      table,
      z.coerce
        .number()
        .int()
        .min(0)
        .parse(r.query.page || 0),
      subject,
    ),
  );
  if (subject) check(rows.length, 404);
  res.json(subject ? rows[0] : rows);
});
projects.post("/projects/:p/:op", async (r, res) => {
  const { p, op } = r.params,
    { role, actor } = res.locals,
    b = bounded(r.body);
  check(
    ["owner", "admin", "developer"].includes(role) ||
      (role === "operator" && ["replay", "control", "ack"].includes(op)),
    403,
  );
  if (op === "preview") {
    const c = rule.parse(b);
    res.json({
      matches: matches(c.filter, { payload: b.payload, kind: b.payload?.type }),
      output: transform(b.payload, c.steps),
    });
    return;
  }
  if (op === "test") {
    check(!prod, 403);
    const [s] = await query(
      sql`select * from sources where project=${p} and id=${name.parse(b.source)}`,
    );
    check(
      s && JSON.parse(s.config).provider === "generic",
      400,
      "Choose a generic source",
    );
    const body = JSON.stringify(b.payload);
    const response = await fetch(
      "http://localhost:" + env.PORT + "/webhooks/in/" + s.id,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "idempotency-key": b.token || id(),
          ...sign(open(s.secret), body),
        },
        body,
        redirect: "error",
      },
    );
    res.status(response.status).send(await response.text());
    return;
  }
  if (op === "destinations") await resolveTarget(destination.parse(b).url);
  const result = await tx(async (q) => {
    const [plan] = await q(
      sql`select plans.* from projects join orgs on orgs.id=projects.org join plans on plans.name=plan where projects.id=${p} and suspended=0${lock}`,
    );
    check(plan, 403);
    const key = b.id ? name.parse(b.id) : id();
    if (["keys", "environments", "routes"].includes(op)) check(!b.id);
    if (op === "publish") {
      const events = z
        .array(
          z.object({
            eventType: name,
            payload: z.unknown(),
            source: name.optional(),
            idempotencyKey: name.optional(),
            scheduledAt: z.number().int().positive().optional(),
            version: name.optional(),
            metadata: z.record(z.string(), z.unknown()).optional(),
          }),
        )
        .min(1)
        .max(50)
        .parse(b.events || [b]);
      const results = [];
      for (const entry of events) {
        const [s] = await q(
          sql`select * from sources where project=${p} and enabled=1 ${entry.source ? sql`and id=${entry.source}` : sql.empty()} order by id limit 1`,
        );
        check(s, 404, "Create a source first");
        results.push(
          await accept(
            q,
            s,
            Buffer.from(JSON.stringify(entry.payload)),
            {
              kind: entry.eventType,
              type: "application/json",
              token: entry.idempotencyKey,
              metadata: clean(entry.metadata),
              version: entry.version,
              actor,
            },
            entry.scheduledAt,
          ),
        );
      }
      return b.events ? results : results[0];
    }
    await audit(q, p, op, key, actor);
    if (op === "environments")
      await q(
        sql`insert into environments values(${key},${p},${name.parse(b.name)})`,
      );
    else if (op === "sources" || op === "destinations") {
      const t = sql.identifier(op);
      const [old] = await q(
        sql`select * from ${t} where project=${p} and id=${key}`,
      );
      check(!b.id || old, 404);
      if (!old) {
        const [n] = await q(
          sql`select count(*) n from ${t} where project=${p}`,
        );
        check(+n.n < plan.endpoints, 429, "Endpoint quota reached");
      }
      check(
        (
          await q(
            sql`select 1 from environments where project=${p} and id=${name.parse(b.env)}`,
          )
        ).length &&
          (!old || old.env === b.env),
      );
      if (op === "sources") {
        const { secret, name: n, env: e, ...cfg } = source.parse(b);
        const value = secret || (!old ? id() + id() : undefined);
        if (old)
          await q(
            sql`update sources set name=${n},config=${JSON.stringify(cfg)},secret=${value ? seal(value) : old.secret} where project=${p} and id=${key}`,
          );
        else
          await q(
            sql`insert into sources(id,project,env,name,config,secret) values(${key},${p},${e},${n},${JSON.stringify(cfg)},${seal(value)})`,
          );
        return { id: key, secret: !secret ? value : undefined };
      }
      const {
        secret,
        headers,
        query: params,
        name: n,
        url,
        env: e,
        ...cfg
      } = destination.parse(b);
      if (old && old.url !== url) {
        const previous = open(old.secret);
        check(
          !previous.secret &&
            !previous.query &&
            !Object.keys(previous.headers || {}).length,
          409,
          "Create a new destination for a credentialed URL change",
        );
      }
      const credentials = seal({
        ...(old ? open(old.secret) : {}),
        ...(secret ? { secret } : {}),
        ...(b.headers ? { headers } : {}),
        ...(params ? { query: params } : {}),
      });
      if (old)
        await q(
          sql`update destinations set url=${url},name=${n},config=${JSON.stringify(cfg)},secret=${credentials} where project=${p} and id=${key}`,
        );
      else
        await q(
          sql`insert into destinations(id,project,env,name,url,config,secret) values(${key},${p},${e},${n},${url},${JSON.stringify(cfg)},${credentials})`,
        );
    } else if (op === "routes") {
      const c = rule.parse(b);
      matches(c.filter, {});
      for (const d of [c.dest, ...(c.backup ? [c.backup] : [])])
        check(
          (
            await q(
              sql`select 1 from sources s join destinations d on d.env=s.env where s.project=${p} and d.project=${p} and s.id=${c.source} and d.id=${d}`,
            )
          ).length,
          400,
          "Select endpoints in one environment",
        );
      check(c.dest !== c.backup);
      await q(
        sql`update routes set enabled=0 where source=${c.source} and dest=${c.dest} and project=${p}`,
      );
      await q(
        sql`insert into routes values(${id()},${p},${c.source},${c.dest},${JSON.stringify(c)},${Date.now()},1)`,
      );
    } else if (op === "keys") {
      check(["owner", "admin"].includes(role), 403);
      const token = "wf_" + id() + id();
      await q(
        sql`insert into keys_api(id,project,digest,scope,expires) values(${key},${p},${hash("Bearer " + token)},${z.enum(["manage", "read", "publish"]).parse(b.scope)},${
          Date.now() +
          86400000 *
            z
              .number()
              .int()
              .min(1)
              .max(365)
              .parse(b.days || 30)
        })`,
      );
      return { id: key, secret: token };
    } else if (op === "revoke") {
      check(["owner", "admin"].includes(role), 403);
      await q(sql`delete from keys_api where project=${p} and id=${key}`);
    } else if (op === "toggle") {
      const t = z.enum(["sources", "destinations", "routes"]).parse(b.table);
      await q(
        sql`update ${sql.identifier(t)} set enabled=1-enabled where project=${p} and id=${key}`,
      );
    } else if (op === "reset")
      await q(
        sql`update destinations set failures=0,until=0 where project=${p} and id=${key}`,
      );
    else if (op === "ack")
      await q(
        sql`update activity set seen=1 where project=${p} and id=${Number(key)}`,
      );
    else if (op === "control") {
      const status = z
        .enum(["paused", "pending", "cancelled", "archived"])
        .parse(b.status);
      await q(
        sql`update jobs set status=${status} where project=${p} and id=${key} and ${status === "archived" ? sql`status='dead'` : sql`status in ('pending','paused','retry')`}`,
      );
    } else if (op === "replay") {
      const ids = z
        .array(name)
        .min(1)
        .max(100)
        .parse(b.ids || [key]);
      check(ids.length <= 10 || b.confirm === true);
      await limit(q, "replay" + actor, 20);
      const jobs = [];
      for (const jid of ids) {
        const [j] = await q(
          sql`select * from jobs where project=${p} and id=${jid}`,
        );
        check(j, 404);
        const [e] = await q(
          sql`select * from events where project=${p} and id=${j.event}`,
        );
        let c = JSON.parse(j.config);
        if (b.current) {
          const [row] = await q(
            sql`select config from routes where source=${e.source} and dest=${j.dest} and enabled=1`,
          );
          check(row);
          c = JSON.parse(row.config);
        }
        if (b.dest) {
          check(role !== "operator", 403);
          c.dest = name.parse(b.dest);
          delete c.backup;
        }
        if (b.transformed) {
          e.body = j.body;
          c.steps = [];
        }
        jobs.push(
          await enqueue(
            q,
            e,
            c,
            z
              .number()
              .int()
              .positive()
              .parse(b.due || Date.now()),
            jid,
            b.payload,
          ),
        );
      }
      return { jobs };
    } else check(false, 404);
    return { id: key };
  });
  res.json(result);
});
