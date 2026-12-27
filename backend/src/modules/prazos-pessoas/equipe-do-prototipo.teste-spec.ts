import { somarDias } from '../../common/data';
import { prazosDaExperiencia } from '../contrato/experiencia';
import type { ItemDigitado } from './convencao';
import { folgasPelaEscala, type Impedimentos } from './ferias';
import { NADA_FEITO, SEM_RESPOSTAS, type ConvencaoDosPrazos, type ExperienciaDela, type LojaDosPrazos, type PessoaDosPrazos, type RegrasDaLista, type SituacaoDoPrazo } from './linhas-dos-prazos';

// A EQUIPE DO PROTÓTIPO (`GENTE`, em `mockups/regem-prazos-das-pessoas.html`): as mesmas pessoas, inventadas, no mesmo dia. É com ela que as
// contas do servidor são provadas contra as do desenho. Não é um arquivo de teste: as specs o usam.

export const HOJE = '2026-12-28';

/** Os feriados do Rio até o fim de 2027, com os nomes do desenho. */
export const FERIADOS: ReadonlyMap<string, string> = new Map([
  ['2027-01-01', 'Ano-Novo'], ['2027-01-20', 'São Sebastião'], ['2027-02-09', 'terça de Carnaval'], ['2027-03-26', 'Sexta-feira Santa'],
  ['2027-04-21', 'Tiradentes'], ['2027-04-23', 'São Jorge'], ['2027-05-01', 'Dia do Trabalho'], ['2027-09-07', 'Independência'],
  ['2027-10-12', 'Nossa Senhora Aparecida'], ['2027-11-02', 'Finados'], ['2027-11-15', 'República'], ['2027-11-20', 'Consciência Negra'],
  ['2027-12-25', 'Natal'],
]);
export const FERIADOS_DA_CIDADE = ['2027-01-20', '2027-02-09', '2027-04-23'];

export const CENTRO: LojaDosPrazos = { id: 'centro', nome: 'Loja Centro', hoje: HOJE, feriados: FERIADOS, feriadosDaCidade: FERIADOS_DA_CIDADE };
export const NORTE: LojaDosPrazos = { ...CENTRO, id: 'norte', nome: 'Loja Norte' };

/** A convenção do Rio, como está no desenho. */
export const RIO = { inicio: '2026-03-01', fim: '2028-02-29', dataBase: { dia: 1, mes: 3 }, piso: 190762, especial: 173345, multa: 45000 };
/** As cláusulas dela, como a pessoa as digita sem o leitor de documentos. */
export const ITENS_DO_RIO: ItemDigitado[] = [
  { chave: 'vig', partes: { inicio: RIO.inicio, fim: RIO.fim, dataBaseDia: RIO.dataBase.dia, dataBaseMes: RIO.dataBase.mes }, clausula: '1ª', pagina: 1 },
  { chave: 'piso_garcom', partes: { funcao: 'garcom', valor: RIO.piso / 100, especial: RIO.especial / 100 }, clausula: '3ª', pagina: 2 },
  { chave: 'atest', partes: { quais: 'do SUS, de conveniados dele e do sindicato' }, clausula: '28ª', pagina: 9 },
  { chave: 'gorj', partes: { resumo: 'a loja no Simples pode ficar com até 20%, para os encargos' }, clausula: '6ª e 9ª', pagina: 3 },
  { chave: 'multa', partes: { valor: RIO.multa / 100, por: 'trabalhador' }, clausula: '42ª', pagina: 14 },
  { chave: 'reajuste', partes: { porcento: 4.5, desde: RIO.inicio }, clausula: '4ª', pagina: 2 },
  { chave: 'homologacao', partes: { anos: 1 }, clausula: '19ª', pagina: 7 },
  { chave: 'quebra_material', partes: { resumo: 'só com culpa comprovada e previsão no contrato' }, clausula: '21ª', pagina: 7 },
  { chave: 'contribuicao', partes: { resumo: 'R$ 28,00 por mês da pessoa, com direito de se opor em 30 dias' }, clausula: '30ª, 33ª e 37ª', pagina: 10 },
];
export const CONVENCAO: ConvencaoDosPrazos = {
  id: 'rio', nome: 'Convenção do Rio', dataBase: RIO.dataBase, desde: '2026-12-22', lojas: ['Loja Centro', 'Loja Norte'], lojasDaEmpresa: 2,
};

const folga = (...dias: number[]) => folgasPelaEscala({ jornadaTipo: '5x2', folgasSemana: dias, dataInicio: '2024-01-01' });
const experiencia = (admissao: string, renovada: boolean): ExperienciaDela => {
  const p = prazosDaExperiencia(admissao);
  return { fim1: p.fimPrimeiro, fim2: p.fimProrrogado, renovaSozinha: false, renovada, encerraEm: null, ficaDepoisDe: null };
};
const BASE: Omit<PessoaDosPrazos, 'id' | 'nome' | 'funcao'> = {
  contrato: 'clt', admissao: null, salario: null, experiencia: null, ultimasFerias: null, nuncaTirou: false, naEscala: [], saiuEm: null,
  rescisao: NADA_FEITO, folgas: null, afastamentos: [], licenca: null, protegidaAte: null, piso: null,
};
const pisoDoRio = { centavos: RIO.piso, desde: RIO.inicio };

