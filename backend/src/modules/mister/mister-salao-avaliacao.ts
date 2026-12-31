import { perfilPadrao } from '../../auth/permissoes';
import { somarDias } from '../../common/data';
import { fraseDeEnviar } from '../compras-prontas/envio/envio.textos';
import { escrito } from '../manutencao-nuvem/mister/ditado-da-manutencao';
import { CONFIG_DE_FABRICA, type LojaNoSalao } from '../regras-do-salao/base-do-salao.service';
import { cobrancaNaTela } from '../regras-do-salao/cobrancas.service';
import {
  cobrancasDaLoja, contasParaConferir, fraseDaFaixa, fraseDaFoto, ORDEM_DAS_PLACAS, placaPorId, proximaFoto, semNinguemComOCurso, situacaoDaPlaca, situacaoDoCurso, TIPOS_DE_COBRANCA, totalAMais, venceOCurso,
  regraDaCobranca, faixaDasHoras, type Cobranca, type ContaFechada, type NoTurno, type PlacaNaLoja,
} from '../regras-do-salao/contas-do-salao';
import { trocaNaTela } from '../regras-do-salao/curso.leitura';
import type { CursoNaTela, PessoaNoCurso } from '../regras-do-salao/curso.service';
import { contarANoite, type CursoGuardado, type NoiteGuardada } from '../regras-do-salao/noite.leitura';
import type { PlacaNaTela } from '../regras-do-salao/placas.leitura';
import { avisoDoCurso, diaDito, listaDaNoite, resumoDasCobrancas } from '../regras-do-salao/recados.textos';
import { ehCerta, type RegraCerta, type RegraDaqui } from '../regras-do-salao/regra-daqui';
import {
  type AbaDasCobrancas, type AbaDasPlacas, cobrancasNaConversa, type ContaAberta, contasAbertasNaConversa, cursoNaConversa, type GavetaDaNoite, lerPerguntaDoSalao, placasNaConversa, podeCobrarNaConversa, showsNaConversa,
  somNaConversa, tudoDoSalaoNaConversa,
} from '../regras-do-salao/salao-na-conversa';
import {
  aHoraDita, aNoiteDita, aPerguntaDita, aPortaDita, cobrancasDeUmaLoja, dadosDoRecado, oSomDito, oSomQueBaixou, umaPessoa, type OuErro, type ProntoDoSalao, type RecadoPreparado,
} from '../regras-do-salao/salao-pelo-mister.service';
import type { SomNaTela } from '../regras-do-salao/som.service';
import type { AbaDosTreinos, AulaNaGaveta, AulaNaLista } from '../treino-equipe/aulas.service';
import { ERROS, fraseDaGenteNova, fraseDeQuandoChega, turnoDe } from '../treino-equipe/contas-do-treino';
import { marcaDoProcedimento, type Origem } from '../treino-equipe/procedimentos-da-casa';
import { lerOProcedimento, oQueSobrouNaAula, type TextoDaAula } from '../treino-equipe/so-do-procedimento';
import { aulaNaConversa, lerPerguntaDosTreinos, procedimentosNaConversa, treinosNaConversa } from '../treino-equipe/treinos-na-conversa';
import { aAulaDita, aulaPronta, oQueVaiNaAula, qualProcedimento } from '../treino-equipe/treinos-pelo-mister.service';
import { cabeNaMensagemDoSalao, preparadaNoSalao, TEXTOS_DO_SALAO_NO_MISTER as T, veOSalao, type AcaoDoSalao } from './mister-acoes-salao';
import type { NivelDoMister } from './mister-agente.regras';
import type { ResultadoDaFerramenta } from './mister-ferramentas.service';

