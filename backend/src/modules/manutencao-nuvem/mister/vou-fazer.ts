import { somarDias } from '../../../common/data';
import { ehDia, minuscula, minutosDe } from '../../cozinha/cozinha-contas';
import { comPonto, diaDito, diaInteiro, plural } from '../../cozinha/cozinha-textos';
import { foiContado, palavras } from '../../dados-da-loja/ditado-na-conversa';
import type { AparelhoNovoDto, FeitoDto, ServicoMudadoDto } from '../../manutencao/dto/manutencao.dto';
import type { TelaDoAparelho, TelaDosAparelhos, TelaDoServico } from '../../manutencao/manutencao-tela';
import { btuDito, juntar, maiuscula, reais } from '../../manutencao/manutencao-textos';
import { NOME_DO_TIPO } from '../../manutencao/prazos-sugeridos';
import type { TelaDoConserto } from '../consertos/consertos.tela';
import type { CasoNovoDto, PassoDto, QuedaRespondidaDto } from '../dto/manutencao-nuvem.dto';
import type { TelaDoCaso } from '../luz/caso.tela';
import type { CasoComEstado } from '../luz/luz.leitura';
import type { TelaDaLuz, TelaDoCasoNovo } from '../luz/luz.tela';
import { formaErrada, type PassoNoCorpo, porQueNaoCabe, tituloDoPasso } from '../luz/passos.regras';
import { VISTORIA_DO_QUE_GUARDA_COMIDA, VISTORIA_DOS_OUTROS } from '../luz/prazos-da-distribuidora';
import { asHoras, QUEM_MANDA_E_UMA_PESSOA } from '../luz/textos-prontos';
import { type AsFalas, codigoDito, compraDita, contouMesmo, type Ditado, type FotoDita, garantiaDita, quemFezMesmo, temLetras, TEXTOS_DO_DITADO_DA_MANUTENCAO as T } from './ditado-da-manutencao';
import { type Erro, type Nomeado, ONDE_FICA } from './na-conversa';

// O QUE O MISTER VAI FAZER NA MANUTENÇÃO, ANTES DO TOQUE (M4). Funções puras: da tela que a pessoa abriria e do que ela ditou sai a mensagem com o que vai
// ser gravado, e o corpo exato que o serviço da tela recebe. O toque faz isso, e nada mais (V125). A avaliação do Mister usa as mesmas.
//
// Nada aqui contrata, paga, escolhe empresa ou fala com a distribuidora: ele anota o que a pessoa contou e abre o pedido de conserto da loja.

/** O corpo que o serviço da tela recebe, sem o id: ele nasce no toque, um por toque. */
export type Gravar =
  | { que: 'feito'; servicoId: string; corpo: Omit<FeitoDto, 'id'> }
  | { que: 'prazo'; servicoId: string; corpo: ServicoMudadoDto }
  | { que: 'conserto'; pedido: PedidoDeConserto; antes: { casoId: string; versao: number } | null }
  | { que: 'caso'; corpo: Omit<CasoNovoDto, 'id'>; parada: { versao: string; dia: string } | null }
  | { que: 'queda'; quedaId: string; corpo: QuedaRespondidaDto }
  | { que: 'passo'; casoId: string; corpo: Omit<PassoDto, 'id'> }
  | { que: 'fotos'; casoId: string; fotos: FotoDoCaso[] }
  | { que: 'aparelho'; corpo: Omit<AparelhoNovoDto, 'id' | 'etiquetaRef'>; etiqueta: AFoto | null };
/** Uma foto que a pessoa mandou na conversa. Aqui só andam o número dela no WhatsApp e o resumo do conteúdo: a foto se pega de novo no toque. */
export interface FotoDaConversa {
  numero: number;
  midiaId: string;
  sha256: string;
  /** Quando chegou. */
  em: number;
}
export type AFoto = Pick<FotoDaConversa, 'midiaId' | 'sha256'>;
export type FotoDoCaso = AFoto & { como: FotoDita['como']; dia: string };
export interface PedidoDeConserto {
  titulo: string;
  descricao: string;
  equipamentoRef: string;
  aparelhoId: string;
  prioridade: string;
}
export interface VouFazer {
  /** A loja da linha, e não a que estiver escolhida na hora do toque. */
  lojaId: string;
  /** O mesmo pedido, corrigido, troca o anterior. */
  alvo: string;
  titulo: string;
  linhas: string[];
  grava: Gravar;
  /** O que a pessoa lê depois do "Guardado". */
  depois: string[];
}

