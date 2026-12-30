import * as bcrypt from 'bcryptjs';
import { randomUUID } from 'node:crypto';
import { paginasDoPdf } from '../../common/abrir-pdf.teste-spec';
import { abrirZipEmBytes } from '../../common/abrir-zip.teste-spec';
import { cifrar } from '../../common/cifra-segredo';
import { comOPacoteLigado } from '../saude-trabalho/acidente-pg.teste-spec';
import type { CorreioDeMentira } from '../pacote-contador/pacote-correio.teste-spec';
import { abrirALoja, em, HOJE, insere, type LojaDoFiscal, pararORelogio, soltarORelogio } from './a-loja-do-fiscal.teste-spec';
import type { SaidaDto } from './dto/pasta.dto';
import { type OsRegistros, semearOsRegistros } from './os-registros.teste-spec';
import { type OsSeis, type Papel, semearOsSeis } from './os-seis-papeis.teste-spec';
import type { PastaNaTela } from './pasta.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// SÓ PARA AS SPECS da pasta com Postgres: a loja do protótipo com os seis papéis e os registros, o pacote do contador ligado, o advogado e a contadora com contato, e o
// PIN de aprovação de quem manda. O e-mail e o WhatsApp são os de mentira: a prova lê o que a pessoa teria recebido, e nada sai para fora.

export const PIN = '730951';
export const PIN_ERRADO = '111222';
export const EMAIL_DO_ADVOGADO = 'reis@advocacia.exemplo';
export const EMAIL_DA_CONTADORA = 'rita@escritorio.exemplo';
export const [ZAP_DO_ADVOGADO, ZAP_DA_CONTADORA] = ['5511960000001', '5511960000003'];

export interface APasta {
  l: LojaDoFiscal;
  r: OsRegistros;
  ids: OsSeis['ids'];
  contadora: string;
  ver: (p: Papel, quando?: Date) => Promise<PastaNaTela>;
  /** O corpo que a tela manda em "Mandar a pasta", com o que ela mostrou. */
  corpo: (p: Papel, mudar?: Partial<SaidaDto>, quando?: Date) => Promise<SaidaDto>;
  linha: (p: Papel) => Promise<any>;
  passos: (p: Papel) => Promise<any[]>;
  /** O que existe de envio deste papel: na pasta, no caminho do pacote e na fila dos dois. */
  oQueSaiu: (p: Papel) => Promise<{ envios: number; links: number; arquivos: number }>;
}

/** Registra os ganchos e devolve o que a prova usa. */
export function comAPasta(url: () => string): APasta {
  const a = {} as APasta;
  const antes: Record<string, string | undefined> = {};
  beforeAll(async () => {
    pararORelogio();
    for (const k of ['SEGURANCA_DOS_ALIMENTOS', 'SAUDE_E_SEGURANCA']) antes[k] = process.env[k];
    Object.assign(process.env, { SEGURANCA_DOS_ALIMENTOS: '1', SAUDE_E_SEGURANCA: '1' });
    a.l = await abrirALoja(url());
    ({ ids: a.ids } = await semearOsSeis(a.l));
    a.r = await semearOsRegistros(a.l);
  }, 90_000);
  comOPacoteLigado({ ligar: () => a.l.correio.ligar(), desligar: () => a.l?.correio.desligar(), limpar: () => a.l?.correio.limpar() } as unknown as CorreioDeMentira);
  beforeAll(async () => {
    const { l } = a;
    const antigo = em('2026-01-05');
    await l.q(`update advogado set email = $2 where tenant_id = $1`, [l.T, EMAIL_DO_ADVOGADO]);
    await insere(l.pool, 'cardapio_config', { tenant_id: l.T, token: `fiscal-${randomUUID()}`, provedor: 'evolution', evolution_instancia: `loja-${l.T}` });
    a.contadora = (await insere(l.pool, 'pacote_pessoa', { tenant_id: l.T, nome: 'Rita', cuida: 'folha', email: EMAIL_DA_CONTADORA, whatsapp: ZAP_DA_CONTADORA, confirmado_em: antigo, criado_em: antigo })).id;
    const hash = await bcrypt.hash(PIN, 4);
    for (const u of [l.sergio, l.sonia]) await insere(l.pool, 'mister_aprovacao', { tenant_id: l.T, colaborador_id: u.colaboradorId, pin_hash: hash, frase: cifrar('pão na chapa') });
  });
  afterAll(async () => {
    await a.l?.fechar();
    for (const [k, v] of Object.entries(antes)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    soltarORelogio();
  });

  a.ver = (p, quando = HOJE) => a.l.pasta.ver(a.l.sergio, null, a.ids[p], quando);
  a.corpo = async (p, mudar = {}, quando = HOJE) => {
    const { versao, frase } = await a.l.envio.preparo(a.l.sergio, null, a.ids[p], 'pasta', quando);
    const t = await a.ver(p, quando);
    return { versao, visto: t.visto, pessoas: t.envio!.pessoas.map((x) => x.id), escrito: frase!, pin: PIN, chave: randomUUID(), ...mudar };
  };
  a.linha = async (p) => (await a.l.q(`select *, de::text as de, ate::text as ate from fiscalizacao_pasta where caso_id = $1`, [a.ids[p]]))[0];
  a.passos = (p) => a.l.q(`select tipo, por_nome as "porNome", detalhe from fiscalizacao_pasta_evento where caso_id = $1 order by ordem`, [a.ids[p]]);
  a.oQueSaiu = async (p) =>
    (await a.l.q(
      `select count(distinct e.id)::int as envios, count(v.id)::int as links, count(distinct v.arquivo_id)::int as arquivos
         from fiscalizacao_pasta_envio e left join pacote_avulso v on v.de_id = e.id where e.caso_id = $1`,
      [a.ids[p]],
    ))[0];
  return a;
}

/** O que está escrito num PDF, numa linha só. */
export const textoDo = (b: Buffer): string => paginasDoPdf(b).join(' ').replace(/\s+/g, ' ');
/** O zip da pasta, repartido como a pessoa o vê. */
export function repartir(bytes: Buffer): { doFiscal: Record<string, Buffer>; aParte: Record<string, Buffer> } {
  const z = Object.entries(abrirZipEmBytes(bytes));
  const de = (sim: boolean) => Object.fromEntries(z.filter(([n]) => /^(Para o fiscal|Para entregar)\//.test(n) === sim));
  return { doFiscal: de(true), aParte: de(false) };
}
