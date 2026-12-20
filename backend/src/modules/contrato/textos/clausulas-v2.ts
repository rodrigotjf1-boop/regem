import { Clausula, dataBr, Genero } from './comum';

// AS CLÁUSULAS QUE VALEM NOS TRÊS CONTRATOS, versão 2 (pedido do dono de 20/12/2026: "contrato bem amarrado", com o vale, a
// imagem, o regulamento interno e o aviso de aceite). Cada uma com a lei ao lado. O que a lei não deixa combinar fica dito do
// jeito dela: o dano só se desconta com a cláusula escrita (CLT, art. 462, §1º); o regulamento vai junto do contrato e não
// dentro dele, para poder mudar com nova ciência (CLT, art. 468; TST, Súmula 51, I); a imagem fica FORA do contrato, porque o
// consentimento exigido para trabalhar não vale como escolha (LGPD, art. 8º; CI-19). NÃO MUDE ESTE ARQUIVO: texto novo =
// `clausulas-v3.ts`, com a versão seguinte de cada contrato que as usa.

/** O que muda de um contrato para outro nas cláusulas comuns. */
export interface DadosComuns {
  g: Genero;
  intermitente: boolean;
  /** A versão do regulamento interno que vai no envelope (AAAA-MM-DD); nulo = a loja não escreveu o regulamento. */
  regulamentoVersao: string | null;
  /** A pessoa pediu o vale-transporte no link. */
  vtQuer: boolean;
}

/** "1. Função e local" … — o número é parte do texto: citar a cláusula pelo número vale no papel e na internet. */
export function numerar(clausulas: (Clausula | null)[]): Clausula[] {
  return clausulas.filter((c): c is Clausula => !!c).map((c, i) => ({ titulo: `${i + 1}. ${c.titulo}`, texto: c.texto }));
}

export function clausulaPericulosidade(g: Genero, pct: number): Clausula | null {
  if (!(pct > 0)) return null;
  return {
    titulo: 'Periculosidade',
    texto:
      `Quando trabalha com motocicleta, ${g.empregado} recebe mais ${pct}% sobre o valor das horas (CLT, art. 193, §§1º e 4º). ` +
      'O adicional entra na conta da noite, da hora extra, do descanso, das férias e do 13º. Só sai de moto quem está com a ' +
      'habilitação e os documentos do motofrete em dia (Lei 12.009/2009, art. 2º).',
  };
}

export function clausulaValeTransporte(d: DadosComuns): Clausula {
  return {
    titulo: 'Vale-transporte',
    texto: d.vtQuer
      ? `${d.g.Empregado} pediu o vale na declaração que acompanha este contrato. A loja credita, antes do trabalho, a ida e a volta ` +
        `dos dias ${d.intermitente ? 'de convocação aceita' : 'de trabalho'}, nunca em dinheiro (Decreto 10.854/2021, arts. 110 e 112).`
      : `${d.g.Empregado} declarou que não precisa do vale agora. Se passar a precisar, pede à loja a qualquer momento (Decreto ` +
        '10.854/2021, art. 112).',
  };
}

export function clausulaDescontos(g: Genero): Clausula {
  return {
    titulo: 'Descontos',
    texto:
      'Do pagamento só saem os descontos da lei, os da convenção coletiva e os autorizados por escrito. As partes combinam aqui ' +
      `que o dano que ${g.empregado} causar com culpa (descuido, negligência ou imprudência) pode ser descontado; o causado de ` +
      'propósito também (CLT, art. 462, §1º). Antes de descontar, a loja mostra o que houve e o valor, e ouve a explicação. O ' +
      'desgaste normal e o prejuízo do próprio negócio não se descontam (CLT, art. 2º).',
  };
}

export function clausulaUniforme(g: Genero): Clausula {
  return {
    titulo: 'Uniforme e equipamentos',
    texto:
      `A loja entrega de graça o uniforme que exigir e o equipamento de proteção (CLT, art. 166). ${g.Empregado} usa, cuida e ` +
      'devolve no fim do contrato o que for da loja (CLT, art. 158). A lavagem comum do uniforme fica com quem usa (CLT, art. ' +
      '456-A, parágrafo único).',
  };
}

