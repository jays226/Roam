import {NextResponse} from 'next/server';
import {authorize} from '@/lib/authorize';
import {FlightSearchError,flightSearchConfigured,lowestRoundTrip,resolveAirports,validDate} from '@/lib/flight-search';

// "Could shifting a day save the crew money?" fare grid.
// Lowest round-trip economy fare (1 adult) for the trip dates and each date shifted a day earlier/later
// (3×3 = 9 Google Flights searches via SerpApi, each cached 6 hours). Sample prices without SERPAPI_API_KEY.
const GRID_RANGE=1; // must match RANGE in components/fare-date-matrix.tsx
const shift=(date:string,days:number)=>{const d=new Date(`${date}T12:00:00Z`);d.setUTCDate(d.getUTCDate()+days);return d.toISOString().slice(0,10)};
const missingTable=(code?:string)=>['42P01','PGRST205'].includes(code||'');

export async function POST(request:Request){
  try{
    const body=await request.json(),tripId=String(body.trip_id||''),origin=String(body.origin||'').trim().slice(0,100),destination=String(body.destination||'').trim().slice(0,180),startDate=String(body.start_date||''),endDate=String(body.end_date||'');
    if(!tripId||!origin||!destination)return NextResponse.json({error:'Add a starting airport or city first.'},{status:400});
    if(!validDate(startDate)||!validDate(endDate)||endDate<=startDate)return NextResponse.json({error:'Choose a valid departure and return window.'},{status:400});
    const nights=(Date.parse(`${endDate}T12:00:00Z`)-Date.parse(`${startDate}T12:00:00Z`))/86400000;if(nights>60)return NextResponse.json({error:'Flight date comparison is limited to trips up to 60 nights.'},{status:400});
    const {uid,s}=await authorize(tripId);
    const recent=await s.from('flight_price_snapshots').select('checked_at').eq('trip_id',tripId).eq('user_id',uid).order('checked_at',{ascending:false}).limit(1).maybeSingle();
    if(recent.error&&!missingTable(recent.error.code))throw recent.error;
    if(recent.data&&Date.now()-Date.parse(recent.data.checked_at)<30000)return NextResponse.json({error:'Just refreshed. Wait 30 seconds before checking again.'},{status:429});

    // Multi-city trips search their first city.
    const arrivalQuery=destination.split(/\s*(?:→|>|\||&|·)\s*/)[0].trim();
    const [from,to]=await Promise.all([resolveAirports(origin),resolveAirports(arrivalQuery)]);
    if(!from)return NextResponse.json({error:`Couldn’t find an airport for “${origin}”. Try an airport code like BOS.`},{status:400});
    if(!to)return NextResponse.json({error:`Couldn’t find an airport for “${arrivalQuery}”.`},{status:400});

    const pairs:{departure:string;return:string}[]=[];
    for(let d=-GRID_RANGE;d<=GRID_RANGE;d++)for(let r=-GRID_RANGE;r<=GRID_RANGE;r++){const departure=shift(startDate,d),ret=shift(endDate,r);if(ret>departure)pairs.push({departure,return:ret})}
    const prices=await Promise.all(pairs.map(p=>lowestRoundTrip(from,to,p.departure,p.return).catch(error=>{if(error instanceof FlightSearchError&&/key|free flight searches/.test(error.message))throw error;return null})));
    const checkedAt=new Date().toISOString(),demo=!flightSearchConfigured();
    const fares=pairs.map((p,i)=>({...p,price:prices[i],currency:'USD'})).filter((f):f is {departure:string;return:string;price:number;currency:string}=>typeof f.price==='number').map(f=>({...f,isLowest:false}));
    const low=fares.length?Math.min(...fares.map(f=>f.price)):null;fares.forEach(f=>{f.isLowest=f.price===low});
    if(!fares.length)return NextResponse.json({configured:true,demo,fares:[],checkedAt,origin:from,destination:to,error:'No fares were found for this route and these dates.'});

    // Price history (real searches only) so the grid can show what moved since the last check.
    const previous=new Map<string,number>();
    if(!demo){
      const history=await s.from('flight_price_snapshots').select('departure_date,return_date,price').eq('trip_id',tripId).gte('checked_at',new Date(Date.now()-90*86400000).toISOString()).order('checked_at',{ascending:false}).limit(1000);
      if(history.error&&!missingTable(history.error.code))throw history.error;
      for(const row of history.data||[]){const k=`${row.departure_date}|${row.return_date}`;if(!previous.has(k))previous.set(k,Number(row.price))}
    }
    const saved=await s.from('flight_price_snapshots').insert(fares.map(f=>({trip_id:tripId,user_id:uid,origin:from,destination:to,departure_date:f.departure,return_date:f.return,price:f.price,currency:f.currency,provider:demo?'sample':'google_flights',checked_at:checkedAt})));
    if(saved.error&&!missingTable(saved.error.code))throw saved.error;
    await s.from('flight_price_snapshots').delete().eq('trip_id',tripId).lt('checked_at',new Date(Date.now()-90*86400000).toISOString());
    return NextResponse.json({configured:true,demo,fares:fares.map(f=>({...f,previousPrice:demo?null:previous.get(`${f.departure}|${f.return}`)??null})),checkedAt,origin:from,destination:to,provider:'Google Flights'});
  }catch(error){
    if(error instanceof FlightSearchError)return NextResponse.json({error:error.message},{status:502});
    console.error('Flight price search failed:',error);
    return NextResponse.json({error:error instanceof Error?error.message:'Could not check flight prices right now.'},{status:400});
  }
}
