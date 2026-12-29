import { NextResponse } from 'next/server';
import { timingSafeEqual, createHash } from 'node:crypto';
import { schedulerReadDb } from '../../../lib/db';
import { validDate } from '../../../lib/validate';
import { parseScheduleTime } from '../../../lib/schedule-time.mjs';
export const dynamic = 'force-dynamic';
const digest = value => createHash('sha256').update(value).digest();
const noStore = {'Cache-Control':'private, no-store'};
function authorizedScheduler(header, expected) {
  return Boolean(expected && expected.length >= 32 && header?.startsWith('Bearer ') &&
    timingSafeEqual(digest(header.slice(7)), digest(expected)));
}
export async function GET(req) {
  if (!authorizedScheduler(req.headers.get('authorization'), process.env.SCHEDULER_READ_TOKEN))
    return NextResponse.json({error:'Unauthorized'},{status:401,headers:noStore});
  const date = new URL(req.url).searchParams.get('date');
  if (!validDate(date)) return NextResponse.json({error:'Valid date required'},{status:400,headers:noStore});
  const day = ['sunday','monday','tuesday','wednesday','thursday','friday','saturday'][new Date(date+'T12:00:00Z').getUTCDay()];
  try {
    const sql = schedulerReadDb();
    const snapshot = await sql.begin(async tx => {
      await tx`set transaction isolation level repeatable read read only`;
      const rows = await tx`select id::text, schedule_kind, category, first_name, last_name,
        monday,tuesday,wednesday,thursday,friday,start_date::text,end_date::text,on_hold
        from weekly_schedules where schedule_kind in ('employee','client') order by id`;
      const entries = await tx`select id::text, submitter_type, name, request_type, to_jsonb(call_outs)->>'attendance_start' as attendance_start, to_jsonb(call_outs)->>'attendance_end' as attendance_end
        from call_outs where event_date=${date}::date order by id`;
      const notes = await tx`select id::text, title as name,note_type as request_type
        from calendar_notes where event_date=${date}::date and note_category in ('Parent/Client Note','Parent Note')
        and note_type in ('Out','Called Out','Sick Leave','PTO','Non-PTO / Out','Vacation','1/2 Day PTO','In','Appointment','Leaving Early','Coming Late','Schedule Change')`;
      const holiday = await tx`select 1 from calendar_holidays where event_date=${date}::date limit 1`;
      return {rows,entries,notes,holiday:holiday.length>0};
    });
    const people = snapshot.rows.map(row => {
      const weekly = Object.fromEntries(['monday','tuesday','wednesday','thursday','friday'].map(key=>{
        const times=parseScheduleTime(row[key]??'');
        if(!times.valid) throw new Error('Invalid source schedule');
        return [key,times.ranges.map(({start,end})=>({startTime:format(start),endTime:format(end)}))];
      }));
      const parsed = parseScheduleTime(row[day] ?? '');
      if (!parsed.valid) throw new Error('Invalid source schedule');
      return {id:row.id, kind:row.schedule_kind, weekly,category:row.category,
        firstName:row.first_name,lastName:row.last_name??'',startDate:row.start_date,endDate:row.end_date,
        onHold:Boolean(row.on_hold),ranges:parsed.ranges.map(({start,end})=>({startTime:format(start),endTime:format(end)}))};
    });
    const events = [...snapshot.entries.map(row=>({id:'request:'+row.id,kind:row.submitter_type==='Employee'?'employee':'client',
      name:row.name,requestType:row.request_type,startTime:row.attendance_start??null,endTime:row.attendance_end??null})),
      ...snapshot.notes.map(row=>({id:'note:'+row.id,kind:'client',name:row.name,requestType:row.request_type,startTime:null,endTime:null}))];
    const key=v=>String(v??'').normalize('NFKC').toLowerCase().trim().replace(/\s+/g,' ');
    for(const event of events){
      const matches=people.filter(p=>p.kind===event.kind&&key(p.firstName+' '+p.lastName)===key(event.name));
      event.personId=matches.length===1?matches[0].id:null;
      delete event.name;
    }
    return NextResponse.json({version:1,location:'LIVINGSTON',date,people,events,holiday:snapshot.holiday},{headers:noStore});
  } catch {
    return NextResponse.json({error:'Calendar availability is temporarily unavailable.'},{status:503,headers:noStore});
  }
}
function format(minutes){return String(Math.floor(minutes/60)).padStart(2,'0')+':'+String(minutes%60).padStart(2,'0')}
