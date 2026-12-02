-- Painel de aprovação por marca (ex.: painel.zacseguros.com.br).
-- Aditiva: só acrescenta colunas com valor padrão e uma tabela nova. Aplicar depois de 0001 a 0005.

-- Marca do lote (CWS continua como padrão), artes extras do carrossel, formato,
-- observação da equipe e "data a confirmar" (o horário guardado é só provisório).
ALTER TABLE post_batches ADD COLUMN brand TEXT NOT NULL DEFAULT 'cws';
ALTER TABLE post_batches ADD COLUMN media_ids TEXT NOT NULL DEFAULT '[]';
ALTER TABLE post_batches ADD COLUMN format TEXT NOT NULL DEFAULT '';
ALTER TABLE post_batches ADD COLUMN team_note TEXT NOT NULL DEFAULT '';
ALTER TABLE post_batches ADD COLUMN date_pending INTEGER NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS post_batches_brand ON post_batches(owner,brand,planned_at);

-- Decisões de quem revisa e o OK final da dona (liberado). Só acrescenta linhas: o histórico nunca é reescrito.
-- versions guarda {rootId: recordId} vigente no momento da decisão; se a dona revisar
-- o texto, a decisão deixa de valer para a versão nova.
CREATE TABLE IF NOT EXISTS batch_reviews (
 id INTEGER PRIMARY KEY AUTOINCREMENT, owner TEXT NOT NULL, batch_id TEXT NOT NULL,
 decision TEXT NOT NULL CHECK (decision IN ('aprovado','ajuste','liberado')), note TEXT NOT NULL DEFAULT '',
 reviewer_email TEXT NOT NULL, reviewer_name TEXT NOT NULL, versions TEXT NOT NULL, at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS batch_reviews_batch ON batch_reviews(owner,batch_id,id);
