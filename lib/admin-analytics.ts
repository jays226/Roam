import {db} from './supabase';

// Product analytics for the admin dashboard. Demo trips (is_demo) are excluded everywhere.
// Definitions:
//  - Trip in planning: the trip isn't over (no end date, or it ends today or later) AND something happened
//    on it in the last 30 days (it was created, or an event was logged).
//  - Organizer: a user who created a real trip or holds the admin/planner role on one.

const DAY=86400000,ACTIVE_DAYS=30,WEEKS=12;

type Trip={id:string;name:string;destination:string|null;created_by:string;created_at:string;start_date:string|null;end_date:string|null;planning_mode:string|null;journey_stage:string|null};
type Member={trip_id:string;user_id:string;role:string;status:string;payment_status:string;joined_at:string;responded_at:string|null};
type Event={trip_id:string;user_id:string|null;event_type:string;created_at:string};
type Travel={trip_id:string;user_id:string;mode:string|null;booked:boolean};

// Supabase returns at most 1000 rows per request, so page through.
async function fetchAll<T>(build:(from:number,to:number)=>PromiseLike<{data:T[]|null;error:{message:string;code?:string}|null}>,optional=false):Promise<T[]>{
  const rows:T[]=[];
  for(let from=0;;from+=1000){
    const {data,error}=await build(from,from+999);
    if(error){if(optional)return rows;throw new Error(error.message)}
    rows.push(...(data||[]));
    if(!data||data.length<1000)return rows;
  }
}

const weekStart=(time:number)=>{const d=new Date(time);d.setUTCHours(0,0,0,0);d.setUTCDate(d.getUTCDate()-((d.getUTCDay()+6)%7));return d.getTime()};
const pct=(part:number,whole:number)=>whole?Math.round(100*part/whole):null;
const median=(values:number[])=>{if(!values.length)return null;const s=[...values].sort((a,b)=>a-b),m=Math.floor(s.length/2);return s.length%2?s[m]:(s[m-1]+s[m])/2};

