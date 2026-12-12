# Home Veritas on Workers AI

This release keeps the deployed JavaScript Worker and Workers AI binding until the private Python service is available. It includes the property retrieval, follow-up, privacy and prompt changes from PR #15. The browser and expanded index come from the same verified PR head. Keep this release branch separate from main.

## Prepare a clean release

Use a separate clean checkout of veritas-agent at ff4f66a50d01b8bde9dd34afeca7144cfd61b7fc as CLIENT. In that checkout run npm ci, npm run voice:prepare, npm run references:refresh and npm run build. For the exact release use the previously checked, expanded index instead of refreshing. Its SHA-256 is b8e4574610ac834227efff26af626afe18e2639c556957e944b34c2396ce68cd. A seed index alone is insufficient.

From a fresh checkout of this release branch run the following commands with CLIENT set to that absolute path.

```sh
npm ci
mkdir -p dist
cp -R "$CLIENT/pages/public" dist/client
cp "$CLIENT/src/guide/reference-index.json" src/guide/reference-index.json
cmp "$CLIENT/sources/references.json" sources/references.json
node --test test/*.test.js
npm run build:worker
```

Keep pages/public in this branch intact. Its stream parser is part of the backend. Only dist/client is served to buyers. Test the integrated guide and chat with the local Worker configuration before deploying worker/wrangler.jsonc. Keep the Worker private and retain the existing Durable Object and AI binding. Do not deploy the legacy Pages frontend.
