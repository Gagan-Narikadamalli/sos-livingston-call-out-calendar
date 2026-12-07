// Use New York calendar dates, independent of the server's UTC timezone.
// Deletion and audit insertion are a single atomic SQL statement, safe on concurrent requests.
export async function expireEmployees(sql){
 const columns=await sql`select 1 from information_schema.columns
  where table_schema=current_schema() and table_name='weekly_schedules' and column_name='end_date'`;
 if(!columns.length)return 0;
 const rows=await sql`
  with expired as (
   delete from weekly_schedules
   where schedule_kind='employee' and end_date is not null
     and end_date < (now() at time zone 'America/New_York')::date
   returning *
  )
  insert into calendar_audit_log(action,entity_type,entity_id,summary,details,undo_data)
  select 'auto_delete','schedule',id::text,
   'Auto deletion by system: ' || concat_ws(' ',first_name,nullif(last_name,'')),
   jsonb_build_object('kind','employee','category',category,'actor','System','reason','Employment end date passed',
    'changes',jsonb_build_array('End date: ' || end_date::text,'Automatically removed by system')),
   jsonb_build_array(to_jsonb(expired))
  from expired returning id
 `;
 return rows.length;
}
