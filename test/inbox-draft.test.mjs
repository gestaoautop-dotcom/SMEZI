import {test} from 'node:test';
import assert from 'node:assert/strict';
import {d1,mockFetch} from './support/d1.mjs';
import {seal,sign} from '../server/security.mjs';
import {CWS_KEYWORD_RULES,CWS_PLACEHOLDER_MARK,isCwsKeywordRuleId} from '../server/cws-rules.mjs';
import {saveRule,listRules,processEvent,saveDraft,listEvents} from '../server/automations.mjs';
import {parseWebhook,matchesKeyword,renderReply} from '../server/automation-core.mjs';
import {TOOLS,TASKS} from '../server/assistant.mjs';
import {INBOX_CAPABILITIES} from '../server/automations.mjs';
import {handle} from '../server/worker.mjs';

const KEY='a'.repeat(64);
const TOKEN='d'.repeat(40);
async function fixture(){
 const {sql,DB}=d1();
 const env={DB,TOKEN_ENCRYPTION_KEY:KEY,META_API_VERSION:'v99.0',GITHUB_ALLOWED_ID:'owner',CONVERSATIONS_AUTO_REPLY_ENABLED:'false',PUBLISHING_ENABLED:'false',SCHEDULER_ENABLED:'false',APP_ORIGIN:'https://engine.example',SESSION_SECRET:'session-secret-with-more-than-thirty-two-chars',GITHUB_CLIENT_ID:'id',GITHUB_CLIENT_SECRET:'secret',INBOX_DRAFT_TOKEN:TOKEN};
 const far=Date.now()+30*86400000,time=new Date().toISOString();
 sql.prepare('INSERT INTO connections(owner,provider,account_id,label,encrypted_token,expires_at,updated_at) VALUES(?,?,?,?,?,?,?)').run('owner','instagram','IG1','cws_work',await seal(env,{access_token:'user-token',auth_mode:'instagram_unified',granted_scopes:['instagram_basic','instagram_content_publish']},'owner:instagram'),far,time);
 return {sql,env};
}
const comment=(id,text)=>({channel:'instagram',source:'comentario',id:'ig:'+id,commentId:id,accountId:'IG1',senderId:'U1',senderName:'@maria',mediaId:'M1',text,timestamp:Date.now()});
const dm=(id,text)=>({channel:'instagram',source:'dm',id:'dm:'+id,accountId:'IG1',senderId:'U1',senderName:'@maria',mediaId:'',text,timestamp:Date.now()});

