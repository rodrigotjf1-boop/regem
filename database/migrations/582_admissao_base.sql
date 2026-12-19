-- 582 — A BASE DA ADMISSÃO QUE DESCE À LOJA (frente 2, fase 3 do `docs/plano-contratacao-intermitente.md`; protótipo
-- `mockups/regem-contratacao-intermitente.html`, aba "Admissão", aprovado pelo dono em 18/12/2026 com as recomendadas).
--
-- 1. O vínculo "intermitente" (CLT, art. 452-A) no tipo `tipo_vinculo` do cadastro (`colaborador.vinculo`). O "Contratar"
--    da ficha do candidato passa a gravá-lo (hoje grava "horista"); o cadastro novo deixa de oferecer "diarista" (a
--    contabilidade da loja: a empresa não pode contratar diarista), mas quem já está como diarista fica como está — o valor
--    continua no tipo. Quem já é CLT não vira intermitente (CI-2): a recusa é do servidor.
--    ⚠️ A loja: o `colaborador` sincroniza nos DOIS sentidos e a loja sem esta migration recusa a linha com o valor novo.
--    Por isso o servidor só grava "intermitente" com todos os servidores de loja da empresa na versão que traz esta
--    migration (a 1.30.22) — `servidoresAtrasados` —, e o módulo "contratacao" nasce desligado.
--    Postgres: o valor novo do tipo só pode ser USADO depois do commit desta migration — nada abaixo o usa.
--
-- 2. Os sinais da admissão que a Escala confere, em `colaborador_regra_trabalho` (mig 577: só a nuvem escreve, DESCE à loja):
--    menor_18          — a pessoa tem menos de 18 anos (pela data de nascimento que chega no link seguro, que fica só na
--                        nuvem). A nuvem recalcula todo dia: quem faz 18 perde a marca sozinho. Com ela, a Escala BLOQUEIA o
--                        turno que tem qualquer parte entre 22h e 5h (CF, art. 7º, XXXIII; CLT, art. 404; CI-17), e quem
--                        vê a Escala vê a marca "Menor de 18" — inclusive a supervisão —, nunca a data.
--    admissao_pendente — a admissão da pessoa ainda não terminou (falta o contrato assinado, o ASO "apto" ou o recibo do
--                        eSocial — a lista da aba Admissão): a Escala BLOQUEIA a alocação dela. Sai quando a admissão fica
--                        pronta ou é encerrada. Sem admissão pelo Regem (o cadastro de antes) = falso, nada muda.
--    Coluna nova numa tabela que desce: a loja que ainda não tem a coluna a ignora (o sincronismo filtra pelas colunas
--    locais) até se atualizar. Sem CHECK (uma regra diferente entre os lados envenenaria a linha no sync).
--
-- 3. A permissão nova `admissoes` (Pessoas › Contratação › Admissões: o dossiê da admissão — CPF, documentos, exame, chave
--    Pix) nos perfis que já existem, como a 390: presidente e gerente ligados; supervisão e execução desligados (o
--    presidente libera no perfil, se quiser). O pacote salvo em `perfil_acesso.permissoes` vale COMO ESTÁ (ausente =
--    negado): sem esta migration a gerência não veria Admissões. Perfil que já tiver a chave não é tocado.
--
-- NÃO é só da nuvem: o tipo do vínculo, a regra de trabalho e os perfis existem na loja. ⚠️ Aplicar na NUVEM ANTES do merge.
-- Idempotente (`if not exists`, `?`); nada que apague objeto (LIC-171).
set local lock_timeout = '5s';

-- 1. O vínculo intermitente.
alter type tipo_vinculo add value if not exists 'intermitente';

-- 2. Os sinais da admissão que descem à loja.
alter table colaborador_regra_trabalho add column if not exists menor_18 boolean not null default false;
alter table colaborador_regra_trabalho add column if not exists admissao_pendente boolean not null default false;

comment on column colaborador_regra_trabalho.menor_18 is
  'Menos de 18 anos (mig 582), pela data de nascimento do link da admissão (só na nuvem); a nuvem recalcula todo dia. A Escala bloqueia o turno entre 22h e 5h (CLT, art. 404)';
comment on column colaborador_regra_trabalho.admissao_pendente is
  'A admissão pelo Regem ainda não terminou (mig 582): falta o contrato assinado, o ASO apto ou o recibo do eSocial. A Escala bloqueia a alocação';

-- 3. A permissão `admissoes` nos perfis salvos.
update perfil_acesso
   set permissoes = jsonb_set(
         coalesce(permissoes, '{}'::jsonb),
         '{admissoes}',
         to_jsonb(nivel in ('presidente', 'gerente')),
         true
       ),
       updated_at = now()
 where not (coalesce(permissoes, '{}'::jsonb) ? 'admissoes');

-- ===== Conferência (no mesmo Run): as quatro linhas têm de vir com `ok = true` =====
select 'valor intermitente no tipo tipo_vinculo' as objeto,
       exists (select 1 from pg_enum e join pg_type t on t.oid = e.enumtypid
                 join pg_namespace n on n.oid = t.typnamespace
                where t.typname = 'tipo_vinculo' and e.enumlabel = 'intermitente'
                  and n.nspname = current_schema()) as ok
union all
select 'colaborador_regra_trabalho.menor_18',
       exists (select 1 from information_schema.columns
                where table_schema = current_schema() and table_name = 'colaborador_regra_trabalho'
                  and column_name = 'menor_18' and is_nullable = 'NO')
union all
select 'colaborador_regra_trabalho.admissao_pendente',
       exists (select 1 from information_schema.columns
                where table_schema = current_schema() and table_name = 'colaborador_regra_trabalho'
                  and column_name = 'admissao_pendente' and is_nullable = 'NO')
union all
select 'nenhum perfil sem a chave admissoes',
       (select count(*) = 0 from perfil_acesso where not (coalesce(permissoes, '{}'::jsonb) ? 'admissoes'));
