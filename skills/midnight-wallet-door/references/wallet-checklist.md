# Real-wallet checklist

By hand, with the real extensions. The self-test and the pretend wallets act as the wallets' code reads; only this run proves that the real ones behave that way. Until it's done, the skill says "not yet run with real wallets", and so should you.

**Safe by design:** test networks only. Nothing is sent: the example's Send button is a 6-second timer. Nothing here ever asks for a recovery phrase. If something does, stop: it is not this page.

**You need:** a Chromium browser profile with **1AM** and **Lace**, each with a **test** wallet. Never a wallet that holds real funds. Balances can be zero.

**Start it:**

```sh
node scripts/serve-example.mjs        # then open http://127.0.0.1:8080/example/?checklist
```

The page shows the door and, under it, the lines below with Pass and Fail buttons, a place for notes, and **Copy results**. Your marks stay in that browser. The page moves between networks by reloading; the marks survive that.

Every button that calls a wallet takes **two presses**, about a second apart. That is the door's own rule.

## The run (about 20 minutes)

### Before you start

| # | Do | You should see |
|---|---|---|
| s1 | Use test wallets only. Nothing here sends a transaction (the Send button is a 6-second timer), and nothing here ever asks for a recovery phrase. If anything does, stop: it is not this page. | You have 1AM and Lace installed, each with a test wallet, both set to Preview |
| s2 | In 1AM and in Lace, open the list of connected sites and remove 127.0.0.1 if it is there. If this page was used before in this browser, press "Start over" at the end of this list | Neither wallet lists 127.0.0.1 |
| s3 | Reload this page | Chips: Preview lit, Preprod, "Mainnet · later" greyed. Then "Continue without a wallet", then "Connect a wallet". No wallet window opens |

### 1AM

| # | Do | You should see |
|---|---|---|
| a1 | Refuse. Press "Connect a wallet", choose 1AM (Press its button, wait a second, press again), and press Reject in 1AM | "… didn’t give this page permission …", with Try again |
| a2 | Close the popup. Wait 10 seconds (1AM turns a site away for a few seconds after a Reject), choose 1AM again and close its window without answering | The same sentence, within a few seconds. (If 1AM is also open in a tab or side panel, it may keep waiting: Cancel works) |
| a3 | Connect on Preview. Choose 1AM and approve | "Connected: 1AM on Midnight Preview." and a line with what it holds |
| a4 | Network switched while connected. In 1AM, switch to Preprod | Within about 5 seconds: "1AM ended its connection to this page…". No 1AM window opened by itself |
| a5 | Press "Connect 1AM" (twice, a second apart) | 1AM asks you to approve nothing (its window may open). The page reloads on Preprod and says why |
| a6 | Connect on Preprod. Press "Connect 1AM" again and approve | "Connected: 1AM on Midnight Preprod." |
| a7 | Wrong network. Press "Stop using 1AM", press the Preview chip (the page reloads on Preview), leave 1AM on Preprod, and choose 1AM | The page moves to Preprod and says why. It never says "connected" on Preview |
| a8 | Locked. Reload the page, lock 1AM, and press "Connect 1AM" | Either it connects and says "1AM is locked…", or it says "Waiting for 1AM…" with Cancel. Write down which |
| a9 | Unlock 1AM (and approve if it asks) | Connected on Preprod, or one press away from it. If it said "1AM is locked…", that line goes within about 15 seconds |

### Lace

| # | Do | You should see |
|---|---|---|
| l0 | Press "Stop using 1AM" (if it is there), then the Preview chip. Lace is on Preview | The page is on Preview, not connected |
| l1 | Refuse. Press "Use another wallet", choose Lace, and decline in its window | "… didn’t give this page permission …", with Try again |
| l2 | Close the popup. Choose Lace again and close its window without answering | The same sentence |
| l3 | Connect on Preview. Choose Lace and approve | "Connected: lace on Midnight Preview." Write down any warning line, and whether it is true |
| l4 | Network switched while connected. In Lace, switch to Preprod | Within about 5 seconds the page moves to Preprod by itself. No Lace window |
| l5 | Connect on Preprod. Press "Connect lace" and approve if it asks | "Connected: lace on Midnight Preprod." |
| l6 | Wrong network. Press "Stop using lace", then the Preview chip, leave Lace on Preprod, and choose Lace | The page asks which network Lace is on, with a "lace is on Preprod" button. Write down whether Lace asked for access first |
| l7 | Press "lace is on Preprod" | The page reloads on Preprod |
| l8 | Locked. Lock Lace and press "Connect lace" | "Waiting for lace…" with Cancel. Write down what Lace shows |
| l9 | Unlock Lace and approve within 90 seconds | "Connected: lace on Midnight Preprod." |
| l10 | Locked while connected. Lock Lace, wait 5 seconds, then unlock it | "lace is locked, so this page can’t tell which network it is on…", then "Connected: lace on Midnight Preprod." again. Write down anything else |