test('CWS rules are approval placeholders for VOZ, VOICE, FLUXO, MARCA and PACK',async()=>{
 assert.equal(CWS_KEYWORD_RULES.length,10);
 assert.ok(CWS_KEYWORD_RULES.every(rule=>rule.mode==='aprovacao'&&rule.channel==='instagram'&&rule.privateReply.includes(CWS_PLACEHOLDER_MARK)&&rule.privateReply.includes('{nome}')));
 const comments=CWS_KEYWORD_RULES.filter(rule=>rule.source==='comentario');
 const dms=CWS_KEYWORD_RULES.filter(rule=>rule.source==='dm');
 assert.deepEqual(comments.map(rule=>rule.keywords),['voz','voice','fluxo','marca','pack']);
 assert.ok(comments.every(rule=>rule.publicReply.includes('{nome}')&&rule.publicReply.includes(CWS_PLACEHOLDER_MARK)));
 assert.ok(dms.every(rule=>rule.publicReply===''&&rule.privateReply.includes(CWS_PLACEHOLDER_MARK)));
 assert.equal(renderReply(comments[0].publicReply,{senderName:'@ana<b>'}).includes('@anab'),true);
 assert.equal(matchesKeyword('VOZES','voz','contem'),false);
 assert.equal(matchesKeyword('package','pack','contem'),false);
 assert.equal(matchesKeyword('marca um horário','marca','contem'),true);
 assert.equal(matchesKeyword('VOICE','voz','contem'),false);
 const {env,sql}=await fixture();
 const meta=mockFetch([]);
 try{
  assert.equal((await processEvent(env,'owner',comment('Z1','VOZ'))).status,'pendente');
  assert.equal((await processEvent(env,'owner',comment('Z2','vozes'))).status,'sem_regra');
  assert.equal((await processEvent(env,'owner',dm('D1','voice'))).status,'pendente');
  for(const word of ['FLUXO','MARCA','PACK'])assert.equal((await processEvent(env,'owner',comment(word,word))).status,'pendente');
  const pending=await listEvents(env,'owner','pendente');
  const voz=pending.find(event=>event.id==='ig:Z1');
  assert.match(voz.publicReply,/^\[PLACEHOLDER — texto ainda não escrito\] @maria,/);
  assert.match(voz.privateReply,/Kit Voz Humana/);
  assert.doesNotMatch(voz.privateReply,/R\$|https?:|compre|desconto/i);
  const voice=pending.find(event=>event.id==='dm:D1');
  assert.equal(voice.publicReply,'');
  assert.match(voice.privateReply,/@maria/);
  assert.equal(meta.calls.length,0);
  const rules=await listRules(env,'owner');
  assert.equal(rules.filter(rule=>rule.approvalLocked).length,10);
  assert.ok(rules.filter(isCws).every(rule=>rule.mode==='aprovacao'&&rule.active));
  const edited=rules.find(rule=>rule.id==='cws-ig-comentario-voz');
  await saveRule(env,'owner',{...edited,privateReply:'[PLACEHOLDER — texto ainda não escrito] {nome}, texto da Caroline.'});
  await listRules(env,'owner');
  const kept=(await listRules(env,'owner')).find(rule=>rule.id==='cws-ig-comentario-voz');
  assert.match(kept.privateReply,/texto da Caroline/);
  await assert.rejects(saveRule(env,'owner',{...edited,mode:'automatico'}),/modo aprovação/);
  assert.equal(sql.prepare("SELECT mode FROM automation_rules WHERE id='cws-ig-comentario-voz'").get().mode,'aprovacao');
  sql.prepare("UPDATE automation_rules SET mode='automatico' WHERE id='cws-ig-comentario-voz'").run();
  env.CONVERSATIONS_AUTO_REPLY_ENABLED='true';
  assert.equal((await processEvent(env,'owner',comment('Z9','voz'))).status,'pendente');
  assert.equal(meta.calls.length,0);
  env.CONVERSATIONS_AUTO_REPLY_ENABLED='false';
 }finally{meta.restore()}
});
function isCws(rule){return isCwsKeywordRuleId(rule.id)}

test('parsed Instagram DM has no display name, so {nome} stays empty',()=>{
 const [event]=parseWebhook({object:'instagram',entry:[{id:'IG1',messaging:[{sender:{id:'U2'},recipient:{id:'IG1'},timestamp:5,message:{mid:'m9',text:'PACK'}}]}]});
 assert.equal(event.source,'dm');
 assert.equal(event.senderName,'');
 const rule=CWS_KEYWORD_RULES.find(item=>item.id==='cws-ig-dm-pack');
 assert.equal(renderReply(rule.privateReply,event).includes('@'),false);
 assert.match(renderReply(rule.privateReply,event),/\[PLACEHOLDER — texto ainda não escrito\] ,/);
});

