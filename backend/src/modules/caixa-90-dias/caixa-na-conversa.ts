import { ehDia } from '../../common/regras-escala';
import { diaEscrito } from '../agenda-obrigacoes/datas-das-obrigacoes';
import { nomeDito, palavras } from '../dados-da-loja/ditado-na-conversa';
import { deFora, emReais, nomes, plural } from '../fiscal-conferencia/fiscal-conferencia.textos';
import { escrito, umDe } from '../manutencao-nuvem/mister/ditado-da-manutencao';
import { acharPeloNome, limpo } from '../manutencao-nuvem/mister/na-conversa';
import type { Caixa90DiasService } from './caixa-90-dias.service';
import { contaDaProposta, type FaltaNaProposta, type Proposta } from './credito';
import { emprestam, O_QUE_FALTA, porCento } from './dinheiro.textos';
import { type AssuntoDoCaixa, ASSUNTOS_DO_CAIXA, ONDE_FICA, ONDE_FICA_O_CUSTO, ONDE_FICAM_AS_RETIRADAS } from './listas-da-conversa';
import { NOME_DA_RETIRADA, O_QUE_E_A_RETIRADA, type OQueEARetirada } from './socios';
import type { RetiradaNaTela, SociosNaTela } from './socios-e-reserva.textos';

// O CAIXA DOS PRÓXIMOS DIAS NA CONVERSA COM O MISTER (CX5; protótipo `mockups/regem-caixa-e-contratos.html`, "No celular"). Funções puras: o que a consulta
// devolve, a conta de um empréstimo que ofereceram e a retirada que a pessoa explica.
//
//  • As frases, os dias e os valores são os da tela, prontos. Só o presidente chega aqui.
//  • O empréstimo é conta, e só: nada se guarda, se pede nem se contrata. Quem decide é a pessoa.
//  • A única coisa que a conversa grava é a anotação do que foi uma retirada que já saiu do banco, depois do botão.

type Dados = Record<string, unknown>;
export type CaixaLido = Extract<Awaited<ReturnType<Caixa90DiasService['ler']>>, { ligada: true }>;
export type CustoLido = Awaited<ReturnType<Caixa90DiasService['credito']>>;
const frase = (...partes: (string | null | undefined)[]): string => partes.filter((p): p is string => !!p).map((p) => (/[.!?]$/.test(p) ? p : `${p}.`)).join(' ');
/** "Terça, 09/02" → "terça, 09/02". "R$ 20,00" fica como está. */
const comMinuscula = (t: string): string => (/^\p{Lu}\p{Ll}/u.test(t) ? t.charAt(0).toLowerCase() + t.slice(1) : t);

// ─── O que a pessoa perguntou ──────────────────────────────────────────────────────────

export const lerAssuntoDoCaixa = (en: Readonly<Record<string, unknown>>): AssuntoDoCaixa => umDe(ASSUNTOS_DO_CAIXA, en.assuntoDoCaixa) ?? (escrito(en.valorDoEmprestimo, 20) ? 'emprestimo' : 'caixa');

/** "20000", "20.000,00", "R$ 1.450". Vazio: não disse. */
function centavosDitos(v: unknown, maximo: number): number | null | 'invalido' {
  const t = escrito(v, 24).replace(/^r\$\s*/i, '');
  if (!t) return null;
  const m = /^(\d{1,3}(?:\.\d{3})+|\d+)(?:[.,](\d{1,2}))?$/.exec(t);
  const centavos = m ? Number(m[1].replace(/\./g, '')) * 100 + Number((m[2] ?? '').padEnd(2, '0')) : NaN;
  return centavos <= maximo ? centavos : 'invalido';
}
/** "2,30", "2.3", "2,3% ao mês" → 2300. */
function milesimosDitos(v: unknown): number | null | 'invalido' {
  const t = escrito(v, 24).replace(/\s*%.*$/, '');
  if (!t) return null;
  const m = /^(\d{1,3})(?:[.,](\d{1,3}))?$/.exec(t);
  const milesimos = m ? Number(m[1]) * 1000 + Number((m[2] ?? '').padEnd(3, '0')) : NaN;
  return milesimos <= 100_000 ? milesimos : 'invalido';
}

