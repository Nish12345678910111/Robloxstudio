import { blobResult, bytesOf, csvCell, formatBytes, option, randomInt, textResult } from "./nish-devtools-expanded-utils.js";

function requireFile(file, kind) { if (!file) throw new Error(`Choose a local ${kind} file first.`); }
async function loadBitmap(file) {
  requireFile(file, "image");
  if (typeof createImageBitmap === "function") return createImageBitmap(file);
  const url=URL.createObjectURL(file); try{return await new Promise((resolve,reject)=>{const image=new Image();image.onload=()=>resolve(image);image.onerror=()=>reject(new Error("This image could not be opened."));image.src=url;});}finally{URL.revokeObjectURL(url);}
}
function canvasToBlob(canvas,type="image/png",quality){return new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(new Error("The browser could not export this image.")),type,quality));}
function outputFilename(file,suffix="edited",ext="png"){const base=String(file?.name||"image").replace(/\.[^.]+$/,"").replace(/[^\w.-]/g,"-").slice(0,80)||"image";return `${base}-${suffix}.${ext}`;}
async function canvasFromImage(file,options={},draw=()=>{}){
  const image=await loadBitmap(file);const sw=image.width||image.naturalWidth,sh=image.height||image.naturalHeight;let width=sw,height=sh;
  const canvas=document.createElement("canvas");const ratioMap={"Square 1:1":1,"Landscape 4:3":4/3,"Widescreen 16:9":16/9,"Portrait 4:5":4/5,"Story 9:16":9/16,"1:1 Square":1,"4:3 Landscape":4/3,"16:9 Widescreen":16/9,"4:5 Portrait":4/5,"9:16 Story":9/16};
  if(options.aspect&&ratioMap[options.aspect]){const ratio=ratioMap[options.aspect];if(sw/sh>ratio)width=Math.round(sh*ratio);else height=Math.round(sw/ratio);}
  const scale=Math.min(1,1600/Math.max(width,height));width=Math.max(1,Math.round(width*scale));height=Math.max(1,Math.round(height*scale));canvas.width=width;canvas.height=height;
  const ctx=canvas.getContext("2d",{willReadFrequently:true});if(!ctx)throw new Error("Canvas is unavailable in this browser.");
  const cx=Math.max(0,Math.min(sw-width/scale,(sw-width/scale)*Number(options.cropX||0)/100));const cy=Math.max(0,Math.min(sh-height/scale,(sh-height/scale)*Number(options.cropY||0)/100));const cw=Math.min(sw-cx,width/scale*(Number(options.cropWidth||100)/100));const ch=Math.min(sh-cy,height/scale*(Number(options.cropHeight||100)/100));
  const cropSet=new Set(["image-crop-studio","aspect-ratio-crop-planner"]);
  ctx.clearRect(0,0,width,height);
  if(options.background&&["image-background-matte","image-rounded-corner-maker"].includes(options.__slug)){ctx.fillStyle=options.background;ctx.fillRect(0,0,width,height);}
  if(options.__slug==="image-rounded-corner-maker"){ctx.save();ctx.beginPath();ctx.roundRect(0,0,width,height,Math.min(width,height)*Number(options.radius||12)/100);ctx.clip();}
  const slug=String(options.__slug||"");
  const filters={"image-grayscale-filter":`grayscale(${Number(options.strength??100)}%)`,"image-sepia-filter":`sepia(${Number(options.strength??75)}%)`,"image-negative-filter":`invert(${Number(options.strength??100)}%)`,"image-hue-shift-studio":`hue-rotate(${Number(options.hue||0)}deg) saturate(${Number(options.saturation||100)}%)`,"image-tone-adjuster":`brightness(${Number(options.brightness||100)}%) contrast(${Number(options.contrast||100)}%)`,"image-saturation-adjuster":`saturate(${Number(options.saturation||100)}%)`,"image-gaussian-blur-studio":`blur(${Number(options.blur||0)}px)`,"photo-vintage-studio":`sepia(${Number(options.warmth||30)}%) contrast(${100-Number(options.fade||16)}%)`,"photo-sketch-effect":"grayscale(1) contrast(2.5)","photo-film-grain-effect":"contrast(1.05) saturate(.9)","photo-glow-effect":`brightness(${100+Number(options.strength||30)/3}%)`,"image-duotone-studio":"grayscale(1)","image-halftone-maker":"grayscale(1) contrast(1.2)"};
  ctx.filter=filters[slug]||"none";
  if(slug==="image-background-matte"){
    ctx.fillStyle=String(options.background||"#ffffff");ctx.fillRect(0,0,width,height);const fit=options.fit==="Cover"?Math.max(width/cw,height/ch):Math.min(width/cw,height/ch);const dw=cw*fit,dh=ch*fit;ctx.drawImage(image,cx,cy,cw,ch,(width-dw)/2,(height-dh)/2,dw,dh);
  }else if(slug==="image-pixelation-studio"||slug==="pixel-art-studio"){
    const block=Math.max(2,Number(options.blockSize||12));const small=document.createElement("canvas");small.width=Math.max(1,Math.ceil(width/block));small.height=Math.max(1,Math.ceil(height/block));const sm=small.getContext("2d");sm.imageSmoothingEnabled=false;sm.drawImage(image,cx,cy,cw,ch,0,0,small.width,small.height);ctx.imageSmoothingEnabled=false;ctx.drawImage(small,0,0,width,height);
  }else if(cropSet.has(slug)) ctx.drawImage(image,cx,cy,cw,ch,0,0,width,height);
  else if(slug==="photo-rotation-studio"||slug==="image-mirror-studio"){
    const angle=slug==="photo-rotation-studio"?(String(options.angle||"").includes("90")?90:String(options.angle||"").includes("180")?180:String(options.angle||"").includes("270")?270:Number(options.customAngle||0)):0;
    if(angle%180!==0){canvas.width=height;canvas.height=width;}
    const c=canvas.getContext("2d");c.translate(canvas.width/2,canvas.height/2);if(angle)c.rotate(angle*Math.PI/180);if(slug==="image-mirror-studio"){if(options.axis==="Vertical"||options.axis==="Both")c.scale(1,-1);if(options.axis==="Horizontal"||options.axis==="Both")c.scale(-1,1);}c.drawImage(image,cx,cy,cw,ch,-width/2,-height/2,width,height);
  }else{
    if(slug==="image-drop-shadow-maker"){ctx.save();ctx.shadowColor=options.shadowColor||"#222222";ctx.shadowBlur=Number(options.blur||24);ctx.shadowOffsetX=Number(options.offsetX||10);ctx.shadowOffsetY=Number(options.offsetY||12);}
    ctx.drawImage(image,cx,cy,cw,ch,0,0,width,height);
    if(slug==="image-drop-shadow-maker")ctx.restore();
  }
  ctx.filter="none";
  if(slug==="image-rounded-corner-maker")ctx.restore();
  if(slug==="image-border-designer"){ctx.strokeStyle=options.borderColor||"#fff";ctx.lineWidth=Math.max(1,Number(options.borderSize||32)*Math.min(width,height)/1000);ctx.strokeRect(0,0,width,height);}
  if(slug==="image-color-overlay"){ctx.globalCompositeOperation="source-atop";ctx.globalAlpha=Number(options.opacity||25)/100;ctx.fillStyle=options.overlayColor||"#536dfe";ctx.fillRect(0,0,width,height);ctx.globalAlpha=1;ctx.globalCompositeOperation="source-over";}
  if(slug==="image-duotone-studio"){
    const pixels=ctx.getImageData(0,0,width,height);const data=pixels.data;const shadow=hexRgb(options.shadowColor||"#18245b"),highlight=hexRgb(options.highlightColor||"#f7bd72");for(let i=0;i<data.length;i+=4){const luminance=(data[i]*.2126+data[i+1]*.7152+data[i+2]*.0722)/255;for(let c=0;c<3;c++)data[i+c]=shadow[c]*(1-luminance)+highlight[c]*luminance;}ctx.putImageData(pixels,0,0);
  }
  if(slug==="image-posterize-filter"){
    const pixels=ctx.getImageData(0,0,width,height),data=pixels.data,levels=Math.max(2,Number(options.levels||5));for(let i=0;i<data.length;i+=4)for(let c=0;c<3;c++)data[i+c]=Math.round(Math.round(data[i+c]/255*(levels-1))/(levels-1)*255);ctx.putImageData(pixels,0,0);
  }
  if(slug==="image-color-overlay"||slug==="image-grid-overlay"||slug==="safe-area-overlay-preview"){
    const cols=slug==="image-grid-overlay"?Number(options.columns||8):4,rows=slug==="image-grid-overlay"?Number(options.rows||8):4;ctx.save();ctx.globalAlpha=Number(options.opacity||55)/100;ctx.strokeStyle=options.gridColor||"#fff";ctx.setLineDash([6,4]);for(let i=1;i<cols;i++){ctx.beginPath();ctx.moveTo(width*i/cols,0);ctx.lineTo(width*i/cols,height);ctx.stroke();}for(let i=1;i<rows;i++){ctx.beginPath();ctx.moveTo(0,height*i/rows);ctx.lineTo(width,height*i/rows);ctx.stroke();}if(slug==="safe-area-overlay-preview"){const m=Number(options.safePercent||8)/100;ctx.strokeRect(width*m,height*m,width*(1-2*m),height*(1-2*m));}ctx.restore();
  }
  if(slug==="image-watermark-pattern"){
    ctx.save();ctx.globalAlpha=Number(options.opacity||28)/100;ctx.fillStyle="#fff";ctx.textAlign="center";ctx.font=`700 ${Math.max(14,width/30)}px system-ui`;const spacing=Number(options.spacing||180);for(let y=50;y<height+spacing;y+=spacing)for(let x=40;x<width+spacing;x+=spacing){ctx.save();ctx.translate(x,y);ctx.rotate(-.45);ctx.fillText(String(options.watermark||"SAMPLE").slice(0,60),0,0);ctx.restore();}ctx.restore();
  }
  if(slug==="photo-film-grain-effect"||slug==="photo-vintage-studio"){
    const pixels=ctx.getImageData(0,0,width,height),data=pixels.data,amount=(slug==="photo-film-grain-effect"?Number(options.grain||12):Number(options.grain||8))*1.4;for(let i=0;i<data.length;i+=4){const n=(Math.random()-.5)*amount;data[i]=Math.max(0,Math.min(255,data[i]+n));data[i+1]=Math.max(0,Math.min(255,data[i+1]+n));data[i+2]=Math.max(0,Math.min(255,data[i+2]+n));}ctx.putImageData(pixels,0,0);
  }
  if(slug==="image-halftone-maker"){
    const pixels=ctx.getImageData(0,0,width,height).data;ctx.fillStyle="#fff";ctx.fillRect(0,0,width,height);const cell=Math.max(2,Number(options.cellSize||8));ctx.fillStyle="#111";for(let y=0;y<height;y+=cell)for(let x=0;x<width;x+=cell){const i=(Math.min(height-1,y)*width+Math.min(width-1,x))*4;const lum=(pixels[i]*.2126+pixels[i+1]*.7152+pixels[i+2]*.0722)/255;const radius=(1-lum)*cell*.48;ctx.beginPath();ctx.arc(x+cell/2,y+cell/2,radius,0,Math.PI*2);ctx.fill();}
  }
  if(slug==="image-watermark-pattern"||slug==="photo-strip-builder"||slug==="polaroid-frame-studio"){};
  image.close?.();return {canvas,width:canvas.width,height:canvas.height};
}
function hexRgb(value){const v=String(value||"#000000").replace("#","");const f=v.length===3?[...v].map(x=>x+x).join(""):v;return [0,2,4].map(i=>parseInt(f.slice(i,i+2),16)||0);}
async function imageOutput(file,options={},suffix="edited"){
  const result=await canvasFromImage(file,{...options,__slug:options.__slug});const blob=await canvasToBlob(result.canvas,"image/png");return blobResult(blob,outputFilename(file,suffix),"image/png",`${result.width} × ${result.height}px · ${formatBytes(file.size)} original`,{previewType:"image"});
}
async function multiImageCanvas(files,options,slug){
  const images=[];for(const file of files.slice(0,30))images.push(await loadBitmap(file));
  const cols=Math.max(1,Math.min(8,Number(options.columns|| (slug==="photo-strip-builder"?1:3))));const gap=Math.max(0,Math.min(80,Number(options.gap||12)));const thumbW=Math.max(80,Math.min(1000,Number(options.thumbWidth||240)));const thumbH=Math.max(60,Math.round(thumbW*.65));const rows=Math.ceil(images.length/cols);const canvas=document.createElement("canvas");canvas.width=cols*thumbW+(cols+1)*gap;canvas.height=rows*(thumbH+36)+(rows+1)*gap;const ctx=canvas.getContext("2d");ctx.fillStyle=options.frameColor||"#f4f5f7";ctx.fillRect(0,0,canvas.width,canvas.height);
  images.forEach((image,index)=>{const x=gap+(index%cols)*(thumbW+gap),y=gap+Math.floor(index/cols)*(thumbH+36+gap);const scale=Math.min(thumbW/image.width,thumbH/image.height),w=image.width*scale,h=image.height*scale;ctx.drawImage(image,x+(thumbW-w)/2,y+(thumbH-h)/2,w,h);ctx.fillStyle="#222";ctx.font="12px system-ui";ctx.textAlign="center";const label=options.showNames?files[index].name:String(options.caption||"");if(label)ctx.fillText(label.slice(0,50),x+thumbW/2,y+thumbH+20,thumbW-10);image.close?.();});
  return canvas;
}

