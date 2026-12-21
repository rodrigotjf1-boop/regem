import { cnpjLimpo, FORMA_DO_CNPJ } from '../../common/cnpj';
import type { Deficiencia, Dependente } from '../admissao/dados-do-link';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A MONTAGEM DO S-2190 E DO S-2200 (frente 2 da contratação, mig 585; protótipo `mockups/regem-contratacao-intermitente.html`,
// aba "eSocial"). Só texto: nada de banco nem de rede aqui — quem chama traz os dados lidos e o XML sai numa linha só (o MOD
// v1.16, item 7.9.10, pede o XML sem caracteres de formatação), sem a declaração `<?xml …?>` (o evento vai dentro do lote).
//
// Fontes (leiaute S-1.3 até a NT 08/2026; os XSD em `xsd/`, hashes conferidos com a prova de 15/12/2026):
//   • XSD `evtAdmPrelim.xsd` (S-2190) e `evtAdmissao.xsd` (S-2200), `tipos.xsd` — a ordem e o formato de cada campo;
//   • MOD v1.16, item 8.3 — o Id do evento: "ID" + tipo de inscrição + inscrição em 14 posições (a raiz do CNPJ completada com
//     zeros à direita) + AAAAMMDDhhmmss + sequencial de 5 = 36 posições
//     (https://www.gov.br/esocial/pt-br/documentacao-tecnica/manuais/996775-manualorientacaodesenvolvedoresocialv1-16.pdf);
//   • MOS S-1.3 (consolidada até a NO 13/2026), S-2200, itens 17.1–17.2 — o intermitente: tpRegJor 1, sem qtdHrsSem, tpJornada
//     9 com a condição de intermitente no dscJorn, vrSalFx = o valor da hora e undSalFixo 1 (por hora); itens 10.10–10.11 — a
//     jornada a partir de 16/12/2026 (12x36 = código 2; os códigos 13 a 18 para as duas folgas da semana; 12x36 diurno com
//     intervalo = 38,5 horas por semana)
//     (https://www.gov.br/esocial/pt-br/documentacao-tecnica/manuais/mos-s-1-3-consolidada-ate-a-no-s-1-3-13-2026.pdf);
//   • Tabela 01 do eSocial (categorias): 111 = "Empregado - contrato de trabalho intermitente"
//     (https://www.gov.br/esocial/pt-br/documentacao-tecnica/manuais/leiautes-do-esocial-v2-5-anexo-i-tabelas-nt-19-2020.pdf);
//     101 = "Empregado - Geral" (a CLT por prazo indeterminado) [confirmar o código na Tabela 01 do leiaute S-1.3 vigente].

export type Evento = 'S-2190' | 'S-2200';
export type Ambiente = 'producao' | 'restrita';
export type VinculoDoRegistro = 'intermitente' | 'clt_12x36' | 'clt_5x2';

export const EVENTOS: readonly Evento[] = ['S-2190', 'S-2200'];

export const NS_EVENTO: Record<Evento, string> = {
  'S-2190': 'http://www.esocial.gov.br/schema/evt/evtAdmPrelim/v_S_01_03_00',
  'S-2200': 'http://www.esocial.gov.br/schema/evt/evtAdmissao/v_S_01_03_00',
};

/** O nome de cada registro para o dono (o protótipo). */
export const NOME_DO_EVENTO: Record<Evento, string> = {
  'S-2190': 'o registro preliminar (S-2190)',
  'S-2200': 'a admissão (S-2200)',
};

/** A versão do programa que gera o evento (TS_verProc: 1 a 20 letras). */
export const VERSAO_DO_PROCESSO = 'REGEM-ESOCIAL-1.0';

/** A categoria do trabalhador (Tabela 01): 111 no intermitente, 101 na CLT de prazo indeterminado. */
export function categoriaDoVinculo(v: VinculoDoRegistro): '111' | '101' {
  return v === 'intermitente' ? '111' : '101';
}

// ── XML ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
// O texto vem da pessoa (nome, rua): os caracteres de controle saem (o XML 1.0 não os aceita) e as quebras viram espaço (o
// evento vai numa linha só); `&`, `<` e `>` são escapados.
export function textoDoXml(s: unknown): string {
  return String(s ?? '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/** Um elemento: filhos em lista = elemento composto; texto = folha; nulo/vazio = o campo não vai (opcional). */
export function el(nome: string, filhos: string | number | null | undefined | Array<string>): string {
  if (filhos === undefined || filhos === null) return '';
  if (Array.isArray(filhos)) return `<${nome}>${filhos.join('')}</${nome}>`;
  const t = String(filhos);
  if (t === '') return '';
  return `<${nome}>${textoDoXml(t)}</${nome}>`;
}

/** Corta e limpa um texto para caber no campo (os espaços das pontas saem). */
function cabe(s: unknown, max: number): string | null {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t ? t.slice(0, max) : null;
}

/** Centavos → o valor do eSocial (TS_valorMonetario: ponto, 2 casas). */
export function valorDoEsocial(centavos: number): string {
  return (Math.round(centavos) / 100).toFixed(2);
}

// ── O Id do evento (MOD 8.3) ───────────────────────────────────────────────────────────────────────────────────────────────
/** AAAAMMDDhhmmss no fuso de Brasília (a hora do empregador). */
export function carimboDoId(quando: Date): string {
  const p = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  })
    .formatToParts(quando)
    .reduce((a: Record<string, string>, x) => ((a[x.type] = x.value), a), {});
  return `${p.year}${p.month}${p.day}${p.hour}${p.minute}${p.second}`;
}

/** A forma do Id (TS_Id e `ck_esocial_envio_id_evento`). */
export const FORMA_DO_ID = /^ID[12][0-9A-Z]{12}[0-9]{21}$/;

/** O Id: "ID" + 1 (CNPJ) + a raiz do CNPJ do empregador completada com zeros até 14 + o carimbo + o sequencial de 5. */
export function idDoEvento(cnpjDoEmpregador: string, quando: Date, sequencial: number): string {
  const raiz = cnpjLimpo(cnpjDoEmpregador).slice(0, 8);
  if (!/^[0-9A-Z]{8}$/.test(raiz)) throw new Error('CNPJ do empregador fora da forma');
  const seq = Math.trunc(sequencial);
  if (!(seq >= 1 && seq <= 99999)) throw new Error('sequencial do Id fora de 1 a 99999');
  const id = `ID1${raiz.padEnd(14, '0')}${carimboDoId(quando)}${String(seq).padStart(5, '0')}`;
  if (id.length !== 36 || !FORMA_DO_ID.test(id)) throw new Error('Id do evento fora da regra');
  return id;
}

// ── A jornada (horContratual) ──────────────────────────────────────────────────────────────────────────────────────────────
export interface JornadaDaVaga {
  escala: '5x2' | '12x36';
  dias: string[]; // 5x2: os 5 dias de trabalho ('seg' … 'dom'); 12x36: vazio
  entrada: string; // HH:MM
  saida: string; // HH:MM
  intervaloMin: number;
  intervaloPago: boolean;
}

export interface HorarioContratual {
  qtdHrsSem: string | null;
  tpJornada: string;
  tmpParc: '0';
  horNoturno: 'S' | 'N' | null;
  dscJorn: string;
  /** Para o resumo que o gerente confere ("intermitente, sem horas por semana"). */
  resumo: string;
}

const DIAS = ['seg', 'ter', 'qua', 'qui', 'sex', 'sab', 'dom'];
const minutosDe = (hhmm: string): number | null => {
  const m = /^(\d{2}):(\d{2})$/.exec(String(hhmm ?? ''));
  if (!m) return null;
  const h = Number(m[1]);
  const mi = Number(m[2]);
  return h < 24 && mi < 60 ? h * 60 + mi : null;
};

/** O turno passa, no todo ou em parte, pelas 22h às 5h (o horário noturno urbano — CLT, art. 73, § 2º)? */
export function temHorarioNoturno(entrada: string, saida: string): boolean {
  const ini = minutosDe(entrada);
  const fim0 = minutosDe(saida);
  if (ini === null || fim0 === null) return false;
  const fim = fim0 <= ini ? fim0 + 1440 : fim0;
  // As janelas noturnas numa linha de dois dias: 0h–5h, 22h–29h (5h do dia seguinte) e 46h–48h.
  const janelas: Array<[number, number]> = [
    [0, 300],
    [1320, 1740],
    [2760, 2880],
  ];
  return janelas.some(([a, b]) => ini < b && fim > a);
}

/** As horas da semana com 2 casas (TS_qtdHrsSem: até 99,99). */
function horasPorSemana(minutos: number): string {
  return (Math.round((minutos / 60) * 100) / 100).toFixed(2).replace(/\.00$/, '').replace(/(\.\d)0$/, '$1');
}

/**
 * O horário contratual do S-2200. Intermitente: tpJornada 9, sem horas por semana, tmpParc 0 (o XSD pede o campo) e a
 * condição de intermitente no dscJorn (MOS, S-2200, 17.1). CLT, pela vaga (mig 581): 12x36 = código 2 com as horas da
 * semana = as horas trabalhadas do plantão × 3,5 (o exemplo do MOS 10.11: 12x36 com intervalo = 38,5); 5x2 = 5 × as horas
 * do dia, código 13 quando uma das duas folgas é o domingo e 18 quando nenhuma é (dias fixos da vaga) [confirmar com a
 * contabilidade: no comércio, o domingo de folga periódico (Lei 10.101/2000, art. 6º, parágrafo único) pode pedir o 16].
 * Sem a vaga, a CLT não monta (nulo): quem chama põe "a jornada da vaga" no que falta.
 */
export function horarioContratual(vinculo: VinculoDoRegistro, jornada: JornadaDaVaga | null): HorarioContratual | null {
  if (vinculo === 'intermitente')
    return {
      qtdHrsSem: null,
      tpJornada: '9',
      tmpParc: '0',
      horNoturno: null,
      dscJorn:
        'Contrato de trabalho intermitente (art. 452-A da CLT): sem jornada fixa; os dias e os horários são definidos em cada convocação.',
      resumo: 'intermitente, sem horas por semana',
    };
  if (!jornada) return null;
  const ini = minutosDe(jornada.entrada);
  const fim = minutosDe(jornada.saida);
  if (ini === null || fim === null || ini === fim) return null;
  const duracao = (fim - ini + 1440) % 1440;
  const intervalo = Math.max(0, Math.trunc(Number(jornada.intervaloMin) || 0));
  const trabalhado = duracao - (jornada.intervaloPago ? 0 : intervalo);
  if (trabalhado <= 0) return null;
  const noturno = temHorarioNoturno(jornada.entrada, jornada.saida) ? 'S' : 'N';
  const horario = `das ${jornada.entrada} às ${jornada.saida}, com ${intervalo} minutos de intervalo${jornada.intervaloPago ? ' pago' : ''}`;
  if (vinculo === 'clt_12x36') {
    if (jornada.escala !== '12x36') return null;
    const semana = horasPorSemana(trabalhado * 3.5);
    return {
      qtdHrsSem: semana,
      tpJornada: '2',
      tmpParc: '0',
      horNoturno: noturno,
      dscJorn: `Escala 12x36 (12 horas de trabalho e 36 de descanso), ${horario}.`,
      resumo: `12x36, ${semana.replace('.', ',')} horas por semana`,
    };
  }
  if (jornada.escala !== '5x2') return null;
  const dias = DIAS.filter((d) => jornada.dias.includes(d));
  if (dias.length !== 5) return null;
  const folgas = DIAS.filter((d) => !dias.includes(d));
  const semana = horasPorSemana(trabalhado * 5);
  return {
    qtdHrsSem: semana,
    tpJornada: folgas.includes('dom') ? '13' : '18',
    tmpParc: '0',
    horNoturno: noturno,
    dscJorn: `Escala 5x2: trabalho de ${dias.join(', ')} e folga de ${folgas.join(' e ')}, ${horario}.`,
    resumo: `5x2, ${semana.replace('.', ',')} horas por semana`,
  };
}

// ── Os dados de entrada ────────────────────────────────────────────────────────────────────────────────────────────────────
export interface EnderecoDoRegistro {
  cep: string | null;
  logradouro: string | null;
  numero: string | null;
  complemento: string | null;
  bairro: string | null;
  codMunicipio: string | null;
  uf: string | null;
}

export interface PessoaDoRegistro {
  cpf: string | null;
  nascimento: string | null; // YYYY-MM-DD
  nomeCivil: string | null;
  nomeSocial: string | null;
  sexo: string | null; // 'M' | 'F'
  racaCor: number | null;
  grauInstr: string | null;
  estadoCivil: number | null;
  paisNascimento: string | null;
  paisNacionalidade: string | null;
  endereco: EnderecoDoRegistro;
  deficiencia: unknown; // jsonb: nulo = não informou, {} = não tem
  dependentes: unknown; // jsonb: lista
}

export interface DadosDoRegistro {
  ambiente: Ambiente;
  vinculo: VinculoDoRegistro;
  cnpjDaLoja: string; // 14 posições: o empregador (a raiz) e o local de trabalho
  matricula: string;
  dataInicio: string; // YYYY-MM-DD — dtAdm
  cbo: string;
  nomeCargo: string;
  /** Centavos: o valor da hora no intermitente, o salário do mês na CLT. */
  valorCentavos: number;
  cnpjSindicato: string | null;
  jornada: JornadaDaVaga | null;
  pessoa: PessoaDoRegistro;
  /**
   * O último dia do 1º prazo da experiência (AAAA-MM-DD; `contrato/experiencia.ts`), ou nulo = contrato sem prazo. Com ele, o
   * S-2190 e o S-2200 vão com `tpContr` 2 e o `dtTerm`; o S-2200 também com `clauAssec` "N" (o contrato não tem a cláusula do
   * art. 481 da CLT). A prorrogação vai depois pelo S-2206, com a contabilidade (CI-21).
   */
  fimDaExperiencia: string | null;
}

const ideEvento = (ambiente: Ambiente) =>
  el('ideEvento', [
    el('indRetif', '1'),
    el('tpAmb', ambiente === 'producao' ? '1' : '2'),
    el('procEmi', '1'),
    el('verProc', VERSAO_DO_PROCESSO),
  ]);

const ideEmpregador = (cnpjDaLoja: string) =>
  el('ideEmpregador', [el('tpInsc', '1'), el('nrInsc', cnpjLimpo(cnpjDaLoja).slice(0, 8))]);

/** A unidade do salário fixo: 1 por hora (intermitente), 5 por mês (CLT). */
const unidadeDoSalario = (v: VinculoDoRegistro) => (v === 'intermitente' ? '1' : '5');

/** O S-2190 — o registro preliminar (evtAdmPrelim). */
export function montarS2190(d: DadosDoRegistro, id: string): string {
  return (
    `<eSocial xmlns="${NS_EVENTO['S-2190']}"><evtAdmPrelim Id="${id}">` +
    ideEvento(d.ambiente) +
    ideEmpregador(d.cnpjDaLoja) +
    el('infoRegPrelim', [
      el('cpfTrab', d.pessoa.cpf),
      el('dtNascto', d.pessoa.nascimento),
      el('dtAdm', d.dataInicio),
      el('matricula', cabe(d.matricula, 30)),
      el('codCateg', categoriaDoVinculo(d.vinculo)),
      el('natAtividade', '1'),
      el('infoRegCTPS', [
        el('CBOCargo', d.cbo),
        el('vrSalFx', valorDoEsocial(d.valorCentavos)),
        el('undSalFixo', unidadeDoSalario(d.vinculo)),
        el('tpContr', d.fimDaExperiencia ? '2' : '1'),
        el('dtTerm', d.fimDaExperiencia),
      ]),
    ]) +
    '</evtAdmPrelim></eSocial>'
  );
}

// A deficiência e os dependentes chegam EXATAMENTE como a página do link grava (`admissao/dados-do-link.ts`, os tipos
// `Deficiencia` e `Dependente`; colunas `deficiencia` e `dependentes` da mig 583): as chaves de lá, os booleanos `true`. Nada de
// ler outro nome ou "S"/"sim" — chave diferente é defeito de quem gravou, e a régua é uma só (V74).
const simNao = (v: unknown) => (v === true ? 'S' : 'N');
const textoOuNulo = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null);

