// SÓ PARA SPECS — as respostas que o roteiro de tela das avaliações (`frontend/roteiros/avaliacoes-resposta.mjs`) usa no lugar do servidor
// (ERR-1919; `common/respostas-do-roteiro.teste-spec.ts`). Cada uma é o que a porta da API devolveu de verdade, com os guardas e a conferência
// do corpo no meio. Para gravar tudo de novo, a spec inteira (`avaliacoes-pg.spec.ts`) com GRAVAR_RESPOSTAS=1.
//
// Cinco mundos, cada um começando do banco vazio: o do desenho, os casos à parte, o Google de cada loja, o iFood que não responde e as listas
// vazia e comprida.
import { randomUUID } from 'node:crypto';
import type { Como } from './api-das-avaliacoes.teste-spec';
import { HOJE, naLoja, type BancoDasAvaliacoes, type LojaDoTeste } from './banco-das-avaliacoes.teste-spec';
import { CLIENTE, RECUSA, SEGREDO } from './google/google-de-mentira.teste-spec';
import { ligadaAoMister } from './motivos/motivos-pg.teste-spec';
import { comLimite, passarOsMundos, type Mundo } from './mundos-do-roteiro.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

const P = '/avaliacoes';
const PIN = '482913';
const BOM = 'Sentimos muito pela demora. Esperamos você de novo em breve.';
/** O que a pessoa digita no roteiro, e o que a conferência diz de cada um. */
const TEXTOS = [
  BOM, 'Sentimos muito. Liga para a gente no 21 99999-0000 que a gente resolve.', 'Sentimos muito. Na próxima você tem 20% de desconto.', 'Oi.', 'Sentimos muito pela demora de ontem. '.repeat(9).trim(),
];
const DO_NORTE = 'accounts/11/locations/22';
const TELA = `GET ${P}`;
const UMA = `GET ${P}/:id`;
const CONFERIR = `POST ${P}/:id/conferir`;
const PUBLICAR = `POST ${P}/:id/publicar`;
const DECIDIR = `POST ${P}/motivos/decidir`;
/** O que a tela pede com cada filtro: a mesma consulta, com o limite dela. */
const FILTROS = ['', 'sit=responder', 'sit=equipe', 'sit=respondida', 'lugar=google', 'lugar=regem', 'sit=equipe&lugar=google', 'nota=baixa', 'busca=batata', 'busca=nada disso'];

export function provaDoRoteiro(banco: BancoDasAvaliacoes): void {
  it('as respostas do roteiro de tela são as que a porta devolve', () =>
    passarOsMundos(banco, {
      arquivo: 'avaliacoes-resposta-respostas.json', areas: { delivery: true }, frases: 90, nunca: /renovacao-de|acesso-de-uma|segredo-de/,
      mundos: [oDoDesenho, osCasosAParte, oGoogleDeCadaLoja, oIfoodQueNaoResponde, asOutrasListas],
    }));
}

const googleLiberado = () => Object.assign(process.env, { GOOGLE_AVALIACOES: '1', GOOGLE_AVALIACOES_CLIENT_ID: CLIENTE, GOOGLE_AVALIACOES_CLIENT_SECRET: SEGREDO });
const LIDO_AS_9_45 = { avaliacoesLeitura: { ok: naLoja(HOJE, '09:45') } };
/** A pessoa vai à página do Google e volta com o que ele mandou. */
async function irEVoltar({ api, passo, quem }: Mundo, lojaId: string, volta: Record<string, string> = { code: 'codigo-bom' }): Promise<Como> {
  const url = new URL((await passo(quem.presidente, `POST ${P}/google/ligar`, { corpo: { lojaId } })).url);
  api.pecas.google.desafio = url.searchParams.get('code_challenge');
  return { corpo: { state: url.searchParams.get('state')!, ...volta } };
}

// ─── 1. o desenho, e a resposta que sai (ou não) ──────────────────────────────

