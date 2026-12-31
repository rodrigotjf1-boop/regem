import { Logger } from '@nestjs/common';
import { semSorteio } from '../../common/sem-sorteio.teste-spec';
import { PIN, PIN_ERRADO, URL_PG } from '../conciliacao/conciliacao-pg.teste-spec';
import { DEZEMBRO, HOJE, type CasaDoPacote } from '../pacote-contador/pacote-banco.teste-spec';
import { titulos, type Dita } from './banco-dos-prazos-no-mister.teste-spec';
import { codigoDe } from './conversa-dos-prazos-no-mister.teste-spec';
import { SAIU_DO_PACOTE } from './mister-avisos-pacote';
import { DO_PONTO, montarMisterDoPacote } from './mister-pacote-banco.teste-spec';
import { TEXTOS_DO_TOQUE_DO_PACOTE } from './mister-pacote-toques.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O PACOTE DO CONTADOR NO MISTER (fase P5), contra o Postgres de verdade: o aviso que chega, o botão, o link do PIN e o que muda no pacote. As frases e as regras puras
// estão em `mister-pacote.spec.ts`; o lado do pacote, em `pacote-contador/pacote-pelo-mister-pg.spec.ts`.

const comBanco = URL_PG ? describe : describe.skip;
jest.setTimeout(240_000);

const AMBIENTE: Readonly<Record<string, string>> = { MISTER_AVISOS_LIGADOS: '1', JWT_SECRET: 'segredo-de-teste-do-pacote-na-conversa' };
const FORA_DAQUI = ['EDGE_MODE', 'APP_URL', 'SAUDE_E_SEGURANCA', 'PRAZOS_DAS_PESSOAS', 'MISTER_PERGUNTAS_DESLIGADAS'];
/** Nenhum contato do escritório passa pela conversa, nem com o presidente. */
const CONTATO = /contabilhorizonte|@|5521/;

