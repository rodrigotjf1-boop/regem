import type { RelogioDaLoja } from '../cozinha/cozinha-contas';
import { diaInteiro, quandoDito } from '../cozinha/cozinha-textos';
import {
  faixaDoCaso, type FatosDoCaso, type Faixa, itemDito, type Juntado, O_QUE_NINGUEM_ESCREVE, type PassoNaTela, oQueFazer, oQueJuntei, type QuemFoiChamado, type Surto, surtoDe, textoDaResposta, voltaAFalar,
  type Relato, type PassoMarcado,
} from './caso-contas';
import type { CasoLido, PassoFeito } from './caso.leitura';
import type { MarcaDoCaso } from './dto/caso.dto';

// O PAINEL DO "PASSEI MAL" E O PAPEL DELE, dos mesmos fatos (fase S4; protótipo, aba "Quando dá problema"). Sem banco. O papel diz o que a tela
// diz, para quem a vê: a linha de quem estava na cozinha só existe para o presidente e o gerente, nos dois.

export interface TelefoneDaVigilancia {
  cidade: string | null;
  telefone: string | null;
  /** A página oficial de onde o telefone saiu. */
  fonte: string | null;
}
/** Tudo o que se leu do caso. */
export interface TudoDoCaso {
  caso: CasoLido;
  loja: { id: string; nome: string } | null;
  uf: string | null;
  agora: number;
  relogio: RelogioDaLoja;
  relatos: readonly Relato[];
  fatos: FatosDoCaso;
  separar: readonly { nome: string; recebido: string | null }[];
  pratos: readonly { id: string; nome: string }[];
  foraDeVenda: readonly string[];
  marcas: readonly PassoFeito[];
  chamados: QuemFoiChamado | null;
  vigilancia: TelefoneDaVigilancia;
}
/** O que quem pede pode ver e fazer. */
export interface QuemVe {
  nome: string;
  categoria: string;
  /** Só o presidente e o gerente. */
  veQuem: boolean;
  marca: boolean;
  decide: boolean;
}

export interface CasoPassouMal {
  id: string;
  loja: { id: string; nome: string } | null;
  aberto: boolean;
  faixa: Faixa;
  /** `marca`: o que o "Desfazer" devolve. */
  fazer: (PassoNaTela & { marca: string | null })[];
  /** "Volte a falar com o cliente até as 13:00": depois de a pessoa ter falado, enquanto o caso está aberto. */
  voltar: string | null;
  juntei: Juntado[];
  naoEscreva: readonly string[];
  resposta: string;
  pratos: { id: string; nome: string; fora: boolean }[];
  vigilancia: TelefoneDaVigilancia;
  /** Quem leu a conversa disse que mais de uma pessoa passou mal. */
  maisDeUma: { marca: string; dito: string } | null;
  pode: { marcar: boolean; avisar: boolean; tirar: boolean; etiquetas: boolean };
}

const primeiroNome = (nome: string | null): string => (nome ?? '').trim().split(/\s+/)[0] || 'Alguém da loja';
/** "Volte a falar com o cliente até as 13:00." No dia seguinte, a hora prometida já passou: a frase diz desde quando ele espera. */
const voltar = (falou: PassoFeito, ate: ReturnType<typeof voltaAFalar> | null, feito: string): string =>
  ate ? `Volte a falar com o cliente até as ${ate.ate}${ate.quando === 'amanhã' ? ' de amanhã' : ''}.` : `${primeiroNome(falou.quem)} falou com o cliente ${feito.slice(feito.indexOf(', ') + 2)}. Volte a falar com ele hoje.`;
const marcaDe = (marcas: readonly PassoFeito[], passo: MarcaDoCaso): PassoFeito | undefined => marcas.find((m) => m.passo === passo);

export const surtoDoCaso = (t: Pick<TudoDoCaso, 'relatos' | 'marcas'>): Surto => surtoDe(t.relatos[0], t.relatos, !!marcaDe(t.marcas, 'mais_de_uma'));

export function painelDoCaso(t: TudoDoCaso, quem: QuemVe): CasoPassouMal {
  const { caso, relogio, agora, marcas, fatos } = t;
  const hoje = relogio.dia(agora);
  const surto = surtoDoCaso(t);
  const feito = (m: PassoFeito): string => `${primeiroNome(m.quem)}, ${quandoDito(m.em, agora, relogio)}`;
  const feitos: Partial<Record<PassoMarcado, string>> = {};
  for (const m of marcas) if (m.passo !== 'mais_de_uma') feitos[m.passo] = feito(m);
  const falou = marcaDe(marcas, 'responder');

  const maisDeUma = marcaDe(marcas, 'mais_de_uma');
  return {
    id: caso.id, loja: t.loja, aberto: caso.aberto,
    faixa: faixaDoCaso({ surto, roboSaiu: relogio.hora(caso.em), chamados: t.chamados, uf: t.uf, hoje }),
    fazer: oQueFazer({ aberto: caso.aberto, surto, feitos, temPedido: !!fatos.pedido, foraDeVenda: t.foraDeVenda, separar: t.separar, vigilancia: t.vigilancia }).map((p) => ({
      ...p, marca: marcas.find((m) => m.passo === p.passo)?.id ?? null,
    })),
    voltar: falou && caso.aberto ? voltar(falou, relogio.dia(falou.em) === hoje ? voltaAFalar(relogio.hora(falou.em)) : null, feito(falou)) : null,
    juntei: oQueJuntei(fatos, quem.veQuem),
    naoEscreva: O_QUE_NINGUEM_ESCREVE,
    // O pedido que é só uma suposição não entra no texto: a pessoa pergunta o dia, a hora e o que o cliente comeu.
    resposta: textoDaResposta({ nome: quem.nome, categoria: quem.categoria, pedidoDia: fatos.pedido && !fatos.pedido.duvida ? fatos.pedido.dia : null, hoje, hora: relogio.hora(agora) }),
    pratos: t.pratos.map((p) => ({ ...p, fora: t.foraDeVenda.includes(p.nome) })),
    vigilancia: t.vigilancia,
    maisDeUma: maisDeUma ? { marca: maisDeUma.id, dito: `Mais de uma pessoa passou mal: ${feito(maisDeUma)}` } : null,
    pode: { marcar: quem.marca, avisar: quem.decide, tirar: quem.decide && !!t.loja, etiquetas: quem.marca && !!t.loja && (t.separar.length > 0 || t.pratos.length > 0) },
  };
}

