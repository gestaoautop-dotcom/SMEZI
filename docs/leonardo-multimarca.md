# Leonardo multimarca: CWS + ZAC Assessoria

O Leonardo passa a guardar as contas sociais **por marca**. A CWS continua exatamente como está; a ZAC ganha as próprias conexões de Instagram, Página do Facebook e LinkedIn (página de empresa), usando o **mesmo aplicativo Meta** e o **mesmo aplicativo LinkedIn** já criados.

## Como funciona

| Marca | Chave gravada em `connections.provider` | Exemplo |
|---|---|---|
| CWS (padrão) | nome da rede, como hoje | `instagram`, `facebook`, `linkedin` |
| Outras marcas | `rede@marca` | `instagram@zac`, `facebook@zac`, `linkedin@zac` |

- **Sem migração de banco.** Nenhuma linha existente muda; as conexões e a fila da CWS seguem iguais.
- Os jobs da fila gravam a mesma chave. O agendador separa a rede da marca na hora de enviar.
- A marca viaja dentro do `state` assinado do OAuth, então **as URLs de callback não mudam** e não é preciso cadastrar novos redirect URIs.
- Se uma versão de post tiver o campo `brand`, ela só pode ir para a fila dessa marca.
- A interface (Configurações → Minhas redes) mostra o seletor **Marca ativa**. Conexões e novos agendamentos usam a marca escolhida.

## Configuração (Cloudflare Pages → Settings → Variables)

Nada disto é segredo. Tokens continuam criptografados com `TOKEN_ENCRYPTION_KEY`.

```
LEONARDO_BRANDS={"zac":{"label":"ZAC Assessoria","instagramUsername":"USUARIO_INSTAGRAM_DA_ZAC","facebookPageId":"ID_DA_PAGINA_ZAC","linkedinOrganizationId":"ID_DA_PAGINA_LINKEDIN_ZAC"}}
LINKEDIN_ORGANIZATION_POSTING=false
```

- `instagramUsername`: usuário da conta profissional da ZAC, sem @. Obrigatório para conectar o Instagram da ZAC.
- `facebookPageId`: ID numérico da Página da ZAC (Meta Business Suite → Configurações da Página). Se faltar, usa `facebookPageName`.
- `linkedinOrganizationId`: número da página de empresa (aparece na URL do painel de admin: `linkedin.com/company/NUMERO/admin`).
- `LINKEDIN_ORGANIZATION_POSTING`: deixe `false` até o LinkedIn aprovar o produto **Community Management API** no aplicativo. Com `false`, o Leonardo recusa conectar a página de empresa.

## Passos fora do código (feitos pela proprietária)

1. **Meta**: no Business Manager, garanta que a conta usada no login tem acesso ao Instagram e à Página da ZAC. Ao clicar em *Conectar conta* com a marca ZAC ativa, marque os ativos da ZAC na tela da Meta. O Leonardo só grava a conta cujo usuário for igual a `instagramUsername`; se a Meta liberar só a CWS, a conexão da ZAC é recusada.
2. Depois do Instagram, conecte a **Página do Facebook** da ZAC (mesmo botão, canal Facebook). A Meta precisa confirmar que a Página está vinculada ao Instagram da ZAC.
3. **LinkedIn**: no Developer Portal, peça o produto *Community Management API* para o aplicativo existente. A pessoa que autoriza precisa ser **ADMINISTRATOR** da página da ZAC. Após a aprovação, mude `LINKEDIN_ORGANIZATION_POSTING=true` e conecte o LinkedIn com a marca ZAC ativa.
4. A publicação continua protegida pelas chaves já existentes: `PUBLISHING_ENABLED`, `SCHEDULER_ENABLED`, aprovação da versão exata e Worker de agendamento ativo.

## Limites desta versão

- Outras marcas conectam apenas Instagram, Página do Facebook e LinkedIn (X e Threads seguem só na CWS).
- Leitura social, caixa de entrada e automações de conversa continuam apenas na CWS.
- LinkedIn de empresa publica texto; métricas da página ainda não estão integradas.
- O painel de aprovação da Nathalia (artefato no Claude) ainda não envia os aprovados ao Leonardo. Fica para a próxima fase.
