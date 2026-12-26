import { somarDias } from '../../common/data';
import { nomeCurto } from '../etiqueta-validade/etiqueta-conteudo';
import {
  dura,
  type EstadoDoEquipamento,
  grau,
  type HoraDeMedir,
  limiteDaRegra,
  type LinhaDaMedida,
  type Medida,
  minuscula,
  type RelogioDaLoja,
  type SituacaoDoEquipamento,
  temDeFicar,
  type TipoDeEquipamento,
  type VezForaDaFaixa,
} from './cozinha-contas';
import { citarNorma, normaDeFora, normaDoEstado, normaQueVem, numeroDaRegra, numeroOuReferencia, type NumeroDaRegra } from './regras-da-cozinha';

// OS TEXTOS DAS MEDIDAS DA COZINHA, num lugar só: a tela, o KDS, o PDF e (na S5) o Mister dizem a mesma coisa. Todo número que
// aparece aqui sai da tabela da regra (`regras-da-cozinha.ts`), nunca escrito à mão.
//
// O QUE NENHUM TEXTO DAQUI DIZ (um teste varre): que a comida "é segura", que pode usar ou comer, que é para jogar fora, nem que a
// validade foi estendida. A regra é citada ("a regra de São Paulo manda descartar…"), e quem decide é a pessoa.

const NOMES_DOS_DIAS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
const numero = (n: number): string => String(n).replace('.', ',').replace('-', '−');
const maiuscula = (t: string): string => t.charAt(0).toUpperCase() + t.slice(1);
/** Fecha a frase com um ponto só: o nome curto ("Rafael S.") e o que a pessoa escreveu podem já trazer o deles. */
export const comPonto = (t: string): string => (/[.!?]$/.test(t) ? t : `${t}.`);
/** "19/01". */
export const diaCurto = (dia: string): string => `${dia.slice(8, 10)}/${dia.slice(5, 7)}`;
/** "19/01/2027". */
export const diaInteiro = (dia: string): string => `${diaCurto(dia)}/${dia.slice(0, 4)}`;
/** "terça, 19/01" (com o ano, quando não é o de hoje). */
export const diaDito = (dia: string, hoje: string): string =>
  `${NOMES_DOS_DIAS[new Date(`${dia}T12:00:00Z`).getUTCDay()]}, ${dia.slice(0, 4) === hoje.slice(0, 4) ? diaCurto(dia) : diaInteiro(dia)}`;

const NOMES_DOS_MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
/** "janeiro" (com o ano, quando não é o de hoje): "a planilha de janeiro". */
export const mesDito = (mes: string, hoje: string): string => {
  const nome = NOMES_DOS_MESES[Number(mes.slice(5, 7)) - 1];
  return mes.slice(0, 4) === hoje.slice(0, 4) ? nome : `${nome} de ${mes.slice(0, 4)}`;
};

/** "às 17:00", "amanhã, às 10:00", "ontem, às 17:00", "quarta, 20/01, às 10:00": a hora vista de agora. */
export function quandoDito(em: number, agora: number, relogio: RelogioDaLoja): string {
  const hoje = relogio.dia(agora);
  const dia = relogio.dia(em);
  const hora = `às ${relogio.hora(em)}`;
  if (dia === hoje) return hora;
  if (dia === somarDias(hoje, 1)) return `amanhã, ${hora}`;
  if (dia === somarDias(hoje, -1)) return `ontem, ${hora}`;
  return `${diaDito(dia, hoje)}, ${hora}`;
}

/** "Já há um pedido aberto desde 23/12": no lugar de oferecer outro pedido de conserto. */
export function textoDoPedidoAberto(desde: number, agora: number, relogio: RelogioDaLoja): string {
  const [dia, hoje] = [relogio.dia(desde), relogio.dia(agora)];
  const quando = dia === hoje ? `hoje, às ${relogio.hora(desde)}` : dia.slice(0, 4) === hoje.slice(0, 4) ? diaCurto(dia) : diaInteiro(dia);
  return `Já há um pedido aberto desde ${quando}`;
}