export async function loadAdminAnalytics(){
  const s=db(),now=Date.now(),today=new Date(now).toISOString().slice(0,10),activeSince=now-ACTIVE_DAYS*DAY;
  const trips=await fetchAll<Trip>((a,b)=>s.from('trips').select('id,name,destination,created_by,created_at,start_date,end_date,planning_mode,journey_stage').eq('is_demo',false).order('created_at',{ascending:false}).range(a,b));
  const ids=new Set(trips.map(t=>t.id));
  const [allMembers,allEvents,allTravel,users]=await Promise.all([
    fetchAll<Member>((a,b)=>s.from('trip_members').select('trip_id,user_id,role,status,payment_status,joined_at,responded_at').range(a,b)),
    fetchAll<Event>((a,b)=>s.from('events').select('trip_id,user_id,event_type,created_at').gte('created_at',new Date(now-WEEKS*7*DAY-DAY).toISOString()).range(a,b)),
    fetchAll<Travel>((a,b)=>s.from('member_travel').select('trip_id,user_id,mode,booked').range(a,b),true),
    fetchAll<{id:string;first_name:string}>((a,b)=>s.from('users').select('id,first_name').range(a,b)),
  ]);
  const members=allMembers.filter(m=>ids.has(m.trip_id)),events=allEvents.filter(e=>ids.has(e.trip_id)),travel=allTravel.filter(t=>ids.has(t.trip_id));
  const firstName=new Map(users.map(u=>[u.id,u.first_name]));
  const byTrip=new Map<string,Member[]>();for(const m of members){if(!byTrip.has(m.trip_id))byTrip.set(m.trip_id,[]);byTrip.get(m.trip_id)!.push(m)}
  const crewOf=(id:string)=>byTrip.get(id)||[];

  // Last activity per trip.
  const lastActivity=new Map(trips.map(t=>[t.id,Date.parse(t.created_at)]));
  for(const e of events){const t=Date.parse(e.created_at);if(t>(lastActivity.get(e.trip_id)||0))lastActivity.set(e.trip_id,t)}
  const notOver=(t:Trip)=>!t.end_date||t.end_date>=today;
  const planning=trips.filter(t=>notOver(t)&&(lastActivity.get(t.id)||0)>=activeSince);
  const planningIds=new Set(planning.map(t=>t.id));

  // Organizers.
  const organizerTrips=new Map<string,Set<string>>();
  const addOrganizer=(user:string,trip:string)=>{if(!organizerTrips.has(user))organizerTrips.set(user,new Set());organizerTrips.get(user)!.add(trip)};
  for(const t of trips)addOrganizer(t.created_by,t.id);
  for(const m of members)if(m.role==='admin'||m.role==='planner')addOrganizer(m.user_id,m.trip_id);
  const organizers=[...organizerTrips.entries()];
  const activeOrganizers=organizers.filter(([,set])=>[...set].some(id=>planningIds.has(id))).length;
  const repeatCreators=new Map<string,number>();for(const t of trips)repeatCreators.set(t.created_by,(repeatCreators.get(t.created_by)||0)+1);
  const firstTripAt=new Map<string,number>();for(const t of trips){const at=Date.parse(t.created_at);if(at<(firstTripAt.get(t.created_by)??Infinity))firstTripAt.set(t.created_by,at)}

  // People.
  const travelers=new Set(members.map(m=>m.user_id));
  const weeklyActive=new Set(events.filter(e=>e.user_id&&Date.parse(e.created_at)>=now-7*DAY).map(e=>e.user_id!));
  const monthlyActive=new Set(events.filter(e=>e.user_id&&Date.parse(e.created_at)>=activeSince).map(e=>e.user_id!));
  const crewSizes=trips.map(t=>crewOf(t.id).length);

  // Weekly trends, oldest week first.
  const thisWeek=weekStart(now),weeks=Array.from({length:WEEKS},(_,i)=>thisWeek-(WEEKS-1-i)*7*DAY);
  const bucket=(times:number[])=>weeks.map(w=>({week:new Date(w).toISOString().slice(0,10),value:times.filter(t=>t>=w&&t<w+7*DAY).length}));
  const newTrips=bucket(trips.map(t=>Date.parse(t.created_at)));
  const newOrganizers=bucket([...firstTripAt.values()]);
  const weekActiveUsers=weeks.map(w=>({week:new Date(w).toISOString().slice(0,10),value:new Set(events.filter(e=>e.user_id&&Date.parse(e.created_at)>=w&&Date.parse(e.created_at)<w+7*DAY).map(e=>e.user_id)).size}));

  // Crew funnel (all real trips). Organizers aren't counted as invitees.
  const invitees=members.filter(m=>m.role==='traveler');
  const funnel=[
    {label:'Invite links opened',value:events.filter(e=>e.event_type==='invite_opened').length,note:`last ${WEEKS} weeks`},
    {label:'Joined a trip',value:invitees.length},
    {label:'Responded',value:invitees.filter(m=>m.responded_at).length},
    {label:'Said they’re in',value:invitees.filter(m=>m.status==='in').length},
    {label:'Deposit confirmed',value:invitees.filter(m=>m.payment_status==='confirmed').length},
  ];
  const responseHours=invitees.filter(m=>m.responded_at).map(m=>(Date.parse(m.responded_at!)-Date.parse(m.joined_at))/3600000).filter(h=>h>=0);

  // Planning style & where assisted trips are.
  const assisted=trips.filter(t=>t.planning_mode==='assisted');
  const stageLabels:Record<string,string>={choose:'Choosing destination & dates',fares:'Comparing fares',travel:'Adding travel',itinerary:'Building itinerary'};
  const stages=Object.entries(stageLabels).map(([key,label])=>({label,value:assisted.filter(t=>planningIds.has(t.id)&&t.journey_stage===key).length}));

  // Travel coverage on trips in planning.
  const committed=members.filter(m=>planningIds.has(m.trip_id)&&m.status==='in');
  const travelKey=new Map(travel.map(t=>[`${t.trip_id}|${t.user_id}`,t]));
  const withTravel=committed.filter(m=>travelKey.get(`${m.trip_id}|${m.user_id}`)?.mode).length;
  const booked=committed.filter(m=>travelKey.get(`${m.trip_id}|${m.user_id}`)?.booked).length;

  // Feature usage, last 30 days.
  const recent=events.filter(e=>Date.parse(e.created_at)>=activeSince);
  const count=(type:string)=>recent.filter(e=>e.event_type===type).length;
  const features=[
    {label:'AI itinerary generated',value:count('itinerary_ai_generated')},
    {label:'AI destination ideas',value:count('assisted_ideas_requested')},
    {label:'AI recommendations',value:count('ai_recs_requested')},
    {label:'Flight searches',value:count('flight_search')},
    {label:'Pokes sent',value:count('poke_sent')},
    {label:'Templates used',value:count('template_used')+count('template_applied')},
  ];

  // Top destinations across real trips.
  const destCount=new Map<string,number>();
  for(const t of trips){const d=(t.destination||'').split(/\s*(?:→|>|\||&|·)\s*/)[0].trim();if(d)destCount.set(d,(destCount.get(d)||0)+1)}
  const destinations=[...destCount.entries()].sort((a,b)=>b[1]-a[1]).slice(0,8).map(([label,value])=>({label,value}));

  const recentTrips=planning.sort((a,b)=>(lastActivity.get(b.id)||0)-(lastActivity.get(a.id)||0)).slice(0,25).map(t=>({
    id:t.id,name:t.name,destination:t.destination,organizer:firstName.get(t.created_by)||'—',created_at:t.created_at,start_date:t.start_date,
    crew:crewOf(t.id).length,inCount:crewOf(t.id).filter(m=>m.status==='in').length,
    mode:t.planning_mode==='assisted'?'Assisted':'Manual',stage:t.planning_mode==='assisted'?stageLabels[t.journey_stage||'']||t.journey_stage:null,lastActivity:new Date(lastActivity.get(t.id)||0).toISOString(),
  }));

  return {
    generatedAt:new Date(now).toISOString(),activeDays:ACTIVE_DAYS,
    headline:{
      tripsPlanning:planning.length,tripsUpcoming:trips.filter(notOver).length,tripsTotal:trips.length,
      organizers:organizers.length,activeOrganizers,repeatOrganizers:[...repeatCreators.values()].filter(n=>n>=2).length,
      travelers:travelers.size,weeklyActive:weeklyActive.size,monthlyActive:monthlyActive.size,
      avgCrew:crewSizes.length?Math.round(10*crewSizes.reduce((a,b)=>a+b,0)/crewSizes.length)/10:null,
      commitRate:pct(funnel[3].value,funnel[2].value),medianResponseHours:median(responseHours),
      travelAddedRate:pct(withTravel,committed.length),travelBookedRate:pct(booked,committed.length),
      assistedShare:pct(assisted.length,trips.length),
    },
    trends:{newTrips,newOrganizers,weekActiveUsers},
    funnel,stages,features,destinations,recentTrips,
  };
}
export type AdminAnalytics=Awaited<ReturnType<typeof loadAdminAnalytics>>;
