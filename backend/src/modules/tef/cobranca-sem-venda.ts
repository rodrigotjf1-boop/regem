import { ConflictException } from '@nestjs/common';
import { sql } from 'drizzle-orm';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A COBRANÇA SEM VENDA GRAVADA NÃO SE ADIVINHA (auditoria do Financeiro, rodada 12 — FIN-R10-01 e FIN-R12-01/02; decisão do coordenador,
// a recomendada). Desde a mig 535 toda cobrança nasce com a venda e a parcela (`chave_venda`, `parcela`); a sem venda gravada é a de
// antes dela (medido na nuvem em 01/12: `pagamento_tef` com ZERO linhas — não existe nenhuma) ou a de uma aba do PDV antigo (a chave
// sem parcela). Cada rodada tentou ADIVINHAR a venda dessa cobrança (pelo valor, pelo operador, pela janela de 12 h) e a auditoria sempre
// achou outra combinação: a aprovação antiga solta quando a outra aba fechava em dinheiro; a "usar" que pegava a candidata de outra
// venda; o corte em 10; o vínculo que gravava a comanda de uma venda na linha adotada por outra. A regra agora é UMA, aqui, para todos
// os caminhos:
//  I1. nada cria cobrança sem venda (`TEF_TELA_ANTIGA`);
//  I2. a sem venda nunca entra em venda nenhuma (o auto-vínculo, a aprovação mandada, o vínculo depois — só a da chave desta venda);
//  I3. enquanto existir uma APTA sem venda da loja (V4: da loja OU sem loja), de qualquer operador e de qualquer idade, criar cobrança e
//      fechar venda param (`TEF_COBRANCA_SEM_VENDA`) até um gestor conferir no painel TEF (estornar na maquininha e marcar cancelada).
// Sem dado real, o bloqueio não custa nada à operação; com dado, ninguém adivinha — quem pode conferir, confere.

/** O caminho do painel TEF no menu (V65 — conferido em `frontend/src/components/app-shell/shell.tsx`). */
export const CAMINHO_DO_PAINEL_TEF = 'Financeiro › TEF / maquininha';

/** I1: a criação sem a venda e a parcela (a aba do PDV antigo) — nada gravado, a tela atualiza e recebe de novo. */
export function telaAntiga(): ConflictException {
  return new ConflictException({
    message: 'Esta tela está desatualizada: atualize a página (F5) e receba de novo. Nada foi cobrado.',
    code: 'TEF_TELA_ANTIGA',
  });
}

/**
 * I3: as cobranças APTAS (pendente, processando, aprovada) sem venda gravada e sem venda ligada da loja — da loja OU sem loja (V4); sem
 * loja informada, as da empresa toda. TODAS, sem limite: o gestor confere cada uma.
 */
export async function cobrancasSemVenda(exec: any, o: { tenantId: string; unidadeId: string | null }): Promise<any[]> {
  const r: any = await exec.execute(sql`
    select id::text as id, round(valor * 100)::int as c, forma, status, criado_em, nsu, autorizacao, bandeira, unidade_id::text as loja
      from pagamento_tef
     where tenant_id = ${o.tenantId} and chave_venda is null and comanda_id is null
       and status in ('pendente', 'processando', 'aprovado')
       ${o.unidadeId ? sql`and (unidade_id = ${o.unidadeId} or unidade_id is null)` : sql``}
     order by criado_em, id`);
  return (r.rows ?? r).map((x: any) => ({
    id: x.id,
    valor: Number(x.c) / 100,
    forma: x.forma,
    status: x.status,
    criadoEm: x.criado_em,
    nsu: x.nsu ?? null,
    autorizacao: x.autorizacao ?? null,
    bandeira: x.bandeira ?? null,
  }));
}

/**
 * I3: para a criação de cobrança e o fechamento da venda (os DOIS caminhos do `vendaBalcao`) enquanto houver cobrança apta sem venda da
 * loja. 409 `TEF_COBRANCA_SEM_VENDA` com TODAS no `details` — nada gravado; os itens continuam na tela. Na transação de quem chama (V136).
 */
export async function exigirSemCobrancaSemVenda(exec: any, o: { tenantId: string; unidadeId: string | null }): Promise<void> {
  const lista = await cobrancasSemVenda(exec, o);
  if (!lista.length) return;
  const brl = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const quais = lista.map((x) => `${brl(x.valor)}${x.nsu ? ` (NSU ${x.nsu})` : ''}`).join(', ');
  throw new ConflictException({
    message: `Há ${lista.length > 1 ? `${lista.length} cobranças` : 'cobrança'} na maquininha de antes da atualização do sistema, sem venda ligada: ${quais}. Um gestor confere em ${CAMINHO_DO_PAINEL_TEF} (estorna na maquininha e marca cancelada) antes de seguir. Os itens continuam na tela; nada foi cobrado nem gravado.`,
    code: 'TEF_COBRANCA_SEM_VENDA',
    details: { cobrancas: lista, painel: CAMINHO_DO_PAINEL_TEF },
  });
}
