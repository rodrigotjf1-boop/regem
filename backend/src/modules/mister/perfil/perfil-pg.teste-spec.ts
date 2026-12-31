import { randomInt, randomUUID } from 'node:crypto';
import { HttpException } from '@nestjs/common';
import type { AuthUser } from '../../../auth/auth-user';
import { hojeISO, somarDias } from '../../../common/data';
import { pelaRota } from '../../../common/pela-rota.teste-spec';
import { DRIZZLE } from '../../../db/drizzle.module';
import { lerACopiaDaEquipe } from '../../dados-da-loja/copia-da-equipe';
import { MisterConversaConfigService } from '../mister-conversa-config.service';
import type { Bancada, CasaDeTeste } from '../quadro/bancada.teste-spec';
import { MOSTRA, PREOCUPA } from './perfil.comeco';
import { MisterPerfilController } from './perfil.controller';
import { RECUSAS } from './perfil.recusas';
import { CHEIO, DIAS_DO_DISSE, JEITO_DE_FALAR, VIVAS_MAX } from './perfil.regras';
import { MisterPerfilService, type DonoDoPerfil } from './perfil.service';
import type { PerfilNaTela } from './perfil.tela.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// "O QUE ELE APRENDEU DE MIM" pelas rotas da tela, com o aplicativo inteiro e um banco de verdade: só a própria pessoa lê e muda, cada mudança se
// desfaz uma vez, "Apagar tudo" apaga o que o diálogo diz e nada mais, e dois toques juntos não passam do teto.

const TABELAS = ['mister_perfil_linha', 'mister_perfil_mudanca', 'mister_perfil'] as const;
type Rota = 'ver' | 'dizer' | 'mudar' | 'apagar' | 'responder' | 'continua' | 'desfazer' | 'comeco' | 'apagarTudo';
const FRASE = 'Só no domingo à noite.';
const OUTRA = 'Pode ser na terça, depois das 15h.';

/** Uma linha que ele percebeu, com a conta que a noite gravaria. */
export const percebida = (p: AuthUser, o: Record<string, unknown> = {}) => ({
  tenant_id: p.tenantId, colaborador_id: p.colaboradorId, assunto: 'Compras', sobre: 'hora', ordem: 'Mostrar a lista de compras às 8h.', origem: 'percebi', situacao: 'proposta',
  prova: JSON.stringify({ sinais: ['aceitou'], faixa: { das: 7, as: 9 }, dia: null }), vezes: 9, de: 11, prova_desde: somarDias(hojeISO(), -10), chave: 'Compras|hora|faixa', rever_em: somarDias(hojeISO(), 80), ...o,
});
/** O WhatsApp desta pessoa ligado ao Mister desde ontem. Devolve o número (inventado). */
export async function comTelefone(b: Bancada, u: AuthUser): Promise<string> {
  const telefone = `55119${randomInt(10_000_000, 99_999_999)}`;
  await b.inserir('mister_vinculo', { tenant_id: u.tenantId, colaborador_id: u.colaboradorId, telefone, codigo: null, ligado_em: new Date(Date.now() - 86_400_000), ultima_entrada_em: new Date() });
  return telefone;
}
export const donoDe = (u: AuthUser): DonoDoPerfil => ({ tenantId: u.tenantId, colaboradorId: u.colaboradorId, nivel: u.categoria as DonoDoPerfil['nivel'] });

