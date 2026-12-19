import { option, randomInt, rowsToCsv, textResult } from "./nish-devtools-expanded-utils.js";

const DAY_MS=86_400_000;
const lines=value=>String(value||"").split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
function parseRows(value){return lines(value).map(line=>line.split(",").map(part=>part.trim()));}
function parseIsoDate(value,label){const date=String(value??"").trim();if(!date)return null;if(!/^\d{4}-\d{2}-\d{2}$/.test(date))throw new Error(`${label} must use YYYY-MM-DD.`);const timestamp=Date.parse(`${date}T00:00:00.000Z`);if(!Number.isFinite(timestamp)||new Date(timestamp).toISOString().slice(0,10)!==date)throw new Error(`${label} must be a valid calendar date.`);return {date,timestamp};}
function dateAtOffset(timestamp,offsetDays,label){const date=new Date(timestamp+offsetDays*DAY_MS);if(!Number.isFinite(date.getTime())||date.getUTCFullYear()<0||date.getUTCFullYear()>9999)throw new Error(`${label} falls outside the supported calendar-date range.`);return date.toISOString().slice(0,10);}
function pick(list){return list[randomInt(list.length)];}
export async function runExpandedPlannerTool(slug,input="",options={}){
  let result,filename=`${slug}.json`,type="application/json";
  switch(slug){
    case "breathing-box-calm-guide":result={pattern:options.pattern||"Box 4–4–4–4",rounds:Number(options.rounds||4),phases:options.pattern==="4–7–8 relaxation"?[{name:"Breathe in",seconds:4},{name:"Hold",seconds:7},{name:"Breathe out",seconds:8}]:[{name:"Breathe in",seconds:4},{name:"Hold",seconds:4},{name:"Breathe out",seconds:4},{name:"Hold",seconds:4}],note:"A calm breathing exercise; pause if it feels uncomfortable."};break;
    case "flashcard-spaced-deck":{const cards=lines(options.cards||input).map(line=>{const i=line.indexOf("::");return i<0?{front:line,back:""}:{front:line.slice(0,i).trim(),back:line.slice(i+2).trim()};});if(!cards.length)throw new Error("Add at least one card as front :: back.");result={deckName:options.deckName||"My study deck",createdAt:new Date().toISOString(),cards:cards.map((card,index)=>({...card,id:`card-${index+1}`,intervalDays:1,ease:2.5,reviews:0}))};break;}
    case "habit-streak-heatmap":{const year=Number(options.year||new Date().getFullYear()),log=options.log||{};const days=Array.from({length:Math.round((Date.UTC(year+1,0,1)-Date.UTC(year,0,1))/86400000)},(_,i)=>{const d=new Date(Date.UTC(year,0,1+i)),key=d.toISOString().slice(0,10);return {date:key,value:Number(log[key]||0)};});result={habit:options.habitName||"Daily practice",year,days,streak:computeStreak(days)};filename="habit-heatmap.json";break;}
    case "packing-travel-checklist":{const base={Weekend:["Wallet and ID","Phone and charger","Two outfits","Toiletries","Medication","Reusable water bottle"],Beach:["Swimwear","Sunscreen","Hat","Beach towel","Waterproof pouch","Sandals"],Winter:["Warm coat","Thermal layers","Gloves","Scarf","Warm socks","Moisturizer"],International:["Passport","Visa documents","Travel adapter","Copies of bookings","Travel insurance","Medication"],Business:["Work laptop","Charger","Meeting outfit","Notebook","Business cards","Travel documents"]};const selected=base[options.preset]||["Clothing","Toiletries","Chargers","Documents","Medication"];const days=Math.max(1,Number(options.days||3));const list=[...selected,...(days>3?[`${Math.ceil(days/2)} extra clothing changes`]:[]),...lines(options.extras)];result={preset:options.preset||"Weekend",days,items:[...new Set(list)].map((name,index)=>({id:index+1,name,packed:Boolean(options.checked?.[name]),category:/passport|visa|document|id/i.test(name)?"Documents":/charger|laptop|phone|adapter/i.test(name)?"Electronics":/soap|toiletr|moistur/i.test(name)?"Toiletries":"Essentials"}))};break;}
    case "wedding-event-budget-planner":{const rows=parseRows(options.items||""),items=rows.map(([category,planned,actual])=>({category,planned:Number(planned)||0,actual:Number(actual)||0,variance:(Number(actual)||0)-(Number(planned)||0)}));const planned=items.reduce((s,x)=>s+x.planned,0),actual=items.reduce((s,x)=>s+x.actual,0);result={currency:options.currency||"INR",budget:Number(options.budget||0),planned,actual,remaining:Number(options.budget||0)-actual,items};filename="event-budget.json";break;}
    case "gift-wishlist-organizer":{const items=parseRows(options.items||"").map(([name,price,url,priority])=>({name,price:Number(price)||0,url:url||"",priority:priority||"Normal",purchased:false}));result={recipient:options.recipient||"Wishlist",budget:Number(options.budget||0),estimatedTotal:items.reduce((s,x)=>s+x.price,0),remaining:Number(options.budget||0)-items.reduce((s,x)=>s+x.price,0),items};break;}
    case "meeting-agenda-planner":{
      const meeting=String(options.meeting??"Weekly sync").trim();if(!meeting||meeting.length>160)throw new Error("Meeting title must contain 1-160 characters.");
      const minutes=Number(options.minutes??45);if(!Number.isSafeInteger(minutes)||minutes<5||minutes>480)throw new Error("Meeting length must be a whole number from 5 to 480 minutes.");
      const topics=lines(options.topics??input);if(!topics.length||topics.length>20)throw new Error("Add 1-20 agenda items.");if(topics.some(topic=>topic.length>240))throw new Error("Each agenda item must be at most 240 characters.");if(minutes<topics.length)throw new Error("Meeting length must allow at least one minute per agenda item.");
      const base=Math.floor(minutes/topics.length),extra=minutes%topics.length;let elapsed=0;
      const agenda=topics.map((topic,index)=>{const slot=base+(index<extra?1:0),item={topic,minutes:slot,startMinute:elapsed,endMinute:elapsed+slot};elapsed+=slot;return item;});
      result={tool:slug,meeting,durationMinutes:minutes,agenda,note:"Agenda order follows the supplied list; meeting time is split evenly, with any remainder assigned to earlier items."};break;
    }
    case "project-milestone-map":{
      const project=String(options.project??"New project").trim();if(!project||project.length>160)throw new Error("Project name must contain 1-160 characters.");
      const start=parseIsoDate(options.startDate,"Project start date"),source=lines(options.milestones??input);if(!source.length||source.length>50)throw new Error("Add 1-50 milestones.");
      const milestones=source.map((line,index)=>{const parts=line.split("|");if(parts.length>3)throw new Error(`Milestone ${index+1} must use name | due date | owner.`);const name=String(parts[0]||"").trim(),dueDate=parseIsoDate(parts[1],`Milestone ${index+1} due date`),owner=String(parts[2]||"").trim();if(!name||name.length>160)throw new Error(`Milestone ${index+1} name must contain 1-160 characters.`);if(owner.length>120)throw new Error(`Milestone ${index+1} owner must be at most 120 characters.`);if(start&&dueDate&&dueDate.timestamp<start.timestamp)throw new Error(`Milestone ${index+1} cannot be due before the project start date.`);return {order:index+1,name,...(dueDate?{dueDate:dueDate.date,...(start?{daysFromStart:Math.floor((dueDate.timestamp-start.timestamp)/DAY_MS)}:{})}:{}),...(owner?{owner}:{})};});
      result={tool:slug,project,startDate:start?.date??null,milestones,note:"Milestone order follows the supplied list. Due dates and owners are included only when supplied; none are inferred."};break;
    }
    case "mini-gantt-planner":{
      const start=parseIsoDate(options.startDate,"Project start date"),source=lines(options.tasks??input);if(!source.length||source.length>50)throw new Error("Add 1-50 tasks as name, duration-days per line.");let elapsed=0;
      const tasks=source.map((line,index)=>{const split=line.lastIndexOf(",");if(split<1)throw new Error(`Task ${index+1} must use name, duration-days.`);const name=line.slice(0,split).trim(),durationText=line.slice(split+1).trim(),durationDays=Number(durationText);if(!name||name.length>160)throw new Error(`Task ${index+1} name must contain 1-160 characters.`);if(!/^\d+$/.test(durationText)||!Number.isSafeInteger(durationDays)||durationDays<1||durationDays>3650)throw new Error(`Task ${index+1} duration must be a whole number from 1 to 3,650 days.`);const startDay=elapsed+1,endDay=elapsed+durationDays,task={name,durationDays,startDay,endDay};if(start){task.startDate=dateAtOffset(start.timestamp,elapsed,"Task start date");task.endDate=dateAtOffset(start.timestamp,endDay-1,"Task end date");}elapsed+=durationDays;return task;});
      result={tool:slug,startDate:start?.date??null,tasks,totalDurationDays:elapsed,note:"Tasks are scheduled sequentially in the supplied order using only the stated durations; no dependencies or non-working days are inferred."};break;
    }
    case "daily-planner-board":case "weekly-study-timetable":case "habit-streak-tracker":case "eisenhower-priority-matrix":case "checklist-builder":case "time-block-planner":case "meal-plan-builder":case "workout-week-planner":case "travel-itinerary-planner":case "packing-list-planner":case "monthly-budget-planner":case "shift-roster-planner":{
      const source=options.items||options.habits||options.tasks||options.topics||options.milestones||options.blocks||options.activities||options.stops||options.expenses||input;result={tool:slug,title:options.title||options.project||options.meeting||options.destination||slug,updatedAt:new Date().toISOString(),entries:lines(source),options};break;}
    default:throw new Error(`No local planner processor is registered for “${slug}”.`);
  }
  return textResult(JSON.stringify(result,null,2),filename,type,{result});
}
function computeStreak(days){let count=0;for(const day of [...days].reverse()){if(day.value>0)count++;else if(count)break;}return count;}

