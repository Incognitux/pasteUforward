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

// Gemini's OpenAI-compatible endpoint can wrap errors in an array:
// `[{"error":{"code":400,"message":"...","status":"..."}}]`.
function extractError(data) {
  const payload = Array.isArray(data) ? data[0] : data;
  const err = payload?.error || payload;
  return {
    message: typeof err?.message === "string" ? err.message : "",
    status: typeof err?.status === "string" ? err.status : "",
    code: err?.code,
  };
}

// Gemini's model list returns IDs like "models/gemini-2.5-flash", but the
// OpenAI-compatible chat endpoint expects the bare ID ("gemini-2.5-flash").
export function normalizeModelId(provider, id) {
  let model = (id || "").trim();
  if (provider === "gemini") {
    model = model.replace(/^models\//i, "");
  }
  return model;
}

// Gemini 3+ models think at "high" effort by default, which can make a simple
// code-generation request take over a minute. Use the lowest supported effort
// for fast coding responses. gemini-3-flash-preview also accepts "minimal".
function geminiReasoningEffort(model) {
  const s = (model || "").toLowerCase();
  if (!/^gemini-(?:3|4)(?:[.\-]|$)/.test(s)) return "";
  if (s === "gemini-3-flash-preview") return "minimal";
  return "low";
}

// The Gemini model catalog contains paid-only models, and the API does not say
// which ones a given key can use. We rank likely free-tier models first
// (Flash family, newest generation, stable over preview) and fall back to the
// next candidate when one is rejected or out of quota.
function geminiModelScore(id) {
  const s = (id || "").toLowerCase();
  let score = 50;
  if (/flash/.test(s)) score = 100;
  else if (/pro/.test(s)) score = 80;
  else if (/gemma/.test(s)) score = 40;

  const version = s.match(/gemini-(\d+(?:\.\d+)?)/);
  if (version) score += parseFloat(version[1]) * 5;

  if (/flash-lite/.test(s)) score -= 10;
  if (/preview|experimental/.test(s)) score -= 6;
  if (/thinking/.test(s)) score -= 4;
  if (/-\d{2}-\d{2}$/.test(s)) score -= 3;
  return score;
}

const AUTO_MODEL_CACHE_KEY = "puf_auto_model_cache";
const AUTO_MODEL_CACHE_TTL_MS = 6 * 60 * 60 * 1000;

function storageLocal() {
  const ext = globalThis.browser ?? globalThis.chrome;
  return ext?.storage?.local ?? null;
}

async function readAutoModelCache() {
  const area = storageLocal();
  if (!area) return {};
  try {
    const data = await area.get(AUTO_MODEL_CACHE_KEY);
    return data?.[AUTO_MODEL_CACHE_KEY] || {};
  } catch {
    return {};
  }
}

async function getCachedAutoModel(provider) {
  const entry = (await readAutoModelCache())[provider];
  if (!entry?.model) return "";
  if (Date.now() - Number(entry.ts || 0) > AUTO_MODEL_CACHE_TTL_MS) return "";
  return entry.model;
}

async function setCachedAutoModel(provider, model) {
  const area = storageLocal();
  if (!area) return;
  try {
    const cache = await readAutoModelCache();
    cache[provider] = { model, ts: Date.now() };
    await area.set({ [AUTO_MODEL_CACHE_KEY]: cache });
  } catch {
    // Ignore storage errors
  }
}

async function clearCachedAutoModel(provider) {
  const area = storageLocal();
  if (!area) return;
  try {
    const cache = await readAutoModelCache();
    if (cache[provider]) {
      delete cache[provider];
      await area.set({ [AUTO_MODEL_CACHE_KEY]: cache });
    }
  } catch {
    // Ignore storage errors
  }
}

export async function fetchAvailableModels(provider, apiKey, signal) {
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
      if (provider === "gemini") {
        headers["x-goog-api-key"] = trimmedKey;
      }
    }

    const res = await fetch(cfg.modelsEndpoint, { headers, signal });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = extractError(data);
      return { ok: false, models: [], error: err.message || `HTTP ${res.status}` };
    }

    const rawItems = Array.isArray(data?.data)
      ? data.data
      : Array.isArray(data)
        ? data
        : [];
    let items = rawItems
      .map((m) => (typeof m === "string" ? { id: m } : m))
      .filter(Boolean);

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
        const nonChat =
          /(whisper|tts|embedding|moderation|guard|dall-e|imagen|audio|veo|image)/;
        // Gemini's catalog also includes models the chat endpoint rejects with 400.
        return !nonChat.test(id);
      });
    }

    const ids = items
      .map((m) => normalizeModelId(provider, m.id))
      .filter(Boolean)
      .sort((a, b) => {
        if (provider === "gemini") {
          return geminiModelScore(b) - geminiModelScore(a) || a.localeCompare(b);
        }
        const score = (s) =>
          /coder|qwen|deepseek|nemotron|llama-3\.3|openrouter\/free/i.test(s)
            ? 0
            : 1;
        return score(a) - score(b) || a.localeCompare(b);
      });

    if (provider === "openrouter" && !ids.includes("openrouter/free")) {
      ids.unshift("openrouter/free");
    }

    return { ok: true, models: Array.from(new Set(ids)) };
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
  site,
  starterCode,
  problemText,
  previousCode,
  judgeError,
  signal,
}) {
  const cfg = PROVIDERS[provider] || PROVIDERS.cerebras;
  const trimmedKey = (apiKey || "").replace(/^Bearer\s+/i, "").trim();
  if (!trimmedKey) {
    return { ok: false, error: "Enter your API key in Settings first." };
  }

  const chosenModel = normalizeModelId(provider, model) || cfg.defaultModel;
  const lang = (language || "cpp").trim();
  const langKey = lang.toLowerCase();
  const langLabels = {
    c: "C (ISO C, compiled with gcc — NOT C++)",
    cpp: "C++",
    "c++": "C++",
    java: "Java",
    python: "Python 3",
    javascript: "JavaScript",
    typescript: "TypeScript",
    csharp: "C#",
    "c#": "C#",
    go: "Go",
    rust: "Rust",
  };
  const langLabel = langLabels[langKey] || lang;

  const systemPrompt = [
    "You are an expert competitive programmer.",
    `Return ONLY raw, compilable ${langLabel} code that solves the problem.`,
    "Do NOT wrap the output in markdown code fences (```), and do NOT include any explanations.",
  ];

  if (langKey === "c") {
    systemPrompt.push(
      "STRICT C RULES: Write pure C only, never C++. Use C standard headers such as <stdio.h>, <stdlib.h>, <string.h>, <math.h>, and scanf/printf plus malloc/free as needed.",
      "Do NOT use any C++ headers or features: no <iostream>, <vector>, <string>, <algorithm>, <bits/stdc++.h>, no using namespace std, no std::, no cout/cin, no new/delete, no classes/templates/references, no bool without <stdbool.h>.",
      "Use a C entry point: int main(void) or int main(int argc, char *argv[])."
    );
  }

  const hasStarterCode = Boolean((starterCode || "").trim());
  if (site === "codetantra") {
    systemPrompt.push(
      "This submission targets CodeTantra, which compiles and runs the entire file directly with no hidden class/method test harness.",
      "You MUST return a complete standalone program containing all required headers/imports AND a main() function / program entry point.",
      "Read input from stdin and print output to stdout exactly as specified in the Problem Statement.",
      "Even if the statement asks you to implement a function, implement it AND include main() that reads input, calls it, and prints the result.",
      hasStarterCode
        ? "Preserve the function/class names and types from the provided starter code, and add main() if it is missing."
        : "No starter code was provided, so write the complete program from scratch."
    );
  } else if (hasStarterCode) {
    systemPrompt.push(
      "If the provided starter code matches the Problem Title, preserve its exact class name, method name, parameters, and return type. If the starter code is for a different problem, ignore it.",
      "Only include headers/imports if the starter code includes them or they are strictly required without redefining existing platform types.",
      "IMPORTANT: Do NOT redefine platform-provided types such as TreeNode, ListNode, Node, TreeLinkNode, RandomListNode, UndirectedGraphNode, Interval, Point, NestedInteger, Employee, MountainArray, or any struct/class already defined in the starter code.",
      "IMPORTANT: Do NOT include main(), driver code, I/O handling, or any test harness. Only implement the required Solution class/function.",
      "IMPORTANT: If the starter code provides a Solution class with method signature, implement ONLY that method inside the class. Do not redeclare the class.",
      "IMPORTANT: Helper functions (like height, depth, etc.) must be declared inside the Solution class as private/static methods, not as free functions."
    );
  } else {
    systemPrompt.push(
      "No starter code was provided and the editor is empty, so return a complete, standalone compilable program.",
      "Include all required headers/imports and the entry point (main function) when the language requires one, read input from stdin, and write output to stdout exactly as specified by the statement.",
      "Follow any function/class name or signature specified in the Problem Statement."
    );
  }

  const userParts = [];
  if (title) userParts.push(`Problem Title: ${title}`);
  userParts.push(`Target Language: ${langLabel}`);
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

  const abortedResult = () => ({ ok: false, aborted: true, error: "Stopped" });

  // One timeout + parent abort signal per network attempt.
  const makeAttempt = (timeoutMs) => {
    const controller = new AbortController();
    let timedOut = false;
    const timeoutId = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
    const onParentAbort = () => controller.abort();
    if (signal) {
      if (signal.aborted) controller.abort();
      else signal.addEventListener("abort", onParentAbort, { once: true });
    }
    return {
      signal: controller.signal,
      didTimeout: () => timedOut,
      cleanup: () => {
        clearTimeout(timeoutId);
        signal?.removeEventListener("abort", onParentAbort);
      },
    };
  };

  if (signal?.aborted) return abortedResult();

  // Auto mode: remember the last model that actually worked for this key, then
  // walk the ranked list until one is accepted. Explicitly selected models are
  // used as-is.
  const autoSelect = !model;
  let candidateModels;
  let cachedModel = "";

  if (!autoSelect) {
    candidateModels = [chosenModel];
  } else {
    cachedModel = normalizeModelId(provider, await getCachedAutoModel(provider));
    candidateModels = [];
    const push = (value) => {
      const id = normalizeModelId(provider, value);
      if (id && !candidateModels.includes(id)) candidateModels.push(id);
    };

    if (cachedModel) push(cachedModel);

    const modelFetch = makeAttempt(30000);
    let live = { ok: false, models: [] };
    try {
      live = await fetchAvailableModels(provider, trimmedKey, modelFetch.signal);
    } finally {
      modelFetch.cleanup();
    }
    if (signal?.aborted) return abortedResult();
    if (live.ok) {
      for (const m of live.models) push(m);
    }
    if (provider === "openrouter") push("openrouter/free");

    // Cap how many models we try so a bad key cannot stall the loop.
    const maxTries = provider === "gemini" ? 8 : 5;
    candidateModels = candidateModels.slice(0, maxTries);
    if (!candidateModels.includes(cfg.defaultModel)) {
      candidateModels.push(cfg.defaultModel);
    }
  }

  let lastError = "";
  for (const candidate of candidateModels) {
    if (signal?.aborted) return abortedResult();
    const attempt = makeAttempt(60000);
    try {
      const headers = {
        "Content-Type": "application/json",
        Authorization: `Bearer ${trimmedKey}`,
      };
      if (provider === "gemini") {
        headers["x-goog-api-key"] = trimmedKey;
      }
      if (provider === "openrouter") {
        headers["HTTP-Referer"] = "https://github.com/Incognitux/pasteUforward";
        headers["X-Title"] = "pasteUforward";
      }

      // Gemini's OpenAI-compatible endpoint can reject an explicit temperature.
      const body = {
        model: candidate,
        messages: [
          { role: "system", content: systemPrompt.join(" ") },
          { role: "user", content: userParts.join("\n\n") },
        ],
      };
      if (provider === "gemini") {
        const effort = geminiReasoningEffort(candidate);
        if (effort) body.reasoning_effort = effort;
      } else {
        body.temperature = 0.1;
      }

      const res = await fetch(cfg.endpoint, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
        signal: attempt.signal,
      });

      const data = await res.json().catch(() => ({}));
      if (signal?.aborted) return abortedResult();
      if (!res.ok) {
        const errInfo = extractError(data);
        lastError = errInfo.message
          ? `HTTP ${res.status}: ${errInfo.message}`
          : `HTTP ${res.status}`;
        console.error(`${cfg.label} API error (${res.status}):`, JSON.stringify(data));
        const authFailure =
          res.status === 401 ||
          errInfo.status === "UNAUTHENTICATED" ||
          /(invalid|expired|not valid) api[\s_-]?key|please pass a valid api[\s_-]?key|unauthenticated/i.test(
            errInfo.message
          );
        if (authFailure) {
          return { ok: false, error: `${cfg.label} API error: ${lastError}` };
        }
        // The cached model stopped working (quota, removed, paid-only, ...).
        if (autoSelect && cachedModel && candidate === cachedModel) {
          await clearCachedAutoModel(provider);
          cachedModel = "";
        }
        continue;
      }

      const payload = Array.isArray(data) ? data[0] : data;
      const content = payload?.choices?.[0]?.message?.content;
      const code = stripCodeFences(content);
      if (!code) {
        lastError = `${cfg.label} returned an empty response.`;
        continue;
      }

      if (autoSelect) {
        await setCachedAutoModel(provider, candidate);
      }
      return { ok: true, code, model: candidate, provider: cfg.label };
    } catch (err) {
      if (signal?.aborted) return abortedResult();
      if (attempt.didTimeout()) {
        lastError = `${cfg.label} request timed out after 60s.`;
        continue;
      }
      lastError = err?.message || "Network error calling LLM API.";
    } finally {
      attempt.cleanup();
    }
  }

  return { ok: false, error: `${cfg.label} API error: ${lastError || "No working model found."}` };
}
