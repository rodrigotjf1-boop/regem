import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { salarioMinimoNaData } from '../../common/salario-minimo';
import { contratadoDaFicha } from '../vagas/vagas';
import { cpfMascarado, pixMascarado, primeiroNome } from './mascaras';
import { LIMITE_DA_ADMISSAO, tipoPelosBytes } from './arquivo-da-admissao';
import {
  codigoTemFormato,
  diaMes,
  eventoDoEnvio,
  hashDoCodigo,
  linkDaAdmissao,
  nomeDoVinculo,
  novoCodigo,
  partesDoLink,
} from './link-da-admissao';
import { dadosDoLink, IDADE_MINIMA } from './dados-do-link';
import {
  exigirQuemAdmite,
  horaDoSalario,
  horaNoiteMinima,
  itensDaPrevia,
  MSG_CI2,
  pedidoDoContratar,
  textoDoContratado,
  vinculoSugerido,
  type ContextoDoContratar,
} from './contratar';
import { mesmoPedido, paginaVencida, textoDosDados } from './admissao-publico.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// As regras puras da admissão (frente 2 da contratação): as máscaras, o tipo do arquivo pelos bytes, o link seguro, a
// conferência dos dados do link (cada campo pela régua do eSocial, com o CAMPO na recusa), o corpo do "Contratar", a prévia
// e o duplo toque do "Mandar tudo". Os CPFs são GERADOS aqui com o dígito certo (nenhum dado real no repositório).

/** Um CPF com os dígitos verificadores certos a partir de 9 números (gerado, nunca de uma pessoa). */
function cpfCom(base9: string): string {
  const d = base9.split('').map(Number);
  const dv = (n: number[]) => {
    let soma = 0;
    for (let i = 0; i < n.length; i++) soma += n[i] * (n.length + 1 - i);
    const r = (soma * 10) % 11;
    return r === 10 ? 0 : r;
  };
  const d1 = dv(d);
  const d2 = dv([...d, d1]);
  return `${base9}${d1}${d2}`;
}
const CPF1 = cpfCom('286174935');
const CPF2 = cpfCom('473920618');
const comPontos = (c: string) => `${c.slice(0, 3)}.${c.slice(3, 6)}.${c.slice(6, 9)}-${c.slice(9)}`;
const HOJE = '2026-12-18';

function corpoValido(extra: Record<string, any> = {}): Record<string, any> {
  return {
    cpf: comPontos(CPF1),
    nomeCivil: 'Carla Teste de Souza',
    nomeSocial: null,
    sexo: 'F',
    nascimento: '2000-05-10',
    racaCor: 3,
    grauInstr: '07',
    estadoCivil: null,
    paisNascimento: '105',
    paisNacionalidade: '105',
    endereco: {
      cep: '20000-000',
      logradouro: 'Rua Teste',
      numero: '10',
      complemento: '',
      bairro: 'Centro',
      cidade: 'Rio de Janeiro',
      codMunicipio: '3304557',
      uf: 'rj',
    },
    deficiencia: null,
    dependentes: [],
    pix: { tipo: 'cpf', chave: comPontos(CPF1), consentimento: true },
    vt: { quer: true, meios: ['ônibus', 'ônibus'] },
    termoImagem: false,
    ...extra,
  };
}

/** O campo da recusa (400 com `{ campo }`); falha o teste se não recusar. */
function campoDa(fn: () => unknown): string {
  try {
    fn();
  } catch (e: any) {
    expect(e).toBeInstanceOf(BadRequestException);
    const r = e.getResponse();
    expect(r.code).toBe('DADOS_INVALIDOS');
    return r.campo;
  }
  throw new Error('não recusou');
}
const campoDosDados = (corpo: unknown, vinculo: any = 'intermitente') => campoDa(() => dadosDoLink(corpo, vinculo, HOJE));
const comEndereco = (e: Record<string, any>) => corpoValido({ endereco: { ...corpoValido().endereco, ...e } });
const dep = (x: Record<string, any> = {}) => ({
  tipo: '03',
  nome: 'Lia Teste',
  nascimento: '2018-03-01',
  cpf: null,
  irrf: true,
  salarioFamilia: false,
  incapaz: false,
  ...x,
});

describe('admissão · máscaras', () => {
  it('o CPF só com os 6 do meio; sem 11 dígitos, nulo', () => {
    expect(cpfMascarado(CPF1)).toBe(`***.${CPF1.slice(3, 6)}.${CPF1.slice(6, 9)}-**`);
    expect(cpfMascarado(comPontos(CPF1))).toBe(cpfMascarado(CPF1));
    expect(cpfMascarado('123')).toBeNull();
    expect(cpfMascarado(null)).toBeNull();
  });

  it('a chave Pix pelo tipo, sem nunca o valor inteiro', () => {
    expect(pixMascarado('celular', '21900000001')).toBe('(21) 9****-0001');
    expect(pixMascarado('celular', '5521900000001')).toBe('(21) 9****-0001');
    expect(pixMascarado('email', 'ana.teste@exemplo.test')).toBe('ana***@***.test');
    expect(pixMascarado('cpf', CPF1)).toBe(cpfMascarado(CPF1));
    expect(pixMascarado('aleatoria', '123e4567-e89b-12d3-a456-426614174000')).toBe('****4000');
    expect(pixMascarado(null, 'x')).toBeNull();
    expect(pixMascarado('cpf', '')).toBeNull();
  });

  it('o primeiro nome', () => {
    expect(primeiroNome('  Carla   Teste ')).toBe('Carla');
    expect(primeiroNome('')).toBeNull();
    expect(primeiroNome(null)).toBeNull();
  });
});

