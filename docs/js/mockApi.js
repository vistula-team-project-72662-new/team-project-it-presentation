
const DB_KEY = "api_assistant_mock_db"; // sessionStorage, mock data only
const MAX_INPUT_CHARS = 20000;
const MOCK_MODEL = "mock-local-rules";

/* ---------------- helpers ---------------- */

function loadDb() {
  try {
    const raw = sessionStorage.getItem(DB_KEY);
    const db = raw ? JSON.parse(raw) : null;
    if (db && typeof db.sessions === "object") return db;
  } catch { /* ignore */ }
  return { sessions: {} };
}

function saveDb(db) {
  try {
    sessionStorage.setItem(DB_KEY, JSON.stringify(db));
  } catch { /* storage full or disabled, keep going in memory */ }
}

function uuid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

function randomToken() {
  const b = crypto.getRandomValues(new Uint8Array(32));
  return "mock_" + [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
}

function wait(ms, signal) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(t);
        reject(new DOMException("Aborted", "AbortError"));
      },
      { once: true },
    );
  });
}

const ok = (data, status = 200) => ({ status, data });
const fail = (status, code, message) => ({ status, data: { error: { code, message } } });

const FORCED_ERRORS = {
  400: ["BAD_REQUEST", "Mock: bad request."],
  401: ["INVALID_SESSION", "Guest session is invalid or expired."],
  429: ["RATE_LIMIT_EXCEEDED", "Mock: too many analyses. Please wait a minute."],
  500: ["INTERNAL_ERROR", "Mock: internal server error."],
  502: ["LLM_INVALID_RESPONSE", "Mock: the AI model returned an invalid response."],
  503: ["SERVICE_UNAVAILABLE", "Mock: the AI service is temporarily unavailable."],
};

function truncate(s, n) {
  s = String(s);
  return s.length > n ? s.slice(0, n - 1) + "…" : s;
}

function typeOf(v) {
  if (v === null) return "null";
  if (Array.isArray(v)) return "array";
  return typeof v; // object | string | number | boolean
}

function jsonErrorPosition(text, err) {
  const m = /position (\d+)/i.exec(err.message);
  if (m) {
    const pos = Number(m[1]);
    const before = text.slice(0, pos);
    const line = before.split("\n").length;
    const col = pos - before.lastIndexOf("\n");
    return ` (line ${line}, column ${col})`;
  }
  const lc = /line (\d+) column (\d+)/i.exec(err.message);
  return lc ? ` (line ${lc[1]}, column ${lc[2]})` : "";
}

const SENSITIVE_KEY = /pass(word)?|secret|token|api[_-]?key|authorization|cookie|private[_-]?key|credential/i;

function inspectJson(value) {
  const stats = {
    keys: 0, maxDepth: 0, arrays: 0, objects: 0,
    nullPaths: [], emptyArrays: [], sensitive: [], mixedArrays: [], emptyStrings: [],
  };
  const walk = (v, path, depth) => {
    stats.maxDepth = Math.max(stats.maxDepth, depth);
    const t = typeOf(v);
    if (t === "null") stats.nullPaths.push(path || "$");
    if (t === "string" && v === "") stats.emptyStrings.push(path || "$");
    if (t === "array") {
      stats.arrays++;
      if (v.length === 0) stats.emptyArrays.push(path || "$");
      const types = new Set(v.map(typeOf));
      if (types.size > 1) stats.mixedArrays.push(path || "$");
      v.forEach((item, i) => walk(item, `${path}[${i}]`, depth + 1));
    } else if (t === "object") {
      stats.objects++;
      for (const [k, child] of Object.entries(v)) {
        stats.keys++;
        const p = path ? `${path}.${k}` : k;
        if (SENSITIVE_KEY.test(k)) stats.sensitive.push(p);
        walk(child, p, depth + 1);
      }
    }
  };
  walk(value, "", 0);
  return stats;
}

function listPaths(paths, n = 5) {
  const shown = paths.slice(0, n).join(", ");
  return paths.length > n ? `${shown} and ${paths.length - n} more` : shown;
}

