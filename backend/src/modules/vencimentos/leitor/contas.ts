import { somarDias } from '../../../common/data';
import { diaDaSemana, feriadosNacionais } from '../../perfil-cliente/calendario-regra';
import { diasEntre, somarMeses } from '../../vencimento-regras/vencimento-regras';
import { dataNaTela, diaSeguro, tipoDePapel } from '../vencimentos.regras';
import { nomeDaProxima, prazoEmTexto, type CampoLido, type Partes } from './ficha';
import { consumoDoTipo, familiaDoTipo, type TipoDeConsumo } from './leitor.regras';

// LEITOR DE DOCUMENTOS (LD1) — AS CONTAS. A IA copia o que está escrito; toda data que não está escrita sai daqui, com a conta
// ao lado ("15 dias corridos depois de 21/12/2026"), sempre no dia da loja que o chamador informa. Puro.
//
// Um papel tem várias datas, e só uma DECIDE: é a dela que vira o vencimento do papel e o último dia seguro. As que só informam
// (o fim do desconto, pedir cotação) aparecem na lista de datas, mas não deixam o papel "Vencido".
//
// O prazo escrito no papel vale, com dias corridos quando ele não diz "úteis" (LD-4): corridos acabam antes, e o advogado
// confirma. O que cai em fim de semana ou feriado não é empurrado para a frente, pela mesma razão.

export interface DataDoPapel {
  chave: string;
  nome: string;
  dia: string;
  /** De onde a data saiu, como a tela escreve. */
  conta: string;
  /** Quantos dias antes é o último dia seguro. `null` = a data só informa. */
  folgaDias: number | null;
  diaSeguro: string | null;
  /** É a data do papel: a do vencimento e do último dia seguro. */
  decide: boolean;
}

/** A janela da ação que renova o aluguel (Lei 8.245/1991, art. 51 § 5º): de 12 a 6 meses antes do fim do contrato. */
export const JANELA_DA_RENOVACAO = { abre: 12, fecha: 6 } as const;
/** O último dia seguro da janela: 30 dias antes de ela fechar (o advogado precisa de tempo para entrar com a ação). */
export const FOLGA_DA_JANELA = 30;
export const COTACAO_DO_SEGURO_DIAS = 60;
/** A seguradora que não vai renovar avisa até 30 dias antes do fim (Lei 15.040/2024). */
export const AVISO_DA_SEGURADORA_DIAS = 30;
const PROCURAR_VALORES_DIAS = 30;
const PROCURAR_CONVENCAO_DIAS = 60;

/**
 * `n` dias úteis depois de um dia, para repartição pública: sem sábado, domingo e feriado (nacional ou marcado pela loja),
 * a contar do dia seguinte. Ponto facultativo conta como dia útil: a data sai antes, nunca depois.
 */
export function somarDiasUteis(desde: string, n: number, feriadosDaLoja: readonly string[] = []): string {
  const fora = new Set(feriadosDaLoja);
  const ano = Number(desde.slice(0, 4));
  for (let a = ano; a <= ano + 2; a++) for (const f of feriadosNacionais(a)) fora.add(f.dia);
  let dia = desde;
  for (let falta = n; falta > 0; ) {
    dia = somarDias(dia, 1);
    const semana = diaDaSemana(dia);
    if (semana !== 0 && semana !== 6 && !fora.has(dia)) falta--;
  }
  return dia;
}

/** O fim de um prazo contado de um dia, na unidade escrita. */
function depoisDe(desde: string, quantos: number, unidade: unknown, feriados: readonly string[]): { dia: string; conta: string } {
  if (unidade === 'dias_uteis') return { dia: somarDiasUteis(desde, quantos, feriados), conta: `${prazoEmTexto(quantos, 'dias_uteis')} depois de ${dataNaTela(desde)}` };
  return { dia: somarDias(desde, quantos), conta: `${prazoEmTexto(quantos, 'dias_corridos')} depois de ${dataNaTela(desde)}` };
}

export interface PapelParaContar {
  tipo: string;
  campos: readonly Pick<CampoLido, 'chave' | 'partes' | 'pagina' | 'clausula' | 'origem'>[];
  /** O dia de hoje na loja do papel. */
  hoje: string;
  /** A folga que a pessoa escolheu para a data que decide. */
  folgaDita?: number | null;
  /** A folga sugerida para o tipo (a da cidade, quando há); sem ela, a da tabela da DMS. */
  folgaSugerida?: number | null;
  /** Os feriados que a loja marcou, para o prazo em dias úteis. */
  feriadosDaLoja?: readonly string[];
}

