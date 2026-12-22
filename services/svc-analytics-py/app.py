import os

import requests
from flask import Flask, jsonify

app = Flask(__name__)
ORDERS_URL = os.environ.get("ORDERS_URL", "http://svc-orders-node:3001")


@app.get("/health")
def health():
    return jsonify(status="ok", service="svc-analytics-py")


@app.get("/revenue")
def revenue():
    try:
        orders = requests.get(f"{ORDERS_URL}/orders", timeout=2).json()
    except requests.RequestException:
        return jsonify(error="orders service unavailable"), 502
    return jsonify(orders=len(orders), revenue=sum(o["total"] for o in orders))


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=int(os.environ.get("PORT", "3003")))
