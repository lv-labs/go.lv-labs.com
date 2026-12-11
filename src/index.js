const RESERVED_SLUGS = new Set(["", "api", "favicon.ico"]);
const JSON_HEADERS = {
  "content-type": "application/json; charset=utf-8",
};
const TEXT_HEADERS = {
  "content-type": "text/plain; charset=utf-8",
};
const DEFAULT_CIRCUITJS_ALLOWED_ORIGINS = ["https://circuit.lv-labs.com"];
const DEFAULT_CIRCUITJS_ALLOWED_HOSTS = ["circuit.lv-labs.com"];
const DEFAULT_CIRCUITJS_ALLOWED_PATHS = ["/", "/index.html", "/circuitjs.html"];
const DEFAULT_CIRCUITJS_NOTE = "CircuitJS share";

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = trimSlashes(url.pathname);

    if (path === "api/wires") {
      return handleWiresRequest(request, env);
    }

    if (request.method === "OPTIONS") {
      if (path === "api/circuitjs") {
        return new Response(null, {
          status: 204,
          headers: circuitJsCorsHeaders(request, env),
        });
      }

      return new Response(null, {
        status: 204,
        headers: corsHeaders(request),
      });
    }

    if (path === "api/health") {
      return json({ ok: true, service: "go.lv-labs.com" }, 200, request);
    }

    if (path === "api/links") {
      if (request.method === "GET") {
        return handleListLinks(request, env);
      }

      if (request.method === "POST") {
        return handleCreateLink(request, env);
      }

      return methodNotAllowed(request, ["GET", "POST", "OPTIONS"]);
    }

    if (path === "api/circuitjs") {
      if (request.method === "POST") {
        return handleCreateCircuitJsLink(request, env);
      }

      return methodNotAllowed(request, ["POST", "OPTIONS"]);
    }

    if (path.startsWith("api/")) {
      return json({ error: "Not found" }, 404, request);
    }

    if (!path) {
      return json(
        {
          service: "go.lv-labs.com",
          message: "Use /<slug> to redirect or POST /api/links to create one.",
        },
        200,
        request,
      );
    }

    return handleRedirect(path, request, env);
  },
};

async function handleRedirect(slug, request, env) {
  const link = await env.LINKS.get(slug, "json");

  if (!link) {
    return json({ error: "Short link not found", slug }, 404, request);
  }

  if (typeof link.url !== "string" || !isValidHttpUrl(link.url)) {
    return json({ error: "Short link target is invalid", slug }, 500, request);
  }

  const status = link.permanent === false ? 302 : 301;
  return Response.redirect(link.url, status);
}

async function handleCreateLink(request, env) {
  if (!isAuthorized(request, env)) {
    return json({ error: "Unauthorized" }, 401, request);
  }

  let payload;
  try {
    payload = await request.json();
  } catch {
    return json({ error: "Expected JSON body" }, 400, request);
  }

  const rawUrl = typeof payload.url === "string" ? payload.url.trim() : "";
  if (!isValidHttpUrl(rawUrl)) {
    return json({ error: "A valid http(s) url is required" }, 400, request);
  }

  const result = await createShortLink(env, new URL(request.url), {
    url: rawUrl,
    slug: payload.slug,
    permanent: payload.permanent,
    note: payload.note,
  });
  if (result.error) {
    return json(result.error.body, result.error.status, request);
  }
  return json(result.response, 201, request);
}

async function handleListLinks(request, env) {
  if (!isAuthorized(request, env)) {
    return json({ error: "Unauthorized" }, 401, request);
  }

  const { keys, list_complete: listComplete, cursor } = await env.LINKS.list({
    limit: 100,
  });

  const links = await Promise.all(
    keys.map(async (key) => {
      const value = await env.LINKS.get(key.name, "json");
      return value ?? { slug: key.name };
    }),
  );

  return json(
    {
      ok: true,
      links,
      listComplete,
      cursor,
    },
    200,
    request,
  );
}

