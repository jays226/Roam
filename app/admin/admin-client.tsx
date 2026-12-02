'use client';
import {useState} from 'react';
import {useRouter} from 'next/navigation';
import {LockKeyhole,LogOut,RefreshCw} from 'lucide-react';

export function AdminLogin({configured}:{configured:boolean}){
  const [password,setPassword]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false),router=useRouter();
  async function submit(e:React.FormEvent){
    e.preventDefault();setBusy(true);setError('');
    try{
      const r=await fetch('/api/admin/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({password})}),j=await r.json();
      if(!r.ok)throw new Error(j.error||'Could not sign in.');
      router.refresh();
    }catch(err){setError(err instanceof Error?err.message:'Could not sign in.');setBusy(false)}
  }
  return <form className="card admin-login" onSubmit={submit}>
    <LockKeyhole color="var(--roam-orange)"/>
    <h1>Roam admin</h1>
    {configured?<p className="muted">Enter the admin password to see product analytics.</p>:<p className="form-error">Sign-in is off: set ADMIN_PASSWORD in the server environment and restart.</p>}
    <label className="label" htmlFor="admin-password">Password</label>
    <input id="admin-password" className="input" type="password" autoComplete="current-password" value={password} onChange={e=>setPassword(e.target.value)} required autoFocus disabled={!configured}/>
    {error&&<p className="form-error" role="alert">{error}</p>}
    <button className="btn full" style={{marginTop:14}} disabled={busy||!configured}>{busy?'Checking…':'Sign in'}</button>
  </form>;
}

export function AdminToolbar(){
  const router=useRouter(),[busy,setBusy]=useState(false);
  async function logout(){setBusy(true);await fetch('/api/admin/logout',{method:'POST'});router.refresh()}
  return <div className="admin-toolbar">
    <button className="btn secondary" onClick={()=>router.refresh()} aria-label="Refresh data"><RefreshCw size={16}/>Refresh</button>
    <button className="btn secondary" onClick={()=>void logout()} disabled={busy}><LogOut size={16}/>Sign out</button>
  </div>;
}
