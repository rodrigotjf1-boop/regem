-- 578 — A TRAVA POR CONTA DAS SENHAS (AG0 do plano de agentes da DMS, A21 e A22). O limite por endereço de quem chama não
-- segura quem troca de endereço; agora cada conta conta as próprias senhas erradas e trava por um prazo, que passa sozinho.
-- As réguas são as do RegemCast, para a DMS ter uma só (`backend/src/common/trava-da-senha.ts`):
--
--   entrada      — a senha que ABRE a conta: o login (nuvem e servidor da loja) e a conta que instala ou move o servidor da
--                  loja. 10 erradas seguidas travam 15 minutos; o acerto zera.
--   console      — o console da distribuição: senha e código do app autenticador no mesmo contador. 5 erradas travam 15
--                  minutos; a entrada completa zera.
--   confirmacao  — a senha conferida DENTRO de uma sessão: a troca da própria senha e a senha do gestor (cancelar, reabrir,
--                  despachar sem estações, sangria…), contada em quem está pedindo. 5 erradas em 15 minutos travam 15 minutos.
--
-- senha_tentativa — uma linha por porta e conta:
--   porta           — entrada | console | confirmacao
--   chave           — quem conta: o id da pessoa (colaborador ou usuário da distribuição) ou do aparelho que pede
--   erros           — as senhas erradas seguidas (a tentativa é reservada AQUI antes de conferir a senha, na mesma instrução
--                     que confere o teto — V98)
--   ultimo_erro_em  — a última reservada (a régua com janela recomeça a conta depois dela)
--   travada_ate     — até quando a porta recusa sem conferir a senha
--
-- NAS DUAS PONTAS (não é só nuvem): a nuvem e o servidor da loja conferem senhas — cada lado conta as que recebeu. Sem
-- `tenant_id` de propósito, como a `sessao_encerrada` (mig 457): é estado de segurança desta máquina, lido só pela chave, nunca
-- dado de negócio de uma empresa — e assim fica fora do sincronismo (o daemon só olha as tabelas com `tenant_id`), sem `.exe`
-- novo. Apagar a tabela numa reinstalação só desfaz travas que passariam sozinhas em 15 minutos.
--
-- Idempotente; nada que apague objeto (LIC-171). RLS ligada e sem política (o app é o dono da tabela).
set local lock_timeout = '5s';

create table if not exists senha_tentativa (
  porta           text not null,
  chave           text not null,
  erros           integer not null default 0,
  ultimo_erro_em  timestamptz,
  travada_ate     timestamptz,
  primary key (porta, chave)
);

do $$ begin
  alter table senha_tentativa add constraint ck_senha_tentativa_porta check (porta in ('entrada', 'console', 'confirmacao'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table senha_tentativa add constraint ck_senha_tentativa_erros check (erros >= 0);
exception when duplicate_object then null; end $$;

alter table senha_tentativa enable row level security;

comment on table senha_tentativa is
  'Trava por conta das senhas (mig 578, AG0 A21/A22) — cada lado conta as suas, não sincroniza';

-- Conferência (no mesmo Run): a tabela com RLS, as cinco colunas, a chave, as duas regras e nenhum tenant_id.
do $$
begin
  if to_regclass('senha_tentativa') is null then raise exception 'mig 578: falta a tabela senha_tentativa'; end if;
  if not (select relrowsecurity from pg_class where oid = to_regclass('senha_tentativa')) then
    raise exception 'mig 578: a RLS da senha_tentativa não está ligada';
  end if;
  if (select count(*) from information_schema.columns
       where table_schema = current_schema() and table_name = 'senha_tentativa'
         and column_name in ('porta', 'chave', 'erros', 'ultimo_erro_em', 'travada_ate')) <> 5 then
    raise exception 'mig 578: faltam colunas da senha_tentativa';
  end if;
  if exists (select 1 from information_schema.columns
              where table_schema = current_schema() and table_name = 'senha_tentativa' and column_name = 'tenant_id') then
    raise exception 'mig 578: a senha_tentativa não pode ter tenant_id (ficaria sem classificação no sincronismo)';
  end if;
  if not exists (select 1 from pg_constraint where conrelid = to_regclass('senha_tentativa') and contype = 'p') then
    raise exception 'mig 578: falta a chave da senha_tentativa';
  end if;
  if (select count(*) from pg_constraint
       where conrelid = to_regclass('senha_tentativa')
         and conname in ('ck_senha_tentativa_porta', 'ck_senha_tentativa_erros')) <> 2 then
    raise exception 'mig 578: faltam as regras da senha_tentativa';
  end if;
end $$;

select 'senha_tentativa' as tabela, 'ok' as estado;
