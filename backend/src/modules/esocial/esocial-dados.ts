import { sql } from 'drizzle-orm';
import { cnpjLimpo, cnpjValido } from '../../common/cnpj';
import type { Deficiencia, Dependente } from '../admissao/dados-do-link';
import {
  categoriaDoVinculo,
  DEFICIENCIAS_DO_ESOCIAL,
  DadosDoRegistro,
  Evento,
  horarioContratual,
  JornadaDaVaga,
  PessoaDoRegistro,
  valorDoEsocial,
  VinculoDoRegistro,
} from './esocial-xml';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE O REGISTRO NO eSOCIAL LÊ DE UMA ADMISSÃO (frente 2 da contratação): a admissão (mig 583), os dados pessoais
// (migs 576 e 583), o CNPJ da loja, o CBO e o cargo da função e o CNPJ do sindicato (mig 585) e a jornada da vaga CLT
// (mig 581). UMA leitura serve a tela (o que falta e o resumo), o envio (a montagem) e o arquivo para a contabilidade — a
// mesma régua nos três (V74).
//
// Dado sensível (CPF, nascimento, raça/cor, deficiência, dependentes) nunca sai daqui para a TELA: o `resumo` leva o CPF
// mascarado e nada do resto; a montagem e o arquivo baixado (só presidente/gerente, auditado) levam o que o eSocial pede.

export interface DadosDaAdmissaoNoEsocial {
  admissaoId: string;
  tenantId: string;
  unidadeId: string | null;
  colaboradorId: string;
  situacaoDaAdmissao: 'em_andamento' | 'pronta' | 'encerrada';
  vinculo: VinculoDoRegistro;
  funcaoId: string | null;
  funcaoNome: string;
  /** O nome que a tela usa ("a Carla"): o primeiro do nome social, senão do civil, senão do cadastro. */
  primeiroNome: string;
  nomeDoCadastro: string;
  lojaNome: string;
  matricula: string | null;
  dataInicio: string | null;
  documentoConferido: boolean;
  dadosRecebidos: boolean;
  valorCentavos: number | null;
  cnpjDaLoja: string | null;
  cbo: string | null;
  nomeCargo: string | null;
  cnpjSindicato: string | null;
  envioLigado: boolean;
  jornada: JornadaDaVaga | null;
  pessoa: PessoaDoRegistro;
}

const linhas = (r: any): any[] => (Array.isArray(r) ? r : (r?.rows ?? []));

/**
 * Lê a admissão da EMPRESA (e da loja em uso: "da loja OU sem loja", V4). Nulo = não existe para quem pede (a rota dá 404).
 */
