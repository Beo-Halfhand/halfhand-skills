# The long sheet, for deep testing

The short tour on the demo page is the everyday check. This is the thorough one: 25 lines, about 25 minutes, with the real 1AM and Lace. Do it before you tell people "tested with 1AM and Lace". Any line can be skipped.

**Use test wallets only,** with practice money or none. Nothing here sends anything, and nothing here ever asks for your recovery phrase. If something does, stop: it isn’t this page.

**Start:** run `node scripts/serve-example.mjs`, then open `http://127.0.0.1:8080/example/` in the browser that has your wallets. Set both wallets to Preview.

For each line, write down only what was different from "You’ll see".

## 1AM

| # | Do this | You’ll see | Why it’s here |
|---|---|---|---|
| 1 | Open the page and touch nothing for ten seconds | "Not connected." No network is lit, and no wallet window opens | A page must never bother your wallet before you ask it to |
| 2 | Press "Connect 1AM" and say no | "1AM didn’t get a yes…" and a "Try again" button | Saying no is normal. Many sites get stuck here |
| 3 | Wait ten seconds, press "Try again", and close 1AM’s window without answering | The same line, within a few seconds | A closed window gives the page no answer unless it is listening for one |
| 4 | Press "Try again" and say yes | "Connected to 1AM on Preview." and what it holds, the same as in 1AM | One press should be enough, and the amounts must be right |
| 5 | Switch 1AM to Preprod, and leave this page in view | Within about 3 seconds: "You switched networks in 1AM. Use Preprod now?" No window opened by itself | This is what failed on 22 December: the page never noticed |
| 6 | Press "Use Preprod" and say yes in 1AM | "Connected to 1AM on Preprod." and what it holds there | You should end up connected, not halfway |
| 7 | Switch 1AM back to Preview, then press "Stay on Preprod" and wait a minute | It says you switched and that this page stays on Preprod, and doesn’t ask again | A page that keeps asking is worse than one that never does |
| 8 | Press "Connect 1AM" | It finds 1AM on Preview and asks "Use Preview?" Note whether 1AM’s window opened with nothing in it | The page remembers where 1AM was. This is the one case where it can guess wrong |
| 9 | Press "Use Preview", then lock 1AM and wait ten seconds | It still says connected. Note anything else | 1AM doesn’t tell sites that it locked. We want to know if that ever changes |
| 10 | Unlock 1AM, then pick another account in it, if you have one | "You switched accounts in 1AM. Connect again to use this one." | The page must not go on showing the first account’s money |
| 11 | Reload the page | "Not connected. You used 1AM here last time." and one button. No window | A reload shouldn’t open anything, or make you search for your wallet |
| 12 | Open 1AM in its side panel, leave it open, and press "Connect 1AM" | Connected, or a question in the panel. Note which | With the panel open, 1AM asks there and no new window appears |

## Lace

| # | Do this | You’ll see | Why it’s here |
|---|---|---|---|
| 13 | Press "Use another wallet", then "Connect Lace", and say no | "Lace didn’t get a yes…" | The same as line 2, in a wallet that works differently |
| 14 | Press "Try again" and say yes | "Connected to Lace on Preview." and what it holds | The plain case, which every line below builds on |
| 15 | Switch Lace to Preprod, and leave this page in view | "You switched Lace to Preprod. Use Preprod now?" No Lace window by itself | Lace stays connected and says nothing, so a page can go on showing old amounts |
| 16 | Press "Use Preprod" | Connected on Preprod. Note whether Lace opened a window | We expect none, because Lace remembers you said yes |
| 17 | Switch Lace to Preview, press "Stay on Preprod", then switch Lace back to Preprod | It’s connected again by itself, with no question | You came back to where the page is, so there is nothing to ask |
| 18 | Lock Lace and wait five seconds | "Lace is locked. Unlock it and we’ll pick up where you were." | Your wallet locks when you walk away. Most sites freeze |
| 19 | Unlock Lace | Connected again, with what it holds | It should carry on without you pressing anything |
| 20 | Press "Stop using Lace", lock Lace, then press "Connect Lace" and unlock it when it asks | "Asking Lace…", then connected | A locked wallet is the most common reason a connect seems dead |
| 21 | Take this page off Lace’s list of allowed sites | "Lace took this page off its list." with a button to connect again | People tidy that list, and the page has to notice |

## Everything else

| # | Do this | You’ll see | Why it’s here |
|---|---|---|---|
| 22 | Open the page in a browser with no wallet (a Guest window will do) | "There’s no Midnight wallet in this browser." and "Continue without a wallet", which works | Most visitors have no wallet yet |
| 23 | Connected, open the page in a second tab, then switch networks in the wallet | Each tab asks once. No stream of windows | Two tabs are one wallet. They mustn’t fight |
| 24 | Turn the wallet’s extension off in the browser’s extensions page while connected | Within a few seconds the page says it lost touch, or isn’t answering | Extensions update by themselves, and the page is left holding a dead line |
| 25 | On a phone, or with the window as narrow as it goes, press each button once | Nothing cut off. Note any press that did nothing | A press right after the page moves is ignored for a third of a second, on purpose. If you notice it, that wait is too long |

## Afterwards

Hand back what was different, with the wallet versions if you have them: in Chrome, the menu at the top right, Extensions, Manage Extensions, then Details on your wallet. Lines 8, 9, 12 and 16 settle things [wallets.md](wallets.md) still marks "unchecked".