function analyzeJson(value) {
  const root = typeOf(value);
  const s = inspectJson(value);
  const findings = [];
  const actions = [];
  const commands = [];

  let summary;
  if (root === "object") {
    const top = Object.keys(value);
    summary = `A JSON object with ${top.length} top-level field${top.length === 1 ? "" : "s"}, nested up to ${s.maxDepth} level${s.maxDepth === 1 ? "" : "s"} deep.`;
    if (top.length) {
      findings.push({
        title: "Top-level fields",
        details: top.slice(0, 10).map((k) => `${k}: ${typeOf(value[k])}`).join("\n") +
          (top.length > 10 ? `\n…and ${top.length - 10} more` : ""),
        severity: "info",
      });
    }
  } else if (root === "array") {
    const types = [...new Set(value.map(typeOf))];
    summary = `A JSON array with ${value.length} item${value.length === 1 ? "" : "s"}${types.length ? ` of type ${types.join(" / ")}` : ""}.`;
    findings.push({
      title: "Array root",
      details: "The document is a top-level array. Many APIs wrap lists in an object (e.g. { \"items\": [...] }) so that pagination metadata can be added later.",
      severity: "info",
    });
  } else {
    summary = `A JSON document whose root is a single ${root} value.`;
  }

  if (s.sensitive.length) {
    findings.push({
      title: "Possible sensitive data",
      details: `Fields that look like credentials or secrets: ${listPaths(s.sensitive)}.`,
      severity: "high",
    });
    actions.push("Remove or mask credentials before sharing or logging this payload.");
  }
  if (s.mixedArrays.length) {
    findings.push({
      title: "Arrays with mixed item types",
      details: `These arrays mix item types, which makes them harder to process: ${listPaths(s.mixedArrays)}.`,
      severity: "medium",
    });
    actions.push("Keep array items to one consistent type or schema.");
  }
  if (s.nullPaths.length) {
    findings.push({
      title: "Null values",
      details: `${s.nullPaths.length} null value${s.nullPaths.length === 1 ? "" : "s"} found: ${listPaths(s.nullPaths)}.`,
      severity: "low",
    });
    actions.push("Document which fields are nullable so clients handle missing values safely.");
    commands.push("jq '[paths(. == null)]' response.json");
  }
  if (s.emptyArrays.length) {
    findings.push({
      title: "Empty arrays",
      details: `Empty arrays at: ${listPaths(s.emptyArrays)}.`,
      severity: "info",
    });
  }
  if (s.emptyStrings.length) {
    findings.push({
      title: "Empty strings",
      details: `Empty string values at: ${listPaths(s.emptyStrings)}. Consider null if the value is missing.`,
      severity: "low",
    });
  }
  if (s.maxDepth > 4) {
    findings.push({
      title: "Deep nesting",
      details: `The structure is nested ${s.maxDepth} levels deep, which can make it harder to read and query.`,
      severity: "low",
    });
    actions.push("Consider flattening deeply nested structures.");
  }

  if (!actions.length) actions.push("No obvious problems found. Consider documenting the schema (e.g. JSON Schema or OpenAPI).");
  commands.unshift(root === "object" ? "jq 'keys' response.json" : "jq 'length' response.json");

  return {
    summary,
    detected_format: "json",
    root_type: root,
    status_code: null,
    key_findings: findings,
    possible_causes: [],
    recommended_actions: actions,
    diagnostic_commands: commands,
    caveats: "Mock analysis generated locally by simple rules, not by the AI model.",
  };
}