async function handleCreateCircuitJsLink(request, env) {
  const origin = request.headers.get("origin") ?? "";
  if (!isAllowedOrigin(origin, env)) {
    return json(
      { error: "Origin is not allowed" },
      403,
      request,
      circuitJsCorsHeaders(request, env),
    );
  }

  const payload = await parseCreatePayload(request);
  if (payload.error) {
    return json(
      { error: payload.error },
      400,
      request,
      circuitJsCorsHeaders(request, env),
    );
  }

  const shareUrl = typeof payload.value.url === "string" ? payload.value.url.trim() : "";
  const validationError = validateCircuitJsShareUrl(shareUrl, env);
  if (validationError) {
    return json(
      { error: validationError },
      400,
      request,
      circuitJsCorsHeaders(request, env),
    );
  }

  const result = await createShortLink(env, new URL(request.url), {
    url: shareUrl,
    note:
      typeof env.CIRCUITJS_LINK_NOTE === "string" && env.CIRCUITJS_LINK_NOTE.trim()
        ? env.CIRCUITJS_LINK_NOTE.trim()
        : DEFAULT_CIRCUITJS_NOTE,
  });
  if (result.error) {
    return json(result.error.body, result.error.status, request, circuitJsCorsHeaders(request, env));
  }

  return new Response(result.response.shortUrl, {
    status: 201,
    headers: {
      ...TEXT_HEADERS,
      ...circuitJsCorsHeaders(request, env),
    },
  });
}

async function handleWiresRequest(request, env) {
  const origin = request.headers.get("origin") ?? "";
  const allowed = origin === "https://wires.lv-labs.com";
  const headers = {
    ...TEXT_HEADERS,
    "access-control-allow-methods": "POST, OPTIONS",
    "access-control-allow-headers": "content-type",
    vary: "Origin",
    ...(allowed ? { "access-control-allow-origin": origin } : {}),
  };
  const error = (message, status) => new Response(JSON.stringify({ error: message }), {
    status,
    headers: { ...headers, ...JSON_HEADERS },
  });

  if (!allowed) return error("Origin is not allowed", 403);
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
  if (request.method !== "POST") {
    return new Response(null, { status: 405, headers: { ...headers, allow: "POST, OPTIONS" } });
  }

  const payload = await parseCreatePayload(request);
  if (payload.error) return error(payload.error, 400);
  const shareUrl = typeof payload.value?.url === "string" ? payload.value.url.trim() : "";
  let target;
  try {
    target = new URL(shareUrl);
  } catch {
    return error("A valid Wires share url is required", 400);
  }
  if (target.origin !== "https://wires.lv-labs.com" || target.username || target.password) {
    return error("Wires share url must use https://wires.lv-labs.com", 400);
  }
  if (!["/", "/index.html", "/editor", "/editor/", "/editor.html"].includes(target.pathname)) {
    return error("Wires share path is not allowed", 400);
  }
  if (!/^#circuit=v1\.[A-Za-z0-9_-]+$/.test(target.hash)) {
    return error("Wires share url must contain a v1 circuit snapshot", 400);
  }
  if (target.hash.length - "#circuit=v1.".length > 2_000_000) {
    return error("Circuit link is too large", 400);
  }

  const result = await createShortLink(env, new URL(request.url), {
    url: shareUrl,
    note: "Wires share",
  });
  if (result.error) return error(result.error.body.error, result.error.status);
  return new Response(result.response.shortUrl, { status: 201, headers });
}

async function createShortLink(env, requestUrl, input) {
  const requestedSlug =
    typeof input.slug === "string" ? normalizeSlug(input.slug) : "";
  const slugResult = await resolveSlug(env, requestedSlug);
  if (slugResult.error) {
    return { error: slugResult.error };
  }

  const record = {
    slug: slugResult.slug,
    url: input.url,
    createdAt: new Date().toISOString(),
    permanent: input.permanent !== false,
    note: typeof input.note === "string" ? input.note.trim() : "",
  };

  await env.LINKS.put(slugResult.slug, JSON.stringify(record), {
    metadata: {
      createdAt: record.createdAt,
    },
  });

  return {
    response: {
      ok: true,
      slug: slugResult.slug,
      shortUrl: `${requestUrl.origin}/${slugResult.slug}`,
      link: record,
    },
  };
}

async function resolveSlug(env, requestedSlug) {
  if (requestedSlug) {
    if (!isSafeSlug(requestedSlug)) {
      return {
        error: {
          status: 400,
          body: { error: "Slug contains unsupported characters" },
        },
      };
    }

    if (RESERVED_SLUGS.has(requestedSlug)) {
      return {
        error: {
          status: 400,
          body: { error: "Slug is reserved" },
        },
      };
    }

    const existing = await env.LINKS.get(requestedSlug);
    if (existing) {
      return {
        error: {
          status: 409,
          body: { error: "Slug already exists", slug: requestedSlug },
        },
      };
    }

    return { slug: requestedSlug };
  }

  for (let attempt = 0; attempt < 5; attempt += 1) {
    const generatedSlug = generateSlug(6);
    const existing = await env.LINKS.get(generatedSlug);
    if (!existing) {
      return { slug: generatedSlug };
    }
  }

  return {
    error: {
      status: 503,
      body: { error: "Could not allocate a unique slug" },
    },
  };
}