const ORDINAIS = ['', 'primeira', 'segunda', 'terceira', 'quarta', 'quinta', 'sexta', 'sétima', 'oitava', 'nona', 'décima'];
/** "terceira" (vez no mês); depois da décima, "11ª". */
export const vezDita = (n: number): string => ORDINAIS[n] ?? `${n}ª`;

export const NOME_DO_TIPO: Record<TipoDeEquipamento, string> = {
  frio: 'Geladeira ou câmara fria',
  gelo: 'Freezer',
  quente: 'Estufa ou balcão quente',
  balcao_frio: 'Balcão frio',
};

/** O nome de cada situação, no filtro da lista e na marca da linha. */
export const NOME_DA_SITUACAO: Record<SituacaoDoEquipamento, string> = {
  fora: 'Fora da faixa',
  faltou: 'Faltou medir',
  agora: 'Medir agora',
  ok: 'Na faixa',
  tarde: 'Mais tarde',
};

/** O número de exemplo do campo de anotar. */
export const EXEMPLO_DO_VISOR: Record<TipoDeEquipamento, string> = { frio: '3,8', gelo: '-18,5', quente: '64', balcao_frio: '7,5' };

/** O que olhar quando saiu da faixa. */
export const O_QUE_CONFERIR: Record<TipoDeEquipamento, readonly string[]> = {
  frio: ['A porta fecha até o fim?', 'A borracha está inteira?', 'Está cheia demais, com o ar preso?'],
  gelo: ['A porta fecha até o fim?', 'A borracha está inteira?', 'Está cheio demais, com o ar preso?'],
  quente: ['Está ligada e regulada?', 'A comida já entrou quente?', 'Ficou aberta ou cheia demais?'],
  balcao_frio: ['Está ligado e regulado?', 'A comida já entrou gelada?', 'Está cheio acima da borda?'],
};

/** A linha embaixo da situação: o que vem agora para este equipamento. */
export function textoDaSituacao(e: EstadoDoEquipamento, agora: number, relogio: RelogioDaLoja): string {
  const maisTarde = e.proxima ? `A próxima é ${quandoDito(e.proxima.em, agora, relogio)}` : 'Sem hora marcada';
  if (e.situacao === 'fora' && e.deNovoEm !== null)
    return `${e.deNovoEm > agora ? 'Medir' : 'Era para medir'} de novo ${quandoDito(e.deNovoEm, agora, relogio)}`;
  if (e.situacao === 'faltou' && e.hora) return `Era ${quandoDito(e.hora.em, agora, relogio)}`;
  if (e.situacao === 'agora' && e.hora) return `É a hora das ${e.hora.hora}. Conta até as ${relogio.hora(e.hora.em + 30 * 60_000)}`;
  return maisTarde;
}

/** "2 vezes por dia". */
export const vezesPorDia = (horas: readonly string[]): string => (!horas.length ? 'Sem hora marcada' : horas.length === 1 ? '1 vez por dia' : `${horas.length} vezes por dia`);

export interface TextoComFonte {
  texto: string;
  /** A norma, o item e a página de cada número dito, sem repetir. */
  fontes: string[];
}

const comFontes = (texto: string, numeros: readonly (NumeroDaRegra | null)[]): TextoComFonte => ({
  texto,
  fontes: [...new Set(numeros.filter((n): n is NumeroDaRegra => !!n).map(citarNorma))],
});

