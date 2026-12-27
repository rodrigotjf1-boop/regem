// O EXTRATO DO BANCO, conta por conta (Financeiro › Banco e repasses): o que foi importado, os dias que faltam e se a conciliação do mês foi
// fechada. O que a pessoa marcou como "não é da loja" fica de fora e é contado. O Regem não guarda o arquivo que veio do banco, e a descrição
// de cada movimento é a mascarada: quem escreve o arquivo do pacote parte destes movimentos.
import { sql } from 'drizzle-orm';
import { EM_BANCO } from '../../agenda-obrigacoes/agenda-na-tela';
import { lerTrechos } from '../../conciliacao/conciliacao.fontes';
import { conciliacaoDisponivel, semExtrato } from '../../conciliacao/conciliacao.regras';
import type { ContaDoBanco, FatosExtrato } from '../pacote.fatos';
import { diasEntre, primeiroDiaDoMes, somarDias, ultimoDiaDoMes } from '../pacote.prazos';
import { inteiro, ligada, linhas, lojaDe, naoLigada, SEM_LOJA, texto, type Executor, type Lida, type Recorte } from './comum';

export type MovimentoDoBanco = { id: string; contaId: string; dia: string; centavos: number; descricao: string };
/** `banco` é o código do banco, como veio no arquivo; `final`, os últimos números da conta. */
export type ContaComMovimentos = { id: string; banco: string; final: string; movimentos: MovimentoDoBanco[] };

export async function lerExtrato(ex: Executor, r: Recorte): Promise<Lida<FatosExtrato, ContaComMovimentos[]>> {
  const [de, ate] = [primeiroDiaDoMes(r.mes), ultimoDiaDoMes(r.mes)];
  const lidas = linhas(await ex.execute(sql`
    select id::text as id, unidade_id::text as loja, banco, final from banco_conta where tenant_id = ${r.tenantId}::uuid order by criado_em, id`))
    .map((x) => ({ id: String(x.id), unidadeId: String(x.loja), loja: lojaDe(r, x.loja), banco: texto(x.banco) ?? '', final: texto(x.final) ?? '' }));
  if (!lidas.length) return naoLigada('Nenhum extrato foi importado no Regem', EM_BANCO);

  const movimentos = linhas(await ex.execute(sql`
    select id::text as id, conta_id::text as conta, data::text as dia, valor_centavos::bigint as centavos, descricao, situacao = 'nao_e_da_loja' as fora
      from banco_lancamento
     where tenant_id = ${r.tenantId}::uuid and data between ${de}::date and ${ate}::date and retificado_em is null and situacao <> 'esperado'
     order by data, criado_em, id`)).map((m) => ({
    id: String(m.id), contaId: String(m.conta), dia: String(m.dia), centavos: inteiro(m.centavos), descricao: texto(m.descricao) ?? '', fora: !!m.fora,
  }));
  // A conta da loja excluída antes do mês só aparece se ainda se mexeu nele: cobrar o extrato dela seria pedir o que não existe.
  const contas = lidas.filter((x) => x.loja.id !== SEM_LOJA.id || movimentos.some((m) => m.contaId === x.id));
  const trechos = await lerTrechos(ex, r.tenantId);
  const fechada = conciliacaoDisponivel()
    ? { fechada: linhas(await ex.execute(sql`
        select 1 from conciliacao_fechamento where tenant_id = ${r.tenantId}::uuid and mes = ${de}::date and reaberto_em is null limit 1`)).length > 0 }
    : null;

  /** Os dias do mês que nenhum extrato da loja cobre, um a um. */
  const semDia = (lojaId: string): string[] =>
    semExtrato(trechos.get(lojaId) ?? [], de, ate).flatMap((t) => Array.from({ length: diasEntre(t.de, t.ate) + 1 }, (_, i) => somarDias(t.de, i)));
  const daConta = (lojaId: string): Pick<ContaDoBanco, 'ate' | 'faltam'> => {
    const faltam = semDia(lojaId);
    const cobertos = Array.from({ length: diasEntre(de, ate) + 1 }, (_, i) => somarDias(de, i)).filter((d) => !faltam.includes(d));
    return { faltam, ate: cobertos[cobertos.length - 1] ?? null };
  };

  const comMovimentos = contas.map((x): ContaComMovimentos => ({
    id: x.id, banco: x.banco, final: x.final, movimentos: movimentos.filter((m) => m.contaId === x.id && !m.fora).map(({ fora: _fora, ...m }) => m),
  }));
  return ligada({
    conciliacao: fechada,
    contas: [
      ...contas.map((x, i): ContaDoBanco => ({
        id: x.id, nome: contas.filter((y) => y.loja.id === x.loja.id).length > 1 && x.final ? `${x.loja.nome}, conta final ${x.final}` : x.loja.nome,
        final: x.final || null, lojaId: x.loja.id, ...daConta(x.unidadeId), movimentos: comMovimentos[i].movimentos.length,
        foraDaLoja: movimentos.filter((m) => m.contaId === x.id && m.fora).length,
      })),
      // A loja que nunca teve um extrato importado também entra: falta o mês inteiro dela.
      ...r.lojas.filter((l) => !contas.some((x) => x.loja.id === l.id)).map((l): ContaDoBanco => ({
        id: `loja:${l.id}`, nome: l.nome, final: null, lojaId: l.id, ...daConta(l.id), movimentos: 0, foraDaLoja: 0,
      })),
    ],
  }, comMovimentos);
}
