import { define } from './registry.js';
import { fail, getJson } from '../lib/http.js';
import { mention, pick, randomInt, userOf } from '../lib/utils.js';

const F = { category: 'fun' };

const eightBall = ['It is certain ✅', 'Without a doubt ✅', 'Yes, definitely ✅', 'Most likely 👍', 'Signs point to yes 👍', 'Ask again later 🔮', 'Cannot predict now 🔮', 'Better not tell you now 🤐', 'Don’t count on it ❌', 'My sources say no ❌', 'Very doubtful ❌'];
const truths = ['What is the most embarrassing thing you have done?', 'Who was your first crush?', 'What is a secret you have never told anyone here?', 'What is the last lie you told?', 'What is your biggest fear?', 'Which person in this chat do you text the most?', 'What is the weirdest dream you have had?', 'What habit are you most ashamed of?', 'What is the most childish thing you still do?', 'If you could swap lives with someone here, who?'];
const dares = ['Send a voice note singing your favorite song for 10 seconds.', 'Change your profile picture to a cartoon for 1 hour.', 'Text your last chat “I know what you did” and screenshot the reply.', 'Send the 5th photo in your gallery.', 'Talk only in emojis for the next 5 minutes.', 'Write a short poem about the person above you.', 'Send a selfie making your funniest face.', 'Type your next 3 messages with your eyes closed.', 'Compliment every admin in this group.', 'Share your screen time for today.'];
const quotes = [['The best way to predict the future is to create it.', 'Peter Drucker'], ['Simplicity is the soul of efficiency.', 'Austin Freeman'], ['It always seems impossible until it’s done.', 'Nelson Mandela'], ['Talk is cheap. Show me the code.', 'Linus Torvalds'], ['Whether you think you can or you think you can’t, you’re right.', 'Henry Ford'], ['Done is better than perfect.', 'Sheryl Sandberg'], ['Small deeds done are better than great deeds planned.', 'Peter Marshall'], ['Until the lion learns to write, tales of the hunt will glorify the hunter.', 'Chinua Achebe']];
const compliments = ['You light up every chat you join ✨', 'Your vibe is unmatched 🔥', 'You’re smarter than you give yourself credit for 🧠', 'You make hard things look easy 💪', 'The group is better with you in it 💚', 'Your laugh is probably contagious 😄'];
const roasts = ['You’re like a cloud. When you disappear, it’s a beautiful day ☀️', 'Your Wi-Fi signal has more personality than you 📶', 'You bring everyone so much joy… when you leave the chat 🚪', 'I’d explain it to you, but I left my crayons at home 🖍️', 'You’re proof that even autocorrect gives up sometimes 📱', 'Your secrets are safe with me. I never listen anyway 🙉'];
const riddles = [['What has keys but can’t open locks?', 'A piano 🎹'], ['What gets wetter the more it dries?', 'A towel'], ['What has a neck but no head?', 'A bottle'], ['I speak without a mouth and hear without ears. What am I?', 'An echo'], ['What can you catch but not throw?', 'A cold'], ['What has many teeth but can’t bite?', 'A comb'], ['The more you take, the more you leave behind. What are they?', 'Footsteps']];
const wyr = [['be able to fly', 'be invisible'], ['never use social media again', 'never watch another movie'], ['live without music', 'live without TV'], ['be rich and unknown', 'be famous and broke'], ['always be 10 minutes late', 'always be 20 minutes early'], ['speak every language', 'play every instrument']];
const jokes = ['Why do programmers prefer dark mode? Because light attracts bugs 🐛', 'I told my Wi-Fi we needed to talk. Now it won’t connect with me 📶', 'Why did the scarecrow win an award? He was outstanding in his field 🌾', 'Parallel lines have so much in common. It’s a shame they’ll never meet.', 'Why don’t eggs tell jokes? They’d crack each other up 🥚'];

