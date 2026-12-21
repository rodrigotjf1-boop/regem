import { createHash } from 'node:crypto';
import { cpfValido } from '../../common/validadores-br';
import type { VinculoDaAdmissao } from '../admissao/comum/itens-da-admissao';
import type { BaseColetiva, TurnoDaVaga } from './textos/clt-v1';
import { comecaComExperiencia, Experiencia, prazosDaExperiencia } from './experiencia';
import { contratoClt12x36V3, contratoClt5x2V3 } from './textos/clt-v3';
import { cpfComMascara, dataBr, DocumentoMontado, EnderecoDaPessoa, enderecoEmTexto, PartesDoContrato, Sexo } from './textos/comum';
import { contratoIntermitenteV3 } from './textos/intermitente-v3';
import { regulamentoInternoV3 } from './textos/regras-v3';
import { termoDeImagemV3 } from './textos/termo-imagem-v3';
import { termoDoUniformeV1 } from './textos/uniforme-v1';
import { declaracaoVtV3 } from './textos/vt-v3';
import type { Uniforme } from './uniforme';

// MONTAR O ENVELOPE (frente 2 da contratação, mig 584) — PURO: recebe os dados já lidos do banco (a admissão, os dados
// pessoais, a loja, o ajuste) e devolve o que falta para montar ou o conteúdo montado. O conteúdo é o que se imprime e o que
// vai ao provedor; o `conteudo_sha256` é o resumo do JSON CANÔNICO dele (as chaves em ordem), prova de que o texto não mudou
// depois de montado. O serviço grava os dois juntos.
//
// O envelope de admissão: o contrato (intermitente, CLT 12x36 ou 5x2), a declaração do vale-transporte e, com o texto nos
// Ajustes, o regulamento interno da loja; e, com o uniforme nos Ajustes (mig 607), o termo dele. O termo de imagem e voz: envelope à parte, só se a pessoa pediu no link (CI-19).
// Desde 20/12/2026 sai a versão 2 dos textos: cada documento termina com o aviso de aceite. E, no mesmo dia, a versão 3 (pedido
// do dono: "o padrão sempre começa com contrato de experiência" e "cláusula sem brecha"): o CLT começa com a experiência de 45 +
// 45 dias, com as datas escritas a partir do 1º dia de trabalho (`experiencia.ts`), que por isso tem de estar informado e não
// pode ter passado; quem tem menos de 18 anos assina no papel, com o responsável legal (a terceira linha de assinatura), e não
// assina o termo de imagem e voz pelo Regem (a autorização é do responsável, e o Regem ainda não a colhe).

export type TipoQueMonta = 'admissao' | 'termo_imagem';

export interface DadosParaMontar {
  tipo: TipoQueMonta;
  vinculo: VinculoDaAdmissao;
  /** Quando foi montado (ISO) — vai no conteúdo. */
  agora: string;
  /** O dia de hoje no fuso da operação (`hojeISO()`, AAAA-MM-DD): a data de início do CLT não pode ter passado. */
  hoje: string;
  /** O 1º dia de trabalho (`admissao.data_inicio`, AAAA-MM-DD), ou nulo se ninguém informou. */
  dataInicio: string | null;
  /** Menos de 18 anos (`admissao.menor_18`, pela data de nascimento do link). */
  menor18: boolean;
  /** Já foi admitida nesta empresa (`SQL_JA_ADMITIDA_ANTES`): o CLT começa sem experiência. */
  jaAdmitidaAntes: boolean;
  /** A pessoa mandou os dados pelo link (`admissao.dados_recebidos_em`). */
  dadosRecebidos: boolean;
  empregadora: { razaoSocial: string; cnpj: string | null; loja: string; endereco: string | null };
  pessoa: {
    nome: string | null;
    primeiroNome: string | null;
    cpf: string | null;
    sexo: Sexo;
    telefone: string | null;
    endereco: EnderecoDaPessoa | null;
  };
  funcao: string;
  horaDiaCentavos: number | null;
  horaNoiteCentavos: number | null;
  salarioMesCentavos: number | null;
  turno: TurnoDaVaga | null;
  /** A convenção ou o acordo coletivo vigente que permite a 12x36 (só o 12x36 precisa). */
  base12x36: BaseColetiva | null;
  vt: { quer: boolean | null; meios: string[] };
  /** 30 para o entregador de moto (`periculosidadeDoTurno`, a mesma régua da convocação e da conta do dia); 0 para os outros. */
  periculosidadePct: number;
  regras: { texto: string; versao: string } | null;
  /** O uniforme dos Ajustes (mig 607), ou nulo: sem ele, o envelope sai sem o termo do uniforme. */
  uniforme: Uniforme | null;
  assinante: { nome: string; papel: 'presidente' | 'gerente' } | null;
  /** Quem assina pela loja escolhido nos Ajustes que não vale mais (saiu, mudou de cargo ou de loja). */
  assinanteNaoVale: boolean;
  termoPedido: boolean;
}

