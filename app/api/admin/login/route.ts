import {NextResponse} from 'next/server';
import {adminConfigured,passwordMatches,setAdminCookie} from '@/lib/admin-auth';

export async function POST(request:Request){
  if(!adminConfigured())return NextResponse.json({error:'The admin dashboard is off. Set ADMIN_PASSWORD in the server environment.'},{status:503});
  const body=await request.json().catch(()=>({}));
  if(!passwordMatches(String(body.password||''))){
    await new Promise(resolve=>setTimeout(resolve,600)); // slow down password guessing
    return NextResponse.json({error:'Incorrect password.'},{status:401});
  }
  const response=NextResponse.json({ok:true});
  setAdminCookie(response);
  return response;
}
