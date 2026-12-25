import { createHash } from 'crypto';
import { diaDaSemana } from '../../perfil-cliente/calendario-regra';
import { diasEntre, somarMeses } from '../../vencimento-regras/vencimento-regras';
import { somarDias } from '../../../common/data';
import { dataNaTela } from '../vencimentos.regras';
import type { ConsumoDoMes, DataDoPapel } from './contas';
import { mudancaPorDia } from './contas';
import { ITENS_DO_COMPROVANTE, garantiasDoContrato, mesEmTexto, type CampoLido, type Partes } from './ficha';
import { FRASES_DO_LEITOR, familiaDoTipo, reais } from './leitor.regras';

// LEITOR DE DOCUMENTOS (LD1) — PARA CONFERIR. O que a loja (ou o advogado) precisa olhar no papel, por regra FIXA: cada linha
// diz o que está escrito e o que a lei ou o cadastro dizem, nunca o que a loja deve fazer nem se ela tem o direito. A IA não
// escreve nenhuma delas. As leis citadas: Lei 8.245/1991 (arts. 19, 37, 45 e 51), Lei 15.040/2024 e a RDC 622/2022 da Anvisa
// (art. 19). Puro: o que a loja tem no Regem chega pronto em `OQueALojaTem`.

export interface ParaConferir {
  chave: string;
  titulo: string;
  texto: string;
  /** "Para o advogado ver". */
  advogado: boolean;
  /** A assinatura do motivo: o "Já conferi" vale para ela, e a linha só volta com um motivo diferente. */
  marca: string;
}

/** O que o cadastro da loja diz sobre o mesmo assunto. O que não veio (ou a pessoa não pode ver) não vira linha. */
export interface OQueALojaTem {
  /** O valor da conta de todo mês do aluguel. */
  contaDoAluguel?: number | null;
  /** Quanto vale o estoque de hoje. */
  valorDoEstoque?: number | null;
  /** O consumo desta conta, o do mesmo mês do ano passado, e quanto a venda por dia mudou no mesmo tempo. */
  consumo?: { agora: ConsumoDoMes; antes: ConsumoDoMes | null; venda: number | null; acimaDe: number | null } | null;
  /** O papel traz uma frase que manda fazer alguma coisa. */
  mandaFazer?: boolean;
  /** Só estas páginas foram lidas, das que o arquivo tem. */
  soEstasPaginas?: readonly number[] | null;
}

export interface PapelParaConferir {
  tipo: string;
  campos: readonly CampoLido[];
  /** As chaves que ainda são pergunta: o que não se leu não é "o que falta no papel". */
  perguntas?: readonly string[];
  /** As chaves que vieram de um aditivo, e não do contrato. */
  doAditivo?: readonly string[];
  datas: readonly DataDoPapel[];
  hoje: string;
  loja?: OQueALojaTem;
}

const SEMANA = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
/** "quinta, 17/12" (com o ano quando não é o de hoje). */
export const diaFalado = (iso: string, hoje: string): string => `${SEMANA[diaDaSemana(iso)]}, ${iso.slice(0, 4) === hoje.slice(0, 4) ? dataNaTela(iso).slice(0, 5) : dataNaTela(iso)}`;

const QUANTAS = ['', '', 'Duas', 'Três', 'Quatro'];
const VALE_OLHAR = {
  luz: 'Vale olhar a porta da câmara fria e o que fica ligado à noite.',
  agua: 'Vale olhar torneira, descarga e vazamento.',
  gas: 'Vale olhar a mangueira, o registro e o que fica aceso sem uso.',
};
/** "subiu 4%", "caiu 3%", "ficou igual": quanto a venda por dia mudou. */
export const vendaFalada = (venda: number): string => (venda > 0 ? `subiu ${venda}%` : venda < 0 ? `caiu ${-venda}%` : 'ficou igual');
const juntar = (l: readonly (string | number)[]): string => (l.length > 1 ? `${l.slice(0, -1).join(', ')} e ${l[l.length - 1]}` : String(l[0] ?? ''));

