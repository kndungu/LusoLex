import { useState } from 'react';
import { RefreshCw, ShieldAlert, Trash2 } from 'lucide-react';

export type MaintenanceAction = 'refresh' | 'device' | 'account';
export function MaintenancePanel({busy,account,resetAvailable,error,onAction}:{
  busy:boolean;account:boolean;resetAvailable:boolean;error:string;onAction:(action:MaintenanceAction)=>Promise<void>;
}){
  const [mode,setMode]=useState<'device'|'account'>();
  const [phrase,setPhrase]=useState('');
  const [running,setRunning]=useState(false);
  const confirmation=mode==='account'?'RESET ACCOUNT':'DELETE DEVICE DATA';
  async function run(action:MaintenanceAction){
    setRunning(true);
    try{await onAction(action);}finally{setRunning(false);}
  }
  return <details className="panel settings-tools" open={mode?true:undefined}>
    <summary><RefreshCw size={19}/> Maintenance</summary>
    <section className="section-panel maintenance-actions">
      <h3>Refresh app</h3>
      <p className="muted">Download the latest app version. Keep your progress, saved packs and offline media.</p>
      <button className="button secondary" disabled={busy||running||!navigator.onLine} onClick={()=>void run('refresh')}><RefreshCw size={17}/> Refresh app</button>
      <hr/>
      <h3>Delete all device data</h3>
      <p className="muted">Sign out and remove LusoLex downloads, offline recordings, drafts and local progress from this browser. Synced account data can be downloaded again. Unsynced changes and local-only files will be lost.</p>
      <button className="button secondary" disabled={busy||running||!navigator.onLine} onClick={()=>{setMode('device');setPhrase('')}}><Trash2 size={17}/> Delete all device data</button>
      {account&&<><hr/><h3>Reset account</h3>
        <p className="muted">Permanently remove personal packs, lyrics, study history and preferences from your account. Other devices clear their account data when they reconnect using the updated app. Your sign-in and shared vocabulary access will remain.</p>
        <button className="button secondary" disabled={busy||running||!resetAvailable||!navigator.onLine} onClick={()=>{setMode('account');setPhrase('')}}><ShieldAlert size={17}/> Reset account</button>
        {!resetAvailable&&<small className="muted">Account reset requires a connection to the updated cloud service.</small>}</>}
      {mode&&<div className="restore-preview" role="group" aria-label="Confirm deletion">
        <h3>{mode==='account'?'Permanently reset your account?':'Delete all data from this device?'}</h3>
        <p>Export a backup first if you want to keep study history. Type <strong>{confirmation}</strong> to confirm.</p>
        <label className="input-label">Confirmation<input value={phrase} onChange={event=>setPhrase(event.target.value)} autoComplete="off" autoCapitalize="characters"/></label>
        <div className="button-group"><button className="button primary" disabled={busy||running||phrase!==confirmation} onClick={()=>void run(mode)}>Confirm deletion</button><button className="button subtle" disabled={running} onClick={()=>{setMode(undefined);setPhrase('')}}>Cancel</button></div>
      </div>}
      {error&&<p className="message error" role="alert">{error}</p>}
      {running&&<p role="status">Working…</p>}
    </section>
  </details>
}
