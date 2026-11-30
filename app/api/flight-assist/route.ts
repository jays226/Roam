import {NextResponse} from 'next/server';
import {authorize} from '@/lib/authorize';
import {parseFlightNumber,searchSchedules,validDate,type FlightCandidate} from '@/lib/flights';
import {demoLegs,flightDemoEnabled} from '@/lib/flight-demo';

// Helps a traveler find their booked flights without typing every detail.
//  mode "ai":     free text (pasted confirmation email or "Delta out of JFK Friday morning")
//                 → AI extracts flight numbers / route / dates → verified against airline schedules.
//  mode "lookup": flight number + date per leg → verified against airline schedules.

type Leg='outbound'|'return';
type Hint={airline_name:string|null;airline_code:string|null;flight_number:string|null;origin_airport:string|null;destination_airport:string|null;date:string|null;approx_hour:number|null};
type LegResult={hint:Hint|null;candidates:FlightCandidate[];note?:string};

const DAILY_LIMIT=25;
const hintSchema={type:'object',properties:{airline_name:{type:['string','null']},airline_code:{type:['string','null'],description:'2-letter IATA airline code'},flight_number:{type:['string','null'],description:'Digits only'},origin_airport:{type:['string','null'],description:'3-letter IATA airport code'},destination_airport:{type:['string','null'],description:'3-letter IATA airport code'},date:{type:['string','null'],description:'Local departure date, YYYY-MM-DD'},approx_hour:{type:['integer','null'],description:'Local departure hour 0-23 if known or implied (morning≈8, afternoon≈14, evening≈19, red-eye≈23)'}},required:['airline_name','airline_code','flight_number','origin_airport','destination_airport','date','approx_hour'],additionalProperties:false};

const iata=(value:unknown)=>typeof value==='string'&&/^[A-Za-z]{3}$/.test(value.trim())?value.trim().toUpperCase():null;
const empty=():Hint=>({airline_name:null,airline_code:null,flight_number:null,origin_airport:null,destination_airport:null,date:null,approx_hour:null});

async function extractWithAI(text:string,context:Record<string,unknown>):Promise<{outbound:Hint|null;return:Hint|null}|null>{
  if(!process.env.OPENAI_API_KEY)return null;
  try{
    const response=await fetch('https://api.openai.com/v1/responses',{method:'POST',headers:{Authorization:`Bearer ${process.env.OPENAI_API_KEY}`,'content-type':'application/json'},signal:AbortSignal.timeout(20000),body:JSON.stringify({model:process.env.OPENAI_MODEL||'gpt-4.1-mini',max_output_tokens:800,input:[
      {role:'system',content:'Extract a traveler\'s flights for a group trip from what they wrote (often a pasted airline confirmation email, or a casual description). "outbound" is the flight to the trip destination, "return" is the flight home. Use the trip context to fill gaps: if they only name an airline and a time of day, infer the airports from their home airport and the trip destination, and the dates from the trip dates. Convert city names to the main IATA airport code. Only use flight numbers the traveler actually provided; never invent one. Use null for a leg they clearly are not flying, and null for any field you cannot determine.'},
      {role:'user',content:JSON.stringify({trip:context,traveler_text:text})}],
      text:{format:{type:'json_schema',name:'traveler_flights',strict:true,schema:{type:'object',properties:{outbound:{anyOf:[hintSchema,{type:'null'}]},return:{anyOf:[hintSchema,{type:'null'}]}},required:['outbound','return'],additionalProperties:false}}}})});
    if(!response.ok)return null;
    const payload=await response.json(),raw=payload.output_text||payload.output?.flatMap((item:{content?:{text?:string}[]})=>item.content||[]).find((item:{text?:string})=>item.text)?.text;
    return JSON.parse(raw);
  }catch{return null}
}

// No AI configured: pull flight numbers out of the text in order (first = outbound, second = return).
function extractWithPattern(text:string,startDate:string|null,endDate:string|null){
  const found=[...text.toUpperCase().matchAll(/\b([A-Z]{2}|[A-Z]\d|\d[A-Z])\s?(\d{1,4})\b/g)].map(m=>parseFlightNumber(`${m[1]}${m[2]}`)).filter(Boolean);
  const hint=(i:number,date:string|null)=>found[i]?{...empty(),airline_code:found[i]!.airline,flight_number:found[i]!.number,date}:null;
  return {outbound:hint(0,startDate),return:hint(1,endDate)};
}

