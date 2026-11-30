'use client';

import {useEffect,useMemo,useState} from 'react';
import {Check,ExternalLink,Plane,Train,Car,MapPin,Sparkles,Search,PenLine,X} from 'lucide-react';

type Member={user_id:string;users:{first_name:string;last_name:string}|null};
type Travel={user_id:string;mode:string|null;origin:string|null;carrier:string|null;travel_number:string|null;depart_at:string|null;arrive_at:string|null;return_carrier?:string|null;return_travel_number?:string|null;return_depart_at:string|null;return_arrive_at:string|null;booked:boolean;flight_entry?:string|null;users?:{first_name:string;last_name?:string}|null};
type Leg='outbound'|'return';
type Entry='ai'|'lookup'|'manual';
type Candidate={ident:string;airline:string;number:string;origin:string;destination:string;departs:string;arrives:string|null;verified:boolean};
type Hint={airline_name:string|null;date:string|null;approx_hour:number|null}|null;
type LegResult={hint:Hint;candidates:Candidate[];note?:string};
type LiveFlight={user_id:string;leg:Leg;ident:string;state:'live'|'invalid'|'no_date'|'too_early'|'not_found'|'error';error?:string;trackingStarts?:string;phase?:'scheduled'|'en_route'|'landed'|'cancelled'|'diverted';status?:string|null;origin?:{code:string|null;city:string|null;timezone:string|null}|null;destination?:{code:string|null;city:string|null;timezone:string|null}|null;departure?:{scheduled:string|null;estimated:string|null;actual:string|null;gate:string|null;terminal:string|null;delayMinutes:number|null};arrival?:{scheduled:string|null;estimated:string|null;actual:string|null;gate:string|null;terminal:string|null;baggage:string|null;delayMinutes:number|null};progress?:number|null};

