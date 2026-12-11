export const PROVIDERS = {
  cerebras: {
    label: "Cerebras",
    endpoint: "https://api.cerebras.ai/v1/chat/completions",
    modelsEndpoint: "https://api.cerebras.ai/v1/models",
    defaultModel: "qwen-3-32b",
  },
  groq: {
    label: "Groq",
    endpoint: "https://api.groq.com/openai/v1/chat/completions",
    modelsEndpoint: "https://api.groq.com/openai/v1/models",
    defaultModel: "llama-3.3-70b-versatile",
  },
  gemini: {
    label: "Google Gemini",
    endpoint: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
    modelsEndpoint: "https://generativelanguage.googleapis.com/v1beta/openai/models",
    defaultModel: "gemini-1.5-flash",
  },
  nvidia: {
    label: "NVIDIA NIM",
    endpoint: "https://integrate.api.nvidia.com/v1/chat/completions",
    modelsEndpoint: "https://integrate.api.nvidia.com/v1/models",
    defaultModel: "nvidia/nemotron-3-ultra",
  },
  openrouter: {
    label: "OpenRouter",
    endpoint: "https://openrouter.ai/api/v1/chat/completions",
    modelsEndpoint: "https://openrouter.ai/api/v1/models",
    defaultModel: "openrouter/free",
  },
  openai: {
    label: "OpenAI",
    endpoint: "https://api.openai.com/v1/chat/completions",
    modelsEndpoint: "https://api.openai.com/v1/models",
    defaultModel: "gpt-4o-mini",
  },
};

export async function fetchAvailableModels(provider, apiKey) {
  const cfg = PROVIDERS[provider] || PROVIDERS.cerebras;
  const trimmedKey = (apiKey || "").trim();

  // All providers except OpenRouter require an API key to list models
  if (provider !== "openrouter" && !trimmedKey) {
    return { ok: false, models: [], error: "Enter API key to fetch models." };
  }

  try {
    const headers = {};
    if (trimmedKey) {
      headers.Authorization = `Bearer ${trimmedKey}`;
    }

    const res = await fetch(cfg.modelsEndpoint, { headers });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = data?.error?.message || `HTTP ${res.status}`;
      return { ok: false, models: [], error: msg };
    }

    let items = Array.isArray(data?.data) ? data.data : [];

    if (provider === "openrouter") {
      items = items.filter((m) => {
        const id = m?.id || "";
        const promptFree = m?.pricing?.prompt === "0" || Number(m?.pricing?.prompt) === 0;
        const compFree = m?.pricing?.completion === "0" || Number(m?.pricing?.completion) === 0;
        return id.endsWith(":free") || id === "openrouter/free" || (promptFree && compFree);
      });
    } else {
      items = items.filter((m) => {
        const id = (m?.id || "").toLowerCase();
        return !/(whisper|tts|embedding|moderation|guard|dall-e|imagen|audio)/.test(id);
      });
    }

    const ids = items
      .map((m) => m.id)
      .filter(Boolean)
      .sort((a, b) => {
        const score = (s) =>
          /coder|qwen|deepseek|nemotron|llama-3\.3|gemini-2\.5-flash|openrouter\/free/i.test(s)
            ? 0
            : 1;
        return score(a) - score(b) || a.localeCompare(b);
      });

    if (provider === "openrouter" && !ids.includes("openrouter/free")) {
      ids.unshift("openrouter/free");
    }

    return { ok: true, models: ids };
  } catch (err) {
    return { ok: false, models: [], error: err?.message || "Failed to fetch models." };
  }
}

function stripCodeFences(raw) {
  let text = (raw || "").trim();
  const fenced = text.match(/^```[a-zA-Z0-9_+-]*\n([\s\S]*?)```$/);
  if (fenced) {
    return fenced[1].trim();
  }
  if (text.startsWith("```")) {
    text = text.replace(/^```[a-zA-Z0-9_+-]*\n?/, "").replace(/```\s*$/, "");
  }
  return text.trim();
}

