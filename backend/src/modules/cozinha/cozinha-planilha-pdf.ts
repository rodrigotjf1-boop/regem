// pdfkit é CommonJS (`module.exports = PDFDocument`): sem esModuleInterop, `import PDFDocument from` compila e vira `undefined`
// em execução (ERR-1829).
import PDFDocument = require('pdfkit');
import { paraAFonte } from '../cardapio-papel/pdf-da-folha';
import { grau, type Medida, minuscula, type PlanilhaDoMes, temDeFicar } from './cozinha-contas';
import type { DecisaoGravada, RetratoDaCozinha } from './cozinha-dados';
import { limiteDeAgora, planilhaNaTela, type RegistroNaPlanilha } from './cozinha-tela';
import { diaCurto, diaInteiro, mesDito, quemMediu } from './cozinha-textos';

// A PLANILHA DO MÊS NO PAPEL: os mesmos números e as mesmas listas da tela (`planilhaNaTela`), mais cada medida, dia por dia, com a hora e
// o nome inteiro de quem mediu. O que ninguém mediu sai escrito "em branco". Preto no branco, para qualquer impressora.

/** O que vai escrito, já pronto. O desenho (`pdfDaPlanilha`) só arruma na folha. */
export interface FolhaDoMes {
  loja: string;
  titulo: string;
  baixada: string;
  numeros: { nome: string; valor: string }[];
  notas: string[];
  equipamentos: { nome: string; faixa: string; dias: { dia: string; medidas: { texto: string; forte: boolean }[] }[] }[];
  listas: { titulo: string; linhas: { nome: string; texto: string }[] }[];
}

export interface MesParaOPapel {
  r: RetratoDaCozinha;
  p: PlanilhaDoMes;
  decisoes: readonly DecisaoGravada[];
  registros: { esfriaram: RegistroNaPlanilha[]; oleo: RegistroNaPlanilha[]; amostras: RegistroNaPlanilha[] };
}

const SEMANA = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
const diaDaSemana = (dia: string): string => SEMANA[new Date(`${dia}T12:00:00Z`).getUTCDay()];

function medidaNoPapel(m: Medida, r: RetratoDaCozinha, aMais: boolean): { em: number; texto: string; forte: boolean } {
  const partes = [quemMediu(m) ?? 'sem o nome de quem mediu'];
  if (m.fora) partes.push('fora da faixa');
  if (m.antes.length) partes.push(`corrigida, antes ${grau(m.antes[0].valor)}`);
  if (aMais) partes.push('medida a mais');
  return { em: m.em, texto: `${r.relogio.hora(m.em)}  ${grau(m.valor)}  ${partes.join(', ')}`, forte: m.fora };
}

/** O que tinha de ficar no mês. A faixa que mudou no caminho aparece nas duas formas, na ordem. */
function faixasDoMes(e: PlanilhaDoMes['equipamentos'][number], r: RetratoDaCozinha): string {
  const doMes = e.dias.flatMap((d) => [...d.horas.flatMap((h) => h.medidas), ...d.foraDeHora]).sort((a, b) => a.em - b.em);
  const ditas = doMes.flatMap((m) => (m.limite ? [temDeFicar(e.tipo, m.limite)] : [])).filter((t, i, todas) => t !== todas[i - 1]);
  const agora = r.equipamentos.find((x) => x.id === e.id);
  if (!ditas.length && agora) ditas.push(temDeFicar(e.tipo, limiteDeAgora(agora, r)));
  return ditas.length ? `Tem de ficar: ${ditas.map(minuscula).join('; depois, ')}` : '';
}

