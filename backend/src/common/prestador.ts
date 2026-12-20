// O MEI PRESTADOR (frente 5 da contratação, CI-10; protótipo, aba "Entregadores", "O que muda no Regem: o modo prestador"). As
// regras que separam o prestador do empregado, num lugar só: fora da Escala e do ponto, o pedido é oferecido e ele escolhe, o
// pagamento é só por entrega e só sai com a NFS-e. Valem nos dois lados (a Escala e o despacho rodam no servidor da loja).

export const VINCULO_PRESTADOR = 'mei';

/** O vínculo é o do entregador prestador? (`pj` e `autonomo` são outros cadastros: nada muda para eles.) */
export function ehPrestador(vinculo: string | null | undefined): boolean {
  return vinculo === VINCULO_PRESTADOR;
}

/** Quanto tempo o prestador tem para responder a um pedido oferecido, em minutos [proposta]. */
export const MINUTOS_DA_OFERTA = 5;
/** Depois de quantas horas a disponibilidade dele se apaga sozinha, se ele esquecer ligada [proposta]. */
export const HORAS_DISPONIVEL = 12;

/** O modelo de pagamento do prestador: só por entrega — diária e valor fixo são de quem tem jornada. */
export const MODELO_DO_PRESTADOR = 'so_taxas';

// ── As recusas (uma frase só em todas as portas) ──

export const MSG_PRESTADOR_FORA_DA_ESCALA =
  'O MEI prestador fica fora da Escala: ele escolhe os pedidos que leva. Para chamar com dia e hora, o vínculo é o intermitente.';
export const MSG_PRESTADOR_FORA_DO_PONTO = 'O MEI prestador não marca ponto: ele recebe por entrega, com a nota de serviço.';
/** A recusa é da PESSOA, não da loja: nunca entra na lista do terminal que tira os botões da loja inteira (`CODIGOS_DO_PONTO`). */
export const CODIGO_PRESTADOR_FORA_DO_PONTO = 'PRESTADOR_FORA_DO_PONTO';
export const MSG_PRESTADOR_SO_POR_ENTREGA =
  'O MEI prestador recebe só por entrega: diária e valor fixo são de quem tem jornada.';
export const MSG_SEM_NFSE = 'Falta a NFS-e: o pagamento do MEI prestador só sai com a nota de serviço dele anexada.';

export const CODIGO_PRESTADOR_ESCOLHE = 'PRESTADOR_ESCOLHE';
export function msgPrestadorEscolhe(nome: string | null | undefined): string {
  return `${String(nome ?? '').trim() || 'Este entregador'} é MEI prestador: ofereça o pedido a ele, e ele aceita ou recusa.`;
}
