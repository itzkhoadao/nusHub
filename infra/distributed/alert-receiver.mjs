import http from "node:http";

http.createServer(async (req, res) => {
  if (req.method !== "POST" || req.url !== "/alerts") {
    res.writeHead(404).end();
    return;
  }
  try {
    const chunks = [];
    let length = 0;
    for await (const chunk of req) {
      length += chunk.length;
      if (length > 1024 * 1024) {
        res.writeHead(413).end();
        return;
      }
      chunks.push(chunk);
    }
    const payload = JSON.parse(Buffer.concat(chunks).toString());
    for (const alert of payload.alerts) {
      console.log(JSON.stringify({ alert: alert.labels.alertname, status: alert.status }));
    }
    res.writeHead(204).end();
  } catch {
    res.writeHead(400).end();
  }
}).listen(8080, "0.0.0.0");
