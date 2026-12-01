// Flight options from Google Flights via SerpApi (engine=google_flights). Server-only.
// Set SERPAPI_API_KEY to use real results; without it, clearly-labeled sample options are returned.
// Each leg is searched one-way. Identical searches are cached for 6 hours (Next data cache), and
// SerpApi doesn't count its own cached responses against the monthly quota.

export type FlightSegment={airline:string;flightNumber:string;from:string;to:string;departLocal:string;arriveLocal:string;durationMin:number;airplane:string|null};
export type FlightOption={id:string;airline:string;airlineLogo:string|null;flightNumbers:string[];from:string;to:string;departLocal:string;arriveLocal:string;durationMin:number;stops:number;layovers:{airport:string;durationMin:number;overnight:boolean}[];price:number|null;best:boolean;match?:boolean;segments:FlightSegment[]};
export type LegQuery={from:string;to:string;date:string;nonstop?:boolean;maxPrice?:number|null;earliestHour?:number|null;latestHour?:number|null;airlines?:string[]};
export type LegResults={options:FlightOption[];googleFlightsUrl:string;priceLevel:string|null;typicalRange:[number,number]|null};

import {aiConfigured,generateJSON} from './ai';

export class FlightSearchError extends Error{}
export const flightSearchConfigured=()=>Boolean(process.env.SERPAPI_API_KEY);

const CACHE_SECONDS=6*3600,MAX_OPTIONS=12;
export const airportList=(value:unknown)=>{
  if(typeof value!=='string')return null;
  const codes=value.toUpperCase().split(/[\s,/]+/).filter(code=>/^[A-Z]{3}$/.test(code)).slice(0,3);
  return codes.length?codes.join(','):null;
};
export const validDate=(value:unknown):value is string=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(`${value}T12:00:00Z`));
export const normalizeFlightNumber=(value:string)=>value.toUpperCase().replace(/[^A-Z0-9]/g,'').replace(/^([A-Z0-9]{2})0+(\d)/,'$1$2');

export const googleFlightsLink=(q:LegQuery)=>`https://www.google.com/travel/flights?q=${encodeURIComponent(`One way flights from ${q.from.split(',')[0]} to ${q.to.split(',')[0]} on ${q.date}`)}`;

type SerpAirport={id?:string;name?:string;time?:string};
type SerpLeg={departure_airport?:SerpAirport;arrival_airport?:SerpAirport;duration?:number;airline?:string;airline_logo?:string;flight_number?:string;airplane?:string};
type SerpItem={flights?:SerpLeg[];layovers?:{duration?:number;id?:string;name?:string;overnight?:boolean}[];total_duration?:number;price?:number;airline_logo?:string};

function toOption(item:SerpItem,best:boolean):FlightOption|null{
  const segments=(item.flights||[]).map(f=>({airline:f.airline||'',flightNumber:f.flight_number||'',from:f.departure_airport?.id||'',to:f.arrival_airport?.id||'',departLocal:f.departure_airport?.time||'',arriveLocal:f.arrival_airport?.time||'',durationMin:Number(f.duration)||0,airplane:f.airplane||null}));
  const first=segments[0],last=segments[segments.length-1];
  if(!first||!first.departLocal||!last.arriveLocal)return null;
  const airlines=[...new Set(segments.map(s=>s.airline).filter(Boolean))];
  return {id:`${segments.map(s=>s.flightNumber).join('+')}|${first.departLocal}`,airline:airlines.join(' + ')||'Flight',airlineLogo:item.airline_logo||item.flights?.[0]?.airline_logo||null,flightNumbers:segments.map(s=>s.flightNumber).filter(Boolean),
    from:first.from,to:last.to,departLocal:first.departLocal,arriveLocal:last.arriveLocal,durationMin:Number(item.total_duration)||segments.reduce((sum,s)=>sum+s.durationMin,0),stops:segments.length-1,
    layovers:(item.layovers||[]).map(l=>({airport:l.id||l.name||'',durationMin:Number(l.duration)||0,overnight:Boolean(l.overnight)})),price:typeof item.price==='number'?item.price:null,best,segments};
}

