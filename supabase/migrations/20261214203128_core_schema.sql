-- GDC_Map core schema
-- Maps, nested polities (empires containing kingdoms containing duchies...), map features
-- with PostGIS geometry in world units (SRID 0), notes, and terrain edit tiles.
-- Everything is owned through maps.owner_id and protected by RLS.

create extension if not exists postgis with schema extensions;

-- ---------------------------------------------------------------------------
-- Shared helpers
-- ---------------------------------------------------------------------------

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- maps
-- ---------------------------------------------------------------------------

create table public.maps (
  id            uuid primary key default gen_random_uuid(),
  owner_id      uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name          text not null,
  seed          bigint not null,
  width         integer not null default 32768 check (width > 0 and width % 512 = 0),
  height        integer not null default 16384 check (height > 0 and height % 512 = 0),
  units_per_km  real not null default 16 check (units_per_km > 0),
  settings      jsonb not null default '{}'::jsonb,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  deleted_at    timestamptz
);
comment on table public.maps is 'One world map. width/height in world units (1 unit = 1 px at LOD 0), multiples of 512.';

create index maps_owner_id_idx on public.maps (owner_id);

create trigger maps_set_updated_at before update on public.maps
  for each row execute function public.set_updated_at();

-- Owner check used by every child table's RLS policies (switched to SECURITY INVOKER in 20261214203158).
create or replace function public.is_map_owner(p_map_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.maps m
    where m.id = p_map_id and m.owner_id = (select auth.uid())
  );
