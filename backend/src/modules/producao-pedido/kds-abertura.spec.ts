import { Reflector } from '@nestjs/core';
import { ROLES_KEY } from '../../auth/roles.decorator';
import { REQUIRE_PERM } from '../../auth/require-perm.decorator';
import { MODULO_KEY } from '../../auth/require-modulo.decorator';
import { RolesGuard } from '../../auth/roles.guard';
import { PermissoesGuard } from '../../auth/permissoes.guard';
import { CATALOGO_PERMISSOES, PACOTE_SUPORTE, PERM_FALLBACK, perfilPadrao, podeAcessar } from '../../auth/permissoes';
import {
  CAMPOS_DA_ABERTURA,
  aberturaDoKds,
  camposDoTipo,
  lerAberturaDoKds,
  mudancasDaAbertura,
  semCarimbo,
} from '../../common/abertura-do-kds';
import { CODIGOS_PADRAO } from '../../common/codigos-do-kds';
import { ProducaoAparelhoController } from './producao-aparelho.controller';
import { ProducaoPedidoController } from './producao-pedido.controller';
import { ACOES_KDS } from './kds-auditoria';

/* eslint-disable @typescript-eslint/no-explicit-any */

// COMO CADA KDS ABRE (pedido do dono, 02/12/2026; mig 547): só as opções que a tela do KDS já tinha, validadas uma a uma
// (V158); o presidente configura, o gerente só com a permissão liberada; a cozinha muda só com a senha de um gerente ou do
// presidente (rota com limite de tentativas); a fila do KDS físico leva a configuração (ERR-802).

const COMPLETA_PREPARO = {
  canal: 'todos', filtroDelivery: 'todos', filtroBalcao: 'todos', etapa: 'todos', ver: 'item', itensIguais: 'somados',
  resumo: 'aberto', letra: '125', tema: 'claro', uso: 'toque', som: 'ligado',
};

describe('a regra pura de como cada KDS abre', () => {
  it('as doze opções no preparo; o despacho e a entrega sem etapa, por item, itens iguais e resumo; a entrega não divide a tela', () => {
    expect(CAMPOS_DA_ABERTURA).toHaveLength(12);
    expect(camposDoTipo('producao')).toEqual(CAMPOS_DA_ABERTURA);
    expect(camposDoTipo('avisos')).toEqual(CAMPOS_DA_ABERTURA);
    expect(camposDoTipo(null)).toEqual(CAMPOS_DA_ABERTURA);
    expect(camposDoTipo('despacho')).toEqual(['canal', 'filtroDelivery', 'filtroBalcao', 'dividir', 'letra', 'tema', 'uso', 'som']);
    expect(camposDoTipo('entrega')).toEqual(['canal', 'filtroDelivery', 'filtroBalcao', 'letra', 'tema', 'uso', 'som']);
  });

  it('lê da tela só campo e valor conhecidos, do tipo do KDS; o resto recusa com o motivo', () => {
    expect(lerAberturaDoKds({ abertura: COMPLETA_PREPARO }, 'producao')).toEqual({ ok: true, abertura: COMPLETA_PREPARO });
    expect(lerAberturaDoKds({ abertura: null }, 'producao')).toEqual({ ok: true, abertura: null });
    expect(lerAberturaDoKds({ abertura: { canal: 'delivery' } }, 'producao')).toEqual({ ok: true, abertura: { canal: 'delivery' } });
    const recusa = (dto: unknown, escopo = 'producao') => {
      const r = lerAberturaDoKds(dto, escopo);
      expect(r.ok).toBe(false);
      return (r as any).erro as string;
    };
    expect(recusa({})).toMatch(/como esta tela abre/);
    expect(recusa(null)).toMatch(/como esta tela abre/);
    expect(recusa({ abertura: [] })).toMatch(/como esta tela abre/);
    expect(recusa({ abertura: {}, outro: 1 })).toMatch(/Campo desconhecido: outro/);
    expect(recusa({ abertura: { setor: 'x' } })).toMatch(/Opção desconhecida: setor/);
    expect(recusa({ abertura: { canal: 'ifood' } })).toMatch(/Valor inválido em "Canal"/);
    expect(recusa({ abertura: { letra: 125 } })).toMatch(/Tamanho da letra/); // texto da lista, não número
    expect(recusa({ abertura: { som: true } })).toMatch(/Som dos avisos/); // nada de `!!` (V15)
    expect(recusa({ abertura: { ver: 'item' } }, 'despacho')).toMatch(/"Como mostra" não vale para o KDS de despacho/);
    expect(recusa({ abertura: { etapa: 'todos' } }, 'entrega')).toMatch(/não vale para o KDS de entrega/);
    // Dividir a tela (dono, 20/12/2026): no preparo e no despacho; a entrega só mostra as senhas.
    for (const t of ['producao', 'despacho'])
      expect(lerAberturaDoKds({ abertura: { dividir: 'dividida' } }, t)).toEqual({ ok: true, abertura: { dividir: 'dividida' } });
    expect(recusa({ abertura: { dividir: 'dividida' } }, 'entrega')).toMatch(/"Dividir a tela" não vale para o KDS de entrega/);
    expect(recusa({ abertura: { dividir: true } })).toMatch(/Valor inválido em "Dividir a tela"/);
  });

  it('o gravado vira o que a tela recebe: só o do tipo, só valor conhecido; nada (ou torto) = o aparelho escolhe', () => {
    const salvo = { ...COMPLETA_PREPARO, em: '2026-12-02T20:00:00.000Z', por: 'Rodrigo', lixo: 1 };
    expect(aberturaDoKds('producao', salvo)).toEqual({ ...COMPLETA_PREPARO, em: '2026-12-02T20:00:00.000Z', por: 'Rodrigo' });
    // O KDS que virou despacho depois de configurado não leva o que não vale mais.
    expect(aberturaDoKds('despacho', salvo)).toEqual({
      canal: 'todos', filtroDelivery: 'todos', filtroBalcao: 'todos', letra: '125', tema: 'claro', uso: 'toque', som: 'ligado',
      em: '2026-12-02T20:00:00.000Z', por: 'Rodrigo',
    });
    expect(aberturaDoKds('producao', { canal: 'x', letra: 3 })).toBeNull();
    expect(aberturaDoKds('producao', null)).toBeNull();
    expect(aberturaDoKds('producao', 'texto')).toBeNull();
    expect(aberturaDoKds('producao', [COMPLETA_PREPARO])).toBeNull();
  });

  it('o que mudou e as escolhas sem o carimbo', () => {
    expect(mudancasDaAbertura('producao', COMPLETA_PREPARO as any, { ...COMPLETA_PREPARO, ver: 'pedido' } as any)).toEqual([
      { campo: 'ver', de: 'item', para: 'pedido' },
    ]);
    expect(mudancasDaAbertura('producao', COMPLETA_PREPARO as any, null)).toHaveLength(11); // as onze escolhidas; dividir, sem escolha
    expect(mudancasDaAbertura('producao', null, { dividir: 'dividida' })).toEqual([{ campo: 'dividir', de: null, para: 'dividida' }]);
    expect(semCarimbo({ ...(COMPLETA_PREPARO as any), em: 'x', por: 'y' })).toEqual(COMPLETA_PREPARO);
  });
});