export async function searchLeg(q:LegQuery):Promise<LegResults>{
  const key=process.env.SERPAPI_API_KEY;
  if(!key)return demoLeg(q);
  const params=new URLSearchParams({engine:'google_flights',type:'2',departure_id:q.from,arrival_id:q.to,outbound_date:q.date,currency:'USD',hl:'en',gl:'us'});
  if(q.nonstop)params.set('stops','1');
  if(q.maxPrice&&q.maxPrice>0)params.set('max_price',String(Math.round(q.maxPrice)));
  const early=typeof q.earliestHour==='number'?Math.max(0,Math.min(23,q.earliestHour)):null,late=typeof q.latestHour==='number'?Math.max(0,Math.min(23,q.latestHour)):null;
  if(early!==null||late!==null)params.set('outbound_times',`${early??0},${Math.max(late??23,early??0)}`);
  if(q.airlines?.length)params.set('include_airlines',q.airlines.slice(0,4).join(','));
  params.set('api_key',key);
  let response:Response;
  try{response=await fetch(`https://serpapi.com/search.json?${params}`,{signal:AbortSignal.timeout(30000),next:{revalidate:CACHE_SECONDS}})}
  catch{throw new FlightSearchError('Flight search took too long. Try again.')}
  const data=await response.json().catch(()=>null);
  if(response.status===401||response.status===403)throw new FlightSearchError('SerpApi rejected its API key. Check SERPAPI_API_KEY.');
  if(response.status===429)throw new FlightSearchError('Roam has used this month’s free flight searches. Try again later.');
  if(data?.error){
    if(/no results|hasn.?t returned any results/i.test(String(data.error)))return {options:[],googleFlightsUrl:googleFlightsLink(q),priceLevel:null,typicalRange:null};
    console.error('SerpApi flight search error:',String(data.error).slice(0,300));
    throw new FlightSearchError(/run out|limit/i.test(String(data.error))?'Roam has used this month’s free flight searches. Try again later.':'Flight search failed. Check the airports and date.');
  }
  if(!response.ok)throw new FlightSearchError('Flight search is unavailable right now.');
  const options=[...(data?.best_flights||[]).map((item:SerpItem)=>toOption(item,true)),...(data?.other_flights||[]).map((item:SerpItem)=>toOption(item,false))].filter((o):o is FlightOption=>Boolean(o));
  const seen=new Set<string>(),unique=options.filter(o=>!seen.has(o.id)&&seen.add(o.id));
  const range=data?.price_insights?.typical_price_range;
  return {options:unique.slice(0,MAX_OPTIONS),googleFlightsUrl:data?.search_metadata?.google_flights_url||googleFlightsLink(q),priceLevel:data?.price_insights?.price_level||null,typicalRange:Array.isArray(range)&&range.length===2?[Number(range[0]),Number(range[1])]:null};
}

// ── Sample results (no SERPAPI_API_KEY). Plausible but NOT real flights. ──
function hash(value:string){let h=2166136261;for(const c of value){h^=c.charCodeAt(0);h=Math.imul(h,16777619)}return h>>>0}
const pad=(n:number)=>String(n).padStart(2,'0');
function localPlus(date:string,minutes:number){const d=new Date(Date.parse(`${date}T00:00:00Z`)+minutes*60000);return `${d.getUTCFullYear()}-${pad(d.getUTCMonth()+1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`}
function demoLeg(q:LegQuery):LegResults{
  const from=q.from.split(',')[0],to=q.to.split(',')[0],h=hash(`${from}-${to}-${q.date}`),route=hash([from,to].sort().join('-'));
  const carriers:[string,string][]=[['Delta','DL'],['United','UA'],['American','AA'],['JetBlue','B6'],['Southwest','WN']];
  const pool=q.airlines?.length?carriers.filter(([,code])=>q.airlines!.includes(code)):carriers;
  const base=95+route%220,hubs=['ATL','CLT','ORD','DFW','DEN'];
  const options:FlightOption[]=[];
  for(let i=0;i<8;i++){
    const [name,code]=(pool.length?pool:carriers)[(h+i)%(pool.length||carriers.length)],stops=q.nonstop?0:((h>>>i)%3===0?1:0);
    const depMin=(6+((h>>>(i*2))%15))*60+[0,15,30,45][(h+i)%4];
    const hour=Math.floor(depMin/60);if(typeof q.earliestHour==='number'&&hour<q.earliestHour)continue;if(typeof q.latestHour==='number'&&hour>q.latestHour)continue;
    const layover=stops?55+((h>>>i)%80):0,duration=base+(stops?60+layover:0),price=Math.round((110+route%180+((h>>>i)%120)-(stops?40:0))/5)*5;
    if(q.maxPrice&&price>q.maxPrice)continue;
    const number=String(100+((h>>>(i*3))%2800)),hub=hubs[(h+i)%hubs.length];
    const segments:FlightSegment[]=stops?[{airline:name,flightNumber:`${code} ${number}`,from,to:hub,departLocal:localPlus(q.date,depMin),arriveLocal:localPlus(q.date,depMin+Math.round(base*.55)),durationMin:Math.round(base*.55),airplane:null},{airline:name,flightNumber:`${code} ${Number(number)+7}`,from:hub,to,departLocal:localPlus(q.date,depMin+Math.round(base*.55)+layover),arriveLocal:localPlus(q.date,depMin+duration),durationMin:duration-Math.round(base*.55)-layover,airplane:null}]
      :[{airline:name,flightNumber:`${code} ${number}`,from,to,departLocal:localPlus(q.date,depMin),arriveLocal:localPlus(q.date,depMin+duration),durationMin:duration,airplane:null}];
    options.push({id:`${segments.map(s=>s.flightNumber).join('+')}|${segments[0].departLocal}`,airline:name,airlineLogo:null,flightNumbers:segments.map(s=>s.flightNumber),from,to,departLocal:segments[0].departLocal,arriveLocal:segments[segments.length-1].arriveLocal,durationMin:duration,stops,layovers:stops?[{airport:hub,durationMin:layover,overnight:false}]:[],price,best:false,segments});
  }
  options.sort((a,b)=>(a.price??0)-(b.price??0));options.slice(0,3).forEach(o=>{o.best=true});
  return {options,googleFlightsUrl:googleFlightsLink(q),priceLevel:null,typicalRange:null};
}

