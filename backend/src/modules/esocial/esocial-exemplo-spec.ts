import * as forge from 'node-forge';
import { cnpjValido } from '../../common/cnpj';
import { dadosDoLink } from '../admissao/dados-do-link';
import type { DadosDoRegistro, PessoaDoRegistro } from './esocial-xml';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O apoio das specs do eSocial: o certificado de TESTE (gerado aqui com o node-forge — nunca o da prova de 15/12), CNPJ e CPF
// GERADOS com o dígito certo (nada de documento de verdade no repositório público) e a admissão de exemplo da "Burger da
// Praça". O nome termina em `-spec.ts` para ficar fora da build e fora da lista de suítes do jest.

/** O dígito do CNPJ (numérico ou com letras): o mesmo cálculo de `common/cnpj.ts` (valor do caractere = código − 48). */
function dvCnpj(base: string): number {
  let soma = 0;
  let peso = 2;
  for (let i = base.length - 1; i >= 0; i--) {
    soma += (base.charCodeAt(i) - 48) * peso;
    peso = peso === 9 ? 2 : peso + 1;
  }
  const r = soma % 11;
  return r < 2 ? 0 : 11 - r;
}

/** Um CNPJ de teste a partir das 12 primeiras posições (com letras, se quiser). */
export function cnpjDeTeste(base12: string): string {
  const d1 = dvCnpj(base12);
  const d2 = dvCnpj(base12 + String(d1));
  const c = `${base12}${d1}${d2}`;
  if (!cnpjValido(c)) throw new Error('cnpj de teste inválido');
  return c;
}

/** Um CPF de teste a partir de 9 dígitos. */
export function cpfDeTeste(base9: string): string {
  const dv = (b: string) => {
    let s = 0;
    for (let i = 0; i < b.length; i++) s += Number(b[i]) * (b.length + 1 - i);
    const r = (s * 10) % 11;
    return r === 10 ? 0 : r;
  };
  const d1 = dv(base9);
  return `${base9}${d1}${dv(base9 + d1)}`;
}

export const CNPJ_DA_LOJA = cnpjDeTeste('12ABC345000A'); // com letras (o CNPJ alfanumérico)
export const CNPJ_NUMERICO = cnpjDeTeste('987654320001');
export const CNPJ_DO_SINDICATO = cnpjDeTeste('AB12CD340001');
export const CNPJ_DA_DMS = cnpjDeTeste('556677880001');
export const CPF_DA_PESSOA = cpfDeTeste('123456789');

export function pessoaDeExemplo(extra: Partial<PessoaDoRegistro> = {}): PessoaDoRegistro {
  return {
    cpf: CPF_DA_PESSOA,
    nascimento: '1998-04-12',
    nomeCivil: 'Carla Teste de Souza',
    nomeSocial: null,
    sexo: 'F',
    racaCor: 3,
    grauInstr: '07',
    estadoCivil: 1,
    paisNascimento: '105',
    paisNacionalidade: '105',
    endereco: {
      cep: '20000000',
      logradouro: 'Rua de Teste',
      numero: '100',
      complemento: 'Casa 2',
      bairro: 'Centro',
      codMunicipio: '3304557',
      uf: 'RJ',
    },
    deficiencia: {},
    dependentes: [],
    ...extra,
  };
}

/**
 * A deficiência e os dependentes EXATAMENTE como a página do link grava: o corpo do formulário passa pela mesma conferência
 * (`dadosDoLink`, a do `POST /a/:codigo/dados`) e pela ida e volta do JSON (as colunas jsonb da mig 583). O eSocial lê só
 * estas chaves — a spec monta os dados por aqui, nunca à mão.
 */
export function comoAPaginaGrava(o: { deficiencia?: unknown; dependentes?: unknown }): Pick<PessoaDoRegistro, 'deficiencia' | 'dependentes'> {
  const d = dadosDoLink(
    {
      cpf: CPF_DA_PESSOA,
      nomeCivil: 'Carla Teste de Souza',
      nomeSocial: null,
      sexo: 'F',
      nascimento: '1998-04-12',
      racaCor: 3,
      grauInstr: '07',
      estadoCivil: null,
      paisNascimento: '105',
      paisNacionalidade: '105',
      endereco: {
        cep: '20000-000',
        logradouro: 'Rua de Teste',
        numero: '100',
        complemento: '',
        bairro: 'Centro',
        cidade: 'Rio de Janeiro',
        codMunicipio: '3304557',
        uf: 'RJ',
      },
      deficiencia: o.deficiencia ?? null,
      dependentes: o.dependentes ?? [],
      vt: { quer: false, meios: [] },
      termoImagem: false,
    },
    'clt_5x2',
    '2027-01-04',
  );
  return JSON.parse(JSON.stringify({ deficiencia: d.deficiencia, dependentes: d.dependentes }));
}

export function dadosDeExemplo(extra: Partial<DadosDoRegistro> = {}): DadosDoRegistro {
  return {
    ambiente: 'restrita',
    vinculo: 'intermitente',
    cnpjDaLoja: CNPJ_DA_LOJA,
    matricula: 'INT-0001',
    dataInicio: '2027-01-11',
    cbo: '513205',
    nomeCargo: 'Cozinheiro geral',
    valorCentavos: 1250,
    cnpjSindicato: CNPJ_DO_SINDICATO,
    jornada: null,
    pessoa: pessoaDeExemplo(),
    fimDaExperiencia: null,
    ...extra,
  };
}

