const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static(path.join(__dirname, 'public')));

const rooms = new Map();

// ── HELPERS ──
function genCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return Array.from({ length: 6 }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
}

function createDeck() {
  const suits = ['♠', '♥', '♦', '♣'];
  const deck = [];
  for (const suit of suits) {
    for (let v = 1; v <= 9; v++) {
      deck.push({ value: v, suit, id: `${v}${suit}` });
    }
  }
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

function extractPairs(hand) {
  const pairs = [];
  const used = new Set();
  for (let i = 0; i < hand.length; i++) {
    if (used.has(i)) continue;
    for (let j = i + 1; j < hand.length; j++) {
      if (used.has(j)) continue;
      if (hand[i].value + hand[j].value === 10) {
        pairs.push([hand[i], hand[j]]);
        used.add(i); used.add(j);
        break;
      }
    }
  }
  const pairIds = new Set(pairs.flat().map(c => c.id));
  return { pairs, remaining: hand.filter(c => !pairIds.has(c.id)) };
}

function stateFor(room, playerId) {
  const player = room.players.find(p => p.id === playerId);
  const currentPlayer = room.currentIdx !== null ? room.players[room.currentIdx] : null;
  return {
    roomCode: room.code,
    myId: playerId,
    myHand: player ? player.hand : [],
    myPairs: player ? player.pairs : [],
    players: room.players.map(p => ({
      id: p.id, name: p.name, emoji: p.emoji,
      handCount: p.hand.length, pairCount: p.pairs.length,
      isHost: p.id === room.hostId, isBot: !!p.isBot,
      isCurrent: currentPlayer && currentPlayer.id === p.id
    })),
    lakeSize: room.lake.length,
    phase: room.phase, turnPhase: room.turnPhase,
    afterPairCheck: room.afterPairCheck || null,
    currentPlayerId: currentPlayer ? currentPlayer.id : null,
    pendingAsk: room.pendingAsk ? { askerId: room.pendingAsk.askerId, targetId: room.pendingAsk.targetId, cardValue: room.pendingAsk.cardValue } : null,
    drawnCards: room.phase === 'draw_for_first' ? room.drawnCards : null,
    log: room.log.slice(-10),
    isHost: room.hostId === playerId,
    isSolo: room.isSolo || false,
    initialReadyCount: room.phase === 'initial_check' ? room.players.filter(p => p.initialReady).length : null,
    playerCount: room.players.length
  };
}

function broadcast(room) {
  room.players.forEach(p => {
    if (!p.isBot) io.to(p.id).emit('state', stateFor(room, p.id));
  });
}

function findRoom(playerId) {
  for (const room of rooms.values()) {
    if (room.players.some(p => p.id === playerId)) return room;
  }
  return null;
}

function nextTurn(room) {
  const n = room.players.length;
  let attempts = 0;
  do {
    room.currentIdx = (room.currentIdx + 1) % n;
    attempts++;
  } while (room.players[room.currentIdx].hand.length === 0 && attempts <= n);

  room.turnPhase = 'ask';
  const cur = room.players[room.currentIdx];
  room.log.push(`${cur.emoji} ${cur.name}'s turn!`);
  broadcast(room);
  io.to(room.code).emit('turn_start', { playerId: cur.id, playerName: cur.name, playerEmoji: cur.emoji });
  if (cur.isBot) setTimeout(() => botAsk(room, cur), botDelay());
}

function checkGameOver(room) {
  const anyEmpty = room.players.some(p => p.hand.length === 0);
  const lakeEmpty = room.lake.length === 0;
  if (!anyEmpty && !lakeEmpty) return false;

  room.phase = 'gameover';
  const scores = room.players
    .map(p => ({ id: p.id, name: p.name, emoji: p.emoji, pairs: p.pairs.length }))
    .sort((a, b) => b.pairs - a.pairs);

  room.log.push(`Game over! ${scores[0].emoji} ${scores[0].name} wins with ${scores[0].pairs} pair${scores[0].pairs !== 1 ? 's' : ''}!`);
  broadcast(room);
  io.to(room.code).emit('game_over', { scores, winner: scores[0] });
  return true;
}

// ── BOT LOGIC ──
const BOT_PERSONAS = [
  { id: 'bot-1', name: 'Chip',  emoji: '🤖' },
  { id: 'bot-2', name: 'Turbo', emoji: '🦾' },
  { id: 'bot-3', name: 'Byte',  emoji: '💻' }
];

function botDelay(base = 1000) {
  return base + Math.floor(Math.random() * 600);
}

function processDrawForFirst(room, playerId) {
  if (room.phase !== 'draw_for_first' || room.drawnCards[playerId]) return;
  const suits = ['♠', '♥', '♦', '♣'];
  const value = Math.floor(Math.random() * 9) + 1;
  const suit = suits[Math.floor(Math.random() * suits.length)];
  room.drawnCards[playerId] = { value, suit };

  const player = room.players.find(p => p.id === playerId);
  const dispVal = value === 1 ? 'Ace' : value;
  room.log.push(`${player.emoji} ${player.name} drew a ${dispVal}${suit}`);

  const allDrawn = room.players.every(p => room.drawnCards[p.id]);
  if (allDrawn) {
    let minVal = Infinity;
    room.players.forEach(p => { if (room.drawnCards[p.id].value < minVal) minVal = room.drawnCards[p.id].value; });
    const tied = room.players.filter(p => room.drawnCards[p.id].value === minVal);
    const first = tied[Math.floor(Math.random() * tied.length)];
    const firstDisp = minVal === 1 ? 'Ace' : minVal;
    room.log.push(`${first.emoji} ${first.name} drew the lowest (${firstDisp}) — they go first!`);

    broadcast(room);
    io.to(room.code).emit('draw_for_first_result', {
      drawnCards: room.drawnCards,
      winnerId: first.id, winnerName: first.name, winnerEmoji: first.emoji, winnerValue: minVal
    });

    setTimeout(() => {
      room.lake = createDeck();
      room.players.forEach(p => {
        p.hand = []; p.pairs = []; p.initialReady = false;
        for (let i = 0; i < 5; i++) { if (room.lake.length) p.hand.push(room.lake.pop()); }
      });
      room.currentIdx = room.players.indexOf(first);
      room.phase = 'initial_check';
      room.turnPhase = null;
      room.log.push('Cards dealt! Check your hand for pairs that add up to 10!');
      broadcast(room);
      room.players.filter(p => p.isBot).forEach((bot, i) => {
        setTimeout(() => botInitialCheck(room, bot), botDelay(600 + i * 300));
      });
    }, 2600);
  } else {
    broadcast(room);
    io.to(room.code).emit('draw_for_first_result', { drawnCards: room.drawnCards, winnerId: null });
    // Trigger any remaining bot draws with staggered delays
    room.players.filter(p => p.isBot && !room.drawnCards[p.id]).forEach((bot, i) => {
      setTimeout(() => processDrawForFirst(room, bot.id), botDelay(400 + i * 300));
    });
  }
}

function botInitialCheck(room, bot) {
  if (room.phase !== 'initial_check' || bot.initialReady) return;
  const { pairs, remaining } = extractPairs(bot.hand);
  pairs.forEach(pair => bot.pairs.push(pair));
  bot.hand = remaining;
  while (bot.hand.length < 5 && room.lake.length > 0) bot.hand.push(room.lake.pop());

  bot.initialReady = true;
  const pc = bot.pairs.length;
  room.log.push(pc > 0
    ? `${bot.emoji} ${bot.name} found ${pc} pair${pc !== 1 ? 's' : ''}!`
    : `${bot.emoji} ${bot.name} checked their hand.`);

  const allReady = room.players.every(p => p.initialReady);
  if (allReady) {
    room.phase = 'playing';
    room.turnPhase = 'ask';
    const first = room.players[room.currentIdx];
    room.log.push(`Everyone ready! ${first.emoji} ${first.name} goes first!`);
    broadcast(room);
    io.to(room.code).emit('turn_start', { playerId: first.id, playerName: first.name, playerEmoji: first.emoji });
    if (first.isBot) setTimeout(() => botAsk(room, first), botDelay());
  } else {
    broadcast(room);
    const readyCount = room.players.filter(p => p.initialReady).length;
    io.to(room.code).emit('player_checked_in', { readyCount, total: room.players.length, playerName: bot.name, playerEmoji: bot.emoji });
  }
}

function botAsk(room, bot) {
  if (room.phase !== 'playing' || room.turnPhase !== 'ask') return;
  if (room.players[room.currentIdx]?.id !== bot.id) return;
  if (bot.hand.length === 0) { nextTurn(room); return; }

  const targets = room.players.filter(p => p.id !== bot.id && p.hand.length > 0);
  if (targets.length === 0) { if (!checkGameOver(room)) nextTurn(room); return; }

  const target = targets[Math.floor(Math.random() * targets.length)];
  const askedCard = bot.hand[Math.floor(Math.random() * bot.hand.length)];
  const needed = 10 - askedCard.value;
  const dispValue = needed === 1 ? 'Ace' : String(needed);

  room.pendingAsk = { askerId: bot.id, targetId: target.id, cardValue: needed };
  room.turnPhase = 'waiting_response';
  room.log.push(`${bot.emoji} ${bot.name} asks ${target.emoji} ${target.name} for a ${dispValue}…`);
  broadcast(room);

  if (target.isBot) {
    setTimeout(() => botRespondToAsk(room), botDelay(800));
  } else {
    io.to(target.id).emit('hand_check_request', {
      fromId: bot.id, fromName: bot.name, fromEmoji: bot.emoji, cardValue: needed
    });
  }
}

function botRespondToAsk(room) {
  if (!room.pendingAsk || room.turnPhase !== 'waiting_response') return;
  const { askerId, targetId, cardValue } = room.pendingAsk;
  room.pendingAsk = null;

  const asker = room.players.find(p => p.id === askerId);
  const target = room.players.find(p => p.id === targetId);
  if (!asker || !target) return;

  const dispValue = cardValue === 1 ? 'Ace' : String(cardValue);
  const actualIdx = target.hand.findIndex(c => c.value === cardValue);

  if (actualIdx !== -1) {
    const card = target.hand.splice(actualIdx, 1)[0];
    asker.hand.push(card);
    room.log.push(`${target.emoji} ${target.name} hands over a ${dispValue}. Got it! ✅`);
    room.turnPhase = 'pair_check';
    room.afterPairCheck = 'ask';
    broadcast(room);
    io.to(room.code).emit('ask_result', {
      success: true,
      fromId: asker.id, fromName: asker.name, fromEmoji: asker.emoji,
      toId: target.id, toName: target.name, toEmoji: target.emoji, cardValue
    });
    if (asker.isBot) setTimeout(() => botSubmitPairs(room, asker), botDelay(700));
  } else {
    room.log.push(`${asker.emoji} ${asker.name} asked ${target.emoji} ${target.name} for a ${dispValue}... Go Fish! 🐟`);
    room.turnPhase = 'draw';
    broadcast(room);
    io.to(room.code).emit('ask_result', {
      success: false,
      fromId: asker.id, fromName: asker.name, fromEmoji: asker.emoji,
      toId: target.id, toName: target.name, toEmoji: target.emoji, cardValue
    });
    if (asker.isBot) setTimeout(() => botDraw(room, asker), botDelay(700));
  }
}

function botDraw(room, bot) {
  if (room.phase !== 'playing' || room.turnPhase !== 'draw') return;
  if (room.players[room.currentIdx]?.id !== bot.id) return;

  if (room.lake.length === 0) { if (!checkGameOver(room)) nextTurn(room); return; }

  const card = room.lake.pop();
  bot.hand.push(card);
  room.log.push(`${bot.emoji} ${bot.name} drew from the deck.`);
  room.turnPhase = 'pair_check';
  room.afterPairCheck = 'next';
  broadcast(room);
  io.to(room.code).emit('drew_card', { playerId: bot.id, card: { value: card.value, suit: card.suit } });
  setTimeout(() => botSubmitPairs(room, bot), botDelay(600));
}

function botSubmitPairs(room, bot) {
  if (room.phase !== 'playing' || room.turnPhase !== 'pair_check') return;
  if (room.players[room.currentIdx]?.id !== bot.id) return;

  const prevCount = bot.pairs.length;
  const { pairs: foundPairs } = extractPairs(bot.hand);

  foundPairs.forEach(([c1, c2]) => {
    const idx1 = bot.hand.findIndex(c => c.id === c1.id);
    const idx2 = bot.hand.findIndex(c => c.id === c2.id);
    if (idx1 === -1 || idx2 === -1) return;
    bot.pairs.push([c1, c2]);
    const [hi, lo] = idx1 > idx2 ? [idx1, idx2] : [idx2, idx1];
    bot.hand.splice(hi, 1); bot.hand.splice(lo, 1);
  });

  const newPairs = bot.pairs.slice(prevCount);
  if (newPairs.length > 0) {
    room.log.push(`${bot.emoji} ${bot.name} found ${newPairs.length} pair${newPairs.length !== 1 ? 's' : ''}! 🎉`);
    broadcast(room);
    io.to(room.code).emit('pair_made', {
      playerId: bot.id, playerName: bot.name, playerEmoji: bot.emoji,
      pairs: newPairs, pairCount: bot.pairs.length
    });
    if (checkGameOver(room)) return;
  } else {
    room.log.push(`${bot.emoji} ${bot.name} found no pairs.`);
  }

  const after = room.afterPairCheck;
  room.afterPairCheck = null;
  if (after === 'ask') {
    room.turnPhase = 'ask';
    broadcast(room);
    setTimeout(() => botAsk(room, bot), botDelay());
  } else {
    nextTurn(room);
  }
}

// ── SOCKET HANDLERS ──
io.on('connection', (socket) => {

  socket.on('create_room', ({ name, emoji }) => {
    const code = genCode();
    rooms.set(code, {
      code, hostId: socket.id, isSolo: false,
      players: [{ id: socket.id, name, emoji, hand: [], pairs: [] }],
      lake: [], currentIdx: null, phase: 'lobby',
      turnPhase: null, pendingAsk: null, drawnCards: {}, log: []
    });
    socket.join(code);
    socket.emit('joined', { code, myId: socket.id });
    broadcast(rooms.get(code));
  });

  socket.on('create_solo_room', ({ name, emoji, botCount }) => {
    const bots = BOT_PERSONAS.slice(0, Math.min(botCount, 3)).map(b => ({
      ...b, hand: [], pairs: [], isBot: true, initialReady: false
    }));
    const code = genCode();
    const room = {
      code, hostId: socket.id, isSolo: true,
      players: [{ id: socket.id, name, emoji, hand: [], pairs: [], initialReady: false }, ...bots],
      lake: [], currentIdx: null, phase: 'draw_for_first',
      turnPhase: null, pendingAsk: null, drawnCards: {},
      log: ['Draw a card — lowest number goes first! Ace is lowest.']
    };
    rooms.set(code, room);
    socket.join(code);
    socket.emit('joined', { code, myId: socket.id, isSolo: true });
    broadcast(room);
    io.to(socket.id).emit('game_started', {});
    // Stagger bot draws
    bots.forEach((bot, i) => {
      setTimeout(() => processDrawForFirst(room, bot.id), botDelay(800 + i * 400));
    });
  });

  socket.on('join_room', ({ code, name, emoji }) => {
    const room = rooms.get(code.toUpperCase());
    if (!room) return socket.emit('err', 'Room not found. Check the code and try again!');
    if (room.phase !== 'lobby') return socket.emit('err', 'That game has already started!');
    if (room.players.length >= 4) return socket.emit('err', 'Room is full (max 4 players)!');

    room.players.push({ id: socket.id, name, emoji, hand: [], pairs: [] });
    socket.join(code);
    socket.emit('joined', { code, myId: socket.id });
    room.log.push(`${emoji} ${name} joined the room!`);
    broadcast(room);
    io.to(code).emit('player_joined', { name, emoji });
  });

  socket.on('start_game', () => {
    const room = findRoom(socket.id);
    if (!room || room.hostId !== socket.id) return;
    if (room.players.length < 2) return socket.emit('err', 'Need at least 2 players to start!');

    room.drawnCards = {};
    room.currentIdx = null;
    room.phase = 'draw_for_first';
    room.turnPhase = null;
    room.log = ['Draw a card — lowest number goes first! Ace is lowest.'];

    broadcast(room);
    io.to(room.code).emit('game_started', {});
  });

  socket.on('draw_for_first_card', () => {
    const room = findRoom(socket.id);
    if (!room || room.phase !== 'draw_for_first') return;
    processDrawForFirst(room, socket.id);
  });

  socket.on('ask', ({ targetId, cardValue }) => {
    const room = findRoom(socket.id);
    if (!room || room.phase !== 'playing' || room.turnPhase !== 'ask') return;
    const current = room.players[room.currentIdx];
    if (current.id !== socket.id) return socket.emit('err', "It's not your turn!");

    const target = room.players.find(p => p.id === targetId);
    if (!target || target.id === socket.id) return;

    const pairValue = 10 - cardValue;
    const canAsk = cardValue === 5
      ? current.hand.some(c => c.value === 5)
      : current.hand.some(c => c.value === pairValue);
    if (!canAsk) return socket.emit('err', `You need a ${pairValue} in your hand to ask for a ${cardValue}!`);

    const dispValue = cardValue === 1 ? 'Ace' : String(cardValue);
    room.pendingAsk = { askerId: socket.id, targetId, cardValue };
    room.turnPhase = 'waiting_response';
    room.log.push(`${current.emoji} ${current.name} asks ${target.emoji} ${target.name} for a ${dispValue}…`);
    broadcast(room);

    if (target.isBot) {
      setTimeout(() => botRespondToAsk(room), botDelay(1000));
    } else {
      io.to(targetId).emit('hand_check_request', {
        fromId: current.id, fromName: current.name, fromEmoji: current.emoji, cardValue
      });
    }
  });

  socket.on('ask_response', ({ hasCard, cardId }) => {
    const room = findRoom(socket.id);
    if (!room || !room.pendingAsk || room.turnPhase !== 'waiting_response') return;
    if (socket.id !== room.pendingAsk.targetId) return;

    const { askerId, targetId, cardValue } = room.pendingAsk;
    room.pendingAsk = null;

    const asker = room.players.find(p => p.id === askerId);
    const target = room.players.find(p => p.id === targetId);
    const dispValue = cardValue === 1 ? 'Ace' : String(cardValue);
    const actualIdx = target.hand.findIndex(c => c.value === cardValue);

    if (!hasCard) {
      if (actualIdx !== -1) {
        const card = target.hand.splice(actualIdx, 1)[0];
        asker.hand.push(card);
        room.log.push(`${target.emoji} ${target.name} said Go Fish but had a ${dispValue}! Caught! 😅`);
        room.turnPhase = 'pair_check';
        room.afterPairCheck = 'ask';
        broadcast(room);
        io.to(room.code).emit('ask_result', {
          success: true, cheatCaught: true,
          fromId: asker.id, fromName: asker.name, fromEmoji: asker.emoji,
          toId: target.id, toName: target.name, toEmoji: target.emoji, cardValue
        });
        if (asker.isBot) setTimeout(() => botSubmitPairs(room, asker), botDelay(700));
      } else {
        room.log.push(`${asker.emoji} ${asker.name} asked ${target.emoji} ${target.name} for a ${dispValue}... Go Fish! 🐟`);
        room.turnPhase = 'draw';
        broadcast(room);
        io.to(room.code).emit('ask_result', {
          success: false,
          fromId: asker.id, fromName: asker.name, fromEmoji: asker.emoji,
          toId: target.id, toName: target.name, toEmoji: target.emoji, cardValue
        });
        if (asker.isBot) setTimeout(() => botDraw(room, asker), botDelay(700));
      }
    } else {
      const cardIdx = cardId
        ? target.hand.findIndex(c => c.id === cardId && c.value === cardValue)
        : actualIdx;
      if (cardIdx === -1) {
        room.log.push(`${asker.emoji} ${asker.name} asked ${target.emoji} ${target.name} for a ${dispValue}... Go Fish! 🐟`);
        room.turnPhase = 'draw';
        broadcast(room);
        io.to(room.code).emit('ask_result', {
          success: false,
          fromId: asker.id, fromName: asker.name, fromEmoji: asker.emoji,
          toId: target.id, toName: target.name, toEmoji: target.emoji, cardValue
        });
        if (asker.isBot) setTimeout(() => botDraw(room, asker), botDelay(700));
        return;
      }
      const card = target.hand.splice(cardIdx, 1)[0];
      asker.hand.push(card);
      room.log.push(`${asker.emoji} ${asker.name} asked ${target.emoji} ${target.name} for a ${dispValue}... Got it! ✅`);
      room.turnPhase = 'pair_check';
      room.afterPairCheck = 'ask';
      broadcast(room);
      io.to(room.code).emit('ask_result', {
        success: true,
        fromId: asker.id, fromName: asker.name, fromEmoji: asker.emoji,
        toId: target.id, toName: target.name, toEmoji: target.emoji, cardValue
      });
      if (asker.isBot) setTimeout(() => botSubmitPairs(room, asker), botDelay(700));
    }
  });

  socket.on('player_ready', ({ pairIds }) => {
    const room = findRoom(socket.id);
    if (!room || room.phase !== 'initial_check') return;
    const player = room.players.find(p => p.id === socket.id);
    if (!player || player.initialReady) return;

    pairIds.forEach(([id1, id2]) => {
      const idx1 = player.hand.findIndex(c => c.id === id1);
      const idx2 = player.hand.findIndex(c => c.id === id2);
      if (idx1 === -1 || idx2 === -1 || idx1 === idx2) return;
      const c1 = player.hand[idx1]; const c2 = player.hand[idx2];
      if (c1.value + c2.value !== 10) return;
      player.pairs.push([c1, c2]);
      const [hi, lo] = idx1 > idx2 ? [idx1, idx2] : [idx2, idx1];
      player.hand.splice(hi, 1); player.hand.splice(lo, 1);
    });

    while (player.hand.length < 5 && room.lake.length > 0) player.hand.push(room.lake.pop());

    player.initialReady = true;
    const pc = player.pairs.length;
    room.log.push(pc > 0
      ? `${player.emoji} ${player.name} found ${pc} pair${pc !== 1 ? 's' : ''}!`
      : `${player.emoji} ${player.name} checked their hand.`);

    const allReady = room.players.every(p => p.initialReady);
    if (allReady) {
      // currentIdx already set by draw_for_first
      room.phase = 'playing';
      room.turnPhase = 'ask';
      const first = room.players[room.currentIdx];
      room.log.push(`Everyone ready! ${first.emoji} ${first.name} goes first!`);
      broadcast(room);
      io.to(room.code).emit('turn_start', { playerId: first.id, playerName: first.name, playerEmoji: first.emoji });
      if (first.isBot) setTimeout(() => botAsk(room, first), botDelay());
    } else {
      broadcast(room);
      const readyCount = room.players.filter(p => p.initialReady).length;
      io.to(room.code).emit('player_checked_in', { readyCount, total: room.players.length, playerName: player.name, playerEmoji: player.emoji });
    }
  });

  socket.on('draw', () => {
    const room = findRoom(socket.id);
    if (!room || room.phase !== 'playing' || room.turnPhase !== 'draw') return;
    const current = room.players[room.currentIdx];
    if (current.id !== socket.id) return;

    if (room.lake.length === 0) {
      room.log.push(`${current.emoji} ${current.name} tried to draw but the lake is empty!`);
      if (!checkGameOver(room)) nextTurn(room);
      return;
    }

    const card = room.lake.pop();
    current.hand.push(card);
    room.log.push(`${current.emoji} ${current.name} drew from the deck.`);
    room.turnPhase = 'pair_check';
    room.afterPairCheck = 'next';
    broadcast(room);
    io.to(room.code).emit('drew_card', { playerId: current.id, card: { value: card.value, suit: card.suit } });
  });

  socket.on('submit_pairs', ({ pairIds }) => {
    const room = findRoom(socket.id);
    if (!room || room.phase !== 'playing' || room.turnPhase !== 'pair_check') return;
    const current = room.players[room.currentIdx];
    if (!current || current.id !== socket.id) return;

    const prevCount = current.pairs.length;
    pairIds.forEach(([id1, id2]) => {
      const idx1 = current.hand.findIndex(c => c.id === id1);
      const idx2 = current.hand.findIndex(c => c.id === id2);
      if (idx1 === -1 || idx2 === -1 || idx1 === idx2) return;
      const c1 = current.hand[idx1]; const c2 = current.hand[idx2];
      if (c1.value + c2.value !== 10) return;
      current.pairs.push([c1, c2]);
      const [hi, lo] = idx1 > idx2 ? [idx1, idx2] : [idx2, idx1];
      current.hand.splice(hi, 1); current.hand.splice(lo, 1);
    });

    const newPairs = current.pairs.slice(prevCount);
    if (newPairs.length > 0) {
      room.log.push(`${current.emoji} ${current.name} found ${newPairs.length} pair${newPairs.length !== 1 ? 's' : ''}! 🎉`);
      broadcast(room);
      io.to(room.code).emit('pair_made', {
        playerId: current.id, playerName: current.name, playerEmoji: current.emoji,
        pairs: newPairs, pairCount: current.pairs.length
      });
      if (checkGameOver(room)) return;
    } else {
      room.log.push(`${current.emoji} ${current.name} found no pairs.`);
    }

    const after = room.afterPairCheck;
    room.afterPairCheck = null;
    if (after === 'ask') { room.turnPhase = 'ask'; broadcast(room); }
    else nextTurn(room);
  });

  socket.on('disconnect', () => {
    const room = findRoom(socket.id);
    if (!room) return;
    const player = room.players.find(p => p.id === socket.id);
    if (!player) return;

    room.log.push(`${player.emoji} ${player.name} left the game.`);
    if (room.phase === 'lobby') {
      room.players = room.players.filter(p => p.id !== socket.id);
      if (room.players.length === 0) { rooms.delete(room.code); return; }
      if (room.hostId === socket.id) room.hostId = room.players[0].id;
    }
    broadcast(room);
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`\n🎣  Fishing for 10 is running!\n    Open http://localhost:${PORT} to play\n`));