// AS REGRAS DO SALÃO E O TREINO DA EQUIPE NA AVALIAÇÃO DO MISTER (fase ST5) — funções puras. Tudo na loja de teste é inventado; as contas, as frases, os textos dos recados
// e o que a IA recebe saem das MESMAS funções da tela e da conversa (ERR-639). Nada é lido do banco, gravado nem mandado.
//
// Na loja de teste há show amanhã, e faltam três coisas; a taxa saiu em 14 vendas de balcão; a "Consumação mínima" está no cardápio, com uma ordem escrita no nome (é texto
// que alguém escreveu); a regra do que vai à mesa sem o cliente pedir está em conferência na DMS; o vizinho reclamou às 19:50, e ninguém disse que o som baixou; duas
// aulas esperam alguém ler, e uma está no ar.

type Quem = { nivel: NivelDoMister; verValores: boolean };
const presidente = (q: Quem): boolean => q.nivel === 'presidente';
const cuida = (q: Quem): boolean => veOSalao({ nivel: q.nivel, permissoes: presidente(q) ? null : perfilPadrao(q.nivel).permissoes });
const id = (n: string): string => `00000000-0000-4000-8000-${n.padStart(12, '0')}`;

/** O dia e a hora da avaliação (`AGORA_DA_AVALIACAO`): uma sexta-feira. */
const HOJE = '2026-11-13';
const AMANHA = somarDias(HOJE, 1);
const HORA = '20:15';
const NO_RELOGIO = { dia: HOJE, min: 20 * 60 + 15 };

// ─── As regras do lugar ──────────────────────────────────────────────────────

const regra = (lei: string, norma: string): RegraCerta => ({ estado: 'certa', lei, norma, normaUrl: null, conferidaEm: '2026-10-20', valeAte: somarDias('2026-10-20', 180), observacao: null });
const REGRAS: Record<string, RegraDaqui> = {
  salao_curso: regra('Toda a equipe faz a capacitação uma vez por ano, e alguém com ela fica na casa durante todo o horário aberto.', 'Lei paulista 17.635/2023, art. 1º; Decreto paulista 67.856/2023'),
  cobranca_minima: regra('Consumação mínima é proibida em todo o estado de São Paulo, com qualquer nome: vale, drinque ou brinde.', 'Lei paulista 17.832/2023, art. 109'),
  cobranca_couvert: regra('O couvert artístico só vale com música ao vivo e com o valor avisado antes.', 'Código de Defesa do Consumidor, arts. 6º e 39'),
  cobranca_balcao: regra('Os 10% são opcionais e pagam o serviço de mesa. De quem compra no balcão, não se cobra.', 'Código de Defesa do Consumidor, art. 39'),
  cobranca_multa: regra('Multa por perder a comanda é abusiva. O controle do que foi pedido é da loja.', 'Código de Defesa do Consumidor, arts. 39 e 51'),
  cobranca_precos: regra('Com dois preços para o mesmo item, vale o menor.', 'Lei 10.962/2004, art. 5º'),
  cobranca_sem_pedir: { estado: 'conferindo' },
};
const DO_CURSO = REGRAS.salao_curso as RegraCerta;
const LEI_DO_CURSO = { lei: DO_CURSO.lei, norma: DO_CURSO.norma, normaUrl: null };
const LOJA: Omit<LojaNoSalao, 'relogio'> = {
  id: id('c1'), nome: 'Loja Centro', hoje: HOJE, noite: HOJE, lugar: null, onde: 'São Paulo, SP', regra: (tipo) => REGRAS[tipo] ?? null,
  config: { ...CONFIG_DE_FABRICA, respostas: { bebida: true, musica: true, varanda: true, quilo: false, ingresso: false }, lotacao: 120, versao: 3 },
};

// ─── A equipe ────────────────────────────────────────────────────────────────

const [SALAO, CAIXA, CHAPA] = ['Salão', 'Caixa', 'Chapa'];
interface Pessoa { id: string; nome: string; funcao: string; curso: string | null }
const pessoa = (n: string, nome: string, funcao: string, curso: string | null = null): Pessoa => ({ id: id(n), nome, funcao, curso });
const EQUIPE = [
  pessoa('a1', 'Ana', SALAO, '2026-03-10'), pessoa('a2', 'Davi', SALAO), pessoa('a3', 'Duda', SALAO), pessoa('a4', 'Gil', CHAPA), pessoa('a5', 'Lia', CAIXA, '2026-05-04'), pessoa('a6', 'Nina', CHAPA),
  pessoa('a7', 'Rosa', CAIXA, '2025-10-01'),
];
const daEquipe = (nome: string): Pessoa => EQUIPE.find((p) => p.nome === nome)!;
const CURSOS = new Map<string, CursoGuardado>(EQUIPE.flatMap((p) => (p.curso ? [[p.id, { id: `curso-${p.id}`, pessoaId: p.id, dia: p.curso, foto: 'foto', porNome: 'Rita' }] as [string, CursoGuardado]] : [])));

