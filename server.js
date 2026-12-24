import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import helmet from 'helmet';
import compression from 'compression';
import multer from 'multer';
import rateLimit from 'express-rate-limit';
import { createClient } from '@supabase/supabase-js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const app = express();
const PORT = Number(process.env.PORT || 3000);
const BUCKET = process.env.SUPABASE_STORAGE_BUCKET || 'store-media';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';
const SESSION_SECRET = process.env.SESSION_SECRET || '';
const SUPABASE_URL = process.env.SUPABASE_URL || '';
const SUPABASE_KEY = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || '';

if (!SUPABASE_URL || !SUPABASE_KEY || !ADMIN_PASSWORD || !SESSION_SECRET) {
  console.error('Missing required environment variables: SUPABASE_URL, SUPABASE_SECRET_KEY (or SUPABASE_SERVICE_ROLE_KEY), ADMIN_PASSWORD, SESSION_SECRET');
  process.exit(1);
}
if (ADMIN_PASSWORD.length < 12 || SESSION_SECRET.length < 32) {
  console.error('ADMIN_PASSWORD must be at least 12 characters and SESSION_SECRET at least 32 characters.');
  process.exit(1);
}

const supabase = createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false }
});

app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(helmet({ contentSecurityPolicy: false, crossOriginEmbedderPolicy: false, crossOriginResourcePolicy: { policy: 'cross-origin' } }));
app.use(compression());
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: false, limit: '1mb' }));
app.use(express.static(path.join(__dirname, 'public'), { maxAge: '1h' }));

const loginLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 8, standardHeaders: 'draft-8', legacyHeaders: false, message: { error: 'تعداد تلاش‌های ورود زیاد است. کمی بعد دوباره امتحان کنید.' } });
const commentLimiter = rateLimit({ windowMs: 60 * 60 * 1000, limit: 10, standardHeaders: 'draft-8', legacyHeaders: false, message: { error: 'تعداد ارسال نظر زیاد است. بعداً دوباره امتحان کنید.' } });
const orderLimiter = rateLimit({ windowMs: 60 * 60 * 1000, limit: 8, standardHeaders: 'draft-8', legacyHeaders: false, message: { error: 'تعداد سفارش‌ها زیاد است. بعداً دوباره امتحان کنید.' } });

