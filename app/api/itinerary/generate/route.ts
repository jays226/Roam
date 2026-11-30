import {NextResponse} from 'next/server';
import {authorize} from '@/lib/authorize';
import {AIError,aiConfigured,generateJSON} from '@/lib/ai';

// AI requests may take longer than Vercel's default function duration.
export const maxDuration=60;

type DayCity={day:string;city:string};
type GeneratedItem={day:string;time_label:string;city:string;title:string;details:string;estimated_cost:number;cost_type:'shared'|'per_signup'};

const fail=(error:string,status=400)=>NextResponse.json({error},{status});

export async function POST(req:Request){
  try{
    const body=await req.json(),tripId=String(body.trip_id||'');
    if(!tripId)return fail('Trip ID is required.');
    const {uid,s}=await authorize(tripId,true);
    if(!aiConfigured())return fail('AI itinerary generation isn’t set up yet (add GEMINI_API_KEY). You can still add activities manually.',503);

    const supplied=Array.isArray(body.days)?body.days as DayCity[]:[];
    const days=supplied.slice(0,31).map(x=>({day:String(x.day||''),city:String(x.city||'').trim()}));
    if(!days.length||days.some(x=>!/^\d{4}-\d{2}-\d{2}$/.test(x.day)||!x.city||x.city.length>100))return fail('Save a city for every trip day before generating an itinerary.');
    const {data:trip,error:tripError}=await s.from('trips').select('name,destination,start_date,end_date').eq('id',tripId).maybeSingle();
    if(tripError)throw tripError;if(!trip)return fail('Trip not found.',404);
    if(days.some(x=>(trip.start_date&&x.day<trip.start_date)||(trip.end_date&&x.day>trip.end_date)))return fail('A selected day is outside this trip.');

    const {count}=await s.from('events').select('id',{count:'exact',head:true}).eq('trip_id',tripId).eq('event_type','itinerary_ai_generated').gte('created_at',new Date(Date.now()-24*60*60*1000).toISOString());
    if((count||0)>=4)return fail('This trip has reached today’s AI itinerary limit. Try again tomorrow.',429);

    let parsed:{items:GeneratedItem[]};
    try{
      parsed=await generateJSON<{items:GeneratedItem[]}>({schemaName:'roam_itinerary',maxTokens:6000,timeoutMs:45000,
        system:'Build a practical, fun itinerary for a group trip. Use only the supplied trip dates and assigned cities. Return 2 or 3 activities per day, spread across morning, afternoon, and evening when practical. Include a short useful detail for each activity. Do not invent reservations, live availability, opening hours, booking links, or exact prices. Use an estimated_cost of 0 when a reliable rough estimate is not appropriate. Consider the city transition when consecutive dates have different cities. The day field must be one of the supplied YYYY-MM-DD dates.',
        user:JSON.stringify({trip_name:trip.name,destination:trip.destination,day_cities:days}),
        schema:{type:'object',properties:{items:{type:'array',items:{type:'object',properties:{day:{type:'string'},time_label:{type:'string'},city:{type:'string'},title:{type:'string'},details:{type:'string'},estimated_cost:{type:'number'},cost_type:{type:'string',enum:['shared','per_signup']}},required:['day','time_label','city','title','details','estimated_cost','cost_type'],additionalProperties:false}}},required:['items'],additionalProperties:false}});
    }catch(error){
      if(error instanceof AIError)return fail(error.message,error.kind==='auth'||error.kind==='not_configured'||error.kind==='rate_limit'||error.kind==='overloaded'?503:502);
      throw error;
    }
    const allowedDays=new Map(days.map(x=>[x.day,x.city]));
    const items=(Array.isArray(parsed.items)?parsed.items:[]).filter(item=>allowedDays.has(item.day)).slice(0,30).map(item=>({
      trip_id:tripId,
      day:item.day,
      time_label:String(item.time_label||'').slice(0,40)||null,
      place:allowedDays.get(item.day)||item.city,
      title:String(item.title||'').trim().slice(0,160),
      note:String(item.details||'').trim().slice(0,1000)||null,
      cost:Number(item.estimated_cost)>0?Number(item.estimated_cost):null,
      cost_type:item.cost_type==='per_signup'?'per_signup':'shared',
      created_by:uid
    })).filter(item=>item.title);
    if(!items.length)return fail('The AI did not return activities for these dates. Try again.',502);
    const {data:saved,error}=await s.from('itinerary_items').insert(items).select();
    if(error)throw error;
    const {error:eventError}=await s.from('events').insert({trip_id:tripId,user_id:uid,event_type:'itinerary_ai_generated',metadata:{items:saved.length}});
    if(eventError)console.error('Could not record itinerary activity:',eventError.message);
    return NextResponse.json({ok:true,items:saved});
  }catch(error){
    console.error('AI itinerary generation failed:',error);
    return fail(error instanceof Error?error.message:'Could not generate an itinerary.',500);
  }
}
