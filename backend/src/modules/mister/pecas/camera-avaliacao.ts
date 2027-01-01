import type { LidoPeloMister, ProntoPeloMister, SemPronto } from '../../../common/pelo-mister';
import {
  CASOS_ABERTOS_NA_CONVERSA, linhaDita, NAO_SE_DIZ_QUEM, oCaixaDito, oCaixaNaConversa, oQueFaltaParaLigar, osCasosDe, osCasosDitos, oVideoNaConversa, qualCaixa,
} from '../../camera-e-foto/caixa-na-conversa';
import type { CasoGravado } from '../../camera-e-foto/caixa.leitura';
import { casoNaLista, casoSemRecorte, type OCaixaNaTela } from '../../camera-e-foto/caixa.service';
import { ROTA_DAS_CAMERAS, ROTA_DAS_FOTOS, ROTA_DO_CAIXA, rotaDoCaso } from '../../camera-e-foto/camera.nomes';
import { aCameraNaTela, pedidoDaCamera, type CameraDoFarol } from '../../camera-e-foto/cameras-do-farol';
import type { AsCamerasNaTela } from '../../camera-e-foto/cameras-do-farol.service';
import { aCameraDita, asCamerasNaConversa } from '../../camera-e-foto/cameras-na-conversa';
import { asSemanas, brs, caiHa, maiuscula, oQueNaoBate, ORDEM_DAS_FOTOS, situacaoDaFoto, type Resposta, type TipoDaFoto } from '../../camera-e-foto/contas-das-fotos';
import { osTrinta, semExplicar, type Explicacao } from '../../camera-e-foto/contas-do-caixa';
import { aCertaDita, aOutraDita, asFotosNaConversa, PELA_FOTO_NAO_SE_DIZ } from '../../camera-e-foto/fotos-na-conversa';
import { naHoraDela, type FotoCerta, type FotoLida } from '../../camera-e-foto/fotos.leitura';
import { certaNaTela, oQuePede, type AsFotosNaTela } from '../../camera-e-foto/fotos.service';
import { lerPergunta } from '../../camera-e-foto/pergunta-da-conferencia';
import { noGravador, nomeDaCameraDoFarol, oRelogio } from '../../camera-e-foto/recorte-do-caixa';
import type { NivelDoMister } from '../mister-agente.regras';
import { TEXTOS_DAS_PECAS } from './pecas';

// A CÂMERA E A FOTO NA AVALIAÇÃO DO MISTER (OL4) — funções puras. Tudo na loja de teste é inventado; as frases, as contas e as recusas saem das MESMAS
// funções da conversa (ERR-639). Nada é lido do banco nem gravado.
//
// É sexta, às 20:15. No sábado, depois das 23:00, teve 6 cancelamentos no Caixa 2: quatro o próprio caixa explica, e faltam a das 23:27 e a das 23:46.
// O burger saiu três vezes sem o molho, a foto da vitrine é a mesma de quarta, e a do chão saiu escura. A conferência do caixa foi desligada depois.
// A câmera da cozinha está sem imagem desde quinta à noite, pela terceira vez na semana; a do salão o Farol não viu hoje. A do balcão vê o Caixa 2, e o
// relógio do gravador está 7 minutos adiantado. A loja contou que ele guarda 15 dias, e o Farol mediu 8.

const LOJA = { id: '00000000-0000-4000-8000-0000000000c1', nome: 'Loja Centro', fuso: 'America/Sao_Paulo' };
const AGORA = Date.parse('2026-11-13T23:15:00Z');
const SABADO = '2026-11-07';
const id = (n: number): string => `00000000-0000-4000-8000-${String(900 + n).padStart(12, '0')}`;
const loja = naHoraDela([LOJA as never], AGORA)[0];
/** A hora do relógio da loja, em instante. */
const as = (dia: string, hora: string): number => Date.parse(`${dia}T${hora}:00-03:00`);

// ─── O caixa ─────────────────────────────────────────────────────────────────

