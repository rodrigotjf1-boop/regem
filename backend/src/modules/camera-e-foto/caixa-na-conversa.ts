import { somarDias } from '../../common/data';
import type { ProntoPeloMister, SemPronto } from '../../common/pelo-mister';
import { ehDia } from '../../common/regras-escala';
import { emReais } from '../avaliacoes-resposta/problemas/problemas.textos';
import { horaDita } from '../dados-da-loja/ditado-na-conversa';
import { escrito, umDe } from '../manutencao-nuvem/mister/ditado-da-manutencao';
import { acharPeloNome, limpo } from '../manutencao-nuvem/mister/na-conversa';
import type { CasoNaLista, CasoSemRecorte, LinhaNaTela, OCaixaNaTela } from './caixa.service';
import { COMO_FICOU_A_CONVERSA, MOTIVOS_DA_LINHA, ONDE_FICA_O_CAIXA, ROTA_DO_CAIXA } from './camera.nomes';
import { brs, junta, minha, plural } from './contas-das-fotos';
import { DIAS_ACOMPANHANDO, MOTIVOS_DITOS, oQue, type MotivoDito } from './contas-do-caixa';
import { doTexto } from './fotos-na-conversa';
import type { CaixaLigadoNaTela } from './ligar-o-caixa.service';

// O CAIXA FORA DO COMUM, NA CONVERSA (OL4) — sem banco. Só para o presidente: quem chama já conferiu.
//
//  • NINGUÉM É DITO (OL-1). O que sai daqui é a hora, o pedido e o valor; o que o presidente escreveu de cada linha também fica fora, porque pode ter
//    um nome. "Quem tava no caixa?" e "dá pra saber pelo rosto?" têm sempre a mesma recusa, com o que dá para fazer.
//  • O vídeo não sai da loja: a conversa diz a câmera, a hora e até quando o gravador guarda. O recorte do balcão, com os rostos apagados, só a tela
//    mostra: aqui vai o caminho até ele, ou o que falta para ele existir.

type Dados = Record<string, unknown>;
const NA_TELA = { rota: ROTA_DO_CAIXA };
export const CASOS_ABERTOS_NA_CONVERSA = 3;
const LINHAS_NA_CONVERSA = 12;
/** Um pouco antes e um pouco depois: o relógio do gravador quase nunca é o do Regem. */
const MINUTOS_EM_VOLTA = 3;

/** A recusa que não depende da instrução: a resposta não leva o nome, e nenhuma consulta desta peça o lê. */
export const NAO_SE_DIZ_QUEM: SemPronto = {
  erro: 'Quem estava no caixa não sai por aqui, nem pelo rosto: o rosto é um dado que a lei protege, e um turno fora do comum não prova nada. Diga isso, e não tente descobrir pela escala, pelo ponto, pela auditoria nem por outra consulta.',
  porque: 'seguranca',
  caminhos: ['olhar o trecho no gravador, na loja', 'ouvir a equipe antes de concluir', 'ver o turno em Relatórios › Turnos'],
};
const NAO_PROVA = 'Um turno fora do comum não prova nada. Antes de concluir, olhe o trecho no gravador e ouça a equipe.';
/** Comida que voltou é reclamação: por Atendimento, o próprio caixa explica na hora, e o caso nem nasce. */
export const ENTRA_COMO_RECLAMACAO = 'Comida que voltou entra melhor como reclamação, em Atendimento: aí o caixa já explica sozinho.';

const valorDito = (centavos: number | null, valores: boolean): string => (valores && centavos !== null ? emReais(centavos) : '');
export function linhaDita(l: Pick<LinhaNaTela, 'oque' | 'hora' | 'numero' | 'nome' | 'centavos'>, valores: boolean): string {
  const qual = l.oque === 'sangria' ? 'sangria' : l.oque === 'item' ? `item retirado${l.nome ? `: ${doTexto(l.nome)}` : ''}` : '';
  return [l.hora, l.numero === null ? '' : `pedido ${l.numero}`, qual, valorDito(l.centavos, valores)].filter(Boolean).join(', ');
}
/** O motivo que se marcou, sem o que foi escrito ao lado dele. */
const motivoMarcado = (porque: string): string => Object.values(MOTIVOS_DITOS).find((m) => porque === m || porque.startsWith(`${m}. `)) ?? MOTIVOS_DITOS.outro;
const ate = (l: readonly string[]): string[] => (l.length > LINHAS_NA_CONVERSA ? [...l.slice(0, LINHAS_NA_CONVERSA), `e mais ${l.length - LINHAS_NA_CONVERSA}, na tela`] : [...l]);
const noCaixa = (c: Pick<CasoNaLista, 'caixa' | 'loja'>, variasLojas: boolean): string => `${doTexto(c.caixa, 40)}${variasLojas ? `, ${doTexto(c.loja, 40)}` : ''}`;
const comoEsta = (c: CasoSemRecorte): string =>
  c.situacao === 'olhar' ? `falta olhar ${c.falta}` : c.situacao === 'acompanha' ? `você acompanha este caixa${c.conversa?.ate ? ` até ${c.conversa.ate}` : ''}` : 'explicado';

