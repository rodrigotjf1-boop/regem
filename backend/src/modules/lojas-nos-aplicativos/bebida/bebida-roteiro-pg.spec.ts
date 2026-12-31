// O QUE O SERVIDOR RESPONDE EM "BEBIDA ALCOÓLICA", para o roteiro de tela (`frontend/roteiros/bebida-pela-internet.mjs`): o cardápio do desenho
// (`mockups/regem-lojas-nos-aplicativos.html`, "Bebida pela internet") antes e depois da data, e uma casa com nomes compridos. Cada chamada fica em
// `bebida-pela-internet-respostas.json`; em toda rodada esta spec confere que os campos guardados continuam os de agora (V47, ERR-1919). Para gravar
// de novo: GRAVAR_RESPOSTAS=1 com TEST_PG_URL. A recusa e a falha de dentro passam pelo filtro de verdade.
import { Logger } from '@nestjs/common';
import { respostasDoRoteiro } from '../../../common/respostas-do-roteiro.teste-spec';
import { inserir } from '../../compras-prontas/compras-prontas.semente.teste-spec';
import { pelaPorta, PIN, PIN_ERRADO, recusaPelaPorta, URL_PG } from '../aplicativos.semente.teste-spec';
import { abrirAsBebidas, HOJE, type AsBebidas } from './bebida.semente.teste-spec';