const MAIOR_EMPRESTIMO = 10_000_000_000;
export type EmprestimoDito = { proposta: Proposta } | { erro: string };
/** O valor, as vezes e o juro ao mês fazem a conta; o resto que a proposta não disse aparece como falta. */
export function lerEmprestimo(en: Readonly<Record<string, unknown>>): EmprestimoDito {
  const valor = centavosDitos(en.valorDoEmprestimo, MAIOR_EMPRESTIMO);
  const juro = milesimosDitos(en.juroAoMes);
  const vezes = escrito(en.vezesDoEmprestimo, 10);
  const falta = [!valor && 'quanto emprestam', !vezes && 'em quantas vezes', juro === null && 'o juro por mês'].filter((x): x is string => !!x);
  if (falta.length) return { erro: `Para fazer a conta, falta ${nomes(falta)}. Está na proposta do banco. Pergunte só isso.` };
  const n = /^\d{1,3}/.exec(vezes) ? Number(/^\d{1,3}/.exec(vezes)![0]) : 0;
  if (valor === 'invalido' || juro === 'invalido' || n < 1 || n > 120) return { erro: 'Não entendi os números da proposta. Repita o valor, em quantas vezes e o juro por mês, e peça para a pessoa conferir.' };
  const [seguro, tarifa, imposto] = [en.seguroDoEmprestimo, en.tarifaDoEmprestimo, en.impostoDoEmprestimo].map((v) => centavosDitos(v, MAIOR_EMPRESTIMO));
  if ([seguro, tarifa, imposto].includes('invalido')) return { erro: 'Não entendi o seguro, a tarifa ou o imposto da proposta. Peça o valor em reais.' };
  return { proposta: { valorCentavos: valor!, vezes: n, juroMesMilesimos: juro!, seguroCentavos: seguro as number | null, tarifaCentavos: tarifa as number | null, impostoCentavos: imposto as number | null } };
}

// ─── O que a consulta devolve ──────────────────────────────────────────────────────────

/** Sem o saldo, a folha ou a venda não há conta: o que falta vem no lugar, e nunca "está tudo certo". */
const comoEsta = (c: CaixaLido): string => (c.conta ? frase(c.conta.faixa.titulo, c.conta.faixa.texto) : frase('Ainda não dá para fazer a conta do caixa', ...c.faltam.map((f) => f.texto)));
type Opcao = NonNullable<CaixaLido['conta']>['opcoes'][number];
const naLista = (c: CaixaLido): Opcao[] => (c.conta?.opcoes ?? []).filter((o) => o.naLista);
const daSaida = (o: Opcao): string => frase(o.nome, o.frase, o.resolve ? 'Resolve o aperto inteiro' : null);
/** A que resolve sem custar nada. */
const deGraca = (c: CaixaLido): string | null => {
  const o = naLista(c).find((x) => x.resolve && x.oQueMuda.some((l) => l.titulo === 'Custa' && l.valor === 'Nada'));
  return o ? daSaida(o) : null;
};
const E_PREVISAO = 'É previsão: diga isso, com o dia do saldo. Quem muda a data de uma conta, antecipa ou usa o limite é a pessoa, fora daqui.';

/** `escrevo`: os recados ao fornecedor saem pela conversa. */
export function caixaNaConversa(c: CaixaLido, escrevo: boolean): Dados {
  const semanas = c.conta?.semanas ?? [];
  return limpo({
    comoEsta: comoEsta(c),
    saldoDeHoje: c.saldo && `${c.saldo.centavos < 0 ? '-' : ''}${emReais(Math.abs(c.saldo.centavos))}. ${c.saldo.texto}`,
    porQue: c.conta?.porque,
    oQueResolve: naLista(c).map(daSaida),
    asSemanas: semanas.filter((s) => s.situacao !== 'folga').slice(0, 4).map((s) => frase(s.nome, s.topo.titulo, s.topo.texto)),
    datasCombinadas: c.combinadas.map((x) => `${x.nome}: ${x.texto}`),
    cuidado: [...c.avisos, ...(c.conta ? [E_PREVISAO] : [])],
    recadoAoFornecedor: escrevo && naLista(c).some((o) => o.recado && o.mudanca) ? 'O pedido de outra data ao fornecedor sai por recado_do_contrato, com qualRecado "compra".' : null,
    onde: ONDE_FICA,
  });
}

