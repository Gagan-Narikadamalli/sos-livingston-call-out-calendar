import {withApiErrors} from '../../../lib/api';
import {NextResponse} from 'next/server';
import {authorized} from '../../../lib/auth';
import {db} from '../../../lib/db';
import {writeAudit} from '../../../lib/audit-log';
import {findHolidayDates,holidayConflictMessage} from '../../../lib/holidays';
import {ensureRecurrenceExceptions,stopOngoingRecurrenceIfCurrentMonthEmpty} from '../../../lib/note-recurrence';
import {validateEntry,validDate,validMonth} from '../../../lib/validate';

const no=()=>NextResponse.json({error:'Unauthorized'},{status:401});
const iso=date=>date.toISOString().slice(0,10);

function easternCalendarDate(now=new Date()){
  const parts=new Intl.DateTimeFormat('en-US',{
    timeZone:'America/New_York',
    year:'numeric',
    month:'2-digit',
    day:'2-digit',
  }).formatToParts(now);
  const year=Number(parts.find(part=>part.type==='year')?.value);
  const month=Number(parts.find(part=>part.type==='month')?.value);
  const day=Number(parts.find(part=>part.type==='day')?.value);
  return new Date(Date.UTC(year,month-1,day));
}

async function handleGET(req){
  if(!authorized(req))return no();
  const sql=await db();
  const month=new URL(req.url).searchParams.get('month');
  if(!validMonth(month))return NextResponse.json({error:'Invalid month'},{status:400});

  const rows=await sql`
    select id,submitter_type,name,email,request_type,event_date::text,
      reason,request_group_id,submitted_at,attendance_start,attendance_end
    from call_outs
    where event_date>=(${month+'-01'})::date
      and event_date<((${month+'-01'})::date+interval '1 month')
    order by event_date,submitted_at
  `;
  return NextResponse.json(rows);
}


function attendanceTimes(body){
  const start=String(body.attendance_start??'').trim(),end=String(body.attendance_end??'').trim();
  const valid=t=>/^([01]\d|2[0-3]):[0-5]\d$/.test(t);
  if(!start&&!end)return {start:null,end:null};
  if(!valid(start)||!valid(end)||start>=end)return null;
  return {start,end};
}
async function handlePOST(req){
  if(!authorized(req))return no();
  const b=await req.json(),v=validateEntry(b,{enforceAdvance:false,allowParent:true}),times=attendanceTimes(b);
  if(typeof v==='string')return NextResponse.json({error:v},{status:400});
  if(!times)return NextResponse.json({error:'Choose a valid attendance start and end time.'},{status:400});
  const sql=await db();
  const blocked=await findHolidayDates(sql,[v.event_date]);
  if(blocked.length)return NextResponse.json({error:holidayConflictMessage(blocked)},{status:400});
  const rows=await sql`insert into call_outs(submitter_type,name,email,request_type,event_date,reason,attendance_start,attendance_end)
    values(${v.submitter_type},${v.name},${v.email||null},${v.request_type},${v.event_date},${v.reason||''},${times.start},${times.end}) returning id`;
  await writeAudit(sql,{action:'add',entityType:'call_out',entityId:rows[0].id,summary:'Added manager attendance request',details:{date:v.event_date,requestType:v.request_type}});
  return NextResponse.json({ok:true});
}

async function handlePATCH(req){
  if(!authorized(req))return no();
  const b=await req.json();
  const v=validateEntry(b,{enforceAdvance:false,allowParent:true});
  const times=attendanceTimes(b);
  if(!times)return NextResponse.json({error:'Choose a valid attendance start and end time.'},{status:400});
  if(typeof v==='string')return NextResponse.json({error:v},{status:400});

  const sql=await db();
  const existing=await sql`select * from call_outs where id=${b.id}`;
  if(!existing.length)return NextResponse.json({error:'Record not found'},{status:404});

  if(existing[0].event_date!==v.event_date){
    const blockedDates=await findHolidayDates(sql,[v.event_date]);
    if(blockedDates.length){
      return NextResponse.json({error:holidayConflictMessage(blockedDates)},{status:400});
    }
  }

  const rows=await sql`
    update call_outs
    set submitter_type=${v.submitter_type},name=${v.name},email=${v.email||null},
        request_type=${v.request_type},event_date=${v.event_date},reason=${v.reason||''},attendance_start=${times.start},attendance_end=${times.end}
    where id=${b.id}
    returning id
  `;
  if(!rows.length)return NextResponse.json({error:'Record not found'},{status:404});
  const after=await sql`select * from call_outs where id=${b.id}`;
  await writeAudit(sql,{action:'edit',entityType:'call_out',entityId:b.id,summary:`Edited calendar call-out: ${v.name} — ${v.request_type}`,details:{before:existing[0],after:after[0]||null}});
  return NextResponse.json({ok:true});
}