const cookieName = 'jandi_admin';
const cookieSecure = process.env.NODE_ENV === 'production';
function signSession(exp) {
  const payload = Buffer.from(JSON.stringify({ role: 'admin', exp })).toString('base64url');
  const signature = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  return `${payload}.${signature}`;
}
function safeEqual(a, b) {
  const aa = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  return aa.length === bb.length && crypto.timingSafeEqual(aa, bb);
}
function parseCookies(header = '') {
  return Object.fromEntries(header.split(';').map(part => part.trim()).filter(Boolean).map(part => {
    const i = part.indexOf('=');
    return i < 0 ? [part, ''] : [part.slice(0, i), decodeURIComponent(part.slice(i + 1))];
  }));
}
function isAdmin(req) {
  try {
    const token = parseCookies(req.headers.cookie || '')[cookieName];
    if (!token) return false;
    const [payload, signature] = token.split('.');
    if (!payload || !signature) return false;
    const expected = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
    if (!safeEqual(signature, expected)) return false;
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return data.role === 'admin' && Number(data.exp) > Date.now();
  } catch { return false; }
}
function requireAdmin(req, res, next) {
  if (!isAdmin(req)) return res.status(401).json({ error: 'برای انجام این کار ابتدا وارد مدیریت شوید.' });
  next();
}
function cleanText(value, max = 5000) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}
function englishDigits(value) {
  return String(value ?? '').replace(/[۰-۹٠-٩]/g, ch => {
    const code = ch.charCodeAt(0);
    return String(code >= 0x06F0 && code <= 0x06F9 ? code - 0x06F0 : code - 0x0660);
  });
}
function cleanPrice(value, allowEmpty = false) {
  if ((value === '' || value === null || value === undefined) && allowEmpty) return null;
  const n = Number(englishDigits(value));
  return Number.isFinite(n) && n >= 0 && n <= 1_000_000_000_000 ? Math.round(n * 100) / 100 : null;
}
function cleanOptions(options) {
  const input = Array.isArray(options) ? options : [];
  return Array.from({ length: 3 }, (_, i) => {
    const item = input[i] || {};
    return { label: cleanText(item.label, 80), price: cleanPrice(item.price, true) };
  });
}
function cleanSpecifications(value) {
  if (Array.isArray(value)) return value.slice(0, 30).map(row => ({ key: cleanText(row?.key, 80), value: cleanText(row?.value, 240) })).filter(row => row.key && row.value);
  if (value && typeof value === 'object') return Object.entries(value).slice(0, 30).map(([key, val]) => ({ key: cleanText(key, 80), value: cleanText(String(val), 240) })).filter(row => row.key && row.value);
  return [];
}
function cleanMedia(value) {
  return Array.isArray(value) ? value.filter(x => x && typeof x.url === 'string' && /^https:\/\//.test(x.url)).slice(0, 12).map(x => ({ url: x.url, type: x.type === 'video' ? 'video' : 'image', name: cleanText(x.name, 120) })) : [];
}
function publicProduct(row) {
  return {
    id: row.id, name: row.name, description: row.description || '', category: row.category || '',
    price: Number(row.price || 0), discount_percent: Number(row.discount_percent || 0),
    image_url: row.image_url || '', media: cleanMedia(row.media),
    options: cleanOptions(row.options), specifications: cleanSpecifications(row.specifications),
    created_at: row.created_at
  };
}
async function db(queryPromise, label = 'database') {
  const { data, error } = await queryPromise;
  if (error) {
    console.error(`[${label}]`, error.message, error.code || '');
    const err = new Error(error.message || 'خطا در ذخیره‌سازی اطلاعات.');
    err.status = error.code === 'PGRST116' ? 404 : 400;
    throw err;
  }
  return data;
}
function asyncRoute(handler) {
  return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}

// Readiness check verifies the real database and Storage bucket, not only the web process.
app.get('/api/health', asyncRoute(async (_req, res) => {
  const { error } = await supabase.from('products').select('id', { head: true, count: 'exact' }).limit(1);
  if (error) return res.status(503).json({ ok: false, service: 'database', error: 'اتصال پایگاه‌داده برقرار نیست یا جدول‌ها ساخته نشده‌اند.' });
  const { data: buckets, error: bucketError } = await supabase.storage.listBuckets();
  if (bucketError || !buckets?.some(bucket => bucket.name === BUCKET)) return res.status(503).json({ ok: false, service: 'storage', error: `فضای ذخیره‌سازی ${BUCKET} پیدا نشد.` });
  res.json({ ok: true, database: true, storage: true });
}));

app.get('/api/store', asyncRoute(async (_req, res) => {
  const products = await db(supabase.from('products').select('*').order('created_at', { ascending: false }), 'products:list');
  const settings = await db(supabase.from('site_settings').select('*').eq('id', 1).maybeSingle(), 'settings:read');
  const comments = await db(supabase.from('comments').select('id,product_id,name,body,rating,created_at').eq('status', 'approved').order('created_at', { ascending: false }).limit(200), 'comments:list');
  res.json({ products: (products || []).map(publicProduct), settings: settings || {}, comments: comments || [] });
}));

app.post('/api/admin/login', loginLimiter, asyncRoute(async (req, res) => {
  const password = cleanText(req.body?.password, 300);
  if (!safeEqual(password, ADMIN_PASSWORD)) return res.status(401).json({ error: 'رمز مدیریت درست نیست.' });
  const exp = Date.now() + 8 * 60 * 60 * 1000;
  res.cookie(cookieName, signSession(exp), { httpOnly: true, secure: cookieSecure, sameSite: 'lax', path: '/', maxAge: 8 * 60 * 60 * 1000 });
  res.json({ ok: true, expires_at: exp });
}));
app.get('/api/admin/session', (req, res) => res.json({ authenticated: isAdmin(req) }));
app.post('/api/admin/logout', (_req, res) => {
  res.clearCookie(cookieName, { httpOnly: true, secure: cookieSecure, sameSite: 'lax', path: '/' });
  res.json({ ok: true });
});

function productPayload(body) {
  const name = cleanText(body?.name, 160);
  const description = cleanText(body?.description, 5000);
  const price = cleanPrice(body?.price);
  const discount = Number(englishDigits(body?.discount_percent || 0));
  if (!name) throw Object.assign(new Error('نام محصول را وارد کنید.'), { status: 400 });
  if (price === null) throw Object.assign(new Error('قیمت پایه معتبر نیست.'), { status: 400 });
  if (!Number.isInteger(discount) || discount < 0 || discount > 90) throw Object.assign(new Error('تخفیف باید عددی بین صفر تا ۹۰ باشد.'), { status: 400 });
  return {
    name, description, category: cleanText(body?.category, 100), price,
    discount_percent: discount,
    image_url: /^https:\/\//.test(body?.image_url || '') ? body.image_url : '',
    media: cleanMedia(body?.media), options: cleanOptions(body?.options),
    specifications: cleanSpecifications(body?.specifications), updated_at: new Date().toISOString()
  };
}
app.post('/api/admin/products', requireAdmin, asyncRoute(async (req, res) => {
  const payload = productPayload(req.body);
  const data = await db(supabase.from('products').insert(payload).select('*').single(), 'products:create');
  res.status(201).json({ ok: true, product: publicProduct(data) });
}));
app.put('/api/admin/products/:id', requireAdmin, asyncRoute(async (req, res) => {
  if (!/^[0-9a-f-]{36}$/i.test(req.params.id)) return res.status(400).json({ error: 'شناسه محصول معتبر نیست.' });
  const payload = productPayload(req.body);
  const data = await db(supabase.from('products').update(payload).eq('id', req.params.id).select('*').single(), 'products:update');
  res.json({ ok: true, product: publicProduct(data) });
}));
app.delete('/api/admin/products/:id', requireAdmin, asyncRoute(async (req, res) => {
  if (!/^[0-9a-f-]{36}$/i.test(req.params.id)) return res.status(400).json({ error: 'شناسه محصول معتبر نیست.' });
  await db(supabase.from('comments').delete().eq('product_id', req.params.id), 'comments:delete-product');
  await db(supabase.from('products').delete().eq('id', req.params.id), 'products:delete');
  res.json({ ok: true });
}));

const allowedTypes = new Map([
  ['image/jpeg', '.jpg'], ['image/png', '.png'], ['image/webp', '.webp'], ['image/gif', '.gif'],
  ['video/mp4', '.mp4'], ['video/webm', '.webm'], ['video/quicktime', '.mov']
]);
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 50 * 1024 * 1024, files: 1 }, fileFilter: (_req, file, cb) => {
  if (!allowedTypes.has(file.mimetype)) return cb(Object.assign(new Error('فقط تصویرهای JPG، PNG، WEBP، GIF و ویدئوهای MP4، WEBM یا MOV مجاز هستند.'), { status: 400 }));
  cb(null, true);
} });
app.post('/api/admin/upload', requireAdmin, upload.single('file'), asyncRoute(async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'فایلی انتخاب نشده است.' });
  const ext = allowedTypes.get(req.file.mimetype);
  const filePath = `${new Date().toISOString().slice(0, 10)}/${crypto.randomUUID()}${ext}`;
  const { error } = await supabase.storage.from(BUCKET).upload(filePath, req.file.buffer, { contentType: req.file.mimetype, cacheControl: '31536000', upsert: false });
  if (error) {
    console.error('[storage:upload]', error.message);
    return res.status(502).json({ error: `بارگذاری فایل انجام نشد: ${error.message}` });
  }
  const { data } = supabase.storage.from(BUCKET).getPublicUrl(filePath);
  res.status(201).json({ ok: true, url: data.publicUrl, type: req.file.mimetype.startsWith('video/') ? 'video' : 'image', name: cleanText(req.file.originalname, 120) });
}));