const STATUS = {
  200: ["OK", "The request succeeded.", ["Normal successful response."], ["No action needed; verify the body contains the expected data."]],
  201: ["Created", "The request succeeded and a new resource was created.", ["A POST or PUT created a resource."], ["Read the Location header or body for the new resource ID."]],
  204: ["No Content", "The request succeeded and there is no response body.", ["Successful DELETE or update with nothing to return."], ["Do not try to parse a body for this response."]],
  301: ["Moved Permanently", "The resource has a new permanent URL.", ["Endpoint was renamed or moved.", "HTTP to HTTPS redirect."], ["Update the client to use the URL in the Location header."]],
  302: ["Found", "The resource is temporarily at another URL.", ["Temporary redirect, often to a login page."], ["Follow the Location header; check whether you were redirected to authentication."]],
  304: ["Not Modified", "The cached version is still valid.", ["Conditional request with If-None-Match or If-Modified-Since."], ["Use the cached copy."]],
  400: ["Bad Request", "The server could not process the request because it is malformed.", ["Invalid JSON body.", "Missing or wrongly typed parameters.", "Wrong Content-Type header."], ["Validate the request body against the API documentation.", "Check the Content-Type header matches the body.", "Read the error message in the response body for the exact field."]],
  401: ["Unauthorized", "Authentication is missing or invalid.", ["Missing Authorization header.", "Expired or revoked token.", "Wrong authentication scheme (e.g. Basic instead of Bearer)."], ["Send a valid token in the Authorization header.", "Refresh or regenerate the token.", "Check the token belongs to the right environment."]],
  403: ["Forbidden", "The client is authenticated but not allowed to access this resource.", ["Insufficient permissions or scopes.", "IP or region restrictions.", "Resource belongs to another account."], ["Check the roles or scopes of the credentials.", "Confirm the resource ID belongs to your account."]],
  404: ["Not Found", "The server cannot find the requested resource.", ["Typo in the URL or wrong API version.", "Resource was deleted or never existed.", "Wrong base URL or environment."], ["Double-check the path, version prefix and resource ID.", "List resources first to confirm the ID exists."]],
  405: ["Method Not Allowed", "The HTTP method is not supported for this endpoint.", ["Using POST where GET is expected, or similar."], ["Check the Allow response header and API docs for supported methods."]],
  409: ["Conflict", "The request conflicts with the current state of the resource.", ["Duplicate unique value.", "Concurrent update / version mismatch."], ["Fetch the latest state and retry with updated data.", "Use a unique value or idempotency key."]],
  415: ["Unsupported Media Type", "The server does not accept the request body format.", ["Missing or wrong Content-Type header."], ["Send Content-Type: application/json (or the format the API expects)."]],
  422: ["Unprocessable Content", "The request is well-formed but fails validation.", ["Field values out of range.", "Required fields missing.", "Business rule violated."], ["Read the validation details in the body and fix each listed field."]],
  429: ["Too Many Requests", "The client has sent too many requests in a given time window.", ["Rate limit exceeded.", "Burst of parallel requests.", "Shared API key used by many clients."], ["Respect the Retry-After header before retrying.", "Add client-side throttling.", "Retry with exponential backoff and jitter.", "Cache responses to reduce request volume."]],
  500: ["Internal Server Error", "The server hit an unexpected error.", ["Unhandled exception in server code.", "Database or dependency failure.", "Input that triggers an edge case."], ["Retry later; if it persists, contact the API provider.", "Check whether a specific input triggers it.", "If it is your server, inspect server logs around the request time."]],
  502: ["Bad Gateway", "A gateway or proxy got an invalid response from the upstream server.", ["Upstream service crashed or restarted.", "Proxy misconfiguration.", "Upstream timeout."], ["Retry after a short delay.", "Check the status page of the upstream service.", "If you run the proxy, check upstream health and logs."]],
  503: ["Service Unavailable", "The server is temporarily unable to handle the request.", ["Maintenance or deployment in progress.", "Server overloaded.", "Cold start on free hosting tiers."], ["Retry with backoff; respect Retry-After if present.", "Check the provider's status page."]],
  504: ["Gateway Timeout", "A gateway did not get a response from upstream in time.", ["Slow upstream operation.", "Network issues between gateway and upstream."], ["Retry later.", "Reduce the work done per request (pagination, smaller payloads)."]],
};