/** "E se eu usar o limite do banco?" */
export function limiteNaConversa(c: CaixaLido, { bolso }: Pick<CustoLido, 'bolso'>): Dados {
  const o = c.conta?.opcoes.find((x) => x.chave === 'limite');
  return limpo({
    comoEsta: comoEsta(c),
    oLimite: o ? frase(...o.oQueMuda.map((l) => `${l.titulo}: ${comMinuscula(l.valor)}${l.detalhe ? ` (${comMinuscula(l.detalhe)})` : ''}`), ...o.comoFaz) : 'Pela conta de hoje, o caixa não precisa do limite.',
    juroPorAno: bolso.tipos.map((t) => `${t.nome}: ${t.porAno ?? 'falta a taxa da semana'}`),
    deOndeEAJuro: frase(bolso.topo, bolso.dica),
    semPagarJuro: deGraca(c),
    onde: ONDE_FICA_O_CUSTO,
  });
}

/** "Pego o empréstimo?": a conta da proposta, com o caixa de hoje do lado. Não diz sim nem não. */
export function emprestimoNaConversa(p: Proposta, c: CaixaLido): Dados {
  const { parcelaCentavos, alemDoJuroCentavos, totalCentavos, porAno, falta } = contaDaProposta(p);
  return limpo({
    usei: `${emprestam(p)}, a ${porCento(p.juroMesMilesimos / 1000, 2, true)} ao mês. Diga estes números, para a pessoa conferir com o papel.`,
    parcela: `${plural(p.vezes, 'parcela', 'parcelas')} de ${emReais(parcelaCentavos)}`,
    alemDoJuro: alemDoJuroCentavos ? `${emReais(alemDoJuroCentavos)}, somando o que a proposta cobra de seguro, tarifa e imposto` : null,
    pagaNoTotal: emReais(totalCentavos),
    aMaisDoQueEmprestam: emReais(totalCentavos - p.valorCentavos),
    porAno: porAno === null ? null : `${porCento(porAno)} por ano, com tudo dentro`,
    falta: falta.length ? `Falta ${nomes(falta.map((f: FaltaNaProposta) => O_QUE_FALTA[f]))}: o total é maior do que este.` : null,
    oCaixaDeHoje: comoEsta(c),
    semPagarJuro: deGraca(c),
    quemDecide: 'Comece dizendo que quem decide é a pessoa, e que você mostra a conta. Não diga para pegar nem para não pegar.',
    paraComparar: `Guardar a proposta e comparar com outra é em ${ONDE_FICA_O_CUSTO}.`,
  });
}

export const RETIRADA_DESLIGADA = 'A pergunta das retiradas dos sócios está desligada em Ajustes do caixa.';
export const retiradasNaConversa = (s: SociosNaTela): Dados =>
  limpo({
    retiradas: s.retiradas.length ? s.retiradas.map((r) => `${r.titulo}: ${comMinuscula(r.texto)}`) : 'Nenhuma retirada de sócio no extrato, deste mês nem do mês passado.',
    resumo: s.resumo,
    aoContador: s.passaram,
    regra: s.dica,
    oQuePodeSer: s.opcoes.map((o) => `${o.valor}: ${o.nome} (${comMinuscula(o.explica)})`),
    comoAnotar: s.retiradas.some((r) => !r.anotada) ? 'A pessoa diz de quem é e o que é, e a anotação sai por propor_acao, com o id anotar_retirada.' : null,
    onde: ONDE_FICAM_AS_RETIRADAS,
  });

// ─── A retirada que a pessoa explica ───────────────────────────────────────────────────

/** O que o "Vou fazer" guarda. O valor e o dia são os do extrato. */
export interface RetiradaParaAnotar {
  id: string;
  versao: number;
  /** "R$ 6.000,00, na sexta, 22/01". */
  qual: string;
  oQueE: OQueEARetirada;
  quemId: string | null;
  quem: string;
  /** Quem confirma é a mesma pessoa de quem é a retirada. */
  minha: boolean;
  /** O que estava anotado, quando muda. */
  antes: string | null;
}
const MINHA = new Set(['eu', 'mim', 'meu', 'minha', 'eu mesmo', 'eu mesma', 'comigo', 'para mim', 'pra mim']);
const daRetirada = (r: RetiradaNaTela): string => `${emReais(r.centavos)}, ${comMinuscula(r.texto.split('.')[0])}`;
const quais = (L: readonly RetiradaNaTela[]): string => L.slice(0, 6).map(daRetirada).join('; ');

