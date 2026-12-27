import {
  Acerto, AsCameras, NOME_DO_INTIMO, QuemVe, noLugar, nomeDaCamera, paraAcertar, perguntoDeNovo, placasDaLoja, situacaoDasCameras,
} from './cameras.regras';
import { Faixa, LinhaDeDados, Tom, dataInteira, diaComSemana, plural } from './dados.frases';

// OS TEXTOS DAS CÂMERAS (CD2; protótipo `mockups/regem-dados-da-loja.html`, aba "Câmeras"): a faixa, onde tem câmera, a placa e o combinado. Funções
// puras: o serviço lê o banco, e a tela, o aviso e o Mister mostram o que sai daqui.

/** Uma linha das listas da tela: o nome, o detalhe e a marca do lado. */
export interface LinhaDaLista { id: string; titulo: string; texto: string; tom: Tom; marca: string }

const maiuscula = (t: string): string => t.charAt(0).toUpperCase() + t.slice(1);
const junta = (l: readonly string[]): string => (l.length < 2 ? l.join('') : `${l.slice(0, -1).join(', ')} e ${l[l.length - 1]}`);
const primeiroNome = (t: string | null | undefined): string => String(t ?? '').trim().split(/\s+/)[0] ?? '';

/** O título de um acerto, dito como ordem do dia: "Virar a câmera…" vira "Vire hoje a câmera…". */
function mandaFazer(a: Acerto): string {
  switch (a.tipo) {
    case 'virei': return a.titulo.replace(/^Virar /, 'Vire hoje ');
    case 'acesso': return a.titulo.replace(/^Tirar /, 'Tire ');
    case 'gravador': return a.titulo.replace(/^Guardar /, 'Guarde ');
    case 'som': return a.titulo.replace(/^Desligar /, 'Desligue ');
    default: return a.titulo.replace(/^Dizer /, 'Falta dizer ');
  }
}
const TOM_DO_ACERTO = (a: Acerto): Tom => (a.tipo === 'virei' ? 'crit' : a.tipo.startsWith('dizer_') ? 'info' : 'warn');

/** A faixa do alto: o que vem primeiro nesta loja, e quantos acertos ficam para depois dele. */
export function faixaDasCameras(c: AsCameras, combinado: number, meses: number, hoje: string): Faixa {
  const s = situacaoDasCameras(c, combinado, meses, hoje);
  if (s === 'sem_resposta') return { tom: 'info', titulo: 'Esta loja tem câmera?', texto: 'Ninguém respondeu ainda. Se não tem, é só dizer.' };
  if (s === 'perguntar') return { tom: 'info', titulo: 'Ainda é assim?', texto: c.conferidaEm ? `A última vez que alguém conferiu foi em ${dataInteira(c.conferidaEm)}.` : 'Ninguém conferiu ainda.' };
  if (s !== 'acertar') {
    const deNovo = `Pergunto de novo em ${diaComSemana(perguntoDeNovo(c.conferidaEm as string, meses), hoje)}.`;
    return { tom: 'ok', titulo: s === 'sem_camera' ? 'Esta loja não tem câmera' : 'As câmeras estão como combinado', texto: deNovo };
  }
  const l = paraAcertar(c, combinado);
  const depois = (n: number): string => (n ? ` Depois, ${n === 1 ? 'falta mais 1 acerto' : `faltam mais ${n} acertos`}.` : '');
  const [primeiro] = l;
  if (primeiro.tipo === 'placa') {
    const placas = placasDaLoja(c).filter((p) => !p.postaEm);
    return {
      tom: 'warn', titulo: placas.length === 1 ? 'Falta uma placa' : `Faltam ${placas.length} placas`,
      texto: `${maiuscula(junta(placas.map((p) => noLugar(p.lugar))))}.${depois(l.length - placas.length)}`,
    };
  }
  return { tom: TOM_DO_ACERTO(primeiro), titulo: mandaFazer(primeiro), texto: `${primeiro.detalhe}.${depois(l.length - 1)}` };
}

/** Uma linha de "A sua parte", da gerência. `acerto` nulo: o botão abre a parte Câmeras, onde a pessoa responde ou confere. */
export interface CamerasNaParteDela { titulo: string; texto: string; botao: string; acerto: Acerto | null }
/** O que as câmeras pedem à gerência: cada acerto e, sem nenhum, a pergunta (se a loja tem câmera, ou se ainda é assim). */
export function camerasNaParteDaGerencia(c: AsCameras, combinado: number, meses: number, hoje: string): CamerasNaParteDela[] {
  const faixa = faixaDasCameras(c, combinado, meses, hoje);
  switch (situacaoDasCameras(c, combinado, meses, hoje)) {
    case 'sem_resposta': return [{ titulo: 'Dizer se a loja tem câmera', texto: faixa.texto, botao: 'Dizer', acerto: null }];
    case 'perguntar': return [{ titulo: 'Conferir as câmeras', texto: faixa.texto, botao: 'Conferir', acerto: null }];
    default: return paraAcertar(c, combinado).map((a) => ({ titulo: a.titulo, texto: a.detalhe, botao: a.botao, acerto: a.tipo.startsWith('dizer_') ? null : a }));
  }
}

