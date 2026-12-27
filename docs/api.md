# WebhookFlow integration guide

Use /api/v1 on port 4000. The OpenAPI inventory lives at /api/openapi.json with Swagger at /api/docs. The public ingestion path is /webhooks/in/{source}. A project operation below is relative to /api/v1/projects/{project}. Send JSON bodies for management writes, including an empty object for logout. Browser writes require an allowed Origin. Successful operations normally return 200 and a JSON object. Ingestion defaults to 202 after commit.

## Access

POST /auth/register accepts email, password and name. POST /auth/login accepts email and password. Use the returned HttpOnly sid cookie for GET /me. POST /orgs takes a name or an invitation token. POST /orgs/{org}/projects creates a named project and its initial environment. GET /me lists accessible organizations and projects. POST /account requires the current password, accepts name and next (new password), and revokes all sessions. Owners must transfer each organization before deleting their account. Invitations, member removal and ownership transfer use POST /orgs/{org}/invite, /remove and /transfer respectively, with email and role for invitations or uid for the other actions.

Owners and admins manage members, projects and keys. Developers can modify endpoint configuration and workflows. Operators can control jobs, replay and acknowledge. Viewers have read access. For platform administration set ADMIN_USER_ID to a trusted existing user's exact ID in the API environment, restart and sign in again. It is independent of organization roles.

POST keys with `{"scope":"publish","days":30}` and retain the returned secret once. Supply Authorization Bearer followed by that secret. A publish key can POST publish. A read key can read project data. A manage key has developer access. Revoke via POST revoke with the key id. To rotate, issue a new key, replace it in callers and revoke the old one. Never include these keys in client components or public environment variables.

GET state returns project summaries and the latest 100 rows per resource. List sources, destinations, environments, routes, events, jobs, attempts or activity by GET on the resource name. Append ?page=1 for the second 100 rows. GET events/{id} lists linked deliveries. GET jobs/{id} includes sanitized payload and attempts. GET analytics accepts from and to in Unix milliseconds, source, dest, env, kind, status and code. GET stream sends session-authenticated version notifications. Re-fetch state when the version advances. The stream uses the last event ID on reconnect and collapses intermediate versions.

## Example project operations

Substitute IDs from GET state. Save the route after saving both endpoints. POST sources returns an id and generated secret when no secret was supplied.

```json
{"name":"Orders","env":"ENV_ID","provider":"generic","rpm":600,"types":["application/json"],"methods":["POST"],"dedup":86400}
```

POST destinations accepts a signing secret, encrypted query map and encrypted headers. For bearer, basic or API-key authentication set the appropriate authorization or x-* header. Keep credentials out of names and paths. Query strings in the URL are rejected. To update an endpoint include its id and the complete public configuration. Omitted credentials persist. Editing a credentialed URL requires a new destination.

```json
{"name":"Orders sink","env":"ENV_ID","url":"http://127.0.0.1:4001/live","policy":"exponential","delay":1000,"attempts":4,"timeout":5000,"rpm":60,"concurrency":2,"threshold":5,"cooldown":30000}
```

POST routes accepts the following example. POST preview also accepts a payload field for a dry test. Paths are dot-separated, including array indices. Match data contains payload, headers, query, source, method, timestamp, env and kind when available. Header names are lowercase and sensitive fields are masked before filtering.

```json
{
  "source":"SOURCE_ID",
  "dest":"DESTINATION_ID",
  "filter":{"and":[{"path":"kind","op":"eq","value":"order.completed"},{"path":"payload.amount","op":"gt","value":0}]},
  "steps":[{"op":"rename","from":"amount","path":"order.amount"},{"op":"remove","path":"password"}],
  "delay":0
}
```

Filter groups accept and or or arrays. Operators include eq, ne, contains, excludes, starts, ends, gt, gte, lt, lte, exists, missing, in, notIn, regex, before and after. Regex uses RE2JS with a 150-character pattern limit and 8192-character input window. Paths referencing prototype internals are rejected. Transformation steps support set, default, remove, rename, copy, number, boolean, string, date, map (array projection using value as a relative path), flatten and xml. Place xml last. The XML reader rejects DTDs and entities. Unchanged payloads use the original bytes. Rewritten payloads become JSON or XML. Binary and multipart data are treated as opaque bytes with base64 inspection. Keep rules small. Malformed transformations can reject ingestion.

