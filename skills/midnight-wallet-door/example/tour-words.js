// Every line of the tour. Each step goes: what happens in real life, what to do now, what you'll see.
// `w` is the wallet's name; `other` is the network the page is not on.
export const STEPS = {
  connect: {
    title: 'Connect your wallet',
    life: 'You land on a new site and want to use your wallet. Most sites make you pick a network first, and then complain that you picked the wrong one.',
    now: (w) => (w ? `Press “Connect ${w}”, and say yes in its window.` : 'Press “Connect” with your wallet’s name on it, and say yes in its window.'),
    see: 'The page reads which network your wallet is on and tells you. If that isn’t the one it was showing, it asks whether to use yours.',
  },
  switch: {
    title: 'Switch networks',
    life: 'Midnight has two practice networks, Preview and Preprod. People hop between them all the time, and most sites never notice.',
    now: (w, other) => `Open ${w} and switch it to ${other}. Then come back here.`,
    see: (other) => `Within a few seconds the page says you switched and asks “Use ${other} now?”. Press the one you like.`,
  },
  lock: {
    title: 'Lock it, then unlock it',
    life: 'You walk away and your wallet locks itself. Most sites just freeze.',
    now: (w) => `Lock ${w} now, watch this page for a moment, then unlock it again.`,
    see: (w) => `“${w} is locked. Unlock it and we’ll pick up where you were.” Then it does.`,
  },
  no: {
    title: 'Say no once',
    life: 'Sometimes you change your mind when the wallet asks. A good site shrugs and carries on.',
    now: (w, other, lace, on) => (!on && !lace ? `Press “Connect ${w}”, and this time say no in its window.` : lace
      ? `${w} remembers sites you said yes to. In ${w}’s settings, find the list of sites you’ve allowed and remove this one. Then press “Connect ${w}” here, and say no.`
      : `Switch ${w} to ${other}, press “Use ${other}” here, and this time say no in ${w}’s window.`),
    see: 'The page says that’s fine, and lets you try again or carry on without a wallet.',
  },
  guest: {
    title: 'Try it without a wallet',
    life: 'Most people who visit a site don’t have a wallet yet. They should still get in.',
    now: 'Press “Continue without a wallet”.',
    see: 'You’re in, and the page doesn’t bring up wallets again.',
  },
};

/** When a step needs a connection and there isn't one: which button on the page gets it back. */
export const FIRST = (label) => `You’re not connected right now. Press “${label}” first.`;

export const SAW = {
  yes: (w) => `${w} said yes.`,
  read: (w, net) => `It read your wallet: ${w} is on ${net}.`,
  asked: (net) => `It asked before moving to ${net}.`,
  holds: (what) => `It can see what you hold: ${what}.`,
  noticed: 'It noticed that you switched.',
  moved: (net) => `You’re on ${net} now, still connected.`,
  stayed: 'You stayed where you were. It won’t ask again until you switch again.',
  locked: (w) => `It saw ${w} lock.`,
  unlocked: 'It saw you unlock it, and picked up where you were.',
  silent: (w) => `${w} doesn’t tell sites when it locks, so this page can’t know. Your connection stayed as it was.`,
  no: 'It took no for an answer. Nothing was connected.',
  guest: 'You’re in, with no wallet.',
  quiet: 'It hasn’t mentioned a wallet since.',
};

export const ASK = {
  opened: (w) => `Did ${w} open a window?`,
  byItself: (w) => `Did ${w} open a window before you pressed anything here?`,
  isLocked: (w) => `Is ${w} locked right now?`,
};

export const UI = {
  of: (n, all) => `Step ${n} of ${all}`,
  waiting: 'Watching the page for you…',
  next: 'Next step', finish: 'See your results', skip: 'Skip this step', yes: 'Yes', no: 'No', notYet: 'Not yet',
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
