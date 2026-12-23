// Every line of the tour. Each step says what happens in real life, then the ONE thing to do now, then what you'll see.
// The thing to do always says where: on this page, or in the wallet. A real person looked for the wallet's button on our page.
//
// Most lines get `c`, what is true right now:
//   w       the wallet's name            lace     true for Lace              pretend  true with the pretend wallets
//   on, to  networks, by their labels: where the wallet is, and the other one           back   true on the way back
//   button  the words on the door's own button                             yes     the wallet's own button

/** What the wallets' own windows say, read from 1AM 6.4.37 and Lace 2.5.3 in English (references/wallets.md). */
export const BUTTONS = {
  '1am': { yes: 'Approve' },
  lace: { yes: 'Authorize' },
  other: {},
};

const inWallet = (c) => (c.pretend ? 'In the dashed box' : `In ${c.w}, not on this page`);
const yes = (c) => (c.yes ? `press “${c.yes}”` : 'say yes');
const opens = (c) => (c.pretend ? `The dashed box asks you: ${yes(c)} there.` : `A ${c.w} window opens. In that window, not on this page, ${yes(c)}.`);
const cap = (s) => s[0].toUpperCase() + s.slice(1);

/** The one thing to do now. */
export const NOW = {
  start: (c) => `On this page, press the button with your wallet’s name on it. ${c.pretend ? 'Then answer in the dashed box.' : 'Your wallet opens its own window. Say yes in that window, not on this page.'}`,
  connect: (c) => `On this page, press “${c.button}”. ${opens(c)}`,
  answer: (c) => (c.pretend ? `The dashed box is asking you. ${cap(yes(c))} there.` : `${c.w} is asking you. In its window, not on this page, ${yes(c)}. If it’s locked, unlock it first.`),
  pick: (c) => `On this page, press “${c.button}” to come along, or stay where you were. Both are fine.`,
  elsewhere: (c) => `${c.on ? `You’re on ${c.on}` : `${c.w} is on a network this page can’t read`}. This tour works on Preview and Preprod. ${inWallet(c)}, switch to either one.${c.button ? ` Then press “${c.button}” on this page.` : ''}`,
  unlock: (c) => `${inWallet(c)}, unlock it.`,
  first: (c) => `You’re not connected right now. On this page, press “${c.button}” first.`,
  // switching, there and back
  switch: (c) => (c.back ? `You’re on ${c.on} now. Go back the same way. ${inWallet(c)}, switch to ${c.to}.` : `You’re on ${c.on}. ${inWallet(c)}, switch to ${c.to}.`),
  come: (c) => `On this page, press “${c.button}”.${c.lace ? '' : ` ${opens(c)} ${c.w} always asks again after a switch, so that’s right.`}`,
  // without a wallet
  guest: () => 'On this page, press “Continue without a wallet”.',
  letGo: (c) => `On this page, press “${c.button}” first. Then press “Continue without a wallet”.`,
  looking: () => 'This page is looking for your wallet…',
  noWallet: () => 'You don’t have a Midnight wallet in this browser. That’s fine: take the tour with pretend ones, on this page.',
};
/** These happen in the wallet, so the tour shows its picture next to them. */
export const IN_WALLET = ['answer', 'elsewhere', 'unlock', 'switch'];

export const STEPS = {
  connect: {
    title: 'Connect your wallet',
    life: 'You land on a new site and want to use your wallet. Most sites make you pick a network first, and then complain that you picked the wrong one.',
    see: 'This page tells you which network you’re on. There’s nothing to set up first.',
  },
  switch: {
    title: 'Switch networks, there and back',
    life: 'Midnight has two test networks for trying things out, Preview and Preprod. People hop between them all the time, and most sites never notice.',
    see: 'Within a few seconds this page says you switched, and asks if you want to come along.',
  },
  guest: {
    title: 'Carry on without a wallet',
    life: 'Most people who visit a site don’t have a wallet yet. They should still get in.',
    see: 'You’re in, and the page won’t ask about wallets unless you press something.',
  },
};

export const SAW = {
  on: (net, w) => `You’re on ${net}. This page read that from ${w}.`,
  asked: (net) => `It asked before moving to ${net}.`,
  holds: (what) => `It can see what you hold: ${what}.${/tNIGHT/.test(what) ? ' tNIGHT is the test networks’ own token, and DUST pays the fees.' : ''}`,
  stayed: 'You stayed where you were. This page won’t bring it up again by itself.',
  noticed: 'You switched, and this page noticed.',
  noticedBack: 'You switched back, and it noticed that too.',
  askedAgain: (w) => `${w} asked you again before it let this page in. It always does that after a switch.`,
  moved: (net) => `You’re connected on ${net}.`,
  movedBack: (net) => `You’re connected on ${net} again.`,
  guest: 'You’re in, with no wallet. This page won’t ask again unless you press something.',
};

export const UI = {
  of: (n, all) => `Step ${n} of ${all}`,
  leg: (n) => `Part ${n} of 2`,
  next: 'Next step', finish: 'Finish', skip: 'Skip this step', practice: 'Use pretend wallets',
  get: 'Want this on your own site? It’s free, and it’s on GitHub: ', name: 'midnight-wallet-door', link: 'https://github.com/Beo-Halfhand/halfhand-skills/tree/main/skills/midnight-wallet-door',
  done: 'That’s all of it', skipped: 'Skipped.', over: 'Start over',
};