describe('quem configura e quem libera a tela', () => {
  const reflector = new Reflector();
  const roles = new RolesGuard(reflector);
  const perms = new PermissoesGuard(reflector);
  const rota = (nome: string) => (ProducaoPedidoController.prototype as any)[nome];
  const passa = (nome: string, user: any) => {
    const ctx = {
      getHandler: () => rota(nome),
      getClass: () => ProducaoPedidoController,
      switchToHttp: () => ({ getRequest: () => ({ user }) }),
    } as any;
    return roles.canActivate(ctx) && perms.canActivate(ctx);
  };

  it('a permissão nova: no catálogo, ligada no presidente, desligada no gerente e no suporte, sem herança', () => {
    expect(CATALOGO_PERMISSOES.find((c) => c.chave === 'kds_abertura')).toMatchObject({ grupo: 'Gestão', tipo: 'bool', rotulo: 'Como cada KDS abre' });
    expect(perfilPadrao('presidente').permissoes.kds_abertura).toBe(true);
    expect(perfilPadrao('gerente').permissoes.kds_abertura).toBe(false);
    expect(PACOTE_SUPORTE.kds_abertura).toBe(false);
    expect(PERM_FALLBACK.kds_abertura).toBeUndefined();
    // O perfil de gerente salvo antes da chave (com Produção & KDS ligada) NÃO ganha a nova por tabela.
    expect(podeAcessar({ producao_kds: true, kds: true }, 'kds_abertura')).toBe(false);
  });

  it('salvar como o KDS abre: o presidente sempre; o gerente só com a chave; supervisão e execução nunca', () => {
    expect(Reflect.getMetadata(ROLES_KEY, rota('setAberturaKds'))).toEqual(['presidente', 'gerente']);
    expect(Reflect.getMetadata(REQUIRE_PERM, rota('setAberturaKds'))).toEqual({ modulo: 'kds_abertura' });
    expect(Reflect.getMetadata(MODULO_KEY, rota('setAberturaKds'))).toBe('kds');
    // O presidente com o pacote do token defasado (sem a chave nova) passa — como em toda rota.
    expect(passa('setAberturaKds', { categoria: 'presidente', permissoes: {} })).toBe(true);
    expect(passa('setAberturaKds', { categoria: 'gerente', permissoes: { ...perfilPadrao('gerente').permissoes, kds_abertura: true } })).toBe(true);
    expect(() => passa('setAberturaKds', { categoria: 'gerente', permissoes: perfilPadrao('gerente').permissoes })).toThrow(/não permite/);
    expect(() => passa('setAberturaKds', { categoria: 'supervisao', permissoes: { kds_abertura: true } })).toThrow('Permissão insuficiente');
    expect(() => passa('setAberturaKds', { categoria: 'execucao', permissoes: { kds_abertura: true } })).toThrow('Permissão insuficiente');
  });

  // Os códigos do teclado (mig 599): mudam a tela mesmo com as opções fixadas — quem os define é quem pode fixá-las.
  it('os códigos do teclado: ler e trocar é do presidente; o gerente só com a chave; supervisão e execução nunca', () => {
    for (const r of ['codigosKds', 'setCodigosKds']) {
      expect(Reflect.getMetadata(ROLES_KEY, rota(r))).toEqual(['presidente', 'gerente']);
      expect(Reflect.getMetadata(REQUIRE_PERM, rota(r))).toEqual({ modulo: 'kds_abertura' });
      expect(passa(r, { categoria: 'presidente', permissoes: {} })).toBe(true);
      expect(passa(r, { categoria: 'gerente', permissoes: { ...perfilPadrao('gerente').permissoes, kds_abertura: true } })).toBe(true);
      expect(() => passa(r, { categoria: 'gerente', permissoes: perfilPadrao('gerente').permissoes })).toThrow(/não permite/);
      expect(() => passa(r, { categoria: 'supervisao', permissoes: { kds_abertura: true } })).toThrow('Permissão insuficiente');
      expect(() => passa(r, { categoria: 'execucao', permissoes: { kds_abertura: true } })).toThrow('Permissão insuficiente');
    }
  });

  it('a fila do KDS físico leva os códigos do teclado junto das cores (ERR-802: em toda porta)', async () => {
    const cores = { verdeAteMin: 5, amareloAteMin: 10, alteradoSom: '1min', codigos: CODIGOS_PADRAO };
    const service = {
      filaKds: async () => ({ pedidos: [], cores }),
      aberturaDoAparelho: async () => null,
      avisosDoAparelho: async () => null,
    } as any;
    const kds = { tenantId: 'T', unidadeId: 'U', equipamentoId: 'e1a2b3c4-0000-4000-8000-00000000c4a9', nome: 'Chapa' } as any;
    const r: any = await new ProducaoAparelhoController(service, {} as any).fila(kds, undefined, { ip: '10.0.0.2' });
    expect(r.cores).toEqual(cores);
  });

  it('liberar a tela: quem está no KDS chama (a senha é que decide), com o limite do login; o físico pelo token', async () => {
    expect(Reflect.getMetadata(ROLES_KEY, rota('liberarTelaKds'))).toBeUndefined();
    expect(Reflect.getMetadata(REQUIRE_PERM, rota('liberarTelaKds'))).toBeUndefined();
    expect(Reflect.getMetadata(MODULO_KEY, rota('liberarTelaKds'))).toBe('kds');
    expect(Reflect.getMetadata('THROTTLER:LIMITdefault', rota('liberarTelaKds'))).toBe(5);
    const doAparelho = (ProducaoAparelhoController.prototype as any).liberarTela;
    expect(Reflect.getMetadata('THROTTLER:LIMITdefault', doAparelho)).toBe(5);
    // O KDS do físico sai do token, nunca do corpo.
    const chamadas: any[] = [];
    const ctrl = new ProducaoAparelhoController({ liberarTelaDoKds: async (...a: any[]) => (chamadas.push(a), { liberadoPor: 'Ana' }) } as any, {} as any);
    const kds = { tenantId: 'T', unidadeId: 'U', equipamentoId: 'e1a2b3c4-0000-4000-8000-00000000c4a9', nome: 'Chapa' } as any;
    expect(await ctrl.liberarTela(kds, '1234')).toEqual({ liberadoPor: 'Ana' });
    expect(chamadas[0]).toEqual(['T', 'e1a2b3c4-0000-4000-8000-00000000c4a9', '1234', { id: null, perfil: null, nome: 'Chapa' }]);
  });

  it('a fila do KDS físico leva como a tela dele abre (a do KDS do token)', async () => {
    const pedidas: any[] = [];
    const abertura = { ...COMPLETA_PREPARO, em: '2026-12-02T20:00:00.000Z', por: 'Rodrigo' };
    const service = {
      filaKds: async () => ({ pedidos: [], cores: null }),
      aberturaDoAparelho: async (t: string, id: string) => (pedidas.push([t, id]), abertura),
      avisosDoAparelho: async () => null,
    } as any;
    const kds = { tenantId: 'T', unidadeId: 'U', equipamentoId: 'e1a2b3c4-0000-4000-8000-00000000c4a9', nome: 'Chapa' } as any;
    const r: any = await new ProducaoAparelhoController(service, {} as any).fila(kds, undefined, { ip: '10.0.0.2' });
    expect(r.aparelho.abertura).toEqual(abertura);
    expect(pedidas).toEqual([['T', 'e1a2b3c4-0000-4000-8000-00000000c4a9']]);
  });

  it('as duas ações entram no histórico do KDS', () => {
    expect(ACOES_KDS).toEqual(expect.arrayContaining(['configurou_abertura_kds', 'liberou_tela_kds', 'configurou_codigos_kds']));
  });
});