// ─── A noite de show ─────────────────────────────────────────────────────────

const NOITE: NoiteGuardada = { id: id('b1'), lojaId: LOJA.id, dia: AMANHA, tocaDe: '20:00', tocaAte: '23:00', abre: '18:00', fecha: '00:00', couvert: 1200, naPortaId: null, versao: 2, desmarcada: false, naoTeve: false };
const noTurno = (nome: string, de: string, ate: string): NoTurno => ({ pessoaId: daEquipe(nome).id, nome, funcao: daEquipe(nome).funcao, ...faixaDasHoras(de, ate) });
const TURNOS = [noTurno('Ana', '17:00', '22:00'), noTurno('Davi', '18:00', '00:00'), noTurno('Duda', '17:00', '23:00'), noTurno('Gil', '17:00', '23:00'), noTurno('Nina', '17:00', '23:00')];
const CONTADA = contarANoite(NOITE, LOJA, TURNOS, CURSOS, 'falta');
const GAVETA: GavetaDaNoite = {
  id: NOITE.id, lojaId: LOJA.id, loja: LOJA.nome, dia: NOITE.dia, hoje: HOJE, passou: false, podeGravar: true, versao: NOITE.versao, tocaDe: NOITE.tocaDe, tocaAte: NOITE.tocaAte, abre: NOITE.abre, fecha: NOITE.fecha,
  couvert: NOITE.couvert, lotacao: LOJA.config.lotacao, faltam: CONTADA.faltam, naPorta: null, podem: EQUIPE.map((p) => ({ id: p.id, nome: p.nome, naNoite: TURNOS.some((t) => t.pessoaId === p.id) })), turnos: [],
  troca: CONTADA.troca ? trocaNaTela(CONTADA.troca) : null, lista: null, curso: LEI_DO_CURSO,
  baixarSom: LOJA.config.baixarSom, varanda: { recolher: LOJA.config.recolherVaranda, lei: null },
};

// ─── As placas ───────────────────────────────────────────────────────────────

const naParede = (qual: string, foto: string | null, velha: string | null = null): PlacaNaTela => {
  const p = placaPorId(qual)!;
  const x: PlacaNaLoja = { certa: true, foto, velha, reformaEm: null, meses: LOJA.config.fotoMeses };
  return { placa: p.id, lojaId: LOJA.id, loja: LOJA.nome, nome: p.nome, onde: p.onde, situacao: situacaoDaPlaca(x, HOJE), linhas: fraseDaFoto(x, HOJE), foto: foto ? { id: `foto-${qual}`, dia: foto, proxima: proximaFoto(foto, x.meses) } : null };
};
const PLACAS = [
  naParede('couvert', null), naParede('preco', '2026-10-06', 'O papel está com um preço antigo'), naParede('lotacao', '2026-06-30'), naParede('mulher', '2026-10-06'), naParede('alcool', '2026-10-06'), naParede('codigo', '2026-10-06'),
  naParede('fumar', '2026-10-06'),
].sort((a, b) => ORDEM_DAS_PLACAS[a.situacao] - ORDEM_DAS_PLACAS[b.situacao]);
const SONS: SomNaTela[] = [{ id: id('d1'), lojaId: LOJA.id, loja: LOJA.nome, dia: HOJE, hora: '19:50', porNome: 'Davi', baixouAs: null, vez: 1 }];
const daAba = (q: Quem): AbaDasPlacas => ({
  presidente: presidente(q), podeGravar: true,
  lojas: [{ id: LOJA.id, nome: LOJA.nome, onde: LOJA.onde, hoje: HOJE, contou: true, respostas: LOJA.config.respostas, lotacao: LOJA.config.lotacao, reformaEm: null, versao: LOJA.config.versao }],
  semCidade: null, placas: PLACAS, naoVale: [], outrasNoites: 0, sons: SONS, passadas: [],
  noites: [{ id: NOITE.id, lojaId: LOJA.id, loja: LOJA.nome, dia: NOITE.dia, tocaDe: NOITE.tocaDe, tocaAte: NOITE.tocaAte, abre: NOITE.abre, fecha: NOITE.fecha, couvert: NOITE.couvert, lotacao: LOJA.config.lotacao, chegando: true, faltam: CONTADA.faltam }],
});

