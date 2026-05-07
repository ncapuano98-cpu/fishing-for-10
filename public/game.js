const socket = io();

// ── SOUND SYSTEM ──
let soundEnabled = true;
let audioCtx = null;

function getAudioCtx() {
  if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  return audioCtx;
}

function playSound(type) {
  if (!soundEnabled) return;
  try {
    const ctx = getAudioCtx();
    if (ctx.state === 'suspended') ctx.resume();
    const note = (freq, start, dur, vol = 0.28, shape = 'sine') => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = shape;
      osc.connect(gain); gain.connect(ctx.destination);
      osc.frequency.setValueAtTime(freq, ctx.currentTime + start);
      gain.gain.setValueAtTime(vol, ctx.currentTime + start);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + start + dur);
      osc.start(ctx.currentTime + start);
      osc.stop(ctx.currentTime + start + dur + 0.01);
    };
    switch (type) {
      case 'card':   note(320, 0, 0.08, 0.2, 'triangle'); note(220, 0.06, 0.1, 0.15, 'triangle'); break;
      case 'turn':   note(440, 0, 0.1); note(528, 0.1, 0.14); break;
      case 'gofish': note(330, 0, 0.13); note(247, 0.11, 0.18); note(185, 0.26, 0.28); break;
      case 'got':    note(440, 0, 0.12); note(550, 0.1, 0.15); break;
      case 'pair':   note(523, 0, 0.12); note(659, 0.1, 0.12); note(784, 0.2, 0.18); note(1047, 0.32, 0.3, 0.22); break;
      case 'cheat':  note(220, 0, 0.12, 0.3, 'sawtooth'); note(165, 0.1, 0.22, 0.3, 'sawtooth'); break;
    }
  } catch (_) {}
}

// ── TTS SYSTEM ──
let ttsEnabled = false;

function speak(text) {
  if (!ttsEnabled || !window.speechSynthesis) return;
  window.speechSynthesis.cancel();
  const utt = new SpeechSynthesisUtterance(text);
  utt.rate = 1.05;
  window.speechSynthesis.speak(utt);
}

const state = {
  myId: null,
  roomCode: null,
  setupMode: null,
  playerEmoji: '🐠',
  selectedCardValue: null,
  gameState: null,
  botCount: 1
};

// Initial-check phase local state
const initCheck = {
  firstCard: null,
  foundPairs: [],
  submitted: false
};

// Mid-turn pair-check local state
const pairCheck = {
  firstCard: null,
  foundPairs: []
};

// ── SCREEN MANAGEMENT ──
const screens = {
  landing: document.getElementById('screen-landing'),
  setup: document.getElementById('screen-setup'),
  lobby: document.getElementById('screen-lobby'),
  game: document.getElementById('screen-game'),
  gameover: document.getElementById('screen-gameover')
};

function showScreen(name) {
  Object.values(screens).forEach(s => s.classList.remove('active'));
  screens[name].classList.add('active');
}

// ── EMOJI PICKER ──
const EMOJIS = ['🐠', '🐟', '🦈', '🐙', '🦑', '🦀', '🐚', '🐬', '🐋', '🦞', '🐡', '🦭', '⚓', '🎣', '🌊'];
const picker = document.getElementById('emoji-picker');
EMOJIS.forEach((emoji, i) => {
  const btn = document.createElement('button');
  btn.className = 'emoji-btn' + (i === 0 ? ' selected' : '');
  btn.textContent = emoji;
  btn.addEventListener('click', () => {
    picker.querySelectorAll('.emoji-btn').forEach(b => b.classList.remove('selected'));
    btn.classList.add('selected');
    state.playerEmoji = emoji;
  });
  picker.appendChild(btn);
});

// ── LANDING ──
document.getElementById('btn-create').addEventListener('click', () => {
  state.setupMode = 'create';
  document.getElementById('setup-title').textContent = '🏠 Create a Room';
  document.getElementById('room-code-section').style.display = 'none';
  document.getElementById('bot-count-section').style.display = 'none';
  document.getElementById('setup-error').style.display = 'none';
  showScreen('setup');
});
document.getElementById('btn-join').addEventListener('click', () => {
  state.setupMode = 'join';
  document.getElementById('setup-title').textContent = '🚪 Join a Room';
  document.getElementById('room-code-section').style.display = 'block';
  document.getElementById('bot-count-section').style.display = 'none';
  document.getElementById('setup-error').style.display = 'none';
  showScreen('setup');
});
document.getElementById('btn-solo').addEventListener('click', () => {
  state.setupMode = 'solo';
  document.getElementById('setup-title').textContent = '🤖 vs Computer';
  document.getElementById('room-code-section').style.display = 'none';
  document.getElementById('bot-count-section').style.display = 'block';
  document.getElementById('setup-error').style.display = 'none';
  showScreen('setup');
});

// Bot count picker
document.getElementById('bot-count-picker').addEventListener('click', e => {
  const btn = e.target.closest('.bot-count-btn');
  if (!btn) return;
  document.querySelectorAll('.bot-count-btn').forEach(b => b.classList.remove('selected'));
  btn.classList.add('selected');
  state.botCount = Number(btn.dataset.count);
});

