import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import { enumerateRuntimeInstances, RuntimeBridgeConnection } from "../dist/runtimeBridgeClient.js";

const TOKEN = "a".repeat(48);
const INSTANCE_ID = "editor-1234";
const SNAPSHOT_DOCUMENT = {
  documentTypeId: "logicGraph",
  documentId: "sample.document",
  kind: "visualbridge.graph.compiled",
  data: { label: "中文内容", nested: { text: "跨包解析完成" } },
};

const FRAME_HEADER_BYTES = 6;
const CRC16_TABLE = buildCrc16Table();

function crc16(bytes) {
  let crc = 0xffff;
  for (const byte of bytes) crc = CRC16_TABLE[((crc >>> 8) ^ byte) & 0xff] ^ ((crc << 8) & 0xffff);
  return crc & 0xffff;
}

function encodeJsonFrame(value) {
  const payload = Buffer.from(JSON.stringify(value), "utf8");
  const header = Buffer.alloc(FRAME_HEADER_BYTES);
  header.writeUInt32BE((1 << 29) | payload.length, 0);
  header.writeUInt16BE(crc16(header.subarray(0, 4)), 4);
  return Buffer.concat([header, payload]);
}

function createFrameReader(onMessage) {
  let buffer = Buffer.alloc(0);
  return (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);
    while (buffer.length >= FRAME_HEADER_BYTES) {
      const expected = buffer.readUInt16BE(4);
      assert.equal(crc16(buffer.subarray(0, 4)), expected);
      const word = buffer.readUInt32BE(0);
      const channel = word >>> 31;
      const payloadKind = (word >>> 29) & 0x3;
      const payloadLength = word & 0x1fffffff;
      const frameLength = FRAME_HEADER_BYTES + payloadLength;
      if (buffer.length < frameLength) return;
      const payload = buffer.subarray(FRAME_HEADER_BYTES, frameLength);
      buffer = buffer.subarray(frameLength);
      if (channel === 0 && payloadKind === 1) onMessage(JSON.parse(payload.toString("utf8")));
    }
  };
}

function welcomeMessage() {
  return {
    type: "welcome",
    protocolVersion: 4,
    endpointId: INSTANCE_ID,
    sessionId: `${INSTANCE_ID}#boot-1`,
    resumed: false,
    connectType: "editor-player",
    generation: 1,
    bootId: "boot-1",
    contractHash: "",
    payloads: ["json"],
    debugEnabled: false,
    startedAt: "2026-01-01T00:00:00.000Z",
  };
}

function instanceFor(port) {
  return {
    instanceId: INSTANCE_ID,
    kind: "editor-play",
    capabilities: ["snapshot", "events", "lease", "sources"],
    tcpPort: port,
    token: TOKEN,
    pid: process.pid,
    generation: 1,
    startedAt: "2026-01-01T00:00:00Z",
  };
}

