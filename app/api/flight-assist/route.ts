import {NextResponse} from 'next/server';
import {authorize} from '@/lib/authorize';
import {aiConfigured,generateJSON} from '@/lib/ai';
import {FlightSearchError,airportList,flightSearchConfigured,normalizeFlightNumber,searchLeg,validDate,type LegQuery,type LegResults} from '@/lib/flight-search';

// AI flight finder. Two request shapes:
//  {trip_id, text, home}     → AI reads what the traveler wants (or a pasted confirmation) and both legs are searched.
//  {trip_id, leg, query}      → re-search one leg with tweaked params (e.g. a different date). No AI call.
// Results are real Google Flights options via SerpApi, or labeled samples when SERPAPI_API_KEY isn't set.

type Leg='outbound'|'return';
type LegPlan={date:string|null;earliest_hour:number|null;latest_hour:number|null};
type Plan={origin_airports:string|null;destination_airports:string|null;outbound:LegPlan|null;return:LegPlan|null;nonstop_only:boolean;max_price:number|null;airlines:string[];flight_numbers:string[]};

// Each leg is one SerpApi search; keep usage well inside the free plan.
const DAILY_LIMIT=12;
const legSchema={type:'object',properties:{date:{type:['string','null'],description:'YYYY-MM-DD'},earliest_hour:{type:['integer','null'],description:'0-23, earliest departure hour if they gave a time preference'},latest_hour:{type:['integer','null'],description:'0-23, latest departure hour if they gave a time preference'}},required:['date','earliest_hour','latest_hour'],additionalProperties:false};
const planSchema={type:'object',properties:{
  origin_airports:{type:['string','null'],description:'Traveler home airport IATA codes, comma separated, max 3'},
  destination_airports:{type:['string','null'],description:'Trip destination airport IATA codes, comma separated, max 3'},
  outbound:{anyOf:[legSchema,{type:'null'}]},return:{anyOf:[legSchema,{type:'null'}]},
  nonstop_only:{type:'boolean'},max_price:{type:['number','null'],description:'USD per one-way ticket'},
  airlines:{type:'array',items:{type:'string'},description:'2-letter IATA airline codes they asked for'},
  flight_numbers:{type:'array',items:{type:'string'},description:'Flight numbers they already booked, like "DL 1234"'}},
  required:['origin_airports','destination_airports','outbound','return','nonstop_only','max_price','airlines','flight_numbers'],additionalProperties:false};

const CITY_AIRPORTS:Record<string,string>={'new york':'JFK,LGA,EWR',nyc:'JFK,LGA,EWR',boston:'BOS',chicago:'ORD,MDW','los angeles':'LAX',' la ':'LAX','san francisco':'SFO',seattle:'SEA',miami:'MIA,FLL',atlanta:'ATL',dallas:'DFW,DAL',austin:'AUS',denver:'DEN',nashville:'BNA','new orleans':'MSY','las vegas':'LAS',vegas:'LAS',orlando:'MCO',washington:'DCA,IAD',' dc':'DCA,IAD',philadelphia:'PHL',charlotte:'CLT',houston:'IAH,HOU',phoenix:'PHX','san diego':'SAN',montreal:'YUL',toronto:'YYZ',cancun:'CUN','mexico city':'MEX',london:'LHR,LGW',paris:'CDG',lisbon:'LIS',barcelona:'BCN',rome:'FCO',tokyo:'HND,NRT',charlottesville:'CHO',richmond:'RIC'};
const guessAirports=(value:string|null|undefined)=>{if(!value)return null;const direct=airportList(value.trim().length===3?value:'');if(direct)return direct;const lower=` ${value.toLowerCase()} `;const hit=Object.entries(CITY_AIRPORTS).find(([city])=>lower.includes(city));return hit?hit[1]:null};
const hour=(v:unknown)=>typeof v==='number'&&Number.isFinite(v)?Math.max(0,Math.min(23,Math.round(v))):null;

async function readRequest(text:string,context:Record<string,unknown>):Promise<Plan|null>{
  if(!aiConfigured())return null;
  try{
    return await generateJSON<Plan>({schemaName:'flight_search_plan',maxTokens:700,timeoutMs:35000,schema:planSchema,
      system:'Turn a group-trip traveler\'s message into Google Flights searches. "outbound" flies from their home to the trip destination; "return" flies home. If they did not give dates, use the trip start date for outbound and the trip end date for return; a weekday means the one nearest those dates. Set return to null only if they say they are not flying back or it is one-way. Convert cities to IATA airport codes (up to 3 main airports for multi-airport cities). Time-of-day words become hour windows: morning 5-11, afternoon 12-16, evening 17-21, night/red-eye 20-23. If they pasted a booking confirmation, copy its flight numbers and dates exactly. Never invent flight numbers.',
      user:JSON.stringify({trip:context,traveler_message:text})});
  }catch(error){console.error('AI flight request parsing failed:',error);return null}
}

function fallbackPlan(text:string,home:string|null,destination:string,start:string|null,end:string|null):Plan{
  const numbers=[...text.toUpperCase().matchAll(/\b([A-Z]{2}|[A-Z]\d|\d[A-Z])\s?(\d{1,4})\b/g)].map(m=>`${m[1]} ${m[2]}`);
  const nonstop=/non.?stop|direct/i.test(text),price=text.match(/(?:under|below|max|<)\s*\$?(\d{2,4})/i);
  return {origin_airports:guessAirports(home)||guessAirports(text),destination_airports:guessAirports(destination),outbound:{date:start,earliest_hour:null,latest_hour:null},return:end?{date:end,earliest_hour:null,latest_hour:null}:null,nonstop_only:nonstop,max_price:price?Number(price[1]):null,airlines:[],flight_numbers:numbers};
}

