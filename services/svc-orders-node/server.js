const express = require("express");
const _ = require("lodash");

const app = express();
const port = Number(process.env.PORT) || 3001;

const orders = [
  { id: 1, customer: "asha", total: 42.5, status: "paid" },
  { id: 2, customer: "ben", total: 18.0, status: "pending" },
  { id: 3, customer: "asha", total: 7.25, status: "paid" },
];

app.get("/health", (_req, res) => res.json({ status: "ok", service: "svc-orders-node" }));
app.get("/orders", (_req, res) => res.json(orders));
app.get("/orders/summary", (_req, res) => {
  const totals = _.mapValues(_.groupBy(orders, "customer"), (rows) => _.sumBy(rows, "total"));
  res.json(totals);
});

app.listen(port, () => console.log(`svc-orders-node listening on ${port}`));
