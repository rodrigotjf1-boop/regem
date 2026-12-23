// C8 (22/12/2026): a conferência da entrega pelo bairro no checkout do cardápio online — a mesma decisão do pedido e as
// mesmas frases do atendente, sem o ponto achado no mapa.
import { entregaConferidaParaOCliente } from './entrega-pelo-bairro';

const MAPA = { areaModo: 'mapa' };
const AREA = { id: 'a1', nome: 'Olaria', taxa: 7, pedidoMinimo: 30, freteGratisAcima: 50, tempoMin: 30, tempoMax: 45 } as any;
const base = { alemDaUltimaFaixa: false, semLocalizacao: false, km: null, bairro: null } as const;

describe('entregaConferidaParaOCliente', () => {
  it('a área pelo bairro: dá para pedir, com a taxa cheia, o mínimo da área e a referência obrigatória', () => {
    const r = entregaConferidaParaOCliente(MAPA, { ...base, area: AREA, peloBairro: { nome: 'Jardim Um', origem: 'area' }, taxaCheia: 7 }, 'Jardim Um');
    expect(r).toEqual({
      situacao: 'ok',
      taxa: 7,
      nome: 'Jardim Um',
      peloBairro: true,
      pedidoMinimo: 30,
      freteGratisAcima: 50,
      tempoMin: 30,
      tempoMax: 45,
      mensagem: 'Entregamos em Jardim Um. A sua rua não aparece no mapa: informe um ponto de referência para o entregador achar a casa.',
    });
  });

  it('o bairro da lista da loja: sem área, sem o mínimo dela', () => {
    const r = entregaConferidaParaOCliente(MAPA, { ...base, area: null, peloBairro: { nome: 'Jardim Dois', origem: 'lista' }, taxaCheia: 8.5 }, 'jardim dois');
    expect(r).toMatchObject({ situacao: 'ok', taxa: 8.5, nome: 'Jardim Dois', peloBairro: true, pedidoMinimo: null, freteGratisAcima: null });
  });

  it('a rua achada no mapa dentro de uma área: a área do ponto, sem pedir a referência', () => {
    const r = entregaConferidaParaOCliente(MAPA, { ...base, area: AREA, peloBairro: null, taxaCheia: 7 }, 'Jardim Um');
    expect(r).toMatchObject({ situacao: 'ok', nome: 'Olaria', peloBairro: false, mensagem: 'Achamos o seu endereço.' });
  });

  it('a rua achada fora das áreas: a mesma frase com que o pedido seria recusado', () => {
    const r = entregaConferidaParaOCliente(MAPA, { ...base, area: null, peloBairro: null, taxaCheia: 0 }, 'Longe');
    expect(r).toMatchObject({ situacao: 'fora', taxa: 0, peloBairro: false });
    expect(r.mensagem).toBe('Não entregamos nesse endereço: ele fica fora da nossa área de entrega. Confira o endereço.');
  });

  it('o bairro cortado pelas áreas: a frase do atendente (nunca "não entregamos") e a localização', () => {
    const r = entregaConferidaParaOCliente(MAPA, { ...base, semLocalizacao: true, coberturaDoBairro: 'parte' }, 'Jardim Cinco');
    expect(r).toMatchObject({ situacao: 'sem_localizacao', taxa: 0, peloBairro: false });
    expect(r.mensagem).toBe(
      'A nossa área de entrega pega só uma parte do bairro "Jardim Cinco": pelo bairro não dá para confirmar. Toque em "Usar minha localização" para conferir a sua casa.',
    );
    expect(r.mensagem).not.toMatch(/não entregamos/i);
  });

  it('o bairro em várias áreas e o bairro que o mapa não conhece: pede a localização', () => {
    const varias = entregaConferidaParaOCliente(MAPA, { ...base, semLocalizacao: true, coberturaDoBairro: 'varias' }, 'Centro');
    expect(varias.mensagem).toMatch(/^O bairro "Centro" está na nossa área de entrega, mas a taxa muda conforme a rua\. Toque em "Usar minha localização"/);
    const semNada = entregaConferidaParaOCliente(MAPA, { ...base, semLocalizacao: true, coberturaDoBairro: null }, 'Bairro Novo');
    expect(semNada).toMatchObject({ situacao: 'sem_localizacao' });
    expect(semNada.mensagem).toMatch(/^Pelo bairro "Bairro Novo" não dá para confirmar a área de entrega\./);
  });

  it('por distância, além da última faixa: "fora", com a frase do pedido', () => {
    const cfg = { areaModo: 'raio', raios: [{ ateKm: 3, taxa: 5 }], endLat: -22.9, endLng: -43.2 };
    const r = entregaConferidaParaOCliente(cfg, { ...base, alemDaUltimaFaixa: true, km: 4.2, taxaCheia: 0 }, 'Longe');
    expect(r.situacao).toBe('fora');
    expect(r.mensagem).toMatch(/^Não entregamos nesse endereço: ele fica a ~4,2 km da loja/);
  });
});