/** Os tipos de deficiência, na ordem do XSD: o campo do eSocial e a chave que a página do link grava. */
export const DEFICIENCIAS_DO_ESOCIAL = [
  ['defFisica', 'fisica'],
  ['defVisual', 'visual'],
  ['defAuditiva', 'auditiva'],
  ['defMental', 'mental'],
  ['defIntelectual', 'intelectual'],
  ['reabReadap', 'reabilitado'],
] as const satisfies readonly (readonly [string, keyof Deficiencia])[];

/** A deficiência (infoDeficiencia): só vai quando alguma está marcada; nulo ou `{}` = o grupo não vai. */
export function grupoDaDeficiencia(def: unknown): string {
  if (!def || typeof def !== 'object' || Array.isArray(def)) return '';
  const o = def as Partial<Deficiencia>;
  if (!DEFICIENCIAS_DO_ESOCIAL.some(([, chave]) => o[chave] === true)) return '';
  // O infoCota NÃO vai: o leiaute manda não informar para admissão de 26/10/2026 em diante.
  return el('infoDeficiencia', [
    ...DEFICIENCIAS_DO_ESOCIAL.map(([campo, chave]) => el(campo, simNao(o[chave]))),
    el('observacao', cabe(textoOuNulo(o.observacao), 255)),
  ]);
}

