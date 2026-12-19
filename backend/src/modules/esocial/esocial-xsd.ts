import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { validateXML } from 'xmllint-wasm';
import type { Evento } from './esocial-xml';

// A CONFERÊNCIA DO EVENTO NO XSD OFICIAL, antes de assinar (frente 2 da contratação). Os XSD são os do pacote do leiaute
// S-1.3 (`xsd/`, copiados pelo `nest-cli.json` para o `dist`): `evtAdmPrelim.xsd` (S-2190) e `evtAdmissao.xsd` (S-2200), que
// incluem o `tipos.xsd` e importam o `xmldsig-core-schema.xsd`. Os dois XSD EXIGEM a `ds:Signature` no fim do `<eSocial>`
// (`<xs:element ref="ds:Signature" />`, sem `minOccurs` — vale 1). Antes de assinar, a falta DELA é o esperado e não conta;
// todo o resto conta. O envio confere de novo o evento JÁ assinado, aí com a assinatura dentro da conferência.
//
// SEGURANÇA: a mensagem crua do xmllint traz o VALOR do campo (o CPF, a data de nascimento). Ela nunca sai daqui — nem em
// log, nem na resposta: a função devolve só o rótulo do campo em linguagem de dono (o mapa abaixo) e o tipo do problema.

const ARQUIVO_DO_EVENTO: Record<Evento, string> = {
  'S-2190': 'evtAdmPrelim.xsd',
  'S-2200': 'evtAdmissao.xsd',
};

const pastaDosXsd = () => join(__dirname, 'xsd');

type ArquivoXsd = { fileName: string; contents: string };
const memoria = new Map<string, ArquivoXsd>();
function arquivo(nome: string): ArquivoXsd {
  const guardado = memoria.get(nome);
  if (guardado) return guardado;
  // O BOM do começo (o `evtAdmPrelim.xsd` oficial vem com ele) sai: o xmllint lê UTF-8 sem marca.
  const lido = { fileName: nome, contents: readFileSync(join(pastaDosXsd(), nome), 'utf8').replace(/^﻿/, '') };
  memoria.set(nome, lido);
  return lido;
}

/** O nome de cada campo do evento como a loja o conhece (e onde se corrige). Campo fora do mapa = "um dado da admissão". */
export const ROTULO_DO_CAMPO: Record<string, string> = {
  cpfTrab: 'o CPF',
  nmTrab: 'o nome civil',
  nmSoc: 'o nome social',
  sexo: 'o sexo',
  racaCor: 'a raça/cor',
  estCiv: 'o estado civil',
  grauInstr: 'a escolaridade',
  dtNascto: 'a data de nascimento',
  paisNascto: 'o país de nascimento',
  paisNac: 'a nacionalidade',
  dscLograd: 'a rua do endereço',
  nrLograd: 'o número do endereço',
  complemento: 'o complemento do endereço',
  bairro: 'o bairro',
  cep: 'o CEP',
  codMunic: 'a cidade do endereço (o código do município)',
  uf: 'o estado (UF) do endereço',
  tpDep: 'o tipo de um dependente',
  nmDep: 'o nome de um dependente',
  cpfDep: 'o CPF de um dependente',
  depIRRF: 'um dependente (imposto de renda)',
  depSF: 'um dependente (salário-família)',
  observacao: 'a observação da deficiência',
  matricula: 'a matrícula',
  dtAdm: 'a data de início',
  codCateg: 'a categoria do trabalhador',
  CBOCargo: 'o CBO da função',
  nmCargo: 'o nome do cargo',
  vrSalFx: 'o valor da hora ou do salário',
  undSalFixo: 'a unidade do salário',
  tpContr: 'o tipo do contrato',
  cnpjSindCategProf: 'o CNPJ do sindicato',
  nrInsc: 'o CNPJ da loja',
  tpInsc: 'o tipo de inscrição da loja',
  qtdHrsSem: 'as horas por semana',
  tpJornada: 'o tipo de jornada',
  tmpParc: 'o tempo parcial',
  horNoturno: 'o horário noturno',
  dscJorn: 'a descrição da jornada',
  tpAmb: 'o ambiente do eSocial',
  verProc: 'a versão do Regem',
  Id: 'o identificador do registro',
};

export interface ProblemaDoXsd {
  /** O nome técnico do campo (ex.: `dtNascto`), para o teste e o log — NUNCA o valor. */
  campo: string | null;
  /** A frase para a loja (sem o valor). */
  frase: string;
}

