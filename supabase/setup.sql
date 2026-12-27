-- Sideboard sync. Run once in Supabase: SQL Editor > New query > paste > Run. Running it again does no harm.
-- One table holds every synced row. Only the account that owns a row can read or change it.
create sequence if not exists public.tracker_seq;

create table if not exists public.tracker_rows (
  user_id uuid    not null default auth.uid() references auth.users (id) on delete cascade,
  tbl     text    not null check (tbl in ('decks', 'versions', 'events', 'matches', 'games', 'side_plans', 'settings')),
  id      text    not null check (length(id) <= 100),
  data    jsonb   not null default '{}',
  deleted boolean not null default false,
  changed bigint  not null,                 -- when the device changed it (ms)
  seq     bigint  not null default 0,       -- the order rows arrived here
  primary key (user_id, tbl, id)
);
create index if not exists tracker_rows_seq on public.tracker_rows (user_id, seq);

-- A device that was offline must not overwrite a newer change.
create or replace function public.tracker_stamp() returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and new.changed <= old.changed then return null; end if;
  new.seq := nextval('public.tracker_seq');
  return new;
end $$;
drop trigger if exists tracker_stamp on public.tracker_rows;
create trigger tracker_stamp before insert or update on public.tracker_rows for each row execute function public.tracker_stamp();

alter table public.tracker_rows enable row level security;
drop policy if exists "own rows" on public.tracker_rows;
create policy "own rows" on public.tracker_rows for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

revoke all on public.tracker_rows from anon;
grant select, insert, update on public.tracker_rows to authenticated;
revoke all on sequence public.tracker_seq from anon;
grant usage on sequence public.tracker_seq to authenticated;

-- ---------- Photos on quick notes ----------
-- Small pictures (a phone photo is shrunk before it is sent), readable only by the account that took them.
create table if not exists public.tracker_photos (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  id      text not null check (length(id) <= 100),
  data    text not null check (length(data) <= 400000 and data like 'data:image/jpeg;base64,%'),
  made    timestamptz not null default now(),
  primary key (user_id, id)
);
-- At most 300 photos an account, so one account can't fill the database.
create or replace function public.tracker_photo_room() returns trigger language plpgsql set search_path = '' as $$
begin
  if (select count(*) from public.tracker_photos p where p.user_id = new.user_id) >= 300 then
    raise exception 'You have 300 note photos, which is the most an account can keep. Delete some first';
  end if;
  return new;
end $$;
drop trigger if exists tracker_photo_room on public.tracker_photos;
create trigger tracker_photo_room before insert on public.tracker_photos for each row execute function public.tracker_photo_room();
alter table public.tracker_photos enable row level security;
drop policy if exists "own photos" on public.tracker_photos;
create policy "own photos" on public.tracker_photos for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
revoke all on public.tracker_photos from anon, authenticated;
grant select, insert, delete on public.tracker_photos to authenticated;

-- ---------- Testing groups ----------
-- Friends pool totals per deck and matchup, and nothing else. No account can read or change these tables directly:
-- everything goes through the functions below, and each one checks that the caller is in the group.
create table if not exists public.tracker_groups (
  id   uuid primary key default gen_random_uuid(),
  name text not null check (length(name) between 1 and 60),
  code text not null unique,                 -- what a friend types to join
  made timestamptz not null default now()
);
create table if not exists public.tracker_members (
  id       uuid primary key default gen_random_uuid(),   -- shown to the group instead of the account's id
  group_id uuid not null references public.tracker_groups (id) on delete cascade,
  user_id  uuid not null references auth.users (id) on delete cascade,
  name     text not null check (length(name) between 1 and 40),
  lead     boolean not null default false,   -- may remove members and change the code
  joined   timestamptz not null default now(),
  unique (group_id, user_id)
);
create index if not exists tracker_members_user on public.tracker_members (user_id);
create table if not exists public.tracker_results (
  member_id uuid not null references public.tracker_members (id) on delete cascade,
  game text not null check (game in ('pokemon', 'yugioh', 'swu')),
  deck text not null check (length(deck) between 1 and 60),
  opp  text not null check (length(opp) between 1 and 60),
  n int not null, w int not null, first_n int not null, first_w int not null, second_n int not null, second_w int not null,
  primary key (member_id, game, deck, opp),
  check (n between 0 and 100000 and w between 0 and n and first_n between 0 and 300000 and first_w between 0 and first_n and second_n between 0 and 300000 and second_w between 0 and second_n)
);
alter table public.tracker_groups enable row level security;
alter table public.tracker_members enable row level security;
alter table public.tracker_results enable row level security;
revoke all on public.tracker_groups, public.tracker_members, public.tracker_results from anon, authenticated;

create or replace function public.tracker_code() returns text language sql volatile set search_path = '' as
$$ select upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 12)) $$;

-- Your membership of a group, or an error when you aren't in it.
create or replace function public.tracker_member(grp uuid, must_lead boolean default false) returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare m public.tracker_members;
begin
  select * into m from public.tracker_members t where t.group_id = grp and t.user_id = auth.uid();
  if m.id is null then raise exception 'You are not in that group'; end if;
  if must_lead and not m.lead then raise exception 'Only the person who runs the group can do that'; end if;
  return m.id;
end $$;

