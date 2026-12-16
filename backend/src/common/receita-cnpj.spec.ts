import { consultarCnpjReceita } from './receita-cnpj';

// A CONSULTA DO CNPJ NA RECEITA (BrasilAPI) com o CNPJ com letras (AG0, C4): o alfanumérico também vai à consulta, mas o
// serviço pode ainda não o conhecer — "não encontrado" com letra é 'indeterminado' (não barra o cadastro), nunca 'nao_existe'.
// O CNPJ com letras é o exemplo oficial da Receita Federal (12.ABC.345/01DE-35); o numérico é de exemplo.

describe('a consulta do CNPJ na Receita', () => {
  const fetchOriginal = global.fetch;
  let chamadas: string[];
  const responder = (status: number, corpo: unknown = {}) => {
    chamadas = [];
    global.fetch = jest.fn(async (url: any) => {
      chamadas.push(String(url));
      return { status, ok: status >= 200 && status < 300, json: async () => corpo } as any;
    }) as any;
  };
  afterEach(() => {
    global.fetch = fetchOriginal;
  });

  it('o CNPJ com letras vai sem a pontuação e em maiúscula; "não encontrado" fica indeterminado', async () => {
    responder(404);
    await expect(consultarCnpjReceita('12.abc.345/01de-35')).resolves.toEqual({ estado: 'indeterminado' });
    expect(chamadas).toEqual(['https://brasilapi.com.br/api/cnpj/v1/12ABC34501DE35']);
  });

  it('o numérico não encontrado continua "não existe"', async () => {
    responder(404);
    await expect(consultarCnpjReceita('11.222.333/0001-81')).resolves.toEqual({ estado: 'nao_existe' });
    expect(chamadas).toEqual(['https://brasilapi.com.br/api/cnpj/v1/11222333000181']);
  });

  it('o CNPJ com letras que o serviço conhece: existe, com a situação', async () => {
    responder(200, { descricao_situacao_cadastral: 'ATIVA', razao_social: 'EMPRESA DE TESTE LTDA' });
    await expect(consultarCnpjReceita('12ABC34501DE35')).resolves.toEqual({
      estado: 'existe',
      situacao: 'ATIVA',
      razaoSocial: 'EMPRESA DE TESTE LTDA',
    });
  });

  it('fora da forma do CNPJ, nem consulta', async () => {
    responder(404);
    await expect(consultarCnpjReceita('12.ABC.345/01DE-3A')).resolves.toEqual({ estado: 'indeterminado' });
    await expect(consultarCnpjReceita('123')).resolves.toEqual({ estado: 'indeterminado' });
    expect(chamadas).toEqual([]);
  });
});
