// Várias marcas (CWS + ZAC): chaves de conexão, seleção de conta Meta, fila e LinkedIn página de empresa.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {d1,mockFetch} from './support/d1.mjs';
import {brands,brand,brandList,connectionKey,parseKey} from '../server/brands.mjs';
import {identifyUnifiedInstagram} from '../server/instagram-unified.mjs';
import {findBrandFacebookPage,findCwsFacebookPage,connectBrandPage} from '../server/facebook-pages.mjs';
import {connect,connection,socialCallback} from '../server/social.mjs';
import {schedule,tick} from '../server/queue.mjs';
import {sync,approve,statement} from '../server/store.mjs';
import {seal,sign,verify} from '../server/security.mjs';
import {handle} from '../server/worker.mjs';

const ZAC={zac:{label:'ZAC Assessoria',instagramUsername:'@ZacAssessoria',facebookPageId:'555',linkedinOrganizationId:'987654'}};
function fixture(extra={}){
 const {DB}=d1();
 const env={DB,APP_ORIGIN:'https://engine.example',SESSION_SECRET:'s'.repeat(48),GITHUB_ALLOWED_ID:'owner',GITHUB_CLIENT_ID:'gh',GITHUB_CLIENT_SECRET:'gh-secret',
  TOKEN_ENCRYPTION_KEY:'b'.repeat(64),PUBLISHING_ENABLED:'true',SCHEDULER_ENABLED:'true',CRON_SECRET:'c'.repeat(40),
  META_APP_ID:'3005438456490075',META_APP_SECRET:'fake-secret',META_API_VERSION:'v26.0',INSTAGRAM_UNIFIED_CONFIG_ID:'998431309270748',
  LINKEDIN_CLIENT_ID:'li-app',LINKEDIN_CLIENT_SECRET:'li-secret',LINKEDIN_VERSION:'202610',X_CLIENT_ID:'x-app',X_CLIENT_SECRET:'x-secret',
  LEONARDO_BRANDS:JSON.stringify(ZAC),...extra};
 return env;
}
const insertConnection=async(env,key,accountId,token)=>statement(env,'INSERT INTO connections(owner,provider,account_id,label,encrypted_token,expires_at,updated_at) VALUES(?,?,?,?,?,?,?)','owner',key,accountId,key,await seal(env,token,'owner:'+key),Date.now()+3600000,new Date().toISOString()).run();
const heartbeat=env=>statement(env,'INSERT INTO scheduler_heartbeat VALUES(?,?)','scheduler',new Date().toISOString()).run();
const post=(values={})=>({id:'p1',rootId:'p1',text:'Planejamento 2027 para empresas.',platform:'LinkedIn',lang:'pt',status:'draft',at:'2026-12-02',...values});

test('CWS keeps legacy keys; other brands use network@brand',()=>{
 const env=fixture();
 assert.equal(connectionKey('instagram'),'instagram');
 assert.equal(connectionKey('instagram','cws'),'instagram');
 assert.equal(connectionKey('instagram','zac'),'instagram@zac');
 assert.deepEqual(parseKey('linkedin@zac'),{provider:'linkedin',brand:'zac'});
 assert.deepEqual(parseKey('facebook'),{provider:'facebook',brand:'cws'});
 assert.throws(()=>parseKey('instagram@cws'),/inválida/);
 assert.throws(()=>parseKey('tiktok@zac'),/inválida/);
 assert.throws(()=>connectionKey('instagram','ZAC!'),/inválida/);
 assert.equal(brand(env,'zac').instagramUsername,'zacassessoria');
 assert.equal(brands(env).cws.facebookPageName,'CWS');
 assert.throws(()=>brand(env,'outra'),/não configurada/);
 assert.throws(()=>brands({LEONARDO_BRANDS:'{x'}),/JSON/);
 const list=brandList(env);assert.equal(list.length,2);assert.ok(!JSON.stringify(list).includes('555'),'ID da Página não é exposto');
});