const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('bebida-roteiro-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(180_000);

const DEPOIS = '2027-03-18T09:00:00-03:00';

descrever('as respostas que o roteiro da bebida alcoólica usa (Postgres)', () => {
  let x: AsBebidas;
  const guardar = URL_PG ? respostasDoRoteiro('bebida-pela-internet-respostas.json') : () => undefined;
  beforeAll(async () => {
    x = await abrirAsBebidas('bebida_roteiro');
  }, 180_000);
  beforeEach(() => {
    x.agora(HOJE);
    x.b.falsos.presidenteRecebe = true;
  });
  afterAll(() => x?.fechar(), 60_000);

  it('antes da data: a lista do desenho, a marca de cada produto, a escolha com o PIN e a via', async () => {
    const { b, s } = x;
    const { casa, id, presidente } = await x.novaCasa(['Loja Centro', 'Loja Norte']);
    const gerente = await casa.pessoa('Gil', 'gerente', { unidade: casa.lojas[1] });
    const [centro, norte] = casa.lojas;
    const dia = (d: string) => new Date(`2027-01-${d}T20:00:00-03:00`);
    await casa.venda(centro, dia('05'), 'cardapio', [{ produto: id.long, quantidade: 6, preco: 12 }]);
    await casa.venda(norte, dia('06'), 'ifood', [{ produto: id.long, quantidade: 4, preco: 12 }, { produto: id.combo, quantidade: 1, preco: 38 }]);
    await casa.venda(centro, dia('07'), 'whatsapp', [{ produto: id.garrafa, quantidade: 1, preco: 80 }]);
    const grupo = await inserir(b.q, 'complemento_grupo', { tenant_id: casa.t, produto_id: id.combo, nome: 'Escolha a bebida', tipo: 'escolha' });
    for (const nome of ['Heineken 330 ml', 'Taça de vinho']) await inserir(b.q, 'complemento_opcao', { tenant_id: casa.t, grupo_id: grupo, nome });

    const inicio = await s.ler(presidente, null);
    expect(inicio).toMatchObject({ faltam: 65, escolha: null, versao: 0, lembro: true, opcoesSoltas: { total: 2 } });
    expect(inicio.bebidas.map((l) => l.situacao)).toEqual(['falta', 'net', 'net', 'net', 'loja', 'sem']);
    guardar('quadro · presidente', inicio);
    guardar('quadro · gerente', await s.ler(gerente, norte));
    guardar('pin · com o PIN', await s.paginaDoPin(presidente));
    guardar('pin · sem o PIN', await s.paginaDoPin(await casa.pessoa('Otávio', 'presidente')));

    // ── o que não muda nada ──
    const tirar = (o: object = {}) => s.escolher(presidente, null, { escolha: 'tirar', versao: 0, pin: PIN, ...o });
    guardar('recusa · o PIN errado', await recusaPelaPorta(tirar({ pin: PIN_ERRADO })));
    guardar('recusa · mudou no meio', await recusaPelaPorta(tirar({ versao: 3 })));
    guardar('recusa · a marca mudou', await recusaPelaPorta(s.marcar(presidente, null, id.long, { resposta: 'nao', visto: 'comida' })));
    const aoLog = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    guardar('falha · de dentro', pelaPorta(new Error('caiu no meio')));
    aoLog.mockRestore();

    // ── a marca, a escolha, a mudança de ideia e a via ──
    const marcada = await s.marcar(presidente, null, id.caip, { resposta: 'tem' });
    expect(marcada.bebidas.find((l) => l.id === id.caip)!.situacao).toBe('net');
    guardar('marcar · a caipirinha tem álcool', marcada);
    guardar('escolher · tirar', await tirar());
    guardar('escolher · só para retirar', await s.escolher(presidente, null, { escolha: 'retirada', versao: 1, pin: PIN }));
    guardar('escolher · continuar vendendo', await s.escolher(presidente, null, { escolha: 'seguir', versao: 2, pin: PIN }));
    guardar('via · desligada', await s.via(presidente, null, { ligado: false }));
    guardar('via · ligada', await s.via(presidente, null, { ligado: true }));

    // ── a última semana e o último dia: a lembrança já não se promete ──
    x.agora('2027-03-12T09:00:00-03:00');
    guardar('quadro · na última semana', await s.ler(presidente, null));
    x.agora('2027-03-17T20:00:00-03:00');
    const ultimo = await s.ler(presidente, null);
    expect([ultimo.faltam, ultimo.valendo]).toEqual([0, false]);
    guardar('quadro · no último dia', ultimo);
  });

  it('depois da data: quem não escolheu, só para retirar, e fora do cardápio digital', async () => {
    const { s } = x;
    const { casa, presidente } = await x.novaCasa();
    x.agora(DEPOIS);
    const sem = await s.ler(presidente, null);
    expect(sem).toMatchObject({ valendo: true, escolha: null, como: 'vende' });
    guardar('depois · ninguém escolheu', sem);
    const retirada = await s.escolher(presidente, null, { escolha: 'retirada', versao: 0, pin: PIN });
    expect(retirada).toMatchObject({ como: 'so_retirada', podeEscolher: ['tirar', 'retirada'] });
    guardar('depois · só para retirar', retirada);
    guardar('recusa · voltar pede a conferência', await recusaPelaPorta(s.escolher(presidente, null, { escolha: 'seguir', versao: 1, pin: PIN })));
    const fora = await s.escolher(presidente, null, { escolha: 'tirar', versao: 1, pin: PIN });
    expect(fora).toMatchObject({ como: 'fora', podeEscolher: ['tirar'] });
    guardar('depois · fora do cardápio digital', fora);
    guardar('depois · fora, para o gerente', await s.ler(await casa.pessoa('Gil', 'gerente', { unidade: casa.lojas[0] }), casa.lojas[0]));
  });

  it('nomes compridos e muita venda; e a loja sem nenhuma bebida', async () => {
    const { b, s } = x;
    const { casa, id, presidente } = await x.novaCasa(['Loja da Avenida das Palmeiras, esquina com a praça da estação']);
    const categoria = await inserir(b.q, 'categoria_produto', { tenant_id: casa.t, nome: 'Vinhos, espumantes e destilados importados da adega' });
    const compridas = [
      ['Cerveja artesanal de trigo com casca de laranja e semente de coentro, garrafa de 600 ml', 'sim'], ['Espumante brut rosé da serra gaúcha, safra especial de aniversário da casa', 'sim'], ['Caipiroska de frutas vermelhas com hortelã da horta', null],
      ['Gin-tônica', 'sim'], ['Licor de jabuticaba artesanal envelhecido em barril de carvalho por dezoito meses', 'nao'],
    ] as const;
    for (const [i, [nome, alcool]] of compridas.entries()) {
      const produto = await casa.produto({ nome, codigo: `C${i}`, ifood: 1_234_567.89, na99: 99.9, mais: { categoria_id: categoria, ...(alcool ? { alcool } : {}) } });
      await casa.venda(casa.lojas[0], new Date('2027-01-05T20:00:00-03:00'), 'cardapio', [{ produto, quantidade: 123_456, preco: 12 }]);
    }
    const grupo = await inserir(b.q, 'complemento_grupo', { tenant_id: casa.t, produto_id: id.combo, nome: 'Escolha a bebida', tipo: 'escolha' });
    for (let i = 1; i <= 14; i++) await inserir(b.q, 'complemento_opcao', { tenant_id: casa.t, grupo_id: grupo, nome: `Cerveja artesanal da casa servida bem gelada na caneca, opção ${i}` });
    const q = await s.ler(presidente, casa.lojas[0]);
    expect([q.bebidas.length, q.opcoesSoltas.total, Math.max(...q.bebidas.map((l) => l.vendeu))]).toEqual([11, 14, 123_456]);
    guardar('quadro · nomes compridos', q);

    const seca = await b.novaEmpresa();
    guardar('quadro · sem bebida', await s.ler(await seca.pessoa('Paulo', 'presidente', { pin: true }), null));
  });
});