async function oDoDesenho(m: Mundo): Promise<void> {
  const { banco, api, quem, certo, recusa, varias } = m;
  const { presidente: PR, gerente: G, supervisora: S } = quem;
  const { ids } = await banco.asDoDesenho();
  await banco.ifoodLigado(LIDO_AS_9_45);
  // As do Google que estão na lista são da loja do Norte: ela já está ligada. A do Centro liga aqui.
  await api.pecas.googleLigado(banco.norte, DO_NORTE);
  await banco.q(`update avaliacao_google set perfil_nome = 'Bar do Teste, Norte', lida_em = $2 where unidade_id = $1`, [banco.norte.id, naLoja(HOJE, '09:40')]);
  delete process.env.GOOGLE_AVALIACOES;
  expect((await certo('tela · esperando o Google', PR, TELA, comLimite(''))).leituras.google.situacao).toBe('esperando');

  googleLiberado();
  await certo('tela · uma loja sem o Google', PR, TELA, comLimite(''));
  const volta = await irEVoltar(m, banco.centro.id);
  await certo('google · voltou ligada', PR, `POST ${P}/google/concluir`, volta);
  await banco.q(`update avaliacao_google set lida_em = $2 where tenant_id = $1`, [banco.T, naLoja(HOJE, '09:40')]);

  const telas = await varias('telas', PR, TELA, FILTROS.map((f) => [f, comLimite(f)] as const));
  expect(telas[''].contagem).toEqual({ todas: 13, responder: 4, conferindo: 0, equipe: 3, respondida: 4, nao: 2 });
  await certo('tela · gerente', G, TELA, comLimite(''));
  await certo('tela · supervisão', S, TELA, comLimite(''));
  await varias('gavetas', PR, UMA, Object.entries(ids).map(([apelido, id]) => [apelido, { vai: [id] }] as const));
  await certo('gaveta · gerente', G, UMA, { vai: [ids.i1] });
  await certo('gaveta · supervisão', S, UMA, { vai: [ids.i1] });
  await recusa('recusa · não existe mais', 'AVALIACAO_NAO_ENCONTRADA', PR, UMA, { vai: [randomUUID()] });

  // O PIN de aprovação: o presidente tem, o gerente ainda não criou.
  await banco.comPin(PR, PIN);
  await certo('pin · com o PIN', PR, `GET ${P}/aprovacao`);
  await certo('pin · sem o PIN', G, `GET ${P}/aprovacao`);

  // A conferência de cada texto: os prontos e os que a pessoa digita.
  const prontos: Record<string, string> = {};
  for (const a of ['i1', 'i2', 'i6', 'g1']) prontos[a] = (await m.passo(PR, UMA, { vai: [ids[a]] })).proposta.texto;
  await varias('conferido · iFood', PR, CONFERIR, [...TEXTOS, prontos.i1, prontos.i2, prontos.i6].map((texto) => [texto, { vai: [ids.i1], corpo: { texto } }] as const));
  await varias('conferido · Google', PR, CONFERIR, [...TEXTOS, prontos.g1].map((texto) => [texto, { vai: [ids.g1], corpo: { texto } }] as const));

  // Publicar no iFood: o PIN errado, a tela velha, o texto recusado, a que saiu e a que já não espera.
  const publicar = (a: string, o: object = {}): Como => ({ vai: [ids[a]], corpo: { pedido: randomUUID(), versao: 1, texto: prontos[a], pin: PIN, ...o } });
  await recusa('recusa · PIN errado', 'PIN_ERRADO', PR, PUBLICAR, publicar('i1', { pin: '111111' }));
  await recusa('recusa · texto com telefone', 'TEXTO_RECUSADO', PR, PUBLICAR, publicar('i1', { texto: TEXTOS[1] }));
  await recusa('recusa · mudou', 'AVALIACAO_MUDOU', PR, PUBLICAR, publicar('i1', { versao: 9 }));
  expect((await certo('publicada · iFood', PR, PUBLICAR, publicar('i1'))).sit).toBe('respondida');
  await recusa('recusa · já respondida', 'NAO_ESPERA_RESPOSTA', PR, PUBLICAR, publicar('i1', { versao: 3 }));
  await certo('tela · depois da i1', PR, TELA, comLimite(''));

  // O iFood que não respondeu (a resposta não saiu) e o que não disse se recebeu (fica conferindo).
  api.pecas.ifood.diz = { status: 500 };
  expect((await certo('não saiu · iFood', PR, PUBLICAR, publicar('i2'))).naoSaiu).toBe(true);
  api.pecas.ifood.diz = 'cai';
  expect((await certo('conferindo · iFood', PR, PUBLICAR, publicar('i6'))).sit).toBe('conferindo');

  // No Google.
  const { externo_id: reviewId } = await banco.linhaDe(ids.g1);
  api.pecas.google.avaliacoes[DO_NORTE] = [{ reviewId }];
  expect((await certo('publicada · Google', PR, PUBLICAR, publicar('g1'))).sit).toBe('respondida');
  const { itens } = await certo('tela · depois de todas', PR, TELA, comLimite(''));
  // O texto continua guardado, mas "resposta pronta" é só da que espera a pessoa.
  expect(itens.filter((a: any) => a.pronta).map((a: any) => a.sit)).toEqual(['responder']);

  // O motivo que se repete: o recado a quem cuida da loja, o "Agora não" e quem chegou depois.
  await banco.novo('modulo_ativacao', { tenant_id: banco.T, unidade_id: null, modulo: 'mister', ativo: true });
  await ligadaAoMister(banco, quem.gerenteDoNorte);
  const decidir = (decisao: string): Como => ({ corpo: { lojaId: banco.norte.id, motivo: 'murcha', decisao } });
  expect((await certo('tela · com quem recebe o recado', PR, TELA, comLimite(''))).motivos[0]).toMatchObject({ avisar: 'Nara', estado: 'pede' });
  await certo('motivo · agora não', PR, DECIDIR, decidir('agora_nao'));
  expect((await certo('tela · depois do agora não', PR, TELA, comLimite(''))).motivos[0].estado).toBe('quieto');
  await banco.q(`delete from avaliacao_motivo_decisao where tenant_id = $1`, [banco.T]);
  await certo('motivo · o recado vai', PR, DECIDIR, decidir('avisada'));
  expect((await certo('tela · depois do recado', PR, TELA, comLimite(''))).motivos[0].estado).toBe('olhando');
  await recusa('recusa · o motivo mudou', 'MOTIVO_MUDOU', PR, DECIDIR, decidir('agora_nao'));
}

