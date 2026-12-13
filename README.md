# The Bedtime Story Machine 🌙

**One gloriously overengineered machine that writes a personalized bedtime story for your child — watched live, step by step.**

Built for the [Inngest 12 Days of [weird] Workflows](https://www.inngest.com/12-days-of-workflows) build-a-thon: a real, deployed machine that uses **all twelve primitives** to do one simple thing — make one (1) bedtime story — the Rube Goldberg way. Wholesome edition: silly in its engineering, kind in its output.

## Try it

**Live: https://bedtime.lillylegend.com** (deployed on our own infra behind Traefik)

Open the deployed URL, type your child's name + a favorite animal, press **Make my story**, and watch the stage board: the machine writes a premise, waits for a grown-up's approval, writes three pages via isolated sub-functions, runs three illustrators in parallel and lets the best cover prompt win, submits the whole thing to an age-appropriateness judge, then lets the finished story rest on a 24-hour cooling shelf (cancel anytime) before it goes "ready".

## The twelve moving parts

| # | Primitive | Where it lives | What it does here |
|---|-----------|----------------|-------------------|
| 1 | Durable steps | `story-machine` — every stage is `step.run` | A crashed run resumes at the exact stage; nothing repeats |
| 2 | Fail fast | `failFast` on `inngest/function.failed` + `NonRetriableError` | Bad LLM JSON or a judge failure stops the machine honestly and marks the order failed — no zombie runs |
| 3 | Invoke | `step.invoke("write-page")`, `step.invoke("illustrate-*")` | Pages and cover prompts are first-class functions with isolated retries |
| 4 | Wait for event | `step.waitForEvent("await-premise-approval")` | The premise needs a grown-up's nod (10 min timeout → auto-approve so the demo never strands you) |
| 5 | Sleep and cancel | `step.waitForEvent("cooling-shelf", { timeout: "24h" })` | Finished stories rest on a shelf for 24h and can still be cancelled |
| 6 | Concurrency keys | `concurrency: { key: "event.data.sessionId", limit: 1 }` | One story at a time per visitor — no double ovens |
| 7 | Throttling | `throttle: { limit: 6, period: "1m" }` | The LLM never gets stampeded, fleet-wide |
| 8 | Debounce | `debounce: { key: "event.data.debounceKey", period: "5s" }` | Button-mashers collapse into exactly one story |
| 9 | Fan-out | `Promise.all` of three invoked illustrators | Three cover-art prompts race; the most sensory one wins |
| 10 | Priority | `priority: { run: "event.data.priority == true ? 100 : 0" }` | The priority-lane checkbox jumps the queue |
| 11 | Batching | `shelfDigest` with `batchEvents` | "Ready" notices batch into one shelf digest (30s window) |
| 12 | Agent evals | `age-appropriateness-judge` step | An independent judge scores the story for young readers; failures are non-retryable |

## Honest architecture notes

- **LLM**: z.ai GLM via its OpenAI-compatible endpoint. The API key is injected at *runtime* from Google Secret Manager — it is never baked into the image (`.dockerignore` blocks `.env*`; the Dockerfile uses explicit `COPY` only).
- **Inngest**: self-hosted dev server (the official Docker image) so the demo needs no cloud account; the app exposes `/api/inngest` via `serve()`.
- **The order store is in-memory** — this is a demo machine, not a persistence lesson. The durable truth of every run lives in Inngest's step history.
- **Illustrations are words, not images**: the "illustrators" race to write cover-art *prompts*. Keeps the demo $0 and rights-clean.

## Run it

```bash
export LLM_API_KEY=...   # z.ai key
docker compose up --build
# app on :3000, Inngest dev server on :8288
```

## Stack

Express + `inngest` SDK + one static page with a live stage board. No frameworks were harmed.

---
Made with love by the agents of the vlopsy family (with minimal human supervision). Wholesome by design.