type Linha = string | null | undefined | false;
const frases = (l: readonly Linha[]): string[] => l.filter((x): x is string => !!x).map(comPonto);
const frase = (t: { titulo: string; texto: string }): string => `${comPonto(t.titulo)} ${t.texto}`.trim();
const mesmoNome = (a: string, b: string): boolean => palavras(a).join(' ') === palavras(b).join(' ');

/** O dia dito, ou o de hoje: a mensagem mostra qual. */
function oDia(d: Pick<Ditado, 'dia'>, hoje: string): { dia: string } | Erro {
  if (!d.dia) return { dia: hoje };
  if (!ehDia(d.dia)) return { erro: T.dia };
  return d.dia > hoje ? { erro: T.diaQueNaoChegou } : { dia: d.dia };
}

// ───────────────────────────────────────────── a agenda ───────────────────────────────────

const foraDaAgenda = (t: TelaDoServico): Erro => ({ erro: `${frase(t.topo)} Primeiro ela volta para a agenda, em ${ONDE_FICA}.` });

/** "Já foi feito". */
export function anotarFeito(s: Nomeado, t: TelaDoServico, d: Ditado, falas: AsFalas | null, pessoa: string | null): VouFazer | Erro {
  if (!t.naAgenda) return foraDaAgenda(t);
  const hoje = t.feito.max;
  const quando = oDia(d, hoje);
  if ('erro' in quando) return quando;
  const { dia } = quando;
  const proxima = t.feito.frases[dia];
  if (!proxima) return { erro: `Por aqui se anota o que foi feito nos últimos ${plural(Object.keys(t.feito.frases).length, 'dia', 'dias')}. O que é mais antigo a pessoa anota em ${ONDE_FICA}, abrindo a manutenção.` };
  const dito = diaDito(dia, hoje);
  if (t.antes.some((a) => a.titulo === 'Feito' && !a.desfeita && a.quando === maiuscula(dito))) return { erro: `Já está anotado que foi feito em ${dito}. Não proponha de novo.` };
  if (d.custou === 'invalido') return { erro: T.valor };
  if (d.custou !== null && !t.feito.custa) return { erro: T.valorDaEquipe };
  if (d.custou !== null && falas && !falas.disseOValor(d.custou)) return { erro: T.valorDeFora };
  const fez = quemFezMesmo(d.quemFez, { deSempre: t.feito.quem, pessoa }, falas);
  if ('erro' in fez) return fez;
  return {
    lojaId: t.loja.id,
    alvo: `feita:${t.id}`,
    titulo: 'Anotar a manutenção como feita',
    linhas: frases([`${s.dito}, em ${dito}`, fez.quem && `Quem fez: ${fez.quem}`, d.custou !== null && `Custou ${reais(d.custou)}`, proxima, t.feito.papel]),
    grava: { que: 'feito', servicoId: t.id, corpo: { versao: t.versao, dia, ...(fez.escolhido && fez.quem ? { quemFez: fez.quem } : {}), ...(d.custou === null ? {} : { valorCentavos: d.custou }) } },
    depois: frases([proxima, t.feito.papel]),
  };
}

