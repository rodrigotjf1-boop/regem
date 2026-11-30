import { ArquivoRecusado, LIMITE_DE_BYTES, LIMITE_DE_LINHAS, centavosDe, diaDe, instanteDoOfx, lerOfx } from './ofx';

// O leitor de OFX (R1 da versão 8 do Mister): os dois formatos, os charsets, o dia que não escorrega, o valor sem ponto
// flutuante e o arquivo que não é extrato. Dados inventados.

const SGML = (corpo: string, charset = '1252', conta = '12345-6', banco = '0341') => `OFXHEADER:100
DATA:OFXSGML
VERSION:102
SECURITY:NONE
ENCODING:USASCII
CHARSET:${charset}
COMPRESSION:NONE
OLDFILEUID:NONE
NEWFILEUID:NONE

<OFX>
<SIGNONMSGSRSV1><SONRS><STATUS><CODE>0<SEVERITY>INFO</STATUS><DTSERVER>20261123120000[-3:BRT]<LANGUAGE>POR</SONRS></SIGNONMSGSRSV1>
<BANKMSGSRSV1><STMTTRNRS><TRNUID>1<STATUS><CODE>0<SEVERITY>INFO</STATUS>
<STMTRS><CURDEF>BRL
<BANKACCTFROM><BANKID>${banco}<BRANCHID>1234<ACCTID>${conta}<ACCTTYPE>CHECKING</BANKACCTFROM>
<BANKTRANLIST><DTSTART>20261101000000[-3:BRT]<DTEND>20261122235959[-3:BRT]
${corpo}
</BANKTRANLIST>
<LEDGERBAL><BALAMT>3842,00<DTASOF>20261122[-3:BRT]</LEDGERBAL>
</STMTRS></STMTTRNRS></BANKMSGSRSV1>
</OFX>`;

const linhaSgml = (data: string, valor: string, fitid: string, memo: string, extra = '') =>
  `<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>${data}<TRNAMT>${valor}<FITID>${fitid}${extra}<MEMO>${memo}</STMTTRN>`;

const XML = `<?xml version="1.0" encoding="UTF-8" standalone="no"?>
<?OFX OFXHEADER="200" VERSION="211" SECURITY="NONE" OLDFILEUID="NONE" NEWFILEUID="NONE"?>
<OFX>
  <!-- <STMTTRN><TRNAMT>999.99</TRNAMT></STMTTRN> -->
  <BANKMSGSRSV1><STMTTRNRS><STMTRS>
    <CURDEF>BRL</CURDEF>
    <BANKACCTFROM><BANKID>237</BANKID><BRANCHID>0001</BRANCHID><ACCTID>0098765-4</ACCTID><ACCTTYPE>CHECKING</ACCTTYPE></BANKACCTFROM>
    <BANKTRANLIST>
      <DTSTART>20261101</DTSTART><DTEND>20261110</DTEND>
      <STMTTRN><TRNTYPE>DEBIT</TRNTYPE><DTPOSTED>20261105220000.000[-3:BRT]</DTPOSTED><TRNAMT>-1234.56</TRNAMT><FITID>A1</FITID><NAME>PADARIA &amp; CIA</NAME><MEMO><![CDATA[BOLETO Açaí]]></MEMO><CHECKNUM>77</CHECKNUM></STMTTRN>
      <STMTTRN><TRNTYPE>CREDIT</TRNTYPE><DTPOSTED>20261106</DTPOSTED><TRNAMT>10.5</TRNAMT><FITID>A2</FITID><MEMO>PIX RECEBIDO</MEMO></STMTTRN>
    </BANKTRANLIST>
    <LEDGERBAL><BALAMT>1000.00</BALAMT><DTASOF>20261110</DTASOF></LEDGERBAL>
    <AVAILBAL><BALAMT>5.00</BALAMT><DTASOF>20261101</DTASOF></AVAILBAL>
  </STMTRS></STMTTRNRS></BANKMSGSRSV1>
</OFX>`;

const motivo = (b: Buffer | string) => {
  try {
    lerOfx(Buffer.isBuffer(b) ? b : Buffer.from(b));
    return 'leu';
  } catch (e) {
    if (e instanceof ArquivoRecusado) return e.motivo;
    throw e;
  }
};