export async function runExpandedGameTool(slug,input="",options={}){
  let result;
  if(slug==="big-o-algorithm-visualizer"){
    const size=Math.max(8,Math.min(100,Number(options.items||24))),values=Array.from({length:size},(_,i)=>((i*73+19)%97)+1),steps=[];let array=[...values];const algorithm=options.algorithm||"Bubble sort";
    if(algorithm==="Bubble sort")for(let i=0;i<array.length;i++)for(let j=0;j<array.length-i-1;j++){if(array[j]>array[j+1])[array[j],array[j+1]]=[array[j+1],array[j]];if(steps.length<1000)steps.push([...array]);}
    else if(algorithm==="Insertion sort"){for(let i=1;i<array.length;i++){const v=array[i];let j=i-1;while(j>=0&&array[j]>v){array[j+1]=array[j];j--;if(steps.length<1000)steps.push([...array]);}array[j+1]=v;steps.push([...array]);}}
    else {array.sort((a,b)=>a-b);for(let i=0;i<array.length;i++)steps.push([...array.slice(0,i+1),...values.slice(i+1)]);}
    result={algorithm,complexity:algorithm==="Bubble sort"||algorithm==="Insertion sort"?"O(n²) worst case":"O(n log n) typical",initial:values,sorted:array,steps:steps.slice(0,240),note:"This is an educational animation generated in the browser."};
  }else if(slug==="regex-crossword-daily-puzzle"){
    const grid=options.grid||[..."CODE"].map(c=>[c]);const candidate=String(options.answer||input||"").toUpperCase().replace(/[^A-Z]/g,"");const expected="CODE";result={size:options.difficulty||"Easy 4×4",candidate,solved:candidate===expected,clues:[{direction:"Across",pattern:"C[A-Z]D[A-Z]",hint:"A common programming term"},{direction:"Down",pattern:"[A-Z]O[A-Z]E",hint:"One letter per crossing"}],solution:options.showHints?expected:undefined,grid};
  }else result={game:slug,score:Number(options.score||0),status:"Ready",input};
  return textResult(JSON.stringify(result,null,2),`${slug}-result.json`,"application/json",{result});
}