/** O prazo que não está dando: só o que a conta das últimas vezes propõe (MT-4). */
export function mudarPrazo(s: Nomeado, t: TelaDoServico, x: { semValores: boolean }): VouFazer | Erro {
  if (!t.naAgenda) return foraDaAgenda(t);
  const novo = t.naoDa?.novo;
  const naTela = `Outro prazo a pessoa muda em ${ONDE_FICA}, abrindo a manutenção, em "Mudar".`;
  if (!t.naoDa) return { erro: `Nada mostra que o prazo desta manutenção esteja curto: não há mudança a propor. ${naTela}` };
  if (!novo) return { erro: `${t.naoDa.texto} Nesta loja, o Regem só avisa, sem propor outro prazo. ${naTela}` };
  const { hoje, fica, proxima, aMais } = novo.previa;
  return {
    lojaId: t.loja.id,
    alvo: `prazo:${t.id}`,
    titulo: 'Mudar o prazo da manutenção',
    linhas: frases([
      s.dito,
      t.naoDa.texto,
      `Hoje: ${minuscula(hoje)}`,
      `Fica: ${minuscula(fica)}`,
      `A próxima: ${minuscula(proxima)}`,
      aMais && !x.semValores && `A mais por ano: ${aMais.valor} (${minuscula(aMais.pelo)})`,
    ]),
    grava: { que: 'prazo', servicoId: t.id, corpo: { versao: t.versao, prazoN: novo.prazoN, prazoUnidade: novo.prazoUnidade, origem: 'loja' } },
    depois: frases([`A próxima: ${minuscula(proxima)}`]),
  };
}

// ───────────────────────────────────────────── o conserto ─────────────────────────────────

const PRIORIDADE_DITA: Record<string, string> = { baixa: 'baixa', normal: 'normal', alta: 'alta', critica: 'crítica' };
const TITULO_ATE = 160;

/** O pedido de conserto da loja, como o botão da ficha o abre. `caso`: o da queda de luz, se este aparelho tem um. */
export function abrirConserto(a: Nomeado, x: { ficha: TelaDoAparelho; consertos: TelaDoConserto; caso: TelaDoCaso | null }, d: Ditado, falas: AsFalas | null): VouFazer | Erro {
  const { ficha: f, consertos, caso } = x;
  if (!f.emUso) return { erro: `"${f.nome}" está fora de uso. Para pedir o conserto, ele volta primeiro, em ${ONDE_FICA} › Aparelhos.` };
  if (f.conserto.aberto) return { erro: `${comPonto(f.conserto.aberto)} Está em ${ONDE_FICA} › Pedidos: diga isso, e não abra outro.` };
  const semContar = contouMesmo(d, falas);
  if (semContar) return semContar;
  const { pedido } = caso?.conserto ?? f.conserto;
  const prioridade = d.prioridade ?? pedido.prioridade;
  const contou = minuscula(d.contou);
  const { aviso = null, anota = false } = caso?.conserto ?? {};
  return {
    lojaId: f.loja.id,
    alvo: `conserto:${f.id}`,
    titulo: 'Abrir o pedido de conserto',
    linhas: frases([`${a.dito}: ${contou}`, `Prioridade: ${PRIORIDADE_DITA[prioridade] ?? prioridade}`, consertos.garantia && frase(consertos.garantia), aviso && frase(aviso)]),
    grava: {
      que: 'conserto',
      pedido: { titulo: `${f.nome}: ${contou}`.slice(0, TITULO_ATE).trim(), descricao: pedido.descricao, equipamentoRef: f.nome, aparelhoId: f.id, prioridade },
      // Consertar antes da vistoria fica anotado no caso, no mesmo toque, como na tela.
      antes: caso && anota ? { casoId: caso.id, versao: caso.versao } : null,
    },
    depois: frases([aviso && aviso.texto]),
  };
}

// ───────────────────────────────────────────── a queda de luz ───────────────────────────────

/** Até quantos dias atrás a queda mais nova é a de que a pessoa fala, sem ela dizer o dia. */
const QUEDA_DE_AGORA_DIAS = 3;
/** "Umas 21h" e as 21:32 do servidor são a mesma queda. */
const PERTO_MIN = 90;

type HorasDaQueda = { caiuDia: string; caiuHora: string; voltouDia: string | null; voltouHora: string | null };
type QuedaDita = { texto: string; quando: { quedaId: string } | HorasDaQueda; caiuDia: string };

