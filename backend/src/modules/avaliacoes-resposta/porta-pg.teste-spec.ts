import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../auth/auth-user';
import { semSorteio } from '../../common/sem-sorteio.teste-spec';
import { ModuloService } from '../modulo/modulo.service';
import { ApiDasAvaliacoes, ROTAS, type Como } from './api-das-avaliacoes.teste-spec';
import type { BancoDasAvaliacoes, QuemMexe } from './banco-das-avaliacoes.teste-spec';
import { comCardapio, comLimite, comWhatsapp, LIMITE, pessoa } from './problemas/cenario-dos-problemas.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// PELA PORTA DA API, com os guardas de verdade: quem entra em cada rota, a peça desligada, o servidor da loja, o campo que a tela não manda e a
// loja do seletor. O que cada serviço faz está nas outras provas desta pasta.

const P = '/avaliacoes';
const Q = '/quem-teve-problema';
const M = '/reclamacoes-do-mes';
const A = '/avaliacoes-ajustes';
const PIN = '482913';
const TEXTO = 'Sentimos muito pela demora. Esperamos você de novo em breve.';
const LE = [`GET ${P}`, `GET ${P}/:id`];
const DO_GOOGLE = ROTAS.filter((r) => r.includes(`${P}/google/`));
/** As de "Quem teve problema", que é de quem tem Atendimento. O limite e o texto da Meta são do presidente. */
const DO_ATENDIMENTO = ROTAS.filter((r) => r.split(' ')[1].startsWith(Q));
const DO_LIMITE = [`POST ${Q}/limite`, `POST ${Q}/modelo`];
const DOS_AJUSTES = [`GET ${A}`, `POST ${A}`];
const quemEntra = (rota: string): string[] =>
  [...DO_LIMITE, ...DO_GOOGLE, ...DOS_AJUSTES].includes(rota) ? ['presidente']
  : DO_ATENDIMENTO.includes(rota) ? ['presidente', 'gerente sem Delivery']
  : LE.includes(rota) ? ['presidente', 'gerente', 'supervisão']
  : ['presidente', 'gerente'];

/** Um pedido que nenhuma rota aceita: o campo que a tela não manda. Quem não entra é recusado antes dele. */
const comUmAMais = (rota: string): Como => ({ vai: [randomUUID()], ...(rota.startsWith('GET') ? { consulta: { sintoma: 'x' } } : { corpo: { sintoma: 'x' } }) });

