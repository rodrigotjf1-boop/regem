import 'reflect-metadata';
import { BadRequestException, ExecutionContext, ForbiddenException, NotFoundException, ValidationPipe } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { RolesGuard } from '../../auth/roles.guard';
import { CloudOnlyGuard } from '../../common/cloud-only.guard';
import { ColaboradorController } from './colaborador.controller';
import { PIPE_DOS_DADOS_PESSOAIS } from './dto/dados-pessoais.dto';
import { cpfDoPedido, mudancaDoPedido, nascimentoDoPedido, oQueMudou, sexoDoPedido } from './dados-pessoais';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS DADOS PESSOAIS DO COLABORADOR (mig 576), sem banco: as regras do pedido (o CPF, o sexo e o nascimento — ausente mantém,
// null apaga, o resto 400 com o motivo), o pipe da rota pela ORDEM do Nest (o pipe global antes) e as marcas da rota (só o
// presidente e o gerente; só na nuvem). O banco está em `colaborador-dados-pessoais-pg.spec.ts`.

// CPFs de teste com o dígito verificador certo (o algoritmo da Receita): 529.982.247-25 e 111.444.777-35.
const CPF_OK = '52998224725';
const HOJE = '2026-12-15';

const recusa = (fn: () => unknown): string => {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(BadRequestException);
    return String((e as any).getResponse()?.message ?? '');
  }
  throw new Error('era para recusar');
};

