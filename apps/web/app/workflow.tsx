"use client";
import {
  ReactFlow,
  Background,
  Controls,
  useNodesState,
  useEdgesState,
  addEdge,
  Position,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { useState } from "react";
import { pretty, call, Download } from "./common";
import dynamic from "next/dynamic";
const Editor = dynamic(() => import("@uiw/react-textarea-code-editor"), {
  ssr: false,
});
const labels = [
  "Source + signature",
  "Filter",
  "Transform",
  "Delay",
  "Destination",
];
const initial = labels.map((label, i) => ({
  id: String(i),
  deletable: false,
  position: { x: i * 210, y: 50 },
  sourcePosition: Position.Right,
  targetPosition: Position.Left,
  data: { label },
}));
const links = labels
  .slice(1)
  .map((_, i) => ({
    source: String(i),
    target: String(i + 1),
    id: "e" + i,
    animated: true,
  }));
export default function Workflow({
  state,
  path,
  save,
}: {
  state: any;
  path: string;
  save: (body: any) => void;
}) {
  const [nodes, , onNodesChange] = useNodesState(initial),
    [edges, setEdges, onEdgesChange] = useEdgesState<any>(links);
  const [cfg, setCfg] = useState(
      pretty({
        source: state.sources[0]?.id || "",
        dest: state.destinations[0]?.id || "",
        delay: 0,
        steps: [],
      }),
    ),
    [input, setInput] = useState(
      pretty({ type: "order.completed", amount: 1500 }),
    ),
    [output, setOutput] = useState("");
  function read() {
    if (edges.length !== 4) throw Error("Reconnect all steps");
    return JSON.parse(cfg);
  }
  function run(action: () => void) {
    try {
      action();
    } catch (e: any) {
      setOutput(e.message);
    }
  }
  let c: any = {};
  try {
    c = JSON.parse(cfg) || {};
  } catch {}
  return (
    <div className="stack">
      <div className="box stack">
        <div className="bar">
          {["source", "dest", "backup"].map((k, i) => (
            <label className="flex-1" key={k}>
              {["Source", "Destination", "Optional failover"][i]}
              <select
                value={c[k] || ""}
                onChange={(e) =>
                  setCfg(pretty({ ...c, [k]: e.target.value || undefined }))
                }
              >
                <option value="">Select…</option>
                {state[i ? "destinations" : "sources"].map((x: any) => (
                  <option value={x.id} key={x.id}>
                    {x.name}
                  </option>
                ))}
              </select>
            </label>
          ))}
          <select
            aria-label="Load version"
            value=""
            onChange={(e) => {
              const v = state.routes.find((r: any) => r.id === e.target.value);
              if (v) setCfg(pretty(v.config));
            }}
          >
            <option value="">Load version…</option>
            {state.routes.map((r: any) => (
              <option value={r.id} key={r.id}>
                {new Date(r.created).toLocaleString()}
              </option>
            ))}
          </select>
        </div>
        <div style={{ height: 190 }}>
          <ReactFlow
            nodes={nodes}
            edges={edges}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onConnect={(c) => setEdges((es) => addEdge(c, es))}
            isValidConnection={(c) => Number(c.target) === Number(c.source) + 1}
            fitView
          >
            <Background />
            <Controls />
          </ReactFlow>
        </div>
        <p>
          Save one path per destination. Saving the same pair replaces its
          active version.
        </p>
        <form
          style={{ display: "flex", flexWrap: "wrap" }}
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            run(() => {
              const x = read();
              let value = f.get("value");
              try {
                value = JSON.parse(String(value));
              } catch {}
              const next = { path: f.get("field"), op: f.get("op"), value };
              x.filter = x.filter
                ? { [String(f.get("group"))]: [x.filter, next] }
                : next;
              setCfg(pretty(x));
            });
          }}
        >
          <select name="group">
            <option>and</option>
            <option>or</option>
          </select>
          <input className="flex-1" name="field" defaultValue="payload.type" />
          <select name="op">
            {"eq ne contains excludes starts ends gt lt gte lte exists missing in notIn regex before after"
              .split(" ")
              .map((x) => (
                <option key={x}>{x}</option>
              ))}
          </select>
          <input
            className="flex-1"
            name="value"
            defaultValue="order.completed"
          />
          <button>Add filter</button>
        </form>
        <button
          onClick={() =>
            run(() => {
              const x = read();
              x.steps.push({
                op: "rename",
                from: "amount",
                path: "order.amount",
              });
              setCfg(pretty(x));
            })
          }
        >
          Add rename example
        </button>
      </div>
      <div className="grid lg:grid-cols-3 gap-3">
        {[input, cfg].map((v, i) => (
          <div className="box" key={i}>
            <h3>{i ? "Rules · JSON" : "Test payload"}</h3>
            <Editor
              value={v}
              onChange={(e) => (i ? setCfg : setInput)(e.target.value)}
              language="json"
              minHeight={180}
              style={{
                fontSize: 13,
                background: "#12192b",
                color: "white",
                marginTop: 10,
                borderRadius: 10,
              }}
            />
          </div>
        ))}
        <div className="box">
          <h3>Execution preview</h3>
          <pre>{output || "Run a test to see the result."}</pre>
        </div>
      </div>
      <div className="bar">
        <button
          onClick={() =>
            run(
              () =>
                void call(path + "preview", {
                  ...read(),
                  payload: JSON.parse(input),
                })
                  .then((x) => setOutput(pretty(x)))
                  .catch((e) => setOutput(e.message)),
            )
          }
        >
          Test workflow
        </button>
        <Download data={c} />
        <input
          className="w-48"
          type="file"
          accept=".json"
          onChange={async (e) => {
            const text = await e.target.files?.[0]?.text();
            if (text) run(() => setCfg(pretty(JSON.parse(text))));
          }}
        />
        <button className="primary" onClick={() => run(() => save(read()))}>
          Save workflow
        </button>
      </div>
    </div>
  );
}
