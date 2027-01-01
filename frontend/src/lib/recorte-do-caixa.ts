import { junta, minha } from './padrao-por-foto';

// O RECORTE DO BALCÃO E AS CÂMERAS (protótipo `mockups/regem-camera-e-foto.html`, OL-1, OL-5, OL-7 e OL-8; mig 667): o que o servidor devolve
// (`backend/src/modules/camera-e-foto/recortes.service.ts` e `cameras-do-farol.service.ts`) e as palavras da tela. As horas, os dias e o desconto do
// relógio vêm prontos de lá. O recorte é só do presidente; das câmeras, o gerente recebe as da loja dele, sem nada do que é do caixa.

// ─── O recorte de um caso ────────────────────────────────────────────────────

export type SituacaoDoRecorte = 'nenhum' | 'pedido' | 'pronto' | 'sem_recorte';
export interface RecorteDaLinha {
  situacao: SituacaoDoRecorte;
  /** A câmera do caixa já estava parada naquela hora. */
  semImagem: boolean;
}
export type FaltaDoRecorte = 'desligada' | 'ciencia' | 'aviso' | 'aviso_sozinha' | 'impacto' | 'placa' | 'sem_chave' | 'farol';
export interface ImagensDoCaso {
  /** O que falta antes de pedir. Vazia: pode pedir. */
  falta: { o: FaltaDoRecorte; diz: string }[];
  prontos: number;
  /** Quantos foram pedidos quando o caso nasceu, sem o presidente tocar em nada. */
  sozinhos: number;
  apaga: { em: string; aberto: boolean } | null;
  noGravador: { ficaAte: string | null; jaSaiu: boolean; semGravacao: boolean };
  abriu: { voce: boolean; nome: string | null; em: string; hora: string } | null;
}
export interface RelogioDoGravador {
  situacao: 'certo' | 'errado' | 'nao_sei';
  minutos: number;
  adiantado: boolean;
  /** "Certo", "7 minutos adiantado", ou "Ninguém mediu ainda". */
  diz: string;
}
export interface RecorteNaTela {
  situacao: SituacaoDoRecorte;
  motivo: string | null;
  /** Por que não veio, numa frase. */
  frase: string | null;
  /** Pedir outra vez pode dar certo. */
  deNovo: boolean;
  hora: string;
  imagem: { largura: number; altura: number } | null;
  /** A hora é a que aparece NO gravador: o que ele está adiantado já entrou na conta. */
  gravador: {
    camera: string | null;
    quando: string;
    das: string;
    ate: string;
    ficaAte: string | null;
    jaSaiu: boolean;
    /** "perto de 15 horas", medido nele pelo Farol, ou "30 dias", pelo que a loja respondeu. */
    guarda: string | null;
    medido: boolean;
    /** O gravador respondeu que não tem gravação nenhuma desta câmera. */
    semGravacao: boolean;
  };
  relogio: RelogioDoGravador;
  apagaEm: string | null;
}
/** O que o recorte pede a mais. A conferência do caixa liga sem ele. */
export interface ParaORecorte {
  /** O aviso que a equipe confirma conta da câmera? */
  avisoFala: boolean;
  /** E diz que a imagem pode ser guardada sozinha, antes de alguém pedir? */
  avisoDizSozinha: boolean;
  /** A chave que guarda a imagem cifrada. É da DMS. */
  chave: boolean;
  lojas: { id: string; nome: string; placa: boolean; farol: boolean }[];
}

/** O que uma linha do caso oferece: abrir o recorte, dizer que a câmera estava parada, ou nada. */
export function doRecorte(r: RecorteDaLinha, podePedir: boolean): 'ver' | 'parada' | null {
  if (r.situacao === 'pronto') return 'ver';
  if (!podePedir) return null;
  return r.situacao === 'nenhum' && r.semImagem ? 'parada' : 'ver';
}
export const ESTAVA_SEM_IMAGEM = 'A câmera estava sem imagem';

export const quantoFica = (i: Pick<ImagensDoCaso, 'apaga'>): string =>
  !i.apaga ? 'Nenhum guardado' : i.apaga.aberto ? `Fica até o caso fechar, no máximo até ${i.apaga.em}` : `Apaga em ${i.apaga.em}`;
