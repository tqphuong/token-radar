// LaunchScope's pricing model: one sealed snapshot in, one ranked board out.
//
// The question the board answers is narrow: if a protocol that still records no token in
// DefiLlama's record were priced the way the market already prices its neighbours, what would
// that price be? So the model never invents a number from a name. It first reads the snapshot's
// live half — the protocols whose token already trades — and measures, category by category, the
// typical market value carried per dollar of TVL. A pre-token protocol then starts from its own
// TVL times its own category's multiple, and three adjustments the snapshot itself reports move
// it from there: its seven-day TVL momentum, how long DefiLlama has tracked it while it still
// records no token, and how many chains it runs on.
//
// The board ranks only protocols that could still be waiting on a launch of their own. Products
// that merely wrap, stake or bridge an asset whose token already trades are left off the ranked
// board (they are shown nowhere as launch candidates), and every slug on the snapshot's watchlist
// is ranked whatever the rest of the rule says: the watchlist is the floor, never the ceiling.

/** One protocol record, exactly the ten fields the sealed snapshot carries. */
export interface Protocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The sealed snapshot document as the model reads it. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: Protocol[];
  watchlist: string[];
}

/** The model's knobs, stated on the dashboard so a reader can re-run the arithmetic. */
export interface Knobs {
  /** A live multiple is clamped into this band before any median is taken, so one wild print cannot drag a category. */
  multiple_min: number;
  multiple_max: number;
  /** Pseudo-count pulling a thin category's median toward the whole market's median. */
  shrink_weight: number;
  /** How much of a clamped 7-day move becomes a price move. */
  momentum_weight: number;
  momentum_floor: number;
  momentum_cap: number;
  /** Track-record factor: a base plus a ramp that fills in over `track_days`. */
  track_base: number;
  track_span: number;
  track_days: number;
  /** The age assumed when the snapshot carries no listing day. */
  unknown_age_days: number;
  /** Extra credit per additional chain, capped. */
  reach_per_chain: number;
  reach_max_extra: number;
}

export const KNOBS: Knobs = {
  multiple_min: 0.005,
  multiple_max: 20,
  // 8, not the first draft's 3: the first run showed single-peer categories (one live print at
  // the 20x clamp) still landing above 5x. One observation should lean on the market, not shout.
  shrink_weight: 8,
  momentum_weight: 0.6,
  momentum_floor: -50,
  momentum_cap: 100,
  track_base: 0.8,
  track_span: 0.3,
  track_days: 1460,
  unknown_age_days: 365,
  reach_per_chain: 0.05,
  reach_max_extra: 4,
};

/** The model's version label, printed on the board and the page. */
export const MODEL_LABEL = 'peer-multiple v1';

/** Thrown when the snapshot is not the shape this model can price. */
export class SnapshotShapeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotShapeError';
  }
}

const MS_PER_DAY = 86_400_000;

/** Whole days between the snapshot's fetch day and the day DefiLlama began tracking a protocol. */
export function trackedDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const end = Date.parse(`${asOf}T00:00:00Z`);
  const start = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(end) || !Number.isFinite(start)) return null;
  return Math.max(0, Math.floor((end - start) / MS_PER_DAY));
}

/** True when the record carries neither a CoinGecko id nor a ticker: the record shows no token. */
export function recordsNoToken(p: Protocol): boolean {
  return p.gecko_id === null && p.symbol === null;
}

const VERSION_SUFFIX = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAP_WORD = /\b(wrapped|staked|staking)\b/i;
const EXCHANGE_LEAD = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;

/** Categories whose products are, by construction, claims on an asset that already trades. */
const PRODUCT_CATEGORIES = new Set([
  'Bridge',
  'Canonical Bridge',
  'Cross Chain Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
  'CEX',
]);

/**
 * Whether a protocol can still be waiting on a launch of its own: it records no token, it is not a
 * wrapped, staked or bridged product of one that trades, it is not an exchange, and its name does
 * not end in a version marker (a versioned name is a pool of some other protocol's product).
 */
export function isLaunchCandidate(p: Protocol): boolean {
  if (!recordsNoToken(p)) return false;
  if (p.category !== null && PRODUCT_CATEGORIES.has(p.category)) return false;
  if (VERSION_SUFFIX.test(p.name)) return false;
  if (WRAP_WORD.test(p.name)) return false;
  if (EXCHANGE_LEAD.test(p.name)) return false;
  return true;
}

/** The middle value of a non-empty list of numbers. */
function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** One category's peer multiple: what the market pays per TVL dollar for its live members. */
export interface CategoryMultiple {
  category: string;
  /** Live protocols of the category that carry both a market cap and a TVL. */
  samples: number;
  /** The category's median live multiple, before shrinkage toward the market median. */
  raw: number | null;
  /** The multiple the model actually applies, after shrinkage. */
  applied: number;
}