define({ ...F, name: '8ball', aliases: ['magic8'], usage: '<question>', description: 'Asks the magic 8-ball.', run: (ctx) => {
  if (!ctx.text) fail('ask a yes or no question.');
  return ctx.reply(`🎱 *${ctx.text}*\n${pick(eightBall)}`);
} });
define({ ...F, name: 'coinflip', aliases: ['toss', 'headsortails'], description: 'Flips a coin.', run: (ctx) => ctx.reply(`🪙 ${pick(['Heads', 'Tails'])}!`) });
define({ ...F, name: 'dice', aliases: ['roll'], usage: '[sides]', description: 'Rolls a die.', run: (ctx) => {
  const sides = Math.min(1000, Math.max(2, Number(ctx.args[0]) || 6));
  return ctx.reply(`🎲 You rolled *${randomInt(1, sides)}* (d${sides})`);
} });
define({ ...F, name: 'rps', usage: 'rock|paper|scissors', description: 'Rock, paper, scissors against the bot.', run: (ctx) => {
  const moves = { rock: '🪨', paper: '📄', scissors: '✂️' };
  const you = (ctx.args[0] || '').toLowerCase();
  if (!moves[you]) fail('choose rock, paper or scissors.');
  const bot = pick(Object.keys(moves));
  const beats = { rock: 'scissors', paper: 'rock', scissors: 'paper' };
  const result = you === bot ? 'Draw 🤝' : beats[you] === bot ? 'You win 🎉' : 'I win 😎';
  return ctx.reply(`${moves[you]} vs ${moves[bot]}\n*${result}*`);
} });
define({ ...F, name: 'rate', usage: '<anything>', description: 'Rates anything out of 10.', run: (ctx) => ctx.reply(`⭐ I rate *${ctx.text || 'you'}* ${randomInt(0, 10)}/10`) });
define({ ...F, name: 'ship', aliases: ['love'], usage: '@user [@user]', description: 'Love compatibility between two people.', run: (ctx) => {
  const [a, b] = ctx.targets().length >= 2 ? ctx.targets() : [ctx.sender, ctx.targets()[0]];
  if (!b) fail('mention someone to ship with.');
  const score = (parseInt(userOf(a).slice(-4), 10) + parseInt(userOf(b).slice(-4), 10)) % 101;
  const bar = '❤️'.repeat(Math.round(score / 10)) + '🤍'.repeat(10 - Math.round(score / 10));
  return ctx.reply(`💘 ${mention(a)} + ${mention(b)}\n${bar}\n*${score}%* ${score > 75 ? 'Soulmates!' : score > 45 ? 'There’s a chance 😏' : 'Just friends 😅'}`, { mentions: [a, b] });
} });
define({ ...F, name: 'choose', aliases: ['pick'], usage: 'a | b | c', description: 'Picks one option for you.', run: (ctx) => {
  const options = ctx.text.split(/\||,| or /).map((s) => s.trim()).filter(Boolean);
  if (options.length < 2) fail('give at least two options: .choose pizza | rice');
  return ctx.reply(`🤔 I choose: *${pick(options)}*`);
} });
define({ ...F, name: 'truth', description: 'A truth question.', run: (ctx) => ctx.reply(`🫣 *Truth*\n${pick(truths)}`) });
define({ ...F, name: 'dare', description: 'A dare challenge.', run: (ctx) => ctx.reply(`😈 *Dare*\n${pick(dares)}`) });
define({ ...F, name: 'quote', description: 'An inspiring quote.', run: (ctx) => { const [q, a] = pick(quotes); return ctx.reply(`💬 _“${q}”_\n— *${a}*`); } });
define({ ...F, name: 'compliment', usage: '[@user]', description: 'Compliments someone.', run: (ctx) => {
  const t = ctx.targets()[0] || ctx.sender;
  return ctx.reply(`${mention(t)} ${pick(compliments)}`, { mentions: [t] });
} });
define({ ...F, name: 'roast', usage: '[@user]', description: 'A light-hearted roast.', run: (ctx) => {
  const t = ctx.targets()[0] || ctx.sender;
  return ctx.reply(`🔥 ${mention(t)} ${pick(roasts)}`, { mentions: [t] });
} });
define({ ...F, name: 'riddle', description: 'A riddle; the answer is hidden behind “Read more”.', run: (ctx) => {
  const [q, a] = pick(riddles);
  return ctx.reply(`🧩 ${q}\n\nAnswer:${'‎'.repeat(4001)} *${a}*`);
} });
define({ ...F, name: 'wyr', aliases: ['wouldyourather'], description: 'Would you rather…?', run: (ctx) => {
  const [a, b] = pick(wyr);
  return ctx.send({ poll: { name: '🤷 Would you rather…', values: [a, b], selectableCount: 1 } });
} });
define({ ...F, name: 'who', usage: '<question>', description: 'Picks a random group member, e.g. .who is the funniest', groupOnly: true, run: async (ctx) => {
  const meta = await ctx.groupMetadata();
  const p = pick(meta.participants).id;
  return ctx.reply(`👀 ${ctx.text ? `Who ${ctx.text}?` : 'I pick…'} ${mention(p)}`, { mentions: [p] });
} });

define({ ...F, name: 'joke', description: 'A random joke.', run: async (ctx) => {
  const data = await getJson('https://official-joke-api.appspot.com/random_joke').catch(() => null);
  return ctx.reply(data?.setup ? `😂 ${data.setup}\n\n${data.punchline}` : `😂 ${pick(jokes)}`);
} });
define({ ...F, name: 'fact', description: 'A random fact.', run: async (ctx) => {
  const data = await getJson('https://uselessfacts.jsph.pl/api/v2/facts/random?language=en');
  return ctx.reply(`🧠 *Did you know?*\n${data.text}`);
} });
define({ ...F, name: 'advice', description: 'Random life advice.', run: async (ctx) => {
  const data = await getJson('https://api.adviceslip.com/advice');
  return ctx.reply(`💡 ${data.slip.advice}`);
} });
define({ ...F, name: 'cat', description: 'A random cat picture.', run: async (ctx) => {
  const [cat] = await getJson('https://api.thecatapi.com/v1/images/search');
  return ctx.reply({ image: { url: cat.url }, caption: '🐱 Meow' });
} });
define({ ...F, name: 'dog', description: 'A random dog picture.', run: async (ctx) => {
  const data = await getJson('https://dog.ceo/api/breeds/image/random');
  return ctx.reply({ image: { url: data.message }, caption: '🐶 Woof' });
} });
define({ ...F, name: 'meme', description: 'A random meme from Reddit.', run: async (ctx) => {
  const data = await getJson('https://meme-api.com/gimme');
  if (data.nsfw) fail('got an unsuitable meme, try again.');
  return ctx.reply({ image: { url: data.url }, caption: `😂 ${data.title}` });
} });
