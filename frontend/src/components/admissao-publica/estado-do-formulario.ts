// O FORMULÁRIO DO LINK SEGURO DA ADMISSÃO — a parte sem tela (o `npm run check:admissao-publica` roda sem navegador): o estado
// dos campos, os passos de cada vínculo, a conferência de cada passo (a mesma régua do servidor, `backend/src/modules/
// admissao/dados-do-link.ts` — a página avisa cedo, o servidor é quem garante), o corpo que vai no "Mandar tudo para a loja"
// e de qual passo é cada campo que o servidor recusar. Os nomes dos campos são os do servidor (o `campo` da recusa).
import { cpfValido } from '@/lib/br';
import { lerValorDigitado } from '@/lib/valor-digitado';
import type { ConducaoDoLink, CorpoDoLink, DependenteDoLink, TipoDaChavePix, VinculoDaAdmissao } from '@/lib/api-admissao-publica';

export type Passo = 'dados' | 'documento' | 'pix' | 'termo';
export type Erros = Record<string, string>;

/** Os passos do protótipo: 4 no intermitente; na CLT a chave Pix some (o salário sai pela folha) e são 3. */
export function passosDo(vinculo: VinculoDaAdmissao | null): Passo[] {
  return vinculo === 'intermitente' ? ['dados', 'documento', 'pix', 'termo'] : ['dados', 'documento', 'termo'];
}

export const TITULO_DO_PASSO: Record<Passo, string> = {
  dados: 'seus dados',
  documento: 'documento',
  pix: 'chave Pix',
  termo: 'opcional',
};

// ── as listas (códigos do eSocial, S-1.3, conferidos no XSD) ────────────────────────────────────────────────────────
/** racaCor (1–5). O 6 ("Não informado") o eSocial recusa no trabalhador. */
export const RACAS: Array<[string, string]> = [
  ['1', 'Branca'],
  ['2', 'Preta'],
  ['3', 'Parda'],
  ['4', 'Amarela'],
  ['5', 'Indígena'],
];
/** grauInstr ('01'–'12'). */
export const ESCOLARIDADES: Array<[string, string]> = [
  ['01', 'Não sei ler nem escrever'],
  ['02', 'Até o 5º ano, sem terminar'],
  ['03', '5º ano completo'],
  ['04', 'Do 6º ao 9º ano, sem terminar'],
  ['05', 'Ensino fundamental completo'],
  ['06', 'Ensino médio incompleto'],
  ['07', 'Ensino médio completo'],
  ['08', 'Superior incompleto'],
  ['09', 'Superior completo'],
  ['10', 'Pós-graduação'],
  ['11', 'Mestrado'],
  ['12', 'Doutorado'],
];
/** estCiv (1–5). O eSocial não tem "União estável" (o protótipo tinha): os 5 e "Prefiro não dizer". */
export const ESTADOS_CIVIS: Array<[string, string]> = [
  ['1', 'Solteiro(a)'],
  ['2', 'Casado(a)'],
  ['3', 'Divorciado(a)'],
  ['4', 'Separado(a)'],
  ['5', 'Viúvo(a)'],
];
export const UFS = [
  'AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG', 'PA', 'PB', 'PR', 'PE', 'PI',
  'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO',
];
/** Os tipos de deficiência (`infoDeficiencia`). */
export const DEFICIENCIAS: Array<[TipoDeDeficiencia, string]> = [
  ['fisica', 'Física'],
  ['visual', 'Visual'],
  ['auditiva', 'Auditiva'],
  ['mental', 'Mental'],
  ['intelectual', 'Intelectual'],
  ['reabilitado', 'Reabilitado(a) ou readaptado(a)'],
];
/** O tipo do dependente (Tabela 07): só os três conferidos [confirmar com a contabilidade os outros]. */
export const TIPOS_DE_DEPENDENTE: Array<[DependenteDoLink['tipo'], string]> = [
  ['01', 'Cônjuge'],
  ['03', 'Filho(a) ou enteado(a)'],
  ['99', 'Outra pessoa (agregado)'],
];
export const MEIOS_DO_VT = ['ônibus', 'metrô', 'trem', 'barca', 'VLT ou BRT'] as const;
// Como a pessoa vai até a loja (CV-14): com as vagas em ordem, a conversa do WhatsApp não pergunta mais isto antes da
// entrevista; a página pergunta aqui, a quem já foi contratado e quer o vale. O servidor diz quando (`pedeConducao`).
export const TEMPOS_ATE_A_LOJA: Array<[ConducaoDoLink['tempo'], string]> = [
  ['ate_15', 'Até 15 min'],
  ['15_30', 'De 15 a 30 min'],
  ['30_60', 'De 30 min a 1 h'],
  ['mais_60', 'Mais de 1 h'],
];
export const QUANTAS_CONDUCOES: Array<[string, string]> = [
  ['1', '1'],
  ['2', '2'],
  ['3', '3'],
  ['4', '4 ou mais'],
];
export const VOLTA_A_NOITE: Array<[ConducaoDoLink['volta'], string]> = [
  ['tem', 'Tenho'],
  ['nao_tem', 'Não tenho'],
  ['nao_sei', 'Não sei'],
];
/** O maior gasto de um dia, em centavos (o teto do servidor). */
export const MAIOR_GASTO_DO_DIA = 50_000;
export const TIPOS_DA_CHAVE: Array<[TipoDaChavePix, string]> = [
  ['celular', 'Celular'],
  ['cpf', 'CPF'],
  ['email', 'E-mail'],
  ['aleatoria', 'Chave aleatória'],
];