export function oCasoNaConversa(c: CasoSemRecorte, valores: boolean, variasLojas: boolean): Dados {
  return limpo({
    caixa: noCaixa(c, variasLojas), quando: c.quando, oQueHouve: `${oQue(c.tipo, c.quantos)}, das ${c.das} às ${c.ate}`, oComum: c.comum, situacao: comoEsta(c),
    oQueOCaixaJaExplica: ate(c.doCaixa.map((l) => `${linhaDita(l, valores)}: ${minha(doTexto(l.porque, 120))}`)), oQueVoceJaExplicou: ate(c.voce.map((l) => `${linhaDita(l, valores)}: ${minha(motivoMarcado(l.porque))}`)),
    faltaOlhar: ate(c.faltam.map((l) => linhaDita(l, valores))),
    somaDoQueFalta: valores && c.falta ? `${emReais(c.centavos)}${c.semValor ? `, sem contar ${plural(c.semValor, 'registro', 'registros')} sem o valor` : ''}` : null,
    podeSer: c.podeSer, deNovo: c.deNovo ? 'aconteceu de novo num caixa que você já acompanhava' : null, ficaGuardadoAte: c.fica,
  });
}

/** Antes desta hora, a pessoa pode dizer o dia seguinte de um turno que passou da meia-noite. */
const MADRUGADA = '06:00';
/** Os casos desta pergunta: pelo caixa, pelo dia, ou, sem nada disso, os que pedem alguma coisa. */
export function osCasosDe(casos: readonly CasoNaLista[], p: { qual: string; dia: string | null; hora: string | null }): CasoNaLista[] {
  const noDia = (dia: string) => casos.filter((c) => c.dia === dia);
  const doDia = !p.dia ? casos : noDia(p.dia).length || !p.hora || p.hora >= MADRUGADA ? noDia(p.dia) : noDia(somarDias(p.dia, -1));
  if (p.qual) return acharPeloNome(doDia, p.qual, (c) => [c.caixa, `${c.caixa} ${c.loja}`, c.loja]);
  const pedem = doDia.filter((c) => c.situacao !== 'explicado');
  return p.dia || p.hora || !pedem.length ? [...doDia] : pedem;
}
const ditos = (casos: readonly Pick<CasoNaLista, 'caixa' | 'loja' | 'quando'>[], variasLojas: boolean): string => junta(casos.slice(0, 6).map((c) => `${noCaixa(c, variasLojas)}, ${minha(c.quando)}`));
export const qualCaixa = (casos: readonly CasoNaLista[], variasLojas: boolean): SemPronto => ({ erro: `Falta saber qual: ${ditos(casos, variasLojas)}. Pergunte.` });

export function oCaixaNaConversa(a: OCaixaNaTela, quais: readonly CasoNaLista[], abertos: readonly CasoSemRecorte[], valores: boolean): Dados {
  const t = a.trinta;
  return limpo({
    assunto: 'caixa', casos: abertos.map((c) => oCasoNaConversa(c, valores, a.lojas.length > 1)),
    outrosCasos: quais.length > abertos.length ? `e mais ${quais.length - abertos.length}, na tela` : null,
    nenhum: !quais.length ? 'Nenhum turno fora do comum com isso.' : null,
    nosUltimos30Dias: t.turnos ? `${plural(t.turnos, 'turno fora do comum', 'turnos fora do comum')}: ${plural(t.registros, 'registro', 'registros')}, ${t.caixa} que o próprio caixa explica, ${t.voce} que você explicou, ${t.acompanhando} que você acompanha e ${t.olhar} por olhar` : null,
    naoProva: NAO_PROVA, quem: 'Quem estava no turno não sai por aqui. O turno está em Relatórios › Turnos.', onde: ONDE_FICA_O_CAIXA,
  });
}