// ─── 2. os casos à parte ──────────────────────────────────────────────────

const COMPRIDO = `<b>Péssimo</b> ${'a demora foi grande e ninguém avisou nada, '.repeat(12)}https://exemplo.example/${'x'.repeat(70)} <script>alert(1)</script>`;

async function osCasosAParte(m: Mundo): Promise<void> {
  const { banco, api, quem, certo, recusa, varias } = m;
  const { presidente: PR } = quem;
  const { centro, norte } = banco;
  await banco.ifoodLigado(LIDO_AS_9_45);
  const ifood = (loja: LojaDoTeste | null, nota: number, texto: string | null, hora: string, o: Record<string, unknown> = {}) => banco.deFora('ifood', loja, nota, texto, ['2027-01-13', hora], o);
  const comCaso = async (nota: number, texto: string, hora: string) => {
    const externo = `av-${randomUUID()}`;
    await banco.caso({ loja: centro, externo: `avaliacao:${externo}`, status: 'aberto', detalhe: {} });
    return ifood(centro, nota, texto, hora, { externo_id: externo });
  };
  const ids: Record<string, string> = {
    saude: await comCaso(1, 'Passei mal a noite toda depois de comer o lanche.', '20:01'),
    menor: await ifood(centro, 1, 'Venderam cerveja para o meu filho de 15 anos.', '20:02'),
    dados: await ifood(norte, 2, 'Quero que apaguem os meus dados do cadastro de vocês.', '20:03'),
    semTexto: await ifood(centro, 4.5, null, '20:04'),
    paraEscrever: await ifood(centro, 2, 'Demorou demais para chegar.', '20:05'),
    naoDeu: await ifood(centro, 3, 'O lanche estava sem gosto.', '20:06', { proposta_tentativas: 5 }),
    comprido: await ifood(null, 1, COMPRIDO, '20:07'),
    deixada: await ifood(norte, 1, 'Horrível, horrível, horrível.', '20:08'),
  };
  await certo('tela · os casos à parte', PR, TELA, comLimite(''));
  const g = await varias('à parte', PR, UMA, Object.entries(ids).map(([apelido, id]) => [apelido, { vai: [id] }] as const));
  expect(['saude', 'menor', 'dados'].map((a) => g[a].delicada?.tipo)).toEqual(['saude', 'menor', 'dados']);
  expect([g.paraEscrever.proposta.falta, g.naoDeu.proposta.falta]).toEqual(['escrevendo', 'nao_deu']);

  api.pecas.ia.tem = false;
  expect((await certo('à parte · sem a IA', PR, UMA, { vai: [ids.paraEscrever] })).proposta.falta).toBe('sem_ia');
  await recusa('recusa · sem a IA', 'IA_SEM_ACESSO', PR, `POST ${P}/:id/escrever`, { vai: [ids.paraEscrever], corpo: {} });
  api.pecas.ia.tem = true;
  api.pecas.ia.diz = BOM;
  expect((await certo('escrita', PR, `POST ${P}/:id/escrever`, { vai: [ids.paraEscrever], corpo: {} })).proposta.texto).toBe(BOM);

  expect((await certo('não responder', PR, `POST ${P}/:id/nao-responder`, { vai: [ids.deixada], corpo: { versao: g.deixada.versao, motivo: 'xingamento' } })).sit).toBe('nao');
  await certo('tela · depois do não responder', PR, TELA, comLimite(''));
}

