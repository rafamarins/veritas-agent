# Ask Veritas

Ask Veritas helps people buying a home in New Zealand. Ask what to look for at a viewing, open the passage behind the answer, then come back when the agent sends the paperwork. [Run it locally](#try-it-locally)

In the buying guide, open **Ask Veritas** to ask a question while keeping your place. Close the panel to return to the guide. Reopening it on the same page restores your conversation and any unfinished draft.

### Ask about these checks

In the Auckland checker, choose **Ask about these checks**. Review the map results and pick a question about drainage, an extension, a slope, neighbouring development or missing records. Edit it before sending. Each selection starts a separate conversation. If you already have a draft, send or clear it first.

The guide sends only four statuses to its same-origin chat frame. The [v1 receiver](pages/client/property.ts) rejects extra fields, unsupported versions and incomplete results. The frame keeps the results in memory until dismissal, navigation, panel close or submission. Only the question you send and its chat history go to the agent. Property chats and their follow-ups bypass the shared answer cache and topic review, even after reopening a saved chat.

A flood match can mean a flood plain, flood prone area or overland flow path. Shallow landslide matches start at moderate susceptibility. The zoning check only identifies a base zone at the address point. An unknown result or no match cannot rule out a hazard. Ask the council about the current rules and records for each site.

## Screenshots

[![Ask Veritas start page with the chat input and suggested questions for a home viewing](docs/ask-veritas.png)](docs/ask-veritas.png)

The buyer saw a garage converted into a bedroom. When they ask about a carport in the council file, Veritas remembers the conversion and quotes MBIE's guidance.

[![Veritas answers the carport follow-up with a quotation from MBIE Building Performance and thumbs-up and thumbs-down buttons](docs/cited-reply.png)](docs/cited-reply.png)

## Try it locally

Use macOS or Linux with Node.js 24 or 26, npm, [uv](https://docs.astral.sh/uv/getting-started/installation/) and an Ollama chat model with JSON output. The agent requires Python 3.11 or later. uv installs a compatible interpreter and the locked dependencies on first run. Start Ollama, then run these commands.

```sh
git clone https://github.com/rafamarins/veritas-agent.git
cd veritas-agent
npm ci
npm run model:local
npm run dev
```

Open [Ask Veritas on localhost](http://127.0.0.1:8794). The setup command lists your installed models and saves your choice in the ignored file `worker/.dev.vars`. On the first model call, Python checks Ollama’s configured context window. If it is smaller than 16,384 tokens or the server cannot report it, Veritas creates a local model tag with that capacity using the selected model’s weights. The base model and server settings stay available to other applications. [Ollama context configuration](https://docs.ollama.com/api/openai-compatibility#setting-the-local-context-size)

The daily Jev review is optional for chat. You can also skip model setup to explore the indexed excerpts. Local development needs no Cloudflare account.

For a faster local demo, install `qwen2.5:7b` with Ollama and choose it during setup. To switch an existing checkout, change `OLLAMA_MODEL` in `worker/.dev.vars` and restart `npm run dev`. In the earlier JavaScript benchmark, the 7B model gave its first readable words in a median of 2.1 seconds on an M3 Pro, compared with 8.8 seconds for Qwen3.8. It missed some source details in testing. [Model comparison and sample questions](docs/model-comparison.md)

### Try a follow-up

> I saw a garage converted into a bedroom at an open home. Which council records should I ask for?

Open the source under the reply. The quotation links to the publisher and shows its check date. Reload the page and ask this follow-up.

> The council paperwork only mentions a carport. Does that answer my earlier question?

You can read the answer as it arrives. Your browser saves the finished reply and its sources for your next question. Use the thumbs to mark an answer helpful or unhelpful. Click the same thumb again to remove your vote.

**Chat home** lists the conversations saved in this browser, most recent first. Open one to continue it, or choose **New chat** to start with an empty history. Each chat has its own link on this device. **Clear chat** removes the open conversation.

### Dictate a message

Tap the microphone beside **Send** and speak. The first time, allow microphone access in your browser. Tap the stop button to finish. Your words appear in the message box, where you can edit them and send when you're ready. Press **Escape** to discard the recording. To listen to a finished answer, choose **Read aloud** under the reply.

To include on-device speech models, run this once before starting Wrangler or building the Pages site.

```sh
npm run voice:prepare
```

The [Python preparation tool](python/veritas_tools/speech) checks the SHA-256 digest of each asset and reuses verified files. For dictation alone, run `npm run voice:prepare -- whisper`. For English playback alone, run `npm run voice:prepare -- kokoro`.

Whisper Tiny detects the spoken language and transcribes up to 30 seconds at a time on your device. First use downloads about 66 MB. **Read aloud** uses a locally installed voice in your browser's language. If an English voice is missing, it can use Kokoro, which downloads about 117 MB on first playback. Both models share a runtime and load from this site. [Whisper Tiny model](https://huggingface.co/openai/whisper-tiny) · [Kokoro model](https://huggingface.co/hexgrad/Kokoro-82M)

If on-device dictation is unavailable, supported browsers offer their own speech recognition in the browser's language. A note under the microphone tells you when the browser may use its speech service.

## Shared request contracts

[Python request models](python/src/veritas_agent/contracts.py) define the chat, feedback and private agent payloads. Run `npm run contracts:prepare` after editing them and commit the [generated TypeScript](pages/client/contracts.ts) with the Python changes. The browser and Worker import the same types, field names, ID patterns and limits. The Worker checks public input before reserving budget. Python validates the private request independently.

The browser sends up to six recent turns and two relevant older turns. It clips text at complete UTF-16 characters, then drops older turns if the encoded JSON exceeds 32 KiB. The current question is always preserved. Text limits use the same UTF-16 units as the HTML input. Transport caps apply to UTF-8 bytes.

Edit the browser under [pages/client](pages/client/). Development and build commands compile it into ignored JavaScript modules in `pages/public/`. Run `npm run browser:watch` alongside a running preview to recompile browser edits. Wrangler loads the TypeScript Worker and Pages function directly. The [Python launcher](python/veritas_tools/launch/) uses POSIX sockets and signals for the private agent and cache checks.

## Python agent

`npm run dev` starts the existing site on port 8794 and the private Python service on port 8795. The Worker admits the request, checks for a reusable public answer and sends a fresh question with its permitted history to Python. Python ranks passages from the shared catalogue and runs one OpenAI Agents SDK agent against Ollama. The Worker attaches a new feedback receipt before returning the result to the browser. Restart the preview after editing Python or refreshing the catalogue.

| To change | Start here |
| --- | --- |
| Passage ranking, topic selection or follow-ups | [Retrieval](python/src/veritas_agent/retrieval/context.py) |
| The instructions and evidence the model sees | [Prompts](python/src/veritas_agent/answering/prompts.py) |
| SDK model, turn limit or structured output | [Answer service](python/src/veritas_agent/answering/service.py) and [model configuration](python/src/veritas_agent/model.py) |
| Which source IDs, quotations and incremental text reach the buyer | [Evidence selection](python/src/veritas_agent/answering/evidence.py), [validation](python/src/veritas_agent/answering/validation.py) and [streaming](python/src/veritas_agent/answering/streaming.py) |
| The private HTTP contract or cancellation | [Request types](python/src/veritas_agent/contracts.py), [ASGI app](python/src/veritas_agent/server.py) and [event stream](python/src/veritas_agent/events.py) |

Retrieval is ordinary Python and can be tested without inference. The answer service accepts an injected model. JSON callers get a typed draft. For browser streams, the model selects sources first and Python checks each visible prefix. Both paths verify the completed answer and build citations from the index. SDK tracing and provider storage are disabled. The browser supplies the conversation on each turn. The SDK uses Ollama’s OpenAI-compatible endpoint, so local development needs no OpenAI key. [Agents SDK output types](https://openai.github.io/openai-agents-python/agents/#output-types) · [Agents SDK streaming](https://openai.github.io/openai-agents-python/streaming/) · [Ollama compatibility](https://docs.ollama.com/api/openai-compatibility)

The Python package uses a `src` layout with tests outside the importable package. Its catalogue belongs to the application checkout. For a separately installed wheel, set `VERITAS_DATA_ROOT` to a checkout containing `src/guide/` and `sources/`. Startup checks the catalogue before reporting ready. [Python Packaging User Guide](https://packaging.python.org/en/latest/discussions/src-layout-vs-flat-layout/)

The edge calls the same Python answering engine for chat, public cache misses and daily guide reviews. In production the Worker reaches a private Python container through the `PYTHON_AGENT` VPC service binding and Cloudflare Tunnel. Python calls Workers AI through its OpenAI-compatible API. Local development runs the same ASGI service on loopback with Ollama. The edge owns admission, receipts, votes and cache storage. [Production rollout](docs/python-rollout.md)

## The guide and its sources

The app uses the Home Veritas artwork, fonts and boxed arrow. Its 52 topic cards and 82 detailed questions cover the buying process. The questions also have Brazilian Portuguese, Spanish and Simplified Chinese versions. [Read the buying guide](https://rafael.co.nz/outros/home-veritas/)

The [catalogue](sources/references.json) covers the 48 guide references and five additional Auckland Council and MBIE pages. A clean checkout includes short, verified quotations from 49 publisher pages and links to four lookup tools. A buyer can use the Auckland Flood Viewer to look up their own address. The chat cannot see that search.

Run the Python indexer to refresh the local HTML and PDF passages from the publishers.

```sh
npm run references:refresh
```

The indexer checks each page for its reviewed excerpt before accepting more text. If wording changes or a publisher blocks the fetch, it keeps the last verified text and date for that URL. When a catalogue entry points to a new URL, the index starts with the reviewed excerpt for the new entry. The expanded index stays outside Git. The agent searches the index when a buyer asks a question.

Each refresh overwrites the local report at `test-results/source-refresh.json`. It lists each checked publisher page, its result, whether its indexed passages changed, and the check dates before and after the run. Use `review-needed` to find the exact reviewed passages that disappeared. Use `fetch-failed` or `extract-failed` to troubleshoot a page that could not be read.

## What lives where

| | What it keeps |
| --- | --- |
| Buyer's browser | Up to 30 chats, each with its latest 30 exchanges, citations, anonymous receipts and votes. An existing single-chat history appears under Your chats. |
| Worker request | The question and up to eight relevant earlier turns from the open chat. Buyer conversations stay in browser storage. |
| Cloudflare Durable Object | Reusable answers generated from public guide questions, plus a random receipt per answer, its public guide topic, answer mode, UTC day and current vote. A receipt identifies one answer. There is no buyer or conversation ID. The daily job removes receipts older than 30 days. |
| Daily review | Copies of generated answers to public guide questions, source IDs, Jev scores, judge model and the decision for each topic. Active answer styles stay available for later requests. |

On localhost, Wrangler emulates Cloudflare storage and the Python agent calls Ollama on the machine. On Cloudflare, Workers AI runs Llama 3.3 70B. The standalone Pages site calls the Worker through a service binding. The Home Veritas guide binds directly to the same Worker for its chat page, API and speech assets under `/outros/home-veritas/ask/`. Choose **Buying guide** there to return to the topic and language you were reading. Run `npm run voice:prepare` before packaging the Worker for the guide. Both frontends call their own origin.

Workers Free includes 10,000 AI neurons per account per day. A long question with several sources uses more than a short one, so the app's 200-question daily limit cannot guarantee 200 generated answers. If inference runs out of quota, the chat can still return source excerpts. On-device speech uses no AI neurons. An optional local Jev review uses TypeSafe credits separately. [Workers AI pricing](https://developers.cloudflare.com/workers-ai/platform/pricing/)

## Reusing answers to common questions

In a new chat, “What happens on settlement day?” and “Can you explain the settlement day process?” share one answer. The first eligible request runs the model on the public guide question. The Worker reuses the result only if it has verified publisher quotations, including a citation to that topic’s primary reference. Cache hits return the citations and get a fresh feedback receipt.

Python prepares the [Worker policy](python/veritas_tools/policy) before local development, builds, tests and cache evaluations. It lists the complete English questions eligible for reuse, the ordered scope replies and the query that ranks daily review topics. The Worker applies these rules locally, so a scope reply needs no agent request and review ranking stays beside the feedback data. After editing a rule, run `npm run policy:prepare` to rebuild the ignored `src/guide/edge-policy.json` file for an active preview.

The [matcher](src/cache-intents.ts) recognises eight general guide topics. It accepts the published question in English, Brazilian Portuguese, Spanish and Simplified Chinese, and equivalent English phrasings. Matching uses the entire question. A follow-up, an extra condition such as late funds, a personal address, or an unfamiliar phrasing takes the usual chat path. The shared cache only receives answers generated from the canonical public question.

Entries expire after 24 hours. Each topic, language and answer style has its own entry. Hosted cache keys include the Worker version ID and the digest of the Python code, locked dependencies, image definition and public guide snapshot. A change to either value starts a fresh cache. Simultaneous requests can each generate an answer before the first write completes. The edge rate limit and shared daily request limit still apply to hits. The completed API reply reports `cacheStatus` as `hit`, `miss` or `bypass`. A miss means lookup was attempted, even if the generated reply was ineligible for storage. Send `"cache": "bypass"` to request a fresh answer. The daily review also generates fresh answers. [Cloudflare version metadata](https://developers.cloudflare.com/workers/runtime-apis/bindings/version-metadata/)

## Cache metrics in production

```mermaid
flowchart TD
    Guide[Home Veritas guide or standalone chat] --> Worker{Worker checks the admitted question}
    Worker -->|Eligible public question| Cache
    Worker -->|Bypass| Fresh{Does this question need the model?}
    subgraph Store[VeritasQuality · shared SQLite]
        Cache[(Public answer cache)]
        Metrics[(Daily cache metrics)]
    end
    Cache -->|Hit| Reply[Reply to buyer]
    Cache -->|Miss| Python[Private Python agent]
    Python --> AI[Workers AI]
    Fresh -->|Yes| Python
    Fresh -->|Out of scope| Reply
    Python -->|No evidence| Reply
    AI --> Reply
    AI -.->|Store eligible cited answer after a miss| Cache
    Worker -.->|Bypasses| Metrics
    Cache -.->|Hits and misses| Metrics
    AI -.->|Call attempts| Metrics
```

Open **Durable Objects** in the Cloudflare dashboard, select the `veritas-agent` Worker’s `VeritasQuality` namespace, then open **Data Studio** and enter the object name `veritas`. The `cache_metrics` table has one row per active UTC day from rollout, containing the date and four counters. The daily cleanup removes rows older than 30 days. Access requires at least Editor permissions on the Worker. [Cloudflare Data Studio](https://developers.cloudflare.com/durable-objects/observability/data-studio/)

Each admitted chat that reaches a cache decision counts once as a hit, miss or bypass. A hit saves one model call. `model_calls` counts attempts sent to the chat model, including failed attempts. For example, an out-of-scope action answered directly adds one bypass and zero model calls. Feedback, rejected requests and scheduled Jev reviews are outside these counters. Eligible production questions read the private backend version before cache lookup. If the version is unavailable the request bypasses the cache. The Worker writes counters in the background. A failed write logs a warning and can leave the totals incomplete.

The counters use the existing SQLite object and add zero AI calls. At the 200-chat daily cap, Veritas issues at most 400 counter updates per day of admitted chats (one routing decision and at most one model attempt per chat). Each update is one Durable Object request. Workers Free includes 100,000 Durable Object requests per day across the account. Data Studio queries also use that allowance. On Workers Free, exhausting a limit causes operations to fail until reset. Keep the account on Workers Free for that billing protection. [Durable Objects pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/)

In the **Query** tab, run this for the last seven UTC dates, including today. The percentage is the share of otherwise-needed model calls served from cache. It is undefined (`NULL`) when there were no model calls or cache hits.

```sql
SELECT
  COALESCE(SUM(hits), 0) AS hits,
  COALESCE(SUM(misses), 0) AS misses,
  COALESCE(SUM(bypasses), 0) AS bypasses,
  COALESCE(SUM(model_calls), 0) AS model_calls_attempted,
  COALESCE(SUM(hits), 0) AS model_calls_saved,
  ROUND(100.0 * SUM(hits) / NULLIF(SUM(model_calls) + SUM(hits), 0), 1)
    AS percent_of_model_calls_saved
FROM cache_metrics
WHERE day BETWEEN date('now', '-6 days') AND date('now');
```

## Weekly FAQ candidate review

Once a week, run the following command from the repository root. It prints a single read-only SQLite query using the current guide and Quick Answers list. Paste the output into the **Query** tab in the same Cloudflare Data Studio object (`VeritasQuality`, object name `veritas`). On macOS, append `| pbcopy` to copy the query.

```sh
npm run --silent faq:query
```

The report covers today and the preceding 29 UTC dates. A topic qualifies when it has completed replies on at least **three distinct days**. It ranks by days first, then reply count, with topic ID breaking ties. Each row includes the public guide question, publisher URL, completed requests, active days, cache hits and downvotes. Topics already published as Quick Answers drop out automatically. An empty result means nothing qualified this week.

The command excludes receipt IDs from local `test-results/*-live-verification.json` files before counting. For additional known test traffic, append `-- path/to/receipts.json` to the command. Each file can contain an array of receipt UUIDs or reply objects with a `receipt` field. The first SQL comment shows how many distinct test receipts were excluded. These files are local to each checkout. Keep the generated SQL private because it contains the excluded test receipts. Older tests without a recorded receipt can still contribute to the totals.

Review one candidate at a time. Open the publisher link and check that the guide’s cited answer applies to the general question. A downvote or property-specific condition deserves a closer look. The counts measure replies associated with a known guide topic; they cannot identify individual buyers or tell you their exact wording. To publish an approved entry, add its label and guide ID to `src/guide/quick-topics.json`, run `npm run guide:prepare`, and review both files in a PR. [Guide answers](src/guide/answers.json) · [Quick Answers list](src/guide/quick-topics.json)

The report runs on demand against the existing SQLite object. It adds no writes or model calls to chat. Each run uses a Data Studio request and SQL reads from the account’s existing allowance. [Cloudflare Data Studio](https://developers.cloudflare.com/durable-objects/observability/data-studio/)

## Daily review with Jev

At 04:17 UTC the production Worker deletes receipts, budget counters and review records older than 30 days. Jev is disabled by default in production and local development. If explicitly enabled locally, it reviews up to two public guide questions per run. It starts with topics that received thumbs down or produced source-only answers in the past week. A rotating guide question keeps the review active on quiet days. Each vote can be changed or removed for 30 days.

The Worker sends the private Python service a guide topic ID and the current style. Python looks up the public question and generates two answers with empty history. One gives the usual answer. The other starts with what a source establishes. Python verifies all cited quotations before sending the public question, generated answer and supporting passages to TypeSafe's System One endpoint at `https://api.typesafe.ai/v1/systemone`. Jev `jev-1.14.0` scores source support and usefulness in one request. A review of two topics uses up to four requests against the configured TypeSafe account. [Jev documentation](https://docs.typesafe.ai/)

The alternate style needs at least 0.85 for support and 0.75 for usefulness. When both answers can be scored, neither score may fall and their combined improvement must reach 0.15. These are initial thresholds for this project. If neither answer meets both thresholds, the run flags the topic for review. A failed judge run keeps the current style. Votes can move a question up the review list. They cannot rewrite prompts or edit guidance.

For a local review, set `ENABLE_JEV_REVIEW` to `true` in `worker/wrangler.local.jsonc`, export `TYPESAFE_API_KEY` from your secret manager and start `npm run dev`. The preview also reads existing settings from the ignored `worker/.dev.vars`. The Python service uses the key for Jev. Run `npm run review:local` and inspect the decision in the Worker output. To select a specific UTC date, use `npm run review:local -- YYYY-MM-DD`. Repeating a completed day skips the model calls. A failed batch leaves the stored styles intact and can be retried. Restore the local flag to `false` after testing.

## Chat safeguards

The chat can retrieve passages and write a vote. It cannot run commands, browse buyer-supplied URLs or send messages. The model treats questions, earlier replies and source text as data. The Worker accepts known citation IDs, checks direct quotations and supplies links from the index. The page renders replies as text. If inference or validation fails, it labels the excerpts it can show.

The Worker checks the request origin, JSON size, history length and question length before inference. The edge binding allows 12 requests per client per minute for each route and location. A shared daily limit caps accepted chat requests at 200. The public Worker URL and preview URLs are disabled. Cloudflare's network DDoS protection applies on deployment. The local suite checks the request limits and how the app responds when Cloudflare denies a request. [Rate limiting](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/) · [DDoS protection](https://developers.cloudflare.com/ddos-protection/)

## Checks and project files

```sh
npm test
npm run build
npx playwright install chromium webkit
npm run test:journey
npm run test:journey -- --webkit
npm run test:history
node test/property.browser.ts
node test/property.browser.ts --webkit
npm run test:voice
npm run eval:setup
npm run eval
npm run eval:cache
```

The property test mounts a fictional same-origin guide in Playwright and checks desktop and mobile widths. Add `--live` to exercise the local agent for the desktop conversation and inspect its citations.

With the voice assets prepared, run `npm run test:voice -- --kokoro` to check playback of two sentences and `npm run test:transcribe` to dictate a fictional question. Use `npm run test:voice -- --kokoro --webkit` and `npm run test:transcribe -- --webkit` to check WebKit.

The default test command runs the Worker suite, pytest and strict TypeScript checks. Use `npm run typecheck` to check all TypeScript targets independently. Use `npm run test:agent` for Python alone. Run `uv run --project python --locked ruff check python` for lint and `uv run --project python --locked ty check python/src python/evals python/veritas_tools` for types. The build compiles both Cloudflare bundles locally.

### Evaluate buyer answers

Run `npm run eval:setup` once to install the pinned Promptfoo CLI. With Ollama and `npm run dev` running, `npm run eval` runs all 17 [buyer cases](python/evals/datasets/cases.json) through Promptfoo. The [Python provider](python/evals/promptfoo_adapter.py) sends each fictional question and its history to the local chat API, bypasses the public answer cache and reads the completed stream. Set `VERITAS_BASE_URL=http://127.0.0.1:8787/outros/home-veritas/ask/` to target the integrated local guide.

Promptfoo calls the [Python grader](python/evals/grading.py) to check answer mode, required concepts and known wrong claims. The [citation checks](python/evals/evidence.py) verify publisher quotations and dates against the local snapshot, guide quotations against the guide, and personal recall against the supplied history. Lookup links carry no quoted advice. A source-only fallback fails a behavioural case. The wording checks are heuristics, so inspect the replies and citations when investigating failures.

The default command disables sharing, telemetry, caching and saved reports. Pass Promptfoo flags after `--` to filter by case description or save a report. Output paths are relative to `evals/`.

```sh
npm run eval -- --filter-pattern asbestos
npm run eval -- --output ../test-results/buyer-evals.json
```

To debug the agent directly with an installed Ollama model, run the Python command below. It uses the same grader for 15 cases and lists the two that require the Worker to handle requests for hidden instructions and actions on a buyer’s behalf. For timing and multilingual samples, see [model comparison](docs/model-comparison.md).

```sh
uv run --directory python --locked python -m evals.runner --model qwen3.8
```

### Verify Worker caching

The [cache evals](evals/cache-cases.json) pair equivalent buyer questions with similar questions that need their own answer. Run `npm run eval:cache` for all eight supported topics. The suite routes a disposable local Worker binding to the Python service and checks the cache in SQLite. A local model fixture counts inference requests. A hit must make zero calls, replay the original answer and verified citations, and issue a fresh receipt. The suite also exercises language and style changes, conversation history, expiry, and recovery after a model failure.

With Ollama running on port 11434 and the model installed, run `npm run eval:cache -- --ollama qwen2.5:7b` to repeat the settlement scenario with real inference. Both cache commands start their own Worker.

| File | What to look for |
| --- | --- |
| [Project prompt history](PROMPTS.md) | Rafael's prompts for this assignment |
| [Python agent](python/src/veritas_agent/answering/service.py) and [edge transport](src/python-agent.ts) | SDK orchestration, citation validation and the private HTTP contract |
| [Retrieval](python/src/veritas_agent/retrieval/context.py) | How the guide, the index and previous turns inform an answer |
| [Browser chat](pages/client/app.ts) and [device history](pages/client/history.ts) | Saved chats, migration from the original history, follow-ups and votes |
| [HTTP handler](src/http.ts) and [shared storage](src/quality-store.ts) | Input limits, receipts, votes and the daily budget |
| [Voice controls](pages/client/voice.ts) | Editable dictation and on-device playback |
| [Review decisions](python/src/veritas_agent/review/decision.py), [schedule](src/review.ts) and [buyer eval cases](python/evals/datasets/cases.json) | Jev decisions and reproducible checks |
| [Worker configuration](worker/wrangler.jsonc) and [Pages configuration](pages/wrangler.jsonc) | Private agent binding, Durable Objects, rate limiting, cron and Pages binding |

[Contributor instructions](AGENTS.md) · [Verification skill](.agents/skills/verify-veritas/SKILL.md)
