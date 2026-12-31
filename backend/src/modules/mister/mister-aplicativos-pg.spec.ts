import { Logger } from '@nestjs/common';
import type { AuthUser } from '../../auth/auth-user';
import { somarDias } from '../../common/data';
import { AplicativosParaAvisarService } from '../lojas-nos-aplicativos/aplicativos-para-avisar.service';
import { as, DIA, DIA_DA_SEMANA, PIN, PIN_ERRADO, recusado, SEMANA, turnosDoIfood, URL_PG, type Casa } from '../lojas-nos-aplicativos/aplicativos.semente.teste-spec';
import { AGORA, osDezDoDesenho } from '../lojas-nos-aplicativos/cancelamentos/cancelados.semente.teste-spec';
import { titulos, type Dita } from './banco-dos-prazos-no-mister.teste-spec';
import { TEXTOS_DOS_APLICATIVOS_NO_MISTER as T } from './mister-acoes-aplicativos';
import { abrirOMister, type OMister } from './mister-aplicativos-banco.teste-spec';
import { TEXTOS_DO_TOQUE_DOS_APLICATIVOS as DO_TOQUE } from './mister-aplicativos-toques.service';
import { semSorteio } from '../../common/sem-sorteio.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS LOJAS NOS APLICATIVOS NO MISTER (fase AP5), contra o Postgres de verdade: o aviso que chega, o botão, a espera pela resposta do aplicativo, o link do PIN e o que não
// pode sair. As frases e as regras puras estão em `mister-avisos-aplicativos.spec.ts` e `mister-aplicativos.spec.ts`; o lado das telas, em `lojas-nos-aplicativos/`.

