import { createHash, createVerify } from 'node:crypto';
import { DOMParser } from '@xmldom/xmldom';
import { C14nCanonicalization } from 'xml-crypto';
import { assinarEventoEsocial, assinaturaDoEventoConfere } from './esocial-assinatura';
import { cpfMascarado } from './esocial-dados';
import { traduzirOcorrencias, OCORRENCIA_DO_REGEM } from './esocial-ocorrencias';
import {
  ACAO_ENVIO,
  cabecalhosSoap,
  envelopeDaConsulta,
  envelopeDoEnvio,
  falhaSoap,
  FORMA_DO_RECIBO,
  lerRespostaDaConsulta,
  lerRespostaDoEnvio,
  montarLote,
} from './esocial-soap';
import {
  categoriaDoVinculo,
  FORMA_DO_ID,
  grupoDaDeficiencia,
  grupoDosDependentes,
  horarioContratual,
  idDoEvento,
  montarS2190,
  montarS2200,
  temHorarioNoturno,
} from './esocial-xml';
import { conferirNoXsd, traduzirMensagemDoXsd } from './esocial-xsd';
import { recuoDaConsulta } from './esocial-envio.service';
import {
  certificadoDeTeste,
  comoAPaginaGrava,
  cpfDeTeste,
  CNPJ_DA_DMS,
  CNPJ_DA_LOJA,
  CNPJ_NUMERICO,
  CPF_DA_PESSOA,
  dadosDeExemplo,
  pessoaDeExemplo,
  RECIBO_DE_TESTE,
  respostaDaConsulta,
  respostaDoEnvio,
} from './esocial-exemplo-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O S-2190 e o S-2200 montados, conferidos no XSD OFICIAL do leiaute S-1.3, assinados com um certificado de TESTE e postos no
// lote e no envelope do jeito que a prova de 15/12/2026 fez passar; a leitura das respostas (falsas) e a tradução para a loja.

const QUANDO = new Date('2027-01-10T13:05:09Z'); // 10:05:09 em Brasília
const ID = idDoEvento(CNPJ_DA_LOJA, QUANDO, 42);

const JORNADA_12X36 = { escala: '12x36' as const, dias: [], entrada: '07:00', saida: '19:00', intervaloMin: 60, intervaloPago: false };
const JORNADA_5X2 = {
  escala: '5x2' as const,
  dias: ['seg', 'ter', 'qua', 'qui', 'sab'],
  entrada: '17:00',
  saida: '23:20',
  intervaloMin: 20,
  intervaloPago: false,
};

describe('o Id do evento (MOD 8.3)', () => {
  it('ID + 1 + a raiz do CNPJ (com letras) completada até 14 + AAAAMMDDhhmmss de Brasília + 5 = 36 posições', () => {
    expect(ID).toBe('ID112ABC345000000202701101005090004' + '2');
    expect(ID).toHaveLength(36);
    expect(FORMA_DO_ID.test(ID)).toBe(true);
    // A regra da mig 585 (`ck_esocial_envio_id_evento`).
    expect(/^ID[12][0-9A-Z]{14}[0-9]{14}[0-9]{5}$/.test(ID)).toBe(true);
  });
  it('recusa sequencial fora de 1 a 99999 e CNPJ fora da forma', () => {
    expect(() => idDoEvento(CNPJ_DA_LOJA, QUANDO, 0)).toThrow();
    expect(() => idDoEvento(CNPJ_DA_LOJA, QUANDO, 100000)).toThrow();
    expect(() => idDoEvento('123', QUANDO, 1)).toThrow();
  });
});

