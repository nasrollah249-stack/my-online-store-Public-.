const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const PORT = Number(process.env.PORT || 3000);
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;
const SESSION_SECRET = process.env.SESSION_SECRET;
if (!ADMIN_PASSWORD || ADMIN_PASSWORD.length < 12) { console.error('Set ADMIN_PASSWORD to a strong password of at least 12 characters.'); process.exit(1); }
if (!SESSION_SECRET || SESSION_SECRET.length < 32) { console.error('Set SESSION_SECRET to a random secret of at least 32 characters.'); process.exit(1); }
const DATA_FILE = path.join(__dirname, 'data.json');
const UPLOAD_DIR = path.join(__dirname, 'uploads');
fs.mkdirSync(UPLOAD_DIR, {recursive:true});
const sessions = new Map();
const commentAttempts = new Map();
const defaultProducts = [
 {id:1,name:'هدفون بی‌سیم',price:1250000,emoji:'🎧',desc:'هدفون بی‌سیم با صدای شفاف، طراحی راحت و باتری بادوام.',rating:4.5,reviews:[{name:'مشتری',text:'کیفیت صدای خوبی دارد.'}]},
 {id:2,name:'ساعت هوشمند',price:1890000,emoji:'⌚',desc:'ساعت هوشمند برای نمایش اعلان‌ها و پایش فعالیت‌های روزانه.',rating:4,reviews:[]},
 {id:3,name:'کوله‌پشتی روزمره',price:890000,emoji:'🎒',desc:'کوله‌پشتی سبک و جادار مناسب استفاده روزانه.',rating:4.2,reviews:[]},
 {id:4,name:'چراغ مطالعه',price:420000,emoji:'💡',desc:'چراغ مطالعه با نور ملایم و طراحی مینیمال.',rating:4.7,reviews:[]}
];
function readData(){
 try { const d=JSON.parse(fs.readFileSync(DATA_FILE,'utf8')); if(!Array.isArray(d.products)) d.products=defaultProducts; if(!Array.isArray(d.options)) d.options=['','','']; if(!d.discounts)d.discounts={}; if(!d.ad)d.ad={imageUrl:'',active:false}; for(const p of d.products)if(!Array.isArray(p.reviews))p.reviews=[]; return d; }
 catch { return {name:'سامانهٔ جندی من',options:['','',''],discounts:{},ad:{imageUrl:'',active:false},products:defaultProducts}; }
}
function writeData(d){ const tmp=DATA_FILE+'.tmp'; fs.writeFileSync(tmp,JSON.stringify(d,null,2),{mode:0o600}); fs.renameSync(tmp,DATA_FILE); }
function send(res,status,data,headers={}){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store',...headers});res.end(JSON.stringify(data));}
function parseCookies(req){const out={};(req.headers.cookie||'').split(';').forEach(p=>{const i=p.indexOf('=');if(i>0)out[p.slice(0,i).trim()]=decodeURIComponent(p.slice(i+1).trim());});return out;}
function readBody(req,limit=32*1024*1024){return new Promise((resolve,reject)=>{let body='';req.on('data',c=>{body+=c;if(body.length>limit){reject(new Error('حجم فایل بیش از حد مجاز است'));req.destroy();}});req.on('end',()=>{try{resolve(JSON.parse(body||'{}'));}catch{reject(new Error('درخواست نامعتبر است'));}});req.on('error',reject);});}
function saveUpload(b){const kind=b.kind==='video'?'video':'image',mime=String(b.mime||''),allowed=kind==='image'?['image/jpeg','image/png','image/webp','image/gif']:['video/mp4','video/webm','video/quicktime'];if(!allowed.includes(mime))throw Error('فرمت فایل پشتیبانی نمی‌شود.');const max=kind==='image'?8*1024*1024:20*1024*1024;const raw=String(b.data||'').replace(/^data:[^;]+;base64,/,'');const buf=Buffer.from(raw,'base64');if(!buf.length||buf.length>max)throw Error(kind==='image'?'حجم عکس باید حداکثر ۸ مگابایت باشد.':'حجم ویدئو باید حداکثر ۲۰ مگابایت باشد.');const ext=({ 'image/jpeg':'jpg','image/png':'png','image/webp':'webp','image/gif':'gif','video/mp4':'mp4','video/webm':'webm','video/quicktime':'mov'})[mime];const name=crypto.randomBytes(18).toString('hex')+'.'+ext;fs.writeFileSync(path.join(UPLOAD_DIR,name),buf,{flag:'wx'});return '/uploads/'+name;}

function isAdmin(req){const sid=parseCookies(req).sid,s=sid&&sessions.get(sid);return !!(s&&s.expires>Date.now());}
function secureEqual(a,b){const x=Buffer.from(String(a)),y=Buffer.from(String(b));return x.length===y.length&&crypto.timingSafeEqual(x,y);}
function cleanProduct(p,id){const name=String(p.name||'').trim(),desc=String(p.desc||'').trim(),price=Number(p.price),emoji=String(p.emoji||'📦').slice(0,8);if(!name||name.length>100)throw Error('نام محصول را وارد کن (حداکثر ۱۰۰ نویسه).');if(!Number.isSafeInteger(price)||price<0||price>100000000000)throw Error('قیمت باید عدد صحیح و معتبر باشد.');if(desc.length>2000)throw Error('توضیحات بیش از حد طولانی است.');return {id,name,price,emoji,desc,imageUrl:String(p.imageUrl||''),videoUrl:String(p.videoUrl||''),rating:4.5,reviews:[]};}
const server=http.createServer(async(req,res)=>{
 const url=new URL(req.url,'http://localhost');
 if(req.method==='GET'&&url.pathname.startsWith('/uploads/')){const name=path.basename(url.pathname);if(name!==url.pathname.slice('/uploads/'.length))return send(res,400,{error:'مسیر نامعتبر'});const file=path.join(UPLOAD_DIR,name);if(!fs.existsSync(file))return send(res,404,{error:'فایل پیدا نشد'});const ext=path.extname(name).toLowerCase(),types={'.jpg':'image/jpeg','.jpeg':'image/jpeg','.png':'image/png','.webp':'image/webp','.gif':'image/gif','.mp4':'video/mp4','.webm':'video/webm','.mov':'video/quicktime'};res.writeHead(200,{'Content-Type':types[ext]||'application/octet-stream','Cache-Control':'public, max-age=31536000, immutable','X-Content-Type-Options':'nosniff'});return fs.createReadStream(file).pipe(res);}
 if(req.method==='GET'&&url.pathname==='/api/store'){const d=readData();return send(res,200,{name:d.name,options:d.options,discounts:d.discounts||{},ad:d.ad||{imageUrl:'',active:false},products:d.products||[]});}
 if(req.method==='POST'&&/^\/api\/product\/\d+\/comments$/.test(url.pathname)){try{const id=Number(url.pathname.split('/')[3]),b=await readBody(req,16*1024),d=readData(),p=d.products.find(x=>x.id===id);if(!p)return send(res,404,{error:'محصول پیدا نشد.'});const name=String(b.name||'').trim(),comment=String(b.text||'').trim();if(!name||name.length>40)return send(res,400,{error:'نام باید بین ۱ تا ۴۰ نویسه باشد.'});if(comment.length<3||comment.length>600)return send(res,400,{error:'دیدگاه باید بین ۳ تا ۶۰۰ نویسه باشد.'});const ip=(req.headers['x-forwarded-for']||req.socket.remoteAddress||'unknown').toString().split(',')[0].trim(),now=Date.now(),recent=(commentAttempts.get(ip)||[]).filter(t=>now-t<10*60*1000);if(recent.length>=5)return send(res,429,{error:'تعداد دیدگاه‌ها زیاد است؛ کمی بعد دوباره تلاش کن.'});recent.push(now);commentAttempts.set(ip,recent);p.reviews=Array.isArray(p.reviews)?p.reviews:[];const review={name,text:comment,createdAt:new Date().toISOString()};p.reviews.push(review);if(p.reviews.length>200)p.reviews=p.reviews.slice(-200);writeData(d);return send(res,201,{ok:true,review,reviews:p.reviews});}catch(e){return send(res,400,{error:e.message||'ثبت دیدگاه انجام نشد.'});}}
 if(req.method==='POST'&&url.pathname==='/api/login'){try{const b=await readBody(req);if(!secureEqual(b.password||'',ADMIN_PASSWORD))return send(res,401,{error:'رمز عبور نادرست است.'});const sid=crypto.randomBytes(32).toString('hex');sessions.set(sid,{expires:Date.now()+8*60*60*1000});return send(res,200,{ok:true},{'Set-Cookie':`sid=${sid}; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800${process.env.NODE_ENV==='production'?'; Secure':''}`});}catch(e){return send(res,400,{error:e.message});}}
 if(req.method==='POST'&&url.pathname==='/api/logout'){const sid=parseCookies(req).sid;if(sid)sessions.delete(sid);return send(res,200,{ok:true},{'Set-Cookie':'sid=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0'});}
 if(url.pathname.startsWith('/api/admin/')){if(!isAdmin(req))return send(res,403,{error:'دسترسی مدیر لازم است.'});}
 try {
  if(req.method==='POST'&&url.pathname==='/api/admin/upload'){const b=await readBody(req,30*1024*1024);const fileUrl=saveUpload(b);return send(res,201,{ok:true,url:fileUrl});}
  if(req.method==='POST'&&url.pathname==='/api/admin/product'){const b=await readBody(req),d=readData(),id=Math.max(0,...d.products.map(p=>Number(p.id)||0))+1;const p=cleanProduct(b,id);d.products.push(p);writeData(d);return send(res,201,{ok:true,product:p,products:d.products});}
  if(req.method==='PUT'&&url.pathname.startsWith('/api/admin/product/')){const id=Number(url.pathname.split('/').pop()),b=await readBody(req),d=readData(),i=d.products.findIndex(p=>p.id===id);if(i<0)return send(res,404,{error:'محصول پیدا نشد.'});const p=cleanProduct({...d.products[i],...b},id);p.rating=d.products[i].rating||4.5;p.reviews=d.products[i].reviews||[];d.products[i]=p;writeData(d);return send(res,200,{ok:true,product:p,products:d.products});}
  if(req.method==='DELETE'&&url.pathname.startsWith('/api/admin/product/')){const id=Number(url.pathname.split('/').pop()),d=readData(),before=d.products.length;d.products=d.products.filter(p=>p.id!==id);delete d.discounts[id];if(d.products.length===before)return send(res,404,{error:'محصول پیدا نشد.'});writeData(d);return send(res,200,{ok:true,products:d.products});}
  if(req.method==='POST'&&url.pathname==='/api/admin/options'){const b=await readBody(req),opts=Array.isArray(b.options)?b.options.slice(0,3).map(x=>String(x||'').trim().slice(0,50)):[];while(opts.length<3)opts.push('');const d=readData();d.options=opts;writeData(d);return send(res,200,{ok:true,options:opts});}
  if(req.method==='POST'&&url.pathname==='/api/admin/ad'){const b=await readBody(req),imageUrl=String(b.imageUrl||'').trim(),active=!!b.active;if(imageUrl&&!/^\/uploads\/[a-f0-9]{36}\.(jpg|png|webp|gif)$/.test(imageUrl))return send(res,400,{error:'نشانی عکس تبلیغ معتبر نیست.'});const d=readData();d.ad={imageUrl,active:!!(imageUrl&&active)};writeData(d);return send(res,200,{ok:true,ad:d.ad});}
  if(req.method==='POST'&&url.pathname==='/api/admin/store-name'){const b=await readBody(req),name=String(b.name||'').trim();if(!name||name.length>60)return send(res,400,{error:'نام باید بین ۱ تا ۶۰ نویسه باشد.'});const d=readData();d.name=name;writeData(d);return send(res,200,{ok:true,name});}
  if(req.method==='POST'&&url.pathname==='/api/admin/discount'){const b=await readBody(req),id=String(b.productId||''),percent=Number(b.percent);if(!/^\d+$/.test(id)||!Number.isInteger(percent)||percent<0||percent>90)return send(res,400,{error:'شناسه محصول یا درصد تخفیف نامعتبر است.'});const d=readData();d.discounts=d.discounts||{};if(percent===0)delete d.discounts[id];else d.discounts[id]=percent;writeData(d);return send(res,200,{ok:true,discounts:d.discounts});}
 }catch(e){return send(res,400,{error:e.message||'خطای نامشخص'});}
 if(req.method==='GET'&&(url.pathname==='/'||url.pathname==='/index.html')){res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','X-Content-Type-Options':'nosniff','Referrer-Policy':'strict-origin-when-cross-origin'});return fs.createReadStream(path.join(__dirname,'index.html')).pipe(res);}
 return send(res,404,{error:'یافت نشد'});
});
server.listen(PORT,()=>console.log(`Storefront running on port ${PORT}`));
