"use client";
import { useState, useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  LayoutDashboard,
  Webhook,
  Send,
  Workflow,
  Activity,
  Package,
  Layers,
  TriangleAlert,
  KeyRound,
  Users,
  Settings,
  PanelLeft,
  Plus,
  Book,
  LogOut,
  Bell,
  ChartColumn,
  History,
  FlaskConical,
  Boxes,
  CreditCard,
  Shield,
  Search,
  Copy,
  X,
} from "lucide-react";
import dynamic from "next/dynamic";
import { api, call, pretty, logo, Badge, Modal, Download } from "./common";
import Summary from "./summary";
const Analytics = dynamic(() => import("./analytics"));
const Builder = dynamic(() => import("./workflow"), { ssr: false });
const sections: Record<string, any> = {
  Overview: LayoutDashboard,
  Sources: Webhook,
  Destinations: Send,
  Workflows: Workflow,
  Events: Activity,
  Deliveries: Package,
  Queue: Layers,
  "Dead letters": TriangleAlert,
  Analytics: ChartColumn,
  Alerts: Bell,
  "API keys": KeyRound,
  Projects: Boxes,
  Team: Users,
  Audit: History,
  Billing: CreditCard,
  Account: Settings,
  Admin: Shield,
};
const tables: Record<string, string> = {
  Overview: "events",
  Sources: "sources",
  Destinations: "destinations",
  Events: "events",
  Deliveries: "jobs",
  Queue: "jobs",
  "Dead letters": "jobs",
  Alerts: "activity",
  Audit: "activity",
  "API keys": "keys_api",
  Team: "members",
  Workflows: "routes",
  Analytics: "attempts",
};
export default function Dashboard({ user, refresh, theme, plans }: any) {
  const [page, go] = useState("Overview"),
    [side, toggle] = useState(true),
    [project, pick] = useState(""),
    [orgId, choose] = useState(""),
    [environment, setEnv] = useState(""),
    [modal, show] = useState(""),
    [item, select] = useState<any>({}),
    [search, find] = useState(""),
    [error, fail] = useState(""),
    [notice, tell] = useState(""),
    [live, online] = useState(false),
    [selected, mark] = useState<string[]>([]);
  const org = user.orgs.find((o: any) => o.id === orgId) || user.orgs[0],
    projects = user.projects.filter((x: any) => x.org === org?.id);
  const p = projects.find((x: any) => x.id === project)?.id || projects[0]?.id,
    path = "projects/" + p + "/";
  const state = useQuery({
    queryKey: ["state", p],
    queryFn: () => call(path + "state"),
    enabled: !!p,
    refetchInterval: 10000,
  });
  const admin = useQuery({
    queryKey: ["admin"],
    queryFn: () => call("admin"),
    enabled: page === "Admin" && user.admin,
  });
  const s = state.data,
    env =
      s?.environments.find((x: any) => x.id === environment)?.id ||
      s?.environments[0]?.id;
  const endpoints = (key: string) =>
    s?.[key]?.filter((x: any) => x.env === env) || [];
  const scoped = {
    ...s,
    sources: endpoints("sources"),
    destinations: endpoints("destinations"),
  };
  const table = tables[page];
  const open = (title: string, data: any = {}) => {
    select(data);
    show(title);
    fail("");
  };
  const change = (value: string) => {
    go(value);
    find("");
    mark([]);
    show("");
    fail("");
    if (innerWidth < 800) toggle(false);
  };
  useEffect(() => {
    if (innerWidth < 800) toggle(false);
    const key = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "k") {
        e.preventDefault();
        open("Navigate");
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  useEffect(() => {
    if (!p) return;
    const es = new EventSource(api + "/" + path + "stream", {
      withCredentials: true,
    });
    es.onopen = () => online(true);
    es.onerror = () => online(false);
    es.onmessage = () => void state.refetch();
    return () => {
      es.close();
      online(false);
    };
  }, [p]);
  useEffect(() => {
    const t = setTimeout(() => tell(""), 3500);
    return () => clearTimeout(t);
  }, [notice]);
  async function act(op: string, b: any = {}, global = false) {
    try {
      const data = await call(global ? op : path + op, b);
      if (op === "auth/logout" || op === "account") {
        location.reload();
        return;
      }
      show("");
      fail("");
      refresh();
      if (p) void state.refetch();
      if (page === "Admin") void admin.refetch();
      if (data.secret) open("Save this secret now", { secret: data.secret });
      else tell("Saved");
      mark([]);
    } catch (e: any) {
      fail(e.message);
    }
  }
  async function inspect(x: any) {
    try {
      open(
        "Inspector",
        table === "events" || table === "jobs"
          ? await call(path + table + "/" + x.id)
          : x,
      );
    } catch (e: any) {
      fail(e.message);
    }
  }
  const orgOp = (op: string) => "orgs/" + org.id + "/" + op;
  const newOrg = (
    <button onClick={() => open("Organization")}>New organization</button>
  );
  const newProject = (
    <button className="primary" onClick={() => open("Project")}>
      <Plus size={16} />
      New project
    </button>
  );
  const sideLinks = Object.keys(sections).filter(
    (k) => k !== "Admin" || user.admin,
  );
  const rows = (scoped[table] || [])
    .filter((x: any) =>
      page === "Queue"
        ? ["pending", "retry", "active", "paused"].includes(x.status)
        : page === "Dead letters"
          ? x.status === "dead"
          : page === "Alerts"
            ? ["dead", "Circuit opened", "Invalid signature"].includes(x.action)
            : true,
    )
    .filter((x: any) =>
      JSON.stringify(x).toLowerCase().includes(search.toLowerCase()),
    );
  const edit = modal === "Source" || modal === "Destination";
  const fields: Record<string, string[]> = {
    events: ["kind", "id", "created", "bytes", "duplicates"],
    jobs: ["status", "id", "dest", "tries", "due"],
    activity: ["action", "subject", "actor", "created"],
    attempts: ["job", "code", "duration", "created"],
    sources: ["name", "id", "enabled"],
    destinations: ["name", "url", "failures", "until", "enabled"],
    routes: ["source", "dest", "created", "enabled"],
    keys_api: ["scope", "id", "expires", "hits"],
    members: ["email", "role"],
  };
  const display = (x: any, k: string) => {
    const v = x[k];
    if (k === "status" || k === "action") return <Badge value={v} />;
    if (k === "enabled") return <Badge value={v ? "online" : "offline"} />;
    if (k === "until")
      return v > Date.now() ? "Open" : v ? "Half-open" : "Closed";
    if (["expires", "created", "due"].includes(k))
      return new Date(v).toLocaleString();
    if (k === "dest" || k === "source")
      return (
        s[k === "dest" ? "destinations" : "sources"].find(
          (e: any) => e.id === v,
        )?.name || v
      );
    return typeof v === "string" && /^[a-f0-9]{36}$/.test(v) ? (
      <code title={v}>{v.slice(0, 10)}…</code>
    ) : (
      v
    );
  };
  const copy = (v: string) =>
    navigator.clipboard
      .writeText(v)
      .then(() => tell("Copied"))
      .catch(() => open("Inspector", { value: v }));
  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const b: any = Object.fromEntries(new FormData(e.currentTarget));
    try {
      if (edit) {
        const cfg = JSON.parse(b.config);
        delete b.config;
        if (!b.secret) delete b.secret;
        void act(modal.toLowerCase() + "s", { ...cfg, ...b, env, id: item.id });
      } else if (modal === "Replay")
        void act("replay", {
          id: item.id,
          dest: b.dest || undefined,
          due: b.due ? new Date(b.due).getTime() : undefined,
          payload: b.payload ? JSON.parse(b.payload) : undefined,
          transformed: b.mode === "transformed",
          current: b.mode === "current",
        });
      else if (modal === "Plan")
        void act("admin", { table: "plans", ...JSON.parse(b.config) }, true);
      else if (modal === "Account settings")
        void act("account", { ...b, delete: b.delete === "on" }, true);
      else if (modal === "API key") void act("keys", b);
      else if (modal === "Environment") void act("environments", b);
      else
        void act(
          modal === "Project"
            ? orgOp("projects")
            : modal === "Invite"
              ? orgOp("invite")
              : "orgs",
          b,
          true,
        );
    } catch (e: any) {
      fail(e.message);
    }
  }
  return (
    <div className="flex">
      {side && (
        <aside>
          <div className="bar px-2 mb-6">
            {logo}
            <button className="md:hidden w-auto" onClick={() => toggle(false)}>
              <X size={15} />
            </button>
          </div>
          {sideLinks.map((k) => {
            const Icon = sections[k];
            return (
              <div key={k}>
                {["Overview", "Events", "API keys"].includes(k) && (
                  <small>
                    {k === "Overview"
                      ? "Workspace"
                      : k === "Events"
                        ? "Monitor"
                        : "Manage"}
                  </small>
                )}
                <button
                  className={page === k ? "active" : ""}
                  onClick={() => change(k)}
                >
                  <Icon size={17} />
                  {k}
                </button>
              </div>
            );
          })}
          <small>Resources</small>
          {user.local && (
            <a className="btn" href="http://localhost:3001" target="_blank">
              <FlaskConical size={17} />
              Playground
            </a>
          )}
          <a className="btn" href={api.replace("/v1", "/docs")} target="_blank">
            <Book size={17} />
            API docs
          </a>
          <button onClick={() => void act("auth/logout", {}, true)}>
            <LogOut size={17} />
            Sign out
          </button>
        </aside>
      )}
      <div className="flex-1 min-w-0">
        <header>
          <div className="row flex-wrap">
            <button
              aria-label="Toggle navigation"
              onClick={() => toggle(!side)}
            >
              <PanelLeft size={17} />
            </button>
            {org && (
              <select
                aria-label="Organization"
                value={org.id}
                onChange={(e) => {
                  choose(e.target.value);
                  change("Overview");
                }}
              >
                {user.orgs.map((o: any) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </select>
            )}
            {p && (
              <select
                aria-label="Project"
                value={p}
                onChange={(e) => {
                  pick(e.target.value);
                  change("Overview");
                }}
              >
                {projects.map((o: any) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </select>
            )}
            {s && (
              <select
                aria-label="Endpoint environment"
                value={env}
                onChange={(e) => setEnv(e.target.value)}
              >
                {s.environments.map((o: any) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </select>
            )}
          </div>
          <div className="row">
            <button onClick={() => open("Navigate")}>
              <Search size={16} />
              Ctrl K
            </button>
            {theme}
            <button onClick={() => change("Account")}>
              {user.name.slice(0, 2).toUpperCase()}
            </button>
          </div>
        </header>
        <section className="content">
          {error && !modal && (
            <p className="error p-3" role="alert">
              {error}
            </p>
          )}
          {!p ? (
            <div className="box stack">
              <h1>Welcome, {user.name}</h1>
              <p>
                {org
                  ? "Create your first project to start receiving events."
                  : "Create an organization or accept an invitation."}
              </p>
              {org && newProject}
              {newOrg}
              <button onClick={() => open("Join")}>Join with token</button>
            </div>
          ) : !s ? (
            <p className="box animate-pulse">
              {state.error?.message || "Loading project…"}
            </p>
          ) : (
            <>
              <div className="bar">
                <div>
                  <h1>{page}</h1>
                  <p className="mt-1">
                    {edit ||
                    ["Sources", "Destinations", "Workflows"].includes(page)
                      ? "Endpoint environment · " +
                        s.environments.find((x: any) => x.id === env)?.name
                      : "Project-wide · all environments"}
                  </p>
                </div>
                <div className="row">
                  <small>
                    {s.health.beat > Date.now() - 30000
                      ? "Worker online"
                      : "Worker unavailable"}
                  </small>
                  <Badge value={live ? "Live" : "Polling"} />
                  {[
                    "Sources",
                    "Destinations",
                    "Overview",
                    "API keys",
                    "Team",
                  ].includes(page) && (
                    <button
                      className="primary"
                      onClick={() =>
                        open(
                          page === "Destinations"
                            ? "Destination"
                            : page === "API keys"
                              ? "API key"
                              : page === "Team"
                                ? "Invite"
                                : "Source",
                        )
                      }
                    >
                      <Plus size={16} />
                      {page === "Destinations"
                        ? "New destination"
                        : page === "API keys"
                          ? "New key"
                          : page === "Team"
                            ? "Invite"
                            : "New source"}
                    </button>
                  )}
                </div>
              </div>
              {["Overview", "Analytics"].includes(page) && <Summary s={s} />}
              {page === "Analytics" && <Analytics path={path} state={s} />}
              {page === "Workflows" && (
                <Builder
                  key={env}
                  state={scoped}
                  path={path}
                  save={(body) => void act("routes", body)}
                />
              )}
              {page === "Projects" && (
                <div className="box stack">
                  <h2>{org.name}</h2>
                  <div className="bar">
                    {newOrg}
                    {newProject}
                    <button onClick={() => open("Environment")}>
                      New environment
                    </button>
                    <button onClick={() => open("Join")}>
                      Join with token
                    </button>
                  </div>
                  {projects.map((x: any) => (
                    <button
                      key={x.id}
                      onClick={() => {
                        pick(x.id);
                        change("Overview");
                      }}
                    >
                      {x.name} · {x.id}
                    </button>
                  ))}
                  <button onClick={() => copy(p)}>
                    Copy current project ID
                  </button>
                </div>
              )}
              {page === "Billing" && (
                <>
                  <h2>
                    {user.local
                      ? "Local billing simulator · No payments"
                      : "Subscription"}{" "}
                    · {org.plan}
                  </h2>
                  <p>
                    {s.usage.used} of {s.usage.volume} events this month ·{" "}
                    {s.usage.days} plan retention days
                  </p>
                  {plans.map((x: any) => (
                    <div key={x.name} className="box bar">
                      <strong>
                        {x.name} ·{" "}
                        {x.price < 0 ? "Custom" : "₹" + x.price + "/mo"}
                      </strong>
                      <p>
                        {x.volume} events · {x.days} days · {x.projects}{" "}
                        projects
                      </p>
                      {user.local && (
                        <button
                          onClick={() =>
                            void act(orgOp("plan"), { plan: x.name }, true)
                          }
                        >
                          Simulate plan
                        </button>
                      )}
                    </div>
                  ))}
                </>
              )}
              {page === "Account" && (
                <div className="box stack">
                  <h2>{user.name}</h2>
                  {user.email}
                  <code>{user.id}</code>
                  <button onClick={() => open("Account settings")}>
                    Edit profile and revoke sessions
                  </button>
                  <button onClick={() => void act("auth/logout", {}, true)}>
                    Sign out
                  </button>
                </div>
              )}
              {page === "Admin" && admin.data && (
                <div className="box stack">
                  <pre>{pretty(admin.data)}</pre>
                  {["users", "orgs"].map((t) =>
                    admin.data[t].map((x: any) => (
                      <button
                        key={x.id}
                        onClick={() =>
                          void act("admin", { table: t, id: x.id }, true)
                        }
                      >
                        {x.suspended ? "Restore" : "Suspend"}{" "}
                        {x.email || x.name}
                      </button>
                    )),
                  )}
                  {plans.map((x: any) => (
                    <button key={x.name} onClick={() => open("Plan", x)}>
                      Edit {x.name}
                    </button>
                  ))}
                </div>
              )}

              {table && (
                <div className="card overflow-hidden">
                  <div className="bar p-5">
                    <h2>
                      {page === "Overview"
                        ? "Recent events"
                        : table === "routes"
                          ? "Route versions"
                          : "Latest records"}{" "}
                      <small>· {rows.length}</small>
                    </h2>
                    <div className="row flex-wrap">
                      <input
                        type="search"
                        className="max-w-48"
                        value={search}
                        onChange={(e) => find(e.target.value)}
                        placeholder="Filter latest 100…"
                      />
                      <Download data={rows} />
                      {selected.length > 0 && (
                        <button
                          onClick={() =>
                            confirm("Replay " + selected.length + " jobs?") &&
                            void act("replay", { ids: selected, confirm: true })
                          }
                        >
                          Replay selected
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="overflow-auto">
                    <table>
                      <thead>
                        <tr>
                          {fields[table].map((k) => (
                            <th key={k}>
                              {k === "until" ? "Circuit" : k.toUpperCase()}
                            </th>
                          ))}
                          <th>Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {rows.map((x: any) => (
                          <tr key={x.id || x.uid}>
                            {fields[table].map((k) => (
                              <td key={k}>{display(x, k)}</td>
                            ))}
                            <td>
                              <div className="row">
                                <button onClick={() => void inspect(x)}>
                                  Inspect
                                </button>
                                {["sources", "destinations", "routes"].includes(
                                  table,
                                ) && (
                                  <button
                                    onClick={() =>
                                      void act("toggle", { table, id: x.id })
                                    }
                                  >
                                    {x.enabled ? "Pause" : "Enable"}
                                  </button>
                                )}
                                {table === "sources" && (
                                  <button
                                    onClick={() =>
                                      copy(s.base + "/webhooks/in/" + x.id)
                                    }
                                  >
                                    <Copy size={12} />
                                    URL
                                  </button>
                                )}
                                {table === "destinations" && (
                                  <button
                                    onClick={() =>
                                      void act("reset", { id: x.id })
                                    }
                                  >
                                    Reset circuit
                                  </button>
                                )}
                                {["sources", "destinations"].includes(
                                  table,
                                ) && (
                                  <button
                                    onClick={() =>
                                      open(
                                        table === "sources"
                                          ? "Source"
                                          : "Destination",
                                        x,
                                      )
                                    }
                                  >
                                    Edit
                                  </button>
                                )}
                                {table === "members" &&
                                  org.role === "owner" &&
                                  x.role !== "owner" && (
                                    <button
                                      onClick={() =>
                                        confirm(
                                          "Transfer ownership to " +
                                            x.email +
                                            "?",
                                        ) &&
                                        void act(
                                          orgOp("transfer"),
                                          { uid: x.uid },
                                          true,
                                        )
                                      }
                                    >
                                      Transfer
                                    </button>
                                  )}
                                {table === "members" && x.role !== "owner" && (
                                  <button
                                    onClick={() =>
                                      confirm("Remove member?") &&
                                      void act(
                                        orgOp("remove"),
                                        { uid: x.uid },
                                        true,
                                      )
                                    }
                                  >
                                    Remove
                                  </button>
                                )}
                                {table === "keys_api" && (
                                  <button
                                    onClick={() =>
                                      confirm("Revoke this key?") &&
                                      void act("revoke", { id: x.id })
                                    }
                                  >
                                    Revoke
                                  </button>
                                )}
                                {page === "Alerts" && !x.seen && (
                                  <button
                                    onClick={() =>
                                      void act("ack", { id: String(x.id) })
                                    }
                                  >
                                    Acknowledge
                                  </button>
                                )}
                                {table === "jobs" && (
                                  <>
                                    <button onClick={() => open("Replay", x)}>
                                      Replay
                                    </button>
                                    {(["retry", "pending", "paused"].includes(
                                      x.status,
                                    )
                                      ? [
                                          x.status === "paused"
                                            ? "pending"
                                            : "paused",
                                          "cancelled",
                                        ]
                                      : x.status === "dead"
                                        ? ["archived"]
                                        : []
                                    ).map((status) => (
                                      <button
                                        key={status}
                                        onClick={() =>
                                          void act("control", {
                                            id: x.id,
                                            status,
                                          })
                                        }
                                      >
                                        {
                                          {
                                            pending: "Resume",
                                            paused: "Pause",
                                            cancelled: "Cancel",
                                            archived: "Archive",
                                          }[status]
                                        }
                                      </button>
                                    ))}
                                    <input
                                      type="checkbox"
                                      aria-label="Select for replay"
                                      checked={selected.includes(x.id)}
                                      onChange={(e) =>
                                        mark(
                                          e.target.checked
                                            ? [...selected, x.id]
                                            : selected.filter(
                                                (id) => id !== x.id,
                                              ),
                                        )
                                      }
                                    />
                                  </>
                                )}
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {!rows.length && (
                    <div className="text-center p-10 stack">
                      <h2>No matching records</h2>
                      {page === "Overview" && (
                        <p>
                          Create a source, add a destination and connect them
                          under Workflows.
                        </p>
                      )}
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </section>
      </div>
      {notice && (
        <div role="status" className="box fixed right-4 bottom-4 z-10">
          {notice}
        </div>
      )}
      {modal && (
        <Modal title={modal} close={() => show("")}>
          {error && (
            <div className="error p-2" role="alert">
              {error}
            </div>
          )}
          {modal === "Navigate" ? (
            <div className="stack">
              {sideLinks.map((k) => (
                <button key={k} onClick={() => change(k)}>
                  {k}
                </button>
              ))}
            </div>
          ) : modal === "Inspector" || item.secret ? (
            <div className="stack">
              <pre>{item.secret || pretty(item)}</pre>
              <button onClick={() => copy(item.secret || pretty(item))}>
                Copy
              </button>
              {!item.secret && <Download data={item} />}
            </div>
          ) : (
            <form onSubmit={submit}>
              {[
                "Project",
                "Organization",
                "Environment",
                "Source",
                "Destination",
                "Account settings",
              ].includes(modal) && (
                <label>
                  Name
                  <input
                    required
                    name="name"
                    defaultValue={
                      item.name ||
                      (modal === "Account settings" ? user.name : "")
                    }
                  />
                </label>
              )}
              {modal === "Join" && (
                <label>
                  Invitation token
                  <input name="token" required />
                </label>
              )}
              {modal === "Account settings" && (
                <>
                  <label>
                    Current password
                    <input type="password" name="password" required />
                  </label>
                  <label>
                    New password
                    <input type="password" name="next" minLength={10} />
                  </label>
                  <label>
                    Delete my account
                    <input type="checkbox" name="delete" />
                  </label>
                </>
              )}
              {modal === "Invite" && (
                <>
                  <label>
                    Email
                    <input name="email" type="email" required />
                  </label>
                  <select name="role">
                    {["viewer", "developer", "operator", "admin"].map((k) => (
                      <option key={k}>{k}</option>
                    ))}
                  </select>
                </>
              )}
              {modal === "API key" && (
                <label>
                  Scope · 30 days
                  <select name="scope">
                    <option>publish</option>
                    <option>read</option>
                    <option>manage</option>
                  </select>
                </label>
              )}
              {modal === "Destination" && (
                <label>
                  Endpoint URL
                  <input
                    required
                    type="url"
                    name="url"
                    defaultValue={item.url}
                    placeholder="http://127.0.0.1:4001/200"
                  />
                </label>
              )}
              {edit && (
                <label>
                  {modal === "Destination"
                    ? "Optional signing secret"
                    : item.id
                      ? "Rotate secret"
                      : "Secret · generated when blank"}
                  <input type="password" name="secret" minLength={16} />
                </label>
              )}
              {(edit || modal === "Plan") && (
                <label>
                  Configuration · JSON
                  <textarea
                    rows={9}
                    name="config"
                    defaultValue={pretty(
                      item.config ||
                        (modal === "Source"
                          ? { provider: "generic", methods: ["POST"], rpm: 600 }
                          : modal === "Destination"
                            ? {
                                attempts: 10,
                                timeout: 10000,
                                policy: "custom",
                                intervals: [
                                  10000, 30000, 120000, 600000, 1800000,
                                  3600000, 21600000, 43200000, 86400000,
                                ],
                              }
                            : item),
                    )}
                  />
                </label>
              )}
              {modal === "Replay" && (
                <>
                  <select name="mode">
                    <option value="historical">Original rules</option>
                    <option value="current">Current transformation</option>
                    <option value="transformed">Previously transformed</option>
                  </select>
                  <select name="dest">
                    <option value="">Original destination</option>
                    {s.destinations.map((x: any) => (
                      <option value={x.id} key={x.id}>
                        {x.name}
                      </option>
                    ))}
                  </select>
                  <label>
                    Optional replacement payload
                    <textarea name="payload" />
                  </label>
                  <label>
                    Optional scheduled time
                    <input type="datetime-local" name="due" />
                  </label>
                </>
              )}
              <button className="primary">
                {modal === "Replay" ? "Replay" : "Save"}
              </button>
            </form>
          )}
        </Modal>
      )}
    </div>
  );
}