/** "1, 2 e 7", "1 a 9", "1 a 3 e 7": três páginas seguidas ou mais viram uma faixa. */
export function paginasFaladas(paginas: readonly number[]): string {
  const p = [...new Set(paginas)].sort((a, b) => a - b);
  const partes: string[] = [];
  for (let i = 0; i < p.length; ) {
    let fim = i;
    while (p[fim + 1] === p[fim] + 1) fim++;
    if (fim - i >= 2) partes.push(`${p[i]} a ${p[fim]}`);
    else partes.push(...p.slice(i, fim + 1).map(String));
    i = fim + 1;
  }
  return juntar(partes);
}

/** Quantas datas de reajuste o contrato já passou. */
function reajustesQuePassaram(inicio: string, cada: number, mes: number | null, hoje: string): number {
  let d = somarMeses(inicio, cada);
  for (let i = 0; mes && Number(d.slice(5, 7)) !== mes && i < 12; i++) d = somarMeses(d, 1);
  let n = 0;
  for (; d <= hoje && n < 60; d = somarMeses(d, cada)) n++;
  return n;
}

/** As informações do comprovante do controle de pragas: quais o papel traz e quais faltam. */
export function informacoesDoComprovante(campos: readonly CampoLido[]): { tem: number; total: number; faltam: Array<{ campo: string; oque: string }> } {
  const p = (chave: string): Partes => campos.find((c) => c.chave === chave)?.partes ?? {};
  const lic = p('lic');
  const validade: string[] = [];
  if (!lic.sanitaria && !lic.sanitariaAte) validade.push('a licença sanitária da empresa');
  else if (!lic.sanitariaAte) validade.push('a validade da licença sanitária da empresa');
  if (!lic.ambiental && !lic.ambientalAte) validade.push('a licença ambiental da empresa');
  else if (!lic.ambientalAte) validade.push('a validade da licença ambiental da empresa');
  const lista: Array<{ campo: string; oque: string; tem: boolean }> = [
    { campo: 'alvo', oque: 'a praga tratada', tem: !!p('alvo').quais },
    { campo: 'dia', oque: 'o dia do serviço', tem: !!p('dia').dia },
    { campo: 'gar', oque: 'o prazo da garantia', tem: !!p('gar').quantos },
    ...Object.entries(ITENS_DO_COMPROVANTE).map(([k, oque]) => ({ campo: 'itens', oque, tem: p('itens')[k] === true })),
    { campo: 'resp', oque: p('resp').tem ? 'o registro do responsável técnico' : 'o responsável técnico com o registro', tem: p('resp').tem === true && p('resp').registro === true },
    { campo: 'lic', oque: juntar(validade), tem: !validade.length },
  ];
  return { tem: lista.filter((x) => x.tem).length, total: lista.length, faltam: lista.filter((x) => !x.tem).map(({ campo, oque }) => ({ campo, oque })) };
}

/** De que campo sai cada linha: por ele a ficha marca o que ainda pede conferência, e o aditivo mostra só o que é dele. */
export const CAMPO_DA_LINHA: Readonly<Record<string, string>> = {
  garantias: 'garant',
  renovacao: 'renova',
  prazo: 'prazo',
  cinco_anos: 'prazo',
  valor: 'valor',
  cotacao: 'vig',
  estoque: 'cob_incendio',
  comprovante: 'itens',
};

/** O que é cláusula para o advogado ver. */
export const CAMPOS_DO_ADVOGADO: readonly string[] = [CAMPO_DA_LINHA.garantias, CAMPO_DA_LINHA.renovacao];

/**
 * De que campos sai o MOTIVO de cada linha. É pelo que eles dizem, e não pelo texto, que a linha já conferida não volta: o texto
 * muda com o dia e com o cadastro (o estoque de hoje, a conta de todo mês), e a pessoa seria perguntada de novo todo dia.
 */
const CAMPOS_DO_MOTIVO: Readonly<Record<string, readonly string[]>> = {
  prazo_sem_uteis: ['prazo'],
  desconto: ['multa', 'desc'],
  garantias: ['garant'],
  renovacao: ['renova'],
  tres_anos: ['prazo'],
  prazo: ['prazo'],
  cinco_anos: ['prazo'],
  valor: ['valor'],
  cotacao: ['vig'],
  estoque: ['cob_incendio'],
  mudou: ['vig'],
  consumo: ['mes', 'dias', 'uso'],
};

