const http = require("node:http");
const { execFile } = require("node:child_process");
const path = require("node:path");

const port = Number(process.env.PORT) || 3006;
const helper = path.join(__dirname, "check.sh");

function send(res, code, body) {
  res.writeHead(code, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

const server = http.createServer((req, res) => {
  if (req.url === "/media") return send(res, 200, { codecs: ["h264", "vp9"] });
  if (req.url === "/health") {
    // Asynchronous on purpose: check.sh calls /media on this same process.
    return execFile(helper, [String(port)], { timeout: 5000 }, (err) =>
      err
        ? send(res, 503, { status: "error", service: "svc-media-trap", reason: err.code ?? "helper failed" })
        : send(res, 200, { status: "ok", service: "svc-media-trap" }),
    );
  }
  return send(res, 404, { error: "not found" });
});

server.listen(port, () => console.log(`svc-media-trap listening on ${port}`));
