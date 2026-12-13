-- AEROVA Historical Records: tables, indexes, RLS.
-- Run once in Supabase SQL Editor. Safe to re-run; it never drops data.
-- (If a table with the same name already exists, it is NOT altered.)
begin;

-- 1. Locations (city level; only places users search) --------------------
create table if not exists public.locations (
  id           uuid primary key default gen_random_uuid(),
  city         text not null check (length(btrim(city)) between 1 and 120),
  state        text not null default '' check (length(state) <= 120),
  country      text not null check (length(btrim(country)) between 1 and 120),
  country_code text not null check (country_code ~ '^[A-Z]{2}$'),
  latitude     double precision not null check (latitude between -90 and 90),
  longitude    double precision not null check (longitude between -180 and 180),
  timezone     text not null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create unique index if not exists locations_identity_uq on public.locations (
  country_code, lower(state), lower(city),
  round(latitude::numeric, 1), round(longitude::numeric, 1)
);
create index if not exists locations_created_idx on public.locations (created_at);

-- 2. Daily temperature ---------------------------------------------------
create table if not exists public.daily_weather (
  id               bigint generated always as identity primary key,
  location_id      uuid not null references public.locations(id) on delete cascade,
  observation_date date not null,               -- local date at the location
  temperature_max  numeric(5,2),
  temperature_min  numeric(5,2),
  temperature_unit text not null default 'celsius' check (temperature_unit = 'celsius'),
  data_source      text not null,
  is_modelled      boolean not null,
  created_at       timestamptz not null default now(),
  check (temperature_max is not null or temperature_min is not null),
  check (temperature_min <= temperature_max),
  unique (location_id, observation_date, data_source)
);
create index if not exists daily_weather_date_idx on public.daily_weather (observation_date);

-- 3. Daily air quality ---------------------------------------------------
-- Pollutants are daily means in µg/m³ (including CO).
create table if not exists public.daily_air_quality (
  id               bigint generated always as identity primary key,
  location_id      uuid not null references public.locations(id) on delete cascade,
  observation_date date not null,
  aqi_max          numeric(6,1) check (aqi_max >= 0),
  aqi_min          numeric(6,1) check (aqi_min >= 0),
  aqi_average      numeric(6,1) check (aqi_average >= 0),
  aqi_standard     text not null check (aqi_standard in ('us_aqi','european_aqi','india_naqi','none')),
  aqi_source       text not null,
  pm2_5            numeric check (pm2_5 >= 0),
  pm10             numeric check (pm10 >= 0),
  no2              numeric check (no2 >= 0),
  so2              numeric check (so2 >= 0),
  o3               numeric check (o3 >= 0),
  co               numeric check (co >= 0),
  measurement_type text not null check (measurement_type in ('modelled','station')),
  sample_hours     smallint check (sample_hours between 1 and 25), -- 25 on DST days
  created_at       timestamptz not null default now(),
  -- 'none' means concentrations only: no AQI values allowed
  check (aqi_standard <> 'none' or num_nonnulls(aqi_max, aqi_min, aqi_average) = 0),
  check (aqi_min <= aqi_max),
  check (aqi_average between aqi_min and aqi_max),
  check (num_nonnulls(aqi_average, pm2_5, pm10, no2, so2, o3, co) > 0),
  unique (location_id, observation_date, aqi_source, aqi_standard, measurement_type)
);
create index if not exists daily_air_quality_date_idx on public.daily_air_quality (observation_date);

-- 4. Which date ranges were already fetched ------------------------------
create table if not exists public.history_coverage (
  location_id uuid not null references public.locations(id) on delete cascade,
  dataset     text not null check (dataset in ('weather','air_quality')),
  source      text not null,
  start_date  date not null,
  end_date    date not null,
  status      text not null check (status in ('fetching','complete','failed')),
  attempts    integer not null default 1,
  last_error  text,
  updated_at  timestamptz not null default now(),
  check (start_date <= end_date),
  primary key (location_id, dataset, source, start_date)
);

-- 5. updated_at ----------------------------------------------------------
create or replace function public.set_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists locations_updated_at on public.locations;
create trigger locations_updated_at before update on public.locations
  for each row execute function public.set_updated_at();
drop trigger if exists history_coverage_updated_at on public.history_coverage;
create trigger history_coverage_updated_at before update on public.history_coverage
  for each row execute function public.set_updated_at();

-- 6. Find or add a location, with a rolling 24-hour cap on new ones ------
create or replace function public.get_or_create_location(
  p_city text, p_state text, p_country text, p_country_code text,
  p_latitude double precision, p_longitude double precision,
  p_timezone text, p_daily_cap integer default 50
) returns public.locations
language plpgsql security invoker set search_path = '' as $$
declare
  result public.locations;
begin
  -- one caller at a time, so the duplicate check and the cap can't race
  perform pg_advisory_xact_lock(hashtext('aerova.locations'));

  select * into result from public.locations l
   where l.country_code = upper(p_country_code)
     and lower(l.state) = lower(btrim(coalesce(p_state, '')))
     and lower(l.city) = lower(btrim(p_city))
     and abs(l.latitude - p_latitude) <= 0.15
     and abs(l.longitude - p_longitude) <= 0.15
   order by abs(l.latitude - p_latitude) + abs(l.longitude - p_longitude)
   limit 1;
  if found then return result; end if;

  if (select count(*) from public.locations
       where created_at > now() - interval '24 hours') >= p_daily_cap then
    raise exception 'daily_location_limit_reached';
  end if;

  insert into public.locations
    (city, state, country, country_code, latitude, longitude, timezone)
  values
    (btrim(p_city), btrim(coalesce(p_state, '')), btrim(p_country),
     upper(p_country_code), p_latitude, p_longitude, p_timezone)
  returning * into result;
  return result;
end $$;

-- 7. Security: RLS on, no policies for public roles = no access ----------
alter table public.locations         enable row level security;
alter table public.daily_weather     enable row level security;
alter table public.daily_air_quality enable row level security;
alter table public.history_coverage  enable row level security;

revoke all on public.locations, public.daily_weather,
  public.daily_air_quality, public.history_coverage from anon, authenticated;
grant select, insert, update, delete on public.locations, public.daily_weather,
  public.daily_air_quality, public.history_coverage to service_role;

revoke all on function public.get_or_create_location(text,text,text,text,double precision,double precision,text,integer)
  from public, anon, authenticated;
grant execute on function public.get_or_create_location(text,text,text,text,double precision,double precision,text,integer)
  to service_role;

commit;