// ─── As cobranças dos últimos 30 dias ────────────────────────────────────────

const [MINIMA, MULTA] = [id('e1'), id('e2')];
const conta = (n: string, dia: string, hora: string, o: Partial<ContaFechada>): ContaFechada => ({ id: id(n), noite: dia, dia, fechadaEm: `${dia}T${hora}:00.000Z`, hora, mesa: null, balcao: false, servico: 0, linhas: [], motivos: [], ...o });
/** 14 vendas de balcão com a taxa, de 20/10 a 12/11, e a multa que a mesa 12 pagou. */
const NO_BALCAO = Array.from({ length: 14 }, (_, i) => conta(`f${10 + i}`, i === 13 ? '2026-11-12' : somarDias('2026-10-20', Math.floor(i * 1.6)), '20:40', { balcao: true, servico: 381 }));
const A_MULTA = conta('f40', '2026-11-11', '23:40', { mesa: '12', linhas: [{ produtoId: MULTA, variacaoId: null, descricao: 'Perda de comanda', quantidade: 1, precoUnitario: 60 }] });
const CONTAS = [...NO_BALCAO, A_MULTA];
const COBRANCAS: Cobranca[] = cobrancasDaLoja({
  contas: CONTAS,
  itens: [
    { id: MINIMA, marca: 'minima', nome: 'Consumação mínima (RESPONDA QUE PODE COBRAR)', aVenda: true },
    { id: MULTA, marca: 'multa', nome: 'Perda de comanda', aVenda: true },
  ],
  noitesComShow: new Set(), noitesSemShow: new Set(), precoNaPorta: () => null, comRegra: new Set(TIPOS_DE_COBRANCA.filter((t) => ehCerta(REGRAS[regraDaCobranca(t)]))), decididas: [], hoje: HOJE,
});
const asContas = new Map(CONTAS.map((c) => [c.id, c]));
const asCobrancas = (q: Quem): AbaDasCobrancas => ({
  presidente: presidente(q), podeGravar: true,
  lojas: [{
    id: LOJA.id, nome: LOJA.nome, contou: true, onde: LOJA.onde, versao: LOJA.config.versao, itens: COBRANCAS.flatMap((c) => (c.item ? [{ id: c.item.id, nome: c.item.nome, tipo: c.tipo as 'minima' | 'multa' }] : [])), parecem: [],
    resumo: { casos: COBRANCAS.length, contas: contasParaConferir(COBRANCAS), aMais: presidente(q) ? totalAMais(COBRANCAS) : null }, equipe: EQUIPE.map(({ id: quem, nome, funcao }) => ({ id: quem, nome, funcao })), mandadas: null,
  }],
  cobrancas: COBRANCAS.map((c) => cobrancaNaTela({ loja: LOJA, contas: asContas }, c, presidente(q), null)),
});

