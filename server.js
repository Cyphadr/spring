"use strict";

const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { URL } = require("node:url");

const ROOT = __dirname;
loadDotEnv(path.join(ROOT, ".env"));

const HOST = process.env.HOST || "0.0.0.0";
const PORT = Number(process.env.PORT || 3000);

const AI_BASE_URL = process.env.AI_BASE_URL || process.env.DEEPSEEK_BASE_URL || "https://api.deepseek.com";
const AI_API_KEY = process.env.DEEPSEEK_API_KEY || process.env.AI_API_KEY || process.env.OPENAI_API_KEY || "";
const AI_MODEL = process.env.DEEPSEEK_MODEL || process.env.AI_MODEL || "deepseek-chat";
const AI_ENDPOINT = `${AI_BASE_URL.replace(/\/+$/, "")}/chat/completions`;
const HORIZONTAL_WORD_COUNT = 4;

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/markdown; charset=utf-8"
};

const server = http.createServer(async (req, res) => {
  try {
    const method = req.method || "GET";
    const reqUrl = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
    const pathname = reqUrl.pathname;

    if (method === "GET" && pathname === "/api/ai/health") {
      sendJson(res, 200, {
        provider: "deepseek",
        model: AI_MODEL,
        endpoint: AI_ENDPOINT,
        configured: Boolean(AI_API_KEY)
      });
      return;
    }

    if (method === "POST" && pathname === "/api/couplets/generate") {
      await handleGenerateCouplet(req, res);
      return;
    }

    if (method === "GET" || method === "HEAD") {
      await serveStatic(pathname, method === "HEAD", res);
      return;
    }

    sendJson(res, 405, { error: "method_not_allowed" });
  } catch (error) {
    console.error("server_error", error);
    sendJson(res, 500, { error: "internal_error" });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Server running at http://${HOST}:${PORT}`);
  console.log(`AI endpoint: ${AI_ENDPOINT}`);
  console.log(`AI model: ${AI_MODEL}`);
});

async function handleGenerateCouplet(req, res) {
  if (!AI_API_KEY) {
    sendJson(res, 501, {
      error: "missing_ai_api_key",
      message: "请先配置 DEEPSEEK_API_KEY（或 AI_API_KEY）环境变量。"
    });
    return;
  }

  let body = {};
  try {
    body = await readJsonBody(req, 256 * 1024);
  } catch (error) {
    if (String(error.message).includes("payload_too_large")) {
      sendJson(res, 413, { error: "payload_too_large" });
      return;
    }
    sendJson(res, 400, { error: "invalid_json_body" });
    return;
  }

  const contentPrompt = String(body.content_prompt || "").trim();
  const stylePrompt = String(body.style_prompt || "").trim();
  const wordCount = Number(body.word_count || 0);
  const isRegenerate = Boolean(body.regenerate);
  const locked = body.locked_parts && typeof body.locked_parts === "object" ? body.locked_parts : {};
  const lockedUpper = String(locked.upper || "").trim();
  const lockedLower = String(locked.lower || "").trim();
  const lockedHorizontal = String(locked.horizontal || "").trim();
  const avoid = body.avoid_couplet && typeof body.avoid_couplet === "object" ? body.avoid_couplet : {};
  const avoidUpperRaw = sanitizeLine(avoid.upper);
  const avoidLowerRaw = sanitizeLine(avoid.lower);
  const avoidHorizontalRaw = sanitizeHorizontal(avoid.horizontal);
  const avoidUpper = countChars(avoidUpperRaw) === wordCount ? avoidUpperRaw : "";
  const avoidLower = countChars(avoidLowerRaw) === wordCount ? avoidLowerRaw : "";
  const avoidHorizontal = countChars(avoidHorizontalRaw) === HORIZONTAL_WORD_COUNT ? avoidHorizontalRaw : "";
  const previous = body.previous_couplet && typeof body.previous_couplet === "object" ? body.previous_couplet : {};
  const previousUpperRaw = sanitizeLine(previous.upper);
  const previousLowerRaw = sanitizeLine(previous.lower);
  const previousHorizontalRaw = sanitizeHorizontal(previous.horizontal);
  const previousUpper = countChars(previousUpperRaw) === wordCount ? previousUpperRaw : "";
  const previousLower = countChars(previousLowerRaw) === wordCount ? previousLowerRaw : "";
  const previousHorizontal = countChars(previousHorizontalRaw) === HORIZONTAL_WORD_COUNT ? previousHorizontalRaw : "";
  const requestSeed = String(body.request_seed || body.regen_seed || "").trim();

  if (!contentPrompt) {
    sendJson(res, 400, { error: "invalid_content_prompt" });
    return;
  }
  if (!Number.isInteger(wordCount) || wordCount < 4 || wordCount > 8) {
    sendJson(res, 400, { error: "invalid_word_count" });
    return;
  }
  if (lockedUpper && countChars(lockedUpper) !== wordCount) {
    sendJson(res, 400, { error: "locked_upper_word_count_mismatch" });
    return;
  }
  if (lockedLower && countChars(lockedLower) !== wordCount) {
    sendJson(res, 400, { error: "locked_lower_word_count_mismatch" });
    return;
  }
  if (lockedHorizontal && countChars(lockedHorizontal) !== HORIZONTAL_WORD_COUNT) {
    sendJson(res, 400, { error: "locked_horizontal_word_count_mismatch" });
    return;
  }

  const styleTag = resolveStyleTag(stylePrompt);
  const systemPrompt = [
    "你是中文春联创作助手。",
    "目标：生成上联、下联、横批，并给出简短生成理由。",
    "硬性要求：",
    `1) 上联必须恰好 ${wordCount} 个汉字。`,
    `2) 下联必须恰好 ${wordCount} 个汉字。`,
    `3) 横批必须恰好 ${HORIZONTAL_WORD_COUNT} 个汉字。`,
    "4) 上下联需保持基本对仗工整，结构对应且同位置重复字不要过多。",
    "5) 只输出 JSON 对象，字段为 upper/lower/horizontal/reason。",
    isRegenerate ? "6) 若为重新生成，未锁定部分需要与上一版形成明显差异，避免只替换个别字。" : "",
    (previousUpper || avoidUpper) ? "7) 若给出近期文案，请避免生成完全一致结果。" : ""
  ].filter(Boolean).join("\n");

  const userPrompt = [
    `任务模式：${isRegenerate ? "重新生成" : "首次生成"}`,
    `随机变化编号：${requestSeed || String(Date.now())}`,
    `内容提示词：${contentPrompt}`,
    `风格提示词：${stylePrompt || "（未填写）"}`,
    `风格标签：${styleTag}`,
    lockedUpper ? `保留上联（不可改）：${lockedUpper}` : "上联：需要新生成",
    lockedLower ? `保留下联（不可改）：${lockedLower}` : "下联：需要新生成",
    lockedHorizontal ? `保留横批（不可改）：${lockedHorizontal}` : "横批：需要新生成",
    avoidUpper ? `近期上联（避免重复）：${avoidUpper}` : "",
    avoidLower ? `近期下联（避免重复）：${avoidLower}` : "",
    avoidHorizontal ? `近期横批（避免重复）：${avoidHorizontal}` : "",
    previousUpper ? `上一版上联（尽量避免重复）：${previousUpper}` : "",
    previousLower ? `上一版下联（尽量避免重复）：${previousLower}` : "",
    previousHorizontal ? `上一版横批（尽量避免重复）：${previousHorizontal}` : "",
    isRegenerate ? "请优先改变意象、用词和句势，让未锁定部分与上一版有显著差异。" : "",
    "请只输出 JSON，不要输出其他解释文本。"
  ].filter(Boolean).join("\n");

  const temperature = isRegenerate ? 1.15 : 0.98;

  const upstreamResponse = await fetch(AI_ENDPOINT, {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${AI_API_KEY}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      model: AI_MODEL,
      temperature: temperature,
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt }
      ]
    })
  });

  if (!upstreamResponse.ok) {
    const errBody = await upstreamResponse.text();
    console.error("ai_request_failed", upstreamResponse.status, errBody);
    sendJson(res, 502, {
      error: "ai_request_failed",
      status: upstreamResponse.status,
      message: "AI 服务请求失败，请稍后重试。"
    });
    return;
  }

  const data = await upstreamResponse.json();
  const rawContent = data && data.choices && data.choices[0] && data.choices[0].message
    ? data.choices[0].message.content
    : "";

  const parsed = safeParseJsonObject(rawContent);
  if (!parsed) {
    console.error("invalid_ai_payload", rawContent);
    sendJson(res, 502, {
      error: "invalid_ai_payload",
      message: "AI 返回内容无法解析，请重试。"
    });
    return;
  }

  const out = {
    upper: lockedUpper || sanitizeLine(parsed.upper),
    lower: lockedLower || sanitizeLine(parsed.lower),
    horizontal: lockedHorizontal || sanitizeHorizontal(parsed.horizontal),
    reason: sanitizeReason(parsed.reason)
  };

  if (!out.upper || !out.lower || !out.horizontal) {
    sendJson(res, 502, {
      error: "empty_generation",
      message: "AI 返回为空，请重试。"
    });
    return;
  }
  if (countChars(out.upper) !== wordCount || countChars(out.lower) !== wordCount) {
    sendJson(res, 502, {
      error: "invalid_generation_word_count",
      message: "AI 返回字数不符合要求，请重试。"
    });
    return;
  }
  if (countChars(out.horizontal) !== HORIZONTAL_WORD_COUNT) {
    sendJson(res, 502, {
      error: "invalid_horizontal_word_count",
      message: "AI 返回横批字数不符合 4 字要求，请重试。"
    });
    return;
  }
  const balanceCheck = checkCoupletBalance(out.upper, out.lower, wordCount);
  if (!balanceCheck.ok) {
    sendJson(res, 409, {
      error: "couplet_balance_not_good",
      message: "AI 结果对仗工整度不足，请重试。",
      reason: balanceCheck.reason
    });
    return;
  }
  const shouldAvoidDuplicate = Boolean(avoidUpper && avoidLower && avoidHorizontal);
  const hasPreviousFullCouplet = Boolean(previousUpper && previousLower && previousHorizontal);
  const allPartsLocked = Boolean(lockedUpper && lockedLower && lockedHorizontal);
  const duplicatedAgainstPrevious = hasPreviousFullCouplet && !allPartsLocked && isSameCouplet(
    { upper: previousUpper, lower: previousLower, horizontal: previousHorizontal },
    out
  );
  const duplicatedAgainstAvoid = shouldAvoidDuplicate && !allPartsLocked && isSameCouplet(
    { upper: avoidUpper, lower: avoidLower, horizontal: avoidHorizontal },
    out
  );
  if (duplicatedAgainstPrevious || duplicatedAgainstAvoid) {
    sendJson(res, 409, {
      error: "generation_duplicated_recent",
      message: "本次结果与最近一次生成重复，请重试。"
    });
    return;
  }
  if (isRegenerate) {
    const similarParts = detectSimilarPartsOnRegenerate({
      previousUpper: previousUpper,
      previousLower: previousLower,
      previousHorizontal: previousHorizontal,
      nextUpper: out.upper,
      nextLower: out.lower,
      nextHorizontal: out.horizontal,
      lockedUpper: lockedUpper,
      lockedLower: lockedLower,
      lockedHorizontal: lockedHorizontal,
      wordCount: wordCount
    });
    if (similarParts.length) {
      sendJson(res, 409, {
        error: "regenerate_too_similar",
        message: "重生成结果与上一版差异不足，请再次重试。",
        similar_parts: similarParts
      });
      return;
    }
  }

  sendJson(res, 200, out);
}

