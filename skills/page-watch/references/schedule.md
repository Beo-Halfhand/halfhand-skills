# Scheduling it

Run `--auto` twice a day, some hours apart: the daily run, and its retry. Both slots run the same command and follow one rule:

| Now | `--auto` does |
|---|---|
| no finished full run yet today | the full run |
| today's full run is done | only the self-check |
| the last run FAILED, or its report can't be read | the full run |

"Today" starts at `report.dayStarts` in `report.timeZone`, which is the machine's own zone if you leave it out. cron, launchd and systemd go by the machine's clock too, so leave it out and the two agree. If you do set another zone, `--check-config` says what time the day starts on this machine. Set it a little before the first slot, for example `"05:00"` for a run at 05:40. (With a scheduler in another zone it has to be the exact hour: see Berlin below.) Then a run you do by hand the evening before, or at 3 in the morning, never takes the place of the morning's. If you leave it out, a day starts at midnight.

A run that found problems is finished: the second slot doesn't look at them again. "FAILED" means the check itself broke.

`node watch.mjs --auto --plan` says which of the two it would do now and why, and does nothing. Add `--at 2026-12-26T06:00:00+01:00` to ask about another moment.

**More often than once a day?** Set `staleAfterHours` under 24. Then the gap counts, not the day: a full run when the last one is ¾ of `staleAfterHours` old. For an hourly schedule, use 1.25. (Until 0.2 this page said 2, which skips every other hour.)

**Coming from 0.2:** `parts`, `runways` and `maxAgeMinutes` on a service are new, and nothing you have needs to change. There `--auto` waited until the last run was 20 hours old, so a run by hand in the evening could cost you the whole next day. Nothing to change in your scheduler; add `dayStarts` to the config. The older text also promised that a scheduler that stops is reported in the file you read. It isn't: nothing runs then.

If you installed the browser with `PLAYWRIGHT_BROWSERS_PATH`, set the same variable in the scheduler's entry (an `EnvironmentVariables` dict in launchd, `Environment=` in systemd, a `VAR=... node ...` prefix in cron).

You get one daily report, a retry if the first run failed or the machine was asleep, and a report that says FAILED if the run breaks. With a mistake in the config, or a report folder it can't write to, it can't even do that: it exits 2 or 1, says why in the log, and `latest.md` still holds the last report. A scheduler that has stopped can't write anything: then the "Ran at" line at the top of the report gets old. To be told, run `node watch.mjs --self-check` from something else that runs anyway: it exits 1, and puts "has not run since" at the top of `latest.md`, when the last full run is older than `staleAfterHours`.

## So that somebody hears about it

page-watch writes a file and sends nothing. The exit code is 0 when all is well, and anything else when somebody should look: 1 for problems or a failed run, 2 when it could not start (a mistake in the config). So let the scheduler act on it. In place of `<tell me>` below, put whatever reaches you, for example:

```sh
{ tail -n 5 .page-watch-state/cron.log; cat page-watch-report/latest.md; } | mail -s "page-watch: look" you@example.com
```

Send the end of the log with it, as here (it is `launchd.log` or the journal elsewhere): when page-watch could not start, the report is still the old one and may say "All fresh". 
Try it once by hand before you trust it: many machines have a `mail` command that delivers nowhere. A dead scheduler sends nothing either, so also open the report now and then.

## The entries

Replace `/path/to/page-watch` with the folder you installed into, and the times with yours. Use the absolute path to `node` (`command -v node`): schedulers don't load your shell's `PATH`.

## cron (Linux, macOS)

```cron
40 5  * * *  cd /path/to/page-watch && mkdir -p .page-watch-state && { /usr/local/bin/node watch.mjs --auto >> .page-watch-state/cron.log 2>&1 || <tell me>; }
40 12 * * *  cd /path/to/page-watch && mkdir -p .page-watch-state && { /usr/local/bin/node watch.mjs --auto >> .page-watch-state/cron.log 2>&1 || <tell me>; }
```

Put them in with `crontab -e`; `crontab -l` shows what is there. To turn it off, take the two lines out again.

cron uses the machine's time zone. For 06:00 in Berlin on a server that runs on UTC, list both hours it can be, `0 4,5 * * *`, and set `report.timeZone` to `"Europe/Berlin"` and `dayStarts` to `"06:00"`: in winter the 04:00 one falls before the day starts and only checks (unless the last run FAILED), in summer it does the run and the other one only checks, or tries again if the first one failed. The retry works the same way: 13:00 in Berlin is `0 11,12 * * *`. In winter a failed morning is then tried again at 12:00 already, which does no harm. On macOS, cron needs Full Disk Access to write into some folders; launchd doesn't.