/** Embaixo do título da parte: "Loja Norte · conferida em 18/05/2027". */
export const ondeEQuando = (loja: string, conferidaEm: string | null): string => `${loja} · ${conferidaEm ? `conferida em ${dataInteira(conferidaEm)}` : 'ninguém conferiu ainda'}`;

/** Onde tem câmera. A última linha lembra onde nunca tem. */
export const ondeTemCamera = (c: AsCameras): LinhaDaLista[] => [
  ...c.cameras.map((x): LinhaDaLista => ({ id: x.id, titulo: nomeDaCamera(x), texto: x.mostra ?? 'Falta dizer o que ela pega', tom: x.pegaPorta ? 'crit' : 'ok', marca: x.pegaPorta ? 'Virar' : 'Certo' })),
  { id: 'nunca', titulo: `${maiuscula(NOME_DO_INTIMO.banheiro)} e ${NOME_DO_INTIMO.vestiario}`, texto: 'Nunca', tom: 'ok', marca: 'Nenhuma' },
];

export const asPlacas = (c: AsCameras): LinhaDaLista[] =>
  placasDaLoja(c)
    .sort((a, b) => Number(!a.postaEm) - Number(!b.postaEm))
    .map((p) => ({ id: p.lugar, titulo: maiuscula(noLugar(p.lugar)), texto: p.postaEm ? `Desde ${dataInteira(p.postaEm)}` : '', tom: p.postaEm ? 'ok' : 'crit', marca: p.postaEm ? 'Tem' : 'Falta' }));

/** "Você, Paulo e o técnico que instalou". Quem olha vem primeiro; quem instalou e a empresa, no fim. */
export function quemVeAsImagens(quem: readonly QuemVe[], eu: string | null): string {
  const ordem = (q: QuemVe): number => (q.papel === 'equipe' ? (q.colaboradorId !== null && q.colaboradorId === eu ? 0 : 1) : q.papel === 'empresa' ? 2 : 3);
  const nome = (q: QuemVe): string => {
    if (q.papel === 'equipe') return ordem(q) === 0 ? 'você' : primeiroNome(q.nome) || 'alguém da equipe';
    if (q.papel === 'empresa') return q.nome ?? 'a empresa que vigia';
    return q.nome ? `${q.nome}, que instalou` : 'o técnico que instalou';
  };
  return maiuscula(junta([...quem].sort((a, b) => ordem(a) - ordem(b)).map(nome)));
}

/** O aviso que a equipe confirmou, em Documentos: quantos, de quantos que trabalham na loja. */
export interface AEquipeSabe { titulo: string | null; confirmaram: number; de: number }

const FALTA = 'Falta dizer';
/** O combinado: quem vê, quantos dias, o som, se a equipe sabe e quando a pergunta volta. */
export function oCombinado(c: AsCameras, o: { combinado: number; meses: number; hoje: string; eu: string | null; equipe: AEquipeSabe }): LinhaDeDados[] {
  const acima = c.guardaDias !== null && c.guardaDias > o.combinado;
  return [
    { rotulo: 'Quem vê', valor: c.quem.length ? quemVeAsImagens(c.quem, o.eu) : FALTA },
    { rotulo: 'Guarda por', valor: c.guardaDias === null ? FALTA : plural(c.guardaDias, 'dia', 'dias'), ...(acima ? { nota: `O combinado é ${o.combinado}` } : {}) },
    { rotulo: 'Som', valor: c.som === null ? FALTA : c.som ? 'Ligado' : 'Desligado' },
    o.equipe.titulo === null
      ? { rotulo: 'A equipe sabe', valor: 'Falta escolher o aviso', nota: 'Publique em Checklist & registros. Depois, escolha aqui, em Mudar' }
      : { rotulo: 'A equipe sabe', valor: o.equipe.de ? `${o.equipe.confirmaram} de ${o.equipe.de} confirmaram` : 'Ninguém trabalha nesta loja ainda', nota: o.equipe.titulo },
    { rotulo: 'Pergunto de novo', valor: c.conferidaEm ? diaComSemana(perguntoDeNovo(c.conferidaEm, o.meses), o.hoje) : 'Depois que alguém conferir' },
  ];
}