export function folhaDoMes({ r, p, decisoes, registros }: MesParaOPapel, quemBaixou: string | null): FolhaDoMes {
  const tela = planilhaNaTela(p, r, decisoes);
  const lista = (titulo: string, itens: readonly { nome: string; quando: string; texto: string }[]) =>
    itens.length ? [{ titulo, linhas: itens.map((x) => ({ nome: `${x.nome}, ${x.quando}`, texto: x.texto })) }] : [];
  return {
    loja: r.loja.nome,
    titulo: `Medidas da cozinha: ${mesDito(p.mes, '')}`,
    baixada: `Baixada em ${diaInteiro(r.hoje)}, às ${r.relogio.hora(r.agora)}${quemBaixou ? `, por ${quemBaixou}` : ''}`,
    numeros: [
      { nome: 'Era para medir', valor: String(tela.pedidas) },
      { nome: 'Foi medido', valor: String(tela.feitas) },
      { nome: 'Em branco', valor: String(tela.emBranco) },
      { nome: 'Fora da faixa', valor: String(tela.foraDaFaixa) },
    ],
    notas: [tela.fica, `Guardar por ${tela.guardar.tempo}. ${tela.guardar.regra}`.trim()],
    equipamentos: p.equipamentos.map((e) => ({
      nome: e.nome,
      faixa: faixasDoMes(e, r),
      dias: e.dias.flatMap((d) => {
        const medidas = [
          ...d.horas.flatMap((h) =>
            h.situacao === 'branco' ? [{ em: r.relogio.instante(d.dia, h.hora), texto: `${h.hora}  em branco`, forte: true }] : h.medidas.map((m) => medidaNoPapel(m, r, false)),
          ),
          ...d.foraDeHora.map((m) => medidaNoPapel(m, r, true)),
        ].sort((a, b) => a.em - b.em);
        return medidas.length ? [{ dia: `${diaCurto(d.dia)} ${diaDaSemana(d.dia)}`, medidas: medidas.map(({ texto, forte }) => ({ texto, forte })) }] : [];
      }),
    })),
    listas: [
      ...lista('Fora da faixa', tela.foras.map((f) => ({ ...f, texto: `${f.grau}. ${f.texto}` }))),
      ...lista('O que esfriou', registros.esfriaram),
      ...lista('Óleo da fritadeira', registros.oleo),
      ...lista('Amostras do almoço', registros.amostras),
    ],
  };
}

const TINTA = '#000000';
const TEXTO = '#333333';
const LINHA = '#B8C2CB';
export const MARGEM_DA_FOLHA = 40;
const MARGEM = MARGEM_DA_FOLHA;
const COLUNA_DO_DIA = 58;
const CELULAS = 3;
const VAO = 8;

/** A fonte padrão do PDF não tem o sinal de menos de verdade: ele vira hífen, que é o que o visor mostra. */
const noPapel = (t: string): string => paraAFonte(t.replace(/−/g, '-'));

export function pdfDaPlanilha(f: FolhaDoMes): Promise<Buffer> {
  const doc = new PDFDocument({ size: 'A4', margin: MARGEM, bufferPages: true, info: { Title: noPapel(`${f.titulo}, ${f.loja}`), Author: 'Regem' } });
  const pedacos: Buffer[] = [];
  doc.on('data', (c: Buffer) => pedacos.push(c));
  const pronto = new Promise<Buffer>((ok, falhou) => {
    doc.on('end', () => ok(Buffer.concat(pedacos)));
    doc.on('error', falhou);
  });
  desenharPlanilha(doc, f);
  const { start, count } = doc.bufferedPageRange();
  for (let i = 0; i < count; i++) {
    doc.switchToPage(start + i);
    // O pé fica dentro da margem de baixo: com ela de pé, o PDF abriria uma folha nova só para ele.
    doc.page.margins.bottom = 0;
    doc.font('Helvetica').fontSize(8).fillColor(TEXTO);
    doc.text(noPapel(`${f.loja}. ${f.titulo}. Folha ${i + 1} de ${count}`), MARGEM, doc.page.height - MARGEM, { width: doc.page.width - 2 * MARGEM, lineBreak: false });
  }
  doc.end();
  return pronto;
}