/** O que a regra do lugar pede deste tipo de equipamento, no dia; e o que muda quando a do estado começar. */
export function textoDaRegra(tipo: TipoDeEquipamento, uf: string | null, dia: string): TextoComFonte {
  const limite = limiteDaRegra(tipo, uf, dia);
  const doEstado = normaDoEstado(uf, dia) !== null;
  if (tipo === 'frio')
    return comFontes(
      doEstado
        ? `Comida pronta, ${minuscula(temDeFicar(tipo, limite))}. A geladeira segue o item mais exigente que estiver nela.`
        : `Refrigerado ${minuscula(temDeFicar(tipo, limite))}.`,
      [limite],
    );
  if (tipo === 'gelo') {
    const dias = numeroDaRegra('congelado_dias', uf, dia);
    const menos = numeroDaRegra('congelado_dias_menos_frio', uf, dia);
    const de = numeroDaRegra('congelado_menos_frio_de', uf, dia);
    return comFontes(
      dias && menos && de
        ? `Congelado a ${grau(limite.valor)} ou menos. Abaixo de ${grau(limite.valor)}, vale ${dias.valor} dias; entre ${numero(de.valor)} e ${grau(limite.valor)}, só ${menos.valor}. Se o fabricante der outro prazo, vale o dele.`
        : `Congelado a ${grau(limite.valor)} ou menos.`,
      [limite, dias],
    );
  }
  if (tipo === 'quente') {
    const horas = numeroOuReferencia('quente_horas', uf, dia);
    const abaixo = numeroDaRegra('quente_abaixo_horas', uf, dia);
    return comFontes(
      `Quente, ${limite.exclui ? '' : 'a '}${minuscula(temDeFicar(tipo, limite))}, por até ${horas.valor} horas.${abaixo ? ` Abaixo disso, até ${abaixo.valor} hora.` : ''}`,
      [limite, abaixo],
    );
  }
  const horas = numeroOuReferencia('balcao_frio_horas', uf, dia);
  const acima = numeroOuReferencia('balcao_frio_acima_max', uf, dia);
  const acimaHoras = numeroOuReferencia('balcao_frio_acima_horas', uf, dia);
  const frase = `Frio, ${minuscula(temDeFicar(tipo, limite))}, por até ${horas.valor} horas. Entre ${numero(limite.valor)} e ${grau(acima.valor)}, ${acimaHoras.valor} horas.`;
  return comFontes(limite.referencia ? `A regra nacional manda medir, mas não dá o número. Uso o de São Paulo. ${frase}` : frase, [limite]);
}

/** O que muda quando a regra do estado começar, para este tipo. Nulo quando não há regra marcada para começar. */
export function textoDaRegraQueVem(tipo: TipoDeEquipamento, uf: string | null, dia: string): string | null {
  const vem = normaQueVem(uf, dia);
  if (!vem) return null;
  const depois = limiteDaRegra(tipo, uf, vem.norma.desde);
  if (limiteDaRegra(tipo, uf, dia).valor === depois.valor) return null;
  return `A partir de ${diaInteiro(vem.norma.desde)}, a regra de São Paulo pede ${minuscula(temDeFicar(tipo, depois))}.`;
}

/** O que a regra diz da comida que ficou fora da faixa. Só o que está escrito nela: quem decide é a pessoa. */
export function textoDaComida(uf: string | null, dia: string): TextoComFonte {
  const manda = numeroDaRegra('descartar_fora', uf, dia);
  if (manda) return comFontes('A regra de São Paulo manda descartar o que ficou fora da faixa.', [manda]);
  const vem = normaQueVem(uf, dia);
  const depois = vem ? numeroDaRegra('descartar_fora', uf, vem.norma.desde) : null;
  if (vem && depois)
    return comFontes(`A regra nacional não diz o que fazer. A de São Paulo, que começa em ${diaInteiro(vem.norma.desde)}, manda descartar o que ficou fora da faixa.`, [depois]);
  return comFontes('A regra nacional não diz o que fazer.', []);
}
export const QUEM_DECIDE = 'Quem decide é quem responde pela cozinha. Eu anoto.';