POST publish accepts the event body from the Node example, or an events array of up to 50. scheduledAt is Unix milliseconds. Without a source, the first enabled source in ID order is used. Use a specific source to avoid ambiguous routing. A typical response is `{"id":"EVENT_ID","jobs":["JOB_ID"]}`. A duplicate returns the prior event id and duplicate true. POST control with id and status paused, pending, cancelled or archived. Archive applies to dead jobs only. POST replay accepts id or ids, optional due time, replacement payload, dest, transformed or current. More than ten IDs require confirm true. A maximum of 100 jobs may be requested. Historical replay uses the recorded transformation. Current mode loads the active transformation for the previous pair. It does not fan out again.

Common error statuses include 400 for validation, 401 for bad credentials or signatures, 403 for forbidden access, 404 for missing records, 409 for conflicts, 413 for payload limits, 415 for content type, 429 for limits and 503 for unavailable resources. JSON errors include status, message and trace where handled by the central middleware. Some middleware returns plain text. Use X-Request-ID when diagnosing failures.

## Signing

Generic signing uses HMAC-SHA256 hex over the exact Unix seconds string, a period and the unmodified body bytes. Send x-webhook-timestamp and x-webhook-signature. Tolerance defaults to 300 seconds. For local signed requests use the playground or the following Node snippet.

```js
import {sign} from '@webhookflow/node'
const body = JSON.stringify({type:'order.completed',amount:1500})
const response = await fetch(process.env.SOURCE_URL,{
  method:'POST', body,
  headers:{...sign(process.env.SOURCE_SECRET,body),'content-type':'application/json','idempotency-key':'order-1001'}
})
console.log(response.status,await response.text())
```

Configure the provider string on the source. Supply the appropriate webhook secret. The UI JSON configuration is separate from the secret field.

| Provider | Verification or constraints |
|---|---|
| generic, custom, bearer | Timestamped HMAC, raw hex HMAC with header and sha256 or sha512, or bearer token |
| stripe, slack | Timestamped provider HMAC. Slack JSON URL verification responds with the challenge |
| github, meta | x-hub-signature-256. Meta subscription GET challenge requires separate setup |
| shopify, razorpay | Base64 or hex provider HMAC |
| gitlab | Static x-gitlab-token |
| discord | Hex Ed25519 public key in secret field. Signed JSON PING response |
| sendgrid | Base64 DER SPKI public key, timestamp and ECDSA signature |
| mailchimp | Transactional Mandrill form signing only. Marketing webhooks are outside this adapter |
| twilio | Single-valued form fields or JSON with bodySHA256. Set the exact public URL base |
| paypal | Pin a trusted PEM X.509 certificate in the secret field and set webhookId. Verify certificate provenance separately. Expired, missing or mismatched pins fail closed |

The Mailchimp and Twilio form adapters reject repeated keys. Provider-specific registration, certificate discovery and automatic rollover are outside this implementation. Validate against provider test traffic before enabling. Reference formats include [Slack](https://docs.slack.dev/authentication/verifying-requests-from-slack/), [GitHub](https://docs.github.com/en/webhooks/using-webhooks/validating-webhook-deliveries), [Stripe](https://docs.stripe.com/webhooks/signature), [PayPal](https://developer.paypal.com/api/rest/webhooks/rest/), [Twilio](https://www.twilio.com/docs/usage/security) and [Mailchimp Transactional](https://mailchimp.com/developer/transactional/guides/track-respond-activity-webhooks/).

## Browser and React

Use a session on the configured site. Browser requests include credentials. No private API key is needed.

```js
import {WebhookFlow} from '@webhookflow/javascript'
const api = new WebhookFlow({baseUrl:'http://localhost:4000'})
const stop = api.subscribe(projectId, () => console.log('Refresh project'))
const sources = await api.source(projectId)
// Call stop() when leaving the view.
```

```tsx
'use client'
import {useWebhookFlow} from '@webhookflow/react'
export function Live({projectId,refresh}:{projectId:string,refresh:()=>void}){
  useWebhookFlow('http://localhost:4000',projectId,refresh)
  return null
}
```

Pass a stable refresh callback. The SDK retries reads and publish requests with explicit idempotency keys on eligible failures. WebhookError includes the HTTP status.