test('draft save never calls Meta, and the inbox token cannot send, publish or approve',async()=>{
 const {env,sql}=await fixture();
 const meta=mockFetch([]);
 try{
  await processEvent(env,'owner',comment('C1','fluxo'));
  const draft=await saveDraft(env,'owner','ig:C1',{publicReply:'[PLACEHOLDER — texto ainda não escrito] @maria, pública.',privateReply:'[PLACEHOLDER — texto ainda não escrito] @maria, privada.',status:'enviado',mode:'automatico',autoReply:true});
  assert.equal(draft.sent,false);assert.equal(draft.published,false);assert.equal(draft.approved,false);assert.equal(draft.status,'pendente');
  assert.equal(env.CONVERSATIONS_AUTO_REPLY_ENABLED,'false');
  assert.equal(sql.prepare("SELECT status FROM automation_events WHERE id='ig:C1'").get().status,'pendente');
  assert.equal(meta.calls.length,0);
  const tool=TOOLS.find(item=>item.name==='salvar_rascunho_resposta');
  const saved=await tool.run(env,'owner',{id:'ig:C1',resposta_publica:'[PLACEHOLDER — texto ainda não escrito] @maria, ferramenta.',resposta_privada:'[PLACEHOLDER — texto ainda não escrito] @maria, ferramenta privada.'});
  assert.equal(saved.enviado,false);assert.equal(saved.publicado,false);assert.equal(saved.aprovado,false);
  const queue=await TOOLS.find(item=>item.name==='fila_aprovacao').run(env,'owner',{});
  assert.equal(queue.fila.length,1);assert.equal(queue.fila[0].id,'ig:C1');
  const inbox=await TOOLS.find(item=>item.name==='caixa_de_entrada').run(env,'owner',{status:'pendente',limite:5});
  assert.equal(inbox.eventos[0].texto,'fluxo');
  assert.equal(meta.calls.length,0);
  const headers={Authorization:'Bearer '+TOKEN,'Content-Type':'application/json'};
  const call=(path,data)=>handle(new Request(env.APP_ORIGIN+path,{method:data===undefined?'GET':'POST',headers,body:data===undefined?undefined:JSON.stringify(data)}),env);
  const info=await (await call('/api/inbox')).json();
  assert.deepEqual(info.capabilities,INBOX_CAPABILITIES);
  assert.equal(info.capabilities.canSend,false);assert.equal(info.capabilities.canPublish,false);assert.equal(info.capabilities.canApproveAndSend,false);assert.equal(info.capabilities.canEnableAutoReply,false);
  const listed=await (await call('/api/inbox/events?status=pendente')).json();
  assert.equal(listed.events.length,1);
  const posted=await call('/api/inbox/events/'+encodeURIComponent('ig:C1')+'/draft',{publicReply:'[PLACEHOLDER — texto ainda não escrito] @maria, via token.',privateReply:'[PLACEHOLDER — texto ainda não escrito] @maria, via token.',status:'enviado'});
  assert.equal(posted.status,200);
  const body=await posted.json();
  assert.equal(body.sent,false);assert.equal(body.status,'pendente');
  assert.equal((await call('/api/automations/events/'+encodeURIComponent('ig:C1')+'/send',{})).status,401);
  assert.equal((await call('/api/inbox/events/'+encodeURIComponent('ig:C1')+'/send',{})).status,404);
  assert.equal((await call('/api/approve',{recordId:'x'})).status,401);
  assert.equal((await call('/api/jobs',{recordId:'x',scheduledAt:new Date(Date.now()+120000).toISOString()})).status,401);
  assert.equal((await call('/api/inbox/auto-reply',{enabled:true})).status,404);
  assert.equal(env.CONVERSATIONS_AUTO_REPLY_ENABLED,'false');
  assert.equal(env.PUBLISHING_ENABLED,'false');
  assert.equal(meta.calls.length,0);
  env.INBOX_DRAFT_TOKEN='curto';
  assert.equal((await call('/api/inbox')).status,401);
 }finally{meta.restore()}
 assert.ok(TOOLS.every(tool=>tool.effect==='leitura'||tool.effect==='rascunho'));
 assert.deepEqual(TOOLS.map(tool=>tool.effect).filter(effect=>effect!=='leitura'),['rascunho']);
 assert.ok(!TOOLS.some(tool=>['enviar','send_event','publicar','aprovar_envio','ligar_resposta_automatica'].includes(tool.name)));
 assert.match(TOOLS.find(tool=>tool.name==='salvar_rascunho_resposta').description,/Não envia/);
 assert.deepEqual(TASKS.caixa_entrada.tools,['caixa_de_entrada','fila_aprovacao','salvar_rascunho_resposta','regras_automacao']);
 assert.equal(TASKS.caixa_entrada.finish({lidos:1,rascunhos_salvos:['ig:C1'],observacoes:''}).sent,false);
 assert.equal(TASKS.caixa_entrada.finish({lidos:0,rascunhos_salvos:[],observacoes:''}).autoReplyEnabled,false);
});

test('the dashboard session can save a draft and still cannot treat that as a send',async()=>{
 const {env}=await fixture();
 const meta=mockFetch([]);
 try{
  await processEvent(env,'owner',comment('C2','pack'));
  const session=await sign(env,{sub:'owner',login:'caroline'},'session');
  const response=await handle(new Request(env.APP_ORIGIN+'/api/automations/events/'+encodeURIComponent('ig:C2')+'/draft',{method:'POST',headers:{Cookie:'__Host-smezi_session='+session,Origin:env.APP_ORIGIN,'Content-Type':'application/json'},body:JSON.stringify({publicReply:'[PLACEHOLDER — texto ainda não escrito] @maria, painel.',privateReply:''})}),env);
  assert.equal(response.status,200);
  const body=await response.json();
  assert.equal(body.sent,false);assert.equal(body.status,'pendente');
  assert.equal(meta.calls.length,0);
 }finally{meta.restore()}
});