/** O aviso da regra que vem: "A regra nova começa em 01/02/2027 (faltam 13 dias)." Nulo sem regra marcada para começar. */
export function textoDaNormaQueVem(uf: string | null, dia: string): { texto: string; desde: string; faltam: number; norma: string; endereco: string } | null {
  const vem = normaQueVem(uf, dia);
  if (!vem) return null;
  const vezes = numeroDaRegra('medir_vezes_por_dia', uf, vem.norma.desde)?.valor;
  const guardar = numeroDaRegra('guardar_dias', uf, vem.norma.desde)?.valor;
  const deFora = normaDeFora(uf, dia);
  const ateLa = `Até lá, o Regem confere pela regra nacional${deFora ? `: a de São Paulo que vale até ${diaInteiro(deFora.ate)} (${deFora.nome}) não está aqui` : ''}.`;
  return {
    texto: `A regra nova de São Paulo começa em ${diaInteiro(vem.norma.desde)} (${vem.faltam === 1 ? 'falta 1 dia' : `faltam ${vem.faltam} dias`}): medir pelo menos ${vezes} vezes por dia e guardar por ${guardar} dias. ${ateLa}`,
    desde: vem.norma.desde,
    faltam: vem.faltam,
    norma: vem.norma.nome,
    endereco: vem.norma.endereco,
  };
}

// ───────────────────────────────────────────── o que foi feito quando saiu da faixa ─────────────────────────────────────────────

/** O que a pessoa pode anotar sobre a comida que estava dentro (SA-6). */
export const DESTINOS_DA_COMIDA = { segue: 'Segue em uso', separei: 'Separei', descartei: 'Descartei' } as const;
export type DestinoDaComida = keyof typeof DESTINOS_DA_COMIDA;
export const ehDestino = (v: unknown): v is DestinoDaComida => typeof v === 'string' && Object.prototype.hasOwnProperty.call(DESTINOS_DA_COMIDA, v);

/** O que se escreveu sobre uma vez fora da faixa. */
export interface OQueFoiFeito {
  destino: DestinoDaComida | null;
  nota: string | null;
  quem: string | null;
  em: number;
}

/** O resumo de uma vez fora da faixa na planilha: "Separei. Estava cheia demais. Depois, 4,8 °C." */
export function textoDaVez(vez: VezForaDaFaixa, feito: readonly OQueFoiFeito[], agora: number, relogio: RelogioDaLoja, aberta: boolean): string {
  const ultima = vez.medidas[vez.medidas.length - 1];
  const partes: string[] = [];
  const destino = [...feito].reverse().find((f) => f.destino)?.destino;
  if (destino) partes.push(`Comida: ${DESTINOS_DA_COMIDA[destino].toLowerCase()}.`);
  for (const f of feito) if (f.nota) partes.push(comPonto(f.nota));
  if (vez.medidas.length > 1) partes.push(`${maiuscula(quandoDito(ultima.em, vez.medidas[0].em, relogio).replace(/^amanhã/, 'no dia seguinte'))}, ${grau(ultima.valor)}.`);
  if (vez.depois) partes.push(`Depois, ${grau(vez.depois.valor)}.`);
  else if (aberta) partes.push(vez.medidas.length > 1 ? 'Continua fora.' : 'Ainda falta medir de novo.');
  else partes.push('Ninguém mediu de novo.');
  return partes.join(' ');
}

/** Como a medida entrou, para a planilha e a gaveta. */
export const ORIGENS_DA_MEDIDA = { tela: 'Digitada', kds: 'No KDS', foto: 'Pela foto do visor', mister: 'Pelo Mister' } as const;
export type OrigemDaMedida = keyof typeof ORIGENS_DA_MEDIDA;

/** Quem leu o visor: na corrigida, quem mediu da primeira vez. Curto na tela ("Rafael S."), inteiro na planilha. */
export const quemMediu = (m: Medida): string | null => m.antes[0]?.quem ?? m.quem;
/** "Rafael S., às 10:35". */
export const medidaDita = (m: Medida, agora: number, relogio: RelogioDaLoja): string => `${nomeCurto(quemMediu(m)) || 'Alguém da equipe'}, ${quandoDito(m.em, agora, relogio)}`;
export const NINGUEM_MEDIU = 'Ninguém mediu ainda';

