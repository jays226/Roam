// One place for every AI call in Roam. Returns parsed JSON that matches `schema`.
//
// Provider: AI_PROVIDER=gemini|openai, otherwise Gemini when GEMINI_API_KEY is set, else OpenAI
// when OPENAI_API_KEY is set. Schemas are written once as JSON Schema; this file adapts them.

export type JsonSchema={[key:string]:unknown};
export class AIError extends Error{constructor(message:string,public kind:'not_configured'|'auth'|'rate_limit'|'overloaded'|'bad_request'|'failed'){super(message)}}

type Provider='gemini'|'openai';
export function aiProvider():Provider|null{
  const forced=process.env.AI_PROVIDER;
  if(forced==='gemini'&&process.env.GEMINI_API_KEY)return 'gemini';
  if(forced==='openai'&&process.env.OPENAI_API_KEY)return 'openai';
  if(process.env.GEMINI_API_KEY)return 'gemini';
  if(process.env.OPENAI_API_KEY)return 'openai';
  return null;
}
export const aiConfigured=()=>aiProvider()!==null;
const label=(p:Provider)=>p==='gemini'?'Gemini':'OpenAI';

// Gemini's responseSchema is an OpenAPI subset: no additionalProperties, nullable instead of
// ["x","null"] / anyOf-with-null, no description-free tuple tricks.
function toGeminiSchema(schema:unknown):unknown{
  if(Array.isArray(schema))return schema.map(toGeminiSchema);
  if(!schema||typeof schema!=='object')return schema;
  const s={...(schema as JsonSchema)};
  delete s.additionalProperties;
  if(Array.isArray(s.anyOf)){
    const options=s.anyOf as JsonSchema[],real=options.filter(o=>o.type!=='null');
    if(real.length===1&&real.length<options.length)return {...(toGeminiSchema(real[0]) as JsonSchema),nullable:true};
  }
  if(Array.isArray(s.type)){const types=s.type as string[],real=types.filter(t=>t!=='null');s.type=real[0];if(real.length<types.length)s.nullable=true}
  for(const [key,value] of Object.entries(s))if(key==='properties'&&value&&typeof value==='object')s.properties=Object.fromEntries(Object.entries(value).map(([k,v])=>[k,toGeminiSchema(v)]));else if(key==='items'||key==='anyOf')s[key]=toGeminiSchema(value);
  if(s.properties&&!s.propertyOrdering)s.propertyOrdering=Object.keys(s.properties as object);
  return s;
}

const GEMINI_DEFAULT='gemini-flash-latest',GEMINI_FALLBACK='gemini-flash-lite-latest';

async function callGeminiModel(model:string,opts:{system:string;user:string;schema:JsonSchema;maxTokens:number},signal:AbortSignal){
  const generationConfig:JsonSchema={responseMimeType:'application/json',responseSchema:toGeminiSchema(opts.schema),maxOutputTokens:opts.maxTokens,temperature:0.7};
  // Keep thinking short: these are extraction/suggestion tasks, and thinking tokens eat the output budget.
  // 2.x models take a token budget; Gemini 3+ (and the -latest aliases) take a thinking level.
  generationConfig.thinkingConfig=/gemini-2\./.test(model)?{thinkingBudget:0}:{thinkingLevel:'low'};
  const response=await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,{method:'POST',headers:{'x-goog-api-key':process.env.GEMINI_API_KEY!,'content-type':'application/json'},signal,
    body:JSON.stringify({systemInstruction:{parts:[{text:opts.system}]},contents:[{role:'user',parts:[{text:opts.user}]}],generationConfig})});
  if(!response.ok)throw httpError('gemini',response.status,await response.text());
  const payload=await response.json();
  const text=payload.candidates?.[0]?.content?.parts?.filter((p:{thought?:boolean})=>!p.thought).map((p:{text?:string})=>p.text||'').join('');
  if(!text)throw new AIError(payload.promptFeedback?.blockReason?'The AI declined that request. Try rewording it.':'The AI returned an empty response. Try again.','failed');
  return text as string;
}