const CLASS_INFO = {
  1: ["Informational", "The request was received and is still being processed.", "info"],
  2: ["Success", "The request was received, understood and accepted.", "info"],
  3: ["Redirection", "Further action is needed to complete the request.", "low"],
  4: ["Client error", "The request contains an error on the client side.", "medium"],
  5: ["Server error", "The server failed to fulfil a valid request.", "high"],
};

function statusDetails(code) {
  const cls = CLASS_INFO[Math.floor(code / 100)];
  const known = STATUS[code];
  if (known) {
    const [name, meaning, causes, actions] = known;
    return { name, meaning, causes, actions, cls };
  }
  return {
    name: cls[0],
    meaning: `${cls[1]} (${code} is not one of the most common codes.)`,
    causes: ["Non-standard or less common status code; check the API's documentation."],
    actions: ["Look up this code in the API's documentation.", "Inspect the response body for more detail."],
    cls,
  };
}

function statusCommands(code) {
  const cmds = ["curl -i https://api.example.com/endpoint"];
  if (code === 429 || code === 503) cmds.push("curl -sI https://api.example.com/endpoint | grep -iE 'retry-after|x-ratelimit'");
  if (code === 401 || code === 403) cmds.push('curl -i -H "Authorization: Bearer $TOKEN" https://api.example.com/endpoint');
  if (code >= 300 && code < 400) cmds.push("curl -sIL https://api.example.com/endpoint | grep -i location");
  if (code === 400 || code === 415 || code === 422) cmds.push("curl -i -X POST -H 'Content-Type: application/json' -d @body.json https://api.example.com/endpoint");
  return cmds;
}

function analyzeStatus(code, context) {
  const d = statusDetails(code);
  const findings = [
    { title: `${code} ${d.name}`, details: `${d.cls[0]} (${Math.floor(code / 100)}xx): ${d.meaning}`, severity: d.cls[2] },
  ];
  if (context) {
    findings.push({ title: "Context provided", details: truncate(context, 300), severity: "info" });
  }
  return {
    summary: `HTTP ${code} ${d.name}: ${d.meaning}`,
    detected_format: "unknown",
    root_type: "unknown",
    status_code: code,
    key_findings: findings,
    possible_causes: d.causes,
    recommended_actions: d.actions,
    diagnostic_commands: statusCommands(code),
    caveats: "Mock analysis generated locally by simple rules, not by the AI model. The real server configuration was not inspected.",
  };
}

function findErrorMessage(v) {
  if (!v || typeof v !== "object") return null;
  for (const key of ["error", "errors", "message", "detail", "error_description", "title"]) {
    if (!(key in v)) continue;
    const val = v[key];
    if (typeof val === "string" && val) return val;
    if (Array.isArray(val) && val.length) {
      const first = val[0];
      if (typeof first === "string") return first;
      const nested = findErrorMessage(first);
      if (nested) return nested;
    }
    if (val && typeof val === "object") {
      const nested = findErrorMessage(val);
      if (nested) return nested;
    }
  }
  return null;
}