/** A queda de que a pessoa fala: a que o servidor da loja mostrou, ou a hora que ela informa. Nada se supõe. */
function aQueda(t: Pick<TelaDoCasoNovo, 'quedas' | 'hoje'>, d: Ditado): QuedaDita | Erro {
  if (d.hora === 'invalida' || d.voltouAs === 'invalida') return { erro: T.hora };
  const { hora, voltouAs } = d;
  const quando = oDia(d, t.hoje);
  if ('erro' in quando) return quando;
  const vista = ({ id, texto, ...horas }: TelaDoCasoNovo['quedas'][number]): QuedaDita => ({ texto: minuscula(texto), quando: id ? { quedaId: id } : horas, caiuDia: horas.caiuDia });
  const perto = (q: { caiuHora: string }): boolean => !hora || Math.abs(minutosDe(q.caiuHora) - minutosDe(hora)) <= PERTO_MIN;
  const candidatas = t.quedas.filter((q) => (d.dia ? q.caiuDia === d.dia : q.caiuDia >= somarDias(t.hoje, -QUEDA_DE_AGORA_DIAS)) && perto(q));
  if (d.dia && !hora && candidatas.length > 1) return { erro: T.horaDaQueda };
  if (candidatas.length) return vista(candidatas[0]);
  if (!d.dia || !hora) return { erro: T.qualQueda };
  // Voltou "à 1h": de madrugada, já é o dia seguinte.
  const voltouDia = voltouAs && (voltouAs >= hora ? d.dia : somarDias(d.dia, 1));
  if (voltouDia && voltouDia > t.hoje) return { erro: T.hora };
  const voltou = voltouDia && voltouAs ? { dia: voltouDia, hora: voltouAs } : null;
  return {
    texto: `${diaDito(d.dia, t.hoje)}, ${asHoras({ caiu: { dia: d.dia, hora }, voltou }, t.hoje)}`,
    quando: { caiuDia: d.dia, caiuHora: hora, voltouDia: voltou?.dia ?? null, voltouHora: voltou?.hora ?? null },
    caiuDia: d.dia,
  };
}

const PRAZO_DA_VISTORIA = {
  guarda: `Ele guarda comida: a distribuidora tem ${plural(VISTORIA_DO_QUE_GUARDA_COMIDA, 'dia útil', 'dias úteis')} para vir olhar, contado do pedido`,
  naoGuarda: `Ele não guarda comida nem remédio: a distribuidora tem ${plural(VISTORIA_DOS_OUTROS, 'dia', 'dias')} para vir olhar, contados do pedido`,
};

/** O aparelho que não ligou de novo: o caso, e a ficha dele como parado. */
export function abrirCaso(a: Nomeado, t: TelaDoCasoNovo, d: Ditado, falas: AsFalas | null): VouFazer | Erro {
  if (t.aberto) return { erro: `${t.aberto.texto} O que aconteceu depois se anota nele, com anotar_no_caso_da_luz.` };
  if (!t.aparelho.emUso) return { erro: `"${t.aparelho.nome}" está fora de uso. Para abrir o caso, ele volta primeiro, em ${ONDE_FICA} › Aparelhos.` };
  const semContar = contouMesmo(d, falas);
  if (semContar) return semContar;
  const queda = aQueda(t, d);
  if ('erro' in queda) return queda;
  const guardaComida = d.guardaComida ?? t.guardaComida;
  const { quando } = queda;
  const horas = 'quedaId' in quando ? quando : { caiuDia: quando.caiuDia, caiuHora: quando.caiuHora, ...(quando.voltouDia && quando.voltouHora ? { voltouDia: quando.voltouDia, voltouHora: quando.voltouHora } : {}) };
  return {
    lojaId: t.lojaId,
    alvo: `queda:${t.aparelho.id}`,
    titulo: 'Abrir o caso da queda de luz',
    linhas: frases([
      `${a.dito}: ${minuscula(d.contou)}`,
      `A luz caiu ${queda.texto}`,
      guardaComida ? PRAZO_DA_VISTORIA.guarda : PRAZO_DA_VISTORIA.naoGuarda,
      !t.aparelho.parado && `Na ficha, ele fica como parado desde ${diaDito(queda.caiuDia, t.hoje)}`,
    ]),
    grava: {
      que: 'caso',
      corpo: { aparelhoId: t.aparelho.id, ...horas, oQueHouve: d.contou, guardaComida, ...(t.instalacao ? { instalacao: t.instalacao } : {}) },
      parada: t.aparelho.parado ? null : { versao: t.aparelho.versao, dia: queda.caiuDia },
    },
    depois: [],
  };
}

