import {NextResponse} from 'next/server';
import {authorize} from '@/lib/authorize';
import {aiConfigured,generateJSON} from '@/lib/ai';
import {knownTripFacts,type KnownTripFacts} from '@/lib/trip-facts';

type Idea={destination:string;why_fits:string;best_for:string;start_date:string;end_date:string};
const options=[
  {destination:'Montreal, Canada',why_fits:'Walkable neighborhoods, great food, and a lively weekend without a packed schedule.',best_for:'Food + city'},
  {destination:'San Juan, Puerto Rico',why_fits:'Beach time and colorful old-town exploring are close enough to keep travel simple.',best_for:'Beach + culture'},
  {destination:'Asheville, North Carolina',why_fits:'A cabin base, mountain views, and an easy downtown make a relaxed group getaway.',best_for:'Outdoors + food'},
  {destination:'New Orleans, Louisiana',why_fits:'Music, local food, and distinct neighborhoods make it easy to shape the trip around your crew.',best_for:'Food + music'},
  {destination:'Savannah, Georgia',why_fits:'A compact historic center and nearby beach options work well for a low-key long weekend.',best_for:'Relaxed + coastal'},
  {destination:'Mexico City, Mexico',why_fits:'Museums, neighborhoods, and memorable food give the group plenty to choose from.',best_for:'Food + culture'},
  {destination:'Denver, Colorado',why_fits:'An easy city base with the option to add a day outdoors if the crew wants it.',best_for:'City + adventure'},
  {destination:'Lisbon, Portugal',why_fits:'Scenic walks, shared meals, and easy day plans make a strong first international trip.',best_for:'Food + international'},
  {destination:'Miami Beach, Florida',why_fits:'Beach afternoons and late dinners make it simple to mix group time with downtime.',best_for:'Beach + nightlife'},
  {destination:'Lake Tahoe, California / Nevada',why_fits:'A shared cabin makes it easy to plan lake, trail, or snow days at your own pace.',best_for:'Cabin + outdoors'}
];
const dateKey=(date:Date)=>date.toISOString().slice(0,10);
function startingFriday(month:string|undefined,index:number){
  const today=new Date(),base=month&&/^\d{4}-\d{2}$/.test(month)?new Date(`${month}-01T12:00:00Z`):new Date(Date.UTC(today.getUTCFullYear(),today.getUTCMonth()+1,1,12));
  base.setUTCMonth(base.getUTCMonth()+index);const start=new Date(base);start.setUTCDate(start.getUTCDate()+((5-start.getUTCDay()+7)%7)+7*Math.floor(index/3));
  const min=new Date();min.setUTCDate(min.getUTCDate()+14);min.setUTCHours(12,0,0,0);if(start<min){start.setTime(min.getTime());start.setUTCDate(start.getUTCDate()+((5-start.getUTCDay()+7)%7))}
  return start;
}
function withDates(option:typeof options[number],month:string|undefined,nights:number,index:number):Idea{
  const start=startingFriday(month,index),end=new Date(start);end.setUTCDate(end.getUTCDate()+nights);
  return {...option,start_date:dateKey(start),end_date:dateKey(end)};
}
function validDate(value:unknown){return typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(`${value}T12:00:00Z`))}

function curated(known:KnownTripFacts,month:string|undefined,nights:number,vibe:string):Idea[]{
  if(known.destination){
    // Three date options for the chosen destination.
    return [0,1,2].map(index=>{const start=startingFriday(month,index*3),end=new Date(start);end.setUTCDate(end.getUTCDate()+nights);const label=start.toLocaleDateString('en-US',{month:'long',timeZone:'UTC'});
      return {destination:known.destination!,why_fits:`A ${nights}-night trip starting on a Friday in ${label}, with a weekend on each end for the crew.`,best_for:label,start_date:dateKey(start),end_date:dateKey(end)}});
  }
  const pool=vibe&&vibe!=='balanced'?[...options].sort((a,b)=>Number(b.best_for.toLowerCase().includes(vibe))-Number(a.best_for.toLowerCase().includes(vibe))):options;
  return pool.slice(0,6).map((option,index)=>known.exact?{...option,start_date:known.exact.start,end_date:known.exact.end}:withDates(option,month,nights,index));
}