/** Nulo: o presidente pediu todos. */
export const oQueNasceuSozinho = (i: Pick<ImagensDoCaso, 'sozinhos'>): string | null => (i.sozinhos ? `${plural(i.sozinhos, 'recorte', 'recortes')}, quando o caso nasceu` : null);
/** Nulo: a loja ainda não disse por quantos dias o gravador guarda, e ninguém mediu. */
export const noGravadorAte = (g: ImagensDoCaso['noGravador']): string | null => (g.semGravacao ? 'Nenhuma gravação desta câmera' : g.ficaAte === null ? null : g.jaSaiu ? `Ficou até ${g.ficaAte}` : `Até ${g.ficaAte}`);
export const quemAbriu = (a: ImagensDoCaso['abriu']): string => (a ? `${a.voce ? 'Você' : (a.nome ?? 'Outra pessoa')}, em ${a.em}, às ${a.hora}` : 'Ninguém ainda');

export const ONDE_SE_MARCA_A_PLACA = 'Configurações › Dados e câmeras';
export const COMO_LIGAR_O_FAROL = 'No console do Farol, abra Conexões e toque em "Conectar ao Regem".';
/** Onde se resolve cada coisa que falta. */
export const COMO_RESOLVER: Record<FaltaDoRecorte, string> = {
  desligada: 'Ligue de novo em Ajustes, nesta parte.',
  ciencia: 'Cada pessoa abre o aviso em Checklist & registros e toca em "Dar ciência".',
  aviso: 'É em "Para ver o recorte do balcão", nesta parte.',
  aviso_sozinha: 'É em "Para ver o recorte do balcão", nesta parte.',
  impacto: 'Guarde de novo, nesta parte.',
  placa: `Marque em ${ONDE_SE_MARCA_A_PLACA}, na parte Câmeras.`,
  sem_chave: 'Quem resolve é a DMS.',
  farol: COMO_LIGAR_O_FAROL,
};

/** Sem gravação naquela hora, mandar procurar no gravador seria mandar procurar o que não existe. */
const NADA_NO_GRAVADOR: readonly string[] = ['sem_imagem_na_hora', 'hora_apagada'];
/** "O trecho inteiro está no gravador: câmera 2 (Balcão), sábado, 10/07, das 23:52 às 23:54. Fica lá até 09/08." */
export function ondeEstaOTrecho(r: Pick<RecorteNaTela, 'gravador' | 'motivo'>): string | null {
  const g = r.gravador;
  if (r.motivo && NADA_NO_GRAVADOR.includes(r.motivo)) return null;
  if (g.semGravacao) return 'O gravador da loja respondeu que não tem gravação nenhuma desta câmera. Confira nele se ela está gravando.';
  if (g.jaSaiu) return `O gravador da loja guarda ${g.medido ? g.guarda : `até ${g.ficaAte}`}. O trecho inteiro não deve estar mais lá.`;
  const fica = !g.ficaAte ? '' : g.medido ? ` Fica lá até ${g.ficaAte}: o gravador guarda ${g.guarda}.` : ` Fica lá até ${g.ficaAte}.`;
  const lugar = `${g.camera ? `${g.camera}, ` : ''}${minha(g.quando)}, das ${g.das} às ${g.ate}.`;
  return `${g.camera ? 'O trecho inteiro está no gravador' : 'O trecho inteiro pode estar no gravador da loja'}: ${lugar}${fica}`;
}
/** O relógio já entrou na conta das horas acima. Sem medida, a tela diz que não sabe. */
export function oRelogioDiz(r: RelogioDoGravador): string {
  if (r.situacao === 'certo') return 'O relógio do gravador está certo.';
  if (r.situacao === 'errado') return `O relógio do gravador está ${r.diz}. Já descontei.`;
  return 'Não sei se o relógio do gravador está certo: ninguém mediu ainda. Procure também um pouco antes e um pouco depois.';
}
export const ESPERANDO = 'Pedi o recorte à loja. Pode levar alguns minutos. Se fechar, ele continua vindo.';
export const O_ROSTO = 'O rosto de todos é apagado dentro da loja. O vídeo não sai de lá.';
export const descricaoDoRecorte = (r: Pick<RecorteNaTela, 'hora'>): string => `O balcão às ${r.hora}, com os rostos apagados`;

// ─── Antes de pedir ──────────────────────────────────────────────────────────

