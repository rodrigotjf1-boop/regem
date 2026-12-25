import { somarDias } from '../../../common/data';
import { somarMeses } from '../../vencimento-regras/vencimento-regras';
import { dataNaTela } from '../vencimentos.regras';
import { consumoDaConta, type DataDoPapel } from './contas';
import { mesEmTexto, nomeDaProxima, type CampoLido, type Partes } from './ficha';
import { LEMBRETES_DO_ALUGUEL, consumoDoTipo, familiaDoTipo, type AjustesDoLeitor, type TipoDeConsumo } from './leitor.regras';
import { diaFalado } from './para-conferir';

// LEITOR DE DOCUMENTOS (LD1) — AO GUARDAR. O que acontece quando a pessoa toca em "Guardar", dito antes: cada frase é um efeito
// que o servidor faz (ou deixa de fazer) de verdade. O papel nunca paga, lança nem responde nada: o valor que ele traz sai como
// PROPOSTA (`contaAConferir`), e quem lança é a pessoa, na porta do Financeiro. Puro.

export interface PapelAGuardar {
  tipo: string;
  campos: readonly CampoLido[];
  datas: readonly DataDoPapel[];
  /** O dia de hoje na loja do papel. */
  hoje: string;
  /** O nome da loja. */
  loja: string;
  /** O nome do contrato que este aditivo completa. */
  aditivoDe?: string | null;
  ajustes: Pick<AjustesDoLeitor, 'avisoAluguelMeses'>;
}

/** A conta que o papel traz, para a pessoa conferir e lançar. */
export interface ContaAConferir {
  descricao: string;
  valor: number | null;
  vencimento: string;
  /** A parcela do seguro: atrasada, a loja pode ficar sem a cobertura. */
  naoPodeAtrasar: boolean;
}

/** A conta vencida há mais tempo que isto é histórico do consumo, não conta a lançar. */
const CONTA_ANTIGA_DIAS = 30;
const NOME_DO_CONSUMO: Record<TipoDeConsumo, string> = { luz: 'luz', agua: 'água', gas: 'gás' };

const partesDe = (campos: readonly CampoLido[], chave: string): Partes => campos.find((c) => c.chave === chave)?.partes ?? {};
const numero = (v: unknown): number | null => (typeof v === 'number' ? v : null);
const texto = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);

/** O número e quem emitiu, como ficam no papel guardado. O dono do imóvel que é uma pessoa não entra. */
export function numeroEOrgao(tipo: string, campos: readonly CampoLido[]): { numero: string | null; orgao: string | null } {
  const de = (chave: string, parte: string): string | null => texto(partesDe(campos, chave)[parte]);
  switch (familiaDoTipo(tipo)) {
    case 'auto_infracao':
      return { numero: de('num', 'numero'), orgao: de('orgao', 'nome') };
    case 'aluguel':
      return { numero: null, orgao: de('partes', 'quem') };
    case 'seguro':
      return { numero: de('seg', 'apolice'), orgao: de('seg', 'nome') };
    case 'conta':
      return { numero: null, orgao: de('dist', 'nome') };
    case 'servico':
      return { numero: null, orgao: de('emp', 'nome') };
    default:
      return { numero: null, orgao: null };
  }
}

const COM_ARTIGO = /^(?:loja|filial|unidade|matriz)\b/i;
/** "da Loja Centro", "de Bar do Zé": o nome da loja depois de "no histórico". */
export const daLoja = (nome: string): string => `${COM_ARTIGO.test(nome) ? 'da' : 'de'} ${nome}`;
/** "na Loja Centro", "em Bar do Zé". */
export const naLoja = (nome: string): string => `${COM_ARTIGO.test(nome) ? 'na' : 'em'} ${nome}`;

/** O valor que o papel traz para Contas a pagar: a última parcela do seguro ou a conta de luz, água e gás. */
export function contaAConferir(p: Pick<PapelAGuardar, 'tipo' | 'campos' | 'hoje'>): ContaAConferir | null {
  const familia = familiaDoTipo(p.tipo);
  if (familia === 'seguro') {
    const vencimento = texto(partesDe(p.campos, 'par').ultima);
    if (!vencimento || vencimento < p.hoje) return null;
    const quem = texto(partesDe(p.campos, 'seg').nome);
    return { descricao: `Seguro da loja${quem ? ` (${quem})` : ''}, última parcela`, valor: numero(partesDe(p.campos, 'par').valor), vencimento, naoPodeAtrasar: true };
  }
  const qual = consumoDoTipo(p.tipo);
  const vencimento = qual ? texto(partesDe(p.campos, 'venc').dia) : null;
  if (!qual || !vencimento || vencimento < somarDias(p.hoje, -CONTA_ANTIGA_DIAS)) return null;
  const mes = texto(partesDe(p.campos, 'mes').mes);
  return { descricao: `Conta de ${NOME_DO_CONSUMO[qual]}${mes ? `, ${mesEmTexto(mes).toLowerCase()}` : ''}`, valor: numero(partesDe(p.campos, 'valor').valor), vencimento, naoPodeAtrasar: false };
}

