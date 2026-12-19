import { cnpjLimpo, cnpjValido } from '../../common/cnpj';

// QUEM VENDE NO CARDÁPIO (C6 do AG0): a razão social e o CNPJ que a ficha "Informações da loja" mostra ao cliente — o
// Decreto 7.962/2013 (comércio eletrônico, art. 2º, I) pede o nome empresarial e a inscrição de quem vende em destaque
// no site. Só o CNPJ sai: o CPF de quem é pessoa física é dado pessoal do dono e não aparece (a mesma regra do "Saiba
// mais" da origem do anúncio).
//
// De onde vem, nesta ordem: a configuração fiscal DA LOJA (a filial tem o CNPJ dela), a da empresa inteira (sem loja) e,
// por último, o documento do cardápio (Delivery › Configurações) quando ele é um CNPJ válido. Dentro de cada uma, a
// configuração ligada vem antes da desligada. A razão social só vem da configuração fiscal: o cardápio não tem campo dela.

export interface LinhaFiscal {
  unidadeId: string | null;
  ativo: boolean | null;
  cnpj: string | null;
  razaoSocial: string | null;
}

export interface IdentidadeDaLoja {
  razaoSocial: string | null;
  /** Sem pontuação, letras em maiúscula (a tela põe a máscara). */
  cnpj: string | null;
}

const texto = (v: string | null | undefined) => {
  const t = String(v ?? '').replace(/\s+/g, ' ').trim();
  return t ? t.slice(0, 150) : null;
};

/**
 * Escolhe a razão social e o CNPJ entre as linhas fiscais JÁ FILTRADAS (as da loja e as sem loja — V59) e o documento do
 * cardápio. Nunca devolve CPF.
 */
export function identidadeDaLoja(linhas: LinhaFiscal[], unidadeId: string | null, documentoDoCardapio: string | null | undefined): IdentidadeDaLoja {
  const peso = (l: LinhaFiscal) => (unidadeId && l.unidadeId === unidadeId ? 0 : 2) + (l.ativo === true ? 0 : 1);
  const ordenadas = [...linhas].sort((a, b) => peso(a) - peso(b));
  const comCnpj = ordenadas.find((l) => cnpjValido(l.cnpj));
  const comRazao = comCnpj ? undefined : ordenadas.find((l) => texto(l.razaoSocial));
  const cnpj = comCnpj ? cnpjLimpo(comCnpj.cnpj) : cnpjValido(documentoDoCardapio) ? cnpjLimpo(documentoDoCardapio) : null;
  // Com um CNPJ da configuração fiscal, a razão social é a da MESMA linha (a filial não leva o nome de outra inscrição);
  // sem CNPJ em nenhuma linha, a primeira razão social preenchida.
  const razao = comCnpj ? texto(comCnpj.razaoSocial) : texto(comRazao?.razaoSocial);
  return { razaoSocial: razao, cnpj };
}
