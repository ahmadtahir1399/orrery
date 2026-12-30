/**
 * Writes src/app/themes.generated.css from src/lib/theme/palettes.ts.
 * Run with `pnpm --filter @orrery/web themes:gen`; the palette contract
 * test fails when the checked-in file drifts from the source.
 */
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildThemeCss } from '../src/lib/theme/css';

const target = resolve(__dirname, '../src/app/themes.generated.css');
writeFileSync(target, buildThemeCss());
process.stdout.write(`Wrote ${target}\n`);
