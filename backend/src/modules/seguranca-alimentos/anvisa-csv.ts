import { semAcento } from '../compras-prontas/conab';
import { diaValido } from '../perfil-cliente/calendario-regra';
import { somarMeses } from '../vencimento-regras/vencimento-regras';

// A LISTA PÚBLICA DA ANVISA, DE PRODUTOS IRREGULARES (fase S4 da "Segurança dos alimentos", SA-9): só a leitura do texto, sem rede e sem
// banco. É um arquivo grátis, sem chave, de uns 100 MB (medido em 28/12/2026), com uma linha para cada ação, atividade e produto de cada
// medida. Aqui ele é lido em pedaços, e só fica na memória o que interessa: o RECOLHIMENTO de ALIMENTO dos últimos 24 meses.
//
// O QUE O ARQUIVO TEM DE DIFÍCIL, e como cada coisa é lida:
//  • A codificação é a antiga do Windows. Se um dia vier em UTF-8, o registro é lido em UTF-8.
//  • O texto entre aspas tem ponto e vírgula e quebra de linha dentro: a linha só acaba com as aspas fechadas.
//  • Uma aspa perdida engoliria tudo o que vem depois: a linha que começa como um registro novo fecha o que ficou aberto.
//  • A data vem com o mês antes do dia.
//  • A marca vem dentro do texto do produto. O MOTIVO e o LOTE não vêm: estão na resolução, no Diário Oficial, e a tela diz isso.
//
// O CONTEÚDO É DADO DE FORA. A lista que veio vazia, cortada, em outro formato, sem nenhum alimento ou muito menor que a última é
// RECUSADA inteira: "nada recolhido" só se diz depois de uma leitura que valeu (V153).

export const ENDERECO_DA_LISTA =
  'https://dados.anvisa.gov.br/dados/CONSULTAS/EMPRESA_FISCALIZACAO_PRODUTO/TA_CONSULTA_PRODUTOS_IRREGULARES_RESULTADO.CSV';
/** Maior que isto, não é lida até o fim. */
export const TETO_DA_LISTA = 400 * 1024 * 1024;
/** Uma medida com centenas de produtos passa de 300 mil letras num registro só; mais que isto não é a lista. */
const TETO_DO_REGISTRO = 4 * 1024 * 1024;
export const MESES_GUARDADOS = 24;
/** Com menos que esta parte da última lista boa, algo faltou no caminho. */
const ENCOLHEU = 0.8;

export interface AvisoDaAnvisa {
  /** O número do processo, como veio. Com a `chave`, é o que identifica o aviso. */
  processo: string;
  /** O produto como a Anvisa escreveu, com a marca dentro. */
  produto: string;
  /** O mesmo texto sem acento, caixa e sinal. */
  chave: string;
  empresa: string | null;
  /** A medida inteira: "Proibição: Recolhimento: Comercialização. Distribuição. Uso." */
  medida: string;
  risco: string | null;
  publicadoEm: string;
}

export const MOTIVOS = {
  vazio: 'a lista veio vazia',
  formato: 'a lista não veio no formato de sempre',
  tamanho: 'a lista passou do tamanho que se lê',
  cortado: 'a lista veio cortada',
  encolheu: 'a lista veio muito menor que a última',
} as const;
export type MotivoDaRecusa = keyof typeof MOTIVOS;

export class ListaRecusada extends Error {
  constructor(readonly motivo: MotivoDaRecusa) {
    super(MOTIVOS[motivo]);
    this.name = 'ListaRecusada';
  }
}

// ─── Os campos ───────────────────────────────────────────────────────────────

const OBRIGATORIAS = ['NU_PROCESSO', 'DS_TIPO_PRODUTO', 'DT_PUBLICACAO_MEDIDA', 'DS_ACAO_FISCALIZACAO', 'ACAO_ATIVIDADE', 'PRODUTO'] as const;

/** Os campos de um registro inteiro: `;` separa, `"` protege, `""` é uma aspa. */
export function camposDoRegistro(t: string): string[] {
  const campos: string[] = [];
  for (let i = 0; ; ) {
    let campo = '';
    if (t[i] === '"') {
      let j = i + 1;
      for (;;) {
        const fecha = t.indexOf('"', j);
        if (fecha < 0) return campos; // aspa que não fecha: não é um registro
        campo += t.slice(j, fecha);
        j = fecha + 1;
        if (t[j] !== '"') break;
        campo += '"';
        j++;
      }
      i = j;
    }
    const fim = t.indexOf(';', i);
    campo += fim < 0 ? t.slice(i) : t.slice(i, fim);
    campos.push(campo);
    if (fim < 0) return campos;
    i = fim + 1;
  }
}