function safeParseJsonObject(content) {
  const text = String(content || "").trim();
  if (!text) return null;

  const direct = tryParseJson(text);
  if (direct) return direct;

  const noFence = text
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/```$/i, "")
    .trim();
  const fromNoFence = tryParseJson(noFence);
  if (fromNoFence) return fromNoFence;

  const firstBrace = noFence.indexOf("{");
  const lastBrace = noFence.lastIndexOf("}");
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    return tryParseJson(noFence.slice(firstBrace, lastBrace + 1));
  }
  return null;
}

function tryParseJson(raw) {
  try {
    const obj = JSON.parse(raw);
    if (!obj || typeof obj !== "object") return null;
    return obj;
  } catch (error) {
    return null;
  }
}

function resolveStyleTag(stylePrompt) {
  const text = String(stylePrompt || "");
  const funnyKeywords = ["搞笑", "幽默", "沙雕", "脑洞", "整活", "玩梗"];
  if (funnyKeywords.some((word) => text.includes(word))) return "funny";
  const trendyKeywords = ["新潮", "潮流", "网感", "赛博", "年轻", "酷", "流行"];
  if (trendyKeywords.some((word) => text.includes(word))) return "trendy";
  return "traditional";
}

function sanitizeLine(text) {
  return String(text || "")
    .replace(/\s+/g, "")
    .replace(/[，。！？,.!?:：；"'`-]/g, "")
    .trim();
}