export type TipoDeDeficiencia = 'fisica' | 'visual' | 'auditiva' | 'mental' | 'intelectual' | 'reabilitado';
export type SimOuNao = '' | 'nao' | 'sim';

export type DependenteNoFormulario = {
  /** Só para a lista da tela (a chave do React e os ids dos campos) — não vai ao servidor. */
  chave: number;
  tipo: '' | DependenteDoLink['tipo'];
  nome: string;
  nascimento: string;
  cpf: string;
  descricao: string;
  irrf: boolean;
  salarioFamilia: boolean;
  incapaz: boolean;
};

export type Formulario = {
  cpf: string;
  /** O PIS (frente 3 da contratação): opcional; o servidor o pede só com o relógio REP-C da Portaria 1.510 na loja. O campo
   *  fica ao lado do CPF (`passo-dados.tsx`); vazio, vai `null`. */
  pis: string;
  nomeCivil: string;
  nomeSocial: string;
  sexo: '' | 'M' | 'F';
  nascimento: string;
  racaCor: string;
  grauInstr: string;
  estadoCivil: string;
  cep: string;
  /** O código do município que o CEP trouxe (vazio = o CEP não foi achado). */
  ibge: string;
  logradouro: string;
  numero: string;
  complemento: string;
  bairro: string;
  cidade: string;
  uf: string;
  temDeficiencia: SimOuNao;
  deficiencias: TipoDeDeficiencia[];
  observacaoDeficiencia: string;
  temDependentes: SimOuNao;
  dependentes: DependenteNoFormulario[];
  vt: '' | 'quer' | 'nao';
  vtMeios: string[];
  /** Só com `pedeConducao`: o tempo, quantas conduções, o gasto do dia (como a pessoa digita) e a volta à noite. */
  vtTempo: '' | ConducaoDoLink['tempo'];
  vtConducoes: string;
  vtGasto: string;
  vtVolta: '' | ConducaoDoLink['volta'];
  pixTipo: '' | TipoDaChavePix;
  pixChave: string;
  pixConsentimento: boolean;
  termo: '' | 'quero' | 'nao';
};

export function formularioVazio(): Formulario {
  return {
    cpf: '', pis: '', nomeCivil: '', nomeSocial: '', sexo: '', nascimento: '', racaCor: '', grauInstr: '', estadoCivil: '',
    cep: '', ibge: '', logradouro: '', numero: '', complemento: '', bairro: '', cidade: '', uf: '',
    temDeficiencia: '', deficiencias: [], observacaoDeficiencia: '',
    temDependentes: '', dependentes: [],
    vt: '', vtMeios: [], vtTempo: '', vtConducoes: '', vtGasto: '', vtVolta: '',
    pixTipo: '', pixChave: '', pixConsentimento: false,
    termo: '',
  };
}

export function dependenteVazio(chave: number): DependenteNoFormulario {
  return { chave, tipo: '', nome: '', nascimento: '', cpf: '', descricao: '', irrf: false, salarioFamilia: false, incapaz: false };
}

