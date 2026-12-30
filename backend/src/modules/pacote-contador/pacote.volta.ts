// AS GUIAS E OS CONTRACHEQUES QUE VOLTAM (PC-11, a fase P4): o que se espera de cada pessoa do escritório, o que ela pode mandar, quanto cabe num dia e o que cada lado lê.
// Funções puras: quem recebe o arquivo é `pacote-volta.service.ts`; quem confere é `pacote-guias.service.ts`.
//
//  • O arquivo é dado de fora, nunca ordem. Nada entra na agenda, em Contas a pagar nem na folha sem o presidente conferir.
//  • Quem cuida só do fiscal não manda contracheque, e a página dela não fala da folha.
//  • A página diz que chegou, e se a loja conferiu ou devolveu. Nunca que foi lançada ou paga: isso é da loja.
import { diaCurto } from '../../common/horario-da-data';
import { dataNoFuso, horaNoFuso } from '../../common/data';
import { deFora } from '../governo/governo.textos';
import { dataDaObrigacao } from '../agenda-obrigacoes/datas-das-obrigacoes';
import type { Cuida } from './pacote.partes';
import { diasEntre, somarDias } from './pacote.prazos';
import { diaEscrito, mesEscrito, milhar } from './pacote.textos';

export const TIPOS_DA_VOLTA = ['guia', 'contracheques'] as const;
export type TipoDaVolta = (typeof TIPOS_DA_VOLTA)[number];
export type SituacaoDaVolta = 'a_conferir' | 'conferida' | 'recusada';

// ─── O que cada pessoa manda ─────────────────────────────────────────────────────────────────────

/** O que esta pessoa pode mandar, na ordem da página. */
export const oQuePodeMandar = (cuida: Cuida): readonly TipoDaVolta[] => (cuida === 'fiscal' ? ['guia'] : TIPOS_DA_VOLTA);
export const podeMandar = (cuida: Cuida, tipo: TipoDaVolta): boolean => oQuePodeMandar(cuida).includes(tipo);

const VENCE_EM = (tipo: 'das' | 'fgts' | 'inss_ir', mes: string): string => diaCurto(dataDaObrigacao(tipo, mes)!.vence);
/** O que a loja espera desta pessoa no mês. As datas são as da agenda de impostos. */
export function oQueSeEspera(mes: string, cuida: Cuida): string {
  const nome = mesEscrito(mes);
  const L: string[] = [];
  if (cuida !== 'folha') L.push(`O DAS de ${nome}. Vence em ${VENCE_EM('das', mes)}.`);
  if (cuida !== 'fiscal') {
    const [fgts, inss] = [VENCE_EM('fgts', mes), VENCE_EM('inss_ir', mes)];
    L.push(`A guia do FGTS e a do INSS de ${nome}, que ${fgts === inss ? `vencem em ${fgts}` : `vencem em ${fgts} e ${inss}`}, e os contracheques.`);
  }
  return L.join(' ');
}

const semAcento = (t: string): string => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ');
const E_DA_FOLHA = /contra ?-?cheques?|holerites?|(?:recibo|demonstrativo) de (?:pagamento de )?salarios?|(?:recibo|demonstrativo) (?:de )?pagamento (?:de salario|mensal)|demonstrativo de pagamento/;
const E_GUIA = /documento de arrecadacao|\bdarf\b|\bdas\b|\bgfd\b|\bguia\b|fgts digital/;
/** Pelo título do PDF, sem IA: é um contracheque? O título de uma guia nunca é, mesmo que ela cite a folha. */
export function pareceContracheque(titulo: string): boolean {
  const t = semAcento(titulo).slice(0, 300);
  return !E_GUIA.test(t) && (E_DA_FOLHA.test(t) || /folha de pagamento/.test(t));
}

// ─── Quanto cabe ─────────────────────────────────────────────────────────────────────────────────

const MEGA = 1024 * 1024;
export const ARQUIVOS_POR_VEZ = 5;
export const MEGAS_POR_ARQUIVO = 10;
export const BYTES_POR_ARQUIVO = MEGAS_POR_ARQUIVO * MEGA;
/** Os cinco, com a folga do envelope do formulário. Mais que isto se recusa pelo tamanho anunciado, sem ler um byte. */
export const BYTES_POR_VEZ = ARQUIVOS_POR_VEZ * BYTES_POR_ARQUIVO + 64 * 1024;
/** O PDF que fica guardado: a foto que virou um pode crescer, e cifrado ele cresce mais um terço. Cabe na coluna. */
export const BYTES_DO_PDF = 15 * MEGA;
/** Quantas vezes por dia um link pode mandar, conte ou não alguma coisa. A vez se toma antes de ler o arquivo (V98). */
export const VEZES_POR_LINK_NO_DIA = 20;

