import {externalJSON,fail,seal,unseal} from './security.mjs';
import {statement,now,audit} from './store.mjs';
import {DEFAULT_BRAND,brand,connectionKey} from './brands.mjs';

// A Página só é aceita se a Meta confirmar que ela está vinculada ao Instagram já autorizado da marca.
// Com facebookPageId configurado, casa pelo ID; senão, pelo nome exato (CWS: "CWS").
export async function findBrandFacebookPage(env,accessToken,instagramId,b){
 const version=env.META_API_VERSION;
 if(!/^v\d+\.\d+$/.test(version||''))fail(503,'Configure a versão da API Meta.');
 if(!b.facebookPageId&&!b.facebookPageName)fail(503,'Informe facebookPageId da marca '+b.label+' em LEONARDO_BRANDS.');
 const url='https://graph.facebook.com/'+version+'/me/accounts?fields=id,name,instagram_business_account{id,username}&limit=100';
 const result=await externalJSON(url,{headers:{Authorization:'Bearer '+accessToken}});
 if(result.paging?.next)fail(409,'Lista de páginas incompleta.');
 if(!Array.isArray(result.data))fail(409,'A Meta não retornou lista válida de Páginas.');
 const pages=(result.data||[]).filter(page=>(b.facebookPageId?String(page.id)===b.facebookPageId:page.name===b.facebookPageName)&&String(page.instagram_business_account?.id)===String(instagramId));
 if(pages.length!==1)fail(409,'A Meta não confirmou uma única Página '+b.label+' vinculada ao Instagram.');
 return {id:String(pages[0].id),name:b.id===DEFAULT_BRAND?'CWS':String(pages[0].name||b.label)};
}
// Compatibilidade: comportamento original da CWS.
export async function findCwsFacebookPage(env,accessToken,instagramId){
 return findBrandFacebookPage(env,accessToken,instagramId,{id:DEFAULT_BRAND,label:'CWS',facebookPageName:'CWS'});
}

export async function connectBrandPage(env,owner,brandId=DEFAULT_BRAND){
 const b=brand(env,brandId),igKey=connectionKey('instagram',b.id),fbKey=connectionKey('facebook',b.id);
 const ig=await statement(env,"SELECT account_id,encrypted_token,expires_at FROM connections WHERE owner=? AND provider=?",owner,igKey).first();
 if(!ig||Number(ig.expires_at)<=Date.now())fail(409,'Instagram da marca '+b.label+' não está conectado ou a autorização expirou.');
 const token=await unseal(env,ig.encrypted_token,owner+':'+igKey);
 const granted=new Set(token.granted_scopes||[]);
 const missing=['pages_show_list','pages_read_engagement'].filter(scope=>!granted.has(scope));
 if(missing.length)fail(409,'A autorização Meta não concedeu: '+missing.join(', '));
 const page=b.id===DEFAULT_BRAND?await findCwsFacebookPage(env,token.access_token,ig.account_id):await findBrandFacebookPage(env,token.access_token,ig.account_id,b);
 await statement(env,'INSERT INTO connections(owner,provider,account_id,label,encrypted_token,expires_at,updated_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(owner,provider) DO UPDATE SET account_id=excluded.account_id,label=excluded.label,encrypted_token=excluded.encrypted_token,expires_at=excluded.expires_at,updated_at=excluded.updated_at',owner,fbKey,page.id,page.name,await seal(env,{access_token:token.access_token,auth_mode:'facebook_page_unified',granted_scopes:[...granted]},owner+':'+fbKey),ig.expires_at,now()).run();
 await audit(env,owner,'connect',fbKey);
 return {connected:true,accountLabel:page.name,brand:b.id};
}
export const connectCwsPage=(env,owner)=>connectBrandPage(env,owner,DEFAULT_BRAND);
