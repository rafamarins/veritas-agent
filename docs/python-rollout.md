# Roll out the private Python agent

The public Worker keeps admission, feedback, daily budgets and answer caching. On a cache miss it streams the request to a CPython container through a Cloudflare Workers VPC Service and a named Tunnel. The container calls Llama 3.3 70B using the Workers AI account's OpenAI-compatible endpoint. The agent and connector share a network namespace. Only the connector can reach the agent from Cloudflare. Neither container publishes a host port. [VPC binding routing](https://developers.cloudflare.com/workers-vpc/api/) · [Workers AI endpoint](https://developers.cloudflare.com/workers-ai/configuration/open-ai-compatibility/)

This setup requires an always-on Docker Compose host with outbound access to Cloudflare, including UDP port 7844 for the QUIC tunnel. Workers VPC is free during beta. Account for the host and Workers AI usage separately. The full Agents SDK took about two seconds to import during a cold local Python Worker request. Keeping CPython on the host avoids charging that startup against the Free Worker's 10 ms CPU budget. [Tunnel requirements](https://developers.cloudflare.com/workers-vpc/configuration/tunnel/) · [VPC availability](https://developers.cloudflare.com/workers-vpc/configuration/vpc-services/) · [Worker limits](https://developers.cloudflare.com/workers/platform/limits/)

## Start the private service

1. Create a named, remotely managed Cloudflare Tunnel in the Worker's account. Leave public hostname routes empty. Give the host its connector token as `TUNNEL_TOKEN`. Record the tunnel UUID as `VERITAS_TUNNEL_ID` on the operator's machine. [Tunnel setup](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/get-started/)
2. On the host, provide `CLOUDFLARE_ACCOUNT_ID` and a dedicated `CLOUDFLARE_API_TOKEN` scoped to run Workers AI in that account. Keep the deployer's credentials separate. The agent receives the AI token, and only the connector receives the tunnel token. [Workers AI REST authentication](https://developers.cloudflare.com/workers-ai/get-started/rest-api/)
3. Check out the release and prepare the public guide snapshot. For production, copy the verified expanded `src/guide/reference-index.json` into both the host and edge build checkouts. A clean checkout creates a smaller seed index. The edge validates cached citations against its own copy. Compare `shasum -a 256 src/guide/reference-index.json` on both machines after preparation. Run the following from the repository root.

```sh
npm ci
npm run prebuild
docker compose -f deploy/compose.yaml up -d --build
docker compose -f deploy/compose.yaml ps
docker compose -f deploy/compose.yaml exec -T agent python -c 'from urllib.request import Request,urlopen; print(urlopen(Request("http://localhost:8795/revision",headers={"x-veritas-worker":"1"})).read().decode())'
```

Confirm the agent is healthy, the response contains a 64-character SHA-256 digest and the tunnel shows a healthy connector in the dashboard. The digest covers the agent source, dependencies, image definition and packaged guide data. Each Python instance behind this tunnel should run the same release.

### Optional daily review

Leave `ENABLE_JEV_REVIEW` disabled during the upgrade. Roll out the Python service with its private `/review` route before enabling the scheduled Worker job. To enable Jev, supply `TYPESAFE_API_KEY` to the agent through Compose and set `ENABLE_JEV_REVIEW` to `true` in the Worker configuration. The Worker sends a topic ID and style. Python reconstructs both public guide answers, scores them with Jev and returns the decision for storage. Disable the flag before rolling back to an older Python image.

## Connect the Worker

Create the account-specific HTTP VPC Service once. The destination is loopback inside the connector's network namespace. Creating the service requires the Connectivity Directory Admin role. Deploying with an existing binding requires Connectivity Directory Bind or Admin. [VPC service configuration](https://developers.cloudflare.com/workers-vpc/configuration/vpc-services/)

```sh
npx wrangler vpc service create veritas-python-agent --type http \
  --tunnel-id "$VERITAS_TUNNEL_ID" --ipv4 127.0.0.1 --http-port 8795
```

On the release machine, set `VERITAS_VPC_SERVICE_ID` to the service ID returned by Cloudflare. Prepare the guide's voice assets and record the currently active **edge version ID** for rollback. The deployment script fills in the service ID for this run.

```sh
npm ci
npm run voice:prepare
npm run deploy:worker -- --dry-run
npx wrangler deployments list --config worker/wrangler.jsonc
```

Before switching public traffic, run `npm run preview:hosted -- --port 8788`. Wrangler serves the Worker on loopback with local storage and a remote binding to the private service. Send a fictional request from another terminal. Confirm an assistant response with a publisher citation. This exercises the real tunnel and consumes Workers AI quota. Stop the preview with Ctrl-C. [Cloudflare remote binding test](https://developers.cloudflare.com/workers-vpc/get-started/#6-test-locally)

```sh
curl --fail-with-body http://127.0.0.1:8788/api/chat \
  -H 'Content-Type: application/json' \
  -d '{"question":"Can a LIM replace a building inspection?","cache":"bypass"}'
```

With rollout approval, run `npm run deploy:worker`. Open the guide's chat and ask “What's the difference between a building inspection and a LIM?” in two new conversations. In the network responses, check that the first request after cutover returns assistant text, publisher citations and a cache miss, then that the second returns a hit and a different feedback receipt. Use a fictional follow-up to check streaming. A sources-only reply verifies retrieval but leaves hosted inference unconfirmed.

## Roll back

If the private route, inference or streaming fails after cutover, restore the recorded edge version. The pre-cutover version brings back its JavaScript agent and Workers AI binding. Keep the new connector available while any in-flight requests finish. For subsequent Python-only releases, keep the previously verified agent image and guide snapshot available on the host.

```sh
npx wrangler rollback "$PREVIOUS_EDGE_VERSION_ID" --config worker/wrangler.jsonc
```

Repeat the fictional chat check after rollback. The Worker version and Python release digest isolate cached answers across changes. Existing receipts and votes stay in the same Durable Object.
