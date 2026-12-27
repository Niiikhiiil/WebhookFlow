"use client";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { call, Download } from "./common";
export default function Analytics({
  path,
  state,
}: {
  path: string;
  state: any;
}) {
  const [params, filter] = useState("");
  const { data, error } = useQuery({
    queryKey: ["analysis", path, params],
    queryFn: () => call(path + "analytics?" + params),
    refetchInterval: 15000,
  });
  return (
    <div className="box stack">
      <h2>Filtered delivery report</h2>
      <form
        className="md:grid-cols-4"
        onSubmit={(e) => {
          e.preventDefault();
          const query = new URLSearchParams();
          for (const [k, v] of new FormData(e.currentTarget))
            if (v)
              query.set(
                k,
                ["from", "to"].includes(k)
                  ? String(new Date(String(v)).getTime())
                  : String(v),
              );
          filter(query.toString());
        }}
      >
        <label>
          Events from
          <input type="datetime-local" name="from" />
        </label>
        <label>
          Events through
          <input type="datetime-local" name="to" />
        </label>
        {["env", "source", "dest"].map((k, i) => (
          <label key={k}>
            {["Environment", "Source", "Destination"][i]}
            <select className="w-full" name={k}>
              <option value="">All</option>
              {state[["environments", "sources", "destinations"][i]].map(
                (x: any) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ),
              )}
            </select>
          </label>
        ))}
        <label>
          Event type
          <input name="kind" />
        </label>
        <label>
          Delivery status
          <select name="status" className="w-full">
            <option value="">All</option>
            {state.counts.map((v: any) => (
              <option key={v.status}>{v.status}</option>
            ))}
          </select>
        </label>
        <label>
          HTTP code
          <input type="number" name="code" />
        </label>
        <button className="primary">Apply filters</button>
      </form>
      {error && <p>{error.message}</p>}
      {data && (
        <>
          <div className="bar">
            <h3>Attempt latency</h3>
            <Download data={data} />
          </div>
          <div className="grid grid-cols-3 gap-3">
            {Object.keys(data.latency).map((k) => (
              <div key={k} className="box">
                <small>{k.toUpperCase()}</small>
                <h2>{data.latency[k] ?? "—"} ms</h2>
              </div>
            ))}
          </div>
          <p>
            Destination and status filters apply to deliveries and attempts.
            HTTP code filters attempts only.
          </p>
          {["sources", "destinations", "codes"].map((key) => (
            <div className="overflow-auto" key={key}>
              <h3 className="capitalize">{key}</h3>
              {data[key].length ? (
                <table>
                  <thead>
                    <tr>
                      {Object.keys(data[key][0]).map((k) => (
                        <th key={k}>{k}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {data[key].map((x: any, i: number) => (
                      <tr key={i}>
                        {Object.keys(x).map((k) => (
                          <td key={k}>
                            {k === "average" ? Math.round(x[k]) + " ms" : x[k]}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <p>No matching records</p>
              )}
            </div>
          ))}
        </>
      )}
    </div>
  );
}
