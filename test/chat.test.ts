import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import jwt from 'jsonwebtoken';
import { io as connect, type Socket as ClientSocket } from 'socket.io-client';
import type { Server as IOServer } from 'socket.io';
import { initSocketServer } from '../src/socket.js';
import { ChatStore } from '../src/store.js';
import { validateMessage } from '../src/security.js';

const SECRET = 'test-only-secret-that-is-32-characters!';
let http: Server;
let io: IOServer;
let url: string;
const clients: ClientSocket[] = [];

const tokenFor = (sub: string, fullName: string) => jwt.sign({ fullName }, SECRET, { subject: sub, expiresIn: '1h' });

function client(token?: string): ClientSocket {
  const c = connect(url, { auth: token ? { token } : {}, transports: ['websocket'], forceNew: true, reconnection: false });
  clients.push(c);
  return c;
}

const once = <T = any>(socket: ClientSocket, event: string) =>
  new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`timeout waiting for ${event}`)), 2000);
    socket.once(event, (data: T) => (clearTimeout(t), resolve(data)));
  });

async function joined(socket: ClientSocket, roomId: number) {
  const ack = once(socket, 'room_joined');
  socket.emit('join_room', { roomId });
  return ack;
}

beforeEach(async () => {
  http = createServer();
  io = initSocketServer(http, {
    jwtSecret: SECRET,
    store: new ChatStore([{ id: 1, name: 'General' }, { id: 2, name: 'Private', members: ['amina'] }]),
    limits: { messages: { maxRequests: 3, windowMs: 10_000 } },
  });
  await new Promise<void>((r) => http.listen(0, r));
  url = `http://localhost:${(http.address() as AddressInfo).port}`;
});

afterEach(async () => {
  clients.splice(0).forEach((c) => c.disconnect());
  await new Promise<void>((r) => io.close(() => r()));
});

describe('handshake authentication', () => {
  it('refuses connections without a token', async () => {
    const err = await once<Error>(client(), 'connect_error');
    expect(err.message).toBe('AUTH_REQUIRED');
  });

  it('refuses tokens signed with another secret', async () => {
    const bad = jwt.sign({ fullName: 'Eve' }, 'another-secret-another-secret-123456', { subject: 'eve' });
    const err = await once<Error>(client(bad), 'connect_error');
    expect(err.message).toBe('TOKEN_EXPIRED_OR_INVALID');
  });

  it('accepts a valid token and sends the rooms the user can see', async () => {
    const rooms = await once<Array<{ id: number }>>(client(tokenFor('yacine', 'Yacine')), 'rooms');
    expect(rooms.map((r) => r.id)).toEqual([1]); // not the private room
  });
});

describe('rooms & messages', () => {
  it('broadcasts messages to everyone in the room', async () => {
    const amina = client(tokenFor('amina', 'Amina'));
    const yacine = client(tokenFor('yacine', 'Yacine'));
    await joined(amina, 1);
    await joined(yacine, 1);

    const received = once(yacine, 'receive_message');
    amina.emit('send_message', { roomId: 1, text: 'Salam! 2 seats left', clientId: 'c-1' });
    const msg = await received;
    expect(msg).toMatchObject({ roomId: 1, text: 'Salam! 2 seats left', clientId: 'c-1', user: { id: 'amina', fullName: 'Amina' } });
  });

  it('sends recent history when joining', async () => {
    const amina = client(tokenFor('amina', 'Amina'));
    await joined(amina, 1);
    const echo = once(amina, 'receive_message');
    amina.emit('send_message', { roomId: 1, text: 'first' });
    await echo;

    const yacine = client(tokenFor('yacine', 'Yacine'));
    const { history } = await joined(yacine, 1);
    expect(history.map((m: { text: string }) => m.text)).toEqual(['first']);
  });

  it('blocks non-members from private rooms', async () => {
    const yacine = client(tokenFor('yacine', 'Yacine'));
    const err = once(yacine, 'chat_error');
    yacine.emit('join_room', { roomId: 2 });
    expect((await err).message).toBe('You are not a member of this room');
  });

  it('requires joining before sending', async () => {
    const yacine = client(tokenFor('yacine', 'Yacine'));
    await once(yacine, 'rooms');
    const err = once(yacine, 'chat_error');
    yacine.emit('send_message', { roomId: 1, text: 'sneaky' });
    expect((await err).message).toBe('Join the room before sending messages');
  });

  it('escapes HTML so messages cannot inject scripts', async () => {
    const amina = client(tokenFor('amina', 'Amina'));
    await joined(amina, 1);
    const echo = once(amina, 'receive_message');
    amina.emit('send_message', { roomId: 1, text: '<img src=x onerror=alert(1)>' });
    expect((await echo).text).not.toContain('<');
  });

  it('rate-limits fast senders', async () => {
    const amina = client(tokenFor('amina', 'Amina'));
    await joined(amina, 1);
    const err = once(amina, 'chat_error');
    for (let i = 0; i < 4; i++) amina.emit('send_message', { roomId: 1, text: `msg ${i}` });
    expect((await err).message).toMatch(/too fast/);
  });
});

describe('typing indicators', () => {
  it('notifies the other members, not the typer', async () => {
    const amina = client(tokenFor('amina', 'Amina'));
    const yacine = client(tokenFor('yacine', 'Yacine'));
    await joined(amina, 1);
    await joined(yacine, 1);

    let echoedToSelf = false;
    amina.on('typing', () => (echoedToSelf = true));
    const typing = once(yacine, 'typing');
    amina.emit('typing', { roomId: 1 });
    expect((await typing).user.fullName).toBe('Amina');
    expect(echoedToSelf).toBe(false);
  });
});

describe('validateMessage', () => {
  it('rejects empty, non-string and too-long messages', () => {
    expect(() => validateMessage('   ')).toThrow('empty');
    expect(() => validateMessage(42)).toThrow('string');
    expect(() => validateMessage('x'.repeat(1001))).toThrow('1000');
    expect(validateMessage('  hi  ')).toBe('hi');
  });
});
