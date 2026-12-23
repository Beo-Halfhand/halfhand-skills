// Every line of the tour. Each step says what happens in real life, then the ONE thing to do now, then what you'll see.
// The thing to do always says where: on this page, or in the wallet. A real person looked for the wallet's "no" on our page.
//
// Most lines get `c`, what is true right now:
//   w       the wallet's name            lace     true for Lace              pretend  true with the pretend wallets
//   on, to  networks, by their labels: where the wallet is, and the other one           back   true on the way back
//   button  the words on the door's own button                             yes, no, sign, dont   the wallet's own buttons

/** What the wallets' own windows say, read from 1AM 6.4.37 and Lace 2.5.3 in English (references/wallets.md). */
export const BUTTONS = {
  '1am': { yes: 'Approve', no: 'Reject', sign: 'Approve', dont: 'Reject' },
  lace: { yes: 'Authorize', no: 'Cancel', sign: 'Sign', dont: 'Deny' },
  other: {},
};

const inWallet = (c) => (c.pretend ? 'In the dashed box' : `In ${c.w}, not on this page`);
const press = (label, say) => (label ? `press “${label}”` : say);
const opens = (c, what) => (c.pretend ? `The dashed box asks you: ${what} there.` : `A ${c.w} window opens. In that window, not on this page, ${what}.`);
const yes = (c) => press(c.yes, 'say yes');
const no = (c) => press(c.no, 'say no');
const dont = (c) => press(c.dont, 'say no');
const cap = (s) => s[0].toUpperCase() + s.slice(1);

/** The one thing to do now. */
export const NOW = {
  start: (c) => `On this page, press the button with your wallet’s name on it. ${c.pretend ? 'Then answer in the dashed box.' : 'Your wallet opens its own window. Say yes in that window, not on this page.'}`,
  connect: (c) => `On this page, press “${c.button}”. ${opens(c, yes(c))}`,
  answer: (c) => (c.pretend ? `The dashed box is asking you. ${cap(yes(c))} there.` : `${c.w} is asking you. In its window, not on this page, ${yes(c)}. If it’s locked, unlock it first.`),
  answerNo: (c) => (c.pretend ? `The dashed box is asking you. ${cap(no(c))} there.` : `${c.w} is asking you. In its window, not on this page, ${no(c)}.`),
  pick: (c) => `On this page, press “${c.button}” to come along, or stay where you were. Both are fine.`,
  elsewhere: (c) => `${c.on ? `You’re on ${c.on}` : `${c.w} is on a network this page can’t read`}. This tour works on Preview and Preprod. ${inWallet(c)}, switch to either one.${c.button ? ` Then press “${c.button}” on this page.` : ''}`,
  unlock: (c) => `${inWallet(c)}, unlock it.`,
  first: (c) => `You’re not connected right now. On this page, press “${c.button}” first.`,
  // switching, there and back
  switch: (c) => (c.back ? `You’re on ${c.on} now. Go back the same way. ${inWallet(c)}, switch to ${c.to}.` : `You’re on ${c.on}. ${inWallet(c)}, switch to ${c.to}.`),
  come: (c) => `On this page, press “${c.button}”.${c.lace ? '' : ` ${opens(c, yes(c))} ${c.w} always asks again after a switch, so that’s right.`}`,
  // locking
  lock: (c) => `${inWallet(c)}, ${c.lace || !c.yes ? 'lock it' : 'open the menu and press “Lock Wallet”'}. Then come back and press the button below, on this page.${c.lace && !c.pretend ? ' (If you can’t find a lock button, Lace’s settings have a timer for it.)' : ''}`,
  lockAgain: (c) => `${inWallet(c)}, lock it. Then press the button below again, on this page.`,
  unlockAsk: (c) => `${inWallet(c)}, unlock it. Then press the button below again, on this page. This time ${c.w} opens its window.`,
  answerDont: (c) => (c.pretend ? `The dashed box is asking you. ${cap(dont(c))} there. Nothing gets signed.` : `${c.w} is asking you. In its window, not on this page, ${dont(c)}. Nothing gets signed.`),
  unlockWatch: (c) => `${inWallet(c)}, unlock it. This page will notice by itself.`,
  asked: (c) => `This page asked ${c.w}. Waiting for its answer…`,
  // saying no
  switchFirst: (c) => `${c.w} knows this page now, so it would let you straight in. Give it a reason to ask: ${inWallet(c).replace(/^In/, 'in')}, switch to ${c.to}.`,
  takeOff: (c) => (c.pretend ? `${c.w} remembers sites you said yes to. In the dashed box, press “Take this page off its list”.` : `${c.w} remembers sites you said yes to. In ${c.w}, not on this page, open Settings, then “Authorized DApps”, and remove this page.`),
  sayNo: (c) => `On this page, press “${c.button}”. ${opens(c, no(c))}`,
  // without a wallet
  guest: () => 'On this page, press “Continue without a wallet”.',
  letGo: (c) => `On this page, press “${c.button}” first. Then press “Continue without a wallet”.`,
  noWallet: () => 'You don’t have a Midnight wallet in this browser. That’s fine: take the tour with pretend ones, on this page.',
};
/** These happen in the wallet, so the tour shows its picture next to them. */
export const IN_WALLET = ['answer', 'answerNo', 'answerDont', 'elsewhere', 'unlock', 'switch', 'lock', 'lockAgain', 'unlockAsk', 'unlockWatch', 'switchFirst', 'takeOff'];