/** Uma etiqueta "NÃO USAR" para cada ingrediente que ainda há; sem saber de que entrega foi, uma para cada prato. */
export function etiquetasDoCaso(t: Pick<TudoDoCaso, 'separar' | 'pratos'>, hoje: string): string[][] {
  const separado = `Separado em ${diaInteiro(hoje)}`;
  if (t.separar.length) return t.separar.map((x) => ['@BNÃO USAR', x.nome, ...(x.recebido ? [`Recebido em ${diaInteiro(x.recebido)}`] : []), separado]);
  return t.pratos.map((p) => ['@BNÃO USAR', p.nome, 'O que sobrou dos ingredientes', separado]);
}

// ─── No papel ────────────────────────────────────────────────────────────────

export interface CasoNoPapel {
  loja: string;
  titulo: string;
  baixado: string;
  secoes: { titulo: string; linhas: { nome: string; textos: string[]; nota: string | null }[]; nada: string }[];
  aviso: string;
}
/** "Cliente, final 37": o papel sai da loja, e o telefone inteiro não vai nele. */
const deQuem = (telefone: string | null): string => {
  const d = String(telefone ?? '').replace(/\D/g, '');
  return d.length >= 8 ? `Cliente, final ${d.slice(-2)}` : 'Cliente';
};
const LUGAR: Record<string, string> = { whatsapp: 'WhatsApp', direct: 'Instagram', messenger: 'Messenger', ifood: 'chat do iFood', '99food': 'chat da 99', cardapio: 'cardápio digital', telefone: 'telefone' };

export function casoNoPapel(t: TudoDoCaso, quem: QuemVe): CasoNoPapel {
  const { caso, relogio, agora } = t;
  const painel = painelDoCaso(t, quem);
  const surto = surtoDoCaso(t);
  const quando = (em: number): string => `${diaInteiro(relogio.dia(em))}, às ${relogio.hora(em)}`;
  const outros = [...surto.juntos, ...surto.semSaber];
  const feitos = [
    ...t.marcas.map((m) => ({ em: m.em, nome: NOME_DA_MARCA[m.passo], textos: [`${m.quem ?? 'Sem o nome'}, em ${quando(m.em)}`], nota: null as string | null })),
    ...(t.foraDeVenda.length ? [{ em: Number.MAX_SAFE_INTEGER, nome: 'Fora de venda agora', textos: [...t.foraDeVenda], nota: null }] : []),
  ].sort((a, b) => a.em - b.em);
  return {
    loja: t.loja?.nome ?? 'Loja não informada',
    titulo: 'Um cliente escreveu que passou mal',
    baixado: `Baixado em ${quando(agora)}, por ${quem.nome}. ${caso.aberto ? 'O caso está aberto.' : 'O caso foi fechado.'}`,
    secoes: [
      {
        titulo: 'O relato',
        linhas: [
          { nome: 'Quem escreveu', textos: [deQuem(caso.telefone)], nota: LUGAR[caso.canal ?? ''] ? `Pelo ${LUGAR[caso.canal ?? '']}` : null },
          { nome: 'Quando', textos: [quando(caso.em)], nota: null },
          ...(caso.mensagem ? [{ nome: 'O que está no caso', textos: [caso.mensagem], nota: null }] : []),
        ],
        nada: '',
      },
      { titulo: 'O que o Regem juntou', linhas: painel.juntei.map((j) => ({ nome: j.rotulo, textos: j.linhas, nota: j.nota })), nada: '' },
      {
        titulo: 'Outras pessoas nestes dias',
        linhas: outros.map((r) => ({
          nome: deQuem(r.telefone),
          textos: [`Escreveu em ${quando(r.em)}`],
          nota: r.pedido ? `${r.pedido.numero}, de ${diaInteiro(r.pedido.dia)}: ${r.pedido.itens.map(itemDito).join(', ') || 'sem os itens guardados'}` : 'Não sei o que comeu',
        })),
        nada: painel.maisDeUma ? painel.maisDeUma.dito : 'Ninguém mais escreveu que passou mal.',
      },
      { titulo: 'O que a loja fez', linhas: feitos.map(({ em: _em, ...l }) => l), nada: 'Nada foi anotado ainda.' },
    ],
    aviso: 'Este papel não diz que foi nem que não foi a comida da loja. O que o Regem não sabe está escrito como não sabido.',
  };
}
export const NOME_DA_MARCA: Record<MarcaDoCaso, string> = {
  responder: 'Falou com o cliente', separar: 'Separou o que sobrou', vigilancia: 'Avisou a Vigilância', mais_de_uma: 'Mais de uma pessoa passou mal',
};
