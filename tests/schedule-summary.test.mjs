import assert from 'node:assert/strict';
import {test} from 'node:test';
import {hasScheduledHours,qualifiesForCoverage,summarizeSchedules,averageDailyMetrics,averageBtShortage,averageCoverageBalance,futureBtShortage,weeklyHourMetrics,cappedWeeklyStaffMinutes,invalidScheduleEntries} from '../lib/schedule-summary.mjs';
import {parseScheduleTime,normalizedScheduleTime,serializeRanges} from '../lib/schedule-time.mjs';
test('blank/off days are not availability; malformed times are flagged',()=>{
 for(const value of ['',null,'  ','Off','N/A','—','---','PTO','not working'])assert.equal(hasScheduledHours(value),false);
 for(const value of ['8:12:00','3:30-5:5:30','9:75-5','25:00-26:00','09:00 AM - 08:00 AM','09:00 AM - '])assert.equal(parseScheduleTime(value).valid,false,value);
});
test('held staff and clients stay out of roster, coverage, hours, forecasts and invalid entries',()=>{
 const employees=[
  {id:1,category:'BT',monday:'9-5',tuesday:'9-5',wednesday:'9-5',thursday:'9-5',friday:'9-5'},
  {id:2,category:'BT',on_hold:true,monday:'9-5',tuesday:'9-5',wednesday:'9-5',thursday:'9-5',friday:'9-5'},
  {id:3,category:'Intern',on_hold:true,monday:'bad'}
 ];
 const clients=[
  {id:4,category:'Client/Kid',monday:'9-5'},
  {id:5,category:'Client/Kid',on_hold:true,monday:'9-5'},
  {id:6,category:'Home Client',on_hold:true,monday:'bad'}
 ];
 const days=summarizeSchedules(employees,clients);
 assert.deepEqual([days[0].employees,days[0].clients,days[0].bt,days[0].coverageClients],[1,1,1,1]);
 assert.equal(days[0].staffMinutes,480);
 assert.equal(days[0].clientMinutes,480);
 assert.equal(cappedWeeklyStaffMinutes(employees),40*60);
 assert.equal(weeklyHourMetrics(days,employees).staffMinutes,40*60);
 assert.deepEqual(invalidScheduleEntries(employees,clients),[]);
 assert.equal(futureBtShortage(employees,clients,{startDate:'2026-11-01',periodDays:7}).days[0].staff,1);
});

