// Um recorte INVENTADO da lista pública da Anvisa, com tudo o que o arquivo de verdade tem de difícil. Nenhum produto, marca, empresa ou
// processo daqui existe. A prova da leitura e a prova com o banco usam o mesmo.

export const CABECALHO =
  'CO_SEQ_DOSSIE_INVESTIG_MED;NU_PROCESSO;NU_CNPJ;NO_RAZAO_SOCIAL;CO_TIPO_PRODUTO;DS_TIPO_PRODUTO;CO_RISCO;DS_RISCO_PRODUTO;TOTAL_MEDIDA_CAUTELAR;' +
  'NO_EMPRESA_INVESTIGADA;NU_CNPJ_EMPRESA_INVESTIGADA;CO_ASSUNTO;DT_PUBLICACAO_MEDIDA;CO_ACAO_FISCALIZACAO;CO_ATIVIDADE_FISCALIZACAO;DT_PUBLICACAO;' +
  'PRODUTOS_CONCATENADOS;DS_ACAO_FISCALIZACAO;DS_ATIVIDADE_FISCALIZACAO;ACAO_ATIVIDADE;PRODUTO;REGISTRO;DT_CARGA_ETL';

let numero = 0;
export interface LinhaDaLista { processo: string; tipo: string; dia: string; acao: string; medida: string; produto: string; todos: string; empresa: string; atividade: string }
export const linha = (o: Partial<LinhaDaLista> = {}): string => {
  const v: LinhaDaLista = {
    processo: '25351000111202701', tipo: 'Alimento', dia: '01/18/2027 00:00:00', acao: 'Recolhimento', medida: 'Proibição: Recolhimento:  Comercialização. Distribuição. Uso.',
    produto: 'PIMENTA-DO-REINO MOÍDA, MARCA SABOR DA SERRA', todos: '', empresa: 'SABOR DA SERRA ALIMENTOS INVENTADOS', atividade: 'Comercialização', ...o,
  };
  const a = (t: string) => `"${t.replace(/"/g, '""')}"`;
  return [
    String(++numero), a(v.processo), a('00000000000000'), a('AGÊNCIA'), '4', a(v.tipo), '19', a('Risco I'), '1', a(v.empresa), a('00000000000000'), a('70819'), a(v.dia), '2', '5',
    a(v.dia), a(v.todos || `${v.produto}. `), a(v.acao), a(v.atividade), a(v.medida), a(v.produto), a(''), a('01/19/2027 03:00:00'),
  ].join(';');
};
export const remedio = (): string => linha({ tipo: 'Medicamento', produto: 'CÁPSULA INVENTADA 60 UN', processo: '25351000999202701' });
export const lista = (...linhas: string[]): string => `${[CABECALHO, ...linhas].join('\r\n')}\r\n`;

/** Os três recolhimentos do desenho. */
export const DO_DESENHO = {
  pimenta: linha(),
  oregano: linha({ processo: '25351000222202612', produto: 'ORÉGANO, MARCA CAMPO FINO', dia: '12/16/2026 00:00:00', empresa: 'CAMPO FINO TEMPEROS INVENTADOS' }),
  coco: linha({ processo: '25351000333202612', produto: 'LEITE DE COCO MARCA PRAIA MANSA EMBALAGEM 200 ML', dia: '12/02/2026 00:00:00', empresa: 'PRAIA MANSA INVENTADA' }),
};

/** O site da Anvisa de mentira: a cada pedido, a próxima resposta da fila (a última se repete), com os pedidos anotados. */
export class SiteDaAnvisa {
  readonly pedidos: { url: string; cabecalhos: Record<string, string> }[] = [];
  /** Segura a resposta até alguém soltar, para dois processos se cruzarem. */
  porta: Promise<void> | null = null;
  constructor(private respostas: (() => Response)[]) {}
  passaAResponder(...respostas: (() => Response)[]): void {
    this.respostas = respostas;
  }
  buscar = async (url: string, init: RequestInit): Promise<Response | null> => {
    this.pedidos.push({ url, cabecalhos: { ...(init.headers as Record<string, string>) } });
    await this.porta;
    return (this.respostas.length > 1 ? (this.respostas.shift() as () => Response) : this.respostas[0])();
  };
}
export const comALista = (texto: string, cabecalhos: Record<string, string> = {}): (() => Response) => () => new Response(Buffer.from(texto, 'latin1'), { status: 200, headers: cabecalhos });
export const semNovidade = (): Response => new Response(null, { status: 304 });
export const foraDoAr = (): Response => new Response('<html><body>Serviço indisponível</body></html>', { status: 503 });
export const paginaDeErro = (): Response => new Response('<html><body>Tente mais tarde</body></html>', { status: 200, headers: { 'content-type': 'text/html' } });
