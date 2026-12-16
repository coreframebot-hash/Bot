import { define, onMessage } from './registry.js';
import { fail, getJson } from '../lib/http.js';
import { mention, pick, randomInt, sameUser } from '../lib/utils.js';
import { sessionKey } from '../session-context.js';

const GAME_TIMEOUT = 2 * 60 * 1000;
const games = new Map(); // chat -> game

function start(ctx, game) {
  const existing = games.get(sessionKey(ctx.chat));
  if (existing && Date.now() < existing.expires) fail(`a game is already running here. Finish it or send ${ctx.prefix}stopgame.`);
  games.set(sessionKey(ctx.chat), { ...game, expires: Date.now() + GAME_TIMEOUT });
  setTimeout(() => {
    const current = games.get(sessionKey(ctx.chat));
    if (current?.expires && Date.now() >= current.expires) {
      games.delete(sessionKey(ctx.chat));
      ctx.send(`⌛ Time’s up! ${current.reveal ? `The answer was *${current.reveal}*.` : ''}`).catch(() => {});
    }
  }, GAME_TIMEOUT + 500).unref();
}

const G = { category: 'games' };

define({ ...G, name: 'guess', usage: '[max]', description: 'Guess the number I’m thinking of.', run: (ctx) => {
  const max = Math.min(10_000, Math.max(10, Number(ctx.args[0]) || 100));
  const n = randomInt(1, max);
  start(ctx, { type: 'guess', answer: n, reveal: String(n), tries: 0 });
  return ctx.reply(`🔢 I’m thinking of a number from 1 to ${max}. Type your guesses! (2 minutes)`);
} });

define({ ...G, name: 'mathquiz', aliases: ['quiz'], description: 'Solve a quick math question first.', run: (ctx) => {
  const [a, b] = [randomInt(2, 50), randomInt(2, 20)];
  const [op, answer] = pick([['+', a + b], ['-', a - b], ['×', a * b]]);
  start(ctx, { type: 'answer', answer: String(answer), reveal: String(answer) });
  return ctx.reply(`🧮 First to answer wins!\n*${a} ${op} ${b} = ?*`);
} });

const WORDS = ['whatsapp', 'keyboard', 'elephant', 'football', 'computer', 'sunshine', 'mountain', 'chocolate', 'internet', 'dinosaur', 'lagos', 'jollof', 'galaxy', 'pyramid', 'umbrella', 'diamond'];
define({ ...G, name: 'scramble', aliases: ['unscramble'], description: 'Unscramble the word.', run: (ctx) => {
  const word = pick(WORDS);
  let mixed = word;
  while (mixed === word) mixed = [...word].sort(() => Math.random() - 0.5).join('');
  start(ctx, { type: 'answer', answer: word, reveal: word });
  return ctx.reply(`🔤 Unscramble: *${mixed.toUpperCase()}*`);
} });

