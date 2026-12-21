import { aceite as aceiteV2, clausulaDadosPessoais, clausulaDescontos, clausulaRegulamento, DadosComuns as DadosComunsV2 } from './clausulas-v2';
import { Clausula, Genero } from './comum';

// AS CLÁUSULAS QUE VALEM NOS TRÊS CONTRATOS, versão 3 (pedido do dono de 20/12/2026: "projetar contrato com cláusula sem
// brecha… se baseie sempre nas leis trabalhistas e direitos dos colaboradores e das empresas, e o que determina sindicatos
// locais e decisões judiciais"; e "imagem e voz"). O que muda da versão 2, cada um com a fonte:
// - Função: as tarefas compatíveis fazem parte dela (CLT, art. 456, parágrafo único) — fecha a dúvida do "acúmulo".
// - Vale-transporte: no cartão; em dinheiro SÓ se a convenção coletiva da categoria permitir (Decreto 10.854/2021, art. 110 —
//   das duas convenções de bares e restaurantes lidas no Rio, uma permite e a outra não fala de vale). Sem atualizar o endereço, o vale
//   fica suspenso (art. 112, §1º).
// - Uniforme: a marca da loja e a de parceiros no uniforme não dependem de autorização de imagem (CLT, art. 456-A).
// - Saúde e segurança (nova): os exames, o equipamento de proteção e a recusa sem motivo como falta (CLT, arts. 158 e 168).
// - Sigilo: também não fotografar nem filmar clientes, colegas, a cozinha ou documentos para publicar (Constituição, art. 5º, X).
// - Imagem e voz no contrato: a autorização segue FORA dele (LGPD, art. 8º; CI-19), agora com o Código Civil, art. 20.
// - Menor de 18 (nova): assina com o responsável legal, sem noite nem serviço perigoso ou insalubre, e a quitação do fim só
//   com o responsável (Código Civil, arts. 4º, I, e 1.634, VII; Constituição, art. 7º, XXXIII; CLT, arts. 404, 405 e 439).
// - Outras regras: a cláusula anulada não derruba as outras (Código Civil, art. 184).
// - Assinatura: o responsável legal também assina, quando há.
// Os descontos, o regulamento e os dados pessoais seguem os da versão 2, palavra por palavra (saem de lá).
// NÃO MUDE ESTE ARQUIVO: texto novo = `clausulas-v4.ts`, com a versão seguinte de cada contrato que as usa.

export { clausulaDadosPessoais, clausulaDescontos, clausulaRegulamento };

export interface DadosComuns extends DadosComunsV2 {
  /** "Menor de 18" pela data de nascimento do link (mig 582): assina no papel, com o responsável legal. */
  menor18: boolean;
}

/** "1. Função e local" … — o número é parte do texto: citar a cláusula pelo número vale no papel e na internet. */
export function numerar(clausulas: (Clausula | null)[]): Clausula[] {
  return clausulas.filter((c): c is Clausula => !!c).map((c, i) => ({ titulo: `${i + 1}. ${c.titulo}`, texto: c.texto }));
}

/** A função e o local. No CLT, outra loja da empresa na mesma cidade não é transferência; no intermitente, a convocação diz. */
export function clausulaFuncaoELocal(funcao: string, loja: string, intermitente: boolean): Clausula {
  const local = intermitente
    ? `Trabalha na loja ${loja} ou em outra loja da empresa na mesma cidade, a que a convocação disser.`
    : `Trabalha na loja ${loja}. Passar a outra loja da empresa na mesma cidade, sem mudar de casa, não é transferência ` +
      '(CLT, art. 469); se o caminho ficar mais caro, a loja paga a diferença do transporte (TST, Súmula 29).';
  return {
    titulo: 'Função e local',
    texto:
      `${funcao}. As tarefas compatíveis com a função e com a condição pessoal de quem trabalha fazem parte dela (CLT, art. ` +
      `456, parágrafo único). ${local}`,
  };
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
  const dias = d.intermitente ? 'de convocação aceita' : 'de trabalho';
  return {
    titulo: 'Vale-transporte',
    texto: d.vtQuer
      ? `${d.g.Empregado} pediu o vale na declaração que acompanha este contrato. A loja entrega a ida e a volta dos dias ${dias}, ` +
        'antes do trabalho, no cartão de transporte; em dinheiro, só se a convenção coletiva da categoria permitir (Decreto ' +
        '10.854/2021, art. 110). O desconto é de até 6% do salário básico, na proporção dos vales do período e nunca maior que ' +
        `o valor deles (arts. 114 e 115). ${d.g.Empregado} avisa a loja quando mudar de endereço ou de caminho; sem o aviso, o ` +
        'vale fica suspenso (art. 112, §1º).'
      : `${d.g.Empregado} declarou que não precisa do vale agora. Se passar a precisar, pede à loja a qualquer momento, com o ` +
        'endereço e os meios de transporte (Decreto 10.854/2021, art. 112).',
  };
}

