import postgres from 'postgres';
import {expireEmployees} from './expire-employees';

let sql;
let ready;

function client() {
  const url=process.env.DATABASE_URL||process.env.POSTGRES_URL||process.env.STORAGE_POSTGRES_URL;
  if(!url)throw new Error('DATABASE_URL is not configured');
  return globalThis.__sosSql||(globalThis.__sosSql=postgres(url,{ssl:'require',max:5}));
}

async function hasColumn(database,table,column){
  const rows=await database`
    select 1
    from information_schema.columns
    where table_schema=current_schema()
      and table_name=${table}
      and column_name=${column}
    limit 1
  `;
  return rows.length>0;
}

async function copyLegacyColumn(database,table,destination,candidates){
  for(const candidate of candidates){
    if(await hasColumn(database,table,candidate)){
      await database.unsafe(
        `update "${table}" set "${destination}" = "${candidate}" where "${destination}" is null and "${candidate}" is not null`,
      );
      return;
    }
  }
}

async function relaxLegacyColumns(database,table,columns){
  for(const column of columns){
    if(await hasColumn(database,table,column)){
      await database.unsafe(`alter table "${table}" alter column "${column}" drop not null`);
    }
  }
}

async function prepareCallOuts(database){
  await database`create table if not exists call_outs(id bigserial primary key,submitter_type text,name text,email text,request_type text,event_date date,reason text,request_group_id text,submitted_at timestamptz default now())`;
  await database`alter table call_outs add column if not exists submitter_type text`;
  await database`alter table call_outs add column if not exists name text`;
  await database`alter table call_outs add column if not exists email text`;
  await database`alter table call_outs add column if not exists request_type text`;
  await database`alter table call_outs add column if not exists event_date date`;
  await database`alter table call_outs add column if not exists reason text`;
  await database`alter table call_outs add column if not exists request_group_id text`;
  await database`alter table call_outs add column if not exists attendance_start text`;
  await database`alter table call_outs add column if not exists attendance_end text`;
  await database`alter table call_outs add column if not exists submitted_at timestamptz default now()`;

  await copyLegacyColumn(database,'call_outs','submitter_type',['submitted_by','submitter','role']);
  await copyLegacyColumn(database,'call_outs','name',['person_name','employee_name','full_name']);
  await copyLegacyColumn(database,'call_outs','request_type',['absence_type','type']);
  await copyLegacyColumn(database,'call_outs','event_date',['absence_date','callout_date','date']);
  await copyLegacyColumn(database,'call_outs','submitted_at',['created_at']);

  await relaxLegacyColumns(database,'call_outs',[
    'submitted_by','submitter','role','person_name','employee_name',
    'full_name','absence_type','type','absence_date','callout_date',
    'date','created_at','reason',
  ]);

  await database`
    update call_outs set
      submitter_type=coalesce(submitter_type,'Employee'),
      name=coalesce(name,'Unknown'),
      request_type=coalesce(request_type,'Called Out'),
      event_date=coalesce(event_date,submitted_at::date,current_date),
      submitted_at=coalesce(submitted_at,now())
    where submitter_type is null
       or name is null
       or request_type is null
       or event_date is null
       or submitted_at is null
  `;

  await database`create index if not exists call_outs_event_date_idx on call_outs(event_date)`;
}

