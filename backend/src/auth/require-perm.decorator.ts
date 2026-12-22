import { SetMetadata } from '@nestjs/common';
import type { Permissoes } from './permissoes';

// Exige uma permissão do perfil de acesso. Formas:
//   @RequirePerm('financeiro')            → toggle de área (boolean)
//   @RequirePerm('ponto', 'criar')        → ação de módulo (ver/criar/editar/excluir)
//   @RequirePermUmaDe('loja', 'pdv')      → basta UMA das áreas (leitura que várias telas usam)
export const REQUIRE_PERM = 'require_perm';
// Chaves booleanas do catálogo (tudo em Permissoes menos os módulos CRUD).
export type PermBool = Exclude<keyof Permissoes, 'ponto' | 'estoque' | 'escalas'>;
export type PermSpec =
  | { modulo: PermBool }
  | { modulo: 'ponto' | 'estoque' | 'escalas'; acao: 'ver' | 'criar' | 'editar' | 'excluir' }
  | { umaDe: PermBool[] };

export const RequirePerm = (modulo: string, acao?: string) =>
  SetMetadata(REQUIRE_PERM, { modulo, acao } as PermSpec);

// A leitura que serve a mais de uma tela (o cardápio que o Balcão, a Mesa e o Delivery mostram para vender): passa quem
// tem QUALQUER uma das áreas. Posta na rota, vence a `@RequirePerm` da classe (o guarda lê a da rota primeiro).
export const RequirePermUmaDe = (...modulos: PermBool[]) =>
  SetMetadata(REQUIRE_PERM, { umaDe: modulos } as PermSpec);
