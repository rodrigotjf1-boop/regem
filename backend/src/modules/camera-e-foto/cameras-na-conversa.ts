import type { FeitoPeloMister, ProntoPeloMister, SemPronto } from '../../common/pelo-mister';
import { TEXTOS } from '../dados-da-loja/dados.comum';
import { escrito } from '../manutencao-nuvem/mister/ditado-da-manutencao';
import { acharPeloNome, limpo } from '../manutencao-nuvem/mister/na-conversa';
import { ONDE_FICAM_AS_CAMERAS, ROTA_DAS_CAMERAS } from './camera.nomes';
import type { CameraNaTela } from './cameras-do-farol';
import type { AsCamerasNaTela } from './cameras-do-farol.service';
import { junta, plural } from './contas-das-fotos';
import { doTexto } from './fotos-na-conversa';

// AS CÂMERAS, NA CONVERSA E NO AVISO (OL4) — sem banco: o que o Farol disse de cada uma, e o pedido de manutenção da que está sem imagem ou sem gravar.
//
//  • VALE PARA O PRESIDENTE E PARA O GERENTE, pela régua da tela. Por isso nada daqui fala do que é só do presidente: nem qual câmera vê o quê.
//  • NÃO SABER NÃO É ESTAR BEM: a câmera que o Farol não viu se diz assim, e a leitura de antes se diz com a hora dela.
//  • UMA PARADA, UM PEDIDO: o id sai da parada, e é o mesmo no aviso, na conversa e na tela.

type Dados = Record<string, unknown>;
type Camera = AsCamerasNaTela['cameras'][number];
const CAMERAS_NA_CONVERSA = 12;
const ONDE_ACOMPANHA = 'Tarefas › Manutenção, em Pedidos';
/** Com tantas que pararam na mesma hora, a causa quase nunca é a câmera. */
export const JUNTAS = 3;

export const CAMERAS_SO_DO_PRESIDENTE: SemPronto = { erro: TEXTOS.camerasDoPresidente, porque: 'perfil', quemPode: 'o presidente', caminhos: ['pedir ao presidente'] };
export const QUEM_PEDE_MANUTENCAO = 'o presidente, ou um gerente com Manutenção no perfil';

/** "Câmera Cozinha"; a que já se chama "Câmera 2" fica como está. */
export function aCamera(nome: string): string {
  const n = doTexto(nome);
  return /^c[âa]mera\b/i.test(n) ? n : `Câmera ${n}`;
}
const nomes = (c: Camera): string[] => [c.nome, `Câmera ${c.nome}`, ...(c.canal === null ? [] : [`Câmera ${c.canal}`])];
const daLoja = (c: Camera, t: AsCamerasNaTela, variasLojas: boolean): string => `${doTexto(c.nome)}${variasLojas ? ` (${doTexto(t.loja.nome, 40)})` : ''}`;

/** "É a 3ª vez em 7 dias, sempre perto dessa hora." Vazio: é a primeira. */
export const quantasVezes = (c: Pick<CameraNaTela, 'parada' | 'mesmaHora'>): string =>
  (c.parada?.vezes ?? 0) > 1 ? `É a ${c.parada!.vezes}ª vez em 7 dias${c.mesmaHora ? ', sempre perto dessa hora' : ''}.` : '';
const desdeQuando = (c: Pick<CameraNaTela, 'parada'>): string => (c.parada?.desde ? `desde ${c.parada.desde}` : 'e o Farol não diz desde quando');

// ─── O que se pergunta ───────────────────────────────────────────────────────