test('legacy business times become correct explicit AM/PM ranges',()=>{
 for(const [raw,hours] of [['8-4',8],['09:00 -5:00',8],['8:30-12:30',4],['12:00 - 5:00',5],['4:15-6:30',2.25],['9:30 to 4:00',6.5],['08:00-17:00',9],['9 AM - 5 PM',8],['1-5 PM',4],['9 AM-5',8],['6:30-12:30',6],['6:00-5 PM',11]]){
  const time=parseScheduleTime(raw);assert.equal(time.valid,true,raw);assert.equal(time.minutes,hours*60,raw);
  assert.equal(parseScheduleTime(normalizedScheduleTime(raw)).minutes,time.minutes);
 }
 assert.equal(normalizedScheduleTime('8-4'),'08:00 AM - 04:00 PM');
});
test('multiple shifts total only entered hours and reject overlapping ranges',()=>{
 assert.equal(parseScheduleTime('9-12,1-5').minutes,420);
 assert.equal(parseScheduleTime('09:00 AM - 12:00 PM; 01:00 PM - 05:00 PM').minutes,420);
 assert.equal(parseScheduleTime('9-12;10-1').valid,false);
 assert.equal(parseScheduleTime(serializeRanges([{start:'08:15',end:'16:45'}])).minutes,510);
 assert.equal(parseScheduleTime(serializeRanges([{start:'08:15',end:''}])).valid,false);
});
test('BT-only excludes BCBAs and interns; second calculation adds interns; home clients excluded',()=>{
 const employees=[...Array.from({length:10},()=>({category:'Employee',monday:'9-5'})),{category:'BCBA',monday:'9-5'},{category:'Intern',monday:'9-5'}];
 const clients=[...Array.from({length:10},()=>({category:'Client/Kid',monday:'9-5'})),...Array.from({length:20},()=>({category:'Home Client',monday:'9-5'}))];
 const row=summarizeSchedules(employees,clients)[0];
 assert.deepEqual([row.bt,row.bcba,row.interns,row.clients],[10,1,1,10]);
 assert.deepEqual(row.btOnly,{staff:10,callOuts:1,remaining:9,shortage:1,surplus:0});
 assert.deepEqual(row.withInterns,{staff:11,callOuts:2,remaining:9,shortage:1,surplus:0});
 assert.equal(row.btMinutes,4800);assert.equal(row.staffMinutes,5760);
});
test('BCBA remains zero when absent; daily staffing and hours follow saved days',()=>{
 const days=summarizeSchedules([{category:'BT',monday:'8-4',tuesday:'off'},{category:'Intern',monday:'9-12',friday:'1-5'}],[{monday:'9-5'}]);
 assert.equal(days[0].bcba,0);assert.equal(days[1].employees,0);assert.equal(days[4].interns,1);assert.equal(days[0].staffMinutes,660);
});
test('average BT shortage averages all five weekdays including zeros, without offsetting shortages by surplus',()=>{
 const days=summarizeSchedules([{monday:'9-5'}],[{monday:'9-5',tuesday:'9-5'},{tuesday:'9-5'}]);
 assert.equal(averageBtShortage(days),0.6);assert.equal(averageBtShortage([]),0);
 assert.equal(summarizeSchedules([],[])[0].btOnly.callOuts,0);
 assert.equal(summarizeSchedules([],[{monday:'9-5'}])[0].btOnly.shortage,1);
});
test('bad saved entries are excluded and listed for correction',()=>{
 const employees=[{id:1,first_name:'Staff',monday:'8:12:00'}];
 const clients=[{id:2,first_name:'Client',monday:'8-4'},{id:3,category:'Home Client',monday:'bad'}];
 assert.equal(summarizeSchedules(employees,clients)[0].employees,0);
 assert.deepEqual(invalidScheduleEntries(employees,clients),[{id:1,name:'Staff',day:'monday',value:'8:12:00'}]);
});

test('client hours total split shifts by day, excluding home, blank and malformed entries',()=>{
 const days=summarizeSchedules([], [{category:'Client/Kid',monday:'9-12;1-5',tuesday:'8-4'}, {category:'Client/Kid',monday:'8:30-12:30'}, {category:'Home Client',monday:'9-5'}, {category:'Client/Kid',monday:'bad',tuesday:''}]);
 assert.equal(days[0].clientMinutes,660);
 assert.equal(days[1].clientMinutes,480);
 assert.equal(days[2].clientMinutes,0);
 assert.equal(days.reduce((total,day)=>total+day.clientMinutes,0),1140);
});

test('daily averages include all five days and every count and hours column',()=>{
 const days=summarizeSchedules([{category:'Employee',monday:'8-4'},{category:'Intern',monday:'9-12',tuesday:'9-12'}],[{monday:'8-4',tuesday:'8-4'}]);
 assert.deepEqual(averageDailyMetrics(days),{bt:0.2,bcba:0,interns:0.4,clients:0.4,btMinutes:96,bcbaMinutes:0,internMinutes:72,staffMinutes:168,clientMinutes:192});
 assert.equal(averageDailyMetrics([]).staffMinutes,0);
});

test('four-hour minimum applies to staff and clients for coverage only',()=>{
 for(const value of ['', '8-11', '08:00 AM - 11:59 AM', 'bad'])assert.equal(qualifiesForCoverage(value),false);
 assert.equal(qualifiesForCoverage('8-12'),true);
 assert.equal(qualifiesForCoverage('9-11;1-3'),true);
 const employees=[{category:'Employee',monday:'8-12',tuesday:'8-11'},{category:'Employee',monday:'8-11'},{category:'Intern',monday:'8-12'},{category:'Intern',monday:'8-11'},{category:'BCBA',monday:'8-5'}];
 const clients=[{monday:'8-12',tuesday:'8-11'},{monday:'8-12'},{monday:'8-11'},{category:'Home Client',monday:'8-5'}];
 const days=summarizeSchedules(employees,clients),monday=days[0];
 assert.equal(monday.employees,5);assert.equal(monday.clients,3);
 assert.equal(monday.staffMinutes,1380);assert.equal(monday.clientMinutes,660);
 assert.equal(monday.coverageClients,2);
 assert.deepEqual(monday.btOnly,{staff:1,callOuts:1,remaining:0,shortage:2,surplus:0});
 assert.deepEqual(monday.withInterns,{staff:2,callOuts:1,remaining:1,shortage:1,surplus:0});
 assert.equal(days[1].btOnly.staff,0);assert.equal(days[1].coverageClients,0);assert.equal(days[1].btOnly.shortage,0);
 assert.equal(averageBtShortage(days),0.4);
});

