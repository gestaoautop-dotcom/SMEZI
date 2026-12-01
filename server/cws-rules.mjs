// Regras de palavra-gatilho da CWS (@cws_work).
// A cópia comercial (Kit Voz Humana e os textos de fluxo) ainda não existe:
// os textos abaixo são marcadores, não a mensagem final.
// O modo é sempre aprovação. Quem grava estas regras não pode passá-las para automático.

export const CWS_RULE_PREFIX='cws-ig-';
export const CWS_PLACEHOLDER_MARK='[PLACEHOLDER — texto ainda não escrito]';

export function isCwsKeywordRuleId(id){
 return typeof id==='string'&&id.startsWith(CWS_RULE_PREFIX);
}

const TRIGGERS=[
 {key:'voz',label:'VOZ',subject:'Kit Voz Humana — a cópia ainda não existe',priority:10},
 {key:'voice',label:'VOICE',subject:'Kit Voz Humana em inglês — a cópia ainda não existe',priority:20},
 {key:'fluxo',label:'FLUXO',subject:'fluxo — a cópia ainda não existe',priority:30},
 {key:'marca',label:'MARCA',subject:'marca — a cópia ainda não existe',priority:40},
 {key:'pack',label:'PACK',subject:'pack — a cópia ainda não existe',priority:50}
];

function replies(label,subject,source){
 const mark=CWS_PLACEHOLDER_MARK;
 if(source==='dm')return {publicReply:'',privateReply:`${mark} {nome}, a DM de «${label}» (${subject}) entra aqui quando a Caroline escrever o texto. Este rascunho não sai sozinho.`};
 return {
  publicReply:`${mark} {nome}, vi «${label}». A resposta pública (${subject}) entra aqui quando a Caroline escrever o texto.`,
  privateReply:`${mark} {nome}, a mensagem privada de «${label}» (${subject}) entra aqui quando a Caroline escrever o texto. Este rascunho não sai sozinho.`
 };
}

// Dez regras: cada gatilho em comentário (pública + privada) e em DM (só privada).
// Prioridade menor vence se um comentário tiver mais de uma palavra. "contém" é o
// mesmo critério do resto das automações: sem acento, com fronteira de palavra.
export const CWS_KEYWORD_RULES=TRIGGERS.flatMap(trigger=>['comentario','dm'].map(source=>{
 const text=replies(trigger.label,trigger.subject,source);
 return {
  id:`${CWS_RULE_PREFIX}${source}-${trigger.key}`,
  name:`CWS — ${trigger.label} (${source==='dm'?'DM':'comentário'})`,
  channel:'instagram',source,keywords:trigger.key,matchMode:'contem',
  publicReply:text.publicReply,privateReply:text.privateReply,
  mode:'aprovacao',active:true,priority:trigger.priority
 };
}));
