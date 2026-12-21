-- @cloud-only
-- 605 — Vencimentos, a fase V3: as regras por cidade (protótipo `mockups/regem-vencimentos.html`, versão 1 aprovada pelo
-- dono em 21/12/2026 com as recomendadas, VD-1 a VD-9). Só NUVEM (VD-8).
--
-- `vencimento_regra` é da DISTRIBUIÇÃO: não tem empresa nem loja. Cada linha diz, para um tipo de papel, onde a regra vale
-- (Brasil, um estado ou uma cidade pelo código do IBGE), o prazo, a folga que a DMS sugere, a norma com o endereço oficial
-- e o dia em que alguém da DMS leu a norma. A loja recebe o resultado, nunca esta tabela.
--   - Uma regra por papel e por lugar (`uq_vencimento_regra_lugar`).
--   - `conferida_em` nulo = "A confirmar": a regra nunca entra em conta nenhuma. Conferida vale por 180 dias, fica mais 30
--     em "Conferir de novo" e depois sai da conta (a regra é do servidor, `vencimento-regras.ts`).
--   - `versao` sobe a cada mudança: a tela manda a que leu, e o servidor recusa com 409 se outra pessoa mudou no meio.
--   - O histórico das mudanças é a auditoria do console (`distribuicao_auditoria`), gravada na mesma transação.
--
-- A carga do fim: "conferida em" é o dia em que a norma foi lida na fonte oficial. O que não foi lido entra sem data
-- ("A confirmar"). `on conflict do nothing`: reaplicar não troca o que a DMS já mudou.
--
-- Idempotente; nada que apague objeto (LIC-171). RLS ligada e SEM política (o acesso é só pela API).

set local lock_timeout = '5s';

create table if not exists vencimento_regra (
  id uuid primary key default gen_random_uuid(),
  tipo text not null,
  abrangencia text not null,
  uf text,
  codigo_municipio integer,
  municipio text,
  prazo_tipo text not null,
  prazo_meses integer,
  prazo_dia integer,
  prazo_mes integer,
  prazo_texto text,
  -- Quantos dias antes a DMS sugere começar a resolver (nulo = vale a folga do tipo).
  folga_dias integer,
  norma text not null,
  norma_url text,
  observacao text,
  conferida_em date,
  conferida_por uuid,
  conferida_por_nome text,
  ativa boolean not null default true,
  versao integer not null default 1,
  criado_por_nome text,
  criado_em timestamptz not null default clock_timestamp(),
  atualizado_por_nome text,
  atualizado_em timestamptz not null default clock_timestamp(),
  constraint ck_vencimento_regra_tipo check (tipo ~ '^[a-z_]{2,40}$'),
  constraint ck_vencimento_regra_lugar check (coalesce(
    (abrangencia = 'brasil' and uf is null and codigo_municipio is null and municipio is null)
    or (abrangencia = 'estado' and uf is not null and codigo_municipio is null and municipio is null)
    or (abrangencia = 'cidade' and uf is not null and codigo_municipio is not null and length(btrim(municipio)) between 2 and 80),
    false)),
  constraint ck_vencimento_regra_uf check (uf is null or uf in (
    'AC', 'AL', 'AM', 'AP', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MG', 'MS', 'MT', 'PA', 'PB', 'PE', 'PI', 'PR', 'RJ', 'RN',
    'RO', 'RR', 'RS', 'SC', 'SE', 'SP', 'TO')),
  constraint ck_vencimento_regra_municipio check (codigo_municipio is null or codigo_municipio between 1100000 and 5399999),
  constraint ck_vencimento_regra_prazo check (coalesce(
    (prazo_tipo = 'meses' and prazo_meses between 1 and 120 and prazo_dia is null and prazo_mes is null and prazo_texto is null)
    or (prazo_tipo = 'dia_fixo' and prazo_dia between 1 and 31 and prazo_mes between 1 and 12 and prazo_meses is null and prazo_texto is null)
    or (prazo_tipo = 'ultimo_dia_util' and prazo_mes between 1 and 12 and prazo_dia is null and prazo_meses is null and prazo_texto is null)
    or (prazo_tipo = 'sem_validade' and prazo_meses is null and prazo_dia is null and prazo_mes is null and prazo_texto is null)
    or (prazo_tipo = 'texto' and length(btrim(prazo_texto)) between 3 and 160 and prazo_meses is null and prazo_dia is null and prazo_mes is null),
    false)),
  constraint ck_vencimento_regra_folga check (folga_dias is null or folga_dias between 0 and 365),
  constraint ck_vencimento_regra_norma check (length(btrim(norma)) between 3 and 300),
  constraint ck_vencimento_regra_url check (norma_url is null or (norma_url ~ '^https://[^[:space:]]+$' and length(norma_url) <= 500)),
  constraint ck_vencimento_regra_observacao check (observacao is null or length(observacao) <= 1000)
);

create unique index if not exists uq_vencimento_regra_lugar
  on vencimento_regra (tipo, abrangencia, coalesce(uf, ''), coalesce(codigo_municipio, 0));

alter table vencimento_regra enable row level security;

-- ── A carga ────────────────────────────────────────────────────────────────────────────────────────────────────────
insert into vencimento_regra
  (tipo, abrangencia, uf, codigo_municipio, municipio, prazo_tipo, prazo_meses, prazo_dia, prazo_mes, prazo_texto, folga_dias,
   norma, norma_url, observacao, conferida_em, conferida_por_nome, criado_por_nome)
