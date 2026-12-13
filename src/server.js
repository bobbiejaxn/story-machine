import express from "express";
import { serve } from "inngest/express";
import { inngest } from "./store.js";
import { storyMachine, storyPage, illustrate, failFast, shelfDigest } from "./functions.js";
import { orderStore, getOrder, STAGES } from "./store.js";
import crypto from "node:crypto";

// Event-bus failures must never take the web server down.
const safeSend = async (evt) => { try { await inngest.send(evt); } catch (e) { console.error("event send failed:", e.message); } };

const app = express();
app.use(express.json());
app.use(express.static("public"));

// POST /api/order — the front door of the machine.
app.post("/api/order", (req, res) => {
  const { child, animal, tone, priority, childAge } = req.body || {};
  if (!child || !animal) return res.status(400).json({ error: "child and animal are required" });
  const sessionId = req.body.sessionId || crypto.randomUUID();
  const id = crypto.randomUUID().slice(0, 8);
  orderStore[id] = {
    orderId: id, child: String(child).slice(0, 30), animal: String(animal).slice(0, 30),
    tone, childAge, priority: !!priority, sessionId, stage: "ordered", pages: [],
    createdAt: Date.now(),
  };
  // [8] Debounce key makes rapid repeat orders collapse into one run.
  const debounceKey = `${sessionId}:${child}:${animal}`.toLowerCase();
  // [10] Priority rides on the event data; the function config picks it up.
  safeSend({
    name: "story/ordered",
    data: { orderId: id, child: orderStore[id].child, animal: orderStore[id].animal,
            tone, priority: !!priority, sessionId, debounceKey, childAge },
  });
  res.json({ orderId: id });
});

// Premise approval + cancel buttons hit these.
app.post("/api/order/:id/approve", async (req, res) => {
  // Record locally too: the event may fire before the machine reaches its
  // wait-for-approval step; the machine re-checks this flag on timeout.
  if (orderStore[req.params.id]) orderStore[req.params.id].approvedAt = Date.now();
  await safeSend({ name: "story/premise-approved", data: { orderId: req.params.id, approved: true } });
  res.json({ ok: true });
});
app.post("/api/order/:id/cancel", async (req, res) => {
  await safeSend({ name: "story/order-cancelled", data: { orderId: req.params.id } });
  res.json({ ok: true });
});

// Poll endpoint for the stage board.
app.get("/api/order/:id", (req, res) => {
  const o = getOrder(req.params.id);
  if (!o) return res.status(404).json({ error: "unknown order" });
  res.json(o);
});

app.get("/api/health", (_req, res) => res.json({ ok: true, stages: STAGES }));

// Inngest handler — the self-hosted dev server pushes runs to this endpoint.
app.use("/api/inngest", serve({ client: inngest, functions: [storyMachine, storyPage, illustrate, failFast, shelfDigest] }));

const port = process.env.PORT || 3000;
app.listen(port, () => console.log(`story machine on :${port}`));