/** O aviso do último dia seguro, para o papel que só avisa nele. */
function avisoNoDiaSeguro(seguro: string | null | undefined, hoje: string): string[] {
  if (!seguro) return [];
  if (seguro > hoje) return [`O Mister avisa no último dia seguro: ${diaFalado(seguro, hoje)}.`];
  return [seguro === hoje ? 'Hoje é o último dia seguro: o aviso do Mister já sai.' : 'O último dia seguro já passou: o aviso do Mister já sai.'];
}

/** O próximo aviso do contrato do aluguel: um dos lembretes ou, passados todos, o do último dia seguro da janela. */
function avisoDoAluguel(p: PapelAGuardar): string[] {
  const data = (chave: string): DataDoPapel | undefined => p.datas.find((d) => d.chave === chave);
  const decide = p.datas.find((d) => d.decide);
  const fim = data('fim');
  if (fim && (data('fecha')?.dia ?? '') >= p.hoje) {
    for (const [meses, dura] of LEMBRETES_DO_ALUGUEL) {
      const desde = somarMeses(fim.dia, -meses);
      if (meses > p.ajustes.avisoAluguelMeses || somarDias(desde, dura) <= p.hoje) continue;
      if (desde > p.hoje) return [`O ${meses === p.ajustes.avisoAluguelMeses ? 'primeiro' : 'próximo'} aviso sai ${meses} meses antes do fim: ${diaFalado(desde, p.hoje)}.`];
      return [meses === 12 ? 'A janela da renovação está aberta: o aviso do Mister já sai.' : `Faltam ${meses} meses para o fim: o aviso do Mister já sai.`];
    }
  }
  return avisoNoDiaSeguro(decide?.diaSeguro, p.hoje);
}

const SEM_A_DATA = 'Falta a data que decide o prazo: sem ela, o papel fica em "Para conferir" e não avisa.';

const SO_A_CLAUSULA = 'O Regem não muda salário nem a Escala: só mostra a cláusula.';

/** O que acontece ao guardar este papel, na ordem em que a tela mostra. */
export function aoGuardar(p: PapelAGuardar): string[] {
  const decide = p.datas.find((d) => d.decide);
  const familia = familiaDoTipo(p.tipo);
  if (p.aditivoDe) {
    const junto = `Fica junto de "${p.aditivoDe}"`;
    const semDecidir = p.datas.some((d) => d.chave === 'parcela') ? `${junto}: muda só a data da última parcela.` : `${junto}. Sem uma data nova, as datas continuam as mesmas.`;
    return [
      decide ? `${junto}, e as datas que valem passam a ser estas.` : semDecidir,
      ...(decide && familia === 'aluguel' ? avisoDoAluguel(p) : []),
      familia === 'aluguel' ? 'O valor não muda a conta de todo mês. Só é comparado.' : familia === 'convencao' ? SO_A_CLAUSULA : 'Aqui nada é pago nem lançado.',
    ];
  }
  switch (familia) {
    case 'auto_infracao': {
      const seguro = decide?.diaSeguro;
      return [
        'Entra em Vencimentos. Só você e o C&O abrem.',
        ...(!decide ? [SEM_A_DATA] : seguro && seguro > p.hoje ? ['O Mister avisa antes do último dia seguro.'] : avisoNoDiaSeguro(seguro, p.hoje)),
        'Nada é pago nem respondido ao órgão.',
      ];
    }
    case 'aluguel':
      return [...(decide ? ['As três datas entram em Vencimentos.', ...avisoDoAluguel(p)] : [SEM_A_DATA]), 'O valor não muda a conta de todo mês. Só é comparado.'];
    case 'seguro': {
      const parcela = p.datas.find((d) => d.chave === 'parcela' && d.dia >= p.hoje);
      return [decide ? 'As datas entram em Vencimentos.' : SEM_A_DATA, ...(parcela ? [`A parcela de ${dataNaTela(parcela.dia)} não pode atrasar. Aqui nada é pago nem lançado.`] : [])];
    }
    case 'conta':
      return [
        ...(decide ? [] : [SEM_A_DATA]),
        'O valor fica para você conferir. Aqui nada é pago nem lançado.',
        consumoDaConta(p.tipo, p.campos) ? `O consumo entra no histórico ${daLoja(p.loja)}.` : 'Sem o mês, os dias medidos e o consumo, esta conta não entra no histórico.',
      ];
    case 'servico':
      return [decide ? `A ${nomeDaProxima(p.tipo).toLowerCase()} entra em Vencimentos.` : SEM_A_DATA, 'O papel fica guardado para mostrar ao fiscal.'];
    case 'convencao':
      return [decide ? 'As datas entram em Vencimentos.' : SEM_A_DATA, SO_A_CLAUSULA];
    default:
      return ['Entra em Vencimentos.', ...(decide ? avisoNoDiaSeguro(decide.diaSeguro, p.hoje) : ['Sem a data, ele fica guardado e não avisa.'])];
  }
}