export async function runExpandedImageTool(slug,input,files,options={}){
  const file=files[0];if(slug==="image-dimensions-inspector"){requireFile(file,"image");const image=await loadBitmap(file);const w=image.width||image.naturalWidth,h=image.height||image.naturalHeight;const dpi=Number(option(options,"printDpi",300));image.close?.();return textResult(JSON.stringify({filename:file.name,type:file.type,width:w,height:h,aspectRatio:Number((w/h).toFixed(4)),bytes:file.size,printAtDpi:{widthInches:Number((w/dpi).toFixed(2)),heightInches:Number((h/dpi).toFixed(2))}},null,2),"image-inspection.json","application/json");}
  if(slug==="image-before-after-reviewer"){
    if(files.length<2)throw new Error("Choose both a before and an after image.");const canvas=document.createElement("canvas");const a=await loadBitmap(files[0]),b=await loadBitmap(files[1]);const w=Math.max(a.width,b.width),h=Math.max(a.height,b.height),horizontal=option(options,"layout","Side by side")==="Side by side";canvas.width=horizontal?w*2:h;canvas.height=horizontal?h:h*2;const ctx=canvas.getContext("2d");ctx.drawImage(a,0,0,w,h);ctx.drawImage(b,horizontal?w:0,horizontal?0:h,w,h);ctx.fillStyle="#fff";ctx.font="18px system-ui";ctx.fillText("BEFORE",12,26);ctx.fillText("AFTER",(horizontal?w:0)+12,(horizontal?0:h)+26);a.close?.();b.close?.();const blob=await canvasToBlob(canvas);return blobResult(blob,"before-after.png","image/png","Side-by-side local comparison",{previewType:"image"});
  }
  if(slug==="polaroid-frame-studio"){
    const image=await loadBitmap(file),maxSide=1200,scale=Math.min(1,maxSide/Math.max(image.width,image.height)),photoWidth=Math.max(1,Math.round(image.width*scale)),photoHeight=Math.max(1,Math.round(image.height*scale)),padding=Math.max(24,Math.round(photoWidth*.055)),captionHeight=Math.max(100,Math.round(photoWidth*.18)),canvas=document.createElement("canvas");
    canvas.width=photoWidth+padding*2;canvas.height=photoHeight+padding*2+captionHeight;const ctx=canvas.getContext("2d");ctx.fillStyle=options.frameColor||"#fffdf8";ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(image,padding,padding,photoWidth,photoHeight);image.close?.();
    const caption=String(options.caption||"A little memory").slice(0,80);if(caption){ctx.fillStyle=options.textColor||"#272a31";ctx.font=`${Math.max(18,Math.round(photoWidth*.045))}px ${options.font||"cursive"}`;ctx.textAlign="center";ctx.textBaseline="middle";ctx.fillText(caption,canvas.width/2,padding+photoHeight+captionHeight/2,photoWidth*.88);}
    const blob=await canvasToBlob(canvas);return blobResult(blob,outputFilename(file,"polaroid"),"image/png",`Polaroid-style frame · ${photoWidth} × ${photoHeight}px photo`,{previewType:"image"});
  }
  if(slug==="photo-contact-sheet-maker"||slug==="photo-strip-builder"){
    if(!files.length)throw new Error("Choose at least one local image.");const canvas=await multiImageCanvas(files,options,slug);const blob=await canvasToBlob(canvas);return blobResult(blob,slug==="photo-strip-builder"?"photo-strip.png":"contact-sheet.png","image/png",`Combined ${Math.min(30,files.length)} local images`,{previewType:"image"});
  }
  requireFile(file,"image");
  if(slug==="image-transparency-checker"){
    const image=await loadBitmap(file);const c=document.createElement("canvas");c.width=Math.min(1200,image.width);c.height=Math.min(1200,image.height);const ctx=c.getContext("2d",{willReadFrequently:true});ctx.drawImage(image,0,0,c.width,c.height);const data=ctx.getImageData(0,0,c.width,c.height).data;let transparent=0;for(let i=3;i<data.length;i+=4)if(data[i]<255)transparent++;const report={filename:file.name,width:image.width,height:image.height,transparentPercent:Number((transparent/(c.width*c.height)*100).toFixed(2)),alphaChannel:transparent>0};image.close?.();return textResult(JSON.stringify(report,null,2),"alpha-report.json","application/json");
  }
  const result=await imageOutput(file,{...options,__slug:slug},slug.replace(/^image-|^photo-/,""));return result;
}

