// SQL da fila de impressão do SERVIDOR LOCAL, fora do daemon para o CI conseguir rodar
// a consulta contra um Postgres de verdade (test/impressao-fila.spec.ts).
//
// Por que existe: a 1.29.0 saiu com a reserva quebrada — o `order by c.criado_em` de fora
// lia uma coluna que o `returning` do CTE não devolvia, e o Postgres recusava a consulta
// INTEIRA em todo ciclo (`coluna c.criado_em não existe`). Nas lojas com servidor local nada
// da fila saía no papel. Erro de SQL dentro de string só aparece rodando no banco.

// Tempo que a reserva segura o job. Renovada job a job antes de enviar (ver `SQL_RENOVAR`),
// então vale por JOB, não pelo lote inteiro.
export const LEASE_SEG = 120;

// Reserva atômica (claim/lease, mig 221) de até 20 jobs.
//  $1 = id deste worker; $2 = unidade deste servidor (ou null = sem filtro de loja).
//
// Filtro por loja nas DUAS pontas:
//  • a loja do JOB (j.unidade_id) — como antes;
//  • a loja da IMPRESSORA (e.unidade_id). As impressoras de todas as lojas descem para todos
//    os servidores (config da rede), e um job "da rede" (sem loja) apontando para a impressora
//    da loja B era impresso pelo servidor da loja A — no IP da B, que na rede da A é outro
//    aparelho ou nada (reproduzido). Esses jobs NÃO entram aqui: `SQL_OUTRA_LOJA` os encerra
//    com erro visível, em vez de ficarem pendentes para sempre.
// Impressora sem loja (unidade_id null) continua valendo — é o cadastro de empresa de uma loja.
//
// $3 = impressoras que NÃO entram nesta reserva (uuid[]): as que já estão imprimindo (cada
// impressora tem a sua fila, uma de cada vez) e as "fora do ar" (disjuntor aberto). Assim uma
// impressora desligada não segura as outras — medido antes: via da cozinha 77 s atrás de três
// cupons de um caixa desligado.
//
// Impressora ligada numa ESTAÇÃO de impressão (mig 324, `estacao_id`) é da estação daquele PC:
// o servidor não a pega — no Windows dele ela não existe ("OpenPrinter falhou" em laço).
//
// IMP-R1-03 e DP-3 (conferência da rodada 2, 30/11/2026): o trabalho que volta de `enviando` com a reserva VENCIDA tem o
// resultado desconhecido — o papel pode ter saído e a confirmação se perdido (banco fora E os dois arquivos do recibo no mesmo
// disco cheio, ou o aviso de "parte saiu" que não gravou). Ele saía de novo como ORIGINAL. Agora a reserva o retoma com a marca
// de reimpressão no topo e "entrega anterior sem confirmação" (a mesma regra do dono para o interrompido: o conjunto sai de
// novo, marcado, para ninguém fazer o pedido duas vezes). O `pendente` nunca reservado sai sem marca; etiqueta nunca leva
// marca (o @ETIQUETA tem de ser a 1ª linha); a marca entra uma vez só.