function analyzeResponse(statusCode, contentType, body) {
  let parsed;
  let isJson = false;
  try {
    parsed = JSON.parse(body);
    isJson = true;
  } catch { /* not JSON */ }

  const findings = [];
  let causes = [];
  let actions = [];
  const ct = (contentType || "").toLowerCase();

  if (ct.includes("json") && !isJson) {
    findings.push({
      title: "Content-Type mismatch",
      details: "The Content-Type says JSON, but the body is not valid JSON. It may be an HTML error page from a proxy or a truncated response.",
      severity: "medium",
    });
    actions.push("Check whether a proxy or load balancer returned an HTML error page.");
  }
  if (!ct.includes("json") && ct && isJson) {
    findings.push({
      title: "Content-Type mismatch",
      details: `The body is valid JSON but the Content-Type is "${truncate(contentType, 60)}". Clients may not parse it as JSON.`,
      severity: "low",
    });
  }
  if (!isJson && /<html|<!doctype/i.test(body)) {
    findings.push({
      title: "HTML body",
      details: "The body looks like an HTML page, which often means a gateway, CDN or framework error page instead of an API response.",
      severity: "medium",
    });
  }

  const message = isJson ? findErrorMessage(parsed) : null;
  if (message) {
    findings.push({ title: "Error message in body", details: truncate(message, 300), severity: statusCode >= 500 ? "high" : "medium" });
  }

  if (statusCode && statusCode >= 200 && statusCode < 300 && isJson && parsed &&
      (parsed.success === false || parsed.ok === false || "error" in Object(parsed))) {
    findings.push({
      title: "Error reported with a success status",
      details: `The status is ${statusCode} but the body reports a failure. Clients that only check the status code will miss this error.`,
      severity: "medium",
    });
    actions.push("Return a 4xx/5xx status code when the request fails.");
  }

  let summary;
  if (statusCode) {
    const d = statusDetails(statusCode);
    summary = `${isJson ? "JSON" : "Text"} response with HTTP ${statusCode} ${d.name}${message ? `: "${truncate(message, 80)}"` : "."}`;
    causes = d.causes;
    actions = [...actions, ...d.actions];
  } else if (message) {
    summary = `${isJson ? "JSON" : "Text"} response that reports an error: "${truncate(message, 80)}".`;
    causes = ["The request was rejected or failed on the server; see the error message."];
    actions.push("Provide the HTTP status code for a more precise analysis.");
  } else {
    summary = `${isJson ? `JSON ${typeOf(parsed)}` : "Plain text"} response with no obvious error indicators.`;
    actions.push("No obvious problems detected. Provide the status code if you expected an error.");
  }

  if (isJson && typeOf(parsed) === "object") {
    findings.push({
      title: "Top-level fields",
      details: Object.keys(parsed).slice(0, 10).join(", ") || "(empty object)",
      severity: "info",
    });
  }

  return {
    summary,
    detected_format: isJson ? "json" : body.trim() ? "text" : "unknown",
    root_type: isJson ? typeOf(parsed) : "unknown",
    status_code: statusCode ?? null,
    key_findings: findings,
    possible_causes: causes,
    recommended_actions: [...new Set(actions)],
    diagnostic_commands: statusCode ? statusCommands(statusCode) : ["curl -i https://api.example.com/endpoint"],
    caveats: "Mock analysis generated locally by simple rules, not by the AI model.",
  };
}

function validStatus(v, required) {
  if (v === null || v === undefined || v === "") return !required;
  return Number.isInteger(v) && v >= 100 && v <= 599;
}

function createAnalysis(db, session, body) {
  const type = body?.type;
  const p = body?.payload || {};
  let input;
  let result;

  if (type === "json") {
    if (typeof p.content !== "string" || !p.content.trim()) return fail(422, "VALIDATION_ERROR", "payload.content is required.");
    if (p.content.length > MAX_INPUT_CHARS) return fail(422, "INPUT_TOO_LARGE", `Input exceeds ${MAX_INPUT_CHARS} characters.`);
    let value;
    try {
      value = JSON.parse(p.content);
    } catch (e) {
      return fail(422, "INVALID_JSON", `Invalid JSON${jsonErrorPosition(p.content, e)}.`);
    }
    input = p.content;
    result = analyzeJson(value);
  } else if (type === "http_status") {
    if (!validStatus(p.status_code, true)) return fail(422, "VALIDATION_ERROR", "payload.status_code must be an integer between 100 and 599.");
    if (p.context && String(p.context).length > MAX_INPUT_CHARS) return fail(422, "INPUT_TOO_LARGE", `Input exceeds ${MAX_INPUT_CHARS} characters.`);
    input = p.context ? `HTTP ${p.status_code}\n${p.context}` : `HTTP ${p.status_code}`;
    result = analyzeStatus(p.status_code, p.context || "");
  } else if (type === "api_response") {
    if (typeof p.body !== "string" || !p.body.trim()) return fail(422, "VALIDATION_ERROR", "payload.body is required.");
    if (p.body.length > MAX_INPUT_CHARS) return fail(422, "INPUT_TOO_LARGE", `Input exceeds ${MAX_INPUT_CHARS} characters.`);
    if (!validStatus(p.status_code, false)) return fail(422, "VALIDATION_ERROR", "payload.status_code must be an integer between 100 and 599.");
    input = p.body;
    result = analyzeResponse(p.status_code ?? null, p.content_type ?? "", p.body);
  } else {
    return fail(422, "VALIDATION_ERROR", "type must be one of: json, http_status, api_response.");
  }

  const record = {
    id: uuid(),
    type,
    input_data: input,
    result,
    model: MOCK_MODEL,
    created_at: new Date().toISOString(),
  };
  session.analyses.unshift(record);
  saveDb(db);
  return ok({ id: record.id, type, result, created_at: record.created_at }, 201);
}

