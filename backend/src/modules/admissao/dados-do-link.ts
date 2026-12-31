import { BadRequestException } from '@nestjs/common';
import { pisValido } from '../../common/pis';
import { cpfValido } from '../../common/validadores-br';
import { NASCIMENTO_MINIMO } from '../colaborador/dados-pessoais';
import { idadeEmAnos, type VinculoDaAdmissao } from './comum/itens-da-admissao';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS DADOS QUE A PESSOA MANDA PELO LINK (o "Mandar tudo para a loja" da página `/a/<código>`; protótipo, aba Admissão, linhas
// 2639–2745). Conferidos INTEIROS antes de qualquer gravação (V158): só os campos que a página manda — outro → 400 com o
// nome —, cada um pela régua do eSocial (S-2200, leiaute S-1.3) e das regras da migration 583. A recusa diz o CAMPO
// (`campo`) para a página apontar onde corrigir. Nunca vai a log: o objeto tem CPF, nascimento e chave Pix.

export const MEIOS_DO_VT = ['ônibus', 'metrô', 'trem', 'barca', 'VLT ou BRT'] as const;
export const UFS = [
  'AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG', 'PA', 'PB', 'PR', 'PE', 'PI',
  'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO',
] as const;
/**
 * Os países aceitos (Tabela 06 do eSocial — o código de 3 dígitos). Só o Brasil (105) por enquanto: os outros códigos não
 * foram conferidos na tabela oficial — pendência anotada no relatório da frente 2.
 */
export const PAISES = ['105'] as const;
/**
 * O tipo do dependente (Tabela 07 do eSocial). Só os três conferidos: 01 Cônjuge, 03 Filho(a) ou enteado(a), 99 Agregado/Outros
 * — os demais códigos da tabela ficam para depois da conferência [confirmar com a contabilidade].
 */
export const TIPOS_DE_DEPENDENTE = ['01', '03', '99'] as const;
export const IDADE_MINIMA = 16;

export interface Endereco {
  cep: string;
  logradouro: string;
  numero: string;
  complemento: string | null;
  bairro: string | null;
  cidade: string;
  codMunicipio: string;
  uf: string;
}
export interface Deficiencia {
  fisica: boolean;
  visual: boolean;
  auditiva: boolean;
  mental: boolean;
  intelectual: boolean;
  reabilitado: boolean;
  observacao?: string;
}
export interface Dependente {
  tipo: string;
  nome: string;
  nascimento: string;
  cpf: string | null;
  irrf: boolean;
  salarioFamilia: boolean;
  incapaz: boolean;
  descricao?: string;
}
/** A condução de quem quer o vale (com as vagas em ordem, a pré-entrevista não pergunta mais): vai para as colunas da ficha que o vale já lê. */
export interface ConducaoDoLink {
  tempo: string;
  conducoes: number;
  gastoCentavos: number;
  volta: string;
}
export const TEMPOS_ATE_A_LOJA = ['ate_15', '15_30', '30_60', 'mais_60'] as const;
export const VOLTA_A_NOITE = ['tem', 'nao_tem', 'nao_sei'] as const;
/** O mais que uma pessoa gasta num dia para ir e voltar, em centavos: acima disso é erro de digitação. */
export const MAIOR_GASTO_DO_DIA = 50_000;
export interface DadosDoLink {
  cpf: string;
  /** O PIS (11 dígitos) — `null` quando a pessoa não informou; obrigatório só com o relógio REP-C da Portaria 1.510. */
  pis: string | null;
  nomeCivil: string;
  nomeSocial: string | null;
  sexo: 'M' | 'F';
  nascimento: string;
  racaCor: number;
  grauInstr: string;
  estadoCivil: number | null;
  paisNascimento: string;
  paisNacionalidade: string;
  endereco: Endereco;
  /** `{}` = não tem; com pelo menos um tipo marcado = tem. */
  deficiencia: Deficiencia | Record<string, never>;
  dependentes: Dependente[];
  pix: { tipo: 'celular' | 'cpf' | 'email' | 'aleatoria'; chave: string } | null;
  vt: { quer: boolean; meios: string[]; conducao?: ConducaoDoLink };
  termoImagem: boolean;
}

const recusa = (campo: string, message: string) => new BadRequestException({ message, campo, code: 'DADOS_INVALIDOS' });
const ehObjeto = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);

