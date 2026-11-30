// DEMO ONLY: fabricated flight finder results so the AI flow can be shown end to end
// without OpenAI or FlightAware keys. Results are plausible but NOT real flights.
// Turned off automatically once FLIGHTAWARE_API_KEY is set (or with FLIGHT_FINDER_DEMO=false).
import {parseFlightNumber,type FlightCandidate} from './flights';

export const flightDemoEnabled=()=>process.env.FLIGHT_FINDER_DEMO==='true'||(process.env.FLIGHT_FINDER_DEMO!=='false'&&!process.env.FLIGHTAWARE_API_KEY);

const AIRLINES:[RegExp,string][]=[[/delta/i,'DL'],[/united/i,'UA'],[/american/i,'AA'],[/southwest/i,'WN'],[/jet\s?blue/i,'B6'],[/alaska/i,'AS'],[/spirit/i,'NK'],[/frontier/i,'F9'],[/hawaiian/i,'HA'],[/air canada/i,'AC'],[/british/i,'BA']];
const CITIES:Record<string,string>={'new york':'JFK',nyc:'JFK',boston:'BOS',chicago:'ORD','los angeles':'LAX',la:'LAX','san francisco':'SFO',seattle:'SEA',miami:'MIA',atlanta:'ATL',dallas:'DFW',austin:'AUS',denver:'DEN',nashville:'BNA','new orleans':'MSY','las vegas':'LAS',vegas:'LAS',orlando:'MCO',washington:'DCA',dc:'DCA',philadelphia:'PHL',charlotte:'CLT',houston:'IAH',phoenix:'PHX','san diego':'SAN',montreal:'YUL',toronto:'YYZ',cancun:'CUN','mexico city':'MEX',london:'LHR',paris:'CDG',lisbon:'LIS',barcelona:'BCN',rome:'FCO',tokyo:'HND',charlottesville:'CHO',richmond:'RIC'};
const HOURS:[RegExp,number][]=[[/red.?eye|overnight/i,23],[/early morning|crack of dawn/i,6],[/morning|\bam\b/i,8],[/midday|noon|lunch/i,12],[/afternoon/i,15],[/evening|after work/i,18],[/night|\bpm\b/i,20]];

const MONTHS=['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'];
function hash(value:string){let h=2166136261;for(const c of value){h^=c.charCodeAt(0);h=Math.imul(h,16777619)}return h>>>0}
function airportFor(value:string|null|undefined,fallback:string){
  if(!value)return fallback;
  const clean=value.trim();if(/^[A-Za-z]{3}$/.test(clean))return clean.toUpperCase();
  const lower=clean.toLowerCase();const hit=Object.entries(CITIES).find(([city])=>lower.includes(city));
  return hit?hit[1]:fallback;
}
// Local wall-clock time on `date` for a traveler whose browser offset is `tzOffset` minutes (Date#getTimezoneOffset).
const at=(date:string,hour:number,minute:number,tzOffset:number)=>new Date(Date.parse(`${date}T00:00:00Z`)+(hour*60+minute+tzOffset)*60000).toISOString();

function legCandidates(opts:{seed:string;date:string;origin:string;destination:string;airline:string|null;flight:string|null;hour:number|null;tzOffset:number}):FlightCandidate[]{
  const h=hash(opts.seed),parsed=opts.flight?parseFlightNumber(opts.flight):null;
  const routeMinutes=80+hash([opts.origin,opts.destination].sort().join('-'))%260; // same route → similar flight time
  const pool=['DL','UA','AA','B6','WN'];
  const make=(i:number,hourBase:number):FlightCandidate=>{
    const airline=parsed?.airline||opts.airline||pool[(h+i)%pool.length];
    const number=parsed?.number||String(100+((h>>>(i*3))%2800));
    const hour=Math.min(22,Math.max(5,hourBase+(i===0?0:i===1?-2:2))),minute=[5,15,25,40,50][(h+i)%5];
    const duration=routeMinutes+((h>>>(i+4))%3)*10;
    const departs=at(opts.date,hour,minute,opts.tzOffset);
    return {ident:`${airline}${number}`,airline,number,origin:opts.origin,destination:opts.destination,departs,arrives:new Date(Date.parse(departs)+duration*60000).toISOString(),verified:true};
  };
  const base=opts.hour??[7,10,13,17][h%4];
  return parsed?[make(0,base)]:[make(0,base),make(1,base),make(2,base)];
}

export type AIHint={airline_code:string|null;flight_number:string|null;origin_airport:string|null;destination_airport:string|null;date:string|null;approx_hour:number|null};
const code=(v:string|null|undefined)=>v&&/^[A-Za-z]{3}$/.test(v.trim())?v.trim().toUpperCase():null;

