#!/usr/bin/env node
// Локальный сервер «Икрянки»: статика + необязательный прокси к OpenAI-совместимому API.
//   node server.js                         → http://localhost:8080 (статика)
//   UPSTREAM=https://ai.api.cloud.yandex.net/v1 API_KEY=... FOLDER_ID=... node server.js
//                                          → в приложении укажите адрес API http://<ip-компа>:8080/api
// Прокси нужен, когда API не отдаёт CORS браузеру (Яндекс AI Studio) или когда ключ не хотят хранить в браузере.
const http=require('http'),fs=require('fs'),path=require('path'),os=require('os');
const ROOT=__dirname,PORT=+(process.env.PORT||8080),UPSTREAM=(process.env.UPSTREAM||'').replace(/\/+$/,'');
const MIME={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.json':'application/json; charset=utf-8',
  '.webmanifest':'application/manifest+json','.png':'image/png','.jpg':'image/jpeg','.svg':'image/svg+xml','.ico':'image/x-icon'};

http.createServer((req,res)=>{
  const u=new URL(req.url,'http://x');
  if(UPSTREAM&&u.pathname==='/api/chat/completions'&&req.method==='POST')return proxy(req,res);
  if(req.method!=='GET'&&req.method!=='HEAD'){res.writeHead(405);return res.end()}
  let p;try{p=decodeURIComponent(u.pathname)}catch(e){res.writeHead(400);return res.end()}
  if(p.endsWith('/'))p+='index.html';
  const f=path.normalize(path.join(ROOT,p));
  if(!f.startsWith(ROOT)){res.writeHead(403);return res.end()}
  fs.stat(f,(e,st)=>{
    if(e||!st.isFile()){res.writeHead(404,{'Content-Type':'text/plain; charset=utf-8'});return res.end('Не найдено')}
    res.writeHead(200,{'Content-Type':MIME[path.extname(f).toLowerCase()]||'application/octet-stream','Content-Length':st.size,'Cache-Control':'no-cache'});
    if(req.method==='HEAD')return res.end();
    fs.createReadStream(f).pipe(res);
  });
}).listen(PORT,'0.0.0.0',()=>{
  console.log(`Икрянка: http://localhost:${PORT}${UPSTREAM?`\nпрокси /api → ${UPSTREAM}`:''}`);
  for(const [,addrs] of Object.entries(os.networkInterfaces()))for(const a of addrs||[])if(a.family==='IPv4'&&!a.internal)console.log(`  с телефона в той же сети: http://${a.address}:${PORT}`);
});

function proxy(req,res){
  let body='';
  req.on('data',c=>{body+=c;if(body.length>40e6)req.destroy()});
  req.on('end',()=>{
    const headers={'Content-Type':'application/json'};
    // ключ из окружения приоритетнее; иначе прокидываем клиентский
    if(process.env.API_KEY)headers.Authorization='Bearer '+process.env.API_KEY;
    else if(req.headers.authorization)headers.Authorization=req.headers.authorization;
    if(process.env.FOLDER_ID)headers['OpenAI-Project']=process.env.FOLDER_ID;
    fetch(UPSTREAM+'/chat/completions',{method:'POST',headers,body})
      .then(async r=>{const t=await r.text();res.writeHead(r.status,{'Content-Type':r.headers.get('content-type')||'application/json'});res.end(t)})
      .catch(e=>{res.writeHead(502,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify({error:{message:'Прокси не достучался до API: '+e.message}}))});
  });
}