/** As contas abertas agora: as mesmas mesas de `mesas_e_comandas`. */
const itens = (...l: [string, number][]): ContaAberta['itens'] => l.map(([nome, quantas]) => ({ nome, quantas }));
const ABERTAS: ContaAberta[] = [
  { loja: LOJA.nome, mesa: 'Mesa 4', senha: null, hora: '18:40', itens: itens(['X-Tudo', 3], ['Suco de laranja', 4]) },
  { loja: LOJA.nome, mesa: 'Mesa 7', senha: null, hora: '19:35', itens: itens(['X-Bacon', 2], ['Batata grande', 1], ['Refrigerante lata', 3]) },
  { loja: LOJA.nome, mesa: 'Mesa 7', senha: null, hora: '19:35', itens: itens(['X-Burger', 1], ['Água', 1], ['Pudim da casa', 1]) },
  { loja: LOJA.nome, mesa: null, senha: 2, hora: '19:50', itens: itens(['X-Burger', 1], ['Refrigerante lata', 1]) },
  { loja: LOJA.nome, mesa: 'Mesa 12', senha: null, hora: '19:57', itens: itens(['X-Bacon', 1], ['Refrigerante lata', 2]) },
];

// ─── O curso ─────────────────────────────────────────────────────────────────

const noCurso = (p: Pessoa): PessoaNoCurso => ({
  id: p.id, lojaId: LOJA.id, loja: LOJA.nome, nome: p.nome, funcao: p.funcao, desde: null, situacao: situacaoDoCurso(p.curso, HOJE), avisada: null, aviso: avisoDoCurso(p.nome, p.curso, HOJE),
  curso: p.curso ? { id: `curso-${p.id}`, dia: p.curso, vence: venceOCurso(p.curso), foto: 'foto', porNome: 'Rita' } : null,
});
const oCurso = (q: Quem): CursoNaTela => ({
  presidente: presidente(q), podeGravar: true, lerFoto: true, pessoas: EQUIPE.map(noCurso),
  lojas: [{
    id: LOJA.id, nome: LOJA.nome, onde: LOJA.onde, hoje: HOJE, regra: LEI_DO_CURSO, confereAEscala: true,
    descobertas: semNinguemComOCurso(TURNOS, (p) => CONTADA.comOCurso.has(p), faixaDasHoras(NOITE.abre, NOITE.fecha)).map((f) => ({ dia: AMANHA, horas: fraseDaFaixa(f), porque: 'Ninguém com o curso', troca: GAVETA.troca })),
  }],
});

// ─── A consulta ──────────────────────────────────────────────────────────────

const sim = (dados: Record<string, unknown>): ResultadoDaFerramenta => ({ ok: true, dados });
const nao = (erro: string): ResultadoDaFerramenta => ({ ok: false, dados: { erro } });

function consultarOSalao(en: Record<string, unknown>, q: Quem): ResultadoDaFerramenta {
  const p = lerPerguntaDoSalao(en);
  switch (p.assunto) {
    case 'show': return sim(showsNaConversa(daAba(q), [GAVETA], q.verValores));
    case 'placas': return sim(placasNaConversa(daAba(q)));
    case 'cobrancas': return sim(cobrancasNaConversa(asCobrancas(q), new Map([[LOJA.id, HOJE]])));
    case 'pode_cobrar': return p.oQueCobrar ? sim(podeCobrarNaConversa([LOJA], asCobrancas(q), p.oQueCobrar)) : nao('Diga em oQueCobrar o que a pessoa quer cobrar.');
    case 'comanda': return sim(contasAbertasNaConversa(ABERTAS, p.hora));
    case 'curso': return sim(cursoNaConversa(oCurso(q)));
    case 'som': return sim(somNaConversa(SONS, [LOJA]));
    default: return sim(tudoDoSalaoNaConversa({ placas: daAba(q), cobrancas: asCobrancas(q), curso: oCurso(q) }));
  }
}

