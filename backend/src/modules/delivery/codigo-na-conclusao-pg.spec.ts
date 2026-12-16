import { randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { RECUSA_SEM_CODIGO, RECUSA_SEM_CODIGO_NO_BALCAO, SENHA_SEM_CODIGO_INVALIDA, type QuemConclui } from './codigo-na-conclusao';
import { DeliveryService } from './delivery.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O PAINEL DO DELIVERY E A ENTREGA SEM O CÓDIGO, contra o Postgres real (pedido do dono, 07/12/2026, o teste do pedido nº 22):
//  · o pedido que ainda espera o Pix (ou o sinal) aparecia "Em análise", com o som de pedido novo, antes do pagamento — e o
//    vencido sem pagar entrava nos "Cancelados" do painel. Agora o quadro (e o que o Mister lê dele) só tem o que chegou à loja, filtrado
//    antes do limite de 200 (V39), e o código do cliente não vem na resposta;
//  · o pedido em rota que pede o código era concluído pelo "Finalizar" (e pelo "Entregar" do balcão) sem código nenhum. Agora:
//    o presidente conclui direto; o gerente e o atendente confirmam pelo código do cliente ou pela senha de um gerente (ou do
//    presidente) — a da supervisão não libera —, e quem liberou fica na auditoria.
// Cada teste tem a sua empresa (o CI divide o banco). Sem banco (`TEST_PG_URL`), pula.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('codigo-na-conclusao-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

descrever('o painel do Delivery e a entrega sem o código (Postgres real)', () => {
  let pool: Pool;
  let svc: DeliveryService;
  const empresas: string[] = [];
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;

  beforeAll(() => {
    pool = new Pool({ connectionString: URL_PG, max: 4 });
    const db: any = drizzle(pool, { schema });
    // Os opcionais do construtor na ordem: cardapioWeb, ifood, food99, anotaai, gogemAviso, auditoria.
    svc = new (DeliveryService as any)(db, {}, {}, {}, {}, { emit: () => true }, { flashPedidos: () => undefined },
      undefined, undefined, undefined, undefined, undefined, new AuditoriaService(db));
  });
  afterAll(async () => {
    if (!pool) return;
    if (empresas.length) {
      for (const tabela of ['audit_log', 'pedido_envio', 'pedido_notificacao', 'pedido_externo', 'colaborador', 'perfil_acesso', 'unidade'])
        await q(`delete from ${tabela} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => undefined);
      await q(`delete from empresa where id = any($1::uuid[])`, [empresas]).catch(() => undefined);
    }
    await pool.end();
  });

  const empresa = async () => {
    const [{ id }] = await q(`insert into empresa (nome) values ('teste código na conclusão') returning id::text as id`);
    empresas.push(id);
    return id as string;
  };
  /** Uma pessoa com o nível pelo perfil de acesso (como no login; um perfil por nível na empresa) e, se houver, a senha. */
  const pessoa = async (t: string, nivel: string, nome: string, senha: string | null = null, o: { excluida?: boolean } = {}) => {
    const [{ id: perfil }] = await q(
      `insert into perfil_acesso (tenant_id, nome, nivel, permissoes) values ($1,$2,$2,'{}'::jsonb)
       on conflict (tenant_id, nivel) do update set nome = excluded.nome returning id`,
      [t, nivel],
    );
    const [{ id }] = await q(
      `insert into colaborador (tenant_id, nome, perfil_acesso_id, senha_hash, deleted_at) values ($1,$2,$3,$4,$5) returning id::text as id`,
      [t, nome, perfil, senha ? await bcrypt.hash(senha, 4) : null, o.excluida ? new Date() : null],
    );
    return id as string;
  };
  type Pedido = {
    canal: string;
    tipo: string;
    status: string;
    pago: boolean;
    codigo: string | null;
    raw: unknown;
    /** `status_pagamento` (não aceita nulo; o padrão do banco é `na_entrega` — o do iFood e da 99). */
    pagamento: string;
    sinal: string | null;
    aceito: boolean;
  };
  /** O pedido do cardápio em rota, pago no Pix, com o código de entrega (como o pedido nº 22), salvo o que o teste muda. */
  const pedido = async (t: string, o: Partial<Pedido> = {}) =>
    (
      await q(
        `insert into pedido_externo (tenant_id, canal, external_id, tipo, status, pago, codigo_entrega, raw, status_pagamento,
                                     sinal_status, confirmado_em, itens, total, cliente_nome)
         values ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,$11,'[]'::jsonb,30,'Cliente teste') returning id::text as id`,
        [
          t,
          o.canal ?? 'cardapio',
          randomUUID(),
          o.tipo ?? 'entrega',
          o.status ?? 'despachado',
          o.pago ?? true,
          o.codigo === undefined ? '7391' : o.codigo,
          o.raw === undefined ? null : JSON.stringify(o.raw),
          o.pagamento ?? 'aprovado',
          o.sinal ?? null,
          (o.aceito ?? true) ? new Date() : null,
        ],
      )
    )[0].id as string;
  const situacao = async (id: string) => (await q(`select status from pedido_externo where id = $1`, [id]))[0]?.status;
  /** A trilha "sem código" do pedido na auditoria. */
  const trilha = async (id: string) =>
    (
      await q(
        `select acao, actor_id::text as ator, actor_perfil as perfil, detalhe from audit_log
          where entidade_id = $1 and acao in ('entregue_sem_codigo', 'concluiu_sem_codigo') order by seq`,
        [id],
      )
    ).map((r: any) => ({
      acao: r.acao,
      ator: r.ator,
      perfil: r.perfil,
      liberouPor: r.detalhe?.liberouPor ?? null,
      autorizadoPor: r.detalhe?.autorizadoPor ?? null,
    }));
  const erroDe = (p: Promise<unknown>) => p.then(() => null, (e) => e);

  describe('o quadro do Delivery', () => {
    it('só o que chegou à loja: o que espera o Pix ou o sinal (e o vencido sem pagar) fica fora; o código do cliente não vem', async () => {
      const t = await empresa();
      const esperaOPix = await pedido(t, { status: 'novo', pago: false, pagamento: 'aguardando', aceito: false });
      const vencidoSemPagar = await pedido(t, { status: 'cancelado', pago: false, pagamento: 'aguardando', aceito: false });
      const esperaOSinal = await pedido(t, { status: 'novo', pago: false, pagamento: 'na_entrega', sinal: 'pendente', aceito: false });
      const pixPago = await pedido(t, { status: 'novo', pago: true, aceito: false });
      const naEntrega = await pedido(t, { status: 'novo', pago: false, pagamento: 'na_entrega', aceito: false });
      const novoPixDoAlterado = await pedido(t, { status: 'confirmado', pago: false, pagamento: 'aguardando', aceito: true });
      const emRota = await pedido(t, {});
      const semCodigo = await pedido(t, { codigo: null });
      const ifoodDaLoja = await pedido(t, { canal: 'ifood', codigo: null, pagamento: 'na_entrega', raw: { delivery: { deliveredBy: 'MERCHANT' } } });
      const ifoodDoIfood = await pedido(t, { canal: 'ifood', codigo: null, pagamento: 'na_entrega', raw: { delivery: { deliveredBy: 'IFOOD' } } });
      const daLoja99 = await pedido(t, { canal: '99food', codigo: null, pagamento: 'na_entrega', raw: { delivery_type: 2 } });
      const retiradaEsperaOPix = await pedido(t, { tipo: 'retirada', status: 'novo', pago: false, pagamento: 'aguardando', aceito: false });

      const quadro: any[] = await svc.listar(t, null, { excluirRetirada: true, paraOPainel: true });
      const ids = quadro.map((p) => p.id).sort();
      expect(ids).toEqual([pixPago, naEntrega, novoPixDoAlterado, emRota, semCodigo, ifoodDaLoja, ifoodDoIfood, daLoja99].sort());
      for (const fora of [esperaOPix, vencidoSemPagar, esperaOSinal]) expect(ids).not.toContain(fora);
      for (const p of quadro) {
        expect(p).not.toHaveProperty('codigoEntrega');
        expect(Object.values(p)).not.toContain('7391');
      }
      const pede = Object.fromEntries(quadro.map((p) => [p.id, p.pedeCodigoNaEntrega]));
      expect(pede[emRota]).toBe(true);
      expect(pede[semCodigo]).toBe(false);
      expect(pede[ifoodDaLoja]).toBe(true);
      expect(pede[ifoodDoIfood]).toBe(false);
      expect(pede[daLoja99]).toBe(true);

      // A Retirada (o hub do balcão) segue com o "aguardando o Pix" — a tela dela tem esse estado —, e a leitura sem o
      // `paraOPainel` não muda (o código segue para quem já o usava).
      const hub: any[] = await svc.listar(t, null, { soRetiradaOuAgendada: true });
      expect(hub.map((p) => p.id)).toContain(retiradaEsperaOPix);
      const semFiltro: any[] = await svc.listar(t, null);
      expect(semFiltro.map((p) => p.id)).toContain(esperaOPix);
      expect(semFiltro.find((p) => p.id === emRota)?.codigoEntrega).toBe('7391');
    });

    it('o que espera o Pix não ocupa a vaga dos 200 do quadro (filtrado antes do limite — V39)', async () => {
      const t = await empresa();
      const chegou = await pedido(t, { status: 'confirmado' });
      await q(`update pedido_externo set criado_em = now() - interval '1 hour' where id = $1`, [chegou]);
      await q(
        `insert into pedido_externo (tenant_id, canal, external_id, tipo, status, pago, status_pagamento, itens, total)
         select $1, 'cardapio', gen_random_uuid()::text, 'entrega', 'novo', false, 'aguardando', '[]'::jsonb, 30 from generate_series(1, 205)`,
        [t],
      );
      const quadro: any[] = await svc.listar(t, null, { excluirRetirada: true, paraOPainel: true });
      expect(quadro.map((p) => p.id)).toEqual([chegou]);
    });
  });

  describe('concluir o pedido em rota que pede o código', () => {
    it('o gerente, o atendente e quem não tem nível não concluem sem o código (403, nada gravado); o presidente conclui e fica na auditoria', async () => {
      const t = await empresa();
      const presidente = await pessoa(t, 'presidente', 'Paula presidente');
      const gerente = await pessoa(t, 'gerente', 'Gabi gerente');
      const atendente = await pessoa(t, 'execucao', 'Ana atendente');
      const doCardapio = await pedido(t, {});
      const da99 = await pedido(t, { canal: '99food', codigo: null, pagamento: 'na_entrega', raw: { delivery_type: 2 } });
      const recusados: QuemConclui[] = [
        { colaboradorId: gerente, nivel: 'gerente' },
        { colaboradorId: atendente, nivel: 'execucao' },
        { colaboradorId: null, nivel: null },
      ];
      for (const p of [doCardapio, da99])
        for (const quem of recusados) {
          const peloFinalizar = await erroDe(svc.finalizar(t, quem.colaboradorId ?? '', p, { quem }));
          expect(peloFinalizar).toBeInstanceOf(ForbiddenException);
          expect(peloFinalizar.getResponse()).toEqual(RECUSA_SEM_CODIGO);
          // O "Avançar" do cartão em rota também não pula o código.
          expect(await erroDe(svc.avancar(t, p, { quem }))).toBeInstanceOf(ForbiddenException);
          expect(await situacao(p)).toBe('despachado');
        }
      expect(await trilha(doCardapio)).toEqual([]);

      const quemPresidente = { colaboradorId: presidente, nivel: 'presidente' };
      expect(((await svc.finalizar(t, presidente, doCardapio, { quem: quemPresidente })) as any).status).toBe('concluido');
      expect(((await svc.avancar(t, da99, { quem: quemPresidente })) as any).status).toBe('concluido');
      for (const p of [doCardapio, da99])
        expect(await trilha(p)).toEqual([
          { acao: 'concluiu_sem_codigo', ator: presidente, perfil: 'presidente', liberouPor: 'presidente', autorizadoPor: null },
        ]);
    });

    it('o que não pede o código e o já entregue: o Finalizar do atendente conclui, sem linha "sem código"', async () => {
      const t = await empresa();
      const atendente = await pessoa(t, 'execucao', 'Ana atendente');
      const quem = { colaboradorId: atendente, nivel: 'execucao' };
      const casos = [
        await pedido(t, { codigo: null }),
        await pedido(t, { canal: 'ifood', codigo: null, pagamento: 'na_entrega', raw: { delivery: { deliveredBy: 'IFOOD' } } }),
        await pedido(t, { status: 'entregue' }),
      ];
      for (const p of casos) {
        expect(((await svc.finalizar(t, atendente, p, { quem })) as any).status).toBe('concluido');
        expect(await trilha(p)).toEqual([]);
      }
    });

    it('o código do cliente na entrega da loja: o errado recusa sem gravar; o certo marca entregue e o Finalizar conclui', async () => {
      const t = await empresa();
      const atendente = await pessoa(t, 'execucao', 'Ana atendente');
      const quem = { colaboradorId: atendente, nivel: 'execucao' };
      const p = await pedido(t, {});
      expect(await svc.confirmarEntregaComCodigo(t, atendente, p, '1234')).toEqual({
        ok: false,
        valid: false,
        msg: 'Código inválido — confira com o cliente.',
      });
      expect(await situacao(p)).toBe('despachado');
      expect(await svc.confirmarEntregaComCodigo(t, atendente, p, ' 73 91 ')).toEqual({ ok: true, valid: true });
      expect(await situacao(p)).toBe('entregue');
      // O segundo clique (ou a fila do app): feito, sem gravar de novo.
      expect(await svc.confirmarEntregaComCodigo(t, atendente, p, '7391')).toEqual({ ok: true, valid: true, jaFeito: true });
      expect(((await svc.finalizar(t, atendente, p, { quem })) as any).status).toBe('concluido');
      expect(await trilha(p)).toEqual([]);
      // A entrega da loja sem código: a rota do código manda finalizar direto.
      const semCodigo = await pedido(t, { codigo: null });
      expect(await erroDe(svc.confirmarEntregaComCodigo(t, atendente, semCodigo, '1234'))).toBeInstanceOf(BadRequestException);
      // Fora de rota: recusa antes de qualquer coisa.
      const emPreparo = await pedido(t, { status: 'confirmado' });
      expect(await erroDe(svc.confirmarEntregaComCodigo(t, atendente, emPreparo, '7391'))).toBeInstanceOf(BadRequestException);
      expect(await situacao(emPreparo)).toBe('confirmado');
    });

    it('sem o código: o presidente confirma direto; os outros só com a senha de um gerente ou do presidente — a da supervisão não libera', async () => {
      const t = await empresa();
      const presidente = await pessoa(t, 'presidente', 'Paula presidente', 'senha-da-presidente');
      const gerente = await pessoa(t, 'gerente', 'Gabi gerente', 'senha-da-gerente');
      await pessoa(t, 'supervisao', 'Sara supervisão', 'senha-da-supervisao');
      await pessoa(t, 'gerente', 'Gil gerente excluído', 'senha-do-excluido', { excluida: true });
      const atendente = await pessoa(t, 'execucao', 'Ana atendente', 'senha-da-atendente');
      const outra = await empresa();
      await pessoa(outra, 'gerente', 'Gerente de outra empresa', 'senha-de-outra-empresa');
      const comoAtendente = { colaboradorId: atendente, nivel: 'execucao' };

      // A senha que não libera — e nada é gravado.
      const p1 = await pedido(t, {});
      for (const vazia of ['', '   ', null, undefined])
        expect(await erroDe(svc.confirmarEntregaSemCodigo(t, comoAtendente, p1, vazia))).toBeInstanceOf(BadRequestException);
      for (const senha of ['senha-errada', 'senha-da-supervisao', 'senha-do-excluido', 'senha-da-atendente', 'senha-de-outra-empresa']) {
        const e = await erroDe(svc.confirmarEntregaSemCodigo(t, comoAtendente, p1, senha));
        expect(e).toBeInstanceOf(ForbiddenException);
        expect(e.message).toBe(SENHA_SEM_CODIGO_INVALIDA);
      }
      expect(await situacao(p1)).toBe('despachado');
      expect(await trilha(p1)).toEqual([]);
      // A 5ª errada trava a liberação por senha de QUEM PEDE por 15 minutos (AG0, A21 — mig 578): até a senha certa é recusada
      // (423 com o prazo, sem conferir) e nada é gravado. O prazo passa sozinho (aqui, adiantado).
      const travada = await erroDe(svc.confirmarEntregaSemCodigo(t, comoAtendente, p1, 'senha-da-gerente'));
      expect(travada.getStatus()).toBe(423);
      expect(travada.getResponse()).toMatchObject({ code: 'SENHA_TRAVADA', message: expect.stringMatching(/1[45] minutos\. Nada foi feito\./) });
      expect(await situacao(p1)).toBe('despachado');
      expect(await trilha(p1)).toEqual([]);
      await q(`update senha_tentativa set travada_ate = now() - interval '1 second' where porta = 'confirmacao' and chave = $1`, [atendente]);

      // O atendente com a senha da gerente: entregue (a conclusão segue no Finalizar) e a auditoria diz quem liberou.
      expect(await svc.confirmarEntregaSemCodigo(t, comoAtendente, p1, 'senha-da-gerente')).toEqual({ ok: true });
      expect(await situacao(p1)).toBe('entregue');
      const linha = { acao: 'entregue_sem_codigo', ator: atendente, perfil: 'execucao', liberouPor: 'senha', autorizadoPor: 'Gabi gerente' };
      expect(await trilha(p1)).toEqual([linha]);
      // O segundo clique: feito, sem outra linha. E o Finalizar do atendente agora conclui.
      expect(await svc.confirmarEntregaSemCodigo(t, comoAtendente, p1, 'senha-da-gerente')).toEqual({ ok: true, jaFeito: true });
      expect(((await svc.finalizar(t, atendente, p1, { quem: comoAtendente })) as any).status).toBe('concluido');
      expect(await trilha(p1)).toEqual([linha]);

      // A gerente com a própria senha; o atendente com a senha da presidente; a presidente sem senha nenhuma.
      const p2 = await pedido(t, {});
      expect(await svc.confirmarEntregaSemCodigo(t, { colaboradorId: gerente, nivel: 'gerente' }, p2, 'senha-da-gerente')).toEqual({ ok: true });
      expect((await trilha(p2))[0]).toMatchObject({ ator: gerente, perfil: 'gerente', liberouPor: 'senha', autorizadoPor: 'Gabi gerente' });
      const p3 = await pedido(t, {});
      expect(await svc.confirmarEntregaSemCodigo(t, comoAtendente, p3, 'senha-da-presidente')).toEqual({ ok: true });
      expect((await trilha(p3))[0]).toMatchObject({ autorizadoPor: 'Paula presidente' });
      const p4 = await pedido(t, {});
      expect(await svc.confirmarEntregaSemCodigo(t, { colaboradorId: presidente, nivel: 'presidente' }, p4, null)).toEqual({ ok: true });
      expect(await trilha(p4)).toEqual([
        { acao: 'entregue_sem_codigo', ator: presidente, perfil: 'presidente', liberouPor: 'presidente', autorizadoPor: null },
      ]);

      // O que não pede o código, o que não saiu e o de outra empresa: recusa, nada gravado.
      const semCodigo = await pedido(t, { codigo: null });
      expect(await erroDe(svc.confirmarEntregaSemCodigo(t, comoAtendente, semCodigo, 'senha-da-gerente'))).toBeInstanceOf(BadRequestException);
      const emPreparo = await pedido(t, { status: 'confirmado' });
      expect(await erroDe(svc.confirmarEntregaSemCodigo(t, comoAtendente, emPreparo, 'senha-da-gerente'))).toBeInstanceOf(BadRequestException);
      const deOutra = await pedido(outra, {});
      expect(await erroDe(svc.confirmarEntregaSemCodigo(t, { colaboradorId: presidente, nivel: 'presidente' }, deOutra, null))).toBeInstanceOf(
        NotFoundException,
      );
      for (const p of [semCodigo, emPreparo]) expect(await trilha(p)).toEqual([]);
      expect(await situacao(deOutra)).toBe('despachado');
    });

    it('o "Entregar" do balcão não conclui a entrega em rota que pede o código — só o presidente; a retirada segue', async () => {
      const t = await empresa();
      const presidente = await pessoa(t, 'presidente', 'Paula presidente');
      const gerente = await pessoa(t, 'gerente', 'Gabi gerente');
      const quemGerente = { colaboradorId: gerente, nivel: 'gerente' };
      const p = await pedido(t, {});
      const e = await erroDe(svc.entregarBalcao(t, gerente, p, null, { quem: quemGerente }));
      expect(e).toBeInstanceOf(ForbiddenException);
      expect(e.getResponse()).toEqual(RECUSA_SEM_CODIGO_NO_BALCAO);
      expect(await situacao(p)).toBe('despachado');
      const r: any = await svc.entregarBalcao(t, presidente, p, null, { quem: { colaboradorId: presidente, nivel: 'presidente' } });
      expect(r.status).toBe('concluido');
      expect(await trilha(p)).toEqual([
        { acao: 'concluiu_sem_codigo', ator: presidente, perfil: 'presidente', liberouPor: 'presidente', autorizadoPor: null },
      ]);
      const retirada = await pedido(t, { tipo: 'retirada', status: 'pronto' });
      expect(((await svc.entregarBalcao(t, gerente, retirada, null, { quem: quemGerente })) as any).status).toBe('concluido');
      expect(await trilha(retirada)).toEqual([]);
    });
  });

  describe('as corridas', () => {
    it('o cancelamento que chega no meio da confirmação vence: o pedido cancelado não vira "entregue" (409)', async () => {
      const t = await empresa();
      const p = await pedido(t, {});
      const lido = await (svc as any).carregar(t, p); // o pedido como a confirmação leu: em rota
      await q(`update pedido_externo set status = 'cancelado', cancelado_em = now() where id = $1`, [p]);
      const carregar = (svc as any).carregar.bind(svc);
      let primeira = true;
      (svc as any).carregar = async (...a: any[]) => {
        if (primeira) {
          primeira = false;
          return lido;
        }
        return carregar(...a);
      };
      try {
        expect(await erroDe(svc.marcarEntregue(t, '', p))).toBeInstanceOf(ConflictException);
      } finally {
        delete (svc as any).carregar;
      }
      expect(await situacao(p)).toBe('cancelado');
    });

    it('o app do entregador despacha com a etapa vista: o pedido que já saiu volta como está — não conclui sem o código', async () => {
      const t = await empresa();
      const p = await pedido(t, {});
      const r: any = await svc.avancar(t, p, { entregadorNome: 'Outro entregador', de: 'pronto' });
      expect(r.status).toBe('despachado');
      expect(await situacao(p)).toBe('despachado');
      // Sem a etapa vista (como era), o mesmo pedido em rota seria concluído — é o que o `de` impede.
      const pronto = await pedido(t, { status: 'pronto' });
      expect(((await svc.avancar(t, pronto, { entregadorNome: 'Entregador', de: 'pronto' })) as any).status).toBe('despachado');
    });
  });
});
