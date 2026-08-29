const OPENAI_URL = "https://api.openai.com/v1/responses";

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin") || "";
    const cors = corsHeaders(origin, env.ALLOWED_ORIGIN);

    if (request.method === "OPTIONS") {
      if (!originAllowed(origin, env.ALLOWED_ORIGIN)) {
        return json({ error: "Origin not allowed" }, 403, cors);
      }
      return new Response(null, { status: 204, headers: cors });
    }

    if (!originAllowed(origin, env.ALLOWED_ORIGIN)) {
      return json({ error: "Origin not allowed" }, 403, cors);
    }

    const url = new URL(request.url);
    if (url.pathname === "/health") {
      return json({ ok: true, service: "ElectroLens API" }, 200, cors);
    }

    if (url.pathname !== "/api/analyze" || request.method !== "POST") {
      return json({ error: "Not found" }, 404, cors);
    }

    if (!env.OPENAI_API_KEY) {
      return json({ error: "OPENAI_API_KEY is not configured" }, 500, cors);
    }

    try {
      const body = await request.json();
      const imageDataUrl = body?.imageDataUrl;
      const language = normalizeLanguage(body?.language);

      if (typeof imageDataUrl !== "string" || !/^data:image\/(jpeg|jpg|png|webp);base64,/i.test(imageDataUrl)) {
        return json({ error: "Invalid image" }, 400, cors);
      }

      // Roughly ~7.5 MB base64 ceiling for this MVP.
      if (imageDataUrl.length > 10_000_000) {
        return json({ error: "Image is too large" }, 413, cors);
      }

      const model = env.OPENAI_MODEL || "gpt-5.6-terra";

      const identifyPrompt = `
You are an expert assistant for electricians and electrical wholesalers.
Analyze ONE photo of an electrical/electrotechnical product.

Goal:
1. Identify the item as precisely as the visible evidence permits.
2. Use visible geometry from any angle: front/side/back, terminal layout, pole count, DIN width, buttons/levers, housing shape, printed markings, logos, EAN/article/model labels.
3. Do NOT require the reference photo to have the same camera angle.
4. Never invent a manufacturer, model, voltage, current, article number or EAN. If uncertain, say unknown.
5. Give practical purpose and only characteristics supported by the photo or very high-confidence model identification.
6. This is identification, not authorization to work live. Keep safety note brief.
7. Answer in ${languageName(language)}.

Return ONLY valid JSON, no markdown, with exactly this shape:
{
  "name": "short product name",
  "brand": "manufacturer or unknown",
  "model": "model/series or unknown",
  "product_type": "technical product type",
  "usage": "what it is used for",
  "visible_markings": ["marking 1", "marking 2"],
  "characteristics": [
    {"key":"parameter", "value":"value"}
  ],
  "confidence": 0.0,
  "search_terms": ["best search phrase", "alternative phrase"]
}
Confidence must be between 0 and 1.
`;

      const identifyResponse = await openai(env.OPENAI_API_KEY, {
        model,
        reasoning: { effort: "low" },
        input: [{
          role: "user",
          content: [
            { type: "input_text", text: identifyPrompt },
            { type: "input_image", image_url: imageDataUrl, detail: "high" }
          ]
        }]
      });

      const identifyText = extractOutputText(identifyResponse);
      const identification = parseJsonObject(identifyText);
      if (!identification) {
        throw new Error("AI returned an unreadable identification result");
      }

      const searchQuery = buildSearchQuery(identification);

      const searchPrompt = `
Search FEGA & Schmitt for the exact photographed electrical product or the closest technically matching catalog product.

Identified from photo:
- Product: ${clean(identification.name)}
- Brand: ${clean(identification.brand)}
- Model/series: ${clean(identification.model)}
- Type: ${clean(identification.product_type)}
- Visible markings: ${(identification.visible_markings || []).map(clean).join(", ")}
- Suggested search: ${searchQuery}

Matching rules:
- Search ONLY FEGA & Schmitt pages.
- Match manufacturer/model/article/EAN first when available.
- Also compare technical form: number of poles/terminals, DIN width/form factor, rated voltage/current, function and series.
- The photo angle does NOT need to match.
- If exact product is not found, clearly say "exact match not confirmed" and give the closest alternative only when evidence supports it.
- Never invent article numbers, prices, stock, EANs or technical specs.
- Be concise and answer in ${languageName(language)}.
- Mention what evidence made the match strong or weak.
`;

      const searchResponse = await openai(env.OPENAI_API_KEY, {
        model,
        reasoning: { effort: "low" },
        tools: [{
          type: "web_search",
          filters: { allowed_domains: ["fega-schmitt.de"] },
          user_location: {
            type: "approximate",
            country: "DE",
            timezone: "Europe/Berlin"
          }
        }],
        tool_choice: "required",
        include: ["web_search_call.action.sources"],
        input: searchPrompt
      });

      const summary = extractOutputText(searchResponse) || "No FEGA & Schmitt match found.";
      const sources = extractSources(searchResponse)
        .filter(s => /(^|\.)fega-schmitt\.de$/i.test(s.hostname))
        .slice(0, 8)
        .map(({ title, url }) => ({ title, url }));

      return json({
        identification,
        fega: {
          summary,
          search_query: searchQuery,
          best_url: sources[0]?.url || "https://www.fega-schmitt.de/elektrohandwerk/sortiment/",
          sources
        }
      }, 200, cors);

    } catch (error) {
      console.error(error);
      return json({ error: error?.message || "Analysis failed" }, 500, cors);
    }
  }
};