describe('dados pessoais: as regras do pedido', () => {
  it('o CPF com ou sem a pontuação vira só os 11 dígitos; null apaga; ausente mantém', () => {
    expect(cpfDoPedido('529.982.247-25')).toBe(CPF_OK);
    expect(cpfDoPedido(CPF_OK)).toBe(CPF_OK);
    expect(cpfDoPedido(' 111.444.777-35 ')).toBe('11144477735');
    expect(cpfDoPedido(null)).toBeNull();
    expect(cpfDoPedido(undefined)).toBeUndefined();
  });

  it('o CPF com o dígito errado, todos iguais, curto, com letra ou fora do tipo é 400 com o motivo', () => {
    expect(recusa(() => cpfDoPedido('529.982.247-24'))).toBe('CPF inválido: o dígito verificador não confere. Confira os números.');
    expect(recusa(() => cpfDoPedido('111.111.111-11'))).toBe('CPF inválido: 11 números iguais não formam um CPF.');
    expect(recusa(() => cpfDoPedido('5299822'))).toBe('O CPF tem 11 números; vieram 7.');
    expect(recusa(() => cpfDoPedido(''))).toBe('O CPF tem 11 números; vieram 0.');
    expect(recusa(() => cpfDoPedido('CPF 52998224725'))).toBe('O CPF tem só números (a pontuação 000.000.000-00 é opcional).');
    expect(recusa(() => cpfDoPedido(52998224725))).toBe('O CPF vai como texto (com ou sem a pontuação), ou null para apagar.');
  });

  it('o sexo é "M", "F" ou null; o resto é 400', () => {
    expect(sexoDoPedido('F')).toBe('F');
    expect(sexoDoPedido('M')).toBe('M');
    expect(sexoDoPedido(null)).toBeNull();
    expect(sexoDoPedido(undefined)).toBeUndefined();
    for (const ruim of ['f', 'Feminino', 'X', '', 1]) expect(recusa(() => sexoDoPedido(ruim))).toBe('O sexo é "M", "F" ou null (não informado).');
  });

  it('o nascimento: um dia que existe, de 01/01/1900 até hoje (o hoje do servidor)', () => {
    expect(nascimentoDoPedido('1990-05-20', HOJE)).toBe('1990-05-20');
    expect(nascimentoDoPedido('1900-01-01', HOJE)).toBe('1900-01-01');
    expect(nascimentoDoPedido(HOJE, HOJE)).toBe(HOJE);
    expect(nascimentoDoPedido(null, HOJE)).toBeNull();
    expect(recusa(() => nascimentoDoPedido('2026-12-16', HOJE))).toBe('A data de nascimento não pode ser no futuro.');
    expect(recusa(() => nascimentoDoPedido('1899-12-31', HOJE))).toBe('A data de nascimento vai de 01/01/1900 até hoje.');
    expect(recusa(() => nascimentoDoPedido('2001-02-30', HOJE))).toBe('A data de nascimento vai como AAAA-MM-DD, de um dia que existe.');
    expect(recusa(() => nascimentoDoPedido('20/05/1990', HOJE))).toBe('A data de nascimento vai como AAAA-MM-DD, de um dia que existe.');
  });

  it('o corpo: só cpf, sexo e dataNascimento — campo de fora é 400 com o nome, antes de qualquer gravação', () => {
    expect(mudancaDoPedido({ sexo: 'F' }, HOJE)).toEqual({ cpf: undefined, sexo: 'F', dataNascimento: undefined });
    expect(mudancaDoPedido({}, HOJE)).toEqual({ cpf: undefined, sexo: undefined, dataNascimento: undefined });
    expect(recusa(() => mudancaDoPedido({ sexo: 'F', rg: '123' }, HOJE))).toBe(
      'Campo não aceito: rg. Os dados pessoais aceitam só cpf, sexo e dataNascimento. Nada foi gravado.',
    );
    expect(recusa(() => mudancaDoPedido([{ sexo: 'F' }], HOJE))).toBe('O corpo tem de ser um objeto com cpf, sexo e dataNascimento.');
  });

  it('o que vai à auditoria diz O QUE mudou, nunca os dígitos nem os valores', () => {
    const vazio = { cpf: null, sexo: null, dataNascimento: null };
    expect(oQueMudou(vazio, { cpf: CPF_OK, sexo: 'F', dataNascimento: '1990-05-20' })).toEqual(['CPF informado', 'sexo informado', 'nascimento informado']);
    expect(oQueMudou({ cpf: CPF_OK, sexo: 'F', dataNascimento: '1990-05-20' }, { cpf: '11144477735', sexo: null, dataNascimento: '1990-05-20' })).toEqual([
      'CPF alterado',
      'sexo apagado',
    ]);
    expect(oQueMudou(vazio, vazio)).toEqual([]);
    const texto = JSON.stringify(oQueMudou(vazio, { cpf: CPF_OK, sexo: 'F', dataNascimento: '1990-05-20' }));
    for (const segredo of [CPF_OK, '529', '1990', '"F"']) expect(texto).not.toContain(segredo);
  });
});