// A marca de reimpressão no topo (decisão do dono, 15/10/2026 — ver SQL_INTERROMPIDO, mais abaixo).
export const MARCA_REIMPRESSAO = '@CB *** REIMPRESSÃO ***';
export const SQL_RESERVAR = `
  with alvo as (
    select j.id from impressao_job j
    left join equipamento e on e.id = j.equipamento_id
    where ((j.status = 'pendente' and (j.claim_ate is null or j.claim_ate < now()))
           or (j.status = 'enviando' and j.claim_ate < now()))
      and ($2::uuid is null or j.unidade_id = $2::uuid or j.unidade_id is null)
      and ($2::uuid is null or e.unidade_id is null or e.unidade_id = $2::uuid)
      and (j.equipamento_id is null or not (j.equipamento_id = any($3::uuid[])))
      and e.estacao_id is null
    order by j.criado_em asc
    limit 20
    for update of j skip locked
  ),
  claimed as (
    update impressao_job
    set status = 'enviando', claim_por = $1, claim_ate = now() + interval '${LEASE_SEG} seconds',
        -- No SET, "status" é o valor de ANTES: o enviando vencido volta marcado (IMP-R1-03).
        conteudo = case
          when status <> 'enviando' or conteudo like '@ETIQUETA%' or conteudo like '@CB *** REIMPRESS%' then conteudo
          else '${MARCA_REIMPRESSAO}' || E'\\n' || '@C entrega anterior sem confirmação' || E'\\n' || conteudo
        end
    where id in (select id from alvo)
    returning id, conteudo, via, tentativas, equipamento_id, criado_em, vias
  )
  select c.id, c.conteudo, c.via, c.tentativas, c.equipamento_id,
         e.conexao, e.host, e.porta, e.dispositivo, e.largura, e.codepage,
         e.nome as impressora, e.linguagem_etiqueta as linguagem,
         -- Vias: cupom do cliente e produção têm número próprio; DANFE, etiqueta e página de
         -- teste saem UMA vez (medido: numa impressora de 3 vias, a DANFE saía 3 vezes).
         -- As vias do JOB (regra do documento, mig 327) vencem as da impressora.
         case
           when c.vias is not null then c.vias
           when c.via = 'cliente' then coalesce(e.vias_cliente, e.vias)
           when c.via = 'producao' then coalesce(e.vias_producao, e.vias)
           when c.via in ('fiscal', 'etiqueta', 'teste') then 1
           else e.vias end as vias,
         e.ativo
  from claimed c
  left join equipamento e on e.id = c.equipamento_id
  order by c.criado_em asc`;

// Jobs vivos da loja deste servidor cuja impressora é de OUTRA loja: erro definitivo, com o
// motivo — aparece no painel e na saúde do servidor, e o gestor redireciona ("Imprimir em…").
//  $1 = unidade deste servidor.
export const SQL_OUTRA_LOJA = `
  update impressao_job j
     set status = 'erro', claim_por = null, claim_ate = null,
         erro = 'impressora cadastrada em outra loja — este servidor local não a alcança'
    from equipamento e
   where e.id = j.equipamento_id
     and j.status in ('pendente', 'enviando')
     and e.unidade_id is not null and e.unidade_id <> $1::uuid
     and (j.unidade_id = $1::uuid or j.unidade_id is null)
  returning j.id`;

// Renova a reserva de UM job imediatamente antes de enviá-lo. O lote é reservado de uma vez,
// e com a impressora fora do ar cada job leva até ~25 s (3 × 8 s de timeout + espera): sem
// renovar, do 5º job em diante a reserva já tinha vencido com o lote ainda em andamento.
// Devolve 0 linhas se o job não é mais deste worker — aí ele NÃO imprime.
//  $1 = job; $2 = id deste worker.
export const SQL_RENOVAR = `
  update impressao_job set claim_ate = now() + interval '${LEASE_SEG} seconds'
   where id = $1 and claim_por = $2 and status = 'enviando'
  returning id`;

// Toda gravação do resultado é SÓ de quem tem a reserva (IMP-R1-04 da auditoria de 28/11/2026): o worker A perde a reserva,
// o B pega e confirma, e o erro atrasado de A reabria o cupom confirmado — um terceiro o pegava e ele saía de novo. Sem a
// reserva vigente a gravação não pega nenhuma linha (rowCount 0).
//  $1 = job; $2 = id deste worker.
export const SQL_IMPRESSO = `
  update impressao_job set status = 'impresso', impresso_em = now(), claim_por = null, claim_ate = null
   where id = $1 and claim_por = $2 and status = 'enviando'`;

// O papel JÁ saiu, mas a confirmação não gravou (IMP-R1-03): o worker guarda o id num arquivo e grava depois, por esta — sem
// exigir a reserva (ela pode ter vencido no meio), só o que ainda está vivo na fila. Assim o mesmo cupom não sai de novo.
//  $1 = job.
export const SQL_IMPRESSO_SEM_REGISTRO = `
  update impressao_job set status = 'impresso', impresso_em = now(), claim_por = null, claim_ate = null
   where id = $1 and status in ('pendente', 'enviando')
  returning id`;