/** O que o Farol tem a dizer antes das câmeras. Nulo: está tudo em dia. */
export function oQueOFarolDiz(t: Pick<AsCamerasNaTela, 'farol' | 'deAntes' | 'lidoEm' | 'programa'>): string | null {
  if (t.farol === 'sem_ligacao') return 'O Farol não está ligado nesta loja, e sem ele não sei como as câmeras estão. Quem liga é o presidente.';
  if (t.farol === 'velho') return 'O Farol desta loja ainda não conta como estão as câmeras. Quem atualiza é a DMS.';
  if (t.farol === 'fora') return t.deAntes ? `O Farol não respondeu agora: o que segue é a leitura de ${t.lidoEm}.` : 'O Farol não respondeu agora, e ainda não sei como as câmeras estão.';
  if (t.programa && !t.programa.ligado) return `O programa do Farol está desligado na loja${t.programa.visto ? `: o último sinal foi ${t.programa.visto}` : ', e ainda não deu sinal'}. Enquanto ele não liga, não vejo as câmeras.`;
  return null;
}

function aManutencao(c: Camera, podePedir: boolean): string | null {
  if (!c.manutencao) return null;
  if (c.manutencao.pedida) return `já foi pedida: acompanhe em ${ONDE_ACOMPANHA}`;
  return podePedir ? 'ainda não foi pedida, e dá para pedir agora' : `ainda não foi pedida: quem pede é ${QUEM_PEDE_MANUTENCAO}`;
}
const umaCamera = (c: Camera, t: AsCamerasNaTela, podePedir: boolean): Dados =>
  limpo({
    qual: doTexto(c.nome),
    situacao: c.parada ? `sem imagem ${desdeQuando(c)}` : c.situacao === 'nao_sei' ? 'não sei se está com imagem: o Farol não a viu nas últimas horas' : `com imagem${c.vista ? `: a última foi ${c.vista}` : ''}`,
    gravacao: c.situacao === 'nao_grava' ? `o gravador não tem nenhuma gravação dela: medido ${c.gravacao!.em}` : null, vezes: quantasVezes(c) || null, manutencao: aManutencao(c, podePedir), relogio: c.relogio.situacao === 'errado' ? `o relógio do gravador está ${c.relogio.diz}: a hora da gravação sai trocada até alguém acertar` : null,
    placa: c.placa === 'falta' ? 'falta a placa de aviso na área dela' : null,
  });

/** Cada loja lida. Com `qual`, só a câmera dita; sem, as que pedem alguma coisa, e quantas estão bem. */
export function asCamerasNaConversa(telas: readonly AsCamerasNaTela[], o: { qual: string; podePedir: boolean; variasLojas: boolean }): Dados | SemPronto {
  const quais = (t: AsCamerasNaTela): Camera[] => (o.qual ? acharPeloNome(t.cameras, o.qual, nomes) : t.cameras);
  const todas = telas.flatMap((t) => t.cameras.map((c) => daLoja(c, t, o.variasLojas)));
  if (o.qual && todas.length && !telas.some((t) => quais(t).length)) return { erro: `Nenhuma câmera com este nome. As que existem: ${junta(todas.slice(0, CAMERAS_NA_CONVERSA))}.` };
  const lojas = telas.filter((t) => !o.qual || quais(t).length || !t.cameras.length).map((t): Dados => {
    const aviso = oQueOFarolDiz(t);
    const mostra = quais(t).filter((c) => o.qual || c.situacao !== 'ok');
    const bem = o.qual ? 0 : t.cameras.length - mostra.length;
    return limpo({
      loja: o.variasLojas ? doTexto(t.loja.nome, 40) : null, aviso: aviso ?? (t.cameras.length ? null : 'O Farol não contou nenhuma câmera desta loja.'),
      cameras: mostra.slice(0, CAMERAS_NA_CONVERSA).map((c) => umaCamera(c, t, o.podePedir)), eMais: mostra.length > CAMERAS_NA_CONVERSA ? `e mais ${mostra.length - CAMERAS_NA_CONVERSA}, na tela` : null,
      asOutras: bem ? `${plural(bem, t.deAntes ? 'câmera estava' : 'câmera está', t.deAntes ? 'câmeras estavam' : 'câmeras estão')} com imagem, sem nada a acertar` : null,
    });
  });
  return { assunto: 'cameras', ...(lojas.length === 1 ? lojas[0] : { lojas }), naoSaiDaqui: 'A imagem das câmeras não sai pela conversa.', onde: ONDE_FICAM_AS_CAMERAS };
}

