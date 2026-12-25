# Shared shelf

A SPEC card to copy, in the midnight-examples format. Unit: cases. Movers put cases on a shelf and take them off. Each move is
sealed. The shelf's total comes out once a shift, when at least 3 movers have acted.

## Public ledger fields

| Field | Type | Written by | Why public |
|---|---|---|---|
| `organiser` | `Bytes<32>` | constructor | A hash of the organiser's secret: only they can close a shift |
| `round` | `Counter` | `closeShift` | Which shift is open |
| `moves` | `Set<Bytes<32>>` | `move` | One sealed move each: a commitment with a fresh random opening |
| `acted` | `Set<Bytes<32>>` | `move` | A marker per mover per shift, so nobody fills a shift alone |
| `shelfTotal` | `Uint<64>` | `closeShift` | The sum of all moves, once a shift |

## Circuits

| Circuit | Caller | Args | Effect | Asserts |
|---|---|---|---|---|
| `move` | mover | none | Adds one commitment to `moves` and one marker to `acted`. In and out use the same circuit; the amount and its opening come from witnesses | The mover has not acted this shift; the shelf never goes below 0 |
| `closeShift` | organiser | none | Writes the new `shelfTotal` and increments `round` | At least 3 movers have acted; the sum matches the sealed moves |

## Accepted leaks

- `shelfTotal`: everybody may know what is on the shelf at the end of a shift. It is the sum of at least 3 moves, never of one.