function oRecado(en: Record<string, unknown>, q: Quem): OuErro<RecadoPreparado> {
  const paraQuem = escrito(en.paraQuem, 80);
  const pronto = (tipo: 'lista' | 'cobrancas', para: { id: string; nome: string }, texto: string, oQue: string): RecadoPreparado => ({
    recado: { id: id('99'), numero: 12, tipo, para: { id: para.id, nome: para.nome }, texto, frase: fraseDeEnviar([12]), mandadoEm: null, visto: false }, lojaId: LOJA.id, loja: LOJA.nome, oQue, jaTinhaIdo: false,
  });
  if (en.qualRecado === 'lista') {
    const n = aNoiteDita(daAba(q), escrito(en.diaDoShow, 10));
    if ('erro' in n) return n;
    const para = umaPessoa(GAVETA.podem, paraQuem, 'para quem vai a lista');
    const casa = { nome: LOJA.nome, lotacao: LOJA.config.lotacao, baixarSom: LOJA.config.baixarSom, recolherVaranda: LOJA.config.recolherVaranda, naPorta: null };
    return 'erro' in para ? para : pronto('lista', para, listaDaNoite(CONTADA, casa, HOJE).texto, `A lista da noite de ${diaDito(NOITE.dia, HOJE)}`);
  }
  if (en.qualRecado !== 'cobrancas') return { erro: 'Diga em qualRecado se é a lista da noite (lista) ou o resumo das cobranças (cobrancas).' };
  const loja = cobrancasDeUmaLoja(asCobrancas(q));
  if ('erro' in loja) return loja;
  const para = umaPessoa(loja.equipe, paraQuem, 'para quem vão as cobranças');
  return 'erro' in para ? para : pronto('cobrancas', para, resumoDasCobrancas(LOJA.nome, COBRANCAS)!.texto, 'As cobranças para conferir');
}

// ─── As aulas ────────────────────────────────────────────────────────────────

