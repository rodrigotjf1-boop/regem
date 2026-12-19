import { Injectable, Logger } from '@nestjs/common';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O CLIENTE DA API DE INTEGRAÇÃO EXTERNA DA SECULLUM (Ponto Web) — fase P1 do ponto oficial (mig 588; `docs/plano-ponto-secullum.md`,
// Jeito A: o Regem SÓ LÊ). Fontes: o manual "Integração Ponto Web X sistemas externos" (21/09/2026), o Swagger de
// https://pontowebintegracaoexterna.secullum.com.br/swagger e o exemplo oficial em C# (Modelos/*.cs) — guardados no rascunho do plano.
//
//   entrar     POST {autenticador}/Token  (form: grant_type=password, username, password, client_id=3) → { access_token, expires_in }
//   bancos     GET  {autenticador}/ContasSecullumExterno/ListarBancos/  (Bearer) → [{ id, nome, clienteId, dataExclusao… }]
//   empresas   GET  {api}/IntegracaoExterna/Empresas
//   pessoas    GET  {api}/IntegracaoExterna/Funcionarios
//   batidas    GET  {api}/IntegracaoExterna/FonteDados/APartirDoId?fonteDadosId=N   (Id >= N, até 5.000 por página)
//   cartões    GET  {api}/IntegracaoExterna/Batidas?DataInicio&DataFim&EmpresaDocumento   (o cartão tratado, Entrada1–Saida5)
//   cálculo    POST {api}/IntegracaoExterna/Calcular  { FuncionarioCpf, DataInicial, DataFinal }  (até 1 mês; 100 por hora por banco)
//
// Toda chamada à API leva `Authorization: Bearer`, o cabeçalho `secullumidbancoselecionado` (o id do banco) e
// `Accept-Language: pt-BR`. A resposta vem em PascalCase; o formato da resposta de Funcionarios e de Batidas NÃO está no Swagger
// (o exemplo oficial lê `List<dynamic>`): os leitores abaixo aceitam as duas caixas e os nomes prováveis [confirmar com a 1ª
// leitura real]. Só LEITURA: nenhuma rota de escrita da Secullum é chamada (o POST Funcionarios existe, mas fica fora do Jeito A).
//
// Regras: cada chamada tem PRAZO TOTAL (V106: o `AbortSignal.timeout` vale da conexão ao fim da leitura); a resposta tem teto de
// tamanho lido em partes (V127); `redirect: 'manual'`. A SENHA e o TOKEN nunca vão ao log nem à mensagem de erro: o erro leva só o
// tipo, o status e um motivo escrito aqui (o corpo da Secullum passa por `semSegredo`). O endereço é fixo (o da Secullum); fora da
// produção, as variáveis `SECULLUM_AUTENTICADOR_URL` e `SECULLUM_API_URL` apontam o teste para uma Secullum falsa local.

export const AUTENTICADOR_DA_SECULLUM = 'https://autenticador.secullum.com.br';
export const API_DA_SECULLUM = 'https://pontowebintegracaoexterna.secullum.com.br';
export const CLIENTE_DO_PONTO_WEB = '3';
export const PRAZO_DA_SECULLUM_MS = 20_000;
export const PRAZO_DO_CALCULO_MS = 45_000;
export const LIMITE_DA_RESPOSTA = 16 * 1024 * 1024;
export const PAGINA_DA_FONTE = 5000;

/**
 * senha        — a Secullum recusou o e-mail ou a senha (conta para as 3 recusas, PS-6);
 * banco        — o token não vale para o banco (o usuário perdeu o acesso, a integração foi desligada, o banco saiu);
 * limite       — a Secullum devolveu 429 (o teto de chamadas);
 * sem_resposta — não respondeu no prazo, caiu a conexão ou respondeu 5xx;
 * recusa       — recusou o pedido (400/404 com o motivo);
 * resposta     — respondeu algo que não é o esperado (JSON quebrado, grande demais).
 */
export type TipoDaFalhaDaSecullum = 'senha' | 'banco' | 'limite' | 'sem_resposta' | 'recusa' | 'resposta';

export class ErroDaSecullum extends Error {
  constructor(
    readonly tipo: TipoDaFalhaDaSecullum,
    readonly motivo: string,
    readonly status: number | null = null,
  ) {
    super(motivo);
    this.name = 'ErroDaSecullum';
  }
}

export interface TokenDaSecullum {
  token: string;
  venceEm: Date;
}
export interface BancoDaSecullum {
  id: number;
  nome: string;
}
export interface EmpresaDaSecullum {
  documento: string;
  nome: string;
  repC: boolean;
  repA: boolean;
  repP: boolean;
  desativada: boolean;
}
export interface PessoaDaSecullum {
  funcionarioId: number;
  nome: string;
  cpf: string | null;
  temPis: boolean;
  empresaDocumento: string | null;
  admissao: string | null;
  demissao: string | null;
}
export interface BatidaDaFonte {
  fonteId: number;
  funcionarioId: number | null;
  cpf: string | null;
  equipamentoId: number | null;
  data: string;
  hora: string;
  tipo: number;
  origem: number | null;
}
export interface CelulaDoCartao {
  campo: string;
  hora: string;
}
export interface CartaoDaSecullum {
  funcionarioId: number | null;
  cpf: string | null;
  data: string;
  horas: CelulaDoCartao[];
  outros: Array<{ campo: string; texto: string }>;
}
export interface CalculoDaSecullum {
  colunas: string[];
  linhas: Array<{ data: string; valores: string[] }>;
  totais: string[];
}

/** O valor de um campo pelos nomes possíveis, na caixa que vier (PascalCase, camelCase). */
export function campo(o: any, ...nomes: string[]): any {
  if (!o || typeof o !== 'object') return undefined;
  for (const n of nomes) if (Object.prototype.hasOwnProperty.call(o, n)) return o[n];
  const chaves = Object.keys(o);
  for (const n of nomes) {
    const k = chaves.find((c) => c.toLowerCase() === n.toLowerCase());
    if (k !== undefined) return o[k];
  }
  return undefined;
}

const digitos = (v: unknown): string => String(v ?? '').replace(/\D/g, '');

/** O CPF com 11 dígitos, ou nulo. */
export function cpfDaSecullum(v: unknown): string | null {
  const d = digitos(v);
  return d.length === 11 && !/^(\d)\1{10}$/.test(d) ? d : null;
}

/** O documento da empresa (CNPJ com letras ou CPF) sem pontuação, em maiúscula, ou nulo. */
export function documentoDaSecullum(v: unknown): string | null {
  const d = String(v ?? '')
    .toUpperCase()
    .replace(/[^0-9A-Z]/g, '');
  return /^[0-9A-Z]{11,14}$/.test(d) ? d : null;
}

/** "2026-12-19T00:00:00" | "2026-12-19" | "19/12/2026" → "2026-12-19" (dia que existe), ou nulo. */
export function diaDaSecullum(v: unknown): string | null {
  const s = String(v ?? '').trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  let dia = m ? `${m[1]}-${m[2]}-${m[3]}` : null;
  if (!dia) {
    m = /^(\d{2})\/(\d{2})\/(\d{4})/.exec(s);
    dia = m ? `${m[3]}-${m[2]}-${m[1]}` : null;
  }
  if (!dia) return null;
  const d = new Date(`${dia}T12:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === dia ? dia : null;
}

/** "8:05" | "08:05" | "08:05:00" → "08:05" (00:00 a 23:59), ou nulo (texto de justificativa, vazio). */
export function horaDaSecullum(v: unknown): string | null {
  const m = /^\s*(\d{1,2}):(\d{2})(?::\d{2})?\s*$/.exec(String(v ?? ''));
  if (!m) return null;
  const h = Number(m[1]);
  const mi = Number(m[2]);
  if (h > 23 || mi > 59) return null;
  return `${String(h).padStart(2, '0')}:${m[2]}`;
}

const inteiro = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && /^\s*-?\d+\s*$/.test(v) ? Number(v) : NaN;
  return Number.isSafeInteger(n) ? n : null;
};
const sim = (v: unknown): boolean => v === true || String(v).toLowerCase() === 'true';

/** A lista de bancos do Ponto Web (clienteId 3), sem os excluídos. */
export function lerBancos(j: any): BancoDaSecullum[] {
  if (!Array.isArray(j)) throw new ErroDaSecullum('resposta', 'A lista de bancos da Secullum veio num formato inesperado.');
  const out: BancoDaSecullum[] = [];
  for (const b of j) {
    const id = inteiro(campo(b, 'id'));
    if (id === null || String(campo(b, 'clienteId') ?? '') !== CLIENTE_DO_PONTO_WEB) continue;
    if (campo(b, 'dataExclusao')) continue;
    out.push({ id, nome: String(campo(b, 'nome') ?? '').trim().slice(0, 150) || `Banco ${id}` });
  }
  return out;
}

export function lerEmpresas(j: any): EmpresaDaSecullum[] {
  if (!Array.isArray(j)) throw new ErroDaSecullum('resposta', 'A lista de empresas da Secullum veio num formato inesperado.');
  const out: EmpresaDaSecullum[] = [];
  for (const e of j) {
    const documento = documentoDaSecullum(campo(e, 'Documento', 'Cnpj', 'CnpjCpf'));
    if (!documento) continue;
    out.push({
      documento,
      nome: String(campo(e, 'Nome') ?? '').trim().slice(0, 150),
      repC: sim(campo(e, 'UtilizaRepC')),
      repA: sim(campo(e, 'UtilizaRepA')),
      repP: sim(campo(e, 'UtilizaRepP')),
      desativada: sim(campo(e, 'Desativada')),
    });
  }
  return out;
}

export function lerPessoas(j: any): PessoaDaSecullum[] {
  if (!Array.isArray(j)) throw new ErroDaSecullum('resposta', 'A lista de funcionários da Secullum veio num formato inesperado.');
  const out: PessoaDaSecullum[] = [];
  for (const p of j) {
    const funcionarioId = inteiro(campo(p, 'Id', 'FuncionarioId'));
    if (funcionarioId === null) continue;
    const empresa = campo(p, 'Empresa');
    out.push({
      funcionarioId,
      nome: String(campo(p, 'Nome') ?? '').trim().slice(0, 150) || `Funcionário ${funcionarioId}`,
      cpf: cpfDaSecullum(campo(p, 'Cpf', 'NumeroCpf')),
      temPis: digitos(campo(p, 'NumeroPis', 'Pis')).length === 11,
      empresaDocumento: documentoDaSecullum(campo(p, 'EmpresaCnpjCpf', 'EmpresaDocumento') ?? campo(empresa, 'Documento')),
      admissao: diaDaSecullum(campo(p, 'Admissao')),
      demissao: diaDaSecullum(campo(p, 'Demissao')),
    });
  }
  return out;
}

/** A página da FonteDados: só as linhas com Id, dia e hora válidos (as outras são contadas por quem chama). */
export function lerFonte(j: any): { batidas: BatidaDaFonte[]; maiorId: number | null; recebidas: number } {
  if (!Array.isArray(j)) throw new ErroDaSecullum('resposta', 'As batidas da Secullum vieram num formato inesperado.');
  const batidas: BatidaDaFonte[] = [];
  let maiorId: number | null = null;
  for (const r of j) {
    const fonteId = inteiro(campo(r, 'Id'));
    if (fonteId === null) continue;
    if (maiorId === null || fonteId > maiorId) maiorId = fonteId;
    const data = diaDaSecullum(campo(r, 'Data'));
    const hora = horaDaSecullum(campo(r, 'Hora'));
    const tipo = inteiro(campo(r, 'Tipo'));
    if (!data || !hora || tipo === null) continue;
    batidas.push({
      fonteId,
      funcionarioId: inteiro(campo(r, 'FuncionarioId')),
      cpf: cpfDaSecullum(campo(r, 'FuncionarioCpf')),
      equipamentoId: inteiro(campo(r, 'EquipamentoId')),
      data,
      hora,
      tipo,
      origem: inteiro(campo(r, 'Origem')),
    });
  }
  return { batidas, maiorId, recebidas: j.length };
}

/** As colunas do cartão, na ordem: Entrada1, Saida1, …, Entrada5, Saida5. */
export const COLUNAS_DO_CARTAO = [1, 2, 3, 4, 5].flatMap((n) => [`Entrada${n}`, `Saida${n}`]);

export function lerCartoes(j: any): CartaoDaSecullum[] {
  if (!Array.isArray(j)) throw new ErroDaSecullum('resposta', 'Os cartões da Secullum vieram num formato inesperado.');
  const out: CartaoDaSecullum[] = [];
  for (const r of j) {
    const data = diaDaSecullum(campo(r, 'Data'));
    if (!data) continue;
    const func = campo(r, 'Funcionario');
    const horas: CelulaDoCartao[] = [];
    const outros: Array<{ campo: string; texto: string }> = [];
    for (const c of COLUNAS_DO_CARTAO) {
      const v = campo(r, c, c.replace('Saida', 'Saída'));
      if (v === undefined || v === null || String(v).trim() === '') continue;
      const h = horaDaSecullum(v);
      if (h) horas.push({ campo: c, hora: h });
      else outros.push({ campo: c, texto: String(v).trim().slice(0, 40) });
    }
    out.push({
      funcionarioId: inteiro(campo(r, 'FuncionarioId')) ?? inteiro(campo(func, 'Id')),
      cpf: cpfDaSecullum(campo(r, 'FuncionarioCpf') ?? campo(func, 'Cpf')),
      data,
      horas,
      outros,
    });
  }
  return out;
}

export function lerCalculo(j: any): CalculoDaSecullum {
  const colunas = campo(j, 'Colunas');
  const linhas = campo(j, 'Linhas');
  if (!Array.isArray(colunas) || !Array.isArray(linhas)) throw new ErroDaSecullum('resposta', 'O cálculo da Secullum veio num formato inesperado.');
  const totais = campo(j, 'Totais');
  return {
    colunas: colunas.map((c: unknown) => String(c ?? '').slice(0, 60)),
    linhas: linhas
      .map((l: any) => ({ data: diaDaSecullum(campo(l, 'Key')), valores: (Array.isArray(campo(l, 'Value')) ? campo(l, 'Value') : []).map((v: unknown) => String(v ?? '').slice(0, 60)) }))
      .filter((l: any) => !!l.data) as Array<{ data: string; valores: string[] }>,
    totais: Array.isArray(totais) ? totais.map((v: unknown) => String(v ?? '').slice(0, 60)) : [],
  };
}

/** O texto da Secullum sem o token, a senha e o que parece credencial, cortado (para o motivo técnico do console). */
export function semSegredo(texto: string, ...segredos: Array<string | null | undefined>): string {
  let t = String(texto ?? '');
  for (const s of segredos) if (s && s.length >= 4) t = t.split(s).join('***');
  return t
    .replace(/Bearer\s+[\w.~+/=-]+/gi, 'Bearer ***')
    .replace(/("?(access_token|refresh_token|password|senha)"?\s*[:=]\s*)"?[^",&\s}]+"?/gi, '$1***')
    .replace(/\s+/g, ' ')
    .slice(0, 200);
}

/** Lê o corpo com teto de tamanho, em partes (o teto vale antes de crescer — V127). */
async function lerCorpo(res: Response, limite: number): Promise<string> {
  const declarado = Number(res.headers.get('content-length') ?? '');
  if (Number.isFinite(declarado) && declarado > limite) {
    await res.body?.cancel().catch(() => {});
    throw new ErroDaSecullum('resposta', 'A resposta da Secullum passou do tamanho esperado.', res.status);
  }
  if (!res.body) return '';
  const leitor = res.body.getReader();
  const partes: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await leitor.read();
    if (done) break;
    total += value.byteLength;
    if (total > limite) {
      await leitor.cancel().catch(() => {});
      throw new ErroDaSecullum('resposta', 'A resposta da Secullum passou do tamanho esperado.', res.status);
    }
    partes.push(value);
  }
  return Buffer.concat(partes.map((p) => Buffer.from(p))).toString('utf8');
}

const base = (variavel: string, padrao: string): string => {
  const v = String(process.env[variavel] || '').trim();
  // O endereço é o da Secullum; a troca só vale fora da produção (o teste aponta para a Secullum falsa local).
  return v && process.env.NODE_ENV !== 'production' ? v.replace(/\/+$/, '') : padrao;
};

@Injectable()
export class SecullumCliente {
  private readonly log = new Logger('Secullum');

  private async pedir(
    url: string,
    init: { method: string; headers: Record<string, string>; body?: string; prazoMs?: number },
    segredos: Array<string | null | undefined>,
  ): Promise<{ status: number; texto: string }> {
    const caminho = new URL(url).pathname.split('/').slice(0, 3).join('/');
    let res: Response;
    try {
      res = await fetch(url, {
        method: init.method,
        headers: init.headers,
        body: init.body,
        redirect: 'manual',
        signal: AbortSignal.timeout(init.prazoMs ?? PRAZO_DA_SECULLUM_MS),
      });
    } catch (e: any) {
      const tempo = e?.name === 'TimeoutError' || e?.name === 'AbortError';
      this.log.warn(`Secullum sem resposta em ${init.method} ${caminho}: ${tempo ? 'tempo esgotado' : (e?.cause?.code ?? e?.code ?? e?.name ?? 'falha')}`);
      throw new ErroDaSecullum('sem_resposta', tempo ? 'A Secullum não respondeu no prazo.' : 'Não deu para falar com a Secullum agora.');
    }
    let texto: string;
    try {
      texto = await lerCorpo(res, LIMITE_DA_RESPOSTA);
    } catch (e: any) {
      if (e instanceof ErroDaSecullum) throw e;
      const tempo = e?.name === 'TimeoutError' || e?.name === 'AbortError';
      throw new ErroDaSecullum('sem_resposta', tempo ? 'A Secullum não terminou de responder no prazo.' : 'A resposta da Secullum caiu no meio.');
    }
    if (res.status >= 300) this.log.warn(`Secullum respondeu ${res.status} em ${init.method} ${caminho}: ${semSegredo(texto, ...segredos)}`);
    return { status: res.status, texto };
  }

  private json(texto: string): any {
    try {
      return texto ? JSON.parse(texto) : null;
    } catch {
      throw new ErroDaSecullum('resposta', 'A Secullum respondeu algo que não é o esperado.');
    }
  }

  /** O token com o e-mail e a senha do usuário da integração. 400/401 = a Secullum recusou o login. */
  async entrar(usuario: string, senha: string): Promise<TokenDaSecullum> {
    const corpo = new URLSearchParams({ grant_type: 'password', username: usuario, password: senha, client_id: CLIENTE_DO_PONTO_WEB }).toString();
    const { status, texto } = await this.pedir(
      `${base('SECULLUM_AUTENTICADOR_URL', AUTENTICADOR_DA_SECULLUM)}/Token`,
      { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' }, body: corpo },
      [senha, usuario],
    );
    if (status === 400 || status === 401) throw new ErroDaSecullum('senha', 'A Secullum recusou o e-mail ou a senha.', status);
    if (status === 429) throw new ErroDaSecullum('limite', 'A Secullum pediu para esperar antes de tentar de novo.', status);
    if (status >= 300) throw new ErroDaSecullum(status >= 500 ? 'sem_resposta' : 'recusa', 'A Secullum não aceitou o login agora.', status);
    const j = this.json(texto);
    const token = typeof campo(j, 'access_token') === 'string' ? String(campo(j, 'access_token')) : '';
    if (!token) throw new ErroDaSecullum('resposta', 'A Secullum respondeu o login sem o token.');
    const segundos = inteiro(campo(j, 'expires_in'));
    // Sem a validade na resposta, 1 hora [confirmar a validade do token: o manual não diz].
    const venceEm = new Date(Date.now() + Math.max(60, Math.min(segundos ?? 3600, 24 * 3600)) * 1000);
    return { token, venceEm };
  }

  /** Os bancos do Ponto Web que o usuário vê. */
  async bancos(token: string): Promise<BancoDaSecullum[]> {
    const { status, texto } = await this.pedir(
      `${base('SECULLUM_AUTENTICADOR_URL', AUTENTICADOR_DA_SECULLUM)}/ContasSecullumExterno/ListarBancos/`,
      { method: 'GET', headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' } },
      [token],
    );
    if (status === 401 || status === 403) throw new ErroDaSecullum('banco', 'A Secullum não liberou a lista de bancos para este usuário.', status);
    this.conferirStatus(status);
    return lerBancos(this.json(texto));
  }

  private conferirStatus(status: number): void {
    if (status >= 200 && status < 300) return;
    if (status === 401 || status === 403) throw new ErroDaSecullum('banco', 'A Secullum não liberou o banco de dados para este usuário.', status);
    if (status === 429) throw new ErroDaSecullum('limite', 'A Secullum pediu para esperar antes da próxima chamada.', status);
    if (status >= 500) throw new ErroDaSecullum('sem_resposta', 'A Secullum respondeu com um erro dela.', status);
    throw new ErroDaSecullum('recusa', 'A Secullum recusou o pedido.', status);
  }

  private async api(token: string, bancoId: number, metodo: 'GET' | 'POST', caminho: string, corpo?: unknown, prazoMs?: number): Promise<any> {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${token}`,
      secullumidbancoselecionado: String(bancoId),
      'Accept-Language': 'pt-BR',
      Accept: 'application/json',
    };
    if (corpo !== undefined) headers['Content-Type'] = 'application/json';
    const { status, texto } = await this.pedir(
      `${base('SECULLUM_API_URL', API_DA_SECULLUM)}/IntegracaoExterna/${caminho}`,
      { method: metodo, headers, body: corpo === undefined ? undefined : JSON.stringify(corpo), prazoMs },
      [token],
    );
    this.conferirStatus(status);
    return this.json(texto);
  }

  async empresas(token: string, bancoId: number): Promise<EmpresaDaSecullum[]> {
    return lerEmpresas(await this.api(token, bancoId, 'GET', 'Empresas'));
  }

  async pessoas(token: string, bancoId: number): Promise<PessoaDaSecullum[]> {
    return lerPessoas(await this.api(token, bancoId, 'GET', 'Funcionarios'));
  }

  /** Uma página da FonteDados: os registros com Id >= `aPartirDoId` (até 5.000). */
  async fonte(token: string, bancoId: number, aPartirDoId: number): Promise<{ batidas: BatidaDaFonte[]; maiorId: number | null; recebidas: number }> {
    return lerFonte(await this.api(token, bancoId, 'GET', `FonteDados/APartirDoId?fonteDadosId=${Math.max(0, Math.floor(aPartirDoId))}`));
  }

  /** Os cartões tratados de uma empresa num período (dias AAAA-MM-DD). */
  async cartoes(token: string, bancoId: number, p: { de: string; ate: string; empresaDocumento: string }): Promise<CartaoDaSecullum[]> {
    const q = new URLSearchParams({ DataInicio: p.de, DataFim: p.ate, EmpresaDocumento: p.empresaDocumento }).toString();
    return lerCartoes(await this.api(token, bancoId, 'GET', `Batidas?${q}`));
  }

  /**
   * O cálculo de uma pessoa num período de até um mês (pelo CPF, com a máscara como no exemplo do manual: "677.742.070-31").
   * Gasta 1 das 100 chamadas da hora do banco — quem chama reserva antes (`reservarChamada`).
   */
  async calcular(token: string, bancoId: number, p: { cpf: string; de: string; ate: string }): Promise<CalculoDaSecullum> {
    const d = digitos(p.cpf);
    const cpf = `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9, 11)}`;
    const j = await this.api(token, bancoId, 'POST', 'Calcular', { FuncionarioCpf: cpf, DataInicial: p.de, DataFinal: p.ate }, PRAZO_DO_CALCULO_MS);
    return lerCalculo(j);
  }
}
