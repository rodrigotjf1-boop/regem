import type { Ocorrencia } from './esocial-soap';

// AS OCORRÊNCIAS DO eSOCIAL EM LINGUAGEM DE DONO (frente 2 da contratação; o protótipo, aba "eSocial": "Recusado pela
// procuração" e "Recusado por um dado"). O código e a frase OFICIAL ficam guardados em `esocial_envio.ocorrencias` como
// vieram; a tradução é feita na LEITURA (muda a frase sem mexer no guardado).
//
// Os códigos (MOD v1.16, 7.6.10 e 8.6 — https://www.gov.br/esocial/pt-br/documentacao-tecnica/manuais/996775-manualorientacaodesenvolvedoresocialv1-16.pdf):
//   do LOTE — 101 aguardando, 201 sucesso, 202 com advertências, 301 erro do servidor, 401–405 lote incorreto;
//   do EVENTO — 201/202 sucesso, 401 conteúdo, 402 schema, 403 leiaute, 404 certificado, 405 assinatura, 406 grupo,
//     407 precedência, 409/410 procuração, 411 assinante sem procuração.
// Os de 3 a 4 dígitos de dentro das ocorrências são as regras de validação do leiaute (a tabela "Regras de validação" da
// documentação técnica): a frase oficial descreve a regra, sem o dado da pessoa.
//
// Os códigos do REGEM (`regem-…`) explicam o que aconteceu do nosso lado, sem resposta do eSocial.

export const OCORRENCIA_DO_REGEM = {
  naoEnviou: 'regem-nao-enviou',
  semProtocolo: 'regem-sem-protocolo',
  chamadaRecusada: 'regem-chamada-recusada',
  loteRecusado: 'regem-lote-recusado',
} as const;

export interface Traducao {
  /** O tipo do recusado — a tela escolhe o desenho por ele. */
  motivo: 'procuracao' | 'dado' | 'formato' | 'certificado' | 'ordem' | 'nao_saiu' | 'sem_resposta' | 'outro';
  titulo: string;
  texto: string;
  oQueFazer: string[];
  /** A frase de um dado: qual dado (para "Confira {dado} com o documento"). */
  dado: string | null;
}

const temCodigo = (ocs: Ocorrencia[], ...codigos: string[]) => ocs.some((o) => codigos.includes(String(o.codigo).trim()));
const textoDe = (ocs: Ocorrencia[]) => ocs.map((o) => `${o.descricao} ${o.localizacao ?? ''}`).join(' ').toLowerCase();

/** O dado que a regra cita (pela frase oficial ou pela localização), no nome que a loja conhece. */
function dadoCitado(t: string): string | null {
  const pares: Array<[RegExp, string]> = [
    [/nascimento|dtnascto/, 'a data de nascimento'],
    [/\bcpf|cpftrab/, 'o CPF'],
    [/\bnome|nmtrab/, 'o nome'],
    [/\bcbo/, 'o CBO da função'],
    [/sindicato|cnpjsindcategprof/, 'o CNPJ do sindicato'],
    [/matr[ií]cula/, 'a matrícula'],
    [/admiss[aã]o|dtadm/, 'a data de início'],
    [/munic[ií]pio|codmunic/, 'a cidade do endereço'],
    [/\bcep\b/, 'o CEP'],
    [/sal[aá]rio|vrsalfx/, 'o valor da hora ou do salário'],
  ];
  for (const [re, nome] of pares) if (re.test(t)) return nome;
  return null;
}

/**
 * A tradução de um envio recusado (ou parado sem resposta). `nome` é o nome da pessoa e `loja` o da loja, para as frases
 * do protótipo.
 */