async function decodeAudio(file){
  requireFile(file,"audio");const C=globalThis.AudioContext||globalThis.webkitAudioContext;if(!C)throw new Error("Web Audio decoding is not supported in this browser.");const context=new C();try{return await context.decodeAudioData(await file.arrayBuffer());}catch{throw new Error("This browser could not decode the selected audio file.");}finally{await context.close().catch(()=>{});}
}
function encodeWav(buffer,samples=buffer.getChannelData(0),sampleRate=buffer.sampleRate,channels=buffer.numberOfChannels){
  const frameCount=samples[0]?.length||0;const bytesPerSample=2;const dataBytes=frameCount*channels*bytesPerSample;const out=new ArrayBuffer(44+dataBytes);const view=new DataView(out);const write=(offset,text)=>[...text].forEach((c,i)=>view.setUint8(offset+i,c.charCodeAt(0)));write(0,"RIFF");view.setUint32(4,36+dataBytes,true);write(8,"WAVE");write(12,"fmt ");view.setUint32(16,16,true);view.setUint16(20,1,true);view.setUint16(22,channels,true);view.setUint32(24,sampleRate,true);view.setUint32(28,sampleRate*channels*bytesPerSample,true);view.setUint16(32,channels*bytesPerSample,true);view.setUint16(34,16,true);write(36,"data");view.setUint32(40,dataBytes,true);let offset=44;for(let i=0;i<frameCount;i++)for(let c=0;c<channels;c++){const value=Math.max(-1,Math.min(1,samples[c][i]||0));view.setInt16(offset,value<0?value*0x8000:value*0x7fff,true);offset+=2;}return new Blob([out],{type:"audio/wav"});
}
function cloneAudio(buffer){return Array.from({length:buffer.numberOfChannels},(_,c)=>new Float32Array(buffer.getChannelData(c)));}
function wavResult(samples,sampleRate,filename,text="Processed locally"){
  const blob=encodeWav(null,samples,sampleRate,samples.length);return blobResult(blob,filename,"audio/wav",text,{previewType:"audio"});
}
function dbToGain(db){return 10**(Number(db)/20);}
async function audioTransform(slug,files,options={}){
  const file=files[0];requireFile(file,"audio");const buffer=await decodeAudio(file);let samples=cloneAudio(buffer),rate=buffer.sampleRate;
  if(slug==="audio-crossfade-joiner"){
    if(files.length<2)throw new Error("Choose two audio files to crossfade.");const second=await decodeAudio(files[1]);const channels=Math.max(buffer.numberOfChannels,second.numberOfChannels),lenA=samples[0].length,lenB=second.length,fade=Math.min(Math.round(Number(options.fadeSeconds||1.5)*rate),lenA,lenB),output=Array.from({length:channels},()=>new Float32Array(lenA+lenB-fade));
    for(let c=0;c<channels;c++){const a=buffer.getChannelData(Math.min(c,buffer.numberOfChannels-1)),b=second.getChannelData(Math.min(c,second.numberOfChannels-1));output[c].set(a.slice(0,lenA-fade));for(let i=0;i<fade;i++){const t=i/Math.max(1,fade-1);output[c][lenA-fade+i]=a[lenA-fade+i]*(1-t)+b[i]*t;}output[c].set(b.slice(fade),lenA);}
    return wavResult(output,rate,"crossfaded-audio.wav",`Joined two files with ${Number(options.fadeSeconds||1.5)} second crossfade.`);
  }
  if(slug==="audio-waveform-analyzer"||slug==="audio-loudness-meter"||slug==="audio-metadata-inspector"){
    let peak=0,squares=0,count=0;for(const ch of samples)for(let i=0;i<ch.length;i++){const v=ch[i];peak=Math.max(peak,Math.abs(v));squares+=v*v;count++;}const rms=Math.sqrt(squares/Math.max(1,count));const report={filename:file.name,bytes:file.size,durationSeconds:Number(buffer.duration.toFixed(3)),sampleRate:buffer.sampleRate,channels:buffer.numberOfChannels,peak:Number(peak.toFixed(6)),peakDbfs:Number((20*Math.log10(Math.max(peak,1e-8))).toFixed(2)),rms:Number(rms.toFixed(6)),rmsDbfs:Number((20*Math.log10(Math.max(rms,1e-8))).toFixed(2))};return textResult(JSON.stringify(report,null,2),"audio-analysis.json","application/json");
  }
  if(slug==="audio-metadata-inspector")return textResult(JSON.stringify({filename:file.name,type:file.type,bytes:file.size,durationSeconds:buffer.duration,sampleRate:buffer.sampleRate,channels:buffer.numberOfChannels},null,2),"audio-metadata.json","application/json");
  const duration=buffer.length/rate;
  if(slug==="audio-loop-maker") {const start=Math.max(0,Math.min(duration,Number(options.startSeconds||0))),end=Number(options.endSeconds)>start?Math.min(duration,Number(options.endSeconds)):duration;const s=Math.floor(start*rate),e=Math.max(s+1,Math.floor(end*rate));const repeats=Math.max(1,Math.min(10,Number(options.repeats||2)));samples=samples.map(channel=>{const piece=channel.slice(s,e),out=new Float32Array(piece.length*repeats);for(let i=0;i<repeats;i++)out.set(piece,i*piece.length);return out;});}
  if(slug==="audio-tempo-adjuster"){const speed=Math.max(.25,Math.min(3,Number(options.speed||.85)));samples=samples.map(ch=>{const n=Math.max(1,Math.floor(ch.length/speed)),out=new Float32Array(n);for(let i=0;i<n;i++){const pos=i*speed,lo=Math.floor(pos),hi=Math.min(ch.length-1,lo+1);out[i]=ch[lo]+(ch[hi]-ch[lo])*(pos-lo);}return out;});}
  if(slug==="audio-sample-rate-converter"){
    const target=Number(options.sampleRate||44100);samples=samples.map(ch=>{const n=Math.floor(ch.length*target/rate),out=new Float32Array(n);for(let i=0;i<n;i++){const pos=i*rate/target,lo=Math.floor(pos),hi=Math.min(ch.length-1,lo+1);out[i]=ch[lo]+(ch[hi]-ch[lo])*(pos-lo);}return out;});rate=target;
  }
  if(slug==="audio-fade-in-editor"||slug==="audio-fade-out-editor"||slug==="audio-fade-shape-editor"){
    const fadeIn=Math.floor(Number(options.fadeInSeconds??(slug==="audio-fade-out-editor"?0:2))*rate),fadeOut=Math.floor(Number(options.fadeOutSeconds??(slug==="audio-fade-in-editor"?0:2))*rate);for(const ch of samples)for(let i=0;i<ch.length;i++){let gain=1;if(fadeIn>0&&i<fadeIn)gain*=i/fadeIn;if(fadeOut>0&&i>ch.length-fadeOut)gain*=Math.max(0,(ch.length-i)/fadeOut);ch[i]*=gain;}
  }
  if(slug==="audio-normalizer"){let peak=0;for(const ch of samples)for(const v of ch)peak=Math.max(peak,Math.abs(v));const target=dbToGain(Number(options.targetDb??-1));const gain=target/Math.max(peak,1e-8);samples=samples.map(ch=>ch.map(v=>v*gain));}
  if(slug==="audio-peak-limiter"){const ceiling=dbToGain(Number(options.ceilingDb??-1));samples=samples.map(ch=>ch.map(v=>Math.max(-ceiling,Math.min(ceiling,v))));}
  if(slug==="audio-noise-gate"||slug==="audio-silence-trimmer"){
    const threshold=dbToGain(Number(options.thresholdDb??-48));if(slug==="audio-noise-gate"){samples=samples.map(ch=>ch.map(v=>Math.abs(v)<threshold?v*.08:v));}else{let start=0,end=samples[0].length;while(start<end&&samples.every(ch=>Math.abs(ch[start])<threshold))start++;while(end>start&&samples.every(ch=>Math.abs(ch[end-1])<threshold))end--;const pad=Math.floor(Number(options.paddingMs||80)*rate/1000);start=Math.max(0,start-pad);end=Math.min(samples[0].length,end+pad);samples=samples.map(ch=>ch.slice(start,end));}
  }
  if(slug==="audio-declicker"){const threshold=Number(options.sensitivity||55)/100;for(const ch of samples){for(let i=1;i<ch.length-1;i++){const avg=(ch[i-1]+ch[i+1])/2;if(Math.abs(ch[i]-avg)>threshold*.75)ch[i]=avg;}}}
  if(slug==="audio-mono-mixdown"||options.mixMode==="Mono"){const mono=new Float32Array(samples[0].length);for(const ch of samples)for(let i=0;i<mono.length;i++)mono[i]+=ch[i]/samples.length;samples=[mono];}
  if(slug==="audio-channel-balance"&&samples.length>1){const balance=Math.max(-100,Math.min(100,Number(options.balance||0)))/100;samples[0]=samples[0].map(v=>v*Math.max(0,1-balance));samples[1]=samples[1].map(v=>v*Math.max(0,1+balance));}
  if(slug==="audio-channel-mixer"&&samples.length>1){samples[0]=samples[0].map(v=>v*Number(options.leftGain||100)/100);samples[1]=samples[1].map(v=>v*Number(options.rightGain||100)/100);}
  if(slug==="audio-stereo-widener"&&samples.length>1){const width=Number(options.width||120)/100;for(let i=0;i<samples[0].length;i++){const mid=(samples[0][i]+samples[1][i])/2,side=(samples[0][i]-samples[1][i])/2*width;samples[0][i]=mid+side;samples[1][i]=mid-side;}}
  if(["audio-lowpass-filter","audio-highpass-filter","audio-equalizer"].includes(slug)){
    for(const ch of samples){let low=0,prev=0;const lowCut=Number(options.cutoffHz||6000),highCut=Number(options.cutoffHz||120);const lowAlpha=Math.exp(-2*Math.PI*lowCut/rate),highAlpha=Math.exp(-2*Math.PI*highCut/rate);for(let i=0;i<ch.length;i++){const x=ch[i];low=(1-lowAlpha)*x+lowAlpha*low;const high=highAlpha*(prev+x-prev);prev=x;if(slug==="audio-lowpass-filter")ch[i]=low;else if(slug==="audio-highpass-filter")ch[i]=x-low;else ch[i]=low*dbToGain(Number(options.bassDb||0))+((x-low)*dbToGain(Number(options.trebleDb||0)));}}
  }
  if(slug==="audio-echo-delay"||slug==="audio-room-reverb"){
    const delay=Math.max(1,Math.floor((slug==="audio-echo-delay"?Number(options.delayMs||240):Number(options.roomSize||30)*8)*rate/1000));const mix=Number(options.wetMix||25)/100;for(const ch of samples){const original=new Float32Array(ch);for(let i=delay;i<ch.length;i++){const feedback=slug==="audio-echo-delay"?Number(options.feedback||25)/100:.28;ch[i]=original[i]*(1-mix)+ch[i-delay]*feedback*mix;}}
  }
  if(slug==="audio-dynamic-compressor"){const threshold=dbToGain(Number(options.thresholdDb||-18)),ratio=Math.max(1,Number(options.ratio||3));for(const ch of samples)for(let i=0;i<ch.length;i++){const a=Math.abs(ch[i]);if(a>threshold)ch[i]=Math.sign(ch[i])*(threshold+(a-threshold)/ratio);}}
  const names={"audio-normalizer":"normalized","audio-fade-in-editor":"fade-in","audio-fade-out-editor":"fade-out","audio-fade-shape-editor":"faded","audio-silence-trimmer":"trimmed","audio-noise-gate":"gated","audio-declicker":"repaired","audio-mono-mixdown":"mono","audio-stereo-widener":"wide-stereo","audio-channel-balance":"balanced","audio-channel-mixer":"mixed","audio-lowpass-filter":"lowpass","audio-highpass-filter":"highpass","audio-equalizer":"equalized","audio-echo-delay":"echo","audio-room-reverb":"reverb","audio-dynamic-compressor":"compressed","audio-peak-limiter":"limited","audio-tempo-adjuster":"tempo-adjusted","audio-loop-maker":"loop","audio-sample-rate-converter":"resampled","audio-crossfade-joiner":"crossfade"};
  return wavResult(samples,rate,outputFilename(file,names[slug]||"processed","wav"),`Processed ${file.name} locally · ${(samples[0].length/rate).toFixed(2)} seconds`);
}