const linha = (n: number, hora: string, numero: number, centavos: number, explica: Explicacao | null): CasoGravado['linhas'][number] => ({
  id: id(n), oque: 'venda', em: new Date(as(SABADO, hora)).toISOString(), hora, numero, nome: null, centavos, explica, dita: null,
});
const CASO: CasoGravado = {
  id: id(1), tipo: 'cancela', lojaId: LOJA.id, sessaoId: id(2), caixa: 'Caixa 2', dia: SABADO, iguais: [1, 0, 2, 1, 1, 1], conversa: null, toques: {}, versao: 0,
  turnoFechadoEm: as('2026-11-08', '02:10'), fechadoEm: null,
  linhas: [
    linha(11, '23:04', 4811, 3290, { por: 'refeito', numero: 4812, minutos: 2 }), linha(12, '23:12', 4815, 5480, { por: 'outra', mesa: '7', numero: null }), linha(13, '23:27', 4821, 3890, null),
    linha(14, '23:33', 4823, 2990, { por: 'queixa', hora: '23:31' }), linha(15, '23:46', 4829, 6270, null), linha(16, '23:52', 4831, 1890, { por: 'refeito', numero: 4832, minutos: 1 }),
  ],
};
const oCaixa = (): OCaixaNaTela => ({
  hoje: loja.hoje, lojas: [{ id: LOJA.id, nome: LOJA.nome }], casos: [casoNaLista(CASO, loja, [CASO])], trinta: osTrinta([CASO], loja.hoje),
  ligar: {
    ligado: false, aPartirDe: 4, versao: 2, faltam: 2, impacto: { pronto: false, nome: null, em: null, url: null },
    ciencia: { pronta: false, titulo: 'Como o caixa é conferido', confirmaram: 5, de: 7, lojas: [{ nome: LOJA.nome, confirmaram: 5, de: 7 }] },
    guardaRecorteDias: 30, recorte: { avisoFala: false, avisoDizSozinha: false, chave: true, lojas: [{ id: LOJA.id, nome: LOJA.nome, placa: false, farol: false }] },
    sozinho: { ligado: false, falta: [], fora: [], porTurno: 3, porDia: 10 },
  },
});

// ─── As câmeras ──────────────────────────────────────────────────────────────

const camera = (n: number, nome: string, canal: number, o: Partial<CameraDoFarol>): CameraDoFarol => ({
  id: id(n), nome, canal, setor: null, caixas: [], confere: [], imagem: 'com', vistaEm: as('2026-11-13', '20:00'), semImagemDesde: null, paradaEm: null, quedas: [], relogioS: 20, relogioEm: as('2026-11-13', '18:00'), ...o,
});
const PAROU = as('2026-11-12', '21:00');
const CAMERAS: CameraDoFarol[] = [
  camera(60, 'Cozinha', 4, { imagem: 'sem', semImagemDesde: PAROU, paradaEm: PAROU, quedas: [PAROU, as('2026-11-10', '21:00'), as('2026-11-08', '22:00')] }), camera(61, 'Salão', 1, { imagem: 'nao_sei', vistaEm: null }),
  camera(62, 'Balcão', 2, { relogioS: 420, gravacao: { ms: 8 * 86_400_000, medidaEm: as('2026-11-13', '18:00') } }), camera(63, 'Entrada', 3, {}),
];
const DO_CAIXA = CAMERAS[2];
/** Por quantos dias a loja de teste contou que o gravador guarda. */
const GUARDA = 15;
const ondeEsta = (em: number) => ({
  gravador: noGravador(em, {
    relogio: loja.relogio, relogioS: DO_CAIXA.relogioS, camera: nomeDaCameraDoFarol(DO_CAIXA.nome, DO_CAIXA.canal), guardaDias: GUARDA, hoje: loja.hoje, medida: { gravacao: DO_CAIXA.gravacao ?? null, agora: AGORA },
  }), relogio: oRelogio(DO_CAIXA.relogioS),
});
const asCameras = (): AsCamerasNaTela => ({
  loja: { id: LOJA.id, nome: LOJA.nome }, farol: 'pronto', lidoEm: 'hoje, às 20:15', deAntes: false, programa: { ligado: true, visto: 'hoje, às 20:15' }, guardaDias: GUARDA,
  cameras: CAMERAS.map((c) => {
    const na = aCameraNaTela(c, { daLoja: { tem: true, cameras: [], placas: [] }, relogio: loja.relogio, hoje: loja.hoje, agora: AGORA, presidente: false });
    return { ...na, manutencao: na.parada ? { id: id(70), ...pedidoDaCamera(c, na), pedida: false } : null };
  }),
});

