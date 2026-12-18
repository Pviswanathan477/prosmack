import { db } from './db.js';
import { notify } from './notify.js';
import { holidaysBetween } from './holidays.js';
import { APP_TZ, dateIn } from './time.js';

/**
 * Comedy break: a famous movie / meme dialogue with an office twist, sent to every active user
 * at 10 AM, 12 PM, 3 PM and 6 PM (IST). Users can turn these off under Account → notifications ("Comedy breaks").
 * Each slot has its own pool so the joke fits the time of day; the pick rotates daily so lines don't repeat back to back.
 */
export type FunSlot = '10' | '12' | '15' | '18';
export const FUN_SLOTS: FunSlot[] = ['10', '12', '15', '18'];

export interface Dialogue { line: string; from: string; twist: string }

export const DIALOGUES: Record<FunSlot, Dialogue[]> = {
  // 10 AM: morning, starting work
  '10': [
    { line: 'Naan oru thadava sonna, nooru thadava sonna maadhiri!', from: 'Rajinikanth, Baashha', twist: 'Same goes for today’s to-do list. Open your tasks and get rolling.' },
    { line: 'I am waiting.', from: 'Vijay, Thuppakki', twist: 'And so is your first task of the day. ☕' },
    { line: 'Aaha… kilambittaangayaa kilambittaanga!', from: 'Vadivelu', twist: 'The whole team is online. Your turn!' },
    { line: 'En vazhi thani vazhi.', from: 'Rajinikanth, Padayappa', twist: 'Unique path, sure, but the deadline is the same for everyone.' },
    { line: 'Picture abhi baaki hai, mere dost!', from: 'Om Shanti Om', twist: 'The day has just started. Plenty of time to make it a hit.' },
    { line: 'To infinity and beyond!', from: 'Buzz Lightyear, Toy Story', twist: 'Or at least to 12 PM with a report ready.' },
    { line: 'May the Force be with you.', from: 'Star Wars', twist: 'And the Wi-Fi too. Good morning!' },
    { line: 'Good morning! And in case I don’t see ya: good afternoon, good evening, and good night!', from: 'The Truman Show', twist: 'Now go make today’s work look this cheerful.' },
    { line: 'Mogambo khush hua!', from: 'Mr. India', twist: 'Mogambo will be even happier when you mark your shift in on time.' },
    { line: 'Kanna, pannunga dhaan koottama varum. Singam single-a dhaan varum.', from: 'Rajinikanth, Sivaji', twist: 'Lion or not, the morning stand-up is a group activity.' },
  ],
  // 12 PM: report time / pre-lunch
  '12': [
    { line: 'Kitne aadmi the?', from: 'Gabbar Singh, Sholay', twist: 'Doesn’t matter. How many 12 PM reports were sent? Make sure yours is one.' },
    { line: 'Vada poche!', from: 'Vadivelu', twist: 'Don’t let the 12 PM report go the same way. Submit it before lunch!' },
    { line: 'Show me the money!', from: 'Jerry Maguire', twist: 'Show me the 12 PM report first, then lunch. 🍛' },
    { line: 'Houston, we have a problem.', from: 'Apollo 13', twist: 'The problem: it’s 12 PM and lunch isn’t here yet. Send your report while you wait.' },
    { line: 'Utha le re baba!', from: 'Baburao, Hera Pheri', twist: 'Before he takes anyone, finish that report. Lunch is close.' },
    { line: 'Ennai vechu comedy keemedy pannaliye?', from: 'Vadivelu', twist: 'No comedy, only a gentle reminder: 12 PM report time.' },
    { line: 'Winter is coming.', from: 'Game of Thrones', twist: 'So is lunch. Wrap up your morning update first.' },
    { line: 'Rasode mein kaun tha?', from: 'Saath Nibhaana Saathiya meme', twist: 'Whoever it was, lunch smells good. Send that report and go find out.' },
    { line: 'Yeh Baburao ka style hai!', from: 'Hera Pheri', twist: 'Your style: reports submitted before 12:15. Keep it up.' },
    { line: 'Just keep swimming.', from: 'Dory, Finding Nemo', twist: 'Half the day is done. Lunch is the shore. 🐟' },
  ],
  // 3 PM: afternoon slump
  '15': [
    { line: 'Mudiyala…', from: 'Vadivelu', twist: 'That 3 PM feeling. Stretch, sip some water, and push through!' },
    { line: 'Enna koduma Saravanan idhu?', from: 'Prabhu, Chandramukhi', twist: 'A post-lunch nap attack, that’s what. Grab a tea and beat it.' },
    { line: 'Why so serious?', from: 'The Joker, The Dark Knight', twist: 'Smile, it’s chai time. Then back to those tasks.' },
    { line: 'This is fine. 🔥', from: 'This Is Fine meme', twist: 'It is fine. Check your deadlines, though, just in case.' },
    { line: 'Naanum rowdy dhaan!', from: 'Vadivelu', twist: 'Be a productivity rowdy this afternoon. Close one more task.' },
    { line: 'You shall not pass!', from: 'Gandalf, The Lord of the Rings', twist: '…said the deadline. Unless you finish before 5 PM.' },
    { line: '25 din mein paisa double!', from: 'Hera Pheri', twist: 'No shortcuts here. Two more hours of focus doubles today’s output.' },
    { line: 'One does not simply skip the 3 PM tea.', from: 'Boromir meme, The Lord of the Rings', twist: 'Go get it. Your tasks will still be here in ten minutes.' },
    { line: 'Hello darkness, my old friend.', from: 'Sound of Silence meme', twist: 'Post-lunch sleepiness has entered the chat. Splash some water and fight it!' },
    { line: 'I’ll be back.', from: 'The Terminator', twist: 'Take a 5-minute break, then be back to crush the rest of the day.' },
  ],
  // 6 PM: wrap-up
  '18': [
    { line: 'Aaha… kilambittaangayaa kilambittaanga!', from: 'Vadivelu', twist: 'Before you leave: work report sent? Shift marked out? Then kilambunga! 🏠' },
    { line: 'That’s all folks!', from: 'Looney Tunes', twist: 'Day done. Save your work and go home happy.' },
    { line: 'Picture abhi baaki hai, mere dost!', from: 'Om Shanti Om', twist: 'The sequel is tomorrow. Rest well tonight.' },
    { line: 'I’ll be back.', from: 'The Terminator', twist: 'Tomorrow, 10 AM sharp. Have a good evening!' },
    { line: 'Mission accomplished.', from: 'Every action movie ever', twist: 'Close your tasks for today and log off with pride.' },
    { line: 'Vandhutten nu sollu, thirumbi vandhutten nu sollu.', from: 'Rajinikanth, Kabali', twist: 'Going home now, coming back stronger tomorrow.' },
    { line: 'Pushpa, Pushpa Raj… main jhukega nahi!', from: 'Pushpa: The Rise', twist: 'Don’t bow to the traffic either. Safe ride home! 🛵' },
    { line: 'Hasta la vista, baby.', from: 'Terminator 2', twist: 'See you tomorrow. Don’t forget to mark your shift out.' },
    { line: 'All izz well.', from: '3 Idiots', twist: 'Today’s done, all izz well. Go relax.' },
    { line: 'Idhu eppadi irukku?', from: 'Rajinikanth, 16 Vayathinile', twist: 'Your work today? Pretty great. Laptop shut, chai on. See you tomorrow!' },
  ],
};

