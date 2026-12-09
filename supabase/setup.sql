-- Secret Santa: database setup for Supabase.
-- Paste this whole file into Supabase > SQL Editor > Run. It is safe to run again:
-- it keeps everyone's data and only replaces the functions (and the organiser code).
--
-- The tables live in the schema `santa`, which the website's public key cannot reach.
-- The website only calls the public.santa_* functions at the bottom, and each one checks
-- a person's sign-in token or the organiser code. Who-gives-to-whom is stored encrypted,
-- and no organiser function ever returns it.

create extension if not exists pgcrypto with schema extensions;
create extension if not exists http with schema extensions;   -- fetches Takealot pages for item previews

create schema if not exists santa;
revoke all on schema santa from public, anon, authenticated;

create table if not exists santa.people (
  id           uuid primary key default gen_random_uuid(),
  name         text not null,
  name_key     text not null unique,
  swatch       int  not null,
  code_hash    text,                          -- bcrypt; null after the organiser resets it
  wishlist     jsonb not null default '[]'::jsonb,
  item_count   int  not null default 0,
  match_enc    bytea,                         -- who this person buys for, encrypted
  seen_at      timestamptz,
  failed       int  not null default 0,
  locked_until timestamptz,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create table if not exists santa.sessions (
  token_hash text primary key,
  person_id  uuid not null references santa.people(id) on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists santa.settings (
  id                 int primary key default 1 check (id = 1),
  event              jsonb not null default '{}'::jsonb,
  drawn_at           timestamptz,
  admin_hash         text not null,
  admin_failed       int  not null default 0,
  admin_locked_until timestamptz,
  match_key          text not null
);

-- Added later; safe to run on an existing database.
alter table santa.people add column if not exists code_set_at      timestamptz;  -- null: never made a code (added by the organiser)
alter table santa.people add column if not exists match_changed_at timestamptz;  -- their person changed after they'd looked
update santa.people set code_set_at = created_at where code_set_at is null and code_hash is not null;

alter table santa.people   enable row level security;
alter table santa.sessions enable row level security;
alter table santa.settings enable row level security;
revoke all on all tables in schema santa from public, anon, authenticated;

-- The organiser code (not case-sensitive). Change the text between the quotes and run again to change it.
insert into santa.settings (id, admin_hash, match_key)
values (1,
        extensions.crypt(lower(btrim('__ADMIN_CODE__')), extensions.gen_salt('bf', 8)),
        encode(extensions.gen_random_bytes(32), 'hex'))
on conflict (id) do update
  set admin_hash = excluded.admin_hash, admin_failed = 0, admin_locked_until = null;


-- ---------------------------------------------------------------- helpers (private)

create or replace function santa.clean_code(p text) returns text
language sql immutable set search_path = '' as $$
  select lower(btrim(coalesce(p, '')))
$$;

create or replace function santa.clean_text(p text, max_len int) returns text
language sql immutable set search_path = '' as $$
  select left(btrim(regexp_replace(coalesce(p, ''), '\s+', ' ', 'g')), max_len)
$$;

create or replace function santa.err(msg text, extra jsonb default '{}'::jsonb) returns jsonb
language sql immutable set search_path = '' as $$
  select jsonb_build_object('error', msg) || extra
$$;

create or replace function santa.event_json() returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'name',   coalesce(nullif(s.event->>'name', ''), 'Secret Santa'),
    'budget', coalesce(s.event->>'budget', ''),
    'date',   coalesce(s.event->>'date', ''),
    'note',   coalesce(s.event->>'note', ''))
  from santa.settings s where s.id = 1
$$;

create or replace function santa.me_json(p santa.people) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('id', p.id, 'name', p.name, 'swatch', p.swatch,
                            'wishlist', p.wishlist, 'seen', p.seen_at is not null)
$$;

create or replace function santa.new_session(p_person uuid) returns text
language plpgsql volatile set search_path = '' as $$
declare
  v_secret text := encode(extensions.gen_random_bytes(24), 'hex');
begin
  insert into santa.sessions (token_hash, person_id)
  values (encode(extensions.digest(v_secret, 'sha256'), 'hex'), p_person);
  return p_person::text || '.' || v_secret;
end $$;

create or replace function santa.person_for(p_token text) returns uuid
language plpgsql stable set search_path = '' as $$
declare
  v_id uuid;
begin
  if p_token is null
     or p_token !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.[0-9a-f]{48}$' then
    return null;
  end if;
  select s.person_id into v_id
    from santa.sessions s
   where s.token_hash = encode(extensions.digest(split_part(p_token, '.', 2), 'sha256'), 'hex')
     and s.person_id = split_part(p_token, '.', 1)::uuid;
  return v_id;
end $$;

create or replace function santa.pick_swatch() returns int
language sql volatile set search_path = '' as $$
  with counts as (
    select g.i, count(p.id) as n
      from generate_series(0, 19) as g(i)
      left join santa.people p on p.swatch = g.i
     group by g.i)
  select c.i from counts c
   where c.n = (select min(n) from counts)
   order by random()
   limit 1
$$;

-- Who an encrypted match points at (null if it can't be read).
create or replace function santa.match_of(p_enc bytea, p_key text) returns uuid
language plpgsql stable set search_path = '' as $$
begin
  if p_enc is null then
    return null;
  end if;
  return extensions.pgp_sym_decrypt(p_enc, p_key)::uuid;
exception when others then
  return null;
end $$;

create or replace function santa.admin_ok(p_code text) returns boolean
language plpgsql volatile set search_path = '' as $$
declare
  v santa.settings;
begin
  select * into v from santa.settings where id = 1 for update;
  if v.admin_locked_until is not null and v.admin_locked_until > now() then
    return false;
  end if;
  if extensions.crypt(santa.clean_code(p_code), v.admin_hash) = v.admin_hash then
    if v.admin_failed > 0 then
      update santa.settings set admin_failed = 0 where id = 1;
    end if;
    return true;
  end if;
  update santa.settings
     set admin_failed       = case when admin_failed + 1 >= 10 then 0 else admin_failed + 1 end,
         admin_locked_until = case when admin_failed + 1 >= 10 then now() + interval '15 minutes' else null end
   where id = 1;
  return false;
end $$;

create or replace function santa.admin_denied() returns jsonb
language sql stable set search_path = '' as $$
  select santa.err(
    case when (select admin_locked_until > now() from santa.settings where id = 1)
         then 'Too many wrong tries. Wait 15 minutes, then try again.'
         else 'That organiser code isn''t right.' end,
    '{"adminSignedOut": true}'::jsonb)
$$;

create or replace function santa.unescape(p text) returns text
language sql immutable set search_path = '' as $$
  select replace(replace(replace(replace(replace(replace(replace(replace(p,
    '&quot;', '"'), '&#39;', ''''), '&#x27;', ''''), '&apos;', ''''),
    '&lt;', '<'), '&gt;', '>'), '&nbsp;', ' '), '&amp;', '&')
$$;

-- Reads <meta property|name="..." content="..."> in either attribute order.
create or replace function santa.meta(p_html text, p_prop text) returns text
language plpgsql immutable set search_path = '' as $$
declare
  q text := replace(p_prop, '.', '\.');
  v text;
begin
  v := substring(p_html from '<meta[^>]*(?:property|name)="' || q || '"[^>]*content="([^"]*)"');
  if v is null then
    v := substring(p_html from '<meta[^>]*content="([^"]*)"[^>]*(?:property|name)="' || q || '"');
  end if;
  return nullif(btrim(santa.unescape(v)), '');
end $$;


-- ---------------------------------------------------------------- public API (called by the website)

-- Event details and who has joined (names and colours only).
create or replace function public.santa_event() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'event',  santa.event_json(),
    'drawn',  (select s.drawn_at is not null from santa.settings s where s.id = 1),
    'people', coalesce((select jsonb_agg(jsonb_build_object('name', p.name, 'swatch', p.swatch) order by p.name_key)
                          from santa.people p), '[]'::jsonb))
$$;

-- Sign in, join, or set a new code after an organiser reset.
--   name only                 -> {status: existing | reset | unknown}
--   name + code               -> {status: ok, token, me}
--   name + code + p_join      -> creates the person if the name is new
--   name + code + p_set_code  -> sets a new code after a reset
create or replace function public.santa_enter(p_name text, p_code text default null,
                                              p_join boolean default false, p_set_code boolean default false)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_name text := santa.clean_text(p_name, 40);
  v_code text := santa.clean_code(p_code);
  v_p    santa.people;
  v_mins int;
begin
  if v_name = '' then
    return santa.err('Type your name first.', '{"field": "name"}');
  end if;

  select * into v_p from santa.people where name_key = lower(v_name);

  if not found then
    if not coalesce(p_join, false) then
      return jsonb_build_object('status', 'unknown', 'name', v_name);
    end if;
    if (select drawn_at is not null from santa.settings where id = 1) then
      return santa.err('Names have already been drawn, so sign-ups are closed. Ask your organiser to add you.');
    end if;
    if length(v_code) < 4 then
      return santa.err('Make your code at least 4 characters long.', '{"field": "code"}');
    end if;
    if length(v_code) > 40 then
      return santa.err('Keep your code under 40 characters.', '{"field": "code"}');
    end if;
    if (select count(*) from santa.people) >= 150 then
      return santa.err('This Secret Santa is full.');
    end if;
    begin
      insert into santa.people (name, name_key, swatch, code_hash, code_set_at)
      values (v_name, lower(v_name), santa.pick_swatch(), extensions.crypt(v_code, extensions.gen_salt('bf', 8)), now())
      returning * into v_p;
    exception when unique_violation then
      return santa.err('Someone with that name just joined. Add your surname and try again.', '{"field": "name"}');
    end;
    return jsonb_build_object('status', 'ok', 'token', santa.new_session(v_p.id), 'me', santa.me_json(v_p));
  end if;

  -- No code yet (the organiser added them) or the organiser reset it: they choose one.
  if v_p.code_hash is null then
    if not coalesce(p_set_code, false) then
      return jsonb_build_object('status', 'reset', 'name', v_p.name, 'swatch', v_p.swatch,
                                'fresh', v_p.code_set_at is null);
    end if;
    if length(v_code) < 4 then
      return santa.err('Make your code at least 4 characters long.', '{"field": "code"}');
    end if;
    if length(v_code) > 40 then
      return santa.err('Keep your code under 40 characters.', '{"field": "code"}');
    end if;
    update santa.people
       set code_hash = extensions.crypt(v_code, extensions.gen_salt('bf', 8)), code_set_at = now(),
           failed = 0, locked_until = null, updated_at = now()
     where id = v_p.id
    returning * into v_p;
    return jsonb_build_object('status', 'ok', 'token', santa.new_session(v_p.id), 'me', santa.me_json(v_p));
  end if;

  if v_code = '' then
    return jsonb_build_object('status', 'existing', 'name', v_p.name, 'swatch', v_p.swatch);
  end if;

  if v_p.locked_until is not null and v_p.locked_until > now() then
    v_mins := ceil(extract(epoch from v_p.locked_until - now()) / 60);
    return santa.err(format('Too many wrong codes. Try again in %s minute%s, or ask your organiser to reset it.',
                            v_mins, case when v_mins = 1 then '' else 's' end), '{"field": "code"}');
  end if;

  if extensions.crypt(v_code, v_p.code_hash) <> v_p.code_hash then
    update santa.people
       set failed       = case when failed + 1 >= 8 then 0 else failed + 1 end,
           locked_until = case when failed + 1 >= 8 then now() + interval '10 minutes' else null end
     where id = v_p.id;
    if coalesce(p_join, false) then
      return santa.err(format('%s has already joined, and that code doesn''t match. If that''s you, use the code you made before. If not, add your surname.', v_p.name),
                       '{"field": "name"}');
    end if;
    return santa.err('That code doesn''t match. Check for typos, or ask your organiser to reset it.', '{"field": "code"}');
  end if;

  if v_p.failed > 0 then
    update santa.people set failed = 0 where id = v_p.id;
  end if;
  return jsonb_build_object('status', 'ok', 'token', santa.new_session(v_p.id), 'me', santa.me_json(v_p));
end $$;

-- Everything the signed-in person sees: their own list, the event, and (after the draw) their person.
create or replace function public.santa_me(p_token text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_id    uuid := santa.person_for(p_token);
  v_p     santa.people;
  v_s     santa.settings;
  v_match jsonb;
  v_rid   uuid;
begin
  if v_id is null then
    return santa.err('Please sign in again.', '{"signedOut": true}');
  end if;
  select * into v_p from santa.people where id = v_id;
  select * into v_s from santa.settings where id = 1;
  if v_s.drawn_at is not null and v_p.match_enc is not null then
    begin
      v_rid := extensions.pgp_sym_decrypt(v_p.match_enc, v_s.match_key)::uuid;
      select jsonb_build_object('name', r.name, 'swatch', r.swatch, 'wishlist', r.wishlist)
        into v_match from santa.people r where r.id = v_rid;
    exception when others then
      v_match := null;
    end;
  end if;
  return jsonb_build_object(
    'me',      santa.me_json(v_p),
    'event',   santa.event_json(),
    'drawn',   v_s.drawn_at is not null,
    'count',   (select count(*) from santa.people),
    'match',   v_match,
    'changed', v_match is not null and v_p.match_changed_at is not null);
end $$;

create or replace function public.santa_save_wishlist(p_token text, p_items jsonb) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_id    uuid := santa.person_for(p_token);
  v_clean jsonb;
begin
  if v_id is null then
    return santa.err('Please sign in again.', '{"signedOut": true}');
  end if;
  if jsonb_typeof(p_items) is distinct from 'array' then
    return santa.err('Your wishlist could not be saved. Reload the page and try again.');
  end if;
  if jsonb_array_length(p_items) > 12 then
    return santa.err('Keep it to 12 ideas or fewer.');
  end if;
  select coalesce(jsonb_agg(x.item order by x.ord), '[]'::jsonb) into v_clean
    from (
      select t.ord, jsonb_strip_nulls(jsonb_build_object(
               'id',    left(coalesce(nullif(t.e->>'id', ''), md5(random()::text)), 40),
               'title', santa.clean_text(t.e->>'title', 160),
               'url',   case when t.e->>'url' ~* '^https?://[^\s"<>]+$' and length(t.e->>'url') <= 800 then t.e->>'url' end,
               'image', case when t.e->>'image' ~* '^https://[^\s"''<>]+$' and length(t.e->>'image') <= 800 then t.e->>'image' end,
               'site',  nullif(santa.clean_text(t.e->>'site', 60), ''),
               'price', nullif(santa.clean_text(t.e->>'price', 24), ''))) as item
        from jsonb_array_elements(p_items) with ordinality as t(e, ord)
       where jsonb_typeof(t.e) = 'object' and santa.clean_text(t.e->>'title', 160) <> ''
    ) x;
  update santa.people
     set wishlist = v_clean, item_count = jsonb_array_length(v_clean), updated_at = now()
   where id = v_id;
  return jsonb_build_object('wishlist', v_clean);
end $$;

create or replace function public.santa_seen(p_token text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_id uuid := santa.person_for(p_token);
begin
  if v_id is null then
    return santa.err('Please sign in again.', '{"signedOut": true}');
  end if;
  update santa.people set seen_at = coalesce(seen_at, now()), match_changed_at = null
   where id = v_id and match_enc is not null and (seen_at is null or match_changed_at is not null);
  return jsonb_build_object('ok', true);
end $$;

-- Name, picture and price for a Takealot link. Other links get named from their address by the page.
create or replace function public.santa_preview(p_token text, p_url text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_url    text := btrim(coalesce(p_url, ''));
  v_status int;
  v_body   text;
  v_title  text;
  v_image  text;
  v_price  text;
begin
  if santa.person_for(p_token) is null then
    return santa.err('Please sign in again.', '{"signedOut": true}');
  end if;
  if v_url !~* '^https://([a-z0-9-]+\.)*takealot\.com(/[^\s"<>]*)?$' or length(v_url) > 800 then
    return jsonb_build_object('url', v_url);
  end if;
  begin
    perform extensions.http_set_curlopt('CURLOPT_TIMEOUT', '6');
    perform extensions.http_set_curlopt('CURLOPT_USERAGENT', 'Mozilla/5.0 (compatible; SecretSantaLinkPreview/1.0)');
    select r.status, r.content into v_status, v_body from extensions.http_get(v_url) r;
  exception when others then
    return jsonb_build_object('url', v_url);
  end;
  if v_status is distinct from 200 or v_body is null then
    return jsonb_build_object('url', v_url);
  end if;
  v_body  := left(v_body, 3000000);
  v_title := coalesce(santa.meta(v_body, 'og:title'), santa.meta(v_body, 'twitter:title'));
  v_title := btrim(split_part(v_title, ' | ', 1));
  if v_title ~* '(just a moment|access denied|attention required|online shopping|page not found)' then
    v_title := null;
  end if;
  v_image := coalesce(santa.meta(v_body, 'og:image'), santa.meta(v_body, 'twitter:image'));
  if v_image !~* '^https://[^\s"''<>]+$' then
    v_image := null;
  end if;
  v_price := coalesce(santa.meta(v_body, 'product:price:amount'), santa.meta(v_body, 'og:price:amount'),
                      substring(v_body from '"price"\s*:\s*"?([0-9]+(?:\.[0-9]+)?)'));
  return jsonb_strip_nulls(jsonb_build_object('url', v_url, 'title', nullif(v_title, ''),
                                              'image', v_image, 'price', v_price));
end $$;


-- ---------------------------------------------------------------- organiser API (needs the organiser code)

-- Who has joined and how far their wishlist is. Never who has whom.
create or replace function public.santa_admin(p_code text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
begin
  if not santa.admin_ok(p_code) then
    return santa.admin_denied();
  end if;
  return jsonb_build_object(
    'event',   santa.event_json(),
    'drawnAt', (select drawn_at from santa.settings where id = 1),
    'people',  coalesce((select jsonb_agg(jsonb_build_object(
                   'id', p.id, 'name', p.name, 'swatch', p.swatch, 'items', p.item_count,
                   'joinedAt', p.created_at, 'seen', p.seen_at is not null,
                   'needsCode', p.code_hash is null, 'codeSet', p.code_set_at is not null,
                   'inDraw', p.match_enc is not null)
                 order by p.name_key) from santa.people p), '[]'::jsonb));
end $$;

create or replace function public.santa_admin_event(p_code text, p_event jsonb) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
begin
  if not santa.admin_ok(p_code) then
    return santa.admin_denied();
  end if;
  update santa.settings set event = jsonb_build_object(
      'name',   santa.clean_text(p_event->>'name', 60),
      'budget', santa.clean_text(p_event->>'budget', 24),
      'date',   case when p_event->>'date' ~ '^\d{4}-\d{2}-\d{2}$' then p_event->>'date' else '' end,
      'note',   santa.clean_text(p_event->>'note', 240))
   where id = 1;
  return jsonb_build_object('event', santa.event_json());
end $$;

-- Shuffles everyone into one big circle: each person gives to the next, so nobody swaps with each other.
create or replace function public.santa_admin_draw(p_code text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_ids uuid[];
  v_n   int;
  v_key text;
begin
  if not santa.admin_ok(p_code) then
    return santa.admin_denied();
  end if;
  lock table santa.people in share row exclusive mode;
  if (select drawn_at is not null from santa.settings where id = 1) then
    return santa.err('Names are already drawn. Undo the draw first if you need to draw again.');
  end if;
  select array_agg(p.id order by extensions.gen_random_bytes(16)) into v_ids from santa.people p;
  v_n := coalesce(array_length(v_ids, 1), 0);
  if v_n < 3 then
    return santa.err('You need at least 3 people to draw names.');
  end if;
  select match_key into v_key from santa.settings where id = 1;
  for i in 1..v_n loop
    update santa.people
       set match_enc = extensions.pgp_sym_encrypt(v_ids[(i % v_n) + 1]::text, v_key),
           seen_at = null, match_changed_at = null
     where id = v_ids[i];
  end loop;
  update santa.settings set drawn_at = now() where id = 1;
  return jsonb_build_object('ok', true, 'count', v_n);
end $$;

create or replace function public.santa_admin_undraw(p_code text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
begin
  if not santa.admin_ok(p_code) then
    return santa.admin_denied();
  end if;
  update santa.people set match_enc = null, seen_at = null, match_changed_at = null
   where match_enc is not null or seen_at is not null or match_changed_at is not null;
  update santa.settings set drawn_at = null where id = 1;
  return jsonb_build_object('ok', true);
end $$;

-- Forgot their code: they choose a new one next time. Signs them out everywhere.
create or replace function public.santa_admin_reset(p_code text, p_id uuid) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
begin
  if not santa.admin_ok(p_code) then
    return santa.admin_denied();
  end if;
  update santa.people set code_hash = null, failed = 0, locked_until = null, updated_at = now() where id = p_id;
  if not found then
    return santa.err('That person is no longer on the list.');
  end if;
  delete from santa.sessions where person_id = p_id;
  return jsonb_build_object('ok', true);
end $$;

-- Add someone by name. They tap their name and make up their own code.
-- After the draw they're slotted into the circle: one giver (someone who hasn't opened their
-- gift yet, if there is one) buys for them instead, and they take over that giver's old person.
create or replace function public.santa_admin_add(p_code text, p_name text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_name  text := santa.clean_text(p_name, 40);
  v_new   santa.people;
  v_g     santa.people;
  v_drawn boolean;
  v_key   text;
begin
  if not santa.admin_ok(p_code) then
    return santa.admin_denied();
  end if;
  if v_name = '' then
    return santa.err('Type a name first.');
  end if;
  lock table santa.people in share row exclusive mode;
  if exists (select 1 from santa.people where name_key = lower(v_name)) then
    return santa.err(format('%s is already on the list.', v_name));
  end if;
  if (select count(*) from santa.people) >= 150 then
    return santa.err('This Secret Santa is full.');
  end if;
  insert into santa.people (name, name_key, swatch)
  values (v_name, lower(v_name), santa.pick_swatch())
  returning * into v_new;

  select drawn_at is not null, match_key into v_drawn, v_key from santa.settings where id = 1;
  if v_drawn then
    select * into v_g from santa.people
     where match_enc is not null and id <> v_new.id
     order by (seen_at is not null), extensions.gen_random_bytes(16)
     limit 1;
    if found then
      update santa.people set match_enc = v_g.match_enc where id = v_new.id;
      update santa.people
         set match_enc = extensions.pgp_sym_encrypt(v_new.id::text, v_key),
             match_changed_at = case when seen_at is not null then now() else null end
       where id = v_g.id;
    end if;
  end if;
  return jsonb_build_object('ok', true, 'id', v_new.id, 'name', v_new.name);
end $$;

-- Fix the spelling of someone's name.
create or replace function public.santa_admin_rename(p_code text, p_id uuid, p_name text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_name text := santa.clean_text(p_name, 40);
begin
  if not santa.admin_ok(p_code) then
    return santa.admin_denied();
  end if;
  if v_name = '' then
    return santa.err('Type a name first.');
  end if;
  begin
    update santa.people set name = v_name, name_key = lower(v_name), updated_at = now() where id = p_id;
  exception when unique_violation then
    return santa.err(format('%s is already on the list.', v_name));
  end;
  if not found then
    return santa.err('That person is no longer on the list.');
  end if;
  return jsonb_build_object('ok', true, 'name', v_name);
end $$;

-- Remove someone and their wishlist. After the draw the circle closes up: whoever was buying
-- for them now buys for the person they were buying for. Nobody else's person changes.
create or replace function public.santa_admin_remove(p_code text, p_id uuid) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_t     santa.people;
  v_drawn boolean;
  v_key   text;
  v_giver uuid;
begin
  if not santa.admin_ok(p_code) then
    return santa.admin_denied();
  end if;
  lock table santa.people in share row exclusive mode;
  select * into v_t from santa.people where id = p_id;
  if not found then
    return santa.err('That person is no longer on the list.');
  end if;
  select drawn_at is not null, match_key into v_drawn, v_key from santa.settings where id = 1;
  if v_drawn and v_t.match_enc is not null then
    select p.id into v_giver from santa.people p
     where p.id <> v_t.id and p.match_enc is not null and santa.match_of(p.match_enc, v_key) = v_t.id
     limit 1;
    if v_giver is not null then
      if santa.match_of(v_t.match_enc, v_key) = v_giver then
        return santa.err('Only two people are left in the draw. Undo the draw first, then remove them.');
      end if;
      update santa.people
         set match_enc = v_t.match_enc,
             match_changed_at = case when seen_at is not null then now() else null end
       where id = v_giver;
    end if;
  end if;
  delete from santa.people where id = p_id;
  return jsonb_build_object('ok', true);
end $$;


-- ---------------------------------------------------------------- permissions

revoke all on all functions in schema santa from public, anon, authenticated;

revoke all on function public.santa_event()                                  from public;
revoke all on function public.santa_enter(text, text, boolean, boolean)      from public;
revoke all on function public.santa_me(text)                                 from public;
revoke all on function public.santa_save_wishlist(text, jsonb)               from public;
revoke all on function public.santa_seen(text)                               from public;
revoke all on function public.santa_preview(text, text)                      from public;
revoke all on function public.santa_admin(text)                              from public;
revoke all on function public.santa_admin_event(text, jsonb)                 from public;
revoke all on function public.santa_admin_draw(text)                         from public;
revoke all on function public.santa_admin_undraw(text)                       from public;
revoke all on function public.santa_admin_reset(text, uuid)                  from public;
revoke all on function public.santa_admin_remove(text, uuid)                 from public;
revoke all on function public.santa_admin_add(text, text)                    from public;
revoke all on function public.santa_admin_rename(text, uuid, text)           from public;

grant execute on function public.santa_event()                               to anon, authenticated;
grant execute on function public.santa_enter(text, text, boolean, boolean)   to anon, authenticated;
grant execute on function public.santa_me(text)                              to anon, authenticated;
grant execute on function public.santa_save_wishlist(text, jsonb)            to anon, authenticated;
grant execute on function public.santa_seen(text)                            to anon, authenticated;
grant execute on function public.santa_preview(text, text)                   to anon, authenticated;
grant execute on function public.santa_admin(text)                           to anon, authenticated;
grant execute on function public.santa_admin_event(text, jsonb)              to anon, authenticated;
grant execute on function public.santa_admin_draw(text)                      to anon, authenticated;
grant execute on function public.santa_admin_undraw(text)                    to anon, authenticated;
grant execute on function public.santa_admin_reset(text, uuid)               to anon, authenticated;
grant execute on function public.santa_admin_remove(text, uuid)              to anon, authenticated;
grant execute on function public.santa_admin_add(text, text)                 to anon, authenticated;
grant execute on function public.santa_admin_rename(text, uuid, text)        to anon, authenticated;

notify pgrst, 'reload schema';
