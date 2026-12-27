// O EXTRATO NO FORMATO DO BANCO (OFX 1.0.2), uma conta por arquivo: o dia, o valor e a descrição de cada movimento. O Regem não guarda o arquivo
// que veio do banco, e este é outro: a descrição já está sem nome nem documento de ninguém, a conta vai só com os últimos números, e o saldo não
// vai, porque o Regem não sabe o de cada dia. O código de cada movimento é o do Regem: importar o mesmo mês de novo não repete nada.
import { dataNoFuso, horaNoFuso } from '../../common/data';
import type { ContaComMovimentos } from './fontes/extrato';

const CABECALHO = ['OFXHEADER:100', 'DATA:OFXSGML', 'VERSION:102', 'SECURITY:NONE', 'ENCODING:USASCII', 'CHARSET:1252', 'COMPRESSION:NONE', 'OLDFILEUID:NONE', 'NEWFILEUID:NONE', ''];

/** A letra que o formato não tem perde o acento, e o sinal que abriria uma marca vai como o código dele. */
const noOfx = (t: string): string =>
  [...t.normalize('NFC')].map((ch) => (/[\x20-\x7e\xa0-\xff]/.test(ch) ? ch : ch.normalize('NFD').replace(/[^\x20-\x7e]/g, '') || ' ')).join('')
    .replace(/\s+/g, ' ').trim().slice(0, 200)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const oDia = (dia: string): string => dia.replace(/-/g, '');
/** Meio-dia no relógio daqui: quem lê o extrato em outro fuso não muda o dia do movimento. */
const aoMeioDia = (dia: string): string => `${oDia(dia)}120000[-3:BRT]`;

export function extratoEmOfx(conta: ContaComMovimentos, periodo: { de: string; ate: string }, lidoEm: Date): Buffer {
  const movimentos = conta.movimentos.map((m) => [
    '<STMTTRN>', `<TRNTYPE>${m.centavos < 0 ? 'DEBIT' : 'CREDIT'}`, `<DTPOSTED>${aoMeioDia(m.dia)}`, `<TRNAMT>${(m.centavos / 100).toFixed(2)}`,
    `<FITID>${m.id.replace(/-/g, '')}`, `<MEMO>${noOfx(m.descricao) || 'Sem a descrição'}`, '</STMTTRN>',
  ].join('\r\n'));
  return Buffer.from([
    ...CABECALHO,
    '<OFX>', '<SIGNONMSGSRSV1>', '<SONRS>', '<STATUS>', '<CODE>0', '<SEVERITY>INFO', '</STATUS>', `<DTSERVER>${oDia(dataNoFuso(lidoEm))}${horaNoFuso(lidoEm).replace(':', '')}00[-3:BRT]`, '<LANGUAGE>POR',
    '</SONRS>', '</SIGNONMSGSRSV1>',
    '<BANKMSGSRSV1>', '<STMTTRNRS>', '<TRNUID>1', '<STATUS>', '<CODE>0', '<SEVERITY>INFO', '</STATUS>',
    '<STMTRS>', '<CURDEF>BRL', '<BANKACCTFROM>', `<BANKID>${noOfx(conta.banco).padStart(3, '0')}`, `<ACCTID>${noOfx(conta.final) || '0'}`, '<ACCTTYPE>CHECKING', '</BANKACCTFROM>',
    '<BANKTRANLIST>', `<DTSTART>${aoMeioDia(periodo.de)}`, `<DTEND>${aoMeioDia(periodo.ate)}`, ...movimentos, '</BANKTRANLIST>',
    '</STMTRS>', '</STMTTRNRS>', '</BANKMSGSRSV1>', '</OFX>', '',
  ].join('\r\n'), 'latin1');
}
