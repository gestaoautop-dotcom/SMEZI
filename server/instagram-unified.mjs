import {baseURL,externalJSON,fail} from './security.mjs';

// Meta's 2026 Unified Login uses Facebook Login for Business, not instagram.com OAuth.
// This module never reads or modifies META_ACCESS_TOKEN (Meta Ads read-only integration).
export function unifiedInstagramConfig(env){
 const clientId=env.META_APP_ID,clientSecret=env.META_APP_SECRET;
 const configId=env.INSTAGRAM_PAGE_LOGIN_CONFIG_ID||env.INSTAGRAM_UNIFIED_CONFIG_ID,version=env.META_API_VERSION;
 if(!/^\d+$/.test(clientId||'')||!clientSecret||!/^\d+$/.test(configId||'')||!/^v\d+\.\d+$/.test(version||'')){
  fail(503,'Configure META_APP_ID, META_APP_SECRET, INSTAGRAM_UNIFIED_CONFIG_ID e META_API_VERSION em Production.');
 }
 return {clientId,clientSecret,configId,version};
}
export function unifiedInstagramAuthorize(env,state){
 const {clientId,configId,version}=unifiedInstagramConfig(env);
 const uri=baseURL(env)+'/api/social/instagram/callback';
 const url=new URL('https://www.facebook.com/'+version+'/dialog/oauth');
 url.search=new URLSearchParams({
  client_id:clientId,config_id:configId,redirect_uri:uri,
  response_type:'code',override_default_response_type:'true',state
 });
 // config_id defines OAuth scopes server-side at Meta. For Page discovery, provision
 // INSTAGRAM_PAGE_LOGIN_CONFIG_ID with instagram_basic, instagram_content_publish,
 // pages_show_list and pages_read_engagement. Never append URL scope alongside config_id.
 // Keep INSTAGRAM_UNIFIED_CONFIG_ID as the legacy fallback until new config is verified.
 return url.href;
}
export async function exchangeUnifiedInstagram(env,code){
 const {clientId,clientSecret,version}=unifiedInstagramConfig(env);
 const redirectUri=baseURL(env)+'/api/social/instagram/callback';
 return externalJSON('https://graph.facebook.com/'+version+'/oauth/access_token',{
  method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},
  body:new URLSearchParams({client_id:clientId,client_secret:clientSecret,redirect_uri:redirectUri,code})
 });
}
// opts.username: conta esperada da marca. Com várias contas no mesmo login Meta, escolhe só a que casar.
// opts.allowCwsFallback: mantém a consulta direta legada da CWS (padrão true para compatibilidade).
export async function identifyUnifiedInstagram(env,token,opts={}){
 const expected=String(opts.username||'').replace(/^@/,'').toLowerCase(),allowCwsFallback=opts.allowCwsFallback!==false;
 const {clientId,clientSecret,version}=unifiedInstagramConfig(env);
 if(!token?.access_token)fail(502,'A Meta não retornou o token do login unificado.');
 // Verify the Meta app and actual grants before persisting any token.
 const debugUrl=new URL('https://graph.facebook.com/'+version+'/debug_token');
 debugUrl.searchParams.set('input_token',token.access_token);
 const checked=await externalJSON(debugUrl.href,{headers:{Authorization:'Bearer '+clientId+'|'+clientSecret}});
 const d=checked.data||{};
 if(d.is_valid!==true||String(d.app_id)!==String(clientId))fail(403,'A Meta não confirmou um token válido para este aplicativo.');
 const scopes=new Set([...(d.scopes||[]),...(d.granular_scopes||[]).map(x=>x.scope)]);
 if(!scopes.has('instagram_basic')||!scopes.has('instagram_content_publish'))fail(403,'A Meta não concedeu as permissões de identificação e publicação do Instagram.');
 const bearer={Authorization:'Bearer '+token.access_token};
 const assets=await externalJSON('https://graph.facebook.com/'+version+'/me/assigned_instagram_accounts?fields=id,username&limit=25',{headers:bearer});
 const candidates=(Array.isArray(assets.data)?assets.data:[]).filter(x=>/^\d+$/.test(String(x.id||'')));
 if(candidates.length===0){
  const missingPageScopes=['pages_show_list','pages_read_engagement'].filter(x=>!scopes.has(x));
  if(missingPageScopes.length)fail(403,'IG_MISSING_PAGE_PERMISSIONS: O token não recebeu '+missingPageScopes.join(', ')+'. Configure um Login for Business com estas permissões e informe o ID em INSTAGRAM_PAGE_LOGIN_CONFIG_ID.');
  let pages;
  try{
   pages=await externalJSON('https://graph.facebook.com/'+version+'/me/accounts?fields=id,name,instagram_business_account{id,username}&limit=25',{headers:bearer});
  }catch{
   fail(409,'IG_PAGE_ACCESS_UNAVAILABLE: O token não permitiu consultar as Páginas. Precisamos conferir as permissões concedidas pela Meta.');
  }
  const linked=(Array.isArray(pages.data)?pages.data:[]).map(x=>x.instagram_business_account).filter(x=>x&&/^\d+$/.test(String(x.id||'')));
  candidates.push(...linked);
 }
 if(candidates.length===0&&allowCwsFallback){
  const expectedId=env.INSTAGRAM_EXPECTED_ACCOUNT_ID||'17841452697239527';
  let direct;
  try{direct=await externalJSON('https://graph.facebook.com/'+version+'/'+encodeURIComponent(expectedId)+'?fields=id,username',{headers:bearer});}
  catch{fail(409,'IG_DIRECT_ACCESS_DENIED: A Meta negou a consulta direta do Instagram autorizado.');}
  if(String(direct.id)!==String(expectedId)||String(direct.username||'').toLowerCase()!=='cws_work')fail(409,'IG_DIRECT_MISMATCH: A conta retornada não corresponde a cws_work.');
  candidates.push({id:String(direct.id),username:direct.username});
 }
 if(expected&&(candidates.length>1||!allowCwsFallback)){
  const matching=candidates.filter(x=>String(x.username||'').toLowerCase()===expected);
  if(matching.length===0)fail(409,'IG_BRAND_NOT_FOUND: A Meta não liberou a conta @'+expected+' neste login. Marque essa conta ao autorizar.');
  candidates.splice(0,candidates.length,...matching);
 }
 if(candidates.length!==1||assets.paging?.next)fail(409,'IG_ASSET_MULTIPLE: A Meta retornou várias contas. Selecione uma única conta para o primeiro vínculo.');
 const account=candidates[0];
 // Confirm the selected asset is accessible with this token, instead of trusting the list alone.
 const selected=await externalJSON('https://graph.facebook.com/'+version+'/'+encodeURIComponent(String(account.id))+'?fields=id,username',{headers:bearer});
 if(String(selected.id)!==String(account.id))fail(409,'IG_ASSET_MISMATCH: A Meta não confirmou o identificador da conta selecionada.');
 if(expected&&!allowCwsFallback&&String(selected.username||'').toLowerCase()!==expected)fail(409,'IG_BRAND_MISMATCH: A conta confirmada pela Meta não é @'+expected+'.');
 const maxMs=253402300799000;
 const absolute=Number(d.expires_at)||0;
 const seconds=Number(token.expires_in)||0;
 const expiresAt=absolute>0?Math.min(maxMs,absolute*1000):seconds>0?Date.now()+seconds*1000:maxMs;
 return {id:String(selected.id),label:String(selected.username||account.username||selected.id),expiresAt,
  token:{access_token:token.access_token,auth_mode:'instagram_unified',granted_scopes:[...scopes]}};
}