const metaRoutes=(accounts,selected)=>[
 ['debug_token',{data:{is_valid:true,app_id:'3005438456490075',scopes:['instagram_basic','instagram_content_publish','pages_show_list','pages_read_engagement']}}],
 ['assigned_instagram_accounts',{data:accounts}],
 [/graph\.facebook\.com\/v26\.0\/\d+\?fields=id,username/,(u)=>{const id=u.match(/v26\.0\/(\d+)\?/)[1];return accounts.find(a=>a.id===id)||selected}]
];
test('one Meta login with CWS and ZAC accounts picks only the brand account',async()=>{
 const env=fixture();const both=[{id:'17841452697239527',username:'cws_work'},{id:'1789',username:'zacassessoria'}];
 const m=mockFetch(metaRoutes(both));
 try{
  const zac=await identifyUnifiedInstagram(env,{access_token:'t'},{username:'zacassessoria',allowCwsFallback:false});
  assert.equal(zac.id,'1789');assert.equal(zac.label,'zacassessoria');
  const cws=await identifyUnifiedInstagram(env,{access_token:'t'},{username:'cws_work'});
  assert.equal(cws.id,'17841452697239527');
  await assert.rejects(()=>identifyUnifiedInstagram(env,{access_token:'t'},{username:'outra',allowCwsFallback:false}),/IG_BRAND_NOT_FOUND/);
  await assert.rejects(()=>identifyUnifiedInstagram(env,{access_token:'t'}),/IG_ASSET_MULTIPLE/,'sem marca, continua recusando ambiguidade');
 }finally{m.restore()}
});
test('a ZAC login that only grants CWS never stores CWS under ZAC',async()=>{
 const env=fixture();const m=mockFetch(metaRoutes([{id:'17841452697239527',username:'cws_work'}]));
 try{await assert.rejects(()=>identifyUnifiedInstagram(env,{access_token:'t'},{username:'zacassessoria',allowCwsFallback:false}),/IG_BRAND_NOT_FOUND/)}finally{m.restore()}
});

test('Facebook Page matches by configured ID and linked Instagram; CWS rule unchanged',async()=>{
 const env=fixture();const m=mockFetch([['me/accounts',{data:[
  {id:'123',name:'CWS',instagram_business_account:{id:'17841452697239527'}},
  {id:'555',name:'ZAC Assessoria Contábil',instagram_business_account:{id:'1789'}},
  {id:'556',name:'ZAC Assessoria',instagram_business_account:{id:'1789'}}]}]]);
 try{
  assert.deepEqual(await findBrandFacebookPage(env,'t','1789',brand(env,'zac')),{id:'555',name:'ZAC Assessoria Contábil'});
  await assert.rejects(()=>findBrandFacebookPage(env,'t','17841452697239527',brand(env,'zac')),/não confirmou/);
  assert.deepEqual(await findCwsFacebookPage(env,'t','17841452697239527'),{id:'123',name:'CWS'});
 }finally{m.restore()}
});
test('connecting the ZAC Page leaves the CWS Page untouched',async()=>{
 const env=fixture();
 await insertConnection(env,'facebook','123',{access_token:'cws-page',auth_mode:'facebook_page_unified'});
 await insertConnection(env,'instagram@zac','1789',{access_token:'zac-meta',auth_mode:'instagram_unified',granted_scopes:['pages_show_list','pages_read_engagement','instagram_basic','instagram_content_publish']});
 const m=mockFetch([['me/accounts',{data:[{id:'555',name:'ZAC Assessoria',instagram_business_account:{id:'1789'}}]}]]);
 try{assert.deepEqual(await connectBrandPage(env,'owner','zac'),{connected:true,accountLabel:'ZAC Assessoria',brand:'zac'})}finally{m.restore()}
 const rows=(await statement(env,"SELECT provider,account_id FROM connections WHERE provider LIKE 'facebook%' ORDER BY provider").all()).results;
 assert.deepEqual(rows.map(r=>[r.provider,r.account_id]),[['facebook','123'],['facebook@zac','555']]);
 assert.equal((await connection(env,'owner','facebook@zac')).token,'zac-meta');
 assert.equal((await connection(env,'owner','facebook')).token,'cws-page');
});

const ORG={LINKEDIN_ORGANIZATION_POSTING:'true',LINKEDIN_ORG_CLIENT_ID:'li-org-app',LINKEDIN_ORG_CLIENT_SECRET:'li-org-secret'};
test('LinkedIn company page needs the explicit flag, its own app and w_organization_social',async()=>{
 await assert.rejects(()=>connect(fixture(),'owner','linkedin','zac'),/LINKEDIN_ORGANIZATION_POSTING/);
 await assert.rejects(()=>connect(fixture({LINKEDIN_ORGANIZATION_POSTING:'true'}),'owner','linkedin','zac'),/LINKEDIN_ORG_CLIENT_ID/);
 const env=fixture(ORG);
 const link=await connect(env,'owner','linkedin','zac'),u=new URL(link.url);
 assert.ok(u.searchParams.get('scope').split(' ').includes('w_organization_social'));
 assert.equal(u.searchParams.get('client_id'),'li-org-app','página de empresa usa o app próprio');
 assert.equal(u.searchParams.get('redirect_uri'),env.APP_ORIGIN+'/api/social/linkedin/callback');
 const state=await verify(env,decodeURIComponent(link.cookie.split(';')[0].split('=').slice(1).join('=')),'social-oauth');
 assert.equal(state.brand,'zac');
 const cws=new URL((await connect(env,'owner','linkedin')).url);
 assert.ok(!cws.searchParams.get('scope').includes('w_organization_social'),'LinkedIn pessoal da CWS continua igual');
 assert.equal(cws.searchParams.get('client_id'),'li-app','CWS continua no app principal');
 await assert.rejects(()=>connect(env,'owner','x','zac'),/apenas Instagram/);
});

