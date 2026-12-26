import { join } from 'node:path';
import { arquivosDe, curto, ler, SRC } from '../../common/o-que-carrega.teste-spec';
import { PontoService } from '../ponto/ponto.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// "Contato do contador: mudar pede o PIN do presidente" (AO-4): é ele que recebe os números da loja. Com a agenda ligada, o cadastro dele tem
// uma porta só. O caso do cadastro em Pessoas, com o banco, está na `desligamento/desligamento-pg.spec.ts`.
describe('o contato do contador fora da agenda', () => {
  const antes = process.env.AGENDA_OBRIGACOES;
  afterEach(() => {
    if (antes === undefined) delete process.env.AGENDA_OBRIGACOES;
    else process.env.AGENDA_OBRIGACOES = antes;
  });

  it('quem grava no cadastro dele são três, e os dois de fora passam pela trava', () => {
    const GRAVA = /\binsert\s+into\s+contador\b|\bupdate\s+contador\b|\.(?:insert|update)\(\s*contador\s*\)/;
    const gravam = arquivosDe(SRC).filter((a) => GRAVA.test(ler(a).texto)).map(curto).sort();
    expect(gravam).toEqual(['modules/agenda-obrigacoes/contador-da-agenda.service.ts', 'modules/desligamento/desligamento.service.ts', 'modules/ponto/ponto.service.ts']);
    const travas = (arq: string): number => [...ler(join(SRC, arq)).texto.matchAll(/\bexigirContatoComPin\(/g)].length;
    expect([travas('modules/desligamento/desligamento.service.ts'), travas('modules/ponto/ponto.service.ts')]).toEqual([2, 1]); // o de sempre e o novo; o novo
  });

  it('o envio do espelho do ponto não cadastra outro contador com a agenda ligada: a recusa vem antes de gravar e de montar o arquivo', async () => {
    const tocou = jest.fn(async () => Promise.reject(new Error('chegou ao banco')));
    const enviar = (opts: object) => PontoService.prototype.enviarEspelhoContador.call({ db: { execute: tocou } } as any, 'empresa', 'pessoa', '2026-11', opts);
    const novo = { nome: 'Contábil de Teste', telefone: '(11) 90000-0000' };
    process.env.AGENDA_OBRIGACOES = '1';
    await expect(enviar(novo)).rejects.toMatchObject({ status: 409, response: { code: 'CONTADOR_PEDE_PIN' } });
    expect(tocou).not.toHaveBeenCalled();
    // Ao que já está no cadastro ele segue mandando; e, desligada, cadastra como sempre.
    await expect(enviar({})).rejects.toThrow('chegou ao banco');
    delete process.env.AGENDA_OBRIGACOES;
    await expect(enviar(novo)).rejects.toThrow('chegou ao banco');
  });
});