async function videoElement(file){requireFile(file,"video");const url=URL.createObjectURL(file);const video=document.createElement("video");video.src=url;video.playsInline=true;video.preload="auto";video.muted=false;await new Promise((resolve,reject)=>{video.onloadedmetadata=resolve;video.onerror=()=>reject(new Error("This browser could not read the local video."));});return {video,url};}
async function captureVideoFrame(file,time=0){const {video,url}=await videoElement(file);try{video.currentTime=Math.max(0,Math.min(Number(time)||0,video.duration||0));await new Promise(resolve=>{if(video.readyState>=2)resolve();else video.onseeked=resolve;});const canvas=document.createElement("canvas");canvas.width=video.videoWidth;canvas.height=video.videoHeight;canvas.getContext("2d")?.drawImage(video,0,0);return canvas;}finally{video.pause();video.removeAttribute("src");video.load();URL.revokeObjectURL(url);}}
async function frameSequence(file,count){const {video,url}=await videoElement(file);const frames=[];try{for(let i=0;i<count;i++){video.currentTime=(video.duration||1)*(i+.5)/count;await new Promise(resolve=>{if(video.readyState>=2)resolve();else video.onseeked=resolve;});const canvas=document.createElement("canvas");const scale=Math.min(1,480/video.videoWidth);canvas.width=Math.max(1,video.videoWidth*scale);canvas.height=Math.max(1,video.videoHeight*scale);canvas.getContext("2d")?.drawImage(video,0,0,canvas.width,canvas.height);frames.push(canvas);}return frames;}finally{video.pause();video.removeAttribute("src");video.load();URL.revokeObjectURL(url);}}
async function captureStoryboard(file,count,columns){const frames=await frameSequence(file,count);const cellW=Math.max(...frames.map(f=>f.width)),cellH=Math.max(...frames.map(f=>f.height));const rows=Math.ceil(frames.length/columns),canvas=document.createElement("canvas");canvas.width=columns*cellW;canvas.height=rows*(cellH+24);const ctx=canvas.getContext("2d");ctx.fillStyle="#111";ctx.fillRect(0,0,canvas.width,canvas.height);frames.forEach((f,i)=>{const x=(i%columns)*cellW,y=Math.floor(i/columns)*(cellH+24);ctx.drawImage(f,x,y,cellW,cellH);ctx.fillStyle="#fff";ctx.font="12px system-ui";ctx.fillText(`Frame ${i+1}`,x+8,y+cellH+16);});return canvas;}
async function recordVideo(fileList,slug,options={}){
  const file=fileList[0];const {video,url}=await videoElement(file);const start=Math.max(0,Number(options.start||0)),maxDuration=Math.min(30,Number(options.end)>start?Number(options.end)-start:Number(options.maxSeconds||20));
  if(!video.captureStream&&!video.mozCaptureStream){URL.revokeObjectURL(url);throw new Error("This browser cannot capture video playback. Use the local preview tools instead.");}
  await new Promise((resolve,reject)=>{video.currentTime=Math.min(start,Math.max(0,(video.duration||1)-.05));video.onseeked=resolve;video.onerror=()=>reject(new Error("Could not seek the local video."));});
  const maxSide=1280,scale=Math.min(1,maxSide/Math.max(video.videoWidth,video.videoHeight)),canvas=document.createElement("canvas");canvas.width=Math.max(1,Math.round(video.videoWidth*scale));canvas.height=Math.max(1,Math.round(video.videoHeight*scale));const ctx=canvas.getContext("2d");const fps=30;const stream=canvas.captureStream(fps);let sourceStream;
  try{sourceStream=video.captureStream?video.captureStream():video.mozCaptureStream();for(const track of sourceStream.getAudioTracks())stream.addTrack(track);}catch{}
  if(typeof MediaRecorder==="undefined"){video.pause();URL.revokeObjectURL(url);throw new Error("MediaRecorder is unavailable in this browser.");}
  const mime=["video/webm;codecs=vp9,opus","video/webm;codecs=vp8,opus","video/webm"].find(t=>MediaRecorder.isTypeSupported?.(t))||"";let recorder;try{recorder=new MediaRecorder(stream,mime?{mimeType:mime,videoBitsPerSecond:Math.max(500000,Number(options.bitrate||1200)*1000)}:undefined);}catch{video.pause();URL.revokeObjectURL(url);throw new Error("No browser recording codec is available for this clip.");}
  const chunks=[];return await new Promise(async(resolve,reject)=>{let raf=0;let timer=0;let started=false;const draw=()=>{if(video.readyState>=2){ctx.save();ctx.clearRect(0,0,canvas.width,canvas.height);const filter=slug.includes("grayscale")?"grayscale(1)":slug.includes("sepia")?"sepia(1)":`brightness(${Number(options.brightness||100)}%) contrast(${Number(options.contrast||100)}%) saturate(${Number(options.saturation||100)}%)`;ctx.filter=filter;const angle=slug==="video-mirror-studio"&&options.axis==="Vertical"?0:0;ctx.drawImage(video,0,0,canvas.width,canvas.height);ctx.filter="none";if(slug==="video-watermark-overlay"){ctx.globalAlpha=Number(options.opacity||70)/100;ctx.font="bold 26px system-ui";ctx.fillStyle=options.watermarkColor||"#fff";ctx.fillText(String(options.watermark||"SAMPLE"),20,canvas.height-24);ctx.globalAlpha=1;}if(slug==="video-caption-overlay"){ctx.font=`bold ${Number(options.fontSize||32)}px system-ui`;ctx.textAlign="center";ctx.strokeStyle="#111";ctx.lineWidth=4;ctx.fillStyle=options.captionColor||"#fff";ctx.strokeText(String(options.caption||"Your caption"),canvas.width/2,canvas.height-28,canvas.width*.9);ctx.fillText(String(options.caption||"Your caption"),canvas.width/2,canvas.height-28,canvas.width*.9);}ctx.restore();}if(started&&recorder.state==="recording")raf=requestAnimationFrame(draw);};recorder.ondataavailable=e=>{if(e.data?.size)chunks.push(e.data);};recorder.onerror=()=>{cancelAnimationFrame(raf);clearTimeout(timer);reject(new Error("The browser could not finish recording this video."));};recorder.onstop=()=>{cancelAnimationFrame(raf);clearTimeout(timer);video.pause();for(const track of stream.getTracks())track.stop();for(const track of sourceStream?.getTracks?.()||[])track.stop();video.removeAttribute("src");video.load();URL.revokeObjectURL(url);const blob=new Blob(chunks,{type:recorder.mimeType||mime||"video/webm"});resolve(blobResult(blob,outputFilename(file,slug.replace("video-",""),"webm"),blob.type,`Recorded ${Math.min(maxDuration,video.duration||maxDuration).toFixed(1)} seconds locally · ${formatBytes(blob.size)}`,{previewType:"video"}));};
    try{recorder.start(200);started=true;draw();const speed=slug==="video-slow-motion-editor"?Number(options.speed||.5):slug==="video-timelapse-editor"?Number(options.speed||2):1;video.playbackRate=Math.max(.1,Math.min(8,speed));await video.play();timer=setTimeout(()=>{if(recorder.state!=="inactive")recorder.stop();},maxDuration*1000);video.onended=()=>{if(recorder.state!=="inactive")recorder.stop();};}catch(error){reject(new Error(error?.message||"Playback was blocked before recording started."));}
  });
}

