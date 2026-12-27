import express from "express";
import { prod } from "../../packages/config/index.ts";
if (prod) throw Error("Playground is development only");
const mock = express(),
  ui = express();
let mode = "200";
mock.use(express.raw({ type: () => true, limit: "1mb" }));
mock.all("/:status", async (r, res) => {
  const status = r.params.status === "live" ? mode : r.params.status;
  if (status === "disconnect") {
    r.socket.destroy();
    return;
  }
  if (status === "slow")
    await new Promise((resolve) => setTimeout(resolve, 12000));
  if (status === "429") res.set("Retry-After", "5");
  res
    .status(["400", "429", "500"].includes(status) ? Number(status) : 200)
    .json({ received: true });
});
mock.listen(4001, "127.0.0.1");
ui.use(express.json());
ui.post("/mode", (r, res) => {
  if (
    r.get("origin") !== "http://localhost:3001" ||
    !["200", "400", "429", "500", "slow", "disconnect"].includes(r.body?.mode)
  ) {
    res.sendStatus(403);
    return;
  }
  mode = r.body.mode;
  res.json({ mode });
});
ui.get("/", (r, res) =>
  res.type("html")
    .send(`<!doctype html><meta name="viewport" content="width=device-width"><title>WebhookFlow · Playground</title>
<style>body{max-width:740px;margin:7vh auto;padding:20px;background:#101821;color:#e5efff;font:16px system-ui}input,button,textarea,select{font:inherit;border:1px solid #405063;background:#1a293a;color:white;border-radius:8px;padding:12px;margin:6px 0}textarea{width:94%;font:15px monospace}button,a{color:#52ebbb;cursor:pointer}pre{white-space:pre-wrap;overflow-wrap:anywhere}</style>
<a href="http://localhost:3000">← WebhookFlow</a><h1>Local playground</h1>
<p>Sign in on the dashboard and create a generic source. Route it to <code>http://127.0.0.1:4001/200</code> and <code>http://127.0.0.1:4001/live</code>.</p>
<label>Live destination <select id="mode"><option>200</option><option>400</option><option>429</option><option>500</option><option>slow</option><option>disconnect</option></select></label>
<h2>Send a signed event</h2><select id="project"></select> <select id="source"></select>
<textarea rows="8" id="payload">{"type":"order.completed","amount":1500}</textarea>
<button id="send">Send event</button> <button id="duplicate">Repeat last ID</button> <button id="bulk">Send 10</button><pre id="result" role="status"></pre>
<script>
const el=id=>document.getElementById(id),api='http://localhost:4000/api/v1/'
async function call(path,data){const response=await fetch(path.startsWith('/')?path:api+path,{credentials:'include',...(data?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)}:{})})
const text=await response.text();el('result').textContent=text;if(!response.ok)throw Error(text);return JSON.parse(text)}
const fill=(field,items)=>el(field).replaceChildren(...items.map(i=>new Option(i.name,i.id)))
const base=()=> 'projects/'+el('project').value+'/'
async function load(){if(!el('project').value)return;fill('source',(await call(base()+'sources')).filter(s=>s.config.provider==='generic'));el('result').textContent='Ready'}
call('me').then(u=>{fill('project',u.projects);load()})
el('project').onchange=load
el('mode').value='${mode}'
el('mode').onchange=e=>call('/mode',{mode:e.target.value})
let token
async function fire(repeat){if(!repeat||!token)token=crypto.randomUUID();await call(base()+'test',{source:el('source').value,token,payload:JSON.parse(el('payload').value)})}
el('send').onclick=()=>fire(false);el('duplicate').onclick=()=>fire(true);el('bulk').onclick=async()=>{for(let i=0;i<10;i++)await fire(false)}
window.onunhandledrejection=e=>el('result').textContent=e.reason.message
</script>`),
);
ui.listen(3001, "localhost");
