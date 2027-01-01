import { somarDias } from '../../common/data';
import { deFora, noMeio } from '../governo/governo.textos';
import { SituacaoDasCameras, acertoSemNome, lugarIntimo, oQueElaPega, porQueNaoPode } from './cameras.regras';
import type { LinhaDaLista } from './cameras.frases';
import type { CamerasDaLoja, CamerasNaTela } from './cameras.service';
import { CasoInteiro, CasoLido, naHoraDaLoja, naOrdemDoPrazo } from './caso-lido';
import {
  ComoSabe, NoMeioTempo, PassoNaTela, QuemOlha, asPerguntas, casoNaLoja, emQue, faixaDaGerencia, faltamPassos, nesseDia, oQueEstavaNele, ondeOCasoEsta, osPassos, osPrazos, pedeADms, quandoADms,
  quantosFaltam, tituloDoCaso,
} from './caso.frases';
import { comoAcabou, diaComSemana, horaCurta, notaDaSituacao, oQuePede, oQueQuer, parteDaGerencia, pedidoParaAGerencia, plural } from './dados.frases';
import { DIAS_DA_LEI, ONDE_FICAM, PorOnde, Quem, compararPedidos } from './dados.regras';
import { CasoConferido, NO_CASO, OQueHouveDito, PedidoConferido, PerguntaDosDados, mesmoNome } from './ditado-na-conversa';
import type { FolhaService } from './folha.service';
import type { Desfecho, PedidoComConta } from './pedido-lido';
import { Passo, PassoId, passosDoCaso } from './vazamento.regras';

// O QUE O MISTER RECEBE DOS DADOS E DAS CÂMERAS (fase CD4): as mesmas contas e as mesmas frases da tela, sem o nome de ninguém. Quem pediu, quem vê as
// imagens, quem usava o aparelho, quem abriu ou decidiu um caso, o advogado e a contabilidade: nenhum nome sai daqui (uma spec confere com nomes que só
// existem nela). O pedido e o caso se dizem pelo número. Funções puras.
//
// A gerência recebe só a parte dela (CD-13): a lista dos dados, os prazos de um caso, a decisão e as perguntas da lei não vão a ela em campo nenhum.

type Dados = Record<string, unknown>;
/** O texto que a loja escreveu (o nome de uma câmera, o lugar gravado): dado, numa linha, sem endereço. */
const daLojaMesmo = (t: string | null | undefined, max = 120): string => deFora(t ?? '', max);
/** Quantos pedidos (ou casos) vão numa resposta: o resto está na tela. */
export const NA_RESPOSTA = 12;

export const COMO_FALAR = {
  pedidos:
    'Fale pelo número do pedido, sem o nome da pessoa e sem dizer se ela tem cadastro. Apagar, corrigir e entregar a cópia são só na tela, com o PIN do presidente: dado de pessoa não vai por conversa, para ninguém. Diga esse motivo e o que falta.',
  gravacao: 'A gravação não vai para quem pediu, porque aparecem outras pessoas. Ela só sai para a polícia ou a Justiça, com o pedido na mão. O caminho para a pessoa é fazer o boletim de ocorrência.',
  daGerencia: 'O nome da pessoa está na tela, só para quem vai atender. O resto do pedido é com o presidente.',
  cameras: 'O Regem não vê nem guarda o vídeo das câmeras: isto é o que a loja contou. Quem vê as imagens está na tela, pelo nome.',
  vazou: 'Nunca diminua o que aconteceu, e nunca diga se precisa ou não precisa avisar alguém: mostre o que o Regem sabe e os dias. Quem decide é o presidente, com o advogado.',
  vazouDaGerencia: 'Fale só dos passos. Os prazos e a decisão de avisar são com o presidente.',
  copia: 'Diga loja por loja. A cópia boa é a que foi feita e conferida; a parada precisa de alguém hoje.',
  guarda: 'É a folha da loja: que dado ela guarda, para quê, quem vê e até quando. Os dados das pessoas não estão aqui.',
} as const;

// ── os pedidos ────────────────────────────────────────────────────────────────
const DE_QUEM: Record<Quem, string> = { cliente: 'cliente', candidato: 'candidato a vaga', equipe: 'quem trabalha ou trabalhou na loja', outra: 'outra pessoa' };
const pediuEm = (p: PedidoComConta): string => diaComSemana(p.pediuDia, p.hoje);