describe('a categoria e a jornada', () => {
  it('111 no intermitente e 101 na CLT (Tabela 01)', () => {
    expect(categoriaDoVinculo('intermitente')).toBe('111');
    expect(categoriaDoVinculo('clt_12x36')).toBe('101');
    expect(categoriaDoVinculo('clt_5x2')).toBe('101');
  });
  it('intermitente: tpJornada 9, sem horas por semana nem horário noturno, tmpParc 0', () => {
    const h = horarioContratual('intermitente', null)!;
    expect(h).toMatchObject({ qtdHrsSem: null, tpJornada: '9', tmpParc: '0', horNoturno: null });
    expect(h.resumo).toBe('intermitente, sem horas por semana');
  });
  it('12x36 das 7h às 19h com 1 h de intervalo = 11 h × 3,5 = 38,5 h (o exemplo do MOS 10.11), código 2', () => {
    const h = horarioContratual('clt_12x36', JORNADA_12X36)!;
    expect(h).toMatchObject({ qtdHrsSem: '38.5', tpJornada: '2', horNoturno: 'N' });
  });
  it('5x2 com o domingo de folga = código 13; sem o domingo entre as folgas = 18; o noturno pelas 22h', () => {
    const h = horarioContratual('clt_5x2', JORNADA_5X2)!;
    expect(h.tpJornada).toBe('13');
    expect(h.qtdHrsSem).toBe('30');
    expect(h.horNoturno).toBe('S');
    const semDomingo = horarioContratual('clt_5x2', { ...JORNADA_5X2, dias: ['seg', 'ter', 'qua', 'sab', 'dom'] })!;
    expect(semDomingo.tpJornada).toBe('18');
  });
  it('CLT sem a vaga ou com a escala trocada não monta (vira "a jornada da vaga" no que falta)', () => {
    expect(horarioContratual('clt_12x36', null)).toBeNull();
    expect(horarioContratual('clt_12x36', JORNADA_5X2)).toBeNull();
  });
  it('o horário noturno (22h às 5h), também atravessando a meia-noite', () => {
    expect(temHorarioNoturno('18:00', '22:00')).toBe(false);
    expect(temHorarioNoturno('18:00', '22:01')).toBe(true);
    expect(temHorarioNoturno('23:00', '07:00')).toBe(true);
    expect(temHorarioNoturno('05:00', '13:00')).toBe(false);
    expect(temHorarioNoturno('04:30', '13:00')).toBe(true);
  });
});