// ── SETUP ──
document.getElementById('btn-back').addEventListener('click', () => showScreen('landing'));
document.getElementById('btn-play').addEventListener('click', () => {
  const name = document.getElementById('input-name').value.trim();
  if (!name) return showSetupError('Please enter your name!');
  if (state.setupMode === 'join') {
    const code = document.getElementById('input-code').value.trim().toUpperCase();
    if (code.length < 4) return showSetupError('Please enter a valid room code!');
    socket.emit('join_room', { code, name, emoji: state.playerEmoji });
  } else if (state.setupMode === 'solo') {
    socket.emit('create_solo_room', { name, emoji: state.playerEmoji, botCount: state.botCount });
  } else {
    socket.emit('create_room', { name, emoji: state.playerEmoji });
  }
});
document.getElementById('input-name').addEventListener('keydown', e => { if (e.key === 'Enter') document.getElementById('btn-play').click(); });
document.getElementById('input-code').addEventListener('keydown', e => { if (e.key === 'Enter') document.getElementById('btn-play').click(); });

function showSetupError(msg) {
  const el = document.getElementById('setup-error');
  el.textContent = msg;
  el.style.display = 'block';
}

// ── LOBBY ──
document.getElementById('lobby-code').addEventListener('click', () => {
  navigator.clipboard?.writeText(state.roomCode);
  toast('Room code copied! 📋', 'success');
});
document.getElementById('btn-start').addEventListener('click', () => socket.emit('start_game'));

// ── GAME OVER ──
document.getElementById('btn-play-again').addEventListener('click', () => showScreen('landing'));

// ── SOUND / TTS TOGGLES ──
document.getElementById('btn-sound').addEventListener('click', () => {
  soundEnabled = !soundEnabled;
  document.getElementById('btn-sound').classList.toggle('off', !soundEnabled);
  if (soundEnabled) playSound('turn');
});
document.getElementById('btn-tts').addEventListener('click', () => {
  ttsEnabled = !ttsEnabled;
  document.getElementById('btn-tts').classList.toggle('off', !ttsEnabled);
  if (ttsEnabled) speak('Text to speech on');
});

// ── INITIAL CHECK MODAL ──
document.getElementById('btn-ic-done').addEventListener('click', submitInitialPairs);

function showInitialCheckModal(hand) {
  initCheck.firstCard = null;
  initCheck.foundPairs = [];
  initCheck.submitted = false;
  renderInitialHand(hand);
  renderFoundPairs();
  document.getElementById('ic-feedback').textContent = '';
  document.getElementById('ic-feedback').className = 'ic-feedback';
  document.getElementById('ic-waiting').style.display = 'none';
  document.getElementById('btn-ic-done').disabled = false;
  document.getElementById('btn-ic-done').textContent = '✅ Done! Start Playing';
  document.getElementById('initial-check-modal').style.display = 'flex';
}

function renderInitialHand(hand) {
  const el = document.getElementById('ic-hand');
  el.innerHTML = '';
  if (!hand) return;
  hand.forEach(card => {
    const paired = initCheck.foundPairs.some(p => p[0].id === card.id || p[1].id === card.id);
    const isFirst = initCheck.firstCard && initCheck.firstCard.id === card.id;
    const wrap = document.createElement('div');
    wrap.className = 'ic-card-wrap';
    const cardEl = createCardEl(card, !paired);
    if (isFirst) cardEl.classList.add('selected');
    if (paired) cardEl.classList.add('paired');
    if (!paired) {
      cardEl.addEventListener('click', () => handleInitCardClick(card, hand));
    }
    wrap.appendChild(cardEl);
    el.appendChild(wrap);
  });
}

function handleInitCardClick(card, hand) {
  const fb = document.getElementById('ic-feedback');

  if (!initCheck.firstCard) {
    initCheck.firstCard = card;
    renderInitialHand(hand);
    const dispVal = card.value === 1 ? 'Ace' : card.value;
    fb.textContent = `Selected ${dispVal}${card.suit} — now pick its partner!`;
    fb.className = 'ic-feedback';
    return;
  }

  if (initCheck.firstCard.id === card.id) {
    initCheck.firstCard = null;
    renderInitialHand(hand);
    fb.textContent = '';
    fb.className = 'ic-feedback';
    return;
  }

  const sum = initCheck.firstCard.value + card.value;
  if (sum === 10) {
    initCheck.foundPairs.push([initCheck.firstCard, card]);
    initCheck.firstCard = null;
    renderInitialHand(hand);
    renderFoundPairs();
    fb.textContent = `🎉 ${initCheck.firstCard?.value || ''} — Great pair! ${initCheck.foundPairs.length} pair${initCheck.foundPairs.length !== 1 ? 's' : ''} found.`;
    fb.className = 'ic-feedback success';
    // Re-read: firstCard was cleared above, so re-set message
    fb.textContent = `🎉 Great pair! ${initCheck.foundPairs.length} pair${initCheck.foundPairs.length !== 1 ? 's' : ''} found.`;
  } else {
    const d1 = initCheck.firstCard.value === 1 ? 'Ace' : initCheck.firstCard.value;
    const d2 = card.value === 1 ? 'Ace' : card.value;
    fb.textContent = `${d1} + ${d2} = ${sum}, not 10. Try again!`;
    fb.className = 'ic-feedback error';
    // Shake both
    document.querySelectorAll('#ic-hand .card.selected, #ic-hand .card.playable').forEach(el => {
      el.style.animation = 'none';
      el.offsetHeight;
      el.style.animation = 'shake 0.4s ease';
    });
    initCheck.firstCard = null;
    setTimeout(() => renderInitialHand(hand), 420);
  }
}