async function handleDELETE(req){
  if(!authorized(req))return no();
  const sql=await db();
  const url=new URL(req.url);
  const rawId=url.searchParams.get('id');

  if(rawId){
    const id=Number(rawId);
    if(!Number.isInteger(id)||id<1)return NextResponse.json({error:'Invalid record.'},{status:400});
    const before=await sql`select * from call_outs where id=${id}`;
    const rows=await sql`delete from call_outs where id=${id} returning id`;
    if(rows.length)await writeAudit(sql,{action:'delete',entityType:'call_out',entityId:id,summary:`Deleted calendar call-out: ${before[0]?.name||'Unknown'}`,details:{before:before[0]||null}});
    return NextResponse.json({deleted:rows.length});
  }

  const mode=url.searchParams.get('mode')||'custom';
  let start=url.searchParams.get('start');
  let end=url.searchParams.get('end');
  const today=easternCalendarDate();

  if(mode==='previous-month'){
    start=iso(new Date(Date.UTC(today.getUTCFullYear(),today.getUTCMonth()-1,1)));
    end=iso(new Date(Date.UTC(today.getUTCFullYear(),today.getUTCMonth(),0)));
  }else if(mode==='previous-week'){
    const lastSaturday=new Date(today);
    lastSaturday.setUTCDate(today.getUTCDate()-today.getUTCDay()-1);
    const lastSunday=new Date(lastSaturday);
    lastSunday.setUTCDate(lastSaturday.getUTCDate()-6);
    start=iso(lastSunday);
    end=iso(lastSaturday);
  }else if(mode!=='custom'){
    return NextResponse.json({error:'Choose a valid deletion option.'},{status:400});
  }

  if(!validDate(start||'')||!validDate(end||'')||start>end){
    return NextResponse.json({error:'Select a valid start and end date.'},{status:400});
  }

  await ensureRecurrenceExceptions(sql);
  const result=await sql.begin(async transaction=>{
    const recurrenceRows=await transaction`
      select distinct r.id as recurrence_id
      from note_recurrences r
      cross join generate_series(${start}::date,${end}::date,interval '1 day') as day
      where day::date>=r.start_date
        and (r.end_date is null or day::date<=r.end_date)
        and extract(dow from day)::int=any(string_to_array(r.weekdays,',')::int[])
    `;

    await transaction`
      insert into note_recurrence_exceptions(recurrence_id,event_date)
      select r.id,day::date
      from note_recurrences r
      cross join generate_series(${start}::date,${end}::date,interval '1 day') as day
      where day::date>=r.start_date
        and (r.end_date is null or day::date<=r.end_date)
        and extract(dow from day)::int=any(string_to_array(r.weekdays,',')::int[])
      on conflict(recurrence_id,event_date) do nothing
    `;

    const callOutSnapshots=await transaction`delete from call_outs where event_date>=${start} and event_date<=${end} returning *`;
    const noteSnapshots=await transaction`delete from calendar_notes where event_date>=${start} and event_date<=${end} returning *`;
    if(callOutSnapshots.length)await writeAudit(transaction,{action:'delete',entityType:'call_out',summary:`Bulk deleted ${callOutSnapshots.length} calendar call-outs`,details:{count:callOutSnapshots.length,start,end}});
    if(noteSnapshots.length)await writeAudit(transaction,{action:'delete',entityType:'calendar_note',summary:`Bulk deleted ${noteSnapshots.length} calendar notes`,details:{count:noteSnapshots.length,start,end}});
    const callOuts=callOutSnapshots.map(row=>({id:row.id}));
    const notes=noteSnapshots.map(row=>({id:row.id}));

    return {
      callOuts:callOuts.length,
      managerNotes:notes.length,
      recurrenceIds:recurrenceRows.map(row=>row.recurrence_id),
    };
  });

  let autoStoppedSeries=0;
  for(const recurrenceId of result.recurrenceIds){
    if(await stopOngoingRecurrenceIfCurrentMonthEmpty(sql,recurrenceId))autoStoppedSeries+=1;
  }

  return NextResponse.json({
    callOuts:result.callOuts,
    managerNotes:result.managerNotes,
    deleted:result.callOuts+result.managerNotes,
    autoStoppedSeries,
    start,
    end,
  });
}

export const GET=withApiErrors(handleGET);
export const POST=withApiErrors(handlePOST);
export const PATCH=withApiErrors(handlePATCH);
export const DELETE=withApiErrors(handleDELETE);
