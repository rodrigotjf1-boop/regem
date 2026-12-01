-- 534_triagem_do_atendimento.sql — A TRIAGEM DA CENTRAL DE ATENDIMENTO (Q2 do docs/plano-atendente-qualidade.md; protótipo
-- `mockups/regem-triagem-atendimento.html` APROVADO pelo dono em 01/12/2026 com todas as recomendadas — Q-2 a Q-4, TR-1 a TR-13).
--
--  • atendimento_chamado — o NÍVEL do caso (1 Imediato · 2 Muito urgente · 3 Urgente · 4 Pouco urgente · 5 Não urgente):
--      nivel          o nível de base, gravado ao abrir (o maior entre a proposta da IA, os sinais e o padrão do tipo) ou à
--                     mão; null = caso de antes (a fila usa o padrão do tipo e a prioridade, como sinal);
--      nivel_ia       o que a IA propôs no chamar_atendente (null = não propôs — TR-9) e nivel_ia_motivo, o porquê dela;
--      sinais         os sinais que o Regem conferiu ao abrir: [{ codigo, nivel, texto }] (o "por que" do caso);
--      nivel_desde    desde quando o relógio do alvo conta (abriu, mudou à mão, voltou para a fila) — a subida pela espera é
--                     CALCULADA NA LEITURA (nada regrava a linha a cada minuto: ela sincroniza nos dois sentidos — V139);
--      nivel_manual   a última mudança à mão: { de, para, motivo, por, porNome, em, sinais } — "depois de descer, só um sinal
--                     novo ou a espera sobem de novo" (TR-5).
--    ⚠️ NÃO é @cloud-only: o chamado existe na nuvem e no servidor da loja e sincroniza nos dois sentidos (sync-config:
--    'ambos'). O sync lê as colunas de cada lado: até a loja receber esta migration (no .zip), as colunas a mais são
--    ignoradas lá — o caso chega, e a fila da loja usa o padrão do tipo.
--  • delivery_config.triagem — os ajustes da triagem (os tempos-alvo, a subida pela espera, o aviso ao gerente e os sinais
--    ajustáveis), SÓ na linha da EMPRESA (a sem loja): os da empresa no topo e os de cada loja em `lojas.<loja>` (a da loja
--    vence); null = os padrões do protótipo. Nunca na linha da loja — a herança do `delivery_config` é por LINHA e criar a
--    linha da loja só para isto tiraria dela os ajustes de entrega da empresa (ERR-450); o leitor ignora a coluna nas linhas
--    de loja (o Delivery as cria copiando a da empresa). Sincroniza com a linha (nuvem ↔ loja): a fila do servidor da loja
--    usa os mesmos tempos.
-- Aditiva e idempotente; vai pelo MCP do Supabase sem instrução destrutiva (V9, ERR-225, LIC-171).
set local lock_timeout = '5s';

alter table atendimento_chamado add column if not exists nivel smallint;
alter table atendimento_chamado add column if not exists nivel_ia smallint;
alter table atendimento_chamado add column if not exists nivel_ia_motivo text;
alter table atendimento_chamado add column if not exists sinais jsonb;
alter table atendimento_chamado add column if not exists nivel_desde timestamptz;
alter table atendimento_chamado add column if not exists nivel_manual jsonb;

do $$
begin
  if not exists (
    select 1
      from pg_constraint c
      join pg_class t on t.oid = c.conrelid
      join pg_namespace n on n.oid = t.relnamespace
     where c.conname = 'ck_atendimento_chamado_nivel'
       and t.relname = 'atendimento_chamado'
       and n.nspname = current_schema()
  ) then
    alter table atendimento_chamado
      add constraint ck_atendimento_chamado_nivel check (
        (nivel is null or nivel between 1 and 5) and (nivel_ia is null or nivel_ia between 1 and 5)
      );
  end if;
end $$;

alter table delivery_config add column if not exists triagem jsonb;

-- Conferência no MESMO Run: as duas linhas têm de vir com `ok = true`.
select 'atendimento_chamado: nivel, nivel_ia, nivel_ia_motivo, sinais, nivel_desde, nivel_manual e ck_atendimento_chamado_nivel' as objeto,
       (select count(*) from information_schema.columns
         where table_schema = current_schema() and table_name = 'atendimento_chamado'
           and column_name in ('nivel', 'nivel_ia', 'nivel_ia_motivo', 'sinais', 'nivel_desde', 'nivel_manual')) = 6
       and exists (select 1 from pg_constraint c
                     join pg_class t on t.oid = c.conrelid
                     join pg_namespace n on n.oid = t.relnamespace
                    where c.conname = 'ck_atendimento_chamado_nivel' and t.relname = 'atendimento_chamado'
                      and n.nspname = current_schema()) as ok
union all
select 'delivery_config: triagem',
       exists (select 1 from information_schema.columns
                where table_schema = current_schema() and table_name = 'delivery_config' and column_name = 'triagem');
