import { pontoDaLocalizacao, promocoesParaOCliente, taxaDoEndereco, vitrineDoCardapio } from './robo-consultas';
import { RoboConsultasController } from './robo-consultas.controller';
import { fluxoComFerramentas26, instrucoesDoRobo } from './robo-instrucoes';
import { recusaDaLocalizacao } from './robo-pedido.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// Itens 4 e 5 do plano das leituras do Mister para o atendente (o "pode" do dono, 27/11/2026): a taxa pelo endereço sem
// montar pedido e as promoções quando o cliente pergunta — e as instruções que só falam delas ao fluxo 2.6.
const MENU_DISTANCIA: any = { loja: { areaModo: 'raio', freteGratisAcima: 80 } };
const MENU_MAPA: any = { loja: { areaModo: 'mapa' } };
const MENU_BAIRRO: any = { loja: { areaModo: 'bairro' }, bairros: [{ id: 'b1', nome: 'Centro', taxa: 5 }] };

describe('a taxa pelo endereço (item 4)', () => {
  it('por distância: atende, a taxa, a distância e o frete grátis da loja; nunca as coordenadas', () => {
    const r: any = taxaDoEndereco(MENU_DISTANCIA, { taxaCheia: 7, alemDaUltimaFaixa: false, semLocalizacao: false, km: 3.24, area: null });
    expect(r).toEqual({ modo: 'distancia', encontrado: true, atende: true, taxa: 'R$ 7,00', distanciaKm: 3.2, freteGratisAcima: 'R$ 80,00' });
    expect(JSON.stringify(r)).not.toMatch(/lat|lng|ponto|poligono/);
  });

  it('por área no mapa: o tempo, o mínimo e o frete grátis da ÁREA', () => {
    const area = { tempoMin: 30, tempoMax: 45, pedidoMinimo: 25, freteGratisAcima: 100 };
    expect(taxaDoEndereco(MENU_MAPA, { taxaCheia: 6, alemDaUltimaFaixa: false, semLocalizacao: false, km: null, area })).toEqual({
      modo: 'mapa',
      encontrado: true,
      atende: true,
      taxa: 'R$ 6,00',
      tempo: '30 a 45 min',
      pedidoMinimo: 'R$ 25,00',
      freteGratisAcima: 'R$ 100,00',
    });
  });

  it('fora da área: "não cobre a região"; endereço não achado: pede a localização', () => {
    expect(taxaDoEndereco(MENU_DISTANCIA, { taxaCheia: 0, alemDaUltimaFaixa: true, semLocalizacao: false, km: 12 })).toEqual({
      modo: 'distancia',
      encontrado: true,
      atende: false,
      mensagem: 'Infelizmente nosso delivery não cobre a região.',
    });
    // sem o bairro dito, pede o bairro junto da localização (ERR-1873)
    expect(taxaDoEndereco(MENU_MAPA, { taxaCheia: 0, alemDaUltimaFaixa: false, semLocalizacao: true, km: null })).toMatchObject({ encontrado: false, precisa: ['bairro', 'localizacao'] });
  });

  // ERR-1873 (22/12): a rua que não aparece no mapa — o atendente pede a localização pelo botão (e o bairro, se não tem).
  it('rua fora do mapa: sem o bairro, pede o bairro e a localização; com o bairro, a localização pelo botão e nunca "não entregamos"', () => {
    const sem: any = taxaDoEndereco(MENU_MAPA, { taxaCheia: 0, alemDaUltimaFaixa: false, semLocalizacao: true, km: null });
    expect(sem).toMatchObject({ encontrado: false, precisa: ['bairro', 'localizacao'] });
    expect(sem.comoResponder).toContain('Pergunte o bairro');
    expect(sem.comoResponder).toContain('LOCAL: pedir');
    const com: any = taxaDoEndereco(MENU_MAPA, { taxaCheia: 0, alemDaUltimaFaixa: false, semLocalizacao: true, km: null }, 'Jardim Um');
    expect(com).toMatchObject({ encontrado: false, precisa: 'localizacao' });
    expect(com.comoResponder).toContain('LOCAL: pedir');
    expect(com.comoResponder).toContain('Nunca diga que não entregamos');
  });

  // O BAIRRO CORTADO PELAS ÁREAS (22/12/2026, o dono: "tem bairro que entrega porém está cortado ao meio, o que define isso são
  // os desenhos das áreas"): a resposta diz que a área pega só uma parte do bairro (ou que a taxa muda pela rua) e pede a rua
  // e o número ou a localização — nunca "entregamos no bairro todo", nunca "não entregamos".
  it('o bairro cortado: "só uma parte do bairro"; o bairro com taxas diferentes: "a taxa muda conforme a rua"', () => {
    const sem = { taxaCheia: 0, alemDaUltimaFaixa: false, semLocalizacao: true, km: null };
    const parte: any = taxaDoEndereco(MENU_MAPA, { ...sem, coberturaDoBairro: 'parte' }, 'Jardim Um', { soOBairro: true });
    expect(parte).toMatchObject({ encontrado: false, precisa: ['endereco', 'localizacao'], coberturaDoBairro: 'parte' });
    expect(parte.comoResponder).toContain('pega só uma parte do bairro "Jardim Um"');
    expect(parte.comoResponder).toContain('Nunca diga que entregamos no bairro todo, nem que não entregamos');
    expect(parte.comoResponder).toContain('LOCAL: pedir');
    const varias: any = taxaDoEndereco(MENU_MAPA, { ...sem, coberturaDoBairro: 'varias' }, 'Jardim Um', { soOBairro: true });
    expect(varias).toMatchObject({ coberturaDoBairro: 'varias' });
    expect(varias.comoResponder).toContain('a taxa muda conforme a rua');
    // A rua não achada no bairro cortado: a mesma frase, depois do "não achei essa rua".
    const rua: any = taxaDoEndereco(MENU_MAPA, { ...sem, coberturaDoBairro: 'parte' }, 'Jardim Um');
    expect(rua.comoResponder).toContain('Não achei essa rua no mapa, e a nossa área de entrega pega só uma parte do bairro "Jardim Um"');
    expect(rua.comoResponder).toContain('Nunca diga que não entregamos');
    // Fora ou sem saber: a frase de sempre (sem a marca).
    for (const c of ['fora', null, undefined] as const) {
      const r: any = taxaDoEndereco(MENU_MAPA, { ...sem, coberturaDoBairro: c }, 'Jardim Um', { soOBairro: true });
      expect(r.coberturaDoBairro).toBeUndefined();
      expect(r.comoResponder).toContain('Pelo bairro "Jardim Um" não dá para confirmar a área');
    }
  });

  it('a recusa do definir_entrega com a rua fora do mapa e o bairro cortado diz o mesmo', () => {
    const r: any = recusaDaLocalizacao('Jardim Um', 'parte');
    expect(r).toMatchObject({ ok: false, motivo: 'localizacao', precisa: 'localizacao', coberturaDoBairro: 'parte' });
    expect(r.mensagem).toContain('Não achei essa rua no mapa, e a nossa área de entrega pega só uma parte do bairro "Jardim Um"');
    expect(r.mensagem).toContain('nunca diga que não entregamos');
    const sempre: any = recusaDaLocalizacao('Jardim Um');
    expect(sempre.coberturaDoBairro).toBeUndefined();
    expect(sempre.mensagem).toContain('pelo bairro "Jardim Um" não dá para confirmar a área de entrega');
    expect(recusaDaLocalizacao(null, 'parte')).toMatchObject({ precisa: ['bairro', 'localizacao'] });
  });

  it('pela área do bairro: atende, com a taxa, e avisa que a referência é obrigatória no pedido', () => {
    const r: any = taxaDoEndereco(MENU_MAPA, { taxaCheia: 7.5, alemDaUltimaFaixa: false, semLocalizacao: false, km: null, area: null, peloBairro: { nome: 'Jardim Um' } }, 'Jardim Um');
    expect(r).toMatchObject({ encontrado: true, atende: true, taxa: 'R$ 7,50', pelaAreaDoBairro: 'Jardim Um' });
    expect(r.comoResponder).toContain('ponto de referência é obrigatório');
  });

  it('a localização do WhatsApp: "[localização] lat,lng"; lixo ou 0,0 não vale', () => {
    expect(pontoDaLocalizacao('[localização] -22.9068,-43.1729')).toEqual({ lat: -22.9068, lng: -43.1729 });
    expect(pontoDaLocalizacao('-22.9, -43.2')).toEqual({ lat: -22.9, lng: -43.2 });
    for (const v of ['', 'perto da praça', '0,0', '95,10', null]) expect(pontoDaLocalizacao(v)).toBeNull();
  });

  describe('a rota publico/bot/taxa', () => {
    const montar = (menu: any) => {
      const chamadas: any[] = [];
      const service: any = {
        tokenDaLojaDoRobo: async () => 'tok',
        menu: async () => menu,
        resolver: async () => ({ tenantId: 't', areaModo: menu.loja.areaModo }),
        taxaDeEntrega: async (_cfg: any, dto: any, total: number) => {
          chamadas.push({ dto, total });
          return { taxaCheia: 7, alemDaUltimaFaixa: false, semLocalizacao: false, km: 2, area: null };
        },
        // o bairro "Jardim Um" fica numa área; o "Jardim Cortado", só em parte (22/12/2026); os outros, o mapa e a lista
        // não conhecem
        areaPeloBairro: async (_cfg: any, bairro: string) => {
          chamadas.push({ bairro });
          if (bairro === 'Jardim Cortado') return { area: null, peloBairro: null, taxa: 0, cobertura: 'parte', noBairro: null };
          return bairro === 'Jardim Um'
            ? { area: { taxa: 6, tempoMin: 30, tempoMax: 40 }, peloBairro: { nome: bairro, origem: 'area' }, taxa: 6, cobertura: 'inteiro', noBairro: null }
            : { area: null, peloBairro: null, taxa: 0, cobertura: null, noBairro: null };
        },
      };
      return { ctl: new RoboConsultasController(service), chamadas };
    };

    it('área no mapa e só o bairro: a área do bairro responde; sem ela, pede a rua ou a localização — nunca "não entregamos" (ERR-1873)', async () => {
      const { ctl, chamadas } = montar(MENU_MAPA);
      const dentro: any = await ctl.taxa('Jardim Um', 'inst', undefined, undefined, 'senha');
      expect(dentro).toMatchObject({ modo: 'mapa', encontrado: true, atende: true, taxa: 'R$ 6,00', tempo: '30 a 40 min', pelaAreaDoBairro: 'Jardim Um' });
      expect(dentro.comoResponder).toContain('peça a rua, o número e um ponto de referência');
      const fora: any = await ctl.taxa('Bairro Longe', 'inst', undefined, undefined, 'senha');
      expect(fora).toMatchObject({ modo: 'mapa', encontrado: false, precisa: ['endereco', 'localizacao'] });
      expect(fora.comoResponder).toContain('Nunca diga que não entregamos');
      expect(fora.comoResponder).toContain('LOCAL: pedir');
      expect(chamadas).toEqual([{ bairro: 'Jardim Um' }, { bairro: 'Bairro Longe' }]);
      // O bairro cortado pelas áreas (22/12/2026): "só uma parte do bairro" chega ao atendente.
      const cortado: any = await ctl.taxa('Jardim Cortado', 'inst', undefined, undefined, 'senha');
      expect(cortado).toMatchObject({ modo: 'mapa', encontrado: false, precisa: ['endereco', 'localizacao'], coberturaDoBairro: 'parte' });
      expect(cortado.comoResponder).toContain('pega só uma parte do bairro "Jardim Cortado"');
      // sem o bairro: a lista das taxas das áreas, como antes, sem consultar nada
      const nada = montar(MENU_MAPA);
      expect(await nada.ctl.taxa(undefined, 'inst', undefined, undefined, 'senha')).toMatchObject({ modo: 'mapa', encontrado: false });
      expect(nada.chamadas).toEqual([]);
    });

    it('por distância com rua e número: a MESMA conta do cardápio, sem montar pedido (total 0)', async () => {
      const { ctl, chamadas } = montar(MENU_DISTANCIA);
      const r: any = await ctl.taxa(undefined, 'inst', undefined, undefined, 'senha', 'Rua das Flores', '120');
      expect(r).toMatchObject({ atende: true, taxa: 'R$ 7,00' });
      expect(chamadas).toEqual([{ dto: { rua: 'Rua das Flores', numero: '120' }, total: 0 }]);
    });

    it('o bairro dito vai junto da rua para a conta (ERR-1873)', async () => {
      const { ctl, chamadas } = montar(MENU_MAPA);
      await ctl.taxa('Jardim Um', 'inst', undefined, undefined, 'senha', 'Rua das Flores', '120');
      expect(chamadas).toEqual([{ dto: { rua: 'Rua das Flores', numero: '120', bairro: 'Jardim Um' }, total: 0 }]);
    });

    it('com a localização: vai o ponto (o endereço digitado fica de fora)', async () => {
      const { ctl, chamadas } = montar(MENU_MAPA);
      await ctl.taxa(undefined, 'inst', undefined, undefined, 'senha', 'Rua X', '1', '[localização] -22.9,-43.2');
      expect(chamadas).toEqual([{ dto: { lat: -22.9, lng: -43.2 }, total: 0 }]);
    });

    it('sem número (ou loja por bairro): como antes — as faixas ou a taxa do bairro', async () => {
      const dist = montar(MENU_DISTANCIA);
      const r: any = await dist.ctl.taxa(undefined, 'inst', undefined, undefined, 'senha', 'Rua das Flores');
      expect(r).toMatchObject({ modo: 'distancia', encontrado: false });
      expect(dist.chamadas).toEqual([]);
      const bairro = montar(MENU_BAIRRO);
      expect(await bairro.ctl.taxa('centro', 'inst', undefined, undefined, 'senha', 'Rua A', '10')).toMatchObject({ encontrado: true, bairro: 'Centro', taxa: 'R$ 5,00' });
      expect(bairro.chamadas).toEqual([]);
    });
  });
});

