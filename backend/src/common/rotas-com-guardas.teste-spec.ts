import { INestApplication, RequestMethod } from '@nestjs/common';
import { GUARDS_METADATA, METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { ModulesContainer } from '@nestjs/core';

// Cada rota HTTP do app montado ("GET /api/v1/x/{id}") com os guardas da classe e do método, lidos dos controladores que o
// Nest registrou de verdade (também os que ficam fora do Swagger). Só para os testes que varrem a API inteira: o mapa do
// Mister (`mapa-do-regem.spec.ts`) e "toda rota com guarda" (`toda-rota-com-guarda.spec.ts`). Os guardas globais (APP_GUARD)
// não aparecem aqui: valem para todas as rotas e ficam por conta de quem lê.

/** Uma rota fora do prefixo global, no formato do `setGlobalPrefix(…, { exclude })`. */
export type RotaForaDoPrefixo = { path: string; method: RequestMethod };

export function rotasComGuardas(
  app: INestApplication,
  prefixo = 'api/v1',
  foraDoPrefixo: readonly RotaForaDoPrefixo[] = [],
): Map<string, unknown[]> {
  const rotas = new Map<string, unknown[]>();
  const juntar = (...partes: string[]) => ('/' + partes.filter(Boolean).join('/')).replace(/\/+/g, '/').replace(/\/$/, '').replace(/:(\w+)/g, '{$1}');
  const semBarra = (p: string) => p.replace(/^\/+/, '').replace(/\/+$/, '');
  // Os métodos da classe e das que ela herda, como o Nest registra (o `MetadataScanner` sobe a cadeia até o Object).
  const metodosDe = (proto: object) => {
    const nomes = new Set<string>();
    for (let p: object | null = proto; p && p !== Object.prototype; p = Reflect.getPrototypeOf(p)) Object.getOwnPropertyNames(p).forEach((n) => nomes.add(n));
    return [...nomes];
  };
  for (const mod of app.get(ModulesContainer).values()) {
    for (const w of mod.controllers.values()) {
      const cls = w.metatype as any;
      if (!cls?.prototype) continue;
      const doCtrl = Reflect.getMetadata(PATH_METADATA, cls);
      const prefixos: string[] = Array.isArray(doCtrl) ? doCtrl : [doCtrl ?? ''];
      const daClasse: unknown[] = Reflect.getMetadata(GUARDS_METADATA, cls) ?? [];
      for (const nome of metodosDe(cls.prototype)) {
        const fn = cls.prototype[nome];
        if (typeof fn !== 'function' || nome === 'constructor') continue;
        const caminho = Reflect.getMetadata(PATH_METADATA, fn);
        const valor = Reflect.getMetadata(METHOD_METADATA, fn) as RequestMethod | undefined;
        // Todos os métodos do Nest (também ALL, OPTIONS, HEAD e SEARCH): uma rota que escapasse da lista escaparia da varredura.
        const metodo = valor === undefined ? undefined : RequestMethod[valor];
        if (caminho === undefined || !metodo) continue;
        const doMetodo: unknown[] = Reflect.getMetadata(GUARDS_METADATA, fn) ?? [];
        for (const pre of prefixos) {
          for (const c of Array.isArray(caminho) ? caminho : [caminho]) {
            const semPrefixo = semBarra(juntar(pre, c));
            const fica = foraDoPrefixo.some((r) => semBarra(juntar(r.path)) === semPrefixo && (r.method === valor || r.method === RequestMethod.ALL));
            rotas.set(`${metodo} ${juntar(fica ? '' : prefixo, pre, c)}`, [...daClasse, ...doMetodo]);
          }
        }
      }
    }
  }
  return rotas;
}
