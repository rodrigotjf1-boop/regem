import { BadRequestException } from '@nestjs/common';
import { createHash } from 'node:crypto';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A CHAVE DA TENTATIVA DE CADASTRO DE UM EQUIPAMENTO — EDGE-R1-130 (auditoria do Edge, PDF 345cb252, 07/12/2026; V149).
//
// "Novo equipamento" gravava e a resposta se perdia (rede da loja, aba que dormiu): o formulário mostrava o erro e liberava
// "Cadastrar equipamento"; a pessoa mandava de novo os MESMOS valores e nasciam DOIS terminais ativos, cada um com o seu token.
// Agora a tela manda uma chave por intenção (a mesma até a resposta chegar, também depois de recarregar —
// `frontend/src/lib/intencao-pendente.ts`). O id do equipamento sai dela (`uuidDeChave('equipamento', empresa, pessoa, chave)` —
// tabela que sincroniza: id pela chave, sem índice novo, V42/V149), e a INTENÇÃO (o pedido inteiro, normalizado) fica gravada
// na trilha do cadastro, na MESMA transação. O reenvio com a mesma chave e o mesmo pedido devolve o que a 1ª fez (o equipamento e
// o token, que só aparece no cadastro); com outro pedido, 409 com o gravado; revogado depois, 409 próprio. Dois cadastros de
// verdade com o mesmo nome (duas chaves) seguem sendo dois equipamentos.

const FORMA_DA_CHAVE = /^[A-Za-z0-9_-]{8,100}$/;

/** A chave da tentativa, se veio (sem chave = como sempre: cada envio é um cadastro); fora do formato → 400. */
export function lerChaveDoCadastro(v: unknown): string | null {
  if (v === undefined || v === null || v === '') return null;
  if (typeof v !== 'string' || !FORMA_DA_CHAVE.test(v.trim()))
    throw new BadRequestException('A chave do cadastro do equipamento veio fora do formato: recarregue a tela e cadastre de novo.');
  return v.trim();
}

/**
 * Os campos do pedido de cadastro que formam a intenção — TODOS os do `CreateEquipamentoDto` menos a própria chave (V149: a
 * repetição compara todo campo que a tela deixa escolher). O spec confere esta lista contra o DTO: campo novo no DTO entra aqui.
 */
export const CAMPOS_DA_INTENCAO = [
  'tipo',
  'nome',
  'unidadeId',
  'mac',
  'escopo',
  'papel',
  'fazCupom',
  'fazProducao',
  'setorId',
  'conexao',
  'host',
  'porta',
  'dispositivo',
  'largura',
  'codepage',
  'setoresAtendidos',
  'padrao',
  'formaProducao',
  'impressoraPadraoId',
  'imprimeAoAvancar',
  'imprimeNoStatus',
  'impressoraDestinoId',
  'pdvMainId',
  'estacaoId',
] as const;

/** Um valor na forma de comparar: texto sem as pontas, vazio = ausente, id sem maiúsculas, lista de ids em ordem. */
function normal(campo: string, v: unknown): unknown {
  if (v === undefined || v === null) return undefined;
  if (typeof v === 'string') {
    const t = v.trim();
    if (!t) return undefined;
    return /Id$/.test(campo) ? t.toLowerCase() : t;
  }
  if (Array.isArray(v)) {
    const ids = [...new Set(v.map((x) => String(x ?? '').trim().toLowerCase()).filter(Boolean))].sort();
    return ids.length ? ids : undefined;
  }
  return v;
}

/** A intenção do pedido de cadastro: o sha256 do pedido normalizado (as chaves em ordem; o ausente fica fora). */
export function intencaoDoCadastro(dto: Record<string, unknown>): string {
  const o: Record<string, unknown> = {};
  for (const campo of CAMPOS_DA_INTENCAO) {
    const v = normal(campo, (dto as any)?.[campo]);
    if (v !== undefined) o[campo] = v;
  }
  return createHash('sha256').update(JSON.stringify(o)).digest('hex');
}
