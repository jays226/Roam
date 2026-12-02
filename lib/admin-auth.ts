import {createHash,createHmac,timingSafeEqual} from 'node:crypto';
import {cookies} from 'next/headers';
import type {NextResponse} from 'next/server';

// Admin dashboard sign-in: one shared password (ADMIN_PASSWORD, falling back to TEAM_DASHBOARD_PASSWORD).
// A successful sign-in sets a signed, httpOnly cookie that expires after 12 hours.
// The signing key comes from the password, so changing the password signs everyone out.
export const ADMIN_COOKIE='roam_admin';
const TTL_SECONDS=12*60*60;

const adminPassword=()=>process.env.ADMIN_PASSWORD||process.env.TEAM_DASHBOARD_PASSWORD||'';
export const adminConfigured=()=>adminPassword().length>0;
const digest=(value:string)=>createHash('sha256').update(value).digest();
const sign=(expires:string)=>createHmac('sha256',digest(`roam-admin:${adminPassword()}`)).update(expires).digest('base64url');

export function passwordMatches(candidate:string){
  return adminConfigured()&&timingSafeEqual(digest(candidate),digest(adminPassword()));
}

export function setAdminCookie(response:NextResponse){
  const expires=String(Math.floor(Date.now()/1000)+TTL_SECONDS);
  response.cookies.set(ADMIN_COOKIE,`${expires}.${sign(expires)}`,{httpOnly:true,sameSite:'strict',secure:process.env.NODE_ENV==='production',maxAge:TTL_SECONDS,path:'/'});
}

export function clearAdminCookie(response:NextResponse){
  response.cookies.set(ADMIN_COOKIE,'',{httpOnly:true,sameSite:'strict',secure:process.env.NODE_ENV==='production',maxAge:0,path:'/'});
}

export async function isAdmin(){
  if(!adminConfigured())return false;
  const value=(await cookies()).get(ADMIN_COOKIE)?.value||'';
  const [expires,signature]=value.split('.');
  if(!expires||!signature||Number(expires)*1000<Date.now())return false;
  const expected=Buffer.from(sign(expires)),given=Buffer.from(signature);
  return expected.length===given.length&&timingSafeEqual(expected,given);
}