/**
 * Os dependentes (até 99), na ordem do XSD: tpDep, nmDep, dtNascto, cpfDep, depIRRF, depSF, incTrab (obrigatório no RGPS —
 * o `tpRegPrev` aqui é sempre 1) e descrDep (obrigatória e exclusiva do tipo 99). O `sexoDep` é só do regime próprio (não
 * vai). A linha sem nome ou sem nascimento fica de fora.
 */
export function grupoDosDependentes(lista: unknown): string {
  if (!Array.isArray(lista)) return '';
  return lista
    .slice(0, 99)
    .map((linha: unknown) => {
      if (!linha || typeof linha !== 'object' || Array.isArray(linha)) return '';
      const x = linha as Partial<Dependente>;
      const nome = cabe(textoOuNulo(x.nome), 70);
      const nasc = typeof x.nascimento === 'string' ? x.nascimento : '';
      if (!nome || !/^\d{4}-\d{2}-\d{2}$/.test(nasc)) return '';
      const tipo = typeof x.tipo === 'string' && /^\d{2}$/.test(x.tipo) ? x.tipo : null;
      const cpf = typeof x.cpf === 'string' && /^\d{11}$/.test(x.cpf) ? x.cpf : null;
      return el('dependente', [
        el('tpDep', tipo),
        el('nmDep', nome),
        el('dtNascto', nasc),
        el('cpfDep', cpf),
        el('depIRRF', simNao(x.irrf)),
        el('depSF', simNao(x.salarioFamilia)),
        el('incTrab', simNao(x.incapaz)),
        el('descrDep', tipo === '99' ? cabe(textoOuNulo(x.descricao), 100) : null),
      ]);
    })
    .join('');
}