const plural = (n: number, um: string, varios: string): string => `${n} ${n === 1 ? um : varios}`;
const faltaEm = (lojas: readonly { nome: string }[], de: number, pronta: string): string => (lojas.length ? (de > 1 ? `Falta em ${junta(lojas.map((l) => l.nome))}.` : 'Ainda falta.') : pronta);
export interface ParteDoRecorte {
  o: 'aviso' | 'placa' | 'farol' | 'chave';
  titulo: string;
  texto: string;
  /** O que fazer, quando falta. No aviso que já serve para pedir, o que fazer para o recorte nascer com o caso. */
  como: string | null;
  pronta: boolean;
}
/** O aviso que fala da câmera, a placa na área do caixa e o Farol ligado, loja por loja. A chave da DMS só aparece quando falta. */
export function paraVerORecorte(r: ParaORecorte, temAviso: boolean): ParteDoRecorte[] {
  const [semPlaca, semFarol] = [r.lojas.filter((l) => !l.placa), r.lojas.filter((l) => !l.farol)];
  const soPedir = r.avisoFala && !r.avisoDizSozinha;
  return [
    {
      o: 'aviso', titulo: 'O aviso à equipe fala da câmera', pronta: r.avisoFala,
      texto: soPedir ? 'A equipe sabe que a imagem pode ser pedida, mas não que ela pode ser guardada sozinha.' : r.avisoFala ? 'A equipe sabe que a imagem pode ser pedida, ou guardada sozinha.' : temAviso ? 'O aviso de agora não fala da câmera. Publique o texto novo, que fala.' : 'O texto que já vem escrito fala.',
      como: soPedir ? 'Para pedir o recorte quando o caso nasce, publique o aviso novo. Todos leem de novo e, até lá, o recorte não sai.' : null,
    },
    { o: 'placa', titulo: 'A placa na área do caixa', pronta: !semPlaca.length, texto: faltaEm(semPlaca, r.lojas.length, 'A loja marcou que ela está lá.'), como: semPlaca.length ? COMO_RESOLVER.placa : null },
    {
      o: 'farol', titulo: 'O Farol na loja', pronta: !semFarol.length, texto: faltaEm(semFarol, r.lojas.length, 'Está ligado.'),
      como: semFarol.length ? `${COMO_LIGAR_O_FAROL} Depois, marque lá a área de cada caixa, com o nome que ele tem aqui.` : null,
    },
    ...(r.chave ? [] : [{ o: 'chave' as const, titulo: 'Guardar a imagem com segurança', pronta: false, texto: 'Falta uma configuração.', como: COMO_RESOLVER.sem_chave }]),
  ];
}

// ─── As câmeras ──────────────────────────────────────────────────────────────

export type SituacaoDaCamera = 'parada' | 'nao_grava' | 'relogio' | 'placa' | 'nao_sei' | 'ok';
export interface ConsertoDaCamera {
  id: string;
  titulo: string;
  descricao: string;
  equipamentoRef: string;
  prioridade: 'alta';
  pedida: boolean;
}
export interface CameraNaTela {
  id: string;
  nome: string;
  canal: number | null;
  situacao: SituacaoDaCamera;
  confere: string[];
  relogio: RelogioDoGravador;
  relogioEm: string | null;
  parada: { desde: string | null; vezes: number } | null;
  quedas: string[];
  mesmaHora: boolean;
  vista: string | null;
  /** O que o gravador guarda dela, medido nele. `guarda` nulo: nenhuma gravação. `menos`: é menos do que a loja marcou. Nula: ninguém mediu. */
  gravacao: { guarda: string | null; em: string; menos: boolean } | null;
  placa: 'posta' | 'falta' | 'nao_pede';
  /** Só para o presidente: os caixas que ela vê. Para o gerente, nem o campo. */
  caixas?: string[];
  manutencao: ConsertoDaCamera | null;
}
export interface CamerasDoFarol {
  loja: { id: string; nome: string };
  /** `sem_ligacao`: a loja não está ligada ao Farol. `velho`: ele ainda não tem esta porta. `fora`: não respondeu agora. */
  farol: 'pronto' | 'sem_ligacao' | 'velho' | 'fora';
  lidoEm: string | null;
  deAntes: boolean;
  programa: { ligado: boolean; visto: string | null } | null;
  cameras: CameraNaTela[];
  guardaDias: number | null;
}