// ── as contas ────────────────────────────────────────────────────────────────────────────────────────────────────────
const dig = (v: string) => String(v ?? '').replace(/\D/g, '');
const limpo = (v: string) => String(v ?? '').replace(/\s+/g, ' ').trim();

/** AAAA-MM-DD de um dia que existe (o 30/02 não). */
export function diaQueExiste(v: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const t = Date.parse(`${v}T00:00:00Z`);
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === v;
}

/** A idade em anos completos em `hoje` (as duas datas AAAA-MM-DD) — a mesma conta do servidor (`idadeEmAnos`). */
export function idadeEmAnos(nascimento: string, hoje: string): number {
  const [an, mn, dn] = nascimento.split('-').map(Number);
  const [ah, mh, dh] = hoje.split('-').map(Number);
  return ah - an - (mh < mn || (mh === mn && dh < dn) ? 1 : 0);
}

const CHAVE_ALEATORIA = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@]{1,64}@[^\s@]+\.[^\s@]{2,}$/;

/** O celular da chave Pix: DDD + 9 números começando por 9 (o +55 da frente sai). */
export function celularDaChave(v: string): string {
  let d = dig(v);
  if (d.length === 13 && d.startsWith('55')) d = d.slice(2);
  return d;
}

function nome(v: string, min: number, max: number): boolean {
  const t = limpo(v);
  return t.length >= min && t.length <= max;
}

function data(erros: Erros, campo: string, v: string, hoje: string, falta: string) {
  if (!v || !diaQueExiste(v)) erros[campo] = falta;
  else if (v < '1900-01-01' || v > hoje) erros[campo] = 'A data vai de 01/01/1900 até hoje.';
}

/** O gasto do dia em centavos; `null` = vazio, texto que não é valor, zero ou acima do teto do servidor. */
export function gastoEmCentavos(v: string): number | null {
  const lido = lerValorDigitado(v);
  if (lido === null || !Number.isFinite(lido)) return null;
  const centavos = Math.round(lido * 100);
  return centavos >= 1 && centavos <= MAIOR_GASTO_DO_DIA ? centavos : null;
}

