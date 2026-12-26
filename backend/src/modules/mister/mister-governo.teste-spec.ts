// O que as specs das certidões e das caixas no Mister usam em comum (fase G3): uma empresa inventada, montada com as contas e as frases da tela.
import { PROCURACAO, type CaixaDeAgora, type Ultima } from '../governo/caixas.leitura';
import { contaDaCaixa, type Caixa } from '../governo/caixas.regras';
import { idDaCertidao, paraAFrase, type Certidao } from '../governo/certidoes.leitura';
import { contaDaCertidao, ehDaEmpresa, situacaoDoQueDepende, type Modo, type TipoDeCertidao } from '../governo/certidoes.regras';
import type { PublicacaoNoRetrato, RetratoDoGoverno } from '../governo/governo.retrato';
import { DE_FABRICA, folgasDe, modoDosAjustes, quemOlhaDe } from '../governo/governo-ajustes.service';
import type { Tarefa } from '../governo/governo-tarefas.service';

/** Terça-feira, com o recesso da Justiça já começado. */
export const HOJE = '2026-12-22';
export const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const EMPRESA = uuid(6001);
export const PAULO = uuid(6002);
export const LOJA = { id: uuid(6003), nome: 'Loja Norte' };
/** Um horário de Brasília. */
export const as = (dia: string, hhmm = '09:00') => new Date(`${dia}T${hhmm}:00-03:00`);

export type EstadoDaCertidaoDeTeste = {
  papel?: { emitidaEm: string; valeAte: string } | null;
  pendencia?: { dia: string; motivo: string } | null;
  andamento?: { desde: string; ate: string } | null;
  dependeAte?: string | null;
  modo?: Modo;
  loja?: { id: string; nome: string };
};
export const idDa = (tipo: TipoDeCertidao, loja: { id: string } = LOJA): string => idDaCertidao(EMPRESA, tipo, ehDaEmpresa(tipo) ? null : loja.id);

export function certidaoDeTeste(tipo: TipoDeCertidao, e: EstadoDaCertidaoDeTeste = {}, hoje = HOJE): Certidao {
  const loja = ehDaEmpresa(tipo) ? null : { ...(e.loja ?? LOJA), hoje };
  const documento: Certidao['documento'] = e.papel
    ? {
        ...e.papel, id: uuid(6100), numero: 'ABCD.1234', resultado: tipo === 'fgts' ? null : 'negativa', cnpjConferido: true,
        arquivo: 'certidao.pdf', mime: 'application/pdf', guardadaEm: `${e.papel.emitidaEm}T15:00:00.000Z`, quem: 'Paulo Exemplo',
      }
    : null;
  const pendencia = e.pendencia ? { ...e.pendencia, unidadeId: null } : null;
  const andamento = e.andamento ? { ...e.andamento, quem: 'Paulo Exemplo' } : null;
  const modo = e.modo ?? modoDosAjustes(DE_FABRICA, tipo);
  const dependeAte = e.dependeAte ?? null;
  return {
    id: idDa(tipo, loja ?? LOJA), tipo, loja, hoje, versao: 1, precisa: true, liberadaEm: null, andamento, documento, pendencia, modo, dependeAte,
    conta: contaDaCertidao({ documento, pendencia: !!pendencia, modo, dependeAte, andamentoAte: andamento?.ate ?? null }, folgasDe(DE_FABRICA), hoje),
  };
}

export type UltimaDeTeste = Pick<Ultima, 'dia' | 'resultado'> & Partial<Ultima>;
/** `limpaAntes`: a última olhada em que nada ficou por abrir, antes desta. */
export function caixaDeTeste(caixa: Caixa, ultima: UltimaDeTeste | null, hoje = HOJE, limpaAntes: string | null = null): CaixaDeAgora {
  const u: Ultima | null = ultima && { prazo: null, quem: 'presidente', nome: 'Paulo Exemplo', ...ultima };
  return {
    caixa, quem: quemOlhaDe(DE_FABRICA, caixa), ultima: u, conta: contaDaCaixa(caixa, { ultima: u, limpaAntes, bcMeses: DE_FABRICA.bcMeses, procuracao: PROCURACAO }, hoje),
  };
}

export const publicacaoDeTeste = (p: Partial<PublicacaoNoRetrato> = {}): PublicacaoNoRetrato => ({
  id: uuid(6200), versao: 3, dia: '2026-12-21', tribunal: 'TRT1', tipo: 'Intimação', igual: true, nome: 'EXEMPLO ALIMENTOS LTDA', conhecida: false, ...p,
});

export const tarefaDeTeste = (t: Partial<Tarefa> = {}): Tarefa => ({
  id: uuid(6300), origem: 'caixa', origemId: uuid(6301), caixa: 'trabalho', titulo: 'Cuidar da mensagem da caixa do Ministério do Trabalho', prazo: '2026-12-30',
  responsavel: 'Paulo Exemplo', situacao: 'aberta', feitaEm: null, quemFez: null, versao: 2, criadaEm: '2026-12-15T12:00:00.000Z', ...t,
});

export type DependeDeTeste = { nome: string; ate: string; marcadaEm: string; tipos: TipoDeCertidao[] };
/** O retrato, com quem depende das certidões já contra a data de cada uma. */
export function retratoDeTeste(parte: Partial<Omit<RetratoDoGoverno, 'dependencias'>> & { dependem?: DependeDeTeste[] } = {}, hoje = HOJE): RetratoDoGoverno {
  const { dependem = [], ...r } = parte;
  const certidoes = r.certidoes ?? [];
  return {
    tenantId: EMPRESA, hoje, empresa: 'Exemplo Alimentos', contador: null, advogado: null, lojas: 1, certidoes, caixas: [], publicacoes: [], tarefas: [], domicilio: 'tem',
    ...r,
    dependencias: dependem.map((d, i) => ({
      id: uuid(6400 + i), nome: d.nome, ate: d.ate, marcadaEm: d.marcadaEm,
      itens: certidoes.filter((c) => d.tipos.includes(c.tipo)).map((c) => ({ certidaoId: c.id, ...situacaoDoQueDepende(paraAFrase(c), d.ate, hoje) })),
    })),
  };
}