test('ZAC job uses the ZAC connection and posts as the organization',async()=>{
 const env=fixture(ORG);
 await sync(env,'owner',{memories:[],ideas:[],posts:[post()]});await approve(env,'owner','p1');await heartbeat(env);
 await insertConnection(env,'linkedin','person-1',{access_token:'cws-personal'});
 await insertConnection(env,'linkedin@zac','987654',{access_token:'zac-org',auth_mode:'linkedin_organization'});
 const job=await schedule(env,'owner',{recordId:'p1',brand:'zac',scheduledAt:new Date(Date.now()+120000).toISOString()});
 assert.equal(job.brand,'zac');
 const row=await statement(env,'SELECT provider,account_id FROM jobs').first();assert.deepEqual([row.provider,row.account_id],['linkedin@zac','987654']);
 await statement(env,"UPDATE jobs SET scheduled_at='2000-01-01'").run();
 const original=globalThis.fetch;let sent;
 globalThis.fetch=async(url,init)=>{sent={url:String(url),auth:init.headers.Authorization,body:JSON.parse(init.body)};return new Response('{}',{status:201,headers:{'x-restli-id':'urn:li:share:1'}})};
 try{await tick(env)}finally{globalThis.fetch=original}
 assert.equal(sent.url,'https://api.linkedin.com/rest/posts');
 assert.equal(sent.auth,'Bearer zac-org');
 assert.equal(sent.body.author,'urn:li:organization:987654');
 assert.equal((await statement(env,'SELECT status FROM jobs').first()).status,'published');
});
test('a version tagged for one brand cannot be queued for another',async()=>{
 const env=fixture();await sync(env,'owner',{memories:[],ideas:[],posts:[post({brand:'zac'})]});await approve(env,'owner','p1');await heartbeat(env);
 await insertConnection(env,'linkedin','person-1',{access_token:'cws-personal'});
 await assert.rejects(()=>schedule(env,'owner',{recordId:'p1',brand:'cws',scheduledAt:new Date(Date.now()+120000).toISOString()}),/pertence à marca zac/);
 assert.equal((await statement(env,'SELECT COUNT(*) AS n FROM jobs').first()).n,0);
});

test('API lists brands and filters channels by brand',async()=>{
 const env=fixture();await insertConnection(env,'instagram','cws-ig',{access_token:'a'});await insertConnection(env,'instagram@zac','1789',{access_token:'b'});
 const token=await sign(env,{sub:'owner',login:'caroline'},'session');
 const get=path=>handle(new Request(env.APP_ORIGIN+path,{headers:{Cookie:'__Host-smezi_session='+token}}),env).then(r=>r.json());
 const list=await get('/api/brands');assert.deepEqual(list.brands.map(b=>b.id),['cws','zac']);
 const zac=await get('/api/channels/v3?brand=zac');assert.equal(zac.brand,'zac');
 assert.equal(zac.channels.find(c=>c.id==='instagram').accountLabel,'instagram@zac');
 const cws=await get('/api/channels/v3');assert.equal(cws.channels.find(c=>c.id==='instagram').accountLabel,'instagram');
 assert.ok(!cws.channels.find(c=>c.id==='facebook').connected);
});

test('LinkedIn callback for ZAC stores linkedin@zac and keeps the CWS personal connection',async()=>{
 const env=fixture(ORG);
 await insertConnection(env,'linkedin','person-1',{access_token:'cws-personal'});
 const link=await connect(env,'owner','linkedin','zac'),state=new URL(link.url).searchParams.get('state'),oauth=link.cookie.split(';')[0];
 const req=()=>new Request(env.APP_ORIGIN+'/api/social/linkedin/callback?state='+state+'&code=c',{headers:{Cookie:oauth}});
 let m=mockFetch([['oauth/v2/accessToken',{access_token:'zac-org',expires_in:5184000,scope:'openid,profile,w_member_social'}]]);
 try{await assert.rejects(()=>socialCallback(req(),env,'owner','linkedin'),/w_organization_social/)}finally{m.restore()}
 m=mockFetch([['oauth/v2/accessToken',{access_token:'zac-org',expires_in:5184000,scope:'openid,profile,w_member_social,w_organization_social'}]]);
 try{assert.equal((await socialCallback(req(),env,'owner','linkedin')).status,302)}finally{m.restore()}
 const exchange=m.calls.find(c=>c.url.includes('oauth/v2/accessToken'));
 assert.ok(String(exchange.body||'').includes('client_id=li-org-app'),'troca de código usa o app da página de empresa');
 const zac=await connection(env,'owner','linkedin@zac');assert.deepEqual([zac.accountId,zac.mode,zac.token],['987654','linkedin_organization','zac-org']);
 assert.equal((await connection(env,'owner','linkedin')).token,'cws-personal');
 assert.ok(!m.calls.some(c=>c.url.includes('userinfo')),'página de empresa não usa o perfil pessoal');
});
