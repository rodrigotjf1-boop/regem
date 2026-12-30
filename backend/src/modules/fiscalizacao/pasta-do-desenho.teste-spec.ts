import type { Nomes } from './caso';
import type { OutrasVezes } from './fiscalizacao.frases';
import type { BebidaDaConta, Chave, Fatos, MaterialDaPasta, NotaDaPasta, Periodo } from './pasta.fatos';
import { oQuePapelPede, periodoDaPasta } from './pasta.regras';
import { daPastaNoDesenho, doDesenho } from './prototipo.teste-spec';

// SÓ PARA AS SPECS: os números da pasta do protótipo (`mockups/regem-quando-o-fiscal-chega.html`), lidos do próprio script, no formato em que o Regem os lê do banco.

interface DoScript {
  temp: { de: string; a: string; porDia: number; brancos: string[]; fora: [string, string, number, string, number, string][] };
  beb: { n: string; ml: number; v: number[]; ini: number; cont: number }[];
  notas: [string, string, string, number[]][];
  semNota: { dia: string; g: number; b: number };
  dose: number;
}
export const DOS = daPastaNoDesenho<DoScript>('{ temp: TEMP, beb: BEB, notas: NOTAS, semNota: SEMNOTA, dose: DOSE }');
export const NOMES: Nomes = { advogado: 'Dr. Reis', contadora: 'Rita' };

const GARRAFA = 'garrafa';
export const NOTAS: NotaDaPasta[] = [
  ...DOS.notas.map(([dia, numero, fornecedor, q]) => ({
    id: `n${numero}`, dia, numero, chave: null, fornecedor, cnpj: '12345678000195', lancou: 'Marina', temFoto: true,
    itens: q.flatMap((quantidade, i) => (quantidade ? [{ itemId: `b${i}`, nome: DOS.beb[i].n, unidade: GARRAFA, quantidade }] : [])),
  })),
  { id: 'sem', dia: DOS.semNota.dia, numero: null, chave: null, fornecedor: null, cnpj: null, lancou: 'Marina', temFoto: false, itens: [{ itemId: `b${DOS.semNota.b}`, nome: DOS.beb[DOS.semNota.b].n, unidade: GARRAFA, quantidade: DOS.semNota.g }] },
].sort((a, b) => (a.dia < b.dia ? -1 : 1));

const TRIMESTRE: Periodo = { de: '2027-01-01', ate: '2027-03-31' };
/** Cada bebida em garrafas, como a loja controla: a conta em doses é do Regem. */
export const BEBIDAS: (BebidaDaConta & { meses: { mes: string; vendeu: number }[] })[] = DOS.beb.map((b, i) => {
  const dose = DOS.dose / b.ml;
  const emGarrafas = (doses: number): number => Number((doses * dose).toPrecision(12));
  const entrou = (com: boolean) => NOTAS.filter((n) => !!n.numero === com).flatMap((n) => n.itens).filter((x) => x.itemId === `b${i}`).reduce((s, x) => s + x.quantidade, 0);
  return {
    itemId: `b${i}`, nome: b.n, unidade: GARRAFA, dose, tinha: emGarrafas(b.ini), comNota: entrou(true), semNota: entrou(false), vendeu: emGarrafas(b.v.reduce((s, x) => s + x, 0)), perdas: 0,
    contou: { dia: TRIMESTRE.ate, quantidade: emGarrafas(b.cont) }, meses: b.v.map((v, m) => ({ mes: `2027-0${m + 1}`, vendeu: emGarrafas(v) })),
  };
});

