'use client';

import {useMemo,useState} from 'react';
import {Check,ChevronDown,ExternalLink,Plane,Train,Car,Sparkles,PenLine,X} from 'lucide-react';

type Member={user_id:string;users:{first_name:string;last_name:string}|null};
type Travel={user_id:string;mode:string|null;origin:string|null;carrier:string|null;travel_number:string|null;depart_at:string|null;arrive_at:string|null;return_carrier?:string|null;return_travel_number?:string|null;return_depart_at:string|null;return_arrive_at:string|null;booked:boolean;flight_entry?:string|null;users?:{first_name:string;last_name?:string}|null};
type Leg='outbound'|'return';
type Entry='ai'|'manual';
type Segment={airline:string;flightNumber:string;from:string;to:string;departLocal:string;arriveLocal:string;durationMin:number};
type Option={id:string;airline:string;airlineLogo:string|null;flightNumbers:string[];from:string;to:string;departLocal:string;arriveLocal:string;durationMin:number;stops:number;layovers:{airport:string;durationMin:number;overnight:boolean}[];price:number|null;best:boolean;match?:boolean;segments:Segment[]};
type Query={from:string;to:string;date:string;nonstop?:boolean;maxPrice?:number|null;earliestHour?:number|null;latestHour?:number|null;airlines?:string[]};
type LegResult={query:Query;options:Option[];googleFlightsUrl:string;priceLevel:string|null;typicalRange:[number,number]|null};
const FlightSearchProvider={buildFlightSearch(origin:string,destination:string,start:string,end:string){const query=`Flights from ${origin||'my city'} to ${destination||'destination'}${start?` on ${start}`:''}${end?` through ${end}`:''}`;return `https://www.google.com/travel/flights?q=${encodeURIComponent(query)}`}};
const plusDays=(date:string,offset:number)=>{const value=new Date(`${date}T12:00:00`);value.setDate(value.getDate()+offset);return value.toISOString().slice(0,10)};
const clock=(value?:string|null,timeZone?:string|null)=>{if(!value)return '';try{return new Date(value).toLocaleString('en-US',{month:'short',day:'numeric',hour:'numeric',minute:'2-digit',timeZoneName:'short',...(timeZone?{timeZone}:{})})}catch{return new Date(value).toLocaleString()}};
// ISO instant ↔ <input type="datetime-local"> value in the viewer's timezone.
const toInput=(value?:string|null)=>{if(!value)return '';const d=new Date(value);return Number.isFinite(d.getTime())?new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,16):''};
const fromInput=(value:string)=>value?new Date(value).toISOString():'';
const legLabel={outbound:'Flight there',return:'Flight home'} as const;

// Google gives airport-local times ("2026-12-11 07:40"). Outbound departs from home and the return
// lands at home, so those ends are read in the traveler's own timezone and the other end is derived
// from the flight's total duration.
const parseLocal=(value:string)=>new Date(value.replace(' ','T'));
function instants(option:Option,leg:Leg){
  const ms=option.durationMin*60000;
  if(leg==='outbound'){const d=parseLocal(option.departLocal);return {departs:d.toISOString(),arrives:new Date(d.getTime()+ms).toISOString()}}
  const a=parseLocal(option.arriveLocal);return {departs:new Date(a.getTime()-ms).toISOString(),arrives:a.toISOString()};
}
const hm=(local:string)=>{const [h,m]=local.slice(11,16).split(':').map(Number);return `${h%12||12}:${String(m).padStart(2,'0')} ${h<12?'AM':'PM'}`};
const dur=(min:number)=>`${Math.floor(min/60)}h${min%60?` ${min%60}m`:''}`;
const dayShift=(a:string,b:string)=>Math.round((Date.parse(b.slice(0,10))-Date.parse(a.slice(0,10)))/86400000);
const niceDate=(date:string)=>new Date(`${date}T12:00:00`).toLocaleDateString('en-US',{weekday:'short',month:'short',day:'numeric'});
const PRICE_LEVEL:Record<string,[string,string]>={low:['Prices are low','status-green'],typical:['Prices are typical','status-gray'],high:['Prices are high','status-amber']};

function AirlineLogo({src}:{src:string|null}){
  if(!src)return <span className="flight-option-logo placeholder"><Plane size={14}/></span>;
  // Tiny airline logos served by Google; next/image would need remote-host config for little gain.
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt="" width={28} height={28} className="flight-option-logo"/>;
}

