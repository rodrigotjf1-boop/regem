import { ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PermissoesGuard } from '../../auth/permissoes.guard';
import { RolesGuard } from '../../auth/roles.guard';
import { REQUIRE_PERM } from '../../auth/require-perm.decorator';
import { ProdutoController } from './produto.controller';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O BALCÃO DO OPERADOR DE CAIXA (22/12/2026). O perfil "Execução" da loja-piloto ganhou o "PDV · Balcão", e o Balcão não abria:
// a tela lê a lista, as categorias e o produto (variações e complementos) pelo `/produtos`, e o controlador inteiro pedia a
// `loja` (o cadastro do estabelecimento) — 403 "Seu perfil de acesso não permite esta ação." O caixa, as formas de pagamento,
// o TEF e a venda já aceitavam o `pdv` (`@OperadorDeCaixa`, `@RequirePerm('pdv')`). O mesmo seletor monta o pedido na Mesa,
// no Garçom (`mesas`) e no Novo pedido do Delivery (`delivery`).
//
// O que se prova (com as marcas REAIS do controlador, pelos dois guardas que ele usa):
//   • as três leituras passam com `pdv`, `mesas`, `delivery` ou `loja`; sem nenhuma, 403;
//   • o resto do controlador segue com a `loja` (a leitura do direcionamento, por exemplo);
//   • lista vazia não abre a ninguém;
//   • o custo manual do produto não sai a quem só vende sem "Ver valores em R$"; quem cuida do cadastro segue como antes.

const ROTAS_DE_QUEM_VENDE = ['listar', 'listarCategorias', 'getOne'] as const;

function contexto(rota: (...a: any[]) => any, user: any): any {
  return {
    getHandler: () => rota,
    getClass: () => ProdutoController,
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
  };
}

const pessoa = (categoria: string, permissoes: Record<string, unknown>) => ({ colaboradorId: 'c', tenantId: 't', categoria, permissoes });

// O perfil "Execução" como estava na nuvem em 22/12/2026: o PDV ligado; loja, formas de pagamento e TEF desligados.
const OPERADOR_DE_CAIXA = pessoa('execucao', { pdv: true, loja: false, formas_pagamento: false, tef: false, meu_dia: true });

describe('as leituras do cardápio de quem vende (Balcão, Mesa, Delivery)', () => {
  const permissoes = new PermissoesGuard(new Reflector());
  const niveis = new RolesGuard(new Reflector());
  const rota = (nome: string) => (ProdutoController.prototype as any)[nome];

  it.each(ROTAS_DE_QUEM_VENDE)('%s: o operador de caixa de nível execução, só com o PDV, passa pelos dois guardas', (nome) => {
    expect(niveis.canActivate(contexto(rota(nome), OPERADOR_DE_CAIXA))).toBe(true);
    expect(permissoes.canActivate(contexto(rota(nome), OPERADOR_DE_CAIXA))).toBe(true);
  });

  it.each(ROTAS_DE_QUEM_VENDE)('%s: a Mesa (mesas), o Delivery (delivery) e o cadastro (loja) também; sem nenhuma, 403', (nome) => {
    for (const area of ['mesas', 'delivery', 'loja'])
      expect(permissoes.canActivate(contexto(rota(nome), pessoa('execucao', { [area]: true })))).toBe(true);
    expect(() => permissoes.canActivate(contexto(rota(nome), pessoa('execucao', { meu_dia: true, pdv: false })))).toThrow(
      ForbiddenException,
    );
    expect(() => permissoes.canActivate(contexto(rota(nome), pessoa('supervisao', {})))).toThrow(ForbiddenException);
  });

  it('a marca de cada leitura é a lista de quem vende — e o resto do controlador segue com a `loja`', () => {
    for (const nome of ROTAS_DE_QUEM_VENDE)
      expect(Reflect.getMetadata(REQUIRE_PERM, rota(nome))).toEqual({ umaDe: ['loja', 'pdv', 'mesas', 'delivery'] });
    expect(Reflect.getMetadata(REQUIRE_PERM, ProdutoController)).toEqual({ modulo: 'loja', acao: undefined });
    // A leitura do direcionamento (produto → KDS/impressora) e os alérgenos do Cadastros continuam fechados a quem só vende.
    for (const nome of ['listarDirecionamento', 'alergenos'])
      expect(() => permissoes.canActivate(contexto(rota(nome), OPERADOR_DE_CAIXA))).toThrow(ForbiddenException);
  });

  it('a lista vazia (ou fora do formato) não abre a ninguém', () => {
    for (const marca of [{ umaDe: [] }, { umaDe: 'pdv' }]) {
      const h = () => undefined;
      Reflect.defineMetadata(REQUIRE_PERM, marca, h);
      expect(() => permissoes.canActivate(contexto(h, pessoa('execucao', { pdv: true, loja: true })))).toThrow(ForbiddenException);
    }
  });

  describe('o custo do produto na leitura de um produto', () => {
    const chamadas: any[] = [];
    const ctl = new ProdutoController({ getOne: async (...a: any[]) => void chamadas.push(a) } as any);
    const comCusto = async (user: any) => {
      chamadas.length = 0;
      await ctl.getOne(user, 'p1');
      return chamadas[0][2].comCusto;
    };

    it('quem só vende sem "Ver valores em R$" não recebe o custo; com ele, recebe', async () => {
      expect(await comCusto(OPERADOR_DE_CAIXA)).toBe(false);
      expect(await comCusto(pessoa('execucao', { mesas: true }))).toBe(false);
      expect(await comCusto(pessoa('execucao', { pdv: true, ver_financeiro: true }))).toBe(true);
    });

    it('quem cuida do cadastro (loja) e o presidente seguem como antes (o editor de Cadastros lê o custo manual daqui)', async () => {
      expect(await comCusto(pessoa('gerente', { loja: true }))).toBe(true);
      expect(await comCusto(pessoa('presidente', {}))).toBe(true);
    });
  });
});
