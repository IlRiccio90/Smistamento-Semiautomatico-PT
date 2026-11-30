-- ============================================================================
-- SMISTAMENTO SEMIAUTOMATICO PT - Separazione Tabelle ZONE e LINEE_MERCATO
-- ============================================================================

-- 1. Tipo documento sui Libretti PDF ('ZONA' | 'LINEA_MERCATO')
alter table public.center_pdfs
  add column if not exists tipo text not null default 'ZONA';

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'center_pdfs_tipo_check'
  ) then
    alter table public.center_pdfs
      add constraint center_pdfs_tipo_check check (tipo in ('ZONA', 'LINEA_MERCATO'));
  end if;
end $$;

update public.center_pdfs
set tipo = 'LINEA_MERCATO'
where (
  file_name ~* '(?:linea[\s_-]*mercato|\bLM[\s_-]*[0-9]{1,3}\b)'
  or zone_number ~* '^LM\s*[0-9]{1,3}'
)
and tipo <> 'LINEA_MERCATO';

-- 2. Tabella separata ZONE (Zone Ordinarie di recapito)
create table if not exists public.zone (
  id uuid primary key default gen_random_uuid(),
  center_id uuid not null references public.centers(id) on delete cascade,
  pdf_id uuid not null references public.center_pdfs(id) on delete cascade,
  tipo text not null default 'ZONA' check (tipo = 'ZONA'),
  zona text not null,
  subzona text not null,
  prog text not null default '',
  comune text not null,
  comune_norm text not null,
  frazione text not null default '',
  tipo_strada text not null,
  tipo_strada_norm text not null,
  nome_strada text not null,
  nome_strada_norm text not null,
  nome_tokens text[] not null default '{}',
  civico_raw text not null default '',
  civico_num integer,
  civico_suffix text not null default '',
  civico_start integer,
  civico_end integer,
  parity text not null default 'all' check (parity in ('all', 'even', 'odd')),
  is_snc boolean not null default false,
  scala text not null default '',
  note text not null default '',
  raw_address text not null,
  version_changed integer not null default 1,
  deleted boolean not null default false
);

create index if not exists idx_zone_sync on public.zone(center_id, version_changed, deleted);
create index if not exists idx_zone_comune on public.zone(center_id, comune_norm);

-- 3. Tabella separata LINEE_MERCATO (Eccezioni per civici specifici)
create table if not exists public.linee_mercato (
  id uuid primary key default gen_random_uuid(),
  center_id uuid not null references public.centers(id) on delete cascade,
  pdf_id uuid not null references public.center_pdfs(id) on delete cascade,
  tipo text not null default 'LINEA_MERCATO' check (tipo = 'LINEA_MERCATO'),
  linea_mercato text not null default '',
  zona text not null,
  subzona text not null default '',
  prog text not null default '',
  comune text not null,
  comune_norm text not null,
  frazione text not null default '',
  tipo_strada text not null,
  tipo_strada_norm text not null,
  nome_strada text not null,
  nome_strada_norm text not null,
  nome_tokens text[] not null default '{}',
  civico_raw text not null default '',
  civico_num integer,
  civico_suffix text not null default '',
  civico_start integer,
  civico_end integer,
  parity text not null default 'all' check (parity in ('all', 'even', 'odd')),
  is_snc boolean not null default false,
  scala text not null default '',
  note text not null default '',
  raw_address text not null,
  version_changed integer not null default 1,
  deleted boolean not null default false
);

create index if not exists idx_linee_mercato_sync on public.linee_mercato(center_id, version_changed, deleted);
create index if not exists idx_linee_mercato_comune on public.linee_mercato(center_id, comune_norm);

-- 4. Row Level Security & Privilegi
alter table public.zone enable row level security;
alter table public.linee_mercato enable row level security;

drop policy if exists "zone_select_all" on public.zone;
drop policy if exists "zone_write_admin" on public.zone;
create policy "zone_select_all" on public.zone
  for select using (true);
create policy "zone_write_admin" on public.zone
  for all using (public.is_active_admin()) with check (public.is_active_admin());

drop policy if exists "linee_mercato_select_all" on public.linee_mercato;
drop policy if exists "linee_mercato_write_admin" on public.linee_mercato;
create policy "linee_mercato_select_all" on public.linee_mercato
  for select using (true);
create policy "linee_mercato_write_admin" on public.linee_mercato
  for all using (public.is_active_admin()) with check (public.is_active_admin());

grant select on public.zone, public.linee_mercato to anon, authenticated;
grant insert, update, delete on public.zone, public.linee_mercato to authenticated;

-- 5. Backfill sicuro da center_addresses (se presenti record preesistenti)
insert into public.linee_mercato (
  id, center_id, pdf_id, tipo, linea_mercato, zona, subzona, prog,
  comune, comune_norm, frazione, tipo_strada, tipo_strada_norm,
  nome_strada, nome_strada_norm, nome_tokens,
  civico_raw, civico_num, civico_suffix, civico_start, civico_end,
  parity, is_snc, scala, note, raw_address, version_changed, deleted
)
select
  ca.id,
  ca.center_id,
  ca.pdf_id,
  'LINEA_MERCATO',
  regexp_replace(coalesce(nullif(regexp_replace(ca.zona, '[^0-9A-Za-z]', '', 'g'), ''), cp.zone_number), '^LM', '', 'i'),
  regexp_replace(ca.zona, '^LM\s*', '', 'i'),
  coalesce(ca.subzona, ''),
  ca.prog,
  ca.comune,
  ca.comune_norm,
  ca.frazione,
  ca.tipo_strada,
  ca.tipo_strada_norm,
  ca.nome_strada,
  ca.nome_strada_norm,
  ca.nome_tokens,
  ca.civico_raw,
  ca.civico_num,
  ca.civico_suffix,
  ca.civico_start,
  ca.civico_end,
  ca.parity,
  ca.is_snc,
  ca.scala,
  ca.note,
  ca.raw_address,
  ca.version_changed,
  ca.deleted
from public.center_addresses ca
join public.center_pdfs cp on cp.id = ca.pdf_id
where cp.tipo = 'LINEA_MERCATO' or ca.zona ~* '^LM\s*[0-9]'
on conflict (id) do nothing;

insert into public.zone (
  id, center_id, pdf_id, tipo, zona, subzona, prog,
  comune, comune_norm, frazione, tipo_strada, tipo_strada_norm,
  nome_strada, nome_strada_norm, nome_tokens,
  civico_raw, civico_num, civico_suffix, civico_start, civico_end,
  parity, is_snc, scala, note, raw_address, version_changed, deleted
)
select
  ca.id,
  ca.center_id,
  ca.pdf_id,
  'ZONA',
  ca.zona,
  ca.subzona,
  ca.prog,
  ca.comune,
  ca.comune_norm,
  ca.frazione,
  ca.tipo_strada,
  ca.tipo_strada_norm,
  ca.nome_strada,
  ca.nome_strada_norm,
  ca.nome_tokens,
  ca.civico_raw,
  ca.civico_num,
  ca.civico_suffix,
  ca.civico_start,
  ca.civico_end,
  ca.parity,
  ca.is_snc,
  ca.scala,
  ca.note,
  ca.raw_address,
  ca.version_changed,
  ca.deleted
from public.center_addresses ca
join public.center_pdfs cp on cp.id = ca.pdf_id
where cp.tipo <> 'LINEA_MERCATO' and not (ca.zona ~* '^LM\s*[0-9]')
on conflict (id) do nothing;
