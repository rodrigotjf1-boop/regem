import { BadRequestException, ConflictException } from '@nestjs/common';
import * as servidores from '../../common/servidores-da-empresa';
import {
  conferirPrestador,
  conferirVinculo,
  MSG_CLT_NAO_VIRA_INTERMITENTE,
  MSG_DIARISTA,
  MSG_MEI_SO_ENTREGADOR,
  msgIntermitenteAtrasado,
  msgMeiAtrasado,
  msgMeiComEscala,
  recusaDoVinculo,
  VERSAO_MINIMA_INTERMITENTE,
  VINCULOS_DO_CADASTRO,
} from './vinculo';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O vínculo do cadastro (frente 2 da contratação): o diarista sai do cadastro novo, quem é CLT não vira intermitente (CI-2)
// e o intermitente só grava com os servidores das lojas na versão que conhece o valor do enum (mig 582).
describe('colaborador · o vínculo do cadastro', () => {
  afterEach(() => jest.restoreAllMocks());

  it('a regra pura: sem troca passa; diarista novo é 400; CLT → intermitente é 409; o caminho ao contrário passa', () => {
    expect(recusaDoVinculo(null, undefined)).toBeNull();
    expect(recusaDoVinculo('diarista', 'diarista')).toBeNull(); // quem já é diarista salva de novo com o mesmo valor
    expect(recusaDoVinculo(null, 'diarista')).toEqual({ status: 400, mensagem: MSG_DIARISTA });
    expect(recusaDoVinculo('horista', 'diarista')).toEqual({ status: 400, mensagem: MSG_DIARISTA });
    expect(recusaDoVinculo('clt', 'intermitente')).toEqual({ status: 409, mensagem: MSG_CLT_NAO_VIRA_INTERMITENTE });
    expect(recusaDoVinculo('intermitente', 'clt')).toBeNull();
    expect(recusaDoVinculo(null, 'intermitente')).toBeNull();
    expect(recusaDoVinculo('horista', 'intermitente')).toBeNull();
  });

  it('o intermitente confere os servidores das lojas; os outros vínculos nem leem', async () => {
    const atrasado = { id: 'e1', nome: 'Servidor do balcão', versao: '1.30.21', vistoEm: null, pronto: false };
    const espia = jest.spyOn(servidores, 'servidoresAtrasados').mockResolvedValue([atrasado]);
    const conn = {} as any;
    const erro: any = await conferirVinculo(conn, 't', null, 'intermitente').catch((e) => e);
    expect(erro).toBeInstanceOf(ConflictException);
    expect(erro.message).toBe(msgIntermitenteAtrasado([atrasado]));
    expect(erro.message).toContain(VERSAO_MINIMA_INTERMITENTE);
    expect(espia).toHaveBeenCalledWith(conn, 't', VERSAO_MINIMA_INTERMITENTE);

    espia.mockClear();
    // Quem já é intermitente salva de novo sem conferir (não está PASSANDO a ser).
    await expect(conferirVinculo(conn, 't', 'intermitente', 'intermitente')).resolves.toBeUndefined();
    await expect(conferirVinculo(conn, 't', null, 'clt')).resolves.toBeUndefined();
    expect(espia).not.toHaveBeenCalled();

    espia.mockResolvedValue([]);
    await expect(conferirVinculo(conn, 't', 'horista', 'intermitente')).resolves.toBeUndefined();
    await expect(conferirVinculo(conn, 't', null, 'diarista')).rejects.toThrow(BadRequestException);
    await expect(conferirVinculo(conn, 't', 'clt', 'intermitente')).rejects.toThrow(MSG_CLT_NAO_VIRA_INTERMITENTE);
  });

  // O MEI prestador (frente 5, mig 593): o valor do enum só desce à loja que já tem a migration dele.
  it('o MEI confere os mesmos servidores, com a frase dele; quem já é MEI salva de novo sem conferir', async () => {
    const atrasado = { id: 'e1', nome: 'Servidor do balcão', versao: null, vistoEm: null, pronto: false };
    const espia = jest.spyOn(servidores, 'servidoresAtrasados').mockResolvedValue([atrasado]);
    const conn = {} as any;
    const erro: any = await conferirVinculo(conn, 't', 'pj', 'mei').catch((e) => e);
    expect(erro).toBeInstanceOf(ConflictException);
    expect(erro.message).toBe(msgMeiAtrasado([atrasado]));
    expect(erro.message).toContain('O vínculo MEI precisa do servidor da loja atualizado');
    espia.mockClear();
    await expect(conferirVinculo(conn, 't', 'mei', 'mei')).resolves.toBeUndefined();
    await expect(conferirVinculo(conn, 't', 'mei', 'clt')).resolves.toBeUndefined();
    expect(espia).not.toHaveBeenCalled();
    expect(VINCULOS_DO_CADASTRO).toContain('mei');
  });

  it('a função de entregador: quem já é MEI com a mesma função não é recusado, e os outros vínculos nem leem o banco', async () => {
    const lidas: unknown[] = [];
    const conn = (nome: string | null) => ({ execute: async (s: unknown) => (lidas.push(s), { rows: nome ? [{ nome }] : [] }) }) as any;
    const p = { pessoaId: 'p', antes: 'mei', depois: 'mei', funcaoAntes: 'f1', funcaoDepois: 'f1' };
    await expect(conferirPrestador(conn('Atendente'), 't', p)).resolves.toEqual({ confirmouMei: false });
    await expect(conferirPrestador(conn('Atendente'), 't', { ...p, depois: 'pj', funcaoDepois: 'f2' })).resolves.toEqual({ confirmouMei: false });
    expect(lidas).toEqual([]);
    await expect(conferirPrestador(conn('Atendente'), 't', { ...p, funcaoDepois: 'f2' })).rejects.toThrow(MSG_MEI_SO_ENTREGADOR);
    await expect(conferirPrestador(conn(null), 't', { ...p, pessoaId: null, antes: null, funcaoDepois: null })).rejects.toThrow(MSG_MEI_SO_ENTREGADOR);
    await expect(conferirPrestador(conn('Entregador de moto'), 't', { ...p, pessoaId: null, antes: null })).resolves.toEqual({ confirmouMei: false });
  });

  it('a recusa dos turnos conta no singular e no plural', () => {
    expect([msgMeiComEscala(1), msgMeiComEscala(3)]).toEqual([
      'Esta pessoa tem 1 turno na Escala de hoje em diante. Tire o turno dela antes: o MEI prestador fica fora da Escala.',
      'Esta pessoa tem 3 turnos na Escala de hoje em diante. Tire os turnos dela antes: o MEI prestador fica fora da Escala.',
    ]);
  });
});
