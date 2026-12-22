import fs from 'node:fs/promises';
import { createClient } from '@supabase/supabase-js';

const file = process.argv[2];
const confirmed = process.argv.includes('--confirm');
if (!file || !confirmed) {
  console.error('Usage: npm run import:legacy -- ./data.json --confirm');
  process.exit(1);
}
const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error('Set SUPABASE_URL and SUPABASE_SECRET_KEY (or SUPABASE_SERVICE_ROLE_KEY) first.');
  process.exit(1);
}
const raw = JSON.parse(await fs.readFile(file, 'utf8'));
const root = Array.isArray(raw) ? { products: raw } : raw;
const products = root.products || root.items || root.store?.products || root.data?.products || [];
const legacyDiscounts = root.discounts || {};
if (!Array.isArray(products)) throw new Error('Legacy JSON does not contain a products array.');
const supabase = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
const { count, error: countError } = await supabase.from('products').select('id', { count: 'exact', head: true });
if (countError) throw countError;
if (count > 0) throw new Error(`The new database already contains ${count} products. Import stopped to prevent duplicates.`);

const text = (v, max=5000) => typeof v === 'string' ? v.trim().slice(0,max) : '';
const num = (v, fallback=0) => Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : fallback;
const https = v => typeof v === 'string' && /^https:\/\//.test(v) ? v : '';
const map = new Map();
const rows = products.map((p, index) => {
  const legacyId = p.id ?? p.product_id ?? index;
  const options = Array.isArray(p.options) ? p.options.slice(0,3).map(o=>({label:text(o.label || o.name,80),price:o.price===''||o.price==null?null:num(o.price)})) : [];
  while(options.length<3) options.push({label:'',price:null});
  const specs = Array.isArray(p.specifications) ? p.specifications : (p.specifications && typeof p.specifications==='object' ? Object.entries(p.specifications).map(([key,value])=>({key,value})) : []);
  const media = Array.isArray(p.media) ? p.media : [
    ...(Array.isArray(p.images) ? p.images.map(url => ({url,type:'image'})) : []),
    ...(Array.isArray(p.videos) ? p.videos.map(url => ({url,type:'video'})) : []),
    ...(p.videoUrl ? [{url:p.videoUrl,type:'video'}] : [])
  ];
  const cleanMedia = media.map(m=>({url:https(m.url || m.src),type:m.type==='video'?'video':'image',name:text(m.name,120)})).filter(m=>m.url).slice(0,12);
  const idIsUuid = /^[0-9a-f-]{36}$/i.test(String(legacyId));
  const row = {
    ...(idIsUuid ? {id:String(legacyId)} : {}),
    name:text(p.name || p.title,160) || `محصول ${index+1}`,
    description:text(p.description || p.details || p.desc,5000),
    category:text(p.category,100),
    price:num(p.price ?? p.basePrice,0),
    discount_percent:Math.min(90,Math.max(0,Math.round(num(p.discount_percent ?? p.discount ?? legacyDiscounts[String(legacyId)],0)))),
    image_url:https(p.image_url || p.imageUrl || p.image || p.cover),
    media:cleanMedia,
    options,
    specifications:specs.slice(0,30).map(s=>({key:text(s.key || s.name,80),value:text(String(s.value ?? ''),240)})).filter(s=>s.key&&s.value)
  };
  return { legacyId:String(legacyId), row };
});
const idMap = new Map();
for (const item of rows) {
  const {data,error}=await supabase.from('products').insert(item.row).select('id').single();
  if(error) throw error;
  idMap.set(item.legacyId,data.id);
}

const settings = root.settings || root.site_settings || {};
const ad = settings.ad || root.ad || {};
const settingRow = {
  id:1,
  store_name:text(settings.store_name || settings.storeName || root.name,100) || 'سامانهٔ جندی من',
  store_subtitle:text(settings.store_subtitle || settings.subtitle,180),
  promo_text:text(settings.promo_text || settings.promoText,240),
  global_discount_percent:Math.min(90,Math.max(0,Math.round(num(settings.global_discount_percent ?? settings.globalDiscount,0)))),
  ad_active:Boolean(settings.ad_active ?? settings.adActive ?? ad.active),
  ad_title:text(settings.ad_title || settings.adTitle || ad.title,120),
  ad_text:text(settings.ad_text || settings.adText || ad.text,300),
  ad_image_url:https(settings.ad_image_url || settings.adImage || ad.image || ad.image_url),
  ad_link:https(settings.ad_link || settings.adLink || ad.link),
  contact_phone:text(settings.contact_phone || settings.phone,30)
};
const {error:settingsError}=await supabase.from('site_settings').upsert(settingRow);
if(settingsError) throw settingsError;

const comments = Array.isArray(root.comments) ? [...root.comments] : [];
for (const p of products) {
  const legacyId = String(p.id ?? p.product_id ?? products.indexOf(p));
  for (const review of (Array.isArray(p.reviews) ? p.reviews : [])) comments.push({ ...review, product_id: legacyId, status: review.status || 'approved' });
}
let importedComments=0;
for(const c of comments){
  const oldId=String(c.product_id ?? c.productId ?? '');
  const productId=idMap.get(oldId);
  if(!productId) continue;
  const body=text(c.body || c.text || c.comment,1200);
  const name=text(c.name || c.author,80);
  if(!body || !name) continue;
  const status=['approved','rejected'].includes(c.status)?c.status:'pending';
  const {error}=await supabase.from('comments').insert({product_id:productId,name,body,rating:Math.min(5,Math.max(1,Math.round(num(c.rating,5)))),status});
  if(error) throw error;
  importedComments++;
}
console.log(`Imported ${rows.length} products and ${importedComments} comments. Settings imported.`);
console.log('Local upload files are not copied by this script. Upload old local images/videos again from the admin panel if they were not hosted at public HTTPS URLs.');