async function resolveLeg(hint:Hint|null,key:string|undefined,fallbackDate:string|null):Promise<LegResult>{
  if(!hint)return {hint:null,candidates:[]};
  const date=validDate(hint.date)?hint.date:fallbackDate;
  const flight=hint.flight_number&&hint.airline_code?`${hint.airline_code}${hint.flight_number}`:hint.flight_number;
  if(!date)return {hint,candidates:[],note:'Add the date you fly so we can find this flight.'};
  if(!key){
    const parsed=flight?parseFlightNumber(flight):null;
    return {hint,candidates:parsed?[{ident:parsed.ident,airline:parsed.airline,number:parsed.number,origin:iata(hint.origin_airport)||'',destination:iata(hint.destination_airport)||'',departs:`${date}T12:00:00.000Z`,arrives:null,verified:false}]:[],note:'Flight times couldn’t be confirmed because live flight data isn’t set up yet.'};
  }
  const candidates=await searchSchedules({date,flight,origin:iata(hint.origin_airport),destination:iata(hint.destination_airport),airline:hint.airline_code?.toUpperCase()||null},key);
  return {hint:{...hint,date},candidates,note:candidates.length?undefined:flight?`We couldn’t find ${flight.toUpperCase()} on ${date}. Double-check the number and date.`:'We need a little more to go on, like the airline, airports or flight number.'};
}

export async function POST(request:Request){
  try{
    const body=await request.json(),tripId=String(body.trip_id||''),mode=body.mode==='lookup'?'lookup':'ai';
    if(!tripId)return NextResponse.json({error:'Trip ID is required.'},{status:400});
    const {uid,s}=await authorize(tripId);
    const recent=await s.from('events').select('id',{count:'exact',head:true}).eq('trip_id',tripId).eq('user_id',uid).eq('event_type','flight_assist_requested').gte('created_at',new Date(Date.now()-86400000).toISOString());
    if(!recent.error&&(recent.count||0)>=DAILY_LIMIT)return NextResponse.json({error:'You’ve searched a lot today. Enter your flight details manually or try again tomorrow.'},{status:429});
    const {data:trip,error:tripError}=await s.from('trips').select('destination,start_date,end_date').eq('id',tripId).single();
    if(tripError)throw tripError;
    const key=process.env.FLIGHTAWARE_API_KEY,start=trip.start_date as string|null,end=trip.end_date as string|null;

    if(flightDemoEnabled()){
      // DEMO: fabricated results until real flight data is connected (see lib/flight-demo.ts).
      const text=String(body.text||'').trim().slice(0,6000),tzOffset=Math.max(-840,Math.min(840,Number(body.tz_offset)||0));
      if(mode==='ai'&&text.length<3)return NextResponse.json({error:'Tell us a little about your flight, or paste your confirmation email.'},{status:400});
      if(mode==='lookup'&&!parseFlightNumber(String(body.outbound?.flight||''))&&!parseFlightNumber(String(body.return?.flight||'')))return NextResponse.json({error:'Enter a flight number like DL 123.'},{status:400});
      const legs=demoLegs({mode,text,home:String(body.home||'')||null,tripDestination:String(trip.destination||''),startDate:start,endDate:end,outbound:{flight:String(body.outbound?.flight||''),date:validDate(body.outbound?.date)?body.outbound.date:null},ret:{flight:String(body.return?.flight||''),date:validDate(body.return?.date)?body.return.date:null},tzOffset});
      await s.from('events').insert({trip_id:tripId,user_id:uid,event_type:'flight_assist_requested',metadata:{mode,source:'demo'}});
      return NextResponse.json({source:'demo',demo:true,verified:true,legs});
    }
    let hints:{outbound:Hint|null;return:Hint|null};let source:'ai'|'pattern'|'lookup'='lookup';
    if(mode==='lookup'){
      const leg=(value:{flight?:unknown;date?:unknown}|undefined):Hint|null=>{const parsed=parseFlightNumber(String(value?.flight||''));return parsed?{...empty(),airline_code:parsed.airline,flight_number:parsed.number,date:validDate(value?.date)?value!.date as string:null}:null};
      hints={outbound:leg(body.outbound),return:leg(body.return)};
      if(!hints.outbound&&!hints.return)return NextResponse.json({error:'Enter a flight number like DL 123.'},{status:400});
    }else{
      const text=String(body.text||'').trim().slice(0,6000);
      if(text.length<3)return NextResponse.json({error:'Tell us a little about your flight, or paste your confirmation email.'},{status:400});
      const home=String(body.home||'').trim().slice(0,100)||null;
      const ai=await extractWithAI(text,{destination:trip.destination,start_date:start,end_date:end,traveler_home:home,today:new Date().toISOString().slice(0,10)});
      hints=ai||extractWithPattern(text,start,end);source=ai?'ai':'pattern';
      if(!hints.outbound&&!hints.return)return NextResponse.json({error:process.env.OPENAI_API_KEY?'We couldn’t spot a flight in that. Try including the airline and flight number.':'Include your flight number (like DL 123). AI help isn’t set up yet.'},{status:422});
    }

    const [outbound,ret]=await Promise.all([resolveLeg(hints.outbound,key,start),resolveLeg(hints.return,key,end)]);
    await s.from('events').insert({trip_id:tripId,user_id:uid,event_type:'flight_assist_requested',metadata:{mode,source,found:outbound.candidates.length+ret.candidates.length}});
    const legs:Record<Leg,LegResult>={outbound,return:ret};
    return NextResponse.json({source,verified:Boolean(key),legs});
  }catch(error){
    console.error('Flight assist failed:',error);
    return NextResponse.json({error:error instanceof Error?error.message:'Could not look up flights right now.'},{status:400});
  }
}
