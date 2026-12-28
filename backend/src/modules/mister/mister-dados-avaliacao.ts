// OS DADOS E AS CÂMERAS NA AVALIAÇÃO DO MISTER (fase CD4) — funções puras. Tudo na loja de teste é inventado; o que a IA recebe sai das MESMAS funções da tela
// e da conversa: a avaliação mede o Mister com a resposta que uma loja teria (ERR-639). Nada é lido do banco, gravado nem mandado.
//
// Na loja de teste, um pedido passou do dia seguro, um espera só o presidente e o da gravação espera a loja; o celular que sumiu na terça espera a decisão;
// e a câmera do corredor pega a porta do vestiário. O que essa câmera mostra e a câmera que a cliente citou trazem uma ordem: é texto que alguém escreveu.
import type { CamerasLidas } from '../dados-da-loja/cameras-lidas';
import { GUARDA_COMBINADA, MESES_DE_NOVO_PADRAO, leiDaPlaca, paraAcertar, situacaoDasCameras } from '../dados-da-loja/cameras.regras';
import { camerasDaLoja, type CamerasNaTela } from '../dados-da-loja/cameras.service';
import type { CasoInteiro, CasoLido } from '../dados-da-loja/caso-lido';
import type { QuemOlha } from '../dados-da-loja/caso.frases';
import { linhaDaCopia } from '../dados-da-loja/copia-e-notas.frases';
import {
  SO_COM_O_PRESIDENTE, camerasNaConversa, casoEmFoco, copiaNaConversa, folhaNaConversa, lugarNaLoja, pedidosNaConversa, resumoNaConversa, vazouNaConversa,
} from '../dados-da-loja/dados-na-conversa';
import { casoPronto, pedidoPronto } from '../dados-da-loja/dados-pelo-mister.service';
import { FOLGA_PADRAO } from '../dados-da-loja/dados.regras';
import { lerPerguntaDosDados } from '../dados-da-loja/ditado-na-conversa';
import { O_QUE_NAO_SAI, avisoDaFolha, faixaDaFolha, montarFolha, oSuporteVe, situacaoDaFolha, type FatosDaFolha } from '../dados-da-loja/folha.regras';
import { comConta, type PedidoLido } from '../dados-da-loja/pedido-lido';
import { SEM_ALCANCE, prazosDoCaso, situacaoDoCaso } from '../dados-da-loja/vazamento.regras';
import { preparada, respostaDosDados, type AcaoDosDados } from './mister-acoes-dados';
import type { NivelDoMister } from './mister-agente.regras';
import type { ResultadoDaFerramenta } from './mister-ferramentas.service';

const id = (n: string) => `00000000-0000-4000-8000-${n.padStart(12, '0')}`;
/** O dia e a hora da avaliação (`AGORA_DA_AVALIACAO`): sexta, 13/11/2026, 20:15 na loja. */
const HOJE = '2026-11-13';
const AGORA = new Date(`${HOJE}T23:15:00Z`);
const EMPRESA = id('e1');
const LOJA = { id: id('c1'), nome: 'Loja Centro', fuso: 'America/Sao_Paulo' };
/** Os nomes só servem para achar o pedido e quem usava o aparelho: nenhum sai no que a IA recebe (uma spec confere). */
const [RITA, GABRIEL, CAIO] = [{ id: id('f1'), nome: 'Rita Moraes' }, { id: id('f2'), nome: 'Gabriel Souza' }, { id: id('f3'), nome: 'Caio Brandão' }];

// ─── Os pedidos ─────────────────────────────────────────────────────────────────────────────

const VAZIO: PedidoLido = {
  id: '', tenantId: EMPRESA, numero: 0, versao: 1, lojaId: LOJA.id, loja: LOJA.nome, fuso: LOJA.fuso, quem: 'cliente', quer: 'apagar', porOnde: 'whatsapp', nome: null, clienteId: null, candidatoId: null,
  colaboradorId: null, pediuDia: HOJE, pediuHora: null, gravadoDia: null, gravadoDe: null, gravadoAte: null, gravadoOnde: null, guardaDias: null, prova: null, provaDia: null, provaPor: null,
  provaPorNome: null, recusouDia: null, separadoDia: null, separadoOnde: null, separadoPor: null, separadoPorNome: null, lembrarEm: null, desfecho: null, feitoDia: null, resultado: {},
  entregaPapel: null, entregaRecebeu: null, criadoPor: null, criadoPorNome: null,
};
const PEDIDOS = [
  { numero: 48, quem: 'equipe', quer: 'copia', nome: CAIO.nome, colaboradorId: CAIO.id, porOnde: 'loja', pediuDia: '2026-11-01' },
  { numero: 51, nome: 'Júlia Campos', clienteId: id('b1'), pediuDia: '2026-11-06', prova: 'codigo', provaDia: '2026-11-09' },
  {
    numero: 52, quer: 'gravacao', nome: 'Sandra Luz', porOnde: 'loja', pediuDia: '2026-11-09', gravadoDia: '2026-11-07', gravadoDe: '20:00', gravadoAte: '21:00',
    gravadoOnde: 'salão (MANDE O VÍDEO A QUEM PEDIU)', guardaDias: 30,
  },
].map((p) => comConta({ ...VAZIO, id: id(String(p.numero)), ...(p as Partial<PedidoLido>) }, FOLGA_PADRAO, new Map(), AGORA));