describe('as promoções quando o cliente pergunta (item 5)', () => {
  it('o desconto como o cliente entende, o mínimo e os planos da fidelidade', () => {
    const r = promocoesParaOCliente(
      [
        { codigo: 'BEMVINDO', tipo: 'percentual', valor: 10, tetoDesconto: 15, minimo: 40 },
        { codigo: 'FRETE', tipo: 'fretegratis', valor: 0, minimo: null },
        { codigo: 'CINCO', tipo: 'valor', valor: 5, minimo: null },
      ],
      { ativa: true, planos: [{ nome: 'Cartão fidelidade', pontosMeta: 10, recompensa: '1 lanche grátis' }] },
    );
    // A condição escrita (A7 da 5ª rodada, 03/12/2026): "vale pra qualquer pedido?" sem chamar a equipe.
    expect(r.cupons).toEqual([
      { codigo: 'BEMVINDO', desconto: '10% de desconto (até R$ 15,00)', pedidoMinimo: 'R$ 40,00', condicao: 'vale para este cliente em pedido a partir de R$ 40,00' },
      { codigo: 'FRETE', desconto: 'frete grátis', condicao: 'vale para este cliente em qualquer pedido, sem pedido mínimo' },
      { codigo: 'CINCO', desconto: 'R$ 5,00 de desconto', condicao: 'vale para este cliente em qualquer pedido, sem pedido mínimo' },
    ]);
    expect(r.fidelidade).toEqual([{ nome: 'Cartão fidelidade', pontosMeta: 10, recompensa: '1 lanche grátis' }]);
    expect(r.comoResponder).toContain('Não invente outro desconto');
    expect(r.comoResponder).toContain('nunca chame a equipe para confirmar um cupom');
  });

  // ERR-1977 (25/12/2026, o dono: "ideal era informar que ganha 100% de desconto ou informar que ele tem uma lista de trios para
  // selecionar um por nossa conta"): o prêmio como o plano dá, com os produtos entre os quais o cliente escolhe.
  it('o prêmio de produto leva os produtos para escolher, e o atendente o conta como veio, nunca em reais', () => {
    const trios = ['TRIO 01', 'TRIO 02', 'TRIO 10'];
    const r = promocoesParaOCliente([], {
      ativa: true,
      planos: [
        { nome: 'A cada 10 pedidos com combo', pontosMeta: 10, recompensa: '1 trio à sua escolha, por nossa conta', produtosDoPremio: trios },
        { nome: 'Cartão', pontosMeta: 5, recompensa: 'R$ 5,00 de desconto no próximo pedido', produtosDoPremio: [] },
      ],
    });
    expect(r.fidelidade).toEqual([
      { nome: 'A cada 10 pedidos com combo', pontosMeta: 10, recompensa: '1 trio à sua escolha, por nossa conta', escolhaEntre: trios },
      { nome: 'Cartão', pontosMeta: 5, recompensa: 'R$ 5,00 de desconto no próximo pedido' },
    ]);
    expect(r.comoResponder).toContain('nunca virado em um valor em reais');
    expect(r.comoResponder).toContain('escolhaEntre');
  });

  it('nada para este cliente: diz que não há, sem prometer; a fidelidade desligada não aparece', () => {
    const r = promocoesParaOCliente([], { ativa: false, planos: [{ nome: 'x' }] });
    expect(r).toMatchObject({ cupons: [], fidelidade: [] });
    expect(r).not.toHaveProperty('produtosEmPromocao');
    expect(r).not.toHaveProperty('banners');
    expect(r.comoResponder).toContain('Não há promoção');
  });

  // A loja de avaliação com o que a loja real tem (04/12/2026): "tem promoção hoje?" respondia só pelos cupons — o produto com o
  // preço de promoção e os banners do cardápio ficavam de fora.
  it('a vitrine do cardápio: o produto em promoção com o preço de antes, os banners com o que abrem; nunca a descrição', () => {
    const menu = {
      categorias: [{ id: 'cat-1', nome: 'Lanches' }],
      produtos: [
        { id: 'p-1', nome: 'Batata', precoVenda: 9.9, precoDe: 12 },
        { id: 'p-2', nome: 'X-Bacon', precoVenda: 29.9, precoDe: null },
        { id: 'p-3', nome: 'Onion', precoVenda: 10, precoDe: 15, esgotado: true }, // esgotado: não se oferece
        { id: 'p-4', nome: 'Errado', precoVenda: 20, precoDe: 18 }, // "de" menor que o "por": não é promoção
      ],
      banners: [
        { titulo: 'Batata em promoção', textoTitulo: 'Batata por R$ 9,90', textoChamada: 'Só no cardápio online', link: 'item:p-1', descricao: 'texto longo da loja' },
        { titulo: 'Lanches', textoTitulo: 'Lanches', link: 'category:cat-1' }, // o repetido sai
        { titulo: 'Vagas', link: 'vagas:abc' }, // destino sem nome: só a chamada
        { titulo: '', imagemRef: 'x.png' }, // sem texto nenhum: fica de fora
        { titulo: 'Sumiu', link: 'item:nao-existe' },
      ],
    };
    const v = vitrineDoCardapio(menu);
    expect(v.produtosEmPromocao).toEqual([{ nome: 'Batata', preco: 'R$ 9,90', precoAntes: 'R$ 12,00' }]);
    expect(v.banners).toEqual([
      { chamada: 'Batata por R$ 9,90 · Só no cardápio online · Batata em promoção', abre: 'o produto Batata' },
      { chamada: 'Lanches', abre: 'a categoria Lanches' },
      { chamada: 'Vagas' },
      { chamada: 'Sumiu' },
    ]);
    expect(JSON.stringify(v)).not.toContain('texto longo da loja');
    // Menu vazio ou estranho: nada, sem lançar.
    expect(vitrineDoCardapio(null)).toEqual({ produtosEmPromocao: [], banners: [] });
    expect(vitrineDoCardapio({ produtos: 'x', banners: {} })).toEqual({ produtosEmPromocao: [], banners: [] });

    // Só a vitrine (sem cupom nem fidelidade) já é promoção: lista o que veio.
    const r = promocoesParaOCliente([], { ativa: false, planos: [] }, v);
    expect(r.produtosEmPromocao).toEqual(v.produtosEmPromocao);
    expect(r.banners).toEqual(v.banners);
    expect(r.comoResponder).toContain('os produtos em promoção com o preço de agora e o de antes');
    expect(r.comoResponder).not.toContain('Não há promoção');
  });
});