export async function handleMockRequest(method, path, { body, token, signal }) {
  const [pathname, queryString = ""] = path.split("?");
  const query = new URLSearchParams(queryString);
  const isAnalysis = method === "POST" && pathname === "/analyses";

  // Simulated latency: "LLM" calls are slower.
  await wait(isAnalysis ? 700 + Math.random() * 900 : 120 + Math.random() * 150, signal);

  if (method === "GET" && pathname === "/health") return ok({ status: "ok" });

  const db = loadDb();

  if (method === "POST" && pathname === "/sessions") {
    const t = randomToken();
    const expires = new Date(Date.now() + 30 * 24 * 3600 * 1000).toISOString();
    db.sessions[t] = { id: uuid(), expires_at: expires, analyses: [] };
    saveDb(db);
    return ok({ token: t, expires_at: expires }, 201);
  }

  const session = token ? db.sessions[token] : null;
  if (!session || new Date(session.expires_at) < new Date()) {
    return fail(401, "INVALID_SESSION", "Guest session is invalid or expired.");
  }

  if (isAnalysis) {
    const forced = /mock:(\d{3})/.exec(JSON.stringify(body ?? ""));
    if (forced && FORCED_ERRORS[forced[1]]) {
      const [code, message] = FORCED_ERRORS[forced[1]];
      if (forced[1] === "401") {
        delete db.sessions[token];
        saveDb(db);
      }
      return fail(Number(forced[1]), code, message);
    }
    return createAnalysis(db, session, body);
  }

  if (method === "GET" && pathname === "/session") {
    return ok({ session: { id: session.id, expires_at: session.expires_at } });
  }
  if (method === "DELETE" && pathname === "/session") {
    delete db.sessions[token];
    saveDb(db);
    return ok(null, 204);
  }
  if (method === "DELETE" && pathname === "/history") {
    session.analyses = [];
    saveDb(db);
    return ok(null, 204);
  }
  if (method === "GET" && pathname === "/analyses") {
    const limit = Math.min(Math.max(parseInt(query.get("limit") || "20", 10) || 20, 1), 50);
    const offset = Math.max(parseInt(query.get("offset") || "0", 10) || 0, 0);
    const page = session.analyses.slice(offset, offset + limit);
    return ok({
      items: page.map((a) => ({
        id: a.id,
        type: a.type,
        input_preview: truncate(a.input_data.replace(/\s+/g, " "), 120),
        summary: a.result.summary,
        created_at: a.created_at,
      })),
      limit,
      offset,
      has_more: offset + limit < session.analyses.length,
    });
  }

  const m = /^\/analyses\/([\w-]+)$/.exec(pathname);
  if (m) {
    const idx = session.analyses.findIndex((a) => a.id === m[1]);
    if (idx === -1) return fail(404, "ANALYSIS_NOT_FOUND", "Analysis not found.");
    if (method === "GET") {
      const a = session.analyses[idx];
      return ok({ id: a.id, type: a.type, input_data: a.input_data, result: a.result, created_at: a.created_at });
    }
    if (method === "DELETE") {
      session.analyses.splice(idx, 1);
      saveDb(db);
      return ok(null, 204);
    }
  }

  return fail(404, "NOT_FOUND", "Endpoint not found.");
}
