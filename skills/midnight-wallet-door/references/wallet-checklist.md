# The long sheet, for deep testing

The short tour on the demo page is the everyday check. This is the thorough one: 25 lines, about 25 minutes, with the real 1AM and Lace. Do it before you tell people "tested with 1AM and Lace". Any line can be skipped.

**Use test wallets only,** with practice money or none. Nothing here sends anything, and nothing here ever asks for your recovery phrase. If something does, stop: it isn’t this page.

**Start:** run `node scripts/serve-example.mjs`, then open `http://127.0.0.1:8080/example/` in the browser that has your wallets. Leave your wallets on whatever network they are on: the page tells you. Below, "the other network" means the one you’re not on.

**Where to press:** "Press" means on the page. Anything in your wallet says "in 1AM" or "in Lace", with the button’s own name.

For each line, write down only what was different from "You’ll see".

## 1AM

| # | Do this | You’ll see | Why it’s here |
|---|---|---|---|
| 1 | Open the page and touch nothing for ten seconds | "Not connected." No network is lit, and no wallet window opens | A page must never bother your wallet before you ask it to |
| 2 | Press "Connect 1AM". In 1AM’s window, press "Reject" | "1AM didn’t get a yes…" and a "Try again" button | Saying no is normal. Many sites get stuck here |
| 3 | Wait ten seconds, press "Try again", and close 1AM’s window without answering | The same line, within a few seconds | A closed window gives the page no answer unless it is listening for one |
| 4 | Press "Try again". In 1AM’s window, press "Approve" | "Connected to 1AM on …", with the network you’re really on, and the same amounts as in 1AM. If the page was showing the other network, it asks first | One press should be enough, and it should find out where you are by itself |
| 5 | In 1AM, switch to the other network, and leave this page in view | Within about 3 seconds: "You switched networks in 1AM", and that 1AM will ask you again. No window opens yet | This is what failed on 22 December: the page never noticed |
| 6 | Press "Use …". In 1AM’s window, press "Approve" | "Connected to 1AM on …" and what it holds there | 1AM asks again after every switch. You should end up connected, not halfway |
| 7 | In 1AM, switch back, then press "Stay on …" and wait a minute | It says you switched and that this page stays where it is, and doesn’t ask again | A page that keeps asking is worse than one that never does |
| 8 | Press "Connect 1AM" | It finds out where 1AM is and asks "Use …?" Note whether 1AM’s window opened with nothing in it | The page remembers where 1AM was. This is the one case where it can guess wrong |
| 9 | Press "Use …". Go to step 3 of the tour ("Skip this step" gets you there). In 1AM’s menu, press "Lock Wallet". Then press "Ask 1AM to sign a note" | No 1AM window. "1AM was locked, so it said no." If a locked 1AM ever signs, stop and tell us | 1AM doesn’t tell sites that it locked. What counts is that nothing gets through |
| 10 | In 1AM, unlock it, then pick another account, if you have one | "You switched accounts in 1AM. Connect again to use this one." | The page must not go on showing the first account’s money |
| 11 | Reload the page | "Not connected. You used 1AM here last time." and one button. No window | A reload shouldn’t open anything, or make you search for your wallet |
| 12 | Open 1AM in its side panel, leave it open, and press "Connect 1AM" | Connected, or a question in the panel. Note which | With the panel open, 1AM asks there and no new window appears |

## Lace

| # | Do this | You’ll see | Why it’s here |
|---|---|---|---|
| 13 | Press "Use another wallet", then "Connect Lace". In Lace’s window, press "Cancel" | "Lace didn’t get a yes…" | The same as line 2, in a wallet that works differently |
| 14 | Press "Try again". In Lace’s window, press "Authorize" | "Connected to Lace on …", or a question if the page was showing the other network | The plain case, which every line below builds on |
| 15 | In Lace, switch to the other network, and leave this page in view | "You switched Lace to …" with a question. No Lace window by itself | Lace stays connected and says nothing, so a page can go on showing old amounts |
| 16 | Press "Use …" | Connected there. Note whether Lace opened a window | We expect none, because Lace remembers you said yes |
| 17 | In Lace, switch back, press "Stay on …", then switch Lace to the page’s network again | It’s connected again by itself, with no question | You came back to where the page is, so there is nothing to ask |
| 18 | Lock Lace and wait five seconds. Then, in step 3 of the tour, press "Ask Lace to sign a note" | "Lace is locked. Unlock it and we’ll pick up where you were.", and Lace says no without a window | Your wallet locks when you walk away. Most sites freeze |
| 19 | Unlock Lace | Connected again, with what it holds | It should carry on without you pressing anything |
| 20 | Press "Stop using Lace", lock Lace, then press "Connect Lace" and unlock it when it asks | "Asking Lace…", then connected | A locked wallet is the most common reason a connect seems dead |
| 21 | In Lace, open Settings, then "Authorized DApps", and remove this page | "Lace took this page off its list." with a button to connect again | People tidy that list, and the page has to notice |

## Everything else

| # | Do this | You’ll see | Why it’s here |
|---|---|---|---|
| 22 | Open the page in a browser with no wallet (a Guest window will do) | "There’s no Midnight wallet in this browser." and "Continue without a wallet", which works | Most visitors have no wallet yet |
| 23 | Connected, open the page in a second tab, then switch networks in the wallet | Each tab asks once. No stream of windows | Two tabs are one wallet. They mustn’t fight |
| 24 | Turn the wallet’s extension off in the browser’s extensions page while connected | Within a few seconds the page says it lost touch, or isn’t answering | Extensions update by themselves, and the page is left holding a dead line |
| 25 | On a phone, or with the window as narrow as it goes, press each button once | Nothing cut off. Note any press that did nothing | A press right after the page moves is ignored for a third of a second, on purpose. If you notice it, that wait is too long |

## Afterwards

Hand back what was different, with the wallet versions if you have them: in Chrome, the menu at the top right, Extensions, Manage Extensions, then Details on your wallet. Lines 8, 12, 16 and 18 settle things [wallets.md](wallets.md) still marks "unchecked".
