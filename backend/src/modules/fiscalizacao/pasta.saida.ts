import { zip } from '../../common/zip';
import type { Secao } from '../dados-da-loja/copia-blocos';
import { gerarFolha } from '../dados-da-loja/copia-pdf';
import { junta } from '../dados-da-loja/dados.frases';
import { emFolhas, folhaCorrida } from '../seguranca-alimentos/pasta-pdf';
import { sha256 } from '../vencimentos/arquivo-do-papel';
import { diaCurto, nomeDoOrgao, orgaoELoja } from './fiscalizacao.frases';
import { type ContaDaBebida, contaDaBebida, frasesDaConta, oQueFaltaNela, quantoDaConta } from './pasta.estoque';
import { type MaterialDaPasta, veio } from './pasta.fatos';
import { type Especie, type ItemQueVai, type ItemSo, type OsTresBlocos } from './pasta.itens';
import { type ArquivoDaPasta, nomeLimpo } from './pasta.leitura.comum';
import { aLojaResponde } from './pasta.regras';

// O ARQUIVO QUE SAI (QF3): um só, com duas pastas dentro. A do fiscal leva os papéis; a outra, "O que falta e os cuidados" e o texto, que é para quem responde.
//
// A regra que não pode falhar: O QUE FALTA NUNCA ENTRA NA PARTE DO FISCAL. Por isso as duas pastas nascem de listas separadas, e a do fiscal só recebe o que os
// leitores de cada papel entregaram. Quando a loja responde sozinha, a pasta "Para entregar" leva a resposta que a pessoa assina, sem marca nenhuma.

export const O_QUE_FALTA = 'O que falta e os cuidados';
/** Duas linhas do que já foi que não são papel: a página separada e o texto. */
export const CUIDADOS = '#cuidados';
export const TEXTO = '#texto';

const resumo = (v: unknown): string => sha256(Buffer.from(JSON.stringify(v)));
/** O que a página separada diz, sem a parte que muda só porque o dia virou. */
export const resumoDosCuidados = (m: Pick<MaterialDaPasta, 'pediuTirar'>, b: Pick<OsTresBlocos, 'so'>): string => resumo([b.so.map((s) => [s.chave, s.nome]), [...m.pediuTirar].sort()]);
export const resumoDoTexto = (texto: string): string => resumo(texto);
/** A pasta como a tela a mostrou: mudou qualquer coisa enquanto a pessoa lia, o envio para e ela vê de novo. */
export const oVisto = (b: OsTresBlocos, retrato: Readonly<Record<string, string>>, texto: string): string =>
  resumo([
    b.vai.map((i) => [i.chave, i.nome, i.estado]), b.tirados.map((i) => i.chave), b.so.map((s) => [s.chave, s.nome, s.especie]), b.fora, Object.entries(retrato).sort(([x], [y]) => (x < y ? -1 : 1)), texto,
  ]);

// ── "mudou depois" ───────────────────────────────────────────────────────────────────────

export interface Mudanca { chave: string; nome: string; como: 'novo' | 'mudou' }
/**
 * O que quem recebe ainda não tem: o papel que entrou depois, o que mudou e a página separada. `foram` são os envios que chegaram a ele, do mais antigo ao mais novo; de
 * cada papel vale o último. O texto só conta sozinho: com papel novo, ele muda junto.
 */
export function oQueMudou(b: OsTresBlocos, agora: Readonly<Record<string, string>>, foram: readonly Readonly<Record<string, string>>[]): Mudanca[] {
  const tem = Object.assign({}, ...foram) as Record<string, string>;
  const como = (chave: string): Mudanca['como'] | null => (tem[chave] === undefined ? 'novo' : tem[chave] !== agora[chave] ? 'mudou' : null);
  const l = b.vai.filter((i) => i.estado === 'vai').flatMap((i) => (como(i.chave) ? [{ chave: i.chave, nome: i.nome, como: como(i.chave) as Mudanca['como'] }] : []));
  if (como(CUIDADOS)) l.push({ chave: CUIDADOS, nome: O_QUE_FALTA, como: como(CUIDADOS) as Mudanca['como'] });
  if (!l.length && como(TEXTO)) l.push({ chave: TEXTO, nome: 'O texto', como: 'mudou' });
  return l;
}

