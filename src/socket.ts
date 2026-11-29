import type { Server as HTTPServer } from 'node:http';
import { Server as IOServer, type Socket } from 'socket.io';
import jwt from 'jsonwebtoken';
import { ChatStore } from './store.js';
import { createSocketRateLimiter, validateMessage } from './security.js';

declare module 'socket.io' {
  interface Socket {
    userId: string;
    userFullName: string;
  }
}

export interface SocketServerOptions {
  jwtSecret: string;
  store?: ChatStore;
  corsOrigin?: string;
  limits?: { messages?: { maxRequests: number; windowMs: number } };
}

/**
 * Handshake auth: the JWT can come from `auth.token`, an `Authorization: Bearer` header,
 * or a `jwt` cookie. Connections without a valid token never reach the handlers.
 */
export function createAuthMiddleware(secret: string) {
  return (socket: Socket, next: (err?: Error) => void) => {
    try {
      const authField =
        (socket.handshake.auth?.token as string | undefined) ??
        (socket.handshake.headers?.authorization as string | undefined);
      const bearer = authField?.startsWith('Bearer ') ? authField.slice(7) : authField;
      const cookie = (socket.handshake.headers?.cookie ?? '')
        .split(';')
        .find((c) => c.trim().startsWith('jwt='))
        ?.split('=')[1];
      const token = bearer || cookie;
      if (!token) return next(new Error('AUTH_REQUIRED'));

      const decoded = jwt.verify(token, secret, { algorithms: ['HS256'] });
      if (typeof decoded !== 'object' || typeof decoded.sub !== 'string') return next(new Error('INVALID_TOKEN'));

      socket.userId = decoded.sub;
      socket.userFullName = typeof decoded.fullName === 'string' ? decoded.fullName : 'User';
      next();
    } catch {
      next(new Error('TOKEN_EXPIRED_OR_INVALID'));
    }
  };
}

export function initSocketServer(httpServer: HTTPServer, options: SocketServerOptions): IOServer {
  const store = options.store ?? new ChatStore();
  const io = new IOServer(httpServer, {
    pingTimeout: 60_000,
    pingInterval: 25_000,
    cors: { origin: options.corsOrigin ?? false, credentials: true },
  });

  const messageLimiter = createSocketRateLimiter(options.limits?.messages ?? { maxRequests: 10, windowMs: 5_000 });
  const typingLimiter = createSocketRateLimiter({ maxRequests: 5, windowMs: 3_000 });

  io.use(createAuthMiddleware(options.jwtSecret));

  io.on('connection', (socket) => {
    const me = { id: socket.userId, fullName: socket.userFullName };
    const fail = (event: string, message: string) => socket.emit('chat_error', { event, message });
    const parseRoom = (payload: unknown) => {
      const roomId = Number((payload as { roomId?: unknown } | null)?.roomId);
      return Number.isInteger(roomId) ? roomId : null;
    };

    socket.emit('rooms', store.listRooms(me.id));

    // ── Rooms ──────────────────────────────────────────────────────────
    socket.on('join_room', async (payload) => {
      const roomId = parseRoom(payload);
      if (roomId === null) return fail('join_room', 'Invalid roomId');
      if (!store.isMember(roomId, me.id)) return fail('join_room', 'You are not a member of this room');

      await socket.join(String(roomId));
      socket.emit('room_joined', { roomId, history: store.history(roomId) });
      socket.to(String(roomId)).emit('user_joined', { roomId, user: me });
    });

    socket.on('leave_room', async (payload) => {
      const roomId = parseRoom(payload);
      if (roomId === null) return fail('leave_room', 'Invalid roomId');
      await socket.leave(String(roomId));
      socket.emit('room_left', { roomId });
      io.to(String(roomId)).emit('user_left', { roomId, user: me });
    });

    // ── Messages ───────────────────────────────────────────────────────
    socket.on('send_message', (payload) => {
      if (!messageLimiter.check(socket.id)) return fail('send_message', 'Slow down — you are sending messages too fast');

      const roomId = parseRoom(payload);
      if (roomId === null) return fail('send_message', 'Invalid roomId');
      if (!socket.rooms.has(String(roomId)) || !store.isMember(roomId, me.id)) {
        return fail('send_message', 'Join the room before sending messages');
      }

      let text: string;
      try {
        text = validateMessage((payload as { text?: unknown }).text);
      } catch (err) {
        return fail('send_message', (err as Error).message);
      }

      const clientId = (payload as { clientId?: unknown }).clientId;
      const message = store.addMessage({
        roomId,
        text,
        user: me,
        // clientId lets the sender match the echo to its optimistic message
        clientId: typeof clientId === 'string' ? clientId.slice(0, 64) : undefined,
      });
      io.to(String(roomId)).emit('receive_message', message);
    });

    // ── Typing indicators ──────────────────────────────────────────────
    for (const event of ['typing', 'stop_typing'] as const) {
      socket.on(event, (payload) => {
        if (event === 'typing' && !typingLimiter.check(socket.id)) return;
        const roomId = parseRoom(payload);
        if (roomId === null || !socket.rooms.has(String(roomId))) return;
        socket.to(String(roomId)).emit(event, { roomId, user: me });
      });
    }

    socket.on('disconnecting', () => {
      for (const room of socket.rooms) {
        if (room !== socket.id) socket.to(room).emit('user_left', { roomId: Number(room), user: me });
      }
    });

    socket.on('disconnect', () => {
      messageLimiter.remove(socket.id);
      typingLimiter.remove(socket.id);
    });
  });

  return io;
}
