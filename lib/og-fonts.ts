// Fonts for generated social preview images (next/og). Satori needs TTF/OTF data, not woff2.
// Google Fonts serves TTF to clients that don't advertise woff2 support. Fetching only the
// characters we draw (`text=`) keeps each file tiny. Falls back to the default font on failure.
type OgFont={name:string;data:ArrayBuffer;weight:400|600|700;style:'normal'};

async function load(family:string,weight:400|600|700,text:string){
  const css=await (await fetch(`https://fonts.googleapis.com/css2?family=${family.replace(/ /g,'+')}:wght@${weight}&text=${encodeURIComponent(text)}`,{cache:'force-cache'})).text();
  const url=css.match(/src: url\((.+?)\) format\('(?:opentype|truetype)'\)/)?.[1];
  if(!url)throw new Error(`No TTF for ${family}`);
  return (await fetch(url,{cache:'force-cache'})).arrayBuffer();
}

export async function ogFonts(text:string):Promise<OgFont[]>{
  const chars=Array.from(new Set(text+'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 ·→▲“”’.,!?-')).join('');
  const wanted:[string,string,400|600|700][]=[['Instrument Sans','Instrument Sans',400],['Instrument Sans','Instrument Sans',700],['Inter','Inter',600],['Inter','Inter',700]];
  const loaded=await Promise.all(wanted.map(async([family,name,weight])=>{try{return {name,data:await load(family,weight,chars),weight,style:'normal' as const}}catch{return null}}));
  return loaded.filter((f):f is OgFont=>Boolean(f));
}
