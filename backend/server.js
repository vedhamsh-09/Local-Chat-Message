import { createServer } from "node:http";
import { readFile, stat, writeFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = fileURLToPath(new URL("..", import.meta.url));
const root = join(projectRoot, "frontend");
const databasePath = join(projectRoot, "database", "messages.json");
const port = Number(process.env.PORT || 3000);

const state = { nextId: 1024, messages: [] };

async function loadDatabase() {
  try {
    const saved = JSON.parse(await readFile(databasePath, "utf8"));
    state.nextId = Number(saved.nextId) || state.nextId;
    state.messages = Array.isArray(saved.messages) ? saved.messages : [];
  } catch {
    state.messages = [{ id: "MSG-1023", sender: "User A", receiver: "User B", message: "System handshake complete.", crc: "9B49FE29", receivedCrc: "9B49FE29", status: "VALID", retries: 0, timestamp: new Date().toISOString() }];
    await saveDatabase();
  }
}
async function saveDatabase() {
  await writeFile(databasePath, JSON.stringify(state, null, 2));
}

function crc32(input) {
  const bytes = Buffer.isBuffer(input) ? input : Buffer.from(input, "utf8");
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return ((crc ^ 0xffffffff) >>> 0).toString(16).toUpperCase().padStart(8, "0");
}

function corruptMessage(message, mode = "modify") {
  if (mode === "none") return message;
  if (mode === "truncate") return message.slice(0, Math.max(1, message.length - 3));
  const chars = [...message];
  if (!chars.length) return message;
  if (mode === "multiple" || mode === "random") {
    for (let n = 0; n < Math.min(3, chars.length); n += 1) {
      const index = Math.floor(Math.random() * chars.length);
      chars[index] = String.fromCharCode(chars[index].charCodeAt(0) ^ 1);
    }
    return chars.join("");
  }
  const index = Math.floor(chars.length / 2);
  chars[index] = chars[index] === "x" ? "y" : "x";
  return chars.join("");
}

function stats() {
  const total = state.messages.length;
  const corrupted = state.messages.filter((item) => item.status === "CORRUPTED").length;
  const retransmissions = state.messages.filter((item) => item.retries > 0).length;
  return {
    messagesSent: total,
    validMessages: state.messages.filter((item) => item.status !== "CORRUPTED").length,
    corruptedMessages: corrupted,
    retransmissions,
    errorRate: total ? Number(((corrupted / total) * 100).toFixed(2)) : 0
  };
}

function sendJson(res, code, data) {
  res.writeHead(code, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify(data));
}

async function readJson(req) {
  let raw = "";
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 10_000_000) throw new Error("Request body is too large");
  }
  return raw ? JSON.parse(raw) : {};
}

function csvEscape(value) { return `"${String(value ?? "").replaceAll('"', '""')}"`; }

const mime = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp" };

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
    if (req.method === "GET" && url.pathname === "/api/health") return sendJson(res, 200, { status: "online", crcStandard: "IEEE 802.3 CRC-32" });
    if (req.method === "GET" && url.pathname === "/api/stats") return sendJson(res, 200, stats());
    if (req.method === "GET" && url.pathname === "/api/messages") {
      const query = (url.searchParams.get("q") || "").toLowerCase();
      const status = (url.searchParams.get("status") || "all").toUpperCase();
      const messages = state.messages.filter((item) => (status === "ALL" || item.status === status) && JSON.stringify(item).toLowerCase().includes(query));
      return sendJson(res, 200, { messages, stats: stats() });
    }
    if (req.method === "POST" && url.pathname === "/api/messages") {
      const { message, corrupt = false, mode = "modify", sender = "User A", receiver = "User B" } = await readJson(req);
      if (typeof message !== "string" || !message.trim()) return sendJson(res, 400, { error: "message is required" });
      const original = message.trim();
      const received = corrupt ? corruptMessage(original, mode) : original;
      const crc = crc32(original);
      const receivedCrc = crc32(received);
      const record = { id: `MSG-${state.nextId++}`, sender, receiver, message: original, receivedMessage: received, crc, receivedCrc, status: crc === receivedCrc ? "VALID" : "CORRUPTED", retries: 0, timestamp: new Date().toISOString() };
      state.messages.unshift(record);
      await saveDatabase();
      return sendJson(res, 201, { message: record, stats: stats() });
    }
    if (req.method === "POST" && url.pathname.startsWith("/api/messages/") && url.pathname.endsWith("/retransmit")) {
      const id = decodeURIComponent(url.pathname.split("/")[3]);
      const record = state.messages.find((item) => item.id === id);
      if (!record) return sendJson(res, 404, { error: "message not found" });
      record.receivedMessage = record.message;
      record.receivedCrc = record.crc;
      record.status = "RETRANSMITTED";
      record.retries += 1;
      await saveDatabase();
      return sendJson(res, 200, { message: record, stats: stats() });
    }
    if (req.method === "POST" && url.pathname === "/api/verify") {
      const { contentBase64, expectedCrc = "" } = await readJson(req);
      if (typeof contentBase64 !== "string") return sendJson(res, 400, { error: "contentBase64 is required" });
      const calculatedCrc = crc32(Buffer.from(contentBase64, "base64"));
      const expected = String(expectedCrc).trim().toUpperCase();
      return sendJson(res, 200, { calculatedCrc, expectedCrc: expected || null, valid: !expected || expected === calculatedCrc });
    }
    if (req.method === "GET" && url.pathname === "/api/history.csv") {
      const rows = [["Message ID", "Sender", "Receiver", "Message", "Original CRC-32", "Received CRC-32", "Status", "Retry Count", "Timestamp"], ...state.messages.map((item) => [item.id, item.sender, item.receiver, item.message, item.crc, item.receivedCrc, item.status, item.retries, item.timestamp])];
      res.writeHead(200, { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": "attachment; filename=lcm-history.csv" });
      return res.end(rows.map((row) => row.map(csvEscape).join(",")).join("\n"));
    }
    if (req.method === "GET" || req.method === "HEAD") {
      const safePath = normalize(url.pathname === "/" ? "/index.html" : url.pathname).replace(/^([/\\])+/, "");
      const target = join(root, safePath);
      if (!target.startsWith(root)) return sendJson(res, 403, { error: "forbidden" });
      const info = await stat(target);
      if (!info.isFile()) return sendJson(res, 404, { error: "not found" });
      const content = await readFile(target);
      res.writeHead(200, { "Content-Type": mime[extname(target).toLowerCase()] || "application/octet-stream" });
      return res.end(req.method === "HEAD" ? undefined : content);
    }
    return sendJson(res, 405, { error: "method not allowed" });
  } catch (error) {
    return sendJson(res, error instanceof SyntaxError ? 400 : 500, { error: error.message || "server error" });
  }
});

await loadDatabase();
server.listen(port, "127.0.0.1", () => console.log(`LCM CRC Monitor API running at http://localhost:${port}`));
