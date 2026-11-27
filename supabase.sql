-- ============================================================
-- قاعدة البيانات: شغّل الملف ده مرة واحدة في Supabase > SQL Editor
-- ============================================================
create extension if not exists pgcrypto;

-- جدول الغرف: كل غرفة ليها كود سري (بنخزّنه مشفّر، مش زي ما هو)
create table if not exists rooms (
  id uuid primary key default gen_random_uuid(),
  code_hash text not null unique
);

-- جدول الرسايل: نص أو صورة
create table if not exists messages (
  id bigint generated always as identity primary key,
  room_id uuid not null references rooms(id) on delete cascade,
  sender text not null,
  client_id text not null,
  kind text not null check (kind in ('text','image')),
  body text not null,
  created_at timestamptz not null default now()
);
create index if not exists messages_room_idx on messages (room_id, id);

-- نقفل الجدولين تمامًا: محدش يقدر يقراهم مباشرة من المتصفح
alter table rooms enable row level security;
alter table messages enable row level security;

-- دالة داخلية: بتدور على الغرفة بالكود
create or replace function room_for(p_code text) returns uuid
language sql security definer set search_path = public, extensions as $$
  select id from rooms where code_hash = encode(digest(p_code, 'sha256'), 'hex')
$$;
revoke all on function room_for(text) from public, anon, authenticated;

-- هات الرسايل (بعد رقم معيّن) - لازم الكود يكون صح
create or replace function get_messages(p_code text, p_after bigint default 0)
returns table (id bigint, sender text, client_id text, kind text, body text, created_at timestamptz)
language plpgsql security definer set search_path = public, extensions as $$
declare r uuid := room_for(p_code);
begin
  if r is null then raise exception 'bad_code'; end if;
  return query
    select m.id, m.sender, m.client_id, m.kind, m.body, m.created_at
    from (select * from messages where room_id = r and messages.id > p_after
          order by messages.id desc limit 100) m
    order by m.id;
end $$;

-- ابعت رسالة
create or replace function send_message(p_code text, p_sender text, p_client text, p_kind text, p_body text)
returns table (id bigint, sender text, client_id text, kind text, body text, created_at timestamptz)
language plpgsql security definer set search_path = public, extensions as $$
declare r uuid := room_for(p_code);
begin
  if r is null then raise exception 'bad_code'; end if;
  if length(p_body) > 600000 then raise exception 'too_big'; end if;
  return query
    insert into messages (room_id, sender, client_id, kind, body)
    values (r, left(p_sender, 30), left(p_client, 60), p_kind, p_body)
    returning messages.id, messages.sender, messages.client_id, messages.kind, messages.body, messages.created_at;
end $$;

-- تأكد إن الكود صح (بيستخدمه شاشة الدخول)
create or replace function check_code(p_code text) returns boolean
language sql security definer set search_path = public, extensions as $$
  select room_for(p_code) is not null
$$;

grant execute on function get_messages(text, bigint), send_message(text,text,text,text,text), check_code(text) to anon;

-- أنشئ الغرفة بالكود بتاعك (غيّر الكود قبل التشغيل!)
-- insert into rooms (code_hash) values (encode(digest('الكود-هنا', 'sha256'), 'hex'));

-- ===== المرحلة التانية والتالتة =====
-- ملحوظة: p_code في الدوال دي هو "تذكرة الدخول" (auth) المشتقة من الكود في المتصفح، مش الكود نفسه.
-- وcode_hash = sha256(hex(auth)). شوف README: "تغيير الكود السري".
-- جدول settings فيه صف 'ice' (إعدادات STUN/TURN كـ json) والدالة get_ice(p_code) بترجّعه لو التذكرة صح.