function pedidoDoPresidente(p: PedidoComConta): Dados {
  return {
    pedido: p.numero, deQuem: DE_QUEM[p.quem], ...(p.loja ? { loja: p.loja } : {}), quer: daLojaMesmo(oQueQuer(p)), pediuEm: pediuEm(p),
    comoEsta: p.situacao === 'feito' ? comoAcabou(p.desfecho as Desfecho) : oQuePede(p), prazo: notaDaSituacao(p),
  };
}
/** O documento da pessoa ou o trecho da gravação: o que a loja faz. Nos outros pedidos, só que eles existem e com quem estão. */
function pedidoDaGerencia(p: PedidoComConta): Dados {
  const parte = p.situacao === 'feito' ? null : parteDaGerencia(p);
  if (!parte) {
    const { titulo, com } = pedidoParaAGerencia(p);
    return { pedido: p.numero, oQueE: titulo, pediuEm: pediuEm(p), comQuemEsta: com === 'feito' ? 'Está feito' : 'Com o presidente' };
  }
  return { pedido: p.numero, deQuem: DE_QUEM[p.quem], quer: daLojaMesmo(oQueQuer(p)), pediuEm: pediuEm(p), aSuaParte: aParte(parte) };
}
const aParte = (x: { tipo: 'documento' | 'gravacao'; titulo: string; texto: string }): string =>
  x.tipo === 'documento' ? `Ver um documento com foto da pessoa. ${x.texto}` : daLojaMesmo(`${x.titulo}. ${x.texto}`, 200);

/** Os pedidos de que a pessoa falou. O nome só serve para achar, e só entre os que ela mesma vê com nome na tela. */
export function osQueBatem(l: readonly PedidoComConta[], q: Pick<PerguntaDosDados, 'numero' | 'nome'>, papel: 'presidente' | 'gerente'): PedidoComConta[] {
  if (q.numero !== null) return l.filter((p) => p.numero === q.numero);
  if (!q.nome) return l.filter((p) => p.situacao !== 'feito');
  const vePeloNome = (p: PedidoComConta): boolean => papel === 'presidente' || (p.situacao !== 'feito' && parteDaGerencia(p)?.tipo === 'documento');
  return l.filter((p) => vePeloNome(p) && mesmoNome(q.nome, p.nome));
}

export function pedidosNaConversa(l: readonly PedidoComConta[], q: Pick<PerguntaDosDados, 'numero' | 'nome'>, papel: 'presidente' | 'gerente'): Dados {
  const batem = [...osQueBatem(l, q, papel)].sort(compararPedidos);
  const presidente = papel === 'presidente';
  const gravacao = batem.some((p) => p.quer === 'gravacao');
  const comum = { comoFalar: [COMO_FALAR.pedidos, ...(gravacao ? [COMO_FALAR.gravacao] : []), ...(presidente ? [] : [COMO_FALAR.daGerencia])].join(' ') };
  if (!batem.length) {
    const pediuUm = q.numero !== null || !!q.nome;
    const nenhum = !pediuUm
      ? 'Nenhum pedido esperando.'
      : presidente
        ? 'Não achei esse pedido entre os que esperam e os feitos nos últimos 30 dias. Os mais antigos estão na tela.'
        : 'Não vejo esse pedido na parte da loja. O que é do presidente, só ele vê.';
    return { pedidos: [], nenhum, ...comum };
  }
  const mais = batem.length - NA_RESPOSTA;
  return { pedidos: batem.slice(0, NA_RESPOSTA).map(presidente ? pedidoDoPresidente : pedidoDaGerencia), ...(mais > 0 ? { mais: `${plural(mais, 'outro', 'outros')} na tela` } : {}), ...comum };
}

// ── as câmeras ────────────────────────────────────────────────────────────────
const COMO_ESTAO: Record<SituacaoDasCameras, string> = {
  sem_resposta: 'Ninguém disse ainda se a loja tem câmera', sem_camera: 'A loja disse que não tem câmera', acertar: 'Tem o que acertar', perguntar: 'Está na hora de conferir de novo', certa: 'Certas',
};

