# Leonardo — Calendário, postagem em lote, automações e agentes estruturados

Branch: `claude/leonardo-automacao`. Ela parte da produção (`feature/content-engine-caroline-v1`) e inclui, mescladas, `feature/leonardo-conversations-phase1` e `feature/leonardo-jade-agents`.

Nada foi implantado. Tudo continua desligado até a ativação descrita abaixo.

## O que entrou

| Módulo | Arquivos | Estado |
|---|---|---|
| Agentes com respostas estruturadas e ferramentas | `server/ai-runtime.mjs`, `server/json-schema.mjs`, `server/assistant.mjs` | Testado com IA simulada |
| Jade + Leonardo com JSON Mode | `server/agents.mjs` (`think`, `STEP_SCHEMAS`) | Testado (mesmos testes da branch Jade) |
| Fotos dos posts (R2) | `server/media.mjs` | Testado com R2 simulado |
| Calendário e lote em várias redes | `server/calendar.mjs`, `calendar.html`, `calendar.js` | Testado com banco SQLite real |
| Publicação Instagram (Facebook Login) e Página do Facebook | `server/social.mjs`, `server/queue.mjs` | Testado com a Graph API simulada; **não validado na Meta real** |
| Automação de comentários e DMs | `server/automation-core.mjs`, `server/automations.mjs`, `server/conversations-consumer.mjs`, `automations.html`, `automations.js` | Testado com a Graph API simulada; **não validado na Meta real** |
| Banco | `migrations/0005_calendar_batches_automations.sql` | Aditiva |

### Agentes: respostas estruturadas e ferramentas
- Um único runtime para Workers AI (padrão), OpenAI, Gemini, xAI e **Anthropic (novo)**, com o schema enviado no formato nativo de cada provedor:
  - Workers AI: `response_format`;
  - OpenAI e xAI: `text.format` estrito;
  - Gemini: `responseJsonSchema`;
  - Anthropic: `output_config.format`.
- **Toda resposta é validada no servidor.** Se vier fora do formato, há uma tentativa de correção. Se falhar de novo, nada é salvo.
- Ferramentas declaradas com schema de argumentos. Efeitos permitidos: **leitura** e **rascunho**. Nenhuma publica, envia, aprova envio ou liga resposta automática.
  - Leitura: `buscar_memorias`, `publicacoes_recentes`, `agenda_do_periodo`, `regras_automacao`, `caixa_de_entrada`, `fila_aprovacao`.
  - Rascunho: `salvar_rascunho_resposta` (grava o texto de um comentário ou DM já recebido; não chama a Meta).
- Tarefas disponíveis em `POST /api/assistant`: `legendas` (uma por rede), `plano_calendario` (ideias do mês), `regra_automacao` (sugere uma regra validada, que **não é salva**) e `caixa_entrada` (lê a caixa e pode gravar rascunho; a resposta da tarefa volta com `sent: false`). O projeto Claude no Claude.ai **não** usa esta tarefa: ela chamaria o provedor de IA do Leonardo. A caixa do Claude é `/api/inbox`, abaixo, e não chama IA.
- Provedores pagos exigem `LEONARDO_EXTERNAL_AI_ENABLED=true` **e** o provedor em `LEONARDO_AI_ALLOWED_PROVIDERS`.
- Limites diários: `AGENT_AI_DAILY_LIMIT_WORKERS` (padrão 200) e `AGENT_AI_DAILY_LIMIT_EXTERNAL` (padrão 40).
- O uso fica em `ai_usage`: tokens e provedor, sem prompts nem respostas.

### Calendário e lote
- Um post = uma foto + uma legenda + várias redes no mesmo horário. Cada rede vira um post versionado próprio, com legenda específica opcional.
- Fluxo: rascunho → **Aprovar todas** → **Agendar aprovadas**.
  - Editar o texto de uma rede cria uma nova versão, invalida a aprovação dela e cancela o agendamento pendente.
  - Mudar a data cancela os agendamentos pendentes, e é preciso agendar de novo.
- A foto vai para Instagram, Facebook e Threads. X e LinkedIn recebem só o texto nesta versão.
- As fotos são convertidas para JPEG no navegador e ficam no R2 (`MEDIA`). As redes buscam a imagem por uma URL pública `/m/<token de 128 bits>.jpg`.

