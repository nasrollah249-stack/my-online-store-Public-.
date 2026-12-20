const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = Number(process.env.PORT || 3000);
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;
const SESSION_SECRET = process.env.SESSION_SECRET;
if (!ADMIN_PASSWORD || ADMIN_PASSWORD.length < 12) {
  console.error('Set ADMIN_PASSWORD to a strong password of at least 12 characters.');
  process.exit(1);
}
if (!SESSION_SECRET || SESSION_SECRET.length < 32) {
  console.error('Set SESSION_SECRET to a random secret of at least 32 characters.');
  process.exit(1);
}
const DATA_FILE = path.join(__dirname, 'data.json');
const sessions = new Map();
function readData() {
  try { return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); }
  catch { return { name: 'فروشگاه من', options: ['رنگ محصول','روش ارسال','توضیحات سفارش'], discounts: {} }; }
}
function writeData(data) {
  const temp = DATA_FILE + '.tmp';
  fs.writeFileSync(temp, JSON.stringify(data, null, 2), { mode: 0o600 });
  fs.renameSync(temp, DATA_FILE);
}
function send(res, status, data, headers={}) {
  res.writeHead(status, {'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store',...headers});
  res.end(JSON.stringify(data));
}
function parseCookies(req) {
  const out={}; (req.headers.cookie||'').split(';').forEach(part=>{
    const i=part.indexOf('='); if(i>0) out[part.slice(0,i).trim()]=decodeURIComponent(part.slice(i+1).trim());
  }); return out;
}
function readBody(req) {
  return new Promise((resolve,reject)=>{
    let body=''; req.on('data',chunk=>{body+=chunk;if(body.length>10000){reject(new Error('درخواست بیش از حد بزرگ است'));req.destroy();}});
    req.on('end',()=>{try{resolve(JSON.parse(body||'{}'));}catch{reject(new Error('درخواست نامعتبر است'));}});
    req.on('error',reject);
  });
}
function isAdmin(req) {
  const sid=parseCookies(req).sid; const session=sid && sessions.get(sid);
  return !!(session && session.expires>Date.now());
}
function secureEqual(a,b) {
  const x=Buffer.from(String(a)), y=Buffer.from(String(b));
  return x.length===y.length && crypto.timingSafeEqual(x,y);
}
const server=http.createServer(async(req,res)=>{
  const url=new URL(req.url,'http://localhost');
  if(req.method==='GET' && url.pathname==='/api/store'){
    const d=readData(); return send(res,200,{name:d.name,options:d.options,discounts:d.discounts||{}});
  }
  if(req.method==='POST' && url.pathname==='/api/login'){
    try {
      const body=await readBody(req);
      if(!secureEqual(body.password||'',ADMIN_PASSWORD)) return send(res,401,{error:'رمز عبور نادرست است.'});
      const sid=crypto.randomBytes(32).toString('hex');
      sessions.set(sid,{expires:Date.now()+8*60*60*1000});
      return send(res,200,{ok:true},{'Set-Cookie':`sid=${sid}; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800${process.env.NODE_ENV==='production'?'; Secure':''}`});
    } catch(e){return send(res,400,{error:e.message});}
  }
  if(req.method==='POST' && url.pathname==='/api/logout'){
    const sid=parseCookies(req).sid; if(sid)sessions.delete(sid);
    return send(res,200,{ok:true},{'Set-Cookie':'sid=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0'});
  }
  if(req.method==='POST' && url.pathname==='/api/admin/store-name'){
    if(!isAdmin(req)) return send(res,403,{error:'دسترسی مدیر لازم است.'});
    try{
      const body=await readBody(req); const name=String(body.name||'').trim();
      if(!name || name.length>60) return send(res,400,{error:'نام باید بین ۱ تا ۶۰ نویسه باشد.'});
      const d=readData(); d.name=name; writeData(d);
      return send(res,200,{ok:true,name});
    }catch(e){return send(res,400,{error:e.message});}
  }

  if(req.method==='POST' && url.pathname==='/api/admin/discount'){
    if(!isAdmin(req)) return send(res,403,{error:'دسترسی مدیر لازم است.'});
    try{
      const body=await readBody(req);
      const productId=String(body.productId||'');
      const percent=Number(body.percent);
      if(!/^[1-9][0-9]*$/.test(productId) || !Number.isInteger(percent) || percent<0 || percent>90)
        return send(res,400,{error:'شناسه محصول یا درصد تخفیف نامعتبر است.'});
      const d=readData(); d.discounts=d.discounts||{};
      if(percent===0) delete d.discounts[productId];
      else d.discounts[productId]=percent;
      writeData(d);
      return send(res,200,{ok:true,discounts:d.discounts});
    }catch(e){return send(res,400,{error:e.message});}
  }
  if(req.method==='GET' && (url.pathname==='/' || url.pathname==='/index.html')){
    res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','X-Content-Type-Options':'nosniff','Referrer-Policy':'strict-origin-when-cross-origin'});
    return fs.createReadStream(path.join(__dirname,'index.html')).pipe(res);
  }
  send(res,404,{error:'یافت نشد'});
});
server.listen(PORT,()=>console.log(`Storefront running on port ${PORT}`));
