// Serves the game and relays table updates between players in the same room.
const http=require('http'),fs=require('fs'),path=require('path'),{WebSocketServer}=require('ws');
const rooms=new Map();
const server=http.createServer((req,res)=>{const p=req.url.split('?')[0];
 if(p!='/'&&p!='/index.html'){res.writeHead(404);return res.end('Not found')}
 res.writeHead(200,{'content-type':'text/html; charset=utf-8','cache-control':'no-cache'});fs.createReadStream(path.join(__dirname,'index.html')).pipe(res)});
new WebSocketServer({server,path:'/ws',maxPayload:65536}).on('connection',(ws,req)=>{
 const code=new URL(req.url,'http://x').searchParams.get('room')||'';
 if(!/^[A-Z0-9]{5}$/.test(code))return ws.close();
 const room=rooms.get(code)||{peers:new Set(),last:null,v:0};rooms.set(code,room);clearTimeout(room.expiry);room.peers.add(ws);
 console.log(code,'player connected, now',room.peers.size);
 ws.alive=true;ws.on('pong',()=>ws.alive=true);
 const beat=setInterval(()=>{if(!ws.alive)return ws.terminate();ws.alive=false;ws.ping()},30000);
 if(room.last)ws.send(room.last);
 ws.on('message',m=>{const text=String(m);let d;try{d=JSON.parse(text)}catch(e){return console.log(code,'bad message')}
  if(!d.ask){if(d.v<=room.v)return;room.v=d.v;room.last=text}
  room.peers.forEach(o=>o!==ws&&o.readyState===1&&o.send(text))});
 ws.on('error',e=>console.log(code,e.message));
 ws.on('close',()=>{clearInterval(beat);room.peers.delete(ws);console.log(code,'player left, now',room.peers.size);
  if(!room.peers.size)room.expiry=setTimeout(()=>rooms.delete(code),6*3600e3)})});
server.listen(process.env.PORT||3000,()=>console.log('Sheher Sauda server running'));