function sanitizeHorizontal(text) {
  const cleaned = sanitizeLine(text);
  const chars = [...cleaned];
  if (chars.length < HORIZONTAL_WORD_COUNT) return "";
  return chars.slice(0, HORIZONTAL_WORD_COUNT).join("");
}

function sanitizeReason(text) {
  return String(text || "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 400);
}

function checkCoupletBalance(upper, lower, wordCount) {
  const u = String(upper || "");
  const l = String(lower || "");
  if (!u || !l) return { ok: false, reason: "empty" };
  if (countChars(u) !== wordCount || countChars(l) !== wordCount) return { ok: false, reason: "length_mismatch" };
  if (u === l) return { ok: false, reason: "same_line" };

  const samePos = countSamePositionChars(u, l);
  const maxSamePos = Math.max(1, Math.floor(wordCount / 3));
  if (samePos > maxSamePos) return { ok: false, reason: "too_many_same_position_chars" };

  const uChars = [...u];
  const lChars = [...l];
  let edgeSame = 0;
  if (uChars[0] === lChars[0]) edgeSame += 1;
  if (uChars[uChars.length - 1] === lChars[lChars.length - 1]) edgeSame += 1;
  if (edgeSame >= 2) return { ok: false, reason: "edge_chars_same" };

  return { ok: true };
}

function countSamePositionChars(a, b) {
  const aChars = [...String(a || "")];
  const bChars = [...String(b || "")];
  const maxLen = Math.min(aChars.length, bChars.length);
  let same = 0;
  for (let i = 0; i < maxLen; i += 1) {
    if (aChars[i] === bChars[i]) same += 1;
  }
  return same;
}

function isSameCouplet(a, b) {
  if (!a || !b) return false;
  return sanitizeLine(a.upper) === sanitizeLine(b.upper) &&
    sanitizeLine(a.lower) === sanitizeLine(b.lower) &&
    sanitizeHorizontal(a.horizontal) === sanitizeHorizontal(b.horizontal);
}

function detectSimilarPartsOnRegenerate(opts) {
  const similarParts = [];
  const minCoupletDiff = Math.max(2, Math.ceil(Number(opts.wordCount || 0) * 0.5));

  if (!opts.lockedUpper && opts.previousUpper && opts.nextUpper) {
    if (countChangedChars(opts.previousUpper, opts.nextUpper) < minCoupletDiff) {
      similarParts.push("upper");
    }
  }
  if (!opts.lockedLower && opts.previousLower && opts.nextLower) {
    if (countChangedChars(opts.previousLower, opts.nextLower) < minCoupletDiff) {
      similarParts.push("lower");
    }
  }
  if (!opts.lockedHorizontal && opts.previousHorizontal && opts.nextHorizontal) {
    if (countChangedChars(opts.previousHorizontal, opts.nextHorizontal) < 2) {
      similarParts.push("horizontal");
    }
  }

  return similarParts;
}

function countChangedChars(a, b) {
  const aChars = [...String(a || "")];
  const bChars = [...String(b || "")];
  const maxLen = Math.max(aChars.length, bChars.length);
  let diff = 0;
  for (let i = 0; i < maxLen; i += 1) {
    if ((aChars[i] || "") !== (bChars[i] || "")) diff += 1;
  }
  return diff;
}

function countChars(text) {
  return [...String(text || "")].length;
}

async function serveStatic(pathname, isHead, res) {
  let safePath = pathname;
  if (safePath === "/") safePath = "/index.html";
  safePath = decodeURIComponent(safePath);

  const filePath = path.resolve(ROOT, `.${safePath}`);
  if (!filePath.startsWith(ROOT)) {
    sendText(res, 403, "forbidden");
    return;
  }

  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    sendText(res, 404, "not_found");
    return;
  }

  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME[ext] || "application/octet-stream";
  const stream = fs.createReadStream(filePath);
  res.writeHead(200, { "Content-Type": contentType });
  if (isHead) {
    res.end();
    stream.destroy();
    return;
  }
  stream.pipe(res);
}

function readJsonBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];

    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error("payload_too_large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8").trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch (error) {
        reject(new Error("invalid_json_body"));
      }
    });

    req.on("error", (error) => reject(error));
  });
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(body);
}

function sendText(res, status, text) {
  res.writeHead(status, { "Content-Type": "text/plain; charset=utf-8" });
  res.end(text);
}

function loadDotEnv(envPath) {
  if (!fs.existsSync(envPath)) return;
  const lines = fs.readFileSync(envPath, "utf8").split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const idx = trimmed.indexOf("=");
    if (idx <= 0) continue;
    const key = trimmed.slice(0, idx).trim();
    const value = trimmed.slice(idx + 1).trim();
    if (!process.env[key]) process.env[key] = value;
  }
}