export function retiradaDita(en: Readonly<Record<string, unknown>>, s: SociosNaTela, eu: string, falas: readonly string[] | null): RetiradaParaAnotar | { erro: string } {
  const valor = centavosDitos(en.valorDaRetirada, MAIOR_EMPRESTIMO);
  const dia = escrito(en.diaDaRetirada, 10);
  if (valor === 'invalido' || (dia && !ehDia(dia))) return { erro: 'Não entendi de que retirada se fala. Diga o dia ou o valor dela.' };
  if (!s.retiradas.length) return { erro: 'Não há retirada de sócio no extrato, deste mês nem do mês passado.' };
  // Sem dizer qual: só as que ainda são uma pergunta.
  const L = s.retiradas.filter((r) => (valor === null || r.centavos === valor) && (!dia || r.quando === diaEscrito(dia)) && (valor !== null || !!dia || !r.anotada));
  if (!L.length) return { erro: valor === null && !dia ? 'Todas as retiradas do extrato já estão anotadas. Para mudar uma, diga o dia ou o valor dela.' : `Não achei esta retirada no extrato. As que há: ${quais(s.retiradas)}.` };
  if (L.length > 1) return { erro: `Pergunte qual delas: ${quais(L)}.` };
  const [r] = L;
  const oQueE = umDe(O_QUE_E_A_RETIRADA, en.oQueFoiARetirada);
  if (!oQueE) return { erro: `Pergunte o que é a retirada de ${daRetirada(r)}: ${s.opcoes.map((o) => `${o.nome} (${comMinuscula(o.explica)})`).join('; ')}. Quem escolhe é a pessoa.` };

  const dito = escrito(en.deQuemERetirada, 80);
  const quem = deQuemE(dito, s, eu, falas);
  if ('erro' in quem) return quem;
  const antes = r.oQueE && r.quem ? `${NOME_DA_RETIRADA[r.oQueE]}, de ${r.quemId === eu ? 'você' : deFora(r.quem, 40)}` : null;
  return { id: r.id, versao: r.versao, qual: daRetirada(r), oQueE, ...quem, antes };
}
function deQuemE(dito: string, s: SociosNaTela, eu: string, falas: readonly string[] | null): Pick<RetiradaParaAnotar, 'quemId' | 'quem' | 'minha'> | { erro: string } {
  const pessoa = (p: { id: string; nome: string }) => ({ quemId: p.id, quem: p.nome, minha: p.id === eu });
  const euMesmo = s.pessoas.find((p) => p.id === eu);
  if (MINHA.has(palavras(dito).join(' ')) && euMesmo) return pessoa(euMesmo);
  // Um sócio só na empresa: o botão ainda mostra o nome dele antes de gravar.
  if (!dito) return s.pessoas.length === 1 ? pessoa(s.pessoas[0]) : { erro: `Pergunte de quem é a retirada: ${s.pessoas.map((p) => (p.id === eu ? 'da própria pessoa' : p.nome)).join('; ')}, ou o nome de outro sócio.` };
  const achadas = acharPeloNome(s.pessoas, dito, (p) => [p.nome]);
  if (achadas.length > 1) return { erro: `Pergunte qual deles: ${achadas.map((p) => p.nome).join('; ')}.` };
  if (achadas.length) return pessoa(achadas[0]);
  // Quem não usa o Regem entra pelo nome que a pessoa disse nesta conversa, e não pelo que a IA completar.
  return falas && !nomeDito(dito, falas) ? { erro: 'Pergunte o nome do sócio de quem é a retirada.' } : { quemId: null, quem: deFora(dito, 80), minha: false };
}

/** "Anotar que a retirada de R$ 6.000,00, na sexta, 22/01, foi adiantamento, sua." */
export const oQueAnoto = (r: RetiradaParaAnotar): { titulo: string; linhas: string[] } => ({
  titulo: 'Anotar o que foi a retirada.',
  linhas: [`A retirada: ${r.qual}`, `De quem: ${r.minha ? 'você' : deFora(r.quem, 60)}`, `O que foi: ${NOME_DA_RETIRADA[r.oQueE]}`, ...(r.antes ? [`Hoje está anotada como: ${r.antes}`] : [])],
});
/** Depois de gravar, o que falta para aquele tipo. O Regem não promete lembrar do que não guarda. */
const DEPOIS: Record<OQueEARetirada, string> = {
  pro_labore: 'Salário de sócio paga INSS e imposto: confira com o contador se ele já sabe.', lucro: 'Se passar do valor do mês, a tela mostra a pergunta para levar ao contador.',
  adiantamento: 'Quando o dinheiro voltar, ou for descontado, mude aqui ou na tela.', conta_da_empresa: 'Falta juntar a nota do que ele pagou: guarde com o contador.',
};
export const anotadaComo = (oQueE: OQueEARetirada): string => `Anotado como ${comMinuscula(NOME_DA_RETIRADA[oQueE])}. ${DEPOIS[oQueE]}`;