// (A MARCA_REIMPRESSAO está definida antes do SQL_RESERVAR, que também a usa.)

// O conteúdo com a marca de reimpressão no topo, uma vez só. ETIQUETA não leva marca (IMP-R1-17, auditoria de Impressão,
// 28/11/2026): o conteúdo dela tem de começar com @ETIQUETA (é o que escolhe o ZPL/EPL da impressora de etiqueta) — com a
// marca na frente, o "reimprimir o último" do ícone da estação mandava a etiqueta como cupom de TEXTO à Zebra/Argox. A mesma
// regra dos SQL (SQL_ERRO, SQL_INTERROMPIDO) e da API.
export function comMarcaDeReimpressao(conteudo) {
  const s = String(conteudo ?? '');
  if (s.startsWith('@ETIQUETA') || s.startsWith(MARCA_REIMPRESSAO)) return s;
  return `${MARCA_REIMPRESSAO}\n${s}`;
}

// A VEZ DA IMPRESSORA na estação (IMP-R1-23): o teste e o "reimprimir o último" do ícone não passam pela fila — conferiam só
// "está imprimindo?" e seguiam; a fila podia começar no meio do envio direto (um cupom da fila e o do ícone ao mesmo tempo na
// mesma impressora) e dois cliques saíam juntos. Agora o envio direto TOMA a vez da fila dela: recusa se ela está imprimindo;
// enquanto ele corre, a fila não começa (`rodando`); no fim, o que chegou nesse meio-tempo sai na ordem (`seguir`).
//  `filas` = o Map da estação (chave → { jobs, rodando }); `enviar` = o envio direto; `seguir(chave)` = andar a fila.
export const naVezDaImpressora = async (filas, chave, enviar, seguir) => {
  const f = filas.get(chave) ?? { jobs: [], rodando: false };
  if (f.rodando) throw new Error('A impressora está imprimindo agora. Tente de novo em instantes.');
  f.rodando = true;
  filas.set(chave, f);
  try {
    return await enviar();
  } finally {
    f.rodando = false;
    if (f.jobs.length) seguir(chave);
    else if (filas.get(chave) === f) filas.delete(chave);
  }
};

// Falha passageira (impressora desligada, rede): volta para 'pendente' com espera crescente
// (claim_ate = "não pegar antes de") até $3 rodadas; depois 'erro'. Só de quem tem a reserva ($4).
// $5 = parcial: parte das vias JÁ saiu (IMP-R1-07) — o cupom volta com a marca de reimpressão, como o interrompido (decisão
// do dono: o conjunto sai de novo, marcado), mas contando a tentativa (uma impressora que sempre falha na 2ª via não repete
// sem fim). A marca entra uma vez só; etiqueta não leva marca.
//  $1 = job; $2 = motivo; $3 = teto de rodadas; $4 = id deste worker; $5 = parcial (boolean).
export const SQL_ERRO = `
  update impressao_job set
     tentativas = tentativas + 1,
     erro = $2,
     claim_por = null,
     status = case when tentativas + 1 < $3 then 'pendente' else 'erro' end,
     claim_ate = case when tentativas + 1 < $3 then now() + (interval '30 seconds' * (tentativas + 1)) else null end,
     conteudo = case
       when not coalesce($5::boolean, false) or conteudo like '@ETIQUETA%' or conteudo like '@CB *** REIMPRESS%' then conteudo
       else '${MARCA_REIMPRESSAO}' || E'\n' || '@C cupom interrompido (parou no meio das vias)' || E'\n' || conteudo
     end
   where id = $1 and claim_por = $4 and status = 'enviando'`;

