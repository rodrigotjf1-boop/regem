-- @cloud-only
-- 612 — AS NOTAS DE COMPRA PELA SEFAZ (fase N1, só o servidor; protótipo `mockups/regem-notas-de-compra-sefaz.html`, NS-1 a NS-13
-- na opção A — a primeira peça da AG8 do plano do ecossistema de agentes, D-AG-47). O Regem busca no Ambiente Nacional, com o
-- certificado A1 que a empresa já usa no cupom fiscal, as NF-e emitidas contra o CNPJ de cada loja (NFeDistribuicaoDFe, NT
-- 2014.002 v1.40), guarda cada nota e responde à SEFAZ (Manifestação do Destinatário, NT 2020.001): a Ciência sozinha só com a
-- autorização gravada do presidente; as outras três respostas só com o PIN de aprovação dele, na hora. A 611 é do caixa (outra
-- frente).
--
-- nota_compra_fila — a fila de cada loja ligada: o CNPJ dela (o do cadastro fiscal da loja, senão o da empresa), o ambiente e a
-- posição na SEFAZ (`ult_nsu`, 15 dígitos). Uma busca de cada vez por fila (`em_busca_marca` + `em_busca_ate`, a vez que vence
-- sozinha — V151); a espera de 1 hora depois de "nada novo" e do bloqueio (`proxima_busca_em`, `bloqueada_ate`). A posição anda
-- na MESMA transação que grava as notas da página. `consultas_chave`: os instantes das buscas pela chave na última hora — o teto
-- de 20 por hora da SEFAZ é reservado na mesma instrução que o confere (V98). Um CNPJ só pode estar ligado em UMA fila (dois
-- programas na mesma sequência se bloqueiam — NS-6).
--
-- nota_compra — cada nota, pela CHAVE (nunca pelo NSU): o resumo (`resNFe`) até a Ciência trazer a nota inteira (`procNFe`),
-- conferida (assinatura e autorização) antes de usar — a que não confere fica em `xml_recusado`, com o motivo. As duas datas
-- (NS-7): o prazo da resposta (90 dias da emissão) e o último dia seguro (5 dias antes). `somos_destinatario`: só a destinatária
-- responde. `pin_erros`/`pin_erros_em`: o teto de PIN errado desta nota em 24 horas (V98). A Ciência automática que a SEFAZ
-- recusou não tenta de novo (`ciencia_recusada_em`, V84). `itens` (jsonb): os itens da nota inteira e conferida, lidos do XML UMA
-- vez, na MESMA instrução que grava a nota (`itensDaNota`); nulo = só o resumo, ou a nota que não passou na conferência. A lista e
-- o casamento leem a coluna, nunca o XML (ler o XML de cada nota aberta a cada abertura da lista prendia a API: 300 notas de 20
-- itens = 4,2 s de leitura síncrona). A nota inteira que ainda não a tem é lida uma vez e grava (fase N2). `cobrado` (jsonb): o
-- que a nota CONFIRMADA no Regem cobrou de cada linha do pedido, como o casamento a via quando a pessoa confirmou — a lista
-- `[{ "linha": <compra_item.id>, "q": <quantidade na unidade do estoque> }]`, gravada junto com `resposta = 'confirmacao'`. A nota
-- confirmada segura a QUANTIDADE que cobrou (não o pedido inteiro: a entrega em duas notas continua casando), e a segunda nota
-- com a mesma compra não casa "pronta". Nulo = não se sabe: a nota sem confirmação e a confirmada FORA do Regem (pelo contador,
-- por outro programa) — essa não segura nada, como antes.
--
-- nota_compra_resposta — cada resposta mandada à SEFAZ (a Ciência e as três com PIN): enviando → registrada | rejeitada |
-- incerta (a SEFAZ não respondeu: reenviada igual — a repetição volta 573, "duplicidade", e vale como registrada) | nao_enviada.
-- Uma em andamento por nota (índice único parcial). O evento assinado fica guardado para o reenvio. `cobrado` (jsonb, só na
-- confirmação): o casamento do momento em que a pessoa confirmou, guardado com a resposta — a nota só o recebe quando a SEFAZ
-- registra (a rejeitada não segura nada), também no reenvio da incerta pela rotina.
--
-- nota_compra_evento — os eventos da nota que chegam pela fila (o cancelamento pelo emitente, a resposta registrada por outro
-- programa), pela chave: chegam também antes da nota.
--
-- nota_compra_ciencia — a autorização da Ciência automática, uma por empresa: quem autorizou com o PIN e quando; quem desligou.
--
-- fiscal_certificado_uso — cada uso do certificado da empresa (quem, para quê, quando, o resultado). Nunca guarda o certificado.
--
-- ⚠️ SÓ NUVEM (NS-12): o servidor da loja pula o arquivo inteiro (as seis tabelas ficam em SO_NUVEM no sync-daemon). Idempotente;
-- nada que apague objeto (LIC-171). RLS ligada e SEM política: só a API lê. Cada `alter` logo depois do `create` da tabela, antes
-- dos índices (a trava mais forte primeiro — ERR-539).
set local lock_timeout = '5s';

