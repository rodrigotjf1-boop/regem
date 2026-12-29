import { somarDias } from '../../common/data';
import { grau, JANELA_DA_HORA_MS, minuscula, temDeFicar, type Medida, type RelogioDaLoja } from '../cozinha/cozinha-contas';
import { detalheDeNovo, O_QUE_CONFERIR, quandoDito, vezDita } from '../cozinha/cozinha-textos';
import { emOrdemDeAtencao, limiteDeAgora, type EquipamentoComEstado } from '../cozinha/cozinha-tela';
import type { RetratoDaCozinha } from '../cozinha/cozinha-dados';
import { deFora } from '../governo/governo.textos';
import { junta } from '../seguranca-alimentos/equipe-contas';
import { oEquipamento, ONDE_FICAM_AS_MEDIDAS } from './mister-acoes-cozinha';
import { doAssunto, oDaChave, situacaoDaCozinha } from './mister-avisos-cozinha';
import type { Situacao } from './mister-avisos.regras';
import type { VistoDaEmpresa } from './mister-fiscal-avisos.service';

// A MEDIDA QUE SAIU DA FAIXA E A QUE NINGUÉM FEZ: quando o gerente recebe, e o que está escrito (conversas 1 e 2 do desenho). Sem banco.
//
//  • FORA DA FAIXA é um aviso por ocorrência, do mesmo jeito que na tela: abre com a primeira medida, lembra uma vez quando chega a hora de
//    medir de novo, e diz que continua fora — uma vez por dia de trabalho. Fecha com a medida que voltou à faixa.
//  • QUE NINGUÉM FEZ é um aviso por hora de medir, com todos os equipamentos dela, até três por dia em cada loja. A medida das 10:41 entra
//    com a hora dela, e as 10:00 ficam em branco (SA-5).
//  • SERVIDOR DA LOJA PARADO: a medida pode estar feita e ainda não ter chegado. Nada que diga que falta sai até ele voltar.
//  • Nenhum texto manda usar nem descartar a comida: quem decide é a pessoa.

/** Dez minutos depois de a janela da hora fechar: 10:41 para a das 10:00, como no desenho. */
const DEPOIS_DA_JANELA_MS = 10 * 60_000;
/** Passado isso, a hora já ficou para trás: quem ligou os avisos às 16:00 não é cobrado pelas 10:00. */
const COBRA_ATE_MS = 4 * 3_600_000;
/** Quantos avisos de medida que ninguém fez a loja recebe por dia de trabalho. */
export const FALTAS_POR_DIA = 3;
/** Quantas vezes no mês pedem que alguém olhe o equipamento. */
const VEZES_DO_CONSERTO = 3;
const NOMES_NO_TITULO = 3;

const maiuscula = (t: string): string => t.charAt(0).toUpperCase() + t.slice(1);
/** "das 10:00", "da 01:00". */
const daHora = (hora: string): string => `d${hora.startsWith('01') ? 'a' : 'as'} ${hora}`;
const desdeQuando = (em: number, agora: number, relogio: RelogioDaLoja): string => quandoDito(em, agora, relogio).replace(/^às (\d\d)/, (_, h) => (h === '01' ? 'a 01' : `as ${h}`));

const PASSO: Readonly<Record<string, number>> = { fora: 1, denovo: 2, continua: 3 };
/** Só para a frente; "continua" anda de um dia de trabalho para o outro. */
function andou(de: unknown, para: string): boolean {
  const [a, diaA] = String(de ?? '').split(':');
  const [b, diaB] = para.split(':');
  return (PASSO[b] ?? 0) > (PASSO[a] ?? 0) || (a === b && (diaB ?? '') > (diaA ?? ''));
}
/** Quem mediu, também na que foi corrigida. */
const quemFez = (m: Medida): string[] => [...new Set([m.quemId, m.antes[0]?.quemId].filter((x): x is string => !!x))];

