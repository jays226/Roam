'use client';

import {useEffect} from 'react';

// Makes every labeled section card on a trip page collapsible, starting minimized.
// A section is a top-level `.card` inside `.trip-main-content` whose heading area contains an
// `.eyebrow` label. Collapsed, only the label/title row shows; a caret button (and clicking the
// title) expands it. Open/closed state is remembered for the browser tab (sessionStorage).
// Pages with only one section keep it open, since there is nothing to scan past.

const CARET='<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';
const INTERACTIVE='a,button,input,select,textarea,label,summary,[role="button"]';

function headOf(card:HTMLElement):HTMLElement[]{
  const children=[...card.children] as HTMLElement[];
  for(const [i,child] of children.entries()){
    if(child.classList.contains('section-toggle'))continue;
    if(child.matches('.eyebrow')){
      const next=children[i+1];
      return next&&next.matches('h1,h2,h3')?[child,next]:[child];
    }
    if(child.querySelector(':scope .eyebrow'))return [child];
    return [];
  }
  return [];
}

const titleOf=(card:HTMLElement)=>(card.querySelector('[data-card-head] h2,[data-card-head] h3')?.textContent||card.querySelector('[data-card-head].eyebrow,[data-card-head] .eyebrow')?.textContent||'section').trim();
const storageKey=(card:HTMLElement)=>`roam:section:${location.pathname}:${titleOf(card)}`;
const read=(key:string)=>{try{return sessionStorage.getItem(key)}catch{return null}};
const write=(key:string,value:string)=>{try{sessionStorage.setItem(key,value)}catch{/* storage unavailable */}};

function setCollapsed(card:HTMLElement,collapsed:boolean,save=true){
  card.dataset.collapsed=String(collapsed);
  const toggle=card.querySelector<HTMLButtonElement>(':scope > .section-toggle');
  if(toggle){toggle.setAttribute('aria-expanded',String(!collapsed));toggle.setAttribute('aria-label',`${collapsed?'Expand':'Collapse'} ${titleOf(card)}`)}
  if(save)write(storageKey(card),collapsed?'closed':'open');
}

export default function CollapsibleSections(){
  useEffect(()=>{
    const roots=()=>[...document.querySelectorAll<HTMLElement>('.trip-main-content')];
    const enhance=()=>{
      const sections:HTMLElement[]=[];
      for(const root of roots())for(const card of root.querySelectorAll<HTMLElement>('.card')){
        if(card.parentElement?.closest('.card'))continue; // nested cards belong to their section
        const head=headOf(card);
        const body=[...card.children].filter(c=>!head.includes(c as HTMLElement)&&!c.classList.contains('section-toggle'));
        if(!head.length||!body.length){if(card.dataset.collapsible){delete card.dataset.collapsible;delete card.dataset.collapsed;card.querySelector(':scope > .section-toggle')?.remove()}continue}
        card.querySelectorAll(':scope > [data-card-head]').forEach(el=>{if(!head.includes(el as HTMLElement))el.removeAttribute('data-card-head')});
        head.forEach(el=>el.setAttribute('data-card-head',''));
        sections.push(card);
      }
      for(const card of sections){
        if(card.dataset.collapsible)continue;
        card.dataset.collapsible='true';
        const toggle=document.createElement('button');
        toggle.type='button';toggle.className='section-toggle';toggle.innerHTML=CARET;
        card.appendChild(toggle);
        const saved=read(storageKey(card));
        setCollapsed(card,saved?saved==='closed':sections.length>1,false);
      }
    };
    const onClick=(event:MouseEvent)=>{
      const target=event.target as HTMLElement;
      const toggle=target.closest<HTMLElement>('.section-toggle');
      const card=(toggle||target).closest<HTMLElement>('[data-collapsible]');
      if(!card)return;
      if(toggle){setCollapsed(card,card.dataset.collapsed!=='true');return}
      // Clicking the section title also toggles, unless it hit a control inside the header.
      const head=target.closest('[data-card-head]');
      if(head&&head.closest('[data-collapsible]')===card&&!target.closest(INTERACTIVE))setCollapsed(card,card.dataset.collapsed!=='true');
    };
    enhance();
    let pending=0;
    const observer=new MutationObserver(()=>{cancelAnimationFrame(pending);pending=requestAnimationFrame(enhance)});
    observer.observe(document.body,{childList:true,subtree:true});
    document.addEventListener('click',onClick);
    return ()=>{observer.disconnect();cancelAnimationFrame(pending);document.removeEventListener('click',onClick)};
  },[]);
  return null;
}
