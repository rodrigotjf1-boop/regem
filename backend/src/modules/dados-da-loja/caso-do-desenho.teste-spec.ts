import { instanteDoRelogio } from '../../common/relogio-no-fuso';
import type { CasoComConta, CasoLido } from './caso-lido';
import { noDesenho } from './prototipo.teste-spec';
import { Alcance, OQueHouve, SEM_ALCANCE, prazosDoCaso, situacaoDoCaso } from './vazamento.regras';

// SÓ PARA AS SPECS: o caso de vazamento do próprio desenho (`mockups/regem-dados-da-loja.html`), no formato em que o servidor o lê. Sem banco.

/** O "hoje" do desenho: quarta, 19/05/2027. */
export const HOJE = noDesenho<string>('HOJE');
const SP = 'America/Sao_Paulo';
type VazDoDesenho = Record<'foi' | 'soube' | 'fechou', [string, string]> & { clientes: number; conversas: number; saude: number; avisou: string; perdidos: number };
export const VAZ = noDesenho<VazDoDesenho>('VAZ');
/** `['2027-05-18', '21:50']`, no relógio da loja. */
export const quando = ([dia, hora]: readonly string[]): Date => instanteDoRelogio(`${dia}T${hora}`, SP)!;

/** O alcance do desenho: o que o acesso de quem usava mostrava. */
export const ALCANCE: Alcance = { ...SEM_ALCANCE, grupos: ['clientes', 'conversas'], clientes: VAZ.clientes, conversas: VAZ.conversas, saude: VAZ.saude };
/** O celular furtado do desenho. Quem usava não tinha PIN, e o aparelho não era pareado: por isso são cinco passos. */
export function umCaso(d: Partial<CasoLido> = {}, hoje = HOJE, feriados: string[] = []): CasoComConta {
  const c: CasoLido = {
    id: 'c1', tenantId: 'e1', numero: 52, versao: 1, lojaId: 'norte', loja: 'Loja Norte', fuso: SP, oQue: 'aparelho', aparelho: 'celular', como: 'furtado', descricao: null,
    foiEm: quando(VAZ.foi), soubeEm: quando(VAZ.soube), soubeDia: VAZ.soube[0], usavaId: 'paulo', usavaNome: 'Paulo Lima', usavaPin: null, equipamentoId: null, equipamentoNome: null, equipamentoTipo: null,
    whatsappNele: true, fotosNele: null, alcance: ALCANCE, respostas: {}, decisao: null, decididoDia: null, decididoPor: null, decididoPorNome: null, motivo: null, quemAjudou: null,
    avisouPessoasDia: null, receberam: null, avisouPor: null, avisouAnpdDia: null, anpdNumero: null, declarouDia: null, completouDia: null, criadoPor: 'nilo', criadoPorNome: 'Nilo Prado',
    criadoEm: quando(VAZ.soube), ...d,
  };
  const prazos = prazosDoCaso(c, feriados);
  return { ...c, hoje, prazos, situacao: situacaoDoCaso(c, prazos, hoje) };
}
/** Um caso sem aparelho: os dados e a conta são de quem abriu. */
export const semAparelho = (oQue: OQueHouve, d: Partial<CasoLido> = {}): CasoComConta =>
  umCaso({ oQue, aparelho: null, como: null, usavaId: null, usavaNome: null, whatsappNele: null, alcance: SEM_ALCANCE, ...d });
/** As pessoas e a ANPD avisadas, como no terceiro momento do desenho. */
export const AVISADO: Partial<CasoLido> = {
  decisao: 'avisar', decididoDia: VAZ.avisou, decididoPor: 'eu', decididoPorNome: 'Paulo Reis', quemAjudou: 'Dr. Reis', avisouPessoasDia: VAZ.avisou, avisouAnpdDia: VAZ.avisou,
  receberam: VAZ.clientes - VAZ.perdidos, avisouPor: 'whatsapp',
};
