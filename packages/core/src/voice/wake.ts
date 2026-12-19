/**
 * Wake word matching on transcripts.
 *
 * Kelpie keeps the mic on and answers when an utterance starts with its name
 * ("Kelpie, open Safari", "Hey Kelpie … what's on my calendar"). There is no
 * separate keyword-spotting model: the dictation model already transcribes
 * every utterance the VAD hears, and the name is a recognition hotword, so the
 * transcript is the signal. Matching is fuzzy because a made-up name comes back
 * in many spellings ("kelpy", "kelp e", "kelpi").
 *
 * The name must open the utterance (after at most a greeting and a filler), so
 * a sentence that merely mentions Kelpie in the middle never wakes it.
 */

const GREETINGS = new Set(['hey', 'hi', 'hay', 'ok', 'okay', 'yo', 'hello', 'oi', 'a', 'eh']);
const FILLERS = new Set(['um', 'uh', 'er', 'erm', 'so', 'oh', 'well', 'and']);

export interface WakeMatch {
  /** The words after the wake phrase, as transcribed ("open Safari"). */
  rest: string;
}

interface Word {
  raw: string;
  norm: string;
}

function words(text: string): Word[] {
  return text
    .split(/\s+/)
    .filter(Boolean)
    .map((raw) => ({ raw, norm: normalize(raw) }))
    .filter((w) => w.norm);
}

export function normalize(word: string): string {
  return word
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^\p{L}\p{N}]/gu, '');
}

export function editDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const cur = [i];
    for (let j = 1; j <= b.length; j += 1) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length];
}

/** How many edits a heard word may differ from a name word by. */
function allowance(len: number): number {
  if (len <= 3) return 0;
  if (len <= 6) return 1;
  return 2;
}

/** Rough sound-alike folding so "kelpy"/"kelpie"/"kelpi" and "c"/"k" meet. */
function fold(s: string): string {
  return s
    .replace(/ph/g, 'f')
    .replace(/c(?=[eiy])/g, 's')
    .replace(/c|q/g, 'k')
    .replace(/(ie|ee|ey|y|i|e)$/g, 'i')
    .replace(/(.)\1+/g, '$1');
}

/** Edit distance after folding, or null when too far to count as the name. */
function distance(heard: string, want: string): number | null {
  if (heard === want) return 0;
  const a = fold(heard);
  const b = fold(want);
  if (a === b) return 0;
  const d = editDistance(a, b);
  return d <= allowance(b.length) ? d : null;
}

/** The name's words, without a leading greeting the user typed ("Hey Jarvis" → ["jarvis"]). */
export function wakeWords(wakeWord: string): string[] {
  const ws = words(wakeWord).map((w) => w.norm);
  while (ws.length > 1 && GREETINGS.has(ws[0])) ws.shift();
  return ws;
}

/**
 * Tries to match `name` (normalized words) at word index `i`, allowing one
 * name word to arrive split in two ("kelp e"). Returns the index after it.
 */
function matchAt(ws: Word[], i: number, name: string[]): number | null {
  let k = i;
  for (const part of name) {
    if (k >= ws.length) return null;
    const one = distance(ws[k].norm, part);
    const two = k + 1 < ws.length ? distance(ws[k].norm + ws[k + 1].norm, part) : null;
    // "kelp e": the joined pair is closer than "kelp" alone.
    const fragment = k + 1 < ws.length && ws[k + 1].norm.length <= 2;
    if (two !== null && (one === null || two < one || (two === one && fragment))) k += 2;
    else if (one !== null) k += 1;
    else return null;
  }
  return k;
}

export function matchWake(text: string, wakeWord: string): WakeMatch | null {
  const name = wakeWords(wakeWord);
  if (!name.length) return null;
  const ws = words(text);
  // Skip at most one filler and one greeting before the name: "uh, hey Kelpie".
  const starts = [0];
  let i = 0;
  if (i < ws.length && FILLERS.has(ws[i].norm)) starts.push(++i);
  if (i < ws.length && GREETINGS.has(ws[i].norm)) starts.push(++i);
  for (const start of starts) {
    const end = matchAt(ws, start, name);
    if (end === null) continue;
    const rest = ws
      .slice(end)
      .map((w) => w.raw)
      .join(' ')
      .replace(/^[\s,.;:!?-]+/, '')
      .trim();
    return { rest: rest ? rest[0].toUpperCase() + rest.slice(1) : '' };
  }
  return null;
}

/**
 * True once an utterance has clearly started with something other than the
 * name, so later partials of it need not be checked.
 */
export function clearlyNotWake(text: string, wakeWord: string): boolean {
  const name = wakeWords(wakeWord);
  const ws = words(text);
  return ws.length >= name.length + 3 && !matchWake(text, wakeWord);
}

const DANGLING = new Set([
  'and', 'or', 'but', 'so', 'then', 'to', 'the', 'a', 'an', 'of', 'for', 'with', 'in', 'on', 'at', 'from', 'my', 'your',
  'that', 'this', 'about', 'into', 'um', 'uh', 'er', 'like', 'is', 'are', 'please', 'also', 'if', 'because', 'by', 'as',
]);

/** The command so far ends mid-thought ("email Dana that"), so wait longer before sending. */
export function soundsUnfinished(text: string): boolean {
  const last = words(text).at(-1)?.norm ?? '';
  return DANGLING.has(last) || /[,;:-]\s*$/.test(text.trim());
}

/** A word heard for "stop": the word itself, or a lone mishearing of it. */
function stopWord(w: string): boolean {
  if (w === 'stop') return true;
  // One letter or a clipped onset away ("Stock.", "Stopp", "Shop", "top"): no
  // single word like that is a task, and erring toward stop is the safe side.
  if (/^(stock|stocks|stomp|stops|stopped|stopping|stuck|top|stoppe)$/.test(w)) return true;
  return /^s\w{2,4}$/.test(w) && editDistance(w, 'stop') === 1 && !/^(stay|step|show|save|send|scan|sort|skip|stab)$/.test(w);
}