app.put('/api/admin/settings', requireAdmin, asyncRoute(async (req, res) => {
  const body = req.body || {};
  const payload = {
    id: 1,
    store_name: cleanText(body.store_name, 100) || 'سامانهٔ جندی من',
    store_subtitle: cleanText(body.store_subtitle, 180),
    promo_text: cleanText(body.promo_text, 240),
    global_discount_percent: Math.min(90, Math.max(0, Math.round(Number(englishDigits(body.global_discount_percent)) || 0))),
    ad_active: body.ad_active === true,
    ad_title: cleanText(body.ad_title, 120),
    ad_text: cleanText(body.ad_text, 300),
    ad_image_url: /^https:\/\//.test(body.ad_image_url || '') ? body.ad_image_url : '',
    ad_link: /^https:\/\//.test(body.ad_link || '') ? body.ad_link : '',
    contact_phone: cleanText(body.contact_phone, 30),
    updated_at: new Date().toISOString()
  };
  const data = await db(supabase.from('site_settings').upsert(payload).select('*').single(), 'settings:update');
  res.json({ ok: true, settings: data });
}));

app.post('/api/comments', commentLimiter, asyncRoute(async (req, res) => {
  const productId = cleanText(req.body?.product_id, 36);
  const name = cleanText(req.body?.name, 80);
  const body = cleanText(req.body?.body, 1200);
  const rating = Number(englishDigits(req.body?.rating || 5));
  if (!/^[0-9a-f-]{36}$/i.test(productId) || !name || body.length < 4 || !Number.isInteger(rating) || rating < 1 || rating > 5) {
    return res.status(400).json({ error: 'نام، متن نظر (حداقل ۴ حرف) و امتیاز معتبر وارد کنید.' });
  }
  const product = await db(supabase.from('products').select('id').eq('id', productId).maybeSingle(), 'comments:product-check');
  if (!product) return res.status(404).json({ error: 'محصول پیدا نشد.' });
  const data = await db(supabase.from('comments').insert({ product_id: productId, name, body, rating, status: 'pending' }).select('id').single(), 'comments:create');
  res.status(201).json({ ok: true, comment_id: data.id, message: 'نظر ثبت شد و پس از تأیید مدیر نمایش داده می‌شود.' });
}));
app.get('/api/admin/comments', requireAdmin, asyncRoute(async (_req, res) => {
  const data = await db(supabase.from('comments').select('*,products(name)').order('created_at', { ascending: false }).limit(300), 'comments:admin-list');
  res.json({ comments: data || [] });
}));
app.patch('/api/admin/comments/:id', requireAdmin, asyncRoute(async (req, res) => {
  if (!['approved', 'pending', 'rejected'].includes(req.body?.status)) return res.status(400).json({ error: 'وضعیت نظر معتبر نیست.' });
  const data = await db(supabase.from('comments').update({ status: req.body.status }).eq('id', req.params.id).select('id,status').single(), 'comments:moderate');
  res.json({ ok: true, comment: data });
}));
app.delete('/api/admin/comments/:id', requireAdmin, asyncRoute(async (req, res) => {
  await db(supabase.from('comments').delete().eq('id', req.params.id), 'comments:delete');
  res.json({ ok: true });
}));

