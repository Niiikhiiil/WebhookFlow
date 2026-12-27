Object.assign(process.env, { NODE_ENV: "production" });
await import("../apps/api/main.ts");
export {};