describe('o XML no XSD oficial (S-1.3)', () => {
  // Cada `conferirNoXsd` abre um worker e compila o libxml2 (wasm) de novo — com a máquina carregada (a suíte
  // inteira em paralelo) uma chamada passou dos 5 s do jest. O tempo vale para os testes do XSD deste arquivo.
  jest.setTimeout(30000);
  it('S-2190 do intermitente, com o CNPJ com letras, passa', async () => {
    const xml = montarS2190(dadosDeExemplo(), ID);
    const r = await conferirNoXsd('S-2190', xml);
    expect(r.problemas).toEqual([]);
    expect(r.valido).toBe(true);
    expect(xml).toContain('<codCateg>111</codCateg>');
    expect(xml).toContain('<undSalFixo>1</undSalFixo>');
    expect(xml).toContain('<vrSalFx>12.50</vrSalFx>');
    expect(xml).toContain('<nrInsc>12ABC345</nrInsc>');
    expect(xml).not.toMatch(/[\r\n\t]/);
  });
  it('S-2190 da CLT (101, salário por mês), com CNPJ numérico, passa', async () => {
    const xml = montarS2190(dadosDeExemplo({ vinculo: 'clt_12x36', valorCentavos: 220000, cnpjDaLoja: CNPJ_NUMERICO }), ID);
    expect((await conferirNoXsd('S-2190', xml)).problemas).toEqual([]);
    expect(xml).toContain('<codCateg>101</codCateg>');
    expect(xml).toContain('<undSalFixo>5</undSalFixo>');
  });
  it('S-2200 do intermitente (com dependente e deficiência, como a página do link grava) passa', async () => {
    const CPF_DO_DEPENDENTE = cpfDeTeste('987654321');
    const comoGravou = comoAPaginaGrava({
      deficiencia: { fisica: true, reabilitado: true, observacao: 'Usa cadeira de rodas' },
      dependentes: [
        { tipo: '03', nome: 'Filho Teste', nascimento: '2020-05-01', irrf: false, salarioFamilia: true, incapaz: false },
        { tipo: '99', nome: 'Sobrinha Teste', nascimento: '2012-09-30', cpf: CPF_DO_DEPENDENTE, irrf: true, salarioFamilia: false, incapaz: true, descricao: 'Sobrinha' },
      ],
    });
    // O que a página grava (as chaves que o eSocial lê, nada mais).
    expect(comoGravou.deficiencia).toEqual({
      fisica: true,
      visual: false,
      auditiva: false,
      mental: false,
      intelectual: false,
      reabilitado: true,
      observacao: 'Usa cadeira de rodas',
    });
    expect(comoGravou.dependentes).toEqual([
      { tipo: '03', nome: 'Filho Teste', nascimento: '2020-05-01', cpf: null, irrf: false, salarioFamilia: true, incapaz: false },
      { tipo: '99', nome: 'Sobrinha Teste', nascimento: '2012-09-30', cpf: CPF_DO_DEPENDENTE, irrf: true, salarioFamilia: false, incapaz: true, descricao: 'Sobrinha' },
    ]);
    const xml = montarS2200(dadosDeExemplo({ pessoa: pessoaDeExemplo(comoGravou) }), ID);
    const r = await conferirNoXsd('S-2200', xml);
    expect(r.problemas).toEqual([]);
    expect(xml).toContain('<tpJornada>9</tpJornada>');
    expect(xml).not.toContain('<qtdHrsSem>');
    expect(xml).toContain(`<cnpjSindCategProf>`);
    expect(xml).toContain(`<nrInsc>${CNPJ_DA_LOJA}</nrInsc>`);
    expect(xml).not.toContain('infoCota');
    // Cada marca da página vira o campo do eSocial, na ordem do XSD.
    expect(xml).toContain(
      '<infoDeficiencia><defFisica>S</defFisica><defVisual>N</defVisual><defAuditiva>N</defAuditiva><defMental>N</defMental>' +
        '<defIntelectual>N</defIntelectual><reabReadap>S</reabReadap><observacao>Usa cadeira de rodas</observacao></infoDeficiencia>',
    );
    expect(xml).toContain(
      '<dependente><tpDep>03</tpDep><nmDep>Filho Teste</nmDep><dtNascto>2020-05-01</dtNascto>' +
        '<depIRRF>N</depIRRF><depSF>S</depSF><incTrab>N</incTrab></dependente>',
    );
    expect(xml).toContain(
      `<dependente><tpDep>99</tpDep><nmDep>Sobrinha Teste</nmDep><dtNascto>2012-09-30</dtNascto><cpfDep>${CPF_DO_DEPENDENTE}</cpfDep>` +
        '<depIRRF>S</depIRRF><depSF>N</depSF><incTrab>S</incTrab><descrDep>Sobrinha</descrDep></dependente>',
    );
  });
  it('a deficiência e os dependentes só pelas chaves da página: nome de campo do eSocial ou "S" não valem', () => {
    // Chave diferente da que a página grava é defeito de quem gravou: não vira marca (a régua é uma só — V74).
    expect(grupoDaDeficiencia({ defFisica: true, fisica: 'S' })).toBe('');
    expect(grupoDaDeficiencia({})).toBe('');
    expect(grupoDaDeficiencia(null)).toBe('');
    const [dep] = comoAPaginaGrava({
      dependentes: [{ tipo: '01', nome: 'Esposo Teste', nascimento: '1995-02-03', irrf: true, salarioFamilia: false, incapaz: false }],
    }).dependentes as any[];
    expect(grupoDosDependentes([{ ...dep, irrf: 'S', depIRRF: true }])).toContain('<depIRRF>N</depIRRF>');
    expect(grupoDosDependentes([{ nmDep: 'Esposo Teste', dtNascto: '1995-02-03' }])).toBe('');
    expect(grupoDosDependentes([dep])).toContain('<tpDep>01</tpDep><nmDep>Esposo Teste</nmDep>');
    // A descrição é só do tipo 99 (obrigatória e exclusiva no XSD).
    expect(grupoDosDependentes([{ ...dep, descricao: 'Outro' }])).not.toContain('descrDep');
  });
  it('S-2200 da CLT 12x36 e da CLT 5x2 passam', async () => {
    for (const [vinculo, jornada] of [
      ['clt_12x36', JORNADA_12X36],
      ['clt_5x2', JORNADA_5X2],
    ] as const) {
      const xml = montarS2200(dadosDeExemplo({ vinculo, jornada, valorCentavos: 231000 }), ID);
      const r = await conferirNoXsd('S-2200', xml);
      expect({ vinculo, problemas: r.problemas }).toEqual({ vinculo, problemas: [] });
      expect(xml).toContain('<horNoturno>');
      expect(xml).toContain('<qtdHrsSem>');
      expect(xml).toContain('<duracao><tpContr>1</tpContr></duracao>');
    }
  });
  it('a CLT que começa com experiência: tpContr 2, o fim do 1º prazo no dtTerm e clauAssec N, nos dois eventos e no XSD', async () => {
    const d = dadosDeExemplo({ vinculo: 'clt_5x2', jornada: JORNADA_5X2, valorCentavos: 231000, dataInicio: '2027-01-04', fimDaExperiencia: '2027-02-17' });
    const s2200 = montarS2200(d, ID);
    expect((await conferirNoXsd('S-2200', s2200)).problemas).toEqual([]);
    expect(s2200).toContain('<duracao><tpContr>2</tpContr><dtTerm>2027-02-17</dtTerm><clauAssec>N</clauAssec></duracao>');
    const s2190 = montarS2190(d, ID);
    expect((await conferirNoXsd('S-2190', s2190)).problemas).toEqual([]);
    expect(s2190).toContain('<tpContr>2</tpContr><dtTerm>2027-02-17</dtTerm></infoRegCTPS>');
    // Sem a experiência, nada de dtTerm.
    expect(montarS2190(dadosDeExemplo(), ID)).toContain('<tpContr>1</tpContr></infoRegCTPS>');
  });
  it('o texto da pessoa com &, < e > sai escapado e o XML continua válido', async () => {
    const xml = montarS2200(
      dadosDeExemplo({ pessoa: pessoaDeExemplo({ endereco: { ...pessoaDeExemplo().endereco, logradouro: 'Rua A & B <fundos>' } }) }),
      ID,
    );
    expect(xml).toContain('Rua A &amp; B &lt;fundos&gt;');
    expect((await conferirNoXsd('S-2200', xml)).valido).toBe(true);
  });
  it('o dado fora do formato volta como frase da loja SEM o valor (o CPF não aparece)', async () => {
    const ruim = montarS2190(dadosDeExemplo({ pessoa: pessoaDeExemplo({ cpf: '1234567890' }) }), ID);
    const r = await conferirNoXsd('S-2190', ruim);
    expect(r.valido).toBe(false);
    expect(r.problemas[0].campo).toBe('cpfTrab');
    expect(r.problemas[0].frase).toBe('O CPF não está no formato que o eSocial aceita.');
    expect(JSON.stringify(r)).not.toContain('1234567890');
  });
  it('a tradução das mensagens do libxml2', () => {
    expect(
      traduzirMensagemDoXsd(
        "Element '{http://x}dtNascto': '1998-13-40' is not a valid value of the atomic type 'xs:date'.",
      ),
    ).toEqual({ campo: 'dtNascto', frase: 'A data de nascimento não está no formato que o eSocial aceita.' });
    expect(
      traduzirMensagemDoXsd("Element '{http://x}infoRegPrelim': Missing child element(s). Expected is ( {http://x}matricula ).").frase,
    ).toBe('Falta a matrícula.');
    expect(traduzirMensagemDoXsd("Element '{http://x}dscLograd': [facet 'maxLength'] The value has a length of '120'").frase).toBe(
      'A rua do endereço passa do tamanho que o eSocial aceita.',
    );
  });
});