export function provaDaPorta(banco: BancoDasAvaliacoes): void {
  const { T } = banco;

  describe('pela porta da API, com os guardas de verdade', () => {
    const api = new ApiDasAvaliacoes(banco);
    let quem: QuemMexe;
    /** Alguém da Loja Centro com um perfil de acesso só dele (a sessão relê as áreas do banco). A empresa tem um perfil por nível: vale até o próximo. */
    const com = async (nivel: 'gerente' | 'supervisao', areas: Record<string, boolean>): Promise<AuthUser> => {
      await banco.q(`update colaborador set perfil_acesso_id = null where tenant_id = $1`, [T]);
      await banco.q(`delete from perfil_acesso where tenant_id = $1`, [T]);
      const u = await banco.usuario(T, 'Alguém da Loja', nivel, banco.centro);
      const perfil = await banco.novo('perfil_acesso', { tenant_id: T, nome: 'Perfil do teste', nivel, permissoes: JSON.stringify(areas) });
      await banco.q(`update colaborador set perfil_acesso_id = $2 where id = $1`, [u.colaboradorId, perfil]);
      return { ...u, permissoes: areas as unknown as AuthUser['permissoes'] };
    };

    beforeAll(() => api.abrir());
    afterAll(() => api.fechar());
    beforeEach(async () => {
      api.limpar();
      quem = await banco.quemMexe();
    });

    /** O que esta frente gravou, ao todo. */
    const gravado = async (): Promise<number> =>
      Number((await banco.q(
        `select (select count(*) from avaliacao_externa) + (select count(*) from avaliacao_google) + (select count(*) from avaliacao_google_pedido) + (select count(*) from avaliacao_pin)
                + (select count(*) from avaliacao_problema) + (select count(*) from avaliacao_desculpa) + (select count(*) from avaliacao_ajuste) + (select count(*) from avaliacao_reclamacao)
                + (select count(*) from avaliacao_registro) + (select count(*) from avaliacao_motivo_decisao) + (select count(*) from audit_log where tenant_id = $1) as n`, [T]))[0].n);

    it('quem entra em cada rota: a lista é de quem tem Delivery; a resposta, do presidente e do gerente; o Google, o limite e os ajustes, do presidente; o registro do mês, dos dois; quem teve problema, do gerente com Atendimento', async () => {
      expect([ROTAS.length, DO_GOOGLE.length, DO_ATENDIMENTO.length, ROTAS.filter((r) => r.includes(M)).length]).toEqual([36, 5, 14, 6]);
      const pessoas: [string, () => Promise<AuthUser>][] = [
        ['presidente', async () => quem.presidente], ['gerente', () => com('gerente', { delivery: true, pedidos: false })], ['gerente sem Delivery', () => com('gerente', { delivery: false, pedidos: true })],
        ['supervisão', () => com('supervisao', { delivery: true })], ['supervisão sem Delivery', () => com('supervisao', { delivery: false, pedidos: true })],
      ];
      const antes = await gravado();
      const entrou = new Map<string, string[]>(ROTAS.map((rota) => [rota, []]));
      for (const rota of ROTAS) expect([rota, (await api.pedir(null, rota, comUmAMais(rota))).status]).toEqual([rota, 401]);
      for (const [nome, entrar] of pessoas) {
        const u = await entrar();
        for (const rota of ROTAS) {
          const { status, corpo } = await api.pedir(u, rota, comUmAMais(rota));
          // O guarda recusa sem código; quem passa por ele para no campo a mais, e a recusa diz o nome dele.
          expect([rota, nome, status, corpo.code]).toEqual([rota, nome, ...(status === 403 ? [403, undefined] : [400, 'CORPO_INVALIDO'])]);
          if (status !== 400) continue;
          expect(corpo.message).toContain('Campo que a tela não manda: "sintoma".');
          entrou.get(rota)!.push(nome);
        }
      }
      for (const [rota, nomes] of entrou) expect([rota, nomes]).toEqual([rota, quemEntra(rota)]);
      expect(await gravado()).toBe(antes);
      expect([api.pecas.ifood.pedidos, api.pecas.google.pedidos, api.pecas.ia.pedidos, api.zap.mandadas, api.zap.pedidosDeModelo]).toEqual([[], [], [], [], []]);
    });

    it('desligada, toda rota diz que não está disponível, com o pedido certo ou errado, e a tela continua a de sempre', async () => {
      const antes = await gravado();
      const modulos = new ModuloService(banco.db, banco.auditoria());
      expect(await modulos.meus(quem.presidente)).toMatchObject({ avaliacoes_com_resposta: true });
      delete process.env.AVALIACOES_COM_RESPOSTA;
      try {
        for (const rota of ROTAS)
          for (const como of [comUmAMais(rota), { vai: ['x'] }]) {
            const { status, corpo } = await api.pedir(quem.presidente, rota, como);
            expect([rota, status, corpo.code]).toEqual([rota, 409, 'AVALIACOES_INDISPONIVEL']);
          }
        expect(await modulos.meus(quem.presidente)).not.toHaveProperty('avaliacoes_com_resposta');
      } finally {
        process.env.AVALIACOES_COM_RESPOSTA = '1';
      }
      expect(await modulos.meus({ ...quem.gerente, permissoes: {} as any })).not.toHaveProperty('avaliacoes_com_resposta');
      expect(await modulos.meus({ ...quem.supervisora, permissoes: { delivery: true } as any })).toMatchObject({ avaliacoes_com_resposta: true });
      expect(await gravado()).toBe(antes);
    });

    it('no servidor da loja as rotas não existem', async () => {
      process.env.EDGE_MODE = 'true';
      const daLoja = await api.subir();
      try {
        for (const rota of ROTAS) {
          const { status, corpo } = await api.pedir(quem.presidente, rota, comUmAMais(rota), daLoja);
          expect([rota, status, corpo.message]).toEqual([rota, 404, 'Not Found']);
        }
      } finally {
        delete process.env.EDGE_MODE;
        await daLoja.close();
      }
    });

    it('o que cada campo aceita: o errado volta com o nome dele, sem gastar o PIN', async () => {
      const id = await banco.deFora('ifood', banco.centro, 2, 'Demorou.', ['2027-01-13', '20:00']);
      const certo = { pedido: randomUUID(), versao: 1, texto: TEXTO, pin: PIN };
      const desculpa = { pedido: randomUUID(), versao: 0, texto: 'Desculpe a demora de ontem.', brinde: '', marca: '', paga: false };
      const anotada = { tentativa: randomUUID(), lojaId: banco.centro.id, lugar: 'balcao', dia: '2027-01-12', hora: '12:40', oQue: 'Esperou na fila sem ser atendido', feito: '', resolvida: '' };
      const { tentativa: _t, lojaId: _l, ...mudada } = anotada;
      const errados: [string, Como, string][] = [
        [`GET ${P}`, { consulta: { sit: 'todas' } }, 'sit'], [`GET ${P}`, { consulta: { limite: '0' } }, 'limite'], [`GET ${P}`, { consulta: { limite: '501' } }, 'limite'],
        [`GET ${P}`, { consulta: { busca: 'x'.repeat(61) } }, 'busca'], [`GET ${P}`, { consulta: { nota: '5' } }, 'nota'],
        ...(['pedido', 'versao', 'texto', 'pin'] as const).map((c): [string, Como, string] => [`POST ${P}/:id/publicar`, { vai: [id], corpo: { ...certo, [c]: undefined } }, c]),
        [`POST ${P}/:id/publicar`, { vai: [id], corpo: { ...certo, versao: '1' } }, 'versao'], [`POST ${P}/:id/publicar`, { vai: [id], corpo: { ...certo, texto: 'x'.repeat(5001) } }, 'texto'],
        [`POST ${P}/:id/nao-responder`, { vai: [id], corpo: { versao: 1, motivo: 'preguica' } }, 'motivo'], [`POST ${P}/ler`, { corpo: { lugar: 'regem' } }, 'lugar'],
        ...([['lojaId', undefined], ['lojaId', 'centro'], ['motivo', 'outro'], ['decisao', 'talvez']] as const)
          .map(([c, v]): [string, Como, string] => [`POST ${P}/motivos/decidir`, { corpo: { lojaId: banco.centro.id, motivo: 'atraso', decisao: 'agora_nao', [c]: v } }, c]),
        [`POST ${P}/google/escolher`, { corpo: { lojaId: banco.centro.id, perfil: 'https://exemplo.com' } }, 'perfil'], [`POST ${P}/google/ligar`, { corpo: { lojaId: 'centro' } }, 'lojaId'],
        [`POST ${P}/google/concluir`, { corpo: { code: 'x'.repeat(401) } }, 'volta do Google'],
        [`POST ${A}`, { corpo: { avisarAte: 4 } }, 'avisarAte'], [`POST ${A}`, { corpo: { tom: 'bravo' } }, 'tom'], [`POST ${A}`, { corpo: { lerGoogle: 'true' } }, 'lerGoogle'],
        [`POST ${A}`, { corpo: { quemManda: 'supervisao' } }, 'quemManda'], [`POST ${A}`, { corpo: { caso: 5000 } }, 'caso'], [`POST ${A}`, { corpo: { resumoSemanal: null } }, 'resumoSemanal'],
        [`GET ${Q}`, { consulta: { sit: 'todas' } }, 'sit'], [`GET ${Q}`, { consulta: { motivo: 'saude' } }, 'motivo'], [`GET ${Q}`, { consulta: { limite: '501' } }, 'limite'],
        ...(['pedido', 'versao', 'texto', 'brinde', 'marca', 'paga'] as const).map((c): [string, Como, string] => [`POST ${Q}/:id/mandar`, { vai: [id], corpo: { ...desculpa, [c]: undefined } }, c]),
        [`POST ${Q}/:id/mandar`, { vai: [id], corpo: { ...desculpa, brinde: 'cupom:pudim' } }, 'brinde'], [`POST ${Q}/:id/mandar`, { vai: [id], corpo: { ...desculpa, valor: 100 } }, 'valor'],
        [`POST ${Q}/:id/mandar`, { vai: [id], corpo: { ...desculpa, paga: 'true' } }, 'paga'], [`POST ${Q}/:id/conferir`, { vai: [id], corpo: { versao: 0, resposta: 'sim' } }, 'resposta'],
        [`POST ${Q}/:id/nao-mandar`, { vai: [id], corpo: { versao: 0, motivo: 'preguica' } }, 'motivo'], [`POST ${Q}/:id/chegou`, { vai: [id], corpo: { versao: 0, chegou: 'não' } }, 'chegou'],
        [`POST ${Q}/:id/esperar`, { vai: [id], corpo: { versao: -1 } }, 'versao'],
        [`GET ${M}`, { consulta: { mes: '2027-01' } }, 'mes'], [`GET ${M}`, { consulta: { sit: 'todas' } }, 'sit'], [`GET ${M}`, { consulta: { lugar: 'jornal' } }, 'lugar'], [`GET ${M}`, { consulta: { limite: '501' } }, 'limite'],
        [`GET ${M}/lista.pdf`, { consulta: { mes: 'todos' } }, 'mes'], [`GET ${M}/lista.pdf`, { consulta: { sit: 'aberta' } }, 'sit'],
        ...(Object.keys(anotada) as (keyof typeof anotada)[]).map((c): [string, Como, string] => [`POST ${M}/anotadas`, { corpo: { ...anotada, [c]: undefined } }, c]),
        [`POST ${M}/anotadas`, { corpo: { ...anotada, lugar: 'ifood' } }, 'lugar'], [`POST ${M}/anotadas`, { corpo: { ...anotada, dia: '12/01/2027' } }, 'dia'], [`POST ${M}/anotadas`, { corpo: { ...anotada, hora: '24:00' } }, 'hora'],
        [`POST ${M}/anotadas`, { corpo: { ...anotada, oQue: 'x'.repeat(1001) } }, 'oQue'], [`POST ${M}/anotadas`, { corpo: { ...anotada, resolvida: 'hoje' } }, 'resolvida'],
        [`POST ${M}/anotadas/:id/mudar`, { vai: [id], corpo: mudada }, 'versao'], [`POST ${M}/anotadas/:id/mudar`, { vai: [id], corpo: { ...mudada, versao: 1, lojaId: banco.norte.id } }, 'lojaId'],
        [`POST ${M}/anotadas/:id/tirar`, { vai: [id], corpo: { versao: 0 } }, 'versao'],
        ...(['caso', 'diasPorCliente', 'dia', 'mes'] as const).map((c): [string, Como, string] => [`POST ${Q}/limite`, { corpo: { ...LIMITE, versao: 0, pin: PIN, [c]: 99_999_999 } }, c]),
      ];
      for (const [rota, como, nome] of errados) {
        const { status, corpo } = await api.pedir(quem.presidente, rota, como);
        expect([rota, nome, status, corpo.code]).toEqual([rota, nome, 400, 'CORPO_INVALIDO']);
        expect(corpo.message).toContain(nome);
      }
      for (const rota of [`GET ${P}/:id`, `POST ${P}/:id/escrever`, `GET ${Q}/:id`, `GET ${Q}/:id/brindes`, `GET ${M}/anotadas/:id`]) expect((await api.pedir(quem.presidente, rota, { vai: ['nada-disso'] })).status).toBe(400);
      expect((await banco.q(`select 1 from avaliacao_pin where tenant_id = $1`, [T])).length).toBe(0);
    });

    it('do começo ao fim pela porta: lista, conferência, PIN errado, publicada; e o gerente não sai da loja dele pelo seletor', async () => {
      await banco.ifoodLigado();
      const gerente = await com('gerente', { delivery: true });
      await banco.comPin(gerente, PIN);
      const id = await banco.deFora('ifood', banco.centro, 2, 'Demorou.', ['2027-01-13', '20:00']);
      const doNorte = await banco.deFora('ifood', banco.norte, 2, 'Veio frio.', ['2027-01-13', '21:00']);
      const lista = await api.pedir(gerente, `GET ${P}`, { loja: banco.norte.id, consulta: { sit: 'responder', limite: '10' } });
      expect([lista.status, lista.cache, lista.corpo.itens.map((x: any) => x.id)]).toEqual([200, 'no-store', [id]]);
      expect((await api.pedir(gerente, `GET ${P}/:id`, { vai: [doNorte], loja: banco.norte.id })).corpo.code).toBe('AVALIACAO_NAO_ENCONTRADA');
      expect((await api.pedir(gerente, `GET ${P}/aprovacao`)).corpo).toEqual({ tipo: 'aprovacao', frase: 'Lua cheia no quintal' });
      expect((await api.pedir(gerente, `POST ${P}/:id/conferir`, { vai: [id], corpo: { texto: 'Ganhe um brinde!' } })).corpo).toMatchObject({ ok: false, motivo: 'oferta' });
      const corpo = { pedido: randomUUID(), versao: 1, texto: `  ${TEXTO}  `, pin: '111111' };
      const errado = await api.pedir(gerente, `POST ${P}/:id/publicar`, { vai: [id], corpo });
      expect([errado.status, errado.corpo.code, errado.corpo.details.restam]).toEqual([403, 'PIN_ERRADO', 4]);
      const foi = await api.pedir(gerente, `POST ${P}/:id/publicar`, { vai: [id.toUpperCase()], corpo: { ...corpo, pin: PIN } });
      expect([foi.status, foi.corpo.sit, foi.corpo.resposta.texto]).toEqual([200, 'respondida', TEXTO]);
      const deixou = await api.pedir(quem.presidente, `POST ${P}/:id/nao-responder`, { vai: [doNorte], corpo: { versao: 1, motivo: 'deixar' } });
      expect([deixou.status, deixou.corpo.sit]).toEqual([200, 'nao']);
    });

    it('quem teve problema, do começo ao fim pela porta; o gerente não sai da loja dele pelo seletor nem recebe valor', async () => {
      await comWhatsapp(banco);
      await comLimite(banco);
      await comCardapio(banco);
      const gerente = await com('gerente', { pedidos: true });
      await banco.comPin(gerente, PIN);
      const [x, doNorte] = [await pessoa(banco, banco.centro, { nome: 'Helena' }), await pessoa(banco, banco.norte)];
      const lista = await api.pedir(gerente, `GET ${Q}`, { loja: banco.norte.id, consulta: { sit: 'mandar', limite: '10' } });
      expect([lista.status, lista.cache, lista.corpo.itens.map((y: any) => y.id)]).toEqual([200, 'no-store', [x.pedidoId]]);
      expect((await api.pedir(gerente, `GET ${Q}/:id`, { vai: [doNorte.pedidoId], loja: banco.norte.id })).corpo.code).toBe('PROBLEMA_NAO_ENCONTRADO');
      const g = await api.pedir(gerente, `GET ${Q}/:id`, { vai: [x.pedidoId] });
      const trocas = await api.pedir(gerente, `GET ${Q}/:id/brindes`, { vai: [x.pedidoId] });
      expect([g.status, g.corpo.junto.brinde.nome, trocas.corpo.itens.length]).toEqual([200, 'Pudim da casa', 3]);
      expect((await api.pedir(gerente, `GET ${Q}/aprovacao`)).corpo).toEqual({ tipo: 'aprovacao', frase: 'Lua cheia no quintal' });
      const { chave, marca } = g.corpo.junto.brinde;
      const corpo = { pedido: randomUUID(), versao: 0, texto: g.corpo.mensagem.texto, brinde: chave, marca, paga: false, pin: '111111' };
      const errado = await api.pedir(gerente, `POST ${Q}/:id/mandar`, { vai: [x.pedidoId], corpo });
      expect([errado.status, errado.corpo.code, errado.corpo.details.restam]).toEqual([403, 'PIN_ERRADO', 4]);
      const foi = await api.pedir(gerente, `POST ${Q}/:id/mandar`, { vai: [x.pedidoId.toUpperCase()], corpo: { ...corpo, pin: PIN } });
      expect([foi.status, foi.corpo.sit, foi.corpo.desculpa.por, api.zap.mandadas.length]).toEqual([200, 'mandada', 'Alguém da Loja', 1]);
      expect(semSorteio([lista, g, trocas, foi].map((r) => r.corpo))).not.toMatch(/1400|"valor":\d|R\$|2198766/);
      const deixou = await api.pedir(quem.presidente, `POST ${Q}/:id/nao-mandar`, { vai: [doNorte.pedidoId], corpo: { versao: 0, motivo: 'falei' } });
      expect([deixou.status, deixou.corpo.sit]).toEqual([200, 'nao']);
    });

    it('o registro do mês pela porta: anotar, mudar, a lista, o PDF e tirar; o gerente não sai da loja dele pelo seletor', async () => {
      const gerente = await com('gerente', { delivery: true });
      const corpo = { tentativa: randomUUID().toUpperCase(), lojaId: banco.centro.id.toUpperCase(), lugar: 'balcao', dia: '2027-01-12', hora: '12:40', oQue: '  Esperou na fila   sem ser atendido ', feito: '', resolvida: '' };
      const nova = await api.pedir(gerente, `POST ${M}/anotadas`, { corpo });
      expect([nova.status, nova.corpo.oQue, nova.corpo.feito, nova.corpo.versao]).toEqual([200, 'Esperou na fila sem ser atendido', null, 1]);
      expect((await api.pedir(gerente, `POST ${M}/anotadas`, { corpo: { ...corpo, tentativa: randomUUID(), lojaId: banco.norte.id }, loja: banco.norte.id })).corpo.code).toBe('LOJA_NAO_ENCONTRADA');
      const doNorte = await api.pedir(quem.presidente, `POST ${M}/anotadas`, { corpo: { ...corpo, tentativa: randomUUID(), lojaId: banco.norte.id } });
      expect((await api.pedir(gerente, `GET ${M}/anotadas/:id`, { vai: [doNorte.corpo.id], loja: banco.norte.id })).corpo.code).toBe('RECLAMACAO_NAO_ENCONTRADA');
      const vai = [nova.corpo.id];
      const { tentativa: _t, lojaId: _l, ...campos } = corpo;
      const mudada = await api.pedir(gerente, `POST ${M}/anotadas/:id/mudar`, { vai, corpo: { ...campos, versao: 1, feito: 'O gerente pediu desculpa na hora', resolvida: '2027-01-12' } });
      expect([mudada.status, mudada.corpo.versao, mudada.corpo.resolvida]).toEqual([200, 2, '2027-01-12']);
      const lista = await api.pedir(gerente, `GET ${M}`, { loja: banco.norte.id, consulta: { mes: 'este', sit: 'resolvida', lugar: 'balcao', busca: 'fila', limite: '10' } });
      expect([lista.status, lista.cache, lista.corpo.itens.map((x: any) => x.id), lista.corpo.lojas.map((l: any) => l.nome)]).toEqual([200, 'no-store', vai, ['Loja Centro']]);
      const pdf = await api.pedir(gerente, `GET ${M}/lista.pdf`, { consulta: { mes: 'este' } });
      expect([pdf.status, pdf.cache, pdf.corpo.slice(0, 5)]).toEqual([200, 'no-store', '%PDF-']);
      expect(decodeURIComponent(pdf.anexo!)).toMatch(/^attachment; .*Reclamações de janeiro de 2027 - Loja Centro\.pdf/);
      expect((await api.pedir(gerente, `POST ${M}/anotadas/:id/tirar`, { vai, corpo: { versao: 1 } })).corpo).toMatchObject({ code: 'RECLAMACAO_MUDOU', details: { reclamacao: { versao: 2 } } });
      expect((await api.pedir(gerente, `POST ${M}/anotadas/:id/tirar`, { vai, corpo: { versao: 2 } })).corpo).toEqual({ tirada: true });
      expect((await api.pedir(gerente, `GET ${M}`)).corpo.total).toBe(0);
    });

    it('o acesso do Google não sai em resposta nenhuma', async () => {
      await api.pecas.googleLigado(banco.centro);
      const id = await api.pecas.doGoogle(banco.centro, 2, 'Demorou.', ['2027-01-13', '20:00']);
      const ditas = [
        await api.pedir(quem.presidente, `GET ${P}`), await api.pedir(quem.presidente, `GET ${P}/:id`, { vai: [id] }),
        await api.pedir(quem.presidente, `GET ${P}/google/perfis`, { consulta: { lojaId: banco.centro.id } }), await api.pedir(quem.presidente, `POST ${P}/google/ligar`, { corpo: { lojaId: banco.norte.id } }),
        await api.pedir(quem.presidente, `POST ${P}/google/desligar`, { corpo: { lojaId: banco.centro.id } }),
      ];
      expect(ditas.map((d) => d.status)).toEqual([200, 200, 200, 200, 200]);
      expect(JSON.stringify(ditas)).not.toMatch(/renovacao-de-mentira|acesso-de-uma-hora|segredo-de-mentira|v1:|accounts\/11\/locations\/22|acesso_cifrado/);
      delete process.env.GOOGLE_AVALIACOES;
    });
  });
}