function renderFoundPairs() {
  const el = document.getElementById('ic-found');
  const label = document.getElementById('ic-found-label');
  el.innerHTML = '';
  if (initCheck.foundPairs.length === 0) {
    label.style.display = 'none';
    return;
  }
  label.style.display = 'block';
  initCheck.foundPairs.forEach((pair, idx) => {
    const badge = document.createElement('div');
    badge.className = 'ic-pair-badge';
    badge.innerHTML = buildPairBadgeHTML(pair) + '<span class="undo-hint">✕ undo</span>';
    badge.addEventListener('click', () => {
      initCheck.foundPairs.splice(idx, 1);
      renderInitialHand(state.gameState?.myHand || []);
      renderFoundPairs();
      document.getElementById('ic-feedback').textContent = 'Pair removed.';
      document.getElementById('ic-feedback').className = 'ic-feedback';
    });
    el.appendChild(badge);
  });
}

function submitInitialPairs() {
  if (initCheck.submitted) return;
  initCheck.submitted = true;
  const pairIds = initCheck.foundPairs.map(([c1, c2]) => [c1.id, c2.id]);
  socket.emit('player_ready', { pairIds });
  document.getElementById('btn-ic-done').disabled = true;
  document.getElementById('btn-ic-done').textContent = '⏳ Waiting…';
  document.getElementById('ic-waiting').style.display = 'block';
}

// ── SOCKET EVENTS ──
socket.on('joined', ({ code, myId, isSolo }) => {
  state.myId = myId;
  state.roomCode = code;
  document.getElementById('lobby-code').textContent = code;
  document.getElementById('setup-error').style.display = 'none';
  if (!isSolo) showScreen('lobby');
  // solo: stay on setup until game_started fires
});

socket.on('err', msg => {
  if (screens.setup.classList.contains('active')) showSetupError(msg);
  else toast(msg, 'error');
});

socket.on('player_joined', ({ name, emoji }) => toast(`${emoji} ${name} joined!`, 'info'));

socket.on('state', (gs) => {
  state.gameState = gs;
  if (gs.phase === 'lobby') {
    renderLobby(gs);
  } else if (gs.phase === 'draw_for_first') {
    renderDrawForFirst(gs);
  } else if (gs.phase === 'initial_check') {
    hideDrawForFirst();
    renderGame(gs);
    if (!initCheck.submitted) renderInitialHand(gs.myHand);
  } else if (gs.phase === 'playing') {
    document.getElementById('initial-check-modal').style.display = 'none';
    renderGame(gs);
  }
});

socket.on('game_started', () => {
  showScreen('game');
});

socket.on('draw_for_first_result', ({ drawnCards, winnerId, winnerName, winnerEmoji, winnerValue }) => {
  if (!winnerId) return; // partial update — state event handles the render
  // All drawn — reveal winner
  const winnerEl = document.getElementById('df-winner');
  const dispVal = winnerValue === 1 ? 'Ace' : winnerValue;
  winnerEl.innerHTML = `${winnerEmoji} <strong>${winnerName}</strong> goes first with a ${dispVal}!`;
  winnerEl.style.display = 'block';
  document.getElementById('btn-draw-first').style.display = 'none';
  playSound('pair');
  speak(`${winnerName} goes first!`);
  // Highlight winner row and lowest cards
  document.querySelectorAll('.df-player-row').forEach(row => {
    if (row.dataset.pid === winnerId) row.classList.add('winner');
  });
  document.querySelectorAll('.df-player-card').forEach(el => {
    if (el.dataset.val && Number(el.dataset.val) === winnerValue) el.classList.add('lowest');
  });
  // Modal hides itself when initial_check state arrives (~2.6s later)
});

socket.on('turn_start', ({ playerId, playerName, playerEmoji }) => {
  const isMe = playerId === state.myId;
  if (document.getElementById('initial-check-modal').style.display !== 'flex') {
    toast(isMe ? '🎣 Your turn!' : `${playerEmoji} ${playerName}'s turn`, isMe ? 'success' : 'info');
  }
  if (isMe) {
    state.selectedCardValue = null;
    pairCheck.firstCard = null;
    pairCheck.foundPairs = [];
    playSound('turn');
    speak("Your turn!");
  }
});

socket.on('hand_check_request', ({ fromId, fromName, fromEmoji, cardValue }) => {
  playSound('turn');
  const dispVal = cardValue === 1 ? 'Ace' : cardValue;
  speak(`${fromName} is asking for a ${dispVal}. Look through your hand.`);
  showHandCheckModal(fromName, fromEmoji, cardValue, state.gameState?.myHand || []);
});

socket.on('player_checked_in', ({ readyCount, total, playerName, playerEmoji }) => {
  toast(`${playerEmoji} ${playerName} is ready! (${readyCount}/${total})`, 'info');
  document.getElementById('ic-ready-count').textContent = readyCount;
  document.getElementById('ic-total-count').textContent = total;
  if (initCheck.submitted) document.getElementById('ic-waiting').style.display = 'block';
});

