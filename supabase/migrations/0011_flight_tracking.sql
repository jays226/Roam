-- Track both legs of a traveler's trip and remember how the flight was entered.
alter table public.member_travel add column if not exists return_carrier text;
alter table public.member_travel add column if not exists return_travel_number text;
alter table public.member_travel add column if not exists flight_entry text
  check(flight_entry is null or flight_entry in('ai','lookup','manual'));