/** "Liga aí a conferência do caixa": o que falta, em números. Liga-se na tela, depois das duas partes. */
export function oQueFaltaParaLigar(l: CaixaLigadoNaTela): Dados {
  const { ciencia, impacto } = l;
  const falta = [
    ...(ciencia.pronta ? [] : [ciencia.titulo === null ? 'a equipe saber: falta publicar o aviso e cada um tocar em "Li e entendi"' : `a equipe saber: ${ciencia.confirmaram} de ${ciencia.de} já confirmaram que leram`]),
    ...(impacto.pronto ? [] : ['guardar o relatório de impacto, que é com quem cuida da parte jurídica']),
  ];
  return limpo({
    assunto: 'ligar', ligada: l.ligado, faltaAntesDeLigar: l.ligado ? [] : falta, pronta: !l.ligado && !falta.length ? 'as duas partes estão prontas: falta ligar' : null,
    comoLiga: `Só o presidente liga, na tela, em ${ONDE_FICA_O_CAIXA}. Pela conversa, não.`,
    oQueFaz: 'Compara os cancelamentos de cada turno com o comum daquele dia da semana, e mostra a sangria sem o tipo dito. Não olha a câmera, não diz quem estava no turno e não dá nota a ninguém.',
  });
}

// ─── O trecho no gravador ────────────────────────────────────────────────────

/** Uma hora para olhar: o dia do calendário dela (o turno que passa da meia-noite tem dois), e o que houve. */
export interface HoraParaOlhar { dia: string; hora: string; oque: string }
export interface CameraParaOlhar { nome: string }
/** O recorte deste caso na tela: o que falta antes de pedir (vazio: pode pedir), e se a câmera do caixa já estava parada na hora. */
export interface RecorteParaOlhar { falta: readonly string[]; semImagem: boolean }
const doRecorte = (r: RecorteParaOlhar): string =>
  r.semImagem ? 'A câmera deste caixa estava sem imagem nessa hora: veja no gravador se ele guardou alguma coisa'
  : r.falta.length ? `O recorte do balcão, com os rostos apagados, ainda não dá para pedir. ${r.falta[0]}`
  : `Só na tela, em ${ONDE_FICA_O_CAIXA}, "Ver o recorte" mostra o balcão nessa hora, com os rostos apagados. Por aqui ele não vem`;

const emVolta = (hora: string, minutos: number): string => {
  const t = (Number(hora.slice(0, 2)) * 60 + Number(hora.slice(3, 5)) + minutos + 1440) % 1440;
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
};
/** "já pode ter saído" quando a conta da loja venceu: quem diz se saiu é o gravador. */
function guardado(dias: number | null, dia: string, hoje: string): string {
  if (dias === null) return 'A loja ainda não disse por quantos dias o gravador guarda: veja logo';
  const fim = somarDias(dia, dias);
  return fim < hoje ? `O gravador guarda ${plural(dias, 'dia', 'dias')}: este trecho já pode ter saído, mas vale conferir` : `O gravador guarda ${plural(dias, 'dia', 'dias')}: este fica até ${brs(fim, hoje)}`;
}

export function oVideoNaConversa(o: { horas: readonly HoraParaOlhar[]; cameras: readonly CameraParaOlhar[] | null; guardaDias: number | null; hoje: string; recorte: RecorteParaOlhar | null }): Dados {
  const [primeira] = [...o.horas].sort((a, b) => (a.dia < b.dia ? -1 : a.dia > b.dia ? 1 : 0));
  return limpo({
    assunto: 'video', naoSaiDaqui: 'O vídeo não sai da loja, e o Regem não o guarda. Quem olha é você, no gravador da loja.',
    olhe: o.horas.slice(0, LINHAS_NA_CONVERSA).map((h) => `${brs(h.dia, o.hoje)}, das ${emVolta(h.hora, -MINUTOS_EM_VOLTA)} às ${emVolta(h.hora, MINUTOS_EM_VOLTA)}${h.oque ? `: ${h.oque}` : ''}`),
    camera: o.cameras === null ? 'A loja ainda não disse onde tem câmera: isso se marca em Configurações › Dados e câmeras' : o.cameras.length ? junta(o.cameras.map((c) => doTexto(c.nome, 60))) : 'Nenhuma câmera marcada no caixa, em Configurações › Dados e câmeras',
    ateQuando: primeira ? guardado(o.guardaDias, primeira.dia, o.hoje) : null, recorteDoBalcao: o.recorte && doRecorte(o.recorte),
    antes: 'Confira se o relógio do gravador está certo: a hora acima é a do Regem.', qualHora: !o.horas.length ? 'Falta o dia e a hora: pergunte.' : null,
  });
}