function umaLoja(l: CamerasDaLoja): Dados {
  const base = { loja: l.nome, comoEstao: COMO_ESTAO[l.situacao], conferencia: noMeio(l.onde.split(' · ').pop() ?? '') };
  if (l.tem !== true) return base;
  const { quem } = l.estado;
  const doPapel = (papel: string): number => quem.filter((q) => q.papel === papel).length;
  // "Quem vê" traz os nomes, e o aviso à equipe, o título do documento: ficam na tela.
  const combinado = Object.fromEntries(l.combinado.filter((x) => x.rotulo !== 'Quem vê').map((x) => [x.rotulo, x.rotulo === 'A equipe sabe' || !x.nota ? x.valor : `${x.valor}. ${x.nota}`]));
  return {
    ...base,
    paraAcertar: l.acertar.map((a) => ({ oQue: daLojaMesmo(acertoSemNome(a, quem)), porQue: a.detalhe })),
    ondeTem: l.cameras.filter((c) => c.id !== 'nunca').map((c) => `${daLojaMesmo(c.titulo, 60)}: ${daLojaMesmo(c.texto)}${c.marca === 'Virar' ? '. Tem de virar' : ''}`),
    placas: l.placas.map((p) => `${p.titulo}: ${p.marca === 'Tem' ? noMeio(p.texto) : 'falta a placa'}`),
    quemVe: { daEquipe: doPapel('equipe'), quemInstalou: doPapel('instalou'), empresaDeVigilancia: doPapel('empresa') },
    combinado,
    leiDaPlaca: [l.lei.texto, l.lei.nome ? `${l.lei.nome}, lida em ${l.lei.lidaEm}.` : ''].filter(Boolean).join(' '),
  };
}
export const camerasNaConversa = (v: CamerasNaTela): Dados => ({
  ...(v.lojas.length > 1
    ? { lojas: v.lojas.map((l) => ({ loja: l.nome, comoEstao: COMO_ESTAO[l.situacao], ...(l.acertos ? { faltaAcertar: plural(l.acertos, 'coisa', 'coisas') } : {}) })) }
    : {}),
  ...(v.loja ? { daLoja: umaLoja(v.loja) } : { nenhuma: 'Não há loja para mostrar.' }),
  comoFalar: COMO_FALAR.cameras,
});

/** "Posso pôr uma câmera ali?": o lugar que o servidor recusa volta com o motivo e o que dá para fazer. Dos outros, ninguém diz que "pode". */
export function lugarNaConversa(lugar: string): Dados {
  const onde = lugarIntimo(lugar);
  const { pegaPorta } = oQueElaPega(lugar);
  if (pegaPorta) {
    return { recusado: false, porQue: 'Uma câmera que pega a porta do banheiro, do vestiário ou do provador precisa ser virada.', oQueFazer: ['Virar a câmera para a passagem, sem pegar a porta'], comoFalar: COMO_FALAR.cameras };
  }
  if (onde) {
    return {
      recusado: true, porQue: porQueNaoPode(onde),
      oQueFazer: ['Trocar os cadeados e as fechaduras', 'Pôr a câmera no corredor, virada para a passagem, sem pegar a porta', 'Se alguma já pega a porta, virar hoje'],
      comoFalar: COMO_FALAR.cameras,
    };
  }
  return {
    recusado: false, porQue: 'Esse lugar não está entre os que o Regem recusa. Não sei dizer se há outra regra para ele.',
    oQueFazer: ['Pôr a placa onde ela é vista antes de entrar', 'Contar à equipe', 'Deixar o som desligado', 'Anotar a câmera na tela, com o que ela pega'], comoFalar: COMO_FALAR.cameras,
  };
}

/** O mesmo, com o que a loja já tem de errado: numa loja só, a câmera que pega a porta é a que virar hoje. Nulo: quem cuida das câmeras é outra pessoa. */
export function lugarNaLoja(lugar: string, v: CamerasNaTela | null): Dados {
  const virar = v?.lojas.length === 1 ? (v.loja?.acertar ?? []).filter((a) => a.tipo === 'virei').map((a) => `${daLojaMesmo(a.titulo)}. ${a.detalhe}`) : [];
  return { ...lugarNaConversa(lugar), ...(virar.length ? { aLojaJaTem: virar } : {}) };
}

