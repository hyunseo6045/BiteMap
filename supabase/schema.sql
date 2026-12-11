-- BiteMap Lite: Reference Single-Table Schema (PostgreSQL / Supabase)

create table if not exists meals (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (char_length(trim(name)) between 1 and 100),
  latitude    double precision not null check (latitude between -90 and 90),
  longitude   double precision not null check (longitude between -180 and 180),
  rating      smallint not null check (rating between 1 and 5),
  companion   text check (companion is null or char_length(companion) <= 100),
  notes       text check (notes is null or char_length(notes) <= 500),
  eaten_at    date not null default current_date,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index if not exists meals_eaten_at_idx on meals (eaten_at desc);
