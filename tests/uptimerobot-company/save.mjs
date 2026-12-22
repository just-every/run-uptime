// Writes the invented account as the files its owner would save: node tests/uptimerobot-company/save.mjs FOLDER
import {mkdir, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {account, saved, FILES} from './account.mjs';

const folder = process.argv[2];
if (!folder) throw Error('Name the folder to write to.');
await mkdir(folder, {recursive: true});
const files = account();
for (const name of FILES) await writeFile(join(folder, `uptimerobot-${name}.json`), saved(files[name]));