/** A conferência do passo (antes do "Continuar" e do "Mandar tudo"): `{ campo: mensagem }`, vazio = pode seguir. */
export function errosDoPasso(
  passo: Passo,
  f: Formulario,
  ctx: { hoje: string; documentos: string[]; frenteEmPdf: boolean; pedeConducao?: boolean },
): Erros {
  const e: Erros = {};
  if (passo === 'dados') {
    if (!cpfValido(f.cpf)) e.cpf = 'O CPF não confere: confira os 11 números.';
    if (!nome(f.nomeCivil, 2, 70)) e.nomeCivil = 'Preencha o nome completo, como está no documento.';
    if (limpo(f.nomeSocial) && !nome(f.nomeSocial, 2, 70)) e.nomeSocial = 'O nome social tem de 2 a 70 letras.';
    if (!f.sexo) e.sexo = 'Escolha o sexo como está no documento.';
    data(e, 'nascimento', f.nascimento, ctx.hoje, 'Escolha a data de nascimento no calendário.');
    if (!e.nascimento && idadeEmAnos(f.nascimento, ctx.hoje) < 16) e.nascimento = 'A loja não pode contratar quem tem menos de 16 anos.';
    if (!f.racaCor) e.racaCor = 'Escolha a raça/cor (autodeclarada).';
    if (!f.grauInstr) e.grauInstr = 'Escolha até onde você estudou.';
    if (dig(f.cep).length !== 8) e['endereco.cep'] = 'O CEP tem 8 números.';
    else if (!/^\d{7}$/.test(f.ibge)) e['endereco.cep'] = 'Confira o CEP: não achei a cidade dele.';
    if (!nome(f.numero, 1, 10)) e['endereco.numero'] = 'Preencha o número (ou "S/N").';
    if (!nome(f.logradouro, 1, 100)) e['endereco.logradouro'] = 'Preencha a rua.';
    if (limpo(f.complemento).length > 30) e['endereco.complemento'] = 'O complemento tem até 30 letras.';
    if (limpo(f.bairro).length > 90) e['endereco.bairro'] = 'O bairro tem até 90 letras.';
    if (!e['endereco.cep'] && !nome(f.cidade, 1, 100)) e['endereco.cidade'] = 'Confira o CEP: falta a cidade.';
    if (!e['endereco.cep'] && !UFS.includes(f.uf)) e['endereco.uf'] = 'Confira o CEP: falta o estado.';
    if (!f.temDeficiencia) e.deficiencia = 'Responda se tem deficiência.';
    else if (f.temDeficiencia === 'sim' && !f.deficiencias.length) e.deficiencia = 'Marque pelo menos um tipo, ou responda "Não tenho".';
    if (limpo(f.observacaoDeficiencia).length > 255) e['deficiencia.observacao'] = 'A observação tem até 255 letras.';
    if (!f.temDependentes) e.dependentes = 'Responda se tem dependentes.';
    else if (f.temDependentes === 'sim') {
      if (!f.dependentes.length) e.dependentes = 'Preencha o dependente, ou responda "Não tenho".';
      f.dependentes.forEach((d, i) => {
        const onde = `dependentes.${i}`;
        if (!d.tipo) e[`${onde}.tipo`] = 'Escolha quem é o dependente.';
        if (!nome(d.nome, 2, 70)) e[`${onde}.nome`] = 'Preencha o nome do dependente.';
        data(e, `${onde}.nascimento`, d.nascimento, ctx.hoje, 'Escolha a data de nascimento do dependente.');
        if (dig(d.cpf) && !cpfValido(d.cpf)) e[`${onde}.cpf`] = 'O CPF do dependente não confere.';
        if (d.tipo === '99' && !nome(d.descricao, 1, 30)) e[`${onde}.descricao`] = 'Diga quem é (até 30 letras).';
      });
    }
    if (!f.vt) e['vt.quer'] = 'Responda se quer o vale-transporte.';
    else if (f.vt === 'quer' && !f.vtMeios.length) e['vt.meios'] = 'Marque o ônibus, o metrô ou o meio que você usa.';
    if (f.vt === 'quer' && ctx.pedeConducao) {
      if (!f.vtTempo) e['vt.conducao.tempo'] = 'Escolha quanto tempo leva até a loja.';
      if (!f.vtConducoes) e['vt.conducao.conducoes'] = 'Escolha quantas conduções você pega.';
      if (gastoEmCentavos(f.vtGasto) === null) e['vt.conducao.gastoCentavos'] = 'Diga quanto você gasta por dia para ir e voltar, até R$\u00a0500,00.';
      if (!f.vtVolta) e['vt.conducao.volta'] = 'Responda se tem transporte na volta, à noite.';
    }
  }
  if (passo === 'documento') {
    if (!ctx.documentos.includes('doc_frente')) e.documento = 'Mande a foto da frente do documento.';
    else if (!ctx.frenteEmPdf && !ctx.documentos.includes('doc_verso')) e.documento = 'Mande a foto do verso do documento.';
  }
  if (passo === 'pix') {
    if (!f.pixTipo) e['pix.tipo'] = 'Escolha o tipo da chave.';
    else if (!limpo(f.pixChave)) e['pix.chave'] = 'Informe a chave Pix.';
    else if (f.pixTipo === 'celular' && !/^[1-9][1-9]9\d{8}$/.test(celularDaChave(f.pixChave)))
      e['pix.chave'] = 'O celular da chave tem DDD e 9 números (o primeiro é 9).';
    else if (f.pixTipo === 'cpf' && !cpfValido(f.pixChave)) e['pix.chave'] = 'O CPF da chave não confere.';
    else if (f.pixTipo === 'cpf' && dig(f.pixChave) !== dig(f.cpf)) e['pix.chave'] = 'A chave tem de ser do seu CPF.';
    else if (f.pixTipo === 'email' && (limpo(f.pixChave).length > 77 || !EMAIL.test(limpo(f.pixChave))))
      e['pix.chave'] = 'O e-mail da chave não confere.';
    else if (f.pixTipo === 'aleatoria' && !CHAVE_ALEATORIA.test(limpo(f.pixChave)))
      e['pix.chave'] = 'A chave aleatória tem 32 letras e números, separados por 4 traços.';
    if (!f.pixConsentimento) e['pix.consentimento'] = 'Marque a autorização para a loja pagar por Pix nesta chave.';
  }
  if (passo === 'termo' && !f.termo) e.termoImagem = 'Escolha uma das duas respostas.';
  return e;
}