// Erro de CONFIGURAÇÃO (sem IP, sem nome no Windows, sem impressora): não adianta tentar de
// novo — antes eram 5 rodadas em ~5 min até cair em 'erro'. Vai direto, com o motivo. Só de quem tem a reserva ($3).
export const SQL_ERRO_DEFINITIVO = `
  update impressao_job set tentativas = tentativas + 1, erro = $2, status = 'erro',
         claim_por = null, claim_ate = null
   where id = $1 and claim_por = $3 and status = 'enviando'`;

// A impressora voltou a imprimir (IMP-R1-24): o aviso de "sem resposta" sai — antes ficava no painel depois do cupom certo,
// porque a impressora que não informa estado nunca regrava o estado. Só o "sem resposta": falta de papel, tampa e erro
// ficam até a impressora dizer que voltou.
//  $1 = impressora.
export const SQL_LIMPAR_SEM_RESPOSTA = `
  update impressora_status set estado = null, estado_detalhe = null, estado_em = now(), atualizado_em = now()
   where equipamento_id = $1::uuid and estado = 'sem_resposta'`;

// Devolve à fila SEM contar tentativa: jobs de uma impressora que acabou de cair (disjuntor
// aberto) e que estavam na fila dela esperando a vez. Voltam 'pendente' livres; a reserva não os
// pega enquanto o disjuntor estiver aberto ($3 do SQL_RESERVAR).
//  $1 = job; $2 = id deste worker.
export const SQL_DEVOLVER = `
  update impressao_job set status = 'pendente', claim_por = null, claim_ate = null
   where id = $1 and claim_por = $2 and status = 'enviando'`;

// Estado da impressora (mig 269): última impressão certa, última falha e falhas seguidas.
//  $1 = impressora; $2 = saiu? (boolean); $3 = motivo da falha (texto ou null).
export const SQL_STATUS = `
  insert into impressora_status as s
         (equipamento_id, tenant_id, unidade_id, ultimo_ok_em, ultima_falha_em, ultimo_erro, falhas_seguidas, atualizado_em)
  select e.id, e.tenant_id, e.unidade_id,
         case when $2::boolean then now() end,
         case when $2::boolean then null else now() end,
         case when $2::boolean then null else $3::text end,
         case when $2::boolean then 0 else 1 end,
         now()
    from equipamento e where e.id = $1::uuid
  on conflict (equipamento_id) do update set
     ultimo_ok_em    = coalesce(excluded.ultimo_ok_em, s.ultimo_ok_em),
     ultima_falha_em = coalesce(excluded.ultima_falha_em, s.ultima_falha_em),
     ultimo_erro     = case when $2::boolean then s.ultimo_erro else excluded.ultimo_erro end,
     falhas_seguidas = case when $2::boolean then 0 else s.falhas_seguidas + 1 end,
     atualizado_em   = now()`;

// Impressoras que pararam de responder (para a saúde enviada à nuvem e o painel local).
export const SQL_SEM_RESPONDER = `
  select e.id, e.nome, s.ultima_falha_em as desde, s.ultimo_erro as erro, s.falhas_seguidas as falhas
    from impressora_status s join equipamento e on e.id = s.equipamento_id
   where s.falhas_seguidas > 0
     and (s.ultimo_ok_em is null or s.ultima_falha_em > s.ultimo_ok_em)
     and ($1::uuid is null or e.unidade_id is null or e.unidade_id = $1::uuid)
   order by s.ultima_falha_em desc
   limit 20`;

// Impressoras que RESPONDERAM um problema (mig 324): sem papel, papel acabando, tampa aberta,
// erro, parada — e desde quando. Vai na saúde do servidor para o painel e o console.
//  $1 = loja deste servidor (ou null).
export const SQL_IMPRESSORAS_COM_AVISO = `
  select e.id, e.nome, s.estado, s.estado_detalhe as detalhe, s.estado_em as desde
    from impressora_status s join equipamento e on e.id = s.equipamento_id
   where s.estado is not null and s.estado <> 'pronta'
     and ($1::uuid is null or e.unidade_id is null or e.unidade_id = $1::uuid)
   order by s.estado_em desc
   limit 20`;

