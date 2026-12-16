import { BadRequestException, ConflictException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { travarVendaDaCobranca } from './reserva-da-venda';
import { exigirSemCobrancaSemVenda } from './cobranca-sem-venda';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** As formas (o `tipo` do cadastro) que passam pela maquininha com o TEF ligado — as mesmas do PDV (`vaiAMaquininha`). */
export const TIPOS_DA_MAQUININHA = ['credito', 'debito', 'pix'];

export type ParteDoPagamento = {
  forma: string;
  valor: number;
  formaPagamentoId?: string | null;
  tefPagamentoId?: string | null;
  /** A parte de cartão/Pix recebida FORA da maquininha numa venda com outra parte aprovada nela — o operador confirmou (FIN-R5-03, r8). */
  recebidoForaDaMaquininha?: boolean | null;
};

/**
 * As partes de cartão/Pix que vão SEM aprovação da maquininha numa venda que já tem OUTRA parte aprovada nela (FIN-R5-03, rodada
 * 8): só entram com a confirmação explícita do operador de que recebeu por outro meio. A MESMA regra do PDV
 * (`partesSemMaquininhaParaConfirmar` em `frontend/src/lib/balcao.ts` — V74). Devolve os índices dessas partes.
 */
export function partesSemMaquininhaSemConfirmacao(
  pagamentos: ParteDoPagamento[],
  eletronica: boolean[],
  aprovacoes: (string | null)[],
): number[] {
  if (!aprovacoes.some(Boolean)) return [];
  return pagamentos.map((_, i) => i).filter((i) => eletronica[i] && !aprovacoes[i] && pagamentos[i].recebidoForaDaMaquininha !== true);
}

/**
 * As partes de cartão/Pix marcadas como RECEBIDAS POR FORA da maquininha com o TEF LIGADO (FIN-R5-03, rodada 9): o operador recebeu
 * por outro meio com o TEF desligado e ele VOLTOU antes de a venda fechar. Elas não vão de novo à maquininha (o cliente pagaria duas
 * vezes) e só entram com a senha de um gestor (`autorizarPorSenhaDeGestor`). A MESMA regra do PDV (`partesForaQuePedemGestor` em
 * `frontend/src/lib/balcao.ts` — V74). Devolve os índices dessas partes.
 */
export function partesForaQuePedemGestor(
  pagamentos: ParteDoPagamento[],
  eletronica: boolean[],
  aprovacoes: (string | null)[],
  tefAtivo: boolean,
): number[] {
  if (!tefAtivo) return [];
  return pagamentos.map((_, i) => i).filter((i) => eletronica[i] && !aprovacoes[i] && pagamentos[i].recebidoForaDaMaquininha === true);
}

const brl = (c: number) => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

/**
 * CADA APROVAÇÃO MANDADA É DESTA VENDA (FIN-R11 — rodada 11; I2 da rodada 12): a venda B podia mandar o `tefPagamentoId(s)` da aprovação
 * da venda A ainda aberta, e a B a levava. Vale SÓ a cobrança gravada com a chave DESTA venda; a sem venda gravada (anterior à mig 535)
 * nunca entra — nem pelo operador, nem pela loja, nem pela idade (não se adivinha de qual venda ela é: `cobranca-sem-venda.ts`). Outra →
 * 409 `TEF_DE_OUTRA_VENDA` com a cobrança, nada gravado. A já ligada a uma venda fica para `vincularTefNaVenda` (409 `TEF_JA_VINCULADO`).
 */
export async function conferirAprovacoesDaVenda(
  tx: any,
  o: { tenantId: string; chaveDaVenda: string | null; ids: string[] },
): Promise<void> {
  const ids = [...new Set(o.ids.filter((i) => typeof i === 'string' && /^[0-9a-f-]{36}$/i.test(i)))];
  if (!ids.length) return;
  const r: any = await tx.execute(sql`
    select id::text as id, chave_venda, round(valor * 100)::int as c, forma, status
      from pagamento_tef
     where tenant_id = ${o.tenantId} and comanda_id is null and id in (${sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `)})`);
  for (const x of r.rows ?? r) {
    if (o.chaveDaVenda && x.chave_venda === o.chaveDaVenda) continue;
    throw new ConflictException({
      message: `O pagamento da maquininha de ${brl(Number(x.c))} é de OUTRA venda. Receba esta venda com os pagamentos dela; o daquela venda fica para ela.`,
      code: 'TEF_DE_OUTRA_VENDA',
      details: { cobranca: { id: x.id, valor: Number(x.c) / 100, forma: x.forma, status: x.status } },
    });
  }
}

/**
 * TODA COBRANÇA DA VENDA FICA LIGADA A ELA (FIN-R11-01, rodada 11) — a conferência do FECHAMENTO, nos dois caminhos da venda do balcão
 * (a lista de pagamentos e a forma única do cliente antigo): as cobranças gravadas com a chave desta venda e ainda sem venda ligada.
 * A ainda na maquininha → 409 `TEF_COBRANCA_EM_CURSO`; a aprovada fora de `ligadas` → 409 `TEF_APROVACAO_SEM_VINCULO`. Na transação
 * da venda, com a trava da venda (a mesma da criação de cobrança) — `jaTravada` quando quem chama já a pegou.
 */
export async function conferirCobrancasNoFechamento(
  tx: any,
  o: { tenantId: string; chaveDaVenda: string; ligadas: string[]; jaTravada?: boolean },
): Promise<void> {
  if (!o.jaTravada) await travarVendaDaCobranca(tx, o.tenantId, o.chaveDaVenda);
  const r: any = await tx.execute(sql`
    select id::text as id, status, parcela, round(valor * 100)::int as c, forma from pagamento_tef
     where tenant_id = ${o.tenantId} and chave_venda = ${o.chaveDaVenda} and comanda_id is null
       and status in ('pendente', 'processando', 'aprovado')
     order by parcela, criado_em`);
  const daVenda: any[] = (r.rows ?? r).map((x: any) => ({ id: x.id, status: x.status, parcela: x.parcela, valor: Number(x.c) / 100, forma: x.forma }));
  const ligadas = new Set(o.ligadas);
  const emCurso = daVenda.filter((x) => x.status !== 'aprovado');
  if (emCurso.length)
    throw new ConflictException({
      message: `Há cobrança na maquininha ainda sem resposta para esta venda (${emCurso.map((x) => brl(Math.round(x.valor * 100))).join(' e ')}). Confira a maquininha (e o painel TEF) antes de receber de novo ou trocar a forma dessa parte.`,
      code: 'TEF_COBRANCA_EM_CURSO',
      details: { cobrancas: emCurso },
    });
  const soltas = daVenda.filter((x) => x.status === 'aprovado' && !ligadas.has(x.id));
  if (soltas.length)
    throw new ConflictException({
      message: `Há pagamento APROVADO na maquininha para esta venda que não está no recebimento (${soltas.map((x) => brl(Math.round(x.valor * 100))).join(' e ')}). Receba com ele na mesma parte, ou estorne-o na maquininha e marque-o cancelado no painel TEF.`,
      code: 'TEF_APROVACAO_SEM_VINCULO',
      details: { cobrancas: soltas },
    });
}

/**
 * Os valores de cada parte do pagamento da venda do balcão e a aprovação da maquininha de cada parte eletrônica — conferidos no
 * SERVIDOR, na transação da venda (auditoria do Financeiro, rodada 5):
 *  • FIN-R5-03 e FIN-R4-01 (reteste): com o TEF LIGADO para a loja (a configuração que vale — loja → rede → padrão), a parte de
 *    cartão/Pix só entra com a aprovação da maquininha. A aba do PDV aberta antes de ligarem o TEF (ou a versão anterior, que liga
 *    a aprovação só DEPOIS da venda) registrava o débito sem maquininha, ou uma segunda venda com a mesma aprovação. A aprovação
 *    que a aba antiga já tirou (aprovada, livre, desta loja, do mesmo operador, dos últimos 30 min, do mesmo valor) é usada aqui;
 *    sem ela, 409 `TEF_EXIGE_MAQUININHA` — o PDV novo relê a configuração e cobra na maquininha; a aba antiga recebe a mensagem
 *    para atualizar, com o pedido ainda na tela.
 *  • FIN-R5-01: a parte eletrônica grava SEMPRE o valor aprovado — o ajuste de centavos da tela vai para outra parte. O preço que
 *    mudou no catálogo durante o débito não liga mais a aprovação de R$ 45,90 a um recebimento de R$ 45,93: a venda é recusada
 *    (409 `VENDA_VALOR_MUDOU`, com o total de agora e os preços de cada item), nada é gravado, e a aprovação continua no pedido do
 *    PDV para receber a diferença em outra forma (ou ser estornada) — nunca solta.
 */
export async function planoDosPagamentosDaVenda(
  tx: any,
  o: {
    tenantId: string;
    unidadeId: string | null;
    atorId: string;
    pagamentos: ParteDoPagamento[];
    tefPagamentoIds?: string[] | null;
    totalCent: number;
    tefAtivo: boolean;
    precosDosItens?: (number | null)[];
    /** O total que a TELA mostrou quando o recebimento começou (FIN-R5-01, rodada 6); sem ele (PDV antigo), só a tolerância. */
    totalCentavosDaTela?: number | null;
    /**
     * Quem liberou a parte recebida por fora com o TEF ligado (FIN-R5-03, rodada 9): a senha do gestor é conferida ANTES da
     * transação da venda (`autorizarPorSenhaDeGestor` com a trava de quem pede — AG0, A21; a errada desfeita junto com a venda não
     * contaria). Aqui só se usa quem liberou; sem ele, 409.
     */
    gestorDaParteFora?: { id: string; nome: string } | null;
    /** A chave da VENDA (a `idempotencyKey` do PDV — a mesma das cobranças dela): o fechamento confere as cobranças da venda (rodada 11). */
    chaveDaVenda?: string | null;
  },
): Promise<{ centavos: number[]; aprovacoes: (string | null)[]; foraAutorizadoPor: { id: string; nome: string } | null }> {
  const centavos = o.pagamentos.map((p) => Math.round(Number(p.valor) * 100));
  if (centavos.some((c) => !Number.isFinite(c) || c <= 0))
    throw new BadRequestException('Cada forma de pagamento precisa de um valor maior que zero.');
  // A trava da VENDA antes de ler as cobranças dela (rodada 11): a mesma da criação de cobrança — a cobrança criada junto deste
  // fechamento ou espera a venda gravar (e vê a venda registrada) ou já está gravada quando este fechamento a lê (e ele para).
  if (o.chaveDaVenda) await travarVendaDaCobranca(tx, o.tenantId, o.chaveDaVenda);
  // A COBRANÇA SEM VENDA GRAVADA DA LOJA para o fechamento (I3 — rodada 12, FIN-R10-01): a aprovação antiga de R$ 25,90 ficava solta
  // quando a 2ª aba fechava com a 2ª parte em dinheiro (o fechamento só conferia as da chave desta venda). Não se adivinha de qual venda
  // ela é: enquanto existir, nenhuma venda fecha (nem só em dinheiro) até um gestor conferir no painel TEF.
  await exigirSemCobrancaSemVenda(tx, { tenantId: o.tenantId, unidadeId: o.unidadeId });

  // Que partes vão à maquininha: pelo tipo da forma no cadastro (o mesmo critério do PDV).
  const idsDeForma = [...new Set(o.pagamentos.map((p) => p.formaPagamentoId).filter(Boolean))] as string[];
  const tipos = new Map<string, string>();
  if (idsDeForma.length) {
    const r: any = await tx.execute(sql`
      select id::text as id, tipo from forma_pagamento
       where tenant_id = ${o.tenantId} and id in (${sql.join(idsDeForma.map((i) => sql`${i}::uuid`), sql`, `)})`);
    for (const f of r.rows ?? r) tipos.set(f.id, f.tipo);
  }
  const eletronica = o.pagamentos.map((p) => !!p.formaPagamentoId && TIPOS_DA_MAQUININHA.includes(tipos.get(p.formaPagamentoId) ?? ''));

  // As aprovações informadas: na própria parte (o PDV novo) ou na lista da venda (o PDV da rodada 4) — esta casada pelo valor.
  const aprovacoes: (string | null)[] = o.pagamentos.map((p) => p.tefPagamentoId ?? null);
  const daLista = (o.tefPagamentoIds ?? []).filter((id) => !aprovacoes.includes(id));
  const todas = [...new Set([...aprovacoes.filter(Boolean), ...daLista])] as string[];
  const valorDe = new Map<string, number>();
  if (todas.length) {
    const r: any = await tx.execute(sql`
      select id::text as id, round(valor * 100)::int as c from pagamento_tef
       where tenant_id = ${o.tenantId} and id in (${sql.join(todas.map((i) => sql`${i}::uuid`), sql`, `)})`);
    for (const a of r.rows ?? r) valorDe.set(a.id, Number(a.c));
    // Cada aprovação mandada é DESTA venda (rodada 11): a de outra venda ainda aberta não entra aqui.
    await conferirAprovacoesDaVenda(tx, { tenantId: o.tenantId, chaveDaVenda: o.chaveDaVenda ?? null, ids: todas });
  }
  for (const id of daLista) {
    const i = o.pagamentos.findIndex((_, k) => eletronica[k] && !aprovacoes[k] && centavos[k] === valorDe.get(id));
    if (i >= 0) aprovacoes[i] = id;
  }

  // A aba antiga (FIN-R4-01, reteste): a aprovação que ela tirou e ainda não ligou é usada aqui, ANTES de gravar a venda — só a DESTA
  // venda (rodada 12, I2): a de outra venda e a sem venda gravada nunca; sem a chave da venda, nenhuma (cai no TEF_EXIGE_MAQUININHA).
  let foraAutorizadoPor: { id: string; nome: string } | null = null;
  if (o.tefAtivo) {
    for (const [i, c] of centavos.entries()) {
      // A parte recebida POR FORA (rodada 9) não pega a aprovação livre de outra tentativa: ela não passou pela maquininha.
      if (!o.chaveDaVenda || !eletronica[i] || aprovacoes[i] || o.pagamentos[i].recebidoForaDaMaquininha === true) continue;
      const usadas = aprovacoes.filter(Boolean) as string[];
      const r: any = await tx.execute(sql`
        select id::text as id from pagamento_tef
         where tenant_id = ${o.tenantId} and status = 'aprovado' and comanda_id is null
           and criado_por_id = ${o.atorId} and criado_em > now() - interval '30 minutes'
           and round(valor * 100)::int = ${c}
           and chave_venda = ${o.chaveDaVenda}
           ${o.unidadeId ? sql`and unidade_id = ${o.unidadeId}` : sql`and unidade_id is null`}
           ${usadas.length ? sql`and id not in (${sql.join(usadas.map((u) => sql`${u}::uuid`), sql`, `)})` : sql``}
         order by criado_em
         limit 1
         for update skip locked`);
      const achada = (r.rows ?? r)[0];
      if (achada) {
        aprovacoes[i] = achada.id;
        valorDe.set(achada.id, c);
      }
    }
    if (o.pagamentos.some((p, i) => eletronica[i] && !aprovacoes[i] && p.recebidoForaDaMaquininha !== true))
      throw new ConflictException({
        message:
          'A maquininha (TEF) está ligada nesta loja: o cartão e o Pix passam por ela. Se esta tela não cobrou na maquininha, atualize a página (F5) e receba de novo — os itens continuam na tela até você atualizar.',
        code: 'TEF_EXIGE_MAQUININHA',
      });
    // FIN-R5-03, reteste da rodada 9: R$ 25,90 recebidos POR FORA com o TEF desligado e o gerente religou antes de a venda fechar —
    // a tela perdia a confirmação e o "Receber" seguinte cobrava R$ 25,90 de novo na maquininha (o cliente pagava R$ 71,80 por
    // R$ 45,90). A parte marcada como recebida por fora com o TEF ligado não volta à maquininha: entra só com a senha de um gestor
    // (a mesma régua do PDV — V74); sem ela, 409 `TEF_FORA_PEDE_GESTOR` e nada gravado; senha errada, 403 (antes da transação).
    const pedemGestor = partesForaQuePedemGestor(o.pagamentos, eletronica, aprovacoes, o.tefAtivo);
    if (pedemGestor.length) {
      if (!o.gestorDaParteFora)
        throw new ConflictException({
          message: `A maquininha (TEF) está ligada nesta loja. ${pedemGestor
            .map((i) => `${brl(centavos[i])} em ${o.pagamentos[i].forma}`)
            .join(' e ')} foi recebido por outro meio: confirme com a senha de um gestor (presidente, gerente ou supervisão), ou, se esse valor NÃO foi recebido, cobre na maquininha.`,
          code: 'TEF_FORA_PEDE_GESTOR',
          details: { partes: pedemGestor },
        });
      foraAutorizadoPor = o.gestorDaParteFora;
    }
  }

  // FIN-R5-03, reteste da rodada 8: R$ 20,00 aprovados na maquininha e o TEF DESLIGADO antes do crédito de R$ 25,90 — a aba relia
  // a configuração e repetia a finalização sozinha: a venda entrava com a 2ª parte SEM aprovação e sem ninguém ter recebido. Numa
  // venda com parte aprovada na maquininha, a parte de cartão/Pix sem aprovação só entra com a confirmação do operador de que
  // recebeu por outro meio; sem ela, 409 e nada gravado (a aprovação fica livre, no pedido da tela).
  const semConfirmacao = partesSemMaquininhaSemConfirmacao(o.pagamentos, eletronica, aprovacoes);
  if (semConfirmacao.length)
    throw new ConflictException({
      message: `Esta venda tem pagamento aprovado na maquininha, e ${semConfirmacao
        .map((i) => `${brl(centavos[i])} em ${o.pagamentos[i].forma}`)
        .join(' e ')} não passou por ela. Confirme na tela que recebeu esse valor por outro meio, ou religue a maquininha e receba de novo. Se a tela não pedir a confirmação, atualize a página (F5) — os itens continuam na tela até você atualizar.`,
      code: 'TEF_PARTE_SEM_COBRANCA',
      details: { partes: semConfirmacao },
    });

  // TODA COBRANÇA DA VENDA FICA LIGADA A ELA (FIN-R11-01, auditoria do Financeiro, rodada 11): a 2ª aba perdeu a resposta da parcela de
  // R$ 25,90 (que o servidor tinha devolvido aprovada, de outra aba), o operador trocou a parte para dinheiro e a venda gravou R$ 20,00
  // no cartão + R$ 25,90 em dinheiro — a aprovação de R$ 25,90 ficou SEM venda. O fechamento confere as cobranças gravadas com a chave
  // desta venda: a aprovada que não está entre as ligadas a ela → 409 `TEF_APROVACAO_SEM_VINCULO` (use-a na parte, ou cancele/estorne-a
  // no painel TEF); a ainda na maquininha → 409 `TEF_COBRANCA_EM_CURSO` (confira antes de trocar a parte). Nada gravado nos dois casos.
  if (o.chaveDaVenda)
    await conferirCobrancasNoFechamento(tx, {
      tenantId: o.tenantId,
      chaveDaVenda: o.chaveDaVenda,
      ligadas: [...(aprovacoes.filter(Boolean) as string[]), ...(o.tefPagamentoIds ?? [])],
      jaTravada: true,
    });

  // A parte com aprovação grava o valor APROVADO (FIN-R5-01).
  for (const [i, id] of aprovacoes.entries()) {
    if (!id) continue;
    const aprovado = valorDe.get(id);
    if (aprovado == null) throw new BadRequestException('Pagamento da maquininha não encontrado. Confira no painel TEF.');
    if (aprovado !== centavos[i])
      throw new ConflictException({
        message: `O pagamento da maquininha foi de ${brl(aprovado)}, não de ${brl(centavos[i])}. Confira no painel TEF.`,
        code: 'TEF_VALOR_DIVERGE',
      });
  }

  // A soma tem de fechar com o total da venda. O ajuste de centavos da tela (até 5) vai para a maior parte SEM aprovação; a
  // parte aprovada nunca muda de valor.
  const soma = centavos.reduce((s, c) => s + c, 0);
  const falta = o.totalCent - soma;
  const precoMudou = () =>
    new ConflictException({
      message: `O preço mudou durante o pagamento: a venda agora dá ${brl(o.totalCent)} e o pedido foi pago com ${brl(
        soma,
      )}. Os preços do pedido foram atualizados — receba a diferença (Dividir, com o pagamento da maquininha já aprovado), ou estorne o pagamento na maquininha e marque-o cancelado no painel TEF.`,
      code: 'VENDA_VALOR_MUDOU',
      details: { total: o.totalCent / 100, pago: soma / 100, precos: o.precosDosItens ?? [] },
    });
  // FIN-R5-01, reteste da rodada 6: o arredondamento da TELA (a divisão que sobra um centavo) não é a mudança de PREÇO. O PDV manda
  // o total que mostrou: se o catálogo mudou durante a cobrança da maquininha, a diferença não cai calada no dinheiro (R$ 10,00
  // virava R$ 10,03 sem ninguém receber) — a venda para, com as parcelas confirmadas preservadas, até o operador receber a diferença.
  const temAprovacao = aprovacoes.some(Boolean);
  if (o.totalCentavosDaTela != null && o.totalCentavosDaTela !== o.totalCent && temAprovacao) throw precoMudou();
  // FIN-R5-01, reteste da rodada 7: a aba ANTERIOR do PDV não manda o total da tela — sem ele, não há como separar o arredondamento
  // da tela da mudança de preço. Com uma aprovação da maquininha na venda, QUALQUER diferença de centavos para e pede a conferência
  // explícita (409 com os preços de agora): R$ 35,90 aprovados + R$ 10,00 em dinheiro com o catálogo em R$ 45,93 gravava R$ 10,03 em
  // dinheiro que ninguém recebeu. Sem aprovação, o ajuste de até 5 centavos segue como sempre; a retomada que soma certo entra.
  if (falta !== 0 && temAprovacao && o.totalCentavosDaTela == null) throw precoMudou();
  if (falta !== 0) {
    const livres = centavos.map((c, i) => ({ c, i })).filter(({ i }) => !aprovacoes[i]);
    const maior = livres.sort((a, b) => b.c - a.c)[0];
    const cabe = maior && Math.abs(falta) <= 5 && maior.c + falta > 0;
    if (cabe) centavos[maior.i] += falta;
    else if (temAprovacao) throw precoMudou();
    else
      throw new BadRequestException(
        `A soma dos pagamentos (${(soma / 100).toFixed(2)}) não bate com o total (${(o.totalCent / 100).toFixed(2)}).`,
      );
  }
  return { centavos, aprovacoes, foraAutorizadoPor };
}