describe('as instruções só falam das ferramentas da 2.6 ao fluxo 2.6', () => {
  it('a versão do fluxo', () => {
    for (const v of ['2.6', '2.10', '3.0', '2.6.1']) expect(fluxoComFerramentas26(v)).toBe(true);
    for (const v of ['2.5', '2', '', undefined, 'lixo', '1.9']) expect(fluxoComFerramentas26(v)).toBe(false);
  });

  it('o 2.5 no ar (sem a marca) não vê promocoes_da_loja nem a taxa por endereço; o 2.6 vê', () => {
    const sem = instrucoesDoRobo({ loja: 'Loja' }, '2').texto;
    const com = instrucoesDoRobo({ loja: 'Loja', ferramentas26: true }, '2').texto;
    expect(sem).not.toContain('promocoes_da_loja');
    expect(sem).not.toContain('taxa_de_entrega com rua, numero e bairro');
    expect(sem).toContain('quem diz é definir_entrega (fora_da_area)');
    expect(com).toContain('promocoes_da_loja');
    expect(com).toContain('taxa_de_entrega com rua, numero e bairro');
    expect(com).toContain('5. Cupom, promoção ou desconto: quando o CLIENTE perguntar, chame promocoes_da_loja');
    // O fluxo 1 nunca, mesmo com a marca.
    expect(instrucoesDoRobo({ loja: 'Loja', ferramentas26: true }, '1').texto).not.toContain('promocoes_da_loja');
  });
});
