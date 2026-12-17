import { readFile, writeFile } from 'node:fs/promises'

// electron-vite emits an absolute importer path in a Worker region comment.
// Strip only that metadata before assembling the Windows release.
const file = new URL('../out/main/index.js', import.meta.url)
const source = await readFile(file, 'utf8')
const clean = source.replace(/^(\/\/#region [^\r\n]*\?nodeWorker)&importer=[^\r\n]*/gm, '$1')
if (clean.includes('nodeWorker&importer=')) throw new Error('Worker importer path was not removed')
if (clean !== source) await writeFile(file, clean)
console.log('Worker bundle path check passed')