// Estações de impressão desta loja e o último sinal de cada uma (mig 325): vai na saúde do
// servidor — o console vê "Estação Delivery fora há 3 min". Sem sinal = nunca bateu.
//  $1 = loja deste servidor (ou null).
export const SQL_ESTACOES = `
  select e.id, e.nome, s.versao, s.maquina, s.visto_em as "vistoEm"
    from equipamento e left join estacao_status s on s.equipamento_id = e.id
   where e.tipo = 'estacao_impressao' and e.ativo and e.revogado_em is null
     and ($1::uuid is null or e.unidade_id is null or e.unidade_id = $1::uuid)
   order by e.nome
   limit 20`;

// DANFE mandada pela nuvem (comando 'imprimir_danfe', mig 269) — mesma regra da nuvem para a
// impressora: a que imprimiu o cupom desta venda; senão uma de cupom da loja (padrão primeiro).
export const SQL_DANFE_JA_NA_FILA = `
  select 1 from impressao_job where comanda_id = $1 and via = 'fiscal' limit 1`;
// IMP-R6-10 (auditoria da Impressão, rodada 6, 01/12/2026): a impressora que imprimiu o cupom da venda e DEPOIS passou a ser só
// etiquetadora ZPL recebia a DANFE (o histórico vencia) e o PC mandava ESC/POS à Zebra. Agora vale a configuração de AGORA do
// destino do cupom anterior — ativa, desta loja, que imprime cupom (nem ZPL/EPL, nem dedicada a etiquetas, como `ehDeEtiqueta`) —
// e a reserva (a de cupom da loja) também não pode ser ZPL/EPL. Sem nenhuma que sirva, nenhuma (o comando espera, como sempre).
//  $1 = comanda (ou null); $2 = loja deste servidor (ou null).
export const SQL_DANFE_ALVO = `
  select coalesce(
    (select j.equipamento_id from impressao_job j
       join equipamento e on e.id = j.equipamento_id and e.ativo
      where j.comanda_id = $1::uuid and j.via = 'cliente'
        and lower(coalesce(e.linguagem_etiqueta, '')) not in ('zpl', 'epl')
        and not (coalesce(e.faz_etiqueta, false) and not coalesce(e.faz_cupom, false) and not coalesce(e.faz_producao, false))
        and ($2::uuid is null or e.unidade_id = $2::uuid or e.unidade_id is null)
      order by j.criado_em desc limit 1),
    (select e.id from equipamento e
      where e.tipo = 'impressora' and e.ativo and e.faz_cupom
        and lower(coalesce(e.linguagem_etiqueta, '')) not in ('zpl', 'epl')
        and ($2::uuid is null or e.unidade_id = $2::uuid or e.unidade_id is null)
      order by e.padrao desc, (e.unidade_id is null), e.created_at
      limit 1)) as id`;
//  $1 = impressora; $2 = loja; $3 = comanda; $4 = texto.
export const SQL_DANFE_INSERIR = `
  insert into impressao_job (tenant_id, unidade_id, equipamento_id, comanda_id, via, conteudo)
  select e.tenant_id, $2::uuid, e.id, $3::uuid, 'fiscal', $4 from equipamento e where e.id = $1::uuid`;