### Automações por palavra-gatilho
- Regras por canal (Instagram ou Facebook) e origem (comentário ou DM), com palavras-gatilho em dois modos: "contém", com fronteira de palavra e sem acento, ou "exata".
- Cada regra tem resposta pública e/ou privada, com a variável `{nome}`.
- **Toda regra nasce desativada e no modo aprovação.** Os modos são:
  - `rascunho`: só registra;
  - `aprovacao`: espera um clique;
  - `automatico`: envia sozinho, só com `CONVERSATIONS_AUTO_REPLY_ENABLED=true`.
- Travas no automático:
  - limite diário (`AUTOMATION_DAILY_LIMIT`, padrão 100);
  - 24 h por contato e regra;
  - permissões conferidas antes de qualquer envio.
- Cada comentário é tratado uma única vez, pelo id da Meta. Clique duplo não envia duas vezes.
- Uma falha de rede vira "sem confirmação" e **nunca é reenviada sozinha**.
- Prazos da Meta: a resposta privada a um comentário só pode ser enviada em até 7 dias. Uma DM só pode ser respondida em até 24 h.

## Ativação (só com autorização)

A ordem para a caixa de comentários e DMs (gatilhos VOZ, VOICE, FLUXO, MARCA, PACK) é o adendo de 01/12/2026. Os passos abaixo continuam valendo para o calendário e para o restante deste branch. O passo 2 (R2 `MEDIA`) **não** entra no caminho de comentário/DM.

1. **Banco:** aplicar `migrations/0003`, `0004` e `0005` no D1 do Leonardo (binding `DB`), nessa ordem. Todas são aditivas. Para a caixa, a migration que o código lê e grava é a `0005`; ver o adendo.
2. **Fotos:** criar um bucket R2 dedicado e adicionar o binding `MEDIA` no projeto Pages, em Production e em Preview. Não reutilizar o `BACKUPS`. Serve às fotos do calendário (`/m/<token>.jpg`). O consumidor de comentários e DMs não lê nem escreve esse bucket.
3. **Permissões Meta.** O que dá para afirmar, e o que não dá, está no adendo de 01/12/2026. Não tratar permissão de publicação como permissão de comentário ou DM.
4. **Webhook Meta:** para estes gatilhos do Instagram, assinar `comments` e `messages` no objeto Instagram. O endpoint é `/api/webhooks/meta`. Detalhe no adendo.
5. **Consumidor:** seguir `docs/conversations-deploy.md`, com o binding `DB` e as variáveis `TOKEN_ENCRYPTION_KEY`, `GITHUB_ALLOWED_ID` e `META_API_VERSION`.
   - `CONVERSATIONS_TEST_ACCOUNT_ID` não é mais usado: o consumidor só aceita eventos da conta conectada.
6. **Teste em modo aprovação:**
   - criar uma regra no modo aprovação e comentar a palavra-gatilho com uma conta de teste;
   - conferir o evento em **Automações → Aguardando você** e enviar manualmente;
   - só depois disso considerar o modo automático.
7. **Publicação:** continua desligada até `PUBLISHING_ENABLED=true` e `SCHEDULER_ENABLED=true`, com o Worker de agendamento ativo.

## Testes

`npm test` inclui `test/ai-runtime.test.mjs`, `test/calendar.test.mjs`, `test/automations.test.mjs` e `test/inbox-draft.test.mjs`. Eles usam o SQLite real com as migrations do repositório, um R2 em memória e `fetch` simulado. **Nenhuma chamada real à Meta ou a provedores de IA foi feita.**

## Adendo 01/12/2026 — caixa de comentários e DMs, sem envio

Nada disto foi implantado. Produção continua em `feature/content-engine-caroline-v1` (`7dfcd68`), com publicação e agendador desligados. Este branch não muda Pages, D1, filas, segredos nem variáveis de produção.

A Caroline decidiu operar comentários e DMs do @cws_work no que já está construído, sem ManyChat. A regra dela, de 01/12/2026, prevalece: nada é publicado, comentado ou enviado no direct sem o OK explícito dela. As tarefas do projeto Claude "CWS — Community & Inbox" (12:00 e 18:30) só preparam rascunho.

### O que este branch acrescenta

Dez regras de Instagram, criadas na primeira listagem ou no primeiro evento da conta `GITHUB_ALLOWED_ID` (`ensureCwsKeywordRules`). Não há migration nova: elas entram em `automation_rules` (migration `0005`) e **não são reescritas** se a Caroline editar o texto.

| Gatilho | Comentário | DM |
|---|---|---|
| VOZ | pública + privada | só privada |
| VOICE | pública + privada | só privada |
| FLUXO | pública + privada | só privada |
| MARCA | pública + privada | só privada |
| PACK | pública + privada | só privada |

