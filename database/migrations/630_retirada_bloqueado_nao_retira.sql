-- 630 · Retirada que ninguém busca: o bloqueado não retira, nem pagando antes (decisão do dono, 26/12/2026: "mantenha minha decisão,
-- tem cliente que mesmo pagando não vai retirar, produzimos e depois quer estorno"). Muda a RS-1 da mig 629, em que ele retirava
-- pagando antes no Pix. O ajuste continua em Delivery › Configurações › Atendimento, desligado: a loja que quiser liga.
--
-- Das duas pontas (nuvem e servidor da loja). A loja reaplica TODAS as migrations a cada atualização: o que está gravado só muda na 1ª
-- vez, enquanto o padrão da coluna ainda é o antigo — a loja que ligar o ajuste depois não o perde na atualização seguinte.
-- `cardapio_config` sobe e desce inteira pelo sync: a troca não carimba `updated_at` (`regem.sync`, mig 259), senão a linha do servidor
-- da loja subiria por cima do que foi ajustado na nuvem.
do $$
declare
  padrao text;
begin
  select column_default into padrao
    from information_schema.columns
   where table_schema = current_schema() and table_name = 'cardapio_config' and column_name = 'retirada_bloqueado_paga_antes';
  if padrao = 'true' then
    perform set_config('regem.sync', 'on', true);
    update cardapio_config set retirada_bloqueado_paga_antes = false where retirada_bloqueado_paga_antes;
    perform set_config('regem.sync', '', true);
    alter table cardapio_config alter column retirada_bloqueado_paga_antes set default false;
  end if;
end $$;

-- ===== Conferência (no mesmo Run): a linha tem de vir com `ok = true` =====
select 'o bloqueado nasce sem retirar, nem pagando antes' as objeto,
       (select column_default from information_schema.columns
         where table_schema = current_schema() and table_name = 'cardapio_config'
           and column_name = 'retirada_bloqueado_paga_antes') = 'false' as ok;
