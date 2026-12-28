import type { Regra } from '../vencimento-regras/vencimento-regras';
import { PROIBIDOS_NO_LUGAR } from '../vencimento-regras/vencimento-regras.service';
import { avisoDoPlastico, plasticoDe, TIPOS_DO_PLASTICO, type DoCadastro } from './plastico';

// O PLÁSTICO QUE NÃO PODE IR AO CLIENTE: o que se lê do nome do produto, e o aviso que sai com a lei do lugar. Só regra; a tabela de verdade e a
// cidade da loja entram em `plastico-pg.spec.ts`.

const lido = (nome: string, categoria: string | null = null, comercial?: string) => {
  const p = plasticoDe({ nomes: [comercial, nome].filter((n): n is string => !!n), categoria });
  return p ? `${p.tipo === 'canudo_plastico' ? 'canudo' : 'copo e cia'}: ${p.certo ? 'é' : 'se for'}` : 'nada';
};

describe('o que se lê do nome', () => {
  it.each([
    'Copo plástico 300 ml', 'COPO PLASTICO 200ML C/100', 'Copo PP 500 ml', 'Copo descartável PS 180 ml', 'Pct c/100 un de copo plástico', 'Pacote com 50 pratos plásticos',
    'Prato descartável de isopor 21 cm', 'Kit talher plástico (garfo, faca e guardanapo)', 'Garfinho plástico', 'Colher de plástico sobremesa', 'Mexedor plástico para drink',
  ])('"%s" é de plástico', (nome) => expect(lido(nome)).toBe('copo e cia: é'));

  it.each(['Canudo plástico 6 mm', 'Canudinho PP sachê', 'Cx canudo de plástico'])('"%s" é canudo de plástico', (nome) => expect(lido(nome)).toBe('canudo: é'));

  it('sem o material escrito, pergunta em vez de afirmar', () => {
    expect(lido('Copo descartável 200 ml')).toBe('copo e cia: se for');
    expect(lido('Prato 21 cm', 'Descartáveis')).toBe('copo e cia: se for');
    expect(lido('Copo 500 ml', 'Embalagens')).toBe('copo e cia: se for');
    expect(lido('Mexedor de drink')).toBe('copo e cia: se for');
    expect(lido('Canudo 8 mm')).toBe('canudo: se for');
  });

  it.each([
    'Copo de papel 200 ml', 'Copo biodegradável 300 ml', 'Copo de vidro americano', 'Prato de porcelana', 'Talher inox', 'Colher de pau', 'Garfo de madeira descartável', 'Prato de papelão',
    'Copo de liquidificador', 'Faca do chef 8"', 'Canudo de papel', 'Canudo de bambu',
  ])('"%s" não é', (nome) => expect(lido(nome)).toBe('nada'));

  it('copo, prato e talher sem dizer descartável, e fora da categoria de embalagem, são os da casa', () => {
    expect(lido('Copo americano')).toBe('nada');
    expect(lido('Prato fundo', 'Utensílios')).toBe('nada');
    expect(lido('Faca de corte')).toBe('nada');
  });

  it('comida e produto que só cita o copo ficam de fora', () => {
    expect(lido('Canudo de doce de leite')).toBe('nada');
    expect(lido('Canudinho', 'Doces')).toBe('nada');
    expect(lido('Requeijão no copo 200 g')).toBe('nada');
    expect(lido('Tampa para copo 300 ml')).toBe('nada');
    expect(lido('Detergente para copos')).toBe('nada');
    expect(lido('Tomate')).toBe('nada');
  });

  it('o nome da ficha e o comercial valem juntos: um deles costuma dizer o material', () => {
    expect(lido('Copo 300 ml', null, 'Copo descartável transparente PP 300 ml c/100')).toBe('copo e cia: é');
    expect(lido('Copo descartável 300 ml', null, 'Copo papel kraft 300 ml')).toBe('nada');
  });
});