socket.on('ask_result', ({ success, cheatCaught, fromId, fromName, fromEmoji, toId, toName, toEmoji, cardValue }) => {
  const dispVal = cardValue === 1 ? 'Ace' : cardValue;
  if (cheatCaught) {
    if (toId === state.myId) {
      toast(`😅 Oops — you had the ${dispVal}! Auto-transferred.`, 'error');
      speak(`Oops! You had the ${dispVal}. Card transferred.`);
    } else {
      toast(`😅 ${toEmoji} ${toName} said Go Fish but had the ${dispVal}! Caught!`, 'info');
    }
    playSound('cheat');
  } else if (success) {
    if (fromId === state.myId) {
      toast(`✅ Got a ${dispVal} from ${toEmoji} ${toName}!`, 'success');
      speak(`You got a ${dispVal}!`);
      playSound('got');
    } else if (toId === state.myId) {
      toast(`You handed your ${dispVal} to ${fromEmoji} ${fromName}`, 'info');
      playSound('card');
    }
  } else {
    if (fromId === state.myId) {
      toast('🐟 Go Fish! Draw a card from the deck.', 'info');
      speak('Go Fish! Draw a card.');
    } else {
      toast(`${fromEmoji} ${fromName} got Go Fish! 🐟`, 'info');
    }
    playSound('gofish');
  }
});

socket.on('drew_card', ({ playerId, card, madePair }) => {
  if (playerId === state.myId && !madePair) {
    const disp = card.value === 1 ? 'Ace' : card.value;
    toast(`You drew a ${disp}${card.suit}`, 'info');
  }
});

socket.on('pair_made', ({ playerId, playerName, playerEmoji, pairs, pairCount }) => {
  const isMe = playerId === state.myId;
  const myEmoji = state.gameState?.players?.find(p => p.id === state.myId)?.emoji || '🎉';
  showCelebration(
    isMe ? myEmoji : playerEmoji,
    isMe ? '🎉 You made a pair!' : `${playerEmoji} ${playerName} made a pair!`,
    buildPairBadgeHTML(pairs[0])
  );
  highlightPairRow(pairs);
  playSound('pair');
  const p = pairs[0];
  const v1 = p[0].value === 1 ? 'Ace' : p[0].value;
  const v2 = p[1].value === 1 ? 'Ace' : p[1].value;
  if (isMe) speak(`Pair! ${v1} plus ${v2} equals ten!`);
  else speak(`${playerName} made a pair!`);
});

socket.on('game_over', ({ scores, winner }) => {
  renderGameOver(scores, winner);
  showScreen('gameover');
});

// ── DRAW FOR FIRST ──
function renderDrawForFirst(gs) {
  document.getElementById('draw-first-modal').style.display = 'flex';
  document.getElementById('initial-check-modal').style.display = 'none';

  const myDrawn = gs.drawnCards && gs.drawnCards[state.myId];
  const btn = document.getElementById('btn-draw-first');
  btn.disabled = !!myDrawn;
  btn.style.display = 'block';
  btn.onclick = () => {
    btn.disabled = true;
    playSound('card');
    socket.emit('draw_for_first_card');
  };

  // Reset winner display on fresh render
  if (!myDrawn || Object.keys(gs.drawnCards || {}).length < gs.playerCount) {
    document.getElementById('df-winner').style.display = 'none';
  }

  const playersEl = document.getElementById('df-players');
  playersEl.innerHTML = '';
  gs.players.forEach(p => {
    const drawn = gs.drawnCards && gs.drawnCards[p.id];
    const isRed = drawn && (drawn.suit === '♥' || drawn.suit === '♦');
    const dispVal = drawn ? (drawn.value === 1 ? 'A' : drawn.value) : '?';
    const row = document.createElement('div');
    row.className = 'df-player-row';
    row.dataset.pid = p.id;
    row.innerHTML = `
      <span class="df-player-emoji">${p.emoji}</span>
      <span class="df-player-name">${p.name}${p.id === state.myId ? ' (you)' : ''}</span>
      <span class="df-player-card${drawn ? ' revealed' + (isRed ? ' red' : '') : ''}" data-val="${drawn ? drawn.value : ''}">${dispVal}${drawn ? drawn.suit : ''}</span>
    `;
    playersEl.appendChild(row);
  });
}

// Hide draw-for-first modal when transitioning away
function hideDrawForFirst() {
  document.getElementById('draw-first-modal').style.display = 'none';
}

// ── RENDER LOBBY ──
function renderLobby(gs) {
  const container = document.getElementById('lobby-players');
  container.innerHTML = '';
  gs.players.forEach(p => {
    const row = document.createElement('div');
    row.className = 'lobby-player-row';
    row.innerHTML = `<span class="lobby-player-emoji">${p.emoji}</span><span class="lobby-player-name">${p.name}</span>${p.isHost ? '<span class="lobby-host-badge">Host</span>' : ''}`;
    container.appendChild(row);
  });
  document.getElementById('lobby-info').textContent =
    gs.players.length < 2 ? 'Waiting for players… (2–4 players)' : `${gs.players.length} player${gs.players.length > 1 ? 's' : ''} ready`;
  const startBtn = document.getElementById('btn-start');
  startBtn.style.display = gs.isHost && gs.players.length >= 2 ? 'block' : 'none';
}