/** O S-2200 — a admissão (evtAdmissao). */
export function montarS2200(d: DadosDoRegistro, id: string): string {
  const p = d.pessoa;
  const e = p.endereco;
  const hor = horarioContratual(d.vinculo, d.jornada);
  if (!hor) throw new Error('a jornada da vaga não monta o horário contratual');
  return (
    `<eSocial xmlns="${NS_EVENTO['S-2200']}"><evtAdmissao Id="${id}">` +
    ideEvento(d.ambiente) +
    ideEmpregador(d.cnpjDaLoja) +
    el('trabalhador', [
      el('cpfTrab', p.cpf),
      el('nmTrab', cabe(p.nomeCivil, 70)),
      el('sexo', p.sexo),
      el('racaCor', p.racaCor === null ? null : String(p.racaCor)),
      el('estCiv', p.estadoCivil === null ? null : String(p.estadoCivil)),
      el('grauInstr', p.grauInstr),
      el('nmSoc', cabe(p.nomeSocial, 70)),
      el('nascimento', [el('dtNascto', p.nascimento), el('paisNascto', p.paisNascimento), el('paisNac', p.paisNacionalidade)]),
      el('endereco', [
        el('brasil', [
          el('dscLograd', cabe(e.logradouro, 100)),
          el('nrLograd', cabe(e.numero, 10) ?? 'S/N'),
          el('complemento', cabe(e.complemento, 30)),
          el('bairro', cabe(e.bairro, 90)),
          el('cep', e.cep),
          el('codMunic', e.codMunicipio),
          el('uf', e.uf),
        ]),
      ]),
      grupoDaDeficiencia(p.deficiencia),
      grupoDosDependentes(p.dependentes),
    ]) +
    el('vinculo', [
      el('matricula', cabe(d.matricula, 30)),
      el('tpRegTrab', '1'),
      el('tpRegPrev', '1'),
      el('cadIni', 'N'),
      el('infoRegimeTrab', [
        el('infoCeletista', [
          el('dtAdm', d.dataInicio),
          el('tpAdmissao', '1'),
          el('indAdmissao', '1'),
          el('tpRegJor', '1'),
          el('natAtividade', '1'),
          el('cnpjSindCategProf', d.cnpjSindicato ? cnpjLimpo(d.cnpjSindicato) : null),
        ]),
      ]),
      el('infoContrato', [
        el('nmCargo', cabe(d.nomeCargo, 100)),
        el('CBOCargo', d.cbo),
        el('codCateg', categoriaDoVinculo(d.vinculo)),
        el('remuneracao', [el('vrSalFx', valorDoEsocial(d.valorCentavos)), el('undSalFixo', unidadeDoSalario(d.vinculo))]),
        el(
          'duracao',
          d.fimDaExperiencia
            ? [el('tpContr', '2'), el('dtTerm', d.fimDaExperiencia), el('clauAssec', 'N')]
            : [el('tpContr', '1')],
        ),
        el('localTrabalho', [el('localTrabGeral', [el('tpInsc', '1'), el('nrInsc', cnpjLimpo(d.cnpjDaLoja))])]),
        el('horContratual', [
          el('qtdHrsSem', hor.qtdHrsSem),
          el('tpJornada', hor.tpJornada),
          el('tmpParc', hor.tmpParc),
          el('horNoturno', hor.horNoturno),
          el('dscJorn', hor.dscJorn),
        ]),
      ]),
    ]) +
    '</evtAdmissao></eSocial>'
  );
}

/** Monta o evento pedido. */
export function montarEvento(evento: Evento, d: DadosDoRegistro, id: string): string {
  return evento === 'S-2190' ? montarS2190(d, id) : montarS2200(d, id);
}

/** O CNPJ serve de empregador/estabelecimento? (a forma; os dígitos quem confere é o `cnpjValido` ao gravar). */
export const cnpjNaForma = (c: unknown) => FORMA_DO_CNPJ.test(cnpjLimpo(c));
