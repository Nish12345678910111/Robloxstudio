const enc=new TextEncoder();
const b64u=value=>btoa(String.fromCharCode(...new Uint8Array(value))).replaceAll("+","-").replaceAll("/","_").replace(/=+$/,"");
const unb64=value=>Uint8Array.from(atob(String(value).replaceAll("-","+").replaceAll("_","/")+"=".repeat((4-String(value).length%4)%4)),c=>c.charCodeAt(0));
const cat=(...parts)=>{const out=new Uint8Array(parts.reduce((n,p)=>n+p.length,0));let at=0;for(const p of parts){out.set(p,at);at+=p.length;}return out;};
async function hkdf(ikm,salt,info,length){
  const key=await crypto.subtle.importKey("raw",ikm,"HKDF",false,["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({name:"HKDF",hash:"SHA-256",salt,info},key,length*8));
}
async function vapidToken(endpoint,env){
  const pub=unb64(env.VAPID_PUBLIC_KEY),d=unb64(env.VAPID_PRIVATE_KEY);
  if(pub.length!==65||d.length!==32)throw new Error("VAPID keys must be an uncompressed P-256 public key and 32-byte private scalar.");
  const jwk={kty:"EC",crv:"P-256",x:b64u(pub.slice(1,33)),y:b64u(pub.slice(33,65)),d:b64u(d),ext:true,key_ops:["sign"]};
  const key=await crypto.subtle.importKey("jwk",jwk,{name:"ECDSA",namedCurve:"P-256"},false,["sign"]);
  const origin=new URL(endpoint).origin,now=Math.floor(Date.now()/1000);
  const head=b64u(enc.encode(JSON.stringify({typ:"JWT",alg:"ES256"})));
  const body=b64u(enc.encode(JSON.stringify({aud:origin,exp:now+43200,sub:String(env.VAPID_SUBJECT||"mailto:admin@nishcloudphone.vercel.app")})));
  const input=head+"."+body;
  const sig=new Uint8Array(await crypto.subtle.sign({name:"ECDSA",hash:"SHA-256"},key,enc.encode(input)));
  return input+"."+b64u(sig);
}
async function encryptedBody(subscription,payload){
  const ua=unb64(subscription.p256dh),auth=unb64(subscription.auth);
  if(ua.length!==65||auth.length!==16)throw new Error("Invalid push subscription keys.");
  const receiver=await crypto.subtle.importKey("raw",ua,{name:"ECDH",namedCurve:"P-256"},false,[]);
  const pair=await crypto.subtle.generateKey({name:"ECDH",namedCurve:"P-256"},true,["deriveBits"]);
  const as= new Uint8Array(await crypto.subtle.exportKey("raw",pair.publicKey));
  const shared=new Uint8Array(await crypto.subtle.deriveBits({name:"ECDH",public:receiver},pair.privateKey,256));
  const ikm=await hkdf(shared,auth,cat(enc.encode("WebPush: info\0"),ua,as),32);
  const salt=crypto.getRandomValues(new Uint8Array(16));
  const cek=await hkdf(ikm,salt,enc.encode("Content-Encoding: aes128gcm\0"),16);
  const nonce=await hkdf(ikm,salt,enc.encode("Content-Encoding: nonce\0"),12);
  const aes=await crypto.subtle.importKey("raw",cek,{name:"AES-GCM"},false,["encrypt"]);
  const plain=cat(enc.encode(JSON.stringify(payload)),new Uint8Array([2]));
  const cipher=new Uint8Array(await crypto.subtle.encrypt({name:"AES-GCM",iv:nonce,tagLength:128},aes,plain));
  const header=new Uint8Array(21);header.set(salt,0);new DataView(header.buffer).setUint32(16,4096,false);header[20]=as.length;
  return cat(header,as,cipher);
}
export async function notifyFriendMessage(userId,payload,env){
  if(!env.VAPID_PUBLIC_KEY||!env.VAPID_PRIVATE_KEY)return;
  const {listPushSubscriptions,deletePushSubscription}=await import("./db.js");
  const subscriptions=await listPushSubscriptions(userId,env);
  await Promise.all(subscriptions.map(async sub=>{
    try{
      const endpoint=new URL(sub.endpoint);
      if(endpoint.protocol!=="https:"||endpoint.username||endpoint.password)throw new Error("Invalid push endpoint.");
      const jwt=await vapidToken(sub.endpoint,env),body=await encryptedBody(sub,payload);
      const response=await fetch(sub.endpoint,{method:"POST",headers:{
        Authorization:"vapid t="+jwt+", k="+env.VAPID_PUBLIC_KEY,
        "Content-Type":"application/octet-stream","Content-Encoding":"aes128gcm","TTL":"60","Urgency":"high"
      },body});
      if(response.status===404||response.status===410)await deletePushSubscription(sub.endpoint,env);
    }catch(error){console.warn("[push] notification delivery failed:",String(error?.message||error).slice(0,180));}
  }));
}