/** Everything the pricing pass learns from the snapshot's live half. */
export interface PeerTable {
  /** The whole market's median live multiple. */
  market_multiple: number;
  /** Live protocols that carried both figures and so could be measured. */
  measured: number;
  categories: CategoryMultiple[];
}

/**
 * Measure the live half of the snapshot. A live protocol counts when its token's market cap and
 * its TVL are both on the record; its multiple is clamped into the knob band before any median.
 */
export function buildPeerTable(snapshot: Snapshot, knobs: Knobs = KNOBS): PeerTable {
  const clamp = (x: number): number => Math.min(knobs.multiple_max, Math.max(knobs.multiple_min, x));
  const all: number[] = [];
  const byCategory = new Map<string, number[]>();
  for (const p of snapshot.protocols) {
    if (recordsNoToken(p)) continue;
    if (p.mcap_usd === null || p.mcap_usd <= 0 || p.tvl_usd <= 0) continue;
    const multiple = clamp(p.mcap_usd / p.tvl_usd);
    all.push(multiple);
    const key = p.category ?? '(uncategorised)';
    const list = byCategory.get(key);
    if (list === undefined) byCategory.set(key, [multiple]);
    else list.push(multiple);
  }
  const market = all.length > 0 ? median(all) : 0.25;
  const categories: CategoryMultiple[] = [];
  for (const [category, values] of byCategory) {
    const raw = median(values);
    const applied = (values.length * raw + knobs.shrink_weight * market) / (values.length + knobs.shrink_weight);
    categories.push({ category, samples: values.length, raw, applied });
  }
  categories.sort((a, b) => (a.category < b.category ? -1 : a.category > b.category ? 1 : 0));
  return { market_multiple: market, measured: all.length, categories };
}

/** The multiple applied to one protocol: its category's, or the market's when unmeasured. */
function multipleFor(table: PeerTable, category: string | null): number {
  const key = category ?? '(uncategorised)';
  const found = table.categories.find((c) => c.category === key);
  return found === undefined ? table.market_multiple : found.applied;
}

/** The four factors that price one protocol, kept apart so the page can show its working. */
export interface Pricing {
  multiple: number;
  momentum_factor: number;
  track_factor: number;
  reach_factor: number;
  age_days: number | null;
  implied_value_usd: number;
}

/** Price one launch candidate from its own record and the peer table. */
export function price(p: Protocol, asOf: string, table: PeerTable, knobs: Knobs = KNOBS): Pricing {
  const multiple = multipleFor(table, p.category);
  const move = p.change_7d === null ? 0 : Math.min(knobs.momentum_cap, Math.max(knobs.momentum_floor, p.change_7d));
  const momentumFactor = 1 + (move / 100) * knobs.momentum_weight;
  const age = trackedDays(asOf, p.listed_at);
  const ageForTrack = age ?? knobs.unknown_age_days;
  const trackFactor = knobs.track_base + knobs.track_span * (Math.min(Math.max(ageForTrack, 0), knobs.track_days) / knobs.track_days);
  const reachFactor = 1 + knobs.reach_per_chain * Math.min(Math.max(p.chains.length - 1, 0), knobs.reach_max_extra);
  const raw = p.tvl_usd * multiple * momentumFactor * trackFactor * reachFactor;
  return {
    multiple,
    momentum_factor: momentumFactor,
    track_factor: trackFactor,
    reach_factor: reachFactor,
    age_days: age,
    implied_value_usd: Math.max(1, Math.round(raw)),
  };
}

/** How much working capital one farm position ties up, scaled to the protocol's own size. */
function positionSize(tvl: number): number {
  if (tvl >= 1_000_000_000) return 500;
  if (tvl >= 250_000_000) return 250;
  if (tvl >= 50_000_000) return 150;
  if (tvl >= 10_000_000) return 75;
  return 40;
}

/** How long a position should season, from how long the protocol has been tracked. */
function seasonDays(age: number | null): number {
  if (age === null) return 45;
  if (age < 365) return 60;
  if (age < 1095) return 45;
  return 30;
}

