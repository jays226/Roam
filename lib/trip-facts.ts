// What the organizer already decided about a trip (shared by server routes and the trip page).
// "Haven't decided" destinations and unset dates count as unknown, so AI only fills the gaps.
export type TripFacts={destination:string|null;start_date:string|null;end_date:string|null;date_mode:string|null;window_start:string|null;window_end:string|null;nights:number|null};

const UNDECIDED=/^(haven.t decided|destination tbd|tbd)$/i;
const isDate=(value:unknown):value is string=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(`${value}T12:00:00Z`));

export function knownTripFacts(trip:TripFacts){
  const destination=trip.destination&&!UNDECIDED.test(trip.destination.trim())?trip.destination.trim():null;
  const exact=trip.date_mode==='exact'&&isDate(trip.start_date)&&isDate(trip.end_date)&&trip.end_date>trip.start_date?{start:trip.start_date,end:trip.end_date}:null;
  const window=!exact&&trip.date_mode==='window'&&isDate(trip.window_start)&&isDate(trip.window_end)?{start:trip.window_start,end:trip.window_end}:null;
  const nights=exact?Math.round((Date.parse(`${exact.end}T12:00:00Z`)-Date.parse(`${exact.start}T12:00:00Z`))/86400000):trip.nights||4;
  return {destination,exact,window,nights};
}
export type KnownTripFacts=ReturnType<typeof knownTripFacts>;
