import {withApiErrors} from '../../../lib/api';
import {NextResponse} from 'next/server';
import {authorized} from '../../../lib/auth';
import {db} from '../../../lib/db';
import {writeAudit} from '../../../lib/audit-log';
import {validDate,validMonth} from '../../../lib/validate';

const no=()=>NextResponse.json({error:'Unauthorized'},{status:401});
const namesFromRows=rows=>Object.fromEntries(rows.filter(row=>row.holiday_name).map(row=>[row.event_date,row.holiday_name]));

async function handleGET(req){
  const url=new URL(req.url);
  const month=url.searchParams.get('month');
  const start=url.searchParams.get('start');
  const end=url.searchParams.get('end');
  const sql=await db();

  if(month){
    if(!validMonth(month))return NextResponse.json({error:'Invalid month'},{status:400});
    const rows=await sql`
      select event_date::text,holiday_name
      from calendar_holidays
      where event_date>=${month+'-01'}::date
        and event_date<(${month+'-01'}::date+interval '1 month')
      order by event_date
    `;
    return NextResponse.json({month,dates:rows.map(row=>row.event_date),names:namesFromRows(rows)});
  }

  if(!validDate(start||'')||!validDate(end||'')||start>end){
    return NextResponse.json({error:'Choose a valid start and end date.'},{status:400});
  }

  const rows=await sql`
    select event_date::text,holiday_name
    from calendar_holidays
    where event_date>=${start} and event_date<=${end}
    order by event_date
  `;
  return NextResponse.json({dates:rows.map(row=>row.event_date),names:namesFromRows(rows)});
}

async function handlePUT(req){
  if(!authorized(req))return no();

  const body=await req.json();
  const month=String(body.month||'');
  if(!validMonth(month))return NextResponse.json({error:'Choose a valid month.'},{status:400});
  if(!Array.isArray(body.dates))return NextResponse.json({error:'Choose the holiday dates for this month.'},{status:400});

  const dates=[...new Set(body.dates.map(value=>String(value||'').trim()))].sort();
  if(dates.length>31||dates.some(date=>!validDate(date)||!date.startsWith(month+'-'))){
    return NextResponse.json({error:'Holiday dates must be valid dates within the selected month.'},{status:400});
  }

  const supplied=body.names;
  if(supplied!==undefined&&(supplied===null||typeof supplied!=='object'||Array.isArray(supplied)||Object.entries(supplied).some(([date,name])=>!dates.includes(date)||typeof name!=='string'||name.trim().length>100))){
    return NextResponse.json({error:'Holiday names must be 100 characters or fewer and belong to selected dates.'},{status:400});
  }
  const sql=await db();
  const names=await sql.begin(async transaction=>{
    await transaction`select pg_advisory_xact_lock(734682905, ${Number(month.replace('-',''))})`;
    const previous=await transaction`select event_date::text,holiday_name from calendar_holidays where event_date>=${month+'-01'}::date and event_date<(${month+'-01'}::date+interval '1 month') order by event_date`;
    const previousDates=previous.map(row=>row.event_date),previousNames=namesFromRows(previous);
    const nextNames=Object.fromEntries(dates.map(date=>[date,(supplied===undefined?previousNames[date]:supplied[date])||'']).map(([date,name])=>[date,name.trim()]).filter(([,name])=>name));
    await transaction`delete from calendar_holidays where event_date>=${month+'-01'}::date and event_date<(${month+'-01'}::date+interval '1 month')`;
    for(const eventDate of dates)await transaction`insert into calendar_holidays(event_date,holiday_name) values(${eventDate},${nextNames[eventDate]||''})`;
    if(JSON.stringify(previousDates)!==JSON.stringify(dates)||JSON.stringify(previousNames)!==JSON.stringify(nextNames)){
      const describe=(list,labels)=>list.map(date=>labels[date]?date+' — '+labels[date]:date).join(', ')||'None';
      await writeAudit(transaction,{action:'edit',entityType:'holiday',summary:`Updated calendar holidays for ${month}`,details:{month,before:previousDates,after:dates,previousNames,names:nextNames,changes:['Before: '+describe(previousDates,previousNames),'After: '+describe(dates,nextNames)]}});
    }
    return nextNames;
  });
  return NextResponse.json({ok:true,month,dates,names});
}

export const GET=withApiErrors(handleGET);
export const PUT=withApiErrors(handlePUT);
