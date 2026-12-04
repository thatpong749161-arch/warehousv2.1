-- ระบบเบิก/คืนเครื่อง v2 — คำขอเบิก (รุ่น + จำนวน) · สต็อกนับจำนวน · สแกน IMEI ตอนจ่าย
-- วิธีใช้: Supabase Dashboard → SQL Editor → วางทั้งไฟล์ → Run
-- (รันซ้ำได้อย่างปลอดภัย ไม่ลบข้อมูลเดิม · ใช้อัปเกรดจากเวอร์ชันแรกได้เลย)
--
-- สิทธิ์ผู้ใช้
--   requester (ผู้เบิก)     : ส่งคำขอโดยเลือกรุ่น + จำนวน, ดู/ยกเลิกคำขอของตัวเอง
--   issuer    (ผู้จ่ายเบิก) : จัดการรุ่น/สต็อก, จ่ายตามคำขอ (สแกน IMEI), รับคืน, ดูทุกอย่าง

-- ───────── ตารางเดิม ─────────
create table if not exists public.documents (
  doc_no      text primary key,
  type        text not null check (type in ('ISSUE','RETURN')),
  person      text not null,
  dept        text not null default '',
  purpose     text not null default '',
  note        text not null default '',
  by_name     text not null default '',
  created_by  uuid default auth.uid(),
  created_at  timestamptz not null default now()
);

create table if not exists public.document_items (
  id      bigint generated always as identity primary key,
  doc_no  text not null references public.documents(doc_no) on delete cascade,
  imei    text not null,
  model   text not null default ''
);
create index if not exists document_items_doc_idx  on public.document_items(doc_no);
create index if not exists document_items_imei_idx on public.document_items(imei);

-- 1 แถว = การจ่ายเครื่อง 1 เครื่อง; returned_at เป็น null = ยังค้างอยู่กับผู้เบิก
create table if not exists public.loans (
  id          bigint generated always as identity primary key,
  imei        text not null,
  model       text not null default '',
  person      text not null,
  dept        text not null default '',
  purpose     text not null default '',
  issue_doc   text not null references public.documents(doc_no),
  issued_at   timestamptz not null default now(),
  issued_by   text not null default '',
  return_doc  text references public.documents(doc_no),
  returned_at timestamptz,
  returned_by text
);
create unique index if not exists loans_one_open_per_imei on public.loans(imei) where returned_at is null;
create index if not exists loans_imei_idx   on public.loans(imei);
create index if not exists loans_person_idx on public.loans(person);

create table if not exists public.doc_counters (
  prefix text not null,
  day    text not null,
  n      int  not null default 0,
  primary key (prefix, day)
);

-- ───────── ตารางใหม่ (v2) ─────────
create table if not exists public.profiles (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  email      text not null default '',
  role       text not null default 'requester' check (role in ('requester','issuer')),
  created_at timestamptz not null default now()
);

-- รุ่นเครื่อง + สต็อก (นับจำนวน ไม่อิง IMEI)
create table if not exists public.models (
  id         bigint generated always as identity primary key,
  name       text not null unique,
  stock      int  not null default 0,
  active     boolean not null default true,
  created_at timestamptz not null default now()
);

-- ความเคลื่อนไหวสต็อก: INIT ยอดเริ่มต้น / IN รับเข้า / OUT ตัดออก / SET ตรวจนับ / ISSUE จ่าย / RETURN รับคืน
create table if not exists public.stock_moves (
  id         bigint generated always as identity primary key,
  model_id   bigint not null references public.models(id),
  delta      int  not null,
  balance    int  not null,
  reason     text not null,
  ref        text not null default '',
  note       text not null default '',
  by_name    text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists stock_moves_model_idx on public.stock_moves(model_id, created_at desc);

-- คำขอเบิก (ผู้เบิกเลือกรุ่น + จำนวน)
create table if not exists public.requests (
  req_no       text primary key,
  status       text not null default 'PENDING' check (status in ('PENDING','ISSUED','CANCELLED')),
  person       text not null,
  dept         text not null default '',
  purpose      text not null default '',
  note         text not null default '',
  by_name      text not null default '',
  created_by   uuid default auth.uid(),
  created_at   timestamptz not null default now(),
  issue_doc    text references public.documents(doc_no),
  issued_at    timestamptz,
  issued_by    text,
  cancelled_at timestamptz,
  cancelled_by text
);
create index if not exists requests_status_idx on public.requests(status, created_at desc);
create index if not exists requests_owner_idx  on public.requests(created_by);

create table if not exists public.request_items (
  id       bigint generated always as identity primary key,
  req_no   text not null references public.requests(req_no) on delete cascade,
  model_id bigint not null references public.models(id),
  model    text not null,
  qty      int  not null check (qty > 0),
  issued   int  not null default 0
);
create index if not exists request_items_req_idx on public.request_items(req_no);

alter table public.loans     add column if not exists model_id bigint references public.models(id);
-- v3.0 หมวดของใช้ (เก้าอี้ บูธ ...) — นับเป็นจำนวน ไม่มี IMEI · returnable = ต้องคืน / false = ใช้แล้วหมดไป
alter table public.models    add column if not exists kind       text    not null default 'device';
alter table public.models    add column if not exists unit       text    not null default 'เครื่อง';
alter table public.models    add column if not exists returnable boolean not null default true;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'models_kind_chk') then
    alter table public.models add constraint models_kind_chk check (kind in ('device','item'));
  end if;
end $$;
alter table public.document_items add column if not exists qty int not null default 1;
create table if not exists public.item_loans (
  id          bigint generated always as identity primary key,
  model_id    bigint not null references public.models(id),
  model       text not null,
  unit        text not null default '',
  person      text not null,
  dept        text not null default '',
  purpose     text not null default '',
  req_no      text,
  issue_doc   text not null references public.documents(doc_no),
  qty         int  not null check (qty > 0),
  returned    int  not null default 0,
  lost        int  not null default 0,
  last_note   text not null default '',
  issued_at   timestamptz not null default now(),
  issued_by   text not null default '',
  closed_at   timestamptz
);
create index if not exists item_loans_open_idx on public.item_loans(person) where closed_at is null;
-- v4.6 IMEI / ซีเรียลของ “ของใช้” (ไม่บังคับ) — ของใช้ยังนับเป็นจำนวน แต่บันทึกเลขไว้ตามตัวได้
alter table public.document_items add column if not exists serials text[] not null default '{}';
alter table public.item_loans     add column if not exists serials text[] not null default '{}';
create table if not exists public.item_serials (
  id         bigint generated always as identity primary key,
  model_id   bigint not null references public.models(id) on delete cascade,
  serial     text not null unique,
  status     text not null default 'IN_STOCK' check (status in ('IN_STOCK','OUT')),
  issue_doc  text,
  person     text not null default '',
  loan_id    bigint,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists item_serials_model_idx on public.item_serials(model_id, status);
alter table public.loans     add column if not exists req_no   text;
alter table public.documents add column if not exists req_no   text not null default '';
-- รับคืนไม่ครบ: เก็บรายการเครื่องที่ยังไม่คืน + เหตุผล ไว้ในใบรับคืน และเหตุผลล่าสุดไว้ที่เครื่อง
alter table public.documents add column if not exists missing        jsonb not null default '[]';
alter table public.documents add column if not exists missing_reason text  not null default '';
alter table public.loans     add column if not exists last_note      text  not null default '';
-- ปิดรายการแบบไหน: RETURN = คืนเข้าคลัง (สต็อก +1), SOLD = ขายแล้ว (ไม่คืนสต็อก — ตัดไปตั้งแต่ตอนจ่าย)
alter table public.loans     add column if not exists closed_reason  text  not null default '';
alter table public.documents add column if not exists sold           jsonb not null default '[]';
create index if not exists loans_req_idx on public.loans(req_no);

-- ข้อมูลผู้ใช้ (v2.3): เข้าระบบด้วย ID ได้ ไม่ต้องใช้อีเมลจริง
alter table public.profiles add column if not exists username text not null default '';
alter table public.profiles add column if not exists name     text not null default '';
alter table public.profiles add column if not exists dept     text not null default '';
-- v5.0 สิทธิ์แยกรายคน (ติ๊กได้หลายอย่าง)
alter table public.profiles add column if not exists can_request boolean not null default false;  -- ขอเบิก
alter table public.profiles add column if not exists can_issue   boolean not null default false;  -- จ่าย/คืน/สต็อก/บิล
alter table public.profiles add column if not exists can_act     boolean not null default false;  -- บันทึก Activate
alter table public.profiles add column if not exists can_actview boolean not null default false;  -- ดู Activate ทั้งหมด (อย่างเดียว)
alter table public.profiles add column if not exists can_billview boolean not null default false; -- ดูบิลผิด (อย่างเดียว) — v5.4
alter table public.profiles add column if not exists is_admin    boolean not null default false;  -- จัดการผู้ใช้/ตั้งค่า
create unique index if not exists profiles_username_uq on public.profiles(lower(username)) where username <> '';

create table if not exists public.app_settings (key text primary key, value jsonb not null);
-- ───────── ผู้ใช้ / สิทธิ์ ─────────
-- อัปเกรดจากเวอร์ชันแรก: ผู้ใช้ที่มีอยู่แล้วทั้งหมด = ผู้จ่ายเบิก (เจ้าหน้าที่คลังเดิม)
insert into public.profiles(user_id, email, role)
select id, coalesce(email, ''), 'issuer' from auth.users
on conflict (user_id) do nothing;

-- v5.0 ย้ายสิทธิ์จากบทบาทเดิม (ทำครั้งเดียว): ผู้จ่ายเบิก = ทุกสิทธิ์ · ผู้เบิก = เบิก (+ Activate ถ้าเดิมเปิดให้) · ผู้ดู Activate = ดูอย่างเดียว
do $$
begin
  if not exists (select 1 from public.app_settings where key = 'perms_v5') then
    update public.profiles set can_request = true, can_issue = true, can_act = true, is_admin = true where role = 'issuer';
    update public.profiles set can_request = true,
      can_act = coalesce((select value #>> '{}' from public.app_settings where key = 'act_access'), 'all') <> 'issuer' where role = 'requester';
    update public.profiles set can_actview = true where role = 'viewer';
    update public.app_settings set value = '"all"' where key = 'act_access' and value #>> '{}' = 'issuer';
    insert into public.app_settings(key, value) values ('perms_v5', 'true');
  end if;
end $$;

-- v5.1 Activate ผูกกับสิทธิ์จ่าย (ทำทุกครั้ง ปลอดภัย) · ทุกคนที่มีสิทธิ์จ่ายเห็น Activate ของทุกคน
update public.profiles set can_act = can_issue where can_act is distinct from can_issue;
update public.app_settings set value = '"all"' where key = 'act_access' and value #>> '{}' <> 'all';

-- ผู้ใช้ใหม่ = ผู้เบิก (ยกเว้นคนแรกของระบบที่ยังไม่มีผู้จ่ายเบิกเลย → เป็นผู้จ่ายเบิก)
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  -- สิทธิ์ไม่รับจาก metadata (กันคนสมัครเองแล้วตั้งตัวเป็นผู้จ่ายเบิก)
  insert into profiles(user_id, email, role, username, name, dept, can_request, can_issue, can_act, is_admin)
  values (new.id, coalesce(new.email, ''),
          case when exists (select 1 from profiles where role = 'issuer' or is_admin) then 'requester' else 'issuer' end,
          lower(coalesce(trim(new.raw_user_meta_data->>'username'), '')),
          coalesce(trim(new.raw_user_meta_data->>'name'), ''),
          coalesce(trim(new.raw_user_meta_data->>'dept'), ''),
          true,
          not exists (select 1 from profiles where role = 'issuer' or is_admin),
          not exists (select 1 from profiles where role = 'issuer' or is_admin),
          not exists (select 1 from profiles where role = 'issuer' or is_admin))
  on conflict (user_id) do nothing;
  return new;
end $$;
drop trigger if exists on_auth_user_created_profile on auth.users;
create trigger on_auth_user_created_profile after insert on auth.users
  for each row execute function public.handle_new_user();

-- “ผู้จ่ายเบิก” = มีสิทธิ์จ่าย (ชื่อฟังก์ชันเดิม ใช้ทั้งระบบ)
create or replace function public.is_issuer()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select can_issue from profiles where user_id = auth.uid()), false)
$$;
create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select is_admin from profiles where user_id = auth.uid()), false)
$$;
create or replace function public.can_request()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select can_request from profiles where user_id = auth.uid()), false)
$$;
-- v5.1 บันทึก Activate = เฉพาะคนที่มีสิทธิ์ “จ่าย” (ไม่มีตัวเลือกแยกแล้ว)
create or replace function public.can_act()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select can_issue from profiles where user_id = auth.uid()), false)
$$;
create or replace function public.can_billview()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select can_billview or can_issue from profiles where user_id = auth.uid()), false)
$$;
create or replace function public.can_actview()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select can_actview from profiles where user_id = auth.uid()), false)
$$;
-- แก้/ลบ Activate ของคนอื่นได้: ผู้ดูแล หรือ คนที่มีทั้งสิทธิ์ Activate + จ่าย
create or replace function public.act_editor()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select is_admin or can_issue from profiles where user_id = auth.uid()), false)
$$;