/** The category's core farming action, in the words of someone who has to do it. */
function coreAction(p: Protocol, size: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const n = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) {
    return `Supply $${size} of USDC or ETH to ${n} on ${chain}, then borrow about a third of it back and repay within the week, so the wallet shows both sides of the market`;
  }
  if (c.includes('dex') || c.includes('swap')) {
    return `Add $${size} of liquidity to ${n}'s busiest pair on ${chain} and route a few swaps a week through the same pool`;
  }
  if (c.includes('deriv') || c.includes('perpetual') || c.includes('options')) {
    return `Post $${size} of USDC as margin on ${n} and hold one small hedged position, trading modest volume rather than one large bet`;
  }
  if (c.includes('yield') || c.includes('curator') || c.includes('allocator') || c.includes('manager')) {
    return `Deposit $${size} into a ${n} vault on ${chain} and keep the vault shares in the same wallet for the whole season`;
  }
  if (c.includes('rwa')) {
    return `Subscribe $${size} to ${n}'s yield-bearing asset on ${chain} and hold it rather than flipping it on a secondary market`;
  }
  if (c.includes('launchpad')) {
    return `Register the wallet with ${n} and take part in one live allocation round with about $${size}, following the round's own lock-up`;
  }
  if (c.includes('prediction')) {
    return `Fund ${n} with $${size} and hold positions in two or three active markets until they settle`;
  }
  if (c.includes('insurance')) {
    return `Buy about $${size} of cover from ${n} on ${chain} for a position you actually hold, and keep the policy to expiry`;
  }
  if (c.includes('payment') || c.includes('card')) {
    return `Open a ${n} account, move $${size} through it in ordinary payments, and keep the account active month to month`;
  }
  if (c.includes('chain')) {
    return `Bridge $${size} to ${n}, keep a working balance there, and use two or three of its native apps each week`;
  }
  return `Deposit $${size} of USDC into ${n} on ${chain} and use its core product the way a regular user would`;
}

/**
 * A protocol's farm plan: six steps, each one string carrying the action, its cost and its time.
 * Every figure in a step comes from the protocol's own record — its category, its first chain,
 * its TVL band, its age — never from a list of names.
 */
export function farmPlan(p: Protocol, age: number | null): string[] {
  const chain = p.chains.length > 0 ? p.chains[0]! : 'its main chain';
  const size = positionSize(p.tvl_usd);
  const season = seasonDays(age);
  const gas = chain === 'Ethereum' ? 12 : 3;
  const steps: string[] = [
    `Start from a fresh wallet used only for ${p.name}: write the seed phrase on paper, keep it offline, and fund the wallet on ${chain}. Cost: about $${gas} of gas to get set up. Time: 10 minutes.`,
    `${coreAction(p, size, chain)}. Cost: $${size} of working capital plus about $${gas} of gas. Time: 20 minutes to open.`,
    `Repeat one qualifying action every week — a deposit, a swap, a borrow or a vote — so the wallet reads as a regular user, not a one-day visitor. Cost: about $2 of gas a week. Time: 10 minutes a week.`,
    `Keep the position open for at least ${season} days, across more than one weekly snapshot of the protocol's books. Cost: the $${size} stays committed for the season. Time: ${season} days.`,
  ];
  if (p.chains.length > 1) {
    steps.push(
      `Open a second, smaller position on ${p.chains[1]} — about a quarter of the main one — because ${p.name} runs on ${p.chains.length} chains and activity is often counted per chain. Cost: about $${Math.round(size / 4)} plus bridging gas. Time: 15 minutes.`,
    );
  } else {
    steps.push(
      `Check ${p.name}'s governance forum and points page once a month and do any small task they publish for existing users. Cost: nothing to read, never pay a third party to claim anything. Time: 15 minutes a month.`,
    );
  }
  steps.push(
    `Log every transaction hash, date and amount in a farm diary, and re-check the position monthly; when a launch is announced, claim only through the link on ${p.name}'s own site. Cost: nothing. Time: 5 minutes a week.`,
  );
  return steps.map((s) => (s.length > 600 ? `${s.slice(0, 596)}...` : s));
}

/** One ranked row of board.json. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
  on_watchlist: boolean;
  implied_value_usd: number;
  model: {
    peer_multiple: number;
    momentum_factor: number;
    track_factor: number;
    reach_factor: number;
  };
  farm_steps: string[];
}

/** A protocol whose token already trades, shown apart from the ranked board at the market's own price. */
export interface TradingRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

/** Everything the dashboard renders. */
export interface DashboardData {
  as_of: string;
  source: string;
  floor_usd: number;
  model_label: string;
  knobs: Knobs;
  market_multiple: number;
  measured_live: number;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  categories: CategoryMultiple[];
  rows: BoardRow[];
  trading: TradingRow[];
}

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

/**
 * Build the ranked board: every watchlist slug, plus every other launch candidate the snapshot
 * carries. Rows are ordered by implied value; where two values land on the same dollar the later
 * row is stepped down until the board is strictly decreasing, so rank always means value.
 */