async function withFakeServer(handler, run) {
  const server = net.createServer((socket) => {
    socket.setNoDelay(true);
    handler(socket);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address !== null && typeof address !== "string");
  const connection = new RuntimeBridgeConnection(instanceFor(address.port));
  try {
    await run({ connection, port: address.port });
  } finally {
    connection.dispose();
    await new Promise((resolve) => server.close(resolve));
  }
}

test("MCP client sends the unified v4 hello and decodes a multibyte framed response split across TCP chunks", async () => {
  let hello;
  let splitInsideMultibyte = false;
  await withFakeServer((socket) => {
    let replied = false;
    const readFrame = createFrameReader((message) => {
      if (message.type === "hello") {
        hello = message;
        socket.write(encodeJsonFrame(welcomeMessage()));
        return;
      }

      if (message.type !== "request" || replied) return;
      replied = true;
      const frame = encodeJsonFrame({
        type: "response",
        requestId: message.requestId,
        status: "ok",
        documents: [SNAPSHOT_DOCUMENT],
      });
      const chineseIndex = frame.indexOf(Buffer.from("中", "utf8"));
      assert.ok(chineseIndex > FRAME_HEADER_BYTES);
      const splitIndex = chineseIndex + 1;
      splitInsideMultibyte = splitIndex > chineseIndex && splitIndex < chineseIndex + 3;
      socket.write(frame.subarray(0, splitIndex));
      setTimeout(() => socket.write(frame.subarray(splitIndex)), 20);
    });
    socket.on("data", readFrame);
  }, async ({ connection }) => {
    await connection.connect(2000);
    const documents = await connection.getSnapshot();
    assert.equal(documents.length, 1);
    assert.equal(documents[0].data.label, "中文内容");
    assert.deepEqual(documents[0].data.nested, { text: "跨包解析完成" });
    assert.equal(JSON.stringify(documents).includes("�"), false);
  });
  assert.deepEqual(hello, {
    type: "hello",
    protocolVersion: 4,
    role: "vscode",
    clientEndpointId: hello.clientEndpointId,
    token: TOKEN,
    contractHash: "",
    payloads: ["json"],
  });
  assert.match(hello.clientEndpointId, /^vscode-[0-9a-f-]{36}$/u);
  assert.equal(splitInsideMultibyte, true);
});

test("MCP client rejects a pending request when the server drops the socket after welcome", async () => {
  const uncaught = [];
  const onUncaught = (error) => uncaught.push(error);
  process.on("uncaughtException", onUncaught);
  try {
    await withFakeServer((socket) => {
      const readFrame = createFrameReader((message) => {
        if (message.type === "hello") {
          socket.write(encodeJsonFrame(welcomeMessage()));
          return;
        }

        if (message.type === "request") socket.destroy();
      });
      socket.on("data", readFrame);
    }, async ({ connection }) => {
      await connection.connect(2000);
      await assert.rejects(connection.getSnapshot(), /closed|failed|reset|ECONNRESET|timed out/i);
    });
    await delay(20);
    assert.deepEqual(uncaught, []);
  } finally {
    process.off("uncaughtException", onUncaught);
  }
});

test("MCP client answers framed ping and does not resend a request around an event", async () => {
  let requestCount = 0;
  let pongCount = 0;
  await withFakeServer((socket) => {
    const readFrame = createFrameReader((message) => {
      if (message.type === "hello") {
        socket.write(encodeJsonFrame(welcomeMessage()));
        return;
      }

      if (message.type === "pong") {
        pongCount += 1;
        return;
      }
      if (message.type !== "request") return;
      requestCount += 1;
      socket.write(encodeJsonFrame({ type: "ping" }));
      socket.write(encodeJsonFrame({ type: "event", event: "artifactsChanged", documents: [] }));
      setTimeout(() => socket.write(encodeJsonFrame({
        type: "response",
        requestId: message.requestId,
        status: "ok",
        documents: [SNAPSHOT_DOCUMENT],
      })), 20);
    });
    socket.on("data", readFrame);
  }, async ({ connection }) => {
    await connection.connect(2000);
    const documents = await connection.getSnapshot();
    assert.equal(documents.length, 1);
    assert.equal(documents[0].data.label, "中文内容");
    assert.equal(requestCount, 1);
  });
  assert.equal(pongCount, 1);
});

test("MCP discovery accepts a Player record with an empty token", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "visualbridge-runtime-client-"));
  try {
    await writeFile(path.join(directory, "player-1234.json"), JSON.stringify({
      formatVersion: 1,
      protocolVersion: 4,
      coreVersion: 1,
      instanceId: "player-1234",
      kind: "player",
      capabilities: ["snapshot", "events", "lease", "sources"],
      tcpPort: 28300,
      token: "",
      pid: process.pid,
      generation: 1,
      startedAt: "2026-01-01T00:00:00.000Z",
    }), "utf8");
    const instances = await enumerateRuntimeInstances(directory);
    assert.equal(instances.length, 1);
    assert.equal(instances[0].kind, "player");
    assert.equal(instances[0].token, "");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

function buildCrc16Table() {
  const table = new Uint16Array(256);
  for (let index = 0; index < table.length; index += 1) {
    let value = index << 8;
    for (let bit = 0; bit < 8; bit += 1) {
      value = (value & 0x8000) !== 0 ? ((value << 1) ^ 0x1021) & 0xffff : (value << 1) & 0xffff;
    }
    table[index] = value;
  }
  return table;
}