// ─── 3. o Google de cada loja ─────────────────────────────────────────────

async function oGoogleDeCadaLoja(m: Mundo): Promise<void> {
  const { banco, api, quem, certo, guardar, recusa } = m;
  const { presidente: PR, gerente: G } = quem;
  const { google } = api.pecas;
  const { centro, norte, T } = banco;
  googleLiberado();
  await certo('google · nenhuma ligada', PR, TELA, comLimite(''));
  // O endereço traz dois códigos sorteados a cada pedido: aqui fica um exemplo no lugar deles.
  const { url } = await m.passo(PR, `POST ${P}/google/ligar`, { corpo: { lojaId: centro.id } });
  const endereco = new URL(url);
  expect(['state', 'code_challenge'].map((c) => endereco.searchParams.get(c)!.length)).toEqual([43, 43]);
  for (const c of ['state', 'code_challenge']) endereco.searchParams.set(c, 'exemplo');
  guardar('google · o endereço', { url: endereco.toString() });
  await certo('google · não autorizou', PR, `POST ${P}/google/concluir`, await irEVoltar(m, centro.id, { error: 'access_denied' }));

  // A do Norte tem um perfil só na conta: já fica ligada. Na do Centro, a conta tem três, e um deles é o do Norte.
  google.locais['accounts/11'] = [{ name: 'locations/22', title: 'Bar do Teste, Norte', storefrontAddress: { addressLines: ['Avenida do Teste, 200'], locality: 'Rio de Janeiro' } }];
  await m.passo(PR, `POST ${P}/google/concluir`, await irEVoltar(m, norte.id));
  google.locais['accounts/11'].push(
    { name: 'locations/21', title: 'Bar do Teste, Centro', storefrontAddress: { addressLines: ['Rua do Teste, 10'], locality: 'Rio de Janeiro' } }, { name: 'locations/23', title: 'Bar do Teste, Eventos' },
  );
  await certo('google · voltou para escolher', PR, `POST ${P}/google/concluir`, await irEVoltar(m, centro.id));
  await banco.q(`update avaliacao_google set lida_em = $2 where tenant_id = $1 and situacao = 'ligada'`, [T, naLoja(HOJE, '09:40')]);
  await certo('google · falta escolher', PR, TELA, comLimite(''));
  await certo('google · os perfis', PR, `GET ${P}/google/perfis`, { consulta: { lojaId: centro.id } });
  google.recusar = { parte: 'mybusinessaccountmanagement', com: RECUSA.fora };
  await recusa('recusa · o Google fora', 'GOOGLE_FORA', PR, `GET ${P}/google/perfis`, { consulta: { lojaId: centro.id } });
  google.recusar = null;
  await recusa('recusa · perfil de outra loja', 'PERFIL_DE_OUTRA_LOJA', PR, `POST ${P}/google/escolher`, { corpo: { lojaId: centro.id, perfil: 'accounts/11/locations/22' } });
  await certo('google · escolhido', PR, `POST ${P}/google/escolher`, { corpo: { lojaId: centro.id, perfil: 'accounts/11/locations/21' } });
  await certo('google · as duas ligadas', PR, TELA, comLimite(''));
  await certo('google · gerente', G, TELA, comLimite(''));

  // O Google que tirou a liberação com a loja já ligada, a leitura que falhou numa, e o acesso que caiu na outra.
  await banco.q(`update avaliacao_google set falha = 'esperando' where unidade_id = $1`, [norte.id]);
  await certo('google · em espera, já ligadas', PR, TELA, comLimite(''));
  await banco.q(`update avaliacao_google set falha = 'fora' where unidade_id = $1`, [norte.id]);
  await certo('google · não respondeu', PR, TELA, comLimite(''));
  await certo('ler · o Google', PR, `POST ${P}/ler`, { corpo: { lugar: 'google' } });
  await banco.q(`update avaliacao_google set falha = 'acesso', situacao = 'caiu' where unidade_id = $1`, [centro.id]);
  await certo('google · caiu', PR, TELA, comLimite(''));
  await certo('google · desligado', PR, `POST ${P}/google/desligar`, { corpo: { lojaId: norte.id } });
}