const FlightSearchProvider={buildFlightSearch(origin:string,destination:string,start:string,end:string){const query=`Flights from ${origin||'my city'} to ${destination||'destination'}${start?` on ${start}`:''}${end?` through ${end}`:''}`;return `https://www.google.com/travel/flights?q=${encodeURIComponent(query)}`}};
const plusDays=(date:string,offset:number)=>{const value=new Date(`${date}T12:00:00`);value.setDate(value.getDate()+offset);return value.toISOString().slice(0,10)};
const clock=(value?:string|null,timeZone?:string|null)=>{if(!value)return '';try{return new Date(value).toLocaleString('en-US',{month:'short',day:'numeric',hour:'numeric',minute:'2-digit',timeZoneName:'short',...(timeZone?{timeZone}:{})})}catch{return new Date(value).toLocaleString()}};
const dayLabel=(value:string)=>new Date(value).toLocaleDateString('en-US',{weekday:'short',month:'short',day:'numeric'});
const localDate=(value:string)=>{const d=new Date(value);return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`};
// ISO instant ↔ <input type="datetime-local"> value in the viewer's timezone.
const toInput=(value?:string|null)=>{if(!value)return '';const d=new Date(value);return Number.isFinite(d.getTime())?new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,16):''};
const fromInput=(value:string)=>value?new Date(value).toISOString():'';
const legLabel={outbound:'Flight there',return:'Flight home'} as const;

function FlightStatus({flight}:{flight:LiveFlight}){
  const tag=flight.leg==='return'?'Home':'There';
  if(flight.state==='too_early')return <small className="muted flight-live">✈ {tag} · {flight.ident} · live tracking starts {clock(flight.trackingStarts)}</small>;
  if(flight.state==='not_found')return <small className="muted flight-live">✈ {tag} · {flight.ident} · no matching flight found. Check the flight number and time.</small>;
  if(flight.state==='error')return <small className="muted flight-live">✈ {tag} · {flight.ident} · {flight.error}</small>;
  if(flight.state!=='live')return null;
  const delay=Math.max(flight.arrival?.delayMinutes||0,flight.phase==='scheduled'?flight.departure?.delayMinutes||0:0);
  const tone=flight.phase==='cancelled'||flight.phase==='diverted'?'status-red':delay>=15?'status-amber':'status-green';
  const label=flight.phase==='cancelled'?'Cancelled':flight.phase==='diverted'?'Diverted':flight.phase==='landed'?'Landed':flight.phase==='en_route'?(delay>=15?`In the air · ${delay} min late`:'In the air'):delay>=15?`Delayed ${delay} min`:'On time';
  const route=[flight.origin?.code,flight.destination?.code].filter(Boolean).join(' → ');
  const dep=flight.departure,arr=flight.arrival,depTz=flight.origin?.timezone,arrTz=flight.destination?.timezone;
  const detail=flight.phase==='landed'?`landed ${clock(arr?.actual,arrTz)}${arr?.baggage?` · bags at ${arr.baggage}`:''}`:flight.phase==='en_route'?`lands ${clock(arr?.estimated||arr?.scheduled,arrTz)}${arr?.gate?` · gate ${arr.gate}`:''}`:flight.phase==='scheduled'?`departs ${clock(dep?.estimated||dep?.scheduled,depTz)}${dep?.terminal?` · terminal ${dep.terminal}`:''}${dep?.gate?` · gate ${dep.gate}`:''}`:flight.status||'';
  return <div className="flight-live"><span className={`chip ${tone}`}>{label}</span><small className="muted">✈ {tag} · {flight.ident}{route&&` · ${route}`}{detail&&` · ${detail}`}</small>{flight.phase==='en_route'&&typeof flight.progress==='number'&&<span className="flight-progress" aria-label={`${flight.progress}% of the way`}><span style={{width:`${flight.progress}%`}}/></span>}</div>;
}

function CandidateCard({candidate,selected,onSelect}:{candidate:Candidate;selected:boolean;onSelect:()=>void}){
  return <button type="button" className={`flight-candidate ${selected?'selected':''}`} onClick={onSelect} aria-pressed={selected}>
    <span className="flight-candidate-main"><b>{candidate.airline} {candidate.number}</b>{candidate.origin&&candidate.destination&&<span className="muted"> · {candidate.origin} → {candidate.destination}</span>}</span>
    <small className="muted">{candidate.verified?`${clock(candidate.departs)}${candidate.arrives?` → ${clock(candidate.arrives)}`:''}`:`${dayLabel(candidate.departs)} · times not confirmed`}</small>
    {selected&&<Check size={16} className="flight-candidate-check"/>}
  </button>;
}

// Route searches return every flight that day; float the ones that match what the traveler said.
function rank(result:LegResult){
  const {hint,candidates}=result;if(candidates.length<2||!hint)return candidates;
  const score=(c:Candidate)=>(hint.date&&localDate(c.departs)!==hint.date?100:0)+(typeof hint.approx_hour==='number'?Math.abs(new Date(c.departs).getHours()-hint.approx_hour):0);
  return [...candidates].sort((a,b)=>score(a)-score(b));
}

export default function CrewTravel({tripId,members,travel,currentUserId,destination,startDate,endDate,originDefault=''}:{tripId:string;members:Member[];travel:Travel[];currentUserId:string;destination:string;startDate:string|null;endDate:string|null;originDefault?:string}){
  const mine=travel.find(item=>item.user_id===currentUserId);
  const [open,setOpen]=useState(false),[error,setError]=useState(''),[saved,setSaved]=useState(false),[busy,setBusy]=useState(false);
  const [values,setValues]=useState({mode:mine?.mode||'flight',origin:mine?.origin||originDefault,carrier:mine?.carrier||'',travel_number:mine?.travel_number||'',depart_at:mine?.depart_at||'',arrive_at:mine?.arrive_at||'',return_carrier:mine?.return_carrier||'',return_travel_number:mine?.return_travel_number||'',return_depart_at:mine?.return_depart_at||'',return_arrive_at:mine?.return_arrive_at||'',booked:mine?.booked||false});
  const set=(key:keyof typeof values,value:string|boolean)=>setValues(current=>({...current,[key]:value}));
  const hasSavedFlight=Boolean(mine?.mode==='flight'&&(mine.travel_number||mine.return_travel_number));
  const [entry,setEntry]=useState<Entry>((mine?.flight_entry as Entry)||'ai'),[editingFlights,setEditingFlights]=useState(!hasSavedFlight);

  // Finder state (AI + flight number lookup)
  const [text,setText]=useState(''),[lookup,setLookup]=useState({outFlight:'',outDate:startDate||'',retFlight:'',retDate:endDate||''});
  const [results,setResults]=useState<Record<Leg,LegResult>|null>(null),[finding,setFinding]=useState(false),[findError,setFindError]=useState(''),[verified,setVerified]=useState(true),[demo,setDemo]=useState(false);
  const [picked,setPicked]=useState<Record<Leg,Candidate|null>>({outbound:null,return:null});

  const matrix=useMemo(()=>{if(!startDate||!endDate)return[];return [-2,-1,0,1,2].flatMap(departOffset=>[-2,-1,0,1,2].map(returnOffset=>({depart:plusDays(startDate,departOffset),returns:plusDays(endDate,returnOffset)})))},[startDate,endDate]);

  function choose(leg:Leg,candidate:Candidate|null){
    setPicked(current=>({...current,[leg]:candidate}));
    const flightNumber=candidate?`${candidate.airline} ${candidate.number}`:'';
    if(leg==='outbound')setValues(current=>({...current,carrier:candidate?.airline||'',travel_number:flightNumber,depart_at:candidate?.departs||'',arrive_at:candidate?.arrives||'',origin:candidate?.origin||current.origin,booked:candidate?true:current.booked}));
    else setValues(current=>({...current,return_carrier:candidate?.airline||'',return_travel_number:flightNumber,return_depart_at:candidate?.departs||'',return_arrive_at:candidate?.arrives||'',booked:candidate?true:current.booked}));
  }

  async function find(){
    setFinding(true);setFindError('');setResults(null);
    try{
      const body=entry==='ai'?{trip_id:tripId,mode:'ai',text,home:values.origin,tz_offset:new Date().getTimezoneOffset()}:{trip_id:tripId,mode:'lookup',home:values.origin,tz_offset:new Date().getTimezoneOffset(),outbound:{flight:lookup.outFlight,date:lookup.outDate},return:{flight:lookup.retFlight,date:lookup.retDate}};
      const response=await fetch('/api/flight-assist',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}),data=await response.json();
      if(!response.ok)throw new Error(data.error||'Could not find your flights.');
      const legs={outbound:{...data.legs.outbound,candidates:rank(data.legs.outbound)},return:{...data.legs.return,candidates:rank(data.legs.return)}} as Record<Leg,LegResult>;
      setResults(legs);setVerified(Boolean(data.verified));setDemo(Boolean(data.demo));
      // One clear match per leg: pick it automatically.
      for(const leg of ['outbound','return'] as Leg[])choose(leg,legs[leg].candidates.length===1||(legs[leg].candidates.length>1&&entry==='lookup')?legs[leg].candidates[0]:null);
    }catch(e){setFindError(e instanceof Error?e.message:'Could not find your flights.')}
    finally{setFinding(false)}
  }

  async function save(event:React.FormEvent<HTMLFormElement>){
    event.preventDefault();setBusy(true);setError('');setSaved(false);
    try{
      const r=await fetch('/api/planning',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({trip_id:tripId,action:'travel_save',...values,flight_entry:values.mode==='flight'?entry:null})}),data=await r.json();
      if(!r.ok)throw new Error(data.error||'Could not save your travel details.');
      setSaved(true);setOpen(false);location.reload();
    }catch(e){setError(e instanceof Error?e.message:'Could not save your travel details.')}finally{setBusy(false)}
  }

  // Live flight status for the whole crew, refreshed while the page is visible.
  const [live,setLive]=useState<Record<string,LiveFlight[]>>({}),[liveNote,setLiveNote]=useState('');
  const hasFlights=travel.some(item=>item.mode==='flight'&&(item.travel_number||item.return_travel_number));
  useEffect(()=>{
    if(!hasFlights)return;
    let cancelled=false;
    const load=async()=>{try{const response=await fetch(`/api/flight-status?trip_id=${encodeURIComponent(tripId)}`,{cache:'no-store'}),data=await response.json();if(cancelled)return;if(!response.ok||data.configured===false){setLiveNote(data.error||'');return;}setLiveNote('');const grouped:Record<string,LiveFlight[]>={};for(const f of (data.flights||[]) as LiveFlight[])(grouped[f.user_id]||=[]).push(f);setLive(grouped)}catch{/* keep last known status */}};
    void load();const timer=setInterval(()=>{if(document.visibilityState==='visible')void load()},5*60*1000);
    return ()=>{cancelled=true;clearInterval(timer)};
  },[tripId,hasFlights]);

  const booked=travel.filter(item=>item.booked).length;
  const summary=(plan:Travel)=>{
    if(plan.mode==='flight'&&(plan.travel_number||plan.return_travel_number)){const parts=[plan.travel_number&&`${plan.travel_number}${plan.arrive_at?` lands ${clock(plan.arrive_at)}`:''}`,plan.return_travel_number&&`home on ${plan.return_travel_number}`].filter(Boolean);return ` · ${parts.join(' · ')}`}
    return plan.arrive_at||plan.depart_at?` · ${plan.arrive_at?'arrives':'leaves'} ${clock(plan.arrive_at||plan.depart_at)}`:'';
  };

  const legPicker=(leg:Leg)=>{
    const result=results?.[leg];if(!result)return null;
    if(!result.candidates.length)return result.note?<div className="flight-leg"><div className="eyebrow"><span className="eyebrow-icon" aria-hidden="true">{leg==='outbound'?'🛫':'🛬'}</span>{legLabel[leg]}</div><p className="muted flight-leg-note">{result.note}</p></div>:null;
    return <div className="flight-leg"><div className="eyebrow"><span className="eyebrow-icon" aria-hidden="true">{leg==='outbound'?'🛫':'🛬'}</span>{legLabel[leg]}{result.candidates.length>1&&!picked[leg]?' · which one is yours?':''}</div>
      <div className="flight-candidates">{result.candidates.map(c=><CandidateCard key={`${c.ident}-${c.departs}`} candidate={c} selected={picked[leg]?.ident===c.ident&&picked[leg]?.departs===c.departs} onSelect={()=>choose(leg,picked[leg]?.ident===c.ident&&picked[leg]?.departs===c.departs?null:c)}/>)}</div>
      {result.note&&<p className="muted flight-leg-note">{result.note}</p>}</div>;
  };

  const flightSummary=<div className="flight-summary">{(['outbound','return'] as Leg[]).map(leg=>{const number=leg==='outbound'?values.travel_number:values.return_travel_number,departs=leg==='outbound'?values.depart_at:values.return_depart_at,arrives=leg==='outbound'?values.arrive_at:values.return_arrive_at;return <div className="flight-summary-row" key={leg}><Plane size={15}/><div><small className="muted">{legLabel[leg]}</small><b>{number||'Not added'}</b>{number&&departs&&<small className="muted">{clock(departs)}{arrives?` → ${clock(arrives)}`:''}</small>}</div></div>})}<button type="button" className="btn secondary" onClick={()=>setEditingFlights(true)}>Change flights</button></div>;

  const flightFinder=<div className="flight-finder">
    <div className="segmented flight-entry-select" role="tablist">
      {([['ai','Find with AI',Sparkles],['lookup','Flight number',Search],['manual','Type it in',PenLine]] as const).map(([value,label,Icon])=><button type="button" role="tab" aria-selected={entry===value} key={value} className={entry===value?'active':''} onClick={()=>{setEntry(value);setResults(null);setFindError('')}}><Icon size={14}/>{label}{value==='ai'&&<span className="flight-recommended">Recommended</span>}</button>)}
    </div>
    {entry==='ai'&&<div className="flight-ai">
      <label className="label" htmlFor="flight-ai-text">Paste your confirmation email, or just describe your flights</label>
      <textarea id="flight-ai-text" className="input flight-ai-text" rows={4} value={text} onChange={e=>setText(e.target.value)} placeholder={`e.g. "Delta out of ${values.origin||'JFK'} Friday morning, coming back Sunday night"`}/>
      <div className="row flight-ai-home"><label className="field-grow">Home airport or city <span className="muted">(helps AI)</span><input className="input" value={values.origin} onChange={e=>set('origin',e.target.value)} placeholder="JFK"/></label></div>
      <button type="button" className="btn full" disabled={finding||text.trim().length<3} onClick={()=>void find()}><Sparkles size={16}/>{finding?'Finding your flights…':'Find my flights'}</button>
    </div>}
    {entry==='lookup'&&<div className="flight-lookup">
      <div className="row"><label className="field-grow">Flight there<input className="input" value={lookup.outFlight} onChange={e=>setLookup(l=>({...l,outFlight:e.target.value}))} placeholder="DL 123"/></label><label className="field-grow">Date<input className="input" type="date" value={lookup.outDate} onChange={e=>setLookup(l=>({...l,outDate:e.target.value}))}/></label></div>
      <div className="row"><label className="field-grow">Flight home <span className="muted">(optional)</span><input className="input" value={lookup.retFlight} onChange={e=>setLookup(l=>({...l,retFlight:e.target.value}))} placeholder="DL 456"/></label><label className="field-grow">Date<input className="input" type="date" value={lookup.retDate} onChange={e=>setLookup(l=>({...l,retDate:e.target.value}))}/></label></div>
      <button type="button" className="btn full" disabled={finding||!(lookup.outFlight.trim()||lookup.retFlight.trim())} onClick={()=>void find()}><Search size={16}/>{finding?'Looking up…':'Look up my flights'}</button>
    </div>}
    {entry==='manual'&&<div className="flight-manual">
      <label className="label">Where are you flying from?</label><input className="input" value={values.origin} onChange={e=>set('origin',e.target.value)} placeholder="JFK or your city"/>
      <div className="eyebrow flight-manual-heading"><span className="eyebrow-icon" aria-hidden="true">🛫</span>Flight there</div>
      <div className="row"><label className="field-grow">Airline<input className="input" value={values.carrier} onChange={e=>set('carrier',e.target.value)} placeholder="Delta"/></label><label className="field-grow">Flight number<input className="input" value={values.travel_number} onChange={e=>set('travel_number',e.target.value)} placeholder="DL 123"/></label></div>
      <div className="row"><label className="field-grow">Departs<input className="input" type="datetime-local" value={toInput(values.depart_at)} onChange={e=>set('depart_at',fromInput(e.target.value))}/></label><label className="field-grow">Lands<input className="input" type="datetime-local" value={toInput(values.arrive_at)} onChange={e=>set('arrive_at',fromInput(e.target.value))}/></label></div>
      <div className="eyebrow flight-manual-heading"><span className="eyebrow-icon" aria-hidden="true">🛬</span>Flight home</div>
      <div className="row"><label className="field-grow">Airline<input className="input" value={values.return_carrier} onChange={e=>set('return_carrier',e.target.value)} placeholder="Delta"/></label><label className="field-grow">Flight number<input className="input" value={values.return_travel_number} onChange={e=>set('return_travel_number',e.target.value)} placeholder="DL 456"/></label></div>
      <div className="row"><label className="field-grow">Departs<input className="input" type="datetime-local" value={toInput(values.return_depart_at)} onChange={e=>set('return_depart_at',fromInput(e.target.value))}/></label><label className="field-grow">Lands<input className="input" type="datetime-local" value={toInput(values.return_arrive_at)} onChange={e=>set('return_arrive_at',fromInput(e.target.value))}/></label></div>
      <small className="muted">Times are in your current timezone ({Intl.DateTimeFormat().resolvedOptions().timeZone}).</small>
    </div>}
    {findError&&<p role="alert" className="form-error">{findError}</p>}
    {results&&entry!=='manual'&&<div className="flight-results">{legPicker('outbound')}{legPicker('return')}
      {demo&&<p className="chip status-amber flight-demo-note">Sample results: real flight lookup isn’t connected yet.</p>}{!verified&&<p className="muted flight-leg-note">Live flight data isn’t set up, so times weren’t confirmed. Your flight numbers will still be saved.</p>}
      <p className="muted flight-leg-note">Not right? <button type="button" className="link-button" onClick={()=>{setEntry('manual');setResults(null)}}>Type it in yourself</button></p></div>}
    {!values.booked&&<details className="flight-date-matrix"><summary>Haven’t booked yet? Compare flexible dates</summary>
      <a className="travel-search-link" href={FlightSearchProvider.buildFlightSearch(values.origin,destination,startDate||'',endDate||'')} target="_blank" rel="noreferrer"><ExternalLink size={15}/>Search Google Flights</a>
      {matrix.length>0&&<div className="flight-matrix">{matrix.map(dates=><a key={`${dates.depart}-${dates.returns}`} href={FlightSearchProvider.buildFlightSearch(values.origin,destination,dates.depart,dates.returns)} target="_blank" rel="noreferrer">{new Date(`${dates.depart}T12:00:00`).toLocaleDateString('en-US',{month:'short',day:'numeric'})} → {new Date(`${dates.returns}T12:00:00`).toLocaleDateString('en-US',{month:'short',day:'numeric'})}</a>)}</div>}
    </details>}
  </div>;

  // Booked flyers should confirm a flight before saving; everyone else can save as-is.
  const flightReady=values.mode!=='flight'||!values.booked||entry==='manual'||!editingFlights||Boolean(values.travel_number||values.return_travel_number);

  return <section className="card crew-travel tone-aqua">
    <div className="row"><div><div className="eyebrow"><span className="eyebrow-icon" aria-hidden="true">✈️</span>Getting there</div><h2 style={{margin:'6px 0'}}>Travel plans</h2><p className="muted" style={{margin:0}}>{booked} of {members.length} crew booked travel</p></div><Plane color="#13615f"/></div>
    <div className="travel-status-list">{members.map(member=>{const plan=travel.find(item=>item.user_id===member.user_id),name=member.users?.first_name||'Traveler',flights=live[member.user_id]||[];return <div className="travel-status-row" key={member.user_id}><span className="avatar">{name[0]}</span><div><b>{name}{member.user_id===currentUserId?' · You':''}</b><small className="muted">{plan?`${plan.mode?.replace('_',' / ')} · ${plan.booked?'Booked':'Planning'}${flights.some(f=>f.state==='live')?'':summary(plan)}`:'Travel not added yet'}</small>{flights.map(f=><FlightStatus key={f.leg} flight={f}/>)}</div>{plan?.booked&&<Check size={17} className="travel-booked-icon"/>}</div>})}</div>
    {liveNote&&<p className="muted flight-live-note">{liveNote}</p>}
    <button className="btn secondary" type="button" onClick={()=>setOpen(!open)}>{open?<><X size={15}/>Close</>:mine?'Edit your travel':'Add your travel'}</button>
    {open&&<form className="travel-form card" onSubmit={save}>
      <div className="segmented travel-mode-select">{[['flight','Flight'],['train_bus','Train / bus'],['driving','Driving'],['already_there','Already there']].map(([value,label])=><button type="button" key={value} className={values.mode===value?'active':''} onClick={()=>set('mode',value)}>{label}</button>)}</div>
      {values.mode==='flight'&&(editingFlights?flightFinder:flightSummary)}
      {(values.mode==='train_bus'||values.mode==='driving')&&<><label className="label">Where are you starting from?</label><input className="input" value={values.origin} onChange={e=>set('origin',e.target.value)} placeholder="Your city"/><div className="row"><label className="field-grow">Leave<input className="input" type="datetime-local" value={toInput(values.depart_at)} onChange={e=>set('depart_at',fromInput(e.target.value))}/></label><label className="field-grow">Arrive<input className="input" type="datetime-local" value={toInput(values.arrive_at)} onChange={e=>set('arrive_at',fromInput(e.target.value))}/></label></div></>}
      {values.mode==='train_bus'&&<div className="row"><Train size={17}/><span className="muted">Add the operator and times when you book.</span></div>}
      {values.mode==='driving'&&<div className="row"><Car size={17}/><span className="muted">Add your expected arrival after you plan the drive.</span></div>}
      {values.mode!=='already_there'&&<label className="check-line"><input type="checkbox" checked={values.booked} onChange={e=>set('booked',e.target.checked)}/>I’ve booked this travel</label>}
      {error&&<p role="alert" className="form-error">{error}</p>}
      <button className="btn full" disabled={busy||!flightReady}>{busy?'Saving…':values.mode==='flight'&&editingFlights&&entry!=='manual'&&!flightReady?'Find your flight above first':'Save travel details'}</button>
    </form>}
    {saved&&<p className="status-green">Saved.</p>}
    {!open&&<div className="travel-search-row"><MapPin size={14}/><span>Add your flight once and Roam tracks it live for the whole crew.</span></div>}
  </section>;
}