export const DA_CAMERA: Record<SituacaoDaCamera, { tom: 'critico' | 'aviso' | 'neutro' | 'ok'; rotulo: string }> = {
  parada: { tom: 'critico', rotulo: 'Sem imagem' },
  nao_grava: { tom: 'critico', rotulo: 'Sem gravar' },
  relogio: { tom: 'aviso', rotulo: 'Relógio errado' },
  placa: { tom: 'aviso', rotulo: 'Falta a placa' },
  nao_sei: { tom: 'neutro', rotulo: 'Sem informação' },
  ok: { tom: 'ok', rotulo: 'Funcionando' },
};
export const SITUACOES_DA_CAMERA: readonly SituacaoDaCamera[] = ['parada', 'nao_grava', 'relogio', 'placa', 'nao_sei', 'ok'];
export const oCanal = (c: Pick<CameraNaTela, 'nome' | 'canal'>): string | undefined => (c.canal === null || c.nome === `Câmera ${c.canal}` ? undefined : `Câmera ${c.canal}`);
/** O gerente não sabe do caixa: para ele, a câmera que não confere mais nada "grava", sem dizer que é só isso. */
export function oQueConfere(c: Pick<CameraNaTela, 'confere' | 'caixas'> & { situacao?: SituacaoDaCamera }): string {
  const tudo = [...c.confere, ...(c.caixas ?? [])];
  if (!tudo.length && c.situacao === 'nao_grava') return 'Nada';
  return tudo.length ? tudo.join(', ') : c.caixas ? 'Nada. Só grava' : 'Grava';
}

export interface PedeDasCameras {
  o: 'parada' | 'nao_grava' | 'relogio' | 'placa';
  /** As câmeras da linha: a parada e a que não grava são uma por linha; o relógio e a placa juntam as iguais. */
  cameras: CameraNaTela[];
  titulo: string;
  texto: string;
}
const NO_TITULO = 3;
const osNomes = (l: readonly CameraNaTela[]): string => (l.length > NO_TITULO ? `${l.slice(0, NO_TITULO - 1).map((c) => c.nome).join(', ')} e mais ${l.length - NO_TITULO + 1}` : junta(l.map((c) => c.nome)));
/** O que espera alguém, na ordem do que se perde. Um gravador só tem um relógio: as câmeras dele viram uma linha. */
export function oQuePedemAsCameras(cameras: readonly CameraNaTela[]): PedeDasCameras[] {
  const paradas = cameras.filter((c) => c.parada).map((c): PedeDasCameras => {
    const { desde, vezes } = c.parada as NonNullable<CameraNaTela['parada']>;
    return { o: 'parada', cameras: [c], titulo: c.nome, texto: `Sem imagem${desde ? ` desde ${desde}` : ''}.${vezes > 1 ? ` É a ${vezes}ª vez em 7 dias.` : ''}${c.manutencao?.pedida ? ' A manutenção já foi pedida.' : ''}` };
  });
  const semGravar = cameras.filter((c) => c.situacao === 'nao_grava').map((c): PedeDasCameras => ({
    o: 'nao_grava', cameras: [c], titulo: c.nome, texto: `Tem imagem, e o gravador não tem nenhuma gravação dela.${c.manutencao?.pedida ? ' A manutenção já foi pedida.' : ' Confira nele se ela está marcada para gravar.'}`,
  }));
  const erradas = cameras.filter((c) => c.relogio.situacao === 'errado');
  const relogios = [...new Set(erradas.map((c) => c.relogio.diz))].map((diz): PedeDasCameras => {
    const delas = erradas.filter((c) => c.relogio.diz === diz);
    return { o: 'relogio', cameras: delas, titulo: osNomes(delas), texto: `O relógio está ${diz}.${delas.some((c) => c.caixas) ? ' Desconto na conta até alguém acertar.' : ' A hora da gravação sai trocada até alguém acertar.'}` };
  });
  const semPlaca = cameras.filter((c) => c.placa === 'falta');
  return [
    ...paradas, ...semGravar, ...relogios,
    ...(semPlaca.length ? [{ o: 'placa' as const, cameras: semPlaca, titulo: osNomes(semPlaca), texto: `Falta a placa de aviso ${semPlaca.length === 1 ? 'nesta área' : 'nestas áreas'}.` }] : []),
  ];
}
/** Depois de pôr a placa, é em Câmeras, nesta mesma tela, que a loja diz que ela está lá. */
export const DEPOIS_DA_PLACA = 'Depois de pôr a placa, toque em "Já pus", em "Para acertar". Se a área não estiver lá, conte a câmera em "Mudar".';

