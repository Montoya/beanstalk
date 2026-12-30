import {createServer} from 'node:http';
import {createReadStream,existsSync,statSync} from 'node:fs';
import {extname} from 'node:path';

if (!existsSync('game/manifest.json')) await import('./build.mjs');
const types={'.html':'text/html; charset=utf-8','.mjs':'text/javascript; charset=utf-8',
  '.json':'application/json','.png':'image/png','.ico':'image/x-icon','.ogg':'audio/ogg'};
const port=Number(process.env.PORT || 8196);
createServer((req,res)=>{
  const path=new URL(req.url,'http://localhost').pathname;
  const file=path==='/'?'index.html':path.slice(1);
  // Serve only the static game. The source image and Git directory stay private.
  if(!/^(index\.html|favicon\.ico|og-image\.png|src\/[\w-]+\.mjs|game\/(?:[\w-]+\/)*[\w-]+\.(?:mjs|json|png|ogg))$/.test(file) ||
      !existsSync(file)) {
    res.writeHead(404).end();
    return;
  }
  const stat=statSync(file);
  const etag='"'+stat.size+'-'+stat.mtimeMs+'"';
  if(req.headers['if-none-match']===etag) { res.writeHead(304).end();return; }
  res.writeHead(200,{'Content-Type':types[extname(file)],'Content-Length':stat.size,
    'Cache-Control':'no-cache','ETag':etag});
  if(req.method==='HEAD') res.end();
  else createReadStream(file).pipe(res);
}).listen(port,'127.0.0.1',()=>console.log('http://127.0.0.1:'+port+'/'));