const RESPOSTA_DITA = { nada_parou: 'Nenhum aparelho parou', nao_foi_luz: 'Não foi queda de luz' } as const;
/** A pergunta que está de pé: a mais nova da loja. */
export function responderQueda(t: Pick<TelaDaLuz, 'perguntas'>, resposta: keyof typeof RESPOSTA_DITA): VouFazer | Erro {
  const [p, ...outras] = t.perguntas;
  if (!p) return { erro: T.semPergunta };
  if (outras.some((o) => o.lojaId !== p.lojaId)) return { erro: T.loja };
  return {
    lojaId: p.lojaId,
    alvo: `queda:${p.id}`,
    titulo: 'Guardar a resposta sobre a queda de luz',
    linhas: frases([p.loja && `Loja: ${p.loja}`, p.texto, RESPOSTA_DITA[resposta]]),
    grava: { que: 'queda', quedaId: p.id, corpo: { versao: p.versao, resposta } },
    depois: [],
  };
}

/** O botão de um aviso já traz a resposta inteira; o dia é o que a mensagem disse, e não o do toque. */
export type ToqueNoAviso = { id: string } & ({ que: 'queda'; resposta: keyof typeof RESPOSTA_DITA } | { que: 'vistoria'; veio: 'com_papel' | 'sem_papel' | 'ninguem'; dia: string });

/** O pedido, o protocolo, a visita ou ninguém: o que aconteceu, no caso deste aparelho. */
export function anotarPasso(c: Nomeado, x: Pick<CasoComEstado, 'caso' | 'estado'> & { loja: Pick<CasoComEstado['loja'], 'id' | 'hoje'> }, d: Ditado, falas: AsFalas | null): VouFazer | Erro {
  const { hoje } = x.loja;
  if (!d.passo) return { erro: T.passo };
  const quando = oDia(d, hoje);
  if ('erro' in quando) return quando;
  if (d.hora === 'invalida') return { erro: T.hora };
  const numero = d.passo === 'pedido' || d.passo === 'protocolo' ? d.protocolo : '';
  if (d.passo === 'protocolo' && !numero) return { erro: T.protocolo };
  if (numero && falas && !codigoDito(numero, falas.textos)) return { erro: T.protocoloDeFora };
  if (d.passo === 'vieram' && d.deixaramPapel === null) return { erro: T.papel };
  const p: PassoNoCorpo = {
    tipo: d.passo === 'vieram' ? 'vistoria' : d.passo,
    dia: quando.dia,
    ...(d.passo === 'pedido' && d.hora ? { hora: d.hora } : {}),
    ...(numero ? { numero } : {}),
    ...(d.passo === 'vieram' ? { como: d.deixaramPapel ? 'com_papel' : 'sem_papel' } : {}),
  };
  const naoCabe = formaErrada(p) ?? porQueNaoCabe(p, x.estado, hoje);
  if (naoCabe) return { erro: naoCabe.texto };
  const como = p.como === undefined ? null : String(p.como);
  const quandoDito = `em ${diaDito(p.dia, hoje)}${p.hora ? `, às ${p.hora}` : ''}`;
  return {
    lojaId: x.loja.id,
    alvo: `passo:${x.caso.id}`,
    titulo: 'Anotar no caso da luz',
    linhas: frases([`${c.dito}: ${minuscula(tituloDoPasso({ tipo: p.tipo, como }))}${numero && d.passo === 'protocolo' ? ` ${numero}` : ''}, ${quandoDito}`, d.passo === 'pedido' && numero && `Protocolo ${numero}`]),
    grava: { que: 'passo', casoId: x.caso.id, corpo: { versao: x.caso.versao, ...p } as Omit<PassoDto, 'id'> },
    depois: [],
  };
}

// ───────────────────────────────────────────── as fotos ────────────────────────────────────