// ── Airport lookup: IATA codes as typed, a small city list, then Gemini as a fallback. ──
const CITY_AIRPORTS:Record<string,string>={'new york':'JFK,LGA,EWR',nyc:'JFK,LGA,EWR',boston:'BOS',chicago:'ORD,MDW','los angeles':'LAX','san francisco':'SFO',seattle:'SEA',miami:'MIA,FLL',atlanta:'ATL',dallas:'DFW,DAL',austin:'AUS',denver:'DEN',nashville:'BNA','new orleans':'MSY','las vegas':'LAS',vegas:'LAS',orlando:'MCO',washington:'DCA,IAD',philadelphia:'PHL',charlotte:'CLT',houston:'IAH,HOU',phoenix:'PHX','san diego':'SAN',montreal:'YUL',toronto:'YYZ',cancun:'CUN','mexico city':'MEX',london:'LHR,LGW',paris:'CDG',lisbon:'LIS',barcelona:'BCN',rome:'FCO',tokyo:'HND,NRT',charlottesville:'CHO',richmond:'RIC','san juan':'SJU',savannah:'SAV',asheville:'AVL','lake tahoe':'RNO'};
export function guessAirports(value:string|null|undefined){
  if(!value)return null;
  const trimmed=value.trim();
  if(/^[A-Za-z]{3}$/.test(trimmed))return trimmed.toUpperCase();
  const typed=trimmed.match(/\b[A-Z]{3}\b/g);if(typed&&typed.length&&typed.length<=3&&trimmed.length<=15)return typed.join(',');
  const lower=` ${trimmed.toLowerCase()} `,hit=Object.entries(CITY_AIRPORTS).find(([city])=>lower.includes(city));
  return hit?hit[1]:null;
}
export async function resolveAirports(value:string){
  const guess=guessAirports(value);if(guess)return guess;
  if(!aiConfigured())return null;
  try{
    const result=await generateJSON<{airports:string|null}>({schemaName:'airports',maxTokens:100,timeoutMs:20000,system:'Return the main commercial airport IATA codes for the place given, comma separated, at most 3 (only airports that serve that place). Use null if it is not a real place.',user:value.slice(0,120),schema:{type:'object',properties:{airports:{type:['string','null']}},required:['airports'],additionalProperties:false}});
    return airportList(result.airports);
  }catch{return null}
}

// ── Lowest round-trip price for one date pair (used by the "shift a day" fare grid). ──
export async function lowestRoundTrip(from:string,to:string,outbound:string,ret:string):Promise<number|null>{
  const key=process.env.SERPAPI_API_KEY;
  if(!key){const h=hash(`${from}-${to}-${outbound}-${ret}`),base=140+hash([from,to].sort().join('-'))%220;return Math.round((base+h%90-((new Date(`${outbound}T12:00:00Z`).getUTCDay()+5)%7<2?0:25))/5)*5}
  const params=new URLSearchParams({engine:'google_flights',type:'1',departure_id:from,arrival_id:to,outbound_date:outbound,return_date:ret,currency:'USD',hl:'en',gl:'us',api_key:key});
  let response:Response;
  try{response=await fetch(`https://serpapi.com/search.json?${params}`,{signal:AbortSignal.timeout(30000),next:{revalidate:CACHE_SECONDS}})}
  catch{throw new FlightSearchError('Fare search took too long. Try again.')}
  const data=await response.json().catch(()=>null);
  if(response.status===401||response.status===403)throw new FlightSearchError('SerpApi rejected its API key. Check SERPAPI_API_KEY.');
  if(response.status===429)throw new FlightSearchError('Roam has used this month’s free flight searches. Try again later.');
  if(data?.error){if(/no results|hasn.?t returned any results/i.test(String(data.error)))return null;throw new FlightSearchError(/run out|limit/i.test(String(data.error))?'Roam has used this month’s free flight searches. Try again later.':'Fare search failed. Check the airports and dates.')}
  const prices=[...(data?.best_flights||[]),...(data?.other_flights||[])].map((item:{price?:number})=>item.price).filter((p:unknown):p is number=>typeof p==='number');
  return prices.length?Math.min(...prices):typeof data?.price_insights?.lowest_price==='number'?data.price_insights.lowest_price:null;
}
