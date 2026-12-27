import 'reflect-metadata';
import { ROUTE_ARGS_METADATA } from '@nestjs/common/constants';
import { RouteParamtypes } from '@nestjs/common/enums/route-paramtypes.enum';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** Um pedido como chega à API: quem entrou, a loja do seletor do alto e o que veio na URL e no corpo. */
export interface PedidoDeTeste {
  user: any;
  headers?: Record<string, string>;
  params?: Record<string, string>;
  query?: any;
  body?: any;
  file?: any;
}

/**
 * Chama o método de um controlador como o Nest chama: cada argumento sai do decorador dele (`@CurrentUser()`, `@UnidadeAtual()`, `@Param()`,
 * `@Query()`, `@Body()`, `@UploadedFile()`). É o que prova a loja em uso e a porta juntas: uma rota que esquece o `@UnidadeAtual()` não passa
 * por acaso, porque ninguém entrega a loja por ela. Argumento que este ajudante não conhece para o teste.
 */
export async function pelaRota(controlador: any, metodo: string, req: PedidoDeTeste): Promise<any> {
  const pedido = { headers: {}, params: {}, query: {}, body: {}, ...req };
  const meta: Record<string, any> = Reflect.getMetadata(ROUTE_ARGS_METADATA, controlador.constructor, metodo) ?? {};
  const contexto: any = { switchToHttp: () => ({ getRequest: () => pedido }) };
  const de: Record<number, (campo?: string) => unknown> = {
    [RouteParamtypes.PARAM]: (campo) => (campo ? pedido.params[campo] : pedido.params),
    [RouteParamtypes.QUERY]: (campo) => (campo ? pedido.query?.[campo] : pedido.query),
    [RouteParamtypes.BODY]: (campo) => (campo ? pedido.body?.[campo] : pedido.body),
    [RouteParamtypes.FILE]: () => pedido.file,
  };
  const args: any[] = [];
  for (const [chave, m] of Object.entries(meta)) {
    const ler = m.factory ? () => m.factory(m.data, contexto) : de[Number(chave.split(':')[0])];
    if (!ler) throw new Error(`argumento da rota ${metodo} sem tratamento no teste: ${chave}`);
    args[m.index] = ler(m.data);
  }
  return controlador[metodo](...args);
}