/** O mês escrito do alto da folha aberta em diante, sem o pé: a pasta do fiscal junta vários meses num arquivo só. */
export function desenharPlanilha(doc: PDFKit.PDFDocument, f: FolhaDoMes): void {
  const largura = doc.page.width - 2 * MARGEM;
  const fundo = doc.page.height - MARGEM - 18;
  let y = MARGEM;

  const letra = (tamanho: number, forte = false, cor = TINTA) => doc.font(forte ? 'Helvetica-Bold' : 'Helvetica').fontSize(tamanho).fillColor(cor);
  const altura = (t: string, l: number, tamanho: number, forte = false) => letra(tamanho, forte).heightOfString(noPapel(t), { width: l });
  const caber = (h: number): boolean => {
    if (y + h <= fundo || y === MARGEM) return false;
    doc.addPage();
    y = MARGEM;
    return true;
  };
  const escrever = (t: string, tamanho: number, o: { forte?: boolean; cor?: string; depois?: number } = {}) => {
    const h = altura(t, largura, tamanho, o.forte);
    caber(h);
    letra(tamanho, o.forte, o.cor).text(noPapel(t), MARGEM, y, { width: largura });
    y += h + (o.depois ?? 2);
  };
  const risco = () => {
    doc.moveTo(MARGEM, y).lineTo(MARGEM + largura, y).lineWidth(0.5).strokeColor(LINHA).stroke();
    y += 4;
  };

  escrever(f.loja, 11, { forte: true });
  escrever(f.titulo, 16, { forte: true, depois: 3 });
  escrever(f.baixada, 8.5, { cor: TEXTO, depois: 8 });
  const cada = largura / f.numeros.length;
  f.numeros.forEach((n, i) => {
    letra(8.5, false, TEXTO).text(noPapel(n.nome), MARGEM + i * cada, y, { width: cada });
    letra(15, true).text(noPapel(n.valor), MARGEM + i * cada, y + 11, { width: cada });
  });
  y += 36;
  for (const n of f.notas) escrever(n, 8.5, { cor: TEXTO });
  y += 8;

  const celula = (largura - COLUNA_DO_DIA - CELULAS * VAO) / CELULAS;
  for (const e of f.equipamentos) {
    caber(60);
    escrever(e.nome, 11.5, { forte: true, depois: 1 });
    if (e.faixa) escrever(e.faixa, 8.5, { cor: TEXTO, depois: 4 });
    for (const d of e.dias)
      for (let i = 0; i < d.medidas.length; i += CELULAS) {
        const juntas = d.medidas.slice(i, i + CELULAS);
        const h = Math.max(...juntas.map((m) => altura(m.texto, celula, 8, m.forte)));
        if (caber(h + 6)) escrever(`${e.nome} (continuação)`, 8.5, { cor: TEXTO, depois: 4 });
        if (i === 0) risco();
        if (i === 0) letra(8, true).text(noPapel(d.dia), MARGEM, y, { width: COLUNA_DO_DIA });
        juntas.forEach((m, k) => letra(8, m.forte).text(noPapel(m.texto), MARGEM + COLUNA_DO_DIA + k * (celula + VAO), y, { width: celula }));
        y += h + 3;
      }
    if (!e.dias.length) escrever('Nenhuma hora de medir neste mês.', 8.5, { cor: TEXTO });
    y += 10;
  }
  if (!f.equipamentos.length) escrever('Nenhuma medida pedida neste mês.', 9.5, { cor: TEXTO, depois: 10 });

  for (const l of f.listas) {
    caber(50);
    escrever(l.titulo, 11.5, { forte: true, depois: 4 });
    for (const x of l.linhas) {
      caber(altura(x.nome, largura, 9, true) + altura(x.texto, largura, 9) + 8);
      risco();
      escrever(x.nome, 9, { forte: true, depois: 1 });
      escrever(x.texto, 9, { cor: TEXTO, depois: 5 });
    }
    y += 8;
  }
}

/** "Medidas da cozinha - janeiro de 2027 - Loja Centro.pdf". */
export const nomeDoArquivo = (f: FolhaDoMes): string => `${f.titulo.replace(':', ' -')} - ${f.loja}`.replace(/[\\/:*?"<>|]/g, '-').slice(0, 120) + '.pdf';
