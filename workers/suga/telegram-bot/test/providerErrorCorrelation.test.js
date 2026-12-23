import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createBotHandler} from '../src/bot.js';
import {createNishAiClient} from '../src/nishAiClient.js';
import {createUserRateLimiter,createConcurrencyLimiter} from '../src/rateLimiter.js';

const requestId='8c4a32d0-b80d-4a71-9565-4d7c19a3f2b1';
const privateDiagnostic='private-provider-response and credential must never be logged';

for(const scenario of [
 {name:'allowlisted server code and UUID are logged for cross-service correlation',requestId,code:'AI_PROVIDER_FAILURE',expected:{requestId,upstreamCode:'AI_PROVIDER_FAILURE'}},
 {name:'arbitrary remote IDs and codes are discarded',requestId:'private-vendor-model-id',code:'PRIVATE_VENDOR_ERROR',expected:{}},
]){
 test(scenario.name,async()=>{
  const visible=[],warnings=[],calls=[];
  const telegram={
   sendMessage:async(_id,text)=>{visible.push(String(text));return{message_id:visible.length};},
   editMessageText:async(_id,_messageId,text)=>{visible.push(String(text));return{message_id:visible.length};},
  };
  const aiClient=createNishAiClient({apiUrl:'https://example.test/api/ai-chat',apiToken:'fixture',fetchImpl:async()=>{
   calls.push(true);
   return new Response(`data: ${JSON.stringify({type:'error',requestId:scenario.requestId,code:scenario.code,message:privateDiagnostic})}\n\n`,{headers:{'content-type':'text/event-stream'}});
  }});
  const bot=createBotHandler({config:{streamEditIntervalMs:400},telegram,aiClient,rateLimiter:createUserRateLimiter(),concurrencyLimiter:createConcurrencyLimiter(),logger:{warn:(message,meta)=>warnings.push({message,meta})}});
  try{
   await bot.handleUpdate({message:{message_id:1,chat:{id:11,type:'private'},from:{id:11},text:'Create a PDF about trees'}});
   assert.equal(calls.length,1,'an artifact request is never replayed after an ambiguous upstream error');
   assert.equal(visible.at(-1),'The reply service could not finish this response. Please retry shortly.');
   assert.equal(warnings.length,1);assert.equal(warnings[0].message,'Chat request failed safely');
   assert.deepEqual(warnings[0].meta,{status:0,code:'STREAM_ERROR',...scenario.expected});
   assert.doesNotMatch(JSON.stringify({visible,warnings}),/private-provider-response|credential|PRIVATE_VENDOR|private-vendor-model-id/);
  }finally{bot.close();}
 });
}