function soCampos(obj: Record<string, any>, aceitos: readonly string[], onde: string) {
  const fora = Object.keys(obj).filter((k) => !aceitos.includes(k));
  if (fora.length) throw recusa(onde ? `${onde}.${fora[0]}` : fora[0], `Campo que a página não manda: "${fora[0]}".`);
}

function texto(v: unknown, campo: string, nomeDoCampo: string, min: number, max: number, obrigatorio = true): string | null {
  if (v === undefined || v === null || (typeof v === 'string' && !v.trim())) {
    if (obrigatorio) throw recusa(campo, `Preencha ${nomeDoCampo}.`);
    return null;
  }
  if (typeof v !== 'string') throw recusa(campo, `${nomeDoCampo[0].toUpperCase()}${nomeDoCampo.slice(1)} vai como texto.`);
  // eslint-disable-next-line no-control-regex
  const t = v.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  if (t.length < min || t.length > max)
    throw recusa(campo, `${nomeDoCampo[0].toUpperCase()}${nomeDoCampo.slice(1)} tem de ${min} a ${max} letras.`);
  return t;
}

function booleano(v: unknown, campo: string, nomeDoCampo: string): boolean {
  if (v !== true && v !== false) throw recusa(campo, `Responda ${nomeDoCampo}.`);
  return v;
}

/** AAAA-MM-DD de um dia que existe (o 30/02 não). */
function diaQueExiste(v: unknown): v is string {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const t = Date.parse(`${v}T00:00:00Z`);
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === v;
}

function data(v: unknown, campo: string, hoje: string, nomeDoCampo: string): string {
  if (!diaQueExiste(v)) throw recusa(campo, `Escolha ${nomeDoCampo} no calendário.`);
  if (v < NASCIMENTO_MINIMO || v > hoje) throw recusa(campo, `${nomeDoCampo[0].toUpperCase()}${nomeDoCampo.slice(1)} vai de 01/01/1900 até hoje.`);
  return v;
}

function cpf(v: unknown, campo: string): string {
  const d = typeof v === 'string' ? v.replace(/\D/g, '') : '';
  if (typeof v !== 'string' || /[^0-9.\-\s]/.test(v) || d.length !== 11 || !cpfValido(d))
    throw recusa(campo, 'O CPF não confere: confira os 11 números.');
  return d;
}

/** O PIS (frente 3): opcional, salvo com o relógio REP-C da Portaria 1.510 na loja, que identifica a pessoa por ele. Aceita
 *  os pontos e o traço que a pessoa digita; grava só os 11 dígitos. */
function pis(v: unknown, obrigatorio: boolean): string | null {
  if (v === undefined || v === null || (typeof v === 'string' && !v.trim())) {
    if (obrigatorio) throw recusa('pis', 'Informe o PIS: o relógio desta loja pede.');
    return null;
  }
  const d = typeof v === 'string' ? v.replace(/\D/g, '') : '';
  if (typeof v !== 'string' || /[^0-9.\-\s]/.test(v) || !pisValido(d)) throw recusa('pis', 'PIS inválido: confira os 11 números.');
  return d;
}

/** A chave Pix aleatória no formato do Banco Central (EVP: um UUID, 36 letras). */
const CHAVE_ALEATORIA = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@]{1,64}@[^\s@]+\.[^\s@]{2,}$/;