### No wallet installed

| # | Do | You should see |
|---|---|---|
| n1 | Open this same address in a browser profile with no wallet (a Guest window will do), and press "Connect a wallet" | "No Midnight wallet was found in this browser…" with "Look again". No blank window opens |
| n2 | There, press "Continue without a wallet" | The card opens, the click counter works, and there is no Send button |

## More, if you have another 15 minutes

| # | Do | You should see |
|---|---|---|
| X1 | Connected with 1AM. Reload | **Connect 1AM** is its own button. Nothing connects until you press it |
| X2 | Connected with 1AM, press **Send 1 tNIGHT (pretend…)** | "Sent on …" after 6 seconds. Nothing real is sent |
| X3 | Press **Stop using 1AM**, then switch 1AM's network | "This page stopped using 1AM…". The switch does nothing on the page |
| X4 | Lock Lace, press **Connect lace**, press **Cancel** | "You stopped waiting for lace." |
| X5 | Lock Lace, press **Connect lace**, and do nothing for 90 seconds. Then unlock and approve in Lace, pressing nothing on the page | "lace didn't answer in 90 seconds…" with **Try again**; then the page becomes connected by itself |
| D1 | Connected with 1AM. **Use another wallet**, choose Lace | Lace connects. 1AM is no longer used: flipping 1AM's network does nothing |
| D1b | Keyboard only, pausing a second between keys: Tab to **Connect a wallet**, Enter, Tab to a wallet, Enter, Tab to **Cancel**, Enter | After each Enter the focus is inside the door (on its status line, shown by a dotted outline), never lost to the top of the page, and one Tab reaches the next button |
| D1c | Double-click **Connect a wallet**, then double-click **Use another wallet** while connected, then press Enter twice quickly on **Cancel** during a wait | No wallet is ever asked to connect by the second click or the second Enter |
| D1d | Use the page normally for a minute, pressing each button once at your own speed; include scrolling the door out of view and back, then pressing | Write down every press that did nothing. The door ignores a press for half a second after it changes or its buttons move; a press you made on purpose and had to repeat is a finding about that wait |
| D1e | On a phone, or a narrow window: open the picker, turn the phone (or resize the window) and tap a wallet straight away | The first tap does nothing; a tap half a second later chooses the wallet you tapped, and one more connects it |
| D1f | Open the picker and press 1AM once, then Lace once, then Lace again a second later | 1AM is never asked. After the press on Lace, 1AM's row is plain again. Only Lace's window opens |
| D1g | Say whether two presses feels right for a connect | Write it down either way: this step is new and nobody has used it with a real wallet yet |
| D1h | Open the picker, press a wallet, then press it three more times as fast as you comfortably can. Stop for a second, press once | The quick presses open no wallet window: the row keeps saying "press again to connect". The press after the pause connects |
| D1i | On a phone, or a 320 px wide window: open the picker and press a wallet once | The row doesn't get taller and the rows below don't move |
| D2 | Connected with Lace. Start a pretend send (6 seconds) and flip Lace's network while it runs | The door says it is taking the page to the other network, waits for the send to finish, then moves, and the next page says what stayed behind |
| D3 | Open the page in two tabs. Connect Lace in both. Flip Lace's network | Both tabs move within about 5 seconds. Neither loops or opens a stream of wallet windows |
| D4 | Connected with 1AM. Leave the tab open for 10 minutes while using other tabs. Come back | Still connected. In 1AM's own activity or permissions view, no pile of pending requests |
| D5 | Disable the wallet's extension in the browser's extensions page while connected, then press **Send** | Within about 5 seconds the door says the extension stopped answering and to reload, or (if the wallet just goes quiet) that it isn't answering. Send says "Nothing was sent". No spinner |
| D6 | Phone width (narrow the window to 320 px) | Nothing is cut off, no sideways scroll, every button is reachable |

## What to hand back

- **Copy results** from the page, with the wallet and browser versions filled in.
- For a8, l6, l8 and l10: what each wallet really showed. Those are marked unchecked in [wallets.md](wallets.md), and your notes turn them into facts.
- Anything a player would have had to ask somebody about.

To check your own page, do the same lines on it.