export function buildBoard(snapshot: Snapshot, knobs: Knobs = KNOBS): { board: BoardRow[]; table: PeerTable } {
  const table = buildPeerTable(snapshot, knobs);
  const bySlug = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const watch = new Set(snapshot.watchlist);
  const picked = new Map<string, Protocol>();
  for (const slug of snapshot.watchlist) {
    const p = bySlug.get(slug);
    if (p !== undefined) picked.set(slug, p);
  }
  for (const p of snapshot.protocols) {
    if (!picked.has(p.slug) && isLaunchCandidate(p)) picked.set(p.slug, p);
  }
  const priced = [...picked.values()].map((p) => ({ p, pricing: price(p, snapshot.as_of, table, knobs) }));
  priced.sort(
    (a, b) =>
      b.pricing.implied_value_usd - a.pricing.implied_value_usd ||
      b.p.tvl_usd - a.p.tvl_usd ||
      (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0),
  );
  let previous = Number.POSITIVE_INFINITY;
  const board: BoardRow[] = priced.map(({ p, pricing }, i) => {
    let value = pricing.implied_value_usd;
    if (value >= previous) value = previous - 1;
    previous = value;
    return {
      rank: i + 1,
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      listed_at: p.listed_at,
      age_days: pricing.age_days,
      on_watchlist: watch.has(p.slug),
      implied_value_usd: value,
      model: {
        peer_multiple: round4(pricing.multiple),
        momentum_factor: round4(pricing.momentum_factor),
        track_factor: round4(pricing.track_factor),
        reach_factor: round4(pricing.reach_factor),
      },
      farm_steps: farmPlan(p, pricing.age_days),
    };
  });
  return { board, table };
}

/** The trading set for the dashboard's separate strip: the largest live tokens by market cap. */
export function tradingRows(snapshot: Snapshot, limit = 24): TradingRow[] {
  return snapshot.protocols
    .filter((p) => !recordsNoToken(p))
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, limit)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
    }));
}

/** Assemble the dashboard's dataset from the snapshot. */
export function buildDashboardData(snapshot: Snapshot, knobs: Knobs = KNOBS): { board: BoardRow[]; data: DashboardData } {
  const { board, table } = buildBoard(snapshot, knobs);
  const watch = new Set(snapshot.watchlist);
  const data: DashboardData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model_label: MODEL_LABEL,
    knobs,
    market_multiple: round4(table.market_multiple),
    measured_live: table.measured,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: board.filter((r) => !watch.has(r.slug)).length,
    categories: table.categories.map((c) => ({ ...c, raw: c.raw === null ? null : round4(c.raw), applied: round4(c.applied) })),
    rows: board,
    trading: tradingRows(snapshot),
  };
  return { board, data };
}

/** The snapshot parsed out of a file's text, refused unless it carries the shape the model prices. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotShapeError('snapshot is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotShapeError('snapshot is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotShapeError('snapshot has no as_of day');
  if (typeof o.source !== 'string' || o.source.length === 0) throw new SnapshotShapeError('snapshot has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotShapeError('snapshot has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotShapeError('snapshot has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotShapeError('snapshot watchlist is not a list of slugs');
  const protocols: Protocol[] = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotShapeError(`protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotShapeError(`protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return { as_of: o.as_of, source: o.source, floor_usd: o.floor_usd, protocols, watchlist: o.watchlist as string[] };
}

/** Why a board breaks the gate's shape, or null when it stands: coverage, ranks, order, steps. */
export function boardProblem(board: BoardRow[], snapshot: Snapshot): string | null {
  const seen = new Set<string>();
  for (const r of board) {
    if (seen.has(r.slug)) return `slug ${r.slug} appears twice`;
    seen.add(r.slug);
  }
  for (const slug of snapshot.watchlist) if (!seen.has(slug)) return `watchlist slug ${slug} is missing from the board`;
  if (board.length < 100 || board.length > 4000) return `board holds ${board.length} rows, outside 100..4000`;
  for (let i = 0; i < board.length; i++) {
    const r = board[i]!;
    if (r.rank !== i + 1) return `row ${i} carries rank ${r.rank}`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
    if (i > 0 && r.implied_value_usd >= board[i - 1]!.implied_value_usd) return `${r.slug} does not sit below the row above it`;
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `${r.slug} has ${r.farm_steps.length} farm steps`;
    for (const s of r.farm_steps) {
      const t = s.trim();
      if (t.length < 20 || t.length > 600) return `${r.slug} has a farm step of ${t.length} characters`;
    }
  }
  return null;
}

/** The dashboard's data as one script the page loads beside itself: no fetch, no network. */
export function dataScript(data: DashboardData): string {
  return `window.LAUNCH_RADAR=${JSON.stringify(data)};\n`;
}