// Job mandado pela nuvem (comando 'imprimir'): a nuvem já escolheu a impressora (mesmo id nos dois
// bancos) e montou o texto. O id do job vem do COMANDO e da impressora ($7, `idDoJobDoComando`): o mesmo
// comando executado de novo (o servidor caiu entre gravar e confirmar) não repete, e dois comandos de
// texto igual são dois trabalhos (IMP-R1-05 — antes a conferência era pelo texto, em 10 min).
// Sem a impressora neste banco não grava nada (0 linhas): quem chama confere `SQL_IMPRESSORA_DO_COMANDO`.
// Rodada 5 (IMP-R4-09): a impressora DESATIVADA ou de OUTRA loja também não grava — o comando (a etiqueta de validade feita na
// nuvem) respondia "enfileirado" e o trabalho ficava na fila de um equipamento desativado; o teste já recusava o mesmo destino.
// As VIAS (revisão de 22/12/2026, achado 4): o papel do caixa feito na nuvem com a regra "Onde cada documento sai" (ex.: o caixa
// do delivery com 2 vias) leva as vias da regra no comando; sem elas (null), valem as do cadastro da impressora, como sempre.
//  $1 = impressora; $2 = loja; $3 = pedido; $4 = comanda; $5 = via; $6 = texto; $7 = id do job; $8 = vias da regra (ou null).
export const SQL_JOB_DO_COMANDO = `
  insert into impressao_job (id, tenant_id, unidade_id, equipamento_id, pedido_id, comanda_id, via, conteudo, vias)
  select $7::uuid, e.tenant_id, $2::uuid, e.id, $3::uuid, $4::uuid, $5, $6, $8::int
    from equipamento e
   where e.id = $1::uuid
     and e.ativo is not false
     and ($2::uuid is null or e.unidade_id is null or e.unidade_id = $2::uuid)
  on conflict (id) do nothing
  returning id`;
//  $1 = impressora.
export const SQL_IMPRESSORA_EXISTE = `select 1 from equipamento where id = $1::uuid`;
// Por que o trabalho do comando não gravou (IMP-R4-09, rodada 5): a impressora existe aqui? ativa? de que loja?  $1 = impressora.
export const SQL_IMPRESSORA_DO_COMANDO = `
  select nome, unidade_id, (ativo is not false) as ativo from equipamento where id = $1::uuid`;

// DANFE de um comando da nuvem (IMP-R4-08/09, rodada 4): o id do trabalho vem do COMANDO — o comando que volta (a confirmação
// se perdeu) não grava outra DANFE nem quando a venda não tem comanda (a conferência por comanda não pega).
// Rodada 5 (IMP-R4-08): o id era comando + impressora, e a impressora da DANFE sem comanda é a PADRÃO DE AGORA: trocada a padrão
// entre a 1ª entrega e a repetição, saíam duas DANFEs. Agora o id é só do comando (`idDaDanfeDoComando`) — o destino fica o do
// 1º aceite. $6 = o id antigo (comando + esta impressora): a DANFE gravada pela versão anterior também segura a repetição.
// Rodada 6 (IMP-R6-04): $6 é a LISTA dos ids antigos — comando + cada impressora que já tem DANFE aqui (`idsAntigosDaDanfe`), não
// só a de agora: a DANFE da versão anterior na Caixa 1 segura a repetição com a padrão trocada para a Caixa 2.
//  $1 = impressora; $2 = loja; $3 = comanda; $4 = texto; $5 = id do trabalho; $6 = ids antigos (uuid[]).
export const SQL_DANFE_DO_COMANDO = `
  insert into impressao_job (id, tenant_id, unidade_id, equipamento_id, comanda_id, via, conteudo)
  select $5::uuid, e.tenant_id, $2::uuid, e.id, $3::uuid, 'fiscal', $4 from equipamento e
   where e.id = $1::uuid
     and not exists (select 1 from impressao_job j where j.id = any($6::uuid[]))
  on conflict (id) do nothing
  returning id`;
// O trabalho deste id já está na fila (impresso ou não)?  $1 = id do trabalho.
export const SQL_JOB_EXISTE = `select 1 from impressao_job where id = $1::uuid`;
// Algum destes ids já está na fila (impresso ou não)?  $1 = ids (uuid[]).
export const SQL_ALGUM_JOB_EXISTE = `select 1 from impressao_job where id = any($1::uuid[]) limit 1`;
// As impressoras que têm DANFE na fila deste servidor (IMP-R6-04): a versão anterior tirava o id da DANFE do comando + a impressora
// (`impressao_job.equipamento_id` não tem chave estrangeira — fica o id mesmo da impressora apagada depois).
export const SQL_IMPRESSORAS_COM_DANFE = `
  select distinct equipamento_id::text as id from impressao_job where via = 'fiscal' and equipamento_id is not null`;

