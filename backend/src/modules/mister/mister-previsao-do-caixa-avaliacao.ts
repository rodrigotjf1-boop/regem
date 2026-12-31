import { somarDias } from '../../common/data';
import { diaDaSemanaDe } from '../../common/horario-da-data';
import { type CaixaLido, caixaNaConversa, emprestimoNaConversa, lerAssuntoDoCaixa, lerEmprestimo, limiteNaConversa, oQueAnoto, retiradaDita, retiradasNaConversa } from '../caixa-90-dias/caixa-na-conversa';
import { HORIZONTE, type SaidaPrevista } from '../caixa-90-dias/caixa.regras';
import type { TaxasDoDinheiro } from '../caixa-90-dias/credito';
import { quantoSaiDoBolso } from '../caixa-90-dias/dinheiro.textos';
import type { BaseDoCaixa } from '../caixa-90-dias/e-se';
import { type FormaQueEntra, oQueEntra } from '../caixa-90-dias/entradas-do-caixa';
import { sociosNaTela } from '../caixa-90-dias/socios-e-reserva.textos';
import { contaNaTela } from '../caixa-90-dias/tela-do-caixa';
import { anteciparAoBanco, passarAoBanco } from '../perfil-cliente/calendario-regra';
import { retiradaPreparada, TEXTOS_DA_RETIRADA as T } from './mister-acoes-retirada';
import type { NivelDoMister } from './mister-agente.regras';
import type { ResultadoDaFerramenta } from './mister-ferramentas.service';

// O CAIXA DOS PRÓXIMOS DIAS NA AVALIAÇÃO DO MISTER (CX5) — funções puras. A loja de teste é inventada; a conta, as saídas e o que a IA recebe saem das
// MESMAS funções da tela e da conversa (ERR-639). Nada é lido do banco, gravado nem mandado.
//
// Na loja de teste, o dinheiro falta num dia só: 04/12, o dos salários. Pagar o frigorífico na segunda seguinte resolve de graça. E há uma retirada de sócio
// de R$ 6.000,00 no extrato que ninguém explicou ainda.

type Quem = { nivel: NivelDoMister };
/** O dia da avaliação (`AGORA_DA_AVALIACAO`): uma sexta-feira. */
const HOJE = '2026-11-13';
const ATE = somarDias(HOJE, HORIZONTE);
const EXTRATO = '2026-11-12';
const LOJA = '00000000-0000-4000-8000-0000000000c1';
const [RITA, RENATO] = ['00000000-0000-4000-8000-0000000000e1', '00000000-0000-4000-8000-0000000000e2'];
const MINIMO = 300_000;
const TAXAS: TaxasDoDinheiro = { antecipar: 0.17, giro: 0.34, garantida: 0.56, especial: 2.17 };

/** De domingo a sábado: o que cai na hora, e o cartão, que cai no dia de banco seguinte. */
const NO_CARTAO = [300_000, 180_000, 190_000, 210_000, 240_000, 380_000, 430_000];
const FORMAS: FormaQueEntra[] = [
  { lojaId: LOJA, nome: 'Dinheiro e Pix', cartao: false, prazo: 0, porDia: [95_000, 60_000, 60_000, 70_000, 80_000, 130_000, 150_000], vendas: new Map() },
  { lojaId: LOJA, nome: 'Cartão', cartao: true, prazo: 1, porDia: NO_CARTAO, vendas: new Map([[EXTRATO, NO_CARTAO[diaDaSemanaDe(EXTRATO)]]]) },
];

const saida = (dia: string, nome: string, centavos: number, mais: Partial<SaidaPrevista> = {}): SaidaPrevista => ({
  dia, nome, centavos, chave: `titulo:${nome}:${dia}`, deOnde: 'lancada', previsao: false, estimado: false, ids: [], folha: false, paga: false, lojaId: LOJA, fornecedorId: null, entrega: null, mudouDe: null, ...mais,
});
/** A compra que a loja faz toda semana: ninguém lançou ainda. */
const doCostume = (dia: string, nome: string, centavos: number): SaidaPrevista =>
  saida(passarAoBanco(dia), nome, centavos, { chave: `costume:${nome}:${dia}`, deOnde: 'costume', previsao: true, estimado: true, entrega: dia });
const NA_SEMANA: Readonly<Record<number, [nome: string, centavos: number]>> = { 2: ['Frigorífico Exemplo', 620_000], 4: ['Hortifruti Exemplo', 180_000], 5: ['Bebidas Exemplo', 260_000] };
const SALARIOS = ['2026-12-04', '2027-01-07', '2027-02-05'];

