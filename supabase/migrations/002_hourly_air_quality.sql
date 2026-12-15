-- AEROVA Hourly Air Quality: table, indexes, RLS for 24h/12h/6h AQI trend.
-- Run once in Supabase SQL Editor. Safe to re-run; it never drops data.
begin;

create table if not exists public.hourly_air_quality (
  id               bigint generated always as identity primary key,
  location_id      uuid not null references public.locations(id) on delete cascade,
  observed_at      timestamptz not null,
  aqi              numeric(6,1) not null check (aqi >= 0),
  aqi_standard     text not null check (aqi_standard in ('us_aqi','european_aqi','india_naqi')),
  aqi_source       text not null,
  measurement_type text not null check (measurement_type in ('modelled','station')),
  pm2_5            numeric check (pm2_5 >= 0),
  pm10             numeric check (pm10 >= 0),
  no2              numeric check (no2 >= 0),
  so2              numeric check (so2 >= 0),
  o3               numeric check (o3 >= 0),
  co               numeric check (co >= 0),
  created_at       timestamptz not null default now(),
  unique (location_id, observed_at, aqi_source, aqi_standard, measurement_type)
);

create index if not exists hourly_air_quality_lookup_idx
  on public.hourly_air_quality (location_id, aqi_source, aqi_standard, observed_at desc);

create index if not exists hourly_air_quality_observed_idx
  on public.hourly_air_quality (observed_at);

alter table public.hourly_air_quality enable row level security;

revoke all on public.hourly_air_quality from anon, authenticated;
grant select, insert, update, delete on public.hourly_air_quality to service_role;

commit;
