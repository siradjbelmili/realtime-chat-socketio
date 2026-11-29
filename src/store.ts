/**
 * In-memory rooms & messages. In Wasselni this lives in PostgreSQL (Prisma);
 * keeping the same shape here means the socket layer doesn't change when you plug in a database.
 */
export interface ChatUser {
  id: string;
  fullName: string;
}

export interface Room {
  id: number;
  name: string;
  /** null = public room anyone can join; otherwise only these user ids. */
  members: Set<string> | null;
}

export interface Message {
  id: number;
  roomId: number;
  text: string;
  clientId?: string;
  createdAt: string;
  user: ChatUser;
}

const HISTORY_LIMIT = 50;

export class ChatStore {
  private rooms = new Map<number, Room>();
  private messages = new Map<number, Message[]>();
  private nextMessageId = 1;

  constructor(rooms: Array<Pick<Room, 'id' | 'name'> & { members?: string[] }> = defaultRooms) {
    for (const r of rooms) {
      this.rooms.set(r.id, { id: r.id, name: r.name, members: r.members ? new Set(r.members) : null });
      this.messages.set(r.id, []);
    }
  }

  listRooms(userId: string) {
    return [...this.rooms.values()]
      .filter((r) => this.isMember(r.id, userId))
      .map(({ id, name }) => ({ id, name }));
  }

  isMember(roomId: number, userId: string): boolean {
    const room = this.rooms.get(roomId);
    if (!room) return false;
    return room.members === null || room.members.has(userId);
  }

  addMessage(input: Omit<Message, 'id' | 'createdAt'>): Message {
    const message: Message = { ...input, id: this.nextMessageId++, createdAt: new Date().toISOString() };
    const list = this.messages.get(input.roomId)!;
    list.push(message);
    if (list.length > HISTORY_LIMIT) list.shift();
    return message;
  }

  history(roomId: number): Message[] {
    return [...(this.messages.get(roomId) ?? [])];
  }
}

export const defaultRooms = [
  { id: 1, name: 'General' },
  { id: 2, name: 'Alger → Constantine · Friday 08:00' },
  { id: 3, name: 'Oran → Tlemcen · Saturday 14:30' },
  { id: 99, name: 'Drivers only', members: [] as string[] },
];