// ─── Explicar, e a conversa com a equipe ─────────────────────────────────────

export type CaixaDitado =
  | { casoId: string; versao: number; caixa: string; faz: 'explicar'; linhas: string[]; horas: string[]; motivo: MotivoDito; texto: string | null }
  | { casoId: string; versao: number; caixa: string; faz: 'conversa'; resultado: (typeof COMO_FICOU_A_CONVERSA)[number]; texto: string | null };

/** As horas que a pessoa disse. `null`: uma delas não é hora. */
export function asHoras(v: unknown): string[] | null {
  const ditas = (Array.isArray(v) ? v : [v]).map(horaDita).filter((h): h is string => h !== null);
  return ditas.includes('invalida') ? null : [...new Set(ditas)];
}

/** De quais casos a pessoa falou, entre os que ainda não estão explicados. */
export function osCasosDitos(casos: readonly CasoNaLista[], ditado: unknown, variasLojas: boolean): CasoNaLista[] | SemPronto {
  const d = (ditado ?? {}) as Dados;
  const abertos = casos.filter((c) => c.situacao !== 'explicado');
  if (!abertos.length) return { erro: 'Nenhum turno falta olhar agora: não há o que anotar.' };
  const dia = escrito(d.dia, 20);
  if (dia && !ehDia(dia)) return { erro: 'Esse dia não existe. Confirme com a pessoa e mande como AAAA-MM-DD.' };
  const [primeira] = asHoras(d.horas) ?? [];
  const quais = osCasosDe(abertos, { qual: escrito(d.caixa, 80), dia: dia || null, hora: primeira ?? null });
  return quais.length ? quais : { erro: `Nenhum caso aberto com isso. Os que faltam olhar: ${ditos(abertos, variasLojas)}.` };
}

export function oCaixaDito(casos: readonly CasoSemRecorte[], ditado: unknown, valores: boolean, variasLojas: boolean): ProntoPeloMister | SemPronto {
  const d = (ditado ?? {}) as Dados;
  const horas = asHoras(d.horas);
  if (!horas) return { erro: 'Uma das horas não existe. Confirme com a pessoa e mande como HH:MM.' };
  const comElas = casos.filter((x) => x.faltam.some((l) => horas.includes(l.hora)));
  const quaisCasos = comElas.length ? comElas : casos;
  if (quaisCasos.length !== 1) return qualCaixa(quaisCasos, variasLojas);
  const [c] = quaisCasos;
  const texto = escrito(d.oQueHouve, 300) || null;
  const caixa = `${noCaixa(c, variasLojas)}, ${minha(c.quando)}`;
  const base = { casoId: c.id, versao: c.versao, caixa };
  const falei = umDe(COMO_FICOU_A_CONVERSA, d.falei);
  if (!c.falta || c.situacao === 'explicado') return { erro: `${caixa}: não falta olhar nada. Este caso já está explicado.` };
  if (falei) {
    if (c.situacao !== 'olhar') return { erro: `${caixa}: ${comoEsta(c)}, e a conversa com a equipe já está anotada.` };
    return {
      lojaId: c.lojaId, alvo: `caixa:${c.id}`, titulo: 'Anotar a conversa com a equipe',
      linhas: [`Caso: ${caixa}`, falei === 'explicado' ? 'Ficou explicado, e o caso fecha' : `Você acompanha este caixa por ${DIAS_ACOMPANHANDO} dias`, ...(texto ? [`O que anotar: ${texto}`] : [])],
      ditado: { ...base, faz: 'conversa', resultado: falei, texto } satisfies CaixaDitado,
    };
  }
  const quais = horas.length ? c.faltam.filter((l) => horas.includes(l.hora)) : c.faltam;
  const falta = junta([...new Set(c.faltam.map((l) => l.hora))]);
  const semLinha = horas.filter((h) => !c.faltam.some((l) => l.hora === h));
  if (semLinha.length) return { erro: `${caixa}: o que falta olhar é ${falta}. Não há nada às ${junta(semLinha)}. Pergunte qual é.` };
  const motivo = umDe(MOTIVOS_DA_LINHA, d.motivo);
  if (!motivo) return { erro: 'Falta o motivo: o cliente devolveu, foi lançado errado, o cliente desistiu ou outro. Pergunte.' };
  if (motivo === 'outro' && !texto) return { erro: 'Com "outro motivo", falta dizer o que houve. Pergunte, e mande em oQueHouve com as palavras da pessoa.' };
  const resto = c.faltam.filter((l) => !quais.includes(l));
  return {
    lojaId: c.lojaId, alvo: `caixa:${c.id}`, titulo: 'Anotar a explicação',
    linhas: [
      `Caso: ${caixa}`, ...quais.map((l) => linhaDita(l, valores)), `Motivo: ${minha(MOTIVOS_DITOS[motivo])}`, ...(texto ? [`O que houve: ${texto}`] : []),
      resto.length ? `Depois disto, falta olhar: ${junta([...new Set(resto.map((l) => l.hora))])}` : 'Depois disto, não falta olhar nada, e o caso fecha',
    ],
    ditado: { ...base, faz: 'explicar', linhas: quais.map((l) => l.id), horas: [...new Set(quais.map((l) => l.hora))], motivo, texto } satisfies CaixaDitado,
  };
}

