import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { respostasDoRoteiro } from '../../common/respostas-do-roteiro.teste-spec';
import { TelemetriaExceptionFilter } from '../../common/telemetria-exception.filter';
import { AGORA, MES, naLoja, URL_PG, type BancoDasCampanhas, type LojaDoTeste, type QuemMexe } from './banco-das-campanhas.teste-spec';
import { prato } from './prato-do-desenho.teste-spec';
import { segurarPelaLei } from './segurar-campanha';
import { BATATA_GRANDE, NO_GOOGLE, NO_INSTAGRAM, pecas, PRACA_DUPLO, Semente, type Gente, type Pecas } from './semente-das-campanhas.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS RESPOSTAS QUE A TELA RECEBE, gravadas para o roteiro (`frontend/roteiros/campanhas-com-teto-respostas.json`) e conferidas em toda rodada: o
// serviço de verdade no cenário do desenho. Para gravar de novo: GRAVAR_RESPOSTAS=1 com esta spec.

const PIN = '482615';
const agora = AGORA.getTime();

/** A recusa como a porta a devolve: a situação, o código, a frase e os detalhes. */
async function recusa(fazer: () => Promise<unknown>): Promise<{ status: number; corpo: any }> {
  const e: any = await fazer().then(() => null, (x) => x);
  if (typeof e?.getResponse !== 'function') throw e ?? new Error('não recusou');
  return pelaPorta(e);
}
function pelaPorta(e: unknown): { status: number; corpo: any } {
  const saiu = { status: 0, corpo: null as any };
  const res = { headersSent: false, status: (s: number) => ((saiu.status = s), res), json: (c: any) => ((saiu.corpo = c), res), setHeader: () => undefined };
  const host: any = { getType: () => 'http', switchToHttp: () => ({ getRequest: () => ({ requestId: 'pedido-do-teste', url: '/x', method: 'POST' }), getResponse: () => res }) };
  new TelemetriaExceptionFilter().catch(e, host);
  return saiu;
}

