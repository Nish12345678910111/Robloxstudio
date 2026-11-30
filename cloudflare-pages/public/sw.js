self.addEventListener("push",event=>{
  let data={title:"Nish Cloud Phone",body:"You have a new message.",url:"/cloudphone"};
  try{data={...data,...event.data.json()};}catch{}
  event.waitUntil(self.registration.showNotification(data.title||"New friend message",{
    body:data.body||"You have a new message.",icon:"/favicon.ico",badge:"/favicon.ico",
    tag:"ncp-friend-message",renotify:true,data:{url:data.url||"/cloudphone"}
  }));
});
self.addEventListener("notificationclick",event=>{
  event.notification.close();
  const target=new URL(event.notification.data?.url||"/cloudphone",self.location.origin).href;
  event.waitUntil(clients.matchAll({type:"window",includeUncontrolled:true}).then(windows=>{
    for(const client of windows){if(new URL(client.url).origin===self.location.origin){client.navigate(target);return client.focus();}}
    return clients.openWindow(target);
  }));
});