function chavePix(v: unknown, cpfDaPessoa: string): NonNullable<DadosDoLink['pix']> {
  if (!ehObjeto(v)) throw recusa('pix', 'Informe a chave Pix.');
  soCampos(v, ['tipo', 'chave', 'consentimento'], 'pix');
  if (v.consentimento !== true)
    throw recusa('pix.consentimento', 'Marque a autorização para a loja pagar por Pix nesta chave (CLT, art. 464).');
  const bruta = typeof v.chave === 'string' ? v.chave.trim() : '';
  if (!bruta) throw recusa('pix.chave', 'Informe a chave Pix.');
  switch (v.tipo) {
    case 'celular': {
      let d = bruta.replace(/\D/g, '');
      if (d.length === 13 && d.startsWith('55')) d = d.slice(2);
      if (!/^[1-9][1-9]9\d{8}$/.test(d)) throw recusa('pix.chave', 'O celular da chave tem DDD e 9 números (o primeiro é 9).');
      return { tipo: 'celular', chave: d };
    }
    case 'cpf': {
      const d = bruta.replace(/\D/g, '');
      if (d.length !== 11 || !cpfValido(d)) throw recusa('pix.chave', 'O CPF da chave não confere.');
      if (d !== cpfDaPessoa) throw recusa('pix.chave', 'A chave tem de ser do seu CPF.');
      return { tipo: 'cpf', chave: d };
    }
    case 'email': {
      const e = bruta.toLowerCase();
      if (e.length > 77 || !EMAIL.test(e)) throw recusa('pix.chave', 'O e-mail da chave não confere.');
      return { tipo: 'email', chave: e };
    }
    case 'aleatoria': {
      const a = bruta.toLowerCase();
      if (!CHAVE_ALEATORIA.test(a)) throw recusa('pix.chave', 'A chave aleatória tem 32 letras e números, separados por 4 traços.');
      return { tipo: 'aleatoria', chave: a };
    }
    default:
      throw recusa('pix.tipo', 'Escolha o tipo da chave: celular, CPF, e-mail ou aleatória.');
  }
}

function endereco(v: unknown): Endereco {
  if (!ehObjeto(v)) throw recusa('endereco', 'Informe o endereço.');
  soCampos(v, ['cep', 'logradouro', 'numero', 'complemento', 'bairro', 'cidade', 'codMunicipio', 'uf'], 'endereco');
  const cep = typeof v.cep === 'string' ? v.cep.replace(/\D/g, '') : '';
  if (cep.length !== 8) throw recusa('endereco.cep', 'O CEP tem 8 números.');
  const codMunicipio = typeof v.codMunicipio === 'string' ? v.codMunicipio.replace(/\D/g, '') : '';
  if (codMunicipio.length !== 7) throw recusa('endereco.cep', 'Confira o CEP: sem ele achado, falta o código da cidade.');
  const uf = typeof v.uf === 'string' ? v.uf.trim().toUpperCase() : '';
  if (!(UFS as readonly string[]).includes(uf)) throw recusa('endereco.uf', 'Escolha o estado (UF).');
  return {
    cep,
    logradouro: texto(v.logradouro, 'endereco.logradouro', 'a rua', 1, 100)!,
    numero: texto(v.numero, 'endereco.numero', 'o número (ou "S/N")', 1, 10)!,
    complemento: texto(v.complemento, 'endereco.complemento', 'o complemento', 1, 30, false),
    bairro: texto(v.bairro, 'endereco.bairro', 'o bairro', 1, 90, false),
    cidade: texto(v.cidade, 'endereco.cidade', 'a cidade', 1, 100)!,
    codMunicipio,
    uf,
  };
}

const TIPOS_DE_DEFICIENCIA = ['fisica', 'visual', 'auditiva', 'mental', 'intelectual', 'reabilitado'] as const;

function deficiencia(v: unknown): DadosDoLink['deficiencia'] {
  if (v === null || v === undefined) return {};
  if (!ehObjeto(v)) throw recusa('deficiencia', 'Responda se tem deficiência.');
  soCampos(v, [...TIPOS_DE_DEFICIENCIA, 'observacao'], 'deficiencia');
  if (!Object.keys(v).length) return {};
  const d: Deficiencia = {
    fisica: v.fisica === true,
    visual: v.visual === true,
    auditiva: v.auditiva === true,
    mental: v.mental === true,
    intelectual: v.intelectual === true,
    reabilitado: v.reabilitado === true,
  };
  for (const k of TIPOS_DE_DEFICIENCIA)
    if (v[k] !== undefined && typeof v[k] !== 'boolean') throw recusa(`deficiencia.${k}`, 'Marque ou desmarque o tipo.');
  if (!TIPOS_DE_DEFICIENCIA.some((k) => d[k])) throw recusa('deficiencia', 'Marque pelo menos um tipo, ou responda "Não tenho".');
  const obs = texto(v.observacao, 'deficiencia.observacao', 'a observação', 1, 255, false);
  if (obs) d.observacao = obs;
  return d;
}

