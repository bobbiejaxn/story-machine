// Minimal LLM client for z.ai GLM (OpenAI-compatible endpoint).
// Key comes from the environment at RUNTIME (GSM) — never baked into the image.
const BASE = process.env.LLM_BASE_URL || "https://open.bigmodel.cn/api/paas/v4";
const KEY = process.env.LLM_API_KEY || "";
const MODEL = process.env.LLM_MODEL || "glm-4-flash";

export async function llm(system, user, { json = false, maxTokens = 600 } = {}) {
  if (!KEY) throw new Error("LLM_API_KEY missing — cannot generate");
  const res = await fetch(`${BASE}/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${KEY}` },
    body: JSON.stringify({
      model: MODEL,
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
      max_tokens: maxTokens,
      ...(json ? { response_format: { type: "json_object" } } : {}),
    }),
  });
  if (!res.ok) {
    const t = await res.text();
    throw new Error(`LLM ${res.status}: ${t.slice(0, 200)}`);
  }
  const data = await res.json();
  return data.choices?.[0]?.message?.content?.trim() || "";
}
