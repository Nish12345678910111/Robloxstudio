import {resourceBudget} from './resourceBudget.js';
// Reserve headroom for bounded parser/OCR/native image allocations inside the
// shared cgroup, not just the parent process's current RSS.
export const DEFAULT_MEDIA_RESERVE_BYTES=128*1024*1024;
// One expensive parser/raster/vision/image job per process, no unbounded queue.
let active=false;
export async function withMediaBudget(task,{reserveBytes=DEFAULT_MEDIA_RESERVE_BYTES}={}){
 if(!resourceBudget.check({reserveBytes}).allowed)throw new Error('Resource pressure: file processing deferred; retry shortly');
 if(active)throw new Error('Media processor busy; retry later');active=true;
 try{return await task();}finally{active=false;}
}