async function prepareCalendarNotes(database){
  await database`create table if not exists calendar_notes(id bigserial primary key,event_date date,title text,note_type text default 'Special note',note_category text default 'Manager Note',details text,created_at timestamptz default now(),updated_at timestamptz default now())`;
  await database`alter table calendar_notes add column if not exists event_date date`;
  await database`alter table calendar_notes add column if not exists title text`;
  await database`alter table calendar_notes add column if not exists note_type text default 'Special note'`;
  await database`alter table calendar_notes add column if not exists note_category text default 'Manager Note'`;
  await database`alter table calendar_notes add column if not exists details text`;
  await database`alter table calendar_notes add column if not exists created_at timestamptz default now()`;
  await database`alter table calendar_notes add column if not exists updated_at timestamptz default now()`;
  await database`alter table calendar_notes add column if not exists recurrence_id bigint`;

  await database`create table if not exists note_recurrences(
    id bigserial primary key,
    title text not null,
    note_type text not null,
    note_category text not null default 'Manager Note',
    details text,
    start_date date not null,
    end_date date,
    weekdays text not null,
    ongoing boolean not null default false,
    active boolean not null default true,
    stopped_at timestamptz,
    created_at timestamptz default now(),
    updated_at timestamptz default now()
  )`;

  await database`create table if not exists note_recurrence_exceptions(
    recurrence_id bigint not null,
    event_date date not null,
    created_at timestamptz default now(),
    primary key(recurrence_id,event_date)
  )`;

  await database`update calendar_notes set note_category='Parent/Client Note' where note_category='Parent Note'`;
  await copyLegacyColumn(database,'calendar_notes','event_date',['note_date','date']);
  await copyLegacyColumn(database,'calendar_notes','title',['person_name','name']);
  await copyLegacyColumn(database,'calendar_notes','note_type',['type']);
  await copyLegacyColumn(database,'calendar_notes','details',['note','reason']);
  await relaxLegacyColumns(database,'calendar_notes',[
    'note_date','date','person_name','name','type','note','reason','details',
  ]);

  await database`
    update calendar_notes set
      event_date=coalesce(event_date,created_at::date,current_date),
      title=coalesce(title,'Manager note'),
      note_type=coalesce(note_type,'Special note'),
      note_category=coalesce(note_category,'Manager Note'),
      created_at=coalesce(created_at,now()),
      updated_at=coalesce(updated_at,created_at,now())
    where event_date is null
       or title is null
       or note_type is null
       or note_category is null
       or created_at is null
       or updated_at is null
  `;

  await database`
    delete from calendar_notes
    where id in(
      select id from(
        select id,
          row_number() over(
            partition by recurrence_id,event_date
            order by updated_at desc nulls last,id desc
          ) as duplicate_rank
        from calendar_notes
        where recurrence_id is not null
      ) duplicates
      where duplicate_rank>1
    )
  `;

  await database`create index if not exists calendar_notes_event_date_idx on calendar_notes(event_date)`;
  await database`create unique index if not exists calendar_notes_recurrence_date_unique on calendar_notes(recurrence_id,event_date) where recurrence_id is not null`;
  await database`create index if not exists note_recurrences_window_idx on note_recurrences(start_date,end_date,active)`;
  await database`create index if not exists note_recurrence_exceptions_date_idx on note_recurrence_exceptions(event_date)`;
}

async function prepareCalendarAuditLog(database){
 await database`create table if not exists calendar_audit_log(id bigserial primary key,action text not null,entity_type text not null,entity_id text,summary text not null,details jsonb not null default '{}'::jsonb,undo_data jsonb,created_at timestamptz not null default now(),undone_at timestamptz)`;
 await database`create index if not exists calendar_audit_log_created_idx on calendar_audit_log(created_at desc,id desc)`;
}

async function prepareCalendarHolidays(database){
  await database`create table if not exists calendar_holidays(
    event_date date primary key,
    created_at timestamptz default now(),
    updated_at timestamptz default now()
  )`;
  await database`alter table calendar_holidays add column if not exists holiday_name text not null default ''`;
}

export async function db(){
  sql=sql||client();
  if(!ready){
    ready=(async()=>{
      await sql.begin(async transaction=>{
        await transaction`select pg_advisory_xact_lock(734682901)`;
        await prepareCallOuts(transaction);
        await prepareCalendarNotes(transaction);
        await prepareCalendarHolidays(transaction);
        await prepareCalendarAuditLog(transaction);
      });
    })().catch(error=>{
      ready=undefined;
      throw error;
    });
  }
  await ready;
  await expireEmployees(sql);
  return sql;
}

// Dedicated scheduler availability reads do not run migrations or expire roster rows.
export function schedulerReadDb(){ return client(); }