export function clausulaUniforme(g: Genero): Clausula {
  return {
    titulo: 'Uniforme e equipamentos',
    texto:
      `A loja entrega de graça o uniforme que exigir e o equipamento de proteção (CLT, art. 166). ${g.Empregado} usa, cuida e ` +
      'devolve no fim do contrato o que for da loja (CLT, art. 158). O uniforme pode levar a marca da loja e a de parceiros dela ' +
      '(CLT, art. 456-A). A lavagem comum do uniforme fica com quem usa (CLT, art. 456-A, parágrafo único).',
  };
}

export function clausulaSaudeESeguranca(g: Genero): Clausula {
  return {
    titulo: 'Saúde e segurança',
    texto:
      `${g.Empregado} faz o exame médico antes de começar e os que a lei pedir depois, pagos pela loja (CLT, art. 168). A loja ` +
      'entrega os equipamentos de proteção e ensina o uso; quem trabalha usa e segue as normas de segurança e de higiene dos ' +
      'alimentos da loja. Recusar sem justificativa o equipamento ou a norma é falta (CLT, art. 158, parágrafo único).',
  };
}

export function clausulaSigilo(g: Genero): Clausula {
  return {
    titulo: 'Sigilo e imagem dos outros',
    texto:
      `Durante o contrato e depois dele, ${g.empregado} guarda segredo sobre receitas, fichas técnicas, preços de compra, senhas ` +
      'e dados de clientes e de colegas, e só os usa no trabalho (CLT, art. 482, alínea "g"). Não fotografa nem filma clientes, ' +
      'colegas, a cozinha ou documentos da loja para publicar sem autorização (Constituição Federal, art. 5º, X).',
  };
}

export function clausulaImagem(): Clausula {
  return {
    titulo: 'Imagem e voz',
    texto:
      'Este contrato não autoriza o uso da imagem nem da voz em propaganda (Constituição Federal, art. 5º, X e XXVIII, "a"; ' +
      'Código Civil, art. 20). A autorização, para quem quiser dar, é um termo à parte: não assinar não muda nada no trabalho.',
  };
}

/** Quem tem menos de 18 anos (mig 582). Nulo para os outros. */
export function clausulaMenor(d: DadosComuns): Clausula | null {
  if (!d.menor18) return null;
  return {
    titulo: 'Menor de 18 anos',
    texto:
      `${d.g.Empregado} tem menos de 18 anos e assina com a assistência do responsável legal, que também assina e escreve o ` +
      'nome e o CPF ao lado da assinatura (Código Civil, arts. 4º, I, e 1.634, VII). Não trabalha das 22h às 5h, nem em serviço ' +
      'perigoso, insalubre ou que prejudique a saúde, a moral ou a escola (Constituição Federal, art. 7º, XXXIII; CLT, arts. ' +
      '403, 404 e 405). A quitação do fim do contrato só vale com o responsável (CLT, art. 439).',
  };
}

export function clausulaOutrasRegras(): Clausula {
  return {
    titulo: 'Outras regras',
    texto:
      'O que não está aqui segue a CLT e a convenção coletiva da categoria. Este contrato só muda por escrito, com a assinatura ' +
      'das duas partes, e sem prejuízo para quem trabalha (CLT, art. 468). Se uma cláusula for anulada, as outras continuam ' +
      'valendo (Código Civil, art. 184).',
  };
}

export function clausulaAssinatura(d: { menor18: boolean }): Clausula {
  return {
    titulo: 'Assinatura',
    texto: d.menor18
      ? 'Este contrato e os documentos que o acompanham são assinados no papel, em duas vias iguais, uma para cada parte, pela ' +
        'pessoa contratada, pelo responsável legal dela e pela loja.'
      : 'As duas partes aceitam a assinatura eletrônica deste contrato e dos documentos que o acompanham, confirmada pelo código ' +
        'que chega ao celular de quem assina, como prova de quem assinou e do que foi assinado (MP 2.200-2/2001, art. 10, §2º). ' +
        'No papel, são duas vias iguais, uma para cada parte.',
  };
}

/**
 * O aviso de aceite — as frases da versão 2; de quem tem menos de 18 anos, mais a do responsável legal, que assina junto (o
 * PDF põe a linha dele: `assinaturas.responsavel`).
 */
export function aceite(oQue: Parameters<typeof aceiteV2>[0], nome: string, menor18 = false): string {
  const base = aceiteV2(oQue, nome);
  return menor18
    ? `${base} Eu, responsável legal de ${nome}, também li tudo, entendi, concordo e assisto esta assinatura (Código Civil, art. 1.634, VII).`
    : base;
}
