export const USE_DEMO_CLOCK = true;
export const DEMO_NOW = '2026-11-28T10:00:00+05:30';

export function getNow(): Date {
  return USE_DEMO_CLOCK ? new Date(DEMO_NOW) : new Date();
}

export const DEMO_ACCOUNTS = {
  shopper: 'shopper@realroots.demo',
  farmer: 'farmer@realroots.demo',
  support: 'support@realroots.demo',
  admin: 'admin@realroots.demo',
} as const;

export type DemoRole = 'shopper' | 'farmer' | 'support';

export const DEMO_DEFAULT_PASSWORD = '$upaBase@123';

export interface DemoProfileAccount {
  profileId: string;
  fullName: string;
  role: 'shopper' | 'farmer' | 'support' | 'admin';
  email: string;
  subtitle: string;
  isPrimary?: boolean;
}

export const DEMO_PROFILES: DemoProfileAccount[] = [
  {
    profileId: 'p_s001',
    fullName: 'Asha Nair',
    role: 'shopper',
    email: 'shopper@realroots.demo',
    subtitle: 'Primary Shopper · Seeded orders',
    isPrimary: true,
  },
  {
    profileId: 'p_s002',
    fullName: 'Kiran Shah',
    role: 'shopper',
    email: 'kiran.shah@realroots.demo',
    subtitle: 'Shopper · p_s002',
  },
  {
    profileId: 'p_s003',
    fullName: 'Neha Iyer',
    role: 'shopper',
    email: 'neha.iyer@realroots.demo',
    subtitle: 'Shopper · p_s003',
  },
  {
    profileId: 'p_s004',
    fullName: 'Arjun Menon',
    role: 'shopper',
    email: 'arjun.menon@realroots.demo',
    subtitle: 'Shopper · p_s004',
  },
  {
    profileId: 'p_s005',
    fullName: 'Divya Rao',
    role: 'shopper',
    email: 'divya.rao@realroots.demo',
    subtitle: 'Shopper · p_s005',
  },
  {
    profileId: 'p_f001',
    fullName: 'Anita Rao',
    role: 'farmer',
    email: 'farmer@realroots.demo',
    subtitle: 'Green Valley Farm · Verified',
    isPrimary: true,
  },
  {
    profileId: 'p_f002',
    fullName: 'Ravi Kumar',
    role: 'farmer',
    email: 'ravi.kumar@realroots.demo',
    subtitle: 'Sahaja Organics · Verified',
  },
  {
    profileId: 'p_f003',
    fullName: 'Meena Farms',
    role: 'farmer',
    email: 'meena.farms@realroots.demo',
    subtitle: 'Earth Basket Farm · Verified',
  },
  {
    profileId: 'p_f004',
    fullName: 'Kisan Fresh Farm',
    role: 'farmer',
    email: 'kisan.fresh@realroots.demo',
    subtitle: 'Kisan Fresh Farm · Pending',
  },
  {
    profileId: 'p_sup001',
    fullName: 'Real Roots Support',
    role: 'support',
    email: 'support@realroots.demo',
    subtitle: 'Support Desk · p_sup001',
    isPrimary: true,
  },
  {
    profileId: 'p_admin001',
    fullName: 'Real Roots Admin',
    role: 'admin',
    email: 'admin@realroots.demo',
    subtitle: 'Admin & Support · p_admin001',
  },
];