test('Manager/HR contributes to staff hours and roster but not BT or intern coverage',()=>{
 const row=summarizeSchedules([{category:'Manager/HR',monday:'8-4'},{category:'HR',monday:'8-4'},{category:'Employee',monday:'8-4'}],[{monday:'8-4'}])[0];
 assert.equal(row.employees,3);assert.equal(row.staffMinutes,1440);assert.equal(row.bt,1);
 assert.equal(row.btOnly.staff,1);assert.equal(row.withInterns.staff,1);
});

test('weekly supervision is 20% of in-center client hours and combined/ratio metrics use saved totals',()=>{
 const employees=[{category:'Employee',monday:'9-5'},{category:'Intern',monday:'9-12'}];
 const days=summarizeSchedules(employees,[
  {category:'Client/Kid',monday:'9-5'},
  {category:'Home Client',monday:'9-5'}
 ]);
 const hours=weeklyHourMetrics(days,employees);
 assert.equal(hours.staffMinutes,660);
 assert.equal(hours.clientMinutes,480);
 assert.equal(hours.supervisorMinutes,96);
 assert.equal(hours.clientAndSupervisorMinutes,576);
 assert.equal(hours.combinedToStaffRatio,576/660);
});
test('supervisor and ratio metrics preserve partial hours and handle zero staff safely',()=>{
 assert.deepEqual(weeklyHourMetrics([{staffMinutes:660,clientMinutes:505}],[{monday:'08:00 AM - 07:00 PM'}]),{
  staffMinutes:660,clientMinutes:505,supervisorMinutes:101,clientAndSupervisorMinutes:606,combinedToStaffRatio:606/660
 });
 assert.deepEqual(weeklyHourMetrics([],[]),{
  staffMinutes:0,clientMinutes:0,supervisorMinutes:0,clientAndSupervisorMinutes:0,combinedToStaffRatio:null
 });
 assert.equal(weeklyHourMetrics([{staffMinutes:0,clientMinutes:480}],[]).combinedToStaffRatio,null);
});

test('staff weekly calculation caps each employee at 40h across all five days, not per day',()=>{
 const employees=[
  {category:'Employee',monday:'8-5',tuesday:'8-5',wednesday:'8-5',thursday:'8-5',friday:'8-5'}, // 45h => 40h
  {category:'BCBA',monday:'9-4',tuesday:'9-4',wednesday:'9-4',thursday:'9-4',friday:'9-4'}, // 35h => 35h
  {category:'Intern',monday:'9-5',tuesday:'9-5',wednesday:'9-5',thursday:'9-5',friday:'9-5'}, // 40h => 40h
  {category:'Manager/HR',monday:'9-5'} // 8h => 8h
 ];
 const days=summarizeSchedules(employees,[{category:'Client/Kid',monday:'9-5'}]);
 assert.equal(days.reduce((total,day)=>total+day.staffMinutes,0),128*60);
 assert.equal(cappedWeeklyStaffMinutes(employees),123*60);
 const weekly=weeklyHourMetrics(days,employees);
 assert.equal(weekly.staffMinutes,123*60);
 assert.equal(weekly.clientMinutes,8*60);
 assert.equal(weekly.supervisorMinutes,96);
 assert.equal(weekly.combinedToStaffRatio,576/(123*60));
});
test('45 hours count as 40, 35 stays 35 and split-shift minutes are respected',()=>{
 const employees=[{monday:'8-12;1-6',tuesday:'8-5',wednesday:'8-5',thursday:'8-5',friday:'8-5'},
                  {monday:'9-4',tuesday:'9-4',wednesday:'9-4',thursday:'9-4',friday:'9-4'}];
 assert.equal(cappedWeeklyStaffMinutes(employees),75*60);
 assert.equal(cappedWeeklyStaffMinutes([{monday:'8-12;1-6'}]),9*60);
 assert.equal(cappedWeeklyStaffMinutes([{monday:'bad',tuesday:'8-4'}]),8*60);
});

