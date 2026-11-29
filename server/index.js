import express from "express";
import http from "http";
import path from "path";
import { fileURLToPath } from "url";
import { Server } from "socket.io";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const app = express();
app.use(express.static(path.join(__dirname, "..", "client")));
const PORT = process.env.PORT || 3000;
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: "*" } });

const MAX_PLAYERS = 4;
const HAND_SIZE = 5;
const rooms = {};

function createDeck() {
  const suits = ["♠", "♥", "♦", "♣"];
  const ranks = ["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"];
  const deck = [];
  for (const s of suits) {
    for (const r of ranks) {
      deck.push({ suit: s, rank: r });
    }
  }
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

// Each player only receives their own hand, so opponents can't peek.
function viewFor(room, roomId, playerId) {
  const ids = Object.keys(room.players);
  return {
    roomId,
    status: room.status,
    youId: playerId,
    currentTurn: room.currentTurn,
    winner: room.winner,
    players: ids.map((id) => ({
      id,
      name: room.players[id].name,
      handCount: room.players[id].hand.length,
    })),
    hand: room.players[playerId].hand,
    topCard: room.discardPile[room.discardPile.length - 1] || null,
    deckCount: room.deck.length,
  };
}

function broadcast(roomId) {
  const room = rooms[roomId];
  if (!room) return;
  for (const id of Object.keys(room.players)) {
    io.to(id).emit("stateUpdate", viewFor(room, roomId, id));
  }
}

io.on("connection", (socket) => {
  socket.on("joinGame", ({ roomId, name } = {}) => {
    const cleanRoom = String(roomId || "").trim().slice(0, 30);
    const cleanName = String(name || "").trim().slice(0, 20) || "Player";
    if (!cleanRoom) {
      socket.emit("errorMessage", "Enter a room code to join.");
      return;
    }
    if (socket.data.roomId) return; // already in a room

    if (!rooms[cleanRoom]) {
      rooms[cleanRoom] = {
        players: {},
        deck: [],
        discardPile: [],
        currentTurn: null,
        status: "waiting",
        winner: null,
      };
    }
    const room = rooms[cleanRoom];

    if (Object.keys(room.players).length >= MAX_PLAYERS) {
      socket.emit("errorMessage", "That room is full. Try a different room code.");
      return;
    }
    if (room.status === "playing") {
      socket.emit("errorMessage", "That game already started. Try a different room code.");
      return;
    }

    room.players[socket.id] = { hand: [], name: cleanName };
    socket.data.roomId = cleanRoom;
    socket.join(cleanRoom);

    if (Object.keys(room.players).length >= 2 && room.status === "waiting") {
      room.deck = createDeck();
      room.discardPile = [];
      room.winner = null;
      for (const playerId of Object.keys(room.players)) {
        room.players[playerId].hand = room.deck.splice(0, HAND_SIZE);
      }
      room.currentTurn = Object.keys(room.players)[0];
      room.status = "playing";
    }

    broadcast(cleanRoom);
  });

  socket.on("playCard", ({ cardIndex } = {}) => {
    const roomId = socket.data.roomId;
    const room = rooms[roomId];
    if (!room || room.status !== "playing" || room.currentTurn !== socket.id) return;

    const player = room.players[socket.id];
    if (!Number.isInteger(cardIndex) || cardIndex < 0 || cardIndex >= player.hand.length) return;

    const [card] = player.hand.splice(cardIndex, 1);
    room.discardPile.push(card);

    // Placeholder win rule: first player to empty their hand wins.
    if (player.hand.length === 0) {
      room.status = "finished";
      room.winner = socket.id;
      room.currentTurn = null;
    } else {
      const ids = Object.keys(room.players);
      const idx = ids.indexOf(socket.id);
      room.currentTurn = ids[(idx + 1) % ids.length];
    }

    broadcast(roomId);
  });

  socket.on("disconnect", () => {
    const roomId = socket.data.roomId;
    const room = rooms[roomId];
    if (!room) return;

    delete room.players[socket.id];

    if (Object.keys(room.players).length === 0) {
      delete rooms[roomId];
      return;
    }

    if (room.status === "playing" || room.status === "finished") {
      room.status = "waiting";
      room.currentTurn = null;
      room.winner = null;
      room.discardPile = [];
      room.deck = [];
      for (const id of Object.keys(room.players)) room.players[id].hand = [];
    }

    broadcast(roomId);
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`Server running on ${PORT}`));
