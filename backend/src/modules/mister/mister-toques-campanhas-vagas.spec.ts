import { randomUUID } from 'node:crypto';
import {
  botoesDeCampanhaEVaga, campanhasEVagasPelaConexao, ehDeCampanhaOuDeVaga, lerToqueDeCampanhaOuVaga, linhaDeCampanhaEVaga, linkDoAnuncio, ondeEstaOAviso, PREFIXO_DE_CAMPANHA_E_VAGA,
  quandoVoltarNasCampanhasEVagas, saiuDosAvisosDeCampanhaEVaga, soDaConversaNasCampanhasEVagas, toquesDoAviso,
} from './mister-toques-campanhas-vagas';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS BOTÕES DOS AVISOS DAS CAMPANHAS E DAS VAGAS (CV5), as regras puras: nenhum manda campanha, nenhum convida. O toque inteiro, com o banco, está em
// `avisos-das-campanhas-no-mister-pg.teste-spec.ts` e em `vagas-no-mister-pg.teste-spec.ts`.

const ID = randomUUID();
const LINK = 'https://liame.exemplo/a/1';
const TODOS: any[] = [
  { tipo: 'campanhas_teto' }, { tipo: 'campanha_proposta', dados: { numero: 4 } }, { tipo: 'anuncio_verba', dados: { link: LINK } }, { tipo: 'anuncio_verba', dados: {} },
  { tipo: 'vagas_fichas', dados: { de: 'espera', convida: true } }, { tipo: 'vagas_fichas', dados: { de: 'espera', convida: false } }, { tipo: 'vagas_fichas', dados: { de: 'escolheu' } }, { tipo: 'vagas_fichas', dados: { de: 'nao_pode' } },
];

it('o que cada aviso oferece: até três botões, de até 20 letras, e o do teto nenhum', () => {
  expect(TODOS.map((a) => botoesDeCampanhaEVaga({ id: ID, ...a }).map((b) => b.titulo))).toEqual([
    [], ['Ver a mensagem', 'Agora não'], ['Abrir no Liame', 'Ver a conta', 'Me lembra amanhã'], ['Ver a conta', 'Me lembra amanhã'],
    ['Convidar', 'Ver as fichas', 'Me lembra amanhã'], ['Ver as fichas', 'Me lembra amanhã'], ['Ver os horários'], ['Ver as fichas'],
  ]);
  for (const a of TODOS) for (const b of botoesDeCampanhaEVaga({ id: ID, ...a })) expect([b.titulo, b.titulo.length <= 20]).toEqual([b.titulo, true]);
  // Nenhum botão manda.
  expect(TODOS.flatMap((a) => toquesDoAviso(a)).filter((t) => /mandar|enviar|aprovar|recusar|pausar/.test(t))).toEqual([]);
  expect(toquesDoAviso({ tipo: 'caixa_dias' })).toEqual([]);
});

it('o toque se lê de volta; o que não é daqui, não', () => {
  for (const a of TODOS) for (const b of botoesDeCampanhaEVaga({ id: ID, ...a })) expect(lerToqueDeCampanhaOuVaga(b.id)).toMatchObject({ aviso: ID });
  expect(lerToqueDeCampanhaOuVaga(`${PREFIXO_DE_CAMPANHA_E_VAGA}convidar:${ID.toUpperCase()}`)).toEqual({ acao: 'convidar', aviso: ID });
  for (const id of ['', `${PREFIXO_DE_CAMPANHA_E_VAGA}mandar:${ID}`, `${PREFIXO_DE_CAMPANHA_E_VAGA}ver:x`, `ctr:ver:${ID}`, `x${PREFIXO_DE_CAMPANHA_E_VAGA}ver:${ID}`]) expect(lerToqueDeCampanhaOuVaga(id)).toBeNull();
});

it('o endereço do anúncio veio de fora: só um https', () => {
  const l = (link: unknown): string | null => linkDoAnuncio({ tipo: 'anuncio_verba', dados: { link } });
  expect([l(LINK), l('http://liame.exemplo/a'), l('javascript:alert(1)'), l('https://x y'), l(null), l(`https://${'a'.repeat(600)}`)]).toEqual([LINK, null, null, null, null, null]);
});

it('pela conexão por QR Code o aviso vai sem botão, com o lugar de responder', () => {
  const m = { texto: 'Aviso', botoes: [{ id: 'x' }] };
  const a = { tipo: 'campanha_proposta' };
  expect(campanhasEVagasPelaConexao(a, m, false)).toBe(m);
  expect(campanhasEVagasPelaConexao({ tipo: 'caixa_dias' }, m, true)).toBe(m);
  const semBotao = campanhasEVagasPelaConexao(a, m, true);
  expect([semBotao.botoes, semBotao.texto.startsWith('Aviso\n\n')]).toEqual([[], true]);
});

it('"me lembra amanhã" é da conversa, volta às 9h30, e o aviso que saiu não se chama de resolvido', () => {
  expect([soDaConversaNasCampanhasEVagas(`${PREFIXO_DE_CAMPANHA_E_VAGA}depois:${ID}`), soDaConversaNasCampanhasEVagas(`${PREFIXO_DE_CAMPANHA_E_VAGA}ver:${ID}`)]).toEqual([true, false]);
  expect(quandoVoltarNasCampanhasEVagas('2027-04-30')).toEqual({ dia: '2027-05-01', hhmm: '09:30' });
  expect([ondeEstaOAviso({ tipo: 'vagas_fichas' }).rota, ondeEstaOAviso({ tipo: 'anuncio_verba' }).rota]).toEqual(['/candidatos', '/marketing']);
  for (const a of TODOS) expect(saiuDosAvisosDeCampanhaEVaga(a)).not.toMatch(/resolvid/i);
});

it('o que a IA sabe de cada aviso aberto: o título, e por onde se resolve; nunca o detalhe', () => {
  const l = (a: any): string => linhaDeCampanhaEVaga({ titulo: 'O título', detalhe: 'R$ 68,20', ...a });
  for (const a of TODOS) {
    expect(l(a)).toMatch(/^Aviso que você mandou a esta pessoa e continua aberto no Regem: "O título"\. /);
    expect(l(a)).not.toContain('R$');
    expect(ehDeCampanhaOuDeVaga(a)).toBe(true);
  }
  expect(l(TODOS[1])).toContain('chame campanha_para_mandar com a campanha 4');
  expect(l(TODOS[2])).toContain('o Regem não pede nada a ele');
  expect(l(TODOS[4])).toContain('propor_acao com convidar_para_entrevista');
  expect(l(TODOS[0])).toContain('Por aqui, não.');
});