export function provaDoPerfil(bancada: () => Bancada): void {
  let b: Bancada;
  let casa: CasaDeTeste;
  const rota = (user: AuthUser, metodo: Rota, o: { id?: string; body?: unknown } = {}): Promise<PerfilNaTela> =>
    pelaRota(b.peca(MisterPerfilController), metodo, { user, params: o.id ? { id: o.id } : {}, body: o.body });
  const dizer = (user: AuthUser, ordem: string, assunto = 'Marketing', sobre?: string) => rota(user, 'dizer', { body: { assunto, ordem, ...(sobre ? { sobre } : {}) } });
  /** A recusa: a situação, o código e a frase. */
  const recusa = async (p: Promise<unknown>): Promise<[number, string, string]> => {
    const e = await p.then(() => null, (x) => x);
    if (!(e instanceof HttpException)) throw e ?? new Error('não recusou');
    const corpo = e.getResponse() as any;
    return [e.getStatus(), corpo.code ?? '', corpo.message];
  };
  const linhasDe = (u: AuthUser): Promise<any[]> => b.q('select * from mister_perfil_linha where tenant_id = $1 and colaborador_id = $2 order by desde, id', [u.tenantId, u.colaboradorId]);
  const quantas = async (u: AuthUser): Promise<number[]> =>
    Promise.all(TABELAS.map(async (t) => Number((await b.q(`select count(*)::int as n from ${t} where tenant_id = $1 and colaborador_id = $2`, [u.tenantId, u.colaboradorId]))[0].n)));

  beforeAll(async () => {
    b = bancada();
    casa = await b.novaCasa(2);
  }, 60_000);

  describe('O que ele aprendeu de mim: só a própria pessoa', () => {
    it('o presidente e o gerente dizem o que querem, e um não vê o do outro', async () => {
      const gerente = await b.pessoa(casa, 'gerente', { loja: casa.lojas[0].id });
      const meu = await dizer(casa.presidente, FRASE);
      expect(meu.disse).toMatchObject([{ assunto: 'Marketing', sobre: 'hora', ordem: FRASE, conferir: false }]);
      expect(meu.mudou).toMatchObject([{ assunto: 'Marketing', texto: FRASE, como: 'você disse nesta tela', desfaz: true }]);
      expect(meu).toMatchObject({ nivel: 'presidente', letras: 160, cabem: 24, percebi: [], retrato: null, perceber: { ligado: false, podeLigar: true, ultimaEm: null, falhouEm: null } });
      const dele = await rota(gerente, 'ver');
      expect(dele).toMatchObject({ nivel: 'gerente', disse: [], mudou: [], perceber: { podeLigar: false } });
      expect(dele.assuntos).toHaveLength(12);
      await dizer(gerente, 'Uma mensagem só, no fim do turno.', 'Estoque');
      expect(JSON.stringify(await rota(casa.presidente, 'ver'))).not.toContain('no fim do turno');
    });

    it('as linhas saem da mais antiga para a mais nova, também no mesmo milésimo de segundo', async () => {
      const quem = await b.pessoa(casa, 'gerente', { loja: casa.lojas[0].id });
      const comeca = (letra: string) => letra + randomUUID().slice(1);
      // A mais antiga com o maior id: o desempate pelo id traria a outra na frente.
      await b.inserir('mister_perfil_linha', percebida(quem, { id: comeca('f'), ordem: 'A mais antiga.', desde: '2026-12-31T12:00:00.000100Z' }));
      await b.inserir('mister_perfil_linha', percebida(quem, { id: comeca('0'), assunto: 'Estoque', chave: 'Estoque|hora|dia', ordem: 'A mais nova.', desde: '2026-12-31T12:00:00.000900Z' }));
      expect((await b.peca(MisterPerfilService).vivas(undefined, donoDe(quem))).map((l) => l.ordem)).toEqual(['A mais antiga.', 'A mais nova.']);
    });

    it('com o id da linha de outra pessoa, nenhuma rota lê, muda, apaga, confirma nem desfaz', async () => {
      const [dona, chefe] = [await b.pessoa(casa, 'gerente', { loja: casa.lojas[0].id }), casa.presidente];
      const deFora = (await b.novaCasa(1)).presidente;
      const tela = await dizer(dona, FRASE, 'Estoque');
      const proposta = await b.inserir('mister_perfil_linha', percebida(dona));
      const antes = JSON.stringify(await linhasDe(dona));
      for (const quem of [chefe, deFora, await b.pessoa(casa, 'gerente', { loja: casa.lojas[0].id })]) {
        const id = tela.disse[0].id;
        for (const p of [
          rota(quem, 'mudar', { id, body: { assunto: 'Estoque', ordem: OUTRA } }), rota(quem, 'apagar', { id }), rota(quem, 'continua', { id }), rota(quem, 'responder', { id: proposta.id, body: { sim: true } }),
          rota(quem, 'desfazer', { id: tela.mudou[0].id }),
        ])
          expect((await recusa(p)).slice(0, 2)).toEqual([404, 'NAO_ACHEI']);
      }
      expect(JSON.stringify(await linhasDe(dona))).toBe(antes);
    });

    it('a cópia dos dados que a pessoa pede à loja não traz o perfil de ninguém, nem o dela: ela o lê inteiro nesta tela', async () => {
      const [uma, outra] = [await b.pessoa(casa, 'gerente', { loja: casa.lojas[0].id, nome: 'Bruna Prado' }), await b.pessoa(casa, 'gerente', { loja: casa.lojas[0].id })];
      await dizer(uma, 'Só no fim do turno da noite.', 'Estoque');
      await dizer(outra, 'Nunca numa segunda de manhã.', 'Estoque');
      const copia = JSON.stringify(await lerACopiaDaEquipe(b.app.get(DRIZZLE, { strict: false }), casa.tenantId, uma.colaboradorId, { fuso: null, contador: null, comValores: true, hoje: hojeISO() }));
      expect(copia).toContain('Bruna Prado');
      expect(copia).not.toMatch(/fim do turno da noite|segunda de manhã/);
    });

    it('quem não fala com o Mister não abre, e o corpo não escolhe de quem é o perfil', async () => {
      const funcao = await b.inserir('funcao', { tenant_id: casa.tenantId, nome: `Função ${randomUUID()}`, categoria: 'supervisao' });
      const c = await b.inserir('colaborador', { tenant_id: casa.tenantId, nome: 'Pessoa da supervisão', funcao_id: funcao.id, status: 'ativo' });
      const supervisao = { ...casa.presidente, colaboradorId: c.id, categoria: 'supervisao' } as AuthUser;
      expect((await recusa(rota(supervisao, 'ver')))[0]).toBe(403);
      const gerente = await b.pessoa(casa, 'gerente', { loja: casa.lojas[0].id });
      const [status, , frase] = await recusa(rota(casa.presidente, 'dizer', { body: { assunto: 'Estoque', ordem: FRASE, colaboradorId: gerente.colaboradorId } }));
      expect([status, frase]).toEqual([400, 'Campo desconhecido: colaboradorId.']);
      expect(await linhasDe(gerente)).toEqual([]);
    });

    it('a trilha de auditoria diz que mudou, e nunca o assunto nem a frase', async () => {
      const quem = await b.pessoa(casa, 'gerente', { loja: casa.lojas[0].id });
      await dizer(quem, 'Tudo junto, depois do pico.', 'Compras');
      const trilha = await b.q("select * from audit_log where tenant_id = $1 and actor_id = $2 and acao like 'mister_perfil%'", [casa.tenantId, quem.colaboradorId]);
      expect(trilha).toHaveLength(1);
      expect(JSON.stringify(trilha)).not.toMatch(/Compras|pico/);
    });
  });

  describe('dizer, mudar, apagar e desfazer', () => {
    it('a mesma frase duas vezes, uma atrás da outra e ao mesmo tempo, fica uma só', async () => {
      const quem = await b.pessoa(casa, 'gerente', { loja: casa.lojas[0].id });
      await dizer(quem, FRASE, 'Compras');
      await dizer(quem, FRASE.toUpperCase(), 'Compras');
      await Promise.all([1, 2, 3].map(() => dizer(quem, OUTRA, 'Compras')));
      const fim = await rota(quem, 'ver');
      expect(fim.disse.map((l) => l.ordem)).toEqual([FRASE, OUTRA]);
      expect(fim.mudou).toHaveLength(2);
    });

    it('mudar guarda o antes; "Desfazer" volta ao de antes uma vez só, também com dois toques juntos', async () => {
      const quem = await b.pessoa(casa, 'gerente', { loja: casa.lojas[0].id });
      const { disse: [velha] } = await dizer(quem, FRASE, 'Compras');
      const mudou = await rota(quem, 'mudar', { id: velha.id, body: { assunto: 'Compras', sobre: 'hora', ordem: OUTRA } });
      expect(mudou.disse.map((l) => l.ordem)).toEqual([OUTRA]);
      expect(mudou.mudou[0]).toMatchObject({ texto: `${OUTRA} Antes era: ${FRASE}`, como: 'você mudou nesta tela', desfaz: true });
      // O mesmo toque de novo, com o id da antiga: já está feito.
      expect((await rota(quem, 'mudar', { id: velha.id, body: { assunto: 'Compras', sobre: 'hora', ordem: OUTRA } })).mudou).toHaveLength(2);
      const id = mudou.mudou[0].id;
      const toques = await Promise.all([1, 2].map(() => rota(quem, 'desfazer', { id }).then((t) => t.disse[0].ordem, (e: HttpException) => (e.getResponse() as any).code)));
      expect(toques.sort()).toEqual(['JA_DESFEITA', FRASE].sort());
      const fim = await rota(quem, 'ver');
      expect(fim.disse).toEqual([{ ...velha }]);
      expect(fim.mudou.map((m) => [m.texto, m.desfaz])).toEqual([[`Voltou: ${FRASE}`, false], [`${OUTRA} Antes era: ${FRASE}`, false], [FRASE, true]]);
    });

    it('o que mudou de novo depois se desfaz primeiro, e a frase dita de novo não volta em dobro', async () => {
      const quem = await b.pessoa(casa, 'gerente', { loja: casa.lojas[0].id });
      const um = await dizer(quem, FRASE, 'Compras');
      const dois = await rota(quem, 'mudar', { id: um.disse[0].id, body: { assunto: 'Compras', ordem: OUTRA } });
      expect((await recusa(rota(quem, 'desfazer', { id: um.mudou[0].id })))[1]).toBe('JA_MUDOU');
      await dizer(quem, FRASE, 'Compras');
      expect((await recusa(rota(quem, 'desfazer', { id: dois.mudou[0].id }))).slice(0, 2)).toEqual([409, 'REPETIDA']);
      expect((await recusa(rota(quem, 'mudar', { id: dois.disse[0].id, body: { assunto: 'Compras', ordem: FRASE } }))).slice(0, 2)).toEqual([409, 'REPETIDA']);
    });

    it('apagar tira da lista e se desfaz; o que mudou não se reescreve', async () => {
      const quem = await b.pessoa(casa, 'gerente', { loja: casa.lojas[0].id });
      const { disse: [l] } = await dizer(quem, FRASE, 'Compras');
      const sem = await rota(quem, 'apagar', { id: l.id });
      expect([sem.disse, sem.mudou[0].texto]).toEqual([[], `Apagado: ${FRASE}`]);
      expect((await rota(quem, 'desfazer', { id: sem.mudou[0].id })).disse).toEqual([l]);
      await expect(b.q("update mister_perfil_mudanca set depois = 'x' where colaborador_id = $1", [quem.colaboradorId])).rejects.toThrow('não se reescreve');
    });

    it(`cabem ${VIVAS_MAX}: a seguinte é recusada, também com três toques juntos na última vaga`, async () => {
      const quem = await b.pessoa(casa, 'gerente', { loja: casa.lojas[0].id });
      for (let i = 1; i < VIVAS_MAX; i++) await b.peca(MisterPerfilService).dizer(donoDe(quem), { assunto: 'Compras', ordem: `Resumo ${i} em uma linha.` }, 'tela');
      const toques = await Promise.all(['azul', 'verde', 'roxo'].map((c) => dizer(quem, `Resumo ${c} em uma linha.`, 'Compras').then(() => 'coube', (e: HttpException) => (e.getResponse() as any).message)));
      expect(toques.sort()).toEqual([CHEIO, CHEIO, 'coube']);
      expect((await rota(quem, 'ver')).disse).toHaveLength(VIVAS_MAX);
    }, 60_000);

    it.each([
      ['a hora de ficar quieto', { assunto: '', ordem: 'Não me mande nada entre 22h e 8h.' }, 400, 'QUIETO', RECUSAS.quieto],
      ['autorização para fazer sozinho', { assunto: 'Financeiro', ordem: 'Pode pagar as contas de luz sem me perguntar.' }, 400, 'AUTORIZACAO', RECUSAS.autorizacao],
      ['o PIN', { assunto: 'Financeiro', ordem: 'O meu PIN é 4821.' }, 400, 'PIN', RECUSAS.pin],
      ['um assunto que não existe', { assunto: 'Clientes', ordem: FRASE }, 400, 'ASSUNTO', RECUSAS.assunto],
    ])('não guarda %s', async (_nome, body, status, code, frase) => {
      const quem = (await b.novaCasa(1)).presidente;
      const e = await rota(quem, 'dizer', { body }).then(() => null, (x: HttpException) => x);
      expect([e!.getStatus(), e!.getResponse()]).toEqual([status, { message: frase, code, ...(code === 'QUIETO' ? { vaiPara: 'quieto' } : {}) }]);
      expect(await linhasDe(quem)).toEqual([]);
    });

    it('de seis em seis meses a linha pergunta se continua assim', async () => {
      const quem = await b.pessoa(casa, 'gerente', { loja: casa.lojas[0].id });
      const { disse: [l] } = await dizer(quem, FRASE, 'Compras');
      await b.q('update mister_perfil_linha set rever_em = $2 where id = $1', [l.id, hojeISO()]);
      expect((await rota(quem, 'ver')).disse[0].conferir).toBe(true);
      expect((await rota(quem, 'continua', { id: l.id })).disse[0].conferir).toBe(false);
      expect((await b.q('select rever_em::text as r from mister_perfil_linha where id = $1', [l.id]))[0].r).toBe(somarDias(hojeISO(), DIAS_DO_DISSE));
    });
  });

  describe('o que ele percebeu', () => {
    it('não vale para nada antes do "É isso"; confirmada, passa para o que ela disse, e se desfaz', async () => {
      const quem = await b.pessoa(casa, 'gerente', { loja: casa.lojas[0].id });
      const { id } = await b.inserir('mister_perfil_linha', percebida(quem));
      const [perfil, eu] = [b.peca(MisterPerfilService), donoDe(quem)];
      const antes = await rota(quem, 'ver');
      expect(antes).toMatchObject({ disse: [], percebi: [{ id, vezes: 9, de: 11, provaDesde: somarDias(hojeISO(), -10), saiEm: somarDias(hojeISO(), 80) }] });
      expect(await perfil.ativas(eu)).toEqual([]);
      const sim = await rota(quem, 'responder', { id, body: { sim: true } });
      expect(sim).toMatchObject({ disse: [{ id, conferir: false }], percebi: [] });
      expect((await perfil.ativas(eu)).map((l) => l.id)).toEqual([id]);
      expect((await recusa(rota(quem, 'responder', { id, body: { sim: false } }))).slice(0, 2)).toEqual([409, 'JA_MUDOU']);
      expect(await rota(quem, 'desfazer', { id: sim.mudou[0].id })).toMatchObject({ disse: [], percebi: [{ id }] });
    });

    it('"Não é" tira da tela; a que passou dos 90 dias já não aparece; a resposta sem sim nem não é recusada', async () => {
      const quem = await b.pessoa(casa, 'gerente', { loja: casa.lojas[0].id });
      const { id } = await b.inserir('mister_perfil_linha', percebida(quem));
      await b.inserir('mister_perfil_linha', percebida(quem, { assunto: 'Estoque', chave: 'Estoque|hora|faixa', rever_em: hojeISO() }));
      expect((await rota(quem, 'ver')).percebi.map((l) => l.id)).toEqual([id]);
      expect((await recusa(rota(quem, 'responder', { id, body: { sim: 'sim' } })))[0]).toBe(400);
      const nao = await rota(quem, 'responder', { id, body: { sim: false } });
      expect([nao.disse, nao.percebi, nao.mudou[0].texto]).toEqual([[], [], 'Não é: Mostrar a lista de compras às 8h.']);
    });
  });

  describe('apagar tudo, o começo e quem mudou de nível', () => {
    it('apaga as linhas, o retrato e o que mudou desta pessoa, e nada além', async () => {
      const [quem, colega] = [await b.pessoa(casa, 'gerente', { loja: casa.lojas[0].id }), await b.pessoa(casa, 'gerente', { loja: casa.lojas[0].id })];
      for (const p of [quem, colega]) {
        await dizer(p, FRASE, 'Compras');
        await b.q('insert into mister_perfil (tenant_id, colaborador_id, retrato, retrato_em) values ($1, $2, $3, now())', [p.tenantId, p.colaboradorId, 'Prefere mensagens curtas.']);
        await b.q("insert into mister_preferencia (tenant_id, colaborador_id, quieto_das, quieto_as) values ($1, $2, '22:00', '08:00')", [p.tenantId, p.colaboradorId]);
        await b.q("insert into mister_memoria (tenant_id, colaborador_id, texto, origem) values ($1, $2, 'Gosta de resumo curto.', 'conversa')", [p.tenantId, p.colaboradorId]);
      }
      expect((await rota(quem, 'ver')).retrato!.texto).toBe('Prefere mensagens curtas.');
      const fim = await rota(quem, 'apagarTudo');
      expect(fim).toMatchObject({ disse: [], percebi: [], mudou: [], retrato: null });
      // Fica só a marca de quando ela apagou: dali em diante, as respostas de antes não contam.
      expect([await quantas(quem), await quantas(colega)]).toEqual([[0, 0, 1], [1, 1, 1]]);
      expect((await b.q('select retrato, noite_em, comeco, perguntou, conta_desde is not null as recomecou from mister_perfil where colaborador_id = $1', [quem.colaboradorId]))[0]).toEqual({ retrato: null, noite_em: null, comeco: {}, perguntou: null, recomecou: true });
      for (const t of ['mister_preferencia', 'mister_memoria']) expect(await b.q(`select 1 from ${t} where colaborador_id = $1`, [quem.colaboradorId])).toHaveLength(1);
      // Tocar de novo não é erro.
      expect((await rota(quem, 'apagarTudo')).disse).toEqual([]);
    });

    it('as três perguntas do primeiro dia: uma por vez, qualquer uma se pula, e responder de novo não grava outra vez', async () => {
      const quem = (await b.novaCasa(1)).presidente;
      const responder = (pergunta: string, resposta: string) => rota(quem, 'comeco', { body: { pergunta, resposta } });
      expect((await rota(quem, 'ver')).comeco).toEqual({ pendente: 'hora', feitas: 0 });
      expect((await responder('hora', 'pular')).comeco).toEqual({ pendente: 'preocupa', feitas: 1 });
      expect((await recusa(responder('preocupa', 'Clientes')))[0]).toBe(400);
      const dois = await responder('preocupa', 'Financeiro');
      expect(dois).toMatchObject({ comeco: { pendente: 'mostra', feitas: 2 }, disse: [{ assunto: 'Financeiro', ordem: PREOCUPA }], mudou: [] });
      expect((await responder('preocupa', 'Fiscal')).disse).toHaveLength(1);
      const fim = await responder('mostra', 'decisao');
      expect(fim).toMatchObject({ comeco: { pendente: null, feitas: 3 }, disse: [{ assunto: 'Financeiro' }, { assunto: JEITO_DE_FALAR, ordem: MOSTRA.decisao }], mudou: [{ texto: 'Você respondeu a duas das três perguntas do primeiro dia.', desfaz: false }] });
    });

    it('quem já tem a hora de ficar quieto começa pela segunda, e quem já disse algo não é perguntado', async () => {
      const [comHora, comLinha] = [await b.pessoa(casa, 'gerente', { loja: casa.lojas[0].id }), await b.pessoa(casa, 'gerente', { loja: casa.lojas[0].id })];
      await b.q("insert into mister_preferencia (tenant_id, colaborador_id, quieto_das, quieto_as) values ($1, $2, '22:00', '08:00')", [casa.tenantId, comHora.colaboradorId]);
      expect((await rota(comHora, 'ver')).comeco).toEqual({ pendente: 'preocupa', feitas: 1 });
      expect((await dizer(comLinha, FRASE, 'Compras')).comeco.pendente).toBeNull();
    });

    it('a rebaixada a gerente guarda o que disse do Financeiro, sem ver nem usar; de volta, continua lá', async () => {
      const c = await b.novaCasa(1);
      const quem = c.presidente;
      await dizer(quem, FRASE, 'Financeiro');
      await dizer(quem, FRASE, 'Compras');
      const [perfil, comoGerente] = [b.peca(MisterPerfilService), { ...donoDe(quem), nivel: 'gerente' as const }];
      expect((await perfil.ativas(comoGerente)).map((l) => l.assunto)).toEqual(['Compras']);
      const doFinanceiro = (await linhasDe(quem)).find((l) => l.assunto === 'Financeiro');
      expect(await perfil.apagar(comoGerente, doFinanceiro.id, 'tela')).toMatchObject({ ok: false, codigo: 'nao_achei' });
      expect((await perfil.ativas(donoDe(quem))).map((l) => l.assunto)).toEqual(['Financeiro', 'Compras']);
    });
  });

  describe('assunto por assunto', () => {
    it('conta uma vez a resposta dada na tela e no botão, e não conta o que ela mesma pediu', async () => {
      const { presidente: quem, tenantId } = await b.novaCasa(1);
      const avisoDe = async (tipo: string) => (await b.inserir('mister_aviso', { tenant_id: tenantId, tipo, chave: randomUUID(), titulo: 'Aviso' })).id as string;
      const [conta, outra, pedida] = [await avisoDe('conta_segurada'), await avisoDe('conta_segurada'), await avisoDe('conta_segurada')];
      const proposta = (aviso: string, o: Record<string, unknown> = {}) =>
        b.inserir('mister_proposta', { tenant_id: tenantId, aviso_id: aviso, procedimento: 'lancar_conta', nivel: 'pin', situacao: 'feita', vence_em: new Date(), respondida_em: new Date(), autorizada_por: quem.colaboradorId, parametros: '{}', ...o });
      const feita = await proposta(conta);
      await proposta(outra, { situacao: 'recusada' });
      await proposta(pedida, { parametros: JSON.stringify({ colaboradorId: quem.colaboradorId }) });
      for (const ref of [feita.id, conta]) await b.inserir('mister_sinal', { tenant_id: tenantId, colaborador_id: quem.colaboradorId, sinal: 'aceitou', onde: 'tela', assunto: 'conta_segurada', ref });
      const [primeira, ...resto] = (await rota(quem, 'ver')).porAssunto!;
      // A escolha pela IA está em teste, ou desligada: sem acertos, ninguém é "conhecido".
      expect(primeira).toMatchObject({ area: 'Financeiro', respostas: 2, aceitas: 1, conhecido: false, frase: '2 de 3 respostas' });
      expect(resto).toHaveLength(16);
      expect(resto.every((a) => a.respostas === 0)).toBe(true);
    });

    it('a conta que não responde não leva o resto da tela', async () => {
      const quem = (await b.novaCasa(1)).presidente;
      await dizer(quem, FRASE);
      const caiu = jest.spyOn(b.peca(MisterPerfilService), 'respostas').mockRejectedValue(new Error('o banco caiu'));
      try {
        expect(await rota(quem, 'ver')).toMatchObject({ porAssunto: null, disse: [{ ordem: FRASE }] });
      } finally {
        caiu.mockRestore();
      }
    });
  });

  it('"Perceber o meu jeito" nasce desligada, e só o presidente liga', async () => {
    const c = await b.novaCasa(1);
    const config = b.peca(MisterConversaConfigService);
    expect((await config.daEmpresa(c.tenantId)).perceberJeito).toBe(false);
    await config.salvar(c.presidente, { perceberJeito: true } as any);
    const gerente = await b.pessoa(c, 'gerente', { loja: c.lojas[0].id });
    expect([(await rota(c.presidente, 'ver')).perceber, (await rota(gerente, 'ver')).perceber]).toMatchObject([{ ligado: true, podeLigar: true }, { ligado: true, podeLigar: false }]);
  });
}