// ─── Pedir a manutenção ──────────────────────────────────────────────────────

/** `semGravar`: o pedido é da que tem imagem e não grava. */
export type CameraDitada = { cameraId: string; pedidoId: string; camera: string; semGravar?: true };

/** O que a mensagem mostra, no aviso e na conversa. */
export const prontoDaCamera = (lojaId: string, c: Camera, nome: string): ProntoPeloMister => ({
  lojaId, alvo: `camera:${c.id}`, titulo: 'Pedir a manutenção da câmera',
  linhas: [`Câmera: ${nome}`, c.manutencao!.descricao, 'Prioridade: alta', `O pedido aparece em ${ONDE_ACOMPANHA}`],
  ditado: { cameraId: c.id, pedidoId: c.manutencao!.id, camera: nome, ...(c.parada ? {} : { semGravar: true as const }) } satisfies CameraDitada,
});

const naoParada = (c: Camera, nome: string): string =>
  c.situacao === 'nao_sei' ? `${nome}: não sei se ela está sem imagem, porque o Farol não a viu nas últimas horas.` : `${nome}: ela está com imagem${c.vista ? `, e a última foi ${c.vista}` : ''}.`;
const PELA_TELA = ['abrir um pedido à mão em Tarefas › Manutenção'];

export function aCameraDita(telas: readonly AsCamerasNaTela[], ditado: unknown, variasLojas: boolean): ProntoPeloMister | SemPronto {
  const qual = escrito(((ditado ?? {}) as Dados).qualCamera, 80);
  const todas = telas.flatMap((t) => t.cameras.map((c) => ({ c, t, nome: daLoja(c, t, variasLojas) })));
  if (!todas.length) return { erro: telas.map(oQueOFarolDiz).find((x) => x) ?? 'O Farol não contou nenhuma câmera desta loja.', porque: 'falta_dado', caminhos: PELA_TELA };
  const pedem = todas.filter((x) => x.c.manutencao && !x.c.manutencao.pedida);
  const achadas = qual ? acharPeloNome(todas, qual, (x) => nomes(x.c)) : pedem;
  const quais = (l: typeof todas): string => junta(l.slice(0, CAMERAS_NA_CONVERSA).map((x) => x.nome));
  if (!achadas.length) {
    if (qual) return { erro: `Nenhuma câmera com este nome. As que existem: ${quais(todas)}.` };
    const jaPedidas = todas.filter((x) => x.c.manutencao?.pedida);
    return { erro: jaPedidas.length ? `A manutenção já foi pedida: ${quais(jaPedidas)}. Acompanhe em ${ONDE_ACOMPANHA}.` : 'Nenhuma câmera está sem imagem nem sem gravar agora, pelo que o Farol viu.', caminhos: PELA_TELA };
  }
  const paradas = achadas.filter((x) => x.c.manutencao);
  if (!paradas.length) return { erro: naoParada(achadas[0].c, achadas[0].nome), caminhos: PELA_TELA };
  if (paradas.length > 1) return { erro: `Falta saber qual: ${quais(paradas)}. Pergunte.` };
  const [{ c, t, nome }] = paradas;
  return c.manutencao!.pedida ? { erro: `${nome}: a manutenção já foi pedida. Acompanhe em ${ONDE_ACOMPANHA}.` } : prontoDaCamera(t.loja.id, c, nome);
}