describe('a assinatura (RSA-SHA256, SHA-256, enveloped + C14N, URI vazia)', () => {
  const cert = certificadoDeTeste();
  const xml = montarS2190(dadosDeExemplo(), ID);
  const assinado = assinarEventoEsocial(xml, cert);

  it('confere com o certificado do assinante e segue válida no XSD', async () => {
    expect(assinaturaDoEventoConfere(assinado, cert.certificadoPem)).toBe(true);
    expect(assinado).toContain('Algorithm="http://www.w3.org/2001/04/xmldsig-more#rsa-sha256"');
    expect(assinado).toContain('<DigestMethod Algorithm="http://www.w3.org/2001/04/xmlenc#sha256"/>');
    expect(assinado).toMatch(/<Reference URI="">/);
    expect(assinado).toMatch(/<\/evtAdmPrelim><Signature xmlns="http:\/\/www\.w3\.org\/2000\/09\/xmldsig#">/);
    expect(assinado.endsWith('</Signature></eSocial>')).toBe(true);
    expect((await conferirNoXsd('S-2190', assinado)).problemas).toEqual([]);
  });

  it('o S-2200 assinado também passa no XSD inteiro (a ds:Signature que ele exige, conferida pela forma)', async () => {
    const s2200 = assinarEventoEsocial(montarS2200(dadosDeExemplo(), ID), cert);
    expect((await conferirNoXsd('S-2200', s2200)).problemas).toEqual([]);
    // A assinatura com a forma errada (o SignatureValue apagado) NÃO é perdoada: só a falta dela antes de assinar é.
    const quebrado = s2200.replace(/<SignatureValue>[^<]*<\/SignatureValue>/, '');
    const r = await conferirNoXsd('S-2200', quebrado);
    expect(r.valido).toBe(false);
  });

  it('um segundo caminho, sem a biblioteca: o digest do documento sem a assinatura e o RSA sobre o SignedInfo', () => {
    const c14n = new C14nCanonicalization();
    const doc = new DOMParser().parseFromString(assinado, 'text/xml');
    const raiz: any = doc.documentElement;
    const sig = raiz.getElementsByTagNameNS('http://www.w3.org/2000/09/xmldsig#', 'Signature')[0];
    const signedInfo = sig.getElementsByTagNameNS('http://www.w3.org/2000/09/xmldsig#', 'SignedInfo')[0];
    const valorAssinatura = sig.getElementsByTagNameNS('http://www.w3.org/2000/09/xmldsig#', 'SignatureValue')[0].textContent;
    const digest = sig.getElementsByTagNameNS('http://www.w3.org/2000/09/xmldsig#', 'DigestValue')[0].textContent;
    // O digest: o documento canônico SEM a <Signature> (enveloped).
    const semAssinatura = new DOMParser().parseFromString(xml, 'text/xml').documentElement;
    const calculado = createHash('sha256').update(c14n.process(semAssinatura as any, {}).toString(), 'utf8').digest('base64');
    expect(calculado).toBe(digest);
    const v = createVerify('RSA-SHA256');
    v.update(c14n.process(signedInfo, { ancestorNamespaces: [] }).toString(), 'utf8');
    expect(v.verify(cert.certificadoPem, String(valorAssinatura), 'base64')).toBe(true);
  });

  it('um byte trocado depois de assinar não confere; outro certificado também não', () => {
    expect(assinaturaDoEventoConfere(assinado.replace('<matricula>INT-0001<', '<matricula>INT-0002<'), cert.certificadoPem)).toBe(false);
    expect(assinaturaDoEventoConfere(assinado, certificadoDeTeste().certificadoPem)).toBe(false);
  });

  it('recusa assinar duas vezes, XML com quebra de linha ou fora do <eSocial> de um evento', () => {
    expect(() => assinarEventoEsocial(assinado, cert)).toThrow(/já está assinado/);
    expect(() => assinarEventoEsocial(xml.replace('<ideEvento>', '\n<ideEvento>'), cert)).toThrow(/quebras/);
    expect(() => assinarEventoEsocial('<outro/>', cert)).toThrow();
  });
});

