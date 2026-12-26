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