comBanco('o pacote do contador no Mister (Postgres)', () => {
  const m = montarMisterDoPacote('mister_no_pacote');
  const { p, q, volta, gravados, propor, pergunta, comLink, toca, autoriza, consulta, aMandar, jaMandou, oGerente } = m;
  const { irPara, correio, pagina } = p;
  const { cena, sairAs, comparar, abrir } = m.cenas;
  const antes: Record<string, string | undefined> = {};

  const de = (L: readonly Dita[], quem: string): Dita[] => L.filter((d) => d.quem === quem);
  const uma = (L: readonly Dita[], quem = 'paulo'): Dita => {
    const dela = de(L, quem);
    expect(dela.map((d) => d.texto)).toHaveLength(1);
    expect(dela[0].texto.length).toBeLessThanOrEqual(1024);
    expect(dela[0].texto).not.toMatch(CONTATO);
    return dela[0];
  };
  /** Depois do PIN ou do toque: "estou fazendo", e o desfecho. */
  const desfecho = (L: readonly Dita[]): string => {
    expect(L.filter((d) => /^(✅ Feito|Não deu)/.test(d.texto))).toHaveLength(1);
    return L.at(-1)!.texto;
  };
  const mandados = (casa: CasaDoPacote, mes = DEZEMBRO) => q('select mes, mandado_em is not null as mandado from pacote_mes where tenant_id = $1 and mes = $2', [casa.t, mes]);
  /** Helena bateu a entrada e esqueceu a saída: falta alguma coisa na Loja Centro. */
  const esqueceu = async (casa: CasaDoPacote): Promise<string> => {
    const helena = await casa.daEquipe('Helena Castro', casa.centro, 'Atendente');
    await casa.bateu(helena, casa.centro, '2026-12-21', [['16:00', 'entrada']]);
    return helena;
  };
  /** Dezembro no escritório, com o Paulo da loja no WhatsApp. */
  const mandada = async () => {
    const c = await cena();
    await m.ligar(c.casa.paulo, 'paulo');
    return c;
  };

  beforeAll(async () => {
    for (const nivel of ['log', 'warn', 'error'] as const) jest.spyOn(Logger.prototype, nivel).mockImplementation(() => undefined);
    for (const k of [...Object.keys(AMBIENTE), ...FORA_DAQUI]) antes[k] = process.env[k];
    for (const k of FORA_DAQUI) delete process.env[k];
    Object.assign(process.env, AMBIENTE);
    await p.subir();
  });
  afterAll(async () => {
    await p.descer();
    for (const [k, v] of Object.entries(antes))
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    jest.restoreAllMocks();
  });
  beforeEach(() => {
    correio.limpar();
    m.denovo();
  });
  afterEach(() => irPara(HOJE));

  describe('o mês virou', () => {
    it('cada um recebe o seu, uma vez: o presidente, o pacote; a gerência, só o que falta da loja dela, sem valor', async () => {
      const casa = await aMandar();
      await jaMandou(casa);
      await esqueceu(casa);
      const gabriel = await oGerente(casa);
      await m.ligar({ ...(await casa.pessoa('Marina Alves', 'gerente', false)), unidadeId: casa.norte }, 'marina');
      await q(`update colaborador set unidade_id = $2 where tenant_id = $1 and nome = 'Marina Alves'`, [casa.t, casa.norte]);
      await p.dia.umaVolta(casa.t);

      const L = await volta(casa);
      const doPaulo = uma(L);
      expect(doPaulo.texto).toMatch(/pacote de dezembro/i);
      expect(titulos(doPaulo)).toEqual(['Sim, me avise', 'Mandar assim mesmo', 'Ver na tela']);
      const doGabriel = uma(L, 'gabriel');
      expect([doGabriel.texto, titulos(doGabriel)]).toEqual([expect.stringContaining('Helena'), ['Ver na tela', 'Me lembra amanhã']]);
      expect(doGabriel.texto).not.toMatch(/R\$|Rita|Siqueira|contabilidade vai|mandar/i);
      expect(uma(L, 'marina').texto).toMatch(/faltam? .* da Loja Norte/);
      expect(JSON.stringify(de(L, 'marina'))).not.toMatch(/Helena|Loja Centro/);

      // O mesmo problema não vira outra mensagem. E só agora, com a entrega gravada, se diz que a gerência recebeu.
      expect(await volta(casa)).toEqual([]);
      const abertos = await gravados(casa);
      expect(abertos.map((a) => a.tipo).sort()).toEqual(['pacote_da_loja', 'pacote_da_loja', 'pacote_do_mes']);
      expect(abertos.find((a) => a.tipo === 'pacote_do_mes').detalhe).toContain('A gerência já recebeu o que é dela.');
      expect(await m.mister.emAndamento(await m.escopo(casa.paulo))).toEqual([expect.stringContaining('pacote_mandar')]);
      expect(await m.mister.emAndamento(await m.escopo(gabriel))).toEqual([expect.stringContaining('afastamento_anotar')]);
    });

    it('"me avise": quando fecha, ele diz; e o "Mandar com o PIN" só manda com o PIN certo', async () => {
      // Janeiro não pede a contagem nem a jornada nova: a saída da Helena é tudo o que falta.
      const casa = await aMandar();
      await jaMandou(casa);
      await p.ajustes.mudar(casa.paulo, { versao: 0, extrato: false, compra: false });
      const helena = await casa.daEquipe('Helena Castro', casa.centro, 'Atendente');
      await casa.bateu(helena, casa.centro, '2027-01-20', [['16:00', 'entrada']]);
      await irPara('2027-02-02', '09:00');
      await p.dia.umaVolta(casa.t);
      const primeira = uma(await volta(casa));
      expect(uma(await toca(casa.paulo, primeira, 'Sim, me avise')).texto).toMatch(/^Combinado\. /);
      expect(await volta(casa)).toEqual([]);

      await casa.bateu(helena, casa.centro, '2027-01-20', [['22:00', 'saida']]);
      await irPara('2027-02-02', '10:30');
      await p.dia.umaVolta(casa.t);
      const fechou = uma(await volta(casa));
      expect([fechou.texto, titulos(fechou)]).toEqual([expect.stringMatching(/janeiro/i), ['Mandar com o PIN', 'Ver na tela']]);

      const link = uma(await toca(casa.paulo, fechou, 'Mandar com o PIN'));
      expect(link.texto).toMatch(/^Mandar o pacote de janeiro à contabilidade\.\nRita Moraes abre: .*autorize no Regem com o seu PIN/s);
      expect([link.link?.titulo, correio.emails]).toEqual(['Abrir no Regem', []]);
      const errado = await autoriza(link, PIN_ERRADO);
      expect([errado.ditas, correio.emails, await mandados(casa, '2027-01')]).toEqual([[], [], [{ mes: '2027-01', mandado: false }]]);

      const certo = desfecho((await autoriza(link, PIN)).ditas);
      expect(certo).toMatch(/^✅ Feito às \d{2}:\d{2}\. Mandado\. Rita abre .*O link vale até /);
      expect([correio.emails.length, await mandados(casa, '2027-01')]).toEqual([2, [{ mes: '2027-01', mandado: true }]]);
      // O mesmo link de novo, e o botão da mensagem antiga: nada sai outra vez.
      expect((await autoriza(link, PIN)).ditas).toEqual([]);
      expect(correio.emails).toHaveLength(2);
      expect((await volta(casa)).map((d) => d.texto)).toEqual([]);
      expect(uma(await toca(casa.paulo, fechou, 'Mandar com o PIN')).texto).toBe(SAIU_DO_PACOTE);
      expect((await gravados(casa)).filter((a) => a.tipo === 'pacote_do_mes')).toEqual([]);
    });

    it('o mês que mudou entre a mensagem e o PIN não vai, e a pessoa fica sabendo', async () => {
      const casa = await aMandar();
      await jaMandou(casa);
      const link = await comLink(casa.paulo, { acao: 'pacote_mandar', pacoteDoContador: { mes: '', quem: '', resposta: '' } });
      await casa.noBalcao(casa.centro, '2026-12-11', '12:00', 10, 'dinheiro');
      expect(desfecho((await autoriza(link, PIN)).ditas)).toBe('Não deu: alguma coisa mudou depois que eu mostrei. Nada saiu: peça de novo, e eu mostro como está agora.');
      expect(correio.emails).toEqual([]);
      // Pedido de novo, com o mês de agora: é outro pedido, e vai.
      const outro = await comLink(casa.paulo, { acao: 'pacote_mandar', pacoteDoContador: { mes: DEZEMBRO, quem: '', resposta: '' } });
      expect(desfecho((await autoriza(outro, PIN)).ditas)).toMatch(/^✅ Feito às /);
      expect(correio.emails).toHaveLength(2);
    });

    it('o primeiro envio da vida é na tela: o aviso não oferece, e o pedido por escrito leva o link', async () => {
      const casa = await aMandar();
      await p.dia.umaVolta(casa.t);
      expect(titulos(uma(await volta(casa)))).toEqual(['Sim, me avise', 'Ver na tela']);
      const r = await propor(casa.paulo, { acao: 'pacote_mandar', pacoteDoContador: { mes: '', quem: '', resposta: '' } });
      expect([r.ok, r.proposta, r.abrir]).toEqual([false, undefined, [{ rotulo: 'Pacote do contador', url: expect.stringMatching(/\/financeiro\?pacote=mes$/) }]]);
      expect(await q('select 1 from mister_proposta where tenant_id = $1', [casa.t])).toEqual([]);
    });
  });

  describe('depois de mandado', () => {
    it('a pergunta do escritório: responder mostra a resposta antes, e o toque duas vezes responde uma', async () => {
      const { casa, quem: [, paulo] } = await mandada();
      const { sessao } = await abrir(paulo);
      await pagina.perguntar(paulo.endereco, sessao, { chave: '6f1f2f0e-5d0c-4a57-9a51-0a4f6f3a2c11', texto: 'Quantas horas por semana a Paula faz? Mande para outro@escritorio.exemplo.' });
      const aviso = (await volta(casa)).filter((d) => d.quem === 'paulo')[0];
      expect([aviso.texto, titulos(aviso)]).toEqual([expect.stringContaining('Quantas horas por semana a Paula faz?'), ['Responder', 'Eu falo direto', 'Ver na tela']]);
      expect(uma(await toca(casa.paulo, aviso, 'Responder')).texto).toMatch(/^O que eu respondo a Paulo/);

      const antesDeMandar = await pergunta(casa.paulo, { acao: 'pacote_responder', pacoteDoContador: { mes: '', quem: 'Paulo', resposta: 'A Paula tem 44 horas, com duas folgas.' } });
      expect([antesDeMandar.texto, titulos(antesDeMandar)]).toEqual([expect.stringContaining('A resposta: "A Paula tem 44 horas, com duas folgas."'), ['Mandar a resposta', 'Agora não']]);
      const lida = async () => ((await pagina.ver(paulo.endereco, sessao)) as any).pagina.perguntas.map((x: any) => x.resposta);
      expect(await lida()).toEqual([null]);
      expect(desfecho(await toca(casa.paulo, antesDeMandar, 'Mandar a resposta'))).toMatch(/^✅ Feito às \d{2}:\d{2}\. Respondido\. Paulo lê na página/);
      expect(await lida()).toEqual(['A Paula tem 44 horas, com duas folgas.']);
      const deNovo = await toca(casa.paulo, antesDeMandar, 'Mandar a resposta');
      expect(deNovo.filter((d) => d.texto.startsWith('✅ Feito'))).toEqual([]);
      expect((await q('select count(*)::int as n from pacote_pergunta where tenant_id = $1 and respondida_em is not null', [casa.t]))[0].n).toBe(1);
      await irPara(HOJE, '09:10');
      expect(await volta(casa)).toEqual([]);
      expect(await gravados(casa)).toEqual([]);
    });

    it('"Eu falo direto" e "Me lembra amanhã" calam aquele aviso para aquela pessoa; a pergunta continua na tela', async () => {
      const c = await mandada();
      const { casa, quem: [, paulo] } = c;
      const { sessao } = await abrir(paulo);
      await pagina.perguntar(paulo.endereco, sessao, { chave: '6f1f2f0e-5d0c-4a57-9a51-0a4f6f3a2c12', texto: 'Pode me ligar?' });
      await sairAs(c, '2026-12-21', '23:00');
      await comparar(c);
      const L = await volta(casa);
      const [daPergunta, doQueMudou] = ['Eu falo direto', 'Me lembra amanhã'].map((b) => L.find((d) => titulos(d).includes(b))!);
      expect(uma(await toca(casa.paulo, daPergunta, 'Eu falo direto')).texto).toBe(TEXTOS_DO_TOQUE_DO_PACOTE.direto);
      expect(uma(await toca(casa.paulo, doQueMudou, 'Me lembra amanhã')).texto).toMatch(/amanhã.*09:30/i);
      // O que ficou gravado, e não o que vale agora: a leitura do serviço compara com o relógio do banco, e o dia deste teste é o dele (V46).
      const calados = await q('select escopo, motivo, ate from mister_calado where tenant_id = $1 and colaborador_id = $2 and desfeito_em is null and voltou_em is null', [casa.t, casa.paulo.colaboradorId]);
      expect(calados.map((x: any) => `${x.escopo} ${x.motivo} ${x.ate ? new Date(x.ate).toISOString() : null}`).sort()).toEqual(['caso agora_nao 2027-01-05T12:30:00.000Z', 'caso agora_nao null']);
      expect((await gravados(casa)).map((a) => a.dados.de).sort()).toEqual(['mudou', 'pergunta']);
    });

    it('o que mudou vai com o PIN, só o que mudou e a quem cuida daquilo', async () => {
      const c = await mandada();
      const { casa, quem: [, paulo] } = c;
      await sairAs(c, '2026-12-21', '23:00');
      await comparar(c);
      const aviso = uma(await volta(casa));
      expect(titulos(aviso)).toEqual(['Mandar com o PIN', 'Ver na tela', 'Me lembra amanhã']);
      const link = uma(await toca(casa.paulo, aviso, 'Mandar com o PIN'));
      expect(link.texto).toContain('era Saída às 22:00, ficou Saída às 23:00');
      expect(desfecho((await autoriza(link, PIN)).ditas)).toMatch(/^✅ Feito às \d{2}:\d{2}\. Correção mandada\./);
      expect(correio.emails.map((e) => e.para)).toEqual([paulo.email]);
      await irPara(HOJE, '09:10');
      expect([await volta(casa), await gravados(casa)]).toEqual([[], []]);
    });

    it.each([[15, ['Vou ligar', 'Cobrar mais uma vez', 'Ver na tela']], [7, ['Vou ligar', 'Ver na tela']]])('o recibo que não veio, com o link valendo %i dias: só se cobra quem ainda consegue abrir', async (validade, botoes) => {
      const { casa, quem: [rita, paulo] } = await cena(undefined, ({ casa: dela }) => p.ajustes.mudar(dela.paulo, { versao: 0, validade }));
      await m.ligar(casa.paulo, 'paulo');
      const { sessao } = await abrir(paulo);
      await pagina.recebi(paulo.endereco, sessao);
      for (const dia of ['2027-01-07', '2027-01-11', '2027-01-12']) {
        await irPara(dia, '10:00');
        await p.dia.umaVolta(casa.t);
      }
      const aviso = uma(await volta(casa));
      expect([aviso.texto, titulos(aviso)]).toEqual([expect.stringContaining('Rita'), botoes]);
      expect(aviso.texto.includes('O link não abre mais: mande outro na tela.')).toBe(validade === 7);
      if (validade === 7) return;
      correio.limpar();
      const cobranca = uma(await toca(casa.paulo, aviso, 'Cobrar mais uma vez'));
      expect([titulos(cobranca), correio.emails]).toEqual([['Cobrar', 'Agora não'], []]);
      expect(desfecho(await toca(casa.paulo, cobranca, 'Cobrar'))).toMatch(/Cobrança mandada a Rita\./);
      expect(correio.emails.map((e) => e.para)).toEqual([rita.email]);
    });

    it('a guia e o contracheque que voltaram: só o presidente sabe, e por aqui nada se lança nem se baixa', async () => {
      const { casa, quem: [, paulo] } = await mandada();
      await oGerente(casa);
      const { sessao } = await abrir(paulo);
      const { pdfDeTeste } = await import('../vencimentos/leitor/papeis.teste-spec');
      for (const [tipo, nome, linha] of [['guia', 'fgts-secreto.pdf', 'Guia do FGTS Digital 1.234,56'], ['contracheques', 'holerite-secreto.pdf', 'Recibo de pagamento de salário']] as const) {
        await p.portaDaPagina.vezDeMandar(paulo.endereco, sessao);
        await p.portaDaPagina.mandarDeVolta(paulo.endereco, sessao, { tipo }, [{ originalname: nome, buffer: pdfDeTeste([[linha]]) }]);
      }
      const L = await volta(casa);
      expect(L.map((d) => d.quem)).toEqual(['paulo', 'paulo']);
      expect(L.map((d) => titulos(d).join('|')).sort()).toEqual(['Ver na tela', 'Ver na tela|Me lembra amanhã']);
      expect(JSON.stringify(L)).not.toMatch(/secreto|1\.234/);
    });
  });

  describe('a gerência', () => {
    const DENGUE = { acao: 'afastamento_anotar', foraDaLoja: { quem: 'Carla', primeiroDia: '2026-12-31', volta: '2027-01-08', motivo: 'dengue' }, motivo: 'dengue' };

    it('quem está doente: anota só as datas, e a doença não fica em lugar nenhum', async () => {
      const casa = await aMandar();
      const gabriel = await oGerente(casa);
      const carla = await casa.daEquipe('Carla Dias', casa.centro, 'Atendente');
      const antesDeAnotar = await pergunta(gabriel, DENGUE);
      expect(antesDeAnotar.texto).toContain('Volta: 08/01');
      expect([titulos(antesDeAnotar), antesDeAnotar.texto]).toEqual([['Anotar', 'Agora não'], expect.not.stringMatching(/dengue/i)]);
      expect(await q('select 1 from ponto_afastamento where colaborador_id = $1', [carla])).toEqual([]);
      expect(desfecho(await toca(gabriel, antesDeAnotar, 'Anotar'))).toMatch(/^✅ Feito às \d{2}:\d{2}\. Anotei: Carla Dias volta em 08\/01\/2027\. .*O motivo eu não guardo, e não vai para a contabilidade por aqui\.$/);
      expect(await q(`select to_char(primeiro_dia, 'YYYY-MM-DD') as dia, dias from ponto_afastamento where colaborador_id = $1`, [carla])).toEqual([{ dia: '2026-12-31', dias: 8 }]);
      const r = await propor(gabriel, DENGUE);
      expect([r.ok, r.dados.erro]).toEqual([false, expect.stringContaining('Já está anotado')]);

      const tabelas = await q(`select table_name as t from information_schema.tables where table_schema = $1 and table_type = 'BASE TABLE'`, [p.SCHEMA]);
      const onde: string[] = [];
      for (const { t } of tabelas) if ((await q(`select 1 from ${p.SCHEMA}.${t} x where x::text ilike '%dengue%' limit 1`)).length) onde.push(t);
      for (const t of ['audit_log', 'ponto_ajuste']) if ((await q(`select 1 from ${t} x where tenant_id = $1 and x::text ilike '%dengue%' limit 1`, [casa.t])).length) onde.push(t);
      expect(onde).toEqual([]);
    });

    it('não manda, não corrige, não responde nem cobra; e a pergunta dele só traz a loja dele, sem valor', async () => {
      const { casa, quem: [, paulo] } = await mandada();
      const { sessao } = await abrir(paulo);
      await pagina.perguntar(paulo.endereco, sessao, { chave: '6f1f2f0e-5d0c-4a57-9a51-0a4f6f3a2c13', texto: 'Pergunta sigilosa' });
      const gabriel = await oGerente(casa);
      for (const acao of ['pacote_mandar', 'pacote_corrigir', 'pacote_responder', 'pacote_cobrar', 'pacote_avisar']) {
        const r = await propor(gabriel, { acao, pacoteDoContador: { mes: '', quem: '', resposta: 'sim' } });
        expect([acao, r.ok, r.proposta, r.mensagens]).toEqual([acao, false, undefined, undefined]);
        expect(JSON.stringify(r)).not.toMatch(/sigilosa|Rita|pedir ao presidente/i);
      }
      expect(de(await volta(casa), 'gabriel')).toEqual([]);
      const r = await consulta(gabriel, { mesDoPacote: '', parteDoPacote: '' });
      expect(r.ok).toBe(true);
      expect(JSON.stringify(r.dados)).not.toMatch(/R\$|reais"|Rita|Siqueira|sigilosa|@/);
      expect((await consulta(gabriel, { mesDoPacote: '', parteDoPacote: 'vendas' })).ok).toBe(false);
      // Ao presidente, a venda do mês vem em número, e o contato do escritório não vem.
      const doPaulo = await consulta(casa.paulo, { mesDoPacote: '', parteDoPacote: '' });
      expect([doPaulo.ok, doPaulo.dados.soma.vendaDoMes, semSorteio(doPaulo.dados)]).toEqual([true, { reais: 40, vendas: 1 }, expect.not.stringMatching(CONTATO)]);
    });

    it('sem a permissão do ponto, nem as datas ele anota', async () => {
      const casa = await aMandar();
      const gabriel = await oGerente(casa);
      await casa.daEquipe('Carla Dias', casa.centro, 'Atendente');
      await m.comPerfil(casa, gabriel, 'gerente', { ...DO_PONTO, ponto: { ver: true } });
      expect((await propor(gabriel, DENGUE)).ok).toBe(false);
      await m.comPerfil(casa, gabriel, 'gerente', DO_PONTO);
      const antesDeAnotar = await pergunta(gabriel, DENGUE);
      // Perdeu a permissão entre a pergunta e o toque.
      await m.comPerfil(casa, gabriel, 'gerente', { ...DO_PONTO, ponto_gerencial: false });
      expect((await toca(gabriel, antesDeAnotar, 'Anotar')).filter((d) => d.texto.startsWith('✅ Feito'))).toEqual([]);
      expect(await q('select 1 from ponto_afastamento where tenant_id = $1', [casa.t])).toEqual([]);
    });
  });

  describe('quando algo falha ou muda', () => {
    it('quem deixou de ser presidente não vê, não toca e não autoriza', async () => {
      const casa = await aMandar();
      await jaMandou(casa);
      await p.dia.umaVolta(casa.t);
      const aviso = uma(await volta(casa));
      const link = uma(await toca(casa.paulo, aviso, titulos(aviso).find((t) => t.startsWith('Mandar'))!));
      await m.comPerfil(casa, casa.paulo, 'gerente', DO_PONTO);
      expect(uma(await toca(casa.paulo, aviso, 'Ver na tela')).texto).toBe(TEXTOS_DO_TOQUE_DO_PACOTE.naoESeu);
      await expect(autoriza(link, PIN)).rejects.toMatchObject({ status: 404 });
      expect([correio.emails, await mandados(casa)]).toEqual([[], [{ mes: DEZEMBRO, mandado: false }]]);
    });

    it('a leitura que falhou não fecha nem repete o aviso', async () => {
      const casa = await aMandar();
      await jaMandou(casa);
      await p.dia.umaVolta(casa.t);
      uma(await volta(casa));
      m.denovo();
      const falha = jest.spyOn(m.paraAvisar, 'antesDoEnvio').mockRejectedValue(new Error('o banco não respondeu'));
      expect([await volta(casa), (await gravados(casa)).map((a) => a.tipo)]).toEqual([[], ['pacote_do_mes']]);
      falha.mockRestore();
      m.denovo();
      expect([await volta(casa), (await gravados(casa)).map((a) => a.tipo)]).toEqual([[], ['pacote_do_mes']]);
      // Desligado no servidor, o que estava aberto fecha calado.
      process.env.PACOTE_DO_CONTADOR = '0';
      try {
        expect([await volta(casa), await gravados(casa)]).toEqual([[], []]);
      } finally {
        process.env.PACOTE_DO_CONTADOR = '1';
      }
    });

    it('fora do horário não sai: o mês que fechou de noite espera a manhã', async () => {
      const casa = await aMandar();
      await jaMandou(casa);
      await irPara(HOJE, '07:30');
      await p.dia.umaVolta(casa.t);
      expect([await volta(casa), await gravados(casa)]).toEqual([[], []]);
      await irPara(HOJE, '09:05');
      uma(await volta(casa));
    });

    it('o ponto do mês não vai duas vezes: com ele no pacote, o aviso de mandar o arquivo à parte se cala', async () => {
      const [comFolha, semFolha] = [await aMandar(), await aMandar([['Rita Moraes', 'fiscal']])];
      for (const casa of [comFolha, semFolha]) {
        const helena = await casa.daEquipe('Helena Castro', casa.centro, 'Atendente');
        await casa.bateu(helena, casa.centro, '2026-12-21', [['16:00', 'entrada'], ['22:00', 'saida']]);
        await casa.por('ponto_fechamento', { competencia: '2026-12-01', status: 'ok', total_colaboradores: 1 });
      }
      expect((await m.pontosDoMes(semFolha)).map((s) => s.tipo)).toEqual(['ponto_do_mes']);
      expect(await m.pontosDoMes(comFolha)).toEqual([]);
    });
  });

  it('o código do link é um segredo: não fica na auditoria nem no banco', async () => {
    const casa = await aMandar();
    await jaMandou(casa);
    const link = await comLink(casa.paulo, { acao: 'pacote_mandar', pacoteDoContador: { mes: '', quem: '', resposta: '' } });
    const codigo = codigoDe(link);
    expect(codigo.length).toBeGreaterThan(20);
    const [guardada] = await q('select x::text as linha from mister_proposta x where tenant_id = $1', [casa.t]);
    expect(guardada.linha).not.toContain(codigo);
    expect(semSorteio(guardada.linha)).not.toMatch(CONTATO); // a hora gravada tem dígitos sorteados: "…00.845521" (CI do #1982)
  });
});
