import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ForaDeVendaController } from '../modules/seguranca-alimentos/fora-de-venda.controller';
import { RecolhidosController } from '../modules/seguranca-alimentos/recolhidos.controller';
import { perfilPadrao, type Permissoes } from './permissoes';
import { PermissoesGuard } from './permissoes.guard';
import { REQUIRE_PERM, RequirePermUmaDe } from './require-perm.decorator';

/* eslint-disable @typescript-eslint/no-explicit-any */

// "BASTA UMA DAS ÁREAS" (`@RequirePermUmaDe`), com o guarda de verdade. A área pode ser um liga e desliga (checklist) ou um módulo com ações
// (estoque): a chave do módulo sozinha vale o "ver", e a rota que grava pede o par, com a ação. As rotas são as dos recolhidos e as do
// "tirar de venda", as primeiras a juntar os dois tipos.

const guarda = new PermissoesGuard(new Reflector());
const passa = (classe: any, metodo: string, permissoes: unknown, categoria = 'gerente'): boolean => {
  const user = { tenantId: 't', colaboradorId: 'c', categoria, permissoes };
  const ctx = { getHandler: () => classe.prototype[metodo], getClass: () => classe, switchToHttp: () => ({ getRequest: () => ({ user }) }) } as unknown as ExecutionContext;
  try {
    return guarda.canActivate(ctx);
  } catch (e) {
    if (e instanceof ForbiddenException) return false; // é o 403
    throw e;
  }
};

const SO_VE_O_ESTOQUE: Permissoes = { estoque: { ver: true, criar: true, editar: false, excluir: false } };
const EDITA_O_ESTOQUE: Permissoes = { estoque: { ver: true, criar: false, editar: true, excluir: false } };
const SO_O_CHECKLIST: Permissoes = { checklist: true, estoque: { ver: false } };
const NENHUM_DOS_DOIS: Permissoes = { checklist: false, estoque: { ver: false, editar: false }, meu_dia: true };
const QUEM = [SO_VE_O_ESTOQUE, EDITA_O_ESTOQUE, SO_O_CHECKLIST, NENHUM_DOS_DOIS, undefined];

class Rotas {
  @RequirePermUmaDe('estoque', 'checklist') le() {}
  @RequirePermUmaDe('checklist', ['estoque', 'editar']) grava() {}
  @RequirePermUmaDe(['escalas', 'criar'], ['ponto', 'excluir']) soAcoes() {}
}

describe('@RequirePermUmaDe com área de módulo', () => {
  it('a chave do módulo sozinha vale o "ver"; o par pede a ação; sem nenhuma, 403', () => {
    expect(QUEM.map((p) => passa(Rotas, 'le', p))).toEqual([true, true, true, false, false]);
    expect(QUEM.map((p) => passa(Rotas, 'grava', p))).toEqual([false, true, true, false, false]);
    expect([{ escalas: { criar: true } }, { ponto: { excluir: true } }, { escalas: { ver: true, editar: true }, ponto: { ver: true } }].map((p) => passa(Rotas, 'soAcoes', p))).toEqual([true, true, false]);
  });

  it('o presidente passa sempre; o suporte, pelo pacote dele', () => {
    expect(['le', 'grava', 'soAcoes'].map((m) => passa(Rotas, m, {}, 'presidente'))).toEqual([true, true, true]);
    expect([passa(Rotas, 'grava', SO_VE_O_ESTOQUE, 'suporte'), passa(Rotas, 'grava', EDITA_O_ESTOQUE, 'suporte')]).toEqual([false, true]);
  });

  it('a marca fora do formato não abre a ninguém', () => {
    for (const umaDe of [[], 'checklist', undefined, [[]], [['estoque']], [['estoque', 'apagar']], [['nada', 'ver']]]) {
      class Torta {
        rota() {}
      }
      Reflect.defineMetadata(REQUIRE_PERM, { umaDe }, Torta.prototype.rota);
      expect([umaDe, passa(Torta, 'rota', { ...EDITA_O_ESTOQUE, checklist: true })]).toEqual([umaDe, false]);
    }
  });
});

describe('os recolhidos e o "tirar de venda", pelos perfis', () => {
  const LEEM = ['lista', 'abrir'];
  const GRAVAM = ['lerAgora', 'conferir', 'lerLote', 'etiquetas'];
  const FORA_DE_VENDA = ['lista', 'aprovacao', 'retrato', 'tirar', 'voltar'];
  const rotasDe = (classe: any): string[] => Object.getOwnPropertyNames(classe.prototype).filter((n) => n !== 'constructor');

  it('nenhuma rota fica de fora desta prova', () => {
    expect(rotasDe(RecolhidosController).sort()).toEqual([...LEEM, ...GRAVAM].sort());
    expect(rotasDe(ForaDeVendaController).sort()).toEqual([...FORA_DE_VENDA].sort());
  });

  it.each(LEEM)('%s: abre com o "ver" do Estoque ou com o checklist', (rota) => {
    expect(QUEM.map((p) => passa(RecolhidosController, rota, p))).toEqual([true, true, true, false, false]);
  });

  it.each(GRAVAM)('%s: grava com o checklist ou com o "editar" do Estoque; quem só vê o Estoque não', (rota) => {
    expect(QUEM.map((p) => passa(RecolhidosController, rota, p))).toEqual([false, true, true, false, false]);
  });

  it.each(FORA_DE_VENDA)('fora de venda, %s: a mesma régua de quem cuida dos recolhidos, mais quem atende e quem cuida do cadastro', (rota) => {
    expect(QUEM.map((p) => passa(ForaDeVendaController, rota, p))).toEqual([false, true, true, false, false]);
    expect([passa(ForaDeVendaController, rota, { pedidos: true }), passa(ForaDeVendaController, rota, { loja: true })]).toEqual([true, true]);
  });

  it('o gerente com o perfil padrão faz tudo, como antes', () => {
    const { permissoes } = perfilPadrao('gerente');
    expect([...LEEM, ...GRAVAM].every((r) => passa(RecolhidosController, r, permissoes)) && FORA_DE_VENDA.every((r) => passa(ForaDeVendaController, r, permissoes))).toBe(true);
  });
});
