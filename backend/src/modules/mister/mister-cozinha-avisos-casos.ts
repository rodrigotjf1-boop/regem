import { somarDias } from '../../common/data';
import { minuscula, type RelogioDaLoja } from '../cozinha/cozinha-contas';
import { diaCurto, plural, quandoDito } from '../cozinha/cozinha-textos';
import { deFora } from '../governo/governo.textos';
import { ehSurto, faixaDoCaso, pessoasDitas, voltaAFalar, type PedidoDoCaso, type Surto } from '../seguranca-alimentos/caso-contas';
import { surtoDoCaso, type TudoDoCaso } from '../seguranca-alimentos/caso-tela';
import { aLoja, junta } from '../seguranca-alimentos/equipe-contas';
import { compradoEm, nomeEMarca, oQueOSistemaDiz } from '../seguranca-alimentos/recolhidos-contas';
import type { RecolhidoLido } from '../seguranca-alimentos/recolhidos.leitura';
import { recolhimentoDito } from '../seguranca-alimentos/recolhidos-tela';
import { ONDE_FICAM_OS_RECOLHIDOS } from './mister-acoes-cozinha';
import { doAssunto, oDaChave, oMesmo, recente, situacaoDaCozinha } from './mister-avisos-cozinha';
import type { Situacao } from './mister-avisos.regras';
import type { VistoDaEmpresa } from './mister-fiscal-avisos.service';

// O PRODUTO QUE A ANVISA MANDOU RECOLHER E O CLIENTE QUE PASSOU MAL: quando o Mister avisa, e o que está escrito (conversas 5 e 6 do desenho).
// Sem banco. As frases e as contas são as da tela: aqui só se escolhe o que cabe numa mensagem.
//
//  • RECOLHIDO: um por produto e publicação, das 07:30 às 21:00, até três por dia em cada loja. Fecha com o lote conferido. Se a Anvisa
//    publicar de novo ou chegar mais do mesmo produto, é outro aviso.
//  • PASSOU MAL: a qualquer hora, dois minutos depois de o cliente escrever — o tempo de o Atendimento chamar alguém. Quem já foi chamado por
//    lá não recebe outra vez. O caso que apareceu há mais de um dia não vira novidade.
//  • SURTO: um aviso para o conjunto, no lugar dos avisos de cada caso, e outro cada vez que aparece mais uma pessoa.
//  • Nenhum texto diz que foi nem que não foi a comida, e nenhum fala com o cliente nem com a Vigilância pela loja.

// ─── O recolhido ─────────────────────────────────────────────────────────────

const DE = '07:30';
const ATE = '21:00';
export const RECOLHIDOS_POR_DIA = 3;
const DATAS_DITAS = 4;

export interface RecolhidosNaVolta {
  tenantId: string;
  loja: { id: string; nome: string };
  /** A empresa tem mais de uma loja: o nome dela entra no texto. */
  variasLojas: boolean;
  relogio: RelogioDaLoja;
  agora: number;
  recolhidos: readonly Pick<RecolhidoLido, 'id' | 'medida' | 'publicadoEm' | 'compras' | 'naLoja'>[];
  /** Quem responde pela cozinha. */
  quemConfere: { id: string; nome: string } | null;
  vistos: readonly VistoDaEmpresa[];
}

export function situacoesDosRecolhidos(v: RecolhidosNaVolta): Situacao[] {
  const hora = v.relogio.hora(v.agora);
  const daLoja = doAssunto(v.vistos, 'recolhido').filter((a) => a.unidadeId === v.loja.id);
  let doDia = daLoja.filter((a) => v.relogio.dia(Date.parse(a.abertoEm)) === v.relogio.dia(v.agora)).length;
  const pedem = v.recolhidos.filter((r) => r.naLoja.situacao === 'confira').sort((a, b) => b.publicadoEm.localeCompare(a.publicadoEm) || a.id.localeCompare(b.id));
  return pedem.flatMap((r) => {
    const chave = `cozinha:recolhido:${r.id}:${r.publicadoEm}:${r.compras[r.compras.length - 1]?.dia ?? 'sem'}`;
    if (!oMesmo(daLoja, chave, v.agora)) {
      if (hora < DE || hora >= ATE || doDia >= RECOLHIDOS_POR_DIA) return [];
      doDia++;
    }
    return [doRecolhido(v, r, chave)];
  });
}