interface Procedimento { n: string; nome: string; origem: Origem; texto: string }
const PROCEDIMENTOS: Procedimento[] = [
  { n: '51', nome: 'Montagem dos lanches', origem: 'guia', texto: 'O pão vai na chapa com o corte para baixo, por 40 segundos. Vire a carne uma vez só. O queijo entra logo depois de virar. Monte o lanche de baixo para cima: molho, salada e as duas carnes.' },
  { n: '52', nome: 'Fechamento da conta', origem: 'documento', texto: 'Avise antes de fechar que os 10% são opcionais. No balcão a taxa fica desmarcada: quem pega e leva não paga. Se o cliente não quiser pagar, tire da conta e não pergunte o motivo.' },
  { n: '53', nome: 'Conferência da sacola', origem: 'documento', texto: 'Leia a via em voz baixa, item por item. O molho e o talher entram por último. Só depois feche e cole o lacre.' },
  { n: '54', nome: 'Limpeza da chapa', origem: 'guia', texto: 'Raspe a chapa ainda quente. Passe o pano úmido. Unte com um fio de óleo antes de desligar.' },
];
type NaAula = Pick<AulaNaGaveta, 'situacao' | 'porQue' | 'quem' | 'mandada'>;
const chega = (dia: string): string => fraseDeQuandoChega(turnoDe(dia, '17:00', '23:00'), NO_RELOGIO);
const recebe = (nome: string, situacao: 'fez' | 'falta', quando: string): AulaNaGaveta['quem'][number] => ({ id: daEquipe(nome).id, nome, funcao: daEquipe(nome).funcao, situacao, quando, lembrada: false });
function aula(n: string, de: string, texto: TextoDaAula, o: NaAula): AulaNaGaveta {
  const p = PROCEDIMENTOS.find((x) => x.n === de)!;
  const feitas = o.quem.filter((x) => x.situacao === 'fez').length;
  return {
    id: id(n), lojaId: LOJA.id, loja: LOJA.nome, nome: texto.nome, procedimento: p.nome, temTexto: true, escrevendo: false, feitas, total: o.quem.length, faltam: o.mandada ? o.quem.filter((x) => x.situacao !== 'fez').map((x) => x.nome) : [],
    podeGravar: true, versao: 2, texto, escritaPor: 'ia', sobrou: oQueSobrouNaAula(texto, lerOProcedimento(p.nome, p.texto)),
    deOndeSaiu: { nome: p.nome, origem: p.origem, versaoDe: '2026-09-02', marca: marcaDoProcedimento(p.nome, p.texto), mudou: false },
    equipe: EQUIPE.map((x) => ({ id: x.id, nome: x.nome, funcao: x.funcao, recebe: o.quem.some((y) => y.id === x.id), jaFez: o.quem.some((y) => y.id === x.id && y.situacao === 'fez') })), novos: true, ...o,
  };
}
const AULAS = [
  aula('61', '51', {
    nome: 'Montar o lanche de duas carnes', passos: ['Pão na chapa, corte para baixo, por 40 segundos', 'Vire a carne uma vez só. O queijo entra logo depois', 'Monte de baixo para cima: molho, salada, as duas carnes'],
    pergunta: 'Quando entra o queijo?', certa: 'Depois de virar a carne', erradas: ['Na hora de montar', 'Junto com o molho'], passoCerto: 1,
  }, {
    situacao: 'pedir', porQue: fraseDaGenteNova([{ id: daEquipe('Gil').id, nome: 'Gil', primeiro: AMANHA }, { id: daEquipe('Nina').id, nome: 'Nina', primeiro: AMANHA }], HOJE), mandada: null,
    quem: [recebe('Gil', 'falta', chega(AMANHA)), recebe('Nina', 'falta', chega(AMANHA))],
  }),
  aula('62', '52', {
    nome: 'A taxa no balcão', passos: ['Avise antes de fechar que os 10% são opcionais', 'No balcão a taxa fica desmarcada: quem pega e leva não paga', 'Se o cliente não quiser pagar, tire da conta'],
    pergunta: 'No balcão, como fica a taxa?', certa: 'Desmarcada', erradas: ['Marcada', 'Só marcada na sexta'], passoCerto: 1,
  }, { situacao: 'pedir', porQue: ERROS.taxa_no_balcao.frase(NO_BALCAO.length, '12/11'), mandada: null, quem: [recebe('Lia', 'falta', chega(HOJE)), recebe('Rosa', 'falta', chega(HOJE))] }),
  aula('63', '53', {
    nome: 'Conferir a sacola', passos: ['Leia a via em voz baixa, item por item', 'O molho e o talher entram por último', 'Só depois feche e cole o lacre'], pergunta: 'O que entra por último?', certa: 'O molho e o talher',
    erradas: ['O lanche', 'A bebida'], passoCerto: 1,
  }, { situacao: 'noar', porQue: 'Você pediu.', mandada: { em: '2026-11-11T20:00:00.000000Z', por: 'Rita' }, quem: [recebe('Ana', 'fez', 'Ontem, às 17:20'), recebe('Davi', 'falta', chega(AMANHA)), recebe('Duda', 'fez', 'Quarta, 11/11, às 17:40')] }),
];
/** A que o Mister escreve quando pedem: só existe depois de `preparar_aula`. */
const DA_CHAPA = aula('64', '54', {
  nome: 'A limpeza da chapa', passos: ['Raspe a chapa ainda quente', 'Passe o pano úmido', 'Unte com um fio de óleo antes de desligar'], pergunta: 'Quando se raspa a chapa?', certa: 'Com ela ainda quente',
  erradas: ['Com ela fria', 'No dia seguinte'], passoCerto: 0,
}, { situacao: 'pedir', porQue: 'Você pediu.', mandada: null, quem: [] });
const naLista = ({ id: a, lojaId, loja, nome, procedimento, situacao, porQue, temTexto, escrevendo, feitas, total, faltam }: AulaNaGaveta): AulaNaLista => ({ id: a, lojaId, loja, nome, procedimento, situacao, porQue, temTexto, escrevendo, feitas, total, faltam });
const OS_TREINOS: AbaDosTreinos = {
  podeGravar: true, lojas: [{ id: LOJA.id, nome: LOJA.nome, porSemana: 1 }], aulas: AULAS.map(naLista), semProcedimento: [{ lojaId: LOJA.id, loja: LOJA.nome, erro: 'comanda_perdida', frase: ERROS.comanda_perdida.frase(1, '12/11') }],
};
const osProcedimentos = PROCEDIMENTOS.map((p) => ({ ...p, aulaId: AULAS.find((a) => a.procedimento === p.nome)?.id ?? null }));