$$;
revoke execute on function public.is_map_owner(uuid) from public, anon;
grant execute on function public.is_map_owner(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- polities: any political/administrative entity (empire, kingdom, duchy, free city, province...)
-- Nesting lives in polity_relations so one polity can have several overlords over time
-- (e.g. a duchy that is a vassal of a kingdom AND a member state of an empire).
-- ---------------------------------------------------------------------------

create table public.polities (
  id                  uuid primary key default gen_random_uuid(),
  map_id              uuid not null references public.maps (id) on delete cascade,
  name                text not null,
  kind                text not null default 'kingdom' check (kind in (
                        'empire', 'kingdom', 'principality', 'duchy', 'county', 'march', 'barony',
                        'free_city', 'city_state', 'theocracy', 'republic', 'confederation',
                        'league', 'tribe', 'province', 'district', 'other')),
  is_sovereign        boolean not null default true,
  color               text,
  capital_feature_id  uuid,  -- FK added after features exists
  tags                text[] not null default '{}',
  chapter_from        integer,
  chapter_to          integer,
  sort_order          integer not null default 0,
  props               jsonb not null default '{}'::jsonb,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  deleted_at          timestamptz,
  constraint polities_chapter_range check (chapter_from is null or chapter_to is null or chapter_from <= chapter_to)
);
comment on table public.polities is 'Political or administrative entities. Hierarchy is in polity_relations.';
comment on column public.polities.is_sovereign is 'false for administrative subdivisions (province, district) that are not polities in their own right.';

create index polities_map_id_idx on public.polities (map_id);
create index polities_tags_idx on public.polities using gin (tags);

create trigger polities_set_updated_at before update on public.polities
  for each row execute function public.set_updated_at();

create table public.polity_relations (
  id            uuid primary key default gen_random_uuid(),
  map_id        uuid not null references public.maps (id) on delete cascade,
  subject_id    uuid not null references public.polities (id) on delete cascade,
  overlord_id   uuid not null references public.polities (id) on delete cascade,
  relation      text not null default 'part_of' check (relation in (
                  'part_of',          -- administrative subdivision (province of a kingdom)
                  'vassal',           -- feudal vassal
                  'member_state',     -- member of an empire/confederation/league (HRE-style)
                  'protectorate',
                  'tributary',
                  'personal_union',
                  'autonomous',
                  'occupied')),
  is_primary    boolean not null default true,  -- the parent used for the main tree view
  chapter_from  integer,
  chapter_to    integer,
  props         jsonb not null default '{}'::jsonb,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  deleted_at    timestamptz,
  constraint polity_relations_not_self check (subject_id <> overlord_id),
  constraint polity_relations_chapter_range check (chapter_from is null or chapter_to is null or chapter_from <= chapter_to)
);
comment on table public.polity_relations is 'Edges of the polity hierarchy: subject is under overlord, optionally only during a chapter range. Keep at most one is_primary relation per subject per chapter.';

create index polity_relations_map_id_idx on public.polity_relations (map_id);
create index polity_relations_subject_idx on public.polity_relations (subject_id);
create index polity_relations_overlord_idx on public.polity_relations (overlord_id);

create trigger polity_relations_set_updated_at before update on public.polity_relations
  for each row execute function public.set_updated_at();

-- Same-map check + cycle guard (an empire cannot end up inside its own member).
create or replace function public.polity_relations_validate()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.deleted_at is not null then
    return new;
  end if;

  if not exists (select 1 from public.polities p where p.id = new.subject_id and p.map_id = new.map_id)
     or not exists (select 1 from public.polities p where p.id = new.overlord_id and p.map_id = new.map_id) then
    raise exception 'subject and overlord must belong to the same map as the relation';
  end if;

  if exists (
    with recursive ancestors(id) as (
      select r.overlord_id
      from public.polity_relations r
      where r.subject_id = new.overlord_id and r.deleted_at is null and r.id <> new.id
      union
      select r.overlord_id
      from public.polity_relations r
      join ancestors a on r.subject_id = a.id
      where r.deleted_at is null and r.id <> new.id
    )
    select 1 from ancestors where id = new.subject_id
  ) then
    raise exception 'polity relation would create a cycle';
  end if;

  return new;
end;
$$;

create trigger polity_relations_validate before insert or update on public.polity_relations
  for each row execute function public.polity_relations_validate();

-- ---------------------------------------------------------------------------
-- features: everything placed on the map
-- ---------------------------------------------------------------------------

create table public.features (
  id            uuid primary key default gen_random_uuid(),
  map_id        uuid not null references public.maps (id) on delete cascade,
  type          text not null check (type in ('settlement', 'landmark', 'asset', 'region', 'route', 'label')),
  subtype       text,                -- settlement: capital/city/town/village; route: road/river/sea_route/journey; ...
  name          text,
  geom          extensions.geometry(Geometry, 0) not null,
  polity_id     uuid references public.polities (id) on delete set null,
  tags          text[] not null default '{}',
  min_zoom      real,
  max_zoom      real,
  chapter_from  integer,
  chapter_to    integer,
  props         jsonb not null default '{}'::jsonb,  -- population, asset_id, rotation, scale, label style...
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  deleted_at    timestamptz,
  constraint features_chapter_range check (chapter_from is null or chapter_to is null or chapter_from <= chapter_to),
  constraint features_geom_matches_type check (
    case type
      when 'region' then extensions.geometrytype(geom) in ('POLYGON', 'MULTIPOLYGON')
      when 'route'  then extensions.geometrytype(geom) in ('LINESTRING', 'MULTILINESTRING')
      when 'label'  then extensions.geometrytype(geom) in ('POINT', 'LINESTRING')
      else extensions.geometrytype(geom) = 'POINT'
    end)
);
comment on column public.features.polity_id is 'Owner polity. For regions this is the territory of that polity; a parent polity''s territory is the union of its own and its subjects'' regions (see polity_territory).';

create index features_geom_idx on public.features using gist (geom);
create index features_map_type_idx on public.features (map_id, type);
create index features_polity_id_idx on public.features (polity_id);
create index features_tags_idx on public.features using gin (tags);

create trigger features_set_updated_at before update on public.features
  for each row execute function public.set_updated_at();

create or replace function public.features_validate()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.polity_id is not null
     and not exists (select 1 from public.polities p where p.id = new.polity_id and p.map_id = new.map_id) then
    raise exception 'feature polity must belong to the same map';
  end if;
  return new;
end;
$$;

create trigger features_validate before insert or update on public.features
  for each row execute function public.features_validate();

alter table public.polities
  add constraint polities_capital_feature_fk
  foreign key (capital_feature_id) references public.features (id) on delete set null;

-- ---------------------------------------------------------------------------
-- notes
-- ---------------------------------------------------------------------------

create table public.notes (
  id          uuid primary key default gen_random_uuid(),
  map_id      uuid not null references public.maps (id) on delete cascade,
  feature_id  uuid references public.features (id) on delete set null,
  polity_id   uuid references public.polities (id) on delete set null,
  chapter     integer,
  title       text not null default '',
  body        text not null default '',
  tags        text[] not null default '{}',
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  deleted_at  timestamptz
);

create index notes_map_id_idx on public.notes (map_id);
create index notes_feature_id_idx on public.notes (feature_id);
create index notes_polity_id_idx on public.notes (polity_id);

create trigger notes_set_updated_at before update on public.notes
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- edit_tiles: sparse terrain edits; binary data in Storage bucket `edit-tiles` (phase 5)
-- ---------------------------------------------------------------------------

create table public.edit_tiles (
  map_id        uuid not null references public.maps (id) on delete cascade,
  kind          text not null check (kind in ('height', 'biome')),
  tx            integer not null,
  ty            integer not null,
  storage_path  text not null,
  updated_at    timestamptz not null default now(),
  primary key (map_id, kind, tx, ty)
);

create trigger edit_tiles_set_updated_at before update on public.edit_tiles
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Hierarchy queries
-- ---------------------------------------------------------------------------

-- Tree of polities via primary relations, optionally as of a chapter.
create or replace function public.polity_tree(p_map_id uuid, p_chapter integer default null)
returns table (polity_id uuid, parent_id uuid, relation text, depth integer, path uuid[])
language sql
stable
set search_path = ''
as $$
  with recursive
  rel as (
    select r.subject_id, r.overlord_id, r.relation
    from public.polity_relations r
    where r.map_id = p_map_id and r.deleted_at is null and r.is_primary
      and (p_chapter is null or (
        (r.chapter_from is null or r.chapter_from <= p_chapter) and
        (r.chapter_to   is null or r.chapter_to   >= p_chapter)))
  ),
  live as (
    select p.id
    from public.polities p
    where p.map_id = p_map_id and p.deleted_at is null
      and (p_chapter is null or (
        (p.chapter_from is null or p.chapter_from <= p_chapter) and
        (p.chapter_to   is null or p.chapter_to   >= p_chapter)))
  ),
  tree as (
    select l.id as polity_id, null::uuid as parent_id, null::text as relation, 0 as depth, array[l.id] as path
    from live l
    where not exists (select 1 from rel where rel.subject_id = l.id and rel.overlord_id in (select id from live))
    union all
    select rel.subject_id, rel.overlord_id, rel.relation, t.depth + 1, t.path || rel.subject_id
    from tree t
    join rel on rel.overlord_id = t.polity_id
    join live l on l.id = rel.subject_id
    where not rel.subject_id = any (t.path)
  )
  select * from tree;
$$;

-- Every polity under p_polity_id (all relation types), including itself.
create or replace function public.polity_descendants(p_polity_id uuid, p_chapter integer default null)
returns table (polity_id uuid)
language sql
stable
set search_path = ''
as $$
  with recursive sub(id) as (
    select p_polity_id
    union
    select r.subject_id
    from public.polity_relations r
    join sub on r.overlord_id = sub.id
    where r.deleted_at is null
      and (p_chapter is null or (
        (r.chapter_from is null or r.chapter_from <= p_chapter) and
        (r.chapter_to   is null or r.chapter_to   >= p_chapter)))
  )
  select id from sub;
$$;

-- Territory of a polity = union of region features owned by it and everything under it.
create or replace function public.polity_territory(p_polity_id uuid, p_chapter integer default null)
returns extensions.geometry
language sql
stable
set search_path = ''
as $$
  select extensions.st_union(f.geom)
  from public.features f
  join public.polity_descendants(p_polity_id, p_chapter) d on d.polity_id = f.polity_id
  where f.type = 'region' and f.deleted_at is null
    and (p_chapter is null or (
      (f.chapter_from is null or f.chapter_from <= p_chapter) and
      (f.chapter_to   is null or f.chapter_to   >= p_chapter)));
$$;

revoke execute on function public.polity_tree(uuid, integer) from public, anon;
revoke execute on function public.polity_descendants(uuid, integer) from public, anon;
revoke execute on function public.polity_territory(uuid, integer) from public, anon;
grant execute on function public.polity_tree(uuid, integer) to authenticated;
grant execute on function public.polity_descendants(uuid, integer) to authenticated;
grant execute on function public.polity_territory(uuid, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- Row level security: only the map owner can see or change anything
-- ---------------------------------------------------------------------------

alter table public.maps             enable row level security;
alter table public.polities         enable row level security;
alter table public.polity_relations enable row level security;
alter table public.features         enable row level security;
alter table public.notes            enable row level security;
alter table public.edit_tiles       enable row level security;

create policy maps_owner_all on public.maps
  for all to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));

create policy polities_owner_all on public.polities
  for all to authenticated
  using (public.is_map_owner(map_id))
  with check (public.is_map_owner(map_id));

create policy polity_relations_owner_all on public.polity_relations
  for all to authenticated
  using (public.is_map_owner(map_id))
  with check (public.is_map_owner(map_id));

create policy features_owner_all on public.features
  for all to authenticated
  using (public.is_map_owner(map_id))
  with check (public.is_map_owner(map_id));

create policy notes_owner_all on public.notes
  for all to authenticated
  using (public.is_map_owner(map_id))
  with check (public.is_map_owner(map_id));

create policy edit_tiles_owner_all on public.edit_tiles
  for all to authenticated
  using (public.is_map_owner(map_id))
  with check (public.is_map_owner(map_id));