create table if not exists nota_compra_fila (
  id                uuid primary key default gen_random_uuid(),
  tenant_id         uuid not null references empresa(id) on delete cascade,
  unidade_id        uuid not null references unidade(id) on delete cascade,
  cnpj              text not null,
  codigo_uf         text,
  ambiente          text not null default '1',
  ligada            boolean not null default false,
  ligada_por        uuid,
  ligada_por_nome   text,
  ligada_em         timestamptz,
  desligada_por     uuid,
  desligada_em      timestamptz,
  ult_nsu           text not null default '000000000000000',
  max_nsu           text,
  proxima_busca_em  timestamptz not null default clock_timestamp(),
  bloqueada_ate     timestamptz,
  em_busca_marca    uuid,
  em_busca_ate      timestamptz,
  ultima_busca_em   timestamptz,
  ultimo_desfecho   text,
  ultimo_cstat      text,
  ultimo_motivo     text,
  falhas_seguidas   integer not null default 0,
  consultas_chave   timestamptz[] not null default '{}',
  criado_em         timestamptz not null default clock_timestamp(),
  updated_at        timestamptz not null default clock_timestamp()
);
alter table nota_compra_fila enable row level security;

-- Uma fila por loja.
create unique index if not exists uq_nota_compra_fila_loja on nota_compra_fila (tenant_id, unidade_id);
-- Um CNPJ ligado em UMA fila só, em todo o Regem (a SEFAZ tem uma sequência por CNPJ).
create unique index if not exists uq_nota_compra_fila_cnpj_ligado on nota_compra_fila (cnpj, ambiente) where ligada;
-- A rotina: as filas ligadas pela hora da próxima busca.
create index if not exists ix_nota_compra_fila_devida on nota_compra_fila (proxima_busca_em) where ligada;

create table if not exists nota_compra (
  id                   uuid primary key default gen_random_uuid(),
  tenant_id            uuid not null references empresa(id) on delete cascade,
  unidade_id           uuid not null references unidade(id) on delete cascade,
  ambiente             text not null default '1',
  chave                text not null,
  cnpj_destinatario    text not null,
  somos_destinatario   boolean not null default true,
  emitente_documento   text,
  emitente_nome        text,
  emitente_ie          text,
  tipo_nf              text,
  valor                numeric(15, 2),
  emitida_em           timestamptz,
  autorizada_em        timestamptz,
  protocolo            text,
  dig_val              text,
  situacao_sefaz       text,
  cancelada_em         timestamptz,
  forma                text not null default 'resumo',
  xml_resumo           text,
  xml_completo         text,
  itens                jsonb,
  xml_recusado         text,
  conferencia          text,
  conferencia_motivo   text,
  nsu                  text,
  prazo_resposta_em    date,
  ultimo_dia_seguro    date,
  ciencia_em           timestamptz,
  ciencia_recusada_em  timestamptz,
  ciencia_motivo       text,
  resposta             text,
  respondida_em        timestamptz,
  respondida_por       uuid,
  respondida_por_nome  text,
  cobrado              jsonb,
  -- O que a loja disse da nota (fase N3): {resposta: chegou | faltou | conheco, por, porNome, nivel, em}. Mora aqui, e não só no
  -- aviso do Mister, que é apagado 90 dias depois de fechado. Nada disso vai à SEFAZ.
  anotacao             jsonb,
  pin_erros            integer not null default 0,
  pin_erros_em         timestamptz,
  criado_em            timestamptz not null default clock_timestamp(),
  updated_at           timestamptz not null default clock_timestamp()
);
alter table nota_compra enable row level security;
-- O banco que já rodou a versão anterior desta migration (o de teste) ganha as colunas também.
alter table nota_compra add column if not exists itens jsonb;
alter table nota_compra add column if not exists cobrado jsonb;
alter table nota_compra add column if not exists anotacao jsonb;