export type Cabe = { arquivos: number; bytes: number };
/** O mês inteiro de um escritório são uns dez arquivos. A empresa tem o dela para que dois links não somem o dobro. */
export const NO_DIA: Readonly<Record<'link' | 'empresa', Cabe>> = { link: { arquivos: 20, bytes: 60 * MEGA }, empresa: { arquivos: 40, bytes: 120 * MEGA } };

/** Com o que já chegou hoje, mais este cabe? Nulo: cabe. A frase não diz de quem é o que já chegou. */
export function naoCabeHoje(ja: Readonly<Record<'link' | 'empresa', Cabe>>, bytes: number): string | null {
  const passou = (['link', 'empresa'] as const).some((k) => ja[k].arquivos + 1 > NO_DIA[k].arquivos || ja[k].bytes + bytes > NO_DIA[k].bytes);
  return passou ? 'Chegaram arquivos demais hoje. Mande o que falta amanhã, ou fale com a loja.' : null;
}

/** O nome do arquivo, como a pessoa o vê: sem caminho, sem endereço e sem o que não se enxerga. */
export const nomeDaVolta = (nome: unknown): string => deFora(String(nome ?? ''), 400).split(/[\\/]/).pop()!.trim().slice(0, 120) || 'arquivo';
/** O que se baixa é sempre um PDF: a foto vira um antes de ser guardada. */
export const nomeParaBaixar = (nome: string): string => (/\.pdf$/i.test(nome) ? nome : `${nome.replace(/\.(jpe?g|png)$/i, '')}.pdf`);

// ─── Por quanto tempo fica ───────────────────────────────────────────────────────────────────────

/** O arquivo que ninguém conferiu sai depois disto. O aviso vem antes. */
export const DIAS_GUARDADA = 30;
export const AVISA_ANTES = 5;
export const saiEm = (chegouEm: Date): string => somarDias(dataNoFuso(chegouEm), DIAS_GUARDADA);
export const pertoDeSair = (chegouEm: Date, hoje: string): boolean => diasEntre(hoje, saiEm(chegouEm)) <= AVISA_ANTES;

// ─── O que a página diz de cada um ───────────────────────────────────────────────────────────────

export type VoltaGuardada = { id: string; pessoaId: string; tipo: TipoDaVolta; nome: string; bytes: number; situacao: SituacaoDaVolta; em: Date; apagado: boolean };
export type VoltaNaPagina = { nome: string; em: string; situacao: 'chegou' | 'conferida' | 'devolvida'; frase: string };
export type DeVolta = {
  /** "O DAS de dezembro. Vence em 20/01." */
  espera: string;
  /** Com um só, a página não pergunta o que é. */
  tipos: { tipo: TipoDaVolta; nome: string }[];
  /** Embaixo da escolha, para quem manda os dois: a foto de um contracheque não tem título que diga o que ela é. */
  dica: string | null;
  porVez: number;
  megas: number;
  /** O que esta pessoa já mandou, do mais novo para o mais antigo. */
  jaChegou: VoltaNaPagina[];
};

export const NOME_DO_TIPO: Readonly<Record<TipoDaVolta, string>> = { guia: 'Guias de imposto', contracheques: 'Contracheques da equipe' };

/** O motivo da devolução não aparece aqui: a loja o diz à pessoa do jeito dela. */
export function voltaNaPagina(v: Pick<VoltaGuardada, 'tipo' | 'nome' | 'situacao' | 'em'>): VoltaNaPagina {
  const em = v.em.toISOString();
  if (v.situacao === 'recusada') return { nome: v.nome, em, situacao: 'devolvida', frase: 'A loja devolveu.' };
  if (v.situacao === 'conferida') return { nome: v.nome, em, situacao: 'conferida', frase: 'A loja já conferiu.' };
  return { nome: v.nome, em, situacao: 'chegou', frase: FRASES_DA_ENTREGA.chegou[v.tipo] };
}
export const deVolta = (mes: string, cuida: Cuida, voltas: readonly Pick<VoltaGuardada, 'tipo' | 'nome' | 'situacao' | 'em'>[]): DeVolta => ({
  espera: oQueSeEspera(mes, cuida), tipos: oQuePodeMandar(cuida).map((tipo) => ({ tipo, nome: NOME_DO_TIPO[tipo] })),
  dica: podeMandar(cuida, 'contracheques') ? `Contracheque vai em "${NOME_DO_TIPO.contracheques}": só a direção da empresa vê.` : null, porVez: ARQUIVOS_POR_VEZ, megas: MEGAS_POR_ARQUIVO,
  jaChegou: [...voltas].sort((a, b) => b.em.getTime() - a.em.getTime()).map(voltaNaPagina),
});