export function demoLegs(input:{mode:'ai'|'lookup';text?:string;home?:string|null;tripDestination:string;startDate:string|null;endDate:string|null;outbound?:{flight?:string;date?:string|null};ret?:{flight?:string;date?:string|null};tzOffset:number;
  /** What real AI extracted from the text, when AI is configured. Overrides the keyword parsing. */
  ai?:Record<'outbound'|'return',AIHint|null>|null}){
  const text=input.text||'';
  const destination=airportFor(input.tripDestination,input.tripDestination.replace(/[^A-Za-z]/g,'').slice(0,3).toUpperCase()||'MIA');
  // Home: what they typed in the home field, else the first airport/city in the text that isn't the destination.
  // Routes written like "EWR-MIA" or "EWR → MIA" name real airport codes.
  const mentioned=[...text.matchAll(/\b([A-Z]{3})\s?(?:-|–|→|>|to)\s?([A-Z]{3})\b/g)].flatMap(m=>[m[1],m[2]]);
  mentioned.push(...[...text.matchAll(/\b[A-Z]{3}\b/g)].map(m=>m[0]).filter(code=>Object.values(CITIES).includes(code)));
  const lower=text.toLowerCase();for(const [city,code] of Object.entries(CITIES))if(new RegExp(`\\b${city}\\b`).test(lower))mentioned.push(code);
  const home=input.home?airportFor(input.home,'JFK'):mentioned.find(code=>code!==destination)||'JFK';
  // Dates written like "Dec 11": first is outbound, second is return.
  const year=(input.startDate||new Date().toISOString()).slice(0,4);
  const textDates=[...text.matchAll(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+(\d{1,2})\b/gi)].map(m=>{const month=MONTHS.indexOf(m[1].slice(0,3).toLowerCase())+1;return `${year}-${String(month).padStart(2,'0')}-${m[2].padStart(2,'0')}`}).filter(d=>Number.isFinite(Date.parse(d)));
  const airline=AIRLINES.find(([pattern])=>pattern.test(text))?.[1]||null;
  const numbers=[...text.toUpperCase().matchAll(/\b([A-Z]{2}|[A-Z]\d|\d[A-Z])\s?(\d{1,4})\b/g)].map(m=>`${m[1]}${m[2]}`).filter(v=>parseFlightNumber(v));
  // Split the description into "there" and "back" halves so time-of-day words land on the right leg.
  const [there,back]=text.split(/\b(?:back|return(?:ing)?|home|coming back|fly(?:ing)? back)\b/i);
  const hourIn=(part?:string)=>part?HOURS.find(([pattern])=>pattern.test(part))?.[1]??null:null;
  const mentionsReturn=input.mode==='lookup'?Boolean(input.ret?.flight):(back!==undefined||numbers.length>1||text.trim().length>0);
  const leg=(which:'outbound'|'return')=>{
    const isOut=which==='outbound';
    if(input.ai){
      // Real AI read the text; only the flight times/numbers below are fabricated.
      const h=input.ai[which];if(!h)return {hint:null,candidates:[]};
      const legDate=(h.date&&Number.isFinite(Date.parse(h.date))?h.date:null)||(isOut?input.startDate:input.endDate);
      if(!legDate)return {hint:null,candidates:[],note:'Add the date you fly so we can find this flight.'};
      const flight=h.flight_number?`${h.airline_code||''}${h.flight_number}`:null;
      const from=code(h.origin_airport)||(isOut?home:destination),to=code(h.destination_airport)||(isOut?destination:home);
      return {hint:{airline_name:null,date:legDate,approx_hour:h.approx_hour},candidates:legCandidates({seed:`${which}|${text}|${flight}|${legDate}`,date:legDate,origin:from,destination:to,airline:h.airline_code?.toUpperCase()||airline,flight,hour:h.approx_hour,tzOffset:input.tzOffset})};
    }
    const date=(isOut?input.outbound?.date||textDates[0]||input.startDate:input.ret?.date||textDates[1]||input.endDate);
    const flight=input.mode==='lookup'?(isOut?input.outbound?.flight:input.ret?.flight)||null:numbers[isOut?0:1]||null;
    if(input.mode==='lookup'&&!flight)return {hint:null,candidates:[]};
    if(!isOut&&!mentionsReturn)return {hint:null,candidates:[]};
    if(!date)return {hint:null,candidates:[],note:'Add the date you fly so we can find this flight.'};
    const hour=input.mode==='ai'?hourIn(isOut?there:back):null;
    const candidates=legCandidates({seed:`${which}|${text}|${flight}|${date}`,date,origin:isOut?home:destination,destination:isOut?destination:home,airline,flight,hour,tzOffset:input.tzOffset});
    return {hint:{airline_name:null,date,approx_hour:hour},candidates};
  };
  return {outbound:leg('outbound'),return:leg('return')};
}
