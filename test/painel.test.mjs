import {test} from 'node:test';
import assert from 'node:assert/strict';
import {d1,r2,mockFetch} from './support/d1.mjs';
import {handle} from '../server/worker.mjs';
import {sign} from '../server/security.mjs';
import {resetAccessKeys} from '../server/painel.mjs';

const JPEG=new Uint8Array([0xFF,0xD8,0xFF,0xE0,1,2,3,4,5,0xFF,0xD9]);
const PAINEL='https://painel.zac.example',TEAM='https://zac.cloudflareaccess.com',AUD='a'.repeat(64);
const future=(h=48)=>new Date(Date.now()+h*3600000).toISOString();
const b64u=b=>Buffer.from(b).toString('base64url');

const keys=await crypto.subtle.generateKey({name:'RSASSA-PKCS1-v1_5',modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'},true,['sign','verify']);
const other=await crypto.subtle.generateKey({name:'RSASSA-PKCS1-v1_5',modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'},true,['sign','verify']);
const jwk={...await crypto.subtle.exportKey('jwk',keys.publicKey),kid:'k1'};
async function accessToken(email,{aud=AUD,iss=TEAM,exp=Math.floor(Date.now()/1000)+600,key=keys.privateKey}={}){
 const h=b64u(JSON.stringify({alg:'RS256',kid:'k1',typ:'JWT'})),p=b64u(JSON.stringify({email,aud:[aud],iss,exp,iat:Math.floor(Date.now()/1000)}));
 const sig=await crypto.subtle.sign('RSASSA-PKCS1-v1_5',key,new TextEncoder().encode(h+'.'+p));
 return h+'.'+p+'.'+b64u(new Uint8Array(sig));
}
function fixture(){
 const {sql,DB}=d1();
 const env={DB,MEDIA:r2(),ASSETS:{fetch:r=>new Response('asset:'+new URL(r.url).pathname)},APP_ORIGIN:'https://engine.example',SESSION_SECRET:'session-secret-with-more-than-thirty-two-chars',
  GITHUB_ALLOWED_ID:'owner',GITHUB_CLIENT_ID:'id',GITHUB_CLIENT_SECRET:'secret',PUBLISHING_ENABLED:'false',
  LEONARDO_BRANDS:JSON.stringify({zac:{label:'ZAC Assessoria',instagramUsername:'zac_assessoria'}}),
  PAINEL_ORIGIN:PAINEL,PAINEL_BRAND:'zac',ACCESS_TEAM_DOMAIN:TEAM,ACCESS_AUD:AUD,
  PAINEL_USERS:JSON.stringify({'nathalia@zac.example':{name:'Nathalia',role:'reviewer'},'carol@example.com':{name:'Caroline',role:'owner'}})};
 return {sql,env};
}
async function owner(env,path,data){
 const token=await sign(env,{sub:'owner',login:'caroline'},'session');
 const body=data===undefined?undefined:JSON.stringify(data);
 return handle(new Request(env.APP_ORIGIN+path,{method:body===undefined?'GET':'POST',headers:{Cookie:'__Host-smezi_session='+token,Origin:env.APP_ORIGIN,'Content-Type':'application/json'},body}),env);
}
async function photo(env){
 const token=await sign(env,{sub:'owner',login:'caroline'},'session');
 return (await handle(new Request(env.APP_ORIGIN+'/api/media?name=a.jpg',{method:'POST',headers:{Cookie:'__Host-smezi_session='+token,Origin:env.APP_ORIGIN,'Content-Type':'image/jpeg'},body:JPEG}),env)).json();
}
async function painel(env,email,path,data,{origin=PAINEL,token}={}){
 const t=token??(email?await accessToken(email):undefined);
 const body=data===undefined?undefined:JSON.stringify(data);
 return handle(new Request(PAINEL+path,{method:body===undefined?'GET':'POST',headers:{...(t?{'Cf-Access-Jwt-Assertion':t}:{}),Origin:origin,'Content-Type':'application/json'},body}),env);
}
const NAT='nathalia@zac.example',CAROL='carol@example.com';

async function seed(env){
 const m1=await photo(env),m2=await photo(env);
 const zac=await (await owner(env,'/api/batches',{caption:'Legenda ZAC',networks:['Instagram'],mediaId:m1.id,extraMediaIds:[m2.id],plannedAt:future(),brand:'zac',format:'Carrossel',teamNote:'Conferir logo',title:'B · Suporte'})).json();
 const undated=await (await owner(env,'/api/batches',{caption:'Vale do Sinos',networks:['Instagram'],mediaId:m1.id,plannedAt:future(200),brand:'zac',datePending:true,title:'A · Vale do Sinos'})).json();
 const cws=await (await owner(env,'/api/batches',{caption:'Post CWS',networks:['X'],plannedAt:future()})).json();
 return {zac,undated,cws};
}

test('painel domain serves only its page, photos and API; the Leonardo domain is unchanged',async()=>{
 const {env}=fixture();
 assert.equal(await (await handle(new Request(PAINEL+'/'),env)).text(),'asset:/painel');
 assert.equal(await (await handle(new Request(PAINEL+'/painel.js'),env)).text(),'asset:/painel.js');
 assert.equal((await handle(new Request(PAINEL+'/calendar.html'),env)).status,404);
 assert.equal((await handle(new Request(PAINEL+'/api/state'),env)).status,404);
 assert.equal(await (await handle(new Request(env.APP_ORIGIN+'/'),env)).text(),'asset:/');
});

test('login: requires a valid Access token for this app and an e-mail on the list',async()=>{
 const {env}=fixture();resetAccessKeys();
 const calls=mockFetch([['/cdn-cgi/access/certs',{keys:[jwk]}]]);
 try{
  assert.equal((await painel(env,null,'/api/painel/me')).status,401);
  assert.equal((await painel(env,null,'/api/painel/me',undefined,{token:await accessToken(NAT,{aud:'b'.repeat(64)})})).status,401);
  assert.equal((await painel(env,null,'/api/painel/me',undefined,{token:await accessToken(NAT,{iss:'https://evil.cloudflareaccess.com'})})).status,401);
  assert.equal((await painel(env,null,'/api/painel/me',undefined,{token:await accessToken(NAT,{exp:Math.floor(Date.now()/1000)-600})})).status,401);
  assert.equal((await painel(env,null,'/api/painel/me',undefined,{token:await accessToken(NAT,{key:other.privateKey})})).status,401);
  assert.equal((await painel(env,'intruso@zac.example','/api/painel/me')).status,403);
  const me=await (await painel(env,'Nathalia@ZAC.example','/api/painel/me')).json();
  assert.deepEqual([me.name,me.role,me.brand.id,me.brand.instagramUsername],['Nathalia','reviewer','zac','zac_assessoria']);
  assert.ok(calls.calls.every(c=>c.url===TEAM+'/cdn-cgi/access/certs'));
 }finally{calls.restore()}
});

test('reviewer sees only the brand posts, decides with name and time; owner releases; history is kept',async()=>{
 const {env,sql}=fixture();resetAccessKeys();
 const calls=mockFetch([['/cdn-cgi/access/certs',{keys:[jwk]}]]);
 try{
  const {zac,undated}=await seed(env);
  const list=(await (await painel(env,NAT,'/api/painel/posts')).json()).posts;
  assert.deepEqual(list.map(p=>p.title).sort(),['A · Vale do Sinos','B · Suporte']);
  const b=list.find(p=>p.id===zac.id),a=list.find(p=>p.id===undated.id);
  assert.equal(b.media.length,2);assert.match(b.media[0],/^\/m\/[a-f0-9]{32}\.jpg$/);
  assert.deepEqual([b.status,b.canDecide,b.canRelease,b.format,b.teamNote],['aguardando',true,false,'Carrossel','Conferir logo']);
  assert.equal(a.plannedAt,null);
  // A foto pública também abre pelo domínio do painel.
  assert.equal((await handle(new Request(PAINEL+b.media[0]),env)).status,200);

  assert.equal((await painel(env,NAT,'/api/painel/decision',{batchId:zac.id,decision:'ajuste',note:''})).status,400);
  assert.equal((await painel(env,NAT,'/api/painel/decision',{batchId:zac.id,decision:'aprovado'},{origin:'https://evil.example'})).status,403);
  assert.equal((await painel(env,CAROL,'/api/painel/decision',{batchId:zac.id,decision:'aprovado'})).status,403);
  const cwsId=sql.prepare("SELECT id FROM post_batches WHERE brand='cws'").get().id;
  assert.equal((await painel(env,NAT,'/api/painel/decision',{batchId:cwsId,decision:'aprovado'})).status,404);

  let r=await (await painel(env,NAT,'/api/painel/decision',{batchId:zac.id,decision:'ajuste',note:'Trocar a foto do slide 2'})).json();
  assert.equal(r.post.status,'ajuste');
  r=await (await painel(env,NAT,'/api/painel/decision',{batchId:zac.id,decision:'aprovado',note:'Pode seguir'})).json();
  assert.equal(r.post.status,'aprovado');
  assert.deepEqual(r.post.reviews.map(x=>[x.decision,x.name,x.note,x.current]),[['ajuste','Nathalia','Trocar a foto do slide 2',true],['aprovado','Nathalia','Pode seguir',true]]);
  assert.ok(Date.parse(r.post.reviews[1].at));

  assert.equal((await painel(env,NAT,'/api/painel/release',{batchId:zac.id})).status,403);
  assert.equal((await painel(env,CAROL,'/api/painel/release',{batchId:undated.id})).status,409);
  const rel=await (await painel(env,CAROL,'/api/painel/release',{batchId:zac.id})).json();
  assert.equal(rel.post.status,'liberado');assert.equal(rel.scheduled,null);
  assert.equal(sql.prepare('SELECT COUNT(*) n FROM approvals').get().n,1);
  assert.equal((await painel(env,NAT,'/api/painel/decision',{batchId:zac.id,decision:'ajuste',note:'Mais uma coisa'})).status,409);
  assert.equal(sql.prepare("SELECT COUNT(*) n FROM audit WHERE action LIKE 'painel_%'").get().n,3);
  assert.deepEqual(rel.post.reviews.at(-1).decision+'/'+rel.post.reviews.at(-1).name,'liberado/Caroline');
 }finally{calls.restore()}
});

test('a new text version after approval needs a new review before the owner can release',async()=>{
 const {env}=fixture();resetAccessKeys();
 const calls=mockFetch([['/cdn-cgi/access/certs',{keys:[jwk]}]]);
 try{
  const {zac}=await seed(env);
  await painel(env,NAT,'/api/painel/decision',{batchId:zac.id,decision:'aprovado'});
  assert.equal((await owner(env,'/api/batches/'+zac.id+'/revise',{platform:'Instagram',text:'Legenda nova'})).status,200);
  const p=(await (await painel(env,CAROL,'/api/painel/posts')).json()).posts.find(x=>x.id===zac.id);
  assert.deepEqual([p.status,p.revisedAfterReview,p.canRelease,p.reviews[0].current,p.caption],['aguardando',true,false,false,'Legenda nova']);
  assert.equal((await painel(env,CAROL,'/api/painel/release',{batchId:zac.id})).status,409);
  // Meta-dados do lote: data definida deixa de ser "a confirmar"; marca não muda.
  assert.equal((await owner(env,'/api/batches/'+zac.id+'/meta',{brand:'cws'})).status,409);
  const meta=await (await owner(env,'/api/batches/'+zac.id+'/meta',{teamNote:'Nova observação',format:'Foto'})).json();
  assert.deepEqual([meta.teamNote,meta.format,meta.brand],['Nova observação','Foto','zac']);
 }finally{calls.restore()}
});

test('owner imports a post in the painel: JPEG upload and creation; reviewer cannot; duplicates refused',async()=>{
 const {env}=fixture();resetAccessKeys();
 const calls=mockFetch([['/cdn-cgi/access/certs',{keys:[jwk]}]]);
 try{
  const up=async(email,{type='image/jpeg',origin=PAINEL,body=JPEG}={})=>handle(new Request(PAINEL+'/api/painel/media?name=A-1.jpg',{method:'POST',headers:{'Cf-Access-Jwt-Assertion':await accessToken(email),Origin:origin,'Content-Type':type},body}),env);
  assert.equal((await up(NAT)).status,403);
  assert.equal((await up(CAROL,{origin:'https://evil.example'})).status,403);
  assert.equal((await up(CAROL,{body:new Uint8Array([1,2,3])})).status,415);
  const m1=await (await up(CAROL)).json(),m2=await (await up(CAROL)).json();
  assert.equal((await painel(env,NAT,'/api/painel/posts',{title:'X',caption:'c',mediaIds:[m1.id]})).status,403);
  const r=await painel(env,CAROL,'/api/painel/posts',{title:'A · Vale do Sinos',caption:'Legenda',plannedAt:'',format:'Carrossel',teamNote:'Data a confirmar',mediaIds:[m1.id,m2.id]});
  assert.equal(r.status,201);const {post}=await r.json();
  assert.deepEqual([post.status,post.plannedAt,post.media.length,post.format],['aguardando',null,2,'Carrossel']);
  assert.equal((await painel(env,CAROL,'/api/painel/posts',{title:'A · Vale do Sinos',caption:'Legenda',mediaIds:[m1.id]})).status,409);
  const dated=await (await painel(env,CAROL,'/api/painel/posts',{title:'B · Suporte',caption:'Legenda',plannedAt:future(),mediaIds:[m1.id]})).json();
  assert.ok(dated.post.plannedAt);
 }finally{calls.restore()}
});