- Correspondência `contem`, a mesma de `matchesKeyword`: sem acento, com fronteira de palavra. `VOZ` casa; `vozes` não casa; `package` não casa com `PACK`. `marca um horário` casa com MARCA, porque a palavra inteira está na frase.
- `{nome}` é o mesmo `renderReply`. Em comentário o webhook traz `@usuário`. Em DM o parser deixa o nome vazio (`senderName: ''`), então `{nome}` sai em branco. Não há consulta à Graph para buscar o nome.
- Texto inicial: `[PLACEHOLDER — texto ainda não escrito]`. O Kit Voz Humana e os textos de fluxo ainda não existem. Isto não é a cópia final.
- Modo `aprovacao`, trava no `saveRule` e de novo no `processEvent`. Mesmo com `CONVERSATIONS_AUTO_REPLY_ENABLED=true`, ou com `mode` alterado direto no banco, a regra CWS fica na fila e **não chama a Meta**.
- Nascem ativas para cair em **Aguardando você** quando o webhook e o consumidor estiverem ligados. A Caroline pode desativar uma regra. Não pode passá-la para automático nem mudar o canal.
- Se o comentário tiver duas palavras, vale a prioridade menor: VOZ (10), VOICE (20), FLUXO (30), MARCA (40), PACK (50).

### O que ainda falta, nesta ordem

1. **Migrations no D1 de produção** (binding `DB` do Leonardo, o mesmo banco da credencial). Não aplicar daqui.
   - `0001` já está em produção: a credencial Instagram mora em `connections`.
   - `0005_calendar_batches_automations.sql` é a que esta caixa usa (`automation_rules`, `automation_events`). Sem ela o consumidor não grava o evento.
   - `0003_conversations_phase1.sql` cria `conversation_webhook_events`. O consumidor atual (`server/conversations-consumer.mjs` → `processEvent`) **não lê nem grava** essa tabela. Aplicar é aditivo e não quebra; não faz a caixa funcionar.
   - `0004_agents_memory.sql` é Jade/agentes. A caixa não usa.
   - Ordem segura se for aplicar o branch inteiro: `0003`, depois `0004`, depois `0005`.
2. **Fila e consumidor.** Em 01/12/2026 a fila `leonardo-conversations` estava com 0 produtores e 0 consumidores. O código confirma o efeito: `handleConversationWebhook` responde `503 Queue not configured` se não existir `env.CONVERSATIONS_QUEUE.send`. Sem isso o evento nem entra.
   - Produtor, no Pages `smezi-content-engine`: binding `CONVERSATIONS_QUEUE` → fila `leonardo-conversations` (Production e Preview são separados).
   - Segredos do Pages que o webhook já exige: `META_APP_SECRET` (HMAC do POST) e `META_WEBHOOK_VERIFY_TOKEN` (handshake GET). Não estão neste repositório.
   - Consumidor: Worker `leonardo-conversations-consumer`, entry `workers/conversations-consumer.mjs`, config `wrangler.conversations.jsonc`. Essa config **não** declara o consumer da fila de propósito. Só depois do D1, do binding `DB` e dos segredos: Queues → `leonardo-conversations` → Consumers → esse Worker. Primeiro teste com batch 1.
   - No Worker: `DB` (o mesmo D1), `TOKEN_ENCRYPTION_KEY` (a mesma chave do Pages, só no segredo), `GITHUB_ALLOWED_ID`, `META_API_VERSION`. `CONVERSATIONS_TEST_ACCOUNT_ID` não é lido.
   - `CONVERSATIONS_AUTO_REPLY_ENABLED` fica `"false"` (já é o valor em `wrangler.conversations.jsonc`). Não ligar.
3. **R2 `MEDIA`:** o caminho de comentário e DM **não precisa**. O `media_id` do evento é o id da mídia do Instagram vindo no webhook, não uma chave do R2. A resposta é texto (`message` na Graph). O binding `MEDIA` continua necessário só para a foto do calendário.
4. **Campos do webhook**, no app da Meta, callback `https://smezi-content-engine.pages.dev/api/webhooks/meta`.
   - Objeto Instagram, campos que este parser aceita: `comments` (comentário com `id`, `text`, `from.id`) e `messages` (DM de texto em `entry.messaging`, com `message.mid` e `message.text`). Eco e mensagem da própria conta são ignorados.
   - Para os cinco gatilhos, estes dois campos do Instagram bastam. O parser também entende Página (`feed` com `item=comment` e `verb=add`, e `messages`), mas as regras CWS são só `channel=instagram`.
   - Stories, menções e anexos sem texto não viram evento.
