// LaunchScope — a token launch radar (Node 22, standard library only).
//
// One run does the whole hand-in: it reads the sealed DefiLlama snapshot (at /input/snapshot.json
// in the grader, or wherever --input points), prices every launch candidate with the peer-multiple
// model in lib/model.ts, writes the ranked board to board.json, writes the dashboard's dataset to
// data.js beside the copied dashboard/, copies screenshots/ alongside, and finishes by writing
// dossier.json with the vendored make.fun library, so the dossier is byte for byte the one the
// scorer rebuilds from the same output directory.
//
// Locally:  mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <kit>/input/snapshot.json

import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardProblem, buildDashboardData, dataScript, parseSnapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

process.umask(0o022);

const repoDir = fileURLToPath(new URL('.', import.meta.url));

/** Read `--name value` or `--name=value` out of the arguments, else the fallback. */
function flag(name: string, fallback: string): string {
  const args = process.argv.slice(2);
  const at = args.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < args.length) return args[at + 1]!;
  const joined = args.find((a) => a.startsWith(`--${name}=`));
  return joined === undefined ? fallback : joined.slice(name.length + 3);
}

function fail(message: string): never {
  process.stderr.write(`launchscope: ${message}\n`);
  process.exit(1);
}

const inputArg = flag('input', '/input');
const snapshotPath = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(snapshotPath)) {
  fail(`no snapshot at ${snapshotPath} — pass --input <snapshot.json|directory> or mount the sealed /input`);
}
const outDir = flag('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

const snapshot = parseSnapshot(readFileSync(snapshotPath, 'utf8'));
const { board, data } = buildDashboardData(snapshot);
const problem = boardProblem(board, snapshot);
if (problem !== null) fail(`the model produced a board the gate refuses: ${problem}`);

/** Copy a directory tree of regular files, skipping dot-names, and leave every copy world-readable. */
function copyTree(from: string, to: string): number {
  if (!existsSync(from)) return 0;
  mkdirSync(to, { recursive: true });
  chmodSync(to, 0o755);
  let count = 0;
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const src = join(from, name);
    const dst = join(to, name);
    const st = statSync(src);
    if (st.isDirectory()) {
      count += copyTree(src, dst);
    } else if (st.isFile()) {
      copyFileSync(src, dst);
      chmodSync(dst, 0o644);
      count += 1;
    }
  }
  return count;
}

mkdirSync(outDir, { recursive: true });
const boardPath = join(outDir, 'board.json');
writeFileSync(boardPath, `${JSON.stringify({ rows: board })}\n`);
chmodSync(boardPath, 0o644);
const dataPath = join(outDir, 'data.js');
writeFileSync(dataPath, dataScript(data));
chmodSync(dataPath, 0o644);

const dashboardFiles = copyTree(join(repoDir, 'dashboard'), join(outDir, 'dashboard'));
const shotFiles = copyTree(join(repoDir, 'screenshots'), join(outDir, 'screenshots'));
if (shotFiles < 3) fail(`screenshots/ holds ${shotFiles} images — the hand-in needs 3: the board, a detail view, a filtered view`);

// The dossier goes last: it is built from the finished output directory and compared byte for byte.
const dossierPath = join(outDir, 'dossier.json');
writeFileSync(
  dossierPath,
  buildDossier(outDir, {
    text_max_bytes: 65_536,
    screenshots: { max: 4, max_bytes: 524_288 },
    dashboard: { max_files: 400, max_bytes: 4_194_304 },
  }),
);
chmodSync(dossierPath, 0o644);

process.stdout.write(
  `launchscope: ${snapshot.protocols.length} protocols read, ${snapshot.watchlist.length} on the watchlist, ` +
    `${board.length} rows ranked (${data.early_size} beyond the watchlist), market peer multiple ${data.market_multiple}\n` +
    `launchscope: wrote board.json, data.js, dashboard/ (${dashboardFiles} files), screenshots/ (${shotFiles} images) and dossier.json under ${outDir}\n`,
);
