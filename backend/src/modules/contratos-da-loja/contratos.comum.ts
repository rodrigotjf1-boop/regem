import { sql } from 'drizzle-orm';
import { contratosDaLojaLigado } from '../../common/contratos-da-loja';
import { conflito, ehPresidente, linhas, proibido, type Executor } from '../contas-a-pagar/contas.comum';
import { ehSuporte, nomeDoAutor, type Autor } from '../dados-da-loja/dados.comum';

/* eslint-disable @typescript-eslint/no-explicit-any */

// As peças que os serviços dos contratos da loja dividem: a chave que liga, quem está pedindo, as recusas com o motivo em `code` e a história de
// cada contrato. Nada de regra aqui (`contratos.regras.ts`, `data-que-vale.ts`), nem de frase da gaveta (`contratos.gavetas.ts`).

export { UUID, conflito, cortar, ehPresidente, linhas, listaPg, naoAchei, proibido, recusar, repetiuChave, type Executor } from '../contas-a-pagar/contas.comum';
export { nomeDoAutor, type Autor } from '../dados-da-loja/dados.comum';

export const TEXTOS = {
  desligada: 'Os contratos da loja ainda não estão ligados nesta conta.',
  soPresidente: 'Só o presidente e o C&O fazem isto.',
  soDaLoja: 'Os contratos são da loja. O suporte da DMS não vê nem mexe.',
  naoAchei: 'Contrato não encontrado.',
  mudou: 'Este contrato mudou enquanto você olhava. Veja como ele está agora e tente de novo.',
  outraCoisa: 'Este envio já tinha sido usado para outra coisa. Atualize a tela e tente de novo.',
  ajustesMudaram: 'Os ajustes mudaram enquanto você olhava. Veja como estão agora e salve de novo.',
  escolhaALoja: 'Escolha a loja, ou diga que vale para todas.',
  naoCabe: 'Isto não cabe neste contrato.',
  jaEncerrado: 'Este contrato já está encerrado.',
  naoEncerrado: 'Este contrato não está encerrado.',
  semDataNoPapel: 'Escolha a data que está no papel.',
  comecoDepois: 'O começo não pode ser depois do fim.',
  mesDoIndice: 'O índice de 12 meses vai até o mês antes do boleto, no máximo.',
  mesDoBoleto: 'O mês do boleto não pode ser depois do mês que vem.',
  quedaAFrente: 'A queda não pode ser depois de agora.',
  quedaIgual: 'A hora em que caiu e a hora em que voltou são a mesma.',
  quedaRepetida: 'Já há uma queda anotada neste dia, nesta hora.',
  muitasQuedas: 'Este contrato já tem 60 quedas anotadas neste mês, que é o máximo.',
  jaTirada: 'Esta queda já saiu da lista.',
  certificadoVencido: 'Este certificado já venceu. Peça um novo.',
  fornecedorDeFora: 'Escolha a empresa na lista dos fornecedores.',
  papelDeOutro: 'Este papel já está em outro contrato.',
  papelSoLojaCerta: 'O papel fica guardado em Vencimentos, na loja dele. Escolha a loja.',
  semNome: 'Dê um nome ao contrato.',
} as const;

/** Toda porta confere antes de ler o corpo e o banco: desligada, nada é lido nem gravado, e Vencimentos continua como sempre. */
export function exigirLigada(): void {
  if (!contratosDaLojaLigado()) throw conflito(TEXTOS.desligada, 'CONTRATOS_DESLIGADOS');
}
/** A sessão de suporte da DMS entra em outras telas como gerência; aqui, não. */
export function exigirDaLoja(u: { categoria: string }): void {
  if (ehSuporte(u)) throw proibido(TEXTOS.soDaLoja, 'SO_DA_LOJA');
}
/** CX-13: o aluguel, o seguro, a marca, a exclusividade e todo valor são do presidente e do C&O. */
export function exigirPresidente(u: { categoria: string }): void {
  exigirDaLoja(u);
  if (!ehPresidente(u)) throw proibido(TEXTOS.soPresidente, 'SO_PRESIDENTE');
}

