import { documentoDoTexto, documentoEscondido, MARGEM_DO_PRAZO_MIN, passoDaNota } from './cpf-na-nota';
import type { NotaVigente } from '../fiscal/troca-da-nota';

// C14/E4, P1c — o CPF na nota pelo atendente (`mockups/regem-forma-pagamento-cpf.html`, CPF-1 a CPF-5): a regra sem banco.
const CPF = '52998224725'; // CPF válido de exemplo
const CNPJ = '11222333000181'; // CNPJ válido de exemplo

describe('o CPF dito pelo cliente (CPF-2: conferido pelos dígitos)', () => {
  it('com ou sem pontuação, no meio da frase', () => {
    for (const t of ['529.982.247-25', '52998224725', 'meu cpf é 529.982.247-25, obrigado', '529 982 247 25', 'CPF: 529.982.247-25'])
      expect(documentoDoTexto(t)).toEqual({ ok: true, documento: CPF });
    expect(documentoDoTexto('cnpj 11.222.333/0001-81')).toEqual({ ok: true, documento: CNPJ });
  });

  it('o dígito errado, nada de documento e dois números diferentes não passam', () => {
    expect(documentoDoTexto('123.456.789-00')).toEqual({ ok: false, motivo: 'invalido' });
    expect(documentoDoTexto('quero cpf na nota')).toEqual({ ok: false, motivo: 'sem_documento' });
    expect(documentoDoTexto('pedido 57')).toEqual({ ok: false, motivo: 'sem_documento' });
    expect(documentoDoTexto('529.982.247-25 ou 111.444.777-35')).toEqual({ ok: false, motivo: 'varios' });
    expect(documentoDoTexto(undefined)).toEqual({ ok: false, motivo: 'sem_documento' });
  });

  it('o mesmo número duas vezes é um só', () => {
    expect(documentoDoTexto('529.982.247-25 (529.982.247-25)')).toEqual({ ok: true, documento: CPF });
  });

  it('o CNPJ com letras que confere (AG0, C4) volta como "cnpj_com_letras": a NFC-e ainda não sai com ele', () => {
    // O exemplo oficial da Receita Federal (12.ABC.345/01DE-35), com e sem pontuação, em minúscula.
    for (const t of ['cnpj 12.ABC.345/01DE-35', 'meu cnpj é 12abc34501de35, obrigado', '12.ABC.345/01DE-35 (12abc34501de35)'])
      expect(documentoDoTexto(t)).toEqual({ ok: false, motivo: 'cnpj_com_letras' });
    // Com um CPF junto: dois documentos, não se escolhe.
    expect(documentoDoTexto('12.ABC.345/01DE-35 ou 529.982.247-25')).toEqual({ ok: false, motivo: 'varios' });
    // O que não fecha os dígitos não é CNPJ: os números soltos dele não são documento.
    expect(documentoDoTexto('12.ABC.345/01DE-36')).toEqual({ ok: false, motivo: 'sem_documento' });
    expect(documentoDoTexto('12.ABC.345/01DE-36, o cpf é 529.982.247-25')).toEqual({ ok: true, documento: CPF });
  });

  it('volta sempre escondido', () => {
    expect(documentoEscondido(CPF)).toBe('***.982.247-**');
    expect(documentoEscondido('529.982.247-25')).toBe('***.982.247-**');
    expect(documentoEscondido(CNPJ)).toBe('**.222.333/****-**');
    expect(documentoEscondido('123')).toBe('***');
  });
});

describe('o que fazer com a nota da venda (CPF-3 e CPF-4)', () => {
  const agora = new Date('2026-12-02T22:40:00Z');
  const nota = (min: number, o: Partial<NotaVigente> = {}): NotaVigente => ({
    id: 'n1',
    numero: 4511,
    serie: 1,
    status: 'autorizada',
    emitidaEm: new Date(agora.getTime() - min * 60_000),
    documento: null,
    ...o,
  });

  it('sem nota: grava no pedido (a nota que sair o leva)', () => {
    expect(passoDaNota(null, CPF, { trocar: true, agora })).toBe('gravar');
  });

  it('a nota já tem este documento', () => {
    expect(passoDaNota(nota(10, { documento: CPF }), CPF, { trocar: true, agora })).toBe('ja_estava');
  });

  it('outro documento na nota: troca (é a nota sem o CPF que o cliente quer)', () => {
    expect(passoDaNota(nota(10, { documento: '11144477735' }), CPF, { trocar: true, agora })).toBe('trocar');
  });

  it('em contingência ou sem resposta: não troca agora', () => {
    expect(passoDaNota(nota(5, { status: 'contingencia' }), CPF, { trocar: true, agora })).toBe('andamento');
    expect(passoDaNota(nota(5, { status: 'pendente' }), CPF, { trocar: true, agora })).toBe('andamento');
  });

  it('até 30 minutos (com a margem de 1): troca; depois, o prazo passou — mesmo com o ajuste desligado (CPF-4 sem equipe)', () => {
    expect(MARGEM_DO_PRAZO_MIN).toBe(1);
    expect(passoDaNota(nota(10), CPF, { trocar: true, agora })).toBe('trocar');
    expect(passoDaNota(nota(28.9), CPF, { trocar: true, agora })).toBe('trocar');
    expect(passoDaNota(nota(29), CPF, { trocar: true, agora })).toBe('prazo');
    expect(passoDaNota(nota(40), CPF, { trocar: true, agora })).toBe('prazo');
    expect(passoDaNota(nota(40), CPF, { trocar: false, agora })).toBe('prazo');
  });

  it('o ajuste "O atendente troca a nota para pôr o CPF" desligado: a equipe decide', () => {
    expect(passoDaNota(nota(10), CPF, { trocar: false, agora })).toBe('desligada');
  });
});