/** O que se diz de uma medida além do número: corrigida (por quem e o motivo), hora do aparelho. */
export function notaDaMedida(m: LinhaDaMedida & { antes: readonly LinhaDaMedida[] }): string | null {
  const partes: string[] = [];
  if (m.antes.length)
    partes.push(`Corrigida${m.quem ? ` por ${nomeCurto(m.quem)}` : ''}: antes, ${grau(m.antes[0].valor)}.${m.motivo ? ` Motivo: ${comPonto(m.motivo)}` : ''}`);
  if (m.horaDoAparelho) partes.push('Hora do aparelho, que estava sem rede.');
  return partes.length ? partes.join(' ') : null;
}

/** O balcão: "Do começo ao fim do serviço, a cada 2 horas." */
export const textoDoServico = (intervaloMin: number): string => `Do começo ao fim do serviço, a cada ${intervaloMin === 60 ? 'hora' : dura(intervaloMin).replace(/h$/, ' horas')}.`;

// ───────────────────────────────────────────── a planilha, o óleo e a amostra ────────────────────────────

/** Por quanto tempo a planilha fica guardada, e o que a regra pede. */
export function textoDeGuardar(dias: number, uf: string | null, dia: string): { tempo: string; regra: string } {
  const tempo = dias % 365 === 0 ? (dias === 365 ? '1 ano' : `${dias / 365} anos`) : `${dias} dias`;
  const pede = numeroDaRegra('guardar_dias', uf, dia);
  const doEstado = normaDoEstado(uf, dia) !== null;
  const vem = normaQueVem(uf, dia);
  const depois = vem ? numeroDaRegra('guardar_dias', uf, vem.norma.desde) : null;
  const agora = pede ? (doEstado ? `A regra de São Paulo pede ${pede.valor} dias.` : `A regra nacional pede ${pede.valor} dias.`) : '';
  return { tempo, regra: `${agora}${vem && depois ? ` A de São Paulo, a partir de ${diaInteiro(vem.norma.desde)}, pede ${depois.valor}.` : ''}`.trim() };
}

export const O_EM_BRANCO_FICA = 'O que ficou em branco continua em branco, também no PDF.';

/** Os sinais de que o óleo passou do ponto, como a regra os descreve. */
export const SINAIS_DO_OLEO = 'Mudou a cor, o cheiro ou o gosto? Faz espuma ou fumaça?';
export const TIPOS_DO_OLEO = { trocou: 'Troquei', filtrou: 'Filtrei', nada: 'Não mudou nada' } as const;
export type TipoDoOleo = keyof typeof TIPOS_DO_OLEO;
export const ehTipoDoOleo = (v: unknown): v is TipoDoOleo => typeof v === 'string' && Object.prototype.hasOwnProperty.call(TIPOS_DO_OLEO, v);

/** A amostra que a regra do estado pede de quem serve por quilo (ou vai pedir, quando a norma já tem data). Nula = a dali não fala dela. */
export function amostraDaRegra(uf: string | null, dia: string): (TextoComFonte & { gramas: number; horas: number }) | null {
  const emVigor = numeroDaRegra('amostra_gramas', uf, dia) ? dia : (normaQueVem(uf, dia)?.norma.desde ?? null);
  if (!emVigor) return null;
  const gramas = numeroDaRegra('amostra_gramas', uf, emVigor);
  const horas = numeroDaRegra('amostra_horas', uf, emVigor);
  const min = numeroDaRegra('amostra_min', uf, emVigor);
  const max = numeroDaRegra('amostra_max', uf, emVigor);
  if (!gramas || !horas || !min || !max) return null;
  const texto = `Pelo menos ${gramas.valor} gramas da amostra de cada prato, colhidas no último terço do serviço, guardadas por ${horas.valor} horas entre ${numero(min.valor)} e ${grau(max.valor)}. A amostra líquida fica na geladeira, até ${grau(max.valor)}.`;
  return { gramas: gramas.valor, horas: horas.valor, ...comFontes(`${emVigor > dia ? `A partir de ${diaInteiro(emVigor)}, a regra de São Paulo pede: ` : ''}${emVigor > dia ? minuscula(texto) : texto}`, [gramas, horas]) };
}

