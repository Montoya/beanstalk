// Browsers restrict fetch and ES module imports between file: URLs. Keep the
// same scene boundaries as the HTTP build, using classic script tags for I/O.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
mkdirSync('local',{recursive:true});
const read=path=>readFileSync(path,'utf8');
const index=JSON.parse(read('game/assets.json'));
for(const group of new Set(Object.values(index).map(([group])=>group))) {
  const encoded=readFileSync('game/'+group+'.bin').toString('base64');
  writeFileSync('local/'+group+'.js','document.currentScript.bytes="'+encoded+'";\n');
}
const modules=['game/blocks','src/assets','src/machine','src/audio','src/graphics',
  'src/display','src/effects','src/sound-hooks','src/clues','src/game','src/browser'];
const source=modules.map(name=>{
  const code=read(name+'.mjs').replace(/^import .*;$/gm,'').replace(/^export /gm,'');
  if(name!=='src/assets') return code;
  return code.slice(0,code.indexOf('async function fetchBytes'))+fetchBytes.toString();
});
const files={};
for(const name of ['assets.json','engine.bin','script.bin']) {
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
    tag.src='local/'+file.replace('.bin','.js');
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
