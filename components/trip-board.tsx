'use client';

import {useEffect,useMemo,useState} from 'react';
import {DndContext,KeyboardSensor,PointerSensor,TouchSensor,closestCenter,useDraggable,useDroppable,useSensor,useSensors,type DragEndEvent} from '@dnd-kit/core';
import {CalendarDays,Car,ChevronDown,Clock,GripVertical,Hotel,Lock,MapPin,MoveRight,Music2,Plane,Users,Utensils,X} from 'lucide-react';
import Link from 'next/link';
import DestinationPhoto from '@/components/destination-photo';

type Block={id:string;title:string;place:string|null;day:string|null;time_label:string|null;note:string|null;url:string|null;cost:number|null;cost_type:string;capacity:number|null;booking_status:string;type?:string;day_index?:number|null;position?:number;span_nights?:number|null;activity_signups:{user_id:string}[]};
type Day={day:string;city:string};
type Travel={user_id:string;mode:string|null;arrive_at:string|null;depart_at:string|null;booked:boolean;origin?:string|null;carrier?:string|null;travel_number?:string|null;return_carrier?:string|null;return_travel_number?:string|null;return_depart_at?:string|null;return_arrive_at?:string|null;users:{first_name:string;last_name?:string}|null};
// Flights come from each traveler's Crew travel details. They are pinned to the board, not stored as blocks.
type FlightBlock={id:string;leg:'outbound'|'return';number:string|null;carrier:string|null;origin:string|null;day:string;departs:string|null;arrives:string|null;people:string[]};
const localDay=(iso:string)=>{const d=new Date(iso);return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`};
const timeOf=(iso:string|null)=>iso?new Date(iso).toLocaleTimeString('en-US',{hour:'numeric',minute:'2-digit',timeZoneName:'short'}):null;
const shiftDay=(day:string,n:number)=>{const d=new Date(`${day}T12:00:00`);d.setDate(d.getDate()+n);return localDay(d.toISOString())};

function buildFlights(travel:Travel[],days:Day[]):FlightBlock[]{
  if(!days.length)return [];
  const first=days[0].day,last=days[days.length-1].day,groups=new Map<string,FlightBlock>();
  const add=(person:Travel,leg:'outbound'|'return',number:string|null|undefined,carrier:string|null|undefined,departs:string|null|undefined,arrives:string|null|undefined)=>{
    if(!number&&!departs&&!arrives)return;
    // Outbound sits on the day it lands; the flight home on the day it leaves. Flights a day or two
    // outside the trip dates are pinned to the first/last day; anything further away is skipped.
    const anchor=leg==='outbound'?(arrives||departs)!:(departs||arrives)!;let day=localDay(anchor);
    if(day<first){if(day<shiftDay(first,-2))return;day=first}
    if(day>last){if(day>shiftDay(last,2))return;day=last}
    const clean=number?.toUpperCase().replace(/\s+/g,' ').trim()||null,key=`${leg}|${clean||person.user_id}|${departs||arrives}`;
    const name=person.users?.first_name||'Crew',existing=groups.get(key);
    if(existing){existing.people.push(name);return}
    groups.set(key,{id:`flight-${key}`,leg,number:clean,carrier:carrier||null,origin:leg==='outbound'?person.origin||null:null,day,departs:departs||null,arrives:arrives||null,people:[name]});
  };
  for(const person of travel){
    if(person.mode!=='flight')continue;
    add(person,'outbound',person.travel_number,person.carrier,person.depart_at,person.arrive_at);
    add(person,'return',person.return_travel_number,person.return_carrier||person.carrier,person.return_depart_at,person.return_arrive_at);
  }
  return [...groups.values()].sort((a,b)=>Date.parse(a.departs||a.arrives||'')-Date.parse(b.departs||b.arrives||''));
}
const kinds=[['all','All'],['travel','Travel'],['stay','Stays'],['food','Food'],['activity','Activities'],['nightlife','Nightlife']];
const icons:Record<string,typeof MapPin>={travel:MoveRight,stay:Hotel,food:Utensils,activity:MapPin,nightlife:Music2,event:Music2,transport:Car,free_time:Clock};
const colors:Record<string,string>={travel:'block-travel',stay:'block-stay',food:'block-food',activity:'block-activity',nightlife:'block-nightlife',event:'block-nightlife',transport:'block-transport',free_time:'block-free'};

export default function TripBoard({crewHref,items,days,travel=[],planner,userId,onMove,onCityChange,onSaveCities,onSignup,onBooking,onDelete}:{crewHref?:string;items:Block[];days:Day[];travel?:Travel[];planner:boolean;userId:string;onMove:(id:string,day:string,position?:number)=>Promise<boolean>;onCityChange:(day:string,city:string)=>void;onSaveCities:()=>void;onSignup:(id:string)=>void;onBooking:(id:string,booked:boolean)=>void;onDelete?:(id:string)=>void}){
  const [filter,setFilter]=useState('all'),[activeDay,setActiveDay]=useState('all'),[localItems,setLocalItems]=useState(items),[moving,setMoving]=useState('');
  useEffect(()=>setLocalItems(items),[items]);
  useEffect(()=>{if(activeDay!=='all'&&!days.some(d=>d.day===activeDay))setActiveDay('all')},[days,activeDay]);
  const sensors=useSensors(useSensor(PointerSensor,{activationConstraint:{distance:6}}),useSensor(TouchSensor,{activationConstraint:{delay:180,tolerance:8}}),useSensor(KeyboardSensor));
  const flights=useMemo(()=>buildFlights(travel,days),[travel,days]);
  const showFlights=filter==='all'||filter==='travel';
  const filtered=useMemo(()=>localItems.filter(item=>filter==='all'||(item.type||'activity')===filter||filter==='activity'&&['event','free_time'].includes(item.type||'')),[localItems,filter]);
  async function move(id:string,day:string,position?:number){const before=localItems;setMoving(id);setLocalItems(current=>{const movingItem=current.find(item=>item.id===id);if(!movingItem)return current;const destination=current.filter(item=>item.id!==id&&item.day===day).sort((a,b)=>(a.position??0)-(b.position??0)),insertAt=Math.max(0,Math.min(position??destination.length,destination.length));destination.splice(insertAt,0,{...movingItem,day});const remaining=current.filter(item=>item.id!==id&&item.day!==day);return [...remaining,...destination.map((item,index)=>({...item,position:index}))]});const ok=await onMove(id,day,position);if(!ok)setLocalItems(before);setMoving('');return ok}
  function dragEnd(event:DragEndEvent){const {active,over}=event;if(!over)return;const item=localItems.find(x=>x.id===String(active.id));if(!item)return;const target=String(over.id);if(target===item.id)return;const targetItem=localItems.find(x=>x.id===target),day=days.some(x=>x.day===target)?target:targetItem?.day;if(!day)return;const others=localItems.filter(x=>x.day===day&&x.id!==item.id),position=targetItem?Math.max(0,others.findIndex(x=>x.id===targetItem.id)):others.length;void move(item.id,day,position)}
  if(!days.length)return <div className="board-start card"><CalendarDays/><h3>Start with the trip dates</h3><p className="muted">Pick dates to get a day-by-day board.</p></div>;
  const cityRanges=days.reduce((ranges,day,index)=>{const last=ranges[ranges.length-1];if(last&&last.city===day.city)last.end=index+1;else ranges.push({city:day.city||'City TBD',start:index+1,end:index+1});return ranges},[] as {city:string;start:number;end:number}[]);
  return <section className="trip-board-section"><div className="city-bands" aria-label="Cities on this trip">{cityRanges.map(range=><span key={`${range.city}-${range.start}`} className="city-band"><MapPin size={13}/>{range.city}<small>Day {range.start}{range.end>range.start?`–${range.end}`:''}</small></span>)}</div>{planner&&<button type="button" className="btn ghost board-save-cities" onClick={onSaveCities}><MapPin size={15}/>Save cities</button>}<div className="board-filters" role="group" aria-label="Filter itinerary blocks">{kinds.map(([value,label])=><button type="button" key={value} className={filter===value?'active':''} onClick={()=>setFilter(value)}>{label}<small>{value==='all'?localItems.length+flights.length:localItems.filter(x=>(x.type||'activity')===value).length+(value==='travel'?flights.length:0)}</small></button>)}</div><div className="board-day-strip" role="tablist" aria-label="Trip days"><button type="button" role="tab" aria-selected={activeDay==='all'} className={`board-day-all ${activeDay==='all'?'active':''}`} onClick={()=>setActiveDay('all')}><small>{days.length} days</small><b>All days</b></button>{days.map((day,index)=><button type="button" role="tab" aria-selected={activeDay===day.day} key={day.day} className={activeDay===day.day?'active':''} onClick={()=>setActiveDay(day.day)}><small>Day {index+1}</small><b>{new Date(`${day.day}T12:00:00`).toLocaleDateString('en-US',{weekday:'short',day:'numeric'})}</b></button>)}</div><DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={dragEnd}><div className={`board-columns ${activeDay==='all'?'view-all':'view-day'}`} style={{'--day-count':days.length} as React.CSSProperties}>{days.map((day,index)=><BoardDay key={day.day} day={day} index={index} active={activeDay==='all'||activeDay===day.day} items={filtered.filter(item=>item.day===day.day).slice().sort((a,b)=>(a.position??0)-(b.position??0)||(a.time_label||'').localeCompare(b.time_label||''))} allDays={days} planner={planner} travel={travel} busyId={moving} onMove={(id,nextDay,position)=>void move(id,nextDay,position)} flights={showFlights?flights.filter(f=>f.day===day.day):[]} crewHref={crewHref} onCityChange={onCityChange} userId={userId} onSignup={onSignup} onBooking={onBooking} onDelete={onDelete?id=>{setLocalItems(current=>current.filter(item=>item.id!==id));onDelete(id)}:undefined}/>)}</div></DndContext>{planner&&<p className="board-hint muted">Drag blocks between days, or use “Move to.”</p>}</section>;
}

function BoardDay({day,index,active,items,allDays,planner,travel,busyId,onMove,onCityChange,userId,onSignup,onBooking,onDelete,flights,crewHref}:{flights:FlightBlock[];crewHref?:string;day:Day;index:number;active:boolean;items:Block[];allDays:Day[];planner:boolean;travel:Travel[];busyId:string;onMove:(id:string,day:string,position?:number)=>void;onCityChange:(day:string,city:string)=>void;userId:string;onSignup:(id:string)=>void;onBooking:(id:string,booked:boolean)=>void;onDelete?:(id:string)=>void}){
  const {setNodeRef:dropRef,isOver}=useDroppable({id:day.day,disabled:!planner});
  return <section ref={dropRef} className={`board-day ${active?'day-active':''} ${isOver?'day-over':''}`} aria-label={`Day ${index+1}, ${day.city||'City TBD'}`}><header><div><small>Day {index+1}</small><b>{new Date(`${day.day}T12:00:00`).toLocaleDateString('en-US',{weekday:'short',month:'short',day:'numeric'})}</b>{planner?<input className="board-city-input" aria-label={`City for day ${index+1}`} value={day.city} placeholder="City TBD" onChange={event=>onCityChange(day.day,event.target.value)}/>:<span>{day.city||'City TBD'}</span>}</div><MapPin size={15} className="muted"/></header><div className="board-travel-markers">{travel.filter(person=>person.mode!=='flight'&&(person.arrive_at&&localDay(person.arrive_at)===day.day||person.depart_at&&localDay(person.depart_at)===day.day)).map(person=><span key={person.user_id} className="chip status-gray">{person.users?.first_name||'Crew'} {person.arrive_at&&localDay(person.arrive_at)===day.day?'arrives':'leaves'} {new Date(person.arrive_at&&localDay(person.arrive_at)===day.day?person.arrive_at:person.depart_at!).toLocaleTimeString('en-US',{hour:'numeric',minute:'2-digit'})}</span>)}</div><div className="board-day-blocks">{flights.filter(f=>f.leg==='outbound').map(f=><FlightCard key={f.id} flight={f} crewHref={crewHref}/>)}{items.length?items.map(item=><BlockCard key={item.id} item={item} allDays={allDays} planner={planner} userId={userId} busy={busyId===item.id} onMove={onMove} onSignup={onSignup} onBooking={onBooking} onDelete={onDelete}/>):flights.length?null:<div className="board-day-empty">Nothing planned yet</div>}{flights.filter(f=>f.leg==='return').map(f=><FlightCard key={f.id} flight={f} crewHref={crewHref}/>)}</div></section>
}

function BlockCard({item,allDays,planner,userId,busy,onMove,onSignup,onBooking,onDelete}:{item:Block;allDays:Day[];planner:boolean;userId:string;busy:boolean;onMove:(id:string,day:string,position?:number)=>void;onSignup:(id:string)=>void;onBooking:(id:string,booked:boolean)=>void;onDelete?:(id:string)=>void}){
  const type=item.type||'activity',Icon=icons[type]||MapPin;
  const [open,setOpen]=useState(false),[confirming,setConfirming]=useState(false);
  const {attributes,listeners,setNodeRef:dragRef,transform,isDragging}=useDraggable({id:item.id,disabled:!planner});const {setNodeRef:dropRef}=useDroppable({id:item.id,disabled:!planner});const setNodeRef=(node:HTMLElement|null)=>{dragRef(node);dropRef(node)};
  const style={transform:transform?`translate3d(${transform.x}px,${transform.y}px,0)`:undefined,opacity:isDragging?.55:1};
  const detailsId=`block-details-${item.id}`,joined=item.activity_signups.some(signup=>signup.user_id===userId);
  return <article ref={setNodeRef} style={style} className={`board-block ${colors[type]||colors.activity} ${isDragging?'dragging':''} ${open?'open':''}`}>
    <div className="block-summary">
      {planner&&<button className="drag-handle" aria-label={`Drag ${item.title}`} {...attributes} {...listeners}><GripVertical size={15}/></button>}
      <span className="block-type-icon" title={type.replace('_',' ')}><Icon size={14}/></span>
      <button type="button" className="block-title" aria-expanded={open} aria-controls={detailsId} onClick={()=>setOpen(!open)}>
        <b>{item.title}</b>{item.time_label&&<small>{item.time_label}</small>}
      </button>
      <button type="button" className="block-icon-btn block-caret" aria-label={open?`Collapse ${item.title}`:`Expand ${item.title}`} aria-expanded={open} aria-controls={detailsId} onClick={()=>setOpen(!open)}><ChevronDown size={16}/></button>
      {planner&&onDelete&&<button type="button" className="block-icon-btn block-delete" aria-label={`Delete ${item.title}`} onClick={()=>setConfirming(true)}><X size={15}/></button>}
    </div>
    {confirming&&<div className="block-confirm" role="alert"><span>Delete this block?</span><button type="button" className="block-confirm-yes" disabled={busy} onClick={()=>{setConfirming(false);onDelete?.(item.id)}}>Delete</button><button type="button" className="block-confirm-no" onClick={()=>setConfirming(false)}>Cancel</button></div>}
    {open&&<div className="block-details" id={detailsId}>
      {type!=='travel'&&<DestinationPhoto query={`${item.title} ${item.place||''}`} className="block-photo" alt={`${item.title} photo`}/>}
      <span className="block-type"><Icon size={13}/>{type.replace('_',' ')}</span>
      {(item.time_label||item.place)&&<span className="block-meta">{item.time_label&&<><Clock size={12}/>{item.time_label}</>}{item.place&&<><MapPin size={12}/>{item.place}</>}</span>}
      {item.note&&<p>{item.note}</p>}
      {item.cost&&<small>${Math.round(item.cost)} {item.cost_type==='per_signup'?'per person':'shared'}</small>}
      {item.capacity&&<small>{item.activity_signups.length}/{item.capacity} spots</small>}
      {planner&&<label className="move-block-label"><ChevronDown size={13}/><select aria-label={`Move ${item.title} to another day`} value={item.day||''} disabled={busy} onChange={event=>onMove(item.id,event.target.value)}><option value={item.day||''}>Move to…</option>{allDays.filter(day=>day.day!==item.day).map(day=><option key={day.day} value={day.day}>Day {allDays.findIndex(x=>x.day===day.day)+1} · {new Date(`${day.day}T12:00:00`).toLocaleDateString('en-US',{weekday:'short',month:'short',day:'numeric'})}</option>)}</select></label>}
      {planner&&<button className="block-booking-toggle" onClick={()=>onBooking(item.id,item.booking_status!=='booked')}>{item.booking_status==='booked'?'Booked ✓':'Mark booked'}</button>}
      {!planner&&<button className="block-booking-toggle" onClick={()=>onSignup(item.id)}>{joined?'Leave activity':'Join activity'}</button>}
    </div>}
  </article>;
}

// A crew flight pinned to the board. Not draggable or deletable here; it's edited in Crew.
function FlightCard({flight,crewHref}:{flight:FlightBlock;crewHref?:string}){
  const [open,setOpen]=useState(false),detailsId=`${flight.id}-details`;
  const label=flight.number||(flight.leg==='outbound'?'Flight in':'Flight home');
  const times=[flight.departs&&`Departs ${timeOf(flight.departs)}`,flight.arrives&&`Lands ${timeOf(flight.arrives)}`].filter(Boolean).join(' · ');
  const full=(iso:string|null)=>iso?new Date(iso).toLocaleString('en-US',{weekday:'short',month:'short',day:'numeric',hour:'numeric',minute:'2-digit',timeZoneName:'short'}):'Not added';
  return <article className={`board-block block-travel flight-block ${open?'open':''}`} aria-label={`${flight.leg==='outbound'?'Flight there':'Flight home'}: ${label}`}>
    <div className="block-summary">
      <span className="block-type-icon" title="Flight"><Plane size={14}/></span>
      <button type="button" className="block-title" aria-expanded={open} aria-controls={detailsId} onClick={()=>setOpen(!open)}>
        <b>{flight.leg==='outbound'?'🛬':'🛫'} {label}{flight.people.length?` · ${flight.people.join(', ')}`:''}</b>{times&&<small>{times}</small>}
      </button>
      <button type="button" className="block-icon-btn block-caret" aria-label={open?`Collapse ${label}`:`Expand ${label}`} aria-expanded={open} aria-controls={detailsId} onClick={()=>setOpen(!open)}><ChevronDown size={16}/></button>
      <span className="block-icon-btn flight-lock" title="Flights are managed in Crew" aria-label="Flights are managed in Crew"><Lock size={14}/></span>
    </div>
    {open&&<div className="block-details" id={detailsId}>
      <span className="block-type"><Plane size={13}/>{flight.leg==='outbound'?'Flight there':'Flight home'}</span>
      {flight.carrier&&<span className="block-meta">{flight.carrier}{flight.number?` · ${flight.number}`:''}</span>}
      {flight.origin&&<span className="block-meta"><MapPin size={12}/>From {flight.origin}</span>}
      <span className="block-meta"><Clock size={12}/>Departs {full(flight.departs)}</span>
      <span className="block-meta"><Clock size={12}/>Lands {full(flight.arrives)}</span>
      <span className="block-meta"><Users size={12}/>{flight.people.join(', ')}</span>
      {crewHref&&<Link className="flight-edit-link" href={crewHref}>Change flights in Crew →</Link>}
    </div>}
  </article>;
}