export async function lerDadosDaAdmissao(
  conn: any,
  tenantId: string,
  admissaoId: string,
  unidade: string | null,
): Promise<DadosDaAdmissaoNoEsocial | null> {
  const r = await conn.execute(sql`
    select a.id, a.tenant_id, a.unidade_id, a.colaborador_id, a.vinculo, a.situacao, a.funcao_id, a.funcao_nome,
           a.hora_dia_centavos, a.salario_mes_centavos, a.matricula, to_char(a.data_inicio, 'YYYY-MM-DD') as data_inicio,
           a.documento_conferencia, a.dados_recebidos_em,
           c.nome as colaborador_nome, u.nome as loja_nome,
           dp.cpf, dp.sexo, to_char(dp.data_nascimento, 'YYYY-MM-DD') as nascimento, dp.nome_civil, dp.nome_social,
           dp.raca_cor, dp.grau_instr, dp.estado_civil, dp.pais_nascimento, dp.pais_nacionalidade,
           dp.end_cep, dp.end_logradouro, dp.end_numero, dp.end_complemento, dp.end_bairro, dp.end_cod_municipio, dp.end_uf,
           dp.deficiencia, dp.dependentes,
           est.cnpj as cnpj_loja, f.cbo, f.nome_cargo, emp.cnpj_sindicato, coalesce(emp.envio_ligado, false) as envio_ligado,
           v.escala, v.dias, to_char(v.entrada, 'HH24:MI') as entrada, to_char(v.saida, 'HH24:MI') as saida,
           v.intervalo_min, v.intervalo_pago
      from admissao a
      join colaborador c on c.id = a.colaborador_id and c.tenant_id = a.tenant_id
      left join unidade u on u.id = a.unidade_id and u.tenant_id = a.tenant_id
      left join colaborador_dados_pessoais dp on dp.colaborador_id = a.colaborador_id and dp.tenant_id = a.tenant_id
      left join esocial_estabelecimento est on est.tenant_id = a.tenant_id and est.unidade_id = a.unidade_id
      left join esocial_funcao f on f.tenant_id = a.tenant_id and f.funcao_id = a.funcao_id
      left join esocial_empresa emp on emp.tenant_id = a.tenant_id
      left join vaga v on v.id = a.vaga_id and v.tenant_id = a.tenant_id
     where a.id = ${admissaoId}::uuid and a.tenant_id = ${tenantId}::uuid
       ${unidade ? sql`and (a.unidade_id = ${unidade}::uuid or a.unidade_id is null)` : sql``}`);
  const x = linhas(r)[0];
  if (!x) return null;
  const nomeBase = String(x.nome_social || x.nome_civil || x.colaborador_nome || '').trim();
  const vinculo = x.vinculo as VinculoDoRegistro;
  return {
    admissaoId: String(x.id),
    tenantId: String(x.tenant_id),
    unidadeId: x.unidade_id ? String(x.unidade_id) : null,
    colaboradorId: String(x.colaborador_id),
    situacaoDaAdmissao: x.situacao,
    vinculo,
    funcaoId: x.funcao_id ? String(x.funcao_id) : null,
    funcaoNome: String(x.funcao_nome ?? ''),
    primeiroNome: nomeBase.split(/\s+/)[0] || 'pessoa',
    nomeDoCadastro: String(x.colaborador_nome ?? ''),
    lojaNome: String(x.loja_nome ?? '').trim() || 'loja',
    matricula: x.matricula ?? null,
    dataInicio: x.data_inicio ?? null,
    documentoConferido: x.documento_conferencia === 'ok',
    dadosRecebidos: !!x.dados_recebidos_em,
    valorCentavos: vinculo === 'intermitente' ? numeroOuNulo(x.hora_dia_centavos) : numeroOuNulo(x.salario_mes_centavos),
    cnpjDaLoja: x.cnpj_loja ?? null,
    cbo: x.cbo ?? null,
    nomeCargo: x.nome_cargo ?? null,
    cnpjSindicato: x.cnpj_sindicato ?? null,
    envioLigado: x.envio_ligado === true,
    jornada: x.escala
      ? {
          escala: x.escala,
          dias: Array.isArray(x.dias) ? x.dias.map(String) : [],
          entrada: x.entrada,
          saida: x.saida,
          intervaloMin: Number(x.intervalo_min ?? 0),
          intervaloPago: x.intervalo_pago === true,
        }
      : null,
    pessoa: {
      cpf: x.cpf ?? null,
      nascimento: x.nascimento ?? null,
      nomeCivil: x.nome_civil ?? null,
      nomeSocial: x.nome_social ?? null,
      sexo: x.sexo ?? null,
      racaCor: x.raca_cor === null || x.raca_cor === undefined ? null : Number(x.raca_cor),
      grauInstr: x.grau_instr ?? null,
      estadoCivil: x.estado_civil === null || x.estado_civil === undefined ? null : Number(x.estado_civil),
      paisNascimento: x.pais_nascimento ?? null,
      paisNacionalidade: x.pais_nacionalidade ?? null,
      endereco: {
        cep: x.end_cep ?? null,
        logradouro: x.end_logradouro ?? null,
        numero: x.end_numero ?? null,
        complemento: x.end_complemento ?? null,
        bairro: x.end_bairro ?? null,
        codMunicipio: x.end_cod_municipio ?? null,
        uf: x.end_uf ?? null,
      },
      deficiencia: x.deficiencia ?? null,
      dependentes: x.dependentes ?? null,
    },
  };
}

function numeroOuNulo(v: any): number | null {
  const n = Number(v);
  return v === null || v === undefined || !Number.isFinite(n) || n <= 0 ? null : Math.trunc(n);
}

// ── O que falta (a mesma régua da tela e do envio) ─────────────────────────────────────────────────────────────────────────
const CPF = /^[0-9]{11}$/;
const DIA = /^\d{4}-\d{2}-\d{2}$/;

