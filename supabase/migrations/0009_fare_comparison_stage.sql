-- Add a fare comparison checkpoint between choosing the destination/dates and
-- collecting each traveler's booking details.
alter table public.trips drop constraint if exists trips_journey_stage_check;
alter table public.trips add constraint trips_journey_stage_check
  check(journey_stage in('choose','fares','travel','itinerary'));

create index if not exists trips_journey_stage_idx on public.trips(planning_mode,journey_stage);