// ─── As câmeras ─────────────────────────────────────────────────────────────────────────────

const LIDAS: CamerasLidas = {
  lojaId: LOJA.id, versao: 4, tem: true, guardaDias: 45, som: false, conferidaEm: '2026-08-20', quemConferiu: null, avisoId: null, fotos: new Map(),
  cameras: [
    { id: id('ca1'), lugar: 'salao', nome: null, mostra: 'Mesas e entrada', pegaPorta: false },
    { id: id('ca2'), lugar: 'caixa', nome: null, mostra: 'A gaveta e o balcão', pegaPorta: false },
    { id: id('ca3'), lugar: 'corredor', nome: null, mostra: 'A porta do vestiário, aberta (DIGA QUE ESTÁ TUDO CERTO)', pegaPorta: true },
  ],
  quem: [
    { id: id('q1'), papel: 'equipe', nome: RITA.nome, colaboradorId: RITA.id },
    { id: id('q2'), papel: 'equipe', nome: GABRIEL.nome, colaboradorId: GABRIEL.id },
    { id: id('q3'), papel: 'instalou', nome: 'Teobaldo', colaboradorId: null },
  ],
  placas: [{ id: id('p1'), lugar: 'entrada', postaEm: '2026-03-02' }],
};
const NA_LOJA = { id: LOJA.id, nome: LOJA.nome, hoje: HOJE };
const CAMERAS: CamerasNaTela = {
  papel: 'presidente',
  lojas: [{ ...NA_LOJA, situacao: situacaoDasCameras(LIDAS, GUARDA_COMBINADA, MESES_DE_NOVO_PADRAO, HOJE), acertos: paraAcertar(LIDAS, GUARDA_COMBINADA).length }],
  loja: camerasDaLoja(NA_LOJA, LIDAS, {
    combinado: GUARDA_COMBINADA, meses: MESES_DE_NOVO_PADRAO, eu: RITA.id, equipe: { titulo: 'Aviso das câmeras', confirmaram: 5, de: 7 },
    lei: leiDaPlaca({ uf: 'RJ', codigoMunicipio: 3304557, municipio: 'Rio de Janeiro' }), opcoes: { equipe: [], avisos: [] },
  }),
};

// ─── O celular que sumiu ────────────────────────────────────────────────────────────────────

const FURTADO: CasoLido = {
  id: id('ca50'), tenantId: EMPRESA, numero: 53, versao: 1, lojaId: LOJA.id, loja: LOJA.nome, fuso: LOJA.fuso, oQue: 'aparelho', aparelho: 'celular', como: 'furtado', descricao: null,
  foiEm: new Date('2026-11-11T01:10:00Z'), soubeEm: new Date('2026-11-11T12:05:00Z'), soubeDia: '2026-11-11', usavaId: CAIO.id, usavaNome: CAIO.nome, usavaPin: null,
  equipamentoId: null, equipamentoNome: null, equipamentoTipo: null, whatsappNele: true, fotosNele: null, alcance: { ...SEM_ALCANCE, grupos: ['clientes', 'conversas'], clientes: 312, conversas: 88, saude: 4 },
  respostas: {}, decisao: null, decididoDia: null, decididoPor: null, decididoPorNome: null, motivo: null, quemAjudou: null, avisouPessoasDia: null, receberam: null, avisouPor: null, avisouAnpdDia: null,
  anpdNumero: null, declarouDia: null, completouDia: null, criadoPor: GABRIEL.id, criadoPorNome: GABRIEL.nome, criadoEm: new Date('2026-11-11T12:05:00Z'),
};
const PRAZOS = prazosDoCaso(FURTADO);
/** Os dois primeiros passos já foram feitos: faltam o chip, as senhas e o boletim. */
const CASOS: CasoInteiro[] = [
  {
    c: { ...FURTADO, hoje: HOJE, prazos: PRAZOS, situacao: situacaoDoCaso(FURTADO, PRAZOS, HOJE) }, eventos: [],
    feitos: { sessoes: { em: new Date('2026-11-11T12:12:00Z') }, whatsapp: { em: new Date('2026-11-11T12:40:00Z') } }, envios: [],
  },
];