/** O banco devolve as partes em outra ordem, e o vazio pode não vir: a assinatura não muda com isso. */
const emOrdem = (v: unknown): unknown =>
  Array.isArray(v)
    ? v.map(emOrdem)
    : v && typeof v === 'object'
      ? Object.entries(v)
          .filter(([, x]) => x !== null && x !== undefined)
          .sort(([a], [b]) => (a < b ? -1 : 1))
          .map(([k, x]) => [k, emOrdem(x)])
      : v;
export const marcaDe = (chave: string, motivo: unknown): string => createHash('sha256').update(JSON.stringify([chave, emOrdem(motivo)])).digest('hex').slice(0, 16);

/** As linhas de "Para conferir", na ordem em que a tela mostra. */
export function paraConferir(e: PapelParaConferir): ParaConferir[] {
  const saida: ParaConferir[] = [];
  const campo = (chave: string): CampoLido | undefined => e.campos.find((c) => c.chave === chave);
  const p = (chave: string): Partes => campo(chave)?.partes ?? {};
  const por = (chave: string, titulo: string, texto: string, advogado = false, motivo?: unknown): void =>
    void saida.push({ chave, titulo, texto, advogado, marca: marcaDe(chave, motivo ?? (CAMPOS_DO_MOTIVO[chave] ?? []).map(p)) });
  const data = (chave: string): string | undefined => e.datas.find((d) => d.chave === chave)?.dia;
  const naPagina = (chave: string): string => (campo(chave)?.pagina ? `Página ${campo(chave)!.pagina}. ` : '');
  const loja = e.loja ?? {};

  if (loja.mandaFazer) por('ordem', FRASES_DO_LEITOR.ordemNoPapel, FRASES_DO_LEITOR.ordemTratada);
  if (loja.soEstasPaginas?.length) por('paginas', `Li só ${loja.soEstasPaginas.length === 1 ? 'a página' : 'as páginas'} ${paginasFaladas(loja.soEstasPaginas)}`, 'O que está nas outras não entrou na ficha.', false, [...loja.soEstasPaginas]);

  switch (familiaDoTipo(e.tipo)) {
    case 'auto_infracao': {
      if (p('prazo').unidade === 'dias' && !p('prazo').ate) por('prazo_sem_uteis', 'O papel não diz se os dias são úteis', 'Contei corridos, que acabam antes. O advogado confirma.');
      const { valor } = p('multa');
      const { porcento, desiste } = p('desc');
      if (typeof valor === 'number' && typeof porcento === 'number') {
        const fica = Math.round(valor * (100 - porcento)) / 100;
        por('desconto', `Com o desconto, a multa fica em ${reais(fica)}`, desiste === true ? 'Mas a loja desiste de se defender.' : 'O papel não diz se pagar com ele é desistir da defesa.');
      }
      break;
    }

    case 'aluguel': {
      const garantias = garantiasDoContrato(p('garant')).map((g) => g.replace(/ de .*/, ''));
      if (garantias.length > 1) {
        const onde = campo('garant')?.pagina ? `, na página ${campo('garant')!.pagina}` : '';
        const nomes = juntar(garantias);
        por('garantias', `${QUANTAS[garantias.length]} garantias no mesmo contrato`, `${nomes.charAt(0).toUpperCase()}${nomes.slice(1)}${onde}. A lei só aceita uma. Para o advogado ver.`, true);
      }
      if (p('renova').abreMao === true) por('renovacao', 'A cláusula que abre mão da renovação', `${naPagina('renova')}A lei diz que cláusula assim não vale. Para o advogado ver.`, true);
      const inicio = typeof p('prazo').inicio === 'string' ? (p('prazo').inicio as string) : null;
      const meses = typeof p('prazo').meses === 'number' ? (p('prazo').meses as number) : null;
      const fim = data('fim') ?? null;
      const tresAnos = inicio ? somarMeses(inicio, 36) : null;
      if (tresAnos && tresAnos <= e.hoje && (!fim || e.hoje <= fim)) por('tres_anos', `O contrato fez 3 anos em ${dataNaTela(tresAnos)}`, 'Desde então, qualquer lado pode pedir na Justiça a revisão do valor.');
      const fimPelosMeses = inicio && meses ? somarDias(somarMeses(inicio, meses), -1) : null;
      if (fim && fimPelosMeses && Math.abs(diasEntre(fimPelosMeses, fim)) > 1) por('prazo', 'O prazo e as datas não batem', `Com ${meses} meses, o contrato acabaria em ${dataNaTela(fimPelosMeses)}. Vale o fim escrito: ${dataNaTela(fim)}.`);
      const menosDeCinco = inicio && fim ? somarDias(somarMeses(inicio, 60), -1) > fim : meses !== null && meses < 60;
      if (menosDeCinco) por('cinco_anos', 'O contrato tem menos de 5 anos', 'A renovação na Justiça pede 5 anos somados com os contratos anteriores. O advogado confirma.');
      const { valor } = p('valor');
      if (typeof valor === 'number' && loja.contaDoAluguel && Math.abs(loja.contaDoAluguel - valor) >= 0.01) {
        const { cadaMeses, mes } = p('reaj');
        const n = inicio && typeof cadaMeses === 'number' ? reajustesQuePassaram(inicio, cadaMeses, typeof mes === 'number' ? mes : null, e.hoje) : 0;
        const doContrato = `O contrato começou em ${reais(valor)}${n ? ` e já ${n === 1 ? 'passou 1 data' : `passaram ${n} datas`} de reajuste` : ''}.`;
        por('valor', `A conta de todo mês está em ${reais(loja.contaDoAluguel)}`, e.doAditivo?.includes('valor') ? `O aditivo diz ${reais(valor)}.` : doContrato);
      }
      break;
    }

    case 'seguro': {
      const cotacao = data('cotacao');
      const fim = data('fim');
      if (cotacao && fim && cotacao < e.hoje && e.hoje <= fim) por('cotacao', 'O dia de pedir cotação já passou', `Era ${diaFalado(cotacao, e.hoje)}. Peça ao corretor esta semana.`);
      const { limite } = p('cob_incendio');
      if (typeof limite === 'number' && loja.valorDoEstoque && loja.valorDoEstoque > 0)
        por('estoque', 'O valor cobre o que está na loja?', `O estoque de hoje vale ${reais(loja.valorDoEstoque)}. O valor dos equipamentos o Regem não sabe: compare com os ${reais(limite)} do incêndio.`);
      if (fim && fim >= e.hoje) por('mudou', 'Mudou alguma coisa na loja?', 'Forno novo, mais botijão ou entrega própria: a seguradora precisa saber.');
      break;
    }

    case 'conta': {
      const c = loja.consumo;
      const mudou = c ? mudancaPorDia(c.agora, c.antes) : null;
      if (c?.antes && mudou !== null && c.acimaDe !== null && mudou >= c.acimaDe) {
        const antes = mesEmTexto(c.antes.mes);
        const venda = c.venda === null ? '' : `A venda ${vendaFalada(c.venda)} no mesmo período. `;
        por('consumo', `Por dia, ${mudou}% a mais que em ${antes.charAt(0).toLowerCase()}${antes.slice(1)}`, `${venda}${VALE_OLHAR[c.agora.tipo]}`);
      }
      break;
    }

    case 'servico': {
      if (e.tipo !== 'pragas') break;
      const c = informacoesDoComprovante(e.campos);
      const faltam = c.faltam.filter((f) => !(e.perguntas ?? []).includes(f.campo)).map((f) => f.oque);
      // O que não deu para ler pode estar no papel: aí o que se diz é o que foi achado.
      const naoLidas = faltam.length < c.faltam.length;
      const titulo = naoLidas ? `Achei ${c.tem} das ${c.total} informações da regra no papel` : `${c.tem} das ${c.total} informações da regra estão no papel`;
      if (faltam.length) por('comprovante', titulo, `${faltam.length > 1 ? 'Faltam' : 'Falta'} ${juntar(faltam)}. Peça a via completa antes da próxima fiscalização.`, false, faltam);
      break;
    }

    case 'convencao':
      por('mais_de_uma', 'Uma loja pode seguir mais de uma', 'Em São Paulo, restaurante, fast-food e motoboy têm cada um a sua. A contabilidade diz qual vale.');
      break;
  }
  return saida;
}
