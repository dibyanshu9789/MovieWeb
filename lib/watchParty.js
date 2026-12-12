'use strict';

const rooms = new Map();

function getOrCreateRoom(rawCode) {
  const code = (rawCode || 'PHULERA-05').toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 20) || 'PHULERA-05';
  if (!rooms.has(code)) {
    rooms.set(code, {
      code,
      clients: new Set(),
      state: {
        episodeId: 'S05E01',
        playing: false,
        currentTime: 0,
        updatedAt: Date.now(),
        hostName: 'Sachiv Ji',
      },
      messages: [],
    });
  }
  return rooms.get(code);
}

function broadcast(room, eventName, payload) {
  const data = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const client of room.clients) {
    try {
      client.res.write(data);
    } catch {
      room.clients.delete(client);
    }
  }
}

function subscribeClient(roomCode, userName, res) {
  const room = getOrCreateRoom(roomCode);
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'Access-Control-Allow-Origin': '*',
  });

  const client = {
    id: Math.random().toString(36).slice(2, 10),
    userName: (userName || 'Guest').slice(0, 24),
    res,
  };
  room.clients.add(client);

  res.write(
    `event: init\ndata: ${JSON.stringify({
      code: room.code,
      state: room.state,
      messages: room.messages.slice(-40),
      viewers: room.clients.size,
    })}\n\n`
  );

  broadcast(room, 'presence', {
    viewers: room.clients.size,
    joined: client.userName,
  });

  const heartbeat = setInterval(() => {
    try {
      res.write(': ping\n\n');
    } catch {
      clearInterval(heartbeat);
    }
  }, 20000);

  return () => {
    clearInterval(heartbeat);
    room.clients.delete(client);
    broadcast(room, 'presence', {
      viewers: room.clients.size,
      left: client.userName,
    });
  };
}

function handleRoomAction(roomCode, body) {
  const room = getOrCreateRoom(roomCode);
  const type = body?.type;

  if (type === 'sync') {
    room.state = {
      episodeId: body.episodeId || room.state.episodeId,
      playing: Boolean(body.playing),
      currentTime: Number(body.currentTime) || 0,
      updatedAt: Date.now(),
      hostName: (body.sender || 'Host').slice(0, 24),
    };
    broadcast(room, 'sync', room.state);
    return { ok: true, state: room.state };
  }

  if (type === 'chat') {
    const text = String(body.text || '').trim().slice(0, 280);
    if (!text) return { ok: false, error: 'Empty message' };
    const msg = {
      id: Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
      sender: String(body.sender || 'Viewer').slice(0, 24),
      text,
      createdAt: new Date().toISOString(),
    };
    room.messages.push(msg);
    if (room.messages.length > 100) room.messages.shift();
    broadcast(room, 'chat', msg);
    return { ok: true, message: msg };
  }

  if (type === 'reaction') {
    const emoji = String(body.emoji || '🔥').slice(0, 8);
    const payload = {
      emoji,
      sender: String(body.sender || 'Viewer').slice(0, 24),
      at: Date.now(),
    };
    broadcast(room, 'reaction', payload);
    return { ok: true, reaction: payload };
  }

  return { ok: false, error: 'Unknown action type' };
}

module.exports = {
  subscribeClient,
  handleRoomAction,
  getOrCreateRoom,
};