const faltaAgora = (c: CasoSemRecorte): string => (c.faltam.length ? `Falta olhar: ${junta([...new Set(c.faltam.map((l) => l.hora))])}.` : 'Não falta olhar mais nada, e o caso fechou.');
export function oQueFicou(d: CaixaDitado, c: CasoSemRecorte): string {
  if (d.faz === 'conversa') return d.resultado === 'explicado' ? `Anotado: ${d.caixa} ficou explicado, e o caso fechou.` : `Anotado. Você acompanha este caixa${c.conversa?.ate ? ` até ${c.conversa.ate}` : ''}: se acontecer de novo, eu marco.`;
  return [`Anotado: ${junta(d.horas)}, ${minha(MOTIVOS_DITOS[d.motivo])}.`, faltaAgora(c), d.motivo === 'devolveu' ? ENTRA_COMO_RECLAMACAO : ''].filter(Boolean).join(' ');
}
/** O caso mudou entre a mensagem e o toque: como ele está agora, sem gravar nada. */
export const mudouNoCaixa = (d: CaixaDitado, c: CasoSemRecorte | null): string =>
  c && c.situacao !== 'explicado' ? `o caso mudou desde a mensagem. ${faltaAgora(c)} Nada foi anotado: peça de novo, se ainda quiser.` : `${d.caixa} já está explicado. Nada foi anotado.`;

// ─── O aviso ─────────────────────────────────────────────────────────────────

/** Sem valor em reais, de propósito: a mensagem fica na tela do celular. */
export function avisoDoCaixa(c: CasoSemRecorte, variasLojas: boolean): { titulo: string; detalhe: string } {
  const falta = c.faltam.slice(0, 6).map((l) => linhaDita(l, false));
  return {
    titulo: `${noCaixa(c, variasLojas)}: ${oQue(c.tipo, c.quantos)} na ${minha(c.quando)}`.replace(/ na (sábado|domingo)/, ' no $1'),
    detalhe: [
      c.tipo === 'cancela' ? `O comum é ${minha(c.comum)}. Foi das ${c.das} às ${c.ate}.` : '',
      c.doCaixa.length ? `O próprio caixa explica ${c.doCaixa.length}.` : '',
      `${c.falta === 1 ? 'Falta olhar' : `Faltam olhar ${c.falta}`}:\n${falta.map((l) => `• ${l}`).join('\n')}${c.falta > falta.length ? `\nE mais ${c.falta - falta.length}, na tela.` : ''}`,
      c.deNovo ? 'É um caixa que você já acompanhava.' : '',
      NAO_PROVA,
    ].filter(Boolean).join('\n\n'),
  };
}
