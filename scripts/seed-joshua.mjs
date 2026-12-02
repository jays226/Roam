// Test account: Joshua (trip admin) with a "Summer Grad Trip" and three made-up friends.
// Safe to re-run: users upsert on phone, the trip upserts on its invite code.
// Users have no password column; sign in at /login with first name "Joshua" and phone (555) 019-9001.
// Phones use the fictional 555-01xx range, outside the +1555010 placeholder prefix so Joshua can sign in.
// The trip is a real (non-demo) trip, so it counts in the /admin and /team analytics.
import {createClient} from '@supabase/supabase-js';
const url=process.env.NEXT_PUBLIC_SUPABASE_URL;
const key=process.env.SUPABASE_SECRET_KEY||process.env.SUPABASE_SERVICE_ROLE_KEY;
if(!url||!key){console.error('Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY first.');process.exit(1)}
const supabase=createClient(url,key,{auth:{persistSession:false}});

const people=[
  {first_name:'Joshua',last_name:'Test',phone:'+15550199001'},
  {first_name:'Maya',last_name:'Lindqvist',phone:'+15550199002'},
  {first_name:'Theo',last_name:'Okafor',phone:'+15550199003'},
  {first_name:'Priya',last_name:'Castellano',phone:'+15550199004'},
];
const ids=[];
for(const person of people){const {data,error}=await supabase.from('users').upsert(person,{onConflict:'phone'}).select('id').single();if(error)throw error;ids.push(data.id)}
const [joshua]=ids;

const {data:trip,error:tripError}=await supabase.from('trips').upsert({
  name:'Summer Grad Trip',destination:'Barcelona, Spain',start_date:'2027-06-14',end_date:'2027-06-21',commit_deadline:'2027-03-01',
  deposit_amount:200,invite_code:'test-summer-grad-2027',created_by:joshua,is_demo:false,planning_mode:'manual',journey_stage:'itinerary',
},{onConflict:'invite_code'}).select('id,invite_code').single();
if(tripError)throw tripError;

const day=86400000,now=Date.now();
const members=[
  {user_id:ids[0],role:'admin',status:'in',payment_status:'confirmed',joined_at:new Date(now-6*day).toISOString(),responded_at:new Date(now-6*day).toISOString()},
  {user_id:ids[1],role:'traveler',status:'in',payment_status:'confirmed',joined_at:new Date(now-5*day).toISOString(),responded_at:new Date(now-5*day+3*3600000).toISOString()},
  {user_id:ids[2],role:'traveler',status:'in',payment_status:'sent',joined_at:new Date(now-4*day).toISOString(),responded_at:new Date(now-3*day).toISOString()},
  {user_id:ids[3],role:'traveler',status:'pending',payment_status:'none',joined_at:new Date(now-2*day).toISOString(),responded_at:null},
].map(m=>({trip_id:trip.id,...m}));
const {error:memberError}=await supabase.from('trip_members').upsert(members,{onConflict:'trip_id,user_id'});
if(memberError)throw memberError;

// Log creation events once, not on every re-run.
const {count}=await supabase.from('events').select('id',{count:'exact',head:true}).eq('trip_id',trip.id).eq('event_type','trip_created');
if(!count)await supabase.from('events').insert([
  {trip_id:trip.id,user_id:joshua,event_type:'trip_created',metadata:{seed:'joshua'}},
  ...ids.slice(1).map(user_id=>({trip_id:trip.id,user_id,event_type:'joined',metadata:{seed:'joshua'}})),
  ...ids.slice(1,3).map(user_id=>({trip_id:trip.id,user_id,event_type:'responded_in',metadata:{seed:'joshua'}})),
]);

console.log(`Joshua ready. Sign in at /login with "Joshua" / (555) 019-9001. Trip: /t/${trip.invite_code}`);
