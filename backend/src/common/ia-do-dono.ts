import { ehServidorLocal } from './modo';

// O REGEM NA IA DO DONO (fase VI3 do protótipo `mockups/regem-ia-do-dono.html`; mig 655, só nuvem) — a CHAVE.
//
// A porta por onde a IA que o dono já usa (Claude ou ChatGPT) consulta o Regem, só para ler. O módulo é `modules/ia-do-dono`, e só sobe na
// NUVEM. O que quem testa a porta precisa saber está em `docs/ia-do-dono.md`.
//
// DESLIGADA (o padrão), toda rota da porta responde 404, também as da descoberta: quem procura não fica sabendo que ela existe. A tela
// mostra "Esta parte ainda não abriu". Ela só é ligada depois do teste de segurança feito por gente de fora (D-AG-58).

/** Aberta NESTA instalação? Só na nuvem e só com `IA_DO_DONO=1` (o dono liga). No servidor da loja é sempre não. */
export const iaDoDonoAberta = (): boolean => !ehServidorLocal() && process.env.IA_DO_DONO === '1';
