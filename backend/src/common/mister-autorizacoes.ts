import { ehServidorLocal } from './modo';

// O QUE O MISTER PODE FAZER SEM PERGUNTAR (fases SQ1 e SQ2 do protótipo `mockups/regem-mister-autorizacoes.html`; mig 651, só nuvem) —
// a CHAVE.
//
// O presidente assina uma frase com o PIN de aprovação ("Sempre que…, o Mister pode…, até N por dia, vale até…"), e a proposta que ele
// aprovaria com um toque passa a ser aprovada por ela, pela mesma porta. O módulo é `modules/mister/autorizacoes`, e só sobe na NUVEM.
//
// DESLIGADA (o padrão), nada muda: o Mister pergunta toda vez, a parte "Autorizações" não aparece, a rotina não roda, as rotas respondem
// que não existem e o limite de cancelamentos do atendente nem é lido.

/** Ligada NESTA instalação? Só na nuvem e só com `MISTER_AUTORIZACOES=1` (o dono liga). No servidor da loja é sempre não. */
export const misterAutorizacoesLigado = (): boolean => !ehServidorLocal() && process.env.MISTER_AUTORIZACOES === '1';