function OptionCard({option,selected,onSelect}:{option:Option;selected:boolean;onSelect:()=>void}){
  const [open,setOpen]=useState(false),shift=dayShift(option.departLocal,option.arriveLocal);
  return <div className={`flight-option ${selected?'selected':''} ${option.match?'match':''}`}>
    <button type="button" className="flight-option-main" onClick={onSelect} aria-pressed={selected}>
      <AirlineLogo src={option.airlineLogo}/>
      <span className="flight-option-times"><b>{hm(option.departLocal)} → {hm(option.arriveLocal)}{shift>0&&<sup>+{shift}</sup>}</b><small>{option.airline} · {dur(option.durationMin)} · {option.stops===0?'Nonstop':`${option.stops} stop${option.stops>1?'s':''}${option.layovers[0]?` · ${option.layovers.map(l=>l.airport).join(', ')}`:''}`}</small></span>
      <span className="flight-option-price">{option.price!==null?<b>${option.price}</b>:<b>—</b>}{option.match?<small className="flight-option-tag match">Your flight</small>:option.best?<small className="flight-option-tag">Top pick</small>:null}</span>
      {selected&&<Check size={16} className="flight-option-check"/>}
    </button>
    <button type="button" className="flight-option-more" aria-expanded={open} onClick={()=>setOpen(!open)}>{open?'Hide details':'Details'}<ChevronDown size={13}/></button>
    {open&&<ol className="flight-option-segments">{option.segments.map((seg,i)=><li key={i}><b>{seg.flightNumber||seg.airline}</b> · {seg.from} {hm(seg.departLocal)} → {seg.to} {hm(seg.arriveLocal)} · {dur(seg.durationMin)}{option.layovers[i]&&<small className="muted"> · {dur(option.layovers[i].durationMin)} layover in {option.layovers[i].airport}{option.layovers[i].overnight?' (overnight)':''}</small>}</li>)}</ol>}
  </div>;
}