/** O que falta para montar o registro pedido, em linguagem de dono (vazio = pode enviar). */
export function faltasDoEvento(d: DadosDaAdmissaoNoEsocial, evento: Evento): string[] {
  const f: string[] = [];
  const p = d.pessoa;
  if (!p.cpf || !CPF.test(p.cpf)) f.push('o CPF (do link seguro)');
  if (!p.nascimento || !DIA.test(p.nascimento)) f.push('a data de nascimento (do link seguro)');
  if (!d.matricula) f.push('a matrícula (a contabilidade informa)');
  if (!d.dataInicio) f.push('a data de início (a do contrato)');
  if (!d.cbo) f.push(`o CBO da função ${d.funcaoNome} (Ajustes › eSocial)`);
  if (!d.valorCentavos) f.push(d.vinculo === 'intermitente' ? 'o valor da hora' : 'o salário do mês');
  if (!d.cnpjDaLoja || !cnpjValido(d.cnpjDaLoja)) f.push(`o CNPJ da loja ${d.lojaNome} (Ajustes › eSocial)`);
  if (evento === 'S-2190') return f;
  if (!d.dadosRecebidos) f.push(`os outros dados da admissão, como o endereço (${d.primeiroNome} ainda não terminou o link seguro)`);
  else {
    if (!p.nomeCivil) f.push('o nome civil');
    if (p.sexo !== 'M' && p.sexo !== 'F') f.push('o sexo');
    if (!(p.racaCor !== null && p.racaCor >= 1 && p.racaCor <= 5)) f.push('a raça/cor');
    if (!p.grauInstr) f.push('a escolaridade');
    if (!p.paisNascimento || !p.paisNacionalidade) f.push('o país de nascimento e a nacionalidade');
    const e = p.endereco;
    if (!e.logradouro || !e.cep || !e.codMunicipio || !e.uf) f.push('o endereço completo (rua, CEP e cidade)');
  }
  if (!d.documentoConferido) f.push('o documento com foto conferido');
  if (!d.nomeCargo) f.push(`o nome do cargo da função ${d.funcaoNome} (Ajustes › eSocial)`);
  if (!d.cnpjSindicato) f.push('o CNPJ do sindicato (Ajustes › eSocial)');
  if (d.vinculo !== 'intermitente' && !horarioContratual(d.vinculo, d.jornada)) f.push('a jornada da vaga (a escala e o horário)');
  return f;
}

/** Os 4 itens do "Faltam dados" do protótipo, com o estado de cada um. */
export function itensDoRegistro(d: DadosDaAdmissaoNoEsocial): Array<{
  codigo: 'pessoa' | 'contrato' | 'matricula' | 'outros';
  titulo: string;
  origem: string;
  pronto: boolean;
  /** O que falta dentro do item (vazio quando pronto). */
  falta: string[];
}> {
  const s2200 = faltasDoEvento(d, 'S-2200');
  const p = d.pessoa;
  const faltaPessoa = [
    ...(!p.cpf || !CPF.test(p.cpf) ? ['o CPF'] : []),
    ...(!p.nascimento ? ['a data de nascimento'] : []),
    ...(d.dadosRecebidos && !p.nomeCivil ? ['o nome civil'] : []),
  ];
  const faltaContrato = s2200.filter((t) => /CBO|valor da hora|salário do mês|data de início|nome do cargo|CNPJ|jornada/.test(t));
  const faltaOutros = s2200.filter(
    (t) => !/CBO|valor da hora|salário do mês|data de início|nome do cargo|CNPJ|jornada|matrícula|o CPF|data de nascimento|nome civil/.test(t),
  );
  return [
    {
      codigo: 'pessoa',
      titulo: 'Nome, CPF e nascimento',
      origem: 'da página do link seguro',
      pronto: !faltaPessoa.length,
      falta: faltaPessoa,
    },
    {
      codigo: 'contrato',
      titulo: d.vinculo === 'intermitente' ? 'Função, CBO, valor da hora e data de início' : 'Função, CBO, salário e data de início',
      origem: 'da vaga, dos dados da contabilidade e do contrato',
      pronto: !faltaContrato.length,
      falta: faltaContrato,
    },
    { codigo: 'matricula', titulo: 'Matrícula', origem: 'a contabilidade informa', pronto: !!d.matricula, falta: d.matricula ? [] : ['a matrícula'] },
    {
      codigo: 'outros',
      titulo: 'Os outros dados da admissão, como o endereço',
      origem: d.dadosRecebidos
        ? 'do link seguro e da conferência do documento'
        : `${d.primeiroNome} ainda não terminou o link seguro. Só a admissão (S-2200) pede; o registro preliminar (S-2190), não.`,
      pronto: !faltaOutros.length,
      falta: faltaOutros,
    },
  ];
}