const oitoPessoas = Array.from({ length: 8 }, (_, i) => `Pessoa ${i + 1}`);
type Papel = 'vigi' | 'procon' | 'trab' | 'bomb';
const FATOS: Record<Papel, Fatos> = {
  vigi: {
    papel: { v: { paginas: 2, como: 'foto', porQuem: 'Paulo' } },
    temperaturas: {
      v: {
        de: DOS.temp.de, ate: DOS.temp.a, equipamentos: ['Câmara fria'], pedidas: 111, feitas: 111 - DOS.temp.brancos.length, brancos: DOS.temp.brancos.map((dia) => ({ equipamentoId: 'e1', nome: 'Câmara fria', dia, hora: '23:00' })),
        foras: DOS.temp.fora.map(([dia, hora, valor, volta, depois, nota]) => ({ equipamentoId: 'e1', nome: 'Câmara fria', dia, hora, valor, depois: { dia, hora: volta, valor: depois }, nota })), mediram: ['Sofia', 'Luana', 'Diego'],
      },
    },
    procedimentos: { v: { total: 9, prontos: Array.from({ length: 8 }, (_, i) => `P${i}`), faltam: ['Temperatura'] } },
    curso: { v: { total: 7, emDia: 7, faltam: [] } },
    etiquetas: { v: { itens: ['Picanha', 'Alcatra'].map((nome) => ({ nome, dia: '2027-04-06', hora: '14:55' })) } },
    arrumado: { v: { itens: [{ id: 'p1', texto: 'Trocar a borracha da porta da câmara', dia: '2027-04-07', comFoto: true, comNota: true }] } },
    consertos: { nao: 'nada' },
    notas: { v: { de: '2027-03-30', ate: '2027-04-06', notas: [{ id: 'c', dia: '2027-04-05', numero: '8812', chave: null, fornecedor: null, cnpj: null, lancou: 'Paulo', temFoto: true, itens: [{ itemId: 'x', nome: 'Carne', unidade: 'kg', quantidade: 12 }] }] } },
    fotos: { v: { itens: Array.from({ length: 4 }, (_, i) => ({ id: `f${i}`, dia: '2027-04-06', hora: `14:1${i}` })) } },
  },
  procon: {
    papel: { v: { paginas: 1, como: 'arquivo', porQuem: null } },
    vendas: { v: { ...TRIMESTRE, bebidas: BEBIDAS, porDia: [], semOProduto: 0 } },
    notas: { v: { ...TRIMESTRE, notas: NOTAS } },
    fornecedores: { v: { lista: [...new Set(DOS.notas.map((n) => n[2]))].map((nome) => ({ nome, cnpj: '12345678000195' })) } },
    arrumado: { nao: 'nada' },
    fotos: { nao: 'nada' },
  },
  trab: {
    papel: { v: { paginas: 2, como: 'arquivo', porQuem: null } },
    ponto: { v: { de: '2027-03-01', ate: '2027-03-31', pessoas: 8, incompletos: [] } },
    escala: { v: { de: '2027-03-01', ate: '2027-03-31', pessoas: 8, turnos: 160 } },
    equipamento: { v: { pessoas: oitoPessoas.length, confirmaram: 8 } },
    exames: { v: { pessoas: 8, semData: [] } },
    arrumado: { nao: 'nada' },
    fotos: { nao: 'nada' },
  },
  bomb: {
    papel: { v: { paginas: 1, como: 'foto', porQuem: 'Paulo' } },
    arrumado: { v: { itens: [{ id: 'l', texto: 'Trocar a luz de emergência do corredor', dia: '2027-03-12', comFoto: true, comNota: true }] } },
    consertos: { nao: 'nada' },
    fotos: { nao: 'nada' },
  },
};
const ABERTOS: Record<Papel, MaterialDaPasta['abertos']> = {
  vigi: [{ id: 'a1', texto: 'Assinar o procedimento da temperatura', ate: '2027-04-09', com: 'Paulo' }],
  procon: [{ id: 'a2', texto: 'Achar a nota das 2 garrafas de gin', ate: '2027-04-08', com: 'Marina' }],
  trab: [{ id: 'a3', texto: 'Nilo conferir o ponto de março', ate: '2027-04-09', com: 'Marina' }],
  bomb: [],
};
const OUTRAS: OutrasVezes = { pequena: true, nestaLoja: null, emOutra: { loja: 'Loja Centro', dia: '2026-12-21' } };

/** A pasta de um papel do desenho, como o servidor a monta. */
export function pastaDoDesenho(id: Papel, mudar: Partial<MaterialDaPasta> = {}, fatos: Partial<Fatos> = {}): MaterialDaPasta {
  const caso = doDesenho(id);
  const chaves: Chave[] = oQuePapelPede(caso.orgao, caso.assunto ?? '');
  return {
    caso, nomes: NOMES, periodo: periodoDaPasta(caso.orgao, caso.assunto ?? '', caso.recebidoDia as string), chaves, tirados: [], pediuTirar: [], fatos: { ...FATOS[id], ...fatos }, abertos: ABERTOS[id],
    outras: caso.tipo === 'auto' ? OUTRAS : null, liberado: null, ...mudar,
  };
}
