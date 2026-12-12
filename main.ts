// Gloamwick Hedge — entry builder for make.fun's "Make the best maze game" bounty.
//
// Copies the static game and its screenshots into the output directory and
// writes dossier.json there via the vendored buildDossier. Node standard
// library only; runs as-is under Node 22 (`node main.ts`) with no install.
//
//   MAKEFUN_OUTPUT_DIR=/tmp/out node main.ts     # default output: /output

import { cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-game.ts';

const here: string = dirname(fileURLToPath(import.meta.url));
const outDir: string = process.env.MAKEFUN_OUTPUT_DIR || '/output';

mkdirSync(outDir, { recursive: true });

// Replace any previous copy so the output always mirrors this repository
// exactly (no stale files from an earlier run).
for (const name of ['game', 'screenshots']) {
  const dest: string = join(outDir, name);
  rmSync(dest, { recursive: true, force: true });
  cpSync(join(here, name), dest, { recursive: true });
}

const dossier: Uint8Array = buildDossier(outDir, {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
});
writeFileSync(join(outDir, 'dossier.json'), dossier);

console.log(`Gloamwick Hedge: game/ and screenshots/ copied to ${outDir}, dossier.json written (${dossier.length} bytes).`);
