// tabs.mjs: the Tab Board. One line per terminal tab: is it waiting on you, finished, still running, or idle? Off unless you set it up.
// It only looks. It never types into a tab, and it has no way to.
//
//   "tabs": { "from": "tmux" }                          asks tmux for each pane's visible screen when the page is open
//   "tabs": { "from": "~/my-tab-folder" }              reads the masked snapshots that the mirrored-workspace skill keeps in its folder
//   options: "skip": ["snap"] (tab names to leave out) · "showText": false (states only, no words from the screen)
//            "waiting": ["regex", …] (your own signs that a tab waits on you, tried on its last 15 lines)
//            "socket": "name" (tmux -L name) · "tmux": "/path/to/tmux"
//
// The four states: waiting (a question, a permission prompt, a y/n), ready (finished within the last hour), running, idle.
// It knows the screens of Claude Code, and plain shells. A program it doesn't know counts as running while it is open.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { mask } from './mask.mjs';

export const READY_MS = 60 * 60_000, OLD_MS = 4 * 60_000, TABS_MAX = 60;
const LINE_MAX = 500, TAIL = 15;
const SHELLS = /^-?(?:ba|z|fi|da|k|tc|c)?sh$/;
const RE = {
  footer: /⏵⏵|\? for shortcuts|shift\+tab to cycle/,
  stopped: /Interrupted\b.{0,40}What should Claude do instead\?/,
  working: /esc to interrupt|^\s*[·✢✳✶✻✽*]\s+[A-Z][\w'’-]{0,30}…\s*\(/,
  background: /\b\d{1,3} (?:shells?|monitors?|background tasks?)\b|\bstill running\b/,
  yesNo: /[[(]\s*y(?:es)?\s*\/\s*n(?:o)?\s*[\])]\s*[?:]*\s*$|\(y\)\s*$|\bpass(?:word|phrase)\b[^:]{0,60}:\s*$|\bpress (?:enter|return|any key)\b.{0,40}$|\bare you sure\b.{0,60}\?\s*$/i,
  prompt: /^(?:\S{1,60}[@:]\S{0,80}\s?)?[^\n]{0,80}[%$#❯➜]\s*$/,
  rule: /^\s*[─━╭╰│╌-]{4,}/,
  own: /^\s*❯\s?/,
};
// Everything from a screen goes through here before it can reach the page: control characters out, cut short, then masked.
const EXTRA = [
  // ?key=… in an address; NAME=value with a telling word anywhere in the name (DB_PASS, PGPASSWORD, STRIPE_KEY); "name": value for the
  // names that can only be a secret ("pass: 12" is a test result); a password in an address; curl -u name:pass
  [/([?&][A-Za-z0-9_.-]{0,40}(?:pass|pwd|secret|token|key|seed|mnemonic|cred|auth|sig)[A-Za-z0-9_]{0,20}=)[^\s&]+/gi, '$1[masked]'],
  [/(?<![A-Za-z0-9_.?&-])([A-Za-z0-9_.-]{0,80}(?:pass|pwd|secret|token|key|seed|mnemonic|cred|auth)[A-Za-z0-9_]{0,20}\s?=>?\s?)(?:"[^"]*"?|'[^']*'?|\S+)/gi, '$1[masked]'],
  [/(?<![A-Za-z0-9_.-])([A-Za-z0-9_.-]{0,80}(?:password|passwd|passphrase|pwd|secret|token|api[_-]?key|private[_-]?key|mnemonic|_key|_pass)["']?\s?:\s?)(?:"[^"]*"?|'[^']*'?|\S+)/gi, '$1[masked]'],
  [/(:\/\/[^\s:/@]{0,60}:)[^\s@/]{1,200}@/g, '$1[masked]@'], [/(\s(?:-u|--user)[\s=]?[^\s:]{1,60}:)\S+/g, '$1[masked]'],
  [/\b[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9-]{1,63}(?:\.[A-Za-z0-9-]{1,63}){1,5}\b/g, '[email]'], [/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, (m) => (m === '127.0.0.1' ? m : '[ip]')],
  [/(--?(?:password|passwd|pass|secret|token|api-?key|key|seed)(?:\s+|=))\S+/gi, '$1[masked]']];
export function screenText(s, n = 160) {
  let t = String(s ?? '').slice(0, LINE_MAX).replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').replace(/\s+/g, ' ').trim();
  for (const [re, to] of EXTRA) t = t.replace(re, to);
  t = mask(t).replace(/^[⏺●⎿✻✢✳✶✽·*❯\s]+/, '').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
}

export function parseTabs(raw, expand) {
  if (raw === undefined || raw === null || raw === false) return { tabs: null, errors: [] };
  const errors = [], t = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  if (typeof t.from !== 'string' || !t.from) errors.push('tabs.from must be "tmux", or the folder of the mirrored-workspace skill');
  for (const k of ['socket', 'tmux']) if (t[k] !== undefined && (typeof t[k] !== 'string' || !t[k] || t[k].startsWith('-'))) errors.push(`tabs.${k} must be text`);
  if (t.showText !== undefined && typeof t.showText !== 'boolean') errors.push('tabs.showText must be true or false');
  if (t.skip !== undefined && (!Array.isArray(t.skip) || t.skip.some((x) => typeof x !== 'string'))) errors.push('tabs.skip must be a list of tab names');
  const waiting = [];
  if (t.waiting !== undefined && !Array.isArray(t.waiting)) errors.push('tabs.waiting must be a list of regular expressions');
  else for (const [i, x] of (t.waiting ?? []).entries()) { try { waiting.push(new RegExp(String(x))); } catch { errors.push(`tabs.waiting[${i}] is not a valid regular expression`); } }
  if (errors.length) return { tabs: null, errors };
  return { tabs: { tmux: t.from === 'tmux' ? (t.tmux ? (t.tmux.includes('/') ? expand(t.tmux) : t.tmux) : 'tmux') : null, dir: t.from === 'tmux' ? null : expand(t.from), socket: t.socket ?? null, skip: t.skip ?? [], showText: t.showText !== false, waiting }, errors };
}

// One screen → { state, why, text }. command: what tmux says runs there (null when unknown). busy: it is a shell, but one that runs a script. changedAt: when it last printed something.
export function readScreen(screen, { command = null, busy = false, changedAt = null, now = Date.now(), waiting = [] } = {}) {
  const lines = String(screen ?? '').split('\n').slice(-200).map((l) => l.slice(0, LINE_MAX).replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').trimEnd()).filter((l) => l.trim());
  const tail = lines.slice(-TAIL), last = tail.at(-1) ?? '', fresh = changedAt !== null && now - changedAt <= READY_MS;
  const ended = (what) => (fresh ? { state: 'ready', why: what } : { state: 'idle', why: what });
  if (!lines.length) return { state: 'idle', why: 'an empty screen', text: null };
  const own = waiting.length ? tail.find((l) => waiting.some((re) => re.test(l))) : null;
  if (own) return { state: 'waiting', why: 'one of your own signs', text: own };
  const chat = tail.some((l) => RE.footer.test(l));
  if (tail.some((l) => RE.stopped.test(l))) return { state: 'waiting', why: 'stopped: it asks what to do instead', text: null };
  const pick = tail.findIndex((l) => /^\s*❯\s*\d{1,2}\.\s+\S/.test(l));
  if (pick >= 0 && (!chat || tail.some((l) => /Enter to select|Esc to cancel/.test(l)))) {
    const first = lines.length - tail.length + pick, q = lines.slice(Math.max(0, first - 12), first).reverse().find((l) => /\?\s*$/.test(l));
    return { state: 'waiting', why: 'a choice is on the screen', text: q ?? null };
  }
  if (tail.some((l) => RE.working.test(l))) return { state: 'running', why: 'working', text: tail.find((l) => RE.working.test(l)) };
  if (chat) {
    // above the prompt box: the reply's last line of words
    const box = tail.findLastIndex((l) => RE.own.test(l)), above = (box >= 0 ? tail.slice(0, box) : tail).filter((l) => !RE.rule.test(l) && !RE.footer.test(l) && !/^\s*✻/.test(l));
    const said = above.at(-1) ?? null;
    if (said && /\?\s*$/.test(said)) return { state: 'waiting', why: 'the last answer ends with a question', text: said };
    if (tail.some((l) => (RE.footer.test(l) || /^\s*✻/.test(l)) && RE.background.test(l))) return { state: 'running', why: 'background work', text: said };
    return { ...ended('the turn is over'), text: said };
  }
  const atShell = command !== null ? SHELLS.test(command) && !busy : RE.prompt.test(last);
  if (RE.yesNo.test(last) || (/\?\s*$/.test(last) && !atShell)) return { state: 'waiting', why: 'it asks for an answer', text: last };
  if (atShell) return { ...ended('back at the shell'), text: lines.findLast((l) => !RE.prompt.test(l)) ?? null };
  const quiet = changedAt === null ? null : Math.round((now - changedAt) / 60_000);
  return { state: 'running', why: quiet !== null && quiet >= 10 ? `open, nothing new for ${quiet < 120 ? `${quiet} min` : `${Math.floor(quiet / 60)} h`}` : 'a program is open', text: last };
}

// A service starts with a short PATH, often without the folder tmux is in: look in the usual places too.
const tmuxPath = (t) => (t !== 'tmux' ? t : [...(process.env.PATH ?? '').split(':'), '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin'].filter((d) => d.startsWith('/')).map((d) => path.join(d, 'tmux')).find((f) => fs.existsSync(f)) ?? t);
function run(cfg, args) {
  // -u: under a scheduler there is no locale, and tmux would print every special character as "_"
  const env = { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: os.homedir(), ...(process.env.TMUX_TMPDIR ? { TMUX_TMPDIR: process.env.TMUX_TMPDIR } : {}) };
  return new Promise((resolve, reject) => execFile(tmuxPath(cfg.tmux), ['-u', ...(cfg.socket ? ['-L', cfg.socket] : []), ...args], { env, timeout: 5_000, maxBuffer: 4 * 1024 * 1024 }, (e, out, err) => (e ? reject(Object.assign(new Error(String(err || e.message).trim().split('\n')[0]), { code: e.code })) : resolve(out))));
}
// tmux calls a tab that runs a shell script "bash", the same as one with a bare prompt. So ask ps which process is in front there, and
// whether it was started with a script or -c. Without ps (some containers) nothing is known, and such a tab counts as a bare prompt.
const ps = (what, pids) => new Promise((resolve) => (pids.length ? execFile('ps', ['-o', what, '-p', pids.join(',')], { env: { PATH: process.env.PATH ?? '/usr/bin:/bin' }, timeout: 5_000, maxBuffer: 1024 * 1024 }, (_, out) => resolve(String(out ?? '').split('\n').map((l) => /^\s*(\d+)\s+(.*)$/.exec(l)).filter(Boolean).map((m) => [m[1], m[2].trim()]))) : resolve([])));
export function runsScript(args) {
  const [shell, ...w] = args.slice(0, 1_000).split(/\s+/).map((x) => x.slice(0, 200)), fish = /fish$/.test(shell);
  for (let i = 0; i < w.length; i++) {
    if (/^-[A-Za-z]*c[A-Za-z]*$/.test(w[i])) return true;
    if (/^(?:--rcfile|--init-file|[-+][a-z]*[oO])$/.test(w[i]) || (fish && /^(?:-C|--init-command)$/.test(w[i]))) i++;
    else if (!/^[-+]/.test(w[i])) return true;
  }
  return false;
}
async function busyShells(pids) {
  const front = await ps('pid=,tpgid=', pids), args = new Map(await ps('pid=,args=', [...new Set(front.map(([, f]) => f).filter((f) => /^[1-9]\d*$/.test(f)))]));
  return new Set(front.filter(([pid, f]) => (args.has(f) ? !SHELLS.test(path.basename(args.get(f).split(/\s+/)[0])) || runsScript(args.get(f)) : /^[1-9]/.test(f) && f !== pid)).map(([pid]) => pid));
}
async function fromTmux(cfg) {
  let list;
  // "|" and the session name last: with no locale tmux prints a tab as "_", and a "|" in a name then shifts nothing
  try { list = await run(cfg, ['list-panes', '-a', '-F', '#{pane_id}|#{window_index}|#{pane_index}|#{window_panes}|#{window_activity}|#{pane_pid}|#{session_windows}|#{pane_current_command}|#{s/[|]/ /:window_name}|#{session_name}']); }
  catch (e) {
    if (/no server running|No such file or directory\)|error connecting to .*No such file/i.test(e.message)) return { tabs: [], note: 'no tmux server is running' };
    throw new Error(e.code === 'ENOENT' ? 'tmux was not found (set "tmux" to its full path)' : e.message);
  }
  const tabs = [], rows = list.split('\n').filter(Boolean), busy = await busyShells(rows.map((r) => r.split('|')).filter((r) => SHELLS.test(r[7]) && /^\d+$/.test(r[5]) && !cfg.skip.includes(r.slice(9).join('|'))).map((r) => r[5]));
  for (const row of rows) {
    const [id, w, p, panes, act, pid, windows, command, win, ...rest] = row.split('|'), name = rest.join('|');
    if (cfg.skip.includes(name) || !/^%\d+$/.test(id)) continue;
    if (tabs.length >= TABS_MAX) break;
    let screen; try { screen = await run(cfg, ['capture-pane', '-p', '-J', '-t', id]); } catch { continue; }   // closed a moment ago
    tabs.push({ name: name + (windows !== '1' || panes !== '1' ? ` · ${w}${panes !== '1' ? `.${p}` : ''} ${win}` : ''), command, busy: busy.has(pid), screen, changedAt: Number(act) > 0 ? Number(act) * 1000 : null, seenAt: null });
  }
  return { tabs };
}
function fromFolder(cfg) {
  const dir = path.join(cfg.dir, 'snapshots'), logs = path.join(cfg.dir, 'logs');
  let files, old = [];
  try { files = fs.readdirSync(dir); } catch { throw new Error('no snapshots folder there (is the mirrored-workspace skill set up, with its snapper running?)'); }
  try { old = fs.readdirSync(logs); } catch { /* no logs: no times */ }
  const tabs = [];
  for (const f of files) {
    const m = /^([A-Za-z0-9_-]{1,80})-w(\d+)p(\d+)\.txt$/.exec(f); if (!m || cfg.skip.includes(m[1])) continue;
    let st, text; try { st = fs.lstatSync(path.join(dir, f)); if (!st.isFile() || st.size > 4 * 1024 * 1024) continue; text = fs.readFileSync(path.join(dir, f), 'utf8'); } catch { continue; }
    const times = old.filter((l) => l.startsWith(`${m[1]}-`) && /^\d{8}(?:\.\d+)?\.log$/.test(l.slice(m[1].length + 1))).map((l) => { try { return fs.statSync(path.join(logs, l)).mtimeMs; } catch { return 0; } });
    tabs.push({ name: m[1] + (m[2] !== '0' || m[3] !== '0' ? ` · ${m[2]}.${m[3]}` : ''), command: null, screen: text.replace(/^# [^\n]*\n/, ''), changedAt: times.length ? Math.max(...times) || null : null, seenAt: st.mtimeMs });
  }
  return { tabs: tabs.sort((a, b) => b.seenAt - a.seenAt).slice(0, TABS_MAX) };
}

const ORDER = { waiting: 0, ready: 1, running: 2, idle: 3 };
// → { tabs: [{ name, state, why, text, changedAt, old }], note?, error? }. "Couldn't read it" is an error, never an empty board.
export async function board(cfg, now = Date.now()) {
  let got; try { got = cfg.dir ? fromFolder(cfg) : await fromTmux(cfg); } catch (e) { return { now, tabs: [], error: screenText(e.message, 200) }; }
  const tabs = got.tabs.map((t) => {
    const old = t.seenAt !== null && now - t.seenAt > OLD_MS, s = readScreen(t.screen, { command: t.command, busy: t.busy, changedAt: t.changedAt, now, waiting: cfg.waiting });
    return { name: screenText(t.name, 60) || '(no name)', state: old ? 'idle' : s.state, why: old ? 'no fresh snapshot: closed, or the snapper stopped' : s.why, text: cfg.showText && s.text ? screenText(s.text) || null : null, changedAt: t.changedAt, old };
  });
  tabs.sort((a, b) => a.old - b.old || ORDER[a.state] - ORDER[b.state] || (b.changedAt ?? 0) - (a.changedAt ?? 0) || a.name.localeCompare(b.name));
  return { now, tabs, ...(got.note ? { note: got.note } : {}) };
}
// The page asks every few seconds and from several devices: one read at a time, kept for five seconds.
export function makeBoard(cfg) {
  let at = 0, last = null, going = null;
  return () => { if (last && Date.now() - at < 5_000) return Promise.resolve(last); going ??= board(cfg).then((b) => { last = b; at = Date.now(); return b; }).finally(() => { going = null; }); return going; };
}