function originAllowed(origin, allowedOrigin) {
  if (!allowedOrigin || allowedOrigin === "*") return true;
  if (!origin) return true; // allows direct health/test requests
  const allowed = allowedOrigin.split(",").map(x => x.trim()).filter(Boolean);
  return allowed.includes(origin);
}

function corsHeaders(origin, allowedOrigin) {
  let value = "*";
  if (allowedOrigin && allowedOrigin !== "*") {
    const allowed = allowedOrigin.split(",").map(x => x.trim()).filter(Boolean);
    value = allowed.includes(origin) ? origin : allowed[0] || "null";
  }
  return {
    "Access-Control-Allow-Origin": value,
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Allow-Methods": "POST,GET,OPTIONS",
    "Vary": "Origin",
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  };
}

function json(data, status, headers) {
  return new Response(JSON.stringify(data), { status, headers });
}

async function openai(apiKey, payload) {
  const response = await fetch(OPENAI_URL, {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${apiKey}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify(payload)
  });
  const data = await response.json();
  if (!response.ok) {
    const message = data?.error?.message || `OpenAI API error ${response.status}`;
    throw new Error(message);
  }
  return data;
}

function extractOutputText(response) {
  const chunks = [];
  for (const item of response?.output || []) {
    if (item?.type !== "message") continue;
    for (const part of item?.content || []) {
      if (part?.type === "output_text" && typeof part.text === "string") {
        chunks.push(part.text);
      }
    }
  }
  return chunks.join("\n").trim();
}

function parseJsonObject(text) {
  if (!text) return null;
  const stripped = text.trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "");
  try {
    return JSON.parse(stripped);
  } catch {
    const start = stripped.indexOf("{");
    const end = stripped.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try { return JSON.parse(stripped.slice(start, end + 1)); } catch {}
    }
  }
  return null;
}

function extractSources(response) {
  const seen = new Set();
  const out = [];

  function visit(value) {
    if (!value || typeof value !== "object") return;
    if (typeof value.url === "string" && /^https?:\/\//i.test(value.url)) {
      try {
        const u = new URL(value.url);
        if (!seen.has(u.href)) {
          seen.add(u.href);
          out.push({
            url: u.href,
            hostname: u.hostname,
            title: typeof value.title === "string" ? value.title : (typeof value.name === "string" ? value.name : u.hostname)
          });
        }
      } catch {}
    }
    if (Array.isArray(value)) {
      value.forEach(visit);
    } else {
      Object.values(value).forEach(visit);
    }
  }

  for (const item of response?.output || []) {
    if (item?.type === "web_search_call") visit(item);
  }
  return out;
}

function buildSearchQuery(item) {
  const terms = [];
  const add = (v) => {
    if (typeof v !== "string") return;
    const s = v.trim();
    if (!s || /^(unknown|неизвест|невідом|unbekannt)/i.test(s)) return;
    if (!terms.some(x => x.toLowerCase() === s.toLowerCase())) terms.push(s);
  };

  add(item.brand);
  add(item.model);
  add(item.product_type);
  if (Array.isArray(item.search_terms)) item.search_terms.slice(0, 2).forEach(add);
  if (Array.isArray(item.visible_markings)) item.visible_markings.slice(0, 3).forEach(add);

  return terms.join(" ").slice(0, 260) || "Elektro Installationsmaterial";
}

function normalizeLanguage(v) {
  return ["ru", "de", "uk", "en"].includes(v) ? v : "ru";
}

function languageName(code) {
  return ({ ru: "Russian", de: "German", uk: "Ukrainian", en: "English" })[code] || "Russian";
}

function clean(v) {
  return typeof v === "string" ? v.replace(/\s+/g, " ").slice(0, 240) : "unknown";
}