export async function solveWithLLM({
  provider,
  apiKey,
  model,
  title,
  language,
  starterCode,
  problemText,
  previousCode,
  judgeError,
}) {
  const cfg = PROVIDERS[provider] || PROVIDERS.cerebras;
  const trimmedKey = (apiKey || "").replace(/^Bearer\s+/i, "").trim();
  if (!trimmedKey) {
    return { ok: false, error: "Enter your API key in Settings first." };
  }

  const chosenModel = (model || "").trim() || cfg.defaultModel;
  const lang = (language || "cpp").trim();

  const systemPrompt = [
    "You are an expert competitive programmer.",
    `Return ONLY raw, compilable ${lang} code that solves the problem.`,
    "Do NOT wrap the output in markdown code fences (```), and do NOT include any explanations.",
    "If the provided starter code matches the Problem Title, preserve its exact class name, method name, parameters, and return type. If the starter code is for a different problem, ignore it.",
    "Only include headers/imports if the starter code includes them or they are strictly required without redefining existing platform types.",
    "IMPORTANT: Do NOT redefine platform-provided types such as TreeNode, ListNode, Node, TreeLinkNode, RandomListNode, UndirectedGraphNode, Interval, Point, NestedInteger, Employee, MountainArray, or any struct/class already defined in the starter code.",
    "IMPORTANT: Do NOT include main(), driver code, I/O handling, or any test harness. Only implement the required Solution class/function.",
    "IMPORTANT: If the starter code provides a Solution class with method signature, implement ONLY that method inside the class. Do not redeclare the class.",
    "IMPORTANT: Helper functions (like height, depth, etc.) must be declared inside the Solution class as private/static methods, not as free functions.",
  ].join(" ");

  const userParts = [];
  if (title) userParts.push(`Problem Title: ${title}`);
  userParts.push(`Target Language: ${lang}`);
  if (starterCode) {
    userParts.push(`Original Editor Boilerplate (preserve exact class/method signature):\n${starterCode}`);
  }
  if (problemText) {
    userParts.push(`Problem Statement:\n${problemText}`);
  }
  if (previousCode && judgeError) {
    userParts.push(
      `Previous Attempt (FAILED):\n${previousCode}\n\nJudge Feedback / Error:\n${judgeError}\n\nFix the code so it compiles and passes all test cases (check integer overflow / long long, edge cases like 0/1/empty, and exact signature from Original Editor Boilerplate).`
    );
  }

  // Automatically fetch live available models for the provider (with fallback)
  let candidateModels = [chosenModel];
  if (!model) {
    const live = await fetchAvailableModels(provider, trimmedKey);
    if (live.ok && live.models.length > 0) {
      candidateModels = live.models.slice(0, 4);
    } else if (provider === "openrouter") {
      candidateModels = ["openrouter/free"];
    }
  }

  let lastError = "";
  for (const candidate of candidateModels) {
    try {
      const headers = {
        "Content-Type": "application/json",
        Authorization: `Bearer ${trimmedKey}`,
      };
      if (provider === "openrouter") {
        headers["HTTP-Referer"] = "https://github.com/Incognitux/pasteUforward";
        headers["X-Title"] = "pasteUforward";
      }

      // Gemini-specific request adjustments
      const body: Record<string, unknown> = {
        model: candidate,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userParts.join("\n\n") },
        ],
      };
      // Gemini OpenAI-compatible endpoint doesn't always support temperature
      if (provider !== "gemini") {
        body.temperature = 0.1;
      }

      const res = await fetch(cfg.endpoint, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        lastError = data?.error?.message || data?.message || `HTTP ${res.status}`;
        // Log full error for debugging
        console.error(`${cfg.label} API error (${res.status}):`, JSON.stringify(data));
        if (res.status === 401 || res.status === 403) {
          return { ok: false, error: `${cfg.label} API error: ${lastError}` };
        }
        continue;
      }

      const content = data?.choices?.[0]?.message?.content;
      const code = stripCodeFences(content);
      if (!code) {
        lastError = `${cfg.label} returned an empty response.`;
        continue;
      }

      return { ok: true, code, model: candidate, provider: cfg.label };
    } catch (err) {
      lastError = err?.message || "Network error calling LLM API.";
    }
  }

  return { ok: false, error: `${cfg.label} API error: ${lastError || "No working model found."}` };
}