// O comando "testar impressora" (IMP-R4-08/09, rodada 4): as impressoras desta loja (e as sem loja) — TAMBÉM as desativadas,
// para o servidor dizer à nuvem por que não saiu (antes ficavam de fora e o comando era "executado" com zero vias).
//  $1 = loja deste servidor (ou null); $2 = só esta impressora (ou null = todas).
// Rodada 5 (IMP-R4-11): com o papel e a linguagem de cada uma — a etiquetadora recebe a ETIQUETA de teste, como no painel.
export const SQL_TESTE_ALVOS = `
  select id, tenant_id, unidade_id, nome, host, porta, largura, (ativo is not false) as ativo,
         faz_etiqueta as "fazEtiqueta", faz_cupom as "fazCupom", faz_producao as "fazProducao",
         linguagem_etiqueta as "linguagemEtiqueta"
    from equipamento
   where tipo = 'impressora'
     and ($1::uuid is null or unidade_id is null or unidade_id = $1::uuid)
     and ($2::uuid is null or id = $2::uuid)
   order by nome, id`;
// O modelo da etiqueta da empresa (o padrão) — o tamanho e o desenho da etiqueta de teste (IMP-R4-11, rodada 5). A MESMA consulta
// da API (`producao-pedido.service.ts › modeloDaEtiqueta`).  $1 = empresa.
export const SQL_MODELO_ETIQUETA = `
  select tamanho, campos, codigo_tipo as "codigoTipo", modelo
    from etiqueta_template where tenant_id = $1::uuid and padrao limit 1`;
// A via de teste com o id tirado do comando e da impressora: a mesma não entra duas vezes.
//  $1 = id do trabalho; $2 = empresa; $3 = loja; $4 = impressora; $5 = texto.
export const SQL_TESTE_INSERIR = `
  insert into impressao_job (id, tenant_id, unidade_id, equipamento_id, via, conteudo)
  values ($1::uuid, $2::uuid, $3::uuid, $4::uuid, 'teste', $5)
  on conflict (id) do nothing
  returning id`;

// Fila parada por impressora (para a saúde enviada à nuvem): quantos tickets esperam e desde
// quando. Mostra o que o estado da impressora não mostra — ex.: disjuntor aberto há 20 min, ou a
// impressora que ninguém tentou (máquina desligada).  $1 = loja deste servidor (ou null).
export const SQL_FILA_POR_IMPRESSORA = `
  select j.equipamento_id as id, count(*)::int as pendentes, min(j.criado_em) as "maisAntigoEm"
    from impressao_job j
   where j.status in ('pendente', 'enviando') and j.equipamento_id is not null
     and ($1::uuid is null or j.unidade_id = $1::uuid or j.unidade_id is null)
   group by j.equipamento_id
   order by min(j.criado_em)
   limit 50`;

// CUPOM INTERROMPIDO (fase 1 da central de impressão): a impressora parou no meio (sem papel,
// tampa aberta, papel preso) ou parou antes de todas as vias saírem. Volta para a fila SEM gastar
// tentativa e com a marca de reimpressão no topo — decisão do dono (15/10/2026): o cupom sai de
// novo INTEIRO, marcado, para ninguém fazer o pedido duas vezes. A marca entra uma vez só, por
// mais que pare de novo; etiqueta não leva marca (o conteúdo dela começa com @ETIQUETA, que define
// o formato da etiqueta).
//  $1 = job; $2 = id deste worker; $3 = motivo (ex.: 'sem papel'). (A MARCA_REIMPRESSAO está definida no começo.)