export default function CrewTravel({tripId,members,travel,currentUserId,destination,startDate,endDate,originDefault=''}:{tripId:string;members:Member[];travel:Travel[];currentUserId:string;destination:string;startDate:string|null;endDate:string|null;originDefault?:string}){
  const mine=travel.find(item=>item.user_id===currentUserId);
  const [open,setOpen]=useState(false),[error,setError]=useState(''),[saved,setSaved]=useState(false),[busy,setBusy]=useState(false);
  const [values,setValues]=useState({mode:mine?.mode||'flight',origin:mine?.origin||originDefault,carrier:mine?.carrier||'',travel_number:mine?.travel_number||'',depart_at:mine?.depart_at||'',arrive_at:mine?.arrive_at||'',return_carrier:mine?.return_carrier||'',return_travel_number:mine?.return_travel_number||'',return_depart_at:mine?.return_depart_at||'',return_arrive_at:mine?.return_arrive_at||'',booked:mine?.booked||false});
  const set=(key:keyof typeof values,value:string|boolean)=>setValues(current=>({...current,[key]:value}));
  const hasSavedFlight=Boolean(mine?.mode==='flight'&&(mine.travel_number||mine.return_travel_number));
  const [entry,setEntry]=useState<Entry>(mine?.flight_entry==='manual'?'manual':'ai'),[editingFlights,setEditingFlights]=useState(!hasSavedFlight);

  // AI flight finder state
  const [text,setText]=useState(''),[results,setResults]=useState<Record<Leg,LegResult|null>|null>(null),[finding,setFinding]=useState<''|'all'|Leg>(''),[findError,setFindError]=useState(''),[demo,setDemo]=useState(false),[flightNumbers,setFlightNumbers]=useState<string[]>([]);
  const [picked,setPicked]=useState<Record<Leg,Option|null>>({outbound:null,return:null}),[showAll,setShowAll]=useState<Record<Leg,boolean>>({outbound:false,return:false});

  const matrix=useMemo(()=>{if(!startDate||!endDate)return[];return [-2,-1,0,1,2].flatMap(departOffset=>[-2,-1,0,1,2].map(returnOffset=>({depart:plusDays(startDate,departOffset),returns:plusDays(endDate,returnOffset)})))},[startDate,endDate]);

  function choose(leg:Leg,option:Option|null){
    setPicked(current=>({...current,[leg]:option}));
    const times=option?instants(option,leg):{departs:'',arrives:''},number=option?option.flightNumbers.join(' / ').slice(0,30):'';
    if(leg==='outbound')setValues(current=>({...current,carrier:option?.airline||'',travel_number:number,depart_at:times.departs,arrive_at:times.arrives,origin:option?.from||current.origin}));
    else setValues(current=>({...current,return_carrier:option?.airline||'',return_travel_number:number,return_depart_at:times.departs,return_arrive_at:times.arrives}));
    // Matching a flight number from a pasted confirmation means it's already booked.
    if(option?.match)setValues(current=>({...current,booked:true}));
  }

  async function post(body:Record<string,unknown>){
    const response=await fetch('/api/flight-assist',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({trip_id:tripId,...body})}),data=await response.json();
    if(!response.ok)throw new Error(data.error||'Could not search flights.');
    return data;
  }
  async function find(){
    setFinding('all');setFindError('');setResults(null);setPicked({outbound:null,return:null});setShowAll({outbound:false,return:false});
    try{
      const data=await post({text,home:values.origin});
      setResults(data.legs);setDemo(Boolean(data.demo));setFlightNumbers(data.flightNumbers||[]);
      // A pasted confirmation that matches exactly one flight per leg gets picked automatically.
      for(const leg of ['outbound','return'] as Leg[]){const match=(data.legs[leg]?.options||[]).filter((o:Option)=>o.match);if(match.length===1)choose(leg,match[0])}
    }catch(e){setFindError(e instanceof Error?e.message:'Could not search flights.')}
    finally{setFinding('')}
  }
  async function changeDate(leg:Leg,date:string){
    const current=results?.[leg];if(!current||!date)return;
    setFinding(leg);setFindError('');
    try{const data=await post({leg,query:{...current.query,date},flight_numbers:flightNumbers});setResults(r=>r?{...r,[leg]:data.result}:r);if(picked[leg])choose(leg,null)}
    catch(e){setFindError(e instanceof Error?e.message:'Could not search flights.')}
    finally{setFinding('')}
  }

  async function save(event:React.FormEvent<HTMLFormElement>){
    event.preventDefault();setBusy(true);setError('');setSaved(false);
    try{
      const r=await fetch('/api/planning',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({trip_id:tripId,action:'travel_save',...values,flight_entry:values.mode==='flight'?entry:null})}),data=await r.json();
      if(!r.ok)throw new Error(data.error||'Could not save your travel details.');
      setSaved(true);setOpen(false);location.reload();
    }catch(e){setError(e instanceof Error?e.message:'Could not save your travel details.')}finally{setBusy(false)}
  }

  const booked=travel.filter(item=>item.booked).length;
  const summary=(plan:Travel)=>{
    if(plan.mode==='flight'&&(plan.travel_number||plan.return_travel_number)){const parts=[plan.travel_number&&`${plan.travel_number}${plan.arrive_at?` lands ${clock(plan.arrive_at)}`:''}`,plan.return_travel_number&&`home on ${plan.return_travel_number}`].filter(Boolean);return ` · ${parts.join(' · ')}`}
    return plan.arrive_at||plan.depart_at?` · ${plan.arrive_at?'arrives':'leaves'} ${clock(plan.arrive_at||plan.depart_at)}`:'';
  };

  const legResults=(leg:Leg)=>{
    const result=results?.[leg];if(!result)return null;
    const level=result.priceLevel?PRICE_LEVEL[result.priceLevel]:null,options=showAll[leg]?result.options:result.options.slice(0,5);
    return <div className="flight-leg" aria-busy={finding===leg}>
      <div className="flight-leg-head">
        <div className="eyebrow"><span className="eyebrow-icon" aria-hidden="true">{leg==='outbound'?'🛫':'🛬'}</span>{legLabel[leg]} · {result.query.from.split(',')[0]} → {result.query.to.split(',')[0]}</div>
        <label className="flight-leg-date"><span className="visually-hidden">{legLabel[leg]} date</span><input type="date" className="input" value={result.query.date} disabled={Boolean(finding)} onChange={e=>void changeDate(leg,e.target.value)}/></label>
      </div>
      <div className="flight-leg-meta">{level&&<span className={`chip ${level[1]}`}>{level[0]}{result.typicalRange?` · usually $${result.typicalRange[0]}–$${result.typicalRange[1]}`:''}</span>}{result.query.nonstop&&<span className="chip status-gray">Nonstop</span>}{result.query.maxPrice&&<span className="chip status-gray">Under ${result.query.maxPrice}</span>}</div>
      {finding===leg?<p className="muted flight-leg-note">Searching {niceDate(result.query.date)}…</p>:result.options.length?<div className="flight-options">{options.map(o=><OptionCard key={o.id} option={o} selected={picked[leg]?.id===o.id} onSelect={()=>choose(leg,picked[leg]?.id===o.id?null:o)}/>)}</div>:<p className="muted flight-leg-note">No flights found for {niceDate(result.query.date)}. Try another date or loosen your filters.</p>}
      <div className="flight-leg-links">{result.options.length>5&&<button type="button" className="link-button" onClick={()=>setShowAll(c=>({...c,[leg]:!c[leg]}))}>{showAll[leg]?'Show fewer':`Show all ${result.options.length}`}</button>}<a className="travel-search-link" href={result.googleFlightsUrl} target="_blank" rel="noreferrer"><ExternalLink size={14}/>See all on Google Flights</a></div>
    </div>;
  };

  const flightSummary=<div className="flight-summary">{(['outbound','return'] as Leg[]).map(leg=>{const number=leg==='outbound'?values.travel_number:values.return_travel_number,departs=leg==='outbound'?values.depart_at:values.return_depart_at,arrives=leg==='outbound'?values.arrive_at:values.return_arrive_at;return <div className="flight-summary-row" key={leg}><Plane size={15}/><div><small className="muted">{legLabel[leg]}</small><b>{number||'Not added'}</b>{number&&departs&&<small className="muted">{clock(departs)}{arrives?` → ${clock(arrives)}`:''}</small>}</div></div>})}<button type="button" className="btn secondary" onClick={()=>setEditingFlights(true)}>Change flights</button></div>;

  const flightFinder=<div className="flight-finder">
    <div className="segmented flight-entry-select" role="tablist">
      {([['ai','Find with AI',Sparkles],['manual','Type it in',PenLine]] as const).map(([value,label,Icon])=><button type="button" role="tab" aria-selected={entry===value} key={value} className={entry===value?'active':''} onClick={()=>{setEntry(value);setFindError('')}}><Icon size={14}/>{label}{value==='ai'&&<span className="flight-recommended">Recommended</span>}</button>)}
    </div>
    {entry==='ai'&&<div className="flight-ai">
      <label className="label" htmlFor="flight-ai-text">What are you looking for? Or paste your booking confirmation.</label>
      <textarea id="flight-ai-text" className="input flight-ai-text" rows={3} value={text} onChange={e=>setText(e.target.value)} placeholder={`e.g. "Nonstop from ${values.origin||'Boston'}, Friday evening, back Sunday night, under $300"`}/>
      <div className="row flight-ai-home"><label className="field-grow">Home airport or city<input className="input" value={values.origin} onChange={e=>set('origin',e.target.value)} placeholder="BOS"/></label></div>
      <button type="button" className="btn full" disabled={Boolean(finding)||text.trim().length<3} onClick={()=>void find()}><Sparkles size={16}/>{finding==='all'?'Searching flights…':'Find flights'}</button>
    </div>}
    {entry==='manual'&&<div className="flight-manual">
      <label className="label">Where are you flying from?</label><input className="input" value={values.origin} onChange={e=>set('origin',e.target.value)} placeholder="BOS or your city"/>
      <div className="eyebrow flight-manual-heading"><span className="eyebrow-icon" aria-hidden="true">🛫</span>Flight there</div>
      <div className="row"><label className="field-grow">Airline<input className="input" value={values.carrier} onChange={e=>set('carrier',e.target.value)} placeholder="Delta"/></label><label className="field-grow">Flight number<input className="input" value={values.travel_number} onChange={e=>set('travel_number',e.target.value)} placeholder="DL 123"/></label></div>
      <div className="row"><label className="field-grow">Departs<input className="input" type="datetime-local" value={toInput(values.depart_at)} onChange={e=>set('depart_at',fromInput(e.target.value))}/></label><label className="field-grow">Lands<input className="input" type="datetime-local" value={toInput(values.arrive_at)} onChange={e=>set('arrive_at',fromInput(e.target.value))}/></label></div>
      <div className="eyebrow flight-manual-heading"><span className="eyebrow-icon" aria-hidden="true">🛬</span>Flight home</div>
      <div className="row"><label className="field-grow">Airline<input className="input" value={values.return_carrier} onChange={e=>set('return_carrier',e.target.value)} placeholder="Delta"/></label><label className="field-grow">Flight number<input className="input" value={values.return_travel_number} onChange={e=>set('return_travel_number',e.target.value)} placeholder="DL 456"/></label></div>
      <div className="row"><label className="field-grow">Departs<input className="input" type="datetime-local" value={toInput(values.return_depart_at)} onChange={e=>set('return_depart_at',fromInput(e.target.value))}/></label><label className="field-grow">Lands<input className="input" type="datetime-local" value={toInput(values.return_arrive_at)} onChange={e=>set('return_arrive_at',fromInput(e.target.value))}/></label></div>
      <small className="muted">Times are in your current timezone ({Intl.DateTimeFormat().resolvedOptions().timeZone}).</small>
    </div>}
    {findError&&<p role="alert" className="form-error">{findError}</p>}
    {results&&entry==='ai'&&<div className="flight-results">
      {demo&&<p className="chip status-amber flight-demo-note">Sample flights: add SERPAPI_API_KEY to see real Google Flights results.</p>}
      {legResults('outbound')}{legResults('return')}
      {(picked.outbound||picked.return)&&<p className="muted flight-leg-note">Picked flights are saved to your plan. Book them on Google Flights, then tick “I’ve booked this travel”.</p>}
    </div>}
    {entry==='manual'&&!values.booked&&<details className="flight-date-matrix"><summary>Haven’t booked yet? Compare flexible dates</summary>
      <a className="travel-search-link" href={FlightSearchProvider.buildFlightSearch(values.origin,destination,startDate||'',endDate||'')} target="_blank" rel="noreferrer"><ExternalLink size={15}/>Search Google Flights</a>
      {matrix.length>0&&<div className="flight-matrix">{matrix.map(dates=><a key={`${dates.depart}-${dates.returns}`} href={FlightSearchProvider.buildFlightSearch(values.origin,destination,dates.depart,dates.returns)} target="_blank" rel="noreferrer">{new Date(`${dates.depart}T12:00:00`).toLocaleDateString('en-US',{month:'short',day:'numeric'})} → {new Date(`${dates.returns}T12:00:00`).toLocaleDateString('en-US',{month:'short',day:'numeric'})}</a>)}</div>}
    </details>}
  </div>;

  return <section className="card crew-travel tone-aqua">
    <div className="row"><div><div className="eyebrow"><span className="eyebrow-icon" aria-hidden="true">✈️</span>Getting there</div><h2 style={{margin:'6px 0'}}>Travel plans</h2><p className="muted" style={{margin:0}}>{booked} of {members.length} crew booked travel</p></div><Plane color="#13615f"/></div>
    <div className="travel-status-list">{members.map(member=>{const plan=travel.find(item=>item.user_id===member.user_id),name=member.users?.first_name||'Traveler';return <div className="travel-status-row" key={member.user_id}><span className="avatar">{name[0]}</span><div><b>{name}{member.user_id===currentUserId?' · You':''}</b><small className="muted">{plan?`${plan.mode?.replace('_',' / ')} · ${plan.booked?'Booked':'Planning'}${summary(plan)}`:'Travel not added yet'}</small></div>{plan?.booked&&<Check size={17} className="travel-booked-icon"/>}</div>})}</div>
    <button className="btn secondary" type="button" onClick={()=>setOpen(!open)}>{open?<><X size={15}/>Close</>:mine?'Edit your travel':'Add your travel'}</button>
    {open&&<form className="travel-form card" onSubmit={save}>
      <div className="segmented travel-mode-select">{[['flight','Flight'],['train_bus','Train / bus'],['driving','Driving'],['already_there','Already there']].map(([value,label])=><button type="button" key={value} className={values.mode===value?'active':''} onClick={()=>set('mode',value)}>{label}</button>)}</div>
      {values.mode==='flight'&&(editingFlights?flightFinder:flightSummary)}
      {(values.mode==='train_bus'||values.mode==='driving')&&<><label className="label">Where are you starting from?</label><input className="input" value={values.origin} onChange={e=>set('origin',e.target.value)} placeholder="Your city"/><div className="row"><label className="field-grow">Leave<input className="input" type="datetime-local" value={toInput(values.depart_at)} onChange={e=>set('depart_at',fromInput(e.target.value))}/></label><label className="field-grow">Arrive<input className="input" type="datetime-local" value={toInput(values.arrive_at)} onChange={e=>set('arrive_at',fromInput(e.target.value))}/></label></div></>}
      {values.mode==='train_bus'&&<div className="row"><Train size={17}/><span className="muted">Add the operator and times when you book.</span></div>}
      {values.mode==='driving'&&<div className="row"><Car size={17}/><span className="muted">Add your expected arrival after you plan the drive.</span></div>}
      {values.mode!=='already_there'&&<label className="check-line"><input type="checkbox" checked={values.booked} onChange={e=>set('booked',e.target.checked)}/>I’ve booked this travel</label>}
      {error&&<p role="alert" className="form-error">{error}</p>}
      <button className="btn full" disabled={busy}>{busy?'Saving…':'Save travel details'}</button>
    </form>}
    {saved&&<p className="status-green">Saved.</p>}
  </section>;
}