describe('leitor de OFX', () => {
  describe('o valor, em centavos', () => {
    it.each([
      ['-1234.56', -123456],
      ['1234,56', 123456],
      ['1.234,56', 123456],
      ['1,234.56', 123456],
      ['-1.234.567,89', -123456789],
      ['10.5', 1050],
      ['10,50', 1050],
      ['0.07', 7],
      ['+15', 1500],
      ['1.234.567', 123456700],
      ['19.99', 1999],
      ['1234567.89', 123456789],
    ])('%s = %d', (t, c) => expect(centavosDe(t)).toBe(c));

    it.each(['', 'abc', '12a', '1,2,3', '12.34,56', '1..2', '1.234,567', '--5', '1e5', 'NaN', '99999999999999,00', '1.23.456', '1.234', '1,234', '12.500', '1.000', '1234.567'])('recusa "%s"', (t) =>
      expect(centavosDe(t)).toBeNull(),
    );

    it('não perde centavo onde o ponto flutuante perderia', () => {
      expect(centavosDe('1.10')).toBe(110);
      expect(centavosDe('4.35')).toBe(435);
      expect(centavosDe('1000000.29')).toBe(100000029);
    });
  });

  describe('o dia, no fuso do arquivo', () => {
    it.each([
      ['20261122', '2026-11-22'],
      ['20261122235959', '2026-11-22'],
      ['20261122235959.999', '2026-11-22'],
      ['20261122235959[-3:BRT]', '2026-11-22'],
      ['20261122000000[-3:BRT]', '2026-11-22'],
      ['20261122213000.000[-03:EST]', '2026-11-22'],
      ['20261122010000[+9:JST]', '2026-11-22'],
      ['20240229', '2024-02-29'],
    ])('%s = %s', (t, d) => expect(diaDe(t)).toBe(d));

    it.each(['', '2026', '20261301', '20260231', '20250229', 'abcdefgh', '2026112', '20261122<x>'])('recusa "%s"', (t) => expect(diaDe(t)).toBeNull());
  });

  it('SGML: tags sem fechar, conta, período, saldo e as linhas', () => {
    const e = lerOfx(Buffer.from(SGML(`${linhaSgml('20261105', '-1.234,56', 'F1', 'BOLETO FORNECEDOR')}\n${linhaSgml('20261106220000[-3:BRT]', '500.00', 'F2', 'PIX RECEBIDO', '<CHECKNUM>123<NAME>LOJA')}`), 'latin1'));
    expect(e).toMatchObject({ banco: '341', finalDaConta: '3456', periodoDe: '2026-11-01', periodoAte: '2026-11-22', saldoCentavos: 384200, saldoEm: '2026-11-22', recusadas: 0 });
    expect(e.linhas).toHaveLength(2);
    expect(e.linhas[0]).toMatchObject({ tipo: 'CREDIT', data: '2026-11-05', valorCentavos: -123456, fitid: 'F1', memo: 'BOLETO FORNECEDOR' });
    expect(e.linhas[1]).toMatchObject({ data: '2026-11-06', valorCentavos: 50000, numeroDoCheque: '123', nome: 'LOJA' });
  });

  it('o número inteiro da conta não sai do leitor', () => {
    const e = lerOfx(Buffer.from(SGML(linhaSgml('20261105', '1,00', 'F1', 'X'), '1252', '9876543-2')));
    expect(JSON.stringify(e)).not.toContain('9876543');
    expect(e.finalDaConta).toBe('5432');
  });

  // A identidade da conta (decisão do dono na auditoria do Financeiro, rodada 2): o resumo do banco + número inteiro, com o sal.
  it('a identidade da conta: a mesma para o mesmo banco e conta, outra para a conta de mesmo final; nunca o número', () => {
    const ler = (conta: string, banco = '0341', linha = linhaSgml('20261105', '1,00', 'F1', 'X')) => lerOfx(Buffer.from(SGML(linha, '1252', conta, banco)));
    const sal = 'sal-de-teste';
    const a = ler('9876543-2').identidade(sal);
    expect(a).toMatch(/^[0-9a-f]{64}(:[0-9a-f]{64})?$/);
    expect(ler('9876543-2', '0341', linhaSgml('20261106', '2,00', 'F2', 'Y')).identidade(sal)).toBe(a); // outro período, a mesma
    expect(ler('1115432').identidade(sal)).not.toBe(a); // outra conta, o mesmo final 5432
    expect(ler('9876543-2', '0237').identidade(sal)).not.toBe(a); // outro banco
    expect(ler('9876543-2').identidade('outro-sal')).not.toBe(a); // o sal é da empresa
    expect(a).not.toContain('9876543');
  });

  it('XML: fecha as tags, ignora comentário, entende CDATA e entidade, e o saldo é o LEDGERBAL (não o AVAILBAL)', () => {
    const e = lerOfx(Buffer.from(XML, 'utf8'));
    expect(e).toMatchObject({ banco: '237', finalDaConta: '7654', periodoDe: '2026-11-01', periodoAte: '2026-11-10', saldoCentavos: 100000, saldoEm: '2026-11-10' });
    expect(e.linhas).toHaveLength(2);
    expect(e.linhas[0]).toMatchObject({ data: '2026-11-05', valorCentavos: -123456, nome: 'PADARIA & CIA', memo: 'BOLETO Açaí', numeroDoCheque: '77' });
    expect(e.linhas[1].valorCentavos).toBe(1050);
  });

  it('charset: 1252, ISO-8859-1 e UTF-8 com BOM mantêm os acentos', () => {
    const memo = 'CAFÉ AÇÃO';
    const corpo = linhaSgml('20261105', '1,00', 'F1', memo);
    expect(lerOfx(Buffer.from(SGML(corpo, '1252'), 'latin1')).linhas[0].memo).toBe(memo);
    expect(lerOfx(Buffer.from(SGML(corpo, 'ISO-8859-1'), 'latin1')).linhas[0].memo).toBe(memo);
    const utf = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(XML.replace('PIX RECEBIDO', memo), 'utf8')]);
    expect(lerOfx(utf).linhas[1].memo).toBe(memo);
  });

  it('o banco que declara UTF-8 e grava em 1252 não vira lixo', () => {
    const t = XML.replace('PIX RECEBIDO', 'CAFÉ');
    expect(lerOfx(Buffer.from(t, 'latin1')).linhas[1].memo).toBe('CAFÉ');
  });

  it('banco que não informa o período: vale o primeiro e o último dia com lançamento', () => {
    const t = `<OFX><STMTRS><BANKACCTFROM><BANKID>1<ACCTID>1111</BANKACCTFROM><BANKTRANLIST>${linhaSgml('20261110', '1,00', 'F1', 'A')}${linhaSgml('20261103', '2,00', 'F2', 'B')}</BANKTRANLIST></STMTRS></OFX>`;
    expect(lerOfx(Buffer.from(t))).toMatchObject({ periodoDe: '2026-11-03', periodoAte: '2026-11-10' });
  });

  it('linha com valor ou data ilegível fica de fora e é contada', () => {
    const e = lerOfx(
      Buffer.from(SGML(`${linhaSgml('20261105', 'abc', 'F1', 'A')}${linhaSgml('20261301', '1,00', 'F2', 'B')}${linhaSgml('20261106', '2,00', 'F3', 'C')}`)),
    );
    expect(e.recusadas).toBe(2);
    expect(e.linhas.map((l) => l.fitid)).toEqual(['F3']);
  });

  describe('o que não é extrato', () => {
    it('PDF, planilha, vazio e texto qualquer', () => {
      expect(motivo(Buffer.from('%PDF-1.7 ...'))).toBe('pdf');
      expect(motivo(Buffer.from([0x50, 0x4b, 0x03, 0x04, 0, 0]))).toBe('planilha');
      expect(motivo(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0, 0]))).toBe('planilha');
      expect(motivo(Buffer.alloc(0))).toBe('vazio');
      expect(motivo('data;valor\n01/11;10,00')).toBe('nao_ofx');
      expect(motivo('<html><body>OFX</body></html>')).toBe('nao_ofx');
      expect(motivo('<OFX></OFX>')).toBe('sem_conta');
    });

    it('fatura de cartão e arquivo com duas contas', () => {
      expect(motivo('<OFX><CREDITCARDMSGSRSV1><CCSTMTTRNRS><CCSTMTRS><CCACCTFROM><ACCTID>4111</CCACCTFROM></CCSTMTRS></CCSTMTTRNRS></CREDITCARDMSGSRSV1></OFX>')).toBe('cartao');
      const duas = `<OFX><STMTRS><BANKACCTFROM><BANKID>1<ACCTID>1111</BANKACCTFROM></STMTRS><STMTRS><BANKACCTFROM><BANKID>1<ACCTID>2222</BANKACCTFROM></STMTRS></OFX>`;
      expect(motivo(duas)).toBe('varias_contas');
    });

    it('arquivo sem conta', () => {
      expect(motivo(`<OFX><STMTRS><BANKACCTFROM><BANKID>1</BANKACCTFROM><BANKTRANLIST>${linhaSgml('20261105', '1,00', 'F1', 'X')}</BANKTRANLIST></STMTRS></OFX>`)).toBe('sem_conta');
    });

    // FIN-R2-12 (auditoria do Financeiro, 29/11/2026): o `<CURDEF>` era ignorado — o extrato em dólar entrava em real.
    it('extrato em outra moeda (CURDEF) ou linha em outra moeda (CURRENCY): recusado; real e sem moeda (legado): lido', () => {
      const corpo = linhaSgml('20261105', '24,99', 'F1', 'PIX RECEBIDO');
      expect(motivo(SGML(corpo).replace('<CURDEF>BRL', '<CURDEF>USD'))).toBe('moeda');
      expect(motivo(XML.replace('<CURDEF>BRL</CURDEF>', '<CURDEF>usd</CURDEF>'))).toBe('moeda');
      const linhaEmDolar = linhaSgml('20261105', '24,99', 'F1', 'COMPRA', '<CURRENCY><CURRATE>5.10<CURSYM>USD</CURRENCY>');
      expect(motivo(SGML(linhaEmDolar))).toBe('moeda');
      // a moeda de ORIGEM só informa: o valor já vem em real
      const origem = linhaSgml('20261105', '127,45', 'F1', 'COMPRA', '<ORIGCURRENCY><CURRATE>5.10<CURSYM>USD</ORIGCURRENCY>');
      expect(lerOfx(Buffer.from(SGML(origem), 'latin1')).linhas.map((l) => l.valorCentavos)).toEqual([12745]);
      expect(lerOfx(Buffer.from(SGML(corpo), 'latin1')).linhas.map((l) => l.valorCentavos)).toEqual([2499]);
      expect(lerOfx(Buffer.from(SGML(corpo).replace('<CURDEF>BRL\n', ''), 'latin1')).linhas.map((l) => l.valorCentavos)).toEqual([2499]);
      expect(lerOfx(Buffer.from(SGML(linhaSgml('20261105', '1,00', 'F1', 'X', '<CURRENCY><CURRATE>1<CURSYM>BRL</CURRENCY>')), 'latin1')).linhas).toHaveLength(1);
    });
  });

  describe('arquivo vindo de fora', () => {
    it('recusa acima do limite de tamanho, antes de ler', () => {
      expect(motivo(Buffer.alloc(LIMITE_DE_BYTES + 1, 0x20))).toBe('grande');
    });

    it('recusa acima do limite de linhas', () => {
      const linha = '<STMTTRN><DTPOSTED>20261105<TRNAMT>1<FITID>x</STMTTRN>';
      const t = `<OFX><STMTRS><BANKACCTFROM><BANKID>1<ACCTID>1111</BANKACCTFROM><BANKTRANLIST>${linha.repeat(LIMITE_DE_LINHAS + 1)}</BANKTRANLIST></STMTRS></OFX>`;
      expect(Buffer.byteLength(t)).toBeLessThanOrEqual(LIMITE_DE_BYTES);
      expect(motivo(t)).toBe('muitas_linhas');
    });

    it('entrada feita para travar a leitura termina em tempo linear', () => {
      const casos = [
        `<OFX>${'<'.repeat(2_000_000)}`,
        `<OFX>${'<A'.repeat(1_000_000)}`,
        `<OFX><MEMO>${'&'.repeat(2_000_000)}`,
        `<OFX><MEMO>${'&#'.repeat(1_000_000)}`,
        `<OFX>${'<!--'.repeat(500_000)}`,
        `<OFX>${'<STMTTRN>'.repeat(200_000)}`,
      ];
      for (const t of casos) {
        const ini = Date.now();
        motivo(t);
        expect(Date.now() - ini).toBeLessThan(4000);
      }
      expect(centavosDe(`${'1,'.repeat(5000)}1`)).toBeNull();
    });

    it('campo gigante é cortado', () => {
      const e = lerOfx(Buffer.from(SGML(linhaSgml('20261105', '1,00', 'F1', 'A'.repeat(100_000)))));
      expect(e.linhas[0].memo.length).toBeLessThanOrEqual(512);
    });
  });

  // Rodada 3 da auditoria do Financeiro (29/11/2026): o arquivo com MAIS DE UMA resposta (`<STMTTRNRS>`) — o banco que manda dois
  // meses, duas moedas ou duas instituições no mesmo OFX — e a retificação do banco.
  describe('arquivo com várias respostas e retificação', () => {
    type Resposta = { banco?: string; conta?: string; moeda?: string; de: string; ate: string; saldo: string; asof: string; linhas: string; agencia?: string };
    const resposta = (o: Resposta) => `<STMTTRNRS><TRNUID>1<STATUS><CODE>0<SEVERITY>INFO</STATUS><STMTRS><CURDEF>${o.moeda ?? 'BRL'}
<BANKACCTFROM><BANKID>${o.banco ?? '0341'}${o.agencia === "" ? "" : `<BRANCHID>${o.agencia ?? "1234"}`}<ACCTID>${o.conta ?? '12345-6'}<ACCTTYPE>CHECKING</BANKACCTFROM>
<BANKTRANLIST>${o.de ? `<DTSTART>${o.de}` : ""}${o.ate ? `<DTEND>${o.ate}` : ""}
${o.linhas}
</BANKTRANLIST><LEDGERBAL><BALAMT>${o.saldo}<DTASOF>${o.asof}</LEDGERBAL></STMTRS></STMTTRNRS>`;
    const arquivo = (...r: string[]) =>
      Buffer.from(`OFXHEADER:100\nDATA:OFXSGML\nVERSION:102\nCHARSET:1252\n\n<OFX><BANKMSGSRSV1>\n${r.join('\n')}\n</BANKMSGSRSV1></OFX>`, 'latin1');
    const outubro: Resposta = { de: '20261001000000[-3:BRT]', ate: '20261031235959[-3:BRT]', saldo: '100,00', asof: '20261031', linhas: linhaSgml('20261015', '10,00', 'OUT1', 'PIX OUTUBRO') };
    const novembro: Resposta = { de: '20261101000000[-3:BRT]', ate: '20261130235959[-3:BRT]', saldo: '250,00', asof: '20261130', linhas: linhaSgml('20261115', '20,00', 'NOV1', 'PIX NOVEMBRO') };

    it('FIN-R2-12: a 2ª resposta em dólar no mesmo arquivo — recusado (antes só o 1º CURDEF valia e o dólar entrava somado)', () => {
      expect(motivo(arquivo(resposta(outubro), resposta({ ...novembro, moeda: 'USD' })))).toBe('moeda');
      expect(motivo(arquivo(resposta({ ...outubro, moeda: 'USD' }), resposta(novembro)))).toBe('moeda');
    });

    it('FIN-R3-09: duas instituições com o MESMO número de conta — recusado (antes as duas entravam na conta da última)', () => {
      expect(motivo(arquivo(resposta(outubro), resposta({ ...novembro, banco: '237' })))).toBe('varias_contas');
      // o mesmo banco escrito com e sem zeros à esquerda é o mesmo banco
      expect(motivo(arquivo(resposta(outubro), resposta({ ...novembro, banco: '341' })))).toBe('leu');
    });

    it('FIN-R3-14: dois meses da MESMA conta — o período vai do mais antigo ao mais recente e o saldo é o do mais recente, em qualquer ordem', () => {
      for (const ordem of [[outubro, novembro], [novembro, outubro]]) {
        const e = lerOfx(arquivo(...ordem.map(resposta)));
        expect(e).toMatchObject({ periodoDe: '2026-10-01', periodoAte: '2026-11-30', saldoCentavos: 25000, saldoEm: '2026-11-30' });
        expect(e.linhas.map((l) => l.fitid).sort()).toEqual(['NOV1', 'OUT1']);
      }
    });

    // ── rodada 4 (29/11/2026) ──
    it('FIN-R4-07: o saldo é o do INSTANTE mais recente (data, hora e fuso do DTASOF), em qualquer ordem do arquivo', () => {
      const manha = { ...novembro, saldo: '120,00', asof: '20261130080000[-3:BRT]' };
      const tarde = { ...novembro, saldo: '200,00', asof: '20261130180000[-3:BRT]', linhas: linhaSgml('20261116', '1,00', 'NOV2', 'PIX') };
      for (const ordem of [[tarde, manha], [manha, tarde]]) expect(lerOfx(arquivo(...ordem.map(resposta)))).toMatchObject({ saldoCentavos: 20000, saldoEm: '2026-11-30' });
      // o fuso conta: 22h de Brasília (01h UTC do dia seguinte) vem DEPOIS de 23h de Londres (23h UTC)
      const brasilia = { ...novembro, saldo: '300,00', asof: '20261130220000[-3:BRT]' };
      const londres = { ...novembro, saldo: '400,00', asof: '20261130230000[0:GMT]', linhas: linhaSgml('20261116', '1,00', 'NOV3', 'PIX') };
      for (const ordem of [[brasilia, londres], [londres, brasilia]]) expect(lerOfx(arquivo(...ordem.map(resposta))).saldoCentavos).toBe(30000);
      expect(instanteDoOfx('20261130180000.000[-3:BRT]')).toBe(Date.UTC(2026, 10, 30, 21, 0, 0));
      expect(instanteDoOfx('20261130')).toBe(Date.UTC(2026, 10, 30));
      expect(instanteDoOfx('ilegivel')).toBeNull();
    });

    it('FIN-R3-09 (rodada 4): a mesma instituição e o mesmo número com agências DIFERENTES — recusado; a mesma agência, ou uma sem agência, lê', () => {
      expect(motivo(arquivo(resposta({ ...outubro, agencia: '1234' }), resposta({ ...novembro, agencia: '5678' })))).toBe('varias_contas');
      expect(motivo(arquivo(resposta({ ...outubro, agencia: '1234' }), resposta({ ...novembro, agencia: '01234' })))).toBe('leu');
      expect(motivo(arquivo(resposta({ ...outubro, agencia: '1234' }), resposta({ ...novembro, agencia: '' })))).toBe('leu');
      // a identidade leva a agência (e a de antes, sem ela, continua disponível para a conta já cadastrada)
      const com = lerOfx(arquivo(resposta({ ...outubro, agencia: '1234' })));
      const outra = lerOfx(arquivo(resposta({ ...outubro, agencia: '5678' })));
      const sem = lerOfx(arquivo(resposta({ ...outubro, agencia: '' })));
      expect(com.identidade('s')).not.toBe(outra.identidade('s'));
      expect(com.identidade('s').split(':')[0]).toBe(outra.identidade('s').split(':')[0]);
      expect(sem.identidade('s')).toBe(com.identidade('s').split(':')[0]);
    });

    it('FIN-R3-14 (rodada 4): a resposta sem início e fim se completa pelos lançamentos DELA antes de juntar o arquivo', () => {
      const dezembroSemLimites: Resposta = { de: '', ate: '', saldo: '300,00', asof: '20261231', linhas: linhaSgml('20261215', '20,00', 'DEZ1', 'PIX DEZEMBRO') };
      for (const ordem of [[novembro, dezembroSemLimites], [dezembroSemLimites, novembro]])
        expect(lerOfx(arquivo(...ordem.map(resposta)))).toMatchObject({ periodoDe: '2026-11-01', periodoAte: '2026-12-15' });
    });

    // FIN-R3-08 (rodada 4): a retificação se LÊ (REPLACE e DELETE com o FITID original vão na linha) e o serviço aplica; só a
    // correção incompleta (sem o FITID original) ou com outra ação recusa o arquivo.
    it('FIN-R3-08: retificação do banco (CORRECTFITID / CORRECTACTION) — REPLACE e DELETE seguem na linha; a incompleta recusa', () => {
      const original = linhaSgml('20261105', '10,00', 'F1', 'PIX RECEBIDO');
      const substituto = linhaSgml('20261105', '12,00', 'F2', 'PIX RECEBIDO', '<CORRECTFITID>F1<CORRECTACTION>REPLACE');
      expect(lerOfx(Buffer.from(SGML(`${original}\n${substituto}`), 'latin1')).linhas.map((l) => [l.fitid, l.correcao ?? null])).toEqual([
        ['F1', null],
        ['F2', { de: 'F1', acao: 'REPLACE' }],
      ]);
      expect(lerOfx(Buffer.from(SGML(linhaSgml('20261105', '10,00', 'F3', 'X', '<CORRECTFITID>F1<CORRECTACTION>delete')), 'latin1')).linhas[0].correcao).toEqual({
        de: 'F1',
        acao: 'DELETE',
      });
      const xml = XML.replace('<FITID>A2</FITID>', '<FITID>A2</FITID><CORRECTFITID>A1</CORRECTFITID><CORRECTACTION>REPLACE</CORRECTACTION>');
      expect(lerOfx(Buffer.from(xml)).linhas[1].correcao).toEqual({ de: 'A1', acao: 'REPLACE' });
      // a correção que não dá para aplicar
      expect(motivo(SGML(linhaSgml('20261105', '10,00', 'F3', 'X', '<CORRECTACTION>REPLACE')))).toBe('retificacao');
      expect(motivo(SGML(linhaSgml('20261105', '10,00', 'F3', 'X', '<CORRECTFITID>F1<CORRECTACTION>MUDAR')))).toBe('retificacao');
      expect(motivo(SGML(original))).toBe('leu');
    });
  });
});