// ── RENDER GAME ──
function renderGame(gs) {
  if (!gs) return;
  const isMyTurn = gs.currentPlayerId === state.myId;

  // Topbar
  document.getElementById('game-room-code').textContent = `Room: ${gs.roomCode}`;
  document.getElementById('lake-count').textContent = gs.lakeSize;

  const turnEl = document.getElementById('turn-indicator');
  if (gs.phase === 'initial_check') {
    turnEl.textContent = '🔍 Check your hand!';
    turnEl.className = 'turn-indicator your-turn';
    if (!initCheck.submitted) showInitialCheckModal(gs.myHand);
  } else if (gs.turnPhase === 'waiting_response') {
    const pa = gs.pendingAsk;
    const target = pa ? gs.players.find(p => p.id === pa.targetId) : null;
    turnEl.textContent = target ? `⏳ Waiting for ${target.emoji} ${target.name}…` : '⏳ Waiting…';
    turnEl.className = 'turn-indicator';
  } else if (isMyTurn && gs.turnPhase === 'pair_check') {
    turnEl.textContent = '🔍 Check for a pair!';
    turnEl.className = 'turn-indicator your-turn';
  } else if (isMyTurn) {
    turnEl.textContent = gs.turnPhase === 'draw' ? '🐟 Your Turn — Draw!' : '🎣 Your Turn!';
    turnEl.className = 'turn-indicator your-turn';
  } else {
    const cur = gs.players.find(p => p.id === gs.currentPlayerId);
    turnEl.textContent = cur ? `${cur.emoji} ${cur.name}'s Turn` : 'Waiting…';
    turnEl.className = 'turn-indicator';
  }

  // Distribute opponents around the table
  distributeOpponents(gs.players.filter(p => p.id !== state.myId));

  // Deck
  renderDeck(gs.lakeSize, isMyTurn && gs.turnPhase === 'draw');

  // Log
  const logEl = document.getElementById('game-log');
  logEl.innerHTML = gs.log.map(l => `<div class="log-entry">${l}</div>`).join('');
  logEl.scrollTop = logEl.scrollHeight;

  // My hand — selectable in ask or pair_check phases
  const handPlayable = isMyTurn && (gs.turnPhase === 'ask' || gs.turnPhase === 'pair_check');
  renderHand(gs.myHand, handPlayable, gs.turnPhase);

  // Pair count badge
  const myData = gs.players.find(p => p.id === state.myId);
  const pairBadge = document.getElementById('my-pair-count');
  if (myData && myData.pairCount > 0) {
    pairBadge.textContent = `⭐ ${myData.pairCount} pair${myData.pairCount !== 1 ? 's' : ''}`;
    pairBadge.style.display = '';
  } else {
    pairBadge.style.display = 'none';
  }

  // Action area
  renderActionArea(gs, isMyTurn);
}

function distributeOpponents(opponents) {
  const top   = document.getElementById('table-top');
  const left  = document.getElementById('table-left');
  const right = document.getElementById('table-right');
  top.innerHTML = ''; left.innerHTML = ''; right.innerHTML = '';

  if (opponents.length === 1) {
    top.appendChild(createOpponentEl(opponents[0]));
  } else if (opponents.length === 2) {
    top.appendChild(createOpponentEl(opponents[0]));
    top.appendChild(createOpponentEl(opponents[1]));
  } else if (opponents.length === 3) {
    left.appendChild(createOpponentEl(opponents[0]));
    top.appendChild(createOpponentEl(opponents[1]));
    right.appendChild(createOpponentEl(opponents[2]));
  }
}

function createOpponentEl(p) {
  const div = document.createElement('div');
  div.className = 'opponent-card' + (p.isCurrent ? ' is-current' : '');
  div.id = `opp-${p.id}`;
  div.innerHTML = `
    <span class="opp-emoji">${p.emoji}</span>
    <div class="opp-name">${p.name}</div>
    <div class="opp-cards-badge">🂠 ${p.handCount} card${p.handCount !== 1 ? 's' : ''}</div>
  `;
  return div;
}

function renderDeck(count, drawAvailable) {
  document.getElementById('lake-count').textContent = count;
  const el = document.getElementById('deck-stack');
  el.className = 'deck-stack' + (drawAvailable ? ' draw-available' : '');
  el.innerHTML = '';

  if (count === 0) {
    el.innerHTML = '<div class="deck-empty">Empty!</div>';
    return;
  }

  const layers = Math.min(count, 4);
  for (let i = 0; i < layers; i++) {
    const offset = (layers - 1 - i) * 3;
    const layer = document.createElement('div');
    layer.className = 'deck-card-layer' + (i === layers - 1 ? ' deck-top' : '');
    layer.style.transform = `translate(-${offset}px, -${offset}px)`;
    el.appendChild(layer);
  }

  const badge = document.createElement('div');
  badge.className = 'deck-count-badge' + (drawAvailable ? ' glow' : '');
  badge.textContent = count;
  el.appendChild(badge);
}