-- แก้ชื่อ/แผนกของตัวเอง
create or replace function public.profile_update(p_name text, p_dept text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'ต้องเข้าสู่ระบบก่อน'; end if;
  update profiles set name = coalesce(trim(p_name), ''), dept = coalesce(trim(p_dept), '') where user_id = auth.uid();
end $$;

-- v3.1 บัญชี “ผู้ดู Activate” (viewer): เห็นเฉพาะเมนู Activate ดูอย่างเดียว
alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check check (role in ('requester','issuer','viewer'));
-- “ดูอย่างเดียว” สำหรับ Activate = ไม่มีสิทธิ์บันทึก Activate
create or replace function public.is_viewer()
returns boolean language sql stable security definer set search_path = public as $$
  select not can_act()
$$;
revoke all on function public.is_viewer() from public, anon;
grant execute on function public.is_viewer() to authenticated;

create or replace function public.set_role(p_user uuid, p_role text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'เฉพาะผู้ดูแลระบบ'; end if;
  if p_user = auth.uid() then raise exception 'เปลี่ยนสิทธิ์ของตัวเองไม่ได้'; end if;
  if p_role not in ('requester','issuer','viewer') then raise exception 'สิทธิ์ไม่ถูกต้อง'; end if;
  update profiles set role = p_role where user_id = p_user;
end $$;
-- ตั้งสิทธิ์รายคน (ผู้ดูแลระบบ) — เอาสิทธิ์ผู้ดูแลของตัวเองออกไม่ได้
drop function if exists public.set_perms(uuid,boolean,boolean,boolean,boolean,boolean);
drop function if exists public.set_perms(uuid,boolean,boolean,boolean,boolean,boolean,boolean);
alter table public.profiles add column if not exists can_debt boolean not null default false;
create or replace function public.set_perms(p_user uuid, p_request boolean, p_issue boolean, p_act boolean, p_actview boolean, p_admin boolean, p_billview boolean default null, p_debt boolean default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'เฉพาะผู้ดูแลระบบ'; end if;
  if p_user = auth.uid() and not coalesce(p_admin, false) then raise exception 'เอาสิทธิ์ผู้ดูแลระบบของตัวเองออกไม่ได้'; end if;
  update profiles set can_request = coalesce(p_request, false), can_issue = coalesce(p_issue, false), can_act = coalesce(p_issue, false),
    can_actview = coalesce(p_actview, false), is_admin = coalesce(p_admin, false), can_billview = coalesce(p_billview, can_billview), can_debt = coalesce(p_debt, can_debt),
    role = case when coalesce(p_issue, false) or coalesce(p_admin, false) then 'issuer' when coalesce(p_request, false) then 'requester' else 'viewer' end
  where user_id = p_user;
  if not found then raise exception 'ไม่พบผู้ใช้'; end if;
end $$;

-- ───────── เลขที่เอกสาร (เวลาไทย) — REQ-/ISS-/RET-YYMMDD-001 ─────────
create or replace function public.next_doc_no(p_prefix text)
returns text language plpgsql security definer set search_path = public as $$
declare d text := to_char(now() at time zone 'Asia/Bangkok', 'YYMMDD'); k int;
begin
  insert into doc_counters(prefix, day, n) values (p_prefix, d, 1)
  on conflict (prefix, day) do update set n = doc_counters.n + 1
  returning n into k;
  return p_prefix || '-' || d || '-' || lpad(k::text, 3, '0');
end $$;

-- ───────── บัญชีผู้ใช้แบบ ID + รหัสผ่าน (สร้างผ่านฟังก์ชันนี้ ไม่ผ่านระบบสมัครของ Supabase) ─────────
-- ข้อดี: ไม่ติดการตรวจอีเมล/นโยบายรหัสผ่านของ Supabase · ไม่ต้องเปิด "Allow new users to sign up" / ปิด "Confirm email"
create extension if not exists pgcrypto with schema extensions;

insert into public.app_settings(key, value) values ('allow_signup', 'true') on conflict (key) do nothing;

-- ค่าที่หน้าเข้าสู่ระบบต้องรู้ (เรียกได้โดยไม่ต้องล็อกอิน)
create or replace function public.app_config()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('allow_signup', coalesce((select value from app_settings where key = 'allow_signup'), 'true'::jsonb),
                            'act_access', coalesce((select value #>> '{}' from app_settings where key = 'act_access'), 'all'))
$$;

create or replace function public.set_allow_signup(p_on boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'เฉพาะผู้ดูแลระบบ'; end if;
  insert into app_settings(key, value) values ('allow_signup', to_jsonb(coalesce(p_on, true)))
  on conflict (key) do update set value = excluded.value;
end $$;

-- สมัครเอง (ไม่ต้องล็อกอิน → ผู้เบิก) หรือผู้จ่ายเบิกเพิ่มให้ (เลือกสิทธิ์ได้)
drop function if exists public.app_signup(text,text,text,text,text);
create or replace function public.app_signup(
  p_username text, p_password text, p_name text, p_dept text default '', p_role text default 'requester', p_perms jsonb default null)
returns uuid language plpgsql security definer set search_path = public, extensions as $$
declare
  v_u text := lower(trim(coalesce(p_username, ''))); v_email text; v_id uuid := gen_random_uuid();
  v_issuer boolean := is_admin(); v_role text := coalesce(p_role, 'requester');
begin
  if v_u !~ '^[a-z0-9._-]{3,30}$' then raise exception 'ID ต้องเป็นตัวอังกฤษพิมพ์เล็ก/ตัวเลข/จุด/ขีด 3–30 ตัว'; end if;
  if length(coalesce(p_password, '')) < 6 then raise exception 'รหัสผ่านอย่างน้อย 6 ตัว'; end if;
  if coalesce(trim(p_name), '') = '' then raise exception 'กรุณาใส่ชื่อ-นามสกุล'; end if;
  if v_role not in ('requester','issuer','viewer') then raise exception 'สิทธิ์ไม่ถูกต้อง'; end if;
  if not v_issuer then
    if v_role <> 'requester' then raise exception 'ไม่มีสิทธิ์สร้างบัญชีประเภทนี้'; end if;
    if coalesce((select value from app_settings where key = 'allow_signup'), 'true'::jsonb) <> 'true'::jsonb then
      raise exception 'ระบบปิดการสมัครเองอยู่ — ขอบัญชีจากผู้ดูแลระบบ';
    end if;
  end if;
  v_email := v_u || '@loan.local';
  if exists (select 1 from auth.users where lower(email) = v_email)
     or exists (select 1 from profiles where lower(username) = v_u) then
    raise exception 'ID นี้มีคนใช้แล้ว — ลองชื่ออื่น';
  end if;

  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                          raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
                          confirmation_token, recovery_token, email_change_token_new, email_change,
                          email_change_token_current, phone_change, phone_change_token, reauthentication_token)
  values ('00000000-0000-0000-0000-000000000000', v_id, 'authenticated', 'authenticated', v_email,
          crypt(p_password, gen_salt('bf')), now(),
          '{"provider":"email","providers":["email"]}',
          jsonb_build_object('username', v_u, 'name', trim(p_name), 'dept', coalesce(trim(p_dept), '')),
          now(), now(), '', '', '', '', '', '', '', '');
  insert into auth.identities (id, provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
  values (gen_random_uuid(), v_id::text, v_id,
          jsonb_build_object('sub', v_id::text, 'email', v_email, 'email_verified', true),
          'email', now(), now(), now());
  -- profile ถูกสร้างโดย trigger on_auth_user_created_profile แล้ว
  if v_issuer then
    update profiles set role = v_role where user_id = v_id;
    if p_perms is not null then
      update profiles set can_request = coalesce((p_perms->>'request')::boolean, false), can_issue = coalesce((p_perms->>'issue')::boolean, false),
        can_act = coalesce((p_perms->>'issue')::boolean, false), can_actview = coalesce((p_perms->>'actview')::boolean, false),
        is_admin = coalesce((p_perms->>'admin')::boolean, false), can_billview = coalesce((p_perms->>'billview')::boolean, false), can_debt = coalesce((p_perms->>'debt')::boolean, false) where user_id = v_id;
    else
      update profiles set can_request = v_role <> 'viewer', can_issue = v_role = 'issuer', can_act = v_role = 'issuer', can_actview = v_role = 'viewer', is_admin = v_role = 'issuer' where user_id = v_id;
    end if;
  else
    update profiles set can_request = true, can_act = false where user_id = v_id;
  end if;
  return v_id;
end $$;

-- ผู้จ่ายเบิกตั้งรหัสผ่านใหม่ให้ผู้ใช้ (กรณีลืมรหัส)
create or replace function public.admin_set_password(p_user uuid, p_password text)
returns void language plpgsql security definer set search_path = public, extensions as $$
begin
  if not is_admin() then raise exception 'เฉพาะผู้ดูแลระบบ'; end if;
  if length(coalesce(p_password, '')) < 6 then raise exception 'รหัสผ่านอย่างน้อย 6 ตัว'; end if;
  update auth.users set encrypted_password = crypt(p_password, gen_salt('bf')), updated_at = now() where id = p_user;
  if not found then raise exception 'ไม่พบผู้ใช้'; end if;
end $$;

-- เปลี่ยนรหัสผ่านของตัวเอง
create or replace function public.my_set_password(p_password text)
returns void language plpgsql security definer set search_path = public, extensions as $$
begin
  if auth.uid() is null then raise exception 'ต้องเข้าสู่ระบบก่อน'; end if;
  if length(coalesce(p_password, '')) < 6 then raise exception 'รหัสผ่านอย่างน้อย 6 ตัว'; end if;
  update auth.users set encrypted_password = crypt(p_password, gen_salt('bf')), updated_at = now() where id = auth.uid();
end $$;

-- ───────── ประกาศ (เครื่องเข้าใหม่ / ข่าวสาร) — ผู้จ่ายเบิกเขียน ทุกคนเห็น ─────────
create table if not exists public.announcements (
  id         bigint generated always as identity primary key,
  title      text not null,
  body       text not null default '',
  kind       text not null default 'new' check (kind in ('new','info','urgent')),
  eta        date,               -- วันที่คาดว่าเครื่องจะเข้า (ไม่บังคับ)
  show_until date,               -- แสดงถึงวันที่ (ไม่ใส่ = แสดงไปเรื่อย ๆ)
  pinned     boolean not null default false,
  active     boolean not null default true,
  by_name    text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create or replace function public.ann_save(
  p_id bigint, p_title text, p_body text, p_kind text, p_eta date, p_show_until date,
  p_pinned boolean, p_active boolean, p_by text)
returns bigint language plpgsql security definer set search_path = public as $$
declare v_id bigint;
begin
  if not is_issuer() then raise exception 'เฉพาะผู้จ่ายเบิกเท่านั้น'; end if;
  if coalesce(trim(p_title), '') = '' then raise exception 'กรุณาใส่หัวข้อประกาศ'; end if;
  if coalesce(p_kind, 'new') not in ('new','info','urgent') then raise exception 'ประเภทประกาศไม่ถูกต้อง'; end if;
  if p_id is null then
    insert into announcements(title, body, kind, eta, show_until, pinned, active, by_name)
    values (trim(p_title), coalesce(trim(p_body), ''), coalesce(p_kind, 'new'), p_eta, p_show_until,
            coalesce(p_pinned, false), coalesce(p_active, true), coalesce(trim(p_by), ''))
    returning id into v_id;
  else
    update announcements set title = trim(p_title), body = coalesce(trim(p_body), ''), kind = coalesce(p_kind, 'new'),
      eta = p_eta, show_until = p_show_until, pinned = coalesce(p_pinned, false), active = coalesce(p_active, true),
      by_name = coalesce(trim(p_by), ''), updated_at = now()
    where id = p_id returning id into v_id;
    if v_id is null then raise exception 'ไม่พบประกาศนี้'; end if;
  end if;
  return v_id;
end $$;

-- v4.2 รูปในประกาศ — เก็บเป็นรูปย่อ (data URL, JPEG/PNG/WebP) ไม่เกิน ~1.5MB ต่อรูป · ลบประกาศแล้วรูปหายตาม
create table if not exists public.ann_images (
  id         bigint generated always as identity primary key,
  ann_id     bigint not null references public.announcements(id) on delete cascade,
  pos        int not null default 0,
  data       text not null check (data ~ '^data:image/(jpeg|png|webp);base64,' and length(data) <= 1500000),
  created_at timestamptz not null default now()
);
create index if not exists ann_images_ann_idx on public.ann_images(ann_id, pos, id);
create or replace function public.ann_img_add(p_ann bigint, p_data text)
returns bigint language plpgsql security definer set search_path = public as $$
declare v_id bigint; v_n int;
begin
  if not is_issuer() then raise exception 'เฉพาะผู้จ่ายเบิกเท่านั้น'; end if;
  if not exists (select 1 from announcements where id = p_ann) then raise exception 'ไม่พบประกาศนี้'; end if;
  select count(*) into v_n from ann_images where ann_id = p_ann;
  if v_n >= 6 then raise exception 'ใส่รูปได้สูงสุด 6 รูปต่อประกาศ'; end if;
  if coalesce(p_data, '') !~ '^data:image/(jpeg|png|webp);base64,' then raise exception 'ไฟล์รูปไม่ถูกต้อง'; end if;
  if length(p_data) > 1500000 then raise exception 'รูปใหญ่เกินไป'; end if;
  insert into ann_images(ann_id, pos, data) values (p_ann, v_n, p_data) returning id into v_id;
  return v_id;
end $$;
create or replace function public.ann_img_delete(p_id bigint)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not is_issuer() then raise exception 'เฉพาะผู้จ่ายเบิกเท่านั้น'; end if;
  delete from ann_images where id = p_id;
end $$;

create or replace function public.ann_delete(p_id bigint)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not is_issuer() then raise exception 'เฉพาะผู้จ่ายเบิกเท่านั้น'; end if;
  delete from announcements where id = p_id;
end $$;

-- ───────── สต็อกแบบ IMEI (v2.5) ─────────
-- 1 แถว = เครื่อง 1 IMEI · IN_STOCK อยู่ในคลัง / OUT ถูกเบิก / SOLD ขายแล้ว / REMOVED ตัดออก
-- models.stock = จำนวนในคลังทั้งหมด (ทั้งที่ลง IMEI แล้ว และของเดิมที่ยังไม่ลง)
-- จำนวนที่ยังไม่ลง IMEI = models.stock − จำนวน devices ที่ IN_STOCK ของรุ่นนั้น
create table if not exists public.devices (
  imei        text primary key,
  model_id    bigint not null references public.models(id),
  status      text not null default 'IN_STOCK' check (status in ('IN_STOCK','OUT','SOLD','REMOVED')),
  received_at timestamptz not null default now(),
  received_by text not null default '',
  note        text not null default '',
  updated_at  timestamptz not null default now()
);
create index if not exists devices_model_status_idx on public.devices(model_id, status);

-- จำนวนพร้อมเบิกต่อรุ่น (ทุกคนเรียกได้): คงเหลือ − ที่คำขออื่นจองไว้ (รอจ่าย)
create or replace function public.model_avail()
returns table(model_id bigint, stock int, reserved int, avail int, registered int)
language sql stable security definer set search_path = public as $$
  select m.id, m.stock, coalesce(r.q, 0)::int, greatest(m.stock - coalesce(r.q, 0), 0)::int, coalesce(d.n, 0)::int
  from models m
  left join (select ri.model_id, sum(ri.qty) as q from request_items ri join requests rq on rq.req_no = ri.req_no
             where rq.status = 'PENDING' group by ri.model_id) r on r.model_id = m.id
  left join (select dv.model_id, count(*) as n from devices dv where dv.status = 'IN_STOCK' group by dv.model_id) d on d.model_id = m.id
$$;

-- รับเข้าด้วยการยิง IMEI
-- p_mode: 'new' = รับเข้าใหม่ (สต็อกเพิ่ม) · 'register' = ลงทะเบียน IMEI ให้ของที่มีอยู่แล้ว (สต็อกไม่เปลี่ยน)
create or replace function public.stock_receive(p_model_id bigint, p_imeis text[], p_mode text, p_note text, p_by text)
returns int language plpgsql security definer set search_path = public as $$
declare m models%rowtype; v_list text[]; v_n int; v_reg int; v_bad text; v_bal int; v_by text := coalesce(trim(p_by), '');
begin
  if not is_issuer() then raise exception 'เฉพาะผู้จ่ายเบิกเท่านั้น'; end if;
  if p_mode not in ('new','register') then raise exception 'รูปแบบการรับเข้าไม่ถูกต้อง'; end if;
  select * into m from models where id = p_model_id for update;
  if not found then raise exception 'ไม่พบรุ่นนี้'; end if;
  if m.kind = 'item' then raise exception '% เป็นของใช้ — รับเข้าด้วยจำนวน ไม่ต้องยิง IMEI', m.name; end if;
  select coalesce(array_agg(distinct upper(trim(x))), '{}') into v_list from unnest(coalesce(p_imeis, '{}')) x where trim(x) <> '';
  v_n := cardinality(v_list);
  if v_n = 0 then raise exception 'ยังไม่ได้ยิง IMEI'; end if;
  select string_agg(x, ', ') into v_bad from unnest(v_list) x where x !~ '^[A-Z0-9-]{5,30}$';
  if v_bad is not null then raise exception 'IMEI ไม่ถูกต้อง: %', v_bad; end if;
  select string_agg(d.imei || ' (' || mm.name || ')', ', ') into v_bad
  from devices d join models mm on mm.id = d.model_id where d.imei = any(v_list) and d.status = 'IN_STOCK';
  if v_bad is not null then raise exception 'มีในสต็อกอยู่แล้ว: %', v_bad; end if;
  select string_agg(imei || ' (' || person || ')', ', ') into v_bad from loans where imei = any(v_list) and returned_at is null;
  if v_bad is not null then raise exception 'ถูกเบิกอยู่ (ต้องรับคืนก่อน): %', v_bad; end if;

  select count(*) into v_reg from devices where model_id = p_model_id and status = 'IN_STOCK';
  if p_mode = 'register' and m.stock - v_reg < v_n then
    raise exception 'รุ่น % มีเครื่องที่ยังไม่ลง IMEI เหลือ % เครื่อง แต่ยิงมา % เครื่อง — ใช้ “รับเข้าใหม่” แทน', m.name, greatest(m.stock - v_reg, 0), v_n;
  end if;

  insert into devices(imei, model_id, status, received_by, note)
  select x, p_model_id, 'IN_STOCK', v_by, coalesce(trim(p_note), '') from unnest(v_list) x
  on conflict (imei) do update set model_id = excluded.model_id, status = 'IN_STOCK', received_at = now(),
    received_by = excluded.received_by, note = excluded.note, updated_at = now();

  if p_mode = 'new' then
    update models set stock = stock + v_n where id = p_model_id returning stock into v_bal;
    insert into stock_moves(model_id, delta, balance, reason, note, by_name)
    values (p_model_id, v_n, v_bal, 'IN', trim(coalesce(p_note, '') || ' (ยิง IMEI ' || v_n || ' เครื่อง)'), v_by);
  else
    v_bal := m.stock;
    insert into stock_moves(model_id, delta, balance, reason, note, by_name)
    values (p_model_id, 0, v_bal, 'REG', 'ลงทะเบียน IMEI ' || v_n || ' เครื่อง', v_by);
  end if;
  return v_bal;
end $$;

-- ตัดเครื่องออกจากสต็อกด้วย IMEI (เสีย/สูญหาย/ย้ายคลัง)
create or replace function public.stock_remove(p_imeis text[], p_note text, p_by text)
returns int language plpgsql security definer set search_path = public as $$
declare v_list text[]; v_bad text; rec record; v_bal int; v_n int := 0; v_by text := coalesce(trim(p_by), '');
begin
  if not is_issuer() then raise exception 'เฉพาะผู้จ่ายเบิกเท่านั้น'; end if;
  if coalesce(trim(p_note), '') = '' then raise exception 'กรุณาระบุเหตุผลที่ตัดออก'; end if;
  select coalesce(array_agg(distinct upper(trim(x))), '{}') into v_list from unnest(coalesce(p_imeis, '{}')) x where trim(x) <> '';
  if cardinality(v_list) = 0 then raise exception 'ยังไม่ได้เลือก IMEI'; end if;
  select string_agg(x, ', ') into v_bad from unnest(v_list) x
  where not exists (select 1 from devices d where d.imei = x and d.status = 'IN_STOCK');
  if v_bad is not null then raise exception 'ไม่อยู่ในสต็อก: %', v_bad; end if;
  for rec in select model_id, count(*)::int c from devices where imei = any(v_list) group by model_id loop
    update models set stock = stock - rec.c where id = rec.model_id returning stock into v_bal;
    insert into stock_moves(model_id, delta, balance, reason, note, by_name)
    values (rec.model_id, -rec.c, v_bal, 'OUT', trim(p_note) || ' (IMEI ' || rec.c || ' เครื่อง)', v_by);
    v_n := v_n + rec.c;
  end loop;
  update devices set status = 'REMOVED', note = trim(p_note), updated_at = now() where imei = any(v_list);
  return v_n;
end $$;

-- แก้ IMEI ที่อยู่ในสต็อก (v2.9): เปลี่ยนเลข IMEI และ/หรือ ย้ายรุ่น — ย้ายรุ่นแล้วจำนวนสต็อกย้ายตาม
create or replace function public.dev_edit(p_imei text, p_new_imei text, p_model_id bigint, p_by text)
returns void language plpgsql security definer set search_path = public as $$
declare d devices%rowtype; v_new text := upper(trim(coalesce(p_new_imei, ''))); v_bal int; v_av int; v_by text := coalesce(trim(p_by), '');
        v_old text; v_new_m text;
begin
  if not is_issuer() then raise exception 'เฉพาะผู้จ่ายเบิกเท่านั้น'; end if;
  select * into d from devices where imei = upper(trim(p_imei)) for update;
  if not found or d.status <> 'IN_STOCK' then raise exception 'IMEI % ไม่อยู่ในสต็อก', p_imei; end if;
  if v_new = '' then v_new := d.imei; end if;
  if v_new !~ '^[A-Z0-9-]{5,30}$' then raise exception 'IMEI ใหม่ไม่ถูกต้อง'; end if;
  if p_model_id is null or not exists (select 1 from models where id = p_model_id) then raise exception 'ไม่พบรุ่นที่เลือก'; end if;
  if v_new = d.imei and p_model_id = d.model_id then return; end if;
  if v_new <> d.imei then
    if exists (select 1 from devices where imei = v_new and status = 'IN_STOCK') then raise exception 'IMEI % มีในสต็อกอยู่แล้ว', v_new; end if;
    if exists (select 1 from loans where imei = v_new and returned_at is null) then raise exception 'IMEI % ถูกเบิกอยู่', v_new; end if;
    delete from devices where imei = v_new;   -- เลขเดิมที่เคยขาย/ตัดออกไปแล้ว
  end if;
  if p_model_id <> d.model_id then
    select avail into v_av from model_avail() where model_id = d.model_id;
    if coalesce(v_av, 0) < 1 then raise exception 'ย้ายรุ่นไม่ได้: รุ่นเดิมถูกจองในคำขอเบิกหมดแล้ว'; end if;
    select name into v_old from models where id = d.model_id; select name into v_new_m from models where id = p_model_id;
    update models set stock = stock - 1 where id = d.model_id returning stock into v_bal;
    insert into stock_moves(model_id, delta, balance, reason, note, by_name) values (d.model_id, -1, v_bal, 'OUT', 'แก้รุ่น IMEI ' || v_new || ' → ' || v_new_m, v_by);
    update models set stock = stock + 1 where id = p_model_id returning stock into v_bal;
    insert into stock_moves(model_id, delta, balance, reason, note, by_name) values (p_model_id, 1, v_bal, 'IN', 'แก้รุ่น IMEI ' || v_new || ' จาก ' || v_old, v_by);
  end if;
  update devices set imei = v_new, model_id = p_model_id, updated_at = now(),
    note = case when v_new <> d.imei then trim(both ' ' from note || ' (แก้จาก ' || d.imei || ')') else note end
  where imei = d.imei;
end $$;

-- ลบ IMEI ที่ลงผิด (ลบทิ้ง ลงใหม่ได้) — p_keep_qty = true: จำนวนสต็อกคงเดิม (กลับเป็น “ยังไม่ลง IMEI”) · false: ลดจำนวนสต็อกด้วย
create or replace function public.dev_delete(p_imeis text[], p_keep_qty boolean, p_by text)
returns int language plpgsql security definer set search_path = public as $$
declare v_list text[]; v_bad text; rec record; v_bal int; v_av int; v_n int := 0; v_by text := coalesce(trim(p_by), '');
begin
  if not is_issuer() then raise exception 'เฉพาะผู้จ่ายเบิกเท่านั้น'; end if;
  select coalesce(array_agg(distinct upper(trim(x))), '{}') into v_list from unnest(coalesce(p_imeis, '{}')) x where trim(x) <> '';
  if cardinality(v_list) = 0 then raise exception 'ยังไม่ได้เลือก IMEI'; end if;
  select string_agg(x, ', ') into v_bad from unnest(v_list) x
  where not exists (select 1 from devices d where d.imei = x and d.status = 'IN_STOCK');
  if v_bad is not null then raise exception 'ไม่อยู่ในสต็อก: %', v_bad; end if;
  for rec in select d.model_id, m.name, count(*)::int c from devices d join models m on m.id = d.model_id where d.imei = any(v_list) group by d.model_id, m.name loop
    if not coalesce(p_keep_qty, false) then
      select avail into v_av from model_avail() where model_id = rec.model_id;
      if coalesce(v_av, 0) < rec.c then raise exception 'รุ่น % พร้อมเบิกเหลือ % เครื่อง (ที่เหลือถูกจองในคำขอ) — ลดจำนวน % เครื่องไม่ได้ ให้เลือก “จำนวนคงเดิม” แทน', rec.name, greatest(v_av, 0), rec.c; end if;
      update models set stock = stock - rec.c where id = rec.model_id returning stock into v_bal;
      insert into stock_moves(model_id, delta, balance, reason, note, by_name)
      values (rec.model_id, -rec.c, v_bal, 'OUT', 'ลบ IMEI ที่ลงผิด ' || rec.c || ' เครื่อง', v_by);
    end if;
    v_n := v_n + rec.c;
  end loop;
  delete from devices where imei = any(v_list);
  return v_n;
end $$;

-- ───────── Activate เครื่อง (v2.7) — ทุกคนบันทึกได้ · กรอกแล้วถือว่า Activated ─────────
create table if not exists public.activations (
  id           bigint generated always as identity primary key,
  imei         text not null unique,
  model_id     bigint references public.models(id),
  model        text not null default '',
  color        text not null default '',
  note         text not null default '',
  status       text not null default 'ACTIVATED' check (status in ('ACTIVATED')),
  activated_at timestamptz not null default now(),
  by_name      text not null default '',
  created_by   uuid default auth.uid()
);
alter table public.activations add column if not exists checked_by text;
alter table public.activations add column if not exists checked_at timestamptz;
create index if not exists activations_time_idx on public.activations(activated_at desc);

-- หารุ่นจาก IMEI (ในสต็อก / ที่ถูกเบิก) — ผู้เบิกเรียกได้ (เห็นแค่รุ่น ไม่เห็นข้อมูลอื่น)
create or replace function public.imei_info(p_imei text)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'model_id', coalesce(d.model_id, l.model_id),
    'model', coalesce(m.name, l.model, ''),
    'in_system', (d.imei is not null or l.imei is not null),
    'activated', a.activated_at,
    'activated_by', a.by_name)
  from (select upper(trim(p_imei)) as imei) q
  left join devices d on d.imei = q.imei
  left join lateral (select * from loans where imei = q.imei order by id desc limit 1) l on true
  left join models m on m.id = coalesce(d.model_id, l.model_id)
  left join activations a on a.imei = q.imei
$$;

-- สิทธิ์ดู/บันทึก Activate ของผู้เบิก: all = เห็นทั้งหมด · own = เห็นเฉพาะที่ตัวเองบันทึก · issuer = เฉพาะผู้จ่ายเบิก
create or replace function public.act_access()
returns text language sql stable security definer set search_path = public as $$
  select coalesce((select value #>> '{}' from app_settings where key = 'act_access'), 'all')
$$;
create or replace function public.act_set_access(p_mode text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'เฉพาะผู้ดูแลระบบ'; end if;
  if p_mode not in ('all','own') then raise exception 'ค่าสิทธิ์ไม่ถูกต้อง'; end if;
  insert into app_settings(key, value) values ('act_access', to_jsonb(p_mode)) on conflict (key) do update set value = excluded.value;
end $$;

-- p_at = วันเวลา Activate (ไม่ใส่ = ตอนนี้) — ใช้ลงข้อมูลย้อนหลัง
drop function if exists public.act_add(text,bigint,text,text,text,text);
create or replace function public.act_add(p_imei text, p_model_id bigint, p_model text, p_color text, p_note text, p_by text, p_at timestamptz default null)
returns bigint language plpgsql security definer set search_path = public as $$
declare v_imei text := upper(trim(coalesce(p_imei, ''))); v_model text := trim(coalesce(p_model, '')); v_id bigint; a activations%rowtype;
begin
  if auth.uid() is null then raise exception 'ต้องเข้าสู่ระบบก่อน'; end if;
  if not can_act() then raise exception 'บัญชีนี้ไม่มีสิทธิ์บันทึก Activate'; end if;
  if v_imei !~ '^[A-Z0-9-]{5,30}$' then raise exception 'IMEI ไม่ถูกต้อง'; end if;
  if p_at is not null and p_at > now() + interval '10 minutes' then raise exception 'วันที่ Activate อยู่ในอนาคตไม่ได้'; end if;
  select * into a from activations where imei = v_imei;
  if found then
    raise exception 'IMEI % Activate ไปแล้วเมื่อ % โดย %', v_imei,
      to_char(a.activated_at at time zone 'Asia/Bangkok', 'DD/MM/YYYY HH24:MI'), coalesce(nullif(a.by_name, ''), '-');
  end if;
  if p_model_id is not null then select name into v_model from models where id = p_model_id; end if;
  if coalesce(v_model, '') = '' then raise exception 'กรุณาระบุรุ่น'; end if;
  if coalesce(trim(p_color), '') = '' then raise exception 'กรุณาระบุสี'; end if;
  insert into activations(imei, model_id, model, color, note, by_name, activated_at)
  values (v_imei, p_model_id, v_model, trim(p_color), coalesce(trim(p_note), ''), coalesce(trim(p_by), ''), coalesce(p_at, now()))
  returning id into v_id;
  return v_id;
end $$;

-- v4.5 นำเข้า Activate จาก Excel ทีละหลายแถว: [{line, imei, model, color, note, at}] — แถวที่ไม่ผ่านจะถูกข้าม (บอกเหตุผล) ไม่ทำให้ทั้งชุดล้ม
create or replace function public.act_import(p_rows jsonb, p_by text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r jsonb; v_imei text; v_model text; v_mid bigint; v_color text; v_at timestamptz; v_add int := 0; v_skip jsonb := '[]'; a activations%rowtype;
begin
  if auth.uid() is null then raise exception 'ต้องเข้าสู่ระบบก่อน'; end if;
  if not can_act() then raise exception 'บัญชีนี้ไม่มีสิทธิ์บันทึก Activate'; end if;
  if jsonb_typeof(p_rows) <> 'array' then raise exception 'ข้อมูลไม่ถูกต้อง'; end if;
  if jsonb_array_length(p_rows) > 2000 then raise exception 'นำเข้าได้ครั้งละไม่เกิน 2000 แถว'; end if;
  for r in select * from jsonb_array_elements(p_rows) loop
    v_imei := upper(regexp_replace(coalesce(r->>'imei', ''), '\s', '', 'g'));
    v_model := trim(coalesce(r->>'model', '')); v_color := trim(coalesce(r->>'color', ''));
    begin v_at := nullif(r->>'at', '')::timestamptz; exception when others then v_at := null; end;
    if v_imei !~ '^[A-Z0-9-]{5,30}$' then v_skip := v_skip || jsonb_build_object('line', r->'line', 'imei', v_imei, 'why', 'IMEI ไม่ถูกต้อง'); continue; end if;
    select * into a from activations where imei = v_imei;
    if found then v_skip := v_skip || jsonb_build_object('line', r->'line', 'imei', v_imei, 'why', 'Activate ไปแล้วเมื่อ ' || to_char(a.activated_at at time zone 'Asia/Bangkok', 'DD/MM/YYYY')); continue; end if;
    if v_model = '' then v_skip := v_skip || jsonb_build_object('line', r->'line', 'imei', v_imei, 'why', 'ไม่ได้ระบุรุ่น'); continue; end if;
    if v_color = '' then v_skip := v_skip || jsonb_build_object('line', r->'line', 'imei', v_imei, 'why', 'ไม่ได้ระบุสี'); continue; end if;
    if v_at is not null and v_at > now() + interval '10 minutes' then v_skip := v_skip || jsonb_build_object('line', r->'line', 'imei', v_imei, 'why', 'วันที่อยู่ในอนาคต'); continue; end if;
    select id, name into v_mid, v_model from models where lower(trim(name)) = lower(v_model) and kind = 'device' order by active desc, id limit 1;
    if v_mid is null then v_model := trim(coalesce(r->>'model', '')); end if;
    insert into activations(imei, model_id, model, color, note, by_name, activated_at)
    values (v_imei, v_mid, v_model, v_color, coalesce(trim(r->>'note'), ''), coalesce(trim(p_by), ''), coalesce(v_at, now()));
    v_add := v_add + 1; v_mid := null;
  end loop;
  return jsonb_build_object('added', v_add, 'skipped', v_skip);
end $$;

-- แก้ไขรายการ (วันที่ / รุ่น / สี / หมายเหตุ): ผู้จ่ายเบิก หรือคนที่บันทึกเอง
create or replace function public.act_update(p_id bigint, p_model_id bigint, p_model text, p_color text, p_note text, p_at timestamptz)
returns void language plpgsql security definer set search_path = public as $$
declare a activations%rowtype; v_model text := trim(coalesce(p_model, ''));
begin
  select * into a from activations where id = p_id for update;
  if not found then raise exception 'ไม่พบรายการ'; end if;
  if not (act_editor() or (a.created_by = auth.uid() and can_act())) then raise exception 'แก้ได้เฉพาะผู้จ่ายเบิก หรือคนที่บันทึกเอง'; end if;
  if p_at is null then raise exception 'กรุณาระบุวันที่'; end if;
  if p_at > now() + interval '10 minutes' then raise exception 'วันที่ Activate อยู่ในอนาคตไม่ได้'; end if;
  if p_model_id is not null then select name into v_model from models where id = p_model_id; end if;
  if coalesce(v_model, '') = '' then raise exception 'กรุณาระบุรุ่น'; end if;
  if coalesce(trim(p_color), '') = '' then raise exception 'กรุณาระบุสี'; end if;
  update activations set model_id = p_model_id, model = v_model, color = trim(p_color), note = coalesce(trim(p_note), ''), activated_at = p_at
  where id = p_id;
end $$;

-- ลบหลายรายการพร้อมกัน: ผู้จ่ายเบิกลบได้ทุกรายการ · ผู้เบิกลบได้เฉพาะที่ตัวเองบันทึก
create or replace function public.act_delete_many(p_ids bigint[])
returns int language plpgsql security definer set search_path = public as $$
declare v_n int;
begin
  if auth.uid() is null then raise exception 'ต้องเข้าสู่ระบบก่อน'; end if;
  if cardinality(coalesce(p_ids, '{}')) = 0 then raise exception 'ยังไม่ได้เลือกรายการ'; end if;
  if not act_editor() and (not can_act() or exists (select 1 from activations where id = any(p_ids) and created_by is distinct from auth.uid())) then
    raise exception 'ลบได้เฉพาะรายการที่คุณบันทึกเอง';
  end if;
  delete from activations where id = any(p_ids);
  get diagnostics v_n = row_count;
  return v_n;
end $$;

-- ลิงก์ลับดูตาราง Activate โดยไม่ต้องล็อกอิน (ดูอย่างเดียว) — สร้างใหม่แล้วลิงก์เก่าใช้ไม่ได้
create or replace function public.act_share_get()
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'เฉพาะผู้ดูแลระบบ'; end if;
  return coalesce((select value from app_settings where key = 'act_share'), '{"on":false,"token":""}'::jsonb);
end $$;
create or replace function public.act_share_set(p_on boolean, p_new boolean)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare cur jsonb := coalesce((select value from app_settings where key = 'act_share'), '{"on":false,"token":""}'::jsonb); v_tok text;
begin
  if not is_admin() then raise exception 'เฉพาะผู้ดูแลระบบ'; end if;
  v_tok := cur->>'token';
  if coalesce(p_new, false) or coalesce(v_tok, '') = '' then
    v_tok := translate(encode(gen_random_bytes(18), 'base64'), '+/=', '-_');
  end if;
  cur := jsonb_build_object('on', coalesce(p_on, false), 'token', v_tok);
  insert into app_settings(key, value) values ('act_share', cur) on conflict (key) do update set value = excluded.value;
  return cur;
end $$;
-- v3.3 ลิงก์แชร์หลายลิงก์ แยกตามยี่ห้อ — keywords = คำที่อยู่ในชื่อรุ่น (ไม่ใส่ = ทุกยี่ห้อ)
create table if not exists public.act_shares (
  id         bigint generated always as identity primary key,
  name       text not null,
  keywords   text[] not null default '{}',
  token      text not null unique,
  is_on      boolean not null default true,
  created_at timestamptz not null default now()
);
alter table public.act_shares enable row level security;
revoke all on public.act_shares from anon, authenticated;
-- ย้ายลิงก์เดิม (v2.8) มาเป็น “ทุกยี่ห้อ” — ลิงก์ที่ส่งไปแล้วใช้ต่อได้
insert into public.act_shares(name, keywords, token, is_on)
select 'ทุกยี่ห้อ', '{}', value->>'token', coalesce((value->>'on')::boolean, false)
from public.app_settings where key = 'act_share' and coalesce(value->>'token', '') <> ''
  and not exists (select 1 from public.act_shares x where x.token = app_settings.value->>'token');

create or replace function public.act_share_match(p_model text, p_kw text[])
returns boolean language sql immutable as $$
  select cardinality(coalesce(p_kw, '{}')) = 0
      or exists (select 1 from unnest(p_kw) k where trim(k) <> '' and lower(p_model) like '%' || lower(trim(k)) || '%')
$$;
create or replace function public.act_share_list()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'เฉพาะผู้ดูแลระบบ'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'keywords', s.keywords, 'token', s.token, 'on', s.is_on,
           'count', (select count(*) from activations a where act_share_match(a.model, s.keywords))) order by s.id) from act_shares s), '[]');
end $$;
-- p_id null = สร้างใหม่ · p_new = สร้างรหัสลิงก์ใหม่ (ลิงก์เก่าใช้ไม่ได้)
create or replace function public.act_share_save(p_id bigint, p_name text, p_keywords text[], p_on boolean, p_new boolean default false)
returns bigint language plpgsql security definer set search_path = public, extensions as $$
declare v_id bigint; v_kw text[]; v_tok text := translate(encode(gen_random_bytes(18), 'base64'), '+/=', '-_');
begin
  if not is_admin() then raise exception 'เฉพาะผู้ดูแลระบบ'; end if;
  if coalesce(trim(p_name), '') = '' then raise exception 'กรุณาตั้งชื่อลิงก์'; end if;
  select coalesce(array_agg(distinct trim(k)) filter (where trim(k) <> ''), '{}') into v_kw from unnest(coalesce(p_keywords, '{}')) k;
  if p_id is null then
    insert into act_shares(name, keywords, token, is_on) values (trim(p_name), v_kw, v_tok, coalesce(p_on, true)) returning id into v_id;
  else
    update act_shares set name = trim(p_name), keywords = v_kw, is_on = coalesce(p_on, is_on),
      token = case when coalesce(p_new, false) then v_tok else token end where id = p_id returning id into v_id;
    if v_id is null then raise exception 'ไม่พบลิงก์'; end if;
  end if;
  return v_id;
end $$;
create or replace function public.act_share_delete(p_id bigint)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'เฉพาะผู้ดูแลระบบ'; end if;
  delete from act_shares where id = p_id;
end $$;

-- ใครก็เรียกได้ (ไม่ต้องล็อกอิน) แต่ต้องมีรหัสลิงก์ที่ถูกต้องและเปิดใช้งานอยู่ — เห็นเฉพาะยี่ห้อของลิงก์นั้น
create or replace function public.act_public(p_token text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare sh act_shares%rowtype;
begin
  if length(coalesce(p_token, '')) < 16 then return jsonb_build_object('ok', false); end if;
  select * into sh from act_shares where token = p_token and is_on;
  if not found then return jsonb_build_object('ok', false); end if;
  return jsonb_build_object('ok', true, 'at', now(), 'name', sh.name, 'items', coalesce((
    select jsonb_agg(jsonb_build_object('id', id, 'imei', imei, 'model', model, 'color', color, 'activated_at', activated_at, 'status', status, 'by_name', by_name,
                                        'checked_by', checked_by, 'checked_at', checked_at)
                     order by activated_at desc, id desc) from activations where act_share_match(model, sh.keywords)), '[]'::jsonb));
end $$;

-- v5.3 ติ๊ก “ยืนยันการ Act” จากหน้าลิงก์แชร์ — ไม่ต้องล็อกอิน แต่ต้องมีรหัสลิงก์ที่เปิดอยู่
-- และแก้ได้แค่ช่องยืนยันของรายการที่อยู่ในลิงก์นั้นเท่านั้น (แก้ข้อมูลอื่นไม่ได้)
create or replace function public.act_public_check(p_token text, p_id bigint, p_checked boolean, p_name text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare sh act_shares%rowtype; a activations%rowtype; v_name text := left(btrim(coalesce(p_name, '')), 60);
begin
  if length(coalesce(p_token, '')) < 16 then raise exception 'ลิงก์ไม่ถูกต้อง'; end if;
  select * into sh from act_shares where token = p_token and is_on;
  if not found then raise exception 'ลิงก์นี้ปิดใช้งานแล้ว หรือไม่ถูกต้อง'; end if;
  select * into a from activations where id = p_id for update;
  if not found or not act_share_match(a.model, sh.keywords) then raise exception 'ไม่พบรายการนี้ในลิงก์'; end if;
  if v_name = '' then raise exception 'กรุณาใส่ชื่อผู้ยืนยันการ Act'; end if;
  if coalesce(p_checked, false) then
    update activations set checked_by = v_name, checked_at = now() where id = p_id;
  else
    update activations set checked_by = null, checked_at = null where id = p_id;
  end if;
  select * into a from activations where id = p_id;
  return jsonb_build_object('checked_by', a.checked_by, 'checked_at', a.checked_at);
end $$;

-- ลบรายการ (บันทึกผิด): ผู้จ่ายเบิก หรือคนที่บันทึกเอง
create or replace function public.act_delete(p_id bigint)
returns void language plpgsql security definer set search_path = public as $$
declare a activations%rowtype;
begin
  select * into a from activations where id = p_id;
  if not found then raise exception 'ไม่พบรายการ'; end if;
  if not (act_editor() or (a.created_by = auth.uid() and can_act())) then raise exception 'ลบได้เฉพาะผู้จ่ายเบิก หรือคนที่บันทึกเอง'; end if;
  delete from activations where id = p_id;
end $$;

-- ───────── รุ่น / สต็อก (ผู้จ่ายเบิก) ─────────
create or replace function public.model_save(p_id bigint, p_name text, p_active boolean, p_stock int, p_by text)
returns bigint language plpgsql security definer set search_path = public as $$
declare v_id bigint; v_name text := trim(coalesce(p_name, ''));
begin
  if not is_issuer() then raise exception 'เฉพาะผู้จ่ายเบิกเท่านั้น'; end if;
  if v_name = '' then raise exception 'กรุณาระบุชื่อรุ่น'; end if;
  if exists (select 1 from models where lower(name) = lower(v_name) and id is distinct from p_id) then
    raise exception 'มีรุ่น "%" อยู่แล้ว', v_name;
  end if;
  if p_id is null then
    if coalesce(p_stock, 0) < 0 then raise exception 'สต็อกเริ่มต้นต้องไม่ติดลบ'; end if;
    insert into models(name, stock) values (v_name, coalesce(p_stock, 0)) returning id into v_id;
    if coalesce(p_stock, 0) > 0 then
      insert into stock_moves(model_id, delta, balance, reason, by_name)
      values (v_id, p_stock, p_stock, 'INIT', coalesce(trim(p_by), ''));
    end if;
    -- เครื่องที่ค้างอยู่จากเวอร์ชันแรกที่ชื่อรุ่นตรงกัน → ผูกกับรุ่นนี้ (คืนแล้วสต็อกจะเพิ่มให้)
    update loans set model_id = v_id
    where model_id is null and returned_at is null and lower(trim(model)) = lower(v_name);
  else
    update models set name = v_name, active = coalesce(p_active, active) where id = p_id returning id into v_id;
    if v_id is null then raise exception 'ไม่พบรุ่นนี้'; end if;
  end if;
  return v_id;
end $$;

-- สร้าง/แก้ “ของใช้” (ไม่มี IMEI นับเป็นจำนวน)
create or replace function public.item_save(p_id bigint, p_name text, p_unit text, p_returnable boolean, p_active boolean, p_stock int, p_by text)
returns bigint language plpgsql security definer set search_path = public as $$
declare v_id bigint; v_kind text;
begin
  if not is_issuer() then raise exception 'เฉพาะผู้จ่ายเบิกเท่านั้น'; end if;
  if p_id is not null then
    select kind into v_kind from models where id = p_id;
    if v_kind is distinct from 'item' then raise exception 'รายการนี้เป็นเครื่อง (IMEI) ไม่ใช่ของใช้'; end if;
  end if;
  v_id := model_save(p_id, p_name, p_active, p_stock, p_by);
  update models set kind = 'item', unit = coalesce(nullif(trim(p_unit), ''), 'ชิ้น'), returnable = coalesce(p_returnable, true) where id = v_id;
  return v_id;
end $$;

-- ลง IMEI/ซีเรียลของใช้ที่อยู่ในคลัง (ไม่เปลี่ยนจำนวนสต็อก — จำนวนรับเข้าด้วย stock_adjust) · ข้ามเลขที่มีอยู่แล้ว
create or replace function public.item_serial_add(p_model_id bigint, p_serials text[])
returns jsonb language plpgsql security definer set search_path = public as $$
declare m models%rowtype; v_s text; v_add int := 0; v_dup text[] := '{}'; v_n int;
begin
  if not is_issuer() then raise exception 'เฉพาะผู้จ่ายเบิกเท่านั้น'; end if;
  select * into m from models where id = p_model_id;
  if not found or m.kind <> 'item' then raise exception 'ไม่พบของใช้นี้'; end if;
  for v_s in select distinct upper(regexp_replace(x, '\s', '', 'g')) from unnest(coalesce(p_serials, '{}')) x where trim(x) <> '' loop
    if v_s !~ '^[A-Z0-9/._-]{3,40}$' then raise exception 'IMEI / ซีเรียล “%” ไม่ถูกต้อง', v_s; end if;
    if exists (select 1 from item_serials where serial = v_s) or exists (select 1 from devices where imei = v_s) then v_dup := v_dup || v_s; continue; end if;
    insert into item_serials(model_id, serial) values (m.id, v_s); v_add := v_add + 1;
  end loop;
  select count(*) into v_n from item_serials where model_id = m.id and status = 'IN_STOCK';
  return jsonb_build_object('added', v_add, 'dup', to_jsonb(v_dup), 'in_stock', v_n, 'stock', m.stock);
end $$;
create or replace function public.item_serial_delete(p_ids bigint[])
returns int language plpgsql security definer set search_path = public as $$
declare v_n int;
begin
  if not is_issuer() then raise exception 'เฉพาะผู้จ่ายเบิกเท่านั้น'; end if;
  delete from item_serials where id = any(coalesce(p_ids, '{}')); get diagnostics v_n = row_count; return v_n;
end $$;

-- p_mode: add = รับเข้า, sub = ตัดออก, set = ตั้งยอดตามที่ตรวจนับ
create or replace function public.stock_adjust(p_model_id bigint, p_mode text, p_qty int, p_note text, p_by text)
returns int language plpgsql security definer set search_path = public as $$
declare m models%rowtype; v_delta int; v_bal int;
begin
  if not is_issuer() then raise exception 'เฉพาะผู้จ่ายเบิกเท่านั้น'; end if;
  select * into m from models where id = p_model_id for update;
  if not found then raise exception 'ไม่พบรุ่นนี้'; end if;
  if p_qty is null or p_qty < 0 then raise exception 'จำนวนไม่ถูกต้อง'; end if;
  if p_mode <> 'set' and p_qty = 0 then raise exception 'กรุณาใส่จำนวน'; end if;
  v_delta := case p_mode when 'add' then p_qty when 'sub' then -p_qty when 'set' then p_qty - m.stock end;
  if v_delta is null then raise exception 'รูปแบบการปรับไม่ถูกต้อง'; end if;
  if m.stock + v_delta < 0 then raise exception 'สต็อกไม่พอ (คงเหลือ %)', m.stock; end if;
  if v_delta < 0 and m.stock + v_delta < (select count(*) from devices where model_id = p_model_id and status = 'IN_STOCK') then
    raise exception 'ตัดได้เฉพาะเครื่องที่ยังไม่ลง IMEI (% เครื่อง) — เครื่องที่มี IMEI ให้ใช้ “ตัดออกด้วย IMEI”',
      m.stock - (select count(*) from devices where model_id = p_model_id and status = 'IN_STOCK');
  end if;
  update models set stock = stock + v_delta where id = p_model_id returning stock into v_bal;
  insert into stock_moves(model_id, delta, balance, reason, note, by_name)
  values (p_model_id, v_delta, v_bal,
          case p_mode when 'add' then 'IN' when 'sub' then 'OUT' else 'SET' end,
          coalesce(trim(p_note), ''), coalesce(trim(p_by), ''));
  return v_bal;
end $$;

-- ───────── คำขอเบิก (ทุกคน) ─────────
-- p_items: [{"model_id":1,"qty":3}, ...]
create or replace function public.req_create(
  p_person text, p_dept text, p_purpose text, p_note text, p_by text, p_items jsonb)
returns text language plpgsql security definer set search_path = public as $$
declare v_no text; it jsonb; m models%rowtype; q int; rec record; v_av int;
begin
  if auth.uid() is null then raise exception 'ต้องเข้าสู่ระบบก่อน'; end if;
  if not can_request() then raise exception 'บัญชีนี้ไม่มีสิทธิ์ขอเบิก'; end if;
  if coalesce(trim(p_person), '') = '' then raise exception 'กรุณาระบุผู้เบิก'; end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'ยังไม่ได้เลือกรุ่น';
  end if;
  -- ขอได้ไม่เกินจำนวนพร้อมเบิก (คงเหลือ − ที่คำขออื่นจองไว้) · ล็อกรุ่นกันสองคนขอพร้อมกัน
  for rec in select (x->>'model_id')::bigint as mid, sum((x->>'qty')::int) as q
             from jsonb_array_elements(p_items) x group by 1 order by 1 loop
    select * into m from models where id = rec.mid and active for update;
    if not found then raise exception 'ไม่พบรุ่นที่เลือก (อาจถูกปิดใช้งาน)'; end if;
    select a.avail into v_av from model_avail() a where a.model_id = rec.mid;
    if rec.q > coalesce(v_av, 0) then
      raise exception '% พร้อมเบิกเหลือ % % (ขอ % %)', m.name, coalesce(v_av, 0), m.unit, rec.q, m.unit;
    end if;
  end loop;

  v_no := next_doc_no('REQ');
  insert into requests(req_no, person, dept, purpose, note, by_name)
  values (v_no, trim(p_person), coalesce(trim(p_dept),''), coalesce(trim(p_purpose),''),
          coalesce(trim(p_note),''), coalesce(trim(p_by),''));

  for it in select * from jsonb_array_elements(p_items) loop
    q := (it->>'qty')::int;
    if q is null or q < 1 then raise exception 'จำนวนต้องมากกว่า 0'; end if;
    select * into m from models where id = (it->>'model_id')::bigint and active;
    if not found then raise exception 'ไม่พบรุ่นที่เลือก (อาจถูกปิดใช้งาน)'; end if;
    insert into request_items(req_no, model_id, model, qty) values (v_no, m.id, m.name, q);
  end loop;
  return v_no;
end $$;

create or replace function public.req_cancel(p_req_no text, p_by text)
returns void language plpgsql security definer set search_path = public as $$
declare r requests%rowtype;
begin
  select * into r from requests where req_no = p_req_no for update;
  if not found then raise exception 'ไม่พบคำขอ'; end if;
  if not (is_issuer() or r.created_by = auth.uid()) then raise exception 'ไม่มีสิทธิ์ยกเลิกคำขอนี้'; end if;
  if r.status <> 'PENDING' then raise exception 'ยกเลิกได้เฉพาะคำขอที่รอจ่าย'; end if;
  update requests set status = 'CANCELLED', cancelled_at = now(), cancelled_by = coalesce(trim(p_by),'')
  where req_no = p_req_no;
end $$;

-- ───────── จ่ายตามคำขอ (ผู้จ่ายเบิก สแกน IMEI) — atomic ─────────
-- p_items: [{"imei":"350000000000000","model_id":1}, ...]
create or replace function public.req_fulfill(p_req_no text, p_by text, p_items jsonb)
returns text language plpgsql security definer set search_path = public as $$
declare
  r requests%rowtype; ri request_items%rowtype; v_no text; it jsonb; dv devices%rowtype;
  v_imei text; v_model text; v_holder text; n int; rec record; v_bal int; v_by text := coalesce(trim(p_by),'');
  v_dev jsonb; v_itm jsonb; m models%rowtype; v_ser text[]; v_s text; v_lid bigint; sx item_serials%rowtype;
begin
  if not is_issuer() then raise exception 'เฉพาะผู้จ่ายเบิกเท่านั้น'; end if;
  select * into r from requests where req_no = p_req_no for update;
  if not found then raise exception 'ไม่พบคำขอ'; end if;
  if r.status <> 'PENDING' then raise exception 'คำขอนี้ไม่ได้อยู่ในสถานะรอจ่ายแล้ว'; end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'ยังไม่ได้สแกนเครื่อง / ใส่จำนวนของใช้';
  end if;
  -- แยก: เครื่อง (มี imei) · ของใช้ (มี qty) — ของใช้รุ่นเดียวกันรวมเป็นบรรทัดเดียว
  select coalesce(jsonb_agg(x), '[]') into v_dev from jsonb_array_elements(p_items) x where coalesce(trim(x->>'imei'), '') <> '';
  select coalesce(jsonb_agg(jsonb_build_object('model_id', mid, 'qty', q)), '[]') into v_itm
  from (select (x->>'model_id')::bigint mid, sum(coalesce((x->>'qty')::int, 0))::int q from jsonb_array_elements(p_items) x
        where coalesce(trim(x->>'imei'), '') = '' group by 1) t where q <> 0;
  if exists (select 1 from jsonb_array_elements(v_itm) x where (x->>'qty')::int < 0) then raise exception 'จำนวนต้องไม่ติดลบ'; end if;
  if exists (select 1 from jsonb_array_elements(v_itm) x join models mm on mm.id = (x->>'model_id')::bigint where mm.kind <> 'item') then
    raise exception 'รุ่นที่มี IMEI ต้องยิง IMEI ทีละเครื่อง';
  end if;
  if exists (select 1 from jsonb_array_elements(v_dev) x join models mm on mm.id = (x->>'model_id')::bigint where mm.kind = 'item') then
    raise exception 'ของใช้ไม่ต้องยิง IMEI — ใส่จำนวนแทน';
  end if;
  if jsonb_array_length(v_dev) = 0 and jsonb_array_length(v_itm) = 0 then raise exception 'ยังไม่ได้สแกนเครื่อง / ใส่จำนวนของใช้'; end if;
  if (select count(distinct upper(trim(x->>'imei'))) from jsonb_array_elements(v_dev) x) <> jsonb_array_length(v_dev) then
    raise exception 'มี IMEI ซ้ำในรายการ';
  end if;
  if exists (select 1 from (select * from jsonb_array_elements(v_dev) union all select * from jsonb_array_elements(v_itm)) t(x)
             where not exists (select 1 from request_items i
                               where i.req_no = p_req_no and i.model_id = (x->>'model_id')::bigint)) then
    raise exception 'มีเครื่องที่ไม่ได้อยู่ในรุ่นที่ขอ';
  end if;
  for ri in select * from request_items where req_no = p_req_no loop
    select count(*) into n from jsonb_array_elements(v_dev) x where (x->>'model_id')::bigint = ri.model_id;
    n := n + coalesce((select sum((x->>'qty')::int) from jsonb_array_elements(v_itm) x where (x->>'model_id')::bigint = ri.model_id), 0);
    if n > ri.qty then raise exception 'รุ่น % จ่ายเกินจำนวนที่ขอ (% / %)', ri.model, n, ri.qty; end if;
    update request_items set issued = n where id = ri.id;
  end loop;

  -- ตรวจกับสต็อก IMEI: เครื่องที่ลงทะเบียนแล้วต้องอยู่ในคลังและเป็นรุ่นเดียวกับที่จ่าย
  for it in select * from jsonb_array_elements(v_dev) loop
    v_imei := upper(trim(it->>'imei'));
    select * into dv from devices where imei = v_imei for update;
    if found then
      if dv.status <> 'IN_STOCK' then
        raise exception 'IMEI % %', v_imei, case dv.status when 'OUT' then 'ถูกเบิกอยู่แล้ว' when 'SOLD' then 'ขายไปแล้ว' else 'ถูกตัดออกจากสต็อกแล้ว' end;
      end if;
      if dv.model_id <> (it->>'model_id')::bigint then
        raise exception 'IMEI % เป็นรุ่น % — ไม่ตรงกับรุ่นที่จ่าย', v_imei, (select name from models where id = dv.model_id);
      end if;
    end if;
  end loop;
  -- เครื่องที่ยังไม่ลง IMEI: จ่ายได้ไม่เกินจำนวนของเดิมที่ยังไม่ลงทะเบียนของรุ่นนั้น
  for rec in select (x->>'model_id')::bigint as mid, count(*)::int as c from jsonb_array_elements(v_dev) x
             where not exists (select 1 from devices d where d.imei = upper(trim(x->>'imei'))) group by 1 loop
    select stock - (select count(*) from devices where model_id = rec.mid and status = 'IN_STOCK') into n from models where id = rec.mid;
    if rec.c > greatest(coalesce(n, 0), 0) then
      raise exception 'รุ่น % มีเครื่องที่ไม่อยู่ในสต็อก IMEI % เครื่อง (ของเดิมที่ยังไม่ลง IMEI เหลือ %) — รับเข้าสต็อกด้วย IMEI ก่อน',
        (select name from models where id = rec.mid), rec.c, greatest(coalesce(n, 0), 0);
    end if;
  end loop;

  -- ของใช้: ต้องมีของพอ
  for it in select * from jsonb_array_elements(v_itm) loop
    select * into m from models where id = (it->>'model_id')::bigint for update;
    if m.stock < (it->>'qty')::int then raise exception '% คงเหลือ % % (จ่าย %)', m.name, m.stock, m.unit, (it->>'qty')::int; end if;
    -- IMEI/ซีเรียลของใช้ (ไม่บังคับ): ไม่เกินจำนวนที่จ่าย · ต้องไม่ถูกเบิกอยู่ · ต้องไม่เป็นของรุ่นอื่น
    select coalesce(array_agg(distinct upper(regexp_replace(t, '\s', '', 'g'))), '{}') into v_ser
    from jsonb_array_elements(p_items) x, jsonb_array_elements_text(coalesce(x->'serials', '[]')) t
    where (x->>'model_id')::bigint = m.id and coalesce(trim(x->>'imei'), '') = '' and trim(t) <> '';
    if cardinality(v_ser) > (it->>'qty')::int then raise exception '% ใส่ IMEI/ซีเรียล % เลข แต่จ่ายแค่ %', m.name, cardinality(v_ser), (it->>'qty')::int; end if;
    foreach v_s in array v_ser loop
      if v_s !~ '^[A-Z0-9/._-]{3,40}$' then raise exception 'IMEI / ซีเรียล “%” ไม่ถูกต้อง', v_s; end if;
      select * into sx from item_serials where serial = v_s;
      if found and sx.status = 'OUT' then raise exception '% ถูกเบิกอยู่แล้ว (%)', v_s, coalesce(nullif(sx.person, ''), sx.issue_doc); end if;
      if found and sx.model_id <> m.id then raise exception '% เป็นของ % ไม่ใช่ %', v_s, (select name from models where id = sx.model_id), m.name; end if;
      if exists (select 1 from devices where imei = v_s) then raise exception '% เป็น IMEI ของเครื่อง (ไม่ใช่ของใช้)', v_s; end if;
    end loop;
  end loop;

  v_no := next_doc_no('ISS');
  insert into documents(doc_no, type, person, dept, purpose, note, by_name, req_no)
  values (v_no, 'ISSUE', r.person, r.dept, r.purpose, r.note, v_by, p_req_no);

  for it in select * from jsonb_array_elements(v_itm) loop
    select * into m from models where id = (it->>'model_id')::bigint;
    select coalesce(array_agg(distinct upper(regexp_replace(t, '\s', '', 'g'))), '{}') into v_ser
    from jsonb_array_elements(p_items) x, jsonb_array_elements_text(coalesce(x->'serials', '[]')) t
    where (x->>'model_id')::bigint = m.id and coalesce(trim(x->>'imei'), '') = '' and trim(t) <> '';
    insert into document_items(doc_no, imei, model, qty, serials) values (v_no, '', m.name, (it->>'qty')::int, v_ser);
    v_lid := null;
    if m.returnable then
      insert into item_loans(model_id, model, unit, person, dept, purpose, req_no, issue_doc, qty, issued_by, serials)
      values (m.id, m.name, m.unit, r.person, r.dept, r.purpose, p_req_no, v_no, (it->>'qty')::int, v_by, v_ser) returning id into v_lid;
    end if;
    foreach v_s in array v_ser loop
      insert into item_serials(model_id, serial, status, issue_doc, person, loan_id) values (m.id, v_s, 'OUT', v_no, r.person, v_lid)
      on conflict (serial) do update set status = 'OUT', issue_doc = excluded.issue_doc, person = excluded.person, loan_id = excluded.loan_id, updated_at = now();
    end loop;
  end loop;
  for it in select * from jsonb_array_elements(v_dev) loop
    v_imei := upper(trim(it->>'imei'));
    if v_imei !~ '^[A-Z0-9-]{5,30}$' then raise exception 'IMEI/ซีเรียล % ไม่ถูกต้อง', v_imei; end if;
    select name into v_model from models where id = (it->>'model_id')::bigint;
    begin
      insert into loans(imei, model, model_id, person, dept, purpose, issue_doc, issued_by, req_no)
      values (v_imei, v_model, (it->>'model_id')::bigint, r.person, r.dept, r.purpose, v_no, v_by, p_req_no);
    exception when unique_violation then
      select person into v_holder from loans where imei = v_imei and returned_at is null;
      raise exception 'IMEI % ถูกเบิกอยู่แล้ว (ผู้เบิก: %)', v_imei, coalesce(v_holder, '-');
    end;
    insert into document_items(doc_no, imei, model) values (v_no, v_imei, v_model);
    insert into devices(imei, model_id, status, received_by, note)
    values (v_imei, (it->>'model_id')::bigint, 'OUT', v_by, 'ลงทะเบียนตอนจ่าย ' || v_no)
    on conflict (imei) do update set status = 'OUT', updated_at = now();
  end loop;

  -- ตัดสต็อกตามจำนวนที่จ่ายจริง (ยอมให้ติดลบได้ เพราะเครื่องอยู่ในมือแล้ว — แอปจะแจ้งเตือน)
  for rec in select mid, sum(c)::int c from (
               select (x->>'model_id')::bigint as mid, 1 as c from jsonb_array_elements(v_dev) x
               union all select (x->>'model_id')::bigint, (x->>'qty')::int from jsonb_array_elements(v_itm) x) t group by 1 loop
    update models set stock = stock - rec.c where id = rec.mid returning stock into v_bal;
    insert into stock_moves(model_id, delta, balance, reason, ref, by_name)
    values (rec.mid, -rec.c, v_bal, 'ISSUE', v_no, v_by);
  end loop;

  update requests set status = 'ISSUED', issue_doc = v_no, issued_at = now(), issued_by = v_by
  where req_no = p_req_no;
  return v_no;
end $$;

-- ───────── รับคืน / ขาย (ผู้จ่ายเบิก) — atomic ─────────
-- p_imeis   : เครื่องที่ยิงคืน → ปิดรายการ + คืนสต็อก
-- p_sold    : เครื่องที่ขายแล้ว (ไม่ต้องยิง) → ปิดรายการ ไม่คืนสต็อก
-- p_missing : เครื่องที่ยังค้างต่อ (ต้องมี p_reason)
drop function if exists public.dev_return(text[],text,text);
drop function if exists public.dev_return(text[],text,text,text[],text);
drop function if exists public.dev_return(text[],text,text,text[],text,text[]);
-- p_items   : ของใช้ [{"id":item_loans.id,"ret":คืน,"lost":ไม่คืน/เสีย/ใช้หมด}] — ที่เหลือค้างต่อ
create or replace function public.dev_return(
  p_imeis text[], p_by text, p_note text, p_missing text[] default '{}', p_reason text default '', p_sold text[] default '{}', p_items jsonb default '[]')
returns text language plpgsql security definer set search_path = public as $$
declare
  v_no text; v_imei text; l loans%rowtype; v_persons text[] := '{}'; v_person text; v_dept text := '';
  v_by text := coalesce(trim(p_by),''); v_reason text := coalesce(trim(p_reason),'');
  v_ret text[]; v_sold text[]; v_missing text[]; v_all text[]; v_bal int; rec record;
  il item_loans%rowtype; it jsonb; v_r int; v_l int; v_itn int := 0;
begin
  if not is_issuer() then raise exception 'เฉพาะผู้จ่ายเบิกเท่านั้น'; end if;
  select coalesce(array_agg(distinct upper(trim(x))), '{}') into v_ret  from unnest(coalesce(p_imeis, '{}')) x where trim(x) <> '';
  select coalesce(array_agg(distinct upper(trim(x))), '{}') into v_sold from unnest(coalesce(p_sold, '{}')) x where trim(x) <> '';
  select coalesce(array_agg(distinct upper(trim(x))), '{}') into v_missing
  from unnest(coalesce(p_missing, '{}')) x where trim(x) <> '' and not (upper(trim(x)) = any(v_sold));
  if jsonb_typeof(coalesce(p_items, '[]')) <> 'array' then raise exception 'รายการของใช้ไม่ถูกต้อง'; end if;
  select count(*) into v_itn from jsonb_array_elements(coalesce(p_items, '[]')) x where coalesce((x->>'ret')::int, 0) + coalesce((x->>'lost')::int, 0) > 0;
  if cardinality(v_ret) = 0 and cardinality(v_sold) = 0 and v_itn = 0 then raise exception 'ยังไม่มีเครื่องหรือของที่จะคืน'; end if;
  if v_ret && v_sold then raise exception 'เครื่องที่ยิงคืนแล้ว ระบุว่าขายซ้ำไม่ได้'; end if;
  if cardinality(v_missing) > 0 and v_reason = '' then raise exception 'กรุณาระบุเหตุผลของเครื่องที่ยังไม่คืน'; end if;

  v_all := v_ret || v_sold;
  foreach v_imei in array v_all loop
    select * into l from loans where imei = v_imei and returned_at is null for update;
    if not found then raise exception 'IMEI % ไม่ได้อยู่ในสถานะถูกเบิก', v_imei; end if;
    if not (l.person = any(v_persons)) then v_persons := v_persons || l.person; end if;
    v_dept := l.dept;
  end loop;
  for it in select * from jsonb_array_elements(coalesce(p_items, '[]')) loop
    select * into il from item_loans where id = (it->>'id')::bigint and closed_at is null for update;
    if not found then raise exception 'ไม่พบรายการของใช้ที่ค้าง'; end if;
    v_r := coalesce((it->>'ret')::int, 0); v_l := coalesce((it->>'lost')::int, 0);
    if v_r < 0 or v_l < 0 then raise exception 'จำนวนต้องไม่ติดลบ'; end if;
    if v_r + v_l > il.qty - il.returned - il.lost then raise exception '% คืนเกินจำนวนที่ค้าง (ค้าง % %)', il.model, il.qty - il.returned - il.lost, il.unit; end if;
    if v_r + v_l > 0 then
      if not (il.person = any(v_persons)) then v_persons := v_persons || il.person; end if;
      v_dept := il.dept;
    end if;
  end loop;
  v_person := case when array_length(v_persons, 1) = 1 then v_persons[1] else 'หลายคน: ' || array_to_string(v_persons, ', ') end;

  v_no := next_doc_no('RET');
  insert into documents(doc_no, type, person, dept, note, by_name, missing, missing_reason, sold)
  values (v_no, 'RETURN', v_person, case when array_length(v_persons,1) = 1 then v_dept else '' end,
          coalesce(trim(p_note),''), v_by,
          coalesce((select jsonb_agg(jsonb_build_object('imei', imei, 'model', model, 'issue_doc', issue_doc) order by id)
                    from loans where imei = any(v_missing) and returned_at is null and not (imei = any(v_all))), '[]'),
          case when cardinality(v_missing) > 0 then v_reason else '' end,
          coalesce((select jsonb_agg(jsonb_build_object('imei', imei, 'model', model, 'issue_doc', issue_doc) order by id)
                    from loans where imei = any(v_sold) and returned_at is null), '[]'));

  insert into document_items(doc_no, imei, model)
  select v_no, imei, model from loans where imei = any(v_ret) and returned_at is null order by id;
  -- ของใช้
  for it in select * from jsonb_array_elements(coalesce(p_items, '[]')) loop
    v_r := coalesce((it->>'ret')::int, 0); v_l := coalesce((it->>'lost')::int, 0);
    update item_loans set returned = returned + v_r, lost = lost + v_l,
      last_note = case when v_l > 0 then 'ไม่คืน ' || v_l || ' ' || unit || coalesce(nullif(': ' || v_reason, ': '), '') || ' (' || v_no || ')'
                       when qty - returned - lost - v_r > 0 and v_reason <> '' then 'ค้าง: ' || v_reason || ' (' || v_no || ')'
                       else last_note end,
      closed_at = case when returned + v_r + lost + v_l >= qty then now() end
    where id = (it->>'id')::bigint returning * into il;
    -- คืนครบโดยไม่มีของหาย → IMEI/ซีเรียลของรายการนี้กลับเข้าคลัง
    if il.closed_at is not null and il.lost = 0 and cardinality(il.serials) > 0 then
      update item_serials set status = 'IN_STOCK', issue_doc = null, person = '', loan_id = null, updated_at = now() where loan_id = il.id;
    end if;
    if v_r > 0 then
      insert into document_items(doc_no, imei, model, qty, serials)
      values (v_no, '', il.model, v_r, case when il.closed_at is not null and il.lost = 0 then il.serials else '{}' end);
      update models set stock = stock + v_r where id = il.model_id returning stock into v_bal;
      insert into stock_moves(model_id, delta, balance, reason, ref, by_name) values (il.model_id, v_r, v_bal, 'RETURN', v_no, v_by);
    end if;
    if v_l > 0 then
      insert into stock_moves(model_id, delta, balance, reason, ref, note, by_name)
      values (il.model_id, 0, (select stock from models where id = il.model_id), 'SOLD', v_no, 'ไม่คืน ' || v_l || ' ' || il.unit || coalesce(nullif(' — ' || v_reason, ' — '), ''), v_by);
    end if;
  end loop;
  update loans set returned_at = now(), return_doc = v_no, returned_by = v_by, closed_reason = 'RETURN'
  where imei = any(v_ret) and returned_at is null;
  update loans set returned_at = now(), return_doc = v_no, returned_by = v_by, closed_reason = 'SOLD',
                   last_note = 'ขายแล้ว (' || v_no || ')'
  where imei = any(v_sold) and returned_at is null;

  if cardinality(v_missing) > 0 then
    update loans set last_note = v_reason || ' (' || v_no || ')'
    where imei = any(v_missing) and returned_at is null;
  end if;

  -- สถานะเครื่องในสต็อก IMEI
  insert into devices(imei, model_id, status, received_by, note)
  select imei, model_id, case closed_reason when 'SOLD' then 'SOLD' else 'IN_STOCK' end, v_by,
         case closed_reason when 'SOLD' then 'ขาย ' else 'รับคืน ' end || v_no
  from loans where return_doc = v_no and model_id is not null
  on conflict (imei) do update set status = excluded.status, model_id = excluded.model_id, note = excluded.note, updated_at = now();

  -- คืนเข้าคลัง → สต็อกเพิ่ม
  for rec in select model_id, count(*)::int as c from loans
             where return_doc = v_no and closed_reason = 'RETURN' and model_id is not null group by model_id loop
    update models set stock = stock + rec.c where id = rec.model_id returning stock into v_bal;
    insert into stock_moves(model_id, delta, balance, reason, ref, by_name)
    values (rec.model_id, rec.c, v_bal, 'RETURN', v_no, v_by);
  end loop;
  -- ขาย → สต็อกไม่เปลี่ยน (ตัดไปตอนจ่ายแล้ว) บันทึกไว้ในประวัติเพื่อตรวจสอบ
  for rec in select model_id, count(*)::int as c from loans
             where return_doc = v_no and closed_reason = 'SOLD' and model_id is not null group by model_id loop
    insert into stock_moves(model_id, delta, balance, reason, ref, note, by_name)
    values (rec.model_id, 0, (select stock from models where id = rec.model_id), 'SOLD', v_no, 'ขาย ' || rec.c || ' เครื่อง', v_by);
  end loop;
  return v_no;
end $$;

-- ───────── ล้างข้อมูลในระบบ (ผู้จ่ายเบิก) ─────────
-- p_scope: 'tx'  = ล้างคำขอ/ใบจ่าย/ใบคืน/เครื่องค้าง/ประวัติสต็อก (เก็บรุ่นและยอดสต็อกคงเหลือไว้)
--          'all' = ล้างทุกอย่างข้างบน + รุ่นและสต็อก
-- บัญชีผู้ใช้และสิทธิ์ไม่ถูกลบ · ต้องส่งคำยืนยัน 'ล้างข้อมูล'
create or replace function public.admin_reset(p_scope text, p_confirm text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'เฉพาะผู้ดูแลระบบ'; end if;
  if coalesce(trim(p_confirm), '') <> 'ล้างข้อมูล' then raise exception 'คำยืนยันไม่ถูกต้อง — พิมพ์คำว่า ล้างข้อมูล'; end if;
  if p_scope = 'tx' then
    truncate request_items, requests, document_items, item_loans, loans, documents, stock_moves, doc_counters restart identity;
    update item_serials set status = 'IN_STOCK', issue_doc = null, person = '', loan_id = null;
    delete from devices where status <> 'IN_STOCK'; -- เก็บเฉพาะเครื่องที่อยู่ในคลัง
  elsif p_scope = 'all' then
    truncate request_items, requests, document_items, item_loans, item_serials, loans, documents, stock_moves, doc_counters, activations, devices, models restart identity;
  else
    raise exception 'ขอบเขตการล้างไม่ถูกต้อง';
  end if;
end $$;

-- ฟังก์ชันของเวอร์ชันแรก (เบิกโดยไม่ผ่านคำขอ/ไม่ตัดสต็อก) — เลิกใช้
drop function if exists public.issue_devices(text,text,text,text,text,jsonb);
drop function if exists public.return_devices(text[],text,text);

-- ───────── สิทธิ์ (RLS): อ่านตามบทบาท / เขียนได้ผ่านฟังก์ชันเท่านั้น ─────────
alter table public.documents      enable row level security;
alter table public.document_items enable row level security;
alter table public.loans          enable row level security;
alter table public.doc_counters   enable row level security;
alter table public.profiles       enable row level security;
alter table public.models         enable row level security;
alter table public.stock_moves    enable row level security;
alter table public.requests       enable row level security;
alter table public.request_items  enable row level security;
alter table public.app_settings   enable row level security;
alter table public.announcements  enable row level security;
alter table public.devices        enable row level security;
alter table public.activations    enable row level security;

drop policy if exists "read documents"      on public.documents;
drop policy if exists "read document_items" on public.document_items;
drop policy if exists "read loans"          on public.loans;
drop policy if exists "read profiles"       on public.profiles;
drop policy if exists "read models"         on public.models;
drop policy if exists "read stock_moves"    on public.stock_moves;
drop policy if exists "read requests"       on public.requests;
drop policy if exists "read request_items"  on public.request_items;
drop policy if exists "read announcements"  on public.announcements;
drop policy if exists "read devices"        on public.devices;
drop policy if exists "read activations"    on public.activations;

-- ผู้จ่ายเบิกเห็นทุกอย่าง · ผู้เบิกเห็นเฉพาะคำขอ/ใบจ่าย/เครื่องของคำขอตัวเอง
create policy "read profiles" on public.profiles for select to authenticated
  using (user_id = auth.uid() or is_issuer() or is_admin());
create policy "read models" on public.models for select to authenticated using (true);
-- ผู้เบิกเห็นเฉพาะประกาศที่เปิดอยู่และยังไม่หมดเวลา · ผู้จ่ายเบิกเห็นทั้งหมด (รวมที่ซ่อนไว้)
create policy "read announcements" on public.announcements for select to authenticated
  using (is_issuer() or (active and (show_until is null or show_until >= (now() at time zone 'Asia/Bangkok')::date)));
-- รูปในประกาศ: เห็นได้เมื่อเห็นประกาศนั้น (ใช้นโยบายของ announcements ผ่าน exists)
alter table public.ann_images enable row level security;
drop policy if exists "read ann_images" on public.ann_images;
create policy "read ann_images" on public.ann_images for select to authenticated
  using (exists (select 1 from announcements a where a.id = ann_images.ann_id));
revoke all on public.ann_images from anon, authenticated;
grant select on public.ann_images to authenticated;
create policy "read stock_moves" on public.stock_moves for select to authenticated using (is_issuer());
create policy "read devices" on public.devices for select to authenticated using (is_issuer());
create policy "read activations" on public.activations for select to authenticated
  using (is_admin() or can_actview() or (can_act() and (act_access() = 'all' or created_by = auth.uid())));
create policy "read requests" on public.requests for select to authenticated
  using (created_by = auth.uid() or is_issuer());
create policy "read request_items" on public.request_items for select to authenticated
  using (exists (select 1 from requests r where r.req_no = request_items.req_no));
alter table public.item_serials enable row level security;
drop policy if exists "read item_serials" on public.item_serials;
create policy "read item_serials" on public.item_serials for select to authenticated using (is_issuer());
revoke all on public.item_serials from anon, authenticated;
grant select on public.item_serials to authenticated;
alter table public.item_loans enable row level security;
drop policy if exists "read item_loans" on public.item_loans;
create policy "read item_loans" on public.item_loans for select to authenticated
  using (is_issuer() or exists (select 1 from requests r where r.req_no = item_loans.req_no and r.created_by = auth.uid()));
revoke all on public.item_loans from anon, authenticated;
grant select on public.item_loans to authenticated;
create policy "read loans" on public.loans for select to authenticated
  using (is_issuer() or exists (select 1 from requests r where r.req_no = loans.req_no and r.created_by = auth.uid()));
create policy "read documents" on public.documents for select to authenticated
  using (is_issuer() or exists (select 1 from requests r where r.issue_doc = documents.doc_no and r.created_by = auth.uid()));
create policy "read document_items" on public.document_items for select to authenticated
  using (exists (select 1 from documents d where d.doc_no = document_items.doc_no));

revoke all on public.documents, public.document_items, public.loans, public.doc_counters,
              public.profiles, public.models, public.stock_moves, public.requests, public.request_items
  from anon, authenticated;
grant select on public.documents, public.document_items, public.loans,
                public.profiles, public.models, public.stock_moves, public.requests, public.request_items
  to authenticated;

revoke all on function public.next_doc_no(text) from public, anon, authenticated;
revoke all on function public.handle_new_user() from public, anon, authenticated;
revoke all on function public.set_role(uuid,text)                              from public, anon;
revoke all on function public.set_perms(uuid,boolean,boolean,boolean,boolean,boolean,boolean,boolean) from public, anon;
grant execute on function public.set_perms(uuid,boolean,boolean,boolean,boolean,boolean,boolean,boolean) to authenticated;
grant execute on function public.can_billview() to authenticated;
grant execute on function public.is_admin(), public.can_request(), public.can_act(), public.can_actview(), public.act_editor() to authenticated;
revoke all on function public.profile_update(text,text)                        from public, anon;
revoke all on function public.admin_reset(text,text)                           from public, anon;
revoke all on function public.model_save(bigint,text,boolean,int,text)         from public, anon;
revoke all on function public.stock_adjust(bigint,text,int,text,text)          from public, anon;
revoke all on function public.req_create(text,text,text,text,text,jsonb)       from public, anon;
revoke all on function public.req_cancel(text,text)                            from public, anon;
revoke all on function public.req_fulfill(text,text,jsonb)                     from public, anon;
revoke all on function public.dev_return(text[],text,text,text[],text,text[],jsonb) from public, anon;
revoke all on function public.item_save(bigint,text,text,boolean,boolean,int,text) from public, anon;
revoke all on function public.item_serial_add(bigint,text[]) from public, anon;
revoke all on function public.item_serial_delete(bigint[])   from public, anon;
grant execute on function public.item_serial_add(bigint,text[]) to authenticated;
grant execute on function public.item_serial_delete(bigint[])   to authenticated;
grant execute on function public.item_save(bigint,text,text,boolean,boolean,int,text) to authenticated;
grant execute on function public.is_issuer()                                   to authenticated;
grant execute on function public.set_role(uuid,text)                           to authenticated;
grant execute on function public.profile_update(text,text)                     to authenticated;
grant execute on function public.admin_reset(text,text)                        to authenticated;
revoke all on function public.app_config()                                     from public;
revoke all on function public.set_allow_signup(boolean)                        from public, anon;
revoke all on function public.app_signup(text,text,text,text,text,jsonb)       from public;
revoke all on function public.admin_set_password(uuid,text)                    from public, anon;
revoke all on function public.my_set_password(text)                            from public, anon;
grant execute on function public.app_config()                                  to anon, authenticated;
grant execute on function public.app_signup(text,text,text,text,text,jsonb)    to anon, authenticated;
grant execute on function public.set_allow_signup(boolean)                     to authenticated;
grant execute on function public.admin_set_password(uuid,text)                 to authenticated;
grant execute on function public.my_set_password(text)                         to authenticated;
revoke all on public.app_settings from anon, authenticated;
revoke all on public.announcements from anon, authenticated;
grant select on public.announcements to authenticated;
revoke all on public.devices from anon, authenticated;
grant select on public.devices to authenticated;
revoke all on function public.model_avail()                                    from public, anon;
revoke all on function public.stock_receive(bigint,text[],text,text,text)     from public, anon;
revoke all on function public.stock_remove(text[],text,text)                   from public, anon;
grant execute on function public.model_avail()                                 to authenticated;
grant execute on function public.stock_receive(bigint,text[],text,text,text)  to authenticated;
grant execute on function public.stock_remove(text[],text,text)                to authenticated;
revoke all on public.activations from anon, authenticated;
grant select on public.activations to authenticated;
revoke all on function public.imei_info(text)                                  from public, anon;
revoke all on function public.act_add(text,bigint,text,text,text,text,timestamptz) from public, anon;
revoke all on function public.act_update(bigint,bigint,text,text,text,timestamptz) from public, anon;
revoke all on function public.act_access()                                     from public, anon;
revoke all on function public.act_set_access(text)                             from public, anon;
revoke all on function public.act_share_get()                                  from public, anon;
revoke all on function public.act_share_set(boolean,boolean)                   from public, anon;
revoke all on function public.act_public(text)                                 from public;
revoke all on function public.act_share_list()                                 from public, anon;
revoke all on function public.act_share_save(bigint,text,text[],boolean,boolean) from public, anon;
revoke all on function public.act_share_delete(bigint)                         from public, anon;
grant execute on function public.act_share_list()                              to authenticated;
grant execute on function public.act_share_save(bigint,text,text[],boolean,boolean) to authenticated;
grant execute on function public.act_share_delete(bigint)                      to authenticated;
revoke all on function public.act_delete_many(bigint[])                        from public, anon;
revoke all on function public.act_import(jsonb,text)                           from public, anon;
grant execute on function public.act_import(jsonb,text)                        to authenticated;
revoke all on function public.dev_edit(text,text,bigint,text)                  from public, anon;
revoke all on function public.dev_delete(text[],boolean,text)                  from public, anon;
revoke all on function public.act_delete(bigint)                               from public, anon;
grant execute on function public.imei_info(text)                               to authenticated;
grant execute on function public.act_add(text,bigint,text,text,text,text,timestamptz) to authenticated;
grant execute on function public.act_update(bigint,bigint,text,text,text,timestamptz) to authenticated;
grant execute on function public.act_access()                                  to authenticated;
grant execute on function public.act_set_access(text)                          to authenticated;
grant execute on function public.act_share_get()                               to authenticated;
grant execute on function public.act_share_set(boolean,boolean)                to authenticated;
grant execute on function public.act_public(text)                              to anon, authenticated;
revoke all on function public.act_public_check(text,bigint,boolean,text) from public;
grant execute on function public.act_public_check(text,bigint,boolean,text) to anon, authenticated;
grant execute on function public.act_delete_many(bigint[])                     to authenticated;
grant execute on function public.dev_edit(text,text,bigint,text)               to authenticated;
grant execute on function public.dev_delete(text[],boolean,text)               to authenticated;
grant execute on function public.act_delete(bigint)                            to authenticated;
revoke all on function public.ann_save(bigint,text,text,text,date,date,boolean,boolean,text) from public, anon;
revoke all on function public.ann_delete(bigint)                                             from public, anon;
grant execute on function public.ann_save(bigint,text,text,text,date,date,boolean,boolean,text) to authenticated;
grant execute on function public.ann_delete(bigint)                                             to authenticated;
revoke all on function public.ann_img_add(bigint,text) from public, anon;
revoke all on function public.ann_img_delete(bigint)    from public, anon;
grant execute on function public.ann_img_add(bigint,text) to authenticated;
grant execute on function public.ann_img_delete(bigint)    to authenticated;
grant execute on function public.model_save(bigint,text,boolean,int,text)      to authenticated;
grant execute on function public.stock_adjust(bigint,text,int,text,text)       to authenticated;
grant execute on function public.req_create(text,text,text,text,text,jsonb)    to authenticated;
grant execute on function public.req_cancel(text,text)                         to authenticated;
grant execute on function public.req_fulfill(text,text,jsonb)                  to authenticated;
grant execute on function public.dev_return(text[],text,text,text[],text,text[],jsonb) to authenticated;

-- ============ v5.0 บิลที่ไม่ถูกต้อง (เฉพาะผู้จ่ายเบิก) ============
create table if not exists public.bad_bills (
  id         bigint generated always as identity primary key,
  bill_date  date not null,
  bill_no    text,
  sales      text not null check (length(sales) between 1 and 120),
  category   text not null check (length(category) between 1 and 80),
  reason     text check (length(reason) <= 2000),
  by_name    text,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists bad_bills_date_idx on public.bad_bills(bill_date desc, id desc);
create table if not exists public.bill_images (
  id         bigint generated always as identity primary key,
  bill_id    bigint not null references public.bad_bills(id) on delete cascade,
  pos        int not null default 0,
  data       text not null check (data ~ '^data:image/(jpeg|png|webp);base64,' and length(data) <= 1500000),
  created_at timestamptz not null default now()
);
create index if not exists bill_images_bill_idx on public.bill_images(bill_id, pos, id);
insert into public.app_settings(key, value) values ('bill_cats',
  '["เอกสารไม่ครบ","ลายเซ็นไม่ครบ","ข้อมูลลูกค้าผิด","รุ่น/IMEI ผิด","ราคา/ยอดเงินผิด","อื่นๆ"]')
  on conflict (key) do nothing;

create or replace function public.bill_cats()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not can_billview() then raise exception 'ไม่มีสิทธิ์ดูบิลผิด'; end if;
  return coalesce((select value from app_settings where key = 'bill_cats'), '[]'::jsonb);
end $$;
create or replace function public.bill_cats_set(p_cats jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare v jsonb;
begin
  if not is_issuer() then raise exception 'เฉพาะผู้จ่ายเบิกเท่านั้น'; end if;
  select coalesce(jsonb_agg(distinct t), '[]'::jsonb) into v
    from (select left(btrim(x), 80) t from jsonb_array_elements_text(coalesce(p_cats, '[]')) x) s where t <> '';
  if jsonb_array_length(v) = 0 then raise exception 'ต้องมีหัวข้ออย่างน้อย 1 หัวข้อ'; end if;
  if jsonb_array_length(v) > 40 then raise exception 'หัวข้อมากเกินไป (สูงสุด 40)'; end if;
  -- คงลำดับที่ผู้ใช้ส่งมา
  select jsonb_agg(t order by min_i) into v from (
    select left(btrim(x), 80) t, min(i) min_i from jsonb_array_elements_text(p_cats) with ordinality a(x, i)
    where btrim(x) <> '' group by 1) s;
  insert into app_settings(key, value) values ('bill_cats', v) on conflict (key) do update set value = excluded.value;
end $$;

create or replace function public.bill_save(p_id bigint, p_date date, p_no text, p_sales text, p_cat text, p_reason text, p_by text)
returns bigint language plpgsql security definer set search_path = public as $$
declare v_id bigint;
begin
  if not is_issuer() then raise exception 'เฉพาะผู้จ่ายเบิกเท่านั้น'; end if;
  if p_date is null then raise exception 'กรุณาใส่วันที่บิล'; end if;
  if p_date > (now() at time zone 'Asia/Bangkok')::date + 1 then raise exception 'วันที่บิลอยู่ในอนาคต'; end if;
  if coalesce(btrim(p_sales), '') = '' then raise exception 'กรุณาใส่ชื่อเซลล์'; end if;
  if coalesce(btrim(p_cat), '') = '' then raise exception 'กรุณาเลือกหัวข้อที่ผิด'; end if;
  if btrim(p_cat) = 'อื่นๆ' and coalesce(btrim(p_reason), '') = '' then raise exception 'หัวข้อ “อื่นๆ” ต้องใส่รายละเอียดว่าผิดเพราะอะไร'; end if;
  if p_id is null then
    insert into bad_bills(bill_date, bill_no, sales, category, reason, by_name)
    values (p_date, nullif(btrim(p_no), ''), left(btrim(p_sales), 120), left(btrim(p_cat), 80), nullif(btrim(p_reason), ''), nullif(btrim(p_by), ''))
    returning id into v_id;
  else
    update bad_bills set bill_date = p_date, bill_no = nullif(btrim(p_no), ''), sales = left(btrim(p_sales), 120),
      category = left(btrim(p_cat), 80), reason = nullif(btrim(p_reason), ''), updated_at = now()
    where id = p_id returning id into v_id;
    if v_id is null then raise exception 'ไม่พบรายการนี้'; end if;
  end if;
  return v_id;
end $$;
create or replace function public.bill_delete(p_id bigint)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not is_issuer() then raise exception 'เฉพาะผู้จ่ายเบิกเท่านั้น'; end if;
  delete from bad_bills where id = p_id;
end $$;
create or replace function public.bill_img_add(p_bill bigint, p_data text)
returns bigint language plpgsql security definer set search_path = public as $$
declare v_id bigint; v_n int;
begin
  if not is_issuer() then raise exception 'เฉพาะผู้จ่ายเบิกเท่านั้น'; end if;
  if not exists (select 1 from bad_bills where id = p_bill) then raise exception 'ไม่พบรายการนี้'; end if;
  select count(*) into v_n from bill_images where bill_id = p_bill;
  if v_n >= 6 then raise exception 'ใส่รูปได้สูงสุด 6 รูปต่อรายการ'; end if;
  if coalesce(p_data, '') !~ '^data:image/(jpeg|png|webp);base64,' then raise exception 'ไฟล์รูปไม่ถูกต้อง'; end if;
  if length(p_data) > 1500000 then raise exception 'รูปใหญ่เกินไป'; end if;
  insert into bill_images(bill_id, pos, data) values (p_bill, v_n, p_data) returning id into v_id;
  return v_id;
end $$;
create or replace function public.bill_img_delete(p_id bigint)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not is_issuer() then raise exception 'เฉพาะผู้จ่ายเบิกเท่านั้น'; end if;
  delete from bill_images where id = p_id;
end $$;

alter table public.bad_bills enable row level security;
alter table public.bill_images enable row level security;
drop policy if exists "read bad_bills" on public.bad_bills;
create policy "read bad_bills" on public.bad_bills for select to authenticated using (can_billview());
drop policy if exists "read bill_images" on public.bill_images;
create policy "read bill_images" on public.bill_images for select to authenticated using (can_billview());
revoke all on public.bad_bills, public.bill_images from anon, authenticated;
grant select on public.bad_bills, public.bill_images to authenticated;
revoke all on function public.bill_cats() from public, anon;
revoke all on function public.bill_cats_set(jsonb) from public, anon;
revoke all on function public.bill_save(bigint,date,text,text,text,text,text) from public, anon;
revoke all on function public.bill_delete(bigint) from public, anon;
revoke all on function public.bill_img_add(bigint,text) from public, anon;
revoke all on function public.bill_img_delete(bigint) from public, anon;
grant execute on function public.bill_cats() to authenticated;
grant execute on function public.bill_cats_set(jsonb) to authenticated;
grant execute on function public.bill_save(bigint,date,text,text,text,text,text) to authenticated;
grant execute on function public.bill_delete(bigint) to authenticated;
grant execute on function public.bill_img_add(bigint,text) to authenticated;
grant execute on function public.bill_img_delete(bigint) to authenticated;

-- ============ v5.5 ติดตามหนี้สิน (ลูกค้าผ่อน / ใบหนี้ / รับชำระ) ============
-- สิทธิ์: ติ๊ก “ติดตามหนี้สิน” (ดู + บันทึก) · ผู้ดูแลระบบเห็นด้วย
alter table public.profiles add column if not exists can_debt boolean not null default false;
create or replace function public.can_debt()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select can_debt or is_admin from profiles where user_id = auth.uid()), false)
$$;

create table if not exists public.debt_customers (
  id              bigint generated always as identity primary key,
  code            text unique,
  name            text not null unique check (length(btrim(name)) between 1 and 160),
  contact_status  text,                -- ติดต่อได้ / ติดต่อไม่ได้
  account_status  text,                -- System lock / Not pay / ...
  contract_status text,                -- ปรับสัญญา / เกิน 3 งวด / ...
  pay_status      text,                -- ค้างชำระ / นัดชำระ
  phone           text,
  email           text,
  note            text check (length(note) <= 2000),
  credit_limit    numeric(14,2),
  created_by      uuid default auth.uid(),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create table if not exists public.debt_invoices (
  id          bigint generated always as identity primary key,
  inv_no      text not null unique check (length(btrim(inv_no)) between 1 and 60),
  inv_date    date not null,
  customer_id bigint not null references public.debt_customers(id) on delete restrict,
  description text,
  amount      numeric(14,2) not null check (amount >= 0),
  due_date    date,
  state       text not null default 'active' check (state in ('active','draft','cancelled')),
  note        text check (length(note) <= 2000),
  created_by  uuid default auth.uid(),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists debt_inv_cust_idx on public.debt_invoices(customer_id);
create table if not exists public.debt_payments (
  id          bigint generated always as identity primary key,
  ref         text,
  pay_date    date not null,
  invoice_id  bigint not null references public.debt_invoices(id) on delete restrict,
  amount      numeric(14,2) not null check (amount > 0),
  method      text,
  kind        text not null default 'pay' check (kind in ('pay','credit')),  -- รับเงิน / ลดหนี้
  note        text check (length(note) <= 1000),
  by_name     text,
  created_by  uuid default auth.uid(),
  created_at  timestamptz not null default now()
);
create index if not exists debt_pay_inv_idx on public.debt_payments(invoice_id, pay_date);
-- v5.6 ค่าปรับ (กรอกเอง · แยกจากยอดที่ตัดหนี้)
alter table public.debt_payments add column if not exists penalty numeric(12,2) not null default 0;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'debt_payments_penalty_chk') then
    alter table public.debt_payments add constraint debt_payments_penalty_chk check (penalty >= 0);
  end if;
end $$;
-- v5.6 โน้ตติดตามหนี้ (บันทึกการโทร/นัด/การคุย รายลูกค้า)
create table if not exists public.debt_notes (
  id          bigint generated always as identity primary key,
  customer_id bigint not null references public.debt_customers(id) on delete cascade,
  note        text not null check (length(btrim(note)) between 1 and 2000),
  by_name     text,
  created_by  uuid default auth.uid(),
  created_at  timestamptz not null default now()
);
create index if not exists debt_notes_cust_idx on public.debt_notes(customer_id, created_at desc);
insert into public.app_settings(key, value) values ('debt_lists', '{
  "contact":["ติดต่อได้","ติดต่อไม่ได้"],
  "account":["System lock","Not pay","ชำระยังไม่ดำเนินการ","pay sometimes"],
  "contract":["ปรับสัญญา","ไม่ปรับสัญญา","เกิน 3 งวด","เกิน 1 งวด","อยู่ระหว่างนัดล็อคเครื่อง"],
  "pay":["ค้างชำระ","นัดชำระ"],
  "method":["โอน","เงินสด","พร้อมเพย์","ชำระเซเว่น"]}') on conflict (key) do nothing;

create or replace function public.debt_lists()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not can_debt() then raise exception 'ไม่มีสิทธิ์ติดตามหนี้สิน'; end if;
  return coalesce((select value from app_settings where key = 'debt_lists'), '{}'::jsonb);
end $$;
create or replace function public.debt_lists_set(p jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare k text; v jsonb := '{}'::jsonb;
begin
  if not can_debt() then raise exception 'ไม่มีสิทธิ์ติดตามหนี้สิน'; end if;
  foreach k in array array['contact','account','contract','pay','method'] loop
    v := v || jsonb_build_object(k, coalesce((select jsonb_agg(t order by i) from (
      select left(btrim(x), 80) t, min(i) i from jsonb_array_elements_text(coalesce(p->k, '[]')) with ordinality a(x, i)
      where btrim(x) <> '' group by 1 limit 60) s), '[]'::jsonb));
  end loop;
  -- ข้อความทวงถาม (ใช้ {ชื่อ} {ยอด} {เลขที่} {วันครบกำหนด} {วันเกิน})
  v := v || jsonb_build_object('msg', left(coalesce(p->>'msg', (select value->>'msg' from app_settings where key = 'debt_lists'), ''), 2000));
  insert into app_settings(key, value) values ('debt_lists', v) on conflict (key) do update set value = excluded.value;
end $$;

-- รหัสลูกค้าอัตโนมัติ C-200, C-201, ...
create or replace function public.debt_next_code()
returns text language sql security definer set search_path = public as $$
  select 'C-' || lpad((greatest(199, coalesce(max(nullif(regexp_replace(code, '\D', '', 'g'), '')::int), 199)) + 1)::text, 3, '0')
  from debt_customers where code ~ '^C-\d+$'
$$;

create or replace function public.debt_cust_save(p jsonb)
returns bigint language plpgsql security definer set search_path = public as $$
declare v_id bigint := nullif(p->>'id', '')::bigint; v_name text := btrim(coalesce(p->>'name', ''));
begin
  if not can_debt() then raise exception 'ไม่มีสิทธิ์ติดตามหนี้สิน'; end if;
  if v_name = '' then raise exception 'กรุณาใส่ชื่อลูกค้า'; end if;
  if exists (select 1 from debt_customers where lower(name) = lower(v_name) and id is distinct from v_id) then raise exception 'มีชื่อลูกค้านี้แล้ว: %', v_name; end if;
  if v_id is null then
    insert into debt_customers(code, name, contact_status, account_status, contract_status, pay_status, phone, email, note, credit_limit)
    values (debt_next_code(), left(v_name, 160), nullif(btrim(p->>'contact_status'), ''), nullif(btrim(p->>'account_status'), ''), nullif(btrim(p->>'contract_status'), ''),
      nullif(btrim(p->>'pay_status'), ''), nullif(btrim(p->>'phone'), ''), nullif(btrim(p->>'email'), ''), nullif(btrim(p->>'note'), ''), nullif(p->>'credit_limit', '')::numeric)
    returning id into v_id;
  else
    update debt_customers set name = left(v_name, 160),
      contact_status = case when p ? 'contact_status' then nullif(btrim(p->>'contact_status'), '') else contact_status end,
      account_status = case when p ? 'account_status' then nullif(btrim(p->>'account_status'), '') else account_status end,
      contract_status = case when p ? 'contract_status' then nullif(btrim(p->>'contract_status'), '') else contract_status end,
      pay_status = case when p ? 'pay_status' then nullif(btrim(p->>'pay_status'), '') else pay_status end,
      phone = case when p ? 'phone' then nullif(btrim(p->>'phone'), '') else phone end,
      email = case when p ? 'email' then nullif(btrim(p->>'email'), '') else email end,
      note = case when p ? 'note' then nullif(btrim(p->>'note'), '') else note end,
      credit_limit = case when p ? 'credit_limit' then nullif(p->>'credit_limit', '')::numeric else credit_limit end,
      updated_at = now()
    where id = v_id;
    if not found then raise exception 'ไม่พบลูกค้า'; end if;
  end if;
  return v_id;
end $$;
create or replace function public.debt_cust_delete(p_id bigint)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not can_debt() then raise exception 'ไม่มีสิทธิ์ติดตามหนี้สิน'; end if;
  if exists (select 1 from debt_invoices where customer_id = p_id) then raise exception 'ลูกค้านี้มีใบหนี้แล้ว ลบไม่ได้ (ยกเลิกใบหนี้แทน)'; end if;
  delete from debt_customers where id = p_id;
end $$;

create or replace function public.debt_inv_save(p jsonb)
returns bigint language plpgsql security definer set search_path = public as $$
declare v_id bigint := nullif(p->>'id', '')::bigint; v_no text := btrim(coalesce(p->>'inv_no', '')); v_c bigint := nullif(p->>'customer_id', '')::bigint;
begin
  if not can_debt() then raise exception 'ไม่มีสิทธิ์ติดตามหนี้สิน'; end if;
  if v_no = '' then raise exception 'กรุณาใส่เลขที่ใบหนี้/สัญญา'; end if;
  if nullif(p->>'inv_date', '') is null then raise exception 'กรุณาใส่วันที่'; end if;
  if v_c is null or not exists (select 1 from debt_customers where id = v_c) then raise exception 'กรุณาเลือกลูกค้า'; end if;
  if coalesce(nullif(p->>'amount', '')::numeric, -1) < 0 then raise exception 'ยอดหนี้ไม่ถูกต้อง'; end if;
  if exists (select 1 from debt_invoices where inv_no = v_no and id is distinct from v_id) then raise exception 'เลขที่ % ซ้ำ', v_no; end if;
  if v_id is null then
    insert into debt_invoices(inv_no, inv_date, customer_id, description, amount, due_date, state, note)
    values (v_no, (p->>'inv_date')::date, v_c, nullif(btrim(p->>'description'), ''), (p->>'amount')::numeric, nullif(p->>'due_date', '')::date,
      coalesce(nullif(p->>'state', ''), 'active'), nullif(btrim(p->>'note'), ''))
    returning id into v_id;
  else
    update debt_invoices set inv_no = v_no, inv_date = (p->>'inv_date')::date, customer_id = v_c, description = nullif(btrim(p->>'description'), ''),
      amount = (p->>'amount')::numeric, due_date = nullif(p->>'due_date', '')::date, state = coalesce(nullif(p->>'state', ''), 'active'),
      note = nullif(btrim(p->>'note'), ''), updated_at = now()
    where id = v_id;
    if not found then raise exception 'ไม่พบใบหนี้'; end if;
  end if;
  return v_id;
end $$;
-- เลื่อนวันนัดชำระอย่างเดียว (ใช้บ่อยตอนโทรตาม)
create or replace function public.debt_inv_due(p_id bigint, p_due date, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not can_debt() then raise exception 'ไม่มีสิทธิ์ติดตามหนี้สิน'; end if;
  update debt_invoices set due_date = p_due, note = coalesce(nullif(btrim(p_note), ''), note), updated_at = now() where id = p_id;
  if not found then raise exception 'ไม่พบใบหนี้'; end if;
end $$;
create or replace function public.debt_inv_delete(p_id bigint)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not can_debt() then raise exception 'ไม่มีสิทธิ์ติดตามหนี้สิน'; end if;
  if exists (select 1 from debt_payments where invoice_id = p_id) then raise exception 'ใบนี้มีรับชำระแล้ว ลบไม่ได้ — เปลี่ยนสถานะเป็น “ยกเลิก” แทน'; end if;
  delete from debt_invoices where id = p_id;
end $$;

create or replace function public.debt_pay_save(p jsonb)
returns bigint language plpgsql security definer set search_path = public as $$
declare v_id bigint := nullif(p->>'id', '')::bigint; v_inv bigint := nullif(p->>'invoice_id', '')::bigint;
begin
  if not can_debt() then raise exception 'ไม่มีสิทธิ์ติดตามหนี้สิน'; end if;
  if v_inv is null or not exists (select 1 from debt_invoices where id = v_inv) then raise exception 'กรุณาเลือกใบหนี้'; end if;
  if nullif(p->>'pay_date', '') is null then raise exception 'กรุณาใส่วันที่รับ'; end if;
  if coalesce(nullif(p->>'amount', '')::numeric, 0) <= 0 then raise exception 'ยอดรับต้องมากกว่า 0'; end if;
  if v_id is null then
    insert into debt_payments(ref, pay_date, invoice_id, amount, penalty, method, kind, note, by_name)
    values (nullif(btrim(p->>'ref'), ''), (p->>'pay_date')::date, v_inv, (p->>'amount')::numeric, greatest(0, coalesce(nullif(p->>'penalty', '')::numeric, 0)),
      nullif(btrim(p->>'method'), ''), coalesce(nullif(p->>'kind', ''), 'pay'), nullif(btrim(p->>'note'), ''), nullif(btrim(p->>'by_name'), ''))
    returning id into v_id;
  else
    update debt_payments set ref = nullif(btrim(p->>'ref'), ''), pay_date = (p->>'pay_date')::date, invoice_id = v_inv, amount = (p->>'amount')::numeric,
      penalty = case when p ? 'penalty' then greatest(0, coalesce(nullif(p->>'penalty', '')::numeric, 0)) else penalty end,
      method = nullif(btrim(p->>'method'), ''), kind = coalesce(nullif(p->>'kind', ''), 'pay'), note = nullif(btrim(p->>'note'), '')
    where id = v_id;
    if not found then raise exception 'ไม่พบรายการรับชำระ'; end if;
  end if;
  return v_id;
end $$;
-- กรอกค่าปรับในตารางรับชำระ
create or replace function public.debt_pay_penalty(p_id bigint, p_penalty numeric)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not can_debt() then raise exception 'ไม่มีสิทธิ์ติดตามหนี้สิน'; end if;
  if coalesce(p_penalty, 0) < 0 then raise exception 'ค่าปรับต้องไม่ติดลบ'; end if;
  if coalesce(p_penalty, 0) > 1000000 then raise exception 'ค่าปรับมากเกินไป'; end if;
  update debt_payments set penalty = coalesce(p_penalty, 0) where id = p_id;
  if not found then raise exception 'ไม่พบรายการรับชำระ'; end if;
end $$;
create or replace function public.debt_note_add(p_customer bigint, p_note text, p_by text default null)
returns bigint language plpgsql security definer set search_path = public as $$
declare v_id bigint;
begin
  if not can_debt() then raise exception 'ไม่มีสิทธิ์ติดตามหนี้สิน'; end if;
  if coalesce(btrim(p_note), '') = '' then raise exception 'กรุณาพิมพ์โน้ต'; end if;
  if not exists (select 1 from debt_customers where id = p_customer) then raise exception 'ไม่พบลูกค้า'; end if;
  insert into debt_notes(customer_id, note, by_name) values (p_customer, left(btrim(p_note), 2000), nullif(btrim(p_by), '')) returning id into v_id;
  return v_id;
end $$;
create or replace function public.debt_note_delete(p_id bigint)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not can_debt() then raise exception 'ไม่มีสิทธิ์ติดตามหนี้สิน'; end if;
  delete from debt_notes where id = p_id and (created_by = auth.uid() or is_admin());
  if not found then raise exception 'ลบได้เฉพาะโน้ตที่ตัวเองบันทึก'; end if;
end $$;
create or replace function public.debt_pay_delete(p_id bigint)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not can_debt() then raise exception 'ไม่มีสิทธิ์ติดตามหนี้สิน'; end if;
  delete from debt_payments where id = p_id;
end $$;

-- นำเข้าจากไฟล์ Excel ระบบลูกหนี้ (ทำซ้ำได้ ไม่สร้างซ้ำ: ลูกค้าตามชื่อ · ใบตามเลขที่ · รับชำระตาม อ้างอิง+วันที่+ใบ+ยอด)
create or replace function public.debt_import(p jsonb, p_by text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r jsonb; v_c bigint; v_i bigint; nc int := 0; uc int := 0; ni int := 0; ui int := 0; np int := 0; sp int := 0; bad jsonb := '[]'::jsonb; v_code text;
begin
  if not can_debt() then raise exception 'ไม่มีสิทธิ์ติดตามหนี้สิน'; end if;
  if jsonb_array_length(coalesce(p->'customers', '[]')) + jsonb_array_length(coalesce(p->'invoices', '[]')) + jsonb_array_length(coalesce(p->'payments', '[]')) > 20000 then
    raise exception 'ข้อมูลมากเกินไปต่อครั้ง'; end if;
  for r in select * from jsonb_array_elements(coalesce(p->'customers', '[]')) loop
    continue when coalesce(btrim(r->>'name'), '') = '';
    select id into v_c from debt_customers where lower(name) = lower(btrim(r->>'name'));
    v_code := nullif(btrim(r->>'code'), '');
    if v_code is not null and exists (select 1 from debt_customers where code = v_code and id is distinct from v_c) then v_code := null; end if;
    if v_c is null then
      insert into debt_customers(code, name, contact_status, account_status, contract_status, pay_status, phone, email, note, credit_limit)
      values (coalesce(v_code, debt_next_code()), left(btrim(r->>'name'), 160), nullif(btrim(r->>'contact_status'), ''), nullif(btrim(r->>'account_status'), ''),
        nullif(btrim(r->>'contract_status'), ''), nullif(btrim(r->>'pay_status'), ''), nullif(btrim(r->>'phone'), ''), nullif(btrim(r->>'email'), ''),
        left(nullif(btrim(r->>'note'), ''), 2000), nullif(r->>'credit_limit', '')::numeric);
      nc := nc + 1;
    else
      update debt_customers set code = coalesce(code, v_code),
        contact_status = coalesce(nullif(btrim(r->>'contact_status'), ''), contact_status), account_status = coalesce(nullif(btrim(r->>'account_status'), ''), account_status),
        contract_status = coalesce(nullif(btrim(r->>'contract_status'), ''), contract_status), pay_status = coalesce(nullif(btrim(r->>'pay_status'), ''), pay_status),
        phone = coalesce(nullif(btrim(r->>'phone'), ''), phone), email = coalesce(nullif(btrim(r->>'email'), ''), email),
        note = coalesce(left(nullif(btrim(r->>'note'), ''), 2000), note), updated_at = now() where id = v_c;
      uc := uc + 1;
    end if;
  end loop;
  for r in select * from jsonb_array_elements(coalesce(p->'invoices', '[]')) loop
    continue when coalesce(btrim(r->>'inv_no'), '') = '';
    select id into v_c from debt_customers where lower(name) = lower(btrim(coalesce(r->>'customer', '')));
    if v_c is null then
      if btrim(coalesce(r->>'customer', '')) = '' then bad := bad || jsonb_build_object('type', 'ใบหนี้', 'key', r->>'inv_no', 'why', 'ไม่มีชื่อลูกค้า'); continue; end if;
      insert into debt_customers(code, name) values (debt_next_code(), left(btrim(r->>'customer'), 160)) returning id into v_c; nc := nc + 1;
    end if;
    -- วันที่ออกผิดรูป (ปีก่อน 1990) → ใช้วันครบกำหนดแทน
    if nullif(r->>'inv_date', '') is not null and extract(year from (r->>'inv_date')::date) < 1990 then
      r := jsonb_set(r, '{inv_date}', coalesce(to_jsonb(nullif(r->>'due_date', '')), 'null'::jsonb));
    end if;
    if nullif(r->>'inv_date', '') is null or nullif(r->>'amount', '') is null then
      bad := bad || jsonb_build_object('type', 'ใบหนี้', 'key', r->>'inv_no', 'why', 'ไม่มีวันที่หรือยอด'); continue; end if;
    select id into v_i from debt_invoices where inv_no = btrim(r->>'inv_no');
    if v_i is null then
      insert into debt_invoices(inv_no, inv_date, customer_id, description, amount, due_date, state, note)
      values (btrim(r->>'inv_no'), (r->>'inv_date')::date, v_c, nullif(btrim(r->>'description'), ''), (r->>'amount')::numeric, nullif(r->>'due_date', '')::date,
        coalesce(nullif(r->>'state', ''), 'active'), left(nullif(btrim(r->>'note'), ''), 2000));
      ni := ni + 1;
    else
      update debt_invoices set inv_date = (r->>'inv_date')::date, customer_id = v_c, description = coalesce(nullif(btrim(r->>'description'), ''), description),
        amount = (r->>'amount')::numeric, due_date = coalesce(nullif(r->>'due_date', '')::date, due_date), state = coalesce(nullif(r->>'state', ''), state),
        note = coalesce(left(nullif(btrim(r->>'note'), ''), 2000), note), updated_at = now() where id = v_i;
      ui := ui + 1;
    end if;
  end loop;
  for r in select * from jsonb_array_elements(coalesce(p->'payments', '[]')) loop
    select id into v_i from debt_invoices where inv_no = btrim(coalesce(r->>'inv_no', ''));
    if v_i is null then bad := bad || jsonb_build_object('type', 'รับชำระ', 'key', coalesce(r->>'ref', '') || ' ' || coalesce(r->>'inv_no', ''), 'why', 'ไม่พบเลขที่ใบหนี้'); continue; end if;
    if nullif(r->>'pay_date', '') is null or coalesce(nullif(r->>'amount', '')::numeric, 0) <= 0 then
      bad := bad || jsonb_build_object('type', 'รับชำระ', 'key', coalesce(r->>'ref', ''), 'why', 'ไม่มีวันที่หรือยอด'); continue; end if;
    if exists (select 1 from debt_payments where invoice_id = v_i and pay_date = (r->>'pay_date')::date and amount = (r->>'amount')::numeric
               and coalesce(ref, '') = coalesce(nullif(btrim(r->>'ref'), ''), '')) then sp := sp + 1; continue; end if;
    insert into debt_payments(ref, pay_date, invoice_id, amount, penalty, method, kind, note, by_name)
    values (nullif(btrim(r->>'ref'), ''), (r->>'pay_date')::date, v_i, (r->>'amount')::numeric, greatest(0, coalesce(nullif(r->>'penalty', '')::numeric, 0)), nullif(btrim(r->>'method'), ''),
      coalesce(nullif(r->>'kind', ''), 'pay'), left(nullif(btrim(r->>'note'), ''), 1000), nullif(btrim(p_by), ''));
    np := np + 1;
  end loop;
  return jsonb_build_object('cust_new', nc, 'cust_upd', uc, 'inv_new', ni, 'inv_upd', ui, 'pay_new', np, 'pay_skip', sp, 'bad', bad);
end $$;

alter table public.debt_customers enable row level security;
alter table public.debt_invoices enable row level security;
alter table public.debt_payments enable row level security;
alter table public.debt_notes enable row level security;
drop policy if exists "read debt_notes" on public.debt_notes;
create policy "read debt_notes" on public.debt_notes for select to authenticated using (can_debt());
revoke all on public.debt_notes from anon, authenticated;
grant select on public.debt_notes to authenticated;
drop policy if exists "read debt_customers" on public.debt_customers;
create policy "read debt_customers" on public.debt_customers for select to authenticated using (can_debt());
drop policy if exists "read debt_invoices" on public.debt_invoices;
create policy "read debt_invoices" on public.debt_invoices for select to authenticated using (can_debt());
drop policy if exists "read debt_payments" on public.debt_payments;
create policy "read debt_payments" on public.debt_payments for select to authenticated using (can_debt());
revoke all on public.debt_customers, public.debt_invoices, public.debt_payments from anon, authenticated;
grant select on public.debt_customers, public.debt_invoices, public.debt_payments to authenticated;
do $$ declare f text; begin
  foreach f in array array['can_debt()','debt_lists()','debt_lists_set(jsonb)','debt_next_code()','debt_cust_save(jsonb)','debt_cust_delete(bigint)',
    'debt_inv_save(jsonb)','debt_inv_due(bigint,date,text)','debt_inv_delete(bigint)','debt_pay_save(jsonb)','debt_pay_delete(bigint)','debt_import(jsonb,text)',
    'debt_pay_penalty(bigint,numeric)','debt_note_add(bigint,text,text)','debt_note_delete(bigint)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

notify pgrst, 'reload schema';