-- A identidade da nota é a chave (V24): a mesma nota que chega de novo (pela fila, pela chave, em outro NSU) é a mesma linha.
create unique index if not exists uq_nota_compra_chave on nota_compra (tenant_id, chave);
-- A lista da loja, da mais nova para a mais antiga.
create index if not exists ix_nota_compra_loja on nota_compra (tenant_id, unidade_id, emitida_em desc);
-- A Ciência automática: só as que ainda pedem (V84 — o pulo está no where).
create index if not exists ix_nota_compra_ciencia_devida on nota_compra (tenant_id, autorizada_em)
  where forma = 'resumo' and ciencia_em is null and resposta is null and ciencia_recusada_em is null and cancelada_em is null;
-- O casamento: o que as notas confirmadas no Regem já cobraram, desde o pedido mais antigo da leitura. Pelo `updated_at` (o
-- relógio do Regem, que só anda para a frente depois de gravado o `cobrado`), nunca pelo `respondida_em`: ele vem da SEFAZ
-- (`dhRegEvento`) ou do outro programa, e pode ser de antes do pedido.
create index if not exists ix_nota_compra_cobrado on nota_compra (tenant_id, updated_at)
  where resposta = 'confirmacao' and cobrado is not null;

create table if not exists nota_compra_resposta (
  id                 uuid primary key default gen_random_uuid(),
  tenant_id          uuid not null references empresa(id) on delete cascade,
  unidade_id         uuid not null references unidade(id) on delete cascade,
  nota_id            uuid not null references nota_compra(id) on delete cascade,
  tipo               text not null,
  tipo_evento        text not null,
  seq                integer not null default 1,
  justificativa      text,
  origem             text not null,
  pedida_por         uuid,
  pedida_por_nome    text,
  situacao           text not null default 'enviando',
  enviando_ate       timestamptz,
  tentativas         integer not null default 0,
  proxima_tentativa_em timestamptz,
  cstat              text,
  motivo             text,
  protocolo          text,
  registrada_em      timestamptz,
  xml_evento         text,
  xml_comprovante    text,
  cobrado            jsonb,
  criado_em          timestamptz not null default clock_timestamp(),
  updated_at         timestamptz not null default clock_timestamp()
);
alter table nota_compra_resposta enable row level security;
alter table nota_compra_resposta add column if not exists cobrado jsonb;

-- Uma resposta em andamento por nota (V151): a segunda pessoa (ou a rotina) recebe 409.
create unique index if not exists uq_nota_compra_resposta_andamento on nota_compra_resposta (nota_id)
  where situacao in ('enviando', 'incerta');
-- O histórico da nota, em ordem de tempo.
create index if not exists ix_nota_compra_resposta_nota on nota_compra_resposta (nota_id, criado_em);
-- A rotina: as paradas e as incertas devidas.
create index if not exists ix_nota_compra_resposta_pendente on nota_compra_resposta (proxima_tentativa_em)
  where situacao in ('enviando', 'incerta');

create table if not exists nota_compra_evento (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references empresa(id) on delete cascade,
  chave         text not null,
  tipo_evento   text not null,
  seq           integer not null default 1,
  autor_documento text,
  orgao         text,
  quando        timestamptz,
  descricao     text,
  protocolo     text,
  nsu           text,
  criado_em     timestamptz not null default clock_timestamp()
);
alter table nota_compra_evento enable row level security;

create unique index if not exists uq_nota_compra_evento on nota_compra_evento (tenant_id, chave, tipo_evento, seq);

create table if not exists nota_compra_ciencia (
  tenant_id            uuid primary key references empresa(id) on delete cascade,
  ligada               boolean not null default false,
  autorizada_por       uuid,
  autorizada_por_nome  text,
  autorizada_em        timestamptz,
  desligada_por        uuid,
  desligada_por_nome   text,
  desligada_em         timestamptz,
  pin_erros            integer not null default 0,
  pin_erros_em         timestamptz,
  updated_at           timestamptz not null default clock_timestamp()
);
alter table nota_compra_ciencia enable row level security;

create table if not exists fiscal_certificado_uso (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references empresa(id) on delete cascade,
  unidade_id      uuid references unidade(id) on delete set null,
  credencial_id   uuid,
  para            text not null,
  quem            uuid,
  quem_nome       text,
  cnpj            text,
  ambiente        text,
  resultado       text not null,
  cstat           text,
  motivo          text,
  referencia      text,
  em              timestamptz not null default clock_timestamp()
);
alter table fiscal_certificado_uso enable row level security;

create index if not exists ix_fiscal_certificado_uso_empresa on fiscal_certificado_uso (tenant_id, em desc);

-- A regra da separação por empresa nas tabelas novas (mig 615). No banco onde a função ainda não existe, não faz nada.
do $$ begin
  if to_regprocedure('public.barreira_por_empresa(text,text)') is not null then
    perform public.barreira_por_empresa();
  end if;
end $$;
