import { somarDias } from '../../common/data';
import type { AcaoDaLoja, LojaDaSaude, MaquinaDaLoja, Nomeacao, Programa } from './contas-da-loja';
import { refazerAte, treinosFeitos } from './contas-da-saude';
import type { Caso } from './contas-do-acidente';
import { EQUIPE_DO_DESENHO, HOJE_DO_DESENHO, V_DO_DESENHO } from './equipe-do-desenho.teste-spec';

// AS DUAS LOJAS E O ACIDENTE DO DESENHO (`PGR`, `AC`, `NOM`, `MURAL`, `SAIDA`, `FRIO` e `CASO`, no script de
// `mockups/regem-saude-e-seguranca.html`), na forma que as contas pedem. Nomes inventados. Quem usa: a prova das contas e a da tela.

type Loja = 'centro' | 'norte';
const daLoja = (l: Loja) => EQUIPE_DO_DESENHO.filter((p) => p.loja === l);

export const PROGRAMAS: Record<Loja, Programa> = { centro: { feitoEm: '2025-04-14', saudeMental: false }, norte: { feitoEm: '2026-06-15', saudeMental: true } };
export const NOMEACOES: Record<Loja, Nomeacao> = {
  centro: { nome: 'Téo', de: '2026-03-02', treinoEm: '2025-03-15', confirmada: true },
  norte: { nome: 'Sofia', de: '2026-09-08', treinoEm: '2026-09-10', confirmada: true },
};
const acao = (id: string, oQue: string, quem: string, ate: string, feitaEm: string | null = null): AcaoDaLoja => ({ id, oQue, quem, ate, feitaEm });
export const ACOES: Record<Loja, AcaoDaLoja[]> = {
  centro: [
    acao('c1', 'Piso antiderrapante na lavagem', 'Marina', '2027-01-31'), acao('c2', 'Grade na quina da chapa', 'Rafael', '2027-03-15'),
    acao('c3', 'Duas pessoas na lavagem em dia de pico', 'Marina', '2027-03-31'), acao('c4', 'Luva de aço para quem corta', 'Marina', '2026-10-30', '2026-10-28'),
    acao('c5', 'Revisar o exaustor da fritadeira', 'Rafael', '2026-12-20', '2026-12-18'),
  ],
  norte: [
    acao('n1', 'Trocar a escada do depósito', 'Paulo', '2027-04-10'), acao('n2', 'Tapete antiderrapante no balcão', 'Paulo', '2026-12-10', '2026-12-08'),
    acao('n3', 'Casaco para a câmara fria', 'Paulo', '2026-10-15', '2026-10-09'),
  ],
};
const moedorDo = (l: Loja): MaquinaDaLoja[] => {
  const gente = daLoja(l);
  const treinados = gente.flatMap((p) => {
    const t = treinosFeitos(p).get('moedor');
    return t ? [{ id: p.id, nome: p.nome, dia: t.dia, ate: refazerAte(t, V_DO_DESENHO.ajuste) }] : [];
  });
  const usaram = gente.flatMap((p) => (p.usou && !treinosFeitos(p).has(p.usou.treino) ? [{ id: p.id, nome: p.nome, dia: p.usou.dia }] : []));
  return treinados.length || usaram.length ? [{ maquina: 'moedor', treinados, usaram }] : [];
};

/** As lojas do script. O que mudou na Centro leva as palavras dele; as nossas, sem dizer quem se machucou, estão na prova da leitura. */
export const LOJAS_DO_DESENHO: Record<Loja, LojaDaSaude> = {
  centro: {
    hoje: HOJE_DO_DESENHO, pessoas: daLoja('centro').length, programa: PROGRAMAS.centro, nomeacao: NOMEACOES.centro, maquinas: moedorDo('centro'),
    mudou: [
      { dia: '2027-02-18', tipo: 'aparelho', texto: 'Chegou a fritadeira nova' }, { dia: '2027-02-22', tipo: 'acidente', texto: 'Bia se queimou nela' },
    ],
    moto: { segurados: 1, noAr: 0 }, frio: null, saida: { temItem: true, ultima: { dia: HOJE_DO_DESENHO, hora: '08:52', quem: 'Marina' } }, mural: { dia: '2027-02-08', leram: 6 },
  },
  norte: {
    hoje: HOJE_DO_DESENHO, pessoas: daLoja('norte').length, programa: PROGRAMAS.norte, nomeacao: NOMEACOES.norte, maquinas: moedorDo('norte'), mudou: [],
    moto: null, frio: { lembra: true }, saida: { temItem: true, ultima: { dia: somarDias(HOJE_DO_DESENHO, -2), hora: '10:41', quem: 'Paulo' } }, mural: null,
  },
};

/** O caso da Bia, como estava na manhã seguinte: tudo respondido, menos se estava com a luva. */
export const CASO_DO_DESENHO: Caso = {
  dia: '2027-02-22', hora: '21:40', onde: 'Cozinha, na fritadeira nova', fazia: 'Tirava o cesto do óleo', viu: 'Téo', parte: 'mao_direita', atendida: true, atendidaOnde: 'na UPA',
  atendidaHora: '22:25', equipamento: null, mandadoEm: null, numero: null, numeroEm: null, oQueFalhou: null,
};
export const NUMERO_DO_DESENHO = '2027.0223.0091';
