// Marcas (clientes) do Leonardo: cada marca tem as próprias contas sociais.
// A marca padrão "cws" mantém exatamente as chaves antigas da tabela connections
// ("instagram", "facebook"...). As demais usam "rede@marca" (ex.: "instagram@zac"),
// sem migração de banco e sem tocar nas conexões existentes da CWS.
//
// Configuração (não é segredo) em LEONARDO_BRANDS, JSON, por exemplo:
// {"zac":{"label":"ZAC Assessoria","instagramUsername":"zacassessoria",
//         "facebookPageId":"1234567890","linkedinOrganizationId":"12345678"}}
import {fail} from './security.mjs';

export const DEFAULT_BRAND='cws';
const SLUG=/^[a-z][a-z0-9-]{1,19}$/;
const NETWORKS=new Set(['x','linkedin','instagram','threads','facebook']);
const CWS={label:'CWS',facebookPageName:'CWS',instagramUsername:'cws_work'};

function parseConfig(env){
 const raw=env.LEONARDO_BRANDS;
 if(!raw)return {};
 let parsed;
 try{parsed=typeof raw==='string'?JSON.parse(raw):raw}catch{fail(503,'LEONARDO_BRANDS não é um JSON válido.')}
 if(!parsed||typeof parsed!=='object'||Array.isArray(parsed))fail(503,'LEONARDO_BRANDS deve ser um objeto JSON.');
 return parsed;
}
const text=(v,max=80)=>typeof v==='string'&&v.trim()&&v.length<=max?v.trim():undefined;
const digits=v=>typeof v==='string'&&/^\d{1,30}$/.test(v)?v:typeof v==='number'&&Number.isSafeInteger(v)&&v>0?String(v):undefined;

export function brands(env){
 const out={[DEFAULT_BRAND]:{id:DEFAULT_BRAND,...CWS}};
 for(const [id,cfg] of Object.entries(parseConfig(env))){
  if(!SLUG.test(id)||!cfg||typeof cfg!=='object')fail(503,'Marca inválida em LEONARDO_BRANDS: use letras minúsculas, números e hífen.');
  const base=id===DEFAULT_BRAND?CWS:{};
  out[id]={id,
   label:text(cfg.label)||base.label||id,
   instagramUsername:(text(cfg.instagramUsername,30)||base.instagramUsername||'').replace(/^@/,'').toLowerCase()||undefined,
   facebookPageId:digits(cfg.facebookPageId),
   facebookPageName:text(cfg.facebookPageName)||base.facebookPageName,
   linkedinOrganizationId:digits(cfg.linkedinOrganizationId)};
 }
 return out;
}
export function brand(env,id=DEFAULT_BRAND){
 const key=id==null||id===''?DEFAULT_BRAND:String(id);
 if(!SLUG.test(key))fail(400,'Marca inválida.');
 const found=brands(env)[key];if(!found)fail(400,'Marca não configurada: '+key+'.');
 return found;
}
// Lista pública (sem segredos) para a interface.
export function brandList(env){
 return Object.values(brands(env)).map(b=>({id:b.id,label:b.label,instagramUsername:b.instagramUsername||null,facebookPage:b.facebookPageId?'id':b.facebookPageName?'nome':null,linkedinOrganization:!!b.linkedinOrganizationId}));
}
// Chave gravada em connections.provider e jobs.provider.
export function connectionKey(provider,brandId=DEFAULT_BRAND){
 if(!NETWORKS.has(provider))fail(400,'Rede inválida.');
 const b=brandId||DEFAULT_BRAND;if(!SLUG.test(b))fail(400,'Marca inválida.');
 return b===DEFAULT_BRAND?provider:provider+'@'+b;
}
export function parseKey(key){
 const [provider,b,...rest]=String(key||'').split('@');
 if(rest.length||!NETWORKS.has(provider)||(b!==undefined&&(!SLUG.test(b)||b===DEFAULT_BRAND)))fail(400,'Conexão inválida.');
 return {provider,brand:b||DEFAULT_BRAND};
}