export interface ConteudoDoEnvelope {
  formato: 1;
  tipo: TipoQueMonta;
  modelo: 'intermitente' | 'clt_12x36' | 'clt_5x2' | 'termo_imagem';
  montadoEm: string;
  empregadora: PartesDoContrato['empregadora'];
  pessoa: { nome: string; cpf: string; endereco: string };
  /** `responsavel`: a terceira linha, de quem tem menos de 18 anos (versão 3 em diante). */
  assinaturas: { pessoa: string; loja: string; responsavel?: string };
  /**
   * As datas da experiência do contrato (versão 3 em diante, só no envelope de admissão; nulo = sem experiência). O eSocial lê
   * daqui (`experienciaQueVale`): o envelope sem a chave (versões 1 e 2) é contrato sem prazo.
   */
  experiencia?: Experiencia | null;
  documentos: DocumentoMontado[];
}

const CNPJ_FORMA = /^[0-9A-Z]{12}[0-9]{2}$/;

/** "12.ABC.345/01DE-35" — a máscara do CNPJ (numérico ou com letras). */
export function cnpjNoTexto(cnpj: string): string {
  return `${cnpj.slice(0, 2)}.${cnpj.slice(2, 5)}.${cnpj.slice(5, 8)}/${cnpj.slice(8, 12)}-${cnpj.slice(12)}`;
}

/**
 * O que falta para montar, em linguagem de dono (a gaveta mostra a lista; o servidor recusa com 400 e a mesma lista). Vazio
 * = pode montar. O termo de imagem: só falta a pessoa ter pedido (o resto dos dados ele não usa, além do nome e do CPF).
 */
export function oQueFaltaParaMontar(d: DadosParaMontar): string[] {
  const falta: string[] = [];
  if (!d.dadosRecebidos) falta.push('Os dados da pessoa, pelo link da admissão');
  if (!d.pessoa.nome?.trim()) falta.push('O nome da pessoa');
  if (!d.pessoa.cpf || !cpfValido(d.pessoa.cpf)) falta.push('O CPF da pessoa');
  if (d.tipo === 'termo_imagem') {
    if (!d.termoPedido) falta.push('O pedido do termo de imagem e voz, que a pessoa marca no link');
    if (d.menor18) {
      falta.push(
        'Quem tem menos de 18 anos não assina o termo de imagem e voz pelo Regem: a autorização é do responsável legal (Código Civil, art. 1.634, VII), e o Regem ainda não colhe essa assinatura',
      );
    }
    return falta;
  }
  // O CLT começa com a experiência, que conta do 1º dia de trabalho: sem ele, ou com ele já passado, não há o que escrever (a
  // experiência é assinada até o 1º dia — feita depois, a Justiça a lê como contrato sem prazo). O caminho do botão: V65.
  if (comecaComExperiencia(d.vinculo, d.jaAdmitidaAntes)) {
    if (!d.dataInicio) {
      falta.push('O 1º dia de trabalho, de onde conta a experiência: em "Registro no eSocial, com o recibo", toque "Informar a data de início"');
    } else if (d.dataInicio < d.hoje) {
      falta.push(
        `O 1º dia de trabalho (${dataBr(d.dataInicio)}) já passou, e a experiência se assina até ele: se a pessoa ainda não começou, em "Registro no eSocial, com o recibo", toque "Mudar a matrícula ou a data de início"; se já começou, fale com a contabilidade antes de montar`,
      );
    }
  }
  if (!enderecoEmTexto(d.pessoa.endereco)) falta.push('O endereço da pessoa');
  if (!d.empregadora.cnpj || !CNPJ_FORMA.test(d.empregadora.cnpj)) falta.push('O CNPJ da empresa');
  if (d.assinanteNaoVale) falta.push('Quem assina pela loja saiu ou mudou de cargo: escolha outra pessoa nos Ajustes');
  else if (!d.assinante) falta.push('Quem assina pela loja (um presidente ou o gerente da loja)');
  if (d.vinculo === 'intermitente' && !(Number(d.horaDiaCentavos) > 0 && Number(d.horaNoiteCentavos) > 0)) falta.push('O valor da hora');
  if (d.vinculo !== 'intermitente' && !(Number(d.salarioMesCentavos) > 0)) falta.push('O salário do mês');
  if (d.vinculo === 'clt_12x36' && !d.base12x36) falta.push('A convenção ou o acordo coletivo vigente que permite a 12x36');
  return falta;
}