/** A mesma parada, conferida na hora do toque. `null`: ela continua, e ninguém pediu ainda. */
export function oQueMudou(t: AsCamerasNaTela, d: CameraDitada): FeitoPeloMister | null {
  const c = t.cameras.find((x) => x.id === d.cameraId);
  if (c?.manutencao?.id === d.pedidoId) return c.manutencao.pedida ? { feito: true, texto: `A manutenção desta câmera já estava pedida. Acompanhe em ${ONDE_ACOMPANHA}.` } : null;
  const agora = !c ? 'o Farol não conta mais esta câmera' : c.manutencao ? (c.parada && !d.semGravar ? 'ela voltou e parou de novo depois desta mensagem' : 'o que ela tem mudou depois desta mensagem') : c.situacao === 'nao_sei' ? 'agora não sei como ela está, porque o Farol não a viu nas últimas horas' : d.semGravar ? 'o gravador voltou a gravar a câmera' : 'ela voltou a ter imagem';
  return { feito: false, texto: `${agora}. Nada foi pedido. Está em ${ONDE_FICAM_AS_CAMERAS}.` };
}
export const PEDIDO_ABERTO = `Pedido aberto. Acompanhe em ${ONDE_ACOMPANHA}.`;

// ─── Os avisos ───────────────────────────────────────────────────────────────

type TextoDoAviso = { titulo: string; detalhe: string };
/** "Câmera Cozinha: sem imagem". Não diz o que ela vê. */
export const avisoDaCamera = (c: Camera, loja: string | null): TextoDoAviso => ({
  titulo: `${aCamera(c.nome)}${loja ? `, ${loja}` : ''}: sem imagem`,
  detalhe: [`Está sem imagem ${desdeQuando(c)}.`, quantasVezes(c)].filter(Boolean).join(' '),
});
export const avisoDasCameras = (cs: readonly Camera[], loja: string | null): TextoDoAviso => ({
  titulo: `${plural(cs.length, 'câmera', 'câmeras')} sem imagem${loja ? `: ${loja}` : ''}`,
  detalhe: [`Pararam juntas${cs[0].parada?.desde ? `, ${cs[0].parada.desde}` : ''}: ${junta(cs.slice(0, CAMERAS_NA_CONVERSA).map((c) => doTexto(c.nome)))}.`, 'Quando param juntas, costuma ser o gravador, a energia ou a rede: veja isso antes de pedir a manutenção de cada uma.'].join('\n\n'),
});
/** A que tem imagem e não grava: quem olha a tela não percebe, e só descobre quando precisa do vídeo. */
export const avisoSemGravar = (cs: readonly Camera[], loja: string | null): TextoDoAviso =>
  cs.length === 1
    ? {
        titulo: `${aCamera(cs[0].nome)}${loja ? `, ${loja}` : ''}: sem gravar`,
        detalhe: `Ela tem imagem, e o gravador respondeu que não tem nenhuma gravação dela. Medido ${cs[0].gravacao!.em}. Confira no gravador se ela está marcada para gravar.`,
      }
    : {
        titulo: `${plural(cs.length, 'câmera', 'câmeras')} sem gravar${loja ? `: ${loja}` : ''}`,
        detalhe: [
          `Elas têm imagem, e o gravador respondeu que não tem nenhuma gravação delas: ${junta(cs.slice(0, CAMERAS_NA_CONVERSA).map((c) => doTexto(c.nome)))}.`,
          'Quando são várias, costuma ser o disco do gravador: veja isso antes de pedir a manutenção de cada uma.',
        ].join('\n\n'),
      };
export const SEM_RESPOSTA_DA_CAMERA = 'o que acontecer na frente dela fica sem imagem';
export const SEM_RESPOSTA_SEM_GRAVAR = 'o que acontecer na frente dela não fica gravado';
export const JA_VI = `Certo. Ela continua em ${ONDE_FICAM_AS_CAMERAS} até voltar.`;
export const VER_AS_CAMERAS = { titulo: 'Ver as câmeras', rota: ROTA_DAS_CAMERAS, diz: `Está em ${ONDE_FICAM_AS_CAMERAS}.` };
