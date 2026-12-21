-- Run the whole file once in Supabase Dashboard > SQL Editor > New query.
-- The app talks to Supabase only from its server using a secret/service_role key.

create extension if not exists pgcrypto;

create table if not exists public.products (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  description text not null default '',
  category text not null default '',
  price numeric(14,2) not null default 0 check (price >= 0),
  discount_percent integer not null default 0 check (discount_percent between 0 and 90),
  image_url text not null default '',
  media jsonb not null default '[]'::jsonb,
  options jsonb not null default '[{"label":"","price":null},{"label":"","price":null},{"label":"","price":null}]'::jsonb,
  specifications jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.site_settings (
  id integer primary key check (id = 1),
  store_name text not null default 'سامانهٔ جندی من',
  store_subtitle text not null default '',
  promo_text text not null default '',
  global_discount_percent integer not null default 0 check (global_discount_percent between 0 and 90),
  ad_active boolean not null default false,
  ad_title text not null default '',
  ad_text text not null default '',
  ad_image_url text not null default '',
  ad_link text not null default '',
  contact_phone text not null default '',
  updated_at timestamptz not null default now()
);

create table if not exists public.comments (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products(id) on delete cascade,
  name text not null,
  body text not null,
  rating integer not null default 5 check (rating between 1 and 5),
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  created_at timestamptz not null default now()
);

create table if not exists public.orders (
  id uuid primary key default gen_random_uuid(),
  customer_name text not null,
  phone text not null,
  address text not null,
  note text not null default '',
  items jsonb not null default '[]'::jsonb,
  total numeric(14,2) not null default 0 check (total >= 0),
  status text not null default 'new' check (status in ('new','confirmed','sent','completed','cancelled')),
  created_at timestamptz not null default now()
);

create index if not exists products_created_at_idx on public.products (created_at desc);
create index if not exists comments_product_status_idx on public.comments (product_id, status, created_at desc);
create index if not exists orders_created_at_idx on public.orders (created_at desc);

alter table public.site_settings add column if not exists global_discount_percent integer not null default 0 check (global_discount_percent between 0 and 90);

insert into public.site_settings (id) values (1) on conflict (id) do nothing;

alter table public.products enable row level security;
alter table public.site_settings enable row level security;
alter table public.comments enable row level security;
alter table public.orders enable row level security;

-- Only the trusted backend (service role key) can read/write the tables.
revoke all on public.products, public.site_settings, public.comments, public.orders from anon, authenticated;
grant all on public.products, public.site_settings, public.comments, public.orders to service_role;
grant usage on schema public to service_role;

-- Create a public-read bucket for images/videos. Uploads and edits are performed by the backend secret key.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'store-media',
  'store-media',
  true,
  52428800,
  array['image/jpeg','image/png','image/webp','image/gif','video/mp4','video/webm','video/quicktime']
)
on conflict (id) do update set public = true, file_size_limit = 52428800,
  allowed_mime_types = excluded.allowed_mime_types;

-- Public can view media URLs; all writes still require the server-side secret key.
drop policy if exists "Public can view store media" on storage.objects;
create policy "Public can view store media"
on storage.objects for select
to public
using (bucket_id = 'store-media');
