import type { Loja } from '../compras-prontas.comum';
import { quandoNaLoja } from '../pedidos-prontos.telas';
import type { AvisoDoPlastico } from '../plastico';
import type { RascunhoLido } from '../rascunhos.banco';
import { alertasDoTexto } from './alertas';
import { MAXIMO_DO_TEXTO, situacaoDoEnvio, type Canal, type Decisao, type SituacaoDoEnvio } from './envio';
import type { EnvioLido } from './envio.banco';
import {
  esperando, fraseDeEnviar, NAO_CHEGOU, NAO_RESPONDEU, NAO_SEI, paraOnde, paraQuem, porQueNaoManda, porQueOPin, SELOS, semDinheiro, tetoPorExtenso, type Linha,
} from './envio.textos';
import type { TipoDaMensagem } from './mensagens';
import type { OQueSai } from './o-que-sai.leitura';

// O ENVIO COMO A PESSOA O VÊ: antes de mandar (o diálogo), depois (a mensagem, no que deu e o que ele respondeu) e no pedido pronto.

/** O botão de quem olha: "Mandar", "Pedir ao presidente", ou nenhum. */
export type Acao = 'mandar' | 'pedir' | 'nao';
const ACAO = { manda: 'mandar', pede: 'pedir', ninguem: 'nao' } as const satisfies Record<Decisao['quem'], Acao>;

// ─── Depois de mandar ────────────────────────────────────────────────────────

export type EnvioNaTela = {
  id: string;
  rascunhoId: string;
  numero: number;
  listaId: string | null;
  situacao: SituacaoDoEnvio;
  selo: string;
  /** "hoje, às 10:20" */
  quando: string;
  /** "Caio, por e-mail" */
  para: string;
  /** O e-mail, ou "Final 31." */
  onde: string;
  quem: string | null;
  /** O que a pessoa precisa saber, ou fazer. */
  frase: string | null;
  texto: string;
  /** `alertas`: o que olhar antes de acreditar nesta. */
  respostas: { quando: string; texto: string; quem: string | null; alertas: string[] }[];
  /** Para ligar para ele. */
  telefone: string | null;
  /** Não se sabe se foi: a pessoa confere com o fornecedor e diz. */
  podeResolver: boolean;
  /** A resposta não chegou ao Regem (o e-mail, a ligação): a pessoa marca. */
  podeMarcar: boolean;
};

export function envioNaTela(e: EnvioLido, loja: Pick<Loja, 'fuso'>, agora: Date, ver: boolean): EnvioNaTela {
  const situacao = situacaoDoEnvio(e, agora);
  const ate = e.responderAte ? quandoNaLoja(e.responderAte, loja, agora) : null;
  return {
    id: e.id,
    rascunhoId: e.rascunhoId,
    numero: e.numero,
    listaId: e.listaId,
    situacao,
    selo: SELOS[situacao],
    quando: quandoNaLoja(e.reservadoEm, loja, agora),
    para: paraQuem(e.canal, e.contato, e.fornecedor.nome),
    onde: paraOnde(e.canal, e.para, null),
    quem: e.quem.nome,
    frase: frase(e, situacao, ate),
    texto: ver ? e.texto : semDinheiro(e.texto, 'Esta mensagem tem valores: quem vê os valores em R$ lê o texto aqui.'),
    respostas: e.respostas.map((r) => ({
      quando: quandoNaLoja(r.em, loja, agora), texto: ver ? r.texto : semDinheiro(r.texto), quem: r.quem, alertas: alertasDoTexto(r.texto),
    })),
    telefone: e.fornecedor.telefone,
    podeResolver: situacao === 'nao_sei',
    podeMarcar: situacao === 'mandado' || situacao === 'sem_resposta',
  };
}

function frase(e: EnvioLido, situacao: SituacaoDoEnvio, ate: string | null): string | null {
  switch (situacao) {
    case 'mandado':
      return esperando(e.canal, (e.contato ?? '').trim() || e.fornecedor.nome, e.quem.nome, ate);
    case 'sem_resposta':
      return NAO_RESPONDEU(ate as string);
    case 'nao_saiu':
      return e.motivo;
    case 'nao_sei':
      return NAO_SEI;
    case 'nao_entregue':
      return NAO_CHEGOU;
    default:
      return null;
  }
}

/** A Meta avisou que não chegou, e depois disso alguém já mandou de outro jeito: não há mais o que dizer. */
export const jaResolvidoPorFora = (e: EnvioLido): boolean => e.situacao === 'nao_entregue' && e.mandadoPorFora;

// ─── No pedido pronto ────────────────────────────────────────────────────────

