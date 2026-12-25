import {test} from 'node:test';
import assert from 'node:assert/strict';
import {resourceBudget} from '../src/resourceBudget.js';
import {DEFAULT_MEDIA_RESERVE_BYTES,withMediaBudget} from '../src/mediaBudget.js';

test('media jobs request cgroup headroom before entering the single-job slot',async()=>{
 const original=resourceBudget.check;
 const requests=[];
 resourceBudget.check=options=>{requests.push(options);return {allowed:true,reason:null};};
 try{
  assert.equal(await withMediaBudget(async()=>42),42);
  assert.deepEqual(requests,[{reserveBytes:DEFAULT_MEDIA_RESERVE_BYTES}]);
 }finally{resourceBudget.check=original;}
});

test('resource pressure rejects media work before invoking it and releases admission cleanly',async()=>{
 const original=resourceBudget.check;
 let invoked=false;
 resourceBudget.check=()=>({allowed:false,reason:'memory'});
 try{
  await assert.rejects(()=>withMediaBudget(async()=>{invoked=true;}),/Resource pressure/);
  assert.equal(invoked,false);
 }finally{resourceBudget.check=original;}
 assert.equal(await withMediaBudget(async()=> 'available'), 'available');
});
