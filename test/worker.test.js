import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";

function environment() {
  const records = new Map();
  return { LINKS: {
    async get(key, type) {
      const value = records.get(key) ?? null;
      return type === "json" && value ? JSON.parse(value) : value;
    },
    async put(key, value) { records.set(key, value); },
  } };
}
function request(body, options = {}) {
  return new Request("https://go.lv-labs.com/api/wires", {
    method: "POST",
    headers: { origin: "https://wires.lv-labs.com", "content-type": "application/json" },
    body: JSON.stringify(body),
    ...options,
  });
}

test("Wires JSON and form requests preserve the full snapshot through redirects", async () => {
  for (const form of [false, true]) {
    const env = environment();
    const url = "https://wires.lv-labs.com/editor#circuit=v1.H4sIA_ab-12";
    const req = form ? request(null, {
      headers: { origin: "https://wires.lv-labs.com", "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ url }),
    }) : request({ url });
    const created = await worker.fetch(req, env);
    assert.equal(created.status, 201);
    assert.equal(created.headers.get("access-control-allow-origin"), "https://wires.lv-labs.com");
    const shortUrl = await created.text();
    assert.match(shortUrl, /^https:\/\/go.lv-labs.com\/[a-z0-9]{6}$/);
    const redirect = await worker.fetch(new Request(shortUrl), env);
    assert.equal(redirect.status, 301);
    assert.equal(redirect.headers.get("location"), url);
  }
});

test("Wires rejects invalid targets and malformed payloads", async () => {
  for (const body of [null, {}, { url: "bad" },
    ...[
      "http://wires.lv-labs.com/#circuit=v1.abc",
      "https://example.com/#circuit=v1.abc",
      "https://wires.lv-labs.com.evil.test/#circuit=v1.abc",
      "https://user@wires.lv-labs.com/#circuit=v1.abc",
      "https://wires.lv-labs.com/other#circuit=v1.abc",
      "https://wires.lv-labs.com/?ctz=abc",
      "https://wires.lv-labs.com/#circuit=v1.",
      "https://wires.lv-labs.com/#circuit=v2.abc",
    ].map(url => ({ url })),
  ]) {
    assert.equal((await worker.fetch(request(body), environment())).status, 400);
  }
  assert.equal((await worker.fetch(request(null, { body: "{" }), environment())).status, 400);
});

test("Wires preflight and errors only expose CORS to Wires", async () => {
  for (const origin of ["https://wires.lv-labs.com", "https://evil.test", ""]) {
    for (const method of ["OPTIONS", "POST", "GET"]) {
      const req = request({}, {
        method, headers: { origin, "content-type": "application/json" },
        ...(method !== "POST" ? { body: undefined } : {}),
      });
      const response = await worker.fetch(req, environment());
      const allowed = origin === "https://wires.lv-labs.com";
      assert.equal(response.status, allowed ? { OPTIONS: 204, POST: 400, GET: 405 }[method] : 403);
      assert.equal(response.headers.get("access-control-allow-origin"), allowed ? origin : null);
    }
  }
});

test("existing CircuitJS endpoint still creates links", async () => {
  const response = await worker.fetch(new Request("https://go.lv-labs.com/api/circuitjs", {
    method: "POST",
    headers: { origin: "https://circuit.lv-labs.com", "content-type": "application/json" },
    body: JSON.stringify({ url: "https://circuit.lv-labs.com/circuitjs.html?ctz=example" }),
  }), environment());
  assert.equal(response.status, 201);
});