/** De qual passo é o campo que o servidor recusou (o `campo` do 400). */
export function passoDoCampo(campo: string | null): Passo {
  if (campo === 'documento') return 'documento';
  if (campo && (campo === 'pix' || campo.startsWith('pix.'))) return 'pix';
  if (campo === 'termoImagem') return 'termo';
  return 'dados';
}

/** O corpo do "Mandar tudo para a loja" — só os campos que o servidor lê; o Pix só no intermitente, e a condução só quando
 *  a página a pediu e a pessoa quer o vale. */
export function corpoDoEnvio(f: Formulario, vinculo: VinculoDaAdmissao | null, pedeConducao = false): CorpoDoLink {
  const opcional = (v: string) => limpo(v) || null;
  const deficiencia =
    f.temDeficiencia === 'sim'
      ? {
          fisica: f.deficiencias.includes('fisica'),
          visual: f.deficiencias.includes('visual'),
          auditiva: f.deficiencias.includes('auditiva'),
          mental: f.deficiencias.includes('mental'),
          intelectual: f.deficiencias.includes('intelectual'),
          reabilitado: f.deficiencias.includes('reabilitado'),
          ...(limpo(f.observacaoDeficiencia) ? { observacao: limpo(f.observacaoDeficiencia) } : {}),
        }
      : null;
  const dependentes: DependenteDoLink[] =
    f.temDependentes === 'sim'
      ? f.dependentes.map((d) => ({
          tipo: d.tipo as DependenteDoLink['tipo'],
          nome: limpo(d.nome),
          nascimento: d.nascimento,
          cpf: dig(d.cpf) || null,
          irrf: d.irrf,
          salarioFamilia: d.salarioFamilia,
          incapaz: d.incapaz,
          ...(d.tipo === '99' ? { descricao: limpo(d.descricao) } : {}),
        }))
      : [];
  const chave = f.pixTipo === 'celular' ? celularDaChave(f.pixChave) : f.pixTipo === 'cpf' ? dig(f.pixChave) : limpo(f.pixChave);
  const gasto = gastoEmCentavos(f.vtGasto);
  const conducao =
    pedeConducao && f.vt === 'quer' && f.vtTempo && f.vtVolta && gasto !== null
      ? { tempo: f.vtTempo, conducoes: Number(f.vtConducoes), gastoCentavos: gasto, volta: f.vtVolta }
      : null;
  return {
    cpf: dig(f.cpf),
    pis: dig(f.pis) || null,
    nomeCivil: limpo(f.nomeCivil),
    nomeSocial: opcional(f.nomeSocial),
    sexo: f.sexo as 'M' | 'F',
    nascimento: f.nascimento,
    racaCor: Number(f.racaCor),
    grauInstr: f.grauInstr,
    estadoCivil: f.estadoCivil ? Number(f.estadoCivil) : null,
    paisNascimento: '105',
    paisNacionalidade: '105',
    endereco: {
      cep: dig(f.cep),
      logradouro: limpo(f.logradouro),
      numero: limpo(f.numero),
      complemento: opcional(f.complemento),
      bairro: opcional(f.bairro),
      cidade: limpo(f.cidade),
      codMunicipio: f.ibge,
      uf: f.uf,
    },
    deficiencia,
    dependentes,
    ...(vinculo === 'intermitente' ? { pix: { tipo: f.pixTipo as TipoDaChavePix, chave, consentimento: f.pixConsentimento } } : {}),
    vt: { quer: f.vt === 'quer', meios: f.vt === 'quer' ? f.vtMeios : [], ...(conducao ? { conducao } : {}) },
    termoImagem: f.termo === 'quero',
  };
}

/** O arquivo do documento antes de mandar: até 5 MB, foto ou PDF (o servidor confere de novo, pelos bytes). */
export function recusaDoArquivo(arquivo: { size: number; type: string }): string | null {
  if (!arquivo.size) return 'O arquivo está vazio. Tire a foto de novo.';
  if (arquivo.size > 5 * 1024 * 1024) return 'O arquivo passa de 5 MB. Tire a foto de novo ou mande um arquivo menor.';
  if (arquivo.type && !/^image\/(jpeg|png|webp)$/.test(arquivo.type) && arquivo.type !== 'application/pdf')
    return 'Mande uma foto (JPG, PNG ou WebP) ou um PDF.';
  return null;
}
