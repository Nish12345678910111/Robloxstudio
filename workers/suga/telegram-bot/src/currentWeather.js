import {restrictedGet} from './safeHttp.js';
// Deliberately narrow routing: never treat a document, forecast, conversion or
// compound request as a standalone weather query.
export function weatherPlaces(text,previous=[]){
 const input=String(text).trim().replace(/\bcurrentweather\b/gi,'current weather').replace(/\btemperaturee?w{2,}e?\b/gi,'temperature').replace(/\bremp\b/gi,'temp');
 if(input.length>240||! /\b(?:temp+p?|temperature|weather)\b/i.test(input)||/\b(?:yesterday|historical|history|last week|last year|tomorrow|forecast|convert|celsius|fahrenheit|create|pdf|save|send|remember|schedule|remind|delete|buy|pay|post|upload)\b/i.test(input))return null;
 const lead=input.replace(/[?!.]+$/g,' ').replace(/^(?:(?:bro+[ro]*|please|can you|can u|tell me|tell|what is|what's|what are|show me|give me|current|now|today)\s+)+/i,'');
 const candidates=lead.split(/\s+(?:and|&)\s+/i);
 const places=[];
 for(const rawCandidate of candidates){
  const place=rawCandidate.replace(/\b(?:current|temp+p?|temperature|weather|local|time|now|today|also|the|in|of|for|at|to|please)\b/gi,' ')
   .replace(/\s+/g,' ').replace(/^[, ]+|[, ]+$/g,'').trim();
  if(!place)continue;
  if(!/^[\p{L}][\p{L}\p{M} .'-]{1,79}(?:,\s*[\p{L}\p{M} .'-]{2,40})?$/u.test(place)||/\b(?:sources?|links?|citations?|create|pdf|and|or|forecast|tomorrow|yesterday|convert|celsius|fahrenheit|why|how|explain|write|search|delete|save|send|remember|schedule|remind|buy|pay|post|upload)\b/i.test(place))return null;
  const normalized=place.replace(/\bdehli\b/ig,'Delhi');
  if(!places.some(value=>value.toLocaleLowerCase()===normalized.toLocaleLowerCase()))places.push(normalized);
 }
 if(!places.length){
  const prior=Array.isArray(previous)?previous:typeof previous==='string'&&previous?[previous]:[];
  return prior.length&&prior.length<=4?prior:null;
 }
 return places.length<=4?places:null;
}

export function weatherPlace(text,previous=''){
 const places=weatherPlaces(text,previous);
 return places?.length===1?places[0]:null;
}
export async function getCurrentWeather(place,{signal,get=restrictedGet,now=Date.now}={}){
 if(typeof place!=='string'||place.length>125||!place.trim())throw new Error('Invalid location');
 const options=host=>({hosts:new Set([host]),allowQuery:true,signal,rejectDownloads:true,timeoutMs:4000,maxBytes:32768});
 signal?.throwIfAborted();
 const geo=JSON.parse(await get('https://geocoding-api.open-meteo.com/v1/search?'+new URLSearchParams({name:place,count:'1',language:'en',format:'json'}),options('geocoding-api.open-meteo.com')));
 const loc=geo.results?.[0];
 if(!loc||typeof loc.name!=='string'||loc.name.length>100||typeof loc.country!=='string'||loc.country.length>100||!Number.isFinite(loc.latitude)||Math.abs(loc.latitude)>90||!Number.isFinite(loc.longitude)||Math.abs(loc.longitude)>180)throw new Error('Location not found');
 signal?.throwIfAborted();
 const url='https://api.open-meteo.com/v1/forecast?'+new URLSearchParams({latitude:String(loc.latitude),longitude:String(loc.longitude),current:'temperature_2m,apparent_temperature',temperature_unit:'celsius',timezone:'UTC',forecast_days:'1'});
 const data=JSON.parse(await get(url,options('api.open-meteo.com')));
 const current=data.current;
 const timestamp=typeof current?.time==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/.test(current.time)?Date.parse(current.time+'Z'):NaN;
 if(!Number.isFinite(timestamp)||now()-timestamp>2*3600000||timestamp-now()>15*60000||data.current_units?.temperature_2m!=='°C'||data.current_units?.apparent_temperature!=='°C'||!Number.isFinite(current.temperature_2m)||Math.abs(current.temperature_2m)>100||!Number.isFinite(current.apparent_temperature)||Math.abs(current.apparent_temperature)>130)throw new Error('Missing or stale current conditions');
 signal?.throwIfAborted();
 const label=[loc.name,typeof loc.admin1==='string'?loc.admin1.slice(0,100):'',loc.country].filter(Boolean).join(', ').replace(/[\r\n\x00-\x1f]/g,' ');
 return {place:label,temperature:current.temperature_2m,feelsLike:current.apparent_temperature,observedAt:new Date(timestamp).toISOString(),source:url};
}
export function formatCurrentWeather(value,{includeSource=false}={}){
 return `${value.place}: ${value.temperature} °C (feels like ${value.feelsLike} °C).\nConditions time: ${value.observedAt} (UTC).\nCurrent model conditions, not a local station measurement.${includeSource?`\nSource: Open-Meteo\n${value.source}`:''}`;
}