// ─── O aviso ─────────────────────────────────────────────────────────────────

const regra = (o: Partial<Regra>): Regra => ({
  id: 'r', tipo: 'plastico_descartavel', abrangencia: 'cidade', uf: 'SP', codigoMunicipio: 3550308, municipio: 'São Paulo', prazoTipo: 'texto', prazoMeses: null, prazoDia: null, prazoMes: null,
  prazoTexto: 'Copo e prato de plástico não podem ser entregues ao cliente', folgaDias: 0, norma: 'Lei municipal de teste 1/2020', normaUrl: 'https://exemplo.gov.br/lei', observacao: null,
  conferidaEm: '2026-12-27', ativa: true, ...o,
});
const COPO: DoCadastro & { nome: string } = { nome: 'Copo plástico 300 ml', nomes: ['Copo plástico 300 ml'], categoria: null };
const PRATO = { nome: 'Prato descartável', nomes: ['Prato descartável'], categoria: null };
const CANUDO = { nome: 'Canudo 6 mm', nomes: ['Canudo 6 mm'], categoria: null };
const TOMATE = { nome: 'Tomate', nomes: ['Tomate'], categoria: 'Hortifrúti' };

describe('o aviso', () => {
  it('diz o que é, o que só pode ser, a lei do lugar e onde ela está escrita', () => {
    const daCidade = regra({});
    const doEstado = regra({ tipo: 'canudo_plastico', abrangencia: 'estado', codigoMunicipio: null, municipio: null, prazoTexto: 'Canudo de plástico não pode ser entregue ao cliente.', norma: 'Lei estadual de teste 2/2019', normaUrl: null });
    expect(avisoDoPlastico([TOMATE, COPO, PRATO, CANUDO], (tipo) => (tipo === 'canudo_plastico' ? doEstado : daCidade))).toEqual({
      titulo: 'Há plástico aqui que não pode ir ao cliente',
      partes: [
        {
          itens: 'Copo plástico 300 ml. Se for de plástico: Prato descartável.',
          regra: 'Na cidade de São Paulo, copo e prato de plástico não podem ser entregues ao cliente.',
          norma: 'Lei municipal de teste 1/2020', url: 'https://exemplo.gov.br/lei',
        },
        { itens: 'Se for de plástico: Canudo 6 mm.', regra: 'No estado de São Paulo, canudo de plástico não pode ser entregue ao cliente.', norma: 'Lei estadual de teste 2/2019', url: null },
      ],
    });
  });

  it('só com a dúvida, o título pede para conferir em vez de afirmar', () => {
    expect(avisoDoPlastico([PRATO], () => regra({}))?.titulo).toBe('Confira o material antes de pedir');
    expect(avisoDoPlastico([PRATO], () => regra({ uf: 'RJ', municipio: 'Rio de Janeiro' }))?.partes[0].regra).toMatch(/^Na cidade do Rio de Janeiro, copo/);
    expect(avisoDoPlastico([PRATO], () => regra({ abrangencia: 'brasil', uf: null, municipio: null }))?.partes[0].regra).toMatch(/^No Brasil, copo/);
  });

  it('sem produto de plástico, sem regra no lugar ou com a regra sem palavras, não há aviso', () => {
    const perguntou = jest.fn(() => regra({}));
    expect(avisoDoPlastico([TOMATE], perguntou)).toBeNull();
    expect(perguntou).not.toHaveBeenCalled();
    expect(avisoDoPlastico([COPO], () => null)).toBeNull();
    expect(avisoDoPlastico([COPO], () => regra({ prazoTexto: null }))).toBeNull();
  });

  it('cada tipo tem o nome no console, onde a DMS escreve e confere a lei', () => {
    expect(PROIBIDOS_NO_LUGAR.map((t) => t.tipo)).toEqual([...TIPOS_DO_PLASTICO]);
  });
});
