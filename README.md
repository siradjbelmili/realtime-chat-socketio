# 💬 realtime-chat-socketio

[![Tests](https://github.com/siradjbelmili/realtime-chat-socketio/actions/workflows/test.yml/badge.svg)](https://github.com/siradjbelmili/realtime-chat-socketio/actions/workflows/test.yml)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white)
![Socket.IO](https://img.shields.io/badge/Socket.IO%204-010101?logo=socketdotio&logoColor=white)
![License](https://img.shields.io/badge/license-MIT-blue)

An **authenticated real-time chat** server with Socket.IO, plus a small browser client to try it.

> This is a standalone version of the driver ↔ passenger messaging system I built for **[Wasselni](https://github.com/Wasselnii/server)**, a carpooling platform for Algeria. Same architecture and security rules — with an in-memory store so it runs with `npm install && npm run dev`.

## Features

- 🔑 **JWT auth at the handshake** — token from `auth.token`, `Authorization: Bearer`, or a `jwt` cookie. No valid token, no connection.
- 🚪 **Room membership checks** — users only see and join rooms they belong to (public or members-only).
- 📨 **Messages** with recent history on join (last 50) and a `clientId` echo for optimistic UI.
- ✍️ **Typing indicators** sent to everyone in the room *except* the typer.
- 🛡️ **XSS-safe** — messages are validated (1–1000 chars) and HTML-escaped on the server.
- 🐢 **Per-socket rate limiting** — 10 messages / 5 s and 5 typing events / 3 s, with automatic cleanup.
- 🧪 **11 integration tests** with real Socket.IO clients.

## Try it

```bash
git clone https://github.com/siradjbelmili/realtime-chat-socketio.git
cd realtime-chat-socketio
npm install
npm run dev
```

Open <http://localhost:3000> in **two browser windows**, enter two different names, pick the same room and chat.

## Events

| Client → server | Payload | Server → client |
|---|---|---|
| *(connect)* | `auth: { token }` | `rooms` — rooms you can access |
| `join_room` | `{ roomId }` | `room_joined { roomId, history }` · others get `user_joined` |
| `leave_room` | `{ roomId }` | `room_left` · others get `user_left` |
| `send_message` | `{ roomId, text, clientId? }` | everyone in the room gets `receive_message` |
| `typing` / `stop_typing` | `{ roomId }` | others get `typing` / `stop_typing` |
| — | — | `chat_error { event, message }` when something is refused |

## Project structure

```
src/
├── socket.ts     # Socket.IO server: auth middleware + room/message/typing handlers
├── security.ts   # message validation, HTML escaping, per-socket rate limiter
├── store.ts      # rooms, membership & message history (swap for a database)
└── server.ts     # HTTP server, demo login, serves the client
public/
└── index.html    # minimal chat client (vanilla JS)
test/
└── chat.test.ts  # integration tests with socket.io-client
```

## Going to production

- Replace `ChatStore` with PostgreSQL/Prisma (as in Wasselni) — the socket layer doesn't change.
- Replace the demo login with a real auth API — for example [fastify-otp-auth](https://github.com/siradjbelmili/fastify-otp-auth).
- Running several instances? Add the [Socket.IO Redis adapter](https://socket.io/docs/v4/redis-adapter/) and move the rate limiter to Redis.

## Tests

```bash
npm test
```

## License

MIT © [Siradj Belmili](https://siradjbelmili.github.io)
