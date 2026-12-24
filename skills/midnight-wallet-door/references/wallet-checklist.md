# The run with real wallets

A short tour with the real 1AM and the real Lace: 17 steps, about ten minutes, one wallet at a time. After each step it says where you should be. Do it once before you tell anybody "works with 1AM and Lace". Only have one of the two? Do that half.

**Your tokens are safe.** Use a test wallet, with tNIGHT or with nothing in it. No step sends anything. "Leave a pebble" asks your wallet to sign the words "One pebble": that costs nothing and goes nowhere. Nothing here asks for your recovery phrase. If something does, stop: it isn’t this page.

## Before you start

1. **Unlock both wallets and set them to Preprod,** in each wallet’s own network setting. Only have one? Do its half. Midnight has two test networks, Preview and Preprod. This page starts on Preview, so you’ll see it notice that you’re somewhere else.
2. **Been on this page before with these wallets? Take it off their lists,** or a wallet may skip its window in step 2 or 9. In 1AM: Settings, the list of connected sites, "Disconnect". In Lace: Settings, "Authorized DApps", and remove it.
3. In a terminal, go to the folder `midnight-wallet-door` (this sheet is in its `references` folder) and run `node scripts/serve-example.mjs`. It prints two addresses: you want the second. Leave that terminal open until you’re done. Then stop it with Ctrl+C. If it says that port 8080 is taken, do what it says, and use that number below.
4. In the browser that has your wallets, open `http://127.0.0.1:8080/example/sends.html?real&net=preview`. Not the address that ends in `?pretend`: that one doesn’t use your wallets.

**How to read the steps.** "On the page" is the page you just opened. "In 1AM" and "in Lace" are the wallet’s own window, or its icon at the top of your browser. The page may say more than what is written here: look for these words. The line "Pebbles on the … shore" always shows which network the page is on. Write down only what was different.

## 1AM

| # | Do this | The page says | Where you are now |
|---|---|---|---|
| 1 | Nothing. Wait ten seconds | "Not connected." No 1AM window opens | Not connected |
| 2 | On the page, press "Connect 1AM". (Not there? Press "Use another wallet" first.) A 1AM window opens. In that window, press **"Reject"**. Is the window empty at first? Wait a few seconds, and don’t close it | "1AM didn’t get a yes." | Not connected. That’s right: you said no |
| 3 | Count to five: 1AM waits a little after a no. On the page, press "Try again". This time, in 1AM’s window, press **"Approve"** | "Your 1AM is on Preprod." and "Use Preprod?" | 1AM is on Preprod. The page is still on Preview and is asking you |
| 4 | On the page, press "Use Preprod" | "Connected to 1AM on Preprod." | Connected, both on Preprod |
| 5 | In 1AM itself, not on the page, switch the network to Preview. Then look at the page, and press nothing | In a few seconds: "You switched networks in 1AM." and "Use Preview now?" No 1AM window opens by itself | 1AM is on Preview. The page is still on Preprod and is asking you |
| 6 | On the page, press "Use Preview". In 1AM’s window, press "Approve". 1AM asks again after every switch | "Connected to 1AM on Preview." | Connected, both on Preview |
| 7 | In 1AM’s menu, press "Lock Wallet". The page still says you’re connected, because 1AM doesn’t tell it. On the page, press "Leave a pebble" | At the top: "1AM was locked, so it said no." Under the pebble button: "1AM is locked. Nothing was sent." | On Preview, with 1AM locked |
| 8 | On the page, press "Stop using 1AM" | "Not connected." The line under the pebble button is gone | Not connected. The page is on Preview. Done with 1AM. It’s still locked: unlock it when you need it |

