'use client';

import {useState} from 'react';

const palette={
  employee:['#dff5e7','#174b30'],parent:['#e0eaff','#164488'],manager:['#fff1c9','#755200'],
  holiday:['#243548','#ffffff'],named:['#712d91','#ffffff'],date:['#eef4fa','#17305e']
};

function cardData(card){
  const text=selector=>card.querySelector(selector)?.textContent.trim()||'';
  const category=card.matches('.parent-note,.parent')?'parent':card.matches('.manager-note')?'manager':'employee';
  const heading=text('small > span:first-child');
  const summary=[text('.event-title'),text('.event-status')].filter(Boolean).join(' - ');
  return {category,lines:[heading,summary].filter(Boolean)};
}


// Each event occupies a single colored Excel cell with internal line breaks.
export function clipboardTable(rows){
  const table=document.createElement('table');
  // Size each copied column for its longest summary. Very long text can wrap
  // within the same cell without adding any hard breaks to the summary.
  const widths=[];
  const measure=document.createElement('canvas').getContext('2d');
  if(measure)measure.font='bold 10pt Arial';
  for(const row of rows)row.forEach((item,column)=>{
    if(!item||item.lines.length<2)return;
    const pixels=measure?.measureText(item.lines[1]).width??item.lines[1].length*8;
    widths[column]=Math.max(widths[column]||180,Math.min(540,Math.ceil(pixels*0.75)+20));
  });
  const plain=rows.map(row=>{
    const tr=table.insertRow();
    return row.map((item,column)=>{
      const cell=tr.insertCell();
      const width=widths[column]||180;
      cell.style.width=width+'pt';
      if(!item)return '';
      const [background,color]=palette[item.category];
      cell.setAttribute('bgcolor',background);
      cell.setAttribute('style',`background-color:${background};color:${color};vertical-align:top;white-space:normal;font:10pt Arial;width:${width}pt;overflow-wrap:anywhere;mso-number-format:"@"`);
      const lines=item.lines.map(value=>value.replace(/\s+/g,' ').trim());
      lines.forEach((line,index)=>{
        if(index){
          const lineBreak=document.createElement('br');
          lineBreak.setAttribute('style','mso-data-placement:same-cell');
          cell.append(lineBreak);
        }
        const content=document.createElement(index===1?'b':'span');
        content.textContent=line;
        cell.append(content);
      });
      const value=lines.join('\n');
      const safe=/^[=+@-]/.test(value)?"'"+value:value;
      return /["\n]/.test(safe)?'"'+safe.replaceAll('"','""')+'"':safe;
    }).join('\t');
  }).join('\r\n');
  return {'text/html':table.outerHTML,'text/plain':plain};
}

export function monthRows(calendar,month,selectionRange){
  const rows=[['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].map(day=>({category:'date',lines:[day]}))];
  const days=Array.from(calendar.querySelectorAll('.day'));
  const included=element=>!selectionRange||selectionRange.intersectsNode(element);
  for(let start=0;start<days.length;start+=7){
    const week=Array.from({length:7},(_,offset)=>{
      const day=days[start+offset];
      if(!day?.dataset.day||!included(day))return [];
      const items=[{category:'date',lines:[month+'-'+day.dataset.day.padStart(2,'0')]}];
      const holiday=day.querySelector('.holiday-label');
      if(holiday&&included(holiday))items.push({category:holiday.matches('.named')?'named':'holiday',lines:[holiday.textContent]});
      return items.concat(Array.from(day.querySelectorAll('.event')).filter(included).map(cardData));
    });
    for(let index=0;index<Math.max(...week.map(day=>day.length));index++){
      rows.push(week.map(day=>day[index]));
    }
  }
  return rows;
}

export function copySelectedCards(event){
  const selection=window.getSelection();
  const calendar=event.currentTarget;
  if(!selection?.rangeCount||selection.isCollapsed||!event.clipboardData||
    !calendar.contains(selection.anchorNode)||!calendar.contains(selection.focusNode))return;
  const range=selection.getRangeAt(0);
  const selected=element=>range.intersectsNode(element);
  const cards=Array.from(calendar.querySelectorAll('.event')).filter(selected);
  if(!cards.length||cards.some(card=>!selected(card.querySelector('small'))||!selected(card.querySelector('.event-status'))))return;
  const spansDates=cards[0].closest('.day')!==cards[cards.length-1].closest('.day');
  const formats=clipboardTable(spansDates?monthRows(calendar,calendar.dataset.month,range):cards.map(card=>[cardData(card)]));
  for(const [type,value] of Object.entries(formats))event.clipboardData.setData(type,value);
  event.preventDefault();
}

export default function CalendarCopyButton({calendarRef,month,disabled}){
  const [message,setMessage]=useState('');
  async function copy(){
    try{
      const formats=clipboardTable(monthRows(calendarRef.current,month));
      const blobs=Object.fromEntries(Object.entries(formats).map(([type,value])=>[type,new Blob([value],{type})]));
      await navigator.clipboard.write([new ClipboardItem(blobs)]);
      setMessage('Copied. Paste with Keep Source Formatting.');
    }catch{
      setMessage('Copy unavailable. Allow clipboard access or select the cards and copy manually.');
    }
  }
  return <div>
    <button type="button" disabled={disabled} onClick={copy} title="Copy the displayed month with current filters">Copy for Excel</button>
    {message&&<div role="status" style={{fontSize:12,maxWidth:210}}>{message}</div>}
  </div>;
}
