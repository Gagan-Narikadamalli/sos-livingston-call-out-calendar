'use client';

import {useEffect,useState} from 'react';
import {apiRequest} from '../../lib/client-api';

const WEEKDAYS=['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];

export default function HolidayManager({month,dates=[],names={},onSaved,disabled=false}){
  const [managerAccess,setManagerAccess]=useState(false);
  const [open,setOpen]=useState(false);

  useEffect(()=>{
    let active=true;
    apiRequest('/api/login')
      .then(data=>{if(active)setManagerAccess(data.authenticated===true)})
      .catch(()=>{if(active)setManagerAccess(false)});
    return()=>{active=false};
  },[]);
  const [draft,setDraft]=useState([]);
  const [draftNames,setDraftNames]=useState({});
  const [saving,setSaving]=useState(false);
  const [message,setMessage]=useState('');

  const [year,monthNumber]=month.split('-').map(Number);
  const firstWeekday=new Date(year,monthNumber-1,1).getDay();
  const dayCount=new Date(year,monthNumber,0).getDate();
  const cells=[...Array(firstWeekday).fill(null),...Array.from({length:dayCount},(_,index)=>index+1)];
  while(cells.length%7)cells.push(null);
  const monthLabel=new Date(year,monthNumber-1,1).toLocaleString('en',{month:'long',year:'numeric'});

  function openEditor(){
    setDraft(dates.filter(date=>date.startsWith(month+'-')));
    setDraftNames({...names});
    setMessage('');
    setOpen(true);
  }

  function toggleDate(date){
    if(draft.includes(date)){
      setDraft(current=>current.filter(value=>value!==date));
      setDraftNames(current=>{const next={...current};delete next[date];return next;});
    }else setDraft(current=>[...current,date].sort());
  }

  async function save(event){
    event.preventDefault();
    setSaving(true);
    setMessage('');
    try{
      const result=await apiRequest('/api/holidays',{
        method:'PUT',
        headers:{'content-type':'application/json'},
        body:JSON.stringify({month,dates:draft,names:Object.fromEntries(draft.map(date=>[date,(draftNames[date]||'').trim()]))}),
      });
      onSaved?.(result.dates||[],result.names||{});
      setOpen(false);
    }catch(error){
      setMessage(error.message);
    }finally{
      setSaving(false);
    }
  }

  if(!managerAccess)return null;

  return <>
    <button type="button" className="filter-trigger holiday-trigger" onClick={openEditor} disabled={disabled}>
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M7 2v3M17 2v3M4 8h16M5 4h14a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Zm3 8h3v3H8z"/>
      </svg>
      <span>Add Holidays</span>
    </button>

    {open&&<div className="overlay holiday-overlay">
      <form className="card modal holiday-modal" onSubmit={save}>
        <h2>Manage holidays for {monthLabel}</h2>
        <p className="muted">Select the dates this location will be closed. Click a selected date again to remove it.</p>
        <div className="holiday-picker-weekdays">
          {WEEKDAYS.map(day=><span key={day}>{day}</span>)}
        </div>
        <div className="holiday-picker-grid">
          {cells.map((day,index)=>{
            if(!day)return <span className="holiday-picker-empty" key={'empty'+index}/>;
            const date=month+'-'+String(day).padStart(2,'0');
            const selected=draft.includes(date);
            const named=selected&&Boolean(draftNames[date]?.trim());
            return <button
              type="button"
              key={date}
              className={'holiday-picker-day'+(selected?' selected':'')+(named?' named':'')}
              title={named?draftNames[date]:selected?'Holiday':undefined}
              aria-pressed={selected}
              onClick={()=>toggleDate(date)}
            >
              {day}
            </button>;
          })}
        </div>
        <div className="holiday-selection-summary">
          <strong>{draft.length} holiday date{draft.length===1?'':'s'} selected</strong>
          <button type="button" className="link" onClick={()=>{setDraft([]);setDraftNames({});}}>Clear month</button>
        </div>
        {draft.length>0&&<section className="holiday-name-section">
          <strong>Holiday names (optional)</strong>
          <p className="muted">Leave blank for a regular holiday, or enter a special occasion name.</p>
          <div className="holiday-name-list">{draft.map(date=><label key={date} className="holiday-name-row">
            <span>{Number(date.slice(-2))} {new Date(year,monthNumber-1,1).toLocaleString('en',{month:'short'})}</span>
            <input type="text" maxLength={100} placeholder="e.g. Christmas Day" value={draftNames[date]||''} onChange={event=>setDraftNames(current=>({...current,[date]:event.target.value}))}/>
          </label>)}</div>
        </section>}
        <div className="holiday-key"><span><i/>Holiday</span><span><i className="named"/>Named occasion</span></div>
        <p className="muted holiday-help">Both types mark the location closed and block new PTO/leave requests and notes. Existing records remain visible.</p>
        {message&&<p className="message error-message">{message}</p>}
        <div className="actions">
          <button disabled={saving}>{saving?'Saving…':'Save holidays'}</button>
          <button type="button" className="secondary" onClick={()=>setOpen(false)}>Cancel</button>
        </div>
      </form>
    </div>}
  </>;
}