// As duas primeiras linhas que dizem algo do cupom, sem a marcação de impressão — o painel da
// estação mostra QUAL pedido é. A MESMA regra de `resumoDoCupom` da API (producao-pedido.service.ts);
// o teste confere as duas com os mesmos cupons.
export function resumoDoCupom(conteudo) {
  const uteis = [];
  for (const bruta of String(conteudo ?? '').split(/\r?\n/)) {
    if (/^@(QR:|BARCODE:|ETIQUETA|GAVETA)/.test(bruta)) continue;
    const t = bruta
      .replace(/^@LR/, '')
      .replace(/^@((?:[CRBS]|D[2-4]?)+)(?: |\b)/, '')
      .replace(/\|/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!t || /^[-=_*.\s]+$/.test(t)) continue;
    uteis.push(t);
    if (uteis.length === 2) break;
  }
  return uteis.join(' · ').slice(0, 90);
}
export const SQL_INTERROMPIDO = `
  update impressao_job set
     status = 'pendente', claim_por = null, claim_ate = null,
     erro = 'interrompido: ' || $3::text,
     conteudo = case
       when conteudo like '@ETIQUETA%' or conteudo like '@CB *** REIMPRESS%' then conteudo
       else '${MARCA_REIMPRESSAO}' || E'\n' || '@C cupom interrompido (' || $3::text || ')' || E'\n' || conteudo
     end
   where id = $1 and claim_por = $2
  returning id`;

// O que a impressora RESPONDEU da última vez (mig 324): pronta, papel acabando, sem papel, tampa
// aberta, erro, parada, sem resposta — e desde quando está assim. Só é chamado quando o estado
// muda (o daemon guarda o último em memória): uma gravação por mudança, não por cupom.
//  $1 = impressora; $2 = estado; $3 = detalhe (texto ou null).
export const SQL_ESTADO = `
  insert into impressora_status as s
         (equipamento_id, tenant_id, unidade_id, estado, estado_em, estado_detalhe, atualizado_em)
  select e.id, e.tenant_id, e.unidade_id, $2::text, now(), $3::text, now()
    from equipamento e where e.id = $1::uuid
  on conflict (equipamento_id) do update set
     estado_em      = case when s.estado is distinct from excluded.estado then now() else s.estado_em end,
     estado         = excluded.estado,
     estado_detalhe = excluded.estado_detalhe,
     atualizado_em  = now()`;

// IMP-R6-03 (auditoria da Impressão, rodada 6, 01/12/2026): o cupom gravado em ESC/POS para a bobina e a impressora que DEPOIS
// passou a ser etiquetadora ZPL/EPL — a reserva o entregava assim mesmo (ESC/POS na Zebra/Argox, nada sai). Roda antes de cada
// reserva: o trabalho que a impressora de AGORA não imprime fica com ERRO e o motivo (o que fazer) — o "Reimprimir" do painel o
// manda a uma que serve. A MESMA matriz da API (`documento-da-impressora.ts`: cupom e produção só em ESC/POS; a etiqueta — o
// `@ETIQUETA` — em qualquer uma) e o MESMO texto do motivo (`motivoDaImpressoraQueNaoServe`); o `impressao-r6-edge.spec.ts`
// compara os dois em todas as combinações. Os mesmos filtros de loja e de estação da reserva (`SQL_RESERVAR`).
//  $1 = loja deste servidor (ou null).
export const SQL_NAO_SERVE = `
  update impressao_job j
     set status = 'erro', claim_por = null, claim_ate = null,
         erro = (case when coalesce(e.nome, '') = '' then 'Esta impressora' else 'A ' || e.nome end)
                || ' é etiquetadora (' || upper(e.linguagem_etiqueta) || ') e não imprime '
                || (case when j.via = 'producao' then 'a via de produção' else 'o cupom' end)
                || '. Escolha '
                || (case when j.via = 'producao' then 'uma impressora de produção ou de cupom (ESC/POS)' else 'uma impressora de cupom (ESC/POS)' end)
                || ' da loja.'
    from equipamento e
   where e.id = j.equipamento_id
     and ((j.status = 'pendente' and (j.claim_ate is null or j.claim_ate < now()))
          or (j.status = 'enviando' and j.claim_ate < now()))
     and ($1::uuid is null or j.unidade_id = $1::uuid or j.unidade_id is null)
     and ($1::uuid is null or e.unidade_id is null or e.unidade_id = $1::uuid)
     and e.estacao_id is null
     and coalesce(j.conteudo, '') not like '@ETIQUETA%'
     and lower(coalesce(e.linguagem_etiqueta, '')) in ('zpl', 'epl')
  returning j.id`;
