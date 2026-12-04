import { BadRequestException } from '@nestjs/common';
import {
  BANDEIRAS_DE_CARTAO,
  BANDEIRAS_DE_VALE,
  bandeiraPeloNome,
  bandeirasDoCadastro,
  conferirBandeira,
  grupoDoTipo,
  type FormaComBandeiras,
} from './bandeiras-de-pagamento';

// As bandeiras aceitas (protótipo `mockups/regem-bandeiras-pagamento.html`, aprovado pelo dono em 03/12/2026, BP-1 a BP-7, com o
// vale alimentação também no grupo do Vale).
describe('bandeiras de pagamento', () => {
  it('o tipo da forma decide o grupo: crédito e débito = cartão; vr (refeição e alimentação) = vale; o resto, sem bandeira', () => {
    expect(grupoDoTipo('credito')).toBe('cartao');
    expect(grupoDoTipo('debito')).toBe('cartao');
    expect(grupoDoTipo('vr')).toBe('vale');
    for (const t of ['dinheiro', 'pix', 'outro', '', null, undefined]) expect(grupoDoTipo(t)).toBeNull();
  });

  it('cada bandeira que a tela oferece é reconhecida no grupo certo', () => {
    for (const b of BANDEIRAS_DE_CARTAO) expect(bandeiraPeloNome(b)?.grupo).toBe('cartao');
    for (const b of BANDEIRAS_DE_VALE) expect(bandeiraPeloNome(b)?.grupo).toBe('vale');
  });

  it('nome antigo, comprido e escrito de outro jeito dão a mesma bandeira', () => {
    expect(bandeiraPeloNome('Sodexo')).toEqual({ chave: 'pluxee', grupo: 'vale' });
    expect(bandeiraPeloNome('Pluxee (antiga Sodexo)')).toEqual({ chave: 'pluxee', grupo: 'vale' });
    expect(bandeiraPeloNome('alelo refeição')).toEqual({ chave: 'alelo', grupo: 'vale' });
    expect(bandeiraPeloNome('ALELO Alimentação')).toEqual({ chave: 'alelo', grupo: 'vale' });
    expect(bandeiraPeloNome('Ben Visa Vale')).toEqual({ chave: 'ben', grupo: 'vale' });
    expect(bandeiraPeloNome('visa vale')).toEqual({ chave: 'ben', grupo: 'vale' });
    expect(bandeiraPeloNome('cartão visa')).toEqual({ chave: 'visa', grupo: 'cartao' });
    expect(bandeiraPeloNome('Master')).toEqual({ chave: 'mastercard', grupo: 'cartao' });
    expect(bandeiraPeloNome('American Express')).toEqual({ chave: 'amex', grupo: 'cartao' });
    expect(bandeiraPeloNome('VR Refeição')).toEqual({ chave: 'vr', grupo: 'vale' });
    expect(bandeiraPeloNome('ifood benefícios')).toEqual({ chave: 'ifood beneficios', grupo: 'vale' });
  });

  it('"Elo" não se confunde com "Alelo" (palavra inteira)', () => {
    expect(bandeiraPeloNome('Elo')?.chave).toBe('elo');
    expect(bandeiraPeloNome('Alelo')?.chave).toBe('alelo');
  });

  it('desconhecida compara pelas palavras, sem acento nem maiúscula; só palavras da forma = não é bandeira', () => {
    expect(bandeiraPeloNome('Sorocred')).toEqual({ chave: 'sorocred', grupo: null });
    expect(bandeiraPeloNome('Vale Goodcard')).toEqual({ chave: 'goodcard', grupo: null });
    for (const n of ['vale', 'Vale refeição', 'vale alimentação', 'cartão de crédito', 'débito', '', '  ', null]) expect(bandeiraPeloNome(n)).toBeNull();
  });

  describe('a lista que a tela grava (BP-3)', () => {
    it('ausente mantém; lista vazia limpa; os nomes saem aparados', () => {
      expect(bandeirasDoCadastro(undefined)).toBeUndefined();
      expect(bandeirasDoCadastro(null)).toBeUndefined();
      expect(bandeirasDoCadastro([])).toEqual([]);
      expect(bandeirasDoCadastro(['  Alelo ', 'Vale   Goodcard'])).toEqual(['Alelo', 'Vale Goodcard']);
    });

    it('recusa com o motivo: não é lista, item em branco ou não texto, mais de 30 letras, repetida, mais de 30', () => {
      const motivo = (v: unknown) => {
        try {
          bandeirasDoCadastro(v);
        } catch (e) {
          expect(e).toBeInstanceOf(BadRequestException);
          return String((e as BadRequestException).message);
        }
        return 'passou';
      };
      expect(motivo('Visa')).toContain('mande a lista');
      expect(motivo(['Visa', ''])).toContain('em branco');
      expect(motivo(['Visa', 3])).toContain('em branco');
      expect(motivo(['x'.repeat(31)])).toContain('passa de 30 letras');
      expect(motivo(['x'.repeat(30)])).toBe('passou');
      expect(motivo(['Alelo', 'alelo'])).toContain('repetida');
      expect(motivo(['Ticket', 'TÍCKET'])).toContain('repetida');
      expect(motivo(Array.from({ length: 31 }, (_, i) => `Bandeira ${i}`))).toContain('Até 30 bandeiras');
      expect(motivo(Array.from({ length: 30 }, (_, i) => `Bandeira ${i}`))).toBe('passou');
    });
  });

  describe('passa, não passa ou não informado (BP-4, BP-5)', () => {
    const credito: FormaComBandeiras = { forma: 'Crédito', grupo: 'cartao', aceitas: ['Visa', 'Mastercard', 'Elo'] };
    const debito: FormaComBandeiras = { forma: 'Débito', grupo: 'cartao', aceitas: [] };
    const refeicao: FormaComBandeiras = { forma: 'Vale refeição', grupo: 'vale', aceitas: ['Alelo', 'Pluxee (antiga Sodexo)'] };
    const alimentacao: FormaComBandeiras = { forma: 'Vale alimentação', grupo: 'vale', aceitas: ['Ticket'] };

    it('passa: na lista de alguma forma do grupo — o vale alimentação conta como vale', () => {
      const r = conferirBandeira('Sodexo', [credito, refeicao, alimentacao])!;
      expect(r.resultado).toBe('passa');
      expect(r.formas).toEqual([
        { forma: 'Vale refeição', resultado: 'passa' },
        { forma: 'Vale alimentação', resultado: 'naoPassa', aceitas: ['Ticket'] },
      ]);
      expect(conferirBandeira('ticket alimentação', [refeicao, alimentacao])!.resultado).toBe('passa');
    });

    it('não passa: fora de todas as listas do grupo, com as aceitas de cada forma', () => {
      const r = conferirBandeira('Caju', [credito, refeicao, alimentacao])!;
      expect(r.resultado).toBe('naoPassa');
      expect(r.formas.map((f) => f.aceitas)).toEqual([['Alelo', 'Pluxee (antiga Sodexo)'], ['Ticket']]);
    });

    it('a bandeira de cartão olha só os cartões; a forma sem lista = não informado', () => {
      expect(conferirBandeira('Amex', [credito, refeicao])!.resultado).toBe('naoPassa');
      const r = conferirBandeira('Amex', [credito, debito, refeicao])!;
      expect(r.resultado).toBe('naoInformado');
      expect(r.formas).toEqual([
        { forma: 'Crédito', resultado: 'naoPassa', aceitas: ['Visa', 'Mastercard', 'Elo'] },
        { forma: 'Débito', resultado: 'naoInformado' },
      ]);
      expect(conferirBandeira('Visa', [credito, debito])!.resultado).toBe('passa');
    });

    it('a loja sem nenhuma forma do grupo: não passa (ela não aceita vale)', () => {
      const r = conferirBandeira('Alelo', [credito])!;
      expect(r).toEqual({ perguntada: 'Alelo', resultado: 'naoPassa', formas: [] });
    });

    it('a desconhecida olha todas as formas', () => {
      const r = conferirBandeira('Sorocred', [credito, debito, refeicao])!;
      expect(r.resultado).toBe('naoInformado');
      expect(r.formas.map((f) => f.forma)).toEqual(['Crédito', 'Débito', 'Vale refeição']);
      const outra = { forma: 'Vale (outros)', grupo: 'vale' as const, aceitas: ['Vale Goodcard'] };
      expect(conferirBandeira('goodcard', [outra])!.resultado).toBe('passa');
    });

    it('pergunta que não é bandeira ("vale", "cartão") não confere nada', () => {
      expect(conferirBandeira('vale', [refeicao])).toBeNull();
      expect(conferirBandeira('cartão de crédito', [credito])).toBeNull();
      expect(conferirBandeira('', [credito])).toBeNull();
    });
  });
});
