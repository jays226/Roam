import type {Metadata} from 'next';
import {Mountain} from 'lucide-react';
import {adminConfigured,isAdmin} from '@/lib/admin-auth';
import {loadAdminAnalytics,type AdminAnalytics} from '@/lib/admin-analytics';
import {AdminLogin,AdminToolbar} from './admin-client';

export const dynamic='force-dynamic';
export const metadata:Metadata={title:'Roam admin',robots:{index:false,follow:false}};

const fmt=(n:number|null,suffix='')=>n===null?'—':`${n.toLocaleString()}${suffix}`;
const shortDate=(iso:string,utc=false)=>new Date(iso).toLocaleDateString('en-US',{month:'short',day:'numeric',...(utc?{timeZone:'UTC'}:{})});
const weekLabel=(day:string)=>shortDate(`${day}T12:00:00Z`,true);
const ago=(iso:string)=>{const h=(Date.now()-Date.parse(iso))/3600000;return h<1?'just now':h<24?`${Math.round(h)}h ago`:`${Math.round(h/24)}d ago`};
const hours=(h:number|null)=>h===null?'—':h<1?`${Math.round(h*60)} min`:h<48?`${h.toFixed(1)} hr`:`${(h/24).toFixed(1)} days`;

function Stat({label,value,sub,hero}:{label:string;value:string;sub?:string;hero?:boolean}){
  return <div className={`card admin-stat${hero?' admin-stat-hero':''}`}><div className="eyebrow">{label}</div><b>{value}</b>{sub&&<div className="muted admin-stat-sub">{sub}</div>}</div>;
}

// Single-series weekly column chart; each column has a hover/focus tooltip.
function WeeklyChart({title,data,unit,summary='total'}:{title:string;data:{week:string;value:number}[];unit:string;summary?:'total'|'latest'}){
  const max=Math.max(1,...data.map(d=>d.value)),total=data.reduce((a,d)=>a+d.value,0);
  return <figure className="card admin-chart"><figcaption><b>{title}</b><span className="muted">{summary==='latest'?`${data[data.length-1].value.toLocaleString()} this week`:`${total.toLocaleString()} in ${data.length} weeks`}</span></figcaption>
    <div className="admin-bars" role="list">{data.map(d=><div key={d.week} className="admin-bar-slot" role="listitem" tabIndex={0} aria-label={`Week of ${weekLabel(d.week)}: ${d.value} ${unit}`}>
      <span className="admin-bar" style={{height:`${Math.max(d.value?4:0,100*d.value/max)}%`}}/>
      <span className="admin-tip"><b>{d.value}</b> {unit}<br/>week of {weekLabel(d.week)}</span>
    </div>)}</div>
    <div className="admin-axis muted"><span>{weekLabel(data[0].week)}</span><span>This week</span></div>
  </figure>;
}

// Horizontal bars for a ranked list or funnel, values labeled directly.
function BarList({title,rows,note}:{title:string;rows:{label:string;value:number;note?:string}[];note?:string}){
  const max=Math.max(1,...rows.map(r=>r.value));
  return <section className="card admin-barlist"><div className="admin-barlist-head"><b>{title}</b>{note&&<span className="muted">{note}</span>}</div>
    {rows.length===0&&<p className="muted">No data yet.</p>}
    {rows.map(r=><div key={r.label} className="admin-barrow"><div className="admin-barrow-label"><span>{r.label}{r.note&&<span className="muted"> · {r.note}</span>}</span><b>{r.value.toLocaleString()}</b></div><div className="admin-track"><span style={{width:`${100*r.value/max}%`}}/></div></div>)}
  </section>;
}

