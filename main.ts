// The driver the harness runs: it reads every case from the input
// directory, answers each one with run() from solve.js, and writes the
// answers, in the cases' order, to the output directory.

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setFlagsFromString } from 'node:v8';

// Switch V8's incremental marking off before solve.js loads, so the
// parsing work runs without it, as the house baseline is timed. A larger
// young generation keeps the answer graph from being promoted mid-parse,
// which avoids a full mark-compact while the cases are read.
setFlagsFromString('--no-incremental-marking --max-semi-space-size=256');

/** solve.js, loaded by its URL, typed here by the contract it keeps. */
const { run } = (await import(new URL('./solve.js', import.meta.url).href)) as {
  run: (input: unknown) => unknown;
};

const inDir = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const outDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// Warm the just-in-time compiler on a small synthetic input that covers
// every path of the parser (plain, quoted, doubled quotes, a quoted field
// spanning lines, a stray carriage return, CRLF, junk after a closing
// quote, a short row, a long row), so the real cases run with compiled
// code instead of paying for the compiler mid-parse. Three passes give
// the compiler enough feedback to optimize; the warmup's answers are
// discarded, and every case below is still answered alone, from scratch.
const warmLine = 'aaa,bbb,"ccc,ddd","ee""ff","multi\nline",123,45.6';
const warmText =
  'h1,h2,h3,h4,h5,h6,h7\n' +
  (warmLine + '\r\n').repeat(400) +
  '"unterm,abc,def\nx,y\r,z\n\n"junk"zz,1,2,3,4,5,6\nshort,1\na,b,c,d,e,f,g,h,i\n';
for (let w = 0; w < 3; w++) run({ text: warmText, header: true });

type Case = { id: string; input: unknown };

const cases = JSON.parse(readFileSync(join(inDir, 'cases.json'), 'utf8')) as Case[];
const answers = cases.map((c) => run(c.input));
writeFileSync(join(outDir, 'answers.json'), JSON.stringify(answers));