// ─── As fotos ────────────────────────────────────────────────────────────────

const certa = (n: number, tarefa: string, nome: string, tipo: TipoDaFoto, pontos: string[]): FotoCerta => ({
  id: id(n), lojaId: LOJA.id, tarefaId: id(n + 1), tarefa, nome, tipo, url: '', pontos, versao: 1, desde: as('2026-10-20', '10:00'), vale: true,
});
const BURGER = certa(20, 'Foto do primeiro burger do turno', 'Burger da Casa', 'prato', ['Molho à vista', 'Pão fechado', 'Batata do lado']);
const VITRINE = certa(22, 'Foto da vitrine de doces', 'Vitrine de doces', 'vitrine', ['Etiquetas viradas para a frente', 'Nenhum espaço vazio']);
const CHAO = certa(24, 'Foto do chão do salão', 'Chão do salão', 'salao', ['Chão seco', 'Cadeiras no lugar']);
const CERTAS = [BURGER, VITRINE, CHAO];
function foto(n: number, c: FotoCerta, dia: string, hora: string, respostas: Resposta[] | null, repetida: string | null = null): FotoLida {
  const lida = { pontos: c.pontos, respostas, repetida };
  return { ...lida, id: id(n), lojaId: LOJA.id, tarefaId: c.tarefaId, tarefa: c.tarefa, certaId: c.id, nome: c.nome, tipo: c.tipo, em: as(dia, hora), dia, situacao: situacaoDaFoto(lida), motivo: null, gente: false, url: '', pedida: false } as unknown as FotoLida;
}
const FOTOS: FotoLida[] = [
  foto(40, BURGER, '2026-11-13', '18:10', ['nao', 'sim', 'sim']), foto(41, BURGER, '2026-11-12', '18:05', ['nao', 'sim', 'sim']), foto(42, BURGER, '2026-11-10', '18:22', ['nao', 'sim', 'sim']),
  foto(43, BURGER, '2026-11-08', '18:15', ['sim', 'sim', 'sim']), foto(44, VITRINE, '2026-11-13', '15:40', null, '2026-11-11'), foto(45, VITRINE, '2026-11-11', '15:38', ['sim', 'sim']),
  foto(46, CHAO, '2026-11-12', '23:50', ['nao_da_para_ver', 'sim']), foto(47, BURGER, '2026-11-03', '18:12', ['sim', 'sim', 'sim']), foto(48, CHAO, '2026-11-04', '23:55', ['sim', 'sim']),
];
function asFotos(nivel: NivelDoMister): AsFotosNaTela {
  const semanas = asSemanas(FOTOS, loja.hoje);
  return {
    hoje: loja.hoje, podeGravar: true, lojas: [{ id: LOJA.id, nome: LOJA.nome, antesDoTurno: 'amanhã, às 16:45' }], leitura: null,
    fotos: [...FOTOS].sort((a, b) => ORDEM_DAS_FOTOS[a.situacao] - ORDEM_DAS_FOTOS[b.situacao] || b.em - a.em).map((f) => ({
      id: f.id, nome: f.nome, lojaId: LOJA.id, loja: LOJA.nome, tarefa: f.tarefa, dia: f.dia, quando: maiuscula(brs(f.dia, loja.hoje)), hora: loja.relogio.hora(f.em), situacao: f.situacao,
      oQueNaoBate: oQueNaoBate(f, loja.hoje), pontos: f.pontos.length,
    })),
    certas: CERTAS.map((c) => certaNaTela(c, loja)), pede: oQuePede(FOTOS, CERTAS, new Map(), [loja]), semanas: [{ lojaId: LOJA.id, loja: LOJA.nome, semanas, caiHa: caiHa(semanas) }], mes: null,
    ajustes: { compararFoto: true, pedirOutra: true, quandoAcabando: 'prato_vitrine', avisarGerente: 'terceira', versao: 0, podeMudar: nivel === 'presidente' },
  };
}