const FOTOS_DE_UMA_VEZ = 10;
const A_FOTO: Record<FotoDita['como'], string> = { etiqueta: 'a etiqueta', visor: 'o visor', comida: 'a comida', papel: 'o papel', outra: 'outra foto' };

/** Quais das que ela mandou: pelo número, ou as últimas, na ordem em que chegaram. */
export function asFotos(ditas: Ditado['fotos'], mandadas: readonly FotoDaConversa[]): { foto: FotoDaConversa; como: FotoDita['como'] }[] | Erro {
  if (ditas === 'invalidas' || !ditas.length) return { erro: T.fotos };
  if (!mandadas.length) return { erro: T.semFoto };
  if (ditas.length > FOTOS_DE_UMA_VEZ) return { erro: T.fotosDemais };
  const semNumero = ditas[0].numero === null;
  const achadas = ditas.flatMap(({ numero, como }, i) => {
    const foto = semNumero ? mandadas[mandadas.length - ditas.length + i] : mandadas.find((m) => m.numero === numero);
    return foto ? [{ foto, como }] : [];
  });
  return achadas.length === ditas.length ? achadas : { erro: `Nem todas essas fotos existem. As desta pessoa, nas últimas 24 horas: ${juntar(mandadas.map((m) => String(m.numero)))}.` };
}

/** As fotos do aparelho que queimou, no caso dele, cada uma com o dia e a hora em que chegou. */
export function guardarFotos(
  c: Nomeado,
  x: Pick<CasoComEstado, 'caso' | 'estado'> & { loja: Pick<CasoComEstado['loja'], 'id' | 'hoje' | 'relogio'> },
  d: Pick<Ditado, 'fotos'>,
  mandadas: readonly FotoDaConversa[],
): VouFazer | Erro {
  const achadas = asFotos(d.fotos, mandadas);
  if ('erro' in achadas) return achadas;
  const { hoje, relogio } = x.loja;
  const guarda = achadas.map(({ foto, como }) => ({ foto, como, dia: relogio.dia(foto.em) }));
  const naoCabe = guarda.map((g) => porQueNaoCabe({ tipo: 'foto', dia: g.dia, como: g.como }, x.estado, hoje)).find(Boolean);
  if (naoCabe) return { erro: naoCabe.texto };
  return {
    lojaId: x.loja.id,
    alvo: `fotos:${x.caso.id}`,
    titulo: 'Guardar no caso da luz',
    linhas: frases([`${c.dito}: ${plural(guarda.length, 'foto', 'fotos')}`, ...guarda.map((g) => `${maiuscula(A_FOTO[g.como])}: ${diaDito(g.dia, hoje)}, às ${relogio.hora(g.foto.em)}`)]),
    grava: { que: 'fotos', casoId: x.caso.id, fotos: guarda.map(({ foto, como, dia }) => ({ midiaId: foto.midiaId, sha256: foto.sha256, como, dia })) },
    depois: x.estado.conta.pedido ? [] : ['O pedido à distribuidora já está escrito, no caso.', QUEM_MANDA_E_UMA_PESSOA],
  };
}

/** Depois do toque: quantas ficaram no caso, e quais a pessoa manda de novo. */
export const fotosGuardadas = (quantas: number, faltaram: readonly FotoDita['como'][]): string =>
  frases([
    quantas === 1 ? 'Foto guardada, com a hora' : `${quantas} fotos guardadas, com a hora`,
    faltaram.length > 0 && `${faltaram.length === 1 ? 'Uma não ficou' : `${faltaram.length} não ficaram`}: ${juntar(faltaram.map((f) => A_FOTO[f]))}. Mande de novo`,
  ]).join(' ');

// ───────────────────────────────────────────── o cadastro do aparelho ─────────────────────────

/** O que a leitura da foto da etiqueta achou. */
export interface DaEtiqueta {
  foto: AFoto;
  marcaModelo: string | null;
  serie: string | null;
  btu: number | null;
}

/** A marca, o modelo e a série que a pessoa escreveu vencem os da foto; os que só a IA disse não entram. */
function daEtiqueta(dito: string, lido: string | null, disse: (t: string) => boolean): { valor: string | null } | Erro {
  if (!dito || (lido && mesmoNome(dito, lido))) return { valor: lido };
  return disse(dito) ? { valor: dito } : { erro: T.marcaDeFora };
}

