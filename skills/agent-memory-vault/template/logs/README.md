# Day logs

What happened, one file per machine per day:

```text
logs/<machine>/YYYY-MM-DD.md
```

- **Split by machine** so two machines never write the same file through the sync. A second agent on the same machine gets a folder of its own: `logs/<machine>-<agent>/`.
- The agent makes the file with the day's first line. It starts like this, with one line for each event below it:

  ```text
  # YYYY-MM-DD · <machine>
  #log

  - what happened — <agent> (<machine>) | YYYY-MM-DD
  ```

- Newest line at the bottom. One line per event: a decision, a send, a finished job, a mistake.
- Every line signed: `— <agent> (<machine>) | YYYY-MM-DD`.
- Write as it happens, not only at wrap-up. A lost chat should only cost the chat, never the work.
- Older logs move whole into `logs/<machine>/archive/` when the folder gets long.
- `logs/inbox-archive/YYYY-MM.md` holds [[INBOX]] entries after the core writer has filed them.
