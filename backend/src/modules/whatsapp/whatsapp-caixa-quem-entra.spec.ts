import { ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PermissoesGuard } from '../../auth/permissoes.guard';
import { RolesGuard } from '../../auth/roles.guard';
import { WhatsappCaixaController } from './whatsapp-caixa.controller';

// QUEM ENTRA NA CAIXA DE CONVERSAS (Delivery › WhatsApp) — pedido do dono de 31/12/2026: a Execução fala com o cliente da
// retirada. O menu já aparecia para ela (permissão `delivery`) e a tela respondia 403 em tudo. Aqui os guardas são os de
// verdade, com o que está escrito em cada rota: a rota do dia a dia abre a quem abre o menu; mudar por quanto tempo o
// histórico fica guardado (que apaga mensagens) segue com o presidente e o gerente.

type Rota = keyof WhatsappCaixaController & string;
const DO_DIA_A_DIA: Rota[] = [
  'status', 'conversas', 'mensagens', 'enviar', 'enviarFoto', 'midia', 'cardapios', 'enviarCardapio', 'pausarConversa', 'roboConfig',
];

const entra = (rota: Rota, categoria: string, permissoes: Record<string, unknown>): boolean => {
  const contexto: any = {
    getHandler: () => WhatsappCaixaController.prototype[rota],
    getClass: () => WhatsappCaixaController,
    switchToHttp: () => ({ getRequest: () => ({ user: { tenantId: 't', colaboradorId: 'c', categoria, permissoes } }) }),
  };
  const reflector = new Reflector();
  try {
    return new RolesGuard(reflector).canActivate(contexto) === true && new PermissoesGuard(reflector).canActivate(contexto) === true;
  } catch (e) {
    if (e instanceof ForbiddenException) return false;
    throw e;
  }
};

describe('quem entra na caixa de conversas do WhatsApp', () => {
  it.each(DO_DIA_A_DIA)('%s: abre a quem tem a permissão do Delivery (a do menu), em qualquer perfil', (rota) => {
    for (const categoria of ['execucao', 'supervisao', 'gerente']) expect([categoria, entra(rota, categoria, { delivery: true, bot: false })]).toEqual([categoria, true]);
    expect(entra(rota, 'presidente', {})).toBe(true);
  });

  it.each(DO_DIA_A_DIA)('%s: quem já entrava pela permissão "Bot & WhatsApp" continua entrando', (rota) => {
    expect(entra(rota, 'gerente', { delivery: false, bot: true })).toBe(true);
  });

  it.each(DO_DIA_A_DIA)('%s: sem o Delivery e sem o "Bot & WhatsApp", não entra', (rota) => {
    expect(entra(rota, 'execucao', { delivery: false, bot: false, pedidos: true, pdv: true })).toBe(false);
    expect(entra(rota, 'gerente', {})).toBe(false);
  });

  it('o tempo de guarda do histórico: só o presidente e o gerente com o "Bot & WhatsApp" mudam; a Execução nem lê', () => {
    expect(entra('salvarHistoricoConfig', 'presidente', {})).toBe(true);
    expect(entra('salvarHistoricoConfig', 'gerente', { bot: true })).toBe(true);
    expect(entra('salvarHistoricoConfig', 'gerente', { delivery: true, bot: false })).toBe(false);
    expect(entra('salvarHistoricoConfig', 'supervisao', { delivery: true, bot: true })).toBe(false);
    expect(entra('salvarHistoricoConfig', 'execucao', { delivery: true, bot: true })).toBe(false);
    expect(entra('historicoConfig', 'execucao', { delivery: true, bot: true })).toBe(false);
  });

  it('toda rota da caixa está numa das duas listas (rota nova: dizer quem entra)', () => {
    const rotas = Object.getOwnPropertyNames(WhatsappCaixaController.prototype).filter((n) => n !== 'constructor' && Reflect.hasMetadata('path', (WhatsappCaixaController.prototype as any)[n]));
    expect(rotas.sort()).toEqual([...DO_DIA_A_DIA, 'historicoConfig', 'salvarHistoricoConfig'].sort());
  });

  it('a permissão do item do menu é uma das que abrem a tela (o menu nunca leva a um 403)', () => {
    const menu = readFileSync(join(__dirname, '../../../../frontend/src/components/app-shell/shell.tsx'), 'utf8');
    const linha = menu.split('\n').find((l) => l.includes(`'/whatsapp'`));
    expect(linha).toBeDefined();
    const perm = /perm: '([^']+)'/.exec(linha!)?.[1];
    expect(perm).toBeDefined();
    for (const rota of DO_DIA_A_DIA) expect([rota, entra(rota, 'execucao', { [perm!]: true })]).toEqual([rota, true]);
  });
});