export async function POST(request:Request){
  try{
    const body=await request.json(),tripId=String(body.trip_id||'');if(!tripId)return NextResponse.json({error:'Trip ID is required.'},{status:400});
    const {uid,s}=await authorize(tripId,true),recent=await s.from('events').select('id',{count:'exact',head:true}).eq('trip_id',tripId).eq('event_type','assisted_ideas_requested').gte('created_at',new Date(Date.now()-24*60*60*1000).toISOString());
    if(recent.error)throw recent.error;if((recent.count||0)>=8)return NextResponse.json({error:'We’ve made plenty of ideas for today. Try again tomorrow.'},{status:429});
    const vibe=String(body.vibe||'').slice(0,50),origin=String(body.origin||'').slice(0,100);
    // Whatever the organizer already decided when creating the trip stays fixed; AI only fills the gaps.
    const {data:trip,error:tripError}=await s.from('trips').select('destination,start_date,end_date,date_mode,window_start,window_end,nights').eq('id',tripId).single();
    if(tripError)throw tripError;
    const known=knownTripFacts(trip);
    const nights=known.exact?known.nights:known.window&&trip.nights?trip.nights:Math.max(2,Math.min(14,Number(body.nights)||trip.nights||4));
    const month=known.window?known.window.start.slice(0,7):String(body.month||'');
    let ideas:Idea[]=curated(known,month||undefined,nights,vibe),source='curated';
    if(aiConfigured()){
      try{
        const today=dateKey(new Date());
        const task=known.destination?`The crew already chose ${known.destination}. Suggest 3 different date ranges to go there, and explain in why_fits what makes each timing good (weather, seasons, events, crowds). Every destination field must be exactly "${known.destination}".`
          :known.exact?`The crew already chose their dates: ${known.exact.start} to ${known.exact.end}. Suggest 3 varied destinations that are great for those exact dates. Every start_date must be ${known.exact.start} and every end_date ${known.exact.end}.`
          :'Suggest 3 varied, realistic destinations, each with a date range.';
        const window=known.window?` All dates must fall between ${known.window.start} and ${known.window.end}.`:'';
        const parsed=await generateJSON<{ideas:Idea[]}>({schemaName:'destination_date_ideas',maxTokens:1800,timeoutMs:35000,
          system:`Help a friend group plan a trip. Today is ${today}. ${task}${window} ${known.exact?'':'Keep every start date at least 14 days after today. Use the requested month if given, otherwise spread options across the next several months. Each end date must be after its start date by about the requested number of nights.'} Dates use YYYY-MM-DD. Never claim live availability or prices.`,
          user:JSON.stringify({origin,vibe,preferred_month:month||'flexible',nights,group_size:Math.max(2,Math.min(40,Number(body.group_size)||6))}),
          schema:{type:'object',properties:{ideas:{type:'array',minItems:3,maxItems:3,items:{type:'object',properties:{destination:{type:'string'},why_fits:{type:'string'},best_for:{type:'string'},start_date:{type:'string'},end_date:{type:'string'}},required:['destination','why_fits','best_for','start_date','end_date'],additionalProperties:false}}},required:['ideas'],additionalProperties:false}});
        const floor=new Date();floor.setDate(floor.getDate()+14);
        const candidate=((parsed.ideas||[]) as Idea[]).map(idea=>({...idea,destination:known.destination||idea.destination,start_date:known.exact?.start||idea.start_date,end_date:known.exact?.end||idea.end_date}));
        const valid=candidate.filter(idea=>idea.destination&&idea.destination.length<=100&&validDate(idea.start_date)&&validDate(idea.end_date)&&(known.exact||Date.parse(`${idea.start_date}T12:00:00Z`)>=floor.getTime())&&Date.parse(`${idea.end_date}T12:00:00Z`)>Date.parse(`${idea.start_date}T12:00:00Z`)&&(!known.window||idea.start_date>=known.window.start&&idea.end_date<=known.window.end));
        if(valid.length>=3){ideas=valid.slice(0,3);source='ai'}
      }catch(error){console.error('AI destination ideas failed, using curated list:',error);source='curated'}
    }
    await s.from('events').insert({trip_id:tripId,user_id:uid,event_type:'assisted_ideas_requested',metadata:{source,count:ideas.length}});
    return NextResponse.json({ideas,source,fixed:{destination:known.destination,dates:known.exact}});
  }catch(error){return NextResponse.json({error:error instanceof Error?error.message:'Could not find trip ideas right now.'},{status:400})}
}