/** Monta o conteúdo. Só chame com `oQueFaltaParaMontar` vazio (lança se faltar algo — é erro de programa, não do usuário). */
export function montarConteudo(d: DadosParaMontar): { conteudo: ConteudoDoEnvelope; versaoTexto: string } {
  const falta = oQueFaltaParaMontar(d);
  if (falta.length) throw new Error(`montarConteudo chamado com o que falta: ${falta.length} item(ns)`);
  const nome = d.pessoa.nome!.trim();
  const primeiro = (d.pessoa.primeiroNome ?? nome.split(/\s+/)[0]).trim() || nome;
  const cpf = cpfComMascara(String(d.pessoa.cpf).replace(/\D/g, ''));
  const enderecoPessoa = enderecoEmTexto(d.pessoa.endereco) ?? '';
  const cnpj = d.empregadora.cnpj && CNPJ_FORMA.test(d.empregadora.cnpj) ? cnpjNoTexto(d.empregadora.cnpj) : '';
  const empregadora = { ...d.empregadora, cnpj };
  const assinaturaLoja = d.assinante ? `${d.assinante.nome}, pela ${d.empregadora.razaoSocial}` : `Pela ${d.empregadora.razaoSocial}`;

  if (d.tipo === 'termo_imagem') {
    const doc = termoDeImagemV3({ nome, primeiroNome: primeiro, cpf, sexo: d.pessoa.sexo, razaoSocial: d.empregadora.razaoSocial, cnpj });
    return {
      conteudo: {
        formato: 1,
        tipo: 'termo_imagem',
        modelo: 'termo_imagem',
        montadoEm: d.agora,
        empregadora,
        pessoa: { nome, cpf, endereco: enderecoPessoa },
        assinaturas: { pessoa: nome, loja: assinaturaLoja },
        documentos: [doc],
      },
      versaoTexto: doc.versao,
    };
  }

  const partes: PartesDoContrato = {
    empregadora,
    pessoa: { nome, cpf, endereco: enderecoPessoa, telefone: d.pessoa.telefone, sexo: d.pessoa.sexo },
    assinante: d.assinante!,
  };
  // O contrato cita o regulamento só quando ele vai no envelope (a mesma condição do documento, mais abaixo).
  const regras = d.regras?.texto?.trim() ? d.regras : null;
  const vtQuer = d.vt.quer === true;
  const intermitente = d.vinculo === 'intermitente';
  const menor18 = d.menor18 === true;
  const experiencia = comecaComExperiencia(d.vinculo, d.jaAdmitidaAntes) ? prazosDaExperiencia(d.dataInicio!) : null;
  const comuns = { partes, funcao: d.funcao, regulamentoVersao: regras?.versao ?? null, vtQuer, periculosidadePct: d.periculosidadePct, menor18 };
  const contrato = intermitente
    ? contratoIntermitenteV3({ ...comuns, horaDiaCentavos: d.horaDiaCentavos!, horaNoiteCentavos: d.horaNoiteCentavos! })
    : d.vinculo === 'clt_12x36'
      ? contratoClt12x36V3({ ...comuns, experiencia, salarioMesCentavos: d.salarioMesCentavos!, turno: d.turno, base: d.base12x36! })
      : contratoClt5x2V3({ ...comuns, experiencia, salarioMesCentavos: d.salarioMesCentavos!, turno: d.turno });
  const documentos: DocumentoMontado[] = [
    contrato,
    declaracaoVtV3({
      nome,
      primeiroNome: primeiro,
      cpf,
      endereco: enderecoPessoa,
      quer: vtQuer,
      meios: d.vt.meios,
      sexo: d.pessoa.sexo,
      intermitente,
      menor18,
    }),
  ];
  if (regras) {
    documentos.push(
      regulamentoInternoV3({ nome, cpf, loja: d.empregadora.loja, texto: regras.texto, versao: regras.versao, intermitente, menor18 }),
    );
  }
  if (d.uniforme) {
    documentos.push(
      termoDoUniformeV1({
        nome,
        primeiroNome: primeiro,
        cpf,
        sexo: d.pessoa.sexo,
        razaoSocial: d.empregadora.razaoSocial,
        cnpj,
        loja: d.empregadora.loja,
        uniforme: d.uniforme,
        intermitente,
        menor18,
      }),
    );
  }
  return {
    conteudo: {
      formato: 1,
      tipo: 'admissao',
      modelo: d.vinculo,
      montadoEm: d.agora,
      empregadora,
      pessoa: { nome, cpf, endereco: enderecoPessoa },
      assinaturas: menor18
        ? { pessoa: nome, loja: assinaturaLoja, responsavel: `Responsável legal de ${nome} (nome e CPF)` }
        : { pessoa: nome, loja: assinaturaLoja },
      experiencia,
      documentos,
    },
    versaoTexto: documentos.map((x) => x.versao).join('+'),
  };
}

/** O JSON canônico: as chaves de cada objeto em ordem (o mesmo conteúdo dá sempre o mesmo texto, em qualquer máquina). */
export function jsonCanonico(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(jsonCanonico).join(',')}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o)
    .filter((k) => o[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${jsonCanonico(o[k])}`)
    .join(',')}}`;
}

export function sha256DoConteudo(c: unknown): string {
  return createHash('sha256').update(jsonCanonico(c), 'utf8').digest('hex');
}

/** O resumo que a gaveta mostra ("No envelope"): o título e a linha de cada documento — sem CPF nem endereço. */
export function resumoDoConteudo(c: any): { codigo: string; titulo: string; detalhe: string }[] {
  const docs: any[] = Array.isArray(c?.documentos) ? c.documentos : [];
  return docs.map((x) => ({ codigo: String(x.codigo), titulo: String(x.titulo), detalhe: String(x.resumo ?? '') }));
}