export async function runExpandedDeviceTool(slug,input="",files=[],options={}){
  let result,filename="device-report.json";
  if(slug==="roman-tajweed-phonetic-reader"){
    const text=String(input||options.text||"").trim();if(!text)throw new Error("Paste a passage to start the reader.");const words=text.split(/\s+/),syllables=words.map(word=>({word,parts:word.match(/[^\saeiouy]*[aeiouy]+(?:[^\saeiouy]*)?/gi)||[word]}));result={wordCount:words.length,estimatedMinutes:Number((words.length/Number(options.wpm||300)).toFixed(2)),words:syllables,mode:options.mode||"RSVP word flash",wpm:Number(options.wpm||300)};filename="reading-session.json";
  }else if(slug==="screen-ruler-protractor"){
    result={unit:options.unit||"Pixels",pixelsPerCm:Number(options.pixelsPerCm||38),angleDegrees:Number(options.angle||45),viewport:{width:globalThis.innerWidth||0,height:globalThis.innerHeight||0},note:"On-screen centimeter estimates require calibration against a known physical measurement."};
  }else if(slug==="user-agent-browser-fingerprint"||slug==="browser-device-capabilities"){
    const nav=globalThis.navigator||{},scr=globalThis.screen||{};result={userAgent:options.privacyMode?"[masked by privacy setting]":nav.userAgent||"unknown",language:nav.language||"unknown",languages:nav.languages||[],online:nav.onLine??null,platform:nav.platform||"unknown",cores:nav.hardwareConcurrency||null,memoryGb:nav.deviceMemory||null,screen:{width:scr.width||0,height:scr.height||0,availWidth:scr.availWidth||0,availHeight:scr.availHeight||0,pixelRatio:globalThis.devicePixelRatio||1},features:{touch:"ontouchstart" in globalThis,webgl:Boolean(globalThis.WebGLRenderingContext),webAudio:Boolean(globalThis.AudioContext||globalThis.webkitAudioContext),mediaRecorder:typeof globalThis.MediaRecorder!=="undefined",serviceWorker:Boolean(nav.serviceWorker),indexedDB:Boolean(globalThis.indexedDB)},note:"A local capability summary, not a unique tracking fingerprint."};filename="browser-capabilities.json";
  }else if(slug==="localstorage-indexeddb-inspector"){
    const storageType=options.storageType||"localStorage",action=options.action||"Inspect";
    let estimate=null;
    try{estimate=await globalThis.navigator?.storage?.estimate?.()||null;}catch{}
    const quota=estimate?{usageBytes:Number.isFinite(estimate.usage)?estimate.usage:null,quotaBytes:Number.isFinite(estimate.quota)?estimate.quota:null}:null;
    if(storageType==="IndexedDB"){
      if(action!=="Inspect")throw new Error("IndexedDB is read-only in this inspector. Choose Inspect to list database names and quota estimates.");
      let databases=[],listingAvailable=false,listingError="";
      try{const db=globalThis.indexedDB;if(typeof db?.databases==="function"){listingAvailable=true;databases=(await db.databases()).map(({name,version})=>({name:String(name||""),version:Number(version)||1}));}}catch(error){listingError=String(error?.message||"Database list permission was denied.");}
      result={storageType,databases,indexedDBListingAvailable:listingAvailable,listingError,quota,usagePercent:quota?.usageBytes!==null&&quota?.quotaBytes>0?Number((quota.usageBytes/quota.quotaBytes*100).toFixed(2)):null,note:"Only this origin's IndexedDB database names and browser-provided origin-wide quota estimate are reported; database contents are not opened."};
    }else{
      if(!["localStorage","sessionStorage"].includes(storageType))throw new Error("Choose localStorage, sessionStorage, or IndexedDB.");
      if(!["Inspect","Set value","Remove key","Clear all"].includes(action))throw new Error("Choose a supported storage action.");
      let storage;
      try{storage=storageType==="sessionStorage"?globalThis.sessionStorage:globalThis.localStorage;}catch{throw new Error(`Browser ${storageType} is unavailable or access is blocked for this origin.`);}
      if(!storage)throw new Error(`Browser ${storageType} is unavailable in this context.`);
      const key=String(options.key??"");
      try{
        if(action==="Set value"){if(!key)throw new Error("Enter a key before saving a value.");storage.setItem(key,String(options.value??""));}
        else if(action==="Remove key"){if(!key)throw new Error("Enter a key to remove.");storage.removeItem(key);}
        else if(action==="Clear all")storage.clear();
      }catch(error){throw new Error(`Could not ${action.toLowerCase()} in ${storageType}: ${error?.message||"storage access failed"}`);}
      const entries=[];let bytesApprox=0;
      for(let index=0,length=Math.max(0,Number(storage.length)||0);index<length;index++){
        const entryKey=storage.key(index);if(entryKey===null)continue;const rawValue=storage.getItem(entryKey)??"";let value=rawValue;
        if(options.prettyJson!==false){try{value=JSON.stringify(JSON.parse(rawValue),null,2);}catch{}}
        const bytes=new TextEncoder().encode(entryKey).length+new TextEncoder().encode(rawValue).length;bytesApprox+=bytes;entries.push({key:entryKey,value,bytesApprox:bytes});
      }
      result={storageType,action,entries,keyCount:entries.length,bytesApprox,quota,usagePercent:quota?.usageBytes!==null&&quota?.quotaBytes>0?Number((quota.usageBytes/quota.quotaBytes*100).toFixed(2)):null,note:"Only this website origin's selected Web Storage area is read or modified. Values are included in this local report; do not share it if they contain secrets."};
    }
    filename="browser-storage-report.json";
  }else if(slug==="keyboard-keycode-event-debugger"){
    result={capturedEvents:options.events||[],gamepads:globalThis.navigator?.getGamepads?[...navigator.getGamepads()].filter(Boolean).map(g=>({id:g.id,connected:g.connected,buttons:g.buttons.map((b,i)=>b.pressed?i:null).filter(v=>v!==null)})):[],note:"Keyboard events are observed locally while the page is open."};
  }else if(slug==="webrtc-mic-camera-diagnostics"){
    result={captureRequested:Boolean(options.captureRequested),camera:options.cameraInfo||null,microphone:options.microphoneInfo||null,note:"Camera and microphone are only accessed after an explicit user action; streams stay local."};
  }else result={tool:slug,viewport:{width:globalThis.innerWidth||0,height:globalThis.innerHeight||0},screen:{width:globalThis.screen?.width||0,height:globalThis.screen?.height||0},pixelRatio:globalThis.devicePixelRatio||1,input};
  return textResult(JSON.stringify(result,null,2),filename,"application/json",{result});
}