function dependentes(v: unknown, hoje: string): Dependente[] {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) throw recusa('dependentes', 'Os dependentes vão numa lista.');
  if (v.length > 99) throw recusa('dependentes', 'São até 99 dependentes.');
  return v.map((x, i) => {
    const onde = `dependentes.${i}`;
    if (!ehObjeto(x)) throw recusa(onde, 'Preencha o dependente.');
    soCampos(x, ['tipo', 'nome', 'nascimento', 'cpf', 'irrf', 'salarioFamilia', 'incapaz', 'descricao'], onde);
    if (!(TIPOS_DE_DEPENDENTE as readonly string[]).includes(x.tipo)) throw recusa(`${onde}.tipo`, 'Escolha quem é o dependente.');
    const dep: Dependente = {
      tipo: x.tipo,
      nome: texto(x.nome, `${onde}.nome`, 'o nome do dependente', 2, 70)!,
      nascimento: data(x.nascimento, `${onde}.nascimento`, hoje, 'a data de nascimento do dependente'),
      cpf: x.cpf === undefined || x.cpf === null || x.cpf === '' ? null : cpf(x.cpf, `${onde}.cpf`),
      irrf: booleano(x.irrf, `${onde}.irrf`, 'se é dependente no imposto de renda'),
      salarioFamilia: booleano(x.salarioFamilia, `${onde}.salarioFamilia`, 'se recebe salário-família'),
      incapaz: booleano(x.incapaz, `${onde}.incapaz`, 'se é incapaz para o trabalho'),
    };
    if (x.tipo === '99') {
      dep.descricao = texto(x.descricao, `${onde}.descricao`, 'quem é o dependente', 1, 30)!;
    } else if (x.descricao !== undefined && x.descricao !== null && x.descricao !== '') {
      throw recusa(`${onde}.descricao`, 'A descrição só vale para "Agregado/Outros".');
    }
    return dep;
  });
}

function conducao(v: unknown): ConducaoDoLink | null {
  if (v === undefined || v === null) return null;
  if (!ehObjeto(v)) throw recusa('vt.conducao', 'Responda como você vai até a loja.');
  soCampos(v, ['tempo', 'conducoes', 'gastoCentavos', 'volta'], 'vt.conducao');
  if (!(TEMPOS_ATE_A_LOJA as readonly unknown[]).includes(v.tempo)) throw recusa('vt.conducao.tempo', 'Escolha quanto tempo leva até a loja.');
  if (typeof v.conducoes !== 'number' || !Number.isInteger(v.conducoes) || v.conducoes < 1 || v.conducoes > 4)
    throw recusa('vt.conducao.conducoes', 'Escolha quantas conduções você pega.');
  if (typeof v.gastoCentavos !== 'number' || !Number.isInteger(v.gastoCentavos) || v.gastoCentavos < 1 || v.gastoCentavos > MAIOR_GASTO_DO_DIA)
    throw recusa('vt.conducao.gastoCentavos', 'Diga quanto você gasta por dia para ir e voltar, até R$\u00a0500,00.');
  if (!(VOLTA_A_NOITE as readonly unknown[]).includes(v.volta)) throw recusa('vt.conducao.volta', 'Responda se tem transporte na volta, à noite.');
  return { tempo: v.tempo, conducoes: v.conducoes, gastoCentavos: v.gastoCentavos, volta: v.volta };
}

function vt(v: unknown): DadosDoLink['vt'] {
  if (!ehObjeto(v)) throw recusa('vt', 'Responda se quer o vale-transporte.');
  soCampos(v, ['quer', 'meios', 'conducao'], 'vt');
  const quer = booleano(v.quer, 'vt.quer', 'se quer o vale-transporte');
  const meios = v.meios === undefined || v.meios === null ? [] : v.meios;
  if (!Array.isArray(meios) || meios.some((m) => !(MEIOS_DO_VT as readonly string[]).includes(m)))
    throw recusa('vt.meios', 'Escolha os meios da lista.');
  const unicos = [...new Set(meios as string[])];
  if (quer && !unicos.length) throw recusa('vt.meios', 'Marque o ônibus, o metrô ou o meio que você usa.');
  const comoVai = conducao(v.conducao);
  return { quer, meios: quer ? unicos : [], ...(quer && comoVai ? { conducao: comoVai } : {}) };
}