/** "1 prato", "8 pratos". */
export const plural = (n: number, um: string, muitos: string): string => `${n} ${n === 1 ? um : muitos}`;

const SEM_O_NUMERO = {
  sem_numero: 'Não achei o número nesta foto. Escreva o que o visor marca.',
  sem_leitura: 'A foto ficou guardada. Escreva o que o visor marca.',
  demorou: 'A leitura demorou. A foto ficou guardada: escreva o que o visor marca.',
} as const;
/** O que a leitura da foto do visor propôs, ou por que não propôs nada. */
export interface LeituraDoVisor {
  lido: number | null;
  motivo: 'lida' | keyof typeof SEM_O_NUMERO;
}
export const ehMotivoDoVisor = (v: unknown): v is LeituraDoVisor['motivo'] => v === 'lida' || (typeof v === 'string' && Object.prototype.hasOwnProperty.call(SEM_O_NUMERO, v));
export const textoDoVisor = ({ lido, motivo }: LeituraDoVisor): string => (lido !== null ? `Li ${grau(lido)}. É isso?` : SEM_O_NUMERO[motivo === 'lida' ? 'sem_leitura' : motivo]);

// ───────────────────────────────────────────── os avisos no KDS ───────────────────────────────────────────

/** "até as 11:20", "até ontem, às 23:10". */
export const ateQuando = (ms: number, agora: number, relogio: RelogioDaLoja): string => `até ${quandoDito(ms, agora, relogio).replace(/^às /, 'as ')}`;

/** O pedido da medida: a hora marcada chegou. */
export const tituloDoPedido = (nome: string): string => `Medir: ${nome}`;
export const detalheDoPedido = (hora: string, temDeFicar: string): string => `Medida das ${hora}. Tem de ficar: ${minuscula(temDeFicar)}.`;

/** Saiu da faixa, e já é hora de medir outra vez. */
export const tituloDeNovo = (nome: string): string => `Medir de novo: ${nome}`;
export const detalheDeNovo = (m: Pick<Medida, 'valor' | 'em'>, temDeFicar: string, agora: number, relogio: RelogioDaLoja): string =>
  `${maiuscula(quandoDito(m.em, agora, relogio))}, estava em ${grau(m.valor)}. Tem de ficar: ${minuscula(temDeFicar)}.`;

/** Alguém mediu, e está fora da faixa: as outras telas também ficam sabendo. */
export const tituloDeFora = (nome: string): string => `Fora da faixa: ${nome}`;
export const detalheDeFora = (m: Pick<Medida, 'valor' | 'em'>, temDeFicar: string, agora: number, relogio: RelogioDaLoja): string =>
  `${grau(m.valor)}, ${quandoDito(m.em, agora, relogio)}. Tem de ficar: ${minuscula(temDeFicar)}.`;

/** A comida que está esfriando: medir antes de o tempo acabar; e a que passou dele. */
export const detalheDoQueEsfria = (alvo: number, ate: number, agora: number, relogio: RelogioDaLoja): string => `Tem de chegar a ${grau(alvo)} ${ateQuando(ate, agora, relogio)}.`;
export const tituloDoQuePassou = (nome: string): string => `Passou do tempo de esfriar: ${nome}`;
export const detalheDoQuePassou = (alvo: number, ate: number, agora: number, relogio: RelogioDaLoja): string =>
  `Não chegou a ${grau(alvo)} ${ateQuando(ate, agora, relogio)}. Falta dizer o que foi feito com a comida.`;