test('future BT shortage counts all hires active at the end of the 30-day window and rounds to a whole person',()=>{
 const weekdays={monday:'9-5',tuesday:'9-5',wednesday:'9-5',thursday:'9-5',friday:'9-5'};
 const employees=[
  ...Array.from({length:10},()=>({category:'Employee',...weekdays})),
  {category:'Employee',start_date:'2026-11-15',...weekdays},
  {category:'Employee',start_date:'2026-11-22',...weekdays}
 ];
 const clients=Array.from({length:11},()=>({category:'Client/Kid',...weekdays}));
 const forecast=futureBtShortage(employees,clients,{startDate:'2026-11-01',periodDays:30});
 assert.equal(forecast.projectionDate,'2026-11-30');
 assert.equal(forecast.shortage,1);
 assert.equal(forecast.weekdayCount,5);
 assert.ok(forecast.days.every(day=>day.staff===12&&day.callOuts===2&&day.remaining===10&&day.shortage===1));
});
test('future BT projection excludes staff and clients whose end dates have passed',()=>{
 const weekdays={monday:'9-5',tuesday:'9-5',wednesday:'9-5',thursday:'9-5',friday:'9-5'};
 const employees=[
  ...Array.from({length:10},(_,index)=>({category:'Employee',...(index===0?{end_date:'2026-11-29'}:{}),...weekdays})),
  {category:'Employee',start_date:'2026-11-15',...weekdays}
 ];
 const clients=[
  ...Array.from({length:11},(_,index)=>({category:'Client/Kid',...(index===0?{end_date:'2026-11-29'}:{}),...weekdays}))
 ];
 const forecast=futureBtShortage(employees,clients,{startDate:'2026-11-01',periodDays:30});
 assert.ok(forecast.days.every(day=>day.staff===10&&day.clients===10));
 assert.equal(forecast.shortage,1);
});
test('future BT projection rounds the projected five-day average to the nearest whole person',()=>{
 const employees=[{category:'Employee',monday:'9-5',tuesday:'9-5',wednesday:'9-5'}];
 const clients=[{monday:'9-5'},{tuesday:'9-5'},{wednesday:'9-5'}];
 const forecast=futureBtShortage(employees,clients,{startDate:'2026-11-01',periodDays:30});
 assert.equal(forecast.days.reduce((sum,day)=>sum+day.shortage,0)/5,0.6);
 assert.equal(forecast.shortage,1);
});

test('net coverage cards distinguish shortages, surpluses and balance using all weekdays',()=>{
 const weekdays={monday:'9-5',tuesday:'9-5',wednesday:'9-5',thursday:'9-5',friday:'9-5'};
 const staff=[...Array.from({length:3},()=>({category:'BT',...weekdays})),{category:'Intern',...weekdays},{category:'BCBA',...weekdays}];
 const clients=Array.from({length:3},()=>({...weekdays}));
 assert.equal(averageCoverageBalance(summarizeSchedules(staff,clients)),-1);
 assert.equal(averageCoverageBalance(summarizeSchedules(staff,clients),'withInterns'),0);
 assert.equal(averageCoverageBalance(summarizeSchedules(staff,clients.slice(0,1))),1);
 assert.equal(averageCoverageBalance([{btOnly:{surplus:2,shortage:0}},{btOnly:{surplus:0,shortage:1}}]),0.5);
 assert.equal(averageCoverageBalance([]),0);
});
test('forecast uses roster active on projection date including new starters, excluding later starters, expired and held staff',()=>{
 const weekdays={monday:'9-5',tuesday:'9-5',wednesday:'9-5',thursday:'9-5',friday:'9-5'};
 const staff=[{...weekdays},{...weekdays,start_date:'2027-01-05'},{...weekdays,start_date:'2027-01-06'},{...weekdays,end_date:'2027-01-04'},{...weekdays,on_hold:true},{...weekdays,end_date:'2027-01-05'}];
 const result=futureBtShortage(staff,[{...weekdays}],{startDate:'2026-12-07',periodDays:30});
 assert.equal(result.projectionDate,'2027-01-05');
 assert.ok(result.days.every(day=>day.staff===3));
 assert.equal(result.balance,1);
});