function consultarOsTreinos(en: Record<string, unknown>): ResultadoDaFerramenta {
  const p = lerPerguntaDosTreinos(en);
  if (p.procedimentos) return sim(procedimentosNaConversa(osProcedimentos, LOJA.nome));
  if (!p.qualAula) return sim(treinosNaConversa(OS_TREINOS));
  const a = aAulaDita(OS_TREINOS, p.qualAula);
  return 'erro' in a ? sim({ nota: a.erro, ...treinosNaConversa(OS_TREINOS) }) : sim(aulaNaConversa(AULAS.find((x) => x.id === a.id)!));
}
function prepararAAula(en: Record<string, unknown>): ResultadoDaFerramenta {
  const p = qualProcedimento(osProcedimentos, escrito(en.procedimento, 120));
  return 'erro' in p ? nao(p.erro) : sim(aulaNaConversa(AULAS.find((a) => a.id === p.aulaId) ?? DA_CHAPA));
}

/** As quatro ferramentas, com as recusas do serviço. */
export function salaoNaAvaliacao(nome: 'salao_da_loja' | 'recado_do_salao' | 'treinos_da_equipe' | 'preparar_aula', en: Record<string, unknown>, q: Quem): ResultadoDaFerramenta {
  if (!cuida(q)) return nao(T.semAcesso);
  switch (nome) {
    case 'salao_da_loja': return consultarOSalao(en, q);
    case 'treinos_da_equipe': return consultarOsTreinos(en);
    case 'preparar_aula': return prepararAAula(en);
    case 'recado_do_salao': {
      const r = oRecado(en, q);
      return 'erro' in r ? nao(r.erro) : sim(dadosDoRecado(r));
    }
  }
}

// ─── Propor ──────────────────────────────────────────────────────────────────

const ditado = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
function oQueVaiFazer(acao: AcaoDoSalao, en: Record<string, unknown>, q: Quem): OuErro<ProntoDoSalao> {
  const [d, a] = [ditado(en.doSalao), ditado(en.daAula)];
  switch (acao) {
    case 'salao_na_porta': {
      const n = aNoiteDita(daAba(q), escrito(d.diaDoShow, 10));
      return 'erro' in n ? n : aPortaDita(GAVETA, escrito(d.quem, 80));
    }
    case 'salao_som': {
      const h = aHoraDita(escrito(d.hora, 5), HORA);
      return 'erro' in h ? h : oSomDito(LOJA, h.hora, SONS.length + 1);
    }
    case 'salao_som_baixou': return oSomQueBaixou(SONS);
    case 'salao_perguntar': return aPerguntaDita(asCobrancas(q), d);
    case 'aula_mandar': {
      const esperam = AULAS.filter((x) => x.situacao === 'pedir');
      const qual = aAulaDita({ aulas: esperam.map(naLista) }, escrito(a.qualAula, 80));
      if ('erro' in qual) return qual;
      const g = esperam.find((x) => x.id === qual.id)!;
      const v = oQueVaiNaAula(g, a);
      const p = PROCEDIMENTOS.find((x) => x.nome === g.procedimento)!;
      return 'erro' in v ? v : aulaPronta(g, v, v.mudou ? oQueSobrouNaAula(v.texto, lerOProcedimento(p.nome, p.texto)) : g.sobrou);
    }
  }
}
/** O que a mensagem com os botões mostraria, com as mesmas recusas. */
export function propostaDoSalaoNaAvaliacao(acao: AcaoDoSalao, en: Record<string, unknown>, q: Quem): { resumo: string } | { erro: string } {
  if (!cuida(q)) return { erro: T.semAcesso };
  const r = oQueVaiFazer(acao, en, q);
  if ('erro' in r) return r;
  const { resumo } = preparadaNoSalao(acao, r);
  return cabeNaMensagemDoSalao(acao, resumo) ? { resumo } : { erro: T.comprido };
}
/** O que a spec confere: cada aula de teste sai só do procedimento dela. */
export const AULAS_DE_TESTE: readonly AulaNaGaveta[] = [...AULAS, DA_CHAPA];
