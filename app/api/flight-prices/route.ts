import {NextResponse} from 'next/server';
import {authorize} from '@/lib/authorize';

type CalendarFare={departure?:string;return?:string;price?:number|string;is_lowest_price?:boolean;has_no_flights?:boolean};
type SearchLocation={type?:string;kgmid?:string;short_name?:string;full_name?:string;airport_code?:string;airports?:{airport_code?:string}[]};
const validDate=(value:unknown):value is string=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(`${value}T12:00:00Z`));
const shift=(date:string,days:number)=>{const d=new Date(`${date}T12:00:00Z`);d.setUTCDate(d.getUTCDate()+days);return d.toISOString().slice(0,10)};

async function searchApi(params:URLSearchParams,key:string){
  const response=await fetch(`https://www.searchapi.io/api/v1/search?${params.toString()}`,{headers:{Authorization:`Bearer ${key}`},signal:AbortSignal.timeout(25000),cache:'no-store'});
  const data=await response.json().catch(()=>null);
  if(!response.ok)throw new Error(response.status===401||response.status===403?'Flight price provider rejected its API key. Check SEARCHAPI_API_KEY.':response.status===429?'Flight price search is temporarily rate limited. Try again in a minute.':'Flight prices could not be retrieved right now.');
  return data;
}

async function resolveLocation(query:string,searchType:'departure'|'arrival',key:string){
  const params=new URLSearchParams({engine:'google_flights_location_search',q:query,search_type:searchType,hl:'en-us'});
  const data=await searchApi(params,key),locations=(data?.locations||[]) as SearchLocation[];
  const normalized=query.trim().toLowerCase();
  const location=locations.find(item=>[item.short_name,item.full_name,item.airport_code].some(value=>value?.toLowerCase()===normalized))||locations[0];
  if(!location)throw new Error(`Could not match “${query}” to a flight location. Try a city or airport code.`);
  const airport=location.airports?.find(item=>item.airport_code)?.airport_code;
  const id=location.type==='airport'?(location.airport_code||airport||location.kgmid):location.kgmid||location.airport_code||airport;
  if(!id)throw new Error(`Could not identify an airport for “${query}”. Try a nearby airport code.`);
  return {id,name:location.short_name||location.full_name||query};
}

export async function POST(request:Request){
  try{
    const body=await request.json(),tripId=String(body.trip_id||''),origin=String(body.origin||'').trim().slice(0,100),destination=String(body.destination||'').trim().slice(0,180),startDate=String(body.start_date||''),endDate=String(body.end_date||'');
    if(!tripId||!origin||!destination)return NextResponse.json({error:'Add a starting airport or city first.'},{status:400});
    if(!validDate(startDate)||!validDate(endDate)||endDate<=startDate)return NextResponse.json({error:'Choose a valid departure and return window.'},{status:400});
    const nights=(Date.parse(`${endDate}T12:00:00Z`)-Date.parse(`${startDate}T12:00:00Z`))/86400000;if(nights>60)return NextResponse.json({error:'Flight date comparison is limited to trips up to 60 nights.'},{status:400});
    const {uid,s}=await authorize(tripId);
    const key=process.env.SEARCHAPI_API_KEY;if(!key)return NextResponse.json({configured:false,error:'Live fares need a SearchApi key. Add SEARCHAPI_API_KEY to the server environment.'},{status:503});
    const recent=await s.from('flight_price_snapshots').select('checked_at').eq('trip_id',tripId).eq('user_id',uid).order('checked_at',{ascending:false}).limit(1).maybeSingle();
    if(recent.error&&['42P01','PGRST205'].includes(recent.error.code||''))return NextResponse.json({error:'Apply supabase/migrations/0010_flight_price_snapshots.sql before using the live fare tracker.'},{status:503});
    if(recent.error)throw recent.error;
    if(recent.data&&Date.now()-Date.parse(recent.data.checked_at)<30000)return NextResponse.json({error:'Just refreshed. Wait 30 seconds before checking again.'},{status:429});

    // Flight search APIs expect a single city or airport; multi-city trip names
    // use their first listed city for this trip's initial arrival search.
    const arrivalQuery=destination.split(/\s*(?:→|>|\||&|·)\s*/)[0].trim();
    const [from,to]=await Promise.all([resolveLocation(origin,'departure',key),resolveLocation(arrivalQuery,'arrival',key)]);
    const params=new URLSearchParams({engine:'google_flights_calendar',flight_type:'round_trip',departure_id:from.id,arrival_id:to.id,outbound_date:startDate,return_date:endDate,outbound_date_start:shift(startDate,-3),outbound_date_end:shift(startDate,3),return_date_start:shift(endDate,-3),return_date_end:shift(endDate,3),travel_class:'economy',currency:'USD',gl:'us',hl:'en'});
    const result=await searchApi(params,key),checkedAt=new Date().toISOString(),calendar=(result?.calendar||[]) as CalendarFare[];
    const fares=calendar.filter(item=>validDate(item.departure)&&validDate(item.return)&&Number.isFinite(Number(item.price))&&!item.has_no_flights).map(item=>({departure:item.departure!,return:item.return!,price:Number(item.price),currency:'USD',isLowest:Boolean(item.is_lowest_price)}));
    if(!fares.length)return NextResponse.json({configured:true,fares:[],checkedAt,origin:from.name,destination:to.name,error:'No fare results were found for this route and date range.'});

    const history=await s.from('flight_price_snapshots').select('departure_date,return_date,price,checked_at').eq('trip_id',tripId).gte('checked_at',new Date(Date.now()-90*86400000).toISOString()).order('checked_at',{ascending:false}).limit(1000);
    if(history.error&&!['42P01','PGRST205'].includes(history.error.code||''))throw history.error;
    const previous=new Map<string,number>();for(const row of history.data||[]){const k=`${row.departure_date}|${row.return_date}`;if(!previous.has(k))previous.set(k,Number(row.price));}
    const responseFares=fares.map(fare=>({...fare,previousPrice:previous.get(`${fare.departure}|${fare.return}`)??null}));
    const saved=await s.from('flight_price_snapshots').insert(fares.map(fare=>({trip_id:tripId,user_id:uid,origin:from.name,destination:to.name,departure_date:fare.departure,return_date:fare.return,price:fare.price,currency:fare.currency,provider:'google_flights',checked_at:checkedAt})));
    if(saved.error){if(['42P01','PGRST205'].includes(saved.error.code||''))return NextResponse.json({configured:true,error:'Apply supabase/migrations/0010_flight_price_snapshots.sql to save fare history.'},{status:503});throw saved.error;}
    await s.from('flight_price_snapshots').delete().eq('trip_id',tripId).lt('checked_at',new Date(Date.now()-90*86400000).toISOString());
    return NextResponse.json({configured:true,fares:responseFares,checkedAt,origin:from.name,destination:to.name,provider:'Google Flights'});
  }catch(error){
    console.error('Flight price search failed:',error);
    return NextResponse.json({error:error instanceof Error?error.message:'Could not check flight prices right now.'},{status:400});
  }
}