// ── "O que falta e os cuidados" ────────────────────────────────────────────────────────────────

const comNomes = (l: readonly ItemSo[], qual: readonly Especie[], comRotulo = false) =>
  l.filter((s) => qual.includes(s.especie)).map((s) => ({ forte: s.nome, texto: comRotulo ? `${s.rotulo}. ${s.sub}` : s.sub }));

function aContaDoEstoque(m: MaterialDaPasta): Secao[] {
  if (!veio(m.fatos.vendas)) return [];
  const { bebidas, de } = m.fatos.vendas.v;
  const hoje = m.caso.agora.dia;
  const contas = bebidas.map(contaDaBebida);
  const campos = (c: ContaDaBebida): [string, string][] => {
    const q = (n: number): string => quantoDaConta(n, c);
    return [
      [`Tinha em ${diaCurto(de, hoje)}`, q(c.tinha)], ['Comprou com nota', q(c.comNota)], ...(c.semNota > 0 ? [['Entrou sem nota', q(c.semNota)] as [string, string]] : []), ['Vendeu', q(c.vendeu)],
      ...(c.perdas > 0 ? [['Perda anotada', q(c.perdas)] as [string, string]] : []), ...(c.producao > 0 ? [['Para a produção da casa', q(c.producao)] as [string, string]] : []),
      ['Deveria ter', q(c.deveria)], [c.contouEm ? `Contou em ${diaCurto(c.contouEm, hoje)}` : 'Contou', c.contou === null ? 'Ninguém contou' : q(c.contou)],
    ];
  };
  const frases = frasesDaConta(contas);
  return [{
    titulo: 'A conta do estoque',
    blocos: [...contas.map((c) => ({ titulo: c.nome, campos: campos(c) })), { linhas: frases.map((texto) => ({ texto })), nota: 'O fiscal faz a mesma conta. A compra sem nota aparece, e não entra no "deveria ter".' }],
  }];
}

/** A compra que alguém pediu para tirar da conta: a linha fica, e a pergunta vai a quem responde. */
export function osPedidosDeTirar(m: MaterialDaPasta): string[] {
  const notas = veio(m.fatos.notas) ? m.fatos.notas.v.notas : [];
  return notas.filter((n) => m.pediuTirar.includes(n.id)).map((n) => `${oQueFaltaNela(n)}, de ${diaCurto(n.dia, m.caso.agora.dia)}`);
}

export function aPaginaSeparada(m: MaterialDaPasta, b: OsTresBlocos): Secao[] {
  const falta = comNomes(b.so, ['falta']);
  const pesa = comNomes(b.so, ['favor', 'contra', 'confirmar', 'saber'], true);
  const tirados = comNomes(b.so, ['tirado']);
  const comEla = b.vai.filter((i) => i.estado === 'contabilidade').map((i) => ({ forte: i.nome, texto: i.sub }));
  const pediram = osPedidosDeTirar(m);
  const parte = (titulo: string, linhas: { forte?: string; texto: string }[], nota?: string): Secao[] => (linhas.length ? [{ titulo, blocos: [{ linhas, ...(nota ? { nota } : {}) }] }] : []);
  return [
    ...parte('O que falta', falta.length ? falta : [{ texto: 'O Regem não achou nada em falta no que ele guarda. Confira com o papel na mão.' }]),
    ...parte('Está com a contabilidade', comEla),
    ...parte('O que ajuda e o que atrapalha', pesa, 'Quem decide o que usar é quem responde.'),
    ...parte('Tirado da parte do fiscal', tirados),
    ...parte('Pediram para tirar da conta', pediram.map((x) => ({ texto: `${x}. A compra continua na conta.` }))),
    ...aContaDoEstoque(m),
    ...parte('O que ficou de fora', b.fora.map((texto) => ({ texto }))),
  ];
}

// ── o arquivo ──────────────────────────────────────────────────────────────────────────────

export interface Peca { nome: string; conteudo: Buffer }
/** O texto ou a resposta, em papel: sem marca, linha por linha, como a pessoa o deixou. */
export const textoEmPapel = (titulo: string, loja: string, texto: string): Promise<Buffer> =>
  emFolhas(titulo, loja, (doc) => {
    const f = folhaCorrida(doc);
    for (const linha of texto.split('\n')) {
      if (linha.trim()) f.escrever(linha, 11, { depois: 3 });
      else f.pular(8);
    }
  });