/** Words that may come around a spoken "stop" without making it something else: "no, stop", "okay stop it". */
const STOP_LEAD = new Set(['no', 'ok', 'okay', 'hey', 'oh', 'um', 'uh', 'wait', 'please', 'just']);
const STOP_TAIL = new Set(['it', 'that', 'now', 'please', 'right', 'there']);

/**
 * Spoken control words: acted on at once, and allowed while a task is running.
 * `name` (the wake word) may open or close a stop ("Kelpie, stop", "stop Kelpie").
 */
export function controlWord(text: string, name?: string): 'stop' | 'pause' | 'resume' | 'sleep' | null {
  const t = words(text).map((w) => w.norm).join(' ');
  // End the conversation (not the task): back to answering only to the name.
  if (/^(ok |okay |alright |thanks |thank you )?(stop listening|you can stop listening|thats all|that is all|thats it|that will be all|thatll be all|im done|we re done|were done|go to sleep|goodbye|good bye|bye|bye bye|see you|thanks|thank you|thank you very much|thanks a lot|cheers)( for now| thanks| thank you)?$/.test(t)) return 'sleep';
  if (/^(stop|cancel|abort|halt|never ?mind|forget it|quit it)( it| that| now| please)*$/.test(t)) return 'stop';
  if (/^(pause|hold on|wait|hang on)( a (sec|second|moment|minute))?( please)?$/.test(t)) return 'pause';
  if (/^(resume|continue|go on|keep going|carry on|go ahead)( please)?$/.test(t)) return 'resume';
  if (isStop(t, name)) return 'stop';
  return null;
}

/**
 * "Stop" said the way people say it to a machine that keeps going: repeated
 * ("stop, stop"), with a lead-in ("no, stop", "okay stop it") or with the
 * name ("stop Kelpie"); or one word misheard for it ("Stock.").
 */
function isStop(t: string, name?: string): boolean {
  let ws = t.split(' ').filter(Boolean);
  if (!ws.length || ws.length > 6) return false;
  const nameWords = name ? wakeWords(name) : [];
  const isName = (w: string) => nameWords.length === 1 && distance(w, nameWords[0]) !== null;
  while (ws.length > 1 && (STOP_LEAD.has(ws[0]) || isName(ws[0]))) ws = ws.slice(1);
  while (ws.length > 1 && (STOP_TAIL.has(ws.at(-1)!) || isName(ws.at(-1)!))) ws = ws.slice(0, -1);
  if (ws.length === 1) return stopWord(ws[0]);
  // Repeated: every word is "stop" (one of them may be misheard).
  return ws.length <= 4 && ws.filter((w) => w === 'stop').length >= 1 && ws.every(stopWord);
}

const LIVE_STOP_EXTRA = new Set(['no', 'ok', 'okay', 'hey', 'oh', 'wait', 'please', 'just', 'it', 'now', 'right']);

/**
 * "Stop" in the live words of an utterance (a partial), where acting early
 * must not misfire: only the word itself ("stop", "no, stop", "okay stop it",
 * "Kelpie, stop"), never a mishearing ("shop") or "cancel", which a partial
 * often turns out to be the start of something else ("cancel my 3 pm").
 */
export function liveStop(text: string, name?: string): boolean {
  const ws = words(text).map((w) => w.norm);
  if (!ws.length || ws.length > 6 || !ws.includes('stop')) return false;
  const nameWords = name ? wakeWords(name) : [];
  const isName = (w: string) => nameWords.length === 1 && distance(w, nameWords[0]) !== null;
  return ws.every((w) => w === 'stop' || LIVE_STOP_EXTRA.has(w) || isName(w));
}

/**
 * A long utterance (often someone else talking, or a TV) with an unmistakable
 * stop in it: "stop, stop" or "Kelpie, stop" / "stop, Kelpie", anywhere, since
 * the other talker's words keep coming after it. One "stop" in a sentence
 * ("… at the next stop") doesn't count.
 */
export function stopPair(text: string, name?: string): boolean {
  const ws = words(text).map((w) => w.norm);
  const nameWords = name ? wakeWords(name) : [];
  const isName = (w: string) => nameWords.length === 1 && distance(w, nameWords[0]) !== null;
  for (let i = 1; i < ws.length; i += 1) {
    const prev = ws[i - 1];
    const cur = ws[i];
    if (cur === 'stop' && (prev === 'stop' || isName(prev))) return true;
    if (prev === 'stop' && isName(cur)) return true;
  }
  return false;
}

/**
 * One word that is no command: not a control word and not something the
 * caller can act on alone (`actionable`, e.g. the fast path). In a
 * conversation, where no name is needed, such a word is noise or the room.
 */
export function strayWord(text: string, actionable: (text: string) => boolean = () => false): boolean {
  return words(text).length === 1 && !controlWord(text) && !actionable(text);
}

const JOINERS = /^(and|and then|then|also|plus|and also|after that)\b[\s,]*/i;

/**
 * `rest` carries on `first` ("and open it" after "Go to Google."): the whole
 * sentence, "Go to Google and open it". Null when `rest` starts afresh.
 */
export function continuation(first: string, rest: string): string | null {
  const r = rest.trim();
  if (!JOINERS.test(r) || words(r).length < 2) return null;
  const head = first.trim().replace(/[.!?…]+$/, '');
  if (!head) return null;
  const tail = r.replace(/^\p{Lu}(?=\p{Ll})/u, (c) => c.toLowerCase());
  return `${head} ${tail}`;
}
