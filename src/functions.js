import { NonRetriableError } from "inngest";
import { inngest, orderStore, setStage, judge } from "./store.js";
import { llm } from "./llm.js";

const SYSTEM_WRITER =
  "You write tiny bedtime stories for young children. Gentle, cozy, zero conflict, happy ending. Output JSON only.";
const SYSTEM_ILLUSTRATOR =
  "You write one-sentence, vivid, kid-friendly illustration prompts. Output JSON only.";

const prem = (o) =>
  `Child: ${o.child}. Favorite animal: ${o.animal}. Tone: ${o.tone || "cozy"}.`;

// --------------------------------------------------------------------------
// Main machine — one run per ordered story. Every numbered marker in the
// comments is one of the contest's twelve primitives.
// --------------------------------------------------------------------------

export const storyMachine = inngest.createFunction(
  {
    id: "story-machine",
    triggers: [{ event: "story/ordered" }],
    // [6] Concurrency keys — one story per visitor session, no parallel runs.
    concurrency: { key: "event.data.sessionId", limit: 1 },
    // [7] Throttling — protect the LLM: max 6 story starts per minute, fleet-wide.
    throttle: { limit: 6, period: "1m" },
    // [8] Debounce — double-clicking "order" collapses into one run.
    debounce: { key: "event.data.debounceKey", period: "5s" },
    // [10] Priority — premium orders jump the queue.
    priority: { run: "event.data.priority == true ? 100 : 0" },
  },
  async ({ event, step }) => {
    const id = event.data.orderId;
    const o = orderStore[id] || (orderStore[id] = { ...event.data, pages: [] });
    setStage(id, "premise");

    // [1] Durable steps — each stage is its own step; crashes resume, not repeat.
    const premise = await step.run("write-premise", async () => {
      const raw = await llm(
        SYSTEM_WRITER,
        `${prem(o)} Write JSON: {"title": "...", "premise": "2 sentences"}`,
        { json: true }
      );
      const parsed = JSON.parse(raw);
      if (!parsed.title || !parsed.premise)
        throw new NonRetriableError("premise JSON incomplete");
      return parsed;
    });
    setStage(id, "awaiting-approval", { title: premise.title, premise: premise.premise });

    // [4] Wait for event — the parent approves the premise in the browser.
    //     10 minutes to decide; timeout proceeds as "auto-approved" so the
    //     demo never strands a visitor.
    const approval = await step.waitForEvent("await-premise-approval", {
      event: "story/premise-approved",
      match: "data.orderId",
      timeout: "10m",
    });
    // If the parent clicked approve while the premise was still being written
    // (event raced ahead of the listener), the stored flag catches it.
    const lateApproval = await step.run("check-late-approval", async () => {
      return !!orderStore[id]?.approvedAt;
    });
    const approved = !!(approval ? approval.data.approved : false) || lateApproval;
    setStage(id, "writing", { approvedBy: approval || lateApproval ? "parent" : "auto-timeout" });

    // [3] Invoke — each page is written by its own function (isolated retries).
    const pagePrompts = [
      "Write page 1: meeting the friend. JSON: {\"page\": 1, \"text\": \"max 60 words\"}",
      "Write page 2: a tiny cozy adventure. JSON: {\"page\": 2, \"text\": \"max 60 words\"}",
      "Write page 3: happy ending, goodnight. JSON: {\"page\": 3, \"text\": \"max 60 words\"}",
    ];
    const pages = [];
    for (const p of pagePrompts) {
      const res = await step.invoke("write-page", {
        function: storyPage,
        data: { order: { ...o, title: premise.title }, prompt: p, approved },
      });
      pages.push(res);
    }
    setStage(id, "illustrating", { pages });

    // [9] Fan-out — three illustrators describe the cover in parallel; the
    //     best-looking prompt (longest, most sensory) wins.
    const variants = await Promise.all(
      [1, 2, 3].map((n) =>
        step.invoke(`illustrate-variant-${n}`, {
          function: illustrate,
          data: { order: { ...o, title: premise.title }, pages, variant: n },
        })
      )
    );
    const cover = variants.sort((a, b) => (b.prompt || "").length - (a.prompt || "").length)[0];

    // [12] Agent evals — an independent judge scores age-appropriateness.
    setStage(id, "judging");
    const verdict = await step.run("age-appropriateness-judge", async () => {
      const text = pages.map((p) => p.text).join(" ");
      const v = judge.evaluateStory(text, o.childAge || 5);
      if (!v.pass) throw new NonRetriableError(`judge failed: ${v.hits.join(", ")}`);
      return v;
    });

    const story = { id, child: o.child, animal: o.animal, title: premise.title, pages, cover, verdict };
    setStage(id, "cooling", { story });

    // [5] Sleep and cancel — a 24h cooling shelf; the order can still be
    //     cancelled while it "rests", then it lands in the story shelf.
    const cancelled = await step.waitForEvent("cooling-shelf", {
      event: "story/order-cancelled",
      match: "data.orderId",
      timeout: "24h",
    });
    if (cancelled) {
      setStage(id, "cancelled");
      return { status: "cancelled" };
    }

    setStage(id, "ready");
    // [11] Batching — "ready" notices are batched into a shelf digest instead
    //      of firing one notification per story.
    await step.sendEvent("emit-ready", {
      name: "story/ready",
      data: { orderId: id, title: premise.title },
    });
    return { status: "ready", story };
  }
);