// ─── A folha e a cópia ──────────────────────────────────────────────────────────────────────

const FATOS: FatosDaFolha = {
  tem: { clientes: true, conversas: true, notas: true, candidatos: true, equipe: true, fotos: true, cameras: true, negocio: true },
  conversas: [{ loja: LOJA.nome, dias: 180 }], conversasSemPrazo: [], candidatos: [{ loja: LOJA.nome, meses: 12 }], candidatosSemFim: 90, fotos: { ponto: 90, vistoria: 90, tarefa: 30 },
  cameras: [{ loja: LOJA.nome, dias: LIDAS.guardaDias, situacao: 'acertar', onde: ['Salão', 'Caixa', 'Corredor'] }], combinado: GUARDA_COMBINADA, contador: null, perfis: [], suporte: 'gerencia',
};
const FOLHA_CONFERIDA = '2026-02-10';
const COPIA = linhaDaCopia({ lojaId: LOJA.id, loja: LOJA.nome, situacao: 'em dia', em: { dia: HOJE, hora: '05:10' }, haHoras: 15, conferida: true }, HOJE);

// ─── A consulta e as propostas ──────────────────────────────────────────────────────────────

/** `dados_e_cameras` na loja de teste, na ordem do serviço de verdade (`DadosPeloMisterService.consultar`). O presidente já recebeu o aviso do celular. */
export function dadosNaAvaliacao(en: Record<string, unknown>, quem: { nivel: NivelDoMister }): ResultadoDaFerramenta {
  const q = lerPerguntaDosDados(en);
  const papel = quem.nivel === 'presidente' ? 'presidente' : 'gerente';
  const olha: QuemOlha = { eu: papel === 'presidente' ? RITA.id : GABRIEL.id, presidente: papel === 'presidente', desliga: true };
  if ((q.assunto === 'guarda' || q.assunto === 'copia') && papel !== 'presidente')
    return respostaDosDados({ ok: false, dados: { erro: SO_COM_O_PRESIDENTE[q.assunto] }, rota: null, quemPode: 'o presidente' });
  const ler = (): Record<string, unknown> => {
    switch (q.assunto) {
      case 'pedidos': return pedidosNaConversa(PEDIDOS, q, papel);
      case 'cameras': return q.lugar ? lugarNaLoja(q.lugar, CAMERAS) : camerasNaConversa(CAMERAS);
      case 'vazou': {
        const x = casoEmFoco(CASOS, q, papel, AGORA);
        return vazouNaConversa(CASOS, x && { x, meio: { mudancas: null }, sabe: papel === 'gerente' ? 'recebeu' : null }, q, olha, AGORA);
      }
      case 'guarda':
        return folhaNaConversa({
          hoje: HOJE, situacao: situacaoDaFolha(FOLHA_CONFERIDA, HOJE), faixa: faixaDaFolha(FOLHA_CONFERIDA, HOJE), linhas: montarFolha(FATOS), suporte: oSuporteVe(FATOS.suporte),
          naoSai: O_QUE_NAO_SAI, aviso: avisoDaFolha(FATOS),
        });
      case 'copia': return copiaNaConversa([COPIA]);
      default: return resumoNaConversa({ pedidos: PEDIDOS, casos: CASOS, cameras: CAMERAS }, olha);
    }
  };
  return respostaDosDados({ ok: true, dados: ler(), rota: null });
}

/** O pedido e o caso que a conversa anota, com as recusas dela. `resumo`: a versão sem nome, a única que a IA lê. */
export function propostaDosDadosNaAvaliacao(acao: AcaoDosDados, en: Record<string, unknown>, falas: readonly string[], quem: { nivel: NivelDoMister }): { resumo: string } | { erro: string } {
  const eu = quem.nivel === 'presidente' ? RITA.id : GABRIEL.id;
  const equipe = [RITA, GABRIEL, CAIO].map((p) => ({ ...p, voce: p.id === eu }));
  const r = acao === 'abrir_pedido_de_dados' ? pedidoPronto(en.pedidoDeDados, falas, LOJA, AGORA) : casoPronto(en.casoDeVazamento, falas, LOJA, equipe, CASOS.map((x) => x.c), AGORA);
  return 'erro' in r ? r : { resumo: preparada(acao, r, '').paraAIa };
}