describe('dados pessoais: o pipe da rota (V100, V158)', () => {
  // O pipe GLOBAL da API (`main.ts`): `whitelist` descarta calado o campo de fora — e roda ANTES dos pipes do parâmetro.
  const pipeGlobal = new ValidationPipe({ whitelist: true, transform: true });
  // O que o Nest passa: o tipo que a rota declarou para o corpo (`design:paramtypes`).
  const tipoDoCorpo = (Reflect.getMetadata('design:paramtypes', ColaboradorController.prototype, 'salvarDadosPessoais') ?? [])[3];
  const pelaRota = async (corpo: unknown) => {
    const meta = { type: 'body' as const, metatype: tipoDoCorpo, data: undefined };
    return PIPE_DOS_DADOS_PESSOAIS.transform(await pipeGlobal.transform(corpo, meta), meta);
  };
  const mensagemDa = async (p: Promise<unknown>) => {
    try {
      await p;
    } catch (e) {
      expect(e).toBeInstanceOf(BadRequestException);
      return String((e as any).getResponse()?.message ?? '');
    }
    throw new Error('era para recusar');
  };

  it('o corpo da rota é declarado como Object — o pipe global não o toca (senão descartaria o campo de fora calado)', () => {
    expect(tipoDoCorpo).toBe(Object);
  });

  it('os três campos passam (com null para apagar); ausente fica ausente', async () => {
    const dto: any = await pelaRota({ cpf: '529.982.247-25', sexo: 'F', dataNascimento: '1990-05-20' });
    expect({ cpf: dto.cpf, sexo: dto.sexo, dataNascimento: dto.dataNascimento }).toEqual({ cpf: '529.982.247-25', sexo: 'F', dataNascimento: '1990-05-20' });
    const apaga: any = await pelaRota({ cpf: null, sexo: null });
    expect(apaga.cpf).toBeNull();
    expect(apaga.sexo).toBeNull();
    expect(apaga.dataNascimento).toBeUndefined();
  });

  it('campo de fora é 400 com o nome — o pipe global antes não o descarta', async () => {
    expect(await mensagemDa(pelaRota({ sexo: 'F', nomeDaMae: 'Ana' }))).toBe(
      'Campo não aceito: nomeDaMae. Os dados pessoais aceitam só cpf, sexo e dataNascimento. Nada foi gravado.',
    );
  });

  it('valor fora do formato é 400 com o motivo em português', async () => {
    expect(await mensagemDa(pelaRota({ sexo: 'Feminino' }))).toBe('O sexo é "M", "F" ou null (não informado). Nada foi gravado.');
    expect(await mensagemDa(pelaRota({ dataNascimento: '20/05/1990' }))).toBe('A data de nascimento vai como AAAA-MM-DD. Nada foi gravado.');
    expect(await mensagemDa(pelaRota({ cpf: 52998224725 }))).toContain('O CPF vai como texto');
  });

  it('corpo que não é objeto (uma lista, um texto) é 400', async () => {
    const motivo = 'O corpo tem de ser um objeto com cpf, sexo e dataNascimento. Nada foi gravado.';
    expect(await mensagemDa(pelaRota([{ sexo: 'F' }]))).toBe(motivo);
    expect(await mensagemDa(pelaRota('F'))).toBe(motivo);
  });
});

describe('dados pessoais: as marcas das rotas', () => {
  const contexto = (handler: string, categoria: string): ExecutionContext =>
    ({
      getHandler: () => (ColaboradorController.prototype as any)[handler],
      getClass: () => ColaboradorController,
      switchToHttp: () => ({ getRequest: () => ({ user: { categoria, tenantId: 't', colaboradorId: 'c' } }) }),
    }) as unknown as ExecutionContext;

  it.each(['lerDadosPessoais', 'salvarDadosPessoais'])('%s: só o presidente e o gerente passam pelo @Roles (supervisão e execução, 403)', (h) => {
    const guarda = new RolesGuard(new Reflector());
    expect(guarda.canActivate(contexto(h, 'presidente'))).toBe(true);
    expect(guarda.canActivate(contexto(h, 'gerente'))).toBe(true);
    for (const cat of ['supervisao', 'execucao']) expect(() => guarda.canActivate(contexto(h, cat))).toThrow(ForbiddenException);
  });

  it.each(['lerDadosPessoais', 'salvarDadosPessoais'])('%s: no servidor da loja o CloudOnlyGuard responde 404 (só na nuvem)', (h) => {
    // A guarda lê o modo quando é CRIADA (ERR-399): cria-se já no modo de cada lado, e a recusa tem de vir dela.
    const antes = process.env.EDGE_MODE;
    try {
      process.env.EDGE_MODE = 'true';
      const naLoja = new CloudOnlyGuard(new Reflector());
      expect(() => naLoja.canActivate(contexto(h, 'presidente'))).toThrow(NotFoundException);
      delete process.env.EDGE_MODE;
      const naNuvem = new CloudOnlyGuard(new Reflector());
      expect(naNuvem.canActivate(contexto(h, 'presidente'))).toBe(true);
    } finally {
      if (antes === undefined) delete process.env.EDGE_MODE;
      else process.env.EDGE_MODE = antes;
    }
  });
});
