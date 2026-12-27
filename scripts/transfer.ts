import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { root } from "../packages/config/index.ts";
import {
  postgres,
  migrate,
  tx,
  sqlite,
  sql,
  close,
} from "../packages/database/index.ts";
if (!postgres || !process.argv[2]?.startsWith("file:"))
  throw Error("Set PostgreSQL target and pass source file: URL");
if (!existsSync(resolve(root, process.argv[2].slice(5))))
  throw Error("Source does not exist");
const source = sqlite(process.argv[2]);
source.exec("begin");
await migrate();
await tx(async (q) => {
  for (const table of "users orgs members projects environments sources destinations routes events dedup jobs attempts keys_api activity limits_api plans".split(
    " ",
  )) {
    const t = sql.identifier(table);
    if (table === "plans") await q(sql`delete from plans`);
    else if ((await q(sql`select 1 from ${t} limit 1`)).length)
      throw Error("Target must be empty");
    for (const row of source.prepare("select * from " + table).iterate()) {
      await q(
        sql`insert into ${t} (${sql.join(
          Object.keys(row).map((k) => sql.identifier(k)),
          sql.raw(","),
        )}) values (${sql.join(
          Object.values(row).map((v) => sql`${v}`),
          sql.raw(","),
        )})`,
      );
    }
  }
  await q(
    sql.raw(
      "select setval('activity_id_seq',coalesce(max(id),0)+1,false) from activity",
    ),
  );
});
source.close();
await close();
