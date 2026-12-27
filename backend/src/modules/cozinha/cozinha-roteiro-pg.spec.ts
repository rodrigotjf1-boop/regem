// O QUE O SERVIDOR RESPONDE NAS TELAS DA COZINHA, para os roteiros de tela (`frontend/roteiros/cozinha.mjs` e `kds-medidas.mjs`): uma loja de
// exemplo com o mês do protótipo (`mockups/regem-seguranca-dos-alimentos.html`), e cada chamada guardada em `cozinha-respostas.json`. Em toda
// rodada esta spec confere que os campos guardados continuam os de agora (V47, ERR-1919), e o `npm run check:cozinha` compara o arquivo com as
// formas da tela. Para gravar de novo: GRAVAR_RESPOSTAS=1 com TEST_PG_URL.
import { randomUUID } from 'node:crypto';
import { respostasDoRoteiro } from '../../common/respostas-do-roteiro.teste-spec';
import { PedidoManutencaoService } from '../pedido-manutencao/pedido-manutencao.service';
import { CozinhaVisorService } from './cozinha-visor.service';
import { abrirACozinha, type CozinhaDeTeste, recusa } from './cozinha.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('cozinha-roteiro-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(180_000);

const HOJE = '2027-01-19';
const FRITURA = ['Batata frita', 'Batata com queijo'];