/** "01 ", "02 ": a ordem da tela. */
const numeradas = (l: readonly { nome: string; bytes: Buffer }[], pasta: string, comeca = 1): Peca[] => {
  const casas = Math.max(2, String(l.length + comeca - 1).length);
  return l.map((a, i) => ({ nome: `${pasta}/${String(i + comeca).padStart(casas, '0')} ${a.nome}`, conteudo: a.bytes }));
};

/** As peças de dentro do arquivo. `doFiscal` é só o que os leitores entregaram: nada do que falta passa por ela. */
export async function asPecas(m: MaterialDaPasta, b: OsTresBlocos, texto: string, doFiscal: readonly ArquivoDaPasta[]): Promise<Peca[]> {
  const daLoja = aLojaResponde(m.caso);
  const onde = orgaoELoja(m.caso);
  const cuidados = await gerarFolha({
    titulo: O_QUE_FALTA, sub: [onde], abertura: `Esta página é só para quem responde. Ela não vai ${daLoja ? 'junto da resposta' : 'na parte do fiscal'}.`, secoes: aPaginaSeparada(m, b), rodape: `${onde}. Só para quem responde`,
  });
  const papel = await textoEmPapel(daLoja ? 'A resposta' : 'O texto', m.caso.loja, texto);
  if (daLoja) return [...numeradas([{ nome: 'A resposta.pdf', bytes: papel }, ...doFiscal], 'Para entregar'), { nome: `Só para a loja/${O_QUE_FALTA}.pdf`, conteudo: cuidados }];
  return [...numeradas(doFiscal, 'Para o fiscal'), { nome: `Só para quem responde/${O_QUE_FALTA}.pdf`, conteudo: cuidados }, { nome: 'Só para quem responde/O texto.pdf', conteudo: papel }];
}
export const ZIP = 'application/zip';
export const emUmSo = (pecas: readonly Peca[]): Buffer => zip(pecas);
/** "Pasta Procon, Loja Centro, 2027-04-08.zip". */
export const nomeDaPasta = (m: Pick<MaterialDaPasta, 'caso'>, soONovo = false): string =>
  `${nomeLimpo(`Pasta ${nomeDoOrgao(m.caso)}, ${m.caso.loja}${soONovo ? ', o que é novo' : ''}, ${m.caso.agora.dia}`)}.zip`;

/** O papel que tem mais de um arquivo (as notas com as fotos) baixa num zip; o que tem um só, como ele é. */
export function umPapel(l: readonly ArquivoDaPasta[], item: Pick<ItemQueVai, 'nome'>): { bytes: Buffer; nome: string; mime: string } {
  if (l.length === 1) return { bytes: l[0].bytes, nome: l[0].nome, mime: l[0].mime };
  return { bytes: zip(l.map((a) => ({ nome: a.nome, conteudo: a.bytes }))), nome: `${nomeLimpo(item.nome)}.zip`, mime: ZIP };
}

// ── o texto que vai na página ────────────────────────────────────────────────────────────────────

const CONTINUA = '[Continua no arquivo, em "O texto".]';
const cortado = (t: string, letras: number): string => {
  if (t.length <= letras) return t;
  const cabe = t.slice(0, letras - CONTINUA.length - 2);
  const quebra = cabe.lastIndexOf('\n');
  return `${cabe.slice(0, quebra > 0 ? quebra : cabe.length).trimEnd()}\n\n${CONTINUA}`;
};
/** O que a página do link mostra. Mandando só o que é novo, a primeira linha diz o que vai desta vez. */
export function textoNaPagina(texto: string, novos: readonly Mudanca[] | null, letras: number): string {
  const vai = (novos ?? []).filter((n) => n.chave !== TEXTO);
  const alto = !novos ? '' : vai.length ? `Desta vez vai só o que é novo: ${junta(vai.map((n) => n.nome.charAt(0).toLowerCase() + n.nome.slice(1)))}.\n\n` : 'Desta vez mudou só o texto.\n\n';
  return cortado(`${alto}${texto}`, letras);
}
