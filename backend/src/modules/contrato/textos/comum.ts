// AS PEÇAS COMUNS DOS TEXTOS DO ENVELOPE (frente 2 da contratação, mig 584; protótipo, aba "Contrato e assinatura", cena
// "O contrato por dentro"). Cada texto mora no SEU arquivo versionado (`intermitente-v1.ts`…): mudar uma frase = um arquivo
// novo com a versão seguinte, nunca editar o antigo (o envelope guarda a versão e o resumo do conteúdo montado). Os textos são
// `.ts` e não `.txt` para irem ao `dist` sem configuração de assets.
//
// Nada aqui lê o banco nem a rede: o `montar-envelope.ts` junta os dados e chama cada texto.

/** Um trecho do documento: o título em negrito (ou nenhum) e o texto. */
export interface Clausula {
  titulo: string | null;
  texto: string;
}

export type CodigoDoDocumento = 'contrato' | 'vt' | 'regras' | 'uniforme' | 'termo_imagem';

/** Um documento do envelope, já com os dados da pessoa e da loja (é o que se imprime e o que vai ao provedor). */
export interface DocumentoMontado {
  codigo: CodigoDoDocumento;
  /** A versão do texto ("intermitente-v1"). */
  versao: string;
  titulo: string;
  /** O parágrafo de abertura (as partes), ou nulo. */
  abertura: string | null;
  clausulas: Clausula[];
  /**
   * O aviso de aceite, impresso logo acima das assinaturas: quem assina leu, entendeu e concorda com todos os termos (pedido
   * do dono de 20/12/2026). Ausente nos textos da versão 1.
   */
  aceite?: string;
  /**
   * Só no termo do uniforme (mig 607): a ficha de entregas, com as peças já escritas nas primeiras linhas. No papel, sai na página
   * seguinte às assinaturas; a gaveta imprime outra a qualquer hora.
   */
  ficha?: { pecas: { nome: string; quantidade: number }[] };
  /** A linha que a gaveta mostra no "No envelope" — SEM o CPF nem o endereço. */
  resumo: string;
}

export type Sexo = 'M' | 'F' | null;

/** As palavras que mudam com o sexo informado na admissão; sem o sexo, a forma neutra. */
export interface Genero {
  /** "a empregada" | "o empregado" | "a pessoa empregada" */
  empregado: string;
  /** "A empregada" … (começo de frase) */
  Empregado: string;
  /** "dela" | "dele" | "da pessoa" */
  dele: string;
  /** "ela aparece" | "ele aparece" | "a pessoa aparece" */
  aparece: string;
}

export function genero(sexo: Sexo): Genero {
  if (sexo === 'F') return { empregado: 'a empregada', Empregado: 'A empregada', dele: 'dela', aparece: 'ela aparece' };
  if (sexo === 'M') return { empregado: 'o empregado', Empregado: 'O empregado', dele: 'dele', aparece: 'ele aparece' };
  return { empregado: 'a pessoa empregada', Empregado: 'A pessoa empregada', dele: 'da pessoa', aparece: 'a pessoa aparece' };
}

/** "R$ 1.234,56" — sem o espaço que não quebra do `toLocaleString` (o PDF e a comparação nos testes ficam previsíveis). */
export function reais(centavos: number): string {
  const negativo = centavos < 0;
  const abs = Math.abs(Math.round(centavos));
  const inteiro = Math.floor(abs / 100)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  const resto = String(abs % 100).padStart(2, '0');
  return `${negativo ? '-' : ''}R$ ${inteiro},${resto}`;
}

/** "AAAA-MM-DD" → "DD/MM/AAAA". */
export function dataBr(iso: string): string {
  return `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
}

/** "000.000.000-00" a partir dos 11 dígitos (o contrato leva o CPF inteiro: Portaria 671/2021, art. 30). */
export function cpfComMascara(cpf: string): string {
  const d = cpf.replace(/\D/g, '');
  return d.length === 11 ? `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}` : cpf;
}

/** "(21) 98765-4321" a partir do número sem o 55. */
export function telefoneComMascara(tel: string): string {
  const d = tel.replace(/\D/g, '');
  if (d.length === 11) return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
  if (d.length === 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return tel;
}

/** "ônibus", "ônibus e metrô", "ônibus, metrô e trem". */
export function listaComE(itens: string[]): string {
  const xs = itens.filter((x) => x && x.trim());
  if (xs.length <= 1) return xs[0] ?? '';
  return `${xs.slice(0, -1).join(', ')} e ${xs[xs.length - 1]}`;
}

/** O endereço da pessoa como vai no texto, ou nulo sem o mínimo (logradouro, número, cidade e UF). */
export interface EnderecoDaPessoa {
  logradouro: string | null;
  numero: string | null;
  complemento: string | null;
  bairro: string | null;
  cidade: string | null;
  uf: string | null;
  cep: string | null;
}

export function enderecoEmTexto(e: EnderecoDaPessoa | null): string | null {
  if (!e || !e.logradouro?.trim() || !e.numero?.trim() || !e.cidade?.trim() || !e.uf?.trim()) return null;
  const cep = (e.cep ?? '').replace(/\D/g, '');
  return [
    `${e.logradouro.trim()}, ${e.numero.trim()}${e.complemento?.trim() ? `, ${e.complemento.trim()}` : ''}`,
    e.bairro?.trim() || null,
    `${e.cidade.trim()}/${e.uf.trim()}`,
    cep.length === 8 ? `CEP ${cep.slice(0, 5)}-${cep.slice(5)}` : null,
  ]
    .filter(Boolean)
    .join(' — ');
}

/** As partes, já em texto (o CPF e o CNPJ com a máscara; o endereço por extenso). */
export interface PartesDoContrato {
  empregadora: { razaoSocial: string; cnpj: string; loja: string; endereco: string | null };
  pessoa: { nome: string; cpf: string; endereco: string; telefone: string | null; sexo: Sexo };
  assinante: { nome: string; papel: 'presidente' | 'gerente' };
}

/**
 * A abertura com as partes (Portaria 671/2021, art. 30: a identificação e o domicílio das partes). O protótipo diz "com o
 * domicílio informado na admissão"; o contrato escreve o domicílio por extenso, que é o que a portaria pede.
 */
export function aberturaComAsPartes(p: PartesDoContrato): string {
  const g = genero(p.pessoa.sexo);
  const sede = p.empregadora.endereco ? `, com sede em ${p.empregadora.endereco}` : '';
  return (
    `Entre a ${p.empregadora.razaoSocial}, CNPJ ${p.empregadora.cnpj}, loja ${p.empregadora.loja}${sede}, a empregadora, ` +
    `e ${p.pessoa.nome}, CPF ${p.pessoa.cpf}, com domicílio em ${p.pessoa.endereco}, ${g.empregado}:`
  );
}

/** A cláusula "Função e local" (a mesma nos três contratos). */
export function clausulaFuncaoELocal(funcao: string, loja: string): Clausula {
  return { titulo: 'Função e local', texto: `${funcao}, na loja ${loja}.` };
}
