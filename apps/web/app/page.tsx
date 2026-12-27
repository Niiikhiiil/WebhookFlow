"use client";
import { Button } from "../components/ui/button";
import { useState, useEffect } from "react";
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from "@tanstack/react-query";
import { motion } from "framer-motion";
import {
  ArrowRight,
  ArrowDown,
  CheckCircle2,
  ShieldCheck,
  Webhook,
  Moon,
  Sun,
} from "lucide-react";
import { api, call, logo } from "./common";
import dynamic from "next/dynamic";
const Dashboard = dynamic(() => import("./dashboard"));
export default function Page() {
  const [client] = useState(
    () => new QueryClient({ defaultOptions: { queries: { retry: false } } }),
  );
  return (
    <QueryClientProvider client={client}>
      <Home />
    </QueryClientProvider>
  );
}
function Home() {
  const [dark, setDark] = useState(false),
    [mode, set] = useState("Home"),
    [error, fail] = useState("");
  useEffect(() => {
    setDark(localStorage.theme === "dark");
  }, []);
  const theme = (
    <button
      aria-label="Toggle theme"
      onClick={() => {
        localStorage.theme = dark ? "light" : "dark";
        setDark(!dark);
      }}
    >
      {dark ? <Sun size={17} /> : <Moon size={17} />}
    </button>
  );
  const me = useQuery({ queryKey: ["me"], queryFn: () => call("me") });
  const plans = useQuery({ queryKey: ["plans"], queryFn: () => call("plans") });
  const go = (s: string) => {
    set(s);
    fail("");
  };
  const register = (
    <Button onClick={() => go("Register")}>
      Create account <ArrowRight size={16} />
    </Button>
  );
  return (
    <main className={dark ? "dark" : ""}>
      {me.isLoading ? (
        <div className="p-12 animate-pulse">{logo}</div>
      ) : me.data ? (
        <Dashboard
          user={me.data}
          refresh={() => void me.refetch()}
          plans={plans.data || []}
          theme={theme}
        />
      ) : (
        <>
          <header>
            <button className="border-0" onClick={() => go("Home")}>
              {logo}
            </button>
            <div className="row flex-wrap">
              {theme}
              <button onClick={() => go("Pricing")}>Pricing</button>
              <a className="btn" href={api.replace("/v1", "/docs")}>
                API docs
              </a>
              <button onClick={() => go("Login")}>Sign in</button>
              {register}
            </div>
          </header>
          {mode === "Home" ? (
            <section className="hero">
              <div>
                <span className="badge">
                  Self-hosted webhook infrastructure
                </span>
                <h1>
                  Follow every{" "}
                  <span style={{ color: "var(--brand)" }}>webhook.</span>
                </h1>
                <p>
                  Connect your sources, shape each payload and retry failed
                  deliveries from one console.
                </p>
                {register}
              </div>
              <motion.div
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                className="scene"
              >
                <div className="bar mb-6">
                  <strong>Order workflow</strong>
                  <small style={{ color: "#b9c1e7" }}>Example</small>
                </div>
                {[
                  "Receive order.completed",
                  "Verify signature",
                  "Deliver to accounting",
                ].map((v, i) => (
                  <div key={v}>
                    {i > 0 && (
                      <ArrowDown className="my-3 mx-auto" color="#aaa1ff" />
                    )}
                    <div className="node bar">
                      <span className="row">
                        {
                          [
                            <Webhook key="w" />,
                            <ShieldCheck key="s" />,
                            <ArrowRight key="a" />,
                          ][i]
                        }
                        {v}
                      </span>
                      <CheckCircle2 color="#69ebc6" />
                    </div>
                  </div>
                ))}
              </motion.div>
            </section>
          ) : mode === "Pricing" ? (
            <section className="content">
              <h1>Plans</h1>
              <p>Local billing simulator · No payment processing</p>
              <div className="grid md:grid-cols-4 gap-3">
                {plans.data?.map((p: any) => (
                  <div className="box stack" key={p.name}>
                    <h2>{p.name}</h2>
                    <h1>{p.price < 0 ? "Custom" : "₹" + p.price}</h1>
                    <p>
                      {p.volume.toLocaleString()} events / month
                      <br />
                      {p.projects} projects
                      <br />
                      {p.endpoints} sources and destinations per project
                      <br />
                      {p.days} days retention
                    </p>
                    {register}
                  </div>
                ))}
              </div>
            </section>
          ) : (
            <form
              className="box mx-auto mt-16 max-w-md"
              onSubmit={async (e) => {
                e.preventDefault();
                const b = Object.fromEntries(new FormData(e.currentTarget));
                try {
                  await call("auth/" + mode.toLowerCase(), b);
                  if (mode === "Forgot") {
                    go("Reset");
                    fail("Check data/outbox.jsonl for the reset token.");
                  } else if (mode === "Reset") go("Login");
                  else await me.refetch();
                } catch (e: any) {
                  fail(e.message);
                }
              }}
              key={mode}
            >
              <h1>
                {mode === "Forgot"
                  ? "Request password reset"
                  : mode === "Reset"
                    ? "Reset password"
                    : mode}
              </h1>
              {mode === "Register" && (
                <label>
                  Name
                  <input name="name" required />
                </label>
              )}
              {mode === "Reset" ? (
                <label>
                  Token
                  <input name="token" required />
                </label>
              ) : (
                <label>
                  Email
                  <input name="email" type="email" required />
                </label>
              )}
              {mode !== "Forgot" && (
                <label>
                  Password
                  <input
                    name="password"
                    type="password"
                    required
                    minLength={10}
                    placeholder="At least 10 characters"
                  />
                </label>
              )}
              {error && <p role="alert">{error}</p>}
              <button className="primary">
                {mode === "Register" ? "Create account" : "Continue"}
              </button>
              {mode === "Login" && (
                <button type="button" onClick={() => go("Forgot")}>
                  Forgot password?
                </button>
              )}
            </form>
          )}
        </>
      )}
    </main>
  );
}