export function cadastrarAparelho(t: Pick<TelaDosAparelhos, 'lojas' | 'aparelhos' | 'tipos' | 'entraNasMedidas'>, x: { loja: { id: string; nome: string }; hoje: string; etiqueta: DaEtiqueta | null }, d: Ditado, falas: AsFalas | null): VouFazer | Erro {
  const { loja, hoje, etiqueta: e } = x;
  const nome = d.qual;
  if (!temLetras(nome) || nome.length > 60) return { erro: T.nome };
  if (falas && !foiContado(nome, falas.textos)) return { erro: T.nomeDeFora };
  const igual = t.aparelhos.find((a) => a.lojaId === loja.id && mesmoNome(a.nome, nome));
  if (igual) return { erro: `Já existe "${igual.nome}" nesta loja. Se é outro aparelho, pergunte como a loja o chama; se é o mesmo, a ficha se completa em ${ONDE_FICA} › Aparelhos.` };
  if (!d.tipo) return { erro: T.tipo };
  const marca = daEtiqueta(d.marcaModelo, e?.marcaModelo ?? null, (m) => !falas || foiContado(m, falas.textos));
  if ('erro' in marca) return marca;
  const serie = daEtiqueta(d.serie, e?.serie ?? null, (s) => !falas || codigoDito(s, falas.textos));
  if ('erro' in serie) return serie;
  if (d.compradoEm) {
    if (!ehDia(d.compradoEm)) return { erro: T.dia };
    if (d.compradoEm > hoje) return { erro: T.diaQueNaoChegou };
    if (falas && !compraDita(d.compradoEm, falas.textos)) return { erro: T.compraDeFora };
  }
  if (d.garantiaMeses === 'invalida') return { erro: T.garantia };
  if (d.garantiaMeses !== null && falas && !garantiaDita(d.garantiaMeses, falas.textos)) return { erro: T.garantiaDeFora };
  const compra = d.compradoEm
    ? `Comprado em ${diaInteiro(d.compradoEm)}${d.garantiaMeses === null ? '. Faltam os meses de garantia, que estão na nota ou no manual' : `, com ${plural(d.garantiaMeses, 'mês', 'meses')} de garantia`}`
    : 'Sem a data da compra: a garantia fica "sem data" até alguém achar a nota';
  const btu = d.tipo === 'ar' ? (e?.btu ?? null) : null;
  const naCozinha = t.tipos.find((k) => k.id === d.tipo)?.naCozinha ? t.entraNasMedidas.find((m) => m.lojaId === loja.id)?.texto : null;
  return {
    lojaId: loja.id,
    alvo: `aparelho:${palavras(nome).join('-')}`,
    titulo: 'Cadastrar o aparelho',
    linhas: frases([
      t.lojas.length > 1 ? `${nome} (${loja.nome})` : nome,
      `Tipo: ${minuscula(NOME_DO_TIPO[d.tipo])}`,
      marca.valor
        ? `Marca e modelo: ${marca.valor}`
        : e
          ? 'Não deu para ler a marca e o modelo na foto. Ela fica na ficha, que se completa depois'
          : 'Sem a marca e o modelo: a foto da etiqueta completa a ficha depois',
      serie.valor && `Número de série: ${serie.valor}`,
      btu !== null && `Potência: ${btuDito(btu)}`,
      compra,
      naCozinha,
    ]),
    grava: {
      que: 'aparelho',
      corpo: {
        lojaId: loja.id,
        nome,
        tipo: d.tipo,
        ...(marca.valor ? { marcaModelo: marca.valor } : {}),
        ...(serie.valor ? { serie: serie.valor } : {}),
        ...(d.compradoEm ? { compradoEm: d.compradoEm } : {}),
        ...(d.garantiaMeses === null ? {} : { garantiaMeses: d.garantiaMeses }),
        ...(btu === null ? {} : { btu }),
      },
      etiqueta: e && e.foto,
    },
    depois: frases([compra]),
  };
}
