// FlightAware AeroAPI helpers shared by flight lookup (finding a traveler's flight)
// and live flight status. Server-only: uses FLIGHTAWARE_API_KEY.

export type FlightCandidate={ident:string;airline:string;number:string;origin:string;destination:string;departs:string;arrives:string|null;verified:boolean};

type Scheduled={ident?:string;ident_iata?:string|null;actual_ident_iata?:string|null;origin?:string|null;origin_iata?:string|null;destination?:string|null;destination_iata?:string|null;scheduled_out?:string|null;scheduled_in?:string|null};

const HOUR=3600000;
export const AEROAPI='https://aeroapi.flightaware.com/aeroapi';

export const validDate=(value:unknown):value is string=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(`${value}T12:00:00Z`));

/** "dl 123" → {airline:"DL",number:"123",ident:"DL123"}. Handles IATA (2-char, e.g. B6) and ICAO (3-letter) codes. */
export function parseFlightNumber(value:string){
  const clean=value.toUpperCase().replace(/[^A-Z0-9]/g,'');
  const match=/^([A-Z]{3})(\d{1,4})[A-Z]?$/.exec(clean)||/^([A-Z0-9]{2})(\d{1,4})[A-Z]?$/.exec(clean);
  if(!match||/^\d+$/.test(match[1]))return null;
  return {airline:match[1],number:String(Number(match[2])),ident:`${match[1]}${Number(match[2])}`};
}

export async function aeroFetch(path:string,key:string,revalidate=300){
  const response=await fetch(`${AEROAPI}${path}`,{headers:{'x-apikey':key,accept:'application/json'},signal:AbortSignal.timeout(15000),next:{revalidate}});
  if(response.status===404||response.status===400)return null;
  if(response.status===401||response.status===403)throw new Error('FlightAware rejected its API key. Check FLIGHTAWARE_API_KEY.');
  if(response.status===429)throw new Error('Flight lookups are rate limited right now. Try again in a minute.');
  if(!response.ok)throw new Error('Flight data could not be retrieved right now.');
  return response.json();
}

// Search a window wide enough to cover any timezone for the traveler's local date.
const windowFor=(date:string)=>{const day=Date.parse(`${date}T00:00:00Z`);return {start:new Date(day-14*HOUR).toISOString().slice(0,19)+'Z',end:new Date(day+38*HOUR).toISOString().slice(0,19)+'Z',from:day-14*HOUR,to:day+38*HOUR}};

function toCandidate(row:Scheduled):FlightCandidate|null{
  const ident=row.ident_iata||row.ident||'',parsed=parseFlightNumber(ident);
  if(!parsed||!row.scheduled_out)return null;
  return {ident:parsed.ident,airline:parsed.airline,number:parsed.number,origin:row.origin_iata||row.origin||'',destination:row.destination_iata||row.destination||'',departs:row.scheduled_out,arrives:row.scheduled_in||null,verified:true};
}

/** Find flights from the airline schedule. Pass a flight number, a route, or both. */
export async function searchSchedules(opts:{date:string;flight?:string|null;origin?:string|null;destination?:string|null;airline?:string|null},key:string){
  const {start,end,from,to}=windowFor(opts.date),params=new URLSearchParams({max_pages:'2'});
  const parsed=opts.flight?parseFlightNumber(opts.flight):null;
  if(parsed){params.set('airline',parsed.airline);params.set('flight_number',parsed.number);params.set('include_codeshares','true')}
  else{if(!opts.origin||!opts.destination)return [];params.set('include_codeshares','false');if(opts.airline)params.set('airline',opts.airline)}
  if(opts.origin)params.set('origin',opts.origin.toUpperCase());
  if(opts.destination)params.set('destination',opts.destination.toUpperCase());
  const data=await aeroFetch(`/schedules/${start}/${end}?${params}`,key,3600);
  let rows=((data?.scheduled||[]) as Scheduled[]).map(toCandidate).filter((c):c is FlightCandidate=>Boolean(c)).filter(c=>{const t=Date.parse(c.departs);return t>=from&&t<=to});
  // A flight number search with a route that didn't match: retry without the route.
  if(parsed&&!rows.length&&(opts.origin||opts.destination))return searchSchedules({...opts,origin:null,destination:null},key);
  const seen=new Set<string>();rows=rows.filter(c=>{const k=`${c.ident}|${c.departs}`;if(seen.has(k))return false;seen.add(k);return true});
  rows.sort((a,b)=>Date.parse(a.departs)-Date.parse(b.departs));
  return rows.slice(0,parsed?3:10);
}