/** A falha em uma linha, para o log: o código e a mensagem do banco. Os valores da consulta, que o Drizzle põe na mensagem dele, nunca vão. */
export const emUmaLinha = (e: any): string => {
  const erro = e?.cause ?? e;
  return `${erro?.code ? `[${erro.code}] ` : ''}${String(erro?.message ?? erro).split('\n')[0].slice(0, 200)}`;
};

/** Uma gravação por vez em cada contrato, até o fim da transação. Sempre a PRIMEIRA instrução dela: o contrato lido do papel ainda não tem linha para travar. */
export async function pegarAVez(tx: Executor, tenantId: string, contratoId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`contrato-loja:${tenantId}:${contratoId}`}, 0))`);
}

// ─── A história de cada contrato ──────────────────────────────────────────────────────

export type AcaoDoContrato =
  | 'guardou' | 'mudou' | 'conferiu' | 'corrigiu_data' | 'anotou_boleto' | 'desfez_boleto' | 'fez_conta' | 'anotou_queda' | 'tirou_queda'
  | 'certificado' | 'lembrete' | 'mandou_recado' | 'mandou_pasta' | 'baixou_pasta' | 'encerrou' | 'voltou';

/** O detalhe da história: escolha fechada, número e dia. Valor em reais e texto livre nunca entram. */
export type DetalheDaHistoria = Readonly<Record<string, string | number | boolean | null | readonly string[]>>;

export async function anotar(ex: Executor, quem: Autor, contratoId: string, acao: AcaoDoContrato, detalhe: DetalheDaHistoria = {}): Promise<void> {
  await ex.execute(sql`
    insert into contrato_loja_evento (tenant_id, contrato_id, acao, detalhe, por, por_nome)
    values (${quem.tenantId}::uuid, ${contratoId}::uuid, ${acao}, ${JSON.stringify(detalhe)}::jsonb, ${quem.colaboradorId}::uuid, ${nomeDoAutor(quem)})`);
}

export interface EventoLido {
  acao: AcaoDoContrato;
  detalhe: Record<string, any>;
  quem: string | null;
  em: Date;
}
const ULTIMOS = 40;
/** O que aconteceu com o contrato, do mais novo para o mais antigo. */
export async function lerHistoria(ex: Executor, tenantId: string, contratoId: string): Promise<EventoLido[]> {
  const r = linhas(
    await ex.execute(sql`
      select acao, detalhe, por_nome as quem, criado_em as em from contrato_loja_evento
       where tenant_id = ${tenantId}::uuid and contrato_id = ${contratoId}::uuid order by ordem desc limit ${ULTIMOS}`),
  );
  return r.map((l) => ({ acao: l.acao, detalhe: l.detalhe ?? {}, quem: l.quem ?? null, em: new Date(l.em) }));
}

// ─── Os ajustes ────────────────────────────────────────────────────────────────────────

export type AjusteDosContratos = { primeiroAviso: 90 | 60 | 30; conferirReajuste: boolean };
export const AJUSTE_DE_FABRICA: AjusteDosContratos = { primeiroAviso: 90, conferirReajuste: true };
/** `versao` 0: a empresa ainda não mudou nada, e valem os de fábrica. */
export async function lerAjuste(ex: Executor, tenantId: string): Promise<{ ajuste: AjusteDosContratos; versao: number }> {
  const [l] = linhas(
    await ex.execute(sql`select primeiro_aviso as "primeiroAviso", conferir_reajuste as "conferirReajuste", versao from contrato_loja_ajuste where tenant_id = ${tenantId}::uuid`),
  );
  if (!l) return { ajuste: AJUSTE_DE_FABRICA, versao: 0 };
  return { ajuste: { primeiroAviso: Number(l.primeiroAviso) as AjusteDosContratos['primeiroAviso'], conferirReajuste: l.conferirReajuste !== false }, versao: Number(l.versao) };
}