const comBanco = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('mister-aplicativos-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(240_000);

const AMBIENTE: Readonly<Record<string, string>> = { MISTER_AVISOS_LIGADOS: '1', JWT_SECRET: 'segredo-de-teste-das-lojas-na-conversa' };
const FORA_DAQUI = ['APP_URL', 'MISTER_PERGUNTAS_DESLIGADAS'];
const EM_REAIS = /R\$|46[.,]9|44[.,]9|BRL/;
const semNbsp = (s: string): string => s.replace(/\u00a0/g, ' ');

comBanco('as lojas nos aplicativos no Mister (Postgres, aplicativos falsos)', () => {
  let m: OMister;
  let casa: Casa;
  let norte: string;
  let ana: AuthUser;
  let gil: AuthUser;
  const antes: Record<string, string | undefined> = {};

  const de = (L: readonly Dita[], quem: string): Dita[] => L.filter((d) => d.quem === quem);
  const uma = (L: readonly Dita[], quem = 'ana'): Dita => {
    const dela = de(L, quem);
    expect(dela.map((d) => d.texto)).toHaveLength(1);
    expect(dela[0].texto.length).toBeLessThanOrEqual(1024);
    return dela[0];
  };
  /** Depois do toque ou do PIN: o desfecho, uma vez só. */
  const desfecho = (L: readonly Dita[]): string => {
    expect(L.filter((d) => /^(✅ Feito|Não deu)/.test(d.texto))).toHaveLength(1);
    return semNbsp(L.at(-1)!.texto);
  };
  const olhar = async (hhmm = '11:06'): Promise<string[]> => {
    m.irPara(as(hhmm));
    await m.telas.quadro.reler(ana, norte, as(hhmm));
    m.irPara(as('11:12'));
    return casa.vivos(norte);
  };
  const fechadaNoIfood = async (): Promise<void> => {
    m.b.falsos.aberta.ifood = false;
    m.b.falsos.pausas = [{ id: 'p1', descricao: 'Pausa', inicio: as('08:00').toISOString(), fim: as('23:00').toISOString() }];
    expect(await olhar()).toEqual(['loja_fechada:ifood:aberto']);
  };
  const semEstoque = async (nome = 'Pudim da casa', codigo = '10'): Promise<string> => {
    const id = await casa.produto({ nome, codigo, ifood: 12, na99: 12 });
    await casa.estoque(id, true);
    await casa.filasAndaram();
    for (const app of ['ifood', '99food'] as const) m.b.falsos.cardapio[app][codigo] = { preco: 12 };
    return id;
  };
  const pudimSemEstoque = async (): Promise<void> => {
    await semEstoque();
    expect(await olhar()).toEqual(['sem_estoque:99food:aberto', 'sem_estoque:ifood:aberto']);
  };
  const precoDiferente = async (): Promise<void> => {
    await casa.produto({ nome: 'Parmegiana', codigo: '30', ifood: 46.9, na99: 46.9 });
    await casa.filasAndaram();
    m.b.falsos.cardapio = { ifood: { 30: { preco: 46.9 } }, '99food': { 30: { preco: 44.9 } } };
    expect(await olhar()).toEqual(['preco:99food:aberto']);
  };
  /** Quantos deste tipo esperam nas filas do iFood e da 99. */
  const naFila = async (tipo: string): Promise<number> =>
    (await m.q(
      `select 1 from orzuni_envio where tenant_id = $1 and tipo = $2 and situacao = 'pendente' union all select 1 from food99_envio where tenant_id = $1 and tipo = $2 and situacao = 'pendente'`,
      [casa.t, tipo],
    )).length;
  const anotado = async (pedido: string): Promise<any> => (await m.q('select * from aplicativo_contestacao where pedido_id = $1', [pedido]))[0];
  /** A proposta deste pedido, como ficou no banco. */
  const situacaoDaUltima = async (): Promise<string> => (await m.q('select situacao from mister_proposta where tenant_id = $1 order by criada_em desc limit 1', [casa.t]))[0]?.situacao;

  beforeAll(async () => {
    for (const nivel of ['log', 'warn', 'error'] as const) jest.spyOn(Logger.prototype, nivel).mockImplementation(() => undefined);
    for (const k of [...Object.keys(AMBIENTE), ...FORA_DAQUI]) antes[k] = process.env[k];
    for (const k of FORA_DAQUI) delete process.env[k];
    Object.assign(process.env, AMBIENTE);
    m = await abrirOMister('mister_nos_aplicativos');
    m.parar(as('11:12'));
  }, 240_000);
  afterAll(async () => {
    jest.useRealTimers();
    await m?.b.fechar();
    for (const [k, v] of Object.entries(antes))
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    jest.restoreAllMocks();
  });
  beforeEach(async () => {
    process.env.LOJAS_NOS_APLICATIVOS = '1';
    m.denovo();
    m.irPara(as('11:12'));
    casa = await m.b.novaEmpresa({ lojas: ['Loja Norte', 'Loja Centro'] });
    [norte] = casa.lojas;
    ana = await m.ligar(await casa.pessoa('Ana', 'presidente', { pin: true }), 'ana');
    gil = await m.ligar({ ...(await casa.pessoa('Gil', 'gerente', { unidade: norte })), unidadeId: norte } as AuthUser, 'gil');
  });

  describe('a loja fechada', () => {
    it('sai na hora ao presidente e ao gerente daquela loja; o toque abre, e "aberta" só com a resposta do iFood', async () => {
      await m.ligar({ ...(await casa.pessoa('Beto', 'gerente', { unidade: casa.lojas[1] })), unidadeId: casa.lojas[1] } as AuthUser, 'beto');
      await fechadaNoIfood();
      const L = await m.volta(casa);
      expect(de(L, 'beto')).toEqual([]);
      const [daAna, doGil] = [uma(L), uma(L, 'gil')];
      expect(daAna.texto).toBe('⚠️ A Loja Norte devia ter aberto no iFood às 11:00 e está pausada até 23:00.\n\nA 99 está aberta. Essa pausa não foi feita pelo Regem.');
      expect([titulos(daAna), titulos(doGil)]).toEqual([['Abrir no iFood', 'Hoje não abre'], ['Abrir no iFood', 'Hoje não abre']]);
      expect(await m.volta(casa)).toEqual([]);

      expect(desfecho(await m.toca(gil, doGil, 'Abrir no iFood'))).toContain('Aberta. O iFood confirmou às 11:12.');
      // Ana toca depois, na mensagem que ainda está no celular: nada se faz de novo.
      m.b.falsos.chamadas = [];
      expect(uma(await m.toca(ana, daAna, 'Abrir no iFood')).texto).toMatch(/^Isto saiu dos avisos: já foi arrumado, ou algo mudou\./);
      expect(m.b.falsos.chamadas).toEqual([]);
      expect(await m.volta(casa)).toEqual([]);
      expect([(await m.gravados(casa)).length, (await m.gravados(casa, 'resolvido')).length]).toEqual([0, 1]);
    });

    it('o iFood demora: "feito" só quando ele mostra, sem pedir de novo', async () => {
      await fechadaNoIfood();
      const aviso = uma(await m.volta(casa));
      const tirou = m.telas.orzuni.remover;
      m.telas.orzuni.remover = async () => ((m.b.falsos.pausas = []), { ok: true }) as any;
      const L = await m.toca(ana, aviso, 'Abrir no iFood');
      expect(L.map((d) => d.texto).join('\n')).not.toMatch(/✅|Aberta/);
      expect(await situacaoDaUltima()).toBe('executando');
      m.telas.orzuni.remover = tirou;

      m.b.falsos.chamadas = [];
      m.irPara(as('11:13'));
      expect(await m.dizendo(() => m.propostas.conferir())).toEqual([]);
      m.b.falsos.aberta.ifood = true;
      m.irPara(new Date(as('11:13').getTime() + 30_000));
      expect(desfecho(await m.dizendo(() => m.propostas.conferir()))).toContain('Aberta. O iFood confirmou às 11:13.');
      expect(m.b.falsos.chamadas.filter((c) => /remover/.test(c))).toEqual([]);
      expect(await situacaoDaUltima()).toBe('feita');
    });

    it('o que alguém arrumou pela tela entre a leitura e a mensagem não sai', async () => {
      await fechadaNoIfood();
      const s = m.daTela(AplicativosParaAvisarService) as AplicativosParaAvisarService;
      const ler = s.achados.bind(s);
      s.achados = async (...a) => {
        const lidos = await ler(...a);
        await m.telas.arrumar.arrumar(gil, norte, { ids: lidos[0].ids }, as('11:12'));
        return lidos;
      };
      expect(await m.volta(casa)).toEqual([]);
      expect(await casa.vivos(norte)).toEqual([]);
    });

    it('"hoje não abre" cala o aviso por hoje, com um toque', async () => {
      await fechadaNoIfood();
      const aviso = uma(await m.volta(casa), 'gil');
      expect(uma(await m.toca(gil, aviso, 'Hoje não abre'), 'gil').texto).toBe('Guardado. Hoje eu não pergunto mais.');
      expect(await m.volta(casa)).toEqual([]);
      expect(await m.gravados(casa)).toEqual([]);
      // "Não uso por enquanto", depois disso: a IA recebe o caminho, e não um "não há nada".
      const r = await m.propor(gil, { acao: 'aplicativo_arrumar', noAplicativo: { oQue: 'ate_eu_dizer', item: 'a loja', aplicativo: 'iFood' } });
      expect([r.ok, r.dados.erro]).toEqual([false, expect.stringContaining('voltar_a_avisar')]);
    });

    it('quem não usa o aplicativo por enquanto diz uma vez, e não recebe mais nada dele', async () => {
      m.b.falsos.aberta['99food'] = false;
      expect(await olhar()).toEqual(['loja_fechada:99food:aberto']);
      const r = await m.toca(gil, await m.pergunta(gil, { acao: 'aplicativo_arrumar', noAplicativo: { oQue: 'ate_eu_dizer', item: 'a loja', aplicativo: '99' } }), 'Pode fazer');
      expect(desfecho(r)).toMatch(/^✅ Feito[\s\S]*não pergunto mais/);
      expect(await casa.vivos(norte)).toEqual(['loja_fechada:99food:proposito']);
      expect(await m.volta(casa)).toEqual([]);
      // Outro dia, com a 99 ainda fechada: continua calado.
      m.irPara(as('11:12', somarDias(DIA, 1)));
      await m.telas.quadro.reler(ana, norte, as('11:12', somarDias(DIA, 1)));
      expect(await m.volta(casa)).toEqual([]);
    });

    it('sem a chave, nada sai, o que estava aberto fecha calado, e a consulta diz que não está disponível', async () => {
      await fechadaNoIfood();
      const aviso = uma(await m.volta(casa));
      process.env.LOJAS_NOS_APLICATIVOS = '';
      expect(await m.volta(casa)).toEqual([]);
      expect(await m.gravados(casa)).toEqual([]);
      expect((await m.consulta(ana, 'arrumar')).dados.erro).toBe(T.indisponivel);
      expect(uma(await m.toca(ana, aviso, 'Abrir no iFood')).texto).toBe(T.indisponivel);
      expect((await m.propor(ana, { acao: 'aplicativo_arrumar', noAplicativo: { oQue: 'arrumar', item: 'a loja' } })).ok).toBe(false);
      expect(m.b.falsos.aberta.ifood).toBe(false);
    });

    it('pela conexão por QR Code vai sem botão, com o lugar de responder', async () => {
      m.canal.porQr = true;
      await fechadaNoIfood();
      const aviso = uma(await m.volta(casa));
      expect([titulos(aviso), aviso.texto]).toEqual([[], expect.stringMatching(/Mister › Para você/)]);
    });
  });

  describe('o produto que acabou', () => {
    it('vai ao gerente, com os dois botões; pausar vai aos dois aplicativos, e só é feito quando os dois respondem', async () => {
      await pudimSemEstoque();
      const L = await m.volta(casa);
      expect(de(L, 'ana')).toEqual([]);
      const aviso = uma(L, 'gil');
      expect(aviso.texto).toMatch(/^📱 Pudim da casa acabou no estoque e continua à venda no iFood e na 99\./);
      expect(titulos(aviso)).toEqual(['Pausar nos dois', 'Ainda tem']);
      expect(uma(await m.toca(gil, aviso, 'Ainda tem'), 'gil').texto).toBe(DO_TOQUE.quantosTem);
      expect(await naFila('status_item')).toBe(0);

      expect((await m.toca(gil, aviso, 'Pausar nos dois')).map((d) => d.texto).join('\n')).not.toMatch(/✅/);
      expect(await naFila('status_item')).toBe(2);
      await casa.filasAndaram();
      m.irPara(as('11:13'));
      expect(desfecho(await m.dizendo(() => m.propostas.conferir()))).toContain('Pausado no iFood e na 99.');
      expect(await m.volta(casa)).toEqual([]);
    });

    it('sem gerente ligado, quem recebe é o presidente', async () => {
      await m.q('delete from mister_vinculo where colaborador_id = $1', [gil.colaboradorId]);
      await pudimSemEstoque();
      expect(titulos(uma(await m.volta(casa)))).toEqual(['Pausar nos dois', 'Ainda tem']);
    });

    it('a mensagem falava de um aplicativo só, e agora são dois: o toque não faz mais do que ela mostrou, e a pergunta volta', async () => {
      await semEstoque();
      m.b.falsos.cardapio['99food'][10].pausado = true;
      expect(await olhar()).toEqual(['sem_estoque:ifood:aberto']);
      const aviso = uma(await m.volta(casa), 'gil');
      expect(titulos(aviso)).toEqual(['Pausar no iFood', 'Ainda tem']);
      m.b.falsos.cardapio['99food'][10].pausado = false;
      await casa.passouUmTempo();
      expect(await olhar('11:11')).toHaveLength(2);
      m.irPara(as('11:15'));
      expect(await m.volta(casa)).toEqual([]);

      const deNovo = uma(await m.toca(gil, aviso, 'Pausar no iFood'), 'gil');
      expect(deNovo.texto).toMatch(/iFood e na 99[\s\S]*Faço assim\?/);
      expect(titulos(deNovo)).toEqual(['Pode fazer', 'Agora não']);
      expect(await naFila('status_item')).toBe(0);
      await m.toca(gil, deNovo, 'Pode fazer');
      expect(await naFila('status_item')).toBe(2);
    });

    it('quem mudou de loja não mexe mais pela mensagem antiga', async () => {
      await pudimSemEstoque();
      const aviso = uma(await m.volta(casa), 'gil');
      await m.q('update colaborador set unidade_id = $2 where id = $1', [gil.colaboradorId, casa.lojas[1]]);
      expect(uma(await m.toca(gil, aviso, 'Pausar nos dois'), 'gil').texto).toBe(DO_TOQUE.naoESeu);
      expect(await naFila('status_item')).toBe(0);
    });
  });

  describe('o preço diferente', () => {
    it('só o presidente recebe, com os dois preços; acertar pede o PIN, e o que vai é o do cadastro', async () => {
      await precoDiferente();
      const L = await m.volta(casa);
      expect(de(L, 'gil')).toEqual([]);
      const aviso = uma(L);
      expect(semNbsp(aviso.texto)).toMatch(/Parmegiana na 99[\s\S]*R\$ 44,90 na 99[\s\S]*R\$ 46,90[\s\S]*É de propósito\?/);
      expect(titulos(aviso)).toEqual(['Acertar na 99', 'É de propósito']);

      const link = uma(await m.toca(ana, aviso, 'Acertar na 99'));
      expect(semNbsp(link.texto)).toMatch(/R\$ 44,90[\s\S]*R\$ 46,90/);
      expect(link.link?.titulo).toBe('Abrir no Regem');
      const errado = await m.autoriza(link, PIN_ERRADO);
      expect([errado.ditas, await naFila('preco_item')]).toEqual([[], 0]);

      const certo = await m.autoriza(link, PIN);
      expect(certo.ditas.map((d) => d.texto).join('\n')).not.toMatch(/✅|Acertado/);
      expect(await naFila('preco_item')).toBe(1);
      await casa.filasAndaram();
      await casa.passouUmTempo();
      m.b.falsos.cardapio['99food'][30].preco = 46.9;
      m.irPara(as('11:13'));
      expect(desfecho(await m.dizendo(() => m.propostas.conferir()))).toMatch(/Acertado\. Li de novo na 99/);
      expect((await m.b.trilha(casa.t, 'acertou_preco_no_aplicativo')).map((l) => l.actor_id)).toEqual([ana.colaboradorId]);
    });

    it('o gerente pede pela tela, e o presidente recebe outra vez, com o nome dele e os dois preços', async () => {
      await precoDiferente();
      expect(uma(await m.volta(casa)).texto).toContain('está diferente do cadastro');
      const naTela = async () => (await m.telas.quadro.ler(gil, norte)).linhas[0];
      const { ids, gaveta } = await naTela();
      expect(gaveta.botoes.map((x) => x.rotulo)).toEqual(['Pedir ao presidente']);
      m.irPara(as('11:13'));
      expect((await m.telas.escolhas.pedir(gil, norte, { ids }, as('11:13'))).resultado.frase).toBe('Pedido feito. O presidente recebe pelo Mister, com a prévia.');
      const L = await m.volta(casa);
      expect(de(L, 'gil')).toEqual([]);
      const pedido = uma(L);
      expect(semNbsp(pedido.texto)).toMatch(/Gil pediu para acertar o preço de Parmegiana na 99[\s\S]*R\$ 44,90 na 99[\s\S]*R\$ 46,90/);
      expect(titulos(pedido)).toEqual(['Acertar na 99', 'É de propósito']);
      expect([await m.volta(casa), (await m.gravados(casa)).length]).toEqual([[], 1]);

      // O presidente calou o Mister, ou a empresa desligou o aviso: o pedido não teria a quem chegar, e a tela não o oferece.
      await m.q('update aplicativo_achado set pedido_em = null where tenant_id = $1', [casa.t]);
      expect((await naTela()).gaveta.botoes.length).toBe(1);
      await m.q('update mister_vinculo set pausado_em = now() where colaborador_id = $1', [ana.colaboradorId]);
      expect((await naTela()).gaveta.botoes).toEqual([]);
      expect(await recusado(m.telas.escolhas.pedir(gil, norte, { ids }, as('11:14')))).toMatchObject({ status: 409, code: 'PRESIDENTE_NAO_RECEBE' });
    });

    it('"é de propósito" pergunta por quanto tempo, e o aviso não volta', async () => {
      await precoDiferente();
      const quanto = uma(await m.toca(ana, uma(await m.volta(casa)), 'É de propósito'));
      expect([quanto.texto, titulos(quanto)]).toEqual([DO_TOQUE.porQuantoTempo, ['Para sempre', 'Só por 30 dias']]);
      expect(await casa.vivos(norte)).toEqual(['preco:99food:aberto']);
      expect(uma(await m.toca(ana, quanto, 'Só por 30 dias')).texto).toMatch(/^Guardado\./);
      expect(await casa.vivos(norte)).toEqual(['preco:99food:proposito']);
      expect(await m.volta(casa)).toEqual([]);
    });

    it('o gerente não recebe o valor na consulta, e o pedido dele é recusado com o motivo', async () => {
      await precoDiferente();
      const [doDono, doGerente] = [await m.consulta(ana, 'arrumar'), await m.consulta(gil, 'arrumar')];
      expect(doDono.dados.diferente).toEqual([expect.objectContaining({ item: 'Parmegiana', precoNoCadastro: 46.9, precoNoAplicativo: 44.9, moeda: 'BRL' })]);
      expect([doGerente.dados.quantos, EM_REAIS.test(JSON.stringify(doGerente))]).toEqual([1, false]);
      const r = await m.propor(gil, { acao: 'aplicativo_acertar', noAplicativo: { item: 'Parmegiana', aplicativo: '99' } });
      expect([r.ok, r.dados.erro]).toEqual([false, T.soPresidente]);
    });

    it('sem o PIN de aprovação criado, o toque diz onde criar', async () => {
      await m.q('delete from mister_aprovacao where tenant_id = $1', [casa.t]);
      await precoDiferente();
      expect(uma(await m.toca(ana, uma(await m.volta(casa)), 'Acertar na 99')).texto).toBe(DO_TOQUE.semPin);
    });

    it('com a sessão por PIN da empresa, o toque que faz espera o PIN, e a consulta também', async () => {
      await m.q('insert into mister_conversa_config (tenant_id, pin_a_cada_h) values ($1, 12)', [casa.t]);
      await fechadaNoIfood();
      const L = await m.toca(ana, uma(await m.volta(casa)), 'Abrir no iFood');
      expect(L.map((d) => d.texto).join('\n')).toMatch(/PIN/);
      expect(m.b.falsos.aberta.ifood).toBe(false);
      expect((await m.consulta(ana, 'arrumar')).dados.erro).toBe(T.pinDaSessao);
    });
  });

  describe('o que só se muda no Portal', () => {
    it('mostra o passo a passo, e "já mudei" lê o iFood antes de dar por certo', async () => {
      m.b.falsos.turnos = turnosDoIfood(SEMANA.map((h) => (h.dia === DIA_DA_SEMANA ? { ...h, fecha: '21:00' } : h)));
      expect(await olhar()).toEqual(['horario:ifood:aberto']);
      const L = await m.volta(casa);
      expect(de(L, 'gil')).toEqual([]);
      const aviso = uma(L);
      expect(titulos(aviso)).toEqual(['Ver o passo a passo', 'Já mudei', 'É de propósito']);
      const passos = uma(await m.toca(ana, aviso, 'Ver o passo a passo'));
      expect([passos.texto, titulos(passos)]).toEqual([expect.stringMatching(/Como fazer, no Portal:\n1\. .*\n2\. /), ['Já mudei']]);
      m.b.falsos.turnos = turnosDoIfood(SEMANA);
      uma(await m.toca(ana, passos, 'Já mudei'));
      expect(await casa.vivos(norte)).toEqual([]);
    });
  });

  describe('os cancelamentos', () => {
    let id: Record<string, string>;
    beforeEach(async () => {
      m.irPara(AGORA);
      id = await osDezDoDesenho(m.b, casa);
    });

    it('um aviso por loja, só ao presidente, com o total e o que vence primeiro', async () => {
      const L = await m.volta(casa);
      expect(de(L, 'gil')).toEqual([]);
      const [doNorte] = de(L, 'ana').filter((d) => d.texto.includes('4755'));
      expect(semNbsp(doNorte.texto)).toMatch(/^🧾 [\s\S]*R\$ \d/);
      expect(titulos(doNorte)[0]).toBe('Ver o 4755');
      const visto = uma(await m.toca(ana, doNorte, 'Ver o 4755'));
      expect(visto.link).toEqual({ titulo: 'Abrir o pedido', url: expect.stringContaining(`/atendimento/cancelamentos?pedido=${id['4755']}`) });
      expect(await m.volta(casa)).toEqual([]);
    });

    it('"contestei o 4755": um toque anota o dia, e o Regem não chama aplicativo nenhum', async () => {
      await m.volta(casa);
      m.b.falsos.chamadas = [];
      const p = await m.pergunta(ana, { acao: 'cancelamento_anotar', cancelamentoContestado: { oQue: 'contestei', pedido: '4755', aplicativo: '', dia: '', protocolo: '', motivo: '' } });
      expect([p.texto, titulos(p)]).toEqual([expect.stringMatching(/^Anotar que você contestou o pedido 4755 hoje\.[\s\S]*Anoto assim\?/), ['Anotar', 'Agora não']]);
      expect(await anotado(id['4755'])).toBeUndefined();
      expect(desfecho(await m.toca(ana, p, 'Anotar'))).toMatch(/Em análise/);
      expect(String((await anotado(id['4755'])).contestado_em)).toBeTruthy();
      expect(m.b.falsos.chamadas).toEqual([]);
    });

    it('a consulta de um pedido traz a prova e o texto prontos, sem o nome, o telefone e o endereço do cliente', async () => {
      const r = await m.consulta(ana, 'cancelamentos', { pedidoCancelado: '4755' });
      expect(r.dados).toMatchObject({ pedido: '4755', prova: expect.arrayContaining([['19:16', 'A loja recusou o acordo']]), textoProntoParaCopiar: expect.stringContaining('4755') });
      expect(semSorteio(r.dados)).not.toMatch(/Inventad|0800/);
      const doGerente = await m.consulta(gil, 'cancelamentos');
      expect(semSorteio(doGerente.dados)).not.toMatch(/R\$|BRL|118/);
    });

    it('a pergunta "o aplicativo respondeu?": o botão guarda a resposta, e "ainda não" volta outro dia', async () => {
      // O 4801 foi contestado no dia 9: no dia 12 passaram as 72 horas do iFood.
      m.irPara(new Date('2027-01-12T15:00:00-03:00'));
      const perguntas = de(await m.volta(casa), 'ana').filter((d) => titulos(d).includes('Ainda não'));
      expect(perguntas.length).toBeGreaterThan(0);
      const [primeira] = perguntas;
      const responde = titulos(primeira)[0];
      const depois = uma(await m.toca(ana, primeira, 'Ainda não'));
      expect(depois.texto).toMatch(/15\/01/);
      expect((await m.q('select escopo, motivo from mister_calado where tenant_id = $1', [casa.t]))).toEqual([{ escopo: 'caso', motivo: 'agora_nao' }]);
      expect(uma(await m.toca(ana, primeira, responde)).texto).not.toMatch(/Não deu/);
      expect(uma(await m.toca(ana, primeira, responde)).texto).toMatch(/^Isto saiu dos avisos/);
    });
  });

  describe('em Mister › Para você', () => {
    it('o cartão de cada um, o toque pela tela, e o que já foi arrumado some', async () => {
      await pudimSemEstoque();
      await m.volta(casa);
      const tela = m.paraVoce();
      const doGil = await tela.daTela(gil, {});
      expect(doGil.itens.map((i) => i.tipo)).toEqual(['aplicativo_produto']);
      const [cartao] = doGil.itens;
      // Quantos ainda tem se escreve: na tela, quem acerta é o estoque.
      expect(cartao.botoes.map((x) => x.titulo)).toEqual(['Pausar nos dois']);
      expect(JSON.stringify(cartao)).toContain('ele segue à venda por lá');
      await m.dizendo(() => tela.tocar(gil, cartao.id, cartao.botoes[0].id));
      expect(await naFila('status_item')).toBe(2);

      await casa.filasAndaram();
      m.irPara(as('11:13'));
      await m.dizendo(() => m.propostas.conferir());
      expect((await tela.daTela(gil, {})).itens.filter((i) => i.tipo.startsWith('aplicativo_'))).toEqual([]);
    });

    it('o gerente não vê o do presidente, nem valor nenhum no dele', async () => {
      await precoDiferente();
      await m.volta(casa);
      const tela = m.paraVoce();
      expect((await tela.daTela(gil, {})).itens).toEqual([]);
      expect(semNbsp(JSON.stringify((await tela.daTela(ana, {})).itens))).toContain('R$ 44,90');
    });
  });
});