export const COMO_ACERTAR = (c: Pick<CameraNaTela, 'relogio'>): string[] => [
  'No menu do gravador, procure "Data e hora".', 'Ligue o acerto pela internet.', `Se não tiver, ${c.relogio.adiantado ? 'tire' : 'ponha'} ${c.relogio.diz.replace(/ (adiantado|atrasado)$/, '')} à mão.`,
];
export const DEPOIS_DE_ACERTAR = 'O Farol mede o relógio de novo a cada 6 horas.';

/** O alto da gaveta de uma câmera. */
export function topoDaCamera(c: CameraNaTela): { tom: 'critico' | 'aviso' | 'neutro' | 'ok'; titulo: string; texto: string } {
  const { tom, rotulo: titulo } = DA_CAMERA[c.situacao];
  const texto: Record<SituacaoDaCamera, string> = {
    parada: c.parada?.desde ? `Desde ${c.parada.desde}.` : 'O Farol não diz desde quando.',
    nao_grava: 'Ela tem imagem, e o gravador não tem nenhuma gravação dela.',
    relogio: `Está ${c.relogio.diz}, pela hora do computador da loja.`,
    placa: c.caixas?.length ? 'Sem o aviso na área, não peço o recorte do caixa.' : 'A área desta câmera ainda não tem o aviso.',
    nao_sei: 'O Farol ainda não disse se ela está com imagem.',
    ok: c.vista ? `Última imagem ${c.vista}.` : 'Está com imagem.',
  };
  return { tom, titulo, texto: texto[c.situacao] };
}
export const SEMPRE_NA_MESMA_HORA = 'Sempre perto da mesma hora. Vale ver o que liga nessa hora na mesma tomada.';
export const porQuantosDias = (dias: number | null): string => (dias === null ? 'A loja ainda não disse por quantos dias' : `${plural(dias, 'dia', 'dias')}, na loja`);
/** O que o gravador guarda desta câmera: o medido nele, quando alguém mediu. Sem medida, o que a loja respondeu. */
export function oQueOGravadorGuarda({ gravacao: g }: Pick<CameraNaTela, 'gravacao'>, dias: number | null): string {
  if (!g) return porQuantosDias(dias);
  if (g.guarda === null) return `Nenhuma gravação desta câmera. Medido ${g.em}. Confira no gravador se ela está gravando.`;
  return `${g.guarda.charAt(0).toUpperCase()}${g.guarda.slice(1)}. Medido ${g.em}.${g.menos && dias !== null ? ` Aqui a loja marcou ${plural(dias, 'dia', 'dias')}: acerte em "Mudar".` : ''}`;
}
export const A_PLACA: Record<CameraNaTela['placa'], string | null> = { posta: 'Está na área', falta: 'Falta pôr', nao_pede: null };

export interface RecadoDoFarol {
  tom: 'info' | 'aviso';
  titulo: string;
  texto: string;
  /** Ler outra vez pode dar certo. */
  deNovo: boolean;
}
/** O que o Farol tem a dizer antes das câmeras. Nulo: está tudo em dia. */
export function recadoDoFarol(d: CamerasDoFarol, presidente: boolean): RecadoDoFarol | null {
  if (d.farol === 'sem_ligacao')
    return { tom: 'info', titulo: 'O Farol não está ligado nesta loja', texto: presidente ? `Com ele, cada câmera diz aqui se está com imagem. ${COMO_LIGAR_O_FAROL}` : 'Com ele, cada câmera diz aqui se está com imagem. Quem liga é o presidente.', deNovo: false };
  if (d.farol === 'velho') return { tom: 'info', titulo: 'O Farol desta loja ainda não conta como estão as câmeras', texto: 'Quem atualiza é a DMS.', deNovo: false };
  if (d.farol === 'fora') return { tom: 'aviso', titulo: 'O Farol não respondeu agora', texto: d.deAntes ? `O que está aqui é de ${d.lidoEm}.` : 'Ainda não sei como as câmeras estão.', deNovo: true };
  if (d.programa && !d.programa.ligado)
    return { tom: 'aviso', titulo: 'O programa do Farol está desligado na loja', texto: `${d.programa.visto ? `O último sinal foi ${d.programa.visto}.` : 'Ele ainda não deu sinal.'} Ligue o computador dele para eu ver as câmeras de novo.`, deNovo: false };
  return null;
}