/** O CPF na tela: só o meio (`***.456.789-**`). */
export function cpfMascarado(cpf: string | null): string | null {
  if (!cpf || !CPF.test(cpf)) return null;
  return `***.${cpf.slice(3, 6)}.${cpf.slice(6, 9)}-**`;
}

const reais = (centavos: number) =>
  `R$ ${valorDoEsocial(centavos).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d),)/g, '.')}`;
const diaBr = (iso: string | null) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : null);

/** O resumo que o gerente confere antes de enviar (o "Pronto" do protótipo) — SEM o CPF inteiro e sem dado sensível. */
export function resumoDoRegistro(d: DadosDaAdmissaoNoEsocial): Array<{ rotulo: string; valor: string | null }> {
  const hor = horarioContratual(d.vinculo, d.jornada);
  const cat = categoriaDoVinculo(d.vinculo);
  return [
    { rotulo: 'Nome', valor: (d.pessoa.nomeCivil ?? d.nomeDoCadastro) || null },
    { rotulo: 'CPF', valor: cpfMascarado(d.pessoa.cpf) },
    { rotulo: 'Função e CBO', valor: d.cbo ? `${d.nomeCargo ?? d.funcaoNome} · ${d.cbo}` : null },
    { rotulo: 'Categoria', valor: cat === '111' ? '111 · intermitente' : '101 · empregado CLT' },
    { rotulo: 'Jornada', valor: hor?.resumo ?? null },
    {
      rotulo: d.vinculo === 'intermitente' ? 'Valor da hora' : 'Salário do mês',
      valor: d.valorCentavos ? reais(d.valorCentavos) : null,
    },
    { rotulo: 'Data de início', valor: d.dataInicio ? `${diaBr(d.dataInicio)} (a do contrato)` : null },
    { rotulo: 'Matrícula', valor: d.matricula },
  ];
}

/** A entrada da montagem (quem chama já conferiu `faltasDoEvento` vazio). */
export function entradaDaMontagem(d: DadosDaAdmissaoNoEsocial, ambiente: 'producao' | 'restrita'): DadosDoRegistro {
  return {
    ambiente,
    vinculo: d.vinculo,
    cnpjDaLoja: cnpjLimpo(d.cnpjDaLoja),
    matricula: String(d.matricula ?? ''),
    dataInicio: String(d.dataInicio ?? ''),
    cbo: String(d.cbo ?? ''),
    nomeCargo: String(d.nomeCargo ?? d.funcaoNome),
    valorCentavos: Number(d.valorCentavos ?? 0),
    cnpjSindicato: d.cnpjSindicato,
    jornada: d.jornada,
    pessoa: d.pessoa,
  };
}

/**
 * O arquivo "Baixar os dados para a contabilidade" (texto simples, uma linha por campo): o que a contabilidade precisa para
 * enviar a admissão ela mesma — COM o CPF inteiro e a data de nascimento (o arquivo vai a ela; a tela nunca mostra).
 */