describe('admissão · o tipo do arquivo pelos bytes', () => {
  it('JPEG, PNG, WebP e PDF pela assinatura; o resto, nulo', () => {
    expect(tipoPelosBytes(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00]))).toBe('image/jpeg');
    expect(tipoPelosBytes(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]))).toBe('image/png');
    expect(tipoPelosBytes(Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBPVP8 ')]))).toBe('image/webp');
    expect(tipoPelosBytes(Buffer.from('%PDF-1.7\n'))).toBe('application/pdf');
    // O nome ".jpg" não conta: um texto com a extensão trocada é recusado.
    expect(tipoPelosBytes(Buffer.from('isto não é uma foto'))).toBeNull();
    expect(tipoPelosBytes(Buffer.from('RIFF0000WAVE'))).toBeNull();
    expect(tipoPelosBytes(Buffer.from([0xff, 0xd8]))).toBeNull();
    expect(tipoPelosBytes(null)).toBeNull();
    expect(LIMITE_DA_ADMISSAO).toBe(5 * 1024 * 1024);
  });
});

describe('admissão · o link seguro', () => {
  it('o código tem 32 letras base64url; o banco guarda só o sha-256; outro formato nem consulta', () => {
    const c = novoCodigo();
    expect(codigoTemFormato(c)).toBe(true);
    expect(c).toHaveLength(32);
    expect(novoCodigo()).not.toBe(c);
    expect(hashDoCodigo(c)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashDoCodigo(c)).toBe(hashDoCodigo(c));
    for (const ruim of ['', 'curto', `${c}x`, `${c.slice(0, 31)}!`, 123, null, undefined, '../../a'.padEnd(32, 'a')])
      expect(codigoTemFormato(ruim)).toBe(false);
  });

  it('o endereço é o da página pública do app', () => {
    const antes = process.env.APP_URL;
    process.env.APP_URL = 'https://app.exemplo.test/';
    try {
      expect(linkDaAdmissao('A'.repeat(32))).toBe(`https://app.exemplo.test/a/${'A'.repeat(32)}`);
    } finally {
      if (antes === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = antes;
    }
  });

  it('as 3 partes da mensagem: o intermitente pede a chave Pix, a CLT não; nunca CPF nem documento', () => {
    const venceEm = new Date('2027-01-27T15:00:00Z');
    const inter = partesDoLink({ primeiroNome: 'Carla', loja: 'Burger da Praça', funcao: 'Auxiliar de cozinha', vinculo: 'intermitente', venceEm, link: 'https://x.test/a/abc' });
    expect(inter).toHaveLength(3);
    expect(inter[0].texto).toBe('Boa notícia, Carla! A Burger da Praça vai contratar você como auxiliar de cozinha, no contrato intermitente.');
    expect(inter[1]).toEqual({
      texto: 'Para a admissão, mande seus dados, um documento com foto e a sua chave Pix por este link seguro. Ele vale até 27/01:',
      link: { url: 'https://x.test/a/abc', rotulo: 'Abrir o link seguro' },
    });
    expect(inter[2].texto).toBe('Por segurança, não mande documento, CPF nem foto por aqui: só pelo link.');
    const clt = partesDoLink({ primeiroNome: null, loja: 'Burger da Praça', funcao: '', vinculo: 'clt_12x36', venceEm, link: 'https://x.test/a/abc' });
    expect(clt[0].texto).toBe('Boa notícia! A Burger da Praça vai contratar você como colaborador, no contrato CLT 12x36.');
    expect(clt[1].texto).not.toContain('Pix');
    expect(nomeDoVinculo('clt_5x2')).toBe('CLT 5x2');
    expect(diaMes(new Date('2027-01-01T02:00:00Z'))).toBe('31/12'); // o dia no fuso da operação
  });

  it('cada resultado do envio vira uma linha do histórico sem o telefone', () => {
    expect(eventoDoEnvio('enviado', 'Carla')).toBe('Link seguro mandado ao WhatsApp de Carla');
    expect(eventoDoEnvio('fora_da_janela', 'Carla')).toContain('nas últimas 24 horas');
    expect(eventoDoEnvio('equipe_na_conversa', 'Carla')).toContain('a equipe está na conversa');
    expect(eventoDoEnvio('sem_telefone', 'Carla')).toBe('O link não saiu: a ficha não tem um celular que sirva.');
    expect(eventoDoEnvio('falhou', 'Carla')).toContain('não respondeu');
  });
});

describe('admissão · os dados do link (V158: só os campos da página, cada um pela régua do eSocial)', () => {
  it('o corpo bom sai normalizado (CPF em dígitos, CEP sem traço, UF maiúscula, vazio = nulo, meios sem repetir)', () => {
    const d = dadosDoLink(corpoValido(), 'intermitente', HOJE);
    expect(d).toEqual({
      cpf: CPF1,
      pis: null,
      nomeCivil: 'Carla Teste de Souza',
      nomeSocial: null,
      sexo: 'F',
      nascimento: '2000-05-10',
      racaCor: 3,
      grauInstr: '07',
      estadoCivil: null,
      paisNascimento: '105',
      paisNacionalidade: '105',
      endereco: { cep: '20000000', logradouro: 'Rua Teste', numero: '10', complemento: null, bairro: 'Centro', cidade: 'Rio de Janeiro', codMunicipio: '3304557', uf: 'RJ' },
      deficiencia: {},
      dependentes: [],
      pix: { tipo: 'cpf', chave: CPF1 },
      vt: { quer: true, meios: ['ônibus'] },
      termoImagem: false,
    });
  });

  it('o campo que a página não manda é recusado com o nome — no topo e dentro de cada parte', () => {
    expect(campoDosDados(corpoValido({ salario: 1 }))).toBe('salario');
    expect(campoDosDados(comEndereco({ pais: 'BR' }))).toBe('endereco.pais');
    expect(campoDosDados(corpoValido({ pix: { tipo: 'cpf', chave: CPF1, consentimento: true, banco: '001' } }))).toBe('pix.banco');
    expect(campoDosDados(corpoValido({ vt: { quer: false, valor: 10 } }))).toBe('vt.valor');
    expect(campoDosDados(corpoValido({ dependentes: [dep({ parentesco: 'filha' })] }))).toBe('dependentes.0.parentesco');
    expect(campoDosDados(corpoValido({ deficiencia: { fisica: true, grau: 2 } }))).toBe('deficiencia.grau');
    expect(campoDosDados('texto')).toBe('');
    expect(campoDosDados([])).toBe('');
  });

  it('o CPF, o nome, o sexo e o nascimento', () => {
    expect(campoDosDados(corpoValido({ cpf: '111.111.111-11' }))).toBe('cpf');
    expect(campoDosDados(corpoValido({ cpf: `${CPF1.slice(0, 10)}${(Number(CPF1[10]) + 1) % 10}` }))).toBe('cpf');
    expect(campoDosDados(corpoValido({ cpf: `${CPF1}a` }))).toBe('cpf');
    expect(campoDosDados(corpoValido({ cpf: Number(CPF1) }))).toBe('cpf');
    expect(campoDosDados(corpoValido({ nomeCivil: ' ' }))).toBe('nomeCivil');
    expect(campoDosDados(corpoValido({ nomeCivil: 'A' }))).toBe('nomeCivil');
    expect(campoDosDados(corpoValido({ nomeCivil: 'A'.repeat(71) }))).toBe('nomeCivil');
    expect(campoDosDados(corpoValido({ nomeSocial: 'B' }))).toBe('nomeSocial');
    expect(dadosDoLink(corpoValido({ nomeSocial: '  Cacá   Teste ' }), 'intermitente', HOJE).nomeSocial).toBe('Cacá Teste');
    expect(campoDosDados(corpoValido({ sexo: 'outro' }))).toBe('sexo');
    expect(campoDosDados(corpoValido({ nascimento: '2000-02-30' }))).toBe('nascimento');
    expect(campoDosDados(corpoValido({ nascimento: '10/05/2000' }))).toBe('nascimento');
    expect(campoDosDados(corpoValido({ nascimento: '1899-12-31' }))).toBe('nascimento');
    expect(campoDosDados(corpoValido({ nascimento: '2026-12-19' }))).toBe('nascimento');
  });

  it('o PIS (frente 3): opcional; com os pontos e o traço grava os 11 dígitos; o dígito errado ou texto que não é número, recusado', () => {
    expect(dadosDoLink(corpoValido({ pis: '123.45678.90-0' }), 'intermitente', HOJE).pis).toBe('12345678900');
    expect(dadosDoLink(corpoValido({ pis: ' 100 000 000 08 ' }), 'intermitente', HOJE).pis).toBe('10000000008');
    expect(dadosDoLink(corpoValido({ pis: '' }), 'intermitente', HOJE).pis).toBeNull();
    expect(dadosDoLink(corpoValido({ pis: null, pix: undefined }), 'clt_5x2', HOJE).pis).toBeNull();
    expect(campoDosDados(corpoValido({ pis: '10000000007' }))).toBe('pis');
    expect(campoDosDados(corpoValido({ pis: '11111111111' }))).toBe('pis');
    expect(campoDosDados(corpoValido({ pis: '1234567890a0' }))).toBe('pis');
    expect(campoDosDados(corpoValido({ pis: 12345678900 }))).toBe('pis');
    try {
      dadosDoLink(corpoValido({ pis: '10000000007' }), 'intermitente', HOJE);
      throw new Error('não recusou');
    } catch (e: any) {
      expect(e.getResponse()).toEqual({ message: 'PIS inválido: confira os 11 números.', campo: 'pis', code: 'DADOS_INVALIDOS' });
    }
  });

  it('o PIS obrigatório (o relógio REP-C da Portaria 1.510 na loja): sem ele, recusado com o campo; com ele, passa', () => {
    const obrigatorio = (corpo: unknown) => campoDa(() => dadosDoLink(corpo, 'intermitente', HOJE, { pisObrigatorio: true }));
    expect(obrigatorio(corpoValido())).toBe('pis');
    expect(obrigatorio(corpoValido({ pis: '  ' }))).toBe('pis');
    try {
      dadosDoLink(corpoValido({ pis: null }), 'intermitente', HOJE, { pisObrigatorio: true });
      throw new Error('não recusou');
    } catch (e: any) {
      expect(e.getResponse()).toEqual({ message: 'Informe o PIS: o relógio desta loja pede.', campo: 'pis', code: 'DADOS_INVALIDOS' });
    }
    expect(dadosDoLink(corpoValido({ pis: '12345678900' }), 'intermitente', HOJE, { pisObrigatorio: true }).pis).toBe('12345678900');
  });

  it('menos de 16 anos é recusado (CF, art. 7º, XXXIII); quem faz 16 hoje passa', () => {
    expect(IDADE_MINIMA).toBe(16);
    try {
      dadosDoLink(corpoValido({ nascimento: '2010-12-19' }), 'intermitente', HOJE);
      throw new Error('não recusou');
    } catch (e: any) {
      expect(e.getResponse()).toEqual({ message: 'A loja não pode contratar quem tem menos de 16 anos.', campo: 'nascimento', code: 'DADOS_INVALIDOS' });
    }
    expect(dadosDoLink(corpoValido({ nascimento: '2010-12-18' }), 'intermitente', HOJE).nascimento).toBe('2010-12-18');
  });

  it('raça/cor, escolaridade, estado civil e país pelos códigos do eSocial', () => {
    expect(campoDosDados(corpoValido({ racaCor: '3' }))).toBe('racaCor');
    expect(campoDosDados(corpoValido({ racaCor: 6 }))).toBe('racaCor');
    expect(campoDosDados(corpoValido({ racaCor: 2.5 }))).toBe('racaCor');
    expect(campoDosDados(corpoValido({ grauInstr: '13' }))).toBe('grauInstr');
    expect(campoDosDados(corpoValido({ grauInstr: 7 }))).toBe('grauInstr');
    expect(dadosDoLink(corpoValido({ grauInstr: '12' }), 'intermitente', HOJE).grauInstr).toBe('12');
    expect(campoDosDados(corpoValido({ estadoCivil: 6 }))).toBe('estadoCivil');
    expect(campoDosDados(corpoValido({ estadoCivil: '2' }))).toBe('estadoCivil');
    expect(dadosDoLink(corpoValido({ estadoCivil: 2 }), 'intermitente', HOJE).estadoCivil).toBe(2);
    expect(campoDosDados(corpoValido({ paisNascimento: '106' }))).toBe('paisNascimento');
    expect(campoDosDados(corpoValido({ paisNacionalidade: undefined }))).toBe('paisNacionalidade');
  });

  it('o endereço: o CEP com 8 números e a cidade achada por ele (o código do IBGE), a UF da lista', () => {
    expect(campoDosDados(corpoValido({ endereco: null }))).toBe('endereco');
    expect(campoDosDados(comEndereco({ cep: '2000-000' }))).toBe('endereco.cep');
    expect(campoDosDados(comEndereco({ codMunicipio: '' }))).toBe('endereco.cep');
    expect(campoDosDados(comEndereco({ codMunicipio: '330455' }))).toBe('endereco.cep');
    expect(campoDosDados(comEndereco({ uf: 'XX' }))).toBe('endereco.uf');
    expect(campoDosDados(comEndereco({ logradouro: '' }))).toBe('endereco.logradouro');
    expect(campoDosDados(comEndereco({ numero: '12345678901' }))).toBe('endereco.numero');
    expect(campoDosDados(comEndereco({ cidade: 12 }))).toBe('endereco.cidade');
    // O caractere de controle vira espaço e some.
    expect(dadosDoLink(comEndereco({ logradouro: 'Rua\u0000 Teste\n' }), 'intermitente', HOJE).endereco.logradouro).toBe('Rua Teste');
  });

  it('a deficiência: "não tenho" = {}; tem = pelo menos um tipo marcado', () => {
    expect(dadosDoLink(corpoValido({ deficiencia: {} }), 'intermitente', HOJE).deficiencia).toEqual({});
    expect(campoDosDados(corpoValido({ deficiencia: { fisica: false } }))).toBe('deficiencia');
    expect(campoDosDados(corpoValido({ deficiencia: { visual: 'sim' } }))).toBe('deficiencia.visual');
    expect(campoDosDados(corpoValido({ deficiencia: 'sim' }))).toBe('deficiencia');
    expect(dadosDoLink(corpoValido({ deficiencia: { visual: true, observacao: '  baixa   visão ' } }), 'intermitente', HOJE).deficiencia).toEqual({
      fisica: false,
      visual: true,
      auditiva: false,
      mental: false,
      intelectual: false,
      reabilitado: false,
      observacao: 'baixa visão',
    });
  });

  it('os dependentes: só os tipos conferidos (01, 03, 99), a descrição só no 99, o CPF opcional e conferido', () => {
    expect(dadosDoLink(corpoValido({ dependentes: [dep()] }), 'intermitente', HOJE).dependentes).toEqual([
      { tipo: '03', nome: 'Lia Teste', nascimento: '2018-03-01', cpf: null, irrf: true, salarioFamilia: false, incapaz: false },
    ]);
    expect(campoDosDados(corpoValido({ dependentes: [dep(), dep({ tipo: '02' })] }))).toBe('dependentes.1.tipo');
    expect(campoDosDados(corpoValido({ dependentes: [dep({ tipo: '99' })] }))).toBe('dependentes.0.descricao');
    expect(campoDosDados(corpoValido({ dependentes: [dep({ descricao: 'Sobrinha' })] }))).toBe('dependentes.0.descricao');
    expect(dadosDoLink(corpoValido({ dependentes: [dep({ tipo: '99', descricao: 'Sobrinha' })] }), 'intermitente', HOJE).dependentes[0].descricao).toBe('Sobrinha');
    expect(campoDosDados(corpoValido({ dependentes: [dep({ irrf: undefined })] }))).toBe('dependentes.0.irrf');
    expect(campoDosDados(corpoValido({ dependentes: [dep({ cpf: '123' })] }))).toBe('dependentes.0.cpf');
    expect(dadosDoLink(corpoValido({ dependentes: [dep({ cpf: comPontos(CPF2) })] }), 'intermitente', HOJE).dependentes[0].cpf).toBe(CPF2);
    expect(campoDosDados(corpoValido({ dependentes: [dep({ nascimento: '2027-01-01' })] }))).toBe('dependentes.0.nascimento');
    expect(campoDosDados(corpoValido({ dependentes: {} }))).toBe('dependentes');
    expect(campoDosDados(corpoValido({ dependentes: Array.from({ length: 100 }, () => dep()) }))).toBe('dependentes');
  });

  it('a chave Pix: obrigatória no intermitente, fora na CLT; a de CPF tem de ser o CPF da pessoa', () => {
    expect(dadosDoLink(corpoValido({ pix: undefined }), 'clt_5x2', HOJE).pix).toBeNull();
    expect(campoDosDados(corpoValido(), 'clt_12x36')).toBe('pix');
    expect(campoDosDados(corpoValido({ pix: undefined }))).toBe('pix');
    expect(campoDosDados(corpoValido({ pix: { tipo: 'cpf', chave: CPF1, consentimento: false } }))).toBe('pix.consentimento');
    expect(campoDosDados(corpoValido({ pix: { tipo: 'cpf', chave: '', consentimento: true } }))).toBe('pix.chave');
    try {
      dadosDoLink(corpoValido({ pix: { tipo: 'cpf', chave: CPF2, consentimento: true } }), 'intermitente', HOJE);
      throw new Error('não recusou');
    } catch (e: any) {
      expect(e.getResponse()).toMatchObject({ campo: 'pix.chave', message: 'A chave tem de ser do seu CPF.' });
    }
    const pix = (tipo: string, chave: string) => dadosDoLink(corpoValido({ pix: { tipo, chave, consentimento: true } }), 'intermitente', HOJE).pix;
    expect(pix('celular', '+55 (21) 90000-0001')).toEqual({ tipo: 'celular', chave: '21900000001' });
    expect(campoDosDados(corpoValido({ pix: { tipo: 'celular', chave: '(21) 3333-0000', consentimento: true } }))).toBe('pix.chave');
    expect(pix('email', 'Ana.Teste@Exemplo.test')).toEqual({ tipo: 'email', chave: 'ana.teste@exemplo.test' });
    expect(campoDosDados(corpoValido({ pix: { tipo: 'email', chave: 'ana@', consentimento: true } }))).toBe('pix.chave');
    expect(pix('aleatoria', '123E4567-E89B-12D3-A456-426614174000')).toEqual({ tipo: 'aleatoria', chave: '123e4567-e89b-12d3-a456-426614174000' });
    expect(campoDosDados(corpoValido({ pix: { tipo: 'aleatoria', chave: 'abc', consentimento: true } }))).toBe('pix.chave');
    expect(campoDosDados(corpoValido({ pix: { tipo: 'telefone', chave: '21900000001', consentimento: true } }))).toBe('pix.tipo');
  });

  it('o vale-transporte e o termo de imagem', () => {
    expect(campoDosDados(corpoValido({ vt: undefined }))).toBe('vt');
    expect(campoDosDados(corpoValido({ vt: { quer: 'sim' } }))).toBe('vt.quer');
    expect(campoDosDados(corpoValido({ vt: { quer: true, meios: [] } }))).toBe('vt.meios');
    expect(campoDosDados(corpoValido({ vt: { quer: true, meios: ['uber'] } }))).toBe('vt.meios');
    expect(dadosDoLink(corpoValido({ vt: { quer: false, meios: ['ônibus'] } }), 'intermitente', HOJE).vt).toEqual({ quer: false, meios: [] });
    expect(campoDosDados(corpoValido({ termoImagem: undefined }))).toBe('termoImagem');
    expect(campoDosDados(corpoValido({ termoImagem: 'sim' }))).toBe('termoImagem');
  });

  it('a condução de quem quer o vale: as quatro respostas, cada uma da lista dela; quem não quer não a leva', () => {
    const CONDUCAO = { tempo: '30_60', conducoes: 2, gastoCentavos: 1120, volta: 'tem' };
    const vt = (conducao: unknown, quer = true) => corpoValido({ vt: { quer, meios: quer ? ['ônibus'] : [], conducao } });
    expect(dadosDoLink(vt(CONDUCAO), 'intermitente', HOJE).vt).toEqual({ quer: true, meios: ['ônibus'], conducao: CONDUCAO });
    expect(dadosDoLink(vt(CONDUCAO, false), 'intermitente', HOJE).vt).toEqual({ quer: false, meios: [] });
    // Sem ela, o envio segue: a loja completa em Pessoas › Contratação › Vale-transporte.
    for (const nada of [undefined, null]) expect(dadosDoLink(vt(nada), 'intermitente', HOJE).vt).toEqual({ quer: true, meios: ['ônibus'] });
    const errados: [string, unknown][] = [
      ['tempo', 'uma hora'], ['tempo', undefined], ['conducoes', 0], ['conducoes', 5], ['conducoes', '2'], ['conducoes', 1.5], ['gastoCentavos', 0], ['gastoCentavos', -10], ['gastoCentavos', 50_001],
      ['gastoCentavos', 11.2], ['gastoCentavos', 'R$ 10'], ['volta', true], ['bairro', 'Centro'],
    ];
    for (const [campo, valor] of errados) expect(campoDosDados(vt({ ...CONDUCAO, [campo]: valor }))).toBe(`vt.conducao.${campo}`);
    expect(campoDosDados(vt('de ônibus'))).toBe('vt.conducao');
  });
});

describe('admissão · o "Contratar" (o corpo, quem pode e a prévia)', () => {
  const gerente = (permissoes: Record<string, boolean> = {}) => ({ tenantId: 't', categoria: 'gerente', permissoes }) as any;

  it('só o presidente ou o gerente com "Admissões"; a supervisão nunca', () => {
    expect(() => exigirQuemAdmite({ categoria: 'presidente' } as any)).not.toThrow();
    expect(() => exigirQuemAdmite(gerente({ admissoes: true }))).not.toThrow();
    expect(() => exigirQuemAdmite(gerente({ candidatos: true, cadastros: true }))).toThrow(ForbiddenException);
    expect(() => exigirQuemAdmite({ categoria: 'supervisao', permissoes: { admissoes: true } } as any)).toThrow(ForbiddenException);
  });

  it('o corpo: o vínculo; no intermitente as duas horas em centavos inteiros; na CLT sem hora; nada além disso', () => {
    const campo = (dto: unknown, op?: any) => {
      try {
        pedidoDoContratar(dto, op);
      } catch (e: any) {
        expect(e).toBeInstanceOf(BadRequestException);
        const r = e.getResponse();
        return typeof r === 'object' ? r.campo ?? '(sem campo)' : '(sem campo)';
      }
      return 'passou';
    };
    expect(pedidoDoContratar({ vinculo: 'intermitente', horaDiaCentavos: 2500, horaNoiteCentavos: 3000 })).toEqual({
      vinculo: 'intermitente',
      horaDiaCentavos: 2500,
      horaNoiteCentavos: 3000,
    });
    expect(pedidoDoContratar({ vinculo: 'clt_5x2' })).toEqual({ vinculo: 'clt_5x2', horaDiaCentavos: null, horaNoiteCentavos: null });
    expect(campo(null)).toBe('(sem campo)');
    expect(campo({})).toBe('vinculo');
    expect(campo({ vinculo: 'diarista' })).toBe('vinculo');
    expect(campo({ vinculo: 'intermitente' })).toBe('horaDiaCentavos');
    expect(campo({ vinculo: 'intermitente', horaDiaCentavos: 2500 })).toBe('horaNoiteCentavos');
    expect(campo({ vinculo: 'intermitente', horaDiaCentavos: 25.5, horaNoiteCentavos: 3000 })).toBe('horaDiaCentavos');
    expect(campo({ vinculo: 'intermitente', horaDiaCentavos: '2500', horaNoiteCentavos: 3000 })).toBe('horaDiaCentavos');
    expect(campo({ vinculo: 'intermitente', horaDiaCentavos: 0, horaNoiteCentavos: 3000 })).toBe('horaDiaCentavos');
    expect(campo({ vinculo: 'intermitente', horaDiaCentavos: -10, horaNoiteCentavos: 3000 })).toBe('horaDiaCentavos');
    expect(campo({ vinculo: 'intermitente', horaDiaCentavos: 2500, horaNoiteCentavos: 1_000_001 })).toBe('horaNoiteCentavos');
    expect(campo({ vinculo: 'clt_12x36', horaDiaCentavos: 2500 })).toBe('horaDiaCentavos');
    expect(campo({ vinculo: 'clt_12x36', salario: 1 })).toBe('salario');
    expect(campo({ vinculo: 'clt_12x36', candidatoId: '00000000-0000-4000-8000-000000000000' })).toBe('candidatoId');
    // A prévia: o candidato vai junto e as horas podem faltar.
    const id = '00000000-0000-4000-8000-000000000000';
    expect(pedidoDoContratar({ vinculo: 'intermitente', candidatoId: id }, { comCandidato: true, horasOpcionais: true })).toEqual({
      vinculo: 'intermitente',
      horaDiaCentavos: null,
      horaNoiteCentavos: null,
      candidatoId: id,
    });
    expect(campo({ vinculo: 'intermitente', candidatoId: 'x' }, { comCandidato: true, horasOpcionais: true })).toBe('candidatoId');
  });

  it('a hora de noite mínima é a de dia com 20% a mais, arredondada para cima; a hora do salário, ao centavo mais próximo', () => {
    expect(horaNoiteMinima(2500)).toBe(3000);
    expect(horaNoiteMinima(2501)).toBe(3002);
    expect(horaNoiteMinima(1)).toBe(2);
    expect(horaDoSalario(162_100, 220)).toBe(737);
    expect(horaDoSalario(210_000, 220)).toBe(955);
  });

  const ctx = (extra: Partial<ContextoDoContratar> = {}): ContextoDoContratar => ({
    hoje: HOJE,
    divisor: 220,
    funcaoId: 'f1',
    funcaoNome: 'Auxiliar de cozinha',
    piso: null,
    colega: null,
    vaga: null,
    acordo: null,
    clt: false,
    atrasados: [],
    idadeTrava: false,
    vagaPede18: false,
    jornada: {} as any,
    ...extra,
  });
  const porCodigo = (itens: Array<{ codigo: string; ok: boolean }>) => Object.fromEntries(itens.map((i) => [i.codigo, i.ok]));

  it('a prévia do intermitente: a hora da noite, o piso (ou o salário mínimo) e os colegas', () => {
    const minimoHora = horaDoSalario(salarioMinimoNaData(HOJE).centavos, 220);
    const p = { vinculo: 'intermitente' as const, horaDiaCentavos: minimoHora, horaNoiteCentavos: horaNoiteMinima(minimoHora) };
    expect(porCodigo(itensDaPrevia(ctx(), p, false))).toEqual({ hora_noite: true, piso: true, colegas: true });
    expect(itensDaPrevia(ctx(), p, false).find((i) => i.codigo === 'piso')!.detalhe).toContain('o salário mínimo');
    // A hora da noite um centavo abaixo dos 20%.
    expect(porCodigo(itensDaPrevia(ctx(), { ...p, horaNoiteCentavos: horaNoiteMinima(minimoHora) - 1 }, false)).hora_noite).toBe(false);
    // Um centavo abaixo do piso da função.
    const piso = { centavos: 220_000, fonte: 'Convenção da categoria 2026' };
    const pisoHora = horaDoSalario(220_000, 220);
    const r = itensDaPrevia(ctx({ piso }), { ...p, horaDiaCentavos: pisoHora - 1, horaNoiteCentavos: 99_999 }, false);
    expect(porCodigo(r).piso).toBe(false);
    expect(r.find((i) => i.codigo === 'piso')!.detalhe).toContain('Convenção da categoria 2026');
    expect(porCodigo(itensDaPrevia(ctx({ piso }), { ...p, horaDiaCentavos: pisoHora, horaNoiteCentavos: 99_999 }, false)).piso).toBe(true);
    // O colega da mesma função com a hora maior.
    const colega = { nome: 'Bia Teste', funcao: 'Auxiliar de cozinha', horaCentavos: 2600 };
    const c1 = itensDaPrevia(ctx({ colega }), { vinculo: 'intermitente', horaDiaCentavos: 2599, horaNoiteCentavos: 4000 }, false);
    expect(porCodigo(c1).colegas).toBe(false);
    expect(c1.find((i) => i.codigo === 'colegas')!.detalhe).toContain('CLT, art. 452-A');
    expect(porCodigo(itensDaPrevia(ctx({ colega }), { vinculo: 'intermitente', horaDiaCentavos: 2600, horaNoiteCentavos: 4000 }, false)).colegas).toBe(true);
    // A função que não casa: os colegas ficam sem comparação (✓ com o motivo).
    expect(itensDaPrevia(ctx({ funcaoId: null }), p, false).find((i) => i.codigo === 'colegas')!.detalhe).toContain('não casa');
  });

  it('o salário mínimo é o do dia da contratação, e o piso do ano anterior não passa por cima dele', () => {
    const p = (horaDiaCentavos: number) => ({ vinculo: 'intermitente' as const, horaDiaCentavos, horaNoiteCentavos: 99_999 });
    const em2027 = { hoje: '2027-01-02', divisor: 210 };
    const daPrevia = (extra: Partial<ContextoDoContratar>, hora: number) => itensDaPrevia(ctx(extra), p(hora), false).find((i) => i.codigo === 'piso')!;
    // R$ 1.743,00 ÷ 210 = R$ 8,30; em dezembro, R$ 1.621,00 ÷ 210 = R$ 7,72.
    expect(daPrevia({ hoje: '2026-12-31', divisor: 210 }, 772).ok).toBe(true);
    expect(daPrevia(em2027, 829)).toMatchObject({ ok: false });
    expect(daPrevia(em2027, 830)).toMatchObject({ ok: true });
    const piso = { centavos: 163_721, fonte: 'Convenção da categoria 2026' };
    expect(daPrevia({ ...em2027, piso }, 800)).toMatchObject({ ok: false });
    expect(daPrevia({ ...em2027, piso }, 830).detalhe).toBe(
      'R$ 8,30 a hora: o salário mínimo, R$ 1.743,00 por mês (o piso cadastrado, R$ 1.637,21, ficou abaixo dele), dividido por 210.',
    );
  });

  it('a vaga CLT aberta em dezembro com o salário abaixo do mínimo de janeiro não contrata', () => {
    const vaga = { id: 'v1', escala: '5x2' as const, salarioMesCentavos: 170_000, entrada: '10:00', saida: '19:00', funcaoId: 'f1', funcaoNome: 'Atendente', conferencia: [] };
    const p = { vinculo: 'clt_5x2' as const, horaDiaCentavos: null, horaNoiteCentavos: null };
    expect(porCodigo(itensDaPrevia(ctx({ clt: true, vaga }), p, false))).toEqual({ vaga: true });
    const r = itensDaPrevia(ctx({ clt: true, vaga, hoje: '2027-01-02' }), p, false);
    expect(porCodigo(r)).toEqual({ vaga: true, salario_minimo: false });
    expect(r[1].detalhe).toBe('R$ 1.700,00 por mês, e o salário mínimo é R$ 1.743,00. Abra a vaga de novo pela Escala com o salário corrigido.');
  });

  it('a CI-2, o servidor atrasado e a trava dos 18 anos entram como ✕', () => {
    const p = { vinculo: 'intermitente' as const, horaDiaCentavos: 3000, horaNoiteCentavos: 3600 };
    const r = itensDaPrevia(ctx({ atrasados: [{ id: 'e', nome: 'Servidor do balcão', versao: '1.30.21', vistoEm: null, pronto: false }], idadeTrava: true }), p, true);
    expect(r[0]).toMatchObject({ codigo: 'ci2', ok: false });
    expect(r[0].detalhe).toContain(MSG_CI2);
    expect(r.find((i) => i.codigo === 'servidor')).toMatchObject({ ok: false });
    expect(r.find((i) => i.codigo === 'servidor')!.detalhe).toContain('1.30.22');
    expect(r.at(-1)).toMatchObject({ codigo: 'idade', ok: false });
  });

  it('a prévia da CLT: a vaga aberta; na 12x36 o acordo; na 5x2 o turno de 8 h e o domingo da conferência da vaga', () => {
    const vaga = {
      id: 'v1',
      escala: '12x36' as const,
      salarioMesCentavos: 210_000,
      entrada: '07:00',
      saida: '19:00',
      funcaoId: 'f1',
      funcaoNome: 'Auxiliar de cozinha',
      conferencia: [],
    };
    const p12 = { vinculo: 'clt_12x36' as const, horaDiaCentavos: null, horaNoiteCentavos: null };
    expect(porCodigo(itensDaPrevia(ctx({ clt: true }), p12, false))).toEqual({ vaga: false, acordo: false });
    expect(itensDaPrevia(ctx({ clt: true }), p12, false)[0].detalhe).toContain('abra a vaga pela Escala');
    const ok = itensDaPrevia(ctx({ clt: true, vaga, acordo: { tipo: 'convencao', enviadoEm: '01/12/2026' } }), p12, false);
    expect(porCodigo(ok)).toEqual({ vaga: true, acordo: true });
    expect(ok[0].detalhe).toBe('Auxiliar de cozinha, 12x36, R$ 2.100,00 por mês, das 07:00 às 19:00.');
    const v5 = {
      ...vaga,
      escala: '5x2' as const,
      conferencia: [
        { codigo: 'turno_8h', ok: false, titulo: 'Turno acima de 8 h', detalhe: 'O turno passa de 8 h.' },
        { codigo: 'domingo', tipo: 'erro', titulo: 'Domingo', detalhe: 'Folga no domingo.' },
        { codigo: 'piso', ok: true, titulo: 'Piso', detalhe: '—' },
      ],
    };
    const r5 = itensDaPrevia(ctx({ clt: true, vaga: v5 }), { vinculo: 'clt_5x2', horaDiaCentavos: null, horaNoiteCentavos: null }, false);
    expect(porCodigo(r5)).toEqual({ vaga: true, turno_8h: false, domingo: false });
  });

  it('o vínculo sugerido pela decisão e o texto do histórico', () => {
    expect(vinculoSugerido('clt_5x2')).toBe('clt_5x2');
    expect(vinculoSugerido('nao_seguir')).toBe('intermitente');
    expect(vinculoSugerido(null)).toBe('intermitente');
    expect(textoDoContratado('Ana Gerente', 'intermitente', 2500, null)).toBe('Ana Gerente contratou: intermitente, R$ 25,00 a hora');
    expect(textoDoContratado('', 'clt_5x2', null, 210_000)).toBe('A loja contratou: CLT 5x2, R$ 2.100,00 por mês');
  });

  it('o vínculo pedido manda sobre a decisão e o tipo da vaga da ficha (o intermitente tem a jornada horista)', () => {
    const ficha = { nome: ' Carla Teste ', telefone: '(21) 3333-0001', funcoes: ['chapeiro'], tipo_vaga: 'fixa', escala: '12x36', decisao: 'clt_12x36' };
    const paginas = [{ codigo: 'chapeiro', nome: 'Chapeiro(a)' }] as any;
    const lojas = [{ id: 'f9', nome: 'Chapeiro' }];
    expect(contratadoDaFicha(ficha, paginas, lojas, 'intermitente')).toMatchObject({ nome: 'Carla Teste', vinculo: 'intermitente', jornadaTipo: 'horista', funcaoId: 'f9' });
    expect(contratadoDaFicha(ficha, paginas, lojas, 'clt_5x2')).toMatchObject({ vinculo: 'clt', jornadaTipo: '5x2' });
    expect(contratadoDaFicha(ficha, paginas, lojas, 'clt_12x36')).toMatchObject({ vinculo: 'clt', jornadaTipo: '12x36' });
    // Sem o vínculo pedido: como na frente 1 (a decisão manda).
    expect(contratadoDaFicha(ficha, paginas, lojas)).toMatchObject({ vinculo: 'clt', jornadaTipo: '12x36' });
  });
});

describe('admissão · a página pública', () => {
  it('a resposta de "vencido" não diz nada da pessoa', () => {
    expect(paginaVencida()).toEqual({ situacao: 'vencido', loja: null, primeiroNome: null, venceEm: null, vinculo: null, pedePix: false, documentosEnviados: [], frenteEmPdf: false, pedeConducao: false });
  });

  it('o texto do histórico quando os dados chegam', () => {
    expect(textoDosDados('Carla', 2, true)).toBe('Carla mandou os dados, 2 fotos e a chave Pix');
    expect(textoDosDados('Carla', 1, false)).toBe('Carla mandou os dados e 1 foto');
  });

  it('o duplo toque do "Mandar tudo": o mesmo pedido em TODO campo; qualquer campo diferente não é o mesmo (V149)', () => {
    const d = dadosDoLink(corpoValido({ dependentes: [dep()], deficiencia: { auditiva: true } }), 'intermitente', HOJE);
    const gravado = {
      cpf: d.cpf,
      nome_civil: d.nomeCivil,
      nome_social: null,
      sexo: d.sexo,
      nascimento: d.nascimento,
      raca_cor: '3',
      grau_instr: d.grauInstr,
      estado_civil: null,
      pais_nascimento: '105',
      pais_nacionalidade: '105',
      end_cep: d.endereco.cep,
      end_logradouro: d.endereco.logradouro,
      end_numero: d.endereco.numero,
      end_complemento: null,
      end_bairro: d.endereco.bairro,
      end_cidade: d.endereco.cidade,
      end_cod_municipio: d.endereco.codMunicipio,
      end_uf: d.endereco.uf,
      // O jsonb volta com as chaves em outra ordem: a comparação é pelo conteúdo.
      deficiencia: { reabilitado: false, intelectual: false, mental: false, auditiva: true, visual: false, fisica: false },
      dependentes: [{ incapaz: false, salarioFamilia: false, irrf: true, cpf: null, nascimento: '2018-03-01', nome: 'Lia Teste', tipo: '03' }],
      pix_tipo: 'cpf',
      vt_quer: true,
      vt_meios: ['ônibus'],
      termo_imagem_pedido: false,
    };
    expect(mesmoPedido(gravado, d, CPF1)).toBe(true);
    expect(mesmoPedido(gravado, d, CPF2)).toBe(false);
    expect(mesmoPedido({ ...gravado, end_numero: '11' }, d, CPF1)).toBe(false);
    expect(mesmoPedido({ ...gravado, termo_imagem_pedido: true }, d, CPF1)).toBe(false);
    expect(mesmoPedido({ ...gravado, vt_meios: ['metrô'] }, d, CPF1)).toBe(false);
    expect(mesmoPedido({ ...gravado, dependentes: [] }, d, CPF1)).toBe(false);
    // O PIS (frente 3): gravado sem ele e o pedido sem ele é o mesmo; o PIS a mais (ou outro PIS) não é.
    expect(mesmoPedido({ ...gravado, pis: null }, d, CPF1)).toBe(true);
    expect(mesmoPedido({ ...gravado, pis: '12345678900' }, d, CPF1)).toBe(false);
    const comPis = { ...d, pis: '12345678900' };
    expect(mesmoPedido({ ...gravado, pis: '12345678900' }, comPis, CPF1)).toBe(true);
    expect(mesmoPedido({ ...gravado, pis: '10000000008' }, comPis, CPF1)).toBe(false);
    expect(mesmoPedido(gravado, comPis, CPF1)).toBe(false);
  });
});