// ── se vazou ──────────────────────────────────────────────────────────────────
const SE_ESTAO_BEM = 'Pergunte se todos estão bem. Se alguém se machucou, isso vem antes de tudo.';
/** O aparelho que estava na lista da loja se desliga em Equipamentos: o caso aberto pela conversa ainda não sabe qual era. */
const DESLIGAR_LA = 'Desligar o aparelho da loja (em Configurações › Equipamentos, o botão "Revogar"; ele só volta com um código novo)';
const NA_CONVERSA: Partial<Record<PassoId, string>> = { sessoes: 'Tirar o Regem do aparelho (com o caso aberto, é o botão "Perdi o celular")', aparelho: DESLIGAR_LA };
const escrito = (p: Pick<Passo, 'id' | 'titulo' | 'detalhe'>): string => NA_CONVERSA[p.id] ?? `${p.titulo} (${noMeio(p.detalhe)})`;
const temNaLista = (aparelho: string | null): boolean => aparelho === 'tablet' || aparelho === 'computador';

/** O que fazer agora, antes de o caso existir: os mesmos passos da tela, na ordem. */
export function passosDeAgora(dito: OQueHouveDito): Dados {
  const { oQue, aparelho } = NO_CASO[dito];
  const passos = passosDoCaso({ oQue, aparelho, temQuemUsava: true, temPin: true, temAparelho: temNaLista(aparelho), whatsappNele: null });
  return {
    ...(aparelho ? { antesDeTudo: SE_ESTAO_BEM } : {}),
    facaAgora: passos.map((p, i) => `${i + 1}. ${escrito(p)}`),
    depois: `Mande os passos já nesta resposta. Depois proponha abrir o caso (propor_acao com abrir_caso_de_vazamento): ele guarda a hora e o que foi feito.${aparelho ? ' Para abrir, pergunte se foi furtado ou perdido e quem usava o Regem nele.' : ''}`,
  };
}

interface PassoDito { id: PassoNaTela['id']; passo: string; feito: boolean; quando?: string; como?: string }
/** Os passos do caso, sem o nome de quem usava nem o número do boletim. */
const osPassosDele = ({ c, feitos }: CasoInteiro, q: QuemOlha): PassoDito[] =>
  osPassos(c, feitos, q).filter((p) => p.id !== 'equipe').map((p) => {
    const feito = feitos[p.id as PassoId];
    if (feito) return { id: p.id, passo: p.titulo, feito: true, quando: feito.ja ? 'Já estava feito antes' : emQue(naHoraDaLoja(c, feito.em), c.hoje) };
    const como = p.id === 'sessoes' ? (p.botao ? 'O botão "Perdi o celular", no caso' : 'Só quem usava o aparelho ou o presidente tira') : p.texto;
    return { id: p.id, passo: p.titulo, feito: false, como };
  });
const DAS_FOTOS = (tem: boolean | null): string => (tem === null ? 'Falta dizer se tinha foto de cliente' : tem ? 'Tinha foto de cliente' : 'Não tinha foto de cliente');
/** O caso que a pessoa vai ler por inteiro. `meio` só serve ao presidente; `sabe`, só à gerência. */
export interface CasoEmFoco { x: CasoInteiro; meio: NoMeioTempo; sabe: ComoSabe | null }

function umCasoInteiro({ x, meio, sabe }: CasoEmFoco, q: QuemOlha, agora: Date): Dados {
  const { c, feitos, envios } = x;
  const faltam = quantosFaltam(c, feitos);
  const comum = {
    caso: c.numero, oQueHouve: casoNaLoja(c), aLojaSoube: emQue(naHoraDaLoja(c, c.soubeEm), c.hoje), passos: osPassosDele(x, q).map(({ id: _, ...p }) => p), faltam: faltamPassos(faltam),
  };
  if (!q.presidente) return { ...comum, doPresidente: faixaDaGerencia(c, faltam, sabe).texto };
  return {
    ...comum,
    comoEsta: ondeOCasoEsta(c).pede,
    prazos: osPrazos(c, envios, agora).map((p) => ({ oQue: p.titulo, quando: p.texto, marca: p.marca })),
    oQueEstavaNele: [...oQueEstavaNele(c, null, '').filter((t) => t.id !== 'fotos').map((t) => `${t.titulo}: ${noMeio(t.texto)}. ${t.marca}`), ...(c.oQue === 'aparelho' ? [`Fotos do aparelho: ${noMeio(DAS_FOTOS(c.fotosNele))}`] : [])],
    asPerguntasDaLei: asPerguntas(c, feitos, meio).map((p) => ({ pergunta: p.titulo, oQueORegemSabe: p.texto, aLojaRespondeu: p.resposta === 'sim' ? 'sim' : p.resposta === 'nao' ? 'não' : 'ainda não' })),
    decisao: !c.decisao ? 'Falta decidir' : c.decisao === 'avisar' ? 'A loja decidiu avisar' : 'A loja decidiu não avisar. O motivo está no registro, na tela',
  };
}

