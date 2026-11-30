import {NextResponse} from 'next/server';
import {authorize} from '@/lib/authorize';
import {aeroFetch,parseFlightNumber} from '@/lib/flights';

// Live flight status for each traveler's outbound and return flights, via FlightAware AeroAPI.
// AeroAPI only knows about flights from ~10 days ago up to ~2 days ahead, so we only look up
// legs inside that window, and each lookup is cached for a few minutes.

type AeroAirport={code_iata?:string|null;code?:string|null;city?:string|null;timezone?:string|null};
type AeroFlight={ident?:string;ident_iata?:string|null;status?:string;cancelled?:boolean;diverted?:boolean;departure_delay?:number|null;arrival_delay?:number|null;origin?:AeroAirport|null;destination?:AeroAirport|null;scheduled_out?:string|null;estimated_out?:string|null;actual_out?:string|null;scheduled_off?:string|null;actual_off?:string|null;scheduled_in?:string|null;estimated_in?:string|null;actual_in?:string|null;scheduled_on?:string|null;estimated_on?:string|null;actual_on?:string|null;progress_percent?:number|null;gate_origin?:string|null;gate_destination?:string|null;terminal_origin?:string|null;terminal_destination?:string|null;baggage_claim?:string|null};
type Row={user_id:string;travel_number:string|null;depart_at:string|null;return_travel_number?:string|null;return_depart_at:string|null};

const HOUR=3600000,LOOKBACK=36*HOUR,LOOKAHEAD=48*HOUR;
const airport=(a?:AeroAirport|null)=>a?{code:a.code_iata||a.code||null,city:a.city||null,timezone:a.timezone||null}:null;
const minutes=(seconds?:number|null)=>typeof seconds==='number'?Math.round(seconds/60):null;
const iso=(t:number)=>new Date(t).toISOString().slice(0,19)+'Z';

function phase(f:AeroFlight){
  if(f.cancelled)return 'cancelled';
  if(f.diverted)return 'diverted';
  if(f.actual_in||f.actual_on)return 'landed';
  if(f.actual_off||f.actual_out)return 'en_route';
  return 'scheduled';
}

async function track(user_id:string,leg:'outbound'|'return',number:string|null|undefined,departAt:string|null,key:string,now:number){
  const parsed=parseFlightNumber(number||''),departs=departAt?Date.parse(departAt):NaN;
  const base={user_id,leg,ident:parsed?.ident||String(number||'').toUpperCase()};
  if(!number)return null;
  if(!parsed)return {...base,state:'invalid' as const};
  if(!Number.isFinite(departs))return {...base,state:'no_date' as const};
  if(departs>now+LOOKAHEAD)return {...base,state:'too_early' as const,trackingStarts:new Date(departs-LOOKAHEAD).toISOString()};
  if(departs<now-LOOKBACK)return null; // long done; nothing useful to show
  try{
    const data=await aeroFetch(`/flights/${encodeURIComponent(parsed.ident)}?start=${iso(Math.max(departs-12*HOUR,now-9*24*HOUR))}&end=${iso(Math.min(departs+12*HOUR,now+LOOKAHEAD))}`,key);
    const flights=((data?.flights||[]) as AeroFlight[]).filter(f=>f.scheduled_out||f.scheduled_off);
    const at=(f:AeroFlight)=>Math.abs(Date.parse(f.scheduled_out||f.scheduled_off!)-departs);
    const f=flights.sort((a,b)=>at(a)-at(b))[0];
    if(!f)return {...base,state:'not_found' as const};
    return {...base,state:'live' as const,ident:f.ident_iata||f.ident||parsed.ident,phase:phase(f),status:f.status||null,origin:airport(f.origin),destination:airport(f.destination),
      departure:{scheduled:f.scheduled_out||f.scheduled_off||null,estimated:f.estimated_out||null,actual:f.actual_out||f.actual_off||null,gate:f.gate_origin||null,terminal:f.terminal_origin||null,delayMinutes:minutes(f.departure_delay)},
      arrival:{scheduled:f.scheduled_in||f.scheduled_on||null,estimated:f.estimated_in||f.estimated_on||null,actual:f.actual_in||f.actual_on||null,gate:f.gate_destination||null,terminal:f.terminal_destination||null,baggage:f.baggage_claim||null,delayMinutes:minutes(f.arrival_delay)},
      progress:typeof f.progress_percent==='number'?f.progress_percent:null};
  }catch(e){return {...base,state:'error' as const,error:e instanceof Error?e.message:'Flight status unavailable.'}}
}

export async function GET(request:Request){
  try{
    const tripId=new URL(request.url).searchParams.get('trip_id')||'';
    if(!tripId)return NextResponse.json({error:'Missing trip.'},{status:400});
    const {s}=await authorize(tripId);
    const key=process.env.FLIGHTAWARE_API_KEY;
    if(!key)return NextResponse.json({configured:false,flights:[],error:'Live flight tracking isn’t set up yet. Add FLIGHTAWARE_API_KEY to the server environment.'});
    let result=await s.from('member_travel').select('user_id,travel_number,depart_at,return_travel_number,return_depart_at').eq('trip_id',tripId).eq('mode','flight');
    // Before migration 0011 there is no return flight number column.
    if(result.error&&['42703','PGRST204'].includes(result.error.code||''))result=await s.from('member_travel').select('user_id,travel_number,depart_at,return_depart_at').eq('trip_id',tripId).eq('mode','flight') as typeof result;
    if(result.error){if(['42P01','PGRST205'].includes(result.error.code||''))return NextResponse.json({configured:true,flights:[]});throw result.error;}
    const now=Date.now(),rows=(result.data||[]) as Row[];
    const flights=(await Promise.all(rows.flatMap(row=>[track(row.user_id,'outbound',row.travel_number,row.depart_at,key,now),track(row.user_id,'return',row.return_travel_number,row.return_depart_at,key,now)]))).filter(Boolean);
    return NextResponse.json({configured:true,flights,checkedAt:new Date().toISOString()});
  }catch(error){
    console.error('Flight status lookup failed:',error);
    return NextResponse.json({error:error instanceof Error?error.message:'Could not check flight status right now.'},{status:400});
  }
}