// Free-tier Gemini is often briefly overloaded (503). Try the main model, then a lighter fallback.
async function callGemini(opts:{system:string;user:string;schema:JsonSchema;maxTokens:number;timeoutMs:number}){
  const primary=process.env.GEMINI_MODEL||GEMINI_DEFAULT,fallback=process.env.GEMINI_FALLBACK_MODEL||GEMINI_FALLBACK;
  const models=primary===fallback?[primary]:[primary,fallback];
  let last:unknown;
  for(const [i,model] of models.entries()){
    // Primary gets 60% of the time budget so a hung request still leaves room for the fallback.
    const share=i===models.length-1?opts.timeoutMs*(i===0?1:0.4):opts.timeoutMs*0.6;
    try{return await callGeminiModel(model,opts,AbortSignal.timeout(Math.round(share)))}
    catch(error){
      last=error;
      const timedOut=error instanceof Error&&(error.name==='TimeoutError'||error.name==='AbortError');
      if(!(timedOut||error instanceof AIError&&(error.kind==='overloaded'||error.kind==='bad_request')))throw error;
    }
  }
  throw last;
}

async function callOpenAI(opts:{system:string;user:string;schema:JsonSchema;schemaName:string;maxTokens:number;timeoutMs:number}){
  const response=await fetch('https://api.openai.com/v1/responses',{method:'POST',headers:{Authorization:`Bearer ${process.env.OPENAI_API_KEY}`,'content-type':'application/json'},signal:AbortSignal.timeout(opts.timeoutMs),
    body:JSON.stringify({model:process.env.OPENAI_MODEL||'gpt-4.1-mini',max_output_tokens:opts.maxTokens,input:[{role:'system',content:opts.system},{role:'user',content:opts.user}],text:{format:{type:'json_schema',name:opts.schemaName,strict:true,schema:opts.schema}}})});
  if(!response.ok)throw httpError('openai',response.status,await response.text());
  const payload=await response.json();
  const text=payload.output_text||payload.output?.flatMap((item:{content?:{text?:string}[]})=>item.content||[]).find((part:{text?:string})=>part.text)?.text;
  if(!text)throw new AIError('The AI returned an empty response. Try again.','failed');
  return text as string;
}

function httpError(provider:Provider,status:number,body:string){
  console.error(`${label(provider)} request failed:`,status,body.slice(0,1200));
  const key=provider==='gemini'?'GEMINI_API_KEY':'OPENAI_API_KEY',model=provider==='gemini'?'GEMINI_MODEL':'OPENAI_MODEL';
  if(status===401||status===403)return new AIError(`${label(provider)} rejected the API key. Check ${key} in your local or Vercel environment.`,'auth');
  if(status===429)return new AIError(`${label(provider)} is rate limiting requests right now (free tier limits). Try again in a minute.`,'rate_limit');
  if(status===503||status===500)return new AIError(`${label(provider)} is overloaded right now. Try again in a minute.`,'overloaded');
  if(status===400||status===404)return new AIError(`${label(provider)} rejected the request. Check ${model} and the server logs.`,'bad_request');
  return new AIError('The AI service is unavailable right now. Try again in a moment.','failed');
}

/** Ask the configured AI for JSON matching `schema`. Throws AIError. */
export async function generateJSON<T>(opts:{system:string;user:string;schema:JsonSchema;schemaName:string;maxTokens?:number;timeoutMs?:number}):Promise<T>{
  const provider=aiProvider();
  if(!provider)throw new AIError('AI isn’t set up yet. Add GEMINI_API_KEY to the app environment.','not_configured');
  const args={...opts,maxTokens:opts.maxTokens??2000,timeoutMs:opts.timeoutMs??25000};
  let text:string;
  try{text=provider==='gemini'?await callGemini(args):await callOpenAI(args)}
  catch(error){if(error instanceof AIError)throw error;if(error instanceof Error&&(error.name==='TimeoutError'||error.name==='AbortError'))throw new AIError('The AI took too long to respond. Try again.','failed');throw new AIError('Could not reach the AI service.','failed')}
  try{return JSON.parse(text.trim().replace(/^```(?:json)?\s*|\s*```$/g,'')) as T}
  catch{throw new AIError('The AI returned something unexpected. Try again.','failed')}
}