export function provaDasRespostas(banco: BancoDasCampanhas): void {
  const { T } = banco;

  describe('as respostas que o roteiro usa', () => {
    const guardar = URL_PG ? respostasDoRoteiro('campanhas-com-teto-respostas.json') : () => undefined;
    let quem: QuemMexe;
    let s: Semente;
    let p: Pecas;

    beforeAll(() => (process.env.LUCRO_DO_PRATO = '1'));
    afterAll(() => delete process.env.LUCRO_DO_PRATO);
    beforeEach(async () => {
      quem = await banco.quemMexe();
      s = new Semente(banco);
      p = pecas(banco);
    });

    const tela = (u = quem.presidente, quando = agora): Promise<any> => p.propostas.tela(u, u.unidadeId ?? null, quando);
    const uma = (id: string, u = quem.presidente, quando = agora): Promise<any> => p.propostas.uma(u, u.unidadeId ?? null, id, quando);
    const resultados = (u = quem.presidente): Promise<any> => p.resultados.tela(u, u.unidadeId ?? null, agora);
    const acha = async (nome: string): Promise<string> => (await tela()).campanhas.find((c: any) => c.nome.startsWith(nome)).id;

    /** O que as automáticas e a campanha da chuva já gastaram de abril, no livro das mensagens. */
    const jaSaiu = async (chuva: string) => {
      const saiu = async (n: number, tipo: string, preco: number, campanha: string | null) =>
        banco.q(
          `insert into campanha_gasto (tenant_id, mes, origem, envio_id, campanha_id, tipo, oferta, cobranca, preco_dm, gasto_em)
           select $1, $2::date, case when $6::uuid is null then 'automatica' else 'campanha' end, gen_random_uuid(), $6, $3, $3 <> 'cashback', case when $3 = 'cashback' then 'utilidade' else 'marketing' end, $4, $7
             from generate_series(1, $5::int)`, [T, MES, tipo, preco, n, campanha, naLoja('2027-04-08', '18:10')],
        );
      await saiu(240, 'campanha', 3217, chuva);
      await saiu(38, 'aniversario', 3217, null);
      await saiu(96, 'volta', 3217, null);
      await saiu(52, 'cashback', 350, null);
      await banco.q(`update campanha_teto_mes set usado_dm = $2 where tenant_id = $1`, [T, 374 * 3217 + 52 * 350]);
    };
    /** Uma campanha marcada para outro dia, com o lugar dela guardado no teto. */
    const marcada = async (nome: string, mensagem: string, loja: LojaDoTeste, dia: string, hora: string, recebem: number, ficamSem: number) => {
      const saiEm = naLoja(dia, hora);
      const campanha = await banco.novo('campanha', {
        tenant_id: T, segmento: 'proposta', tipo: 'avulsa', mensagem, template_nome: 'oferta_da_loja', status: 'enviando', instancia_tipo: 'marketing', total: recebem, inicia_em: saiEm,
        termina_em: naLoja(dia, '22:00'), criado_em: naLoja('2027-04-09', '11:00'),
      });
      await banco.q(
        `insert into campanha_envio (campanha_id, tenant_id, telefone, variante, status) select $1, $2, '2197' || lpad(i::text, 7, '0'), 'A', case when i <= $3 then 'pendente' else 'controle' end
           from generate_series(1, $4::int) i`, [campanha, T, recebem, recebem + ficamSem],
      );
      await banco.novo('campanha_teto_reserva', { campanha_id: campanha, tenant_id: T, mes: MES, preco_dm: 3217, faltam: recebem });
      await banco.q(`update campanha_teto_mes set marcado_dm = marcado_dm + $2 where tenant_id = $1`, [T, recebem * 3217]);
      const [{ n }] = await banco.q(`select coalesce(max(numero), 0) + 1 as n from campanha_proposta where tenant_id = $1`, [T]);
      return banco.novo('campanha_proposta', {
        tenant_id: T, unidade_id: loja.id, numero: n, motivo: 'escrita', situacao: 'marcada', nome, mensagem, sai_em: saiEm, publico: JSON.stringify({ produtoIds: [], nome: 'Pediram', dias: 90 }),
        campanha_id: campanha, criada_em: naLoja('2027-04-09', '10:40'), criada_por: quem.presidente.colaboradorId, criada_por_nome: 'Paula Presidente', decidida_em: naLoja('2027-04-09', '11:00'),
        decidida_por: quem.presidente.colaboradorId, decidida_por_nome: 'Paula Presidente', versao: 2,
      });
    };
    /** O que alguém escreveu na aba Campanhas e a lei segurou, com o dia do desenho. */
    const segurar = async (texto: string, loja: LojaDoTeste | null, u: any, dia: string) => {
      const e: any = await segurarPelaLei(banco.db, { tenantId: T, unidadeId: loja?.id ?? null, quemId: u.colaboradorId, saiEm: AGORA }, [texto]).catch((x) => x);
      const { id } = e.getResponse().details;
      await banco.q(`update campanha_proposta set criada_em = $2 where id = $1`, [id, naLoja(dia, '15:00')]);
      return { id: id as string, e };
    };
    const mandar = async (id: string, o: Record<string, unknown> = {}, quando = agora): Promise<any> => {
      const v = await uma(id, quem.presidente, quando);
      return p.mandar.mandar(quem.presidente, null, id, { pedido: randomUUID(), versao: v.versao, quantos: v.quem.recebem, frase: `enviar ${v.numero}`, pin: PIN, ...o } as any, quando);
    };

    it('o mês do desenho: a lista, cada campanha aberta, o que se decide e cada recusa', async () => {
      guardar('PIN · ainda não criou', await p.pin.pagina(quem.presidente));
      await banco.comPin(quem.presidente, PIN);
      guardar('PIN · já criou', await p.pin.pagina(quem.presidente));
      await s.modelo();
      await banco.comTeto(30000, { porSemana: 3 });

      // A da chuva já saiu. Quem ela alcançou só pede pelo iFood: não entra na conta das de agora.
      const chuva = await s.mandada({ nome: 'Frete grátis na chuva', loja: banco.centro, dia: '2027-04-08', r: 240, p: 31, c: 27, q: 2, sobra: 710 });
      await banco.q(`update pedido_externo set canal = 'ifood' where tenant_id = $1`, [T]);
      await banco.q(`update campanha_proposta set publico = publico || '{"nome": "Pediram"}' where id = $1`, [chuva.id]);
      await jaSaiu(chuva.campanha);

      const duplo = await s.produto('Praça Duplo');
      const batata = await s.aBatata();
      await s.aTercaFraca();
      const daTerca: Gente[] = await s.gente(222);
      const receberam = await s.gente(41);
      await s.gente(23, { saiu: true });
      await s.jaRecebeu(receberam);
      await s.idade(daTerca.slice(0, 64), true);
      await s.gente(178, { loja: banco.norte, produtoId: batata.produtoId, hora: '19:05' });
      const daBatata = await s.gente(14, { loja: banco.norte, produtoId: batata.produtoId, hora: '19:05' });
      await s.gente(8, { loja: banco.norte, produtoId: batata.produtoId, hora: '19:05', saiu: true });
      await s.jaRecebeu(daBatata);
      const datas = [{ chave: 'maes:2027', nome: 'Dia das Mães', dia: '2027-05-09', tipo: 'comemorativa', grupo: 'comemorativa', efeito: { variacao: 0.4, vezes: 2 } }];
      p = pecas(banco, { pratos: [PRACA_DUPLO(duplo), BATATA_GRANDE(batata.produtoId)], datas });
      const tiradentes = await marcada('Véspera de Tiradentes', 'Amanhã é feriado. Hoje tem Praça Duplo até a meia-noite.', banco.centro, '2027-04-20', '18:00', 120, 13);
      expect((await p.montar.olhar(T, agora)).criadas).toBe(3);

      const sorteio = await segurar('Peça hoje e concorra a um ano de lanche grátis!', null, quem.presidente, '2027-04-11');
      const pressa = await segurar('Chega em 40 minutos. Se atrasar, é grátis!', banco.norte, quem.gerenteDoNorte, '2027-04-10');
      const chope = await segurar('Sexta tem chope em dobro até as 20h.', banco.centro, quem.gerente, '2027-04-09');
      guardar('recusa · a lei segurou na aba Campanhas', await recusa(async () => Promise.reject(sorteio.e)));

      // ── o que cada um vê ──
      const doPresidente = await tela();
      const doGerente = await tela(quem.gerente);
      guardar('tela · presidente', doPresidente);
      guardar('tela · gerente', doGerente);
      expect(doPresidente.campanhas).toHaveLength(8);
      expect(doPresidente.teto).toMatchObject({ centavos: 30000, saiu: 12213, marcado: 3860, cabe: 13927, comAsPropostas: { quantas: 2, centavos: 11581, sobra: 2346 } });
      const [terca, daNorte, maes] = [await acha('A terça fraca'), await acha('Batata'), await acha('Dia das Mães')];
      for (const [nome, id] of Object.entries({ terca, batata: daNorte, maes, tiradentes, chuva: chuva.id, sorteio: sorteio.id, pressa: pressa.id, chope: chope.id })) guardar(`campanha · ${nome}`, await uma(id));
      for (const [nome, id] of Object.entries({ terca, tiradentes, chuva: chuva.id, chope: chope.id })) guardar(`campanha · ${nome}, gerente`, await uma(id, quem.gerente));
      expect((await uma(terca)).conta).toMatchObject({ mensagens: 6434, cabe: 13927, desconto: 490, sePagaCom: 6 });
      expect((await uma(terca)).quem).toMatchObject({ combinam: 286, sairam: 23, oferta: 41, controle: 22, recebem: 200 });
      expect((await uma(chuva.id)).medida).toMatchObject({ r: 240, p: 31, c: 27, q: 2 });

      // ── enquanto se escreve ──
      guardar('conferir · a lei deixa', p.decidir.conferir('Terça tem Praça Duplo com batata.'));
      guardar('conferir · a lei segura', p.decidir.conferir('Peça hoje e concorra a uma moto!'));
      guardar('conferir · peça cuidado', p.decidir.conferir('Última chance: o combo é só hoje.'));

      // ── as recusas ──
      const versao = (await uma(terca)).versao;
      guardar('recusa · PIN errado', await recusa(() => mandar(terca, { pin: '111111' })));
      guardar('recusa · a campanha mudou', await recusa(() => mandar(terca, { versao: versao + 7 })));
      guardar('recusa · a lei não deixa', await recusa(() => p.decidir.texto(quem.presidente, null, terca, { versao, texto: 'Peça hoje e concorra a uma moto!' }, agora)));
      guardar('recusa · os ajustes mudaram', await recusa(() => p.ajustes.mudarOsAjustes(quem.presidente, { versao: 99, porSemana: 1 })));

      // ── as decisões ──
      guardar('feito · o gerente pediu esta', await p.decidir.pedirEsta(quem.gerente, banco.centro.id, terca, agora));
      guardar('tela · o gerente pediu a terça', await tela());
      guardar('tela · o gerente pediu a terça, gerente', await tela(quem.gerente));
      guardar('campanha · terca pedida', await uma(terca));
      guardar('campanha · terca pedida, gerente', await uma(terca, quem.gerente));
      guardar('feito · o texto', await p.decidir.texto(quem.presidente, null, terca, { versao, texto: 'Terça tem Praça Duplo por R$ 29,90, com batata.' }, agora));
      guardar('campanha · terca com outro texto', await uma(terca));
      guardar('feito · mandada', await mandar(terca));
      guardar('tela · a terça marcada', await tela());
      guardar('campanha · terca marcada', await uma(terca));
      guardar('feito · desistiu', await p.mandar.desistir(quem.presidente, null, tiradentes, 2, agora));
      guardar('tela · sem a marcada', await tela());
      guardar('feito · usou', await p.decidir.usar(quem.presidente, null, pressa.id, (await uma(pressa.id)).versao, agora));
      guardar('tela · o texto novo virou proposta', await tela());
      guardar('campanha · pressa virou proposta', await uma(pressa.id));
      guardar('feito · agora não', await p.decidir.agoraNao(quem.presidente, null, daNorte, { versao: (await uma(daNorte)).versao, motivo: 'nao_gostei' }, agora));
      guardar('tela · sem a batata', await tela());
      const nova = await p.decidir.pedirNova(quem.gerente, banco.centro.id, { pedido: randomUUID(), texto: 'Quinta tem costela no bafo.', lojaId: null }, agora);
      guardar('feito · o gerente pediu uma', nova);
      guardar('tela · a que o gerente pediu, gerente', await tela(quem.gerente));
      guardar('campanha · a que o gerente pediu', await uma(nova.id));
      guardar('campanha · a que o gerente pediu, gerente', await uma(nova.id, quem.gerente));
      const { versao: dosAjustes } = (await tela()).ajustes;
      guardar('feito · os ajustes', await p.ajustes.mudarOsAjustes(quem.presidente, { versao: dosAjustes, porSemana: 1 }));
      guardar('tela · os ajustes novos', await tela());
      guardar('feito · o teto', await p.ajustes.mudarOTeto(quem.presidente, { versao: dosAjustes + 1, centavos: 40000, pin: PIN }, agora));
      guardar('tela · o teto novo', await tela());

      // ── o teto que chegou ──
      await banco.q(`update campanha_teto_mes set usado_dm = teto_dm, marcado_dm = 0, chegou_em = $2 where tenant_id = $1`, [T, AGORA]);
      guardar('tela · o teto chegou', await tela());
      guardar('tela · o teto chegou, gerente', await tela(quem.gerente));
    });

    it('o preço que mudou: a que espera, a marcada, a que não saiu e a que parou no meio', async () => {
      await banco.comPin(quem.presidente, PIN);
      await s.modelo();
      await banco.comTeto(30000);
      const duplo = await s.produto('Praça Duplo');
      await s.aTercaFraca();
      await s.gente(24);
      p = pecas(banco, { pratos: [PRACA_DUPLO(duplo)] });
      expect((await p.montar.olhar(T, agora)).criadas).toBe(1);
      const id = await acha('A terça fraca');
      const custa = async (reais: number) => {
        await banco.q(`update produto set preco_promocional = $2 where id = $1`, [duplo, reais]);
        p.lucro.ler.mockResolvedValue({ pratos: [prato({ produtoId: duplo, preco: Math.round(reais * 100) })] });
      };
      const usar = async (para: number, quando = agora) => p.decidir.preco(quem.presidente, null, id, { versao: (await uma(id, quem.presidente, quando)).versao, para }, quando);
      const aHoraChegou = () => banco.q(`update campanha set inicia_em = least(now(), $2) - interval '1 minute', termina_em = null where tenant_id = $1`, [T, AGORA]);

      await custa(31.9);
      guardar('tela · o preço mudou', await tela());
      guardar('tela · o preço mudou, gerente', await tela(quem.gerente));
      guardar('campanha · o preço mudou', await uma(id));
      guardar('campanha · o preço mudou, gerente', await uma(id, quem.gerente));
      guardar('recusa · o preço mudou', await recusa(() => mandar(id)));
      await banco.q(`update produto set disponivel_cardapio = false where id = $1`, [duplo]);
      guardar('campanha · o prato saiu do cardápio', await uma(id));
      guardar('recusa · o prato saiu do cardápio', await recusa(() => mandar(id)));
      await banco.q(`update produto set disponivel_cardapio = true where id = $1`, [duplo]);
      guardar('feito · o preço novo', await usar(3190));
      guardar('tela · com o preço novo', await tela());
      guardar('campanha · com o preço novo', await uma(id));

      // Marcada, e o preço muda outra vez: na hora, ninguém recebe.
      await mandar(id);
      await custa(33.9);
      guardar('tela · marcada com o preço velho', await tela());
      guardar('tela · marcada com o preço velho, gerente', await tela(quem.gerente));
      guardar('campanha · marcada com o preço velho', await uma(id));
      guardar('campanha · marcada com o preço velho, gerente', await uma(id, quem.gerente));
      await aHoraChegou();
      await p.zap.volta(2);
      const depois = Date.parse(naLoja('2027-04-13', '17:34'));
      guardar('tela · não saiu', await tela(quem.presidente, depois));
      guardar('tela · não saiu, gerente', await tela(quem.gerente, depois));
      guardar('campanha · não saiu', await uma(id, quem.presidente, depois));
      guardar('campanha · não saiu, gerente', await uma(id, quem.gerente, depois));
      await custa(31.9);
      guardar('campanha · não saiu, e já vale', await uma(id, quem.presidente, depois));

      // De novo na espera, mandada, e o preço muda com a metade já entregue.
      await custa(33.9);
      await usar(3390, depois);
      guardar('tela · de novo na espera', await tela(quem.presidente, depois));
      guardar('campanha · de novo na espera', await uma(id, quem.presidente, depois));
      await mandar(id, {}, depois);
      await aHoraChegou();
      await p.zap.volta(9);
      await custa(34.5);
      await p.zap.volta(2);
      guardar('tela · parou no meio', await tela(quem.presidente, depois));
      guardar('campanha · parou no meio', await uma(id, quem.presidente, depois));
    });

    it('antes de escolher o teto, a primeira semana, a que não tem nada e a que falhou', async () => {
      const avulsa = await banco.campanha([banco.telefone(), banco.telefone()], { mensagem: 'Rodízio de quinta na Loja Centro.', template_nome: 'oferta_da_loja', criado_em: naLoja('2027-04-10', '12:00'), criado_por: quem.presidente.colaboradorId });
      guardar('tela · sem teto', await tela());
      guardar('tela · sem teto, gerente', await tela(quem.gerente));
      guardar('campanha · da aba Campanhas', await uma(avulsa.id));
      await banco.q(`delete from campanha where id = $1`, [avulsa.id]);

      await banco.comTeto(30000);
      guardar('tela · primeira vez', await tela());
      p.lucro.ler.mockRejectedValueOnce(new Error('fora do ar'));
      await s.aTercaFraca();
      expect((await p.montar.olhar(T, agora)).falhou).toBe(true);
      guardar('tela · não deu para montar', await tela());
      await banco.q(`delete from comanda where tenant_id = $1`, [T]);
      expect(await p.montar.olhar(T, agora + 120_000, true)).toEqual({ olhou: true, criadas: 0, falhou: false });
      guardar('tela · nada a propor', await tela());
      guardar('tela · nada a propor, gerente', await tela(quem.gerente));

      // O que falta para a mensagem sair.
      await s.gente(20);
      const { id } = await p.decidir.pedirNova(quem.presidente, null, { pedido: randomUUID(), texto: 'Quinta tem costela no bafo.', lojaId: null }, agora);
      guardar('tela · sem o modelo', await tela());
      guardar('campanha · sem o modelo', await uma(id));
      await s.modelo('pendente');
      guardar('feito · pediu o modelo', await p.ajustes.pedirOModelo(quem.presidente));
      guardar('tela · o modelo em análise', await tela());
      const semNumero = pecas(banco, { semNumero: true });
      guardar('tela · sem o número', await semNumero.propostas.tela(quem.presidente, null, agora));

      const aoLog = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      guardar('falha · de dentro', pelaPorta(new Error('caiu no meio')));
      aoLog.mockRestore();
    });

    it('os resultados: o desenho inteiro, a vista do gerente e o que ainda não dá para dizer', async () => {
      await banco.comOLiame();
      guardar('resultados · nada ainda', await resultados());
      await s.doLiame(banco.centro, [NO_INSTAGRAM, NO_GOOGLE]);
      await s.asQuatro();
      const produto = await s.produto('Praça Duplo');
      await banco.novo('campanha_proposta', {
        tenant_id: T, unidade_id: banco.centro.id, numero: 90, motivo: 'dia_fraco', situacao: 'esperando', nome: 'A terça fraca', mensagem: 'Terça tem Praça Duplo.', sai_em: naLoja('2027-04-13', '17:30'),
        publico: JSON.stringify({ produtoIds: [], nome: 'Pediram', dias: 90 }), produto_id: produto, criada_em: naLoja('2027-04-12', '06:00'),
        conta: JSON.stringify({ preco: 2990, cheio: 3480, ingredientes: 1410, embalagem: 190, impostoETaxa: 239, sobra: 1151 }),
      });
      const t = await resultados();
      expect([t.anuncio.deixa, t.juntas.daParaDecidir]).toEqual([{ produto: 'Praça Duplo', centavos: 1151 }, true]);
      guardar('resultados · presidente', t);
      guardar('resultados · gerente', await resultados(quem.gerente));

      await banco.q(`update marketing_resumo set gerado_em = $1`, [naLoja('2027-04-05', '06:00')]);
      guardar('resultados · o resumo velho', await resultados());
      await banco.q(`alter table marketing_resumo rename to marketing_resumo_fora`);
      try {
        guardar('resultados · não li o Liame', await resultados());
      } finally {
        await banco.q(`alter table marketing_resumo_fora rename to marketing_resumo`);
      }
    });
  });
}