export interface ResultadoDoXsd {
  valido: boolean;
  problemas: ProblemaDoXsd[];
}

const rotulo = (campo: string | null) => (campo && ROTULO_DO_CAMPO[campo]) || 'um dado da admissão';

/** Tira o nome local de `'{ns}nome'` ou `'nome'`. */
const nomeLocal = (s: string) => s.replace(/^\{[^}]*\}/, '');

/**
 * Traduz UMA mensagem do xmllint para a frase da loja, sem o valor. As formas que o libxml2 usa (fonte: as mensagens do
 * `xmlschemas.c`): "Element 'X': [facet 'pattern'] The value '…' is not accepted…", "Element 'X': '…' is not a valid value
 * of the atomic type…", "Element 'X': This element is not expected. Expected is ( Y )", "Element 'X': Missing child
 * element(s). Expected is ( Y )", "Element 'X', attribute 'Id': …".
 */
export function traduzirMensagemDoXsd(bruta: string): ProblemaDoXsd {
  const m = /Element '([^']+)'(?:, attribute '([^']+)')?:\s*(.*)$/s.exec(bruta ?? '');
  if (!m) return { campo: null, frase: 'Um dado da admissão não está no formato que o eSocial aceita.' };
  const elemento = nomeLocal(m[1]);
  const atributo = m[2] ? nomeLocal(m[2]) : null;
  const resto = m[3] ?? '';
  if (atributo) return { campo: atributo, frase: `${maiuscula(rotulo(atributo))} não está no formato que o eSocial aceita.` };
  const esperado = /Expected is (?:one of )?\(\s*([^)]+)\)/.exec(resto);
  const primeiroEsperado = esperado ? nomeLocal(esperado[1].split(',')[0].trim()) : null;
  if (/Missing child element/.test(resto) && primeiroEsperado)
    return { campo: primeiroEsperado, frase: `Falta ${rotulo(primeiroEsperado)}.` };
  if (/This element is not expected/.test(resto))
    return primeiroEsperado
      ? { campo: primeiroEsperado, frase: `Falta ${rotulo(primeiroEsperado)}.` }
      : { campo: elemento, frase: `${maiuscula(rotulo(elemento))} não cabe neste registro.` };
  if (/\[facet '(maxLength|length|totalDigits)'\]/.test(resto))
    return { campo: elemento, frase: `${maiuscula(rotulo(elemento))} passa do tamanho que o eSocial aceita.` };
  if (/\[facet 'minLength'\]/.test(resto))
    return { campo: elemento, frase: `${maiuscula(rotulo(elemento))} está curto demais para o eSocial.` };
  return { campo: elemento, frase: `${maiuscula(rotulo(elemento))} não está no formato que o eSocial aceita.` };
}

const maiuscula = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Confere o evento (sem a declaração; ela entra aqui) contra o XSD oficial do registro. */
export async function conferirNoXsd(evento: Evento, xml: string): Promise<ResultadoDoXsd> {
  const r = await validateXML({
    xml: [{ fileName: 'evento.xml', contents: `<?xml version="1.0" encoding="UTF-8"?>${xml}` }],
    schema: [arquivo(ARQUIVO_DO_EVENTO[evento])],
    preload: [arquivo('tipos.xsd'), arquivo('xmldsig-core-schema.xsd')],
    maxMemoryPages: 4096,
  });
  if (r.valid) return { valido: true, problemas: [] };
  const semAssinatura = !/<(?:[A-Za-z0-9_]+:)?Signature[\s>]/.test(xml);
  const vistos = new Set<string>();
  const problemas: ProblemaDoXsd[] = [];
  for (const e of r.errors) {
    const p = traduzirMensagemDoXsd(e.message || e.rawMessage);
    // A assinatura que ainda não entrou (o evento antes de assinar) não é problema do registro.
    if (semAssinatura && p.campo === 'Signature') continue;
    if (vistos.has(p.frase)) continue;
    vistos.add(p.frase);
    problemas.push(p);
  }
  if (!problemas.length) {
    // Só faltava a assinatura: o evento passa nesta fase. Erro sem tradução nenhuma (lista vazia do xmllint) não passa.
    if (semAssinatura && r.errors.length) return { valido: true, problemas: [] };
    problemas.push({ campo: null, frase: 'O registro não passou na conferência do eSocial.' });
  }
  return { valido: false, problemas };
}
