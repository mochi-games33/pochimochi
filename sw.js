const PREFIX='pochimochi-', CACHE=PREFIX+'v2.4';
const SHELL=[
  './','./index.html','./manifest.webmanifest','./icons/icon-192.png','./icons/icon-512.png',
  './icons/maskable-512.png','./icons/apple-touch-icon.png','./fonts/DotGothic16-Regular.ttf'
];
const scope=new URL(self.registration.scope), page=new URL('./index.html',scope).href;
const cacheable=r=>r.ok&&!r.redirected&&r.type==='basic';

self.addEventListener('install',event=>{
  event.waitUntil(caches.open(CACHE).then(cache=>Promise.all(SHELL.map(async path=>{
    const url=new URL(path,scope).href, response=await fetch(url,{cache:'reload'});
    if(!cacheable(response))throw new Error('Precache failed for '+path);
    await cache.put(url,response);
  }))));
});

self.addEventListener('activate',event=>{
  event.waitUntil(caches.keys().then(keys=>Promise.all(keys
    .filter(key=>key.startsWith(PREFIX)&&key!==CACHE).map(key=>caches.delete(key)))));
});

self.addEventListener('fetch',event=>{
  const request=event.request, url=new URL(request.url);
  if(request.method!=='GET'||url.origin!==scope.origin||!url.pathname.startsWith(scope.pathname))return;
  const nav=request.mode==='navigate';
  if(nav)url.search='';
  const shellNav=nav&&(url.href===scope.href||url.href===page);
  const key=shellNav?page:url.href, opened=caches.open(CACHE);
  const cached=opened.then(cache=>cache.match(key));
  const fresh=cached.then(async ()=>{
    const cache=await opened;
    const response=await fetch(shellNav?page:request,{cache:'no-cache'});
    if(cacheable(response))await cache.put(key,response.clone());
    return response;
  });
  event.waitUntil(fresh.catch(()=>{}));
  event.respondWith(cached.then(async hit=>{
    if(hit)return hit;
    try{return await fresh}
    catch(error){
      const fallback=nav&&await (await opened).match(page);
      if(fallback)return fallback;
      throw error;
    }
  }));
});
