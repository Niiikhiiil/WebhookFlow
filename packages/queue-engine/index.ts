import { tx, query, sql, postgres, audit, lock } from "../database/index.ts";
import { id, env } from "../config/index.ts";
import { delay, send } from "../delivery-engine/index.ts";
import { enqueue } from "../webhook-engine/index.ts";
export const worker = id();
export async function claim() {
  return tx(async (q) => {
    const now = Date.now();
    const jobs = await q(
      sql`select j.*,d.config as settings,d.secret,d.url,d.until from jobs j join destinations d on j.dest=d.id join projects p on p.id=j.project join orgs o on o.id=p.org where o.suspended=0 and d.enabled=1 and d.until<=${now} and d.available<=${now} and ((j.status in ('pending','retry') and j.due<=${now}) or (j.status='active' and j.lease<=${now})) order by (select count(*) from jobs a where a.project=j.project and a.status='active'),j.priority desc,j.due limit 50 ${postgres ? sql.raw("for update of j,d skip locked") : sql.empty()}`,
    );
    for (const j of jobs) {
      const cfg = JSON.parse(j.settings);
      const [busy] = await q(
        sql`select count(*) n from jobs where dest=${j.dest} and status='active' and lease>${now}`,
      );
      if (+busy.n >= (j.until ? 1 : cfg.concurrency)) continue;
      const seq = JSON.parse(j.config).sequence;
      if (
        seq &&
        (
          await q(
            sql`select config from jobs where event=${j.event} and status in ('pending','retry','active','paused')`,
          )
        ).some((x) => (JSON.parse(x.config).sequence ?? Infinity) < seq)
      )
        continue;
      const owner = id();
      await q(
        sql`update destinations set available=${now + Math.ceil(60000 / cfg.rpm)} where id=${j.dest}`,
      );
      await q(
        sql`update jobs set status='active',lease=${now + 60000},owner=${owner} where id=${j.id}`,
      );
      return { ...j, owner } as Record<string, any>;
    }
  });
}
export async function processOne() {
  const j = await claim();
  if (!j) return false;
  const start = Date.now(),
    cfg = JSON.parse(j.settings);
  const beat = setInterval(
    () =>
      void query(
        sql`update jobs set lease=${Date.now() + 60000} where id=${j.id} and owner=${j.owner} and lease>${Date.now()}`,
      ).catch(() => {}),
    15000,
  );
  try {
    const { code, after } = await send(j).catch(() => ({ code: 0, after: "" }));
    const now = Date.now(),
      n = j.tries + 1,
      ok =
        code >= 200 &&
        code < 300 &&
        (!cfg.success?.length || cfg.success.includes(code));
    const due = now + delay(cfg, n, after);
    const retry =
      (!code ||
        code === 408 ||
        code === 429 ||
        code >= 500 ||
        cfg.retry.includes(code)) &&
      n < Math.min(cfg.attempts, +env.MAX_DELIVERY_ATTEMPTS!) &&
      due - j.created <= cfg.duration;
    const status = ok ? "delivered" : retry ? "retry" : "dead";
    await tx(async (q) => {
      const [owned] = await q(
        sql`update jobs set status=${status},tries=${n},due=${retry ? due : now},lease=0,owner=null where id=${j.id} and owner=${j.owner} and lease>${Date.now()} returning id`,
      );
      if (!owned) return;
      await q(
        sql`insert into attempts values(${id()},${j.project},${j.id},${now},${code},${now - start},${code ? "HTTP " + code : "Network, timeout or response limit"})`,
      );
      const [d] = await q(
        sql`select failures from destinations where id=${j.dest}${lock}`,
      );
      const failures = ok ? 0 : d.failures + 1,
        until = failures >= cfg.threshold ? now + cfg.cooldown : 0;
      await q(
        sql`update destinations set failures=${failures},until=${until} where id=${j.dest}`,
      );
      if (until) await audit(q, j.project, "Circuit opened", j.dest);
      await audit(q, j.project, status, j.id);
      const route = JSON.parse(j.config);
      if (status === "dead" && route.backup) {
        const [e] = await q(sql`select * from events where id=${j.event}`);
        await enqueue(
          q,
          e,
          { ...route, dest: route.backup, backup: undefined },
          now,
          j.id,
        );
      }
    });
    return true;
  } finally {
    clearInterval(beat);
  }
}
export async function cleanup() {
  await tx(async (q) => {
    await q(sql`delete from sessions where expires<${Date.now()}`);
    await q(sql`delete from tokens where expires<${Date.now()}`);
    await q(sql`delete from limits_api where expires<${Date.now()}`);
    await q(sql`delete from dedup where expires<${Date.now()}`);
    for (const p of await q(
      sql`select projects.id,days from projects join orgs on projects.org=orgs.id join plans on plan=plans.name`,
    )) {
      await q(
        sql`delete from events where project=${p.id} and created<${Date.now() - 86400000 * Math.min(p.days, +env.EVENT_RETENTION_DAYS!)} and not exists (select 1 from jobs where jobs.event=events.id and status in ('active','pending','paused','retry','dead'))`,
      );
    }
  });
}
export function run() {
  let stopped = false;
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const heartbeat = () =>
    query(
      sql`insert into workers values(${worker},${Date.now()}) on conflict(id) do update set beat=excluded.beat`,
    ).catch(() => console.error("Heartbeat failed"));
  void heartbeat();
  const timer = setInterval(heartbeat, 10000);
  const scheduler =
    env.ENABLE_SCHEDULER === "true"
      ? setInterval(
          () => void cleanup().catch(() => console.error("Cleanup failed")),
          3600000,
        )
      : undefined;
  const loops = Array.from({ length: +env.WORKER_CONCURRENCY! }, async () => {
    while (!stopped) {
      if (
        !(await processOne().catch(() => {
          console.error("Worker transaction failed");
          return false;
        }))
      )
        await sleep(+env.WORKER_POLL_INTERVAL_MS!);
    }
  });
  return async () => {
    stopped = true;
    clearInterval(timer);
    clearInterval(scheduler);
    await Promise.all(loops);
  };
}