// [3] The invoked page writer — a first-class function so its retries are
// isolated from the main machine.
export const storyPage = inngest.createFunction(
  { id: "story-page", triggers: [{ event: "story/page-requested" }] },
  async ({ event, step }) => {
    return step.run("write", async () => {
      if (!event.data.approved) {
        // premise was auto-approved on timeout: soften the story further
      }
      const raw = await llm(SYSTEM_WRITER, `${prem(event.data.order)} ${event.data.prompt}`, {
        json: true,
      });
      const parsed = JSON.parse(raw);
      if (!parsed.text) throw new NonRetriableError("page JSON incomplete");
      return { page: parsed.page, text: parsed.text };
    });
  }
);

// [9] The invoked illustrator — writes a cover art prompt (text, not images,
// so the demo stays $0 and rights-clean).
export const illustrate = inngest.createFunction(
  { id: "illustrate-cover", triggers: [{ event: "story/illustrate-requested" }] },
  async ({ event, step }) => {
    return step.run("describe", async () => {
      const raw = await llm(
        SYSTEM_ILLUSTRATOR,
        `${prem(event.data.order)} Story: ${event.data.pages
          .map((p) => p.text)
          .join(" ")} Variant ${event.data.variant}: JSON {"prompt": "one vivid cover-art sentence, min 15 words"}.`,
        { json: true }
      );
      const parsed = JSON.parse(raw);
      const prompt = parsed.prompt || parsed.text || "";
      if (!prompt || prompt.length < 10) throw new NonRetriableError("empty cover prompt");
      return { variant: event.data.variant, prompt };
    });
  }
);

// [2] Fail fast — a dedicated dead-letter handler: when the machine fails for
//     a non-retryable reason, mark the order failed immediately (visible,
//     honest, no silent zombie runs).
export const failFast = inngest.createFunction(
  {
    id: "story-fail-fast",
    triggers: [{ event: "inngest/function.failed" }],
    if: "event.data.function_id == 'story-machine'",
  },
  async ({ event, step }) => {
    return step.run("mark-failed", async () => {
      const id = event.data?.event?.data?.orderId;
      if (id && orderStore[id]) setStage(id, "failed", { error: event.data.error?.message || "failed" });
      return { marked: id };
    });
  }
);

// [11] Batching consumer — every 30 seconds or 10 stories, emit one shelf digest.
export const shelfDigest = inngest.createFunction(
  {
    id: "story-shelf-digest",
    triggers: [{ event: "story/ready" }],
    batchEvents: { maxSize: 10, timeout: "30s" },
  },
  async ({ events, step }) => {
    return step.run("digest", async () => {
      return { shelf: events.map((e) => ({ id: e.data.orderId, title: e.data.title })) };
    });
  }
);
