import {build} from 'esbuild';
import {cp,mkdir,readFile,writeFile,copyFile} from 'node:fs/promises';
await mkdir('dist',{recursive:true});
await cp('public','dist',{recursive:true});
await build({stdin:{contents:"export {startRegistration,startAuthentication} from '@simplewebauthn/browser';",resolveDir:process.cwd()},bundle:true,format:'iife',globalName:'Passkeys',platform:'browser',minify:true,outfile:'dist/passkeys.js'});
await copyFile('node_modules/@simplewebauthn/browser/LICENSE.md','dist/SimpleWebAuthn-LICENSE.txt');
// Keep reference solutions exclusively on the server and in the test suite.
await import('./public/levels.js');
await writeFile('dist/levels.js','globalThis.P99Levels='+JSON.stringify(globalThis.P99Levels.map(({solution,...level})=>level))+';\n');
const html=await readFile('dist/index.html','utf8');
for (const [,file] of html.matchAll(/(?:src|href)="([a-z0-9./-]+\.(?:css|js))"/g)) await readFile('dist/'+file);

// Keep the downloadable deck self-contained. Serve its script, fonts and audio
// as same-origin files online so the game can retain its strict script policy.
const deck=await readFile('docs/P99-Astra.html','utf8');
const [,script]=deck.match(/<script>([\s\S]*?)<\/script>/);
await writeFile('dist/story.js',script);
const [,track]=deck.match(/src="data:audio\/mp4;base64,([^"]+)"/);
await writeFile('dist/story.m4a',Buffer.from(track,'base64'));
const fonts=['inter','jetbrains-mono'];
const page=deck.replace(/<script>[\s\S]*?<\/script>/,'<script src="/story.js"></script>')
  .replace(/data:audio\/mp4;base64,[^"]+/,'/story.m4a')
  .replace(/data:font\/woff2;base64,[^)]+/g,()=>'/fonts/'+fonts.shift()+'.woff2');
await writeFile('dist/story.html',page);
