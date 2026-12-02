// One-off: mark Jay (202-999-8318) as not committed on his Rome trip and add two placeholder crew members.
// Placeholders use the reserved +1555010 prefix (lib/placeholders.ts), so they can't sign in or be texted.
// Safe to re-run: users upsert on phone, members upsert on (trip_id,user_id).
import {createClient} from '@supabase/supabase-js';
const url=process.env.NEXT_PUBLIC_SUPABASE_URL;
const key=process.env.SUPABASE_SECRET_KEY||process.env.SUPABASE_SERVICE_ROLE_KEY;
if(!url||!key){console.error('Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY first.');process.exit(1)}
const supabase=createClient(url,key,{auth:{persistSession:false}});

const {data:jay,error:jayError}=await supabase.from('users').select('id,first_name').eq('phone','+12029998318').maybeSingle();
if(jayError)throw jayError;
if(!jay){console.error('No user with phone +12029998318.');process.exit(1)}

const {data:memberships,error:mError}=await supabase.from('trip_members').select('trip_id,role,status,trips(id,name,destination)').eq('user_id',jay.id);
if(mError)throw mError;
const rome=memberships.filter(m=>/rome|roma/i.test(`${m.trips?.name} ${m.trips?.destination}`));
if(rome.length!==1){console.error(`Expected one Rome trip for Jay, found ${rome.length}:`,memberships.map(m=>m.trips));process.exit(1)}
const trip=rome[0].trips;

const {error:updateError}=await supabase.from('trip_members').update({status:'pending',payment_status:'none',responded_at:null}).eq('trip_id',trip.id).eq('user_id',jay.id);
if(updateError)throw updateError;

const placeholders=[
  {first_name:'Alex',last_name:'Placeholder',phone:'+15550107001'},
  {first_name:'Casey',last_name:'Placeholder',phone:'+15550107002'},
];
for(const person of placeholders){
  const {data:user,error}=await supabase.from('users').upsert(person,{onConflict:'phone'}).select('id').single();
  if(error)throw error;
  const {error:memberError}=await supabase.from('trip_members').upsert({trip_id:trip.id,user_id:user.id,role:'traveler',status:'pending',payment_status:'none',responded_at:null},{onConflict:'trip_id,user_id'});
  if(memberError)throw memberError;
}

const {data:crew}=await supabase.from('trip_members').select('role,status,payment_status,users(first_name,last_name,phone)').eq('trip_id',trip.id);
console.log(`${trip.name} (${trip.destination}) crew:`);
for(const m of crew)console.log(`  ${m.users.first_name} ${m.users.last_name} ${m.users.phone}  role=${m.role} status=${m.status} payment=${m.payment_status}`);