function renderHand(hand, playable, mode = 'ask') {
  const el = document.getElementById('player-hand');
  el.innerHTML = '';
  if (!hand || hand.length === 0) {
    el.innerHTML = '<span style="color:rgba(168,216,240,0.4);font-size:0.85rem;">No cards in hand</span>';
    return;
  }
  hand.forEach(card => {
    const inPairCheck = pairCheck.foundPairs.some(p => p[0].id === card.id || p[1].id === card.id);
    const div = createCardEl(card, playable && !inPairCheck);
    if (playable && mode === 'pair_check' && !inPairCheck) {
      div.addEventListener('click', () => handlePairCheckClick(card, hand));
      if (pairCheck.firstCard && pairCheck.firstCard.id === card.id) div.classList.add('selected');
    } else if (playable && mode === 'ask') {
      div.addEventListener('click', () => selectCard(card.value));
      if (state.selectedCardValue === card.value) div.classList.add('selected');
    }
    if (inPairCheck) div.style.opacity = '0.45';
    el.appendChild(div);
  });
}

function createCardEl(card, playable = false) {
  const isRed = card.suit === '♥' || card.suit === '♦';
  const dispVal = card.value === 1 ? 'A' : String(card.value);
  const div = document.createElement('div');
  div.className = `card ${isRed ? 'red' : 'black'}${playable ? ' playable' : ''}`;
  div.innerHTML = `
    <div class="card-corner top"><span class="card-value">${dispVal}</span><span class="card-suit-corner">${card.suit}</span></div>
    <div class="card-center">${card.suit}</div>
    <div class="card-corner bottom"><span class="card-value">${dispVal}</span><span class="card-suit-corner">${card.suit}</span></div>
  `;
  return div;
}

function selectCard(value) {
  state.selectedCardValue = state.selectedCardValue === value ? null : value;
  renderActionArea(state.gameState, true);
  renderHand(state.gameState?.myHand, true);
}

function renderActionArea(gs, isMyTurn) {
  const hintEl = document.getElementById('action-hint');
  const targetsEl = document.getElementById('ask-targets');
  targetsEl.innerHTML = '';

  if (!isMyTurn || gs.phase !== 'playing') { hintEl.innerHTML = ''; return; }

  // ── WAITING FOR OPPONENT RESPONSE ──
  if (gs.turnPhase === 'waiting_response') {
    const target = gs.players.find(p => p.id === gs.pendingAsk?.targetId);
    hintEl.innerHTML = target
      ? `⏳ Waiting for <strong>${target.emoji} ${target.name}</strong> to check their hand…`
      : '⏳ Waiting for response…';
    return;
  }

  // ── PAIR CHECK phase ──
  if (gs.turnPhase === 'pair_check') {
    const isAfterAsk = gs.afterPairCheck === 'ask';
    const msg = isAfterAsk
      ? '🔍 You got a card! <strong>Tap two cards</strong> that add up to 10, or click Continue.'
      : '🔍 You drew a card! <strong>Check your hand</strong> — do any two cards make 10? Then end your turn.';
    hintEl.innerHTML = msg;

    // Show found pairs as badges
    if (pairCheck.foundPairs.length > 0) {
      pairCheck.foundPairs.forEach((pair, idx) => {
        const badge = document.createElement('div');
        badge.className = 'ic-pair-badge';
        badge.style.cursor = 'pointer';
        badge.innerHTML = buildPairBadgeHTML(pair) + '<span class="undo-hint" style="margin-left:0.3rem;font-size:0.65rem;color:rgba(255,255,255,0.3)">✕</span>';
        badge.title = 'Click to undo';
        badge.addEventListener('click', () => {
          pairCheck.foundPairs.splice(idx, 1);
          renderHand(gs.myHand, true, 'pair_check');
          renderActionArea(gs, true);
        });
        targetsEl.appendChild(badge);
      });
    }

    const continueBtn = document.createElement('button');
    continueBtn.className = 'ask-btn';
    continueBtn.style.borderColor = 'rgba(39,174,96,0.6)';
    continueBtn.style.background = 'rgba(39,174,96,0.12)';
    continueBtn.style.color = '#6effa0';
    continueBtn.textContent = pairCheck.foundPairs.length > 0
      ? `✅ Submit ${pairCheck.foundPairs.length} pair${pairCheck.foundPairs.length !== 1 ? 's' : ''}`
      : (isAfterAsk ? '➡️ No pairs, Continue' : '➡️ No pairs — End Turn');
    continueBtn.addEventListener('click', submitPairCheck);
    targetsEl.appendChild(continueBtn);
    return;
  }

  // ── DRAW phase ──
  if (gs.turnPhase === 'draw') {
    hintEl.innerHTML = '🐟 <strong>Go Fish!</strong> Draw a card from the deck.';
    const btn = document.createElement('button');
    btn.className = 'draw-btn';
    btn.textContent = '🎣 Draw from Deck';
    btn.addEventListener('click', () => {
      btn.disabled = true;
      playFishingAnimation(() => socket.emit('draw'));
    });
    targetsEl.appendChild(btn);
    return;
  }

  // ── ASK phase ──
  if (!state.selectedCardValue) {
    const hasCards = gs.myHand && gs.myHand.length > 0;
    hintEl.innerHTML = hasCards ? '👆 <strong>Select a card</strong> from your hand to ask for its pair' : '';
    return;
  }

  const neededVal = 10 - state.selectedCardValue;
  const neededDisp = neededVal === 1 ? 'Ace' : neededVal;
  const askDisp = state.selectedCardValue === 1 ? 'Ace' : state.selectedCardValue;
  hintEl.innerHTML = `You have a <strong>${askDisp}</strong> — ask someone for a <strong>${neededDisp}</strong>:`;

  const opponents = gs.players.filter(p => p.id !== state.myId && p.handCount > 0);
  opponents.forEach(p => {
    const btn = document.createElement('button');
    btn.className = 'ask-btn';
    btn.textContent = `${p.emoji} ${p.name}`;
    btn.addEventListener('click', () => {
      socket.emit('ask', { targetId: p.id, cardValue: neededVal });
      state.selectedCardValue = null;
    });
    targetsEl.appendChild(btn);
  });

  if (opponents.length === 0) hintEl.innerHTML = 'No opponents have cards left!';
}

