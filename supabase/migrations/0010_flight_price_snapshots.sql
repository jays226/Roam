create table if not exists public.flight_price_snapshots(
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  user_id uuid not null references public.users(id) on delete cascade,
  origin text not null,
  destination text not null,
  departure_date date not null,
  return_date date not null,
  price numeric(10,2) not null check(price>=0),
  currency text not null default 'USD',
  provider text not null default 'google_flights',
  checked_at timestamptz not null default now()
);

create index if not exists flight_price_snapshots_trip_checked_idx
  on public.flight_price_snapshots(trip_id,checked_at desc);
create index if not exists flight_price_snapshots_trip_dates_idx
  on public.flight_price_snapshots(trip_id,departure_date,return_date,checked_at desc);