describe('o lote e o envelope (o formato da prova de 15/12)', () => {
  const cert = certificadoDeTeste();
  const assinado = assinarEventoEsocial(montarS2190(dadosDeExemplo(), ID), cert);
  const lote = montarLote({ cnpjDoEmpregador: CNPJ_DA_LOJA, cnpjDoTransmissor: CNPJ_DA_DMS, idEvento: ID, eventoAssinado: assinado });

  it('o lote do grupo 2 com o empregador pela raiz, o transmissor (a DMS) pelo CNPJ inteiro e o evento assinado dentro', () => {
    expect(lote.startsWith('<eSocial xmlns="http://www.esocial.gov.br/schema/lote/eventos/envio/v1_1_1"><envioLoteEventos grupo="2">')).toBe(true);
    expect(lote).toContain('<ideEmpregador><tpInsc>1</tpInsc><nrInsc>12ABC345</nrInsc></ideEmpregador>');
    expect(lote).toContain(`<ideTransmissor><tpInsc>1</tpInsc><nrInsc>${CNPJ_DA_DMS}</nrInsc></ideTransmissor>`);
    expect(lote).toContain(`<eventos><evento Id="${ID}"><eSocial xmlns="http://www.esocial.gov.br/schema/evt/evtAdmPrelim/v_S_01_03_00">`);
    expect(lote).not.toContain('<?xml');
    expect(lote.endsWith('</Signature></eSocial></evento></eventos></envioLoteEventos></eSocial>')).toBe(true);
  });

  it('o envelope SOAP 1.1 e os cabeçalhos (text/xml e o SOAPAction entre aspas)', () => {
    const env = envelopeDoEnvio(lote);
    expect(env.startsWith('<?xml version="1.0" encoding="utf-8"?><soap:Envelope ')).toBe(true);
    expect(env).toContain('xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"');
    expect(env).toContain(
      '<soap:Header></soap:Header><soap:Body><EnviarLoteEventos xmlns="http://www.esocial.gov.br/servicos/empregador/lote/eventos/envio/v1_1_0"><loteEventos><eSocial',
    );
    expect(env.endsWith('</loteEventos></EnviarLoteEventos></soap:Body></soap:Envelope>')).toBe(true);
    const h = cabecalhosSoap(ACAO_ENVIO, 10);
    expect(h['Content-Type']).toBe('text/xml; charset=utf-8');
    expect(h.SOAPAction).toBe(
      '"http://www.esocial.gov.br/servicos/empregador/lote/eventos/envio/v1_1_0/ServicoEnviarLoteEventos/EnviarLoteEventos"',
    );
    // A assinatura continua conferindo DENTRO do envelope (nada reescrito no caminho).
    const dentro = /<eSocial xmlns="http:\/\/www\.esocial\.gov\.br\/schema\/evt\/[\s\S]*?<\/Signature><\/eSocial>/.exec(env)![0];
    expect(assinaturaDoEventoConfere(dentro, cert.certificadoPem)).toBe(true);
  });

  it('a consulta leva só o protocolo (e recusa o que não é protocolo)', () => {
    const c = envelopeDaConsulta('1.2.202701.0000000000001');
    expect(c).toContain('<protocoloEnvio>1.2.202701.0000000000001</protocoloEnvio>');
    expect(() => envelopeDaConsulta('1<x>')).toThrow();
  });
});