const decode = (s) => s.replace(/&quot;/g, '"').replace(/&#039;/g, "'").replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&eacute;/g, 'é');
define({ ...G, name: 'trivia', description: 'A multiple-choice trivia question. Reply with the letter.', run: async (ctx) => {
  const data = await getJson('https://opentdb.com/api.php?amount=1&type=multiple');
  const q = data?.results?.[0] || fail('no question available right now.');
  const options = [...q.incorrect_answers, q.correct_answer].map(decode).sort(() => Math.random() - 0.5);
  const letter = 'ABCD'[options.indexOf(decode(q.correct_answer))];
  start(ctx, { type: 'answer', answer: letter.toLowerCase(), alt: decode(q.correct_answer).toLowerCase(), reveal: `${letter}. ${decode(q.correct_answer)}` });
  return ctx.reply(`❓ *${decode(q.question)}*\n_${decode(q.category)} · ${q.difficulty}_\n\n${options.map((o, i) => `${'ABCD'[i]}. ${o}`).join('\n')}\n\nReply with A, B, C or D.`);
} });

// Tic-tac-toe between two players
const LINES = [[0, 1, 2], [3, 4, 5], [6, 7, 8], [0, 3, 6], [1, 4, 7], [2, 5, 8], [0, 4, 8], [2, 4, 6]];
const render = (board) => [0, 3, 6].map((r) => board.slice(r, r + 3).map((c, i) => c || `${r + i + 1}️⃣`).join('')).join('\n');

define({ ...G, name: 'ttt', aliases: ['tictactoe'], usage: '@opponent', description: 'Play tic-tac-toe with someone. Send 1-9 to move.', run: (ctx) => {
  const opponent = ctx.targets()[0];
  if (!opponent) fail('mention who you want to play against.');
  start(ctx, { type: 'ttt', board: Array(9).fill(null), players: [ctx.sender, opponent], turn: 0 });
  return ctx.reply(`❌⭕ *Tic-tac-toe*\n${mention(ctx.sender)} ❌ vs ${mention(opponent)} ⭕\n\n${render(Array(9).fill(null))}\n\n${mention(ctx.sender)} goes first. Send a number 1-9.`, { mentions: [ctx.sender, opponent] });
} });

define({ ...G, name: 'stopgame', aliases: ['endgame', 'giveup'], description: 'Stops the game in this chat.', run: (ctx) => {
  const game = games.get(sessionKey(ctx.chat));
  if (!game) return ctx.reply('No game is running here.');
  games.delete(sessionKey(ctx.chat));
  return ctx.reply(`🛑 Game stopped.${game.reveal ? ` The answer was *${game.reveal}*.` : ''}`);
} });

onMessage(async (ctx) => {
  const game = games.get(sessionKey(ctx.chat));
  if (!game || ctx.fromMe) return false;
  const text = ctx.body.trim().toLowerCase();
  if (!text || text.startsWith(ctx.prefix)) return false;

  if (game.type === 'guess') {
    const n = Number(text);
    if (!Number.isInteger(n)) return false;
    game.tries += 1;
    if (n === game.answer) {
      games.delete(sessionKey(ctx.chat));
      await ctx.reply(`🎉 ${mention(ctx.sender)} got it! The number was *${n}* (${game.tries} guesses).`, { mentions: [ctx.sender] });
    } else {
      await ctx.reply(n < game.answer ? '⬆️ Higher!' : '⬇️ Lower!');
    }
    return true;
  }

  if (game.type === 'answer') {
    if (text === game.answer || (game.alt && text === game.alt)) {
      games.delete(sessionKey(ctx.chat));
      await ctx.reply(`🏆 ${mention(ctx.sender)} is correct! *${game.reveal}*`, { mentions: [ctx.sender] });
      return true;
    }
    if (game.answer.length === 1 && /^[a-d]$/.test(text)) {
      games.delete(sessionKey(ctx.chat));
      await ctx.reply(`❌ Wrong! The answer was *${game.reveal}*.`);
      return true;
    }
    return false;
  }

  if (game.type === 'ttt') {
    const cell = Number(text) - 1;
    if (!/^[1-9]$/.test(text)) return false;
    const player = game.players[game.turn];
    if (!sameUser(ctx.sender, player) && !sameUser(ctx.senderPn, player)) return false;
    if (game.board[cell]) {
      await ctx.reply('That square is taken. Pick another.');
      return true;
    }
    game.board[cell] = game.turn === 0 ? '❌' : '⭕';
    game.expires = Date.now() + GAME_TIMEOUT;
    const won = LINES.some((l) => l.every((i) => game.board[i] === game.board[cell]));
    const full = game.board.every(Boolean);
    if (won || full) {
      games.delete(sessionKey(ctx.chat));
      await ctx.reply(`${render(game.board)}\n\n${won ? `🏆 ${mention(player)} wins!` : '🤝 It’s a draw!'}`, { mentions: [player] });
      return true;
    }
    game.turn = 1 - game.turn;
    const next = game.players[game.turn];
    await ctx.reply(`${render(game.board)}\n\n${mention(next)}’s turn.`, { mentions: [next] });
    return true;
  }
  return false;
});
