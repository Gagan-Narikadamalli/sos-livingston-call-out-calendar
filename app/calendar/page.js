'use client';

import {useEffect,useRef,useState} from 'react';
import CalendarCopyButton,{copySelectedCards} from '../components/CalendarCopyButton';
import Brand from '../components/Brand';
import CalendarFilters from '../components/CalendarFilters';
import {apiRequest} from '../../lib/client-api';

const LOCATION='Livingston';
const pad=n=>String(n).padStart(2,'0');
const monthKey=date=>`${date.getFullYear()}-${pad(date.getMonth()+1)}`;

const isNew=timestamp=>{
  const time=new Date(timestamp).getTime();
  const age=Date.now()-time;
  return Number.isFinite(time)&&age>=0&&age<24*60*60*1000;
};

const isPtoReason=value=>{
  const normalized=String(value||'').trim().toLowerCase().replace(/\s+/g,'');
  return normalized==='pto'||normalized==='1/2daypto';
};

const noteCategory=note=>note.note_category==='Parent Note'
  ?'Parent/Client Note'
  :(note.note_category||'Manager Note');

function entryMatchesFilter(entry,filter){
  if(!filter)return true;
  if(filter==='employee')return true;
  if(filter==='pto')return isPtoReason(entry.request_type);
  if(filter==='new')return isNew(entry.submitted_at);
  return false;
}

function noteMatchesFilter(note,filter){
  if(!filter)return true;
  if(filter==='new')return isNew(note.created_at);
  if(filter==='pto')return isPtoReason(note.note_type);
  const category=noteCategory(note);
  if(filter==='manager')return category==='Manager Note';
  if(filter==='employee')return category==='Employee Note';
  if(filter==='client')return category==='Parent/Client Note';
  return true;
}