function escapeSqlLiteral(value: string): string {
  return value.replace(/'/g, "''");
}

export const SUPABASE_AI_RPC_SQL = `create or replace function public.create_draft_guide(
  p_batch_id text,
  p_content_json jsonb,
  p_draft_text text,
  p_comparison_summary text,
  p_shelf_life_days int,
  p_storage_instructions text,
  p_model text default 'gemini-4-hydrogen',
  p_redraft_reason text default null
) returns text
language plpgsql security definer set search_path = public as $rr_dg$
declare
  v_max_ver int;
  v_prev_id text;
  v_guide_id text;
begin
  if not public.owns_farm(public.batch_farm(p_batch_id)) then
    raise exception 'not_allowed';
  end if;

  select coalesce(max(version), 0) into v_max_ver
  from public.expectation_guides where batch_id = p_batch_id;

  select id into v_prev_id
  from public.expectation_guides
  where batch_id = p_batch_id and status = 'draft'
  order by version desc limit 1;

  if v_prev_id is not null then
    update public.expectation_guides set status = 'superseded' where id = v_prev_id;
    insert into public.guide_approvals (id, guide_id, reviewer_profile_id, action, comment)
    values (public.new_id('approval'), v_prev_id, public.current_profile_id(), 'redraft_requested', coalesce(nullif(trim(p_redraft_reason), ''), 'Farmer requested a new draft.'));
  end if;

  insert into public.expectation_guides (
    id, batch_id, version, status, content_json, draft_text, comparison_summary,
    shelf_life_days, storage_instructions, generated_by_model, generated_at,
    redraft_reason, previous_guide_id
  ) values (
    public.new_id('guide'), p_batch_id, v_max_ver + 1, 'draft', coalesce(p_content_json, '{}'::jsonb), p_draft_text, p_comparison_summary,
    least(30, greatest(1, coalesce(p_shelf_life_days, 5))), p_storage_instructions, p_model, now(),
    p_redraft_reason, v_prev_id
  )
  returning id into v_guide_id;

  insert into public.ai_runs (id, workflow_name, entity_type, entity_id, model, status, input_reference, output_reference)
  values (public.new_id('run'), 'expectation_guide', 'guide', v_guide_id, p_model, 'succeeded',
    jsonb_build_object('batch_id', p_batch_id, 'redraft_reason', p_redraft_reason),
    jsonb_build_object('guide_id', v_guide_id, 'version', v_max_ver + 1));

  return v_guide_id;
end $rr_dg$;
revoke all on function public.create_draft_guide(text, jsonb, text, text, int, text, text, text) from public, anon;
grant execute on function public.create_draft_guide(text, jsonb, text, text, int, text, text, text) to authenticated;

create or replace function public.record_support_turn(
  p_conversation_id text,
  p_shopper_text text,
  p_pii_detected boolean,
  p_pii_types text,
  p_assistant_text text,
  p_source_line text,
  p_model text default 'gemini-4-hydrogen',
  p_latency_ms int default 0,
  p_handoff_needed boolean default false,
  p_handoff_category text default 'other',
  p_handoff_reason text default null,
  p_handoff_summary text default null,
  p_order_id text default null,
  p_delivery_photo_ref text default null,
  p_ai_status text default 'succeeded'
) returns text
language plpgsql security definer set search_path = public as $rr_st$
declare
  v_ticket_id text;
  v_cat text;
begin
  if not public.owns_conversation(p_conversation_id) then
    raise exception 'not_allowed';
  end if;

  insert into public.support_messages (id, conversation_id, sender_type, message_text_redacted, pii_detected, pii_types)
  values (public.new_id('msg'), p_conversation_id, 'shopper', p_shopper_text, coalesce(p_pii_detected, false), p_pii_types);

  insert into public.support_messages (id, conversation_id, sender_type, message_text_redacted, model_used, source_line, response_latency_ms)
  values (public.new_id('msg'), p_conversation_id, 'assistant', p_assistant_text, p_model, p_source_line, p_latency_ms);

  if coalesce(p_handoff_needed, false) then
    v_cat := case when p_handoff_category in ('appearance','delivery','shelf_life','refund','other') then p_handoff_category else 'other' end;
    insert into public.support_tickets (id, conversation_id, order_id, category, reason, case_summary, delivery_photo_ref, status)
    values (public.new_id('ticket'), p_conversation_id, p_order_id, v_cat, coalesce(p_handoff_reason, 'Human review requested'), left(coalesce(p_handoff_summary, p_shopper_text), 240), p_delivery_photo_ref, 'open')
    returning id into v_ticket_id;

    update public.support_conversations set status = 'handed_off' where id = p_conversation_id;
  end if;

  insert into public.ai_runs (id, workflow_name, entity_type, entity_id, model, status, latency_ms)
  values (public.new_id('run'), 'support_chat', 'conversation', p_conversation_id, p_model,
    case when p_ai_status in ('succeeded','failed','blocked') then p_ai_status else 'succeeded' end,
    p_latency_ms);

  return v_ticket_id;
end $rr_st$;
revoke all on function public.record_support_turn(text, text, boolean, text, text, text, text, int, boolean, text, text, text, text, text, text) from public, anon;
grant execute on function public.record_support_turn(text, text, boolean, text, text, text, text, int, boolean, text, text, text, text, text, text) to authenticated;

create or replace function public.save_recommendations(p_items jsonb) returns void
language plpgsql security definer set search_path = public as $rr_rec$
declare
  v_pid text;
begin
  v_pid := public.current_profile_id();
  if v_pid is null then
    raise exception 'not_signed_in';
  end if;
  delete from public.recommendations where profile_id = v_pid and type = 'seasonal';
  insert into public.recommendations (id, profile_id, batch_id, reason, type)
  select public.new_id('rec'), v_pid, x.batch_id, x.reason, 'seasonal'
  from jsonb_to_recordset(coalesce(p_items, '[]'::jsonb)) as x(batch_id text, reason text)
  where exists (select 1 from public.batches b where b.id = x.batch_id);
end $rr_rec$;
revoke all on function public.save_recommendations(jsonb) from public, anon;
grant execute on function public.save_recommendations(jsonb) to authenticated;`;

export function buildDemoSetupSql(
  password: string = DEMO_DEFAULT_PASSWORD,
  syncExistingPasswords = true
): string {
  const effectivePassword = password.trim() ? password : DEMO_DEFAULT_PASSWORD;
  const escapedPw = escapeSqlLiteral(effectivePassword);
  const pwUpdateExpr = syncExistingPasswords
    ? 'v_pw_hash'
    : "coalesce(nullif(encrypted_password, ''), v_pw_hash)";

  return `create extension if not exists pgcrypto;

create or replace function public.new_id(prefix text) returns text
language sql volatile as $rr_nid$
  select prefix || '_' || substr(md5(gen_random_uuid()::text), 1, 8)
$rr_nid$;

-- ---------- Ensure all Real Roots tables exist (safe on partial or CSV-imported schemas) ----------
create table if not exists public.profiles (
  id text primary key default public.new_id('p'),
  auth_user_id uuid unique,
  full_name text,
  role text not null default 'shopper',
  phone_redacted text,
  created_at timestamptz not null default now()
);

create table if not exists public.farms (
  id text primary key default public.new_id('farm'),
  owner_profile_id text not null,
  name text not null,
  location text,
  verification_status text not null default 'pending',
  verification_reference text,
  created_at timestamptz not null default now()
);

create table if not exists public.products (
  id text primary key,
  name text not null,
  category text not null,
  unit text not null,
  description text,
  active boolean not null default true
);

create table if not exists public.supermarket_standards (
  id text primary key,
  product_id text not null,
  standard_text text not null,
  reference_source text,
  reference_uri text,
  version text default 'v1',
  active boolean not null default true,
  approved_by text
);

create table if not exists public.batches (
  id text primary key default public.new_id('batch'),
  farm_id text not null,
  product_id text not null,
  batch_code text not null,
  harvest_date date not null,
  available_from date,
  stock_qty numeric not null default 0,
  farmer_notes text,
  status text not null default 'draft',
  illustrative_data boolean not null default true,
  price numeric not null,
  created_at timestamptz not null default now()
);

create table if not exists public.batch_photos (
  id text primary key default public.new_id('photo'),
  batch_id text not null,
  storage_path text not null,
  caption text,
  is_primary boolean not null default false,
  photo_quality text not null default 'good',
  created_at timestamptz not null default now()
);

create table if not exists public.expectation_guides (
  id text primary key default public.new_id('guide'),
  batch_id text not null,
  version int not null default 1,
  status text not null default 'draft',
  content_json jsonb not null default '{}'::jsonb,
  draft_text text,
  comparison_summary text,
  shelf_life_days int,
  storage_instructions text,
  generated_by_model text,
  generated_at timestamptz,
  approved_at timestamptz,
  published_at timestamptz,
  created_at timestamptz not null default now(),
  redraft_reason text,
  previous_guide_id text
);

create table if not exists public.guide_approvals (
  id text primary key default public.new_id('approval'),
  guide_id text not null,
  reviewer_profile_id text,
  action text not null,
  edited_content_json jsonb,
  comment text,
  created_at timestamptz not null default now()
);

create table if not exists public.orders (
  id text primary key default public.new_id('order'),
  shopper_profile_id text not null,
  status text not null default 'placed',
  delivery_date date,
  delivery_slot text,
  delivery_area text,
  delivery_fee numeric not null default 0,
  total_amount numeric not null default 0,
  guide_shown_at_checkout timestamptz,
  rejection_reason text,
  refund_status text not null default 'none',
  created_at timestamptz not null default now(),
  guide_exposure text default 'with_guide',
  refund_amount numeric,
  refund_reason text,
  refund_decided_by text,
  refund_decided_at timestamptz
);

create table if not exists public.order_items (
  id text primary key default public.new_id('item'),
  order_id text not null,
  batch_id text not null,
  quantity numeric not null,
  unit_price numeric not null,
  guide_shown boolean not null default false,
  guide_id text,
  created_at timestamptz not null default now()
);

create table if not exists public.support_conversations (
  id text primary key default public.new_id('conv'),
  shopper_profile_id text not null,
  order_id text,
  batch_id text,
  status text not null default 'open',
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  shopper_rating int,
  rating_comment text
);

create table if not exists public.support_messages (
  id text primary key default public.new_id('msg'),
  conversation_id text not null,
  sender_type text not null,
  message_text_redacted text not null,
  pii_detected boolean not null default false,
  pii_types text,
  model_used text,
  source_line text,
  created_at timestamptz not null default now(),
  response_latency_ms int
);

create table if not exists public.support_tickets (
  id text primary key default public.new_id('ticket'),
  conversation_id text,
  order_id text,
  order_item_id text,
  category text not null default 'other',
  reason text,
  case_summary text,
  issue_type text,
  affected_quantity numeric,
  delivery_photo_ref text,
  status text not null default 'open',
  resolved_by text,
  response_time_seconds int,
  resolution_time_seconds int,
  created_at timestamptz not null default now(),
  assigned_to text,
  resolved_at timestamptz,
  resolution_notes text
);

create table if not exists public.policies_db (
  id text primary key default public.new_id('policy'),
  policy_id text not null unique,
  policy_type text,
  policy_area text,
  version text default 'v0.2',
  content_text text not null,
  active boolean not null default true,
  mapped_refund_rules text
);

create table if not exists public.refund_rules (
  rule_id text primary key,
  area text,
  rule text not null,
  policy_ref text
);

create table if not exists public.faqs (
  id text primary key,
  question text not null,
  answer text not null,
  category text,
  active boolean not null default true,
  source_reference text
);

create table if not exists public.ai_runs (
  id text primary key default public.new_id('run'),
  workflow_name text not null,
  entity_type text,
  entity_id text,
  model text,
  status text not null default 'succeeded',
  input_reference jsonb,
  output_reference jsonb,
  latency_ms int,
  error_code text,
  created_at timestamptz not null default now()
);

create table if not exists public.event_log (
  id text primary key default public.new_id('event'),
  event_name text not null,
  profile_id text,
  entity_type text,
  entity_id text,
  metadata jsonb default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.metrics_reports (
  id text primary key,
  period_start date,
  period_end date,
  report_type text,
  metrics_json jsonb not null,
  insights_text text,
  generated_by_model text,
  created_at timestamptz not null default now()
);

create table if not exists public.shopper_preferences (
  id text primary key default public.new_id('pref'),
  profile_id text not null unique,
  location text default 'Delhi',
  produce_preferences text,
  updated_at timestamptz not null default now()
);

create table if not exists public.recommendations (
  id text primary key default public.new_id('rec'),
  profile_id text not null,
  batch_id text not null,
  reason text,
  type text not null default 'seasonal',
  generated_at timestamptz not null default now()
);

create table if not exists public.privacy_consents (
  id text primary key default public.new_id('consent'),
  profile_id text not null,
  consent_type text not null default 'privacy_notice',
  consent_status text not null default 'accepted',
  version text not null default 'v0.1',
  consented_at timestamptz not null default now(),
  withdrawn_at timestamptz
);

create table if not exists public.pilot_survey (
  id text primary key,
  shopper_profile_id text,
  expectations_score int,
  repeat_intent int,
  satisfaction_rating int,
  comments text,
  survey_date date
);

create table if not exists public.unit_economics (
  scenario text primary key,
  order_value numeric,
  farm_share numeric,
  delivery_fee numeric,
  platform_fee numeric,
  support_cost numeric,
  estimated_contribution numeric,
  label text default 'Assumption'
);

create table if not exists public.scale_up_costs (
  phase text primary key,
  scope text,
  estimated_monthly_cost numeric,
  drivers text,
  status text
);

do $rr_cols$
begin
  alter table public.expectation_guides add column if not exists redraft_reason text;
  alter table public.expectation_guides add column if not exists previous_guide_id text;
  alter table public.batches add column if not exists illustrative_data boolean not null default true;

  alter table public.profiles alter column id set default public.new_id('p');
  alter table public.farms alter column id set default public.new_id('farm');
  alter table public.batches alter column id set default public.new_id('batch');
  alter table public.batch_photos alter column id set default public.new_id('photo');
  alter table public.expectation_guides alter column id set default public.new_id('guide');
  alter table public.guide_approvals alter column id set default public.new_id('approval');
  alter table public.orders alter column id set default public.new_id('order');
  alter table public.order_items alter column id set default public.new_id('item');
  alter table public.support_conversations alter column id set default public.new_id('conv');
  alter table public.support_messages alter column id set default public.new_id('msg');
  alter table public.support_tickets alter column id set default public.new_id('ticket');
  alter table public.policies_db alter column id set default public.new_id('policy');
  alter table public.ai_runs alter column id set default public.new_id('run');
  alter table public.event_log alter column id set default public.new_id('event');
  alter table public.shopper_preferences alter column id set default public.new_id('pref');
  alter table public.recommendations alter column id set default public.new_id('rec');
  alter table public.privacy_consents alter column id set default public.new_id('consent');
exception when others then null;
end $rr_cols$;

do $rr_idx$
begin
  create unique index if not exists one_approved_guide_per_batch on public.expectation_guides(batch_id) where status = 'approved';
exception when others then null;
end $rr_idx$;

-- ---------- Helper & business-rule functions (safe for uuid or text auth_user_id) ----------
create or replace function public.current_profile_id() returns text
language sql stable security definer set search_path = public as $rr_cpid$
  select id from public.profiles where auth_user_id::text = auth.uid()::text limit 1
$rr_cpid$;

create or replace function public.current_app_role() returns text
language sql stable security definer set search_path = public as $rr_car$
  select role from public.profiles where auth_user_id::text = auth.uid()::text limit 1
$rr_car$;

create or replace function public.is_support() returns boolean
language sql stable security definer set search_path = public as $rr_sup$
  select coalesce(public.current_app_role() in ('support','admin'), false)
$rr_sup$;

create or replace function public.owns_farm(p_farm_id text) returns boolean
language sql stable security definer set search_path = public as $rr_of$
  select exists (select 1 from public.farms f where f.id = p_farm_id and f.owner_profile_id = public.current_profile_id())
$rr_of$;

create or replace function public.batch_farm(p_batch_id text) returns text
language sql stable security definer set search_path = public as $rr_bf$
  select farm_id from public.batches where id = p_batch_id
$rr_bf$;

create or replace function public.has_approved_guide(p_batch_id text) returns boolean
language sql stable security definer set search_path = public as $rr_hag$
  select exists (select 1 from public.expectation_guides g where g.batch_id = p_batch_id and lower(trim(g.status)) = 'approved')
$rr_hag$;

create or replace function public.order_has_my_farm(p_order_id text) returns boolean
language sql stable security definer set search_path = public as $rr_ohmf$
  select exists (select 1 from public.order_items oi join public.batches b on b.id = oi.batch_id
                 where oi.order_id = p_order_id and public.owns_farm(b.farm_id))
$rr_ohmf$;

create or replace function public.owns_order(p_order_id text) returns boolean
language sql stable security definer set search_path = public as $rr_oo$
  select exists (select 1 from public.orders o where o.id = p_order_id and o.shopper_profile_id = public.current_profile_id())
$rr_oo$;

create or replace function public.owns_conversation(p_conv_id text) returns boolean
language sql stable security definer set search_path = public as $rr_oc$
  select exists (select 1 from public.support_conversations c where c.id = p_conv_id and c.shopper_profile_id = public.current_profile_id())
$rr_oc$;

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $rr_hnu$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'profiles' and column_name = 'auth_user_id' and data_type = 'uuid'
  ) then
    execute 'insert into public.profiles (id, auth_user_id, full_name, role) values ($1, $2, $3, $4) on conflict (id) do nothing'
      using 'p_' || substr(md5(new.id::text), 1, 8),
            new.id,
            coalesce(new.raw_user_meta_data->>'full_name', split_part(new.email, '@', 1)),
            case when new.raw_user_meta_data->>'role' = 'farmer' then 'farmer' else 'shopper' end;
  else
    execute 'insert into public.profiles (id, auth_user_id, full_name, role) values ($1, $2, $3, $4) on conflict (id) do nothing'
      using 'p_' || substr(md5(new.id::text), 1, 8),
            new.id::text,
            coalesce(new.raw_user_meta_data->>'full_name', split_part(new.email, '@', 1)),
            case when new.raw_user_meta_data->>'role' = 'farmer' then 'farmer' else 'shopper' end;
  end if;
  return new;
end $rr_hnu$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
for each row execute function public.handle_new_user();

create or replace function public.log_event(p_name text, p_entity_type text default null, p_entity_id text default null, p_metadata jsonb default '{}'::jsonb)
returns void language sql security definer set search_path = public as $rr_le$
  insert into public.event_log (id, event_name, profile_id, entity_type, entity_id, metadata)
  values (public.new_id('event'), p_name, public.current_profile_id(), p_entity_type, p_entity_id, coalesce(p_metadata, '{}'::jsonb))
$rr_le$;

create or replace function public.next_batch_code(p_farm_id text, p_product_id text, p_harvest_date date) returns text
language plpgsql security definer set search_path = public as $rr_nbc$
declare pcode text; fnum text; seq int;
begin
  if not public.owns_farm(p_farm_id) then raise exception 'not_allowed'; end if;
  select upper(substr(regexp_replace(name, '[^A-Za-z]', '', 'g'), 1, 3)) into pcode from public.products where id = p_product_id;
  pcode := coalesce(nullif(pcode, ''), 'PRO');
  fnum := lpad(coalesce(nullif(regexp_replace(p_farm_id, '\\D', '', 'g'), ''), '0')::int::text, 2, '0');
  select count(*) + 1 into seq from public.batches;
  loop
    exit when not exists (select 1 from public.batches where batch_code = pcode || '-' || fnum || '-' || to_char(p_harvest_date, 'YYMM') || '-' || lpad(seq::text, 2, '0'));
    seq := seq + 1;
  end loop;
  return pcode || '-' || fnum || '-' || to_char(p_harvest_date, 'YYMM') || '-' || lpad(seq::text, 2, '0');
end $rr_nbc$;

create or replace function public.save_guide_edits(
  p_guide_id text, p_what_to_expect jsonb, p_looks_like text, p_comparison_summary text,
  p_shelf_life_days int, p_storage text, p_what_to_know text) returns void
language plpgsql security definer set search_path = public as $rr_sge$
declare g public.expectation_guides; old_content jsonb;
begin
  select * into g from public.expectation_guides where id = p_guide_id for update;
  if not found then raise exception 'guide_not_found'; end if;
  if not public.owns_farm(public.batch_farm(g.batch_id)) then raise exception 'not_allowed'; end if;
  if lower(trim(g.status)) <> 'draft' then raise exception 'only_drafts_can_be_edited'; end if;
  old_content := g.content_json;
  update public.expectation_guides set
    content_json = coalesce(old_content, '{}'::jsonb) || jsonb_build_object(
      'what_to_expect', coalesce(p_what_to_expect, '[]'::jsonb), 'looks_like', p_looks_like,
      'storage', p_storage, 'shelf_life_days', p_shelf_life_days, 'what_to_know', p_what_to_know),
    comparison_summary = p_comparison_summary, shelf_life_days = p_shelf_life_days, storage_instructions = p_storage
  where id = p_guide_id;
  insert into public.guide_approvals (id, guide_id, reviewer_profile_id, action, edited_content_json)
  values (public.new_id('approval'), p_guide_id, public.current_profile_id(), 'edited',
          jsonb_build_object('what_to_expect', p_what_to_expect, 'looks_like', p_looks_like, 'comparison_summary', p_comparison_summary,
                             'shelf_life_days', p_shelf_life_days, 'storage', p_storage, 'what_to_know', p_what_to_know));
end $rr_sge$;

create or replace function public.approve_guide(
  p_guide_id text, p_what_to_expect jsonb default null, p_looks_like text default null, p_comparison_summary text default null,
  p_shelf_life_days int default null, p_storage text default null, p_what_to_know text default null, p_comment text default null)
returns void language plpgsql security definer set search_path = public as $rr_ag$
declare g public.expectation_guides;
begin
  select * into g from public.expectation_guides where id = p_guide_id for update;
  if not found then raise exception 'guide_not_found'; end if;
  if not public.owns_farm(public.batch_farm(g.batch_id)) then raise exception 'not_allowed'; end if;
  if lower(trim(g.status)) <> 'draft' then raise exception 'only_drafts_can_be_approved'; end if;
  if p_what_to_expect is not null then
    perform public.save_guide_edits(p_guide_id, p_what_to_expect, p_looks_like, p_comparison_summary, p_shelf_life_days, p_storage, p_what_to_know);
    select * into g from public.expectation_guides where id = p_guide_id;
  end if;
  if coalesce(g.shelf_life_days, 0) <= 0 then raise exception 'shelf_life_required'; end if;
  if coalesce(trim(g.storage_instructions), '') = '' then raise exception 'storage_required'; end if;
  update public.expectation_guides set status = 'superseded' where batch_id = g.batch_id and lower(trim(status)) = 'approved' and id <> g.id;
  update public.expectation_guides set status = 'approved', approved_at = now(), published_at = now() where id = g.id;
  update public.batches set status = 'active' where id = g.batch_id and lower(trim(status)) in ('draft','needs_attention');
  insert into public.guide_approvals (id, guide_id, reviewer_profile_id, action, comment)
  values (public.new_id('approval'), g.id, public.current_profile_id(), 'approved', p_comment);
  perform public.log_event('guide_approved', 'guide', g.id, jsonb_build_object('batch_id', g.batch_id, 'version', g.version));
end $rr_ag$;

create or replace function public.place_order(
  p_items jsonb, p_delivery_date date, p_slot text, p_delivery_area text, p_guide_shown_at timestamptz)
returns jsonb language plpgsql security definer set search_path = public as $rr_po$
declare
  me text := public.current_profile_id();
  it jsonb; b public.batches; g public.expectation_guides; qty numeric;
  farm_ids text[]; f text; oid text; sub numeric; result jsonb := '[]'::jsonb;
  fee constant numeric := 40;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  if coalesce(public.current_app_role(), '') <> 'shopper' then raise exception 'shoppers_only'; end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then raise exception 'basket_empty'; end if;
  if p_slot not in ('8 AM-12 PM','4 PM-8 PM') or p_delivery_date is null then raise exception 'invalid_delivery'; end if;
  if p_guide_shown_at is null then raise exception 'guide_not_shown'; end if;

  for it in select * from jsonb_array_elements(p_items) loop
    qty := (it->>'quantity')::numeric;
    if qty is null or qty <= 0 then raise exception 'invalid_quantity:%', it->>'batch_id'; end if;
    select * into b from public.batches where id = it->>'batch_id';
    if not found or lower(trim(b.status)) <> 'active' then raise exception 'batch_unavailable:%', it->>'batch_id'; end if;
    if not exists (select 1 from public.expectation_guides where batch_id = b.id and lower(trim(status)) = 'approved') then
      raise exception 'guide_not_approved:%', b.id; end if;
    if b.stock_qty <= 0 or qty > b.stock_qty then raise exception 'stock_changed:%', b.id; end if;
  end loop;

  select array_agg(distinct bb.farm_id) into farm_ids
  from jsonb_array_elements(p_items) e join public.batches bb on bb.id = e->>'batch_id';

  foreach f in array farm_ids loop
    insert into public.orders (id, shopper_profile_id, status, delivery_date, delivery_slot, delivery_area, delivery_fee,
                               guide_shown_at_checkout, guide_exposure)
    values (public.new_id('order'), me, 'placed', p_delivery_date, p_slot, p_delivery_area, fee, p_guide_shown_at, 'with_guide')
    returning id into oid;
    sub := 0;
    for it in select e from jsonb_array_elements(p_items) e join public.batches bb on bb.id = e->>'batch_id' where bb.farm_id = f loop
      select * into b from public.batches where id = it->>'batch_id';
      select * into g from public.expectation_guides where batch_id = b.id and lower(trim(status)) = 'approved' limit 1;
      qty := (it->>'quantity')::numeric;
      insert into public.order_items (id, order_id, batch_id, quantity, unit_price, guide_shown, guide_id)
      values (public.new_id('item'), oid, b.id, qty, b.price, true, g.id);
      sub := sub + qty * b.price;
    end loop;
    update public.orders set total_amount = sub + fee where id = oid;
    perform public.log_event('order_created', 'order', oid, jsonb_build_object('source', 'demo', 'guide_exposure', 'with_guide'));
    result := result || jsonb_build_object('order_id', oid, 'farm_id', f, 'total', sub + fee);
  end loop;
  return result;
end $rr_po$;

create or replace function public.farmer_set_order_status(p_order_id text, p_status text) returns void
language plpgsql security definer set search_path = public as $rr_fsos$
declare o public.orders; it record;
begin
  select * into o from public.orders where id = p_order_id for update;
  if not found then raise exception 'order_not_found'; end if;
  if not public.order_has_my_farm(p_order_id) then raise exception 'not_allowed'; end if;
  if not ((o.status = 'placed' and p_status = 'confirmed') or (o.status = 'confirmed' and p_status = 'packed')
       or (o.status = 'packed' and p_status = 'out_for_delivery') or (o.status = 'out_for_delivery' and p_status = 'delivered')) then
    raise exception 'invalid_transition:% -> %', o.status, p_status;
  end if;
  if p_status = 'confirmed' then
    for it in select oi.batch_id, oi.quantity from public.order_items oi where oi.order_id = p_order_id loop
      update public.batches set stock_qty = stock_qty - it.quantity where id = it.batch_id and stock_qty >= it.quantity;
      if not found then raise exception 'stock_changed:%', it.batch_id; end if;
      update public.batches set status = 'sold_out' where id = it.batch_id and stock_qty = 0 and lower(trim(status)) = 'active';
    end loop;
  end if;
  update public.orders set status = p_status where id = p_order_id;
  perform public.log_event('order_status_changed', 'order', p_order_id, jsonb_build_object('from', o.status, 'to', p_status));
end $rr_fsos$;

create or replace function public.farmer_cannot_deliver(p_order_id text, p_reason text) returns void
language plpgsql security definer set search_path = public as $rr_fcd$
declare o public.orders; it record;
begin
  select * into o from public.orders where id = p_order_id for update;
  if not found then raise exception 'order_not_found'; end if;
  if not public.order_has_my_farm(p_order_id) then raise exception 'not_allowed'; end if;
  if o.status in ('delivered','cancelled','rejected') then raise exception 'invalid_transition:% -> cancelled', o.status; end if;
  if o.status <> 'placed' then
    for it in select batch_id, quantity from public.order_items where order_id = p_order_id loop
      update public.batches set stock_qty = stock_qty + it.quantity, status = case when lower(trim(status)) = 'sold_out' then 'active' else status end where id = it.batch_id;
    end loop;
  end if;
  update public.orders set status = 'cancelled', refund_status = 'requested', refund_amount = total_amount,
         refund_reason = 'Farm could not deliver: ' || coalesce(nullif(trim(p_reason), ''), 'other cause') || ' (RR-10)'
   where id = p_order_id;
  insert into public.support_tickets (id, order_id, category, reason, case_summary)
  values (public.new_id('ticket'), p_order_id, 'delivery', 'Farm non-delivery', 'Farm reported it cannot deliver (' || coalesce(nullif(trim(p_reason), ''), 'other cause') || '). Full refund requested for human approval. Farmer is not penalised.');
  perform public.log_event('farm_cannot_deliver', 'order', p_order_id, jsonb_build_object('reason', p_reason));
end $rr_fcd$;

create or replace function public.cancel_order(p_order_id text) returns void
language plpgsql security definer set search_path = public as $rr_co$
declare o public.orders; it record;
begin
  select * into o from public.orders where id = p_order_id for update;
  if not found or o.shopper_profile_id <> public.current_profile_id() then raise exception 'not_allowed'; end if;
  if o.status not in ('placed','confirmed') then raise exception 'cannot_cancel_after_packing'; end if;
  if o.status = 'confirmed' then
    for it in select batch_id, quantity from public.order_items where order_id = p_order_id loop
      update public.batches set stock_qty = stock_qty + it.quantity, status = case when lower(trim(status)) = 'sold_out' then 'active' else status end where id = it.batch_id;
    end loop;
  end if;
  update public.orders set status = 'cancelled', refund_status = 'approved', refund_amount = total_amount,
         refund_reason = 'Cancelled before packing (RR-09)', refund_decided_by = 'system', refund_decided_at = now()
   where id = p_order_id;
  perform public.log_event('order_cancelled', 'order', p_order_id, '{}'::jsonb);
end $rr_co$;

create or replace function public.reject_order(p_order_id text, p_reason text) returns void
language plpgsql security definer set search_path = public as $rr_ro$
declare o public.orders;
begin
  select * into o from public.orders where id = p_order_id for update;
  if not found or o.shopper_profile_id <> public.current_profile_id() then raise exception 'not_allowed'; end if;
  if o.status <> 'out_for_delivery' then raise exception 'cannot_reject_now'; end if;
  update public.orders set status = 'rejected', rejection_reason = lower(coalesce(nullif(trim(p_reason), ''), 'other')) where id = p_order_id;
  perform public.log_event('order_rejected', 'order', p_order_id, jsonb_build_object('reason', p_reason));
end $rr_ro$;

create or replace function public.report_problem(
  p_order_id text, p_issue text, p_order_item_id text, p_quantity numeric, p_photo_path text) returns text
language plpgsql security definer set search_path = public as $rr_rp$
declare o public.orders; oi public.order_items; qty numeric; amt numeric; tid text;
begin
  select * into o from public.orders where id = p_order_id for update;
  if not found or o.shopper_profile_id <> public.current_profile_id() then raise exception 'not_allowed'; end if;
  if o.status <> 'delivered' then raise exception 'order_not_delivered'; end if;
  if p_issue not in ('spoiled','wrong_item','missing_item') then raise exception 'invalid_issue'; end if;
  if coalesce(trim(p_photo_path), '') = '' then raise exception 'photo_required'; end if;
  select * into oi from public.order_items where id = p_order_item_id and order_id = p_order_id;
  if not found then raise exception 'item_not_in_order'; end if;
  if exists (select 1 from public.support_tickets t where t.order_item_id = oi.id and t.category = 'refund' and t.status <> 'resolved') then
    raise exception 'already_claimed'; end if;
  qty := least(coalesce(p_quantity, oi.quantity), oi.quantity);
  amt := least(oi.unit_price * qty, o.total_amount);
  insert into public.support_tickets (id, order_id, order_item_id, category, reason, issue_type, affected_quantity, delivery_photo_ref, case_summary)
  values (public.new_id('ticket'), p_order_id, oi.id, 'refund', 'Delivery problem: ' || p_issue, p_issue, qty, p_photo_path,
          p_issue || ' on ' || qty || ' x ' || oi.batch_id || '; requested amount ' || amt || '. Delivery photo attached.')
  returning id into tid;
  update public.orders set refund_status = 'requested', refund_amount = amt, refund_reason = 'Delivery problem: ' || p_issue where id = p_order_id;
  perform public.log_event('refund_requested', 'order', p_order_id, jsonb_build_object('ticket_id', tid, 'issue', p_issue));
  return tid;
end $rr_rp$;

create or replace function public.decide_refund(p_order_id text, p_decision text, p_amount numeric, p_reason text) returns void
language plpgsql security definer set search_path = public as $rr_dr$
declare o public.orders;
begin
  if not public.is_support() then raise exception 'not_allowed'; end if;
  if p_decision not in ('approved','declined') then raise exception 'invalid_decision'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'reason_required'; end if;
  select * into o from public.orders where id = p_order_id for update;
  if not found then raise exception 'order_not_found'; end if;
  update public.orders set refund_status = p_decision,
         refund_amount = case when p_decision = 'approved' then least(coalesce(p_amount, 0), o.total_amount) else 0 end,
         refund_reason = p_reason, refund_decided_by = public.current_profile_id(), refund_decided_at = now()
   where id = p_order_id;
  update public.support_tickets set status = 'resolved', resolved_by = 'human', resolved_at = now(),
         resolution_time_seconds = extract(epoch from (now() - created_at))::int, resolution_notes = p_decision || ': ' || p_reason
   where order_id = p_order_id and status <> 'resolved';
  perform public.log_event('refund_decided', 'order', p_order_id, jsonb_build_object('decision', p_decision));
end $rr_dr$;

revoke execute on function
  public.next_batch_code(text,text,date),
  public.save_guide_edits(text,jsonb,text,text,int,text,text),
  public.approve_guide(text,jsonb,text,text,int,text,text,text),
  public.place_order(jsonb,date,text,text,timestamptz), public.farmer_set_order_status(text,text),
  public.farmer_cannot_deliver(text,text), public.cancel_order(text), public.reject_order(text,text),
  public.report_problem(text,text,text,numeric,text), public.decide_refund(text,text,numeric,text)
from public, anon;

grant execute on function
  public.log_event(text,text,text,jsonb), public.next_batch_code(text,text,date),
  public.save_guide_edits(text,jsonb,text,text,int,text,text),
  public.approve_guide(text,jsonb,text,text,int,text,text,text),
  public.place_order(jsonb,date,text,text,timestamptz), public.farmer_set_order_status(text,text),
  public.farmer_cannot_deliver(text,text), public.cancel_order(text), public.reject_order(text,text),
  public.report_problem(text,text,text,numeric,text), public.decide_refund(text,text,numeric,text),
  public.current_profile_id(), public.current_app_role()
to authenticated;
grant execute on function public.log_event(text,text,text,jsonb) to anon;

-- ---------- Permissions & RLS policies (idempotent) ----------
grant select on all tables in schema public to anon, authenticated;
grant insert on public.farms, public.batches, public.batch_photos, public.support_conversations,
  public.shopper_preferences, public.privacy_consents to authenticated;
grant update (name, location) on public.farms to authenticated;
grant update (farmer_notes, price, stock_qty, available_from) on public.batches to authenticated;
grant update (full_name) on public.profiles to authenticated;
grant update (location, produce_preferences, updated_at) on public.shopper_preferences to authenticated;
grant update (withdrawn_at, consent_status) on public.privacy_consents to authenticated;
grant update (shopper_rating, rating_comment, status, ended_at) on public.support_conversations to authenticated;
grant delete on public.batch_photos to authenticated;
grant update (status, assigned_to) on public.support_tickets to authenticated;

alter table public.profiles enable row level security;
alter table public.farms enable row level security;
alter table public.products enable row level security;
alter table public.supermarket_standards enable row level security;
alter table public.batches enable row level security;
alter table public.batch_photos enable row level security;
alter table public.expectation_guides enable row level security;
alter table public.guide_approvals enable row level security;
alter table public.orders enable row level security;
alter table public.order_items enable row level security;
alter table public.support_conversations enable row level security;
alter table public.support_messages enable row level security;
alter table public.support_tickets enable row level security;
alter table public.policies_db enable row level security;
alter table public.refund_rules enable row level security;
alter table public.faqs enable row level security;
alter table public.ai_runs enable row level security;
alter table public.event_log enable row level security;
alter table public.metrics_reports enable row level security;
alter table public.shopper_preferences enable row level security;
alter table public.recommendations enable row level security;
alter table public.privacy_consents enable row level security;
alter table public.pilot_survey enable row level security;
alter table public.unit_economics enable row level security;
alter table public.scale_up_costs enable row level security;

drop policy if exists profiles_select on public.profiles;
create policy profiles_select on public.profiles for select to authenticated
  using (auth_user_id::text = auth.uid()::text or public.is_support());
drop policy if exists profiles_update on public.profiles;
create policy profiles_update on public.profiles for update to authenticated
  using (auth_user_id::text = auth.uid()::text)
  with check (auth_user_id::text = auth.uid()::text);

drop policy if exists farms_select on public.farms;
create policy farms_select on public.farms for select to anon, authenticated using (true);
drop policy if exists farms_insert on public.farms;
create policy farms_insert on public.farms for insert to authenticated
  with check (owner_profile_id = public.current_profile_id() and verification_status = 'pending' and public.current_app_role() = 'farmer');
drop policy if exists farms_update on public.farms;
create policy farms_update on public.farms for update to authenticated
  using (owner_profile_id = public.current_profile_id())
  with check (owner_profile_id = public.current_profile_id());

drop policy if exists products_select on public.products;
create policy products_select on public.products for select to anon, authenticated using (active);
drop policy if exists standards_select on public.supermarket_standards;
create policy standards_select on public.supermarket_standards for select to anon, authenticated using (active);

drop policy if exists batches_select on public.batches;
create policy batches_select on public.batches for select to anon, authenticated using (
  (lower(trim(status)) in ('active','sold_out') and public.has_approved_guide(id)) or public.owns_farm(farm_id) or public.is_support());
drop policy if exists batches_insert on public.batches;
create policy batches_insert on public.batches for insert to authenticated
  with check (public.owns_farm(farm_id) and lower(trim(status)) = 'draft');
drop policy if exists batches_update on public.batches;
create policy batches_update on public.batches for update to authenticated
  using (public.owns_farm(farm_id))
  with check (public.owns_farm(farm_id));

drop policy if exists photos_select on public.batch_photos;
create policy photos_select on public.batch_photos for select to anon, authenticated using (
  public.owns_farm(public.batch_farm(batch_id)) or public.is_support()
  or (public.has_approved_guide(batch_id) and exists (select 1 from public.batches b where b.id = batch_id and lower(trim(b.status)) in ('active','sold_out'))));
drop policy if exists photos_insert on public.batch_photos;
create policy photos_insert on public.batch_photos for insert to authenticated with check (public.owns_farm(public.batch_farm(batch_id)));
drop policy if exists photos_delete on public.batch_photos;
create policy photos_delete on public.batch_photos for delete to authenticated using (public.owns_farm(public.batch_farm(batch_id)));

drop policy if exists guides_select on public.expectation_guides;
create policy guides_select on public.expectation_guides for select to anon, authenticated using (
  lower(trim(status)) = 'approved' or public.owns_farm(public.batch_farm(batch_id)) or public.is_support());
drop policy if exists approvals_select on public.guide_approvals;
create policy approvals_select on public.guide_approvals for select to authenticated using (
  reviewer_profile_id = public.current_profile_id() or public.is_support());

drop policy if exists orders_select on public.orders;
create policy orders_select on public.orders for select to authenticated using (
  shopper_profile_id = public.current_profile_id() or public.order_has_my_farm(id) or public.is_support());
drop policy if exists items_select on public.order_items;
create policy items_select on public.order_items for select to authenticated using (
  public.owns_order(order_id) or public.owns_farm(public.batch_farm(batch_id)) or public.is_support());

drop policy if exists conv_select on public.support_conversations;
create policy conv_select on public.support_conversations for select to authenticated using (shopper_profile_id = public.current_profile_id() or public.is_support());
drop policy if exists conv_insert on public.support_conversations;
create policy conv_insert on public.support_conversations for insert to authenticated with check (shopper_profile_id = public.current_profile_id());
drop policy if exists conv_update on public.support_conversations;
create policy conv_update on public.support_conversations for update to authenticated using (shopper_profile_id = public.current_profile_id()) with check (shopper_profile_id = public.current_profile_id());
drop policy if exists msg_select on public.support_messages;
create policy msg_select on public.support_messages for select to authenticated using (public.owns_conversation(conversation_id) or public.is_support());
drop policy if exists tickets_select on public.support_tickets;
create policy tickets_select on public.support_tickets for select to authenticated using (
  (conversation_id is not null and public.owns_conversation(conversation_id)) or (order_id is not null and public.owns_order(order_id)) or public.is_support());
drop policy if exists tickets_update on public.support_tickets;
create policy tickets_update on public.support_tickets for update to authenticated using (public.is_support()) with check (public.is_support());
drop policy if exists ai_runs_select on public.ai_runs;
create policy ai_runs_select on public.ai_runs for select to authenticated using (public.is_support());
drop policy if exists events_select on public.event_log;
create policy events_select on public.event_log for select to authenticated using (public.is_support());

drop policy if exists policies_select on public.policies_db;
create policy policies_select on public.policies_db for select to anon, authenticated using (active);
drop policy if exists refund_rules_select on public.refund_rules;
create policy refund_rules_select on public.refund_rules for select to anon, authenticated using (true);
drop policy if exists faqs_select on public.faqs;
create policy faqs_select on public.faqs for select to anon, authenticated using (active);
drop policy if exists metrics_select on public.metrics_reports;
create policy metrics_select on public.metrics_reports for select to anon, authenticated using (true);
drop policy if exists unit_econ_select on public.unit_economics;
create policy unit_econ_select on public.unit_economics for select to anon, authenticated using (true);
drop policy if exists scale_select on public.scale_up_costs;
create policy scale_select on public.scale_up_costs for select to anon, authenticated using (true);
drop policy if exists survey_select on public.pilot_survey;
create policy survey_select on public.pilot_survey for select to authenticated using (true);

drop policy if exists prefs_select on public.shopper_preferences;
create policy prefs_select on public.shopper_preferences for select to authenticated using (profile_id = public.current_profile_id());
drop policy if exists prefs_insert on public.shopper_preferences;
create policy prefs_insert on public.shopper_preferences for insert to authenticated with check (profile_id = public.current_profile_id());
drop policy if exists prefs_update on public.shopper_preferences;
create policy prefs_update on public.shopper_preferences for update to authenticated using (profile_id = public.current_profile_id()) with check (profile_id = public.current_profile_id());
drop policy if exists recs_select on public.recommendations;
create policy recs_select on public.recommendations for select to authenticated using (profile_id = public.current_profile_id());
drop policy if exists consent_select on public.privacy_consents;
create policy consent_select on public.privacy_consents for select to authenticated using (profile_id = public.current_profile_id());
drop policy if exists consent_insert on public.privacy_consents;
create policy consent_insert on public.privacy_consents for insert to authenticated with check (profile_id = public.current_profile_id());
drop policy if exists consent_update on public.privacy_consents;
create policy consent_update on public.privacy_consents for update to authenticated using (profile_id = public.current_profile_id()) with check (profile_id = public.current_profile_id());

-- ---------- Storage buckets & policies ----------
do $rr_storage$
begin
  insert into storage.buckets (id, name, public)
  values ('batch-photos', 'batch-photos', false), ('delivery-photos', 'delivery-photos', false)
  on conflict (id) do nothing;

  drop policy if exists batch_photos_read on storage.objects;
  create policy batch_photos_read on storage.objects for select to anon, authenticated using (
    bucket_id = 'batch-photos' and (
      public.owns_farm((storage.foldername(name))[1]) or public.is_support()
      or exists (select 1 from public.batches b where b.farm_id = (storage.foldername(name))[1] and b.id = (storage.foldername(name))[2]
                 and lower(trim(b.status)) in ('active','sold_out') and public.has_approved_guide(b.id))));

  drop policy if exists batch_photos_write on storage.objects;
  create policy batch_photos_write on storage.objects for insert to authenticated with check (
    bucket_id = 'batch-photos' and public.owns_farm((storage.foldername(name))[1]));

  drop policy if exists batch_photos_remove on storage.objects;
  create policy batch_photos_remove on storage.objects for delete to authenticated using (
    bucket_id = 'batch-photos' and public.owns_farm((storage.foldername(name))[1]));

  drop policy if exists delivery_photos_read on storage.objects;
  create policy delivery_photos_read on storage.objects for select to authenticated using (
    bucket_id = 'delivery-photos' and ((storage.foldername(name))[1] = public.current_profile_id() or public.is_support()));

  drop policy if exists delivery_photos_write on storage.objects;
  create policy delivery_photos_write on storage.objects for insert to authenticated with check (
    bucket_id = 'delivery-photos' and (storage.foldername(name))[1] = public.current_profile_id());
exception when insufficient_privilege then null;
end $rr_storage$;

-- ---------- Ensure baseline 12 vegetables exist if catalog was empty ----------
insert into public.products (id, name, category, unit, description, active)
select v.id, v.name, v.category, v.unit, v.description, true
from (values
  ('prod_001', 'Carrot',       'Root Vegetable',  'kg',    'Fresh local carrots'),
  ('prod_002', 'Tomato',       'Fruit Vegetable', 'kg',    'Fresh seasonal tomatoes'),
  ('prod_003', 'Spinach',      'Leafy Green',     'bunch', 'Fresh leafy spinach'),
  ('prod_004', 'Beetroot',     'Root Vegetable',  'kg',    'Fresh beetroots'),
  ('prod_005', 'Cucumber',     'Fruit Vegetable', 'kg',    'Fresh cucumbers'),
  ('prod_006', 'Beans',        'Vegetable',       'kg',    'Fresh green beans'),
  ('prod_007', 'Okra',         'Vegetable',       'kg',    'Fresh okra'),
  ('prod_008', 'Capsicum',     'Vegetable',       'kg',    'Fresh green capsicum'),
  ('prod_009', 'Brinjal',      'Vegetable',       'kg',    'Fresh brinjal'),
  ('prod_010', 'Coriander',    'Herb',            'bunch', 'Fresh coriander leaves'),
  ('prod_011', 'Bottle Gourd', 'Vegetable',       'kg',    'Fresh bottle gourd'),
  ('prod_012', 'Green Peas',   'Vegetable',       'kg',    'Fresh green peas')
) as v(id, name, category, unit, description)
where not exists (select 1 from public.products p where p.id = v.id);

-- ---------- Demo user linking ----------
create or replace function public.link_demo_user(p_email text, p_profile_id text) returns void
language plpgsql security definer set search_path = public, auth, extensions as $rr_fn$
declare
  u uuid;
  old_id text;
  v_is_uuid boolean;
begin
  select id into u from auth.users where lower(email) = lower(p_email);
  if u is null then raise exception 'No auth user with email %', p_email; end if;
  if not exists (select 1 from public.profiles where id = p_profile_id) then raise exception 'No profile %', p_profile_id; end if;

  select exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'profiles' and column_name = 'auth_user_id' and data_type = 'uuid'
  ) into v_is_uuid;

  for old_id in
    select id from public.profiles where auth_user_id::text = u::text and id <> p_profile_id
  loop
    if to_regclass('public.farms') is not null then
      update public.farms set owner_profile_id = p_profile_id where owner_profile_id = old_id;
    end if;
    if to_regclass('public.guide_approvals') is not null then
      update public.guide_approvals set reviewer_profile_id = p_profile_id where reviewer_profile_id = old_id;
    end if;
    if to_regclass('public.orders') is not null then
      update public.orders set shopper_profile_id = p_profile_id where shopper_profile_id = old_id;
    end if;
    if to_regclass('public.support_conversations') is not null then
      update public.support_conversations set shopper_profile_id = p_profile_id where shopper_profile_id = old_id;
    end if;
    if to_regclass('public.recommendations') is not null then
      update public.recommendations set profile_id = p_profile_id where profile_id = old_id;
    end if;
    if to_regclass('public.privacy_consents') is not null then
      update public.privacy_consents set profile_id = p_profile_id where profile_id = old_id;
    end if;
    if to_regclass('public.pilot_survey') is not null then
      update public.pilot_survey set shopper_profile_id = p_profile_id where shopper_profile_id = old_id;
    end if;
    if to_regclass('public.shopper_preferences') is not null then
      if exists (select 1 from public.shopper_preferences where profile_id = p_profile_id) then
        delete from public.shopper_preferences where profile_id = old_id;
      else
        update public.shopper_preferences set profile_id = p_profile_id where profile_id = old_id;
      end if;
    end if;
    begin
      delete from public.profiles where id = old_id;
    exception when foreign_key_violation then
      update public.profiles set auth_user_id = null where id = old_id;
    end;
  end loop;

  update public.profiles set auth_user_id = null where auth_user_id::text = u::text and id <> p_profile_id;
  if v_is_uuid then
    execute 'update public.profiles set auth_user_id = $1 where id = $2' using u, p_profile_id;
  else
    execute 'update public.profiles set auth_user_id = $1 where id = $2' using u::text, p_profile_id;
  end if;
end $rr_fn$;
revoke all on function public.link_demo_user(text, text) from public, anon, authenticated;

do $rr_setup$
declare
  v_instance_id uuid;
  v_pw_hash text;
  v_rec record;
  v_uid uuid;
begin
  set local search_path = public, auth, extensions;
  select coalesce((select instance_id from auth.users limit 1), '00000000-0000-0000-0000-000000000000'::uuid) into v_instance_id;
  v_pw_hash := crypt('${escapedPw}', gen_salt('bf', 10));

  for v_rec in
    select * from (values
      ('p_s001',     'shopper@realroots.demo',     'Asha Nair',          'shopper'),
      ('p_s002',     'kiran.shah@realroots.demo',  'Kiran Shah',         'shopper'),
      ('p_s003',     'neha.iyer@realroots.demo',   'Neha Iyer',          'shopper'),
      ('p_s004',     'arjun.menon@realroots.demo', 'Arjun Menon',        'shopper'),
      ('p_s005',     'divya.rao@realroots.demo',   'Divya Rao',          'shopper'),
      ('p_f001',     'farmer@realroots.demo',      'Anita Rao',          'farmer'),
      ('p_f002',     'ravi.kumar@realroots.demo',  'Ravi Kumar',         'farmer'),
      ('p_f003',     'meena.farms@realroots.demo', 'Meena Farms',        'farmer'),
      ('p_f004',     'kisan.fresh@realroots.demo', 'Kisan Fresh Farm',   'farmer'),
      ('p_sup001',   'support@realroots.demo',     'Real Roots Support', 'support'),
      ('p_admin001', 'admin@realroots.demo',       'Real Roots Admin',   'admin')
    ) as t(profile_id, email, full_name, role)
  loop
    select id into v_uid from auth.users where lower(email) = lower(v_rec.email);

    if v_uid is null then
      v_uid := gen_random_uuid();
      insert into auth.users (
        instance_id, id, aud, role, email, encrypted_password,
        email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
        created_at, updated_at,
        confirmation_token, email_change, email_change_token_new, recovery_token
      ) values (
        v_instance_id,
        v_uid,
        'authenticated',
        'authenticated',
        v_rec.email,
        v_pw_hash,
        now(),
        '{"provider":"email","providers":["email"]}'::jsonb,
        jsonb_build_object('full_name', v_rec.full_name, 'role', case when v_rec.role = 'farmer' then 'farmer' else 'shopper' end),
        now(),
        now(),
        '', '', '', ''
      );
    else
      update auth.users
      set encrypted_password = ${pwUpdateExpr},
          email_confirmed_at = coalesce(email_confirmed_at, now()),
          updated_at = now()
      where id = v_uid;
    end if;

    if not exists (select 1 from auth.identities where user_id = v_uid and provider = 'email') then
      insert into auth.identities (
        id, user_id, identity_data, provider, provider_id,
        last_sign_in_at, created_at, updated_at
      ) values (
        gen_random_uuid(),
        v_uid,
        jsonb_build_object('sub', v_uid::text, 'email', v_rec.email, 'email_verified', true, 'phone_verified', false),
        'email',
        v_uid::text,
        now(),
        now(),
        now()
      );
    end if;

    insert into public.profiles (id, full_name, role)
    values (v_rec.profile_id, v_rec.full_name, v_rec.role)
    on conflict (id) do update
    set role = excluded.role,
        full_name = coalesce(nullif(public.profiles.full_name, ''), excluded.full_name);

    perform public.link_demo_user(v_rec.email, v_rec.profile_id);
  end loop;
end $rr_setup$;

${SUPABASE_AI_RPC_SQL}`;
}

export const LINK_DEMO_SQL = buildDemoSetupSql();

export function getSupabaseDashboardSqlUrl(): string | null {
  const cfg = resolveSupabaseConfig();
  if (!cfg?.url) return null;
  try {
    const host = new URL(cfg.url).hostname;
    const match = host.match(/^([a-z0-9-]+)\.supabase\.co$/i);
    if (match?.[1]) {
      return `https://supabase.com/dashboard/project/${match[1]}/sql/new`;
    }
  } catch {
    return null;
  }
  return null;
}

export const SOURCE_LINKS: Record<string, string> = {};

const STORAGE_KEY = 'rr_supabase';
const DEMO_PASSWORDS_STORAGE_KEY = 'rr_demo_passwords';

export interface SupabaseCredentials {
  url: string;
  anonKey: string;
}

function readViteEnv(key: string): string | undefined {
  try {
    const env = import.meta.env as Record<string, unknown> | undefined;
    const val = env?.[key];
    return typeof val === 'string' && val.trim() ? val.trim() : undefined;
  } catch {
    return undefined;
  }
}

function readProcessEnv(key: string): string | undefined {
  try {
    const proc = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
    const val = proc?.env?.[key];
    return typeof val === 'string' && val.trim() ? val.trim() : undefined;
  } catch {
    return undefined;
  }
}

const PLACEHOLDER_HOSTS = new Set([
  'your-project-ref.supabase.co',
  'your-project.supabase.co',
  'example.supabase.co',
]);

const PLACEHOLDER_KEYS = new Set([
  'your-anon-public-key',
  'MY_SUPABASE_ANON_KEY',
  'YOUR_SUPABASE_ANON_KEY',
]);

export function isValidSupabaseUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed || /\s/.test(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    if (!parsed.hostname || PLACEHOLDER_HOSTS.has(parsed.hostname.toLowerCase())) return false;
    return true;
  } catch {
    return false;
  }
}