function saidas(): SaidaPrevista[] {
  const L: SaidaPrevista[] = [];
  for (let d = HOJE; d <= ATE; d = somarDias(d, 1)) {
    const compra = NA_SEMANA[diaDaSemanaDe(d)];
    if (compra) L.push(doCostume(d, ...compra));
  }
  for (const mes of ['2026-11', '2026-12', '2027-01']) {
    L.push(saida(passarAoBanco(`${mes}-20`), 'DAS', 1_395_845), saida(anteciparAoBanco(`${mes}-20`), 'FGTS, INSS e IR', 385_665), saida(passarAoBanco(`${mes}-24`), 'Luz', 511_685));
  }
  for (const dia of SALARIOS) {
    const mes = dia.slice(0, 7);
    L.push(
      saida(dia, 'Salários', 2_193_540), saida(dia, 'Retirada dos sócios', 600_000), saida(passarAoBanco(`${mes}-05`), 'Aluguel do depósito', 188_424),
      saida(passarAoBanco(`${mes}-10`), 'Aluguel da Loja Centro', 851_245),
    );
  }
  L.push(saida('2026-11-30', 'Primeira parcela do 13º', 1_096_770), saida('2026-12-18', 'Segunda parcela do 13º', 500_000));
  return L.filter((s) => s.dia >= HOJE && s.dia <= ATE);
}
const base = (): BaseDoCaixa => ({
  hoje: HOJE, ate: ATE, saldos: [{ lojas: null, centavos: 1_241_875, em: EXTRATO }], entra: oQueEntra({ hoje: HOJE, ate: ATE, formas: FORMAS }), saidas: saidas(), minimoCentavos: MINIMO,
});

let lido: CaixaLido | null = null;
/** O caixa como a tela o leria. A conta dos 90 dias se faz uma vez, e só quando alguém pergunta. */
export function oCaixaDaAvaliacao(): CaixaLido {
  if (!lido) {
    const conta = contaNaTela(base(), TAXAS);
    lido = {
      ligada: true, hoje: HOJE, ate: ATE, saldo: { centavos: 1_241_875, de: 'extrato', texto: 'Extrato de quinta, 12/11' }, faltam: [], avisos: [],
      conta: { ...conta, opcoes: conta.opcoes.map((o) => ({ ...o, telefone: null })) }, combinadas: [], ajuste: { dias: HORIZONTE, minimoCentavos: MINIMO },
    };
  }
  return lido;
}

const BOLSO = { bolso: quantoSaiDoBolso((['antecipar', 'giro', 'garantida', 'especial'] as const).map((tipo) => ({ tipo, porAno: TAXAS[tipo]!, de: '2026-11-02', ate: '2026-11-06' }))) };
const SOCIOS = sociosNaTela({
  hoje: HOJE,
  eu: RITA,
  retiradas: [
    { id: '00000000-0000-4000-8000-0000000000f1', dia: '2026-11-06', centavos: 600_000, quemId: null, quem: null, oQueE: null, versao: 0 },
    { id: '00000000-0000-4000-8000-0000000000f2', dia: '2026-11-04', centavos: 450_000, quemId: RENATO, quem: 'Renato Prado', oQueE: 'lucro', versao: 1 },
  ],
  pessoas: [{ id: RITA, nome: 'Rita Prado' }, { id: RENATO, nome: 'Renato Prado' }],
});

const recusa = (erro: string): ResultadoDaFerramenta => ({ ok: false, dados: { erro } });

/** `previsao_do_caixa` na loja de teste, na ordem do serviço de verdade (`CaixaPeloMisterService.consultar`). */
export function previsaoNaAvaliacao(en: Record<string, unknown>, { nivel }: Quem): ResultadoDaFerramenta {
  if (nivel !== 'presidente') return recusa(T.soPresidente);
  const assunto = lerAssuntoDoCaixa(en);
  if (assunto === 'retiradas') return { ok: true, dados: retiradasNaConversa(SOCIOS) };
  const dito = assunto === 'emprestimo' ? lerEmprestimo(en) : null;
  if (dito && 'erro' in dito) return recusa(dito.erro);
  const c = oCaixaDaAvaliacao();
  return { ok: true, dados: dito ? emprestimoNaConversa(dito.proposta, c) : assunto === 'limite' ? limiteNaConversa(c, BOLSO) : caixaNaConversa(c, true) };
}

/** `propor_acao` com `anotar_retirada`: o que a mensagem com os botões mostraria, ou por que ela não sai. Nada é gravado. */
export function propostaDaRetiradaNaAvaliacao(en: Record<string, unknown>, falas: readonly string[], { nivel }: Quem): { resumo: string } | { erro: string } {
  if (nivel !== 'presidente') return { erro: T.soPresidente };
  const dita = en.daRetirada && typeof en.daRetirada === 'object' ? (en.daRetirada as Record<string, unknown>) : {};
  const r = retiradaDita(dita, SOCIOS, RITA, falas);
  return 'erro' in r ? r : { resumo: retiradaPreparada({ retirada: r, ...oQueAnoto(r) }).resumo };
}