export async function runExpandedMediaTool(slug,files,options={}){
  if(slug.startsWith("image-")||slug.startsWith("photo-")||slug.startsWith("pixel-art")||slug.startsWith("aspect-ratio-")||slug.startsWith("safe-area-")||slug==="polaroid-frame-studio")return runExpandedImageTool(slug,"",files,options);
  if(slug.startsWith("audio-"))return audioTransform(slug,files,options);
  const file=files[0];requireFile(file,"video");
  if(slug==="video-thumbnail-capture"){const canvas=await captureVideoFrame(file,Number(options.seconds||0));const blob=await canvasToBlob(canvas);return blobResult(blob,outputFilename(file,"thumbnail"),"image/png",`Captured frame from ${file.name}`,{previewType:"image"});}
  if(slug==="video-snapshot-sequence"){const frames=await frameSequence(file,Number(options.frames||8));const {zipSync}=await import("fflate");const entries={};for(let i=0;i<frames.length;i++){const blob=await canvasToBlob(frames[i]);entries[`frame-${String(i+1).padStart(3,"0")}.png`]=new Uint8Array(await blob.arrayBuffer());}const zipped=zipSync(entries,{level:5});return blobResult(new Blob([zipped],{type:"application/zip"}),outputFilename(file,"frames","zip"),"application/zip",`Created ${frames.length} local PNG frames.`,{previewType:"text"});}
  if(slug==="video-storyboard-exporter"){const canvas=await captureStoryboard(file,Number(options.frames||8),Number(options.columns||4));const blob=await canvasToBlob(canvas);return blobResult(blob,outputFilename(file,"storyboard"),"image/png","Storyboard contact sheet",{previewType:"image"});}
  return recordVideo(files,slug,options);
}