describe('a leitura das respostas (falsas) do eSocial', () => {
  it('o envio aceito para processar: 201 e o protocolo', () => {
    expect(lerRespostaDoEnvio(respostaDoEnvio('201', '1.2.202701.0000000000001'))).toMatchObject({
      cdResposta: '201',
      protocolo: '1.2.202701.0000000000001',
    });
    expect(lerRespostaDoEnvio('<html>erro</html>')).toBeNull();
    expect(lerRespostaDoEnvio('não é xml')).toBeNull();
  });
  it('o SOAP Fault', () => {
    expect(
      falhaSoap(
        '<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><s:Fault><faultcode>s:Client</faultcode><faultstring>Certificado inválido</faultstring></s:Fault></s:Body></s:Envelope>',
      ),
    ).toBe('Certificado inválido');
    expect(falhaSoap(respostaDoEnvio('201', '1.2.3.4.5'))).toBeNull();
  });
  it('a consulta: em processamento (101 com o tempo), aceito (o recibo) e recusado (as ocorrências)', () => {
    expect(lerRespostaDaConsulta(respostaDaConsulta({ cd: '101', tempo: 180 }))).toMatchObject({ cdResposta: '101', tempoEstimadoSeg: 180, eventos: [] });
    const ok = lerRespostaDaConsulta(respostaDaConsulta({ cd: '201', eventos: [{ id: ID, cd: '201', recibo: RECIBO_DE_TESTE }] }))!;
    expect(ok.eventos).toEqual([expect.objectContaining({ idEvento: ID, cdResposta: '201', recibo: RECIBO_DE_TESTE, ocorrencias: [] })]);
    const nao = lerRespostaDaConsulta(
      respostaDaConsulta({
        cd: '201',
        eventos: [{ id: ID, cd: '401', ocorrencias: [{ codigo: '1234', descricao: 'A data de nascimento informada diverge da existente no CPF.', localizacao: '/eSocial/evtAdmissao/trabalhador/nascimento/dtNascto' }] }],
      }),
    )!;
    expect(nao.eventos[0]).toMatchObject({ cdResposta: '401', recibo: null });
    expect(nao.eventos[0].ocorrencias[0]).toMatchObject({ codigo: '1234', localizacao: '/eSocial/evtAdmissao/trabalhador/nascimento/dtNascto' });
  });
  it('a forma do recibo (TS_nrRecibo)', () => {
    expect(FORMA_DO_RECIBO.test(RECIBO_DE_TESTE)).toBe(true);
    expect(FORMA_DO_RECIBO.test('1.2.123')).toBe(false);
    expect(FORMA_DO_RECIBO.test('2.2.0000000000123456789')).toBe(false);
  });
});