export interface MedidasNaVolta {
  tenantId: string;
  r: RetratoDaCozinha;
  /** A empresa com mais de uma: o aviso começa pelo nome da loja. */
  variasLojas: boolean;
  /** Os avisos de medida desta loja: os abertos e os dos últimos meses. */
  vistos: readonly VistoDaEmpresa[];
  /** O servidor da loja não dá notícia. */
  parada: boolean;
  /** Quantas vezes cada equipamento saiu da faixa neste mês, com a de agora. */
  vezes: ReadonlyMap<string, number>;
}
export interface MedidasQueAvisam {
  situacoes: Situacao[];
  /** Os equipamentos de que um aviso novo vai falar: só deles interessa contar as vezes do mês. */
  contar: string[];
  /** Algo novo diz que falta medir: só então interessa saber se o servidor da loja está parado. */
  dependeDaLoja: boolean;
}

const daLojaDaMedida = (v: MedidasNaVolta) => ({ tenantId: v.tenantId, unidadeId: v.r.loja.id, tipo: 'cozinha_medida' as const, loja: v.variasLojas ? v.r.loja.nome : null });

export function situacoesDasMedidas(v: MedidasNaVolta): MedidasQueAvisam {
  const { r } = v;
  const saida: MedidasQueAvisam = { situacoes: [], contar: [], dependeDaLoja: false };
  if (!r.ajustes.ligada) return saida;
  const itens = emOrdemDeAtencao(r);
  for (const i of itens) aForaDaFaixa(v, i, saida);
  aQueNinguemFez(v, itens.filter((i) => i.estado.situacao === 'faltou'), saida);
  return saida;
}

// ─── Fora da faixa ───────────────────────────────────────────────────────────

function aForaDaFaixa(v: MedidasNaVolta, { equipamento: e, estado }: EquipamentoComEstado, saida: MedidasQueAvisam): void {
  const { r } = v;
  const { ultima, vez } = estado;
  if (estado.situacao !== 'fora' || !ultima || !vez) return;
  const primeira = vez.medidas[0];
  const doEquipamento = doAssunto(v.vistos, 'fora').filter((a) => a.dados.equipamentoId === e.id);
  const chaveDaqui = `cozinha:fora:${e.id}:${primeira.antes[0]?.id ?? primeira.id}`;
  // A ocorrência que começou antes do que foi lido agora: a primeira medida que chegou é a primeira dela, e a de verdade está no aviso.
  const jaVinha = e.medidas[0] === primeira ? doEquipamento.find((a) => a.aberto && Number(a.dados.desde) <= primeira.em) : undefined;
  const visto = jaVinha ?? oDaChave(doEquipamento, chaveDaqui);
  const desde = Math.min(primeira.em, Number(visto?.dados.desde) || primeira.em);

  const turno = r.relogio.turno(r.agora);
  const doTurno = r.relogio.turno(ultima.em) === turno;
  const naHora = vez.medidas.length === 1 && doTurno && estado.deNovoEm !== null && r.agora >= estado.deNovoEm;
  const marco = vez.medidas.length > 1 || desde < primeira.em ? `continua:${r.relogio.turno(ultima.em)}` : naHora && (!v.parada || visto?.dados.marco === 'denovo') ? 'denovo' : 'fora';
  // O que se mediu antes de ontem é história: a tela mostra, e o aviso novo não sai.
  const deAgora = doTurno || r.relogio.turno(ultima.em) === somarDias(turno, -1);
  const novo = andou(visto?.dados.marco, marco) && (!!visto?.aberto || deAgora);
  if (!novo && !visto?.aberto) return;
  if (novo && marco === 'denovo') saida.dependeDaLoja = true;
  else if (novo) saida.contar.push(e.id);

  // Sem nada novo, o marco fica e o texto se refaz: "às 10:04" vira "ontem, às 10:04", e a medida dita é sempre a última.
  const fica = novo ? marco : String(visto!.dados.marco);
  const passo = fica.split(':')[0] as 'fora' | 'denovo' | 'continua';
  const nome = oEquipamento(e.nome);
  const temDe = temDeFicar(e.tipo, ultima.limite ?? limiteDeAgora(e, r));
  const vezes = (novo ? v.vezes.get(e.id) : undefined) ?? (Number(visto?.dados.vezes) || 1);
  const daVez = vezes < 2 ? null : `É a ${vezDita(vezes)} vez neste mês.${vezes >= VEZES_DO_CONSERTO ? ` O conserto se pede no equipamento, em ${ONDE_FICAM_AS_MEDIDAS}.` : ''}`;
  const quando = quandoDito(ultima.em, r.agora, r.relogio);
  const texto: Record<typeof passo, { titulo: string; linhas: (string | null)[] }> = {
    fora: {
      titulo: `${maiuscula(nome)} deu ${grau(ultima.valor)} ${quando}`,
      linhas: [
        `Tem de ficar: ${minuscula(temDe)}.`,
        `Confira: ${minuscula(O_QUE_CONFERIR[e.tipo].join(' '))}`,
        estado.deNovoEm !== null && estado.deNovoEm > r.agora ? `Peço outra medida ${quandoDito(estado.deNovoEm, r.agora, r.relogio)}.` : null,
        daVez,
        'Me conte o que achou, e eu anoto.',
      ],
    },
    denovo: {
      titulo: `Está na hora de medir de novo ${nome}`,
      linhas: [detalheDeNovo(ultima, temDe, r.agora, r.relogio), 'Me mande o número, ou a foto do visor, e eu anoto com a hora de agora.'],
    },
    continua: {
      titulo: `${maiuscula(nome)} continua fora: ${grau(ultima.valor)} ${quando}`,
      linhas: [
        `Fora desde ${desdeQuando(desde, r.agora, r.relogio)}. Tem de ficar: ${minuscula(temDe)}.`,
        daVez,
        'A comida que está dentro é você quem decide, e eu guardo o que me disser.',
      ],
    },
  };
  saida.situacoes.push(
    situacaoDaCozinha({ ...daLojaDaMedida(v), chave: visto?.chave ?? chaveDaqui }, texto[passo].titulo, texto[passo].linhas, {
      assunto: 'fora', marco: fica, equipamentoId: e.id, equipamento: deFora(e.nome, 60), desde, vezes, jaSabe: passo === 'denovo' ? [] : quemFez(ultima),
    }),
  );
}

