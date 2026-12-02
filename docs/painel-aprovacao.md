# Painel de aprovação por marca (painel.zacseguros.com.br)

Página leve, feita para o celular, em que quem revisa (Nathalia) aprova ou pede ajuste nos posts
de uma marca, e a dona (Caroline) dá o OK final que libera o post para as redes pelo Leonardo.

## Fluxo

1. Caroline cria o post no Calendário do Leonardo com a marca ativa **ZAC** (lote com data, arte e legenda).
2. Nathalia abre `https://painel.zacseguros.com.br`, entra e registra **Aprovado** ou **Ajuste** (com observação).
   Cada decisão guarda nome, data e horário e nunca é apagada.
3. Se Caroline mudar o texto, a aprovação anterior deixa de valer e o post volta para "Aguardando".
4. Com o post aprovado na versão atual, Caroline toca **OK, liberar para as redes**:
   - aprova a versão no Leonardo (mesma garantia por digest de sempre);
   - com `PUBLISHING_ENABLED=true`, agenda no horário do lote. Sem isso, fica liberado e esperando.

## Login (Cloudflare Access)

O domínio inteiro fica atrás do Cloudflare Access. Não existe senha no painel:

- **Código por e-mail** (One-time PIN): funciona com qualquer e-mail, inclusive o da Locaweb.
- **Google**: para quem tem conta Google. A verificação em duas etapas é a da conta Google.
- **Recuperação**: não há senha a recuperar; um código novo chega no e-mail a cada login.

O Worker confere de novo o token do Access (assinatura RS256, emissor, AUD e validade) e só aceita
e-mails listados em `PAINEL_USERS`.

## Configuração no Cloudflare

Variáveis (Pages → smezi-content-engine → Settings → Variables), nenhuma é segredo:

| Variável | Exemplo |
|---|---|
| `PAINEL_ORIGIN` | `https://painel.zacseguros.com.br` |
| `PAINEL_BRAND` | `zac` |
| `ACCESS_TEAM_DOMAIN` | `https://<equipe>.cloudflareaccess.com` |
| `ACCESS_AUD` | AUD da aplicação do Access |
| `PAINEL_USERS` | `{"comercialcaxias@zacseguros.com.br":{"name":"Nathalia","role":"reviewer"},"<email da Caroline>":{"name":"Caroline","role":"owner"}}` |

Passos:

1. Aplicar `migrations/0006_painel_aprovacao.sql` no D1 do Leonardo (aditiva).
2. Pages → Custom domains → adicionar `painel.zacseguros.com.br` (a zona já está na mesma conta).
3. Zero Trust → Access → Applications → Self-hosted em `painel.zacseguros.com.br`, política
   "Allow" só para os e-mails de `PAINEL_USERS`; métodos de login: One-time PIN e Google.
4. Copiar o AUD da aplicação para `ACCESS_AUD` e o domínio da equipe para `ACCESS_TEAM_DOMAIN`.

Neste domínio só respondem a página do painel, as fotos públicas (`/m/…`) e `/api/painel/*`.
O restante do Leonardo continua só no domínio principal, com o login do GitHub.

## Importar posts (só a dona)

No painel, **Importar posts** → selecionar `manifest.json` + as artes. Cada post do manifest tem
`title`, `caption`, `plannedAt` (vazio = data a confirmar), `format`, `teamNote` e `images` (nomes dos arquivos).
PNG é convertido para JPEG no navegador. Títulos já existentes são ignorados.

## Limites desta versão

- Carrossel: o painel mostra todas as artes, mas a publicação automática no Instagram ainda envia só a capa.
- A dona cria e edita os posts no Calendário do Leonardo; o painel não edita texto.