/** O que falta para o pedido pronto sair, para quem olha. */
export type DoEnvio = {
  acao: Acao;
  /** Por que ele não manda, ou pede ao presidente. */
  porque: string | null;
  /** Quem já pediu ao presidente, e quando. */
  pediu: { nome: string | null; quando: string } | null;
  /** A mensagem que não fechou o pedido: está saindo, não saiu, não se sabe se foi. */
  ultimo: EnvioNaTela | null;
};

export const doEnvio = (r: Pick<RascunhoLido, 'pediu'>, decisao: Decisao, ultimo: EnvioLido | null, loja: Pick<Loja, 'fuso'>, agora: Date, ver: boolean): DoEnvio => ({
  acao: ACAO[decisao.quem],
  porque: porQueNaoManda(decisao),
  pediu: r.pediu ? { nome: r.pediu.nome, quando: quandoNaLoja(r.pediu.em, loja, agora) } : null,
  ultimo: ultimo ? envioNaTela(ultimo, loja, agora, ver) : null,
});

// ─── Antes de mandar: o diálogo ──────────────────────────────────────────────

export type MensagemNaTela = {
  rascunhoId: string;
  numero: number;
  versao: number;
  fornecedor: { id: string; nome: string };
  /** O canal e o endereço como a pessoa os vê: voltam com o "mandar", e o que mudou no meio aparece. Nulos: por nenhum canal. */
  canal: Canal | null;
  para: string | null;
  /** "Caio, por e-mail" */
  quem: string | null;
  /** O e-mail inteiro; do telefone, o final e o dia em que ele aceitou. */
  onde: string | null;
  /** O que falta em cada canal, quando não vai por nenhum. */
  impede: string[];
  /** Acima do teto de uma mensagem do WhatsApp, ou fora da conversa aberta: o texto vai em PDF. */
  emPdf: boolean;
  assunto: string;
  texto: string;
  /** Os produtos com a marca por escolher. */
  marcas: { itemId: string; nome: string; marcas: string[] }[];
};

export type PreviaDoEnvio = {
  tipo: TipoDaMensagem;
  /** O que a pessoa digita: "enviar 4". */
  frase: string;
  acao: Acao;
  porque: string | null;
  mensagens: MensagemNaTela[];
  /** Nulo para quem não vê valores, e na mensagem que não compra nada. */
  valorCentavos: number | null;
  /** Só na cobrança: o crédito que se pede (nulo para quem não vê valores) e o que vai junto. */
  credito?: { valorCentavos: number | null; vaiJunto: string };
  /** Só no pedido que leva plástico que a lei do lugar não deixa entregar. */
  plastico?: AvisoDoPlastico;
  teto: Linha | null;
  /** Pede o PIN de aprovação, e por quê (além do teto, que já está dito). */
  pin: boolean;
  avisosDoPin: string[];
};

export function previaNaTela(o: OQueSai, ver: boolean, plastico: AvisoDoPlastico | null = null): PreviaDoEnvio {
  const { decisao, teto } = o;
  const { credito } = o.saem[0].mensagem;
  const manda = decisao.quem === 'manda';
  const nomes = (quais: (s: OQueSai['saem'][number]) => boolean) => o.saem.filter(quais).map((s) => s.mensagem.fornecedor.nome);
  return {
    tipo: o.saem[0].mensagem.tipo,
    frase: fraseDeEnviar(o.saem.map((s) => s.mensagem.numero)),
    acao: ACAO[decisao.quem],
    porque: porQueNaoManda(decisao),
    mensagens: o.saem.map(({ mensagem: m, recebe, via, impede, naConversa }) => ({
      rascunhoId: m.rascunhoId,
      numero: m.numero,
      versao: m.versao,
      fornecedor: m.fornecedor,
      canal: via?.canal ?? null,
      para: via?.para ?? null,
      quem: via ? paraQuem(via.canal, recebe.contato, recebe.nome) : null,
      onde: via ? paraOnde(via.canal, via.para, recebe.aceiteEm) : null,
      impede,
      emPdf: via?.canal === 'whatsapp' && (!!m.fotos?.length || m.texto.length > MAXIMO_DO_TEXTO || (o.canais.loja.tipo === 'cloud' && !naConversa)),
      assunto: m.assunto,
      texto: m.texto,
      marcas: m.semMarca.map((l) => ({ itemId: l.itemId, nome: l.nome, marcas: l.marcas })),
    })),
    valorCentavos: ver ? o.valorCentavos : null,
    ...(credito ? { credito: { valorCentavos: ver ? credito.valorCentavos : null, vaiJunto: credito.vaiJunto } } : {}),
    ...(plastico ? { plastico } : {}),
    teto: teto ? tetoPorExtenso(teto.no, teto.centavos, o.semPreco, ver, manda) : null,
    pin: manda && decisao.pin,
    avisosDoPin: manda ? porQueOPin(decisao.porque, { novos: nomes((s) => s.novo), mudaram: nomes((s) => s.mudou) }) : [],
  };
}
