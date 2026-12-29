import { SetMetadata } from '@nestjs/common';
import type { AreaDoPerfil, Permissoes } from './permissoes';

// Exige uma permissão do perfil de acesso. Formas:
//   @RequirePerm('financeiro')            → toggle de área (boolean)
//   @RequirePerm('ponto', 'criar')        → ação de módulo (ver/criar/editar/excluir)
//   @RequirePermUmaDe('loja', 'pdv')      → basta UMA das áreas (leitura que várias telas usam)
//   @RequirePermUmaDe('checklist', ['estoque', 'editar']) → idem, com a ação do módulo; a chave dele sozinha vale o "ver"
export const REQUIRE_PERM = 'require_perm';
// Chaves booleanas do catálogo (tudo em Permissoes menos os módulos CRUD).
export type PermBool = Exclude<keyof Permissoes, 'ponto' | 'estoque' | 'escalas'>;
export type PermSpec =
  | { modulo: PermBool }
  | { modulo: 'ponto' | 'estoque' | 'escalas'; acao: 'ver' | 'criar' | 'editar' | 'excluir' }
  | { umaDe: readonly AreaDoPerfil[] };

export const RequirePerm = (modulo: string, acao?: string) =>
  SetMetadata(REQUIRE_PERM, { modulo, acao } as PermSpec);

// A leitura que serve a mais de uma tela (o cardápio que o Balcão, a Mesa e o Delivery mostram para vender): passa quem
// tem QUALQUER uma das áreas. Posta na rota, vence a `@RequirePerm` da classe (o guarda lê a da rota primeiro).
// Na de módulo (ponto, estoque, escalas), a chave sozinha vale o "ver"; a rota que GRAVA pede o par, com a ação.
export const RequirePermUmaDe = (...areas: AreaDoPerfil[]) =>
  SetMetadata(REQUIRE_PERM, { umaDe: areas } as PermSpec);
