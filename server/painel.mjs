// Painel de aprovação de uma marca, servido num domínio próprio (ex.: https://painel.zacseguros.com.br).
//
// Login: o domínio fica atrás do Cloudflare Access (código por e-mail ou Google). O Access entrega
// ao Worker um JWT assinado (Cf-Access-Jwt-Assertion); aqui ele é verificado de novo (assinatura RS256,
// emissor, público e validade) e o e-mail precisa estar em PAINEL_USERS. Sem isso, nada é lido.
//
// Papéis:
//  - reviewer (ex.: Nathalia): vê os posts da marca e registra "aprovado" ou "ajuste" com observação.
//  - owner (Caroline): vê tudo e dá o OK final, que aprova a versão no Leonardo e, com a publicação
//    ligada, agenda nas redes. Sem a aprovação vigente de quem revisa, o OK é recusado.
//
// Configuração (não são segredos):
//  PAINEL_ORIGIN       https://painel.zacseguros.com.br
//  PAINEL_BRAND        zac
//  ACCESS_TEAM_DOMAIN  https://<equipe>.cloudflareaccess.com
//  ACCESS_AUD          AUD da aplicação no Access
//  PAINEL_USERS        {"email@x":{"name":"Nathalia","role":"reviewer"},"outro@x":{"name":"Caroline","role":"owner"}}
import {fail,json,body} from './security.mjs';
import {statement,audit,now} from './store.mjs';
import {brand as brandOf} from './brands.mjs';
import {batchesByBrand,batchDetail,approveBatch,scheduleBatch,createBatch} from './calendar.mjs';
import {uploadMedia} from './media.mjs';

const ROLES=new Set(['reviewer','owner']);
const enc=new TextEncoder();
const b64=s=>{s=s.replaceAll('-','+').replaceAll('_','/');while(s.length%4)s+='=';return Uint8Array.from(atob(s),c=>c.charCodeAt(0))};
const parseB64JSON=s=>{try{return JSON.parse(new TextDecoder().decode(b64(s)))}catch{return null}};

export function painelOrigin(env){
 if(!env.PAINEL_ORIGIN)return null;
 let u;try{u=new URL(env.PAINEL_ORIGIN)}catch{return null}
 return u.protocol==='https:'&&u.origin===env.PAINEL_ORIGIN?u.origin:null;
}
export const isPainelHost=(env,url)=>{const o=painelOrigin(env);return !!o&&url.origin===o};

function users(env){
 let raw=env.PAINEL_USERS;if(!raw)fail(503,'Configure PAINEL_USERS.');
 try{raw=typeof raw==='string'?JSON.parse(raw):raw}catch{fail(503,'PAINEL_USERS não é um JSON válido.')}
 const out=new Map();
 for(const [email,cfg] of Object.entries(raw||{})){
  const e=String(email).trim().toLowerCase();
  if(!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)||!cfg||!ROLES.has(cfg.role))fail(503,'Usuário inválido em PAINEL_USERS.');
  out.set(e,{email:e,name:String(cfg.name||e.split('@')[0]).slice(0,60),role:cfg.role});
 }
 return out;
}

// Chaves públicas do Access, com cache curto (o Access gira as chaves periodicamente).
let keyCache={team:'',at:0,keys:[]};
async function accessKeys(team,force=false){
 if(!force&&keyCache.team===team&&Date.now()-keyCache.at<600000)return keyCache.keys;
 let r;try{r=await fetch(team+'/cdn-cgi/access/certs',{signal:AbortSignal.timeout(10000)})}catch{fail(502,'Não foi possível validar o login agora.')}
 if(!r.ok)fail(502,'Não foi possível validar o login agora.');
 const data=await r.json().catch(()=>null);const keys=Array.isArray(data?.keys)?data.keys:[];
 keyCache={team,at:Date.now(),keys};return keys;
}
export function resetAccessKeys(){keyCache={team:'',at:0,keys:[]}}