function handlePairCheckClick(card, hand) {
  const fb = document.getElementById('action-hint');

  if (!pairCheck.firstCard) {
    pairCheck.firstCard = card;
    renderHand(hand, true, 'pair_check');
    const d = card.value === 1 ? 'Ace' : card.value;
    fb.innerHTML = `Selected <strong>${d}${card.suit}</strong> — now tap the card that pairs with it!`;
    return;
  }

  if (pairCheck.firstCard.id === card.id) {
    pairCheck.firstCard = null;
    renderHand(hand, true, 'pair_check');
    renderActionArea(state.gameState, true);
    return;
  }

  const sum = pairCheck.firstCard.value + card.value;
  if (sum === 10) {
    pairCheck.foundPairs.push([pairCheck.firstCard, card]);
    pairCheck.firstCard = null;
    renderHand(hand, true, 'pair_check');
    renderActionArea(state.gameState, true);
    toast(`🎉 ${pairCheck.foundPairs.length > 1 ? pairCheck.foundPairs.length + ' pairs' : 'Pair'} found!`, 'success');
  } else {
    const d1 = pairCheck.firstCard.value === 1 ? 'Ace' : pairCheck.firstCard.value;
    const d2 = card.value === 1 ? 'Ace' : card.value;
    fb.innerHTML = `<span style="color:#ff9999">${d1} + ${d2} = ${sum}, not 10. Try again!</span>`;
    pairCheck.firstCard = null;
    setTimeout(() => renderHand(hand, true, 'pair_check'), 380);
  }
}

function submitPairCheck() {
  const pairIds = pairCheck.foundPairs.map(([c1, c2]) => [c1.id, c2.id]);
  pairCheck.firstCard = null;
  pairCheck.foundPairs = [];
  socket.emit('submit_pairs', { pairIds });
}

// ── HAND CHECK MODAL ──
function showHandCheckModal(fromName, fromEmoji, cardValue, hand) {
  const dispVal = cardValue === 1 ? 'Ace' : cardValue;
  document.getElementById('hc-asker').textContent = `${fromEmoji} ${fromName} wants a ${dispVal}!`;
  document.getElementById('hc-value-display').textContent = dispVal;

  const handEl = document.getElementById('hc-hand');
  handEl.innerHTML = '';
  hand.forEach(card => {
    const cardEl = createCardEl(card, true);
    const isMatch = card.value === cardValue;
    if (isMatch) cardEl.classList.add('hc-match');
    cardEl.addEventListener('click', () => {
      if (isMatch) {
        socket.emit('ask_response', { hasCard: true, cardId: card.id });
        hideHandCheckModal();
        playSound('card');
      } else {
        cardEl.style.animation = 'none';
        void cardEl.offsetWidth;
        cardEl.style.animation = 'shake 0.4s ease';
        toast(`That's not a ${dispVal}!`, 'error');
      }
    });
    handEl.appendChild(cardEl);
  });

  document.getElementById('btn-go-fish').onclick = () => {
    socket.emit('ask_response', { hasCard: false });
    hideHandCheckModal();
    playSound('gofish');
    speak('Go Fish!');
  };

  document.getElementById('hand-check-modal').style.display = 'flex';
}

function hideHandCheckModal() {
  document.getElementById('hand-check-modal').style.display = 'none';
}

// ── FISHING ROD ANIMATION ──
function playFishingAnimation(callback) {
  const anim = document.getElementById('fishing-anim');
  // Reset animation by replacing the element
  anim.classList.remove('active');
  void anim.offsetWidth;

  // Re-inject children to restart CSS animations
  anim.innerHTML = `
    <div class="fishing-rod">🎣</div>
    <div class="fishing-line"></div>
    <div class="fishing-hook-fish">🐟</div>
  `;
  anim.classList.add('active');

  setTimeout(() => {
    anim.classList.remove('active');
    if (callback) callback();
  }, 1950);
}

