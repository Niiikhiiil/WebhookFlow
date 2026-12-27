"use client";
import { Webhook, X } from "lucide-react";
import { useRef, useEffect } from "react";
export const api =
  process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000/api/v1";
export async function call(path: string, body?: any) {
  const res = await fetch(api + "/" + path, {
    credentials: "include",
    ...(body
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }
      : {}),
  });
  const raw = await res.text();
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    data = { message: raw };
  }
  if (!res.ok)
    throw Object.assign(Error(data.message || "Request failed"), {
      status: res.status,
    });
  return data;
}
export const pretty = (o: any) => JSON.stringify(o, null, 2);
export const logo = (
  <span className="logo">
    <Webhook />
    WebhookFlow
  </span>
);
export function Modal({
  title,
  close,
  children,
}: {
  title: string;
  close: () => void;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog aria-label={title} ref={ref} onCancel={close}>
      <div className="bar mb-5">
        <h2>{title}</h2>
        <button aria-label="Close" onClick={close}>
          <X size={16} />
        </button>
      </div>
      {children}
    </dialog>
  );
}
export function Badge({ value }: { value: string }) {
  return <span className={"badge " + value}>● {value}</span>;
}
export function Download({ data }: { data: any }) {
  return (
    <a
      className="btn"
      href={
        "data:application/json;charset=utf-8," +
        encodeURIComponent(pretty(data))
      }
      download="webhookflow.json"
    >
      Export JSON
    </a>
  );
}