app.post('/api/orders', orderLimiter, asyncRoute(async (req, res) => {
  const customerName = cleanText(req.body?.customer_name, 100);
  const phone = englishDigits(cleanText(req.body?.phone, 30)).replace(/[\\s()-]/g, '');
  const address = cleanText(req.body?.address, 800);
  const note = cleanText(req.body?.note, 500);
  const items = Array.isArray(req.body?.items) ? req.body.items.slice(0, 30) : [];
  if (!customerName || !/^\\+?\\d{7,15}$/.test(phone) || !address || !items.length) return res.status(400).json({ error: 'نام، شماره تماس معتبر (۷ تا ۱۵ رقم)، نشانی و اقلام سبد خرید را کامل کنید.' });
  const ids = [...new Set(items.map(item => cleanText(item.product_id, 36)).filter(id => /^[0-9a-f-]{36}$/i.test(id)))];
  const products = await db(supabase.from('products').select('id,name,options,discount_percent').in('id', ids), 'orders:validate-products');
  const settings = await db(supabase.from('site_settings').select('global_discount_percent').eq('id', 1).maybeSingle(), 'orders:settings');
  const globalDiscount = Number(settings?.global_discount_percent || 0);
  const byId = new Map((products || []).map(p => [p.id, p]));
  let safeItems = [];
  let total = 0;
  for (const item of items) {
    const product = byId.get(item.product_id);
    const optionIndex = Number(item.option_index);
    const option = product?.options?.[optionIndex];
    const quantity = Math.min(20, Math.max(1, Math.round(Number(englishDigits(item.quantity)) || 1)));
    if (!product || !option || !option.label || !Number.isFinite(Number(option.price)) || Number(option.price) <= 0) return res.status(400).json({ error: 'یکی از گزینه‌های سبد خرید دیگر معتبر نیست. سبد را تازه‌سازی کنید.' });
    const effectiveDiscount = Number(product.discount_percent || 0) > 0 ? Number(product.discount_percent) : globalDiscount;
    const finalPrice = Math.round(Number(option.price) * (1 - effectiveDiscount / 100) * 100) / 100;
    safeItems.push({ product_id: product.id, product_name: product.name, option_label: option.label, unit_price: finalPrice, quantity });
    total += finalPrice * quantity;
  }
  const data = await db(supabase.from('orders').insert({ customer_name: customerName, phone, address, note, items: safeItems, total: Math.round(total * 100) / 100, status: 'new' }).select('id').single(), 'orders:create');
  res.status(201).json({ ok: true, order_id: data.id, total: Math.round(total * 100) / 100, message: 'سفارش با موفقیت ثبت شد.' });
}));
app.get('/api/admin/orders', requireAdmin, asyncRoute(async (_req, res) => {
  const data = await db(supabase.from('orders').select('*').order('created_at', { ascending: false }).limit(300), 'orders:list');
  res.json({ orders: data || [] });
}));
app.patch('/api/admin/orders/:id', requireAdmin, asyncRoute(async (req, res) => {
  const status = cleanText(req.body?.status, 20);
  if (!['new', 'confirmed', 'sent', 'completed', 'cancelled'].includes(status)) return res.status(400).json({ error: 'وضعیت سفارش معتبر نیست.' });
  const data = await db(supabase.from('orders').update({ status }).eq('id', req.params.id).select('id,status').single(), 'orders:update');
  res.json({ ok: true, order: data });
}));

app.use((req, res, next) => {
  if (req.path.startsWith('/api/')) return res.status(404).json({ error: 'مسیر درخواستی پیدا نشد.' });
  res.sendFile(path.join(__dirname, 'public', 'index.html'), err => { if (err) next(err); });
});
app.use((err, _req, res, _next) => {
  if (err instanceof multer.MulterError) return res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'حجم هر فایل حداکثر ۵۰ مگابایت است.' : 'فایل انتخاب‌شده قابل قبول نیست.' });
  const status = Number(err.status) || 500;
  if (status >= 500) console.error('[request:error]', err.message);
  res.status(status).json({ error: status >= 500 ? 'خطای داخلی سرور رخ داد. تنظیمات پایگاه‌داده و گزارش‌های Render را بررسی کنید.' : err.message });
});

app.listen(PORT, () => console.log(`Jandi Man store is listening on port ${PORT}`));