function Dashboard({a}:{a:AdminAnalytics}){
  const h=a.headline;
  return <>
    <section className="admin-grid admin-grid-hero">
      <Stat hero label="Trips in planning now" value={fmt(h.tripsPlanning)} sub={`${h.tripsUpcoming} not yet over · ${h.tripsTotal} created all-time`}/>
      <Stat hero label="Organizers reached" value={fmt(h.organizers)} sub={`${h.activeOrganizers} with a trip in planning · ${h.repeatOrganizers} created 2+ trips`}/>
      <Stat hero label="People reached" value={fmt(h.travelers)} sub={`${h.weeklyActive} active this week · ${h.monthlyActive} in ${a.activeDays} days`}/>
    </section>
    <section className="admin-grid">
      <Stat label="Avg crew size" value={fmt(h.avgCrew)} sub="members per trip"/>
      <Stat label="Commit rate" value={fmt(h.commitRate,'%')} sub="invitees who responded “in”"/>
      <Stat label="Median time to respond" value={hours(h.medianResponseHours)} sub="from joining to answering"/>
      <Stat label="Travel added" value={fmt(h.travelAddedRate,'%')} sub={`committed travelers · ${fmt(h.travelBookedRate,'%')} booked`}/>
      <Stat label="Assisted planning" value={fmt(h.assistedShare,'%')} sub="of trips use the guided flow"/>
    </section>
    <section className="admin-grid admin-grid-charts">
      <WeeklyChart title="New trips per week" data={a.trends.newTrips} unit="trips"/>
      <WeeklyChart title="New organizers per week" data={a.trends.newOrganizers} unit="first-time organizers"/>
      <WeeklyChart title="Weekly active people" data={a.trends.weekActiveUsers} unit="people" summary="latest"/>
    </section>
    <section className="admin-grid admin-grid-lists">
      <BarList title="Crew funnel" note="travelers on all real trips" rows={a.funnel}/>
      <BarList title="Assisted trips by step" note="trips in planning" rows={a.stages}/>
      <BarList title={`Feature use · last ${a.activeDays} days`} rows={a.features}/>
      <BarList title="Top destinations" note="all-time" rows={a.destinations}/>
    </section>
    <section className="card admin-table-card">
      <div className="admin-barlist-head"><b>Trips in planning</b><span className="muted">most recently active first{a.recentTrips.length===25?' · top 25':''}</span></div>
      {a.recentTrips.length===0?<p className="muted">No trips in planning right now.</p>:<div className="admin-table-wrap"><table className="admin-table">
        <thead><tr><th>Trip</th><th>Organizer</th><th>Crew (in)</th><th>Planning</th><th>Starts</th><th>Created</th><th>Last activity</th></tr></thead>
        <tbody>{a.recentTrips.map(t=><tr key={t.id}><td><b>{t.name}</b><div className="muted">{t.destination||'No destination yet'}</div></td><td>{t.organizer}</td><td>{t.crew} ({t.inCount})</td><td>{t.mode}{t.stage&&<div className="muted">{t.stage}</div>}</td><td>{t.start_date?weekLabel(t.start_date):'—'}</td><td>{shortDate(t.created_at)}</td><td>{ago(t.lastActivity)}</td></tr>)}</tbody>
      </table></div>}
    </section>
    <p className="muted admin-footnote">Demo trips are excluded. “In planning” means the trip isn’t over and had activity in the last {a.activeDays} days. Organizers are trip creators plus anyone made an admin or planner. Activity and funnel counts come from the event log ({a.trends.newTrips.length} weeks). Updated {new Date(a.generatedAt).toLocaleString('en-US',{dateStyle:'medium',timeStyle:'short'})}.</p>
  </>;
}

export default async function AdminPage(){
  const authed=await isAdmin();
  let analytics:AdminAnalytics|null=null,error='';
  if(authed){try{analytics=await loadAdminAnalytics()}catch(e){error=e instanceof Error?e.message:'Could not load analytics.'}}
  return <main className="admin-shell">
    <header className="admin-header"><div className="row" style={{justifyContent:'flex-start'}}><Mountain color="var(--roam-orange)"/><b style={{fontSize:21}}>Roam · Admin</b></div>{authed&&<AdminToolbar/>}</header>
    {!authed?<AdminLogin configured={adminConfigured()}/>:error?<p className="card form-error" role="alert">{error}</p>:analytics&&<Dashboard a={analytics}/>}
  </main>;
}
