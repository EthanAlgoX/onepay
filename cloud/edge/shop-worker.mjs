// The merchant deploys this small, project-scoped Worker to a dedicated HTTPS host.
// Keep the source literal: bundlers can rename variables in Function.toString().
export function shopWorker(upstream, project, domain, binding) {
  const options = JSON.stringify({ upstream, project, domain, binding });
  return (
    `// OnePay · simulated checkout only. No account keys required.
const {upstream,project,domain,binding} = ${options};
` +
    String.raw`
const deny = (status) => new Response('测试收银台暂不可用。', {status,headers:{'Content-Type':'text/plain;charset=utf-8','Cache-Control':'no-store'}});
export default {
  async fetch(request) {
    const url = new URL(request.url);
    const method = request.method;
    if(url.origin!=='https://'+domain || url.search || !['GET','POST'].includes(method))return deny(404);
    const link=/^\/pay\/(prj_[a-f0-9]{32})\.[a-f0-9]{48}$/.exec(url.pathname);
    if(!link || link[1]!==project)return deny(404);
    const headers = new Headers({'X-OnePay-Store':binding});
    const cookie=request.headers.get('cookie')?.split(';').map(v=>v.trim()).find(v=>/^__Host-shop-guest=[a-f0-9]{64}$/.test(v));
    if(cookie)headers.set('cookie',cookie.replace('__Host-shop-guest=','__Host-onepay-guest='));
    if(method==='POST'){
      if(request.headers.get('origin')!==url.origin || !cookie)return deny(403);
      if(request.headers.get('content-type')?.split(';')[0]!=='application/x-www-form-urlencoded') return deny(415);
      headers.set('Origin',upstream);
      headers.set('Content-Type','application/x-www-form-urlencoded');
    }
    try {
      const r=await fetch(upstream+url.pathname,{
        method,headers,body:method==='POST'?request.body:undefined,
        redirect:'manual',credentials:'omit',signal:AbortSignal.timeout(12000)
      });
      if(r.status!==200 || r.headers.get('content-type')?.split(';')[0]!=='text/html' || r.headers.get('x-onepay-store')!==binding)
        return deny(r.status>=400&&r.status<500?r.status:502);
      const out=new Headers({'Content-Type':'text/html;charset=utf-8','Cache-Control':'private, no-store','Referrer-Policy':'strict-origin','X-Content-Type-Options':'nosniff','X-Robots-Tag':'noindex,nofollow',
        'Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'"});
      const guest=/^__Host-onepay-guest=([0-9a-f]{64});/.exec(r.headers.get('set-cookie')||'');
      if(guest)out.set('set-cookie','__Host-shop-guest='+guest[1]+'; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=7776000');
      return new Response(r.body,{headers:out});
    }catch{return deny(502);}
  }
};
`
  );
}
