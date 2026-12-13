import { Inngest } from "inngest";

// One client; event names namespaced "story/*".
export const inngest = new Inngest({
  id: "bedtime-story-machine",
  eventKey: process.env.INNGEST_EVENT_KEY || "dev-local-key",
});

// ---- Shared tiny helpers ------------------------------------------------

export const orderStore = {
  // In-memory order state for the demo UI. The durable truth lives in
  // Inngest's run history; this store is what the browser polls.
  // { id: { child, animal, tone, stage, pages, title, cover, judge, error, priority } }
};

export function setStage(id, stage, extra = {}) {
  const o = orderStore[id];
  if (!o) return;
  Object.assign(o, { stage, ...extra });
}

export function getOrder(id) {
  return orderStore[id];
}

export const STAGES = [
  "ordered",
  "premise",
  "awaiting-approval",
  "writing",
  "illustrating",
  "judging",
  "cooling",
  "ready",
  "cancelled",
  "failed",
];

// Judge: age-appropriateness gate (Agent Evals primitive).
export function evaluateStory(text, childAge) {
  // Demo judge: rule-based + LLM hook. Production Lilly would run the full
  // eval suite here; the contest build keeps it honest and visible.
  const banned = ["kill", "blood", "gun", "die", "dead", "scary", "stab"];
  const lower = (text || "").toLowerCase();
  const hits = banned.filter((w) => lower.includes(w));
  return { pass: hits.length === 0, hits, score: Math.max(0, 100 - hits.length * 40) };
}

export const judge = { evaluateStory };
