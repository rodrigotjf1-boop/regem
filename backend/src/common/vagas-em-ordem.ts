import { ehServidorLocal } from './modo';

// AS VAGAS EM ORDEM (fase CV4; protótipo `mockups/regem-campanhas-e-vagas.html`; mig 664) vistas de fora do módulo delas, que só sobe na
// nuvem. A chave nasce desligada, e quem liga é a DMS, no serviço da nuvem:
//
//  • `VAGAS_EM_ORDEM=1`  a peça: a vaga aberta com o texto de cada lugar, os horários de entrevista, a ordem das fichas pelas três respostas
//    e o convite em que a pessoa escolhe o horário. As cinco perguntas da condução saem da pré-entrevista e vão para a página da admissão.
//    Sem ela, Pessoas › Candidatos e a pré-entrevista ficam como sempre foram.
//
// No servidor da loja a peça não existe: as fichas moram na nuvem.

const ligada = (v: string | undefined): boolean => ['1', 'true', 'sim'].includes(String(v ?? '').trim().toLowerCase());

export const vagasEmOrdem = (env: NodeJS.ProcessEnv = process.env): boolean => !ehServidorLocal() && ligada(env.VAGAS_EM_ORDEM);