export default function TeamCalendar(){
  const [authenticated,setAuthenticated]=useState(null);
  const [password,setPassword]=useState('');
  const [month,setMonth]=useState(new Date(new Date().getFullYear(),new Date().getMonth(),1));
  const [entries,setEntries]=useState([]);
  const [notes,setNotes]=useState([]);
  const [holidays,setHolidays]=useState([]);
  const [holidayNames,setHolidayNames]=useState({});
  const [message,setMessage]=useState('');
  const [activeFilter,setActiveFilter]=useState('');
  const [loadedMonth,setLoadedMonth]=useState('');
  const [,setClock]=useState(Date.now());
  const loadId=useRef(0);
  const calendarRef=useRef(null);
  const [scrollRequest,setScrollRequest]=useState({mode:'today',id:0});

  useEffect(()=>{
    apiRequest('/api/intern-login')
      .then(data=>setAuthenticated(data.authenticated))
      .catch(error=>{
        setAuthenticated(false);
        setMessage(error.message);
      });
  },[]);

  useEffect(()=>{
    if(authenticated)load();
  },[authenticated,month]);

  useEffect(()=>{
    const timer=setInterval(()=>setClock(Date.now()),60000);
    return()=>clearInterval(timer);
  },[]);

  useEffect(()=>{
    const key=monthKey(month);
    if(loadedMonth!==key||!calendarRef.current)return;

    const today=new Date();
    const viewingCurrentMonth=
      today.getFullYear()===month.getFullYear()&&today.getMonth()===month.getMonth();
    const targetDay=scrollRequest.mode==='today'&&viewingCurrentMonth?today.getDate():1;

    const timer=setTimeout(()=>{
      const target=calendarRef.current?.querySelector(`[data-day="${targetDay}"]`);
      target?.scrollIntoView({
        behavior:scrollRequest.id===0?'auto':'smooth',
        block:'start',
        inline:'nearest',
      });
    },0);

    return()=>clearTimeout(timer);
  },[loadedMonth,month,scrollRequest]);

  function navigateMonth(offset){
    setScrollRequest(current=>({mode:'start',id:current.id+1}));
    setMonth(current=>new Date(current.getFullYear(),current.getMonth()+offset,1));
  }

  function goToday(){
    const today=new Date();
    setScrollRequest(current=>({mode:'today',id:current.id+1}));
    setMonth(new Date(today.getFullYear(),today.getMonth(),1));
  }

  async function load(){
    const current=++loadId.current;
    setMessage('');
    try{
      const data=await apiRequest('/api/calendar?month='+monthKey(month));
      if(current!==loadId.current)return;
      setEntries(data.entries);
      setNotes(data.notes);
      setHolidays(data.holidays||[]);
      setHolidayNames(data.holidayNames||{});
      setLoadedMonth(monthKey(month));
    }catch(error){
      if(current!==loadId.current)return;
      if(error.status===401)setAuthenticated(false);
      setMessage(error.message);
    }
  }

  async function login(event){
    event.preventDefault();
    setMessage('');
    try{
      await apiRequest('/api/intern-login',{
        method:'POST',
        headers:{'content-type':'application/json'},
        body:JSON.stringify({password}),
      });
      setAuthenticated(true);
      setPassword('');
    }catch(error){
      setMessage(error.message);
    }
  }

  async function logout(){
    try{
      await apiRequest('/api/intern-login',{method:'DELETE'});
      loadId.current++;
      setAuthenticated(false);
    }catch(error){
      setMessage(error.message);
    }
  }

  if(authenticated===null){
    return <Shell><main className="manager-login"><section className="card login-card"><h1>{LOCATION} Calendar</h1><p>Checking calendar access…</p></section></main></Shell>;
  }

  if(!authenticated){
    return <Shell><main className="manager-login"><form className="card login-card" onSubmit={login}>
      <span className="login-label">AUTHORIZED TEAM ACCESS</span>
      <h1>View the {LOCATION} Calendar</h1>
      <p>Enter the calendar password to view {LOCATION} call-outs, time-off requests, and manager notes.</p>
      <label className="field"><b>Calendar password</b><input type="password" required autoFocus value={password} onChange={e=>setPassword(e.target.value)} placeholder="Enter calendar password"/></label>
      {message&&<p className="message error-message">{message}</p>}
      <button>Open {LOCATION} calendar</button>
      <p className="viewer-login-note">This calendar is read-only. Only managers can add, edit, or delete records.</p>
      <a className="back-link" href="/">← Return to submission form</a>
    </form></main></Shell>;
  }

  const first=new Date(month.getFullYear(),month.getMonth(),1);
  const days=new Date(month.getFullYear(),month.getMonth()+1,0).getDate();
  const cells=[...Array(first.getDay()).fill(null),...Array.from({length:days},(_,i)=>i+1)];
  while(cells.length%7)cells.push(null);
  const today=new Date();
  const todayKey=`${monthKey(today)}-${pad(today.getDate())}`;

  return <Shell authenticated logout={logout}>
    <main className="manager viewer">
      <section className="viewer-banner">
        <div><h1>{LOCATION} Calendar</h1><p>Employee, parent/client, and manager calendar notes.</p></div>
        <span className="readonly">READ-ONLY VIEW</span>
      </section>

      {message&&<p className="message">{message}</p>}

      <div className="calendar-head">
        <button onClick={()=>navigateMonth(-1)}>← Previous</button>
        <div>
          <h1>{month.toLocaleString('en',{month:'long',year:'numeric'})}</h1>
          <button className="today-button" onClick={goToday}>Today</button>
        </div>
        <button onClick={()=>navigateMonth(1)}>Next →</button>
      </div>

      <div className="calendar-controls">
        <div className="legend"><i className="recent"/>New in last 24 hours <i className="employee"/>Employee note <i className="parent-note"/>Parent/Client note <i className="note"/>Manager note</div>
        <div className="calendar-filter-export"><CalendarFilters value={activeFilter} onChange={setActiveFilter}/><CalendarCopyButton key={monthKey(month)+activeFilter} calendarRef={calendarRef} month={monthKey(month)} disabled={loadedMonth!==monthKey(month)}/></div>
      </div>

      <div className="week">{['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].map(day=><b key={day}>{day}</b>)}</div>
      <div className="calendar" ref={calendarRef} data-month={monthKey(month)} onCopy={copySelectedCards}>
        {cells.map((day,index)=>{
          const date=day?`${monthKey(month)}-${pad(day)}`:'';
          const isToday=date===todayKey;
          const isHoliday=holidays.includes(date);
          const holidayName=isHoliday?holidayNames[date]||'':'';
          return <div className={`day${isToday?' today':''}${isHoliday?' holiday':''}${holidayName?' named-holiday':''}`} data-day={day||undefined} key={index}>{day&&<>
            <div className="daytop"><b>{day}</b></div>
            {isHoliday&&<div className={`holiday-label${holidayName?' named':''}`}>{holidayName||'HOLIDAY'}</div>}
            {entries
              .filter(entry=>entry.event_date===date&&entry.submitter_type==='Employee'&&entryMatchesFilter(entry,activeFilter))
              .map(entry=><div className={`event ${entry.submitter_type.toLowerCase()} request${isNew(entry.submitted_at)?' recent':''}`} key={'e'+entry.id}>
                <small><span>Employee Note</span><span className="event-tags">{isNew(entry.submitted_at)&&<span className="new-tag">★ New</span>}<span className="request-tag">Request</span></span></small>
                <span className="event-summary"><strong className="event-title">{entry.name}</strong> <span className="event-status">{entry.request_type}</span></span>
              </div>)}
            {notes
              .filter(note=>note.event_date===date&&noteMatchesFilter(note,activeFilter))
              .map(note=>{
                const category=noteCategory(note);
                const categoryClass=category==='Parent/Client Note'?'parent-note':category==='Employee Note'?'employee-note':'manager-note';
                return <div className={`event note ${categoryClass}${isNew(note.created_at)?' recent':''}`} key={'n'+note.id}>
                  <small><span>{category}</span>{isNew(note.created_at)&&<span className="event-tags"><span className="new-tag">★ New</span></span>}</small>
                  <span className="event-summary"><strong className="event-title">{note.title}</strong> <span className="event-status">{note.note_type}</span></span>
                </div>;
              })}
          </>}</div>;
        })}
      </div>
    </main>
  </Shell>;
}

function Shell({children,authenticated=false,logout}){
  return <>
    <header>
      <Brand title={`${LOCATION} Calendar`} subtitle="Success On The Spectrum"/>
      <nav className="manager-nav">
        <a href="/">Form</a>
        {authenticated&&<button className="link" onClick={logout}>Log out</button>}
      </nav>
    </header>
    {children}
  </>;
}
