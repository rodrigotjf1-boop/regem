import { zip } from './zip';

// Escritor MÍNIMO de planilha (Excel .xlsx e CSV), sem dependência externa — o par do leitor
// `modules/cliente/ler-xlsx.ts`. A 1ª linha de cada folha é o cabeçalho (sai em negrito).
// Texto vai DENTRO da célula (`inlineStr`), número vai como número: o Excel soma e ordena.

export type Celula = string | number | null | undefined;
/** Dinheiro em centavos inteiros: na folha, o número com duas casas. */
export type Dinheiro = { centavos: number };
export type Folha = { nome: string; linhas: readonly (readonly (Celula | Dinheiro)[])[]; larguras?: readonly number[] };

// ── XLSX ──────────────────────────────────────────────────────────────────────────────────
// Caractere de controle não existe em XML 1.0: o Excel recusa o arquivo inteiro por um só.
// eslint-disable-next-line no-control-regex
const SEM_CONTROLE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g;
const xml = (s: string) =>
  s
    .replace(SEM_CONTROLE, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

function coluna(i: number): string {
  let s = '';
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

const CABECALHO_XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

const ehDinheiro = (v: Celula | Dinheiro): v is Dinheiro => typeof v === 'object' && v !== null;

/** O nome da folha como o Excel aceita: sem os sinais que ele recusa, até 31 letras e sem repetir o de outra (ele não olha a caixa). */
function nomesDasFolhas(folhas: readonly Folha[]): string[] {
  const usados = new Set<string>();
  return folhas.map((f) => {
    const limpo = f.nome.replace(/[[\]:*?/\\]/g, ' ').replace(/^'|'$/g, ' ');
    let nome = limpo.slice(0, 31);
    for (let i = 2; usados.has(nome.toLowerCase()); i++) nome = `${limpo.slice(0, 31 - ` (${i})`.length)} (${i})`;
    usados.add(nome.toLowerCase());
    return nome;
  });
}

/** As células de uma folha, com a largura das colunas. */
function corpoDaFolha(f: Folha): string {
  const corpo = f.linhas
    .map((linha, r) => {
      const celulas = linha
        .map((v, c) => {
          const ref = `${coluna(c)}${r + 1}`;
          const estilo = r === 0 ? ' s="1"' : '';
          if (v === null || v === undefined || v === '') return '';
          if (ehDinheiro(v)) return Number.isSafeInteger(v.centavos) ? `<c r="${ref}" s="2"><v>${(v.centavos / 100).toFixed(2)}</v></c>` : '';
          if (typeof v === 'number')
            return Number.isFinite(v) ? `<c r="${ref}"${estilo}><v>${v}</v></c>` : '';
          return `<c r="${ref}"${estilo} t="inlineStr"><is><t xml:space="preserve">${xml(v)}</t></is></c>`;
        })
        .join('');
      return `<row r="${r + 1}">${celulas}</row>`;
    })
    .join('');
  const cols = f.larguras?.length
    ? `<cols>${f.larguras
        .map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`)
        .join('')}</cols>`
    : '';
  return `${cols}<sheetData>${corpo}</sheetData>`;
}

/** Monta um .xlsx de uma planilha. `linhas[0]` é o cabeçalho. `larguras` em caracteres. */
export function escreverXlsx(
  linhas: Celula[][],
  opts: { planilha?: string; larguras?: number[] } = {},
): Buffer {
  return escreverXlsxComFolhas([{ nome: opts.planilha ?? 'Planilha', linhas, larguras: opts.larguras }]);
}

/** Um .xlsx com uma folha por assunto, na ordem em que chegam. */
export function escreverXlsxComFolhas(folhas: readonly Folha[]): Buffer {
  const nomes = nomesDasFolhas(folhas);
  const comDinheiro = folhas.some((f) => f.linhas.some((l) => l.some(ehDinheiro)));
  return zip([
    {
      nome: '[Content_Types].xml',
      conteudo:
        CABECALHO_XML +
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
        folhas
          .map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`)
          .join('') +
        '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
        '</Types>',
    },
    {
      nome: '_rels/.rels',
      conteudo:
        CABECALHO_XML +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        `<Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/>` +
        '</Relationships>',
    },
    {
      nome: 'xl/workbook.xml',
      conteudo:
        CABECALHO_XML +
        `<workbook xmlns="${NS}" xmlns:r="${REL}">` +
        `<sheets>${nomes.map((n, i) => `<sheet name="${xml(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets>` +
        '</workbook>',
    },
    {
      nome: 'xl/_rels/workbook.xml.rels',
      conteudo:
        CABECALHO_XML +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        folhas.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${REL}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('') +
        `<Relationship Id="rId${folhas.length + 1}" Type="${REL}/styles" Target="styles.xml"/>` +
        '</Relationships>',
    },
    {
      // Os estilos de célula: 0 = normal, 1 = negrito (cabeçalho) e, na planilha com dinheiro, 2 = duas casas com o ponto do milhar.
      nome: 'xl/styles.xml',
      conteudo:
        CABECALHO_XML +
        `<styleSheet xmlns="${NS}">` +
        '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>' +
        '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
        '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
        '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
        `<cellXfs count="${comDinheiro ? 3 : 2}"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>` +
        `<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>${comDinheiro ? '<xf numFmtId="4" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' : ''}</cellXfs>` +
        '</styleSheet>',
    },
    ...folhas.map((f, i) => ({
      nome: `xl/worksheets/sheet${i + 1}.xml`,
      conteudo: CABECALHO_XML + `<worksheet xmlns="${NS}">${corpoDaFolha(f)}</worksheet>`,
    })),
  ]);
}

// ── CSV ───────────────────────────────────────────────────────────────────────────────────
// Como o Excel em português abre com dois cliques: `;` de separador, vírgula decimal, BOM para
// os acentos e CRLF. Texto que começa com = + - @ ganha um apóstrofo na frente: sem ele o
// Excel EXECUTA o texto como fórmula (injeção por CSV) — nome de produto é dado digitado.
export function escreverCsv(linhas: Celula[][]): Buffer {
  const campo = (v: Celula): string => {
    if (v === null || v === undefined) return '';
    if (typeof v === 'number') return Number.isFinite(v) ? String(v).replace('.', ',') : '';
    const texto = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
    return /[";\r\n]/.test(texto) ? `"${texto.replace(/"/g, '""')}"` : texto;
  };
  const texto = linhas.map((l) => l.map(campo).join(';')).join('\r\n') + '\r\n';
  return Buffer.from('﻿' + texto, 'utf8');
}
