const http = require("node:http");
const axios = require("axios");
const args = require("minimist")(process.argv.slice(2));

const port = Number(args.port || process.env.PORT) || 3002;
const ordersUrl = process.env.ORDERS_URL || "http://svc-orders-node:3001";

function send(res, code, body) {
  res.writeHead(code, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

const server = http.createServer(async (req, res) => {
  if (req.url === "/health") return send(res, 200, { status: "ok", service: "svc-billing-node" });
  if (req.url === "/invoices") {
    try {
      const { data } = await axios.get(`${ordersUrl}/orders`, { timeout: 2000 });
      return send(res, 200, data.map((o) => ({ orderId: o.id, amountDue: o.status === "paid" ? 0 : o.total })));
    } catch {
      return send(res, 502, { error: "orders service unavailable" });
    }
  }
  return send(res, 404, { error: "not found" });
});

server.listen(port, () => console.log(`svc-billing-node listening on ${port}`));
