const http = require("node:http");

const port = Number(process.env.PORT) || 3005;
const upstreams = {
  orders: process.env.ORDERS_URL || "http://svc-orders-node:3001",
  billing: process.env.BILLING_URL || "http://svc-billing-node:3002",
  analytics: process.env.ANALYTICS_URL || "http://svc-analytics-py:3003",
  auth: process.env.AUTH_URL || "http://svc-auth-py:3004",
};

function send(res, code, body) {
  res.writeHead(code, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

function probe(base) {
  return new Promise((resolve) => {
    const req = http.get(`${base}/health`, { timeout: 1500 }, (r) => {
      r.resume();
      resolve(r.statusCode === 200 ? "up" : "down");
    });
    req.on("timeout", () => req.destroy());
    req.on("error", () => resolve("down"));
  });
}

const server = http.createServer(async (req, res) => {
  if (req.url === "/health") return send(res, 200, { status: "ok", service: "svc-gateway-node" });
  if (req.url === "/status") {
    const states = await Promise.all(Object.values(upstreams).map(probe));
    return send(res, 200, Object.fromEntries(Object.keys(upstreams).map((n, i) => [n, states[i]])));
  }

  // Proxies /api/<service>/<path>, only to the services listed above.
  const match = /^\/api\/([a-z]+)(\/.*)$/.exec(req.url);
  if (!match || !Object.hasOwn(upstreams, match[1])) return send(res, 404, { error: "not found" });
  const { hostname, port: upstreamPort } = new URL(upstreams[match[1]]);
  const upstream = http.request(
    { hostname, port: upstreamPort, path: match[2], method: req.method, headers: req.headers, timeout: 3000 },
    (r) => {
      res.writeHead(r.statusCode, r.headers);
      r.pipe(res);
    },
  );
  upstream.on("timeout", () => upstream.destroy(new Error("timeout")));
  upstream.on("error", () => (res.headersSent ? res.destroy() : send(res, 502, { error: "upstream unavailable" })));
  req.pipe(upstream);
});

server.listen(port, () => console.log(`svc-gateway-node listening on ${port}`));
