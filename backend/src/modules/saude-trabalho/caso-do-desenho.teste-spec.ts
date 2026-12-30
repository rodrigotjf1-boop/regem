import type { PapelMandado } from '../pacote-contador/pacote-avulso.service';
import type { CasoLido, OCaso } from './acidentes.leitura';
import { prazosDoAcidente, quandoPergunto, type Caso } from './contas-do-acidente';
import { HOJE_DO_DESENHO } from './equipe-do-desenho.teste-spec';
import { CASO_DO_DESENHO } from './loja-do-desenho.teste-spec';

// O CASO DO DESENHO como a leitura o devolve, sem banco: a Bia, na segunda, 22/02, às 21:40, na Loja Centro.

export const FUSO = 'America/Sao_Paulo';
/** A hora na loja (Brasília). */
export const em = (dia: string, h: string): Date => new Date(`${dia}T${h}:00-03:00`);
const DIA = CASO_DO_DESENHO.dia;
const HOJE = HOJE_DO_DESENHO;
/** A ficha antes das três perguntas. */
export const NADA: Partial<Caso> = { onde: null, fazia: null, viu: null, parte: null, atendida: null, atendidaOnde: null, atendidaHora: null };

export const papel = (muda: Partial<PapelMandado> = {}): PapelMandado => ({
  id: 'p1', pessoaId: 'c1', nome: 'Célia Contadora', situacao: 'mandado', frase: null, mandadoEm: em(HOJE, '10:20').toISOString(), em: em(HOJE, '10:19').toISOString(), porNome: 'Paula',
  valeAte: '2027-03-05', vale: true, parado: null, abriuEm: null, recebeuEm: null, pediuOutroEm: null, ...muda,
});
export interface Muda {
  caso?: Partial<Caso>;
  lido?: Partial<CasoLido>;
  resto?: Partial<OCaso>;
  hoje?: string;
  fora?: { primeiroDia: string; dias: number } | null;
  papeis?: PapelMandado[];
}
export function oCaso({ caso: c, lido, resto, hoje = HOJE, fora = null, papeis = [] }: Muda = {}): OCaso {
  const chegou = papeis.find((p) => p.mandadoEm)?.mandadoEm ?? null;
  const caso: Caso = { ...CASO_DO_DESENHO, mandadoEm: chegou ? new Date(chegou) : null, ...c };
  const prazos = prazosDoAcidente(caso.dia, fora, []);
  const x: CasoLido = {
    id: 'a1', caso, pessoa: { id: 'bia', nome: 'Bia', funcao: 'Auxiliar de cozinha', funcaoId: 'f', loja: 'centro' }, loja: { id: 'centro', nome: 'Loja Centro', fuso: FUSO, hoje, aberta: true }, prazos,
    pergunto: caso.mandadoEm && !caso.numero ? quandoPergunto(caso.mandadoEm, prazos.comunicar, [], FUSO) : null, afastamento: fora && { id: 'af1', ...fora }, aberto: { em: em(DIA, '21:52'), por: 'Marina' }, abriu: 'marina',
    mudouEm: em(HOJE, '08:40'), numeroAnotado: caso.numero ? { em: em(HOJE, '16:00'), por: 'Paula' } : null, entendido: null, desfeito: null, papeis, versao: 'v', ...lido,
  };
  return {
    x, horas: { sabe: true, minutos: 278, entrouEm: em(DIA, '16:02').getTime(), pausaMin: 60, saiuEm: null }, peca: { nome: 'Luva térmica', comArtigo: 'a luva térmica', entregueEm: '2026-11-04' },
    fotos: [{ id: 'f1', em: em(DIA, '22:10'), por: 'Marina' }], acoes: [], afastamentos: [], quemRecebe: { pessoas: [{ id: 'c1', nome: 'Célia Contadora' }], impede: null },
    telefoneDoContador: '(11) 5555-0100', loja: null, ...resto,
  };
}
