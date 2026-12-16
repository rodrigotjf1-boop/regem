import {
  ACOES_DO_CPF,
  casoDoCpf,
  casoDoCpfNaMontagem,
  documentoFormatado,
  textoDoCpfNaMontagem,
  textoDoCpfNoPedido,
  textoDoDocumentoRecusado,
  textoDoLinkDaNota,
} from './robo-cpf';
import { horaNoFuso } from '../../common/data';

// C14/E4, P1c — o CPF na nota pelo atendente (`mockups/regem-forma-pagamento-cpf.html`): os textos e o caso que avisa a equipe.
const CPF = '52998224725';
const ESCONDIDO = '***.982.247-**';
const base = { numero: '123', escondido: ESCONDIDO };

describe('o CPF na nota — os textos do atendente', () => {
  it('as ações', () => {
    expect(ACOES_DO_CPF).toEqual(expect.arrayContaining(['cpf_na_nota', 'pedido_cpf']));
  });

  it('o documento por extenso, para a equipe digitar', () => {
    expect(documentoFormatado(CPF)).toBe('529.982.247-25');
    expect(documentoFormatado('11222333000181')).toBe('11.222.333/0001-81');
  });

  it('o dito que não serve (o protótipo: "Esse CPF não confere 🤔")', () => {
    expect(textoDoDocumentoRecusado('invalido')).toBe('Esse CPF não confere 🤔 Pode mandar os 11 números de novo?');
    expect(textoDoDocumentoRecusado('sem_documento')).toContain('Só os 11 números');
    expect(textoDoDocumentoRecusado('varios')).toContain('mais de um número');
    // O CNPJ com letras (AG0, C4): a NFC-e do Regem ainda não sai com ele — o motivo, e o CPF como saída.
    expect(textoDoDocumentoRecusado('cnpj_com_letras')).toBe(
      'A nota fiscal ainda não sai com CNPJ com letras 😕 Se quiser, mande o CPF para a nota (os 11 números).',
    );
  });

  it('montando o pedido (o protótipo: "Anotado! CPF na nota: ***.456.789-** ✅")', () => {
    expect(textoDoCpfNaMontagem(CPF)).toBe(`Anotado! CPF na nota: ${ESCONDIDO} ✅`);
  });

  it('o pedido já feito, em cada situação — o documento sempre escondido', () => {
    expect(textoDoCpfNoPedido({ ...base, situacao: 'gravado' })).toBe(`Pronto! A nota do pedido nº 123 vai sair com o CPF ${ESCONDIDO} ✅`);
    expect(textoDoCpfNoPedido({ ...base, situacao: 'ja_estava' })).toBe(`A nota do pedido nº 123 já saiu com o CPF ${ESCONDIDO} ✅`);
    const trocada = { ...base, situacao: 'trocada' as const, cancelada: { numero: 4511, serie: 1 }, nova: { numero: 4512, serie: 1, qrcode: 'https://sefaz/qr?p=1' } };
    expect(textoDoCpfNoPedido(trocada)).toBe(
      `A nota do pedido nº 123 já tinha saído sem o CPF. Cancelei e emiti de novo com o CPF ${ESCONDIDO} ✅ A nota nova está aqui 👇`,
    );
    expect(textoDoLinkDaNota(trocada)).toBe('📄 NFC-e do pedido nº 123: https://sefaz/qr?p=1');
    const semQr = { ...trocada, nova: { ...trocada.nova, qrcode: null } };
    expect(textoDoCpfNoPedido(semQr)).not.toContain('👇');
    expect(textoDoLinkDaNota(semQr)).toBeNull();
    const emitidaEm = '2026-12-02T22:02:00.000Z';
    expect(textoDoCpfNoPedido({ ...base, situacao: 'prazo', emitidaEm })).toBe(
      `A nota do pedido nº 123 saiu às ${horaNoFuso(new Date(emitidaEm))} sem o CPF. A nota só pode ser trocada até 30 minutos depois de emitida, e esse prazo passou 😕 Anotei o seu CPF no cadastro: no próximo pedido ele já vai na nota.`,
    );
    expect(textoDoCpfNoPedido({ ...base, situacao: 'sem_nota_regem' })).toBe(`Anotei o CPF ${ESCONDIDO} no pedido nº 123 ✅ Avisei a equipe da loja para a nota sair com ele.`);
    expect(textoDoCpfNoPedido({ ...base, situacao: 'equipe', motivo: 'sefaz_recusou', detalhe: 'x' })).toBe(
      `Anotei o CPF ${ESCONDIDO} no pedido nº 123. A troca da nota fica com a equipe da loja: já avisei 👍`,
    );
    for (const s of ['gravado', 'ja_estava', 'sem_nota_regem'] as const) expect(textoDoCpfNoPedido({ ...base, situacao: s })).not.toContain('529.982');
  });

  it('o caso da equipe: a mensagem (que o aviso ao gerente cita) escondida; o resumo por extenso; a venda sem nota é Urgente', () => {
    const c5 = casoDoCpfNaMontagem('123', CPF);
    expect(c5).toMatchObject({ nivel: 5, resumo: { quer: 'Pôr na nota o CPF 529.982.247-25' } });
    expect(c5.mensagem).toContain(ESCONDIDO);
    expect(c5.mensagem).not.toContain('529.982.247-25');
    const desligada = casoDoCpf({ ...base, situacao: 'equipe', motivo: 'troca_desligada', detalhe: 'O atendente não troca a nota (ajuste desligado)' }, CPF)!;
    expect(desligada).toMatchObject({ nivel: 5, resumo: { jaFez: 'O atendente não troca a nota (ajuste desligado)' } });
    expect(desligada.mensagem).not.toContain('529.982.247-25');
    expect(casoDoCpf({ ...base, situacao: 'equipe', motivo: 'sem_nota_nova', detalhe: 'a venda está sem nota' }, CPF)!.nivel).toBe(3);
    for (const s of ['gravado', 'ja_estava'] as const) expect(casoDoCpf({ ...base, situacao: s }, CPF)).toBeNull();
    expect(casoDoCpf({ ...base, situacao: 'prazo', emitidaEm: new Date().toISOString() }, CPF)).toBeNull(); // CPF-4: sem equipe
  });
});