/** O certificado A1 de TESTE (e-CNPJ "da DMS"): o par de chaves e o certificado em PEM, e o `.pfx`. */
export function certificadoDeTeste(o: { cnpj?: string; senha?: string; validoAte?: Date } = {}): {
  chavePrivadaPem: string;
  certificadoPem: string;
  pfx: Buffer;
  senha: string;
} {
  const chaves = forge.pki.rsa.generateKeyPair(1024);
  const c = forge.pki.createCertificate();
  c.publicKey = chaves.publicKey;
  c.serialNumber = '0b1c2d';
  c.validity.notBefore = new Date(Date.now() - 86_400_000);
  c.validity.notAfter = o.validoAte ?? new Date(Date.now() + 365 * 86_400_000);
  c.setSubject([{ name: 'commonName', value: `DMS DE TESTE LTDA:${o.cnpj ?? CNPJ_DA_DMS}` }]);
  c.setIssuer([{ name: 'commonName', value: 'AC DE TESTE' }]);
  c.sign(chaves.privateKey, forge.md.sha256.create());
  const senha = o.senha ?? 'senha-de-teste';
  const asn1 = forge.pkcs12.toPkcs12Asn1(chaves.privateKey, [c], senha, { algorithm: '3des' });
  return {
    chavePrivadaPem: forge.pki.privateKeyToPem(chaves.privateKey),
    certificadoPem: forge.pki.certificateToPem(c),
    pfx: Buffer.from(forge.asn1.toDer(asn1).getBytes(), 'binary'),
    senha,
  };
}

// ── Respostas FALSAS do eSocial (o formato do MOD v1.16, lido pelos nomes locais) ──────────────────────────────────────────
const SOAP = (corpo: string) =>
  '<?xml version="1.0" encoding="utf-8"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body>' +
  corpo +
  '</s:Body></s:Envelope>';

export function respostaDoEnvio(cd: string, protocolo: string | null, desc = 'Lote Recebido com Sucesso.'): string {
  return SOAP(
    '<EnviarLoteEventosResponse xmlns="http://www.esocial.gov.br/servicos/empregador/lote/eventos/envio/v1_1_0"><EnviarLoteEventosResult>' +
      '<eSocial xmlns="http://www.esocial.gov.br/schema/lote/eventos/envio/retornoEnvio/v1_1_0"><retornoEnvioLoteEventos>' +
      `<ideEmpregador><tpInsc>1</tpInsc><nrInsc>12ABC345</nrInsc></ideEmpregador>` +
      `<status><cdResposta>${cd}</cdResposta><descResposta>${desc}</descResposta></status>` +
      (protocolo ? `<dadosRecepcaoLote><dhRecepcao>2027-01-10T10:00:00</dhRecepcao><versaoAplicativoRecepcao>1.0</versaoAplicativoRecepcao><protocoloEnvio>${protocolo}</protocoloEnvio></dadosRecepcaoLote>` : '') +
      '</retornoEnvioLoteEventos></eSocial></EnviarLoteEventosResult></EnviarLoteEventosResponse>',
  );
}

export function respostaDaConsulta(o: {
  cd: string;
  tempo?: number;
  eventos?: Array<{ id: string; cd: string; recibo?: string; ocorrencias?: Array<{ codigo: string; descricao: string; localizacao?: string }> }>;
}): string {
  const eventos = (o.eventos ?? [])
    .map(
      (e) =>
        `<evento Id="${e.id}"><retornoEvento><eSocial xmlns="http://www.esocial.gov.br/schema/evt/retornoEvento/v1_2_1"><retornoEvento Id="${e.id}">` +
        `<recepcao><tpAmb>2</tpAmb><dhRecepcao>2027-01-10T10:00:01</dhRecepcao></recepcao>` +
        `<processamento><cdResposta>${e.cd}</cdResposta><descResposta>${e.cd === '201' ? 'Sucesso.' : 'Erro.'}</descResposta>` +
        (e.ocorrencias?.length
          ? '<ocorrencias>' +
            e.ocorrencias
              .map(
                (x) =>
                  `<ocorrencia><tipo>1</tipo><codigo>${x.codigo}</codigo><descricao>${x.descricao}</descricao>${x.localizacao ? `<localizacao>${x.localizacao}</localizacao>` : ''}</ocorrencia>`,
              )
              .join('') +
            '</ocorrencias>'
          : '') +
        '</processamento>' +
        (e.recibo ? `<recibo><nrRecibo>${e.recibo}</nrRecibo></recibo>` : '') +
        '</retornoEvento></eSocial></retornoEvento></evento>',
    )
    .join('');
  return SOAP(
    '<ConsultarLoteEventosResponse xmlns="http://www.esocial.gov.br/servicos/empregador/lote/eventos/envio/consulta/retornoProcessamento/v1_1_0"><ConsultarLoteEventosResult>' +
      '<eSocial xmlns="http://www.esocial.gov.br/schema/lote/eventos/envio/retornoProcessamento/v1_3_0"><retornoProcessamentoLoteEventos>' +
      `<status><cdResposta>${o.cd}</cdResposta><descResposta>${o.cd === '101' ? 'Lote Aguardando Processamento.' : 'Lote Processado.'}</descResposta>` +
      (o.tempo ? `<tempoEstimadoConclusao>${o.tempo}</tempoEstimadoConclusao>` : '') +
      '</status>' +
      (eventos ? `<retornoEventos>${eventos}</retornoEventos>` : '') +
      '</retornoProcessamentoLoteEventos></eSocial></ConsultarLoteEventosResult></ConsultarLoteEventosResponse>',
  );
}

export const RECIBO_DE_TESTE = '1.2.0000000000123456789';