## launchd (macOS)

To be told of a problem, make the program `/bin/sh` with the arguments `-c` and `/usr/local/bin/node watch.mjs --auto || <tell me>` instead of the two strings below.

Save it as `com.example.page-watch.plist` (use your own reverse-domain label) in the `~/Library/LaunchAgents` folder, then load it: `cd ~/Library/LaunchAgents && launchctl bootstrap gui/$(id -u) com.example.page-watch.plist`.

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>com.example.page-watch</string>
  <key>ProgramArguments</key><array>
    <string>/usr/local/bin/node</string><string>watch.mjs</string><string>--auto</string>
  </array>
  <key>WorkingDirectory</key><string>/path/to/page-watch</string>
  <key>StartCalendarInterval</key><array>
    <dict><key>Hour</key><integer>5</integer><key>Minute</key><integer>40</integer></dict>
    <dict><key>Hour</key><integer>12</integer><key>Minute</key><integer>40</integer></dict>
  </array>
  <key>StandardOutPath</key><string>/path/to/page-watch/.page-watch-state/launchd.log</string>
  <key>StandardErrorPath</key><string>/path/to/page-watch/.page-watch-state/launchd.log</string>
</dict></plist>
```

A Mac that is asleep at the time runs a missed `StartCalendarInterval` job when it wakes. Check it's loaded: `launchctl list | grep page-watch`. Remove: `launchctl bootout gui/$(id -u)/com.example.page-watch`.

## systemd (Linux)

`~/.config/systemd/user/page-watch.service`:

```ini
[Unit]
Description=page-watch

[Service]
Type=oneshot
WorkingDirectory=/path/to/page-watch
ExecStart=/usr/bin/node watch.mjs --auto
SuccessExitStatus=1
```

`~/.config/systemd/user/page-watch.timer`:

```ini
[Unit]
Description=page-watch twice a day

[Timer]
OnCalendar=*-*-* 05:40:00
OnCalendar=*-*-* 12:40:00
Persistent=true

[Install]
WantedBy=timers.target
```

`systemctl --user enable --now page-watch.timer`. `SuccessExitStatus=1` keeps "problems found" from marking the unit failed; drop it if you want systemd to flag those. On a server, `loginctl enable-linger $USER` keeps user timers running when you're logged out.

## GitHub Actions

Runs in the cloud, so it works when your machine is off. This workflow is a starting point: it was not run as part of this skill's tests (cron, launchd and the commands above were checked by hand or by the self-test's `--auto` and `--self-check` cases). The report goes to the job's artifacts; commit it back or send it on if you want to read it elsewhere. A runner starts clean every time, so keep `since.json` with `actions/cache` or the "since" times reset each run.

```yaml
name: page-watch
on:
  schedule: [{ cron: '40 5 * * *' }]
  workflow_dispatch:
jobs:
  watch:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@fbc6f3992d24b796d5a048ff273f7fcc4a7b6c09   # v5.1.0
      - uses: actions/setup-node@a0853c24544627f65ddf259abe73b1d18a591444   # v5.0.0
        with: { node-version: 22 }
      - uses: actions/cache@0057852bfaa89a56745cba8c7296529d2fc39830   # v4.3.0
        with: { path: page-watch/.page-watch-state, key: page-watch-${{ github.run_id }}, restore-keys: page-watch- }
      - run: npm ci --ignore-scripts
        working-directory: page-watch
      - run: npx playwright-core install --with-deps chromium-headless-shell
        working-directory: page-watch
      - run: node watch.mjs --now
        working-directory: page-watch
      - uses: actions/upload-artifact@ea165f8d65b6e75b540449e92b4886f43607fa02   # v4.6.2
        if: always()
        with: { name: page-watch-report, path: page-watch/page-watch-report }
```

Use `--now` here, not `--auto`: the runner has no earlier report to compare with. The job fails (red) when there are problems, which is the alert.

## Turning it off

Remove the scheduler's entry: the two cron lines, `launchctl bootout …` (above) and the plist file, `systemctl --user disable --now page-watch.timer`, or the workflow file. Then delete the folder you installed into. The browser is in Playwright's shared cache; `npx playwright-core uninstall`, run in that folder before you delete it, takes it out. fresh.js on your site works without page-watch and can stay.