/** Bruno e Carla já tiraram um período: as últimas férias deles começaram depois de completar os primeiros 12 meses de casa. */
export const EQUIPE: ReadonlyArray<{ loja: LojaDosPrazos; p: PessoaDosPrazos }> = [
  { loja: CENTRO, p: { ...BASE, id: 'ana', nome: 'Ana Souza', funcao: 'Atendente', contrato: 'experiencia', admissao: '2026-11-17', salario: 179000, folgas: folga(1, 2), experiencia: experiencia('2026-11-17', false) } },
  { loja: CENTRO, p: { ...BASE, id: 'bruno', nome: 'Bruno Nunes', funcao: 'Cozinheiro', admissao: '2024-03-04', salario: 215000, folgas: folga(1, 2), ultimasFerias: '2025-06-04' } },
  { loja: CENTRO, p: { ...BASE, id: 'carla', nome: 'Carla Dias', funcao: 'Caixa', admissao: '2024-08-01', salario: 205000, folgas: folga(0, 1), ultimasFerias: '2025-10-07' } },
  { loja: NORTE, p: { ...BASE, id: 'davi', nome: 'Davi Rocha', funcao: 'Auxiliar de cozinha', admissao: '2025-02-10', salario: 182000, folgas: folga(0, 1) } },
  { loja: CENTRO, p: { ...BASE, id: 'elisa', nome: 'Elisa Prado', funcao: 'Garçonete', admissao: '2025-05-12', salario: 185000, folgas: folga(2, 3), piso: pisoDoRio } },
  {
    loja: NORTE,
    p: {
      ...BASE, id: 'fabio', nome: 'Fábio Lima', funcao: 'Garçom', admissao: '2025-09-15', salario: 195000, folgas: folga(1, 2), piso: pisoDoRio,
      afastamentos: [{ primeiroDia: '2026-11-09', dias: 9 }, { primeiroDia: '2026-12-15', dias: 4 }],
    },
  },
  { loja: NORTE, p: { ...BASE, id: 'gustavo', nome: 'Gustavo Alves', funcao: 'Atendente', contrato: 'experiencia', admissao: '2026-10-14', salario: 179000, folgas: folga(3, 4), experiencia: experiencia('2026-10-14', true) } },
  { loja: CENTRO, p: { ...BASE, id: 'helena', nome: 'Helena Castro', funcao: 'Atendente', salario: 181000 } },
  { loja: CENTRO, p: { ...BASE, id: 'igor', nome: 'Igor Martins', funcao: 'Cozinheiro', admissao: '2024-08-19', salario: 215000, saiuEm: '2026-12-22' } },
  { loja: NORTE, p: { ...BASE, id: 'joao', nome: 'João Teles', funcao: 'Auxiliar de cozinha', contrato: null } },
  {
    loja: CENTRO,
    p: {
      ...BASE, id: 'otavio', nome: 'Otávio Reis', funcao: 'Garçom', admissao: '2025-10-06', salario: 195000, folgas: folga(0, 1), piso: pisoDoRio,
      licenca: { dia: '2027-01-20', certa: false, anotadaEm: '2026-12-18' },
    },
  },
];

export const pessoa = (id: string): PessoaDosPrazos => {
  const achada = EQUIPE.find((x) => x.p.id === id);
  if (!achada) throw new Error(`Ninguém com o id ${id} na equipe do protótipo.`);
  return achada.p;
};
export const impedimentos = (id: string): Impedimentos => {
  const p = pessoa(id);
  if (!p.folgas) throw new Error(`${p.nome} não tem folga na equipe do protótipo.`);
  return { folgas: p.folgas, feriados: FERIADOS, nome: p.nome.split(' ')[0] };
};

export const COM_VALORES: RegrasDaLista = { ...SEM_RESPOSTAS, comValores: true, afastamentoCom: 13 };
export const SEM_VALORES: RegrasDaLista = { ...COM_VALORES, comValores: false };

/** As 15 linhas do desenho, na ordem dele: a linha, a situação, o último dia seguro e a data da lei. */
export const LISTA_DO_PROTOTIPO: ReadonlyArray<readonly [string, SituacaoDoPrazo, string | null, string | null]> = [
  ['ferias_davi', 'passou', '2026-12-08', '2027-02-09'], ['exper_ana', 'chegando', '2026-12-28', '2026-12-31'], ['ferias_bruno', 'chegando', '2026-12-30', '2027-03-03'],
  ['rescisao_igor', 'chegando', '2026-12-30', '2027-01-01'], ['piso_elisa', 'chegando', '2027-01-04', '2027-01-07'], ['pai_otavio', 'chegando', '2027-01-05', '2027-01-20'],
  ['afasta_fabio', 'chegando', null, '2027-01-08'], ['exper_gustavo', 'chegando', '2027-01-08', '2027-01-11'], ['falta_helena', 'falta', null, null],
  ['falta_joao', 'falta', null, null], ['base_rio', 'emdia', '2027-01-30', '2027-03-01'], ['ferias_elisa', 'emdia', '2027-03-11', '2027-05-11'],
  ['ferias_carla', 'emdia', '2027-06-01', '2027-07-31'], ['ferias_fabio', 'emdia', '2027-07-14', '2027-09-14'], ['ferias_otavio', 'emdia', '2027-08-03', '2027-10-05'],
];

/** Um dia tantos dias depois de hoje. */
export const daqui = (dias: number): string => somarDias(HOJE, dias);