const ENTIDADES: Readonly<Record<string, string>> = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ', ordm: 'º', ordf: 'ª', deg: '°' };
/** O texto como se lê: sem as marcas de página ("&amp;"), numa linha só, sem espaço sobrando e sem letra de controle. */
export function textoLimpo(t: string | undefined, max: number): string {
  return (t ?? '')
    .replace(/&(?:#(\d{2,5})|#x([0-9a-f]{2,4})|([a-z]{2,6}));/gi, (inteira, decimal, hexa, nome) => {
      if (nome) return ENTIDADES[String(nome).toLowerCase()] ?? inteira;
      const n = decimal ? Number(decimal) : parseInt(hexa, 16);
      return n >= 32 && n < 0xd800 ? String.fromCharCode(n) : ' ';
    })
    // eslint-disable-next-line no-control-regex
    .replace(/[\s\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e]+/g, ' ')
    .trim()
    .slice(0, max)
    .trim();
}

/** "07/21/2026 00:00:00" → "2026-07-21": o mês vem antes. Outra forma, ou um dia que não existe, é nulo. */
export function diaDaLista(t: string | undefined): string | null {
  const m = /^\s*(\d{2})\/(\d{2})\/(\d{4})(?:\s|$)/.exec(t ?? '');
  const dia = m ? `${m[3]}-${m[1]}-${m[2]}` : null;
  return dia && diaValido(dia) ? dia : null;
}

export const chaveDoProduto = (t: string): string => semAcento(t).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/**
 * O campo do produto é curto na origem, e a marca vem no fim dele. O que chegou no limite (ou veio em branco) é completado pelo campo que
 * traz todos os produtos da medida, onde ele aparece inteiro. Esse campo é enorme: só se lê quando faz falta.
 */
const CURTO = 95;
const NOME_MAXIMO = 300;
function produtoInteiro(curto: string | undefined, concatenados: string | undefined): string {
  const produto = textoLimpo(curto, NOME_MAXIMO);
  if (produto && produto.length < CURTO) return produto;
  if (!produto) return textoLimpo(concatenados, NOME_MAXIMO);
  const todos = textoLimpo(concatenados, TETO_DO_REGISTRO);
  const onde = todos.indexOf(produto);
  if (onde < 0) return produto;
  const resto = todos.slice(onde + produto.length, onde + NOME_MAXIMO);
  const fim = resto.search(/\.\s|;|$/);
  return `${produto}${resto.slice(0, Math.max(fim, 0))}`.trim();
}

const comoUtf8 = new TextDecoder('utf-8', { fatal: true });
const comoWindows = new TextDecoder('windows-1252');
function decodificar(b: Buffer): string {
  try {
    return comoUtf8.decode(b);
  } catch {
    return comoWindows.decode(b);
  }
}

// ─── A leitura em pedaços ────────────────────────────────────────────────────

const FIM_DE_LINHA = 10;
const ASPA = 34;
/** O começo de um registro: o número dele e o do processo. */
const COMECO = /^"?\d{1,12}"?;"?\d{10,25}"?;/;

function aspasImpares(b: Buffer): boolean {
  let n = 0;
  for (let i = b.indexOf(ASPA); i >= 0; i = b.indexOf(ASPA, i + 1)) n++;
  return n % 2 === 1;
}

export interface ListaLida {
  avisos: AvisoDaAnvisa[];
  /** Quantos registros a lista tinha, de todos os produtos: é com isto que a próxima leitura se compara. */
  registros: number;
}

/** Recebe a lista em pedaços (`escrever`) e devolve os recolhimentos de alimento (`terminar`). */
export class LeitorDaAnvisa {
  private resto: Buffer = Buffer.alloc(0);
  private aberto: { partes: Buffer[]; tamanho: number } | null = null;
  private bytes = 0;
  private registros = 0;
  private alimentos = 0;
  private naoLidos = 0;
  private colunas: Map<string, number> | null = null;
  private largura = 0;
  private readonly desde: string;
  private readonly avisos = new Map<string, AvisoDaAnvisa>();

  constructor(hoje: string, private readonly teto: number = TETO_DA_LISTA) {
    this.desde = somarMeses(hoje, -MESES_GUARDADOS);
  }

  escrever(pedaco: Uint8Array): void {
    this.bytes += pedaco.byteLength;
    if (this.bytes > this.teto) throw new ListaRecusada('tamanho');
    const b = Buffer.concat([this.resto, pedaco]);
    let de = 0;
    for (let ate = b.indexOf(FIM_DE_LINHA); ate >= 0; ate = b.indexOf(FIM_DE_LINHA, de)) {
      this.linha(b.subarray(de, ate));
      de = ate + 1;
    }
    this.resto = b.subarray(de);
    if (this.resto.length > TETO_DO_REGISTRO) throw new ListaRecusada('formato');
  }

