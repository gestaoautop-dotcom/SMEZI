'use strict';
// Painel de aprovação. Sem dependências: tudo vem de /api/painel/* deste domínio.
(()=>{
const $=s=>document.querySelector(s);
const ST={aguardando:'Aguardando aprovação',aprovado:'Aprovado',ajuste:'Precisa de ajuste',liberado:'Liberado para as redes',agendado:'Agendado',publicado:'Publicado'};
const SHORT={aguardando:'Aguardando',aprovado:'Aprovado',ajuste:'Ajuste',liberado:'Liberado',agendado:'Agendado',publicado:'Publicado'};
const TZ='America/Sao_Paulo';
let me=null,posts=[],openId=null,toastT;

const el=(tag,attrs={},...kids)=>{const e=document.createElement(tag);for(const [k,v] of Object.entries(attrs)){if(k==='class')e.className=v;else if(k==='text')e.textContent=v;else if(v!==undefined&&v!==null&&v!==false)e.setAttribute(k,v===true?'':v)}for(const k of kids)if(k!=null)e.append(k);return e};
const fmtDate=iso=>new Date(iso).toLocaleDateString('pt-BR',{timeZone:TZ,weekday:'short',day:'2-digit',month:'2-digit'});
const fmtTime=iso=>new Date(iso).toLocaleTimeString('pt-BR',{timeZone:TZ,hour:'2-digit',minute:'2-digit'});
const fmtWhen=iso=>new Date(iso).toLocaleDateString('pt-BR',{timeZone:TZ,day:'2-digit',month:'2-digit',year:'numeric'})+' às '+fmtTime(iso);
const when=p=>p.plannedAt?fmtDate(p.plannedAt)+' · '+fmtTime(p.plannedAt):'Data a confirmar';
const safeMedia=u=>typeof u==='string'&&/^\/m\/[a-f0-9]{32}\.jpg$/.test(u)?u:null;

function toast(t){const n=$('#toast');n.textContent=t;n.classList.remove('hide');clearTimeout(toastT);toastT=setTimeout(()=>n.classList.add('hide'),5000)}

async function api(path,data){
 const r=await fetch(path,data===undefined?{credentials:'same-origin'}:{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
 if(r.status===401||r.redirected){location.reload();throw Error('Sessão expirada.')}
 const out=await r.json().catch(()=>({}));
 if(!r.ok)throw Error(out.error||'Não foi possível concluir.');
 return out;
}

// Ordem: sem data primeiro, depois os mais próximos (futuro) e por fim os mais antigos.
function sorted(list){
 const t=Date.now();
 return [...list].sort((a,b)=>{
  if(!a.plannedAt!==!b.plannedAt)return a.plannedAt?1:-1;
  const x=Date.parse(a.plannedAt||0),y=Date.parse(b.plannedAt||0);
  const fa=x>=t-86400000,fb=y>=t-86400000;
  if(fa!==fb)return fa?-1:1;
  return fa?x-y:y-x;
 });
}
const pendingList=()=>sorted(posts.filter(p=>p.canDecide&&p.status==='aguardando'));
const actionable=()=>sorted(posts.filter(p=>me.role==='owner'?p.canRelease:p.canDecide&&p.status==='aguardando'));

function renderKpis(){
 const c=s=>posts.filter(p=>p.status===s).length;
 const k=$('#kpis');k.replaceChildren(...[['aguardando','aguardando'],['aprovado','aprovados'],['ajuste','ajuste'],['liberado','liberados']].map(([s,l])=>el('div',{class:'kpi k-'+s},el('b',{text:String(s==='liberado'?c('liberado')+c('agendado')+c('publicado'):c(s))}),el('span',{text:l}))));
}
function img(p,i=0){const u=safeMedia(p.media[i]);return u?el('img',{src:u,alt:'Arte do post '+p.title,loading:'lazy',decoding:'async'}):el('span',{class:'ph',text:p.title})}
function renderFeed(){
 const g=$('#grid');
 g.replaceChildren(...sorted(posts).map(p=>{const b=el('button',{type:'button',class:'tile','data-open':p.id,'aria-label':p.title+' — '+ST[p.status]},img(p),el('span',{class:'chip c-'+p.status,text:SHORT[p.status]}));if(p.media.length>1)b.append(el('span',{class:'multi','aria-hidden':'true'}));return b}));
 if(!posts.length)g.replaceChildren(el('p',{class:'empty',text:'Nenhum post por aqui ainda.'}));
}
function renderPending(){
 const list=actionable(),box=$('#pending');
 if(!list.length){box.replaceChildren(el('p',{class:'empty',text:me.role==='owner'?'Nenhum post aprovado esperando o seu OK.':'Tudo revisado. Obrigada!'}));return}
 box.replaceChildren(...list.map(p=>{
  const acts=me.role==='owner'
   ?el('div',{class:'acts'},el('button',{type:'button',class:'ok','data-open':p.id,text:'Ver e liberar'}))
   :el('div',{class:'acts'},el('button',{type:'button',class:'ok','data-quick':p.id,text:'Aprovar'}),el('button',{type:'button',class:'fix','data-open':p.id,'data-focus':'1',text:'Pedir ajuste'}));
  return el('article',{class:'card'},el('button',{type:'button',class:'art','data-open':p.id,'aria-label':'Abrir '+p.title},img(p)),
   el('div',{class:'in'},el('div',{class:'meta'},el('b',{text:when(p)}),el('span',{text:p.format||''})),el('h3',{text:p.title}),el('p',{class:'clip',text:p.caption}),
    p.teamNote?el('div',{class:'note'},el('small',{text:'Observação da equipe'}),p.teamNote):null,acts));
 }));
}
function renderAgenda(){
 const box=$('#agenda'),by=new Map();
 for(const p of sorted(posts)){const k=p.plannedAt?new Date(p.plannedAt).toLocaleDateString('pt-BR',{timeZone:TZ,weekday:'long',day:'2-digit',month:'long'}):'Data a confirmar';if(!by.has(k))by.set(k,[]);by.get(k).push(p)}
 box.replaceChildren(...[...by].map(([k,list])=>el('div',{class:'day'},el('h3',{text:k}),...list.map(p=>el('button',{type:'button',class:'row','data-open':p.id},el('span',{class:'t',text:p.plannedAt?fmtTime(p.plannedAt):'–'}),el('span',{class:'tt',text:p.title}),el('span',{class:'pill c-'+p.status,text:SHORT[p.status]}))))));
 if(!posts.length)box.replaceChildren(el('p',{class:'empty',text:'Nada agendado.'}));
}
function render(){renderKpis();renderFeed();renderPending();renderAgenda();if(openId&&$('#dlg').open)fill(false)}

function notes(p){
 const out=[];
 if(p.teamNote)out.push(el('div',{class:'note'},el('small',{text:'Observação da equipe'}),p.teamNote));
 for(const r of [...p.reviews].reverse()){
  out.push(el('div',{class:'note n-'+r.decision+(r.current?'':' n-old')},
   el('small',{},el('b',{text:r.decision==='ajuste'?'Ajuste pedido':r.decision==='liberado'?'Liberado para as redes':'Aprovado'}),' por '+r.name+(r.current?'':' (versão anterior)')+' · '+fmtWhen(r.at)),
   r.note?el('span',{},el('b',{text:'Observação: '}),r.note):r.decision==='liberado'?null:el('i',{text:'sem observações'})));
 }
 if(p.revisedAfterReview)out.push(el('div',{class:'note'},el('small',{text:'Nova versão'}),'O texto mudou depois da última revisão. Revise de novo, por favor.'));
 return out;
}
function syncDots(){const c=$('#car'),i=Math.round(c.scrollLeft/(c.clientWidth||1));[...$('#dots').children].forEach((d,j)=>d.classList.toggle('on',j===i))}
function fill(reset){
 const p=posts.find(x=>x.id===openId);if(!p){$('#dlg').close();return}
 if(reset){
  const slides=p.media.map(safeMedia).filter(Boolean);
  $('#car').replaceChildren(...(slides.length?slides.map((u,i)=>el('div',{},el('img',{src:u,alt:'Arte '+(i+1)+' de '+slides.length+' — '+p.title}))):[el('div',{text:'Sem arte'})]));
  $('#dots').replaceChildren(...(slides.length>1?slides.map(()=>el('i')):[]));$('#car').scrollLeft=0;syncDots();
  $('#note').value='';$('#done').classList.add('hide');
 }
 $('#dUser').textContent=me.brand.instagramUsername||me.brand.label;
 $('#cap').textContent=p.caption;
 $('#meta').replaceChildren(el('b',{text:when(p)}),el('span',{text:p.format||''}),el('span',{text:p.networks.join(' · ')}));
 $('#pTitle').textContent=p.title;
 const pill=$('#pill');pill.className='pill c-'+p.status;pill.textContent=ST[p.status];
 $('#notes').replaceChildren(...notes(p));
 const doneShown=!$('#done').classList.contains('hide');
 $('#form').classList.toggle('hide',!p.canDecide||doneShown);
 $('#approve').textContent=p.status==='aprovado'?'Aprovar de novo':'Aprovar';
 $('#release').classList.toggle('hide',!p.canRelease||doneShown);
}
function open(id,focus){openId=id;$('#done').classList.add('hide');fill(true);const d=$('#dlg');if(!d.open)d.showModal();d.scrollTop=0;if(focus)$('#note').focus()}
function done(text){
 const left=actionable().filter(p=>p.id!==openId);
 $('#doneText').textContent=text+(left.length?` Faltam ${left.length}.`:me.role==='owner'?' Nada mais esperando o seu OK.':' Todos os posts foram revisados. Obrigada!');
 $('#next').classList.toggle('hide',!left.length);
 $('#form').classList.add('hide');$('#release').classList.add('hide');$('#done').classList.remove('hide');
 $('#done').scrollIntoView({block:'nearest'});
}
function replace(post){posts=posts.map(p=>p.id===post.id?post:p)}

async function decide(id,decision,note){
 const r=await api('/api/painel/decision',{batchId:id,decision,note});replace(r.post);render();return r.post;
}
async function busy(btn,fn){btn.disabled=true;try{await fn()}catch(e){toast(e.message);if($('#dlg').open)$('#doneText').textContent=''}finally{btn.disabled=false}}

$('#approve').onclick=()=>busy($('#approve'),async()=>{await decide(openId,'aprovado',$('#note').value.trim());done('✓ Aprovado.')});
$('#adjust').onclick=()=>{const n=$('#note').value.trim();if(!n){$('#note').focus();$('#note').placeholder='Escreva aqui o que precisa ajustar';return}busy($('#adjust'),async()=>{await decide(openId,'ajuste',n);done('✓ Pedido de ajuste enviado.')})};
$('#releaseBtn').onclick=()=>busy($('#releaseBtn'),async()=>{const r=await api('/api/painel/release',{batchId:openId});replace(r.post);render();done('✓ '+r.message)});
$('#next').onclick=()=>{const n=actionable().find(p=>p.id!==openId);if(n)open(n.id)};
$('#back').onclick=$('#close').onclick=()=>$('#dlg').close();
$('#car').addEventListener('scroll',syncDots,{passive:true});
document.addEventListener('click',e=>{
 const q=e.target.closest('[data-quick]');if(q){busy(q,async()=>{await decide(q.dataset.quick,'aprovado','');toast('Post aprovado.')});return}
 const o=e.target.closest('[data-open]');if(o)open(o.dataset.open,o.dataset.focus==='1');
});

// Importação (só a dona): manifest.json descreve os posts; as artes vêm junto, pelo nome do arquivo.
async function toJPEG(file){
 if(file.type==='image/jpeg'&&file.size<7.5*1024*1024)return file;
 const bmp=await createImageBitmap(file),max=1440,s=Math.min(1,max/Math.max(bmp.width,bmp.height));
 const c=document.createElement('canvas');c.width=Math.round(bmp.width*s);c.height=Math.round(bmp.height*s);
 c.getContext('2d').drawImage(bmp,0,0,c.width,c.height);
 return new Promise((ok,no)=>c.toBlob(b=>b?ok(b):no(Error('Falha ao converter '+file.name)),'image/jpeg',0.9));
}
async function importFiles(files){
 const byName=new Map([...files].map(f=>[f.name.toLowerCase(),f]));
 const mf=byName.get('manifest.json');if(!mf)throw Error('Inclua o arquivo manifest.json na seleção.');
 let manifest;try{manifest=JSON.parse(await mf.text())}catch{throw Error('manifest.json inválido.')}
 const list=Array.isArray(manifest?.posts)?manifest.posts:[];if(!list.length)throw Error('manifest.json sem posts.');
 let made=0,skipped=0;
 for(const [i,p] of list.entries()){
  if(posts.some(x=>x.title===p.title)){skipped++;continue}
  toast(`Importando ${i+1} de ${list.length}: ${p.title}`);
  const ids=[];
  for(const n of p.images||[]){
   const f=byName.get(String(n).toLowerCase());if(!f)throw Error('Arte não selecionada: '+n);
   const r=await fetch('/api/painel/media?name='+encodeURIComponent(n),{method:'POST',credentials:'same-origin',headers:{'Content-Type':'image/jpeg'},body:await toJPEG(f)});
   const out=await r.json().catch(()=>({}));if(!r.ok)throw Error(out.error||'Falha ao enviar '+n);ids.push(out.id);
  }
  const r=await api('/api/painel/posts',{title:p.title,caption:p.caption,plannedAt:p.plannedAt||'',format:p.format||'',teamNote:p.teamNote||'',mediaIds:ids});
  posts.push(r.post);made++;render();
 }
 toast(`Importação concluída: ${made} novo(s)`+(skipped?`, ${skipped} já existia(m).`:'.'));
}
$('#importBtn').onclick=()=>$('#importFiles').click();
$('#importFiles').onchange=e=>{const fs=e.target.files;if(!fs.length)return;busy($('#importBtn'),()=>importFiles(fs)).finally(()=>{e.target.value=''})};

function tab(){
 const t=(location.hash||'#feed').slice(1),ok=['feed','aprovar','agenda'].includes(t)?t:'feed';
 for(const v of ['feed','aprovar','agenda'])$('#v-'+v).classList.toggle('hide',v!==ok);
 document.querySelectorAll('#tabs a').forEach(a=>{if(a.dataset.tab===ok)a.setAttribute('aria-current','page');else a.removeAttribute('aria-current')});
}
addEventListener('hashchange',tab);

async function load(){
 try{
  me=await api('/api/painel/me');
  $('#hTitle').textContent=me.brand.label+' · aprovação';document.title=me.brand.label+' · aprovação';
  $('#hello').textContent=me.role==='owner'?`Olá, ${me.name}. Libere para as redes os posts já aprovados.`:`Olá, ${me.name}. Abra um post para aprovar ou pedir ajuste.`;
  $('#ownerbar').classList.toggle('hide',me.role!=='owner');
  $('#tabs a[data-tab=aprovar]').textContent=me.role==='owner'?'Para liberar':'Para aprovar';
  $('#igUser').textContent=me.brand.instagramUsername||me.brand.label;$('#igName').textContent=me.brand.label;
  $('#avatar').textContent=(me.brand.label||'?').slice(0,3).toUpperCase();
  posts=(await api('/api/painel/posts')).posts;render();
 }catch(e){$('#hello').textContent='';const er=$('#err');er.textContent=e.message;er.classList.remove('hide')}
}
tab();load();
// Atualiza quando a pessoa volta para a aba (outra pessoa pode ter decidido).
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&me&&!$('#dlg').open)api('/api/painel/posts').then(r=>{posts=r.posts;render()}).catch(()=>{})});
})();