describe('as ocorrências em linguagem de dono', () => {
  const ctx = { nome: 'Carla', loja: 'Burger da Praça' };
  it('411 = falta a procuração (o texto do protótipo)', () => {
    const t = traduzirOcorrencias([{ codigo: '411', descricao: 'Assinante sem procuração.', tipo: '1', localizacao: null }], ctx);
    expect(t.motivo).toBe('procuracao');
    expect(t.titulo).toBe('O eSocial recusou: falta a procuração');
    expect(t.texto).toBe('A empresa ainda não deu à DMS a procuração no e-CAC para este envio (a ocorrência 411). Nada foi registrado.');
  });
  it('a data de nascimento que não confere com o CPF', () => {
    const t = traduzirOcorrencias(
      [{ codigo: '1234', descricao: 'A data de nascimento informada diverge da existente no CPF.', tipo: '1', localizacao: null }],
      ctx,
    );
    expect(t.motivo).toBe('dado');
    expect(t.texto).toBe('A data informada não confere com a do CPF de Carla na Receita. Nada foi registrado.');
    expect(t.oQueFazer).toContain('Envie de novo.');
  });
  it('os códigos do Regem e a assinatura', () => {
    expect(traduzirOcorrencias([{ codigo: OCORRENCIA_DO_REGEM.naoEnviou, descricao: 'x', tipo: null, localizacao: null }], ctx).motivo).toBe('nao_saiu');
    expect(traduzirOcorrencias([{ codigo: OCORRENCIA_DO_REGEM.semProtocolo, descricao: 'x', tipo: null, localizacao: null }], ctx).motivo).toBe(
      'sem_resposta',
    );
    expect(traduzirOcorrencias([{ codigo: '405', descricao: 'Assinatura inválida.', tipo: null, localizacao: null }], ctx).motivo).toBe('certificado');
    expect(traduzirOcorrencias([], ctx).motivo).toBe('outro');
  });
});

describe('o resto', () => {
  it('o CPF na tela só com o meio', () => {
    expect(cpfMascarado(CPF_DA_PESSOA)).toBe(`***.${CPF_DA_PESSOA.slice(3, 6)}.${CPF_DA_PESSOA.slice(6, 9)}-**`);
    expect(cpfMascarado('123')).toBeNull();
  });
  it('o recuo das consultas (1, 2, 5, 10, 30, 60 min) com teto', () => {
    expect([1, 2, 3, 4, 5, 6, 9].map((n) => recuoDaConsulta(n))).toEqual([1, 2, 5, 10, 30, 60, 60]);
    expect(recuoDaConsulta(9, 360)).toBe(60);
    expect(recuoDaConsulta(4, 5)).toBe(5);
  });
});
