import { BadRequestException, ConflictException } from '@nestjs/common';
import * as servidores from '../../common/servidores-da-empresa';
import {
  conferirVinculo,
  MSG_CLT_NAO_VIRA_INTERMITENTE,
  MSG_DIARISTA,
  msgIntermitenteAtrasado,
  recusaDoVinculo,
  VERSAO_MINIMA_INTERMITENTE,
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
});
