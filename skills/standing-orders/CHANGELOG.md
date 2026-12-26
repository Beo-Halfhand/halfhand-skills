# Changelog: standing-orders

## 0.1.0 (2026-12-25, in halfhand 0.23.0)

The first version. Rules in one file; off, watch, live; private offers taken, the public board shown; a program, a library and a piece for a driver. Rules files carry `"rulesVersion": 1`. A later version keeps reading them.

Before this first release it was changed in one place that matters: **a trade the City calls failed, or gives no answer to, counts as spent.** It used to be written down as "nothing spent" after a few quiet seconds, and a trade can land after that. The count is given back only when the offer is still up half an hour later. New with it: `compare`, which answers the offers already seen by a second rules file.

**A price with a zero too many is noticed.** `check` and `live` compare every price in the rules with the public board. One that is far off, on the side that would cost you, has to be said twice.

**A Node upgrade while it runs no longer stops it.** It goes on with the new one.

**One item can't use up the day.** `shareOfDay` says how many percent of the day's crystal one item may take. A new rules file starts with 25; a file without the word works as before.

As a piece in a driver it now reads the board named in `setup.json`, as the program does. Before, a piece tried on a practice City still read the City's real public board. `slot.selftest.mjs` runs the piece in the driver of city-driver-starter 0.7 on a made-up City.
