# Keep it running

`run` works while its window is open and the computer is awake. A computer that sleeps trades nothing. When it wakes, `run` goes on.

For day and night, let the system start one look every 3 minutes. `look` reads, answers, trades if it may, and ends. Two at once do no harm: the second one waits for the next time.

Fill in four full paths: `NODE` (what `which node` prints), `SKILL` (this folder), `ORDERS` (your orders folder), and on a Mac `HOME` (your home folder). Ask the owner before you install any of these.

## Mac

Save it as `standing-orders.plist` in the `~/Library/LaunchAgents` folder:

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>standing-orders</string>
  <key>ProgramArguments</key><array>
    <string>NODE</string><string>SKILL/scripts/orders.mjs</string><string>look</string><string>--dir</string><string>ORDERS</string>
  </array>
  <key>EnvironmentVariables</key><dict><key>HOME</key><string>HOME</string></dict>
  <key>StartInterval</key><integer>180</integer>
</dict></plist>
```

Start: `cd ~/Library/LaunchAgents && launchctl bootstrap gui/$(id -u) standing-orders.plist`. Stop: `launchctl bootout gui/$(id -u)/standing-orders`.

## Linux

One line in `crontab -e`:

```text
*/3 * * * * NODE SKILL/scripts/orders.mjs look --dir ORDERS >/dev/null 2>&1
```

## Windows

```text
schtasks /create /tn standing-orders /sc minute /mo 3 /tr "NODE SKILL\scripts\orders.mjs look --dir ORDERS"
```

None of the three has been tried for a full night yet. After you start one, wait 10 minutes and ask `status`: it says when the last look was, and needs you when there was none.