const OUTRA_VEZ = {
  publicou: { titulo: 'A Anvisa publicou de novo', linha: 'A última conferência foi antes desta publicação: o lote se confere outra vez.' },
  chegou: { titulo: 'Chegou mais de um produto recolhido', linha: 'A última conferência foi antes desta compra: o lote se confere outra vez.' },
} as const;
function doRecolhido(v: RecolhidosNaVolta, r: RecolhidosNaVolta['recolhidos'][number], chave: string): Situacao {
  const outra = r.naLoja.outraVez ? OUTRA_VEZ[r.naLoja.outraVez] : null;
  const voluntario = recolhimentoDito(r.medida) !== 'Recolhimento';
  const produto = deFora(nomeEMarca(r.naLoja), 90);
  const dias = [...new Set(r.compras.map((c) => c.dia))];
  const comprado = !dias.length ? 'A compra não está mais no sistema' : dias.length > DATAS_DITAS ? `Comprado ${dias.length} vezes, a última em ${diaCurto(dias[dias.length - 1])}` : compradoEm(r.compras);
  return situacaoDaCozinha(
    { tenantId: v.tenantId, unidadeId: v.loja.id, tipo: 'cozinha_recolhido', chave },
    `${outra?.titulo ?? (voluntario ? 'Recolhimento voluntário na lista da Anvisa' : 'A Anvisa mandou recolher')}: ${produto}`,
    [
      `${comprado}${v.variasLojas ? `, na ${aLoja(deFora(v.loja.nome, 60))}` : ''}. ${oQueOSistemaDiz(r.naLoja)}.`,
      outra?.linha,
      `A lista da Anvisa não traz o lote. Separe o que sobrou, leia a embalagem e responda em ${ONDE_FICAM_OS_RECOLHIDOS}.`,
    ],
    { assunto: 'recolhido', marco: 'novo', recolhido: r.id, produto, quemConfere: v.quemConfere && { id: v.quemConfere.id, nome: deFora(v.quemConfere.nome, 60) } },
  );
}

// ─── O cliente que passou mal ────────────────────────────────────────────────

const MINUTO = 60_000;
/** O tempo de o Atendimento chamar quem é chamado primeiro (no desenho, 10:12 e 10:14). */
const DEPOIS_DE_MS = 2 * MINUTO;
const NOVIDADE_MS = 24 * 60 * MINUTO;
const ANTES_DA_HORA_MS = 30 * MINUTO;
const DEPOIS_DA_HORA_MS = 180 * MINUTO;
const ITENS_DITOS = 3;

export interface CasoNaVolta {
  t: TudoDoCaso;
  /** Quem o Atendimento já chamou neste caso, e quem está com ele. */
  jaSabe: readonly string[];
}
export interface CasosNaVolta {
  tenantId: string;
  /** A empresa com mais de uma: o aviso começa pelo nome da loja. */
  variasLojas: boolean;
  casos: readonly CasoNaVolta[];
  agora: number;
  vistos: readonly VistoDaEmpresa[];
}
type ComSurto = CasoNaVolta & { surto: Surto };
const daLojaDoCaso = (v: CasosNaVolta, t: TudoDoCaso) => ({
  tenantId: v.tenantId, unidadeId: t.loja?.id ?? null, tipo: 'cozinha_passou_mal' as const, loja: v.variasLojas ? (t.loja?.nome ?? null) : null,
});

export function situacoesDosCasos(v: CasosNaVolta): Situacao[] {
  const abertos: ComSurto[] = v.casos.filter((c) => c.t.caso.aberto).map((c) => ({ ...c, surto: surtoDoCaso(c.t) }));
  const surtos = juntosNoSurto(abertos.filter((c) => ehSurto(c.surto)));
  return [
    ...abertos.filter((c) => !ehSurto(c.surto)).flatMap((c) => oCaso(v, c)),
    // Enquanto o aviso do surto não sai, os de cada caso continuam.
    ...[...surtos].flatMap(([raiz, dela]) => {
      const s = oSurto(v, raiz, dela);
      return s.length ? s : dela.flatMap((c) => oCaso(v, c));
    }),
    ...abertos.flatMap((c) => aHoraDeVoltar(v, c)),
  ];
}