// ── GAME OVER ──
function renderGameOver(scores, winner) {
  document.getElementById('gameover-winner').textContent = `${winner.emoji} ${winner.name} wins!`;
  const medals = ['🥇', '🥈', '🥉', '4️⃣'];
  document.getElementById('gameover-scores').innerHTML = scores.map((s, i) => `
    <div class="score-row">
      <span class="score-rank">${medals[i] || '  '}</span>
      <span class="opp-emoji">${s.emoji}</span>
      <span class="score-name">${s.name}</span>
      <span class="score-pairs">${s.pairs} pair${s.pairs !== 1 ? 's' : ''}</span>
    </div>
  `).join('');
  showCelebration('🏆', `${winner.emoji} ${winner.name} wins!`, '');
}

// ── CELEBRATION ──
const celebrationEl = document.getElementById('celebration');
const confettiCanvas = document.getElementById('confetti-canvas');
const ctx = confettiCanvas.getContext('2d');
let confettiParticles = [];
let confettiRunning = false;
let celebrationTimer = null;

function showCelebration(emoji, text, subHTML) {
  if (celebrationTimer) clearTimeout(celebrationTimer);
  document.getElementById('cel-emoji').textContent = emoji;
  document.getElementById('cel-text').textContent = text;
  document.getElementById('cel-sub').innerHTML = subHTML || '';
  celebrationEl.style.display = 'flex';
  confettiCanvas.width = window.innerWidth;
  confettiCanvas.height = window.innerHeight;
  launchConfetti();
  celebrationTimer = setTimeout(hideCelebration, 3000);
}

function hideCelebration() {
  celebrationEl.style.display = 'none';
  confettiRunning = false;
  ctx.clearRect(0, 0, confettiCanvas.width, confettiCanvas.height);
}

function launchConfetti() {
  confettiParticles = [];
  const colors = ['#FF8FA3','#FFBF80','#F5E97A','#80E8B0','#80C8FF','#C4AAFF','#FFD700','#fff'];
  for (let i = 0; i < 200; i++) {
    confettiParticles.push({
      x: Math.random() * confettiCanvas.width,
      y: -Math.random() * confettiCanvas.height * 0.5,
      vx: (Math.random() - 0.5) * 5,
      vy: Math.random() * 4 + 2,
      color: colors[Math.floor(Math.random() * colors.length)],
      w: Math.random() * 10 + 5,
      h: Math.random() * 6 + 3,
      rot: Math.random() * 360,
      rotV: (Math.random() - 0.5) * 8,
      alpha: 1
    });
  }
  confettiRunning = true;
  animateConfetti();
}

function animateConfetti() {
  if (!confettiRunning) return;
  ctx.clearRect(0, 0, confettiCanvas.width, confettiCanvas.height);
  confettiParticles.forEach(p => {
    p.x += p.vx; p.y += p.vy; p.rot += p.rotV; p.vy += 0.08;
    if (p.y > confettiCanvas.height * 0.7) p.alpha -= 0.03;
    ctx.save();
    ctx.globalAlpha = Math.max(0, p.alpha);
    ctx.translate(p.x, p.y);
    ctx.rotate(p.rot * Math.PI / 180);
    ctx.fillStyle = p.color;
    ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
    ctx.restore();
  });
  confettiParticles = confettiParticles.filter(p => p.alpha > 0);
  if (confettiParticles.length > 0 && confettiRunning) requestAnimationFrame(animateConfetti);
}

// ── PAIR BADGE BUILDER (shared by celebration + initial-check) ──
function buildPairBadgeHTML(pair) {
  if (!pair) return '';
  const [c1, c2] = pair;
  const isRed = s => s === '♥' || s === '♦';
  const cls1 = `p${c1.value}`;
  const cls2 = (c1.value === 5 && c2.value === 5) ? 'p5b' : `p${c2.value}`;
  const d1 = c1.value === 1 ? 'A' : c1.value;
  const d2 = c2.value === 1 ? 'A' : c2.value;
  return `
    <div class="cel-pair-eq">
      <span class="pair-num cel-num ${cls1}">${d1}</span>
      <span class="cel-suit${isRed(c1.suit) ? ' red' : ''}">${c1.suit}</span>
      <span class="cel-plus">+</span>
      <span class="pair-num cel-num ${cls2}">${d2}</span>
      <span class="cel-suit${isRed(c2.suit) ? ' red' : ''}">${c2.suit}</span>
      <span class="cel-eq">= 10</span>
    </div>`;
}

// ── RAINBOW HIGHLIGHT ──
function highlightPairRow(pairs) {
  if (!pairs || pairs.length === 0) return;
  pairs.forEach(pair => {
    const vals = [pair[0].value, pair[1].value].sort((a, b) => a - b);
    document.querySelectorAll('.pair-row').forEach(row => {
      const rowVals = row.dataset.vals.split(',').map(Number).sort((a, b) => a - b);
      if (rowVals[0] === vals[0] && rowVals[1] === vals[1]) {
        row.classList.add('highlight');
        setTimeout(() => row.classList.remove('highlight'), 3000);
      }
    });
  });
}

// ── TOAST ──
function toast(msg, type = 'info', duration = 2800) {
  const container = document.getElementById('toast-container');
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = msg;
  container.appendChild(el);
  setTimeout(() => {
    el.style.animation = 'toastOut 0.3s ease forwards';
    setTimeout(() => el.remove(), 300);
  }, duration);
}
