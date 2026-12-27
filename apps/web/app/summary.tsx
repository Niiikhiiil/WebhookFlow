"use client";
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  ResponsiveContainer,
} from "recharts";
import { Inbox, CheckCircle2, RotateCcw, TriangleAlert } from "lucide-react";
export default function Summary({ s }: { s: any }) {
  const n = (v: string) =>
    Number(s.counts.find((x: any) => x.status === v)?.n || 0);
  const chart = Array.from({ length: 24 }, (_, i) => {
    const hour = Math.floor(Date.now() / 3600000) - 23 + i;
    return {
      hour: new Date(hour * 3600000).toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
      }),
      events: Number(s.volume.find((x: any) => +x.bucket === hour)?.n || 0),
    };
  });
  return (
    <>
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-4">
        {["Events received", "Delivered", "Retrying", "Dead letters"].map(
          (label, i) => {
            const Icon = [Inbox, CheckCircle2, RotateCcw, TriangleAlert][i];
            return (
              <div className="box" key={label}>
                <div className="bar muted">
                  {label}
                  <Icon
                    size={19}
                    color={["#7467ee", "#14a780", "#ef9c35", "#ee5479"][i]}
                  />
                </div>
                <h1 className="mt-3">
                  {Number(
                    [s.metrics.received, n("delivered"), n("retry"), n("dead")][
                      i
                    ],
                  ).toLocaleString()}
                </h1>
              </div>
            );
          },
        )}
      </div>
      <div className="box">
        <div className="bar">
          <h2>Incoming events</h2>
          <small>Last 24 hours · hourly</small>
        </div>
        <div className="h-56 mt-5">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={chart}>
              <defs>
                <linearGradient id="fill" x1="0" x2="0" y1="0" y2="1">
                  <stop offset="0%" stopColor="#6857ff" stopOpacity=".35" />
                  <stop offset="100%" stopColor="#6857ff" stopOpacity=".02" />
                </linearGradient>
              </defs>
              <CartesianGrid
                vertical={false}
                stroke="var(--line)"
                strokeDasharray="4 4"
              />
              <XAxis
                dataKey="hour"
                tick={{ fontSize: 11 }}
                minTickGap={28}
                axisLine={false}
                tickLine={false}
              />
              <YAxis
                width={30}
                allowDecimals={false}
                axisLine={false}
                tickLine={false}
              />
              <Tooltip contentStyle={{ background: "var(--panel)" }} />
              <Area
                dataKey="events"
                stroke="#725cef"
                strokeWidth={2.5}
                fill="url(#fill)"
                isAnimationActive={false}
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </div>
      <div className="bar muted">
        <span>
          {s.latency.total} attempts · {Math.round(s.latency.average || 0)} ms
          average
        </span>
        <span>
          {s.metrics.duplicates} duplicates · {s.metrics.bytes} bytes received
        </span>
      </div>
    </>
  );
}
