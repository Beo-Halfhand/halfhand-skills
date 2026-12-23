// Every line of the tour. Each step goes: what happens in real life, what to do now, what you'll see.
// `w` is the wallet's name; `other` is the network the page is not on.
export const STEPS = {
  connect: {
    title: 'Connect your wallet',
    life: 'You land on a new site and want to use your wallet. Most sites make you pick a network first, and then complain that you picked the wrong one.',
    now: (w) => (w ? `Press “Connect ${w}”, and say yes when it asks.` : 'Press the button with your wallet’s name on it, and say yes when it asks.'),
    see: 'The page reads which network your wallet is on and tells you. If that isn’t the one it was showing, it asks whether to use yours.',
  },
  switch: {
    title: 'Switch networks',
    life: 'Midnight has two places to practice, called Preview and Preprod. Each has its own pretend money. People hop between them all the time, and most sites never notice.',
    now: (w, other) => `Open ${w} and switch it to ${other}. Then come back here.`,
    see: (other) => `Within a few seconds the page says you switched and asks “Use ${other} now?”. Press the one you like.`,
  },
  lock: {
    title: 'Lock it, then unlock it',
    life: 'You walk away and your wallet locks itself. Most sites just freeze.',
    now: (w, other, lace) => (lace ? `Lock ${w} now, watch this page for a moment, then unlock it again.` : `Lock ${w} now. Then answer the question below.`),
    see: (w, lace) => (lace ? `“${w} is locked. Unlock it and we’ll pick up where you were.” Then it does.` : `Nothing changes here, and that’s the honest answer: ${w} doesn’t tell sites when it locks.`),
  },
  no: {
    title: 'Say no once',
    life: 'Sometimes you change your mind when the wallet asks. A good site shrugs and carries on.',
    now: (w, other, lace, on) => (!on ? `Press “Connect ${w}”, and this time say no when it asks.` : lace
      ? `${w} remembers sites you said yes to. Take this page off its list of allowed sites. Then press “Connect ${w}” here, and say no.`
      : `Switch ${w} to ${other}, press “Use ${other}” here, and this time say no when it asks.`),
    see: 'The page says that’s fine, and lets you try again or carry on without a wallet.',
  },
  guest: {
    title: 'Try it without a wallet',
    life: 'Most people who visit a site don’t have a wallet yet. They should still get in.',
    now: 'Press “Continue without a wallet”.',
    see: 'You’re in, and the page won’t ask about wallets unless you press something.',
  },
};

/** With the pretend wallets: where to do it. */
export const PRACTICE = {
  connect: 'Your pretend wallet asks in the dashed box.',
  switch: 'Do it in the dashed box. It has its own Preview and Preprod buttons.',
  lock: 'The button for it is in the dashed box.',
  no: (lace) => (lace ? 'Press “Take this page off its list” in the dashed box.' : 'Your pretend wallet is in the dashed box.'),
};
export const NO_WALLET = 'You don’t have a Midnight wallet in this browser. That’s fine: take the tour with pretend ones.';
export const ANSWER = (w) => `${w} is waiting for you. Answer it first. If it’s locked, unlock it.`;
export const LET_GO = (label) => `Press “${label}” first. Then press “Continue without a wallet”.`;
export const SAID_YES = (w, lace) => (lace ? `${w} still had this page on its list, so it didn’t ask.` : 'You said yes that time. That’s fine, have another go.');
/** When a step needs a connection and there isn't one: which button on the page gets it back. */
export const FIRST = (label) => `You’re not connected right now. Press “${label}” first.`;

export const SAW = {
  yes: (w) => `${w} said yes.`,
  read: (w, net) => `This page read your wallet: ${w} is on ${net}.`,
  asked: (net) => `This page asked before moving to ${net}.`,
  holds: (what) => `This page can see what you hold: ${what}.`,
  noticed: 'This page noticed that you switched.',
  moved: (net) => `You’re connected on ${net} now.`,
  stayed: 'You stayed where you were. This page won’t bring it up again by itself.',
  stayedApart: (w) => `You stayed where you were. ${w} hangs up when you switch, so you’re not connected until you press its button again.`,
  locked: (w) => `This page saw ${w} lock.`,
  unlocked: 'It saw you unlock it too, and picked up where you were.',
  silent: (w) => `${w} doesn’t tell sites when it locks, so no page can know. Your connection stayed as it was. You can unlock it now.`,
  no: 'This page took no for an answer. Nothing was connected.',
  guest: 'You’re in, with no wallet.',
  quiet: 'This page hasn’t asked you about a wallet since.',
};

export const ASK = {
  opened: (w) => `Did ${w} open a window?`,
  byItself: (w) => `When you switched, did ${w} pop up a window here by itself?`,
  isLocked: (w) => `Did you lock ${w}?`,
};

export const UI = {
  of: (n, all) => `Step ${n} of ${all}`,
  waiting: 'Watching the page for you…',
  next: 'Next step', finish: 'See your results', skip: 'Skip this step', yes: 'Yes', no: 'No', practice: 'Use pretend wallets',
  done: 'That’s the tour',
  doneSub: 'Here’s what this page saw. If something felt off, write it at the end before you copy.',
  skipped: 'Skipped.',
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
