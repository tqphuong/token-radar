# LaunchScope — a token launch radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/tqphuong/token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/tqphuong/token-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

LaunchScope is an entry for make.fun's **token-radar-01** bounty. It reads the sealed DefiLlama
snapshot the bounty ships, finds the protocols that still record no token, prices each one the
way the market already prices its neighbours, and hands in a ranked board plus a static,
fully offline dashboard: the board, a detail view per protocol with its pricing breakdown and
farm plan, and filters by category, chain and text.

An implied value here is the entry's own claim — what a token would be worth if the protocol's
record stayed exactly as the snapshot shows it. It is not a prediction that a token will be
issued, or when.

## The model (peer-multiple v1)

1. **Peers first.** For every category, take the live protocols in it — the ones whose token
   already trades and whose record carries both a market cap and a TVL — clamp each one's
   market-cap-per-TVL into [0.005, 20], and take the median. A category with few measured peers
   is shrunk toward the whole market's median (weight 8), so a thin category cannot shout.
2. **Then the protocol's own record.** A launch candidate starts at `TVL × its category's
   multiple`, moved by three factors the snapshot itself reports:
   - *momentum*: 60% of its 7-day TVL change, clamped to [−50%, +100%];
   - *track record*: 0.80 rising to 1.10 over 1,460 days tracked while still recording no token;
   - *reach*: +5% per additional chain, up to four extra chains.
3. **Who is ranked.** Every protocol on the snapshot's watchlist, plus every other protocol
   that records no token and is not a wrapped, staked or bridged product of a token that already
   trades — those products are claims on someone else's token, not launches of their own.
   Protocols whose token already trades are never ranked; the dashboard shows them apart, at
   the market's own prices, because they are the raw material of the multiples.

No protocol is priced from its name: one function prices every row, and the dashboard shows the
four factors behind each row's number.

## Run it

Node 22.18 or later, standard library only, no network:

```sh
mkdir -p out
MAKEFUN_OUTPUT_DIR=out node main.ts --input <path-to>/snapshot.json
```

The run writes into the output directory:

- `board.json` — the ranked board (rank, implied value, the model's factors, a farm plan of
  six concrete steps per protocol, each with its cost and its time);
- `data.js` — the dashboard's dataset, generated from the same board;
- `dashboard/` — the static page (open `dashboard/index.html` from disk; it reads `../data.js`);
- `screenshots/` — the board, a detail view and a filtered view;
- `dossier.json` — the judge's summary, written with the vendored `vendor/makefun-board.ts`
  library so it matches the scorer's rebuild byte for byte.

The program is deterministic: two runs over the same snapshot write the same bytes.

## Layout

- `main.ts` — the entrypoint: snapshot in, board + dashboard + dossier out.
- `lib/model.ts` — the pricing model, the farm-plan generator and the board's self-check.
- `dashboard/` — `index.html`, `app.css`, `app.js`: the page, sortable and filterable, with a
  per-protocol detail view. Its source stays under 64 KB so the dossier can carry it whole.
- `screenshots/` — three captures of the page, each kept near 300–350 KB.
- `vendor/makefun-board.ts` — make.fun's dossier library, vendored unchanged.

## Notes on wording

DefiLlama's record is evidence, not proof: this entry says only that a protocol *records no
token*. A protocol may have a token its record does not carry.

## Elsewhere

- The bounty: https://make.fun/bounty/token-radar-01
- My referral link: https://make.fun/r/3ccwy03x

## License

MIT — see `LICENSE`.