descrever('as respostas que os roteiros de tela da cozinha usam (Postgres)', () => {
  let c: CozinhaDeTeste;
  const guardar = URL_PG ? respostasDoRoteiro('cozinha-respostas.json') : () => undefined;

  beforeAll(async () => {
    delete process.env.EDGE_MODE; // como a nuvem
    c = await abrirACozinha(URL_PG!);
  });
  afterAll(() => c?.fechar());

  /** A equipe do protótipo na Loja Centro: com a gerente, dez pessoas. */
  const equipeDoCentro = async (e: Awaited<ReturnType<CozinhaDeTeste['empresa']>>, centro: string) => {
    for (const nome of ['Ana', 'Bia', 'Caíque', 'Diego', 'Igor', 'Luana', 'Sofia', 'Téo']) await e.pessoa(nome, 'execucao', centro);
    return { marina: await e.pessoa('Marina Lopes', 'gerente', centro), rafael: await e.pessoa('Rafael Souza', 'execucao', centro) };
  };
  type Portas = Awaited<ReturnType<typeof equipeDoCentro>>['marina'];
  const medir = async (p: Portas, equipamentoId: string, quando: string, valor: number, mais: any = {}) => {
    c.agora(quando);
    return p.anotar({ equipamentoId, valor: String(valor).replace('.', ','), ...mais });
  };

  it('o app: a aba "Cozinha", as gavetas, a planilha, os ajustes, Tarefas e cada anotação', async () => {
    const e = await c.empresa([{ nome: 'Loja Centro', uf: 'RJ' }, { nome: 'Loja Norte', uf: 'SP' }]);
    const [centro, norte] = e.lojas;
    const { marina, rafael } = await equipeDoCentro(e, centro);
    const [paulo, bruna] = [await e.pessoa('Paulo Reis', 'gerente', norte), await e.pessoa('Bruna Dias', 'execucao', norte)];
    const presidente = await e.pessoa('Helena Prado', 'presidente', null, centro);
    const semLoja = c.portasDe(presidente.u, null);
    // As lojas não abrem em 1º de janeiro.
    for (const loja of e.lojas)
      await c.q(`insert into horario_especial (tenant_id, unidade_id, nome, data, funcionamento, created_at) values ($1, $2, 'Ano-novo', '2027-01-01', 'fechada', '2026-12-20T12:00:00Z')`, [e.t, loja]);

    // ── antes de ligar ──
    c.agora('2026-12-28 08:00');
    guardar('aba · desligada', await marina.aba());
    guardar('aba · desligada, da equipe', await rafael.aba());
    guardar('turno · desligada', await rafael.turno());
    guardar('ajustes · nada ainda', await marina.ajustes());
    guardar('recusa · desligada', await recusa(rafael.oleo({ tipo: 'filtrou' })));

    // ── os equipamentos, os produtos da fritadeira e a rotina ligada ──
    const molhos = randomUUID();
    guardar('ajustes · o primeiro equipamento', await marina.incluir({ id: molhos, nome: 'Geladeira dos molhos', tipo: 'frio' }));
    const batata = await c.equipar(marina, 'Freezer da batata', 'gelo');
    const carnes = await c.equipar(marina, 'Geladeira das carnes', 'frio');
    const burger = await c.equipar(marina, 'Freezer dos hambúrgueres', 'gelo');
    const estufa = await c.equipar(marina, 'Estufa do balcão', 'quente', { servicoDe: '11:00', servicoAte: '17:00' });
    const produto = (nome: string) => c.id(`insert into produto (tenant_id, unidade_id, nome) values ($1, null, $2) returning id`, [e.t, nome]);
    const insumo = (nome: string, medida: string) => c.id(`insert into item_estoque (tenant_id, unidade_id, nome, unidade_medida) values ($1, null, $2, $3) returning id`, [e.t, nome, medida]);
    const [frita, comQueijo] = [await produto(FRITURA[0]), await produto(FRITURA[1])];
    for (const nome of ['Brownie de nozes', 'Hambúrguer ao ponto', 'Salada Caesar', 'Suco de laranja', 'X-bacon especial', 'X-salada']) await produto(nome);
    const oleo = await insumo('Óleo de soja', 'litro');
    await insumo('Óleo de algodão', 'litro');
    guardar('ajustes · ligada', await c.ligar(marina, { oleoProdutos: [frita, comQueijo], oleoInsumoId: oleo }));
    guardar('procurar · produtos', await marina.procurar({ que: 'produto' }));
    guardar('procurar · produtos com batata', await marina.procurar({ que: 'produto', busca: 'batata' }));
    guardar('procurar · insumos', await marina.procurar({ que: 'insumo' }));
    guardar('procurar · nada', await marina.procurar({ que: 'produto', busca: 'pastel' }));

    // ── a Loja Norte, em São Paulo: também a amostra do almoço ──
    c.agora('2027-01-14 08:00');
    const daNorte: [string, number, string[]][] = [];
    for (const [nome, tipo, valor, mais] of [
      ['Geladeira da cozinha', 'frio', 3.6, {}],
      ['Geladeira das sobremesas', 'frio', 3.2, {}],
      ['Freezer', 'gelo', -18.6, {}],
      ['Balcão quente do almoço', 'quente', 66, { servicoDe: '11:30', servicoAte: '15:30' }],
      ['Balcão frio do almoço', 'balcao_frio', 7.5, { servicoDe: '11:30', servicoAte: '15:30' }],
    ] as const)
      daNorte.push([await c.equipar(paulo, nome, tipo, mais), valor, 'servicoDe' in mais ? ['11:32', '13:33', '15:34'] : ['10:03', '17:02']]);
    await c.ligar(paulo, { amostra: true });
    const PRATOS = ['Arroz', 'Feijão', 'Frango grelhado', 'Carne de panela', 'Legumes cozidos', 'Purê de batata', 'Salada de folhas', 'Vinagrete'];
    const amostras: string[] = [];
    for (const dia of ['14', '15', '16', '17', '18']) {
      for (const [id, valor, horas] of daNorte)
        for (const hora of horas) if (!(dia === '16' && valor === 66 && hora === '15:34')) await medir(bruna, id, `2027-01-${dia} ${hora}`, valor);
      if (!['14', '15', '18'].includes(dia)) continue;
      c.agora(`2027-01-${dia} 14:00`);
      const id = randomUUID();
      await bruna.amostra({ id, pratos: PRATOS });
      amostras.push(id);
    }

    // ── o mês da Loja Centro: o que ficou em branco e o que saiu da faixa são os do protótipo ──
    const EM_BRANCO = ['03 17 batata', '03 17 burger', '09 10 carnes', '11 17 batata', '18 17 molhos'];
    const FORA: Record<string, number> = { '07 17 molhos': 6.3, '14 10 molhos': 7.1 };
    const DO_FRIO = [['molhos', molhos, 3.8], ['batata', batata, -18.7], ['carnes', carnes, 3.1], ['burger', burger, -19.5]] as const;
    const vender = async (quando: string, itens: [string, number][]) => {
      const comanda = await c.id(`insert into comanda (tenant_id, unidade_id, status, total, fechada_em) values ($1, $2, 'fechada', 50, $3) returning id`, [e.t, centro, `${quando.replace(' ', 'T')}:00-03:00`]);
      for (const [produtoId, quantidade] of itens)
        await c.q(`insert into comanda_item (tenant_id, comanda_id, produto_id, descricao, quantidade, preco_unitario) values ($1, $2, $3, 'Fritura', $4, 10)`, [e.t, comanda, produtoId, quantidade]);
    };
    for (let dia = 2; dia <= 18; dia++) {
      const d = String(dia).padStart(2, '0');
      if (dia === 5 || dia === 12) {
        c.agora(`2027-01-${d} 08:30`);
        await rafael.oleo({ tipo: 'trocou' });
        await vender(`2027-01-${d} 20:00`, dia === 5 ? [[frita, 200], [comQueijo, 60]] : [[frita, 300], [comQueijo, 112]]);
      }
      for (const [hora, minuto] of [['10', '04'], ['17', '02']])
        for (const [nome, id, valor] of DO_FRIO) {
          const vez = `${d} ${hora} ${nome}`;
          if (EM_BRANCO.includes(vez)) continue;
          const { id: medida } = await medir(rafael, id, `2027-01-${d} ${hora}:${minuto}`, FORA[vez] ?? valor);
          if (!(vez in FORA)) continue;
          await rafael.decidir({ medidaId: medida, destino: 'segue', nota: dia === 7 ? 'A porta ficou aberta na limpeza' : 'Estava cheia demais. Tiramos duas caixas' });
          await medir(rafael, id, `2027-01-${d} ${hora}:35`, dia === 7 ? 4.4 : 4.8);
        }
      for (const hora of ['11', '13', '15', '17']) await medir(rafael, estufa, `2027-01-${d} ${hora}:03`, 67.5);
    }

    // ── hoje, até as 10:40 ──
    c.agora(`${HOJE} 08:31`);
    const caldo = randomUUID();
    await rafael.esfriar({ id: caldo, nome: 'Caldo de feijão', saiuHora: '08:30' });
    c.agora(`${HOJE} 09:20`);
    const molho = randomUUID();
    guardar('esfriou · molho da casa', await rafael.esfriar({ id: molho, nome: 'Molho da casa' }));
    c.agora(`${HOJE} 09:30`);
    await rafael.anotar({ esfriamentoId: caldo, valor: '41' });
    c.agora(`${HOJE} 10:02`);
    const graph: any = { ligacaoParaFoto: async () => ({ id: 'ligação de teste' }), analisar: async (...a: any[]) => a[4]({ resultados: [{ transcricao: '3.1 °C' }] }) };
    const agentes: any = { parado: async () => false, emNome: async (_agente: string, _onde: unknown, f: () => unknown) => f() };
    const comLeitor = c.portasDe(rafael.u, centro, new CozinhaVisorService(c.db, c.midia, graph, agentes));
    const FOTO = { buffer: Buffer.from('uma foto de visor'), mimetype: 'image/jpeg', originalname: 'visor.jpg', size: 17 };
    const lida = await comLeitor.foto(FOTO);
    guardar('foto · lida', lida);
    guardar('foto · sem leitura', await rafael.foto(FOTO));
    const { id: daCarne } = await medir(rafael, carnes, `${HOJE} 10:02`, 3.1, { lido: lida.lido, fotoRef: lida.fotoRef });
    await medir(rafael, molhos, `${HOJE} 10:04`, 8.4);
    await medir(rafael, burger, `${HOJE} 10:05`, -19.5);
    c.agora(`${HOJE} 10:20`);
    await rafael.anotar({ esfriamentoId: molho, valor: '27' });
    const { id: foraDeNovo } = await medir(rafael, molhos, `${HOJE} 10:35`, 6.8);
    for (const [i, valor] of [3.6, 3.2, -18.6].entries()) await medir(bruna, daNorte[i][0], `${HOJE} 10:0${i + 1}`, valor);

    // ── o que as telas leem às 10:40: o presidente sem loja no seletor escolhe dentro da tela; com ela, a lista traz só a escolhida ──
    c.agora(`${HOJE} 10:40`);
    guardar('aba · Loja Centro', await semLoja.aba());
    guardar('aba · Loja Norte', await semLoja.aba({ lojaId: norte }));
    guardar('aba · a loja do seletor', await presidente.aba());
    expect((await recusa(presidente.aba({ lojaId: norte }))).code).toBe('LOJA_NAO_ENCONTRADA');
    guardar('aba · da gerente', await marina.aba());
    guardar('aba · da equipe', await rafael.aba());
    guardar('turno · da equipe', await rafael.turno());
    guardar('turno · escolha a loja', await semLoja.turno());
    for (const [nome, id] of [['molhos', molhos], ['batata', batata], ['carnes', carnes], ['burger', burger], ['estufa', estufa]] as const) guardar(`equipamento · ${nome}`, await marina.gaveta(id));
    guardar('planilha · janeiro', await marina.planilha());
    guardar('planilha · dezembro', await marina.planilha({ mes: '2026-12' }));
    guardar('planilha · Loja Norte', await semLoja.planilha({ lojaId: norte }));
    for (const loja of e.lojas)
      await c.q(`insert into equipamento (tenant_id, unidade_id, tipo, nome, token, host) values ($1, $2, 'impressora', 'Impressora do balcão', $3, '192.0.2.10')`, [e.t, loja, randomUUID()]);
    guardar('ajustes · Loja Centro', await semLoja.ajustes());
    guardar('ajustes · Loja Norte', await semLoja.ajustes({ lojaId: norte }));
    await c.q(`update equipamento set ativo = false where tenant_id = $1 and unidade_id = $2`, [e.t, norte]); // mais abaixo, a Loja Norte pede a etiqueta sem impressora

    // ── cada anotação ──
    c.agora(`${HOJE} 10:41`);
    guardar('decidida · separei', await rafael.decidir({ medidaId: foraDeNovo, destino: 'separei' }));
    guardar('equipamento · molhos, com a comida separada', await marina.gaveta(molhos));
    const { conserto } = await marina.gaveta(molhos);
    const manutencao = new PedidoManutencaoService(c.db, { emit: () => true } as any, { registrar: async () => undefined } as any);
    const pedido = await manutencao.criar(e.t, marina.u.colaboradorId, conserto!.pedido, centro);
    await c.q(`update pedido_manutencao set created_at = '2027-01-19T13:41:00Z' where id = $1`, [pedido.id]);
    guardar('equipamento · molhos, com o conserto pedido', await marina.gaveta(molhos));
    guardar('anotada · na faixa', await medir(rafael, batata, `${HOJE} 10:41`, -18.4));
    guardar('anotada · fora da faixa', await medir(rafael, molhos, `${HOJE} 10:42`, 8.4));
    guardar('anotada · o que esfria', await rafael.anotar({ esfriamentoId: molho, valor: '14' }));
    guardar('decidida · a comida que esfriava', await rafael.decidir({ esfriamentoId: caldo, destino: 'descartei' }));
    guardar('recusa · faltou o sinal', await recusa(rafael.anotar({ equipamentoId: batata, valor: '18,4' })));
    guardar('recusa · outra pessoa já corrigiu', await (async () => {
      guardar('corrigida', await rafael.corrigir(daCarne, { valor: '3,7', motivo: 'li o visor da geladeira do lado' }));
      return recusa(marina.corrigir(daCarne, { valor: '3,9', motivo: 'outro número' }));
    })());
    guardar('equipamento · carnes, corrigida', await marina.gaveta(carnes));
    guardar('oleo · filtrou', await rafael.oleo({ tipo: 'filtrou' }));
    guardar('oleo · trocou, sem baixa', await rafael.oleo({ tipo: 'trocou', quantidade: 5, unidade: 'kg' }));
    guardar('oleo · trocou', await rafael.oleo({ tipo: 'trocou', quantidade: 7.2, unidade: 'litro' }));
    guardar('tirada · da lista', await rafael.cancelarEsfriamento(molho));
    guardar('amostra · anotada', await bruna.amostra({ pratos: PRATOS.slice(0, 3) }));
    guardar('descartada · as amostras', await bruna.descartarAmostra(amostras[0]));
    guardar('recusa · sem impressora', await recusa(bruna.etiquetas(amostras[2])));
    await c.q(`insert into equipamento (tenant_id, unidade_id, tipo, nome, token, faz_etiqueta) values ($1, $2, 'impressora', 'Etiquetas', $3, true)`, [e.t, norte, randomUUID()]);
    guardar('etiquetas · mandadas', await bruna.etiquetas(amostras[2]));
    await medir(rafael, molhos, `${HOJE} 10:46`, 3.9);
    guardar('aba · tudo medido', await semLoja.aba());
    guardar('turno · tudo medido', await rafael.turno());

    // ── os ajustes: o que se salva, a tela que ficou para trás e o equipamento fora de uso ──
    const antes = (await marina.ajustes()).ajustes.versao;
    guardar('ajustes · salvos', await marina.mudarAjustes({ versao: antes, deNovoMinutos: 15 }));
    guardar('recusa · os ajustes mudaram', await recusa(marina.mudarAjustes({ versao: antes, expostoMinutos: 60 })));
    guardar('recusa · faixa mais frouxa', await recusa(marina.incluir({ nome: 'Geladeira do bar', tipo: 'frio', limite: 8 })));
    const { versao } = (await marina.ajustes()).equipamentos.find((x) => x.id === estufa)!;
    guardar('ajustes · a estufa fora de uso', await marina.mudarEquipamento(estufa, { versao, emUso: false }));
  });

  it('o KDS: os pedidos do rodapé, o quadro de cada um, quem mediu e o histórico', async () => {
    const e = await c.empresa([{ nome: 'Loja Centro', uf: 'RJ' }]);
    const [centro] = e.lojas;
    const { marina, rafael } = await equipeDoCentro(e, centro);
    c.agora('2027-01-18 08:00');
    const molhos = await c.equipar(marina, 'Geladeira dos molhos', 'frio');
    const batata = await c.equipar(marina, 'Freezer da batata', 'gelo');
    const carnes = await c.equipar(marina, 'Geladeira das carnes', 'frio');
    const estufa = await c.equipar(marina, 'Estufa do balcão', 'quente', { servicoDe: '11:00', servicoAte: '17:00' });
    await c.ligar(marina);

    // A escala de hoje: Rafael e Téo.
    const turno = await c.id(`insert into turno (tenant_id, unidade_id, nome, hora_inicio, hora_fim) values ($1, $2, 'Manhã', '08:00', '16:00') returning id`, [e.t, centro]);
    const setor = await c.id(`insert into setor (tenant_id, unidade_id, nome) values ($1, $2, 'Cozinha') returning id`, [e.t, centro]);
    const funcao = await c.id(`insert into funcao (tenant_id, nome, categoria) values ($1, 'Cozinheiro', 'execucao') returning id`, [e.t]);
    for (const [i, nome] of ['Rafael Souza', 'Téo'].entries()) {
      const etiqueta = await c.id(`insert into etiqueta (tenant_id, unidade_id, setor_id, funcao_id, sigla, contador) values ($1, $2, $3, $4, 'CZ', $5) returning id`, [e.t, centro, setor, funcao, i + 1]);
      await c.q(
        `insert into escala_alocacao (tenant_id, unidade_id, data, turno_id, etiqueta_id, colaborador_id) select $1, $2, $3, $4, $5, id from colaborador where tenant_id = $1 and nome = $6`,
        [e.t, centro, HOJE, turno, etiqueta, nome],
      );
    }

    // Hoje: a geladeira dos molhos saiu da faixa, o freezer da batata e a estufa esperam a medida, o molho está esfriando e o caldo passou.
    const [caldo, molho] = [randomUUID(), randomUUID()];
    c.agora(`${HOJE} 08:31`);
    await rafael.esfriar({ id: caldo, nome: 'Caldo de feijão', saiuHora: '08:30' });
    c.agora(`${HOJE} 09:20`);
    await rafael.esfriar({ id: molho, nome: 'Molho da casa' });
    await medir(rafael, carnes, `${HOJE} 10:02`, 3.1);
    await medir(rafael, molhos, `${HOJE} 10:04`, 8.4);
    c.agora(`${HOJE} 10:20`);
    await rafael.anotar({ esfriamentoId: molho, valor: '27' });

    const kds = c.comOKds();
    c.agora(`${HOJE} 11:06`);
    await kds.girar(e.t);
    const avisos = await kds.inteiro(e.t, centro);
    expect(avisos.map((a) => a.titulo).sort()).toEqual([
      'Fora da faixa: Geladeira dos molhos',
      'Medir de novo: Geladeira dos molhos',
      'Medir: Estufa do balcão',
      'Medir: Freezer da batata',
      'Medir: Molho da casa',
      'Passou do tempo de esfriar: Caldo de feijão',
    ]);
    guardar('avisos · do rodapé', avisos);
    const [daPessoa, doAparelho] = [kds.daPessoa(marina), kds.doAparelho(e.t, centro)];
    for (const [nome, alvo, id] of [['molhos', 'aparelho', molhos], ['batata', 'aparelho', batata], ['estufa', 'aparelho', estufa], ['molho da casa', 'esfriamento', molho], ['caldo de feijão', 'esfriamento', caldo]] as const) {
      guardar(`painel · ${nome}`, await daPessoa.painel(alvo, id));
      guardar(`painel do aparelho · ${nome}`, await doAparelho.painel(alvo, id));
    }
    guardar('lojas · do KDS', { agora: Date.now(), lojas: await doAparelho.lojas() });

    // O que se responde ali mesmo.
    const quemId = rafael.u.colaboradorId;
    const doFreezer = avisos.find((a) => a.titulo.includes('batata'))!.id;
    guardar('recusa · anote a medida', await recusa(kds.avisos.ciente(e.t, doFreezer, { id: quemId, nome: 'Rafael Souza' }, null, centro)));
    c.agora(`${HOJE} 11:07`);
    guardar('anotada · no KDS, na faixa', await doAparelho.anotar({ equipamentoId: batata, valor: '-18,4', quemId }));
    guardar('anotada · no KDS, fora da faixa', await doAparelho.anotar({ equipamentoId: molhos, valor: '8,9', quemId }));
    await kds.quieto();
    guardar('painel do aparelho · molhos, medida de novo', await doAparelho.painel('aparelho', molhos));
    guardar('decidida · no KDS', await doAparelho.decidir({ medidaId: (await doAparelho.painel('aparelho', molhos)).comida.medidaId, destino: 'separei', quemId }));
    guardar('decidida · no KDS, a que passou do tempo', await doAparelho.decidir({ esfriamentoId: caldo, destino: 'descartei', quemId }));
    await kds.quieto();
    // Quem desligou a rotina no meio: o pedido sai sem ninguém ter medido.
    await c.mudar(marina, { ligada: false });
    await kds.quieto();
    guardar('historico · do KDS', await kds.avisos.historico(e.t, centro, 24));
  });
});
