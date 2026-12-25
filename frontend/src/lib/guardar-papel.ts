// O QUE VAI NA CONTA E NO "GUARDAR" DO LEITOR DE DOCUMENTOS (LD2; protótipo `mockups/regem-leitor-de-documentos.html`). Puro,
// conferido por `npm run check:leitor` contra o que cada porta do servidor lê (V158).
//
// De onde o papel veio decide o corpo: o papel novo diz a loja e o tipo; o que renova e o aditivo dizem o papel de que são; o da
// caixa do presidente já tem a loja e o arquivo no servidor; o que já está guardado só leva o id. A data que decide sai dos campos
// do papel e nunca vai à parte.
import type { FichaDoPapel, GuardarComFicha, PapelMandado, PapelSuspeito, PedidoDaConta } from './api-leitor';

/** Um papel que já está guardado. */
export type PapelDeOrigem = { id: string; nome: string; tipo: string; unidadeId: string; loja: string; mime: string | null };

export type OrigemDaLeitura =
  /** "Guardar um papel": a loja do filtro ou o item de "O que esta loja precisa ter". */
  | { de: 'novo'; unidadeId?: string; tipo?: string }
  /** "Já renovei": o papel novo toma o lugar deste. */
  | { de: 'renova'; papel: PapelDeOrigem }
  /** O aditivo, que mora dentro do contrato. */
  | { de: 'aditivo'; papel: PapelDeOrigem }
  /** O que a gerência mandou ao presidente. */
  | { de: 'mandado'; mandado: PapelMandado }
  /** "Ler agora" e, com `corrigir`, só mudar os campos do papel que já está aqui. */
  | { de: 'papel'; papel: PapelDeOrigem; leitura: FichaDoPapel; corrigir: boolean };

// As mesmas listas do servidor (`leitor.regras.ts`), para a gaveta do papel saber que caminhos ele tem.
const CONTAS_DE_CONSUMO = ['conta_luz', 'conta_agua', 'conta_gas'];
export const ehContaDeConsumo = (tipo: string): boolean => CONTAS_DE_CONSUMO.includes(tipo);
/** O auto se resolve e a conta é do mês: nenhum dos dois tem papel novo no lugar. */
export const semPapelNovo = (tipo: string): boolean => tipo === 'auto_infracao' || ehContaDeConsumo(tipo);
export const aceitaAditivo = (tipo: string): boolean => ['aluguel', 'seguro', 'convencao'].includes(tipo);

/** O que não está escrito no papel. */
export type MaisDoPapel = { nome: string; quemCuidaId: string; quemAbre: 'loja' | 'presidente'; observacao: string };
export const SEM_MAIS: MaisDoPapel = { nome: '', quemCuidaId: '', quemAbre: 'loja', observacao: '' };

/** De que papel é a conta. A ficha e a folga entram por cima, a cada campo mudado. */
export function pedidoDaConta(o: OrigemDaLeitura, q: { unidadeId: string; tipo: string; sha256: string | null }): PedidoDaConta {
  if (o.de === 'papel') return { papelId: o.papel.id };
  const arquivo = q.sha256 ? { sha256: q.sha256 } : {};
  if (o.de === 'aditivo') return { unidadeId: o.papel.unidadeId, aditivoDe: o.papel.id, ...arquivo };
  return { unidadeId: q.unidadeId, tipo: q.tipo, ...arquivo };
}

const semVazios = <T extends Record<string, string>>(campos: T): Partial<T> => Object.fromEntries(Object.entries(campos).filter(([, v]) => v.trim())) as Partial<T>;

/** Os campos do "Guardar". O papel que já está guardado não passa por aqui: quem grava a ficha dele é outra porta. */
export function camposDoGuardar(
  o: Exclude<OrigemDaLeitura, { de: 'papel' }>,
  q: {
    unidadeId: string;
    tipo: string;
    folgaDias: number | undefined;
    mais: MaisDoPapel;
    /** Só o presidente escolhe quem abre, e só no papel que o gerente também pode ver. */
    escolheQuemAbre: boolean;
    /** A resposta de "Já tem a conta deste mês. Trocar?"; `null` = ninguém perguntou. */
    trocarConta: boolean | null;
  },
): GuardarComFicha {
  const comum: GuardarComFicha = {
    ...(q.folgaDias === undefined ? {} : { folgaDias: String(q.folgaDias) }),
    ...(q.trocarConta === null ? {} : { trocarConta: q.trocarConta ? 'true' : 'false' }),
  };
  // Na renovação, o nome, quem cuida e quem abre vêm do papel anterior.
  if (o.de === 'renova') return { unidadeId: o.papel.unidadeId, tipo: o.papel.tipo, renovaDe: o.papel.id, ...comum };
  const { nome, quemCuidaId, observacao } = q.mais;
  const dito = semVazios({ nome: nome.trim(), quemCuidaId, observacao: observacao.trim() });
  if (o.de === 'aditivo') return { unidadeId: o.papel.unidadeId, aditivoDe: o.papel.id, ...dito, ...comum };
  const abre = q.escolheQuemAbre ? { quemAbre: q.mais.quemAbre } : {};
  if (o.de === 'mandado') return { mandadoId: o.mandado.id, tipo: q.tipo, ...dito, ...abre, ...comum };
  return { unidadeId: q.unidadeId, tipo: q.tipo, ...dito, ...abre, ...comum };
}

/** O papel suspeito entra à parte, sem data, sem campos e sem conta — nunca no lugar de outro. */
export function camposDoSuspeito(o: Exclude<OrigemDaLeitura, { de: 'papel' }>, unidadeId: string, r: Pick<PapelSuspeito, 'tipo' | 'numero' | 'orgao'>): GuardarComFicha {
  return {
    ...(o.de === 'mandado' ? { mandadoId: o.mandado.id } : { unidadeId }),
    tipo: r.tipo,
    ...semVazios({ numero: r.numero ?? '', orgao: r.orgao ?? '' }),
    suspeito: 'true',
  };
}