export function traduzirOcorrencias(ocs: Ocorrencia[] | null | undefined, ctx: { nome: string; loja: string }): Traducao {
  const lista = Array.isArray(ocs) ? ocs : [];
  const t = textoDe(lista);
  if (temCodigo(lista, '409', '410', '411') || /procura[cç][aã]o/.test(t))
    return {
      motivo: 'procuracao',
      titulo: 'O eSocial recusou: falta a procuração',
      texto: `A empresa ainda não deu à DMS a procuração no e-CAC para este envio (a ocorrência 411). Nada foi registrado.`,
      oQueFazer: [
        'O presidente dá a procuração no e-CAC. O passo a passo está em Pessoas › Contratação › Ajustes › eSocial.',
        'Envie de novo. Se o 1º turno estiver perto, peça à contabilidade para enviar e lance o recibo aqui.',
      ],
      dado: null,
    };
  if (temCodigo(lista, OCORRENCIA_DO_REGEM.naoEnviou))
    return {
      motivo: 'nao_saiu',
      titulo: 'O envio não saiu',
      texto: 'O Regem não conseguiu falar com o eSocial agora. Nada foi registrado.',
      oQueFazer: ['Envie de novo em alguns minutos.', 'Se o 1º turno estiver perto, peça à contabilidade para enviar e lance o recibo aqui.'],
      dado: null,
    };
  if (temCodigo(lista, OCORRENCIA_DO_REGEM.semProtocolo))
    return {
      motivo: 'sem_resposta',
      titulo: 'O eSocial não confirmou o recebimento',
      texto:
        'O envio saiu, mas o eSocial não devolveu o protocolo, e sem ele não dá para consultar o resultado. Pelo que se sabe, nada foi registrado.',
      oQueFazer: [
        'Peça à contabilidade para conferir no eSocial se a admissão aparece. Se aparecer, lance o recibo aqui.',
        'Se não aparecer, envie de novo.',
      ],
      dado: null,
    };
  if (temCodigo(lista, '404', '405'))
    return {
      motivo: 'certificado',
      titulo: 'O eSocial recusou a assinatura',
      texto: 'O problema está no certificado que assina pela DMS, não nos dados da pessoa. Nada foi registrado. A DMS vê este caso no Console dela.',
      oQueFazer: ['Envie de novo mais tarde.', 'Se o 1º turno estiver perto, peça à contabilidade para enviar e lance o recibo aqui.'],
      dado: null,
    };
  if (temCodigo(lista, '407'))
    return {
      motivo: 'ordem',
      titulo: 'O eSocial pediu um registro antes deste',
      texto:
        'Falta no eSocial um cadastro da empresa ou da loja que vem antes da admissão (o empregador ou o estabelecimento). Nada foi registrado.',
      oQueFazer: ['Peça à contabilidade para conferir o cadastro da empresa no eSocial.', 'Depois, envie de novo.'],
      dado: null,
    };
  const dado = dadoCitado(t);
  if (dado && !temCodigo(lista, '402', '403', OCORRENCIA_DO_REGEM.chamadaRecusada, OCORRENCIA_DO_REGEM.loteRecusado)) {
    const nasc = dado === 'a data de nascimento';
    return {
      motivo: 'dado',
      titulo: `O eSocial recusou um dado: ${dado}`,
      texto: nasc
        ? `A data informada não confere com a do CPF de ${ctx.nome} na Receita. Nada foi registrado.`
        : `${dado.charAt(0).toUpperCase()}${dado.slice(1)} não passou numa regra do eSocial. Nada foi registrado.`,
      oQueFazer: nasc
        ? [
            `Confira a data com o documento de ${ctx.nome}.`,
            'Se ela digitou errado, ela corrige no link seguro. Se o CPF dela está com a data errada, ela corrige na Receita.',
            'Envie de novo.',
          ]
        : [`Confira ${dado} com o documento de ${ctx.nome} e com o contrato.`, 'Corrija na origem e envie de novo.'],
      dado,
    };
  }
  if (temCodigo(lista, '402', '403', OCORRENCIA_DO_REGEM.chamadaRecusada, OCORRENCIA_DO_REGEM.loteRecusado))
    return {
      motivo: 'formato',
      titulo: 'O eSocial recusou o formato do registro',
      texto: 'O problema é do lado do Regem, não dos dados da pessoa. Nada foi registrado. A DMS vê este caso no Console dela.',
      oQueFazer: ['Envie de novo mais tarde.', 'Se o 1º turno estiver perto, peça à contabilidade para enviar e lance o recibo aqui.'],
      dado: null,
    };
  return {
    motivo: 'outro',
    titulo: 'O eSocial recusou o registro',
    texto: 'Nada foi registrado. O motivo oficial está abaixo, como o eSocial mandou.',
    oQueFazer: ['Mostre o motivo à contabilidade.', 'Corrija o que ela apontar e envie de novo.'],
    dado: null,
  };
}

/** Uma ocorrência criada pelo Regem (sem resposta do eSocial). */
export const ocorrenciaDoRegem = (codigo: string, descricao: string): Ocorrencia => ({
  codigo,
  descricao: descricao.slice(0, 500),
  tipo: null,
  localizacao: null,
});
