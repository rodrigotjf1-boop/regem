import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { LoginDto } from '../auth/dto/login.dto';
import { CreateColaboradorDto } from '../modules/colaborador/dto/create-colaborador.dto';
import { aceitaSenhaFacil, ehProvisoria, gerarCodigoDeAcesso, senhaFacil } from './senha-provisoria';

// As regras puras da senha provisória (mig 593) e os dois DTOs por onde ela passa (`whitelist: true` tira calado o campo sem
// decorador — V100).
const opcoes = { whitelist: true, forbidNonWhitelisted: false };
const erros = (o: object) => validateSync(o, opcoes).map((e) => e.property);

describe('senha provisória: as regras', () => {
  it('provisória é só enquanto os dois resumos são iguais', () => {
    expect(ehProvisoria({ senhaHash: 'a', senhaProvisoriaHash: 'a' })).toBe(true);
    expect(ehProvisoria({ senhaHash: 'b', senhaProvisoriaHash: 'a' })).toBe(false);
    expect(ehProvisoria({ senhaHash: 'a', senhaProvisoriaHash: null })).toBe(false);
    expect(ehProvisoria({ senhaHash: null, senhaProvisoriaHash: null })).toBe(false);
    expect(ehProvisoria(undefined)).toBe(false);
  });

  it.each(['123456', '1234567890', '654321', '000000', '121212', '123123', 'abcdef', 'senha123', 'Mudar123', ' 123456 ', 'maria.balcao', 'MARIA.BALCAO', 'maria.balcao123'])(
    'fácil: %s',
    (s) => expect(senhaFacil(s, 'maria.balcao')).toBe(true),
  );
  it.each(['pastel-de-feira', '739154', 'burguer2026', 'maria.balcao-77', '112358'])('não é fácil: %s', (s) => expect(senhaFacil(s, 'maria.balcao')).toBe(false));

  it('senha fácil só para execução que entra pelo servidor da loja', () => {
    expect(aceitaSenhaFacil({ nivel: 'execucao', podeNuvem: false })).toBe(true);
    expect(aceitaSenhaFacil({ nivel: 'execucao', podeNuvem: true })).toBe(false);
    for (const nivel of ['supervisao', 'gerente', 'presidente', 'suporte']) expect(aceitaSenhaFacil({ nivel, podeNuvem: false })).toBe(false);
  });

  it('o código gerado tem 8 números e nunca é uma senha fácil', () => {
    const vistos = new Set(Array.from({ length: 200 }, () => gerarCodigoDeAcesso()));
    expect(vistos.size).toBeGreaterThan(190);
    for (const c of vistos) {
      expect(c).toMatch(/^\d{8}$/);
      expect(senhaFacil(c)).toBe(false);
    }
  });
});

describe('senha provisória: os DTOs', () => {
  it('a senha nova do primeiro acesso chega ao serviço', () => {
    const dto = plainToInstance(LoginDto, { identificador: 'ana', senha: '123456', novaSenha: 'minha-senha-9' });
    expect(erros(dto)).toEqual([]);
    expect(dto.novaSenha).toBe('minha-senha-9');
  });

  it('ERR-1835: o formulário de quem não tem usuário manda "" e a edição passa; o inválido continua recusado', () => {
    const corpo = (usuario: unknown) => plainToInstance(CreateColaboradorDto, { nome: 'Ana', usuario, email: '', vinculo: 'clt' });
    expect(erros(corpo(''))).not.toContain('usuario');
    expect(erros(corpo(undefined))).not.toContain('usuario');
    expect(erros(corpo('com espaço'))).toContain('usuario');
    expect(erros(corpo('ab'))).toContain('usuario');
  });
});
