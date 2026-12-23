import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createBotHandler} from '../src/bot.js';
import {createNishAiClient} from '../src/nishAiClient.js';
import {createUserRateLimiter,createConcurrencyLimiter} from '../src/rateLimiter.js';

const cases=[
 {requestText:'Can you give me the HTML team-view file for my game?',filename:'team-view.html',mediaType:'text/html',content:'<!doctype html><html><head><meta charset="utf-8"><title>Team view</title></head><body><h1>Team view</h1></body></html>'},
 {requestText:'Send me an Apps Script for chat data',filename:'chat-data.gs',mediaType:'text/plain',content:'function doGet() { return ContentService.createTextOutput("Chat data access needs explicit authorized setup."); }'},
];
const sse=events=>new Response(events.map(event=>`data: ${JSON.stringify(event)}\n\n`).join(''),{headers:{'content-type':'text/event-stream'}});

for(const scenario of cases){
 test(`typed ${scenario.filename} request runs a text-file tool and delivers actual UTF-8 bytes`,async()=>{
  const requests=[],documents=[],visible=[];let round=0;
  const telegram={
   sendMessage:async(_id,text)=>{visible.push(String(text));return{message_id:visible.length};},
   editMessageText:async(_id,_messageId,text)=>{visible.push(String(text));return{message_id:visible.length};},
   sendDocument:async(_id,filename,buffer,_caption,options)=>{documents.push({filename,mediaType:options?.mediaType,bytes:Buffer.from(buffer)});return{message_id:documents.length};},
  };
  const aiClient=createNishAiClient({apiUrl:'https://example.test/api/ai-chat',apiToken:'fixture',fetchImpl:async(_url,init)=>{
   const payload=JSON.parse(init.body);requests.push(payload);assert.equal(payload.currentUserRequest,scenario.requestText);
   assert.ok(payload.messages.at(-1).content.endsWith(`\n\n${scenario.requestText}`));
   assert.match(payload.messages.at(-1).content,/Generated-file requirements/);
   if(++round===1){
    return sse([{type:'handoff',continuation:[{role:'assistant',content:'Create the requested file.'}],calls:[{
     callId:'client_file_1',name:'create_text_file',args:{filename:scenario.filename,mediaType:scenario.mediaType,content:scenario.content},
    }]}]);
   }
   assert.equal(payload.clientToolResults.length,1);assert.equal(payload.clientToolResults[0].ok,true);
   const artifact={id:'client_file_1',filename:scenario.filename,mediaType:scenario.mediaType,content:scenario.content};
   return sse([
    {type:'artifact',artifact},
    {type:'pinned_files',files:[{id:artifact.id,filename:artifact.filename,mediaType:artifact.mediaType,byteLength:Buffer.byteLength(scenario.content)}]},
    {type:'done'},
   ]);
  }});
  const bot=createBotHandler({config:{streamEditIntervalMs:400},telegram,aiClient,rateLimiter:createUserRateLimiter(),concurrencyLimiter:createConcurrencyLimiter()});
  try{
   await bot.handleUpdate({message:{message_id:1,chat:{id:11,type:'private'},from:{id:11},text:scenario.requestText}});
   assert.equal(requests.length,2);assert.equal(documents.length,1);
   assert.equal(documents[0].filename,scenario.filename);assert.equal(documents[0].mediaType,scenario.mediaType);
   assert.equal(documents[0].bytes.toString('utf8'),scenario.content);
   assert.ok(visible.some(text=>text.includes(`Attached: ${scenario.filename}`)));
   assert.doesNotMatch(visible.join('\n'),/No requested file was delivered|Could not complete|Some returned files could not be delivered|private/);
  }finally{bot.close();}
 });
}
