import { somarDias } from '../../../common/data';
import type { LidoPeloMister, ProntoPeloMister, SemPronto } from '../../../common/pelo-mister';
import type { CartaoDosAssistentes } from '../../assistentes-de-ia/assistentes-de-ia.service';
import { oGoogleNaConversa } from '../../assistentes-de-ia/google/google-na-conversa';
import { aVitrineNaConversa, oPedidoDaVitrine } from '../../assistentes-de-ia/vitrine-na-conversa';
import { emOrdem, noRegem, proximaConferencia, situacaoDoFato, type Fato } from '../../assistentes-de-ia/vitrine.contas';
import { emReais, NOME_DO_CANAL, TITULO_DA_RECUSA, tituloDasVendas, tituloDoEstoque, tituloDosPedidos } from '../../ia-do-dono/consulta.contas';
import { ROTA_DA_VITRINE } from '../../ia-do-dono/ia.nomes';
import { AJUSTE_PADRAO, veOnde } from '../../ia-do-dono/ligacao.contas';
import {
  asDitas, asLeituras, asLigacoesNaConversa, lerPerguntaDaIa, LIGAR_E_NA_TELA, oQueDesligar, oQueElaLeuNaConversa, oQueRenovar, qualE, type LeituraDela,
} from '../../ia-do-dono/ligacoes-na-conversa';
import type { LigacaoNaTela, QuadroDoPresidente } from '../../ia-do-dono/tela.service';
import type { NivelDoMister } from '../mister-agente.regras';
import { TEXTOS_DAS_PECAS } from './pecas';

// OS ASSISTENTES DE IA E A IA DO DONO NA AVALIAÇÃO DO MISTER (VI4) — funções puras. Tudo na loja de teste é inventado; as frases, as contas e as recusas
// saem das MESMAS funções da conversa (ERR-639). Nada é lido do banco nem gravado, e nenhum endereço de ligação existe aqui.
//
// É sexta, 13/11/2026, às 20:15. Faltam a resposta do feriado de 20/11 e os alérgenos de 12 dos 48 pratos, e o Google, lido ontem, fecha a loja às 22:00. O
// Claude do presidente parou de madrugada, o da Marina vence em 7 dias, e o ChatGPT do presidente leu a loja ontem.

const LOJA = { id: '00000000-0000-4000-8000-0000000000c1', nome: 'Loja Centro' };
const HOJE = '2026-11-13';
const ONTEM = somarDias(HOJE, -1);
const id = (n: number): string => `00000000-0000-4000-8000-${String(700 + n).padStart(12, '0')}`;

// ─── A vitrine ───────────────────────────────────────────────────────────────

const fato = (item: Fato['item'], f: Pick<Fato, 'nome' | 'muda' | 'regem'> & Partial<Fato>): Fato => ({ id: `${id(1)}:${item}`, item, unidadeId: LOJA.id, loja: LOJA.nome, ...f });
const FATOS: Fato[] = [
  fato('horario', { nome: 'Horário da semana', muda: 'horarios', regem: 'De terça a domingo das 18:00 às 23:30', google: 'De terça a domingo das 18:00 às 22:00' }),
  fato('feriado', { nome: 'Feriado de 20/11', muda: 'horarios', regem: null, nota: 'Falta dizer como a loja fica. Sem resposta, o assistente diz das 18:00 às 23:30.' }),
  fato('telefone', { nome: 'Telefone', muda: 'loja', regem: '(00) 5555-0140', google: '(00) 5555-0140', contato: true }),
  fato('endereco', { nome: 'Endereço', muda: 'loja', regem: 'Rua das Laranjeiras de Teste, 100' }),
  fato('descricao', { nome: 'Descrição dos pratos', muda: 'cardapio', regem: null, tem: 48, de: 48 }),
  fato('alergenos', { nome: 'Alérgenos', muda: 'cardapio', regem: null, tem: 36, de: 48 }),
];
function oCartao(presidente: boolean): CartaoDosAssistentes {
  const fatos = emOrdem(FATOS).map((f) => ({ ...f, regem: undefined, situacao: situacaoDoFato(f), noRegem: noRegem(f) }));
  return {
    presidente, hoje: HOJE, fatos, pedidos: [], proxima: proximaConferencia(HOJE, '2026-11-20'),
    cardapios: [{ id: id(1), unidadeId: LOJA.id, loja: LOJA.nome, ativo: true, leem: true }],
    contagem: { todos: fatos.length, diferente: 1, branco: 0, preencher: 2, certo: 3 },
    google: [{ unidadeId: LOJA.id, loja: LOJA.nome, situacao: 'ligada', lidaEm: `${ONTEM}T08:00:00.000Z`, falha: null }],
    chegou: { dias: 30, desde: '2026-10-15', total: 41, por: [{ assistente: 'chatgpt', nome: 'ChatGPT', quantos: 32 }, { assistente: 'gemini', nome: 'Gemini', quantos: 9 }] },
  } as unknown as CartaoDosAssistentes;
}

// ─── As ligações ─────────────────────────────────────────────────────────────