export async function verifyAccessToken(env,token){
 const team=env.ACCESS_TEAM_DOMAIN,aud=env.ACCESS_AUD;
 let t;try{t=new URL(team)}catch{fail(503,'Configure ACCESS_TEAM_DOMAIN.')}
 if(t.protocol!=='https:'||t.origin!==team||!t.hostname.endsWith('.cloudflareaccess.com'))fail(503,'ACCESS_TEAM_DOMAIN deve ser https://<equipe>.cloudflareaccess.com.');
 if(!aud||aud.length<16)fail(503,'Configure ACCESS_AUD.');
 const parts=String(token||'').split('.');if(parts.length!==3)fail(401,'Entre pelo login do painel.');
 const header=parseB64JSON(parts[0]),payload=parseB64JSON(parts[1]);
 if(!header||!payload||header.alg!=='RS256'||typeof header.kid!=='string')fail(401,'Login inválido.');
 let jwk=(await accessKeys(team)).find(k=>k.kid===header.kid);
 if(!jwk)jwk=(await accessKeys(team,true)).find(k=>k.kid===header.kid);
 if(!jwk)fail(401,'Login inválido.');
 let ok=false;
 try{
  const key=await crypto.subtle.importKey('jwk',{kty:jwk.kty,n:jwk.n,e:jwk.e,alg:'RS256',ext:true},{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['verify']);
  ok=await crypto.subtle.verify('RSASSA-PKCS1-v1_5',key,b64(parts[2]),enc.encode(parts[0]+'.'+parts[1]));
 }catch{ok=false}
 if(!ok)fail(401,'Login inválido.');
 const sec=Math.floor(Date.now()/1000),skew=60;
 const auds=Array.isArray(payload.aud)?payload.aud:[payload.aud];
 if(payload.iss!==team||!auds.includes(aud))fail(401,'Login de outra aplicação.');
 if(typeof payload.exp!=='number'||payload.exp<sec-skew||(typeof payload.nbf==='number'&&payload.nbf>sec+skew))fail(401,'Login expirado. Entre de novo.');
 if(typeof payload.email!=='string')fail(401,'Login sem e-mail.');
 return payload.email.trim().toLowerCase();
}

export async function painelUser(request,env){
 const email=await verifyAccessToken(env,request.headers.get('Cf-Access-Jwt-Assertion'));
 const user=users(env).get(email);if(!user)fail(403,'Este e-mail não tem acesso ao painel.');
 return user;
}

const dataOwner=env=>{const o=env.PAINEL_DATA_OWNER||env.GITHUB_ALLOWED_ID;if(!o)fail(503,'Configure a conta dona dos dados.');return String(o)};
const painelBrand=env=>brandOf(env,env.PAINEL_BRAND||'').id;

async function mediaPaths(env,owner,ids){
 if(!ids.length)return new Map();
 const rows=(await statement(env,'SELECT id,public_token FROM media_assets WHERE owner=? AND id IN (SELECT value FROM json_each(?))',owner,JSON.stringify(ids)).all()).results;
 return new Map(rows.map(r=>[r.id,'/m/'+r.public_token+'.jpg']));
}
const versionsOf=b=>Object.fromEntries(b.items.map(i=>[i.rootId,i.recordId]).sort((x,y)=>x[0].localeCompare(y[0])));
const sameVersions=(a,b)=>JSON.stringify(a)===JSON.stringify(b);

function statusOf(b,reviews){
 const cur=b.items.filter(i=>i.job&&i.job.forCurrentVersion);
 if(cur.some(i=>i.job.status==='published'))return 'publicado';
 if(cur.some(i=>['pending','preparing','publishing'].includes(i.job.status)))return 'agendado';
 if(b.items.length&&b.items.every(i=>i.approved))return 'liberado';
 const last=reviews.filter(r=>r.decision!=='liberado').at(-1);
 if(last&&last.current)return last.decision;
 return 'aguardando';
}

async function present(env,owner,batches,user){
 const ids=batches.flatMap(b=>[b.mediaId,...b.extraMediaIds].filter(Boolean));
 const paths=await mediaPaths(env,owner,[...new Set(ids)]);
 const all=batches.length?(await statement(env,'SELECT * FROM batch_reviews WHERE owner=? AND batch_id IN (SELECT value FROM json_each(?)) ORDER BY id',owner,JSON.stringify(batches.map(b=>b.id))).all()).results:[];
 return batches.map(b=>{
  const versions=versionsOf(b);
  const reviews=all.filter(r=>r.batch_id===b.id).map(r=>{let v={};try{v=JSON.parse(r.versions)}catch{}return {decision:r.decision,note:r.note,name:r.reviewer_name,at:r.at,current:sameVersions(v,versions)}});
  const status=statusOf(b,reviews);
  const ig=b.items.find(i=>i.platform==='Instagram')||b.items[0];
  const last=reviews.filter(r=>r.decision!=='liberado').at(-1);
  return {id:b.id,title:b.title,plannedAt:b.datePending?null:b.plannedAt,format:b.format,teamNote:b.teamNote,
   caption:ig?.text||'',networks:b.items.map(i=>i.platform),
   media:[b.mediaId,...b.extraMediaIds].filter(Boolean).map(id=>paths.get(id)).filter(Boolean),
   status,reviews:reviews.slice(-6),revisedAfterReview:!!last&&!last.current,
   canDecide:user.role==='reviewer'&&['aguardando','aprovado','ajuste'].includes(status),
   canRelease:user.role==='owner'&&status==='aprovado'};
 });
}

async function oneBatch(env,owner,id){
 const b=await batchDetail(env,owner,id);
 if(b.brand!==painelBrand(env))fail(404,'Post não encontrado.');
 return b;
}

export async function painelRoute(request,env,url){
 const path=url.pathname,method=request.method;
 // Foto enviada pela dona no painel: corpo JPEG (não JSON), mesma origem, login do Access.
 if(path==='/api/painel/media'&&method==='POST'){
  const user=await painelUser(request,env);if(user.role!=='owner')fail(403,'Só a administração envia artes.');
  const m=await uploadMedia(request,env,dataOwner(env),painelOrigin(env));
  return json({id:m.id,name:m.name},201);
 }
 if(method==='POST'){
  if(request.headers.get('Origin')!==painelOrigin(env))fail(403,'Origem não autorizada.');
  if(!request.headers.get('Content-Type')?.startsWith('application/json'))fail(415,'Envie JSON.');
 }
 const user=await painelUser(request,env),owner=dataOwner(env),brandId=painelBrand(env);
 if(path==='/api/painel/me'&&method==='GET'){
  const b=brandOf(env,brandId);
  return json({name:user.name,email:user.email,role:user.role,brand:{id:b.id,label:b.label,instagramUsername:b.instagramUsername||null},publishing:env.PUBLISHING_ENABLED==='true'});
 }
 if(path==='/api/painel/posts'&&method==='GET'){
  return json({posts:await present(env,owner,await batchesByBrand(env,owner,brandId),user)});
 }
 if(path==='/api/painel/decision'&&method==='POST'){
  if(user.role!=='reviewer')fail(403,'Só quem revisa registra a decisão.');
  const input=await body(request,20000);
  const decision=input?.decision,note=typeof input?.note==='string'?input.note.trim().slice(0,2000):'';
  if(!['aprovado','ajuste'].includes(decision))fail(400,'Decisão inválida.');
  if(decision==='ajuste'&&!note)fail(400,'Escreva o que precisa ajustar.');
  const b=await oneBatch(env,owner,input?.batchId);
  const [view]=await present(env,owner,[b],user);
  if(!view.canDecide)fail(409,'Este post já foi liberado pela administração.');
  const at=now();
  await statement(env,'INSERT INTO batch_reviews(owner,batch_id,decision,note,reviewer_email,reviewer_name,versions,at) VALUES(?,?,?,?,?,?,?,?)',owner,b.id,decision,note,user.email,user.name,JSON.stringify(versionsOf(b)),at).run();
  await audit(env,owner,'painel_'+decision+':'+user.email,b.id);
  const [after]=await present(env,owner,[await oneBatch(env,owner,b.id)],user);
  return json({post:after});
 }
 // Novo post da marca, criado pela dona (importação). Vai para "Aguardando aprovação".
 if(path==='/api/painel/posts'&&method==='POST'){
  if(user.role!=='owner')fail(403,'Só a administração cria posts.');
  const input=await body(request,60000);
  const title=typeof input?.title==='string'?input.title.trim().slice(0,200):'';
  if(!title)fail(400,'Informe o título do post.');
  const ids=Array.isArray(input?.mediaIds)?input.mediaIds:[];
  if(!ids.length||ids.length>10)fail(400,'Envie de 1 a 10 artes.');
  const dup=await statement(env,'SELECT id FROM post_batches WHERE owner=? AND brand=? AND title=? LIMIT 1',owner,brandId,title).first();
  if(dup)fail(409,'Já existe um post com este título.');
  const dated=typeof input?.plannedAt==='string'&&input.plannedAt.trim()!=='';
  const b=await createBatch(env,owner,{brand:brandId,title,caption:input?.caption,networks:['Instagram'],mediaId:ids[0],extraMediaIds:ids.slice(1),
   plannedAt:dated?input.plannedAt:new Date(Date.now()+30*86400000).toISOString(),datePending:!dated,format:input?.format??'',teamNote:input?.teamNote??''});
  await audit(env,owner,'painel_create:'+user.email,b.id);
  const [view]=await present(env,owner,[b],user);
  return json({post:view},201);
 }
 if(path==='/api/painel/release'&&method==='POST'){
  if(user.role!=='owner')fail(403,'Só a administração libera para as redes.');
  const input=await body(request,5000);
  const b=await oneBatch(env,owner,input?.batchId);
  const [view]=await present(env,owner,[b],user);
  if(!view.canRelease)fail(409,'Libere só posts aprovados na versão atual.');
  const approved=await approveBatch(env,owner,b.id);
  const failed=approved.results.filter(r=>!r.ok);
  if(failed.length)fail(409,'Não foi possível liberar: '+failed.map(r=>r.platform+': '+r.error).join(' '));
  let scheduled=null,message='Liberado. Vai para as redes quando a publicação for ligada.';
  if(env.PUBLISHING_ENABLED==='true'){
   if(b.datePending)message='Liberado. Defina a data para agendar.';
   else{scheduled=(await scheduleBatch(env,owner,b.id)).results;message=scheduled.every(r=>r.ok)?'Liberado e agendado.':'Liberado. Algumas redes não agendaram: '+scheduled.filter(r=>!r.ok).map(r=>r.platform+': '+r.error).join(' ')}
  }
  await statement(env,'INSERT INTO batch_reviews(owner,batch_id,decision,note,reviewer_email,reviewer_name,versions,at) VALUES(?,?,?,?,?,?,?,?)',owner,b.id,'liberado','',user.email,user.name,JSON.stringify(versionsOf(b)),now()).run();
  await audit(env,owner,'painel_release:'+user.email,b.id);
  const [after]=await present(env,owner,[await oneBatch(env,owner,b.id)],user);
  return json({post:after,scheduled,message});
 }
 fail(404,'Rota não encontrada.');
}

// Páginas estáticas permitidas neste domínio. O restante do Leonardo não aparece aqui.
const PAGES=new Map([['/','/painel'],['/index.html','/painel'],['/painel.js','/painel.js'],['/painel.css','/painel.css']]);
export async function painelHost(request,env,url){
 const path=url.pathname;
 if(path.startsWith('/api/painel/'))return painelRoute(request,env,url);
 const page=PAGES.get(path);
 if(page&&['GET','HEAD'].includes(request.method))return env.ASSETS.fetch(new Request(new URL(page,url).href,request));
 return new Response('Not found',{status:404,headers:{'Cache-Control':'no-store'}});
}
