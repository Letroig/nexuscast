import crypto from 'crypto';

/**
 * In-memory room manager for NexusCast.
 * Handles rooms, participants, media states, screen share streams,
 * chat messages (with image attachments & emoji reactions), host roles,
 * and optional room passwords.
 */
export class RoomManager {
  constructor() {
    this.rooms = new Map();
    this.socketToRoom = new Map();
  }

  generateRoomCode() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let code = '';
    for (let i = 0; i < 6; i++) {
      code += chars[crypto.randomInt(0, chars.length)];
    }
    return this.rooms.has(code) ? this.generateRoomCode() : code;
  }

  sanitizeCode(raw) {
    return String(raw || '')
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9_-]/g, '')
      .slice(0, 24);
  }

  createOrGetRoom({ code, name, password, isPublic = false, maxUsers = 12, hostSocketId }) {
    const roomCode = this.sanitizeCode(code) || this.generateRoomCode();
    if (this.rooms.has(roomCode)) {
      return { room: this.rooms.get(roomCode), created: false };
    }

    const room = {
      code: roomCode,
      name: String(name || `Sala ${roomCode}`).trim().slice(0, 48),
      passwordHash: password ? this.hashPassword(password) : null,
      hasPassword: Boolean(password),
      isPublic: Boolean(isPublic),
      maxUsers: Math.min(Math.max(Number(maxUsers) || 12, 2), 20),
      hostId: hostSocketId,
      createdAt: Date.now(),
      participants: new Map(), // socketId -> user object
      messages: [], // last 150 chat messages
    };

    this.rooms.set(roomCode, room);
    return { room, created: true };
  }

  hashPassword(pw) {
    return crypto.createHash('sha256').update(String(pw)).digest('hex');
  }

  verifyPassword(room, password) {
    if (!room.passwordHash) return true;
    if (!password) return false;
    return room.passwordHash === this.hashPassword(password);
  }

  joinRoom(socketId, { code, name, password, isPublic, user }) {
    const roomCode = this.sanitizeCode(code);
    let room = roomCode ? this.rooms.get(roomCode) : null;
    let created = false;

    if (!room) {
      const res = this.createOrGetRoom({
        code: roomCode || undefined,
        name: name || (roomCode ? `Sala ${roomCode}` : undefined),
        password,
        isPublic,
        hostSocketId: socketId,
      });
      room = res.room;
      created = res.created;
    } else {
      if (!this.verifyPassword(room, password)) {
        return { error: 'WRONG_PASSWORD', message: 'Senha incorreta para esta sala.' };
      }
      if (room.participants.size >= room.maxUsers) {
        return { error: 'ROOM_FULL', message: `A sala está cheia (máximo ${room.maxUsers} pessoas).` };
      }
    }

    // Leave any previous room first
    if (this.socketToRoom.has(socketId)) {
      this.leaveRoom(socketId);
    }

    const cleanName = String(user?.name || 'Amigo').trim().slice(0, 28) || 'Amigo';
    const participant = {
      id: socketId,
      name: cleanName,
      avatarColor: String(user?.avatarColor || '#5865F2').slice(0, 24),
      avatarEmoji: String(user?.avatarEmoji || '').slice(0, 8),
      platform: String(user?.platform || 'web').slice(0, 24),
      joinedAt: Date.now(),
      isHost: room.hostId === socketId || room.participants.size === 0,
      media: {
        micMuted: Boolean(user?.micMuted ?? false),
        deafened: Boolean(user?.deafened ?? false),
        cameraOn: false,
        screenSharing: false,
        screenInfo: null, // { resolution, fps, hasAudio, label }
        speaking: false,
      },
    };

    if (room.participants.size === 0) {
      room.hostId = socketId;
      participant.isHost = true;
    }

    room.participants.set(socketId, participant);
    this.socketToRoom.set(socketId, room.code);

    return {
      room,
      participant,
      created,
      snapshot: this.getRoomSnapshot(room),
    };
  }

  leaveRoom(socketId) {
    const code = this.socketToRoom.get(socketId);
    if (!code) return null;

    this.socketToRoom.delete(socketId);
    const room = this.rooms.get(code);
    if (!room) return null;

    const removed = room.participants.get(socketId);
    room.participants.delete(socketId);

    let newHostId = null;
    if (room.participants.size === 0) {
      this.rooms.delete(code);
      return { code, removed, roomDeleted: true, newHostId: null };
    }

    if (room.hostId === socketId) {
      const next = room.participants.values().next().value;
      if (next) {
        room.hostId = next.id;
        next.isHost = true;
        newHostId = next.id;
      }
    }

    return { code, removed, roomDeleted: false, newHostId, room };
  }

  updateMediaState(socketId, patch) {
    const room = this.getRoomBySocket(socketId);
    if (!room) return null;
    const p = room.participants.get(socketId);
    if (!p) return null;

    p.media = {
      ...p.media,
      ...patch,
    };
    return { room, participant: p };
  }

  addMessage(socketId, { text, image, replyTo }) {
    const room = this.getRoomBySocket(socketId);
    if (!room) return null;
    const sender = room.participants.get(socketId);
    if (!sender) return null;

    const cleanText = String(text || '').trim().slice(0, 2000);
    // Allow base64 compressed images up to ~2.2MB
    const cleanImage =
      typeof image === 'string' && image.startsWith('data:image/') && image.length < 3_000_000
        ? image
        : null;

    if (!cleanText && !cleanImage) return null;

    const msg = {
      id: crypto.randomUUID(),
      senderId: sender.id,
      senderName: sender.name,
      senderColor: sender.avatarColor,
      senderEmoji: sender.avatarEmoji,
      text: cleanText,
      image: cleanImage,
      replyTo: replyTo || null,
      reactions: {}, // emoji -> [userId, ...]
      timestamp: Date.now(),
      type: 'user',
    };

    room.messages.push(msg);
    if (room.messages.length > 150) {
      room.messages.shift();
    }

    return { room, message: msg };
  }

  addSystemMessage(room, text) {
    const msg = {
      id: crypto.randomUUID(),
      text,
      timestamp: Date.now(),
      type: 'system',
    };
    room.messages.push(msg);
    if (room.messages.length > 150) {
      room.messages.shift();
    }
    return msg;
  }

  toggleReaction(socketId, { messageId, emoji }) {
    const room = this.getRoomBySocket(socketId);
    if (!room) return null;
    const msg = room.messages.find((m) => m.id === messageId);
    if (!msg || !emoji) return null;

    const safeEmoji = String(emoji).slice(0, 8);
    if (!msg.reactions[safeEmoji]) {
      msg.reactions[safeEmoji] = [];
    }
    const idx = msg.reactions[safeEmoji].indexOf(socketId);
    if (idx >= 0) {
      msg.reactions[safeEmoji].splice(idx, 1);
      if (msg.reactions[safeEmoji].length === 0) {
        delete msg.reactions[safeEmoji];
      }
    } else {
      msg.reactions[safeEmoji].push(socketId);
    }

    return { room, messageId: msg.id, reactions: msg.reactions };
  }

  getRoomBySocket(socketId) {
    const code = this.socketToRoom.get(socketId);
    return code ? this.rooms.get(code) : null;
  }

  getRoomSnapshot(room) {
    return {
      code: room.code,
      name: room.name,
      hasPassword: room.hasPassword,
      isPublic: room.isPublic,
      maxUsers: room.maxUsers,
      hostId: room.hostId,
      createdAt: room.createdAt,
      participants: Array.from(room.participants.values()),
      messages: room.messages,
    };
  }

  listPublicRooms() {
    const list = [];
    for (const room of this.rooms.values()) {
      if (room.isPublic) {
        list.push({
          code: room.code,
          name: room.name,
          hasPassword: room.hasPassword,
          count: room.participants.size,
          maxUsers: room.maxUsers,
          activeStreams: Array.from(room.participants.values()).filter(
            (p) => p.media.screenSharing
          ).length,
        });
      }
    }
    return list;
  }

  getStats() {
    let totalUsers = 0;
    let totalStreams = 0;
    for (const room of this.rooms.values()) {
      totalUsers += room.participants.size;
      for (const p of room.participants.values()) {
        if (p.media.screenSharing) totalStreams++;
      }
    }
    return {
      rooms: this.rooms.size,
      users: totalUsers,
      activeStreams: totalStreams,
    };
  }
}