/** Quanto tempo depois de aberto o caso ainda é o de que a pessoa está falando, quando ela conta de novo o que houve. */
const O_MESMO_MS = 48 * 3_600_000;
export const ehOMesmo = (c: Pick<CasoLido, 'oQue' | 'aparelho' | 'criadoEm'>, contado: Pick<CasoLido, 'oQue' | 'aparelho'>, agora: Date): boolean =>
  c.oQue === contado.oQue && c.aparelho === contado.aparelho && agora.getTime() - c.criadoEm.getTime() < O_MESMO_MS;

const naOrdem = (l: readonly CasoInteiro[]): CasoInteiro[] => [...l].sort((a, b) => naOrdemDoPrazo(a.c, b.c));
/** De que caso a pessoa fala: o do número, o que ela acabou de abrir, ou o que mais precisa de alguém. */
export function casoEmFoco(l: readonly CasoInteiro[], q: Pick<PerguntaDosDados, 'numero' | 'oQueHouve'>, papel: 'presidente' | 'gerente', agora: Date): CasoInteiro | null {
  const casos = naOrdem(l);
  if (q.numero !== null) return casos.find((x) => x.c.numero === q.numero) ?? null;
  const { oQueHouve } = q;
  if (oQueHouve) return casos.find((x) => ehOMesmo(x.c, NO_CASO[oQueHouve], agora)) ?? null;
  return casos.find((x) => pedeAlguem(x, papel)) ?? null;
}
/** O caso ainda pede alguma coisa a quem olha? À gerência, só os passos: em que pé está a decisão, ela não fica sabendo nem pelo que falta na lista. */
const pedeAlguem = (x: CasoInteiro, papel: 'presidente' | 'gerente'): boolean => quantosFaltam(x.c, x.feitos) > 0 || (papel === 'presidente' && x.c.situacao !== 'guardado');

export function vazouNaConversa(l: readonly CasoInteiro[], foco: CasoEmFoco | null, q: Pick<PerguntaDosDados, 'numero' | 'oQueHouve'>, olha: QuemOlha, agora: Date): Dados {
  const outros = naOrdem(l).filter((x) => x.c.id !== foco?.x.c.id && pedeAlguem(x, olha.presidente ? 'presidente' : 'gerente'));
  const resumo = ({ c, feitos }: CasoInteiro): Dados => ({ caso: c.numero, oQueHouve: casoNaLoja(c), comoEsta: olha.presidente ? ondeOCasoEsta(c).pede : faltamPassos(quantosFaltam(c, feitos)) });
  const guardados = l.filter((x) => x.c.situacao === 'guardado').length;
  return {
    ...(foco ? { caso: umCasoInteiro(foco, olha, agora) } : q.oQueHouve ? passosDeAgora(q.oQueHouve) : { nenhum: q.numero !== null ? 'Não achei esse caso. Confira o número.' : 'Nenhum caso esperando.' }),
    ...(outros.length ? { outros: outros.slice(0, NA_RESPOSTA).map(resumo) } : {}),
    ...(olha.presidente && guardados ? { guardados: plural(guardados, 'caso guardado', 'casos guardados') } : {}),
    comoFalar: olha.presidente ? COMO_FALAR.vazou : `${COMO_FALAR.vazou} ${COMO_FALAR.vazouDaGerencia}`,
  };
}

// ── o que a loja guarda, e a cópia de segurança ───────────────────────────────
/** O que a gerência ouve quando pergunta do que é só do presidente. */
export const SO_COM_O_PRESIDENTE = {
  guarda: 'A folha do que a loja guarda é com o presidente. A lista dos dados das pessoas não sai do Regem para ninguém, por conversa.',
  copia: 'A cópia de segurança é com o presidente. Se o computador da loja parou, avise quem cuida dele.',
} as const;
export const folhaNaConversa = (x: Awaited<ReturnType<FolhaService['semNomes']>>): Dados => ({
  conferencia: `${x.faixa.titulo}. ${x.faixa.texto}`,
  // Os perfis que abrem cada parte têm o nome que a loja deu, e às vezes é o de alguém: ficam na tela.
  aLojaGuarda: x.linhas.map((l) => ({ dado: l.titulo, oQueE: l.oQue, paraQue: l.paraQue, quemVe: l.quemVe, ateQuando: l.ateQuando, ...(l.nota ? { nota: l.nota } : {}), ...(l.tem ? {} : { hoje: 'Não há nada guardado' }) })),
  suporteDaDms: `${x.suporte.texto} Muda em ${x.suporte.onde}.`,
  oQueNaoSaiQuandoApagam: x.naoSai,
  ...(x.aviso ? { foraDoCombinado: x.aviso } : {}),
  comoFalar: COMO_FALAR.guarda,
});
export const copiaNaConversa = (l: readonly LinhaDaLista[]): Dados => ({ copias: l.map((c) => ({ loja: c.titulo, comoEsta: c.marca, ultima: c.texto })), comoFalar: COMO_FALAR.copia });