export const STEPS = {
  connect: {
    title: 'Connect your wallet',
    life: 'You land on a new site and want to use your wallet. Most sites make you pick a network first, and then complain that you picked the wrong one.',
    see: () => 'This page tells you which network you’re on. There’s nothing to set up first.',
  },
  switch: {
    title: 'Switch networks, there and back',
    life: 'Midnight has two places to practice, called Preview and Preprod. Each has its own pretend money. People hop between them all the time, and most sites never notice.',
    see: () => 'Within a few seconds this page says you switched, and asks if you want to come along.',
  },
  lock: {
    title: 'Lock it, and let the page ask',
    life: 'You walk away and your wallet locks itself. Then a page asks it for something. Nothing should get through.',
    see: (c) => `This page asks ${c.w} to sign a short note: “${NOTE}” Signing one costs nothing, and the note goes nowhere. A locked wallet should say no.`,
  },
  no: {
    title: 'Say no once',
    life: 'Sometimes you change your mind when the wallet asks. A good site shrugs and carries on.',
    see: () => 'This page says that’s fine, and lets you try again or carry on without a wallet.',
  },
  guest: {
    title: 'Try it without a wallet',
    life: 'Most people who visit a site don’t have a wallet yet. They should still get in.',
    see: () => 'You’re in, and the page won’t ask about wallets unless you press something.',
  },
};
/** What the wallet is asked to sign in step 3. Words only: no transfer, no transaction, and the page throws the answer away. */
export const NOTE = 'Wallet door test. This is only a note. It moves nothing.';

export const SAW = {
  on: (net, w) => `You’re on ${net}. This page read that from ${w}.`,
  asked: (net) => `It asked before moving to ${net}.`,
  holds: (what) => `It can see what you hold: ${what}.`,
  stayed: 'You stayed where you were. This page won’t bring it up again by itself.',
  noticed: 'You switched, and this page noticed.',
  noticedBack: 'You switched back, and it noticed that too.',
  askedAgain: (w) => `${w} asked you again before it let this page in. It always does that after a switch.`,
  moved: (net) => `You’re connected on ${net}.`,
  movedBack: (net) => `You’re connected on ${net} again.`,
  refused: (w) => `${w} was locked and said no to this page. Nothing was signed.`,
  lockSeen: (w) => `This page saw ${w} lock.`,
  silent: (w) => `${w} doesn’t tell sites that it locked. A page finds out when it asks for something, like now.`,
  wantsPassword: (w) => `${w} was locked, and asked for your password before anything else.`,
  awake: (w) => `Unlocked, ${w} asked you first. That’s how it should be.`,
  unlocked: 'It saw you unlock it too, and picked up where you were.',
  no: 'This page took no for an answer. Nothing was connected.',
  guest: 'You’re in, with no wallet.',
  quiet: 'This page hasn’t asked you about a wallet since.',
  finding: (w) => `STOP AND TELL US: ${w} signed the note while it was locked.`,
};

/** What the tour says when a step goes another way than it hoped. */
export const NOTES = {
  saidYes: (c) => (c.lace ? `${c.w} still had this page on its list, so it didn’t ask.` : 'You’re connected, so that was a yes. That’s fine, have another go.'),
  notLocked: (c) => `${c.w} asked you, so it wasn’t locked. That’s fine. Lock it and have another go.`,
  stillLocked: (c) => `${c.w} is still locked: it said no again.`,
  slow: (c) => `${c.w} didn’t say no straight away. Look for its window. What does it want from you?`,
  signOpen: (c) => `Then it isn’t locked. ${cap(dont(c))} in that window, lock ${c.w}, and have another go.`,
  cant: (c) => `${c.w} can’t sign notes, so this step can’t show you anything. Skip it.`,
  other: (c) => `${c.w} answered something else${c.said ? `: “${c.said}”` : ''}. Have another go, or skip this step.`,
  finding: (c) => `Stop here, please, and tell us. ${c.w} signed while it was locked, and that should never happen. The note is harmless and nothing moved. Copy your results and send them.`,
};

export const ASK = {
  opened: (w) => `Did ${w} open a window?`,
  noPress: (w) => `Did a ${w} window open at a moment when you hadn’t pressed anything?`,
  wasLocked: (w) => `${w} signed the note. Was it locked when you pressed the button?`,
};

export const UI = {
  of: (n, all) => `Step ${n} of ${all}`,
  leg: (n) => `Part ${n} of 2`,
  waiting: 'Watching the page for you…',
  sign: (w) => `Ask ${w} to sign a note`,
  password: 'My password', signature: 'To sign the note',
  next: 'Next step', finish: 'See your results', skip: 'Skip this step', yes: 'Yes', no: 'No', practice: 'Use pretend wallets',
  done: 'That’s the tour',
  doneSub: 'Here’s what this page saw. If something felt off, write it at the end before you copy.',
  skipped: 'Skipped.',
  openedLine: (yn) => `Window opened when connecting: ${yn}`,
  noPressLine: (yn) => `Window opened without a press: ${yn}`,
  again: (w) => `Take the tour again with ${w}`,
  stop: (w) => `You can take it again with ${w}, or stop here.`,
  versions: 'Version numbers (skip this if you like)',
  versionsWhy: 'Wallets change often. If something looked wrong, the version tells us which one to look at.',
  versionsHow: 'In Chrome, open the menu at the top right, then Extensions, then Manage Extensions. Press Details on your wallet: the version is on that page.',
  versionOf: (w) => `${w} version`,
  browser: 'Browser',
  felt: 'Anything that made you stop and think?',
  copy: 'Copy my results', copied: 'Copied. Paste it to whoever asked you.', byHand: 'Copy the text below.',
  over: 'Start over',
};