create or replace function public.tracker_group_create(group_name text, my_name text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare g uuid;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  if (select count(*) from public.tracker_members t where t.user_id = auth.uid()) >= 20 then raise exception 'You can be in at most 20 groups'; end if;
  insert into public.tracker_groups (name, code) values (trim(group_name), public.tracker_code()) returning id into g;
  insert into public.tracker_members (group_id, user_id, name, lead) values (g, auth.uid(), trim(my_name), true);
  return g;
end $$;

create or replace function public.tracker_group_join(join_code text, my_name text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare g uuid;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  -- The lock keeps two people from taking the last place at once.
  select t.id into g from public.tracker_groups t where t.code = upper(regexp_replace(join_code, '[^0-9A-Za-z]', '', 'g')) for update;
  if g is null then raise exception 'No group has that code'; end if;
  if exists (select 1 from public.tracker_members t where t.group_id = g and t.user_id = auth.uid()) then return g; end if;
  if (select count(*) from public.tracker_members t where t.group_id = g) >= 50 then raise exception 'That group is full'; end if;
  if (select count(*) from public.tracker_members t where t.user_id = auth.uid()) >= 20 then raise exception 'You can be in at most 20 groups'; end if;
  insert into public.tracker_members (group_id, user_id, name) values (g, auth.uid(), trim(my_name));
  return g;
end $$;

-- Leaving takes your results with you. The longest-standing member then runs the group; an empty one goes.
create or replace function public.tracker_group_leave(grp uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.tracker_members t where t.id = public.tracker_member(grp);
  if not exists (select 1 from public.tracker_members t where t.group_id = grp) then
    delete from public.tracker_groups t where t.id = grp;
  elsif not exists (select 1 from public.tracker_members t where t.group_id = grp and t.lead) then
    update public.tracker_members set lead = true where id = (select t.id from public.tracker_members t where t.group_id = grp order by t.joined, t.id limit 1);
  end if;
end $$;

-- Removing someone also changes the code, so they can't walk straight back in.
create or replace function public.tracker_group_remove(grp uuid, member uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := public.tracker_member(grp, true);
begin
  if member = me then raise exception 'Use Leave to take yourself out'; end if;
  delete from public.tracker_members t where t.id = member and t.group_id = grp;
  update public.tracker_groups set code = public.tracker_code() where id = grp;
end $$;

create or replace function public.tracker_group_code(grp uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare c text := public.tracker_code();
begin
  perform public.tracker_member(grp, true);
  update public.tracker_groups set code = c where id = grp;
  return c;
end $$;

-- Replace what you share with a group. An empty list shares nothing.
create or replace function public.tracker_group_share(grp uuid, results jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := public.tracker_member(grp);
begin
  if jsonb_typeof(results) <> 'array' or jsonb_array_length(results) > 400 then raise exception 'Too many results to share'; end if;
  delete from public.tracker_results t where t.member_id = me;
  insert into public.tracker_results (member_id, game, deck, opp, n, w, first_n, first_w, second_n, second_w)
    select me, r.game, r.deck, r.opp, r.n, r.w, r.first_n, r.first_w, r.second_n, r.second_w
    from jsonb_to_recordset(results) as r (game text, deck text, opp text, n int, w int, first_n int, first_w int, second_n int, second_w int);
end $$;

-- Your groups, their members and everyone's totals.
create or replace function public.tracker_groups_mine() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', g.id, 'name', g.name, 'code', g.code, 'me', mine.id, 'lead', mine.lead,
    'members', (select jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'lead', t.lead) order by t.joined, t.id) from public.tracker_members t where t.group_id = g.id),
    'results', (select coalesce(jsonb_agg(to_jsonb(r) - 'member_id' || jsonb_build_object('name', t.name, 'member', t.id)), '[]') from public.tracker_results r join public.tracker_members t on t.id = r.member_id where t.group_id = g.id)
  ) order by g.made), '[]')
  from public.tracker_members mine join public.tracker_groups g on g.id = mine.group_id where mine.user_id = auth.uid()
$$;

-- Delete the caller's own account. Its rows, photos and shared results go with it; a group it ran passes to the next member.
create or replace function public.tracker_account_delete() returns void
language plpgsql security definer set search_path = '' as $$
declare g uuid;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  for g in select t.group_id from public.tracker_members t where t.user_id = auth.uid() loop perform public.tracker_group_leave(g); end loop;
  delete from auth.users where id = auth.uid();
end $$;

revoke execute on function public.tracker_account_delete() from public, anon, authenticated;
grant execute on function public.tracker_account_delete() to authenticated;
revoke execute on function public.tracker_code(), public.tracker_member(uuid, boolean), public.tracker_group_create(text, text), public.tracker_group_join(text, text), public.tracker_group_leave(uuid),
  public.tracker_group_remove(uuid, uuid), public.tracker_group_code(uuid), public.tracker_group_share(uuid, jsonb), public.tracker_groups_mine() from public, anon, authenticated;
grant execute on function public.tracker_group_create(text, text), public.tracker_group_join(text, text), public.tracker_group_leave(uuid),
  public.tracker_group_remove(uuid, uuid), public.tracker_group_code(uuid), public.tracker_group_share(uuid, jsonb), public.tracker_groups_mine() to authenticated;
notify pgrst, 'reload schema';