  /** `antes`: quantos registros a última lista boa tinha (nulo na primeira leitura). */
  terminar(antes: number | null = null): ListaLida {
    if (!this.bytes) throw new ListaRecusada('vazio');
    // O fim sem quebra de linha é um registro como os outros. O fim no meio de um é a lista cortada, e nada dela se usa.
    if (this.resto.length) this.linha(this.resto, true);
    this.resto = Buffer.alloc(0);
    if (this.aberto) throw new ListaRecusada(this.colunas ? 'cortado' : 'formato');
    if (!this.colunas) throw new ListaRecusada('vazio');
    if (antes && this.registros < antes * ENCOLHEU) throw new ListaRecusada('encolheu');
    // Um quarto dos alimentos ilegível, nenhum alimento, ou nenhum recolhimento em dois anos: a lista mudou, e ela não prova nada.
    if (this.naoLidos * 4 > this.alimentos + this.naoLidos || !this.avisos.size) throw new ListaRecusada(this.registros ? 'formato' : 'vazio');
    return { avisos: [...this.avisos.values()], registros: this.registros };
  }

  private linha(b: Buffer, ultima = false): void {
    const impar = aspasImpares(b);
    if (this.aberto) {
      if (COMECO.test(b.toString('latin1', 0, 60))) {
        // Uma aspa perdida deixou o de trás aberto: ele não se lê, e este começa do zero.
        this.aberto = null;
        this.registros++;
        this.naoLidos++;
      } else {
        this.aberto.partes.push(b);
        this.aberto.tamanho += b.length + 1;
        if (this.aberto.tamanho > TETO_DO_REGISTRO) throw new ListaRecusada('formato');
        if (!impar) return;
        const inteiro = Buffer.concat(this.aberto.partes.flatMap((p, i) => (i ? [Buffer.from('\n'), p] : [p])));
        this.aberto = null;
        this.registro(inteiro, ultima);
        return;
      }
    }
    if (impar) this.aberto = { partes: [b], tamanho: b.length };
    else this.registro(b, ultima);
  }

  private registro(b: Buffer, ultimo: boolean): void {
    // Os campos que decidem não têm acento: a maior parte da lista (remédio, cosmético) sai daqui sem ser decodificada nem repartida.
    const cru = b.toString('latin1').replace(/\r$/, '');
    if (!cru.trim()) return;
    if (!this.colunas) return this.cabecalho(cru);
    if (ultimo && camposDoRegistro(cru).length !== this.largura) throw new ListaRecusada('cortado');
    this.registros++;
    if (!/alimento/i.test(cru)) return;
    const campos = camposDoRegistro(decodificar(b).replace(/\r$/, ''));
    const campo = (nome: string) => campos[this.colunas?.get(nome) ?? -1];
    if (campos.length !== this.largura) {
      this.naoLidos++;
      return;
    }
    if (!/^\s*alimento/i.test(campo('DS_TIPO_PRODUTO') ?? '')) return;
    const processo = (campo('NU_PROCESSO') ?? '').replace(/\D/g, '').slice(0, 30);
    const publicadoEm = diaDaLista(campo('DT_PUBLICACAO_MEDIDA')) ?? diaDaLista(campo('DT_PUBLICACAO'));
    if (!processo || !publicadoEm) {
      this.naoLidos++;
      return;
    }
    this.alimentos++;
    const medida = textoLimpo(campo('ACAO_ATIVIDADE'), 300);
    const acao = textoLimpo(campo('DS_ACAO_FISCALIZACAO'), 120);
    if (publicadoEm < this.desde || !/recolh/i.test(`${acao} ${medida}`)) return;
    const produto = produtoInteiro(campo('PRODUTO'), campo('PRODUTOS_CONCATENADOS'));
    const chave = chaveDoProduto(produto);
    if (!chave) return;
    // Uma linha por ação e por atividade: o mesmo produto do mesmo processo é um aviso só, com a publicação mais nova.
    const id = `${processo}|${chave}`;
    const antes = this.avisos.get(id);
    if (antes && antes.publicadoEm >= publicadoEm) return;
    this.avisos.set(id, {
      processo,
      produto,
      chave,
      empresa: textoLimpo(campo('NO_EMPRESA_INVESTIGADA') || campo('NO_RAZAO_SOCIAL'), 160) || null,
      medida: medida || acao,
      risco: textoLimpo(campo('DS_RISCO_PRODUTO'), 60) || null,
      publicadoEm,
    });
  }

  private cabecalho(cru: string): void {
    const nomes = camposDoRegistro(cru.replace(/^(ï»¿|\ufeff)/, '')).map((c) => c.trim().toUpperCase());
    if (OBRIGATORIAS.some((c) => !nomes.includes(c))) throw new ListaRecusada('formato');
    this.colunas = new Map(nomes.map((n, i) => [n, i]));
    this.largura = nomes.length;
  }
}
