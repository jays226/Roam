'use client';

import {useMemo,useState} from 'react';
import {ExternalLink,Plane} from 'lucide-react';

const shift=(date:string,days:number)=>{const value=new Date(`${date}T12:00:00Z`);value.setUTCDate(value.getUTCDate()+days);return value.toISOString().slice(0,10)};
const short=(date:string)=>new Date(`${date}T12:00:00Z`).toLocaleDateString('en-US',{month:'short',day:'numeric',timeZone:'UTC'});
// Days shifted either side of the trip dates (must match GRID_RANGE in app/api/flight-prices/route.ts).
const RANGE=1;
type Fare={departure:string;return:string;price:number;currency:string;isLowest:boolean;previousPrice:number|null};

export default function FareDateMatrix({tripId,origin:initialOrigin,destination,startDate,endDate,onChoose,busy}:{tripId:string;origin:string;destination:string;startDate:string;endDate:string;onChoose:(start:string,end:string)=>void;busy:boolean}){
  const [origin,setOrigin]=useState(initialOrigin),[selected,setSelected]=useState({start:startDate,end:endDate}),[fares,setFares]=useState<Fare[]>([]),[checking,setChecking]=useState(false),[error,setError]=useState(''),[checkedAt,setCheckedAt]=useState(''),[demo,setDemo]=useState(false);
  const departures=useMemo(()=>Array.from({length:RANGE*2+1},(_,index)=>shift(startDate,index-RANGE)),[startDate]);
  const returns=useMemo(()=>Array.from({length:RANGE*2+1},(_,index)=>shift(endDate,index-RANGE)),[endDate]);
  const fareMap=useMemo(()=>new Map(fares.map(fare=>[`${fare.departure}|${fare.return}`,fare])),[fares]);
  const lowest=fares.length?Math.min(...fares.map(fare=>fare.price)):null;
  const searchUrl=`https://www.google.com/travel/flights?q=${encodeURIComponent(`Flights from ${origin||'your city'} to ${destination} on ${selected.start} through ${selected.end}`)}`;
  const money=(amount:number)=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',maximumFractionDigits:0}).format(amount);
  async function refreshFares(){setChecking(true);setError('');try{const response=await fetch('/api/flight-prices',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({trip_id:tripId,origin,destination,start_date:startDate,end_date:endDate})}),data=await response.json();if(!response.ok)throw new Error(data.error||'Could not check fares.');setFares(data.fares||[]);setCheckedAt(data.checkedAt||'');setDemo(Boolean(data.demo));if(data.error)setError(data.error)}catch(e){setError(e instanceof Error?e.message:'Could not check fares right now.')}finally{setChecking(false)}}
  return <section className="fare-matrix-card card" aria-label="Flexible date comparison">
    <div className="eyebrow"><span className="eyebrow-icon" aria-hidden="true">📅</span>Compare flight dates</div><h2>Could shifting a day save the crew money?</h2>
    <p className="muted">Compare round-trip fares for your dates and a day either side, then pick what fits the crew.</p>
    <label className="label" htmlFor={`fare-origin-${tripId}`}>Flying from</label><input id={`fare-origin-${tripId}`} className="input fare-origin" value={origin} onChange={event=>setOrigin(event.target.value)} placeholder="Airport or city (for example, JFK)"/>
    <button className="btn secondary fare-refresh" type="button" disabled={checking||!origin.trim()} onClick={()=>void refreshFares()}><Plane size={16}/>{checking?'Checking current fares…':'Refresh live prices'}</button>
    {error&&<p className="form-error" role="alert">{error}</p>}
    {demo&&<p className="chip status-amber flight-demo-note">Sample prices: add SERPAPI_API_KEY to see real Google Flights fares.</p>}
    <div className="fare-matrix-scroll"><table className="fare-matrix"><caption>Round-trip price per traveler · return date across the top</caption><thead><tr><th scope="col">Depart ↓<br/><span>Return →</span></th>{returns.map(date=><th scope="col" key={date}>{short(date)}</th>)}</tr></thead><tbody>{departures.map(depart=><tr key={depart}><th scope="row">{short(depart)}</th>{returns.map(returnsOn=>{const fare=fareMap.get(`${depart}|${returnsOn}`),valid=returnsOn>depart,active=selected.start===depart&&selected.end===returnsOn,isLowest=Boolean(fare&&lowest===fare.price),delta=fare?.previousPrice===null||fare?.previousPrice===undefined?null:fare.previousPrice-fare.price;return <td key={returnsOn}><button type="button" disabled={!valid} aria-label={`Select departure ${short(depart)}, return ${short(returnsOn)}${fare?`, ${money(fare.price)} per traveler`:''}`} aria-pressed={active} className={`fare-date-cell ${active?'selected':''} ${isLowest?'lowest':''}`} onClick={()=>setSelected({start:depart,end:returnsOn})}>{fare?<><span>{money(fare.price)}</span>{isLowest&&<small>LOWEST</small>}{delta!==null&&delta!==0&&<small className={delta>0?'fare-drop':'fare-rise'}>{delta>0?'↓':'↑'} {money(Math.abs(delta))}</small>}</>:fares.length?'—':valid?'Check':'—'}</button></td>})}</tr>)}</tbody></table></div>
    {checkedAt&&<p className="fare-matrix-note">Checked {new Date(checkedAt).toLocaleString('en-US',{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'})}. Prices can change before booking; these are for 1 adult in economy.</p>}
    <div className="fare-selection row"><div><b>{short(selected.start)} – {short(selected.end)}</b><small className="muted">{Math.max(1,Math.round((Date.parse(`${selected.end}T12:00:00Z`)-Date.parse(`${selected.start}T12:00:00Z`))/86400000))} nights{fareMap.has(`${selected.start}|${selected.end}`)?` · ${money(fareMap.get(`${selected.start}|${selected.end}`)!.price)} per traveler`:''}</small></div><a className="btn secondary" href={searchUrl} target="_blank" rel="noreferrer"><ExternalLink size={14}/>Open Google Flights</a></div>
    <button className="btn full" type="button" disabled={busy||!origin.trim()} onClick={()=>onChoose(selected.start,selected.end)}>{busy?'Saving dates…':'Use these dates'}</button>
  </section>;
}