// ─── A que ninguém fez ───────────────────────────────────────────────────────

function aQueNinguemFez(v: MedidasNaVolta, faltaram: readonly EquipamentoComEstado[], saida: MedidasQueAvisam): void {
  const { r } = v;
  const daLoja = doAssunto(v.vistos, 'faltou');
  const turno = r.relogio.turno(r.agora);
  let doDia = daLoja.filter((a) => r.relogio.turno(Date.parse(a.abertoEm)) === turno).length;
  const horas = new Map<number, EquipamentoComEstado[]>();
  for (const i of faltaram) {
    const em = i.estado.hora!.em;
    horas.set(em, [...(horas.get(em) ?? []), i]);
  }
  for (const [em, dela] of [...horas].sort(([a], [b]) => a - b)) {
    const hora = dela[0].estado.hora!;
    const chave = `cozinha:faltou:${r.loja.id}:${hora.dia}:${hora.hora}`;
    const visto = oDaChave(daLoja, chave);
    if (!visto) {
      const passou = r.agora - (em + JANELA_DA_HORA_MS + DEPOIS_DA_JANELA_MS);
      if (passou < 0 || passou > COBRA_ATE_MS || doDia >= FALTAS_POR_DIA) continue;
      saida.dependeDaLoja = true;
      if (v.parada) continue;
      doDia++;
    }
    const ultimo = visto ? visto.dados.ultimo === true : doDia === FALTAS_POR_DIA;
    const nomes = dela.map((i) => oEquipamento(i.equipamento.nome));
    const quais = nomes.length > NOMES_NO_TITULO ? `${nomes.slice(0, NOMES_NO_TITULO).join(', ')} e mais ${nomes.length - NOMES_NO_TITULO}` : junta(nomes);
    saida.situacoes.push(
      situacaoDaCozinha(
        { ...daLojaDaMedida(v), chave }, `Ninguém mediu ${quais} ${quandoDito(em, r.agora, r.relogio)}`,
        [
          'Dá para medir agora, e eu anoto a hora de agora.',
          `Na planilha, a medida ${daHora(hora.hora)} fica em branco.`,
          ultimo ? `Por hoje, é o último aviso de medida que faltou. As outras ficam em ${ONDE_FICAM_AS_MEDIDAS}.` : null,
        ],
        { assunto: 'faltou', marco: 'faltou', dia: hora.dia, hora: hora.hora, equipamentos: dela.map((i) => i.equipamento.id), ultimo },
      ),
    );
  }
}