/** Todas as datas que saem do papel, da mais perto para a mais longe. Sem os campos de que dependem, não há data. */
export function datasDoPapel(p: PapelParaContar): DataDoPapel[] {
  const campo = (chave: string) => p.campos.find((c) => c.chave === chave);
  const partes = (chave: string): Partes => campo(chave)?.partes ?? {};
  const dia = (chave: string, parte: string): string | null => (typeof partes(chave)[parte] === 'string' ? (partes(chave)[parte] as string) : null);
  const quanto = (chave: string, parte: string): number | null => (typeof partes(chave)[parte] === 'number' ? (partes(chave)[parte] as number) : null);
  /** "Escrito na página 2", "Escrito na cláusula 1ª", "Preenchido à mão". */
  const escrito = (chave: string): string => {
    const c = campo(chave);
    if (c?.origem === 'pessoa') return 'Preenchido à mão';
    if (familiaDoTipo(p.tipo) === 'convencao' && c?.clausula) return `Escrito na cláusula ${c.clausula}`;
    return c?.pagina ? `Escrito na página ${c.pagina}` : 'Escrito no papel';
  };
  const folgaDoTipo = p.folgaSugerida ?? tipoDePapel(p.tipo)?.folga ?? 30;
  const datas: DataDoPapel[] = [];
  const por = (chave: string, nome: string, quando: string, conta: string, folga: number | null, decide = false): void => {
    const folgaDias = decide ? (p.folgaDita ?? folga) : folga;
    datas.push({ chave, nome, dia: quando, conta, folgaDias, diaSeguro: folgaDias === null ? null : diaSeguro(quando, folgaDias), decide });
  };
  const feriados = p.feriadosDaLoja ?? [];

  switch (familiaDoTipo(p.tipo)) {
    case 'auto_infracao': {
      const ciencia = dia('ciencia', 'dia');
      const ate = dia('prazo', 'ate');
      const quantos = quanto('prazo', 'quantos');
      if (ate) por('defesa', 'Último dia da defesa', ate, escrito('prazo'), folgaDoTipo, true);
      else if (ciencia && quantos) {
        const d = depoisDe(ciencia, quantos, partes('prazo').unidade, feriados);
        por('defesa', 'Último dia da defesa', d.dia, d.conta, folgaDoTipo, true);
      }
      const fimDoDesconto = dia('desc', 'ate');
      const emQuantos = quanto('desc', 'quantos');
      const d = fimDoDesconto ? { dia: fimDoDesconto, conta: escrito('desc') } : ciencia && emQuantos ? depoisDe(ciencia, emQuantos, partes('desc').unidade, feriados) : null;
      if (d) por('desconto', 'Fim do desconto', d.dia, partes('desc').desiste === true ? 'Pagar com ele é desistir da defesa' : d.conta, null);
      break;
    }

    case 'aluguel': {
      const inicio = dia('prazo', 'inicio');
      const meses = quanto('prazo', 'meses');
      const escritoFim = dia('prazo', 'fim');
      const fim = escritoFim ?? (inicio && meses ? somarDias(somarMeses(inicio, meses), -1) : null);
      if (!fim) break;
      const abre = somarMeses(fim, -JANELA_DA_RENOVACAO.abre);
      const fecha = somarMeses(fim, -JANELA_DA_RENOVACAO.fecha);
      const aberta = fecha >= p.hoje;
      por('abre', 'A janela da renovação abre', abre, '12 meses antes do fim', null);
      por('fecha', 'A janela da renovação fecha', fecha, '6 meses antes do fim. Depois, o direito acaba', aberta ? FOLGA_DA_JANELA : null, aberta);
      por('fim', 'Fim do contrato', fim, escritoFim ? escrito('prazo') : `${prazoEmTexto(meses, 'meses')} a partir de ${dataNaTela(inicio!)}`, folgaDoTipo, !aberta);
      break;
    }

    case 'seguro': {
      const ultima = dia('par', 'ultima');
      if (ultima) por('parcela', 'Última parcela', ultima, 'Não pode atrasar', null);
      const fim = dia('vig', 'fim');
      if (!fim) break;
      por('cotacao', 'Pedir cotação', somarDias(fim, -COTACAO_DO_SEGURO_DIAS), `${COTACAO_DO_SEGURO_DIAS} dias antes do fim`, null);
      por('aviso', 'A seguradora avisa até aqui se não vai renovar', somarDias(fim, -AVISO_DA_SEGURADORA_DIAS), `${AVISO_DA_SEGURADORA_DIAS} dias antes do fim`, null);
      por('fim', 'Fim do seguro', fim, escrito('vig'), folgaDoTipo, true);
      break;
    }

    case 'conta': {
      const venc = dia('venc', 'dia');
      if (venc) por('vencimento', 'Vencimento', venc, campo('venc')?.origem === 'pessoa' ? 'Preenchido à mão' : 'Escrito na conta', folgaDoTipo, true);
      break;
    }

    case 'servico': {
      const proxima = dia('prox', 'dia');
      const feito = dia('dia', 'dia');
      const quantos = quanto('gar', 'quantos');
      const unidade = partes('gar').unidade;
      if (proxima) por('proxima', nomeDaProxima(p.tipo), proxima, escrito('prox'), folgaDoTipo, true);
      else if (feito && quantos) {
        const quando = unidade === 'dias' ? somarDias(feito, quantos) : somarMeses(feito, unidade === 'anos' ? quantos * 12 : quantos);
        por('proxima', nomeDaProxima(p.tipo), quando, `${prazoEmTexto(quantos, unidade)} depois do serviço`, folgaDoTipo, true);
      }
      break;
    }

    case 'convencao': {
      const fim = dia('vig', 'fim');
      if (!fim) break;
      const base = proximaDataBase(quanto('vig', 'dataBaseDia'), quanto('vig', 'dataBaseMes'), dia('vig', 'inicio'), fim, p.hoje);
      if (base) {
        por('procurar_valores', 'Procurar os valores novos', somarDias(base, -PROCURAR_VALORES_DIAS), `${PROCURAR_VALORES_DIAS} dias antes da data-base`, null);
        por('data_base', 'Data-base', base, 'É quando o piso costuma mudar', null);
      }
      por('procurar_nova', 'Procurar a convenção nova', somarDias(fim, -PROCURAR_CONVENCAO_DIAS), `${PROCURAR_CONVENCAO_DIAS} dias antes do fim`, null);
      por('fim', 'Fim da vigência', fim, escrito('vig'), folgaDoTipo, true);
      break;
    }
  }
  return datas.map((d, i) => ({ d, i })).sort((a, b) => (a.d.dia < b.d.dia ? -1 : a.d.dia > b.d.dia ? 1 : a.i - b.i)).map((x) => x.d);
}