function markMatches(results:LegResults,flightNumbers:string[]){
  if(!flightNumbers.length)return results;
  const wanted=new Set(flightNumbers.map(normalizeFlightNumber));
  const options=results.options.map(o=>({...o,match:o.flightNumbers.some(n=>wanted.has(normalizeFlightNumber(n)))}));
  return {...results,options:[...options.filter(o=>o.match),...options.filter(o=>!o.match)]};
}

function sanitizeQuery(raw:unknown):LegQuery|null{
  const q=(raw&&typeof raw==='object'?raw:{}) as Record<string,unknown>;
  const from=airportList(q.from),to=airportList(q.to);
  if(!from||!to||!validDate(q.date))return null;
  return {from,to,date:q.date,nonstop:q.nonstop===true,maxPrice:Number(q.maxPrice)>0?Number(q.maxPrice):null,earliestHour:hour(q.earliestHour),latestHour:hour(q.latestHour),airlines:Array.isArray(q.airlines)?q.airlines.filter((a):a is string=>typeof a==='string'&&/^[A-Z0-9]{2}$/.test(a)).slice(0,4):[]};
}

export async function POST(request:Request){
  try{
    const body=await request.json(),tripId=String(body.trip_id||'');
    if(!tripId)return NextResponse.json({error:'Trip ID is required.'},{status:400});
    const {uid,s}=await authorize(tripId);
    const recent=await s.from('events').select('id',{count:'exact',head:true}).eq('trip_id',tripId).eq('user_id',uid).eq('event_type','flight_search').gte('created_at',new Date(Date.now()-86400000).toISOString());
    if(!recent.error&&(recent.count||0)>=DAILY_LIMIT)return NextResponse.json({error:'You’ve searched a lot today. Try again tomorrow, or enter your flight yourself.'},{status:429});
    const demo=!flightSearchConfigured();
    const log=(metadata:Record<string,unknown>)=>s.from('events').insert({trip_id:tripId,user_id:uid,event_type:'flight_search',metadata:{...metadata,demo}});

    // Re-search a single leg with adjusted parameters.
    if(body.leg==='outbound'||body.leg==='return'){
      const query=sanitizeQuery(body.query);
      if(!query)return NextResponse.json({error:'Choose airports and a date.'},{status:400});
      const results=markMatches(await searchLeg(query),Array.isArray(body.flight_numbers)?body.flight_numbers.map(String).slice(0,4):[]);
      await log({mode:'leg',leg:body.leg,options:results.options.length});
      return NextResponse.json({demo,leg:body.leg,result:{query,...results}});
    }

    const text=String(body.text||'').trim().slice(0,6000);
    if(text.length<3)return NextResponse.json({error:'Tell us where you’re flying from and what you’re looking for.'},{status:400});
    const {data:trip,error:tripError}=await s.from('trips').select('destination,start_date,end_date').eq('id',tripId).single();
    if(tripError)throw tripError;
    const home=String(body.home||'').trim().slice(0,100)||null,start=trip.start_date as string|null,end=trip.end_date as string|null;
    const plan=await readRequest(text,{destination:trip.destination,start_date:start,end_date:end,traveler_home:home,today:new Date().toISOString().slice(0,10)})||fallbackPlan(text,home,String(trip.destination||''),start,end);

    const from=airportList(plan.origin_airports)||guessAirports(home),to=airportList(plan.destination_airports)||guessAirports(String(trip.destination||''));
    if(!from)return NextResponse.json({error:'Which airport are you flying from? Add it (like BOS) in your message or the home airport box.'},{status:422});
    if(!to)return NextResponse.json({error:'We couldn’t tell which airport to fly into. Mention it in your message (like MIA).'},{status:422});
    const flightNumbers=(plan.flight_numbers||[]).slice(0,4);
    const common={nonstop:Boolean(plan.nonstop_only),maxPrice:Number(plan.max_price)>0?Number(plan.max_price):null,airlines:(plan.airlines||[]).map(a=>String(a).toUpperCase()).filter(a=>/^[A-Z0-9]{2}$/.test(a)).slice(0,4)};
    const legQuery=(leg:Leg):LegQuery|null=>{
      const p=plan[leg];if(!p)return null;
      const date=validDate(p.date)?p.date:leg==='outbound'?start:end;if(!date)return null;
      return {...common,from:leg==='outbound'?from:to,to:leg==='outbound'?to:from,date,earliestHour:hour(p.earliest_hour),latestHour:hour(p.latest_hour)};
    };
    const queries={outbound:legQuery('outbound'),return:legQuery('return')};
    if(!queries.outbound&&!queries.return)return NextResponse.json({error:'Add the dates you want to fly, or set the trip dates first.'},{status:422});
    const run=async(q:LegQuery|null)=>q?{query:q,...markMatches(await searchLeg(q),flightNumbers)}:null;
    const [outbound,ret]=await Promise.all([run(queries.outbound),run(queries.return)]);
    await log({mode:'ai',ai:aiConfigured(),outbound:outbound?.options.length??null,return:ret?.options.length??null});
    return NextResponse.json({demo,flightNumbers,legs:{outbound,return:ret}});
  }catch(error){
    if(error instanceof FlightSearchError)return NextResponse.json({error:error.message},{status:502});
    console.error('Flight finder failed:',error);
    return NextResponse.json({error:error instanceof Error?error.message:'Could not search flights right now.'},{status:400});
  }
}