async function parseCreatePayload(request) {
  const contentType = request.headers.get("content-type") ?? "";
  if (contentType.includes("application/json")) {
    try {
      return { value: await request.json() };
    } catch {
      return { error: "Expected JSON body" };
    }
  }

  if (contentType.includes("application/x-www-form-urlencoded")) {
    try {
      const formData = await request.formData();
      return {
        value: {
          url: formData.get("url"),
        },
      };
    } catch {
      return { error: "Expected form-encoded body" };
    }
  }

  return { error: "Unsupported content type" };
}

function isAuthorized(request, env) {
  const configuredToken =
    typeof env.ADMIN_TOKEN === "string" ? env.ADMIN_TOKEN.trim() : "";
  if (!configuredToken) {
    return false;
  }

  const authHeader = request.headers.get("authorization") ?? "";
  if (!authHeader.startsWith("Bearer ")) {
    return false;
  }

  return authHeader.slice("Bearer ".length) === configuredToken;
}

function json(body, status, request, extraHeaders = {}) {
  return new Response(JSON.stringify(body, null, 2), {
    status,
    headers: {
      ...JSON_HEADERS,
      ...corsHeaders(request),
      ...extraHeaders,
    },
  });
}

function corsHeaders(request) {
  const origin = request.headers.get("origin");

  return {
    "access-control-allow-origin": origin ?? "*",
    "access-control-allow-methods": "GET, POST, OPTIONS",
    "access-control-allow-headers": "authorization, content-type",
  };
}

function circuitJsCorsHeaders(request, env) {
  const origin = request.headers.get("origin") ?? "";
  const headers = {
    "access-control-allow-methods": "POST, OPTIONS",
    "access-control-allow-headers": "content-type",
    vary: "Origin",
  };

  if (isAllowedOrigin(origin, env)) {
    headers["access-control-allow-origin"] = origin;
  }

  return headers;
}

function methodNotAllowed(request, allow) {
  return new Response(null, {
    status: 405,
    headers: {
      allow: allow.join(", "),
      ...corsHeaders(request),
    },
  });
}

function trimSlashes(pathname) {
  return pathname.replace(/^\/+|\/+$/g, "");
}

function normalizeSlug(input) {
  return input.trim().replace(/^\/+|\/+$/g, "").toLowerCase();
}

function isSafeSlug(slug) {
  return /^[a-z0-9-_]+$/.test(slug);
}

function generateSlug(length) {
  const alphabet = "abcdefghjkmnpqrstuvwxyz23456789";
  let slug = "";
  for (let index = 0; index < length; index += 1) {
    const randomIndex = Math.floor(Math.random() * alphabet.length);
    slug += alphabet[randomIndex];
  }
  return slug;
}

function isValidHttpUrl(value) {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function validateCircuitJsShareUrl(value, env) {
  if (!isValidHttpUrl(value)) {
    return "A valid http(s) url is required";
  }

  let parsedUrl;
  try {
    parsedUrl = new URL(value);
  } catch {
    return "A valid http(s) url is required";
  }

  if (parsedUrl.protocol !== "https:") {
    return "CircuitJS share url must use https";
  }

  if (!parseCsvEnv(env.CIRCUITJS_ALLOWED_HOSTS, DEFAULT_CIRCUITJS_ALLOWED_HOSTS).includes(parsedUrl.host)) {
    return "CircuitJS share host is not allowed";
  }

  if (
    !parseCsvEnv(env.CIRCUITJS_ALLOWED_PATHS, DEFAULT_CIRCUITJS_ALLOWED_PATHS)
      .map(normalizePath)
      .includes(normalizePath(parsedUrl.pathname))
  ) {
    return "CircuitJS share path is not allowed";
  }

  if (!parsedUrl.searchParams.get("ctz")) {
    return "CircuitJS share url is missing the ctz payload";
  }

  return "";
}

function isAllowedOrigin(origin, env) {
  if (!origin) {
    return false;
  }

  return parseCsvEnv(env.CIRCUITJS_ALLOWED_ORIGINS, DEFAULT_CIRCUITJS_ALLOWED_ORIGINS).includes(origin);
}

function parseCsvEnv(value, fallback) {
  if (typeof value !== "string" || value.trim() === "") {
    return fallback;
  }

  return value
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
}

function normalizePath(pathname) {
  return pathname === "" ? "/" : pathname;
}