const ligacao = (n: number, l: Pick<LigacaoNaTela, 'ia' | 'eu' | 'dono' | 'assuntos' | 'situacao' | 'ate'> & Partial<LigacaoNaTela>): LigacaoNaTela => ({
  id: id(n), onde: veOnde(null, [LOJA.nome]), podeVer: l.assuntos, desde: somarDias(l.ate, -AJUSTE_PADRAO.valeDias), valeDias: AJUSTE_PADRAO.valeDias, limiteHora: AJUSTE_PADRAO.limiteHora,
  ligadaPor: { eu: true, nome: 'Dona' }, entrou: true, parou: null, semana: { consultas: 0, recusadas: 0, ultima: null }, versao: 1, ...l,
});
const QUADRO: QuadroDoPresidente = {
  presidente: true, hoje: HOJE, ajuste: { ...AJUSTE_PADRAO, versao: 0 }, pessoas: [], pin: { tipo: 'digitar' } as never,
  ligacoes: [
    ligacao(11, {
      ia: 'claude', eu: true, dono: 'Dona', assuntos: ['vendas', 'pedidos', 'estoque'], situacao: 'parada', ate: '2027-01-20', semana: { consultas: 88, recusadas: 0, ultima: { dia: HOJE, hora: '03:12' } },
      parou: { por: 'limite', dia: HOJE, hora: '03:12', consultas: 61, limite: AJUSTE_PADRAO.limiteHora },
    }),
    ligacao(12, { ia: 'claude', eu: false, dono: 'Marina Duarte', assuntos: ['pedidos', 'estoque'], situacao: 'vencendo', ate: somarDias(HOJE, 7), semana: { consultas: 14, recusadas: 1, ultima: { dia: ONTEM, hora: '16:40' } } }),
    ligacao(13, { ia: 'chatgpt', eu: true, dono: 'Dona', assuntos: ['vendas', 'pedidos', 'estoque'], situacao: 'ligada', ate: '2027-01-28', semana: { consultas: 9, recusadas: 1, ultima: { dia: ONTEM, hora: '09:31' } } }),
  ],
  pedidos: [],
};
const leitura = (hora: string, l: Partial<LeituraDela> & Pick<LeituraDela, 'assunto' | 'titulo'>): LeituraDela =>
  ({ ia: 'chatgpt', eu: true, dono: 'Dona', loja: null, situacao: 'ok', motivo: null, em: { dia: ONTEM, hora }, saiu: [], linhas: l.saiu?.length ?? 0, fora: [], ...l });
/** A mais nova primeiro, como a tela lê. */
const LEITURAS: LeituraDela[] = [
  leitura('09:31', { assunto: 'outro', titulo: TITULO_DA_RECUSA.cliente, situacao: 'nao', motivo: 'cliente' }),
  leitura('09:30', { assunto: 'estoque', titulo: tituloDoEstoque({ ver: 'abaixo_do_minimo', item: null, quantos: 0, loja: null }), saiu: [['Queijo prato', '2,4 kg, mínimo 5 kg'], ['Batata congelada', '8 kg, mínimo 20 kg']] }),
  leitura('09:29', { assunto: 'pedidos', titulo: tituloDosPedidos({ de: '2026-11-11', ate: '2026-11-11', ver: 'quantos', loja: null, hoje: ONTEM }), saiu: [['Pedidos', '74']] }),
  leitura('09:28', {
    assunto: 'vendas', titulo: tituloDasVendas({ de: '2026-11-11', ate: '2026-11-11', por: 'canal', loja: null, hoje: ONTEM }), situacao: 'parte', fora: ['ifood'],
    saiu: [[NOME_DO_CANAL.balcao, emReais(198_240)], [NOME_DO_CANAL.digital, emReais(141_610)]],
  }),
];

// ─── A consulta, e o que se propõe ───────────────────────────────────────────

type Quem = { nivel: NivelDoMister; verValores: boolean };

export function iaNaAvaliacao(en: Record<string, unknown>, q: Quem): LidoPeloMister | SemPronto {
  const presidente = q.nivel === 'presidente';
  const p = lerPerguntaDaIa(en, presidente);
  if ('erro' in p) return p;
  if (p.assunto === 'google') return oGoogleNaConversa(oCartao(presidente));
  if (p.assunto === 'ligar') return LIGAR_E_NA_TELA[presidente ? 'presidente' : 'gerente'];
  if (p.assunto === 'vitrine') {
    const lida = aVitrineNaConversa(oCartao(presidente));
    return 'erro' in lida ? (lida as unknown as SemPronto) : { dados: lida, rota: ROTA_DA_VITRINE };
  }
  if (p.assunto === 'ligacoes') return { dados: asLigacoesNaConversa(QUADRO) };
  const pediuUma = !!p.ia || !!p.dono, dia = p.dia ?? HOJE;
  const quais = pediuUma ? asDitas(QUADRO.ligacoes, p) : QUADRO.ligacoes;
  const itens = LEITURAS.filter((l) => l.em.dia === dia && quais.some((x) => x.ia === l.ia && x.eu === l.eu));
  return asLeituras(oQueElaLeuNaConversa({ dia, hoje: HOJE, itens, total: itens.length, valores: q.verValores, qual: pediuUma ? quais.map(qualE).join('; ') : null }));
}

export function propostaDaIaNaAvaliacao(acao: string, en: Record<string, unknown>, q: Quem): ProntoPeloMister | SemPronto {
  const presidente = q.nivel === 'presidente';
  if (acao === 'vitrine_pedir') return oPedidoDaVitrine(oCartao(presidente), LOJA.id, en.daIa);
  if (!presidente) return { erro: TEXTOS_DAS_PECAS.naoExiste };
  return acao === 'ia_renovar' ? oQueRenovar(QUADRO, en.daIa) : oQueDesligar(QUADRO, en.daIa);
}