/** Os casos do mesmo surto, pelo mais antigo deles. A come o mesmo que B, e B o mesmo que C: os três são um só. */
function juntosNoSurto(casos: readonly ComSurto[]): Map<string, ComSurto[]> {
  const pai = new Map(
    casos.map((c) => {
      const todos = [c.t.relatos[0], ...c.surto.juntos].map((r) => ({ id: r.chamadoId, em: r.em }));
      return [c.t.caso.id, todos.sort((a, b) => a.em - b.em || a.id.localeCompare(b.id))[0].id] as const;
    }),
  );
  const raizDe = (id: string): string => {
    let r = id;
    for (let i = 0; i < 50; i++) {
      const p = pai.get(r);
      if (!p || p === r) break;
      r = p;
    }
    return r;
  };
  const grupos = new Map<string, ComSurto[]>();
  for (const c of casos) {
    const raiz = raizDe(c.t.caso.id);
    grupos.set(raiz, [...(grupos.get(raiz) ?? []), c]);
  }
  return grupos;
}

const novidade = (v: CasosNaVolta, em: number): boolean => v.agora - em >= DEPOIS_DE_MS && v.agora - em <= NOVIDADE_MS;
const podeTirar = (t: TudoDoCaso): boolean => !!t.loja && t.pratos.some((p) => !t.foraDeVenda.includes(p.nome));
/** "pedido 4821 (Regem), de ontem". No título não vai o " · ": é ele que separa a loja no modelo da Meta. */
function pedidoDito(p: PedidoDoCaso, hoje: string): string {
  const numero = minuscula(deFora(p.numero, 40)).replace(/ · (.+)$/, ' ($1)');
  const quando = p.dia === hoje ? 'de hoje' : p.dia === somarDias(hoje, -1) ? 'de ontem' : `de ${diaCurto(p.dia)}`;
  return numero === 'pedido' ? `${numero} ${quando}` : `${numero}, ${quando}`;
}
const daFaixa = (c: ComSurto): { titulo: string; texto: string } => {
  const { t, surto } = c;
  return faixaDoCaso({ surto, roboSaiu: t.relogio.hora(t.caso.em), chamados: t.chamados, uf: t.uf, hoje: t.relogio.dia(t.agora) });
};

function oCaso(v: CasosNaVolta, c: ComSurto): Situacao[] {
  const { t, surto } = c;
  const chave = `cozinha:caso:${t.caso.id}`;
  const visto = oDaChave(doAssunto(v.vistos, 'caso'), chave);
  // O que já saiu fica (o reaberto em poucos dias volta calado), com o texto de agora: "de ontem" não dura mais que um dia.
  if (visto ? !visto.aberto && !recente(visto, v.agora) : !novidade(v, t.caso.em)) return [];
  const { pedido, outros } = t.fatos;
  const hoje = t.relogio.dia(v.agora);
  const iguais = (outros?.itens ?? []).filter((i) => i.pedidos > 0).slice(0, ITENS_DITOS).map((i) => deFora(i.nome, 60));
  const sozinho = !surto.juntos.length && !surto.semSaber.length ? ' Ninguém mais reclamou.' : '';
  return [
    situacaoDaCozinha(
      { ...daLojaDoCaso(v, t), chave },
      `Um cliente escreveu que passou mal${pedido ? (pedido.duvida ? `, e pode ser o ${pedidoDito(pedido, hoje)}` : ` depois do ${pedidoDito(pedido, hoje)}`) : ''}`,
      [
        daFaixa(c).texto,
        pedido ? pedido.duvida : 'Eu não sei qual foi o pedido: pergunte o dia, a hora e o que ele comeu.',
        outros && outros.total > 0 && iguais.length
          ? `Mais ${plural(outros.total, 'pedido daquele dia levou', 'pedidos daquele dia levaram')} ${iguais.length > 1 ? `algum destes: ${junta(iguais)}` : iguais[0]}.${sozinho}`
          : sozinho.trim(),
        'O texto para responder está pronto: me peça, ou abra o caso em Atendimento.',
      ],
      { assunto: 'caso', marco: 'caso', caso: t.caso.id, tirar: podeTirar(t), jaSabe: [...c.jaSabe] },
    ),
  ];
}

