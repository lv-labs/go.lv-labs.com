const RESERVED_SLUGS = new Set(["", "api", "favicon.ico"]);
const JSON_HEADERS = {
  "content-type": "application/json; charset=utf-8",
};

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = trimSlashes(url.pathname);

    if (request.method === "OPTIONS") {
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

  const requestedSlug =
    typeof payload.slug === "string" ? normalizeSlug(payload.slug) : "";
  const slug = requestedSlug || generateSlug(6);

  if (!isSafeSlug(slug)) {
    return json({ error: "Slug contains unsupported characters" }, 400, request);
  }

  if (RESERVED_SLUGS.has(slug)) {
    return json({ error: "Slug is reserved" }, 400, request);
  }

  const existing = await env.LINKS.get(slug);
  if (existing) {
    return json({ error: "Slug already exists", slug }, 409, request);
  }

  const record = {
    slug,
    url: rawUrl,
    createdAt: new Date().toISOString(),
    permanent: payload.permanent !== false,
    note: typeof payload.note === "string" ? payload.note.trim() : "",
  };

  await env.LINKS.put(slug, JSON.stringify(record), {
    metadata: {
      createdAt: record.createdAt,
    },
  });

  return json(
    {
      ok: true,
      slug,
      shortUrl: `${new URL(request.url).origin}/${slug}`,
      link: record,
    },
    201,
    request,
  );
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

function json(body, status, request) {
  return new Response(JSON.stringify(body, null, 2), {
    status,
    headers: {
      ...JSON_HEADERS,
      ...corsHeaders(request),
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