values
  -- Lidas na fonte oficial em 21/12/2026.
  ('licenca_sanitaria', 'cidade', 'RJ', 3304557, 'Rio de Janeiro', 'ultimo_dia_util', null, null, 4, null, 60,
   'Decreto Rio 57.501/2026, art. 9º, § 1º',
   'https://vigilanciasanitaria.prefeitura.rio/licenciamento-sanitario/',
   'A licença vale até 30 de abril, e a revalidação é pedida até o último dia útil do mesmo mês. A licença inicial concedida entre 1º de janeiro e 30 de abril já vale até 30 de abril do ano seguinte (art. 14, parágrafo único).',
   date '2026-12-21', 'Distribuição', 'Distribuição'),
  ('taxa_prefeitura', 'cidade', 'RJ', 3304557, 'Rio de Janeiro', 'ultimo_dia_util', null, null, 4, null, 15,
   'Decreto Rio 57.501/2026, art. 4º (Taxa de Licenciamento Sanitário)',
   'https://vigilanciasanitaria.prefeitura.rio/licenciamento-sanitario/',
   'É a taxa da Vigilância Sanitária: a revalidação anual só sai com ela paga. As outras taxas da prefeitura não entram nesta regra.',
   date '2026-12-21', 'Distribuição', 'Distribuição'),
  ('avcb', 'estado', 'RJ', null, null, 'meses', 60, null, null, null, 90,
   'CBMERJ, Regularização: validade do Certificado de Aprovação',
   'https://www.cbmerj.rj.gov.br/para-o-cidadao/regularizacao/',
   'Vale para o certificado emitido a partir de 05/03/2018. Local com reunião de público precisa também do Certificado de Vistoria Anual, que vale 1 ano. Mudança na planta, no tipo de ocupação ou no responsável pede um processo novo.',
   date '2026-12-21', 'Distribuição', 'Distribuição'),
  ('caixa_dagua', 'brasil', null, null, null, 'meses', 6, null, null, null, 15,
   'Anvisa, RDC 216/2004, item 4.4.4',
   'https://bvsms.saude.gov.br/bvs/saudelegis/anvisa/2004/res0216_15_09_2004.html',
   'É o intervalo máximo. Guarde o registro da limpeza.',
   date '2026-12-21', 'Distribuição', 'Distribuição'),
  ('extintores', 'brasil', null, null, null, 'meses', 12, null, null, null, 30,
   'Ipem-PR (Inmetro), Extintores de incêndio: manutenção de 2º nível',
   'https://www.ipem.pr.gov.br/Pagina/Extintores-de-Incendio',
   'O extintor de CO2 passa por inspeção a cada 6 meses. O ensaio hidrostático é a cada 5 anos. O serviço é de empresa registrada no Inmetro.',
   date '2026-12-21', 'Distribuição', 'Distribuição'),
  ('pragas', 'brasil', null, null, null, 'texto', null, null, null, 'Sempre em dia: a norma não dá um prazo em meses', null,
   'Anvisa, RDC 216/2004, item 4.3',
   'https://bvsms.saude.gov.br/bvs/saudelegis/anvisa/2004/res0216_15_09_2004.html',
   'O controle é contínuo, e o químico é de empresa especializada. Vale a data do certificado da empresa.',
   date '2026-12-21', 'Distribuição', 'Distribuição'),
  -- A confirmar: a norma ainda não foi lida por inteiro. Não entram em conta nenhuma.
  ('alvara', 'cidade', 'RJ', 3304557, 'Rio de Janeiro', 'sem_validade', null, null, null, null, null,
   'Decreto Rio 41.827/2016',
   'https://www.rio.rj.gov.br/dlstatic/10112/9444189/4248316/DEC4182716.pdf',
   'Falta confirmar se o decreto continua valendo por inteiro. O alvará de autorização transitória tem prazo.',
   null, null, 'Distribuição'),
  ('coifa', 'brasil', null, null, null, 'meses', 6, null, null, null, 30,
   'Referência do CBMERJ; a norma técnica é paga', null,
   'Falta a norma técnica que fixa o intervalo.',
   null, null, 'Distribuição'),
  ('pmoc', 'brasil', null, null, null, 'texto', null, null, null, 'Manutenção periódica com registro; o intervalo está a confirmar', null,
   'Anvisa, RE 9/2003 (orientação técnica em anexo)',
   'https://bvsms.saude.gov.br/bvs/saudelegis/anvisa/2003/rdc0009_16_01_2003.html',
   'A página oficial só aprova a orientação técnica; falta ler o anexo com os intervalos.',
   null, null, 'Distribuição'),
  ('avcb', 'estado', 'SP', null, null, 'meses', 36, null, null, null, 90,
   'Corpo de Bombeiros de São Paulo, Instrução Técnica 01/2025', null,
   'Prazo para restaurante. Falta o endereço oficial da instrução.',
   null, null, 'Distribuição'),
  ('licenca_sanitaria', 'cidade', 'SP', 3550308, 'São Paulo', 'sem_validade', null, null, null, null, null,
   'Portaria SMS 266/2025, revisão 11',
   'https://prefeitura.sp.gov.br/documents/d/saude/portaria-266_25_completa_rev-11_-22062026-1-pdf',
   null, null, null, 'Distribuição'),
  ('licenca_sanitaria', 'estado', 'SP', null, null, 'meses', 12, null, null, null, 60,
   'Portaria CVS 1/2024',
   'https://www.doe.sp.gov.br/executivo/secretaria-da-saude/portaria-cvs-n-1-de-5-de-janeiro-de-2024-20261014113712132142201941',
   null, null, null, 'Distribuição'),
  ('taxa_prefeitura', 'cidade', 'SP', 3550308, 'São Paulo', 'dia_fixo', null, 10, 7, null, 15,
   'Prefeitura de São Paulo, Agenda Tributária 2026',
   'https://prefeitura.sp.gov.br/web/fazenda/w/servicos/25489',
   'Sem boleto pelo correio.',
   null, null, 'Distribuição')
on conflict do nothing;