function oSurto(v: CasosNaVolta, raiz: string, dela: readonly ComSurto[]): Situacao[] {
  const chave = `cozinha:surto:${raiz}`;
  const visto = oDaChave(doAssunto(v.vistos, 'surto'), chave);
  const pessoas = Math.max(...dela.map((c) => c.surto.pessoas));
  const jaDitas = Number(String(visto?.dados.marco ?? '').split(':')[1]) || 0;
  const soube = dela.flatMap((c) => [c.t.caso.em, ...c.surto.juntos.map((r) => r.em), ...c.t.marcas.filter((m) => m.passo === 'mais_de_uma').map((m) => m.em)]);
  const novo = pessoas > jaDitas && novidade(v, Math.max(...soube));
  if (!novo && !(visto && (visto.aberto || recente(visto, v.agora)))) return [];
  const maisNovo = [...dela].sort((a, b) => b.t.caso.em - a.t.caso.em || a.t.caso.id.localeCompare(b.t.caso.id))[0];
  const { t, surto } = maisNovo;
  const { cidade, telefone } = t.vigilancia;
  const daCidade = cidade ? ` (${deFora(cidade, 60)})` : '';
  return [
    situacaoDaCozinha(
      { ...daLojaDoCaso(v, t), chave },
      `${pessoasDitas(pessoas)} passaram mal: trate como surto`,
      [
        daFaixa(maisNovo).texto,
        surto.itens.length ? `Os pedidos têm em comum: ${junta(surto.itens.slice(0, ITENS_DITOS).map((i) => deFora(i, 60)))}.` : 'Quem leu a conversa anotou que mais de uma pessoa passou mal.',
        telefone ? `O telefone da Vigilância${daCidade} é ${deFora(telefone, 40)}. Quem liga é você.` : `Eu ainda não tenho o telefone da Vigilância da sua cidade${daCidade}: procure no site da prefeitura.`,
      ],
      { assunto: 'surto', marco: novo ? `surto:${pessoas}` : String(visto!.dados.marco), caso: t.caso.id, tirar: podeTirar(t) },
    ),
  ];
}

/** Alguém falou com o cliente e o texto pronto deu uma hora de voltar: meia hora antes dela, com o caso ainda aberto. */
function aHoraDeVoltar(v: CasosNaVolta, { t }: ComSurto): Situacao[] {
  const { relogio, caso, fatos } = t;
  const falou = t.marcas.find((m) => m.passo === 'responder');
  if (!falou) return [];
  const { quando, ate } = voltaAFalar(relogio.hora(falou.em));
  const dia = relogio.dia(falou.em);
  const em = relogio.instante(quando === 'amanhã' ? somarDias(dia, 1) : dia, ate);
  if (v.agora < em - ANTES_DA_HORA_MS || v.agora > em + DEPOIS_DA_HORA_MS) return [];
  const qual = fatos.pedido && !fatos.pedido.duvida ? ` do ${pedidoDito(fatos.pedido, relogio.dia(v.agora)).split(', ')[0]}` : ' que passou mal';
  return [
    situacaoDaCozinha(
      { ...daLojaDoCaso(v, t), chave: `cozinha:voltar:${falou.id}` },
      `Volte a falar com o cliente${qual}${v.agora <= em ? ` até as ${ate}` : `: era até as ${ate}`}`,
      [
        `${deFora(falou.quem, 60).split(' ')[0] || 'Alguém da loja'} falou com ele ${quandoDito(falou.em, v.agora, relogio)}, e o texto pronto diz que a loja volta a falar até as ${ate}.`,
        'Se já falaram de novo, não precisa fazer nada aqui.',
      ],
      { assunto: 'voltar', marco: 'voltar', caso: caso.id },
    ),
  ];
}