/** O que aconteceu com cada arquivo de um envio, na ordem em que foram escolhidos. */
export type Entregue = { nome: string; chegou: boolean; frase: string };
export const FRASES_DA_ENTREGA = {
  chegou: { guia: 'Chegou. A loja confere antes de lançar.', contracheques: 'Chegou. Só a direção da empresa vê.' },
  repetido: 'Este arquivo já tinha chegado. Não precisa mandar de novo.',
  devolvido: 'A loja já devolveu este mesmo arquivo. Mande o certo, ou pergunte a ela em "Falta uma coisa".',
  tipo: 'Não dá para abrir. Mande em PDF, JPG ou PNG.',
  foto: 'Não consegui abrir esta foto. Mande em PDF.',
  senha: 'O PDF tem senha. Mande sem senha.',
  grande: `Passa de ${MEGAS_POR_ARQUIVO} MB. Mande um menor.`,
  saude: 'Parece ser um exame ou atestado. Papel de saúde não fica no Regem, e o arquivo não foi guardado.',
  comprida: 'O PDF tem páginas demais para uma guia. Mande cada guia num arquivo.',
  daFolha: 'Parece ser um contracheque. Quem manda é a pessoa que cuida da folha, e o arquivo não foi guardado.',
} as const;
export const resumoDaEntrega = (L: readonly Entregue[]): string => {
  const n = L.filter((x) => x.chegou).length;
  if (!n) return L.length === 1 ? 'O arquivo não chegou.' : 'Nenhum arquivo chegou.';
  if (n === L.length) return n === 1 ? 'Chegou.' : `Chegaram os ${n} arquivos.`;
  return `${n === 1 ? 'Chegou 1' : `Chegaram ${n}`} de ${L.length}. Veja abaixo o que não chegou.`;
};

// ─── O que o presidente lê ───────────────────────────────────────────────────────────────────────

export type VoltaParaConferir = {
  id: string; versao: number; tipo: TipoDaVolta; nome: string; tamanho: string;
  /** Quem do escritório mandou, e de que mês é o link dela. */
  quem: string; mes: string;
  /** "Rita Moraes mandou em 30/12, às 14:10, pelo pacote de dezembro." */
  frase: string;
  situacao: SituacaoDaVolta;
  /** Só no que espera: "Sai daqui em sexta, 29/01, se ninguém conferir." */
  sai: { dia: string; texto: string; perto: boolean } | null;
  /** O motivo de quem devolveu. */
  motivo: string | null;
};
/** O que acontece com o arquivo que veio como guia e é da folha, antes de o presidente tocar. O prazo passa a ser o do link que o trouxe. */
export const guardarComoContracheque = (mes: string, valeAte: string | null, hoje: string): string =>
  valeAte ? `Vai para os contracheques de ${mesEscrito(mes)}, que só você vê, e fica até ${diaEscrito(valeAte, hoje)}, enquanto o link vale.`
    : 'Vai para os contracheques, que só você vê. O link que o trouxe já venceu, e ele se apaga hoje: baixe antes, se quiser ficar com ele.';
export const tamanhoEscrito = (bytes: number): string => (bytes >= MEGA ? `${(bytes / MEGA).toFixed(1).replace('.', ',')} MB` : `${milhar(Math.max(1, bytes / 1024))} KB`);

export function voltaParaConferir(v: VoltaGuardada & { versao: number; quem: string; mes: string; motivo: string | null }, valeAte: string | null, hoje: string): VoltaParaConferir {
  // O contracheque sai com o link que o trouxe; a guia, com os trinta dias.
  const dia = v.tipo === 'contracheques' ? (valeAte ?? hoje) : saiEm(v.em);
  const perto = v.tipo === 'guia' ? pertoDeSair(v.em, hoje) : diasEntre(hoje, dia) <= 2;
  return {
    id: v.id, versao: v.versao, tipo: v.tipo, nome: v.nome, tamanho: tamanhoEscrito(v.bytes), quem: v.quem, mes: v.mes, situacao: v.situacao, motivo: v.motivo,
    frase: `${v.quem} mandou em ${diaCurto(dataNoFuso(v.em))}, às ${horaNoFuso(v.em)}, pela página do pacote de ${mesEscrito(v.mes)}.`,
    sai: v.situacao === 'conferida' || v.apagado ? null
      : { dia, perto, texto: v.tipo === 'guia' ? `Sai daqui em ${diaEscrito(dia, hoje)}, se ninguém conferir.` : `Fica até ${diaEscrito(dia, hoje)}, enquanto o link vale.` },
  };
}