const HEADERS: Record<FunSlot, string> = {
  '10': '🎬 Morning masala',
  '12': '🎬 Lunch-time dialogue',
  '15': '🎬 3 PM chai break',
  '18': '🎬 Packing-up dialogue',
};

/** Days since 2026-01-01, so the pick changes every day and cycles through the whole pool. */
function dayNumber(ymd: string): number {
  return Math.floor((Date.parse(ymd + 'T00:00:00Z') - Date.parse('2026-01-01T00:00:00Z')) / 86_400_000);
}

export function pickDialogue(slot: FunSlot, ymd: string): Dialogue {
  const pool = DIALOGUES[slot];
  const n = dayNumber(ymd);
  return pool[((n % pool.length) + pool.length) % pool.length];
}

/** Send one comedy dialogue for a slot. Skips Sundays and Tamil Nadu Govt holidays. Dedupe-safe if cron fires twice. */
export async function runFunDialogue(slot: FunSlot, now = new Date()): Promise<{ date: string; skipped?: string; sent: number; line?: string }> {
  const today = dateIn(APP_TZ, now);
  const { holidays } = await holidaysBetween(today, today);
  if (holidays.length) return { date: today, skipped: holidays[0].name, sent: 0 };
  const d = pickDialogue(slot, today);
  const rows = await db()`select u.id from users u left join notification_prefs np on np.user_id = u.id
    where u.status = 'active' and coalesce(np.fun, true)`;
  const sent = await notify(rows.map((r: any) => r.id), {
    title: `${HEADERS[slot]}: “${d.line}”`,
    body: `— ${d.from}. ${d.twist}`,
    kind: 'fun',
    link: '/crm',
    dedupeKey: `fun:${today}:${slot}`,
  });
  return { date: today, sent, line: d.line };
}
