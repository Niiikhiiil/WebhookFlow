import { Router, type Request } from "express";
import { rateLimit } from "express-rate-limit";
import { scrypt, randomBytes } from "node:crypto";
import fs from "node:fs";
import { z } from "zod";
import {
  env,
  prod,
  root,
  check,
  id,
  hash,
} from "../../packages/config/index.ts";
import {
  sql,
  tx,
  query,
  lock,
  type Query,
} from "../../packages/database/index.ts";
import { equal } from "../../packages/signature-engine/index.ts";
import { name } from "../../packages/validation/index.ts";
export const auth = Router();
const email = z.string().email().max(254).toLowerCase();
const digest = (token: string) => hash(env.SESSION_SECRET + ":" + token);
const password = (v: string, salt = id()) =>
  new Promise<string>((resolve, reject) =>
    scrypt(
      z.string().min(10).max(256).parse(v),
      salt,
      64,
      { N: 32768, maxmem: 67108864 },
      (e, b) => (e ? reject(e) : resolve(salt + "." + b.toString("hex"))),
    ),
  );
async function mail(q: Query, to: string, org: string | null, role: string) {
  check(!prod, 503, "Mail adapter unavailable");
  const token = randomBytes(32).toString("hex");
  await q(
    sql`insert into tokens values(${digest(token)},${to},${org},${role},${Date.now() + 3600000})`,
  );
  fs.mkdirSync(root + "data", { recursive: true });
  fs.appendFileSync(
    root + "data/outbox.jsonl",
    JSON.stringify({ to, role, token }) + "\n",
    { mode: 0o600 },
  );
}
auth.use("/auth", rateLimit({ limit: 30, windowMs: 60000 }));
auth.post("/auth/:op", async (r, res) => {
  const b = r.body,
    op = r.params.op;
  if (op === "logout") {
    await query(sql`delete from sessions where id=${digest(r.cookies.sid)}`);
    res.clearCookie("sid").json({ ok: true });
    return;
  }
  if (op === "reset") {
    const pass = await password(b.password);
    await tx(async (q) => {
      const [t] = await q(
        sql`delete from tokens where id=${digest(b.token)} and expires>${Date.now()} and org is null returning email`,
      );
      check(t);
      const [u] = await q(
        sql`update users set password=${pass} where email=${t.email} returning id`,
      );
      await q(sql`delete from sessions where uid=${u.id}`);
    });
    res.json({ ok: true });
    return;
  }
  const address = email.parse(b.email);
  const [u] = await query(sql`select * from users where email=${address}`);
  if (op === "forgot") {
    check(!prod, 503, "Email unavailable");
    if (u) await tx((q) => mail(q, address, null, "reset"));
    res.json({ ok: true });
    return;
  }
  check(["register", "login"].includes(op));
  const pass = await password(b.password, u?.password.split(".")[0]);
  const uid = u?.id || id(),
    token = id() + id();
  await tx(async (q) => {
    if (op === "register") {
      check(!u, 409, "Email already registered");
      await q(
        sql`insert into users(id,email,name,password) values(${uid},${address},${name.parse(b.name || address)},${pass})`,
      );
    } else
      check(
        u && !u.suspended && equal(pass, u.password),
        401,
        "Invalid credentials",
      );
    await q(
      sql`insert into sessions values(${digest(token)},${uid},${Date.now() + 604800000})`,
    );
  });
  res
    .cookie("sid", token, {
      httpOnly: true,
      sameSite: "strict",
      secure: prod,
      maxAge: 604800000,
    })
    .json({ id: uid });
});
export async function session(r: Request) {
  const [u] = await query(
    sql`select users.id,email,name from sessions join users on users.id=uid where sessions.id=${digest(r.cookies.sid)} and expires>${Date.now()} and suspended=0`,
  );
  return u;
}
auth.use(async (r, res, next) => {
  if (r.headers.authorization && r.path.startsWith("/projects/")) return next();
  const user = await session(r);
  check(user, 401, "Sign in required");
  res.locals.user = user;
  next();
});
auth.get("/me", async (r, res) => {
  const u = res.locals.user;
  res.json({
    ...u,
    admin: u.id === env.ADMIN_USER_ID,
    local: !prod,
    orgs: await query(
      sql`select orgs.*,role from orgs join members on org=id where uid=${u.id} and suspended=0`,
    ),
    projects: await query(
      sql`select projects.* from projects join members on members.org=projects.org join orgs on orgs.id=members.org where uid=${u.id} and suspended=0`,
    ),
  });
});
auth.post("/account", async (r, res) => {
  const user = res.locals.user,
    b = r.body;
  const [u] = await query(sql`select password from users where id=${user.id}`);
  check(
    equal(u.password, await password(b.password, u.password.split(".")[0])),
    403,
  );
  const pass = b.next ? await password(b.next) : u.password;
  await tx(async (q) => {
    if (b.delete) {
      check(
        !(
          await q(
            sql`select 1 from members where uid=${user.id} and role='owner'`,
          )
        ).length,
        409,
        "Transfer ownership first",
      );
      await q(sql`delete from users where id=${user.id}`);
    } else
      await q(
        sql`update users set password=${pass},name=${name.parse(b.name || user.name)} where id=${user.id}`,
      );
    await q(sql`delete from sessions where uid=${user.id}`);
  });
  res.json({ ok: true });
});
auth.post("/orgs", async (r, res) => {
  const u = res.locals.user,
    org = id();
  await tx(async (q) => {
    if (r.body.token) {
      const [t] = await q(
        sql`delete from tokens where id=${digest(r.body.token)} and email=${u.email} and expires>${Date.now()} and org is not null returning *`,
      );
      check(t);
      await q(sql`insert into members values(${t.org},${u.id},${t.role})`);
    } else {
      await q(
        sql`insert into orgs(id,name) values(${org},${name.parse(r.body.name)})`,
      );
      await q(sql`insert into members values(${org},${u.id},'owner')`);
    }
  });
  res.json({ ok: true });
});
auth.post("/orgs/:org/:op", async (r, res) => {
  const { org, op } = r.params,
    b = r.body;
  const result = await tx(async (q) => {
    const [plan] = await q(
      sql`select plans.*,members.role from members join orgs on orgs.id=members.org join plans on plan=plans.name where org=${org} and uid=${res.locals.user.id} and suspended=0${lock}`,
    );
    check(plan && ["owner", "admin"].includes(plan.role), 403);
    if (op === "projects") {
      const [count] = await q(
        sql`select count(*) n from projects where org=${org}`,
      );
      check(+count.n < plan.projects, 429, "Project quota reached");
      const p = id();
      await q(
        sql`insert into projects values(${p},${org},${name.parse(b.name)})`,
      );
      await q(sql`insert into environments values(${id()},${p},'Development')`);
      return { id: p };
    }
    if (op === "invite")
      await mail(
        q,
        email.parse(b.email),
        org,
        z.enum(["admin", "developer", "operator", "viewer"]).parse(b.role),
      );
    else if (op === "plan" && !prod) {
      check((await q(sql`select * from plans where name=${b.plan}`)).length);
      await q(sql`update orgs set plan=${b.plan} where id=${org}`);
    } else if (op === "transfer" && plan.role === "owner") {
      const rows = await q(
        sql`update members set role='owner' where org=${org} and uid=${name.parse(b.uid)} and uid<>${res.locals.user.id} returning uid`,
      );
      check(rows.length);
      await q(
        sql`update members set role='admin' where org=${org} and uid=${res.locals.user.id}`,
      );
    } else if (op === "remove")
      await q(
        sql`delete from members where org=${org} and uid=${name.parse(b.uid)} and role!='owner'`,
      );
    else check(false);
    return { ok: true };
  });
  res.json(result);
});