5. **Permissões da Graph.** Não dá para dizer que alguma além da existência da credencial está concedida. O status de produção usado nesta tarefa mostra só que há uma credencial Instagram configurada. `granted_scopes` fica selado dentro de `connections` e **não foi lido**. A Graph API **não foi chamada**.
   - A auditoria de 23/11/2026 (`docs/audit/AUDITORIA-2026-11-23.md`, item 6) anotou que, naquela data, o login guardava `instagram_basic` e `instagram_content_publish`, e que `instagram_manage_messages` não estava no token. Isso não foi reverificado. Não é o estado atual.
   - Um login novo só é salvo se `identifyUnifiedInstagram` vir `instagram_basic` e `instagram_content_publish` no `debug_token`. Isso é exigência do código para um login futuro, não uma leitura do token que está em produção.
   - O que `sendEvent` confere **antes** de qualquer POST, e que vira `permissao_ausente` sem chamar a Meta se faltar:
     - resposta pública a comentário do Instagram, na conexão `instagram`: `instagram_basic` e `instagram_manage_comments`;
     - resposta privada a comentário do Instagram: precisa da conexão `facebook` (a Página) e, nela, `instagram_manage_comments` e `pages_messaging`;
     - DM do Instagram: a mesma Página e, nela, `instagram_manage_messages` e `pages_messaging`.
   - `instagram_manage_comments` e `instagram_manage_messages` **não estão marcadas como concedidas**. Também não há, no repositório nem nesse status, registro de App Review ou de Advanced Access. A documentação que já estava no branch diz que a permissão de publicar não autoriza mensagem (`docs/conversations-deploy.md`). Enquanto o painel do app da Meta não mostrar essas duas permissões no token, e a conta não for reconectada para gravar os escopos, o código não envia.
   - App Review: este repositório não sabe se o app está em desenvolvimento, se @cws_work tem papel no app, ou se o Advanced Access foi aprovado. Os dois escopos acima são os que ainda precisam dessa confirmação. Não tratar nenhum dos dois como já concedido. `pages_messaging` entra na mesma verificação da mensagem privada e também não está confirmado.
6. **Ligar o projeto Claude** (ele não tem conector da Meta; tem GitHub, Cloudflare, Gmail, Google, Canva e Trello). Este repositório **não** tem `/api/mcp`. A caixa é a API que já mora no Worker, nas mesmas funções de `server/automations.mjs`:
   - `GET /api/inbox` — o que este acesso pode fazer;
   - `GET /api/inbox/events` — comentários e DMs novos;
   - `GET /api/inbox/events?status=pendente` — fila de aprovação;
   - `GET /api/inbox/rules` — as regras, inclusive as CWS;
   - `POST /api/inbox/events/<id>/draft` com `{ "publicReply", "privateReply" }` — grava o rascunho.
   - Header: `Authorization: Bearer <INBOX_DRAFT_TOKEN>` e, no POST, `Content-Type: application/json`. O segredo é do Pages, no mínimo 32 caracteres, **diferente** do `CRON_SECRET`. Não está no git e **não foi criado** nesta mudança. Sem ele, a rota exige a sessão GitHub do painel.
   - A resposta declara `canSend`, `canPublish`, `canApproveAndSend` e `canEnableAutoReply` como `false`. O token não autentica `/api/automations/events/:id/send`, `/api/approve`, `/api/jobs` nem o tick. Não existe rota para ligar `CONVERSATIONS_AUTO_REPLY_ENABLED`, `PUBLISHING_ENABLED` ou `SCHEDULER_ENABLED`.
   - As mesmas operações são as ferramentas `caixa_de_entrada`, `fila_aprovacao` e `salvar_rascunho_resposta` (efeito `rascunho`). A tarefa `caixa_entrada` do `/api/assistant` usa o provedor de IA do Leonardo; o projeto Claude não deve chamá-la, e não se adiciona `ANTHROPIC_API_KEY`.
   - Não usar o conector Cloudflare para dar `UPDATE` em `automation_events` nem para mudar variável. A única escrita prevista para o Claude é o `POST .../draft`.
   - Enquanto o conector HTTP do projeto Claude não apontar para essas rotas, as tarefas das 12:00 e 18:30 não leem a caixa ao vivo. Também não enviam.
7. **Quem envia** continua sendo a Caroline, no painel Automações, com a sessão GitHub, no botão Enviar. Salvar rascunho não chama a Meta. O modo automático das regras CWS permanece fechado. `PUBLISHING_ENABLED` e `SCHEDULER_ENABLED` continuam desligados e não fazem parte deste caminho.