export function isValidSupabaseConfig(url: string, anonKey: string): boolean {
  const trimmedKey = anonKey.trim();
  if (!trimmedKey || trimmedKey.length < 20 || PLACEHOLDER_KEYS.has(trimmedKey)) {
    return false;
  }
  return isValidSupabaseUrl(url);
}

export function getStoredSupabaseConfig(): SupabaseCredentials | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SupabaseCredentials>;
    if (
      typeof parsed.url === 'string' &&
      typeof parsed.anonKey === 'string' &&
      isValidSupabaseConfig(parsed.url, parsed.anonKey)
    ) {
      return { url: parsed.url.trim().replace(/\/$/, ''), anonKey: parsed.anonKey.trim() };
    }
    window.localStorage.removeItem(STORAGE_KEY);
    return null;
  } catch {
    return null;
  }
}

export function saveStoredSupabaseConfig(url: string, anonKey: string): void {
  const trimmedUrl = url.trim().replace(/\/$/, '');
  const trimmedKey = anonKey.trim();
  if (!isValidSupabaseConfig(trimmedUrl, trimmedKey)) return;
  try {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ url: trimmedUrl, anonKey: trimmedKey })
    );
  } catch {
    // Ignore storage errors if blocked in sandboxed iframe
  }
}

export function clearStoredSupabaseConfig(): void {
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function resolveSupabaseConfig(): SupabaseCredentials | null {
  const viteUrl = typeof import.meta.env?.VITE_SUPABASE_URL === 'string'
    ? import.meta.env.VITE_SUPABASE_URL.trim()
    : '';
  const viteAnon = typeof import.meta.env?.VITE_SUPABASE_ANON_KEY === 'string'
    ? import.meta.env.VITE_SUPABASE_ANON_KEY.trim()
    : '';

  if (viteUrl && viteAnon && isValidSupabaseConfig(viteUrl, viteAnon)) {
    return { url: viteUrl.replace(/\/$/, ''), anonKey: viteAnon };
  }

  const procUrl = readProcessEnv('SUPABASE_URL');
  const procAnon = readProcessEnv('SUPABASE_ANON_KEY');
  if (procUrl && procAnon && isValidSupabaseConfig(procUrl, procAnon)) {
    return { url: procUrl.replace(/\/$/, ''), anonKey: procAnon };
  }

  return getStoredSupabaseConfig();
}

export function getDemoProfileByEmail(email: string): DemoProfileAccount | null {
  const norm = email.trim().toLowerCase();
  return DEMO_PROFILES.find((p) => p.email.toLowerCase() === norm) ?? null;
}

export function getFarmOwnerInfo(ownerProfileId: string | null | undefined): DemoProfileAccount | null {
  if (!ownerProfileId) return null;
  const norm = ownerProfileId.trim().toLowerCase();
  return DEMO_PROFILES.find((p) => p.profileId.toLowerCase() === norm) ?? null;
}

export function getDemoRoleForEmail(email: string): DemoRole | null {
  const norm = email.trim().toLowerCase();
  if (norm === DEMO_ACCOUNTS.shopper) return 'shopper';
  if (norm === DEMO_ACCOUNTS.farmer) return 'farmer';
  if (norm === DEMO_ACCOUNTS.support) return 'support';
  return null;
}

const SHARED_DEMO_PASSWORD_KEY = '__shared__';

function getStoredDemoPasswords(): Record<string, string> {
  try {
    const raw = window.localStorage.getItem(DEMO_PASSWORDS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === 'string' && v) {
        out[k] = v;
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function getSharedDemoPassword(): string {
  const stored = getStoredDemoPasswords();
  if (stored[SHARED_DEMO_PASSWORD_KEY]) return stored[SHARED_DEMO_PASSWORD_KEY];

  const fromSharedEnv = readViteEnv('VITE_DEMO_PASSWORD') || readProcessEnv('DEMO_PASSWORD');
  if (fromSharedEnv) return fromSharedEnv;

  return DEMO_DEFAULT_PASSWORD;
}

export function saveSharedDemoPassword(password: string): void {
  saveAllDemoPasswords({ [SHARED_DEMO_PASSWORD_KEY]: password });
}

export function getDemoPassword(key: string): string {
  const normKey = key.trim().toLowerCase();
  const profile = DEMO_PROFILES.find(
    (p) => p.email.toLowerCase() === normKey || p.profileId.toLowerCase() === normKey
  );
  const roleKey = profile?.role ?? (normKey === 'farmer' || normKey === 'support' || normKey === 'admin' ? normKey : 'shopper');

  const roleEnvKey =
    roleKey === 'farmer'
      ? 'VITE_DEMO_FARMER_PASSWORD'
      : roleKey === 'support' || roleKey === 'admin'
      ? 'VITE_DEMO_SUPPORT_PASSWORD'
      : 'VITE_DEMO_SHOPPER_PASSWORD';

  const stored = getStoredDemoPasswords();
  if (profile) {
    if (stored[profile.email]) return stored[profile.email];
    if (stored[profile.profileId]) return stored[profile.profileId];
  }
  if (stored[normKey]) return stored[normKey];

  if (profile?.isPrimary && stored[roleKey]) return stored[roleKey];
  if (stored[roleKey] && (normKey === 'shopper' || normKey === 'farmer' || normKey === 'support')) {
    return stored[roleKey];
  }

  const fromRoleEnv = readViteEnv(roleEnvKey) || readProcessEnv(roleEnvKey.replace(/^VITE_/, ''));
  if (fromRoleEnv) return fromRoleEnv;

  return getSharedDemoPassword();
}

export function saveDemoPassword(key: string, password: string): void {
  const normKey = key.trim().toLowerCase();
  const profile = DEMO_PROFILES.find(
    (p) => p.email.toLowerCase() === normKey || p.profileId.toLowerCase() === normKey
  );
  if (profile) {
    saveAllDemoPasswords({
      [profile.email]: password,
      ...(profile.isPrimary && profile.role !== 'admin' ? { [profile.role]: password } : {}),
    });
    return;
  }
  saveAllDemoPasswords({ [normKey]: password });
}

export function saveAllDemoPasswords(passwords: Record<string, string>): void {
  try {
    const current = getStoredDemoPasswords();
    const next: Record<string, string> = { ...current };
    for (const [k, val] of Object.entries(passwords)) {
      if (typeof val === 'string') {
        if (val.trim()) {
          next[k] = val;
        } else {
          delete next[k];
        }
      }
    }
    window.localStorage.setItem(DEMO_PASSWORDS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage errors
  }
}