If step 7 says "Your pebble is on the Preview shore", a locked 1AM signed something. Stop, and [tell us](https://github.com/Beo-Halfhand/halfhand-skills/issues).

## Lace

Lace is still on Preprod, and the page is on Preview. Skipped the 1AM half? Start here, with the page freshly opened. If the page mentions DUST or a helper program, ignore that: nothing here is sent.

| # | Do this | The page says | Where you are now |
|---|---|---|---|
| 9 | On the page, press "Use another wallet", then "Connect Lace". (If "Connect Lace" is there already, press that.) In Lace’s window, press **"Cancel"** | "Lace didn’t get a yes." | Not connected. That’s right: you said no |
| 10 | On the page, press "Try again". This time, in Lace’s window, press **"Authorize"** | "Your Lace is on Preprod." and "Use Preprod?" | Lace is on Preprod. The page is still on Preview and is asking you |
| 11 | On the page, press "Use Preprod" | "Connected to Lace on Preprod." | Connected, both on Preprod |
| 12 | In Lace, switch the network to Preview. Then look at the page, and press nothing | In a few seconds: "You switched Lace to Preview." and "Use Preview now?" | Lace is on Preview. The page is still on Preprod and is asking you |
| 13 | On the page, press "Use Preview". Lace remembers your yes, so it doesn’t have to ask again | "Connected to Lace on Preview." | Connected, both on Preview |
| 14 | Lock Lace. We found no lock button, so let it lock itself: in Lace, open Settings, then "Modify app lockout time", and choose 1 minute. Go back to the page, leave it open, and don’t touch Lace for a little over a minute | "Lace is locked." | On Preview, with Lace locked |
| 15 | On the page, press "Leave a pebble" | Under the pebble button: "Lace is locked. Nothing was sent." | The same: on Preview, with Lace locked |
| 16 | In Lace, unlock it. On the page, press nothing | "Connected to Lace on Preview." by itself. The line under the pebble button is gone | Connected, both on Preview |
| 17 | In Lace, set the lockout time back to what you had. Then, on the page, press "Stop using Lace" | "Not connected." | Not connected. Done |

If step 15 says "Your pebble is on the Preview shore", a locked Lace signed something. Stop, and [tell us](https://github.com/Beo-Halfhand/halfhand-skills/issues).

## Afterwards

Write down the date, your browser’s version and each wallet’s version. Without them, "tested with" says little a month later. In Chrome: the menu at the top right, Extensions, Manage Extensions, then Details on your wallet.

## Optional: the odd cases

None of these is needed for "works with 1AM and Lace". Pick what your page depends on, in any order. Each line says where it starts. "Connected on Preview" means that the wallet and the page are both on Preview, as after step 6 or step 13. To get there: unlock the wallet, set it to Preview, open the page’s address again, press "Connect 1AM" or "Connect Lace", and say yes if a window opens. In every line: if the "Connect" button you need isn’t there, press "Use another wallet" first.

| # | Start from | Do this | The page says |
|---|---|---|---|
| 18 | Not connected, and this page taken off 1AM’s list | On the page, press "Connect 1AM". Close 1AM’s window without answering. Close any other 1AM tab or side panel too | In a few seconds: "1AM didn’t get a yes." |
| 19 | 1AM, connected on Preview | Lock 1AM and press "Leave a pebble", as in step 7. In 1AM, unlock it. On the page, press "I’ve unlocked it", then "Leave a pebble". In 1AM’s window, press "Approve" | "Connected to 1AM on Preview.", then "Your pebble is on the Preview shore." |
| 20 | 1AM, connected on Preview | In 1AM, switch to Preprod. On the page, press "Stay on Preview" and wait a minute | "Not connected. You switched networks in 1AM. This page stays on Preview." It doesn’t ask again |
| 21 | Right after line 20: 1AM on Preprod, the page on Preview | On the page, press "Connect 1AM". In 1AM’s window, press "Approve". When you’re done, switch 1AM back to Preview. The page asks about that too; you can leave it | "Your 1AM is on Preprod." and "Use Preprod?" Write down if 1AM’s window was empty at first |
| 22 | 1AM, connected on Preview | In 1AM, pick another account | "You switched accounts in 1AM. Connect again to use this one." |
| 23 | 1AM, connected on Preview | Reload the page | "Not connected. You used 1AM here last time." No window opens |
| 24 | Not connected, 1AM on Preview and open in the browser’s side panel | On the page, press "Connect 1AM" | Connected, or a question. Write down if 1AM asked in the panel or in a new window |
| 25 | Lace, connected on Preview | In Lace, switch to Preprod. On the page, press "Stay on Preview". Then, in Lace, switch back to Preview | First: "Lace is on another network: Preprod. This page stays on Preview." After you switch back: "Connected to Lace on Preview.", with no question |
| 26 | Lace, connected on Preview | Let it lock, as in step 14. On the page, press "Stop using Lace", then "Connect Lace". In Lace, unlock it, and press "Authorize" if it asks. Set the lockout time back when you’re done | "Asking Lace…", then connected |
| 27 | Lace, connected on Preview | In Lace, open Settings, then "Authorized DApps", and remove this page | "Lace took this page off its list." |
| 28 | A browser with no wallet (a Guest window will do) | Open the page | "There’s no Midnight wallet in this browser." and a button "Continue without a wallet" |
| 29 | Either wallet, connected on Preview | Open the page in a second tab and connect there too. Then, in the wallet, switch to Preprod | Lace: each tab asks once, "Use Preprod now?" 1AM: one tab asks; the other may say that 1AM "ended the connection". No wallet window opens after another |
| 30 | Either wallet, connected on Preview | Turn the wallet’s extension off on your browser’s extensions page | In a few seconds, that the wallet "isn’t answering", or "restarted and lost touch with this page" |
| 31 | A phone, or a window as narrow as it goes | Press each button once | Nothing is cut off. Write down any press that did nothing: right after the page changes, a press doesn’t count for half a second (a full second after a try that failed), on purpose |