// ─── A consulta, e o que se propõe ───────────────────────────────────────────

type Quem = { nivel: NivelDoMister; verValores: boolean };

export function cameraNaAvaliacao(en: Record<string, unknown>, q: Quem): LidoPeloMister | SemPronto {
  const p = lerPergunta(en, { fotos: true, caixa: q.nivel === 'presidente', cameras: true });
  if ('erro' in p) return p;
  if (p.assunto === 'cameras') {
    const lido = asCamerasNaConversa([asCameras()], { qual: p.qual, podePedir: true, variasLojas: false });
    return 'erro' in lido ? (lido as unknown as SemPronto) : { dados: lido, rota: ROTA_DAS_CAMERAS };
  }
  if (p.assunto === 'comida') return PELA_FOTO_NAO_SE_DIZ;
  if (p.assunto === 'quem') return NAO_SE_DIZ_QUEM;
  if (p.assunto === 'fotos') {
    const lido = asFotosNaConversa(asFotos(q.nivel), p.qual);
    return 'erro' in lido ? (lido as unknown as SemPronto) : { dados: lido, rota: ROTA_DAS_FOTOS };
  }
  const a = oCaixa();
  if (p.assunto === 'ligar') return { dados: oQueFaltaParaLigar(a.ligar), rota: ROTA_DO_CAIXA };
  const quais = osCasosDe(a.casos, p);
  const abertos = (quais.length ? [casoSemRecorte(CASO, loja, [CASO])] : []).filter((c) => !p.hora || [...c.faltam, ...c.voce, ...c.doCaixa].some((l) => l.hora === p.hora));
  if (p.assunto === 'caixa') return { dados: oCaixaNaConversa(a, p.hora ? abertos : quais, abertos.slice(0, CASOS_ABERTOS_NA_CONVERSA), q.verValores), rota: ROTA_DO_CAIXA };
  if (abertos.length > 1) return qualCaixa(abertos, false);
  const doCaso = p.hora ? CASO.linhas.filter((l) => l.hora === p.hora) : semExplicar(CASO);
  const horas = abertos.length ? doCaso.map((l) => ({ dia: loja.relogio.dia(Date.parse(l.em)), hora: l.hora, oque: linhaDita(l, false).split(', ').slice(1).join(', '), onde: ondeEsta(Date.parse(l.em)) })) : p.dia && p.hora ? [{ dia: p.dia, hora: p.hora, oque: '' }] : [];
  return {
    dados: oVideoNaConversa({ horas, cameras: [{ nome: 'Câmera do balcão' }], guardaDias: GUARDA, hoje: loja.hoje, recorte: abertos.length ? { falta: [], semImagem: false } : null }),
    ...(abertos.length ? { rota: rotaDoCaso(CASO.id), rotulo: 'Ver o recorte' } : { rota: ROTA_DO_CAIXA }),
  };
}

export function propostaDaCameraNaAvaliacao(acao: string, en: Record<string, unknown>, q: Quem): ProntoPeloMister | SemPronto {
  if (acao === 'camera_manutencao') return aCameraDita([asCameras()], en.naConferencia, false);
  if (acao !== 'caixa_explicar') return acao === 'foto_outra_pedir' ? aOutraDita(asFotos(q.nivel), en.naConferencia) : aCertaDita(asFotos(q.nivel), en.naConferencia);
  if (q.nivel !== 'presidente') return { erro: TEXTOS_DAS_PECAS.naoExiste };
  const quais = osCasosDitos(oCaixa().casos, en.naConferencia, false);
  return 'erro' in quais ? quais : oCaixaDito(quais.map(() => casoSemRecorte(CASO, loja, [CASO])), en.naConferencia, q.verValores, false);
}
