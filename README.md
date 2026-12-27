# WebhookFlow

Self-hosted event intake, transformation, routing and HTTP delivery. The current implementation is suitable for local evaluation. Read [operations and known limits](docs/operations.md) before connecting real traffic.

## Quick start

Use Node.js 24.12 or newer with npm. Run from the repository root.

```sh
npm install
npm run setup
npm run dev
```

Setup copies the environment template when needed, fills blank secret entries and installs tables and four plans. The default database is `data/webhookflow.db`. SQLite uses Node's built-in driver, which can print an experimental warning. Redis, Docker, cloud credentials, payment services and tunnels are unnecessary for the local test.

| Service | Address |
| --- | --- |
| Dashboard | http://localhost:3000 |
| Express API | http://localhost:4000/api/v1 |
| Local playground | http://localhost:3001 |
| Mock destination | http://127.0.0.1:4001/200 |
| Swagger | http://localhost:4000/api/docs |
| Readiness and worker heartbeat | http://localhost:4000/health |

Use localhost in the browser for the dashboard and playground. The simulated destination binds exclusively to IPv4 loopback, so enter 127.0.0.1 for the destination.

1. Click **Create account**, enter a name, email and a password of at least 10 characters. Create an organization and a project. The project starts with a Development environment.
2. Create an Orders source. Leave the generic provider enabled and copy the generated secret while the dialog is open. Under Sources, copy the public intake URL.
3. Add destinations for `http://127.0.0.1:4001/200` and `http://127.0.0.1:4001/live`. Use the following configuration for a fast recovery test.
   
   ```json
   {"attempts":3,"intervals":[5000,10000],"threshold":3}
   ```
4. Open Workflows. Choose Orders and the first destination, click **Add rename example**, test and save. Choose the second destination and save again. Each saved pair becomes an independent route. Leave optional failover empty.
5. Open the playground from the sidebar. Change Live destination to 500. Send an event. Watch Events, Deliveries and Queue. Restore 200 before the next retry and use Repeat last ID to test deduplication.
6. Leave the destination on 500 for all attempts to generate a dead letter. Restore 200, reset its circuit in Destinations and replay the job. Inspect both records. Replay creates another delivery.
7. To test local email flows, use **Forgot password?** or invite a teammate. Read the latest token for the email in `data/outbox.jsonl`. For invitations, sign in with that email and choose Join with token. Treat the file as sensitive.

External providers cannot reach localhost directly. Use a publicly reachable HTTPS deployment or a secure tunnel for those tests. Set PUBLIC_WEBHOOK_BASE_URL to the actual external origin before registering provider URLs.

## Node SDK

Create a project key with publish scope under API keys. Keep it server-side. Set WEBHOOKFLOW_API_KEY and PROJECT_ID in the shell. Save this example as an .mjs file at the project root. Specify source when several sources exist.

```js
import {WebhookFlow} from '@webhookflow/node'
const client = new WebhookFlow({
  apiKey: process.env.WEBHOOKFLOW_API_KEY,
  baseUrl: 'http://localhost:4000'
})
const receipt = await client.events.publish({
  projectId: process.env.PROJECT_ID,
  source: process.env.SOURCE_ID,
  eventType: 'order.completed',
  idempotencyKey: 'order-1001',
  payload: {orderId: '1001', amount: 1500, currency: 'INR'}
})
console.log(receipt)
```

A receiving Node application can verify the original bytes before parsing JSON. Configure a signing secret on its destination.

```js
import express from 'express'
import {verify} from '@webhookflow/node'
const app = express()
app.post('/receive',express.raw({type:()=>true,limit:'1mb'}),(req,res)=>{
  if (!verify(process.env.SIGNING_SECRET,req.body,req.headers)) return res.sendStatus(401)
  // Atomically persist req.get('idempotency-key') with the business effect.
  res.sendStatus(204)
})
app.listen(8080)
```

The example receiver needs a public HTTPS origin for production deliveries. For local delivery use the built-in mock. See [API and SDK guide](docs/api.md) for browser and React clients.

## Layout

- apps/web contains the Next.js App Router dashboard. Related tasks share tables, dialogs and a project switcher.
- apps/api contains the Express service, authentication and project operations. apps/worker starts a standalone poller. apps/playground runs the local simulator and mock listener.
- packages/database contains two SQL schema installers and a shared Drizzle SQL transaction layer with SQLite and PostgreSQL drivers.
- packages/webhook-engine, queue-engine, delivery-engine, transformation-engine and signature-engine implement durable ingestion and processing. config, validation and shared-types contain common configuration and contracts.
- packages/sdk-* are npm workspaces linked locally by npm. The build emits JavaScript and declarations into dist.
- scripts contains setup, browser orchestration, production startup and transfer utilities. tests contains Vitest, Playwright and a process-restart scenario.

## Verification

Stop local services before testing. The HTTP fixtures use ports 4001 and 4010. Browser tests also use 3000, 3001 and 4000. Playwright uses installed Edge on Windows when present. Otherwise run `npx playwright install chromium`.

```sh
npm run lint
npm run typecheck
npm test
npm run test:restart
npm run test:e2e
npm run build
npm run start
```

The tests create isolated SQLite files. The browser suite exercises registration, project creation, endpoint setup, workflow saving, signed intake and inspection. The restart test kills and restarts the API process with its embedded worker between a 500 response and a retry. See [operations](docs/operations.md) for deployment, migration and production review.
