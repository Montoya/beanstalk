// Browsers restrict fetch and ES module imports between file: URLs. Keep the
// same individual files as the HTTP build, using classic script tags for I/O.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { assetIndex } from '../src/assets.mjs';
mkdirSync('local',{recursive:true});
const read=path=>readFileSync(path,'utf8');
const index=assetIndex(JSON.parse(read('game/manifest.json')));
for(const src of new Set(Object.values(index).map(entry=>entry.src))) {
  const encoded=readFileSync('game/'+src).toString('base64');
  const file='local/'+src+'.js';
  mkdirSync(dirname(file),{recursive:true});
  writeFileSync(file,'document.currentScript.bytes="'+encoded+'";\n');
}
const modules=['game/blocks','src/sheets','src/assets','src/machine','src/audio','src/graphics',
  'src/display','src/effects','src/sound-hooks','src/clues','src/progress','src/game','src/menu','src/browser'];
const source=modules.map(name=>{
  const code=read(name+'.mjs').replace(/^import .*;$/gm,'').replace(/^export /gm,'');
  if(name!=='src/assets') return code;
  return code.slice(0,code.indexOf('async function fetchBytes'))+fetchBytes.toString();
});
const files={};
for(const name of ['manifest.json','memory.json']) {
  files[name]=readFileSync('game/'+name).toString('base64');
}
writeFileSync('local/start.js',`'use strict';
window.startBeanstalk = async () => {
const files=${JSON.stringify(files)};
${source.join('\n')}
};
`);

async function fetchBytes(file) {
  const encoded=files[file] || await new Promise((resolve,reject)=>{
    const tag=document.createElement('script');
    tag.src='local/'+file+'.js';
    tag.onload=()=>{resolve(tag.bytes);tag.remove();};
    tag.onerror=()=>reject(Error('Missing local game data for '+file));
    document.head.append(tag);
  });
  if(Uint8Array.fromBase64) return Uint8Array.fromBase64(encoded);
  const raw=atob(encoded);
  const out=new Uint8Array(raw.length);
  for(let i=0;i<raw.length;i++) out[i]=raw.charCodeAt(i);
  return out;
}