/** A data-base que ainda vem, dentro da vigência. A do começo dela já está nos valores do papel. */
function proximaDataBase(diaDoMes: number | null, mes: number | null, inicio: string | null, fim: string, hoje: string): string | null {
  if (!diaDoMes || !mes) return null;
  const primeiro = Number(hoje.slice(0, 4));
  for (let ano = primeiro; ano <= Number(fim.slice(0, 4)); ano++) {
    const ultimo = new Date(Date.UTC(ano, mes, 0)).getUTCDate();
    const base = `${ano}-${String(mes).padStart(2, '0')}-${String(Math.min(diaDoMes, ultimo)).padStart(2, '0')}`;
    if (base >= hoje && base > (inicio ?? '') && base <= fim) return base;
  }
  return null;
}

type DataQueConta = Pick<DataDoPapel, 'dia' | 'folgaDias' | 'decide'>;

/**
 * A data que vale hoje, entre as que contam para a situação: a que decide, enquanto não passou; depois dela, a próxima; com
 * todas no passado, a última. É a MESMA regra da lista (`DATA_QUE_VALE`, no `leitor.sql.ts`): a spec com Postgres compara.
 */
export function dataQueVale<T extends DataQueConta>(datas: readonly T[], hoje: string): T | null {
  const contam = datas.filter((d) => d.folgaDias !== null);
  const aFrente = contam.filter((d) => d.dia >= hoje).sort((a, b) => Number(b.decide) - Number(a.decide) || (a.dia < b.dia ? -1 : 1));
  return aFrente[0] ?? [...contam].sort((a, b) => (a.dia > b.dia ? -1 : 1))[0] ?? null;
}

/** A próxima data do papel, também entre as que só informam: a coluna "Próxima data" da lista. */
export const proximaDoPapel = <T extends Pick<DataDoPapel, 'dia'>>(datas: readonly T[], hoje: string): T | null =>
  [...datas].filter((d) => d.dia >= hoje).sort((a, b) => (a.dia < b.dia ? -1 : 1))[0] ?? null;

// ─────────────── o consumo da conta (LD-8) ───────────────

export interface ConsumoDoMes {
  tipo: TipoDeConsumo;
  /** O primeiro dia do mês de referência. */
  mes: string;
  dias: number;
  de: string | null;
  ate: string | null;
  consumo: number;
  medida: string;
  valor: number | null;
}

/** O consumo que a conta traz. Sem o mês, a quantidade ou os dias medidos não há o que comparar: `null`. */
export function consumoDaConta(tipo: string, campos: PapelParaContar['campos']): ConsumoDoMes | null {
  const qual = consumoDoTipo(tipo);
  const partes = (chave: string): Partes => campos.find((c) => c.chave === chave)?.partes ?? {};
  const { mes } = partes('mes');
  const { quanto, medida } = partes('uso');
  const { quantos, de, ate } = partes('dias');
  if (!qual || typeof mes !== 'string' || typeof quanto !== 'number' || typeof medida !== 'string') return null;
  const dias = typeof quantos === 'number' ? quantos : typeof de === 'string' && typeof ate === 'string' ? diasEntre(de, ate) : 0;
  if (dias < 1 || dias > 366) return null;
  const { valor } = partes('valor');
  return { tipo: qual, mes: `${mes}-01`, dias, de: typeof de === 'string' ? de : null, ate: typeof ate === 'string' ? ate : null, consumo: quanto, medida, valor: typeof valor === 'number' ? valor : null };
}

/** Quanto por cento o consumo por DIA mudou (o mês de leitura tem de 27 a 33 dias). `null` = não dá para comparar. */
export function mudancaPorDia(agora: Pick<ConsumoDoMes, 'consumo' | 'dias' | 'medida'>, antes: Pick<ConsumoDoMes, 'consumo' | 'dias' | 'medida'> | null | undefined): number | null {
  if (!antes || antes.medida !== agora.medida || !(antes.consumo > 0)) return null;
  return Math.round((agora.consumo / agora.dias / (antes.consumo / antes.dias) - 1) * 100);
}