// ── um pouco de cada ──────────────────────────────────────────────────────────
export function resumoNaConversa(v: { pedidos: readonly PedidoComConta[]; cameras: CamerasNaTela | null; casos: readonly CasoInteiro[] }, olha: QuemOlha): Dados {
  const abertos = v.pedidos.filter((p) => p.situacao !== 'feito');
  const quantos = (s: PedidoComConta['situacao']): number => abertos.filter((p) => p.situacao === s).length;
  const comPassos = v.casos.filter((x) => quantosFaltam(x.c, x.feitos) > 0).length;
  const semDecisao = v.casos.filter((x) => x.c.situacao === 'decidir' || x.c.situacao === 'avisar').length;
  return {
    pedidos: olha.presidente
      ? { esperando: abertos.length, passaramDoDiaSeguro: quantos('passou'), prontosParaVoce: quantos('pronto'), esperandoALoja: quantos('loja') }
      : { comVoce: abertos.filter((p) => parteDaGerencia(p)).length },
    casos: { comPassosPorFazer: comPassos, ...(olha.presidente ? { esperandoADecisao: semDecisao } : {}) },
    ...(v.cameras ? { cameras: v.cameras.lojas.map((l) => ({ loja: l.nome, comoEstao: COMO_ESTAO[l.situacao] })) } : {}),
    comoFalar: 'É só o resumo. Para falar de um deles, consulte de novo com o assunto.',
  };
}

// ── o "Vou fazer" ─────────────────────────────────────────────────────────────
/** O que a mensagem mostra. `linhas` leva os nomes que a pessoa ditou; `semNome` é o que fica guardado depois. */
export interface VouFazer { titulo: string; linhas: string[]; semNome: string[] }
const CHEGOU: Record<PorOnde, string> = { whatsapp: 'pelo WhatsApp da loja', loja: 'na loja', telefone: 'por telefone', email: 'por e-mail' };
const QUER: Record<PedidoConferido['quer'], string> = { copia: 'uma cópia dos dados', apagar: 'apagar os dados', corrigir: 'corrigir os dados', gravacao: 'a gravação da câmera' };

export function vouAnotar(p: PedidoConferido, loja: string, hoje: string): VouFazer {
  const hora = p.gravadoDe ? (p.gravadoAte ? `, das ${horaCurta(p.gravadoDe)} às ${horaCurta(p.gravadoAte)}` : `, às ${horaCurta(p.gravadoDe)}`) : '';
  const daGravacao = p.gravadoDia
    ? [`Gravação de ${p.gravadoDia === hoje ? 'hoje' : diaComSemana(p.gravadoDia, hoje)}${hora}${p.gravadoOnde ? `. Câmera: ${daLojaMesmo(p.gravadoOnde, 60)}` : ''}.`]
    : [];
  const linhas = (quem: string, fone: string[]): string[] => [
    `Quem pediu: ${quem}.`, `Quer: ${QUER[p.quer]}.`, ...daGravacao, `Chegou ${CHEGOU[p.porOnde]}, ${nesseDia(p.dia, hoje)}.`, ...fone,
    p.quer === 'gravacao' ? 'Ela não vai para quem pediu: só sai para a polícia ou a Justiça.' : `A loja tem até ${diaComSemana(somarDias(p.dia, DIAS_DA_LEI), hoje)}, para responder.`,
  ];
  return {
    titulo: `Anotar um pedido sobre dados (${loja})`,
    linhas: linhas(`${p.nome}, ${DE_QUEM[p.quem]}`, p.telefone ? [`Telefone com final ${p.telefone.slice(-4)}, só para achar o cadastro.`] : []),
    semNome: linhas(DE_QUEM[p.quem], []),
  };
}

