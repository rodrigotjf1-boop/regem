import { ehServidorLocal } from './modo';

// AS SUGESTÕES DOS OUTROS SISTEMAS (o que faltava da AG5; mig 671, só nuvem) — a CHAVE e a permissão.
//
// O Orzuni, o GoGeM, o RegeMBoard e o RegemCast mandam ao Regem o que viram, e o Mister conta à pessoa. O módulo é `modules/mister/de-fora`, e só sobe na
// NUVEM.
//
// DESLIGADA (o padrão): a porta responde 404, como a rota que não existe; a permissão não é oferecida no clique; e nenhum aviso destes aparece em
// Mister › Avisos e relatórios. Ela é lida por esta função só.

/** Ligadas NESTA instalação? Só na nuvem e só com `SUGESTOES_DE_FORA=1` (o dono liga). No servidor da loja é sempre não. */
export const sugestoesDeForaLigadas = (): boolean => !ehServidorLocal() && process.env.SUGESTOES_DE_FORA === '1';

/** A permissão que a loja dá, opcional e desligada, e tira quando quer. */
export const ESCOPO_DAS_SUGESTOES = 'mister.propostas.enviar';