export function textoParaAContabilidade(d: DadosDaAdmissaoNoEsocial): string {
  const p = d.pessoa;
  const e = p.endereco;
  const hor = horarioContratual(d.vinculo, d.jornada);
  const cpf = p.cpf && CPF.test(p.cpf) ? `${p.cpf.slice(0, 3)}.${p.cpf.slice(3, 6)}.${p.cpf.slice(6, 9)}-${p.cpf.slice(9)}` : '—';
  const v = (x: unknown) => (x === null || x === undefined || x === '' ? '—' : String(x).replace(/[\r\n]+/g, ' '));
  // A deficiência e os dependentes pelas chaves EXATAS que a página do link grava (`admissao/dados-do-link.ts`) — a mesma
  // leitura do XML (`grupoDaDeficiencia`, `grupoDosDependentes`), sem outro nome nem "S"/"sim".
  const simOuNao = (b: unknown) => (b === true ? 'sim' : 'não');
  const def = p.deficiencia && typeof p.deficiencia === 'object' && !Array.isArray(p.deficiencia) ? (p.deficiencia as Partial<Deficiencia>) : null;
  const NOME_DA_DEFICIENCIA: Record<(typeof DEFICIENCIAS_DO_ESOCIAL)[number][1], string> = {
    fisica: 'física',
    visual: 'visual',
    auditiva: 'auditiva',
    mental: 'mental',
    intelectual: 'intelectual',
    reabilitado: 'reabilitado ou readaptado',
  };
  const tiposDeDef = def ? DEFICIENCIAS_DO_ESOCIAL.filter(([, chave]) => def[chave] === true).map(([, chave]) => NOME_DA_DEFICIENCIA[chave]) : [];
  const deps: Partial<Dependente>[] = Array.isArray(p.dependentes)
    ? p.dependentes.filter((x: unknown): x is Partial<Dependente> => !!x && typeof x === 'object' && !Array.isArray(x))
    : [];
  const linhasDoArquivo = [
    'DADOS PARA O REGISTRO NO eSOCIAL (S-2190 e S-2200)',
    `Gerado pelo Regem em ${new Date().toISOString()}. Documento com dado pessoal: guarde só o tempo necessário.`,
    '',
    `Loja: ${v(d.lojaNome)} · CNPJ ${v(d.cnpjDaLoja)}`,
    `CNPJ do sindicato: ${v(d.cnpjSindicato)}`,
    '',
    `Nome civil: ${v(p.nomeCivil ?? d.nomeDoCadastro)}`,
    `Nome social: ${v(p.nomeSocial)}`,
    `CPF: ${cpf}`,
    `Data de nascimento: ${v(diaBr(p.nascimento))}`,
    `Sexo: ${v(p.sexo)}`,
    `Raça/cor (código do eSocial): ${v(p.racaCor)}`,
    `Escolaridade (código do eSocial): ${v(p.grauInstr)}`,
    `Estado civil (código do eSocial): ${v(p.estadoCivil)}`,
    `País de nascimento / nacionalidade (códigos): ${v(p.paisNascimento)} / ${v(p.paisNacionalidade)}`,
    `Endereço: ${v(e.logradouro)}, ${v(e.numero)}${e.complemento ? ` ${e.complemento}` : ''} · ${v(e.bairro)} · CEP ${v(e.cep)} · município ${v(e.codMunicipio)} · ${v(e.uf)}`,
    `Deficiência: ${def === null ? 'não informado' : tiposDeDef.length ? tiposDeDef.join(', ') : 'não tem'}` +
      (tiposDeDef.length && typeof def?.observacao === 'string' && def.observacao.trim() ? ` · observação: ${v(def.observacao)}` : ''),
    `Dependentes: ${deps.length || 'nenhum'}`,
    ...deps.map(
      (x, i) =>
        `  ${i + 1}. ${v(x.nome)} · nascimento ${v(diaBr(typeof x.nascimento === 'string' ? x.nascimento.slice(0, 10) : null))}` +
        ` · CPF ${v(x.cpf)} · tipo ${v(x.tipo)}${x.tipo === '99' ? ` (${v(x.descricao)})` : ''}` +
        ` · imposto de renda ${simOuNao(x.irrf)} · salário-família ${simOuNao(x.salarioFamilia)}` +
        ` · incapaz para o trabalho ${simOuNao(x.incapaz)}`,
    ),
    '',
    `Vínculo: ${d.vinculo === 'intermitente' ? 'intermitente (categoria 111)' : `CLT ${d.vinculo === 'clt_12x36' ? '12x36' : '5x2'} (categoria 101)`}`,
    `Função: ${v(d.funcaoNome)} · cargo ${v(d.nomeCargo)} · CBO ${v(d.cbo)}`,
    `${d.vinculo === 'intermitente' ? 'Valor da hora' : 'Salário do mês'}: ${d.valorCentavos ? reais(d.valorCentavos) : '—'}`,
    `Jornada: ${v(hor?.dscJorn)}`,
    `Matrícula: ${v(d.matricula)}`,
    `Data de início: ${v(diaBr(d.dataInicio))}`,
    '',
    'Depois de enviar, mande o número do recibo à loja: ela lança em Pessoas › Contratação › Admissões, na gaveta da pessoa.',
  ];
  return linhasDoArquivo.join('\r\n') + '\r\n';
}