/** "celular furtado", "WhatsApp clonado": o título do caso no meio de uma frase. */
const oCaso = (c: Pick<CasoConferido, 'oQue' | 'aparelho' | 'como'>): string => {
  const t = tituloDoCaso(c);
  return t.startsWith('WhatsApp') ? t : noMeio(t);
};
export function vouAbrir(c: CasoConferido, loja: string, hoje: string): VouFazer {
  const linhas = (comNome: boolean): string[] => {
    const { usava } = c;
    const quem =
      usava === null ? [] : usava === 'ninguem' ? ['Ninguém usava o Regem nele.'] : usava === 'nao_sei' ? ['Falta dizer quem usava o Regem nele: é por essa pessoa que o Regem sai do aparelho.']
        : [comNome ? `Quem usava o Regem nele: ${usava.nome}.` : 'A loja disse quem usava o Regem nele.'];
    return [
      `A loja soube ${nesseDia(c.soubeDia, hoje)}, às ${c.soubeHora}.${c.soubeAgora ? ' Se soube antes, me diga a hora: o prazo conta dela.' : ''}`,
      ...(c.foiDia && c.foiHora ? [`Aconteceu ${nesseDia(c.foiDia, hoje)}, às ${c.foiHora}.`] : []),
      ...quem,
      ...(c.whatsappNele === null ? [] : [c.whatsappNele ? 'O WhatsApp da loja estava nele.' : 'O WhatsApp da loja não estava nele.']),
      ...(c.contou ? [comNome ? `O que houve: "${c.contou}"` : 'O que houve está no caso.'] : []),
    ];
  };
  return { titulo: `Abrir o caso: ${oCaso(c)} (${loja})`, linhas: linhas(true), semNome: linhas(false) };
}

// ── o que ficou feito ─────────────────────────────────────────────────────────
export function anotado(p: PedidoComConta, papel: 'presidente' | 'gerente', endereco: string): string {
  const parte = papel === 'gerente' ? parteDaGerencia(p) : null;
  const falta = papel === 'presidente' ? `${oQuePede(p)}.` : parte ? `A sua parte: ${noMeio(aParte(parte))}. O resto é com o presidente.` : 'O resto é com o presidente.';
  return `Pedido nº ${p.numero} anotado. ${falta}\n\nEstá em ${ONDE_FICAM}: ${endereco}`;
}

/** `avisa`: o presidente recebe o aviso pelo Mister? Nulo: quem abriu foi ele. */
export function aberto(x: CasoInteiro, q: QuemOlha, o: { endereco: string; avisa: boolean | null }): string {
  const { c } = x;
  const passos = osPassosDele(x, q).filter((p) => !p.feito).map((p) => ({ id: p.id, texto: `${p.passo} (${noMeio(p.como ?? '')})` }));
  // Aberto pela conversa, o caso não sabe qual aparelho da lista era: o passo dele vai aqui, depois de tirar o Regem.
  if (temNaLista(c.aparelho) && !c.equipamentoId) passos.splice(passos[0]?.id === 'sessoes' ? 1 : 0, 0, { id: 'aparelho', texto: DESLIGAR_LA });
  const doPresidente = [
    `Se for avisar as pessoas, o dia seguro é ${diaComSemana(c.prazos.seguro, c.hoje)}, e o último é ${diaComSemana(c.prazos.ultimo, c.hoje)}. Quem decide é você, com o advogado.`,
    ...(pedeADms(c.alcance) ? [`Avise também a DMS, até ${quandoADms(c)}: o botão está no caso.`] : []),
  ];
  const daGerencia = [o.avisa ? 'O Mister avisa o presidente. Se ele estiver no horário de ficar quieto, só depois dele: ligue para ele também.' : 'O presidente não recebe este aviso pelo Mister. Fale com ele agora.'];
  return [
    `Caso nº ${c.numero} aberto: ${[oCaso(c), c.loja].filter(Boolean).join(', ')}.`,
    ['Faça agora, nesta ordem:', ...passos.map((p, i) => `${i + 1}. ${p.texto}.`)].join('\n'),
    (q.presidente ? doPresidente : daGerencia).join(' '),
    `Marque cada passo em ${ONDE_FICAM}, em Vazou: ${o.endereco}`,
  ].join('\n\n');
}