export function clausulaRegulamento(d: DadosComuns): Clausula | null {
  if (!d.regulamentoVersao) return null;
  return {
    titulo: 'Regulamento interno',
    texto:
      `${d.g.Empregado} recebe com este contrato o regulamento interno da loja, versão de ${dataBr(d.regulamentoVersao)}, e se ` +
      'compromete a cumprir. Se ele mudar, a loja entrega a versão nova para nova ciência; a mudança que tire vantagem não vale ' +
      'para quem já trabalha (CLT, art. 468; TST, Súmula 51, I).',
  };
}

export function clausulaSigilo(g: Genero): Clausula {
  return {
    titulo: 'Sigilo',
    texto:
      `Durante o contrato e depois dele, ${g.empregado} guarda segredo sobre receitas, fichas técnicas, preços de compra, senhas ` +
      'e dados de clientes e de colegas, e só os usa no trabalho (CLT, art. 482, alínea "g").',
  };
}

export function clausulaDadosPessoais(g: Genero): Clausula {
  return {
    titulo: 'Dados pessoais',
    texto:
      'A loja usa os dados da admissão para cumprir este contrato e a lei: registro, ponto, pagamento, INSS, FGTS e saúde no ' +
      'trabalho (LGPD, arts. 7º, II e V, e 11, II, "a"). Eles vão só aos órgãos públicos, à contabilidade e aos sistemas que a ' +
      `loja usa para isso. ${g.Empregado} pode pedir para ver e corrigir os seus (LGPD, art. 18).`,
  };
}

export function clausulaImagem(): Clausula {
  return {
    titulo: 'Imagem e voz',
    texto:
      'Este contrato não autoriza o uso da imagem nem da voz em propaganda (Constituição Federal, art. 5º, X). A autorização, ' +
      'para quem quiser dar, é um termo à parte: não assinar não muda nada no trabalho.',
  };
}

export function clausulaOutrasRegras(): Clausula {
  return {
    titulo: 'Outras regras',
    texto:
      'O que não está aqui segue a CLT e a convenção coletiva da categoria. Este contrato só muda por escrito, com a assinatura ' +
      'das duas partes, e sem prejuízo para quem trabalha (CLT, art. 468).',
  };
}

export function clausulaAssinatura(): Clausula {
  return {
    titulo: 'Assinatura',
    texto:
      'As duas partes aceitam a assinatura eletrônica deste contrato e dos documentos que o acompanham, confirmada pelo código ' +
      'que chega ao celular de quem assina, como prova de quem assinou e do que foi assinado (MP 2.200-2/2001, art. 10, §2º). No ' +
      'papel, são duas vias iguais, uma para cada parte.',
  };
}

// ── O aviso de aceite (no fim de CADA documento, logo acima das assinaturas) ──

const DOCUMENTO = {
  contrato: { lido: 'este contrato inteiro', fim: 'Assino por vontade própria e recebo uma cópia.' },
  vt: { lido: 'esta declaração inteira', fim: 'O que informei é verdade. Assino por vontade própria e recebo uma cópia.' },
  regulamento: { lido: 'este regulamento inteiro', fim: 'Vou cumprir o que está nele. Assino por vontade própria e recebo uma cópia.' },
  termo: { lido: 'este termo inteiro', fim: 'Autorizo porque quero, sem obrigação, e recebo uma cópia.' },
} as const;

/** "Eu, Carla Souza, li este contrato inteiro, pude tirar as minhas dúvidas, entendi e concordo com todos os termos…" */
export function aceite(oQue: keyof typeof DOCUMENTO, nome: string): string {
  const d = DOCUMENTO[oQue];
  return `Eu, ${nome}, li ${d.lido}, pude tirar as minhas dúvidas antes de assinar, entendi e concordo com todos os termos. ${d.fim}`;
}