// ─── 4. o iFood que não responde ───────────────────────────────────────────

async function oIfoodQueNaoResponde(m: Mundo): Promise<void> {
  const { banco, quem, certo } = m;
  await banco.deFora('ifood', banco.centro, 2, 'Demorou demais.', ['2027-01-13', '20:00']);
  const id = await banco.ifoodLigado();
  const config = (c: object) => banco.q(`update integracao set config = $2 where id = $1`, [id, JSON.stringify({ atendimentoIfood: { avaliacoes: true }, ...c })]);
  const ok = naLoja(HOJE, '08:10');
  for (const [nome, c] of [
    ['esperando', {}], ['fora', { avaliacoesLeitura: { ok, falha: 503 } }], ['acesso', { avaliacoesLeitura: { ok: naLoja('2027-01-12', '08:10'), falha: 403 } }],
    ['desligado', { atendimentoIfood: { avaliacoes: false } }],
  ] as const) {
    await config(c);
    const t = await certo(`ifood · ${nome}`, quem.presidente, TELA, comLimite(''));
    expect(t.leituras.ifood.situacao).toBe(nome);
  }
  await config({ avaliacoesLeitura: { ok, falha: 503 } });
  expect(await certo('ler · o iFood', quem.presidente, `POST ${P}/ler`, { corpo: { lugar: 'ifood' } })).toEqual({ vaiLer: true });
  await config({ avaliacoesLeitura: { ok } });
  expect(await certo('ler · já voltou', quem.presidente, `POST ${P}/ler`, { corpo: { lugar: 'ifood' } })).toEqual({ vaiLer: false });
}

// ─── 5. a lista vazia e a comprida ──────────────────────────────────────────

async function asOutrasListas({ banco, quem, certo }: Mundo): Promise<void> {
  await certo('tela · vazia', quem.presidente, TELA, comLimite(''));
  for (let i = 0; i < 62; i++) {
    const hora = `${String(10 + Math.floor(i / 10)).padStart(2, '0')}:${String((i % 10) * 6).padStart(2, '0')}`;
    await banco.deFora('ifood', banco.centro, 5, null, ['2027-01-10', hora], { pedido_numero: String(3000 + i) });
  }
  const primeira = await certo('tela · comprida', quem.presidente, TELA, comLimite(''));
  const inteira = await certo('tela · comprida, até 100', quem.presidente, TELA, comLimite('', 100));
  expect([primeira.itens.length, primeira.mais, inteira.itens.length, inteira.mais]).toEqual([50, true, 62, false]);
}
