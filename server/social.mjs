import {baseURL,sign,verify,cookie,cookies,random,hash,seal,unseal,external,externalJSON,fail} from './security.mjs';
import {statement,now,audit} from './store.mjs';
import {unifiedInstagramConfig,unifiedInstagramAuthorize,exchangeUnifiedInstagram,identifyUnifiedInstagram} from './instagram-unified.mjs';
import {findCwsFacebookPage} from './facebook-pages.mjs';
import {PLATFORM_PROVIDER} from './platforms.mjs';
import {DEFAULT_BRAND,brand,connectionKey,parseKey} from './brands.mjs';
export const PROVIDERS=['x','linkedin','instagram','threads'];
export const platformProvider=PLATFORM_PROVIDER;
const config={
 x:{auth:'https://x.com/i/oauth2/authorize',token:'https://api.x.com/2/oauth2/token',scope:'tweet.read tweet.write users.read offline.access',prefix:'X'},
 linkedin:{auth:'https://www.linkedin.com/oauth/v2/authorization',token:'https://www.linkedin.com/oauth/v2/accessToken',scope:'openid profile w_member_social',prefix:'LINKEDIN'},
 instagram:{auth:'https://www.instagram.com/oauth/authorize',token:'https://api.instagram.com/oauth/access_token',scope:'instagram_business_basic,instagram_business_content_publish,instagram_business_manage_insights',prefix:'INSTAGRAM'},
 threads:{auth:'https://threads.net/oauth/authorize',token:'https://graph.threads.net/oauth/access_token',scope:'threads_basic,threads_content_publish,threads_manage_insights',prefix:'THREADS'}
};
export function providerConfig(env,provider){
 if(provider==='facebook'){
  // Página conectada a partir do login Meta do Instagram (POST /api/social/facebook/connect).
  if(!/^v\d+\.\d+$/.test(env.META_API_VERSION||'')||!/^[a-f0-9]{64}$/i.test(env.TOKEN_ENCRYPTION_KEY||''))fail(503,'Configure META_API_VERSION e TOKEN_ENCRYPTION_KEY.');
  return {authMode:'facebook_page'};
 }
 const c=config[provider];if(!c)fail(400,'Rede inválida.');
 if(provider==='instagram'){
  const meta=unifiedInstagramConfig(env);
  if(!/^[a-f0-9]{64}$/i.test(env.TOKEN_ENCRYPTION_KEY||''))fail(503,'Configure TOKEN_ENCRYPTION_KEY.');
  return {...c,clientId:meta.clientId,clientSecret:meta.clientSecret,authMode:'unified'};
 }
 const clientId=env[c.prefix+'_CLIENT_ID'],clientSecret=env[c.prefix+'_CLIENT_SECRET'];
 if(!clientId||!clientSecret||!/^[a-f0-9]{64}$/i.test(env.TOKEN_ENCRYPTION_KEY||''))fail(503,'Configure o aplicativo '+provider+' e a chave de criptografia no servidor.');
 if(provider==='instagram'&&!/^v\d+\.\d+$/.test(env.INSTAGRAM_API_VERSION||''))fail(503,'Configure INSTAGRAM_API_VERSION.');
 if(provider==='linkedin'&&!/^\d{6}$/.test(env.LINKEDIN_VERSION||''))fail(503,'Configure LINKEDIN_VERSION.');
 return {...c,clientId,clientSecret};
}
export function providerReady(env,provider){try{providerConfig(env,provider);return true}catch{return false}}
const redirectURI=(env,provider)=>baseURL(env)+'/api/social/'+provider+'/callback';
// LinkedIn: página de empresa só com o produto Community Management aprovado e a chave ligada.
export function linkedinOrganizationMode(env,b){
 if(b.id===DEFAULT_BRAND&&!b.linkedinOrganizationId)return false;
 if(!b.linkedinOrganizationId)fail(503,'Informe linkedinOrganizationId da marca '+b.label+' em LEONARDO_BRANDS.');
 if(env.LINKEDIN_ORGANIZATION_POSTING!=='true')fail(503,'Publicação em página de empresa do LinkedIn desativada. Ative LINKEDIN_ORGANIZATION_POSTING=true somente após a aprovação da Community Management API.');
 return true;
}
// Página de empresa usa um app LinkedIn próprio (o LinkedIn não libera Community Management num app que já tem "Share").
// Mesmo redirect URI do app principal: /api/social/linkedin/callback precisa estar cadastrado nos dois apps.
export function linkedinOrganizationApp(env,c){
 const clientId=env.LINKEDIN_ORG_CLIENT_ID,clientSecret=env.LINKEDIN_ORG_CLIENT_SECRET;
 if(!clientId||!clientSecret)fail(503,'Configure LINKEDIN_ORG_CLIENT_ID e LINKEDIN_ORG_CLIENT_SECRET (app LinkedIn com Community Management API).');
 return {...c,clientId,clientSecret};
}
export async function connect(env,owner,provider,brandId=DEFAULT_BRAND){
 const b=brand(env,brandId),state=random(),verifier=random()+random();let c=providerConfig(env,provider);
 if(provider==='facebook')fail(400,'A Página do Facebook é conectada a partir do Instagram da marca.');
 if(b.id!==DEFAULT_BRAND&&!['instagram','linkedin'].includes(provider))fail(400,'Nesta versão, outras marcas conectam apenas Instagram, Página do Facebook e LinkedIn.');
 if(provider==='instagram'&&!b.instagramUsername)fail(503,'Informe instagramUsername da marca '+b.label+' em LEONARDO_BRANDS.');
 const organization=provider==='linkedin'&&linkedinOrganizationMode(env,b);
 if(organization)c=linkedinOrganizationApp(env,c);
 const signed=await sign(env,{sub:owner,provider,brand:b.id,state,verifier},'social-oauth',600);
 const url=provider==='instagram'?new URL(unifiedInstagramAuthorize(env,state)):new URL(c.auth);
 if(provider!=='instagram')url.search=new URLSearchParams({client_id:c.clientId,redirect_uri:redirectURI(env,provider),response_type:'code',state,scope:organization?c.scope+' w_organization_social':c.scope});
 if(provider==='x'){url.searchParams.set('code_challenge',await hash(verifier));url.searchParams.set('code_challenge_method','S256')}
 return {url:url.href,cookie:cookie('__Host-smezi_oauth',signed,600)};
}
function tokenOptions(c,provider,values){const headers={'Content-Type':'application/x-www-form-urlencoded',Accept:'application/json'};const data={...values};if(provider==='x')headers.Authorization='Basic '+btoa(encodeURIComponent(c.clientId)+':'+encodeURIComponent(c.clientSecret));else Object.assign(data,{client_id:c.clientId,client_secret:c.clientSecret});if(provider==='instagram'){delete headers['Content-Type'];const form=new FormData();for(const [key,value] of Object.entries(data))form.append(key,value);return {method:'POST',headers,body:form}}return {method:'POST',headers,body:new URLSearchParams(data)}}
async function longLived(provider,c,token){
 if(!['threads','instagram'].includes(provider))return token;
 const url=new URL(provider==='threads'?'https://graph.threads.net/access_token':'https://graph.instagram.com/access_token');
 url.search=new URLSearchParams({grant_type:provider==='threads'?'th_exchange_token':'ig_exchange_token',client_secret:c.clientSecret,access_token:token.access_token});
 return {...token,...await externalJSON(url.href)};
}
export async function socialCallback(request,env,owner,provider){
 let c=providerConfig(env,provider);const url=new URL(request.url);
 if(provider==='instagram')await audit(env,owner,'instagram_oauth','callback_received');
 const state=await verify(env,cookies(request)['__Host-smezi_oauth']||'','social-oauth');
 if(state.sub!==owner||state.provider!==provider||state.state!==url.searchParams.get('state')||!url.searchParams.get('code'))fail(400,'Conexão expirada ou não autorizada.');
 const b=brand(env,state.brand||DEFAULT_BRAND),key=connectionKey(provider,b.id);
 const organization=provider==='linkedin'&&linkedinOrganizationMode(env,b);
 if(organization)c=linkedinOrganizationApp(env,c);
 let token=provider==='instagram'?await exchangeUnifiedInstagram(env,url.searchParams.get('code')):await externalJSON(c.token,tokenOptions(c,provider,{grant_type:'authorization_code',code:url.searchParams.get('code'),redirect_uri:redirectURI(env,provider),...(provider==='x'?{code_verifier:state.verifier}:{})}));
 if(!token.access_token)fail(502,'O provedor não forneceu credenciais.');
 if(provider==='instagram')await audit(env,owner,'instagram_oauth','token_exchanged');
 if(provider!=='instagram')token=await longLived(provider,c,token);
 const headers={Authorization:'Bearer '+token.access_token};let account;
 if(provider==='x'){const result=await externalJSON('https://api.x.com/2/users/me',{headers});account={id:result.data?.id,label:result.data?.username}}
 if(provider==='linkedin'&&!organization){const result=await externalJSON('https://api.linkedin.com/v2/userinfo',{headers});account={id:result.sub,label:result.name}}
 if(organization){
  // O LinkedIn só aceita o post se a pessoa autorizada for ADMINISTRATOR da página (verificado pela própria API ao publicar).
  if(!String(token.scope||'').split(/[ ,]+/).includes('w_organization_social'))fail(403,'O LinkedIn não concedeu w_organization_social. Confirme o produto Community Management no aplicativo.');
  account={id:b.linkedinOrganizationId,label:b.label+' · página LinkedIn'};token={...token,auth_mode:'linkedin_organization'};
 }
 if(provider==='threads'){const result=await externalJSON('https://graph.threads.net/v1.0/me?fields=id,username',{headers});account={id:result.id,label:result.username}}
 if(provider==='instagram'){
  let verified;
  try{verified=await identifyUnifiedInstagram(env,token,{username:b.instagramUsername,allowCwsFallback:b.id===DEFAULT_BRAND})}catch(err){
   const reason=err.status===403?'permissions_or_token':err.status===409?'account_asset':err.status===502?'meta_graph_response':'verification_unknown';
   await audit(env,owner,'instagram_oauth','verification_failed_'+reason);
   throw err;
  }
  await audit(env,owner,'instagram_oauth','account_verified');
  account={id:verified.id,label:verified.label};token=verified.token;token.valid_until=verified.expiresAt;
 }
 if(!account?.id)fail(502,'Não foi possível identificar a conta autorizada.');
 const expires=provider==='instagram'?token.valid_until:Date.now()+Math.max(0,Number(token.expires_in)||3600)*1000;
 await statement(env,'INSERT INTO connections(owner,provider,account_id,label,encrypted_token,expires_at,updated_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(owner,provider) DO UPDATE SET account_id=excluded.account_id,label=excluded.label,encrypted_token=excluded.encrypted_token,expires_at=excluded.expires_at,updated_at=excluded.updated_at',owner,key,String(account.id),String(account.label||account.id),await seal(env,token,owner+':'+key),expires,now()).run();
 await audit(env,owner,'connect',key);
 if(provider==='instagram')await audit(env,owner,'instagram_oauth','connection_saved');
 return new Response(null,{status:302,headers:{Location:baseURL(env)+'/#connections','Set-Cookie':cookie('__Host-smezi_oauth','',0),'Cache-Control':'no-store','Referrer-Policy':'no-referrer'}});
}
// key = rede ("instagram") para a CWS ou "rede@marca" ("instagram@zac") para as outras marcas.
export async function connection(env,owner,key){
 const {provider,brand:brandId}=parseKey(key);
 const row=await statement(env,'SELECT * FROM connections WHERE owner=? AND provider=?',owner,key).first();if(!row)fail(409,'Conecte sua conta '+provider+(brandId===DEFAULT_BRAND?'':' da marca '+brandId)+' primeiro.');
 const token=await unseal(env,row.encrypted_token,owner+':'+key);
 const meta=provider==='facebook'||token.auth_mode==='instagram_unified';
 if(meta){
  // Tokens do login Meta (Facebook Login for Business) não são renovados aqui: reconectar quando expirar.
  if(Number(row.expires_at)<=Date.now())fail(409,'A autorização Meta expirou. Reconecte '+provider+'.');
  return {accountId:row.account_id,token:token.access_token,mode:token.auth_mode,scopes:token.granted_scopes||[]};
 }
 if(row.expires_at<Date.now()+600000){
  const c=providerConfig(env,provider);let fresh;
  if(provider==='x'&&token.refresh_token)fresh=await externalJSON(c.token,tokenOptions(c,provider,{grant_type:'refresh_token',refresh_token:token.refresh_token}));
  else if(provider==='instagram'&&token.auth_mode==='instagram_unified'){
   if(row.expires_at<Date.now())fail(409,'Reconecte o Instagram: token expirado.');
   // No old instagram.com token refresh for Meta system-user credentials.
  }
  else if(['threads','instagram'].includes(provider)&&row.expires_at>Date.now()){
   const url=new URL(provider==='threads'?'https://graph.threads.net/refresh_access_token':'https://graph.instagram.com/refresh_access_token');url.search=new URLSearchParams({grant_type:provider==='threads'?'th_refresh_token':'ig_refresh_token',access_token:token.access_token});fresh=await externalJSON(url.href);
  }else if(row.expires_at<Date.now())fail(409,'A conexão expirou. Reconecte '+provider+'.');
  if(fresh?.access_token){Object.assign(token,fresh);await statement(env,'UPDATE connections SET encrypted_token=?,expires_at=?,updated_at=? WHERE owner=? AND provider=?',await seal(env,token,owner+':'+key),Date.now()+Number(fresh.expires_in||3600)*1000,now(),owner,key).run()}
 }
 return {accountId:row.account_id,token:token.access_token,mode:token.auth_mode||provider,scopes:token.granted_scopes||[]};
}
const graph=env=>{if(!/^v\d+\.\d+$/.test(env.META_API_VERSION||''))fail(503,'Configure META_API_VERSION.');return 'https://graph.facebook.com/'+env.META_API_VERSION};
export function requireScopes(account,scopes,label){
 const granted=new Set(account.scopes||[]);const missing=scopes.filter(s=>!granted.has(s));
 if(missing.length)fail(409,`A autorização da Meta não inclui ${missing.join(', ')}, necessário para ${label}. Reconecte com essas permissões.`);
}
// Confere permissões ANTES de iniciar uma entrega: falta de permissão é falha clara, nunca "incerto".
export function preflight(provider,account){
 if(provider==='facebook')requireScopes(account,['pages_manage_posts','pages_read_engagement'],'publicar na Página do Facebook');
 if(provider==='instagram'&&account.mode==='instagram_unified')requireScopes(account,['instagram_basic','instagram_content_publish'],'publicar no Instagram');
}
// Token da Página (necessário para publicar e responder como Página). Obtido na hora, nunca salvo.
export async function pageToken(env,account){
 const result=await externalJSON(graph(env)+'/'+encodeURIComponent(account.accountId)+'?fields=access_token',{headers:{Authorization:'Bearer '+account.token}});
 if(!result.access_token)fail(409,'A Meta não liberou o token da Página. Verifique as permissões da Página.');
 return result.access_token;
}
export async function prepareMedia(env,provider,account,text,mediaURL){
 if(provider==='instagram'&&account.mode==='instagram_unified'){
  // Instagram via Facebook Login for Business: contêiner em graph.facebook.com (permissão instagram_content_publish).
  requireScopes(account,['instagram_basic','instagram_content_publish'],'publicar no Instagram');
  const result=await externalJSON(graph(env)+'/'+encodeURIComponent(account.accountId)+'/media',{method:'POST',headers:{Authorization:'Bearer '+account.token,'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({image_url:mediaURL,caption:text})});
  if(!result.id)fail(502,'A Meta não confirmou o contêiner da imagem.');return String(result.id);
 }
 if(!['instagram','threads'].includes(provider))return null;
 const base=provider==='threads'?'https://graph.threads.net/v1.0':'https://graph.instagram.com/'+env.INSTAGRAM_API_VERSION;
 const values=provider==='threads'?(mediaURL?{media_type:'IMAGE',image_url:mediaURL,text}:{media_type:'TEXT',text,auto_publish_text:'false'}):{image_url:mediaURL,caption:text};
 const result=await externalJSON(base+'/'+encodeURIComponent(account.accountId)+(provider==='threads'?'/threads':'/media'),{method:'POST',headers:{Authorization:'Bearer '+account.token,'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams(values)});
 if(!result.id)fail(502,'O provedor não confirmou o contêiner.');return String(result.id);
}
export async function mediaReady(env,provider,account,containerId){
 if(provider==='instagram'&&account.mode==='instagram_unified'){
  const result=await externalJSON(graph(env)+'/'+encodeURIComponent(containerId)+'?fields=status_code',{headers:{Authorization:'Bearer '+account.token}});
  if(['ERROR','EXPIRED'].includes(result.status_code))fail(422,'A Meta recusou ou expirou a imagem.');return result.status_code==='FINISHED';
 }
 const base=provider==='threads'?'https://graph.threads.net/v1.0':'https://graph.instagram.com/'+env.INSTAGRAM_API_VERSION;
 const field=provider==='threads'?'status':'status_code';const result=await externalJSON(base+'/'+encodeURIComponent(containerId)+'?fields='+field,{headers:{Authorization:'Bearer '+account.token}});
 if(['ERROR','EXPIRED'].includes(result[field]))fail(422,'A rede recusou ou expirou a mídia.');return result[field]==='FINISHED';
}
export async function publish(env,provider,account,post,containerId){
 if(provider==='instagram'&&account.mode==='instagram_unified'){
  const data=await externalJSON(graph(env)+'/'+encodeURIComponent(account.accountId)+'/media_publish',{method:'POST',headers:{Authorization:'Bearer '+account.token,'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({creation_id:containerId})});
  return data.id;
 }
 if(provider==='facebook'){
  requireScopes(account,['pages_manage_posts','pages_read_engagement'],'publicar na Página do Facebook');
  const token=await pageToken(env,account);
  const path=post.mediaURL?'/photos':'/feed';
  const values=post.mediaURL?{url:post.mediaURL,caption:post.text,published:'true'}:{message:post.text};
  const data=await externalJSON(graph(env)+'/'+encodeURIComponent(account.accountId)+path,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams(values)});
  return data.post_id||data.id;
 }
 const headers={Authorization:'Bearer '+account.token};let response,data;
 if(provider==='x'){
  response=await external('https://api.x.com/2/tweets',{method:'POST',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify({text:post.text})});data=await response.json();return data.data?.id;
 }
 if(provider==='linkedin'){
  response=await external('https://api.linkedin.com/rest/posts',{method:'POST',headers:{...headers,'Content-Type':'application/json','LinkedIn-Version':env.LINKEDIN_VERSION,'X-Restli-Protocol-Version':'2.0.0'},body:JSON.stringify({author:(account.mode==='linkedin_organization'?'urn:li:organization:':'urn:li:person:')+account.accountId,commentary:post.text,visibility:'PUBLIC',distribution:{feedDistribution:'MAIN_FEED',targetEntities:[],thirdPartyDistributionChannels:[]},lifecycleState:'PUBLISHED',isReshareDisabledByAuthor:false})});return response.headers.get('x-restli-id');
 }
 const base=provider==='threads'?'https://graph.threads.net/v1.0':'https://graph.instagram.com/'+env.INSTAGRAM_API_VERSION;
 data=await externalJSON(base+'/'+encodeURIComponent(account.accountId)+(provider==='threads'?'/threads_publish':'/media_publish'),{method:'POST',headers:{...headers,'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({creation_id:containerId})});return data.id;
}
export async function metrics(env,owner,job){
 const {provider}=parseKey(job.provider);
 if(provider==='instagram')fail(503,'Métricas Instagram Unified Login ainda não habilitadas.');
 if(provider==='facebook')fail(501,'Métricas da Página do Facebook ainda não estão integradas.');
 if(provider==='linkedin'&&job.provider!==provider)fail(501,'Métricas de página de empresa LinkedIn ainda não estão integradas.');
 const account=await connection(env,owner,job.provider),headers={Authorization:'Bearer '+account.token};
 if(provider==='x'){const result=await externalJSON('https://api.x.com/2/tweets/'+encodeURIComponent(job.remote_id)+'?tweet.fields=public_metrics',{headers});return result.data?.public_metrics||{}}
 if(provider==='threads'){const result=await externalJSON('https://graph.threads.net/v1.0/'+encodeURIComponent(job.remote_id)+'/insights?metric=views,likes,replies,reposts,quotes',{headers});return result.data}
 if(provider==='instagram'){const result=await externalJSON('https://graph.instagram.com/'+env.INSTAGRAM_API_VERSION+'/'+encodeURIComponent(job.remote_id)+'/insights?metric=views,reach,likes,comments,saved,shares',{headers});return result.data}
 fail(501,'As métricas de posts pessoais LinkedIn dependem de produto e permissões adicionais; ainda não estão integradas.');
}