/**
 * Confere o corpo inteiro do "Mandar tudo para a loja" (`hoje` = `hojeISO()`). A chave Pix é obrigatória no intermitente e
 * fica de fora na CLT. Menos de 16 anos → 400 (CF, art. 7º, XXXIII). O PIS é opcional, salvo com `pisObrigatorio` (o relógio
 * REP-C da Portaria 1.510 na loja, pela `PontoOficialLeitura`). Lança 400 com o campo; devolve os dados normalizados.
 */
export function dadosDoLink(
  corpo: unknown,
  vinculo: VinculoDaAdmissao,
  hoje: string,
  opcoes: { pisObrigatorio?: boolean } = {},
): DadosDoLink {
  if (!ehObjeto(corpo)) throw recusa('', 'Mande os dados do formulário.');
  soCampos(
    corpo,
    ['cpf', 'pis', 'nomeCivil', 'nomeSocial', 'sexo', 'nascimento', 'racaCor', 'grauInstr', 'estadoCivil', 'paisNascimento',
      'paisNacionalidade', 'endereco', 'deficiencia', 'dependentes', 'pix', 'vt', 'termoImagem'],
    '',
  );
  const cpfDaPessoa = cpf(corpo.cpf, 'cpf');
  const pisDaPessoa = pis(corpo.pis, opcoes.pisObrigatorio === true);
  const nomeCivil = texto(corpo.nomeCivil, 'nomeCivil', 'o nome completo', 2, 70)!;
  const nomeSocial = texto(corpo.nomeSocial, 'nomeSocial', 'o nome social', 2, 70, false);
  if (corpo.sexo !== 'M' && corpo.sexo !== 'F') throw recusa('sexo', 'Escolha o sexo como está no documento.');
  const nascimento = data(corpo.nascimento, 'nascimento', hoje, 'a data de nascimento');
  if (idadeEmAnos(nascimento, hoje) < IDADE_MINIMA)
    throw recusa('nascimento', 'A loja não pode contratar quem tem menos de 16 anos.');
  const racaCor = Number(corpo.racaCor);
  if (!Number.isInteger(racaCor) || typeof corpo.racaCor !== 'number' || racaCor < 1 || racaCor > 5)
    throw recusa('racaCor', 'Escolha a raça/cor (autodeclarada).');
  if (typeof corpo.grauInstr !== 'string' || !/^(0[1-9]|1[0-2])$/.test(corpo.grauInstr))
    throw recusa('grauInstr', 'Escolha até onde você estudou.');
  let estadoCivil: number | null = null;
  if (corpo.estadoCivil !== undefined && corpo.estadoCivil !== null) {
    if (typeof corpo.estadoCivil !== 'number' || !Number.isInteger(corpo.estadoCivil) || corpo.estadoCivil < 1 || corpo.estadoCivil > 5)
      throw recusa('estadoCivil', 'Escolha o estado civil, ou "Prefiro não dizer".');
    estadoCivil = corpo.estadoCivil;
  }
  for (const campo of ['paisNascimento', 'paisNacionalidade'] as const)
    if (!(PAISES as readonly string[]).includes(corpo[campo])) throw recusa(campo, 'Por enquanto o link aceita só o Brasil.');
  let pix: DadosDoLink['pix'] = null;
  if (vinculo === 'intermitente') pix = chavePix(corpo.pix, cpfDaPessoa);
  else if (corpo.pix !== undefined && corpo.pix !== null) throw recusa('pix', 'Na CLT o salário sai pela folha: a chave Pix não vai.');
  if (corpo.termoImagem !== true && corpo.termoImagem !== false) throw recusa('termoImagem', 'Responda sobre o termo de imagem e voz.');
  return {
    cpf: cpfDaPessoa,
    pis: pisDaPessoa,
    nomeCivil,
    nomeSocial,
    sexo: corpo.sexo,
    nascimento,
    racaCor,
    grauInstr: corpo.grauInstr,
    estadoCivil,
    paisNascimento: corpo.paisNascimento,
    paisNacionalidade: corpo.paisNacionalidade,
    endereco: endereco(corpo.endereco),
    deficiencia: deficiencia(corpo.deficiencia),
    dependentes: dependentes(corpo.dependentes, hoje),
    pix,
    vt: vt(corpo.vt),
    termoImagem: corpo.termoImagem,
  };
}
